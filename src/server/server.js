'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN } = require('../common/policy/domain');

const { createGroups, factsFor, blockFacts, newGroup } = require('./groups');

const PARTICIPANTS = ['alice', 'bob', 'carol', 'dave'];
const groups = createGroups();
const blocks = new Map();

const COMMANDS = ['gbroadcast', 'cgroupe', 'join', 'leave', 'members', 'msgs', 'states',
  'invite', 'kick', 'ban', 'unban', 'promote', 'demote', 'mute', 'unmute', 'set', 'block', 'unblock'];
const NEEDS_DEST = ['invite', 'kick', 'ban', 'unban', 'promote', 'demote', 'mute', 'unmute'];
const NEEDS_REASON = ['kick', 'ban'];
const PERSONAL = ['block', 'unblock'];
const SETTINGS = { join: ['open', 'invite'], send: ['all', 'admins'], invite: ['all', 'admins'] };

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

function apply(user, input, verdict) {
  const group = groups.get(input.group);
  switch (input.action) {
    case 'gbroadcast':
      group.messages.push({ sender: user, msg: input.msg, recipients: verdict.recipients });
      return { status: 'delivered' };
    case 'cgroupe': {
      const created = newGroup(user);
      created.events.push({ type: 'created', user });
      groups.set(input.group, created);
      return { status: 'ok' };
    }
    case 'join':
      group.invited.delete(user);
      group.members.add(user);
      group.roles.set(user, 'member');
      group.events.push({ type: 'joined', user });
      return { status: 'ok' };
    case 'leave':
      removeMember(group, user);
      group.events.push({ type: 'left', user });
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
      group.events.push({ type: 'invited', user: input.dest, by: user });
      return { status: 'ok' };
    case 'kick':
      removeMember(group, input.dest);
      group.events.push({ type: 'kicked', user: input.dest, by: user, reason: input.reason });
      return { status: 'ok' };
    case 'ban':
      group.banned.add(input.dest);
      removeMember(group, input.dest);
      group.invited.delete(input.dest);
      group.events.push({ type: 'banned', user: input.dest, by: user, reason: input.reason });
      return { status: 'ok' };
    case 'unban':
      group.banned.delete(input.dest);
      group.events.push({ type: 'unbanned', user: input.dest, by: user });
      return { status: 'ok' };
    case 'promote':
      group.roles.set(input.dest, 'admin');
      group.events.push({ type: 'promoted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'demote':
      group.roles.set(input.dest, 'member');
      group.events.push({ type: 'demoted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'mute':
      group.muted.add(input.dest);
      group.events.push({ type: 'muted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'unmute':
      group.muted.delete(input.dest);
      group.events.push({ type: 'unmuted', user: input.dest, by: user });
      return { status: 'ok' };
    case 'set':
      group.settings[input.key] = input.value;
      group.events.push({ type: 'setting', by: user, key: input.key, value: input.value });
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

function dispatch(user, input, policy) {
  if (!isWellFormed(user, input)) return { status: 'invalid-request' };
  const personal = PERSONAL.includes(input.action);
  const group = personal ? '-' : input.group;
  const dest = personal || NEEDS_DEST.includes(input.action) ? input.dest : '-';
  const request = { user, action: input.action, group, dest };
  const facts = [...factsFor(group, groups), ...blockFacts(user, blocks)];
  const verdict = policy.decide(request, facts);
  if (!verdict.allowed) return { status: 'denied', code: 'not-allowed' };
  return apply(user, input, verdict);
}

async function main() {
  const source = await readFile(join(__dirname, '../common/policy/chat.dl'), 'utf8');
  const policy = await Policy.load(DOMAIN, source);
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
        reply({ sender: user, action: 'server-hello', msg: `Bienvenue ${user}` });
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
