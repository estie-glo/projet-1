'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN } = require('../common/policy/domain');

// Étape 5 : serveur de dialogue. Il attend client-hello, répond à policy et
// à facts, applique les commandes autorisées par la politique et pousse un
// événement numéroté à chaque changement public, aux membres abonnés.
//
// Le banc de rejeu (npm run serve) reste disponible pour les étapes 1 à 4.

const ACCOUNTS = ['alice', 'bob', 'carol', 'dave'];
const fact = (predicate, ...terms) => ({ predicate, terms });

function initialState() {
  return {
    groups: new Map([['atelier', {
      revision: 1,
      roles: new Map([['alice', 'owner'], ['bob', 'member'], ['carol', 'member']]),
      muted: new Set(),
    }]]),
    // Préférences privées : « carol bloque bob ». Jamais envoyées aux clients.
    blocked: new Set(['carol|bob']),
  };
}

function publicFacts(name, group) {
  const facts = [];
  for (const [user, role] of group.roles) {
    facts.push(fact('member', name, user), fact('role', name, user, role));
  }
  for (const user of group.muted) facts.push(fact('muted', name, user));
  return facts;
}

function privateFacts(state) {
  return [...state.blocked].map(pair => fact('blocked', ...pair.split('|')));
}

const COMMANDS = {
  mute: { needsDest: true },
  kick: { needsDest: true },
  join: { needsDest: false },
  gbroadcast: { needsDest: false },
};

async function start(port = Number(process.env.PORT ?? 7013), { source, domain = DOMAIN, log = console.log } = {}) {
  const text = source ?? await readFile(join(__dirname, '../common/policy/chat.dl'), 'utf8');
  const policy = await Policy.load(domain, text);
  const state = initialState();
  const sessions = new Set();
  const publication = {
    action: 'policy-ok', id: policy.id, fingerprint: String(policy.fingerprint),
    sha256: policy.sha256, source: policy.source, domain,
  };

  const decide = (user, action, group, dest = '-') => {
    const g = state.groups.get(group);
    const facts = g ? [...publicFacts(group, g), ...privateFacts(state)] : [];
    return policy.decide({ user, action, group, dest }, facts);
  };

  // Un événement va aux sessions abonnées au groupe dont l'utilisateur est
  // membre après le changement, ou était concerné par le changement.
  function publish(group, event, concerned) {
    const g = state.groups.get(group);
    const message = { action: 'event', group, revision: g.revision, policy: publication.fingerprint, ...event };
    for (const s of sessions) {
      if (s.subscribed.has(group) && (g.roles.has(s.user) || s.user === concerned)) s.reply(message);
    }
  }

  function apply(user, input) {
    const { group, dest } = input;
    const g = state.groups.get(group);
    switch (input.action) {
      case 'gbroadcast': {
        const recipients = decide(user, 'gbroadcast', group).recipients;
        for (const s of sessions) {
          if (recipients.includes(s.user)) s.reply({ action: 'message', group, sender: user, msg: input.msg });
        }
        return { status: 'delivered' };
      }
      case 'mute':
        g.muted.add(dest);
        g.revision += 1;
        publish(group, { type: 'muted', by: user, dest }, dest);
        break;
      case 'kick':
        g.roles.delete(dest);
        g.muted.delete(dest);
        g.revision += 1;
        publish(group, { type: 'kicked', by: user, dest }, dest);
        break;
      case 'join':
        g.roles.set(user, 'member');
        g.revision += 1;
        publish(group, { type: 'joined', by: user }, user);
        break;
      default:
        return { status: 'invalid-request' };
    }
    return { status: 'ok', revision: g.revision };
  }

  function dispatch(session, input) {
    if (input?.sender !== session.user) return { status: 'invalid-request', code: 'sender-mismatch' };
    if (input.action === 'policy') return publication;
    if (input.action === 'facts') {
      const g = state.groups.get(input.group);
      if (!g || !decide(session.user, 'facts', input.group).allowed) {
        log(`facts ${input.group} par ${session.user} : refusé`);
        return { action: 'facts-denied', status: 'denied', code: 'not-allowed' };
      }
      session.subscribed.add(input.group);
      log(`facts ${input.group} par ${session.user} : révision ${g.revision}`);
      return {
        action: 'facts-ok', group: input.group, revision: g.revision,
        policy: publication.fingerprint, facts: publicFacts(input.group, g),
      };
    }
    const command = COMMANDS[input.action];
    if (!command || typeof input.group !== 'string' || !state.groups.has(input.group)
      || (command.needsDest && !ACCOUNTS.includes(input.dest))
      || (input.action === 'gbroadcast' && typeof input.msg !== 'string')) {
      return { status: 'invalid-request' };
    }
    const verdict = decide(session.user, input.action, input.group, command.needsDest ? input.dest : '-');
    log(`${input.action} ${input.group} par ${session.user} : ${verdict.allowed ? 'autorisé' : 'refusé'}`);
    if (!verdict.allowed) return { status: 'denied', code: 'not-allowed', action: input.action };
    return apply(session.user, input);
  }

  const server = createServer(socket => {
    const session = { user: null, subscribed: new Set(), reply: m => { if (socket.writable) socket.write(`${JSON.stringify(m)}\n`); } };
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sessions.delete(session));
    // readline assemble une ligne arrivée en plusieurs morceaux et sépare
    // plusieurs lignes arrivées dans le même envoi.
    createInterface({ input: socket, crlfDelay: Infinity }).on('line', line => {
      let input;
      try { input = JSON.parse(line); } catch { session.reply({ status: 'invalid-json' }); return; }
      if (!session.user) {
        if (input?.action !== 'client-hello' || !ACCOUNTS.includes(input.sender)) {
          session.reply({ status: 'invalid-request' });
          return;
        }
        session.user = input.sender;
        sessions.add(session);
        session.reply({
          sender: session.user, action: 'server-hello', msg: `Bienvenue ${session.user}`,
          policy: { id: publication.id, fingerprint: publication.fingerprint },
        });
        return;
      }
      try { session.reply(dispatch(session, input)); } catch { session.reply({ status: 'policy-error' }); }
    });
  });
  server.on('close', () => policy.close());
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  return { server, state, publication };
}

if (require.main === module) {
  start().then(({ server }) => console.log(`Serveur de dialogue sur le port ${server.address().port}`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { start, initialState, publicFacts };
