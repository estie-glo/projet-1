'use strict';
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');

const [sender = 'alice', action = 'gbroadcast', group = 'atelier', extra, reason] = process.argv.slice(2);
const command = { sender, action, group };
if (action === 'gbroadcast') command.msg = extra ?? 'Bonjour le groupe';
else if (extra) command.dest = extra;
if (reason) command.reason = reason;
const socket = createConnection(Number(process.env.PORT ?? 7011), '127.0.0.1');
const replies = createInterface({ input: socket });
let welcomed = false;

socket.on('connect', () => {
  socket.write(`${JSON.stringify({ sender, action: 'client-hello' })}\n`);
});
socket.on('error', error => { console.error(error.message); process.exitCode = 1; });
replies.on('line', line => {
  console.log(line);
  if (welcomed) return;
  try {
    const response = JSON.parse(line);
    if (response?.action !== 'server-hello' || response.sender !== sender) {
      throw new Error('Le serveur n’a pas confirmé le nom présenté.');
    }
    welcomed = true;
    socket.end(`${JSON.stringify(command)}\n`);
  } catch (error) {
    socket.destroy(error);
  }
});
