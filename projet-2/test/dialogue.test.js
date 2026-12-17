'use strict';
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { start, publicFacts } = require('../src/server/interactive');
const { ClientSession } = require('../src/client/session');

// Connexion brute : on écrit des octets, on lit des messages JSON.
function connect(port) {
  const socket = createConnection(port, '127.0.0.1');
  const queue = [];
  const waiters = [];
  createInterface({ input: socket, crlfDelay: Infinity }).on('line', line => {
    const message = JSON.parse(line);
    const waiter = waiters.shift();
    if (waiter) waiter(message); else queue.push(message);
  });
  const next = () => new Promise((resolve, reject) => {
    if (queue.length) { resolve(queue.shift()); return; }
    const timer = setTimeout(() => reject(new Error('pas de réponse')), 2000);
    waiters.push(m => { clearTimeout(timer); resolve(m); });
  });
  const send = message => socket.write(`${JSON.stringify(message)}\n`);
  return new Promise(resolve => socket.on('connect', () => resolve({ socket, next, send, raw: t => socket.write(t) })));
}

async function hello(port, user) {
  const c = await connect(port);
  c.send({ sender: user, action: 'client-hello' });
  assert.equal((await c.next()).action, 'server-hello');
  return c;
}

// Branche une ClientSession sur une socket : le client réel de l'étape 5.
async function client(port, user) {
  const c = await connect(port);
  const logs = [];
  let chain = Promise.resolve();
  const session = new ClientSession({ user, send: m => c.send(m), log: l => logs.push(l) });
  const pump = async () => {
    for (;;) {
      let message;
      try { message = await c.next(); } catch { return; }
      chain = chain.then(() => session.handle(message));
    }
  };
  pump();
  c.send({ sender: user, action: 'client-hello' });
  const until = async (check, label) => {
    for (let i = 0; i < 100; i += 1) {
      await chain;
      if (check()) return;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error(`attente dépassée : ${label}`);
  };
  return { ...c, session, logs, until };
}

describe('Étape 5 : dialogue TCP avec le serveur interactif', () => {
  let server; let state; let port;
  const open = [];
  before(async () => {
    ({ server, state } = await start(0, { log: () => {} }));
    port = server.address().port;
  });
  after(async () => {
    for (const c of open) { c.session?.close(); c.socket.destroy(); }
    await new Promise(resolve => server.close(resolve));
  });

  test('le serveur attend client-hello avant d’accueillir', async () => {
    const c = await connect(port); open.push(c);
    c.send({ sender: 'bob', action: 'policy' });
    assert.deepEqual(await c.next(), { status: 'invalid-request' });
    c.send({ sender: 'bob', action: 'client-hello' });
    const reply = await c.next();
    assert.equal(reply.action, 'server-hello');
    assert.equal(reply.sender, 'bob');
  });

  test('policy-ok et facts-ok arrivent en réponse aux demandes, puis why répond localement', async () => {
    const bob = await client(port, 'bob'); open.push(bob);
    await bob.until(() => bob.session.copyOf('atelier'), 'instantané de bob');
    assert.equal(bob.session.why('why;gbroadcast;atelier'), `Autorisé (révision ${state.groups.get('atelier').revision})`);
  });

  test('une commande avec un autre sender est rejetée sur la même connexion', async () => {
    const c = await hello(port, 'bob'); open.push(c);
    c.send({ sender: 'alice', action: 'facts', group: 'atelier' });
    assert.deepEqual(await c.next(), { status: 'invalid-request', code: 'sender-mismatch' });
  });

  test('alice met bob en sourdine : bob reçoit l’événement et why refuse', async () => {
    const bob = await client(port, 'bob'); open.push(bob);
    await bob.until(() => bob.session.copyOf('atelier'), 'instantané de bob');
    const rev = bob.session.copyOf('atelier').revision;
    const alice = await hello(port, 'alice'); open.push(alice);
    alice.send({ sender: 'alice', action: 'mute', group: 'atelier', dest: 'bob' });
    assert.deepEqual(await alice.next(), { status: 'ok', revision: rev + 1 });
    await bob.until(() => bob.session.copyOf('atelier').revision === rev + 1, 'événement muted');
    assert.equal(bob.session.why('why;gbroadcast;atelier'), `Refusé (révision ${rev + 1}) : vous êtes en sourdine dans ce groupe.`);
    assert.equal(bob.session.incidents.length, 0);
  });

  test('le vrai serveur refuse l’exclusion de Carol par Bob : Carol reste membre', async () => {
    const c = await hello(port, 'bob'); open.push(c);
    c.send({ sender: 'bob', action: 'kick', group: 'atelier', dest: 'carol' });
    assert.deepEqual(await c.next(), { status: 'denied', code: 'not-allowed', action: 'kick' });
    assert.ok(state.groups.get('atelier').roles.has('carol'));
  });

  test('un compte extérieur est refusé, puis reçoit les faits publics après son entrée', async () => {
    const dave = await client(port, 'dave'); open.push(dave);
    await dave.until(() => dave.session.copies.get('atelier')?.denied, 'refus de facts');
    assert.ok(dave.logs.some(l => l.includes('refusé par le serveur (not-allowed)')));
    assert.match(dave.session.why('why;gbroadcast;atelier'), /^Décision indisponible : aucun instantané de atelier \(consultation refusée\)/);

    // La réponse brute du refus a exactement la forme de l'énoncé.
    const raw = await hello(port, 'dave'); open.push(raw);
    raw.send({ sender: 'dave', action: 'facts', group: 'atelier' });
    assert.deepEqual(await raw.next(), { action: 'facts-denied', status: 'denied', code: 'not-allowed' });

    raw.send({ sender: 'dave', action: 'join', group: 'atelier' });
    assert.equal((await raw.next()).status, 'ok');
    dave.send({ sender: 'dave', action: 'facts', group: 'atelier' });
    await dave.until(() => dave.session.copyOf('atelier'), 'instantané après entrée');
    const copy = dave.session.copyOf('atelier');
    const server = publicFacts('atelier', state.groups.get('atelier'));
    const key = f => JSON.stringify(f);
    assert.deepEqual(copy.facts.map(key).sort(), server.map(key).sort());
    assert.equal(copy.facts.some(f => f.predicate === 'blocked'), false, 'le blocage de carol reste privé');
  });

  test('cadrage : une ligne en deux morceaux, puis deux lignes dans un seul envoi', async () => {
    const c = await connect(port); open.push(c);
    const line = `${JSON.stringify({ sender: 'carol', action: 'client-hello' })}\n`;
    c.raw(line.slice(0, 10));
    await new Promise(r => setTimeout(r, 50));
    c.raw(line.slice(10));
    assert.equal((await c.next()).action, 'server-hello');
    c.raw(`${JSON.stringify({ sender: 'carol', action: 'policy' })}\n${JSON.stringify({ sender: 'carol', action: 'facts', group: 'atelier' })}\n`);
    assert.equal((await c.next()).action, 'policy-ok');
    const snapshot = await c.next();
    assert.equal(snapshot.action, 'facts-ok');
    assert.equal(snapshot.revision, state.groups.get('atelier').revision);
  });
});
