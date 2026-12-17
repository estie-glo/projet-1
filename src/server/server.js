'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN } = require('../common/policy/domain');
const { reasonsFor, visibleFacts } = require('../common/policy/reasons');

const { createGroups, factsFor, blockFacts, newGroup } = require('./groups');

const PARTICIPANTS = ['alice', 'bob', 'carol', 'dave'];
const groups = createGroups();
const blocks = new Map();

const COMMANDS = ['gbroadcast', 'cgroupe', 'join', 'leave', 'members', 'msgs', 'states',
  'invite', 'kick', 'ban', 'unban', 'promote', 'demote', 'mute', 'unmute', 'set', 'block', 'unblock'];
const NEEDS_DEST = ['invite', 'kick', 'ban', 'unban', 'promote', 'demote', 'mute', 'unmute'];
const NEEDS_REASON = ['kick', 'ban'];
const PERSONAL = ['block', 'unblock'];
const GROUP_ACTIONS = COMMANDS.filter(action => !PERSONAL.includes(action));
const SETTINGS = { join: ['open', 'invite'], send: ['all', 'admins'], invite: ['all', 'admins'] };
const version = { id: '', fingerprint: '' };

const isText = value => typeof value === 'string' && value.trim() !== '';

function isWellFormed(user, input) {
  if (!input || input.sender !== user || !COMMANDS.includes(input.action)) return false;
  if (PERSONAL.includes(input.action)) return PARTICIPANTS.includes(input.dest);
  if (!isText(input.group)) return false;
  if (input.action === 'gbroadcast' && !isText(input.msg)) return false;
  if (NEEDS_DEST.includes(input.action) && !PARTICIPANTS.includes(input.dest)) return false;
  if (NEEDS_REASON.includes(input.action) && !isText(input.reason)) return false;
  if (input.action === 'set' && !(Object.hasOwn(SETTINGS, input.key) && SETTINGS[input.key].includes(input.value))) return false;
  return true;
}

function removeMember(group, name) {
  group.members.delete(name);
  group.roles.delete(name);
  group.muted.delete(name);
}

function record(group, event) {
  group.events.push({ ...event, policy: version.fingerprint });
}

function journal(action, decision) {
  console.log(`${new Date().toISOString()} action=${action} decision=${decision} policy=${version.id}:${version.fingerprint}`);
}

function apply(user, input, verdict) {
  const group = groups.get(input.group);
  switch (input.action) {
    case 'gbroadcast':
      group.messages.push({ sender: user, msg: input.msg, recipients: verdict.recipients });
      return { status: 'delivered' };
    case 'cgroupe': {
      const created = newGroup(user);
      record(created, { type: 'created', user });
      groups.set(input.group, created);
      return { status: 'ok' };
    }
    case 'join':
      group.invited.delete(user);
      group.members.add(user);
      group.roles.set(user, 'member');
      record(group, { type: 'joined', user });
      return { status: 'ok' };
    case 'leave':
      removeMember(group, user);
      record(group, { type: 'left', user });
      return { status: 'ok' };
    case 'members':
      return {
        status: 'ok',
        members: [...group.members].map(name => ({ name, role: group.roles.get(name) ?? 'member' })),
      };
    case 'msgs':
      return { status: 'ok', messages: group.messages.map(({ sender, msg }) => ({ sender, msg })) };
    case 'states':
      return { status: 'ok', events: group.events };
    case 'invite':
      group.invited.add(input.dest);
      record(group, { type: 'invited', user: input.dest, by: user });
      return { status: 'ok' };
    case 'kick':
      removeMember(group, input.dest);
      record(group, { type: 'kicked', user: input.dest, by: user, reason: input.reason });
      return { status: 'ok' };
    case 'ban':
      group.banned.add(input.dest);
      removeMember(group, input.dest);
      group.invited.delete(input.dest);
      record(group, { type: 'banned', user: input.dest, by: user, reason: input.reason });
      return { status: 'ok' };
    case 'unban':
      group.banned.delete(input.dest);
      record(group, { type: 'unbanned', user: input.dest, by: user });
      return { status: 'ok' };
    case 'promote':
      group.roles.set(input.dest, 'admin');
      record(group, { type: 'promoted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'demote':
      group.roles.set(input.dest, 'member');
      record(group, { type: 'demoted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'mute':
      group.muted.add(input.dest);
      record(group, { type: 'muted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'unmute':
      group.muted.delete(input.dest);
      record(group, { type: 'unmuted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'set':
      group.settings[input.key] = input.value;
      record(group, { type: 'setting', by: user, key: input.key, value: input.value });
      return { status: 'ok' };
    case 'block':
      if (!blocks.has(user)) blocks.set(user, new Set());
      blocks.get(user).add(input.dest);
      return { status: 'ok' };
    case 'unblock':
      blocks.get(user)?.delete(input.dest);
      return { status: 'ok' };
  }
}

function decide(user, input, policy) {
  const personal = PERSONAL.includes(input.action);
  const group = personal ? '-' : input.group;
  const dest = personal || NEEDS_DEST.includes(input.action) ? input.dest : '-';
  const request = { user, action: input.action, group, dest };
  const groupFacts = factsFor(group, groups);
  const verdict = policy.decide(request, [...groupFacts, ...blockFacts(user, blocks)]);
  const reasons = verdict.allowed ? [] : reasonsFor(request, verdict.obstacles, visibleFacts(user, group, groupFacts));
  return { verdict, reasons };
}

function denial(reasons) {
  const reply = { status: 'denied', code: 'not-allowed' };
  if (reasons.length) reply.reasons = reasons;
  reply.policy = version.fingerprint;
  return reply;
}

function canDo(user, input, policy) {
  const candidate = { ...input, action: input.what };
  if (!GROUP_ACTIONS.includes(input.what) || !isWellFormed(user, candidate)) {
    journal('can', 'invalid');
    return { status: 'invalid-request' };
  }
  const { verdict, reasons } = decide(user, candidate, policy);
  journal(`can:${input.what}`, verdict.allowed ? 'allowed' : 'denied');
  const answer = { status: 'ok', what: input.what, allowed: verdict.allowed };
  if (reasons.length) answer.reasons = reasons;
  return answer;
}

function dispatch(user, input, policy) {
  if (input?.action === 'can') return canDo(user, input, policy);
  if (!isWellFormed(user, input)) {
    journal(input?.action, 'invalid');
    return { status: 'invalid-request' };
  }
  const { verdict, reasons } = decide(user, input, policy);
  journal(input.action, verdict.allowed ? 'allowed' : 'denied');
  if (!verdict.allowed) return denial(reasons);
  return apply(user, input, verdict);
}

async function main() {
  const source = await readFile(join(__dirname, '../common/policy/chat.dl'), 'utf8');
  const policy = await Policy.load(DOMAIN, source);
  version.id = policy.id;
  version.fingerprint = String(policy.fingerprint);
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    const reply = value => socket.write(`${JSON.stringify(value)}\n`);
    let user;
    lines.on('line', line => {
      let input;
      try { input = JSON.parse(line); } catch { reply({ status: 'invalid-json' }); return; }
      if (!user) {
        if (input?.action !== 'client-hello' || !PARTICIPANTS.includes(input.sender)) {
          reply({ status: 'invalid-request' });
          return;
        }
        user = input.sender;
        reply({
          sender: user, action: 'server-hello', msg: `Bienvenue ${user}`,
          policy: { id: version.id, fingerprint: version.fingerprint },
        });
        return;
      }
      try { reply(dispatch(user, input, policy)); } catch {
        reply({ status: 'policy-error' });
      }
    });
  });
  server.on('close', () => policy.close());
  server.listen(Number(process.env.PORT ?? 7011), '127.0.0.1', () => {
    console.log(`Banc TCP local sur le port ${server.address().port}`);
  });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
