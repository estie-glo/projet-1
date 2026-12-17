'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { scenario } = require('../../scenario');

// Étape 5 : serveur de dialogue. Contrairement au banc de rejeu
// (npm run serve), il attend les demandes du client avant de répondre :
// client-hello -> server-hello, policy -> policy-ok, facts -> facts-ok,
// puis il pousse les événements du scénario, un par un.

const EVENT_DELAY_MS = Number(process.env.EVENT_DELAY_MS ?? 500);

async function start(port = Number(process.env.PORT ?? 7013)) {
  const [hello, publication, snapshot, ...events] = await scenario();
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    const reply = message => { if (socket.writable) socket.write(`${JSON.stringify(message)}\n`); };
    let user = null;
    let timers = [];
    socket.on('close', () => timers.forEach(clearTimeout));

    createInterface({ input: socket, crlfDelay: Infinity }).on('line', line => {
      let input;
      try { input = JSON.parse(line); } catch { reply({ status: 'invalid-json' }); return; }
      if (!user) {
        if (input?.action !== 'client-hello' || input.sender !== hello.sender) {
          reply({ status: 'invalid-request' });
          return;
        }
        user = input.sender;
        reply(hello);
        return;
      }
      switch (input?.action) {
        case 'policy':
          reply(publication);
          break;
        case 'facts':
          if (input.group !== snapshot.group) { reply({ action: 'facts-denied', group: input.group }); break; }
          reply(snapshot);
          timers.forEach(clearTimeout);
          timers = events.map((event, i) => setTimeout(() => reply(event), EVENT_DELAY_MS * (i + 1)));
          break;
        default:
          reply({ status: 'invalid-request' });
      }
    });
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  return server;
}

if (require.main === module) {
  start().then(server => console.log(`Serveur de dialogue sur le port ${server.address().port}`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { start };
