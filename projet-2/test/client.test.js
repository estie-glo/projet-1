'use strict';
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { scenario } = require('../scenario');
const { Policy } = require('../src/common/policy/policy');
const { ClientSession } = require('../src/client/session');
const { GroupCopy } = require('../src/client/state');

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const fact = (predicate, ...terms) => ({ predicate, terms });
const members = session => session.copyOf('atelier').members().sort();

function newSession(groups) {
  const sent = [];
  const logs = [];
  const session = new ClientSession({ user: 'bob', groups, send: m => sent.push(m), log: l => logs.push(l) });
  return { session, sent, logs };
}

async function replay(session, messages) {
  for (const message of messages) await session.handle(message);
}

// Publication d'une politique : renvoie [server-hello, policy-ok].
async function publish(source, domain, id = 'chat.v1') {
  const policy = await Policy.load(domain, source, id);
  const fingerprint = String(policy.fingerprint);
  policy.close();
  return [
    { sender: 'bob', action: 'server-hello', msg: 'Bienvenue bob', policy: { id, fingerprint } },
    { action: 'policy-ok', id, fingerprint, sha256: sha(source), source, domain },
  ];
}

describe('Étape 1 : politique et version', () => {
  test('la politique originale est chargée avec le nom et l’empreinte de server-hello', async () => {
    const [hello, publication] = await scenario();
    const { session, sent } = newSession();
    try {
      await replay(session, [hello, publication]);
      assert.equal(session.policy.id, hello.policy.id);
      assert.equal(String(session.policy.fingerprint), hello.policy.fingerprint);
      assert.deepEqual(sent, [
        { sender: 'bob', action: 'policy' },
        { sender: 'bob', action: 'facts', group: 'atelier' },
      ]);
    } finally { session.close(); }
  });

  test('un caractère changé dans source : le contrôle SHA-256 échoue', async () => {
    const [hello, publication] = await scenario();
    const { session } = newSession();
    await replay(session, [hello, { ...publication, source: publication.source.replace('owner', 'owneR') }]);
    assert.equal(session.policy, null);
    assert.match(session.rejected[0], /SHA-256/);
    assert.match(session.why('why;gbroadcast;atelier'), /^Décision indisponible/);
  });

  test('un autre texte valide avec son propre SHA-256 : l’annonce empêche le chargement', async () => {
    const [hello, publication] = await scenario();
    const source = publication.source.replace(/^allow\(U, "mute".*$/m, '');
    const { session } = newSession();
    await replay(session, [hello, { ...publication, source, sha256: sha(source) }]);
    assert.equal(session.policy, null);
    assert.match(session.rejected[0], /empreinte calculée/);
  });

  test('un domaine incomplet est refusé', async () => {
    const [hello, publication] = await scenario();
    const domain = { ...publication.domain, predicates: publication.domain.predicates.filter(([p]) => p !== 'muted') };
    const { session } = newSession();
    await replay(session, [hello, { ...publication, domain }]);
    assert.equal(session.policy, null);
    assert.match(session.rejected[0], /domaine incomplet/);
  });

  test('après un échec, un nouvel échange valide rend les décisions disponibles', async () => {
    const [hello, publication, snapshot] = await scenario();
    const { session } = newSession();
    try {
      await replay(session, [hello, { ...publication, sha256: '00' }]);
      assert.match(session.why('why;gbroadcast;atelier'), /^Décision indisponible/);
      await replay(session, [hello, publication, snapshot]);
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 1)');
    } finally { session.close(); }
  });

  test('une empreinte annoncée qui change au milieu suspend tout jusqu’à une politique et un instantané cohérents', async () => {
    const [hello, publication, snapshot] = await scenario();
    const source = `${publication.source}\nallow(U, "kick", G, D) :- request(U, "kick", G, D), role(G, U, "owner"), U != D.\n`;
    const [hello2, publication2] = await publish(source, publication.domain);
    const { session, sent } = newSession();
    try {
      await replay(session, [hello, publication, snapshot]);
      await session.handle(hello2);
      assert.match(session.why('why;gbroadcast;atelier'), /^Décision indisponible/);
      await session.handle(publication2);
      assert.match(session.why('why;gbroadcast;atelier'), /^Décision indisponible/, 'il manque encore un instantané cohérent');
      assert.deepEqual(sent.at(-1), { sender: 'bob', action: 'facts', group: 'atelier' });
      await session.handle({ ...snapshot, policy: publication2.fingerprint });
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 1)');
    } finally { session.close(); }
  });
});

describe('Étape 2 : transitions de la copie', () => {
  const base = new GroupCopy('atelier', 1, 'P', [
    fact('member', 'atelier', 'alice'), fact('role', 'atelier', 'alice', 'owner'),
    fact('member', 'atelier', 'bob'), fact('role', 'atelier', 'bob', 'member'),
    fact('invited', 'atelier', 'dave'), fact('setting', 'atelier', 'send', 'all'),
  ]);
  const ev = (type, extra) => base.applied({ revision: 2, type, by: 'alice', ...extra });

  test('muted ajoute la sourdine une seule fois, unmuted la retire', () => {
    const once = ev('muted', { dest: 'bob' });
    assert.ok(once.has('muted', 'atelier', 'bob'));
    const twice = once.applied({ revision: 3, type: 'muted', by: 'alice', dest: 'bob' });
    assert.equal(twice.facts.filter(f => f.predicate === 'muted').length, 1);
    assert.equal(twice.applied({ revision: 4, type: 'unmuted', by: 'alice', dest: 'bob' }).has('muted', 'atelier', 'bob'), false);
    assert.equal(base.has('muted', 'atelier', 'bob'), false, 'la copie d’origine est intacte');
  });

  test('joined ajoute le membre by et consomme son invitation ; left le retire', () => {
    const joined = base.applied({ revision: 2, type: 'joined', by: 'dave' });
    assert.ok(joined.has('member', 'atelier', 'dave'));
    assert.equal(joined.has('invited', 'atelier', 'dave'), false);
    const left = joined.applied({ revision: 3, type: 'left', by: 'dave' });
    assert.equal(left.facts.some(f => f.terms[1] === 'dave'), false);
  });

  test('kicked retire appartenance, rôle et sourdine de la cible', () => {
    const muted = ev('muted', { dest: 'bob' });
    const kicked = muted.applied({ revision: 3, type: 'kicked', by: 'alice', dest: 'bob' });
    assert.equal(kicked.facts.some(f => f.terms[1] === 'bob'), false);
  });

  test('invited, banned et unbanned', () => {
    assert.ok(ev('invited', { dest: 'carol' }).has('invited', 'atelier', 'carol'));
    const banned = ev('banned', { dest: 'bob' });
    assert.ok(banned.has('banned', 'atelier', 'bob'));
    assert.equal(banned.facts.some(f => f.predicate !== 'banned' && f.terms[1] === 'bob'), false);
    const bannedGuest = ev('banned', { dest: 'dave' });
    assert.equal(bannedGuest.has('invited', 'atelier', 'dave'), false);
    assert.equal(banned.applied({ revision: 3, type: 'unbanned', by: 'alice', dest: 'bob' }).has('banned', 'atelier', 'bob'), false);
  });

  test('promoted, demoted et setting', () => {
    const promoted = ev('promoted', { dest: 'bob' });
    assert.ok(promoted.has('role', 'atelier', 'bob', 'admin'));
    assert.equal(promoted.has('role', 'atelier', 'bob', 'member'), false);
    assert.ok(promoted.applied({ revision: 3, type: 'demoted', by: 'alice', dest: 'bob' }).has('role', 'atelier', 'bob', 'member'));
    const set = ev('setting', { key: 'send', value: 'admins' });
    assert.ok(set.has('setting', 'atelier', 'send', 'admins'));
    assert.equal(set.has('setting', 'atelier', 'send', 'all'), false);
  });
});

describe('Étapes 2 à 4 : copie, décisions locales et événements', () => {
  test('why avant et après muted, sans aucune ligne réseau', async () => {
    const [hello, publication, snapshot, mute] = await scenario();
    const { session, sent } = newSession();
    try {
      await replay(session, [hello, publication, snapshot]);
      assert.deepEqual(members(session), ['alice', 'bob', 'carol']);
      const before = sent.length;
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 1)');
      await session.handle(mute);
      assert.equal(session.why('why;gbroadcast;atelier'), 'Refusé (révision 2) : vous êtes en sourdine dans ce groupe.');
      assert.equal(sent.length, before, 'why n’envoie rien');
    } finally { session.close(); }
  });

  test('doublon ignoré, trou suspendu, reprise après un nouvel instantané', async () => {
    const [hello, publication, snapshot, mute, kick] = await scenario();
    const { session, sent } = newSession();
    try {
      await replay(session, [hello, publication, snapshot, mute, mute]);
      assert.equal(session.copyOf('atelier').revision, 2);
      assert.equal(session.copyOf('atelier').facts.filter(f => f.predicate === 'muted').length, 1);
      await session.handle({ ...kick, revision: 4 });
      assert.match(session.why('why;gbroadcast;atelier'), /^Décision indisponible \(révision 2\) : révision manquante/);
      assert.deepEqual(sent.at(-1), { sender: 'bob', action: 'facts', group: 'atelier' });
      await session.handle({ ...mute, revision: 5 });
      assert.equal(session.copyOf('atelier').revision, 2, 'rien n’est appliqué pendant la suspension');
      await session.handle({ ...snapshot, revision: 4 });
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 4)');
    } finally { session.close(); }
  });

  test('événement avant la première copie, puis événement d’une autre empreinte', async () => {
    const [hello, publication, snapshot, mute] = await scenario();
    const { session, logs } = newSession();
    try {
      await replay(session, [hello, publication, mute]);
      assert.match(logs.at(-1), /^Vérification indisponible .*aucun instantané/);
      assert.equal(session.copyOf('atelier'), null);
      await session.handle(snapshot);
      await session.handle({ ...mute, policy: 'autre-empreinte' });
      assert.match(logs.at(-1), /^Vérification indisponible .*autre politique/);
      assert.equal(session.copyOf('atelier').revision, 1);
      assert.equal(session.copyOf('atelier').has('muted', 'atelier', 'bob'), false, 'dernier état valide préservé');
    } finally { session.close(); }
  });

  test('l’exclusion de Carol par Bob est signalée et n’est pas appliquée', async () => {
    const [hello, publication, snapshot, mute, kick] = await scenario();
    const { session, logs } = newSession();
    try {
      await replay(session, [hello, publication, snapshot, mute, kick]);
      assert.equal(session.incidents.length, 1);
      assert.match(logs.at(-1), /^INCOHÉRENCE atelier révision 3/);
      assert.deepEqual(members(session), ['alice', 'bob', 'carol']);
      assert.equal(session.copyOf('atelier').revision, 2);
    } finally { session.close(); }
  });

  test('scénario distinct : l’exclusion de Carol par Alice est appliquée', async () => {
    const [hello, publication, snapshot, , kick] = await scenario();
    const { session } = newSession();
    try {
      await replay(session, [hello, publication, snapshot, { ...kick, by: 'alice', revision: 2 }]);
      assert.equal(session.incidents.length, 0);
      assert.equal(session.copyOf('atelier').revision, 2);
      assert.equal(session.copyOf('atelier').facts.some(f => f.terms[1] === 'carol'), false);
    } finally { session.close(); }
  });

  test('une modification de atelier laisse la copie d’un autre groupe intacte', async () => {
    const [hello, publication, snapshot, mute] = await scenario();
    const { session, sent } = newSession(['atelier', 'projet']);
    try {
      await replay(session, [hello, publication]);
      assert.deepEqual(sent.slice(1).map(m => m.group), ['atelier', 'projet']);
      const projet = { ...snapshot, group: 'projet', revision: 7, facts: snapshot.facts.map(f => fact(f.predicate, 'projet', ...f.terms.slice(1))) };
      await replay(session, [snapshot, projet, mute]);
      assert.equal(session.copyOf('atelier').revision, 2);
      assert.equal(session.copyOf('projet').revision, 7);
      assert.equal(session.copyOf('projet').has('muted', 'projet', 'bob'), false);
      assert.equal(session.why('why;gbroadcast;projet'), 'Autorisé (révision 7)');
    } finally { session.close(); }
  });

  test('l’instantané ne garde pas de faits privés', async () => {
    const [hello, publication, snapshot] = await scenario();
    const { session } = newSession();
    try {
      await replay(session, [hello, publication, { ...snapshot, facts: [...snapshot.facts, fact('blocked', 'carol', 'bob')] }]);
      assert.equal(session.copyOf('atelier').facts.some(f => f.predicate === 'blocked'), false);
    } finally { session.close(); }
  });

  test('un droit qui dépend d’une donnée privée : décision indisponible, rien envoyé', async () => {
    const [, publication, snapshot] = await scenario();
    const source = `${publication.source}\nallow(U, "dm", G, D) :- request(U, "dm", G, D), member(G, D), not(blocked(D, U)).\n`;
    const domain = { ...publication.domain, atoms: [...publication.domain.atoms, 'dm'] };
    const [hello2, publication2] = await publish(source, domain);
    const { session, sent } = newSession();
    try {
      await replay(session, [hello2, publication2, { ...snapshot, policy: publication2.fingerprint }]);
      const before = sent.length;
      assert.match(session.why('why;dm;atelier;carol'), /^Décision indisponible : .*faits privés \(blocked\)/);
      assert.equal(sent.length, before);
    } finally { session.close(); }
  });

  test('un type d’événement inconnu déclenche une resynchronisation', async () => {
    const [hello, publication, snapshot, mute] = await scenario();
    const { session, sent } = newSession();
    try {
      await replay(session, [hello, publication, snapshot, { ...mute, type: 'renamed' }]);
      assert.equal(session.copyOf('atelier').revision, 1);
      assert.deepEqual(sent.at(-1), { sender: 'bob', action: 'facts', group: 'atelier' });
    } finally { session.close(); }
  });

  test('explications des refus de modération', async () => {
    const [hello, publication, snapshot] = await scenario();
    const { session } = newSession();
    try {
      await replay(session, [hello, publication, snapshot]);
      assert.equal(session.why('why;kick;atelier;carol'),
        'Refusé (révision 1) : il faut être propriétaire ou administrateur, avec un rang supérieur à celui de la cible.');
      session.user = 'alice';
      assert.equal(session.why('why;kick;atelier;alice'), 'Refusé (révision 1) : cette action ne peut pas vous viser vous-même.');
      assert.equal(session.why('why;kick;atelier;dave'), "Refusé (révision 1) : la personne visée n'est pas membre de ce groupe.");
    } finally { session.close(); }
  });
});

describe('Politique d’une autre équipe (même contrat)', () => {
  const source = readFileSync(join(__dirname, 'fixtures/autre-equipe.dl'), 'utf8');
  const domain = JSON.parse(readFileSync(join(__dirname, 'fixtures/autre-equipe.domain.json'), 'utf8'));

  test('le client la charge avec le vocabulaire reçu et vérifie promoted', async () => {
    const [hello, publication] = await publish(source, domain);
    const snapshot = {
      action: 'facts-ok', group: 'atelier', revision: 1, policy: publication.fingerprint,
      facts: [fact('group', 'atelier'), fact('setting', 'atelier', 'send', 'all'),
        fact('member', 'atelier', 'alice'), fact('role', 'atelier', 'alice', 'owner'),
        fact('member', 'atelier', 'bob'), fact('role', 'atelier', 'bob', 'member'),
        fact('member', 'atelier', 'carol'), fact('role', 'atelier', 'carol', 'member')],
    };
    const event = (revision, by, type, dest) => ({ action: 'event', group: 'atelier', revision, policy: publication.fingerprint, type, by, dest });
    const { session } = newSession();
    try {
      await replay(session, [hello, publication, snapshot]);
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 1)');
      await session.handle(event(2, 'bob', 'promoted', 'carol'));
      assert.equal(session.incidents.length, 1, 'un simple membre ne promeut pas');
      await session.handle(event(2, 'alice', 'promoted', 'bob'));
      assert.ok(session.copyOf('atelier').has('role', 'atelier', 'bob', 'admin'));
      await session.handle(event(3, 'alice', 'muted', 'bob'));
      assert.equal(session.why('why;gbroadcast;atelier'), 'Autorisé (révision 3)', 'un admin muet écrit encore');
    } finally { session.close(); }
  });
});
