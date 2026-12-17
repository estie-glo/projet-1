'use strict';
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');

function fields(action, group, extra, last) {
  if (action === 'block' || action === 'unblock') return { dest: group };
  const out = { group };
  if (action === 'gbroadcast') out.msg = extra ?? 'Bonjour le groupe';
  else if (action === 'set') Object.assign(out, { key: extra, value: last });
  else {
    if (extra) out.dest = extra;
    if (last) out.reason = last;
  }
  return out;
}

const [sender = 'alice', action = 'gbroadcast', ...rest] = process.argv.slice(2);
const command = action === 'can'
  ? { sender, action, what: rest[0], ...fields(rest[0], rest[1] ?? 'atelier', rest[2], rest[3]) }
  : { sender, action, ...fields(action, rest[0] ?? 'atelier', rest[1], rest[2]) };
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
