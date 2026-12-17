'use strict';
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { createReadStream } = require('node:fs');
const { ClientSession } = require('./client/session');

// Usage :
//   node src/client.js [utilisateur] [--group atelier] [--port 7013]
//   node src/client.js bob --file scenario.ndjson
//   ... --why "why;gbroadcast;atelier"   (répétable, réponses affichées à la fin)
//   ... --idle 2000   (sans terminal : arrêt après 2 s sans message)
//
// Dans le terminal :
//   why;action;groupe[;cible]   décision locale, rien n'est envoyé
//   etat [groupe]               copie locale
//   facts;groupe                demande un instantané
//   mute;groupe;cible  kick;groupe;cible  join;groupe  gbroadcast;groupe;message
//   quit

function parseArgs(argv) {
  const options = { user: 'bob', groups: [], port: Number(process.env.PORT ?? 7013), file: null, why: [], idle: 2000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--group') options.groups.push(argv[++i]);
    else if (arg === '--port') options.port = Number(argv[++i]);
    else if (arg === '--file') options.file = argv[++i];
    else if (arg === '--why') options.why.push(argv[++i]);
    else if (arg === '--idle') options.idle = Number(argv[++i]);
    else if (!arg.startsWith('--')) options.user = arg;
  }
  if (!options.groups.length) options.groups.push('atelier');
  return options;
}

function showState(session, group) {
  const names = group ? [group] : [...session.copies.keys()];
  if (!names.length) return 'Pas encore de copie locale.';
  return names.map(name => {
    const entry = session.copies.get(name);
    if (!entry?.copy) return `${name} : pas d'instantané${entry?.denied ? ' (refusé)' : ''}.`;
    const status = entry.suspended ? ` — suspendue : ${entry.suspended}` : '';
    const lines = entry.copy.facts.map(f => `  ${f.predicate}(${f.terms.join(', ')})`);
    return [`${name}, révision ${entry.copy.revision}${status}`, ...lines].join('\n');
  }).join('\n');
}

// Transforme une ligne tapée en commande réseau (ou null si inconnue).
function toCommand(user, text) {
  const [action, group, rest] = text.split(';').map(s => s.trim());
  if (!group) return null;
  if (action === 'facts' || action === 'join') return { sender: user, action, group };
  if (action === 'gbroadcast') return { sender: user, action, group, msg: rest ?? 'Bonjour le groupe' };
  if (action === 'mute' || action === 'kick') return { sender: user, action, group, dest: rest };
  return null;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  let socket = null;
  const send = message => { if (socket?.writable) socket.write(`${JSON.stringify(message)}\n`); };
  const session = new ClientSession({ user: options.user, groups: options.groups, send, log: line => console.log(line) });
  const prompt = () => { if (process.stdin.isTTY) process.stdout.write(`${options.user}> `); };

  let chain = Promise.resolve();
  let idle = null;
  const armIdle = () => {
    if (process.stdin.isTTY || options.file) return;
    clearTimeout(idle);
    idle = setTimeout(() => finish(), options.idle);
  };
  const receive = line => {
    armIdle();
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { console.log(`Ligne illisible ignorée : ${line}`); return; }
    chain = chain.then(() => session.handle(message));
  };

  const command = line => {
    const text = line.trim();
    if (!text) return prompt();
    if (text === 'quit') return finish();
    if (text === 'etat' || text.startsWith('etat ')) console.log(showState(session, text.slice(5).trim() || null));
    else if (text.startsWith('why')) console.log(session.why(text));
    else {
      const net = toCommand(options.user, text);
      if (!net) console.log('Commande inconnue. Essayez why;gbroadcast;atelier, etat, facts;atelier, mute;atelier;carol, quit.');
      else if (!socket) console.log('Pas de connexion au serveur (mode fichier).');
      else send(net);
    }
    prompt();
  };

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    chain.then(() => {
      for (const line of options.why) console.log(`${options.user}> ${line}\n${session.why(line)}`);
      if (session.incidents.length) console.log(`${session.incidents.length} incohérence(s) signalée(s).`);
      session.close();
      socket?.destroy();
      process.exit(0);
    });
  };

  const startConsole = () => {
    if (!process.stdin.isTTY) return;
    const input = createInterface({ input: process.stdin });
    input.on('line', line => { chain = chain.then(() => command(line)); });
    input.on('close', finish);
    chain = chain.then(prompt);
  };

  if (options.file) {
    const lines = createInterface({ input: createReadStream(options.file), crlfDelay: Infinity });
    lines.on('line', receive);
    lines.on('close', () => (process.stdin.isTTY && !options.why.length ? startConsole() : finish()));
    return;
  }

  socket = createConnection(options.port, '127.0.0.1');
  socket.on('connect', () => {
    send({ sender: options.user, action: 'client-hello' });
    armIdle();
    startConsole();
  });
  socket.on('error', error => {
    if (error.code === 'EPIPE' || error.code === 'ECONNRESET') return;
    console.error(error.message);
    process.exitCode = 1;
  });
  createInterface({ input: socket, crlfDelay: Infinity }).on('line', receive);
  socket.on('close', () => {
    chain = chain.then(() => console.log('Connexion fermée par le serveur.'));
    if (!process.stdin.isTTY || options.why.length) finish();
  });
}

if (require.main === module) main();
module.exports = { parseArgs, toCommand };
