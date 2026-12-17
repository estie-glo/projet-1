'use strict';
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { createReadStream } = require('node:fs');
const { ClientSession } = require('./client/session');

// Usage :
//   node src/client.js [utilisateur] [--group atelier] [--port 7012]
//   node src/client.js bob --file scenario.ndjson
//   ... --why "why;gbroadcast;atelier"   (peut être répété)
//   ... --idle 2000   (sans terminal : arrêt après 2 s sans message)
// Une fois connecté, taper why;action;groupe[;cible], etat ou quit.

function parseArgs(argv) {
  const options = { user: 'bob', group: 'atelier', port: Number(process.env.PORT ?? 7012), file: null, why: [], idle: 2000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--group') options.group = argv[++i];
    else if (arg === '--port') options.port = Number(argv[++i]);
    else if (arg === '--file') options.file = argv[++i];
    else if (arg === '--why') options.why.push(argv[++i]);
    else if (arg === '--idle') options.idle = Number(argv[++i]);
    else if (!arg.startsWith('--')) options.user = arg;
  }
  return options;
}

function showState(session) {
  const { copy } = session;
  if (!copy) return 'Pas encore de copie locale.';
  const lines = copy.facts.map(f => `  ${f.predicate}(${f.terms.join(', ')})`);
  const status = session.suspended ? ` — suspendue : ${session.suspended}` : '';
  return [`Copie de ${copy.group}, révision ${copy.revision}${status}`, ...lines].join('\n');
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  let socket = null;
  const send = message => { if (socket?.writable) socket.write(`${JSON.stringify(message)}\n`); };
  const session = new ClientSession({ user: options.user, group: options.group, send, log: line => console.log(line) });

  let chain = Promise.resolve();
  // Sans terminal (script, redirection), on s'arrête après un silence du serveur.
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
    if (!text) return;
    if (text === 'quit') { finish(); return; }
    if (text === 'etat') { console.log(showState(session)); return; }
    console.log(session.why(text));
  };

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    chain.then(() => {
      for (const line of options.why) console.log(`> ${line}\n${session.why(line)}`);
      if (session.incidents.length) console.log(`${session.incidents.length} incohérence(s) signalée(s).`);
      session.close();
      socket?.destroy();
      process.exit(session.failed ? 1 : 0);
    });
  };

  const startConsole = () => {
    if (!process.stdin.isTTY) return;
    const input = createInterface({ input: process.stdin });
    input.on('line', line => { chain = chain.then(() => command(line)); });
    input.on('close', finish);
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
module.exports = { parseArgs };
