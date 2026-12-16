'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN } = require('../common/policy/domain');

const { createGroups, factsFor } = require('./groups');

const PARTICIPANTS = ['alice', 'bob', 'carol'];
const groups = createGroups();

function dispatch(user, input, policy) {
  if (!input || input.sender !== user || input.action !== 'gbroadcast'
    || typeof input.group !== 'string' || !input.group.trim()
    || typeof input.msg !== 'string' || !input.msg.trim()) {
    return { status: 'invalid-request' };
  }
  const request = { user, action: input.action, group: input.group };
  const verdict = policy.decide(request, factsFor(input.group, groups));
  if (!verdict.allowed) return { status: 'denied', code: 'not-allowed' };

  // Le banc simule la remise. Le texte et les destinataires sont enregistrés après autorisation.
  groups.get(input.group).messages.push({ sender: user, msg: input.msg, recipients: verdict.recipients });
  return { status: 'delivered', count: verdict.recipients.length };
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
