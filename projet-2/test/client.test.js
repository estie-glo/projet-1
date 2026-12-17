'use strict';
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { scenario } = require('../scenario');
const { ClientSession } = require('../src/client/session');
const { start } = require('../src/server/interactive');

function newSession() {
  const sent = [];
  const logs = [];
  const session = new ClientSession({ user: 'bob', group: 'atelier', send: m => sent.push(m), log: l => logs.push(l) });
  return { session, sent, logs };
}

async function replay(session, messages) {
  for (const message of messages) await session.handle(message);
}

describe('Étape 1 : vérification de la politique', () => {
  test('accepte la politique du scénario et demande les faits', async () => {
    const [hello, publication] = await scenario();
    const { session, sent } = newSession();
    await replay(session, [hello, publication]);
    try {
      assert.equal(session.failed, null);
      assert.ok(session.policy);
      assert.deepEqual(sent, [{ action: 'policy' }, { action: 'facts', group: 'atelier' }]);
    } finally { session.close(); }
  });

  test('refuse un texte modifié (SHA-256 faux)', async () => {
    const [hello, publication] = await scenario();
    const { session } = newSession();
    await replay(session, [hello, { ...publication, source: `${publication.source}\n` }]);
    assert.match(session.failed, /SHA-256/);
    assert.equal(session.policy, null);
  });

  test('refuse une politique différente de celle annoncée', async () => {
    const [hello, publication] = await scenario();
    const { session } = newSession();
    await replay(session, [{ ...hello, policy: { ...hello.policy, fingerprint: '00' } }, publication]);
    assert.match(session.failed, /annoncée/);
  });

  test('refuse un texte cohérent avec son SHA-256 mais d’empreinte moteur différente', async () => {
    const [hello, publication] = await scenario();
    const source = publication.source.replace(/\n.*"mute".*\n?$/m, '\n');
    const sha256 = require('node:crypto').createHash('sha256').update(source).digest('hex');
    const { session } = newSession();
    await replay(session, [hello, { ...publication, source, sha256 }]);
    assert.match(session.failed, /empreinte calculée/);
  });
});

describe('Étapes 2 à 4 : copie, why et contrôle des événements', () => {
  test('rejoue le scénario complet', async () => {
    const [hello, publication, snapshot, mute, kick] = await scenario();
    const { session, logs } = newSession();
    try {
      await replay(session, [hello, publication, snapshot]);
      assert.equal(session.copy.revision, 1);
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 1) : vous êtes membre du groupe et pas en sourdine.');

      await session.handle(mute);
      assert.equal(session.copy.revision, 2);
      assert.equal(session.why('why;gbroadcast;atelier'), 'Refusé (révision 2) : vous êtes en sourdine.');

      await session.handle(kick);
      assert.equal(session.copy.revision, 2, 'la copie reste à la révision 2');
      assert.ok(session.copy.has({ predicate: 'member', terms: ['atelier', 'carol'] }), 'carol reste membre');
      assert.equal(session.incidents.length, 1);
      assert.equal(session.incidents[0].revision, 3);
      assert.ok(logs.some(l => l.startsWith('INCOHÉRENCE révision 3')));
      assert.equal(session.why('why;kick;atelier;carol'),
        'Refusé (révision 2) : il faut être propriétaire ou administrateur du groupe.');
    } finally { session.close(); }
  });

  test('un trou de révision suspend les décisions et redemande les faits', async () => {
    const [hello, publication, snapshot, , kick] = await scenario();
    const { session, sent } = newSession();
    try {
      await replay(session, [hello, publication, snapshot, kick]);
      assert.ok(session.suspended);
      assert.deepEqual(sent.at(-1), { action: 'facts', group: 'atelier' });
      assert.match(session.why('why;gbroadcast;atelier'), /^Décision suspendue/);
      await session.handle(snapshot);
      assert.equal(session.suspended, null);
    } finally { session.close(); }
  });

  test('ignore un événement qui cite une autre politique', async () => {
    const [hello, publication, snapshot, mute] = await scenario();
    const { session } = newSession();
    try {
      await replay(session, [hello, publication, snapshot, { ...mute, policy: 'autre' }]);
      assert.equal(session.copy.revision, 1);
    } finally { session.close(); }
  });

  test('l’instantané ne garde pas de faits privés', async () => {
    const [hello, publication, snapshot] = await scenario();
    const { session } = newSession();
    try {
      const leaked = { ...snapshot, facts: [...snapshot.facts, { predicate: 'blocked', terms: ['alice', 'bob'] }] };
      await replay(session, [hello, publication, leaked]);
      assert.equal(session.copy.facts.some(f => f.predicate === 'blocked'), false);
    } finally { session.close(); }
  });

  test('explications des refus de modération', async () => {
    const [hello, publication, snapshot] = await scenario();
    const { session } = newSession();
    try {
      await replay(session, [hello, publication, snapshot]);
      session.user = 'alice';
      assert.equal(session.why('why;kick;atelier;alice'), 'Refusé (révision 1) : vous ne pouvez pas vous viser vous-même.');
      assert.equal(session.why('why;kick;atelier;dave'), "Refusé (révision 1) : la personne visée n'est pas membre du groupe.");
      assert.match(session.why('why;mute;atelier;bob'), /^Autorisé \(révision 1\) : vous êtes propriétaire/);
    } finally { session.close(); }
  });
});

describe('Étape 5 : dialogue TCP', () => {
  test('le client obtient politique, faits et événements en dialoguant', async () => {
    process.env.EVENT_DELAY_MS = '20';
    const server = await start(0);
    const { port } = server.address();
    const logs = [];
    let socket;
    const session = new ClientSession({
      user: 'bob', group: 'atelier', log: l => logs.push(l),
      send: m => socket.write(`${JSON.stringify(m)}\n`),
    });
    try {
      await new Promise((resolve, reject) => {
        socket = createConnection(port, '127.0.0.1');
        socket.on('error', reject);
        socket.on('connect', () => socket.write(`${JSON.stringify({ sender: 'bob', action: 'client-hello' })}\n`));
        let chain = Promise.resolve();
        createInterface({ input: socket }).on('line', line => {
          chain = chain.then(() => session.handle(JSON.parse(line))).then(() => {
            if (session.incidents.length) resolve();
          }, reject);
        });
      });
      assert.equal(session.copy.revision, 2);
      assert.equal(session.why('why;gbroadcast;atelier'), 'Refusé (révision 2) : vous êtes en sourdine.');
    } finally {
      socket?.destroy();
      session.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
});
