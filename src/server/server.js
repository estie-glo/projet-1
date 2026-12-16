'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN } = require('../common/policy/domain');

const { createGroups, factsFor, newGroup } = require('./groups');

const PARTICIPANTS = ['alice', 'bob', 'carol'];
const groups = createGroups();

const COMMANDS = ['gbroadcast', 'cgroupe', 'join', 'leave'];

// Applique l'effet d'une commande déjà autorisée par la politique.
function apply(user, input, verdict) {
  const group = groups.get(input.group);
  switch (input.action) {
    case 'gbroadcast':
      group.messages.push({ sender: user, msg: input.msg, recipients: verdict.recipients });
      return { status: 'delivered', count: verdict.recipients.length };
    case 'cgroupe': {
      const created = newGroup(user);
      created.events.push({ type: 'created', user });
      groups.set(input.group, created);
      return { status: 'ok' };
    }
    case 'join':
      group.members.add(user);
      group.roles.set(user, 'member');
      group.events.push({ type: 'joined', user });
      return { status: 'ok' };
    case 'leave':
      group.members.delete(user);
      group.roles.delete(user);
      group.events.push({ type: 'left', user });
      return { status: 'ok' };
  }
}

function dispatch(user, input, policy) {
  if (!input || input.sender !== user || !COMMANDS.includes(input.action)
    || typeof input.group !== 'string' || !input.group.trim()
    || (input.action === 'gbroadcast' && (typeof input.msg !== 'string' || !input.msg.trim()))) {
    return { status: 'invalid-request' };
  }
  const request = { user, action: input.action, group: input.group };
  const verdict = policy.decide(request, factsFor(input.group, groups));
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
        // Le banc associe à la connexion un nom parmi les comptes fictifs.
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
