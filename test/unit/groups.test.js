'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');
const { newGroup, createGroups, factsFor, blockFacts } = require('../../src/server/groups');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const sorted = facts => [...facts].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const fact = (predicate, ...terms) => ({ predicate, terms });
const reglages = nom => [
  fact('setting', nom, 'join', 'invite'),
  fact('setting', nom, 'send', 'all'),
  fact('setting', nom, 'invite', 'all'),
];

describe('Étape 1 : faits décrivant les groupes', function () {
  it('décrit atelier au démarrage', function () {
    assert.deepEqual(sorted(factsFor('atelier', createGroups())), sorted([
      fact('group', 'atelier'),
      ...reglages('atelier'),
      fact('member', 'atelier', 'alice'), fact('role', 'atelier', 'alice', 'owner'),
      fact('member', 'atelier', 'bob'), fact('role', 'atelier', 'bob', 'member'),
    ]));
  });

  it('renvoie [] pour un groupe inconnu', function () {
    assert.deepEqual(factsFor('inconnu', createGroups()), []);
  });

  it('décrit projet sans mélanger avec atelier', function () {
    const groups = createGroups();
    groups.set('projet', newGroup('bob'));
    assert.deepEqual(sorted(factsFor('projet', groups)), sorted([
      fact('group', 'projet'),
      ...reglages('projet'),
      fact('member', 'projet', 'bob'), fact('role', 'projet', 'bob', 'owner'),
    ]));
    assert.equal(factsFor('atelier', groups).some(f => f.terms[0] !== 'atelier'), false);
  });

  it('inclut invitations, bannissements et sourdines', function () {
    const groups = createGroups();
    const atelier = groups.get('atelier');
    atelier.invited.add('carol');
    atelier.banned.add('dave');
    atelier.muted.add('bob');
    const facts = factsFor('atelier', groups);
    assert.deepEqual(facts.filter(f => f.predicate === 'invited'), [fact('invited', 'atelier', 'carol')]);
    assert.deepEqual(facts.filter(f => f.predicate === 'banned'), [fact('banned', 'atelier', 'dave')]);
    assert.deepEqual(facts.filter(f => f.predicate === 'muted'), [fact('muted', 'atelier', 'bob')]);
  });

  it('un changement de réglage ne touche pas l’autre groupe', function () {
    const groups = createGroups();
    groups.set('projet', newGroup('bob'));
    groups.get('atelier').settings.send = 'admins';
    assert.deepEqual(factsFor('atelier', groups).filter(f => f.terms[1] === 'send'), [fact('setting', 'atelier', 'send', 'admins')]);
    assert.deepEqual(factsFor('projet', groups).filter(f => f.terms[1] === 'send'), [fact('setting', 'projet', 'send', 'all')]);
  });

  it('un départ retire les faits member et role', function () {
    const groups = createGroups();
    const atelier = groups.get('atelier');
    atelier.members.delete('bob');
    atelier.roles.delete('bob');
    const facts = factsFor('atelier', groups);
    assert.equal(facts.some(f => f.terms.includes('bob')), false);
  });

  it('blockFacts ne garde que les blocages qui visent l’expéditeur', function () {
    const blocks = new Map([['bob', new Set(['alice'])], ['carol', new Set(['dave'])]]);
    assert.deepEqual(blockFacts('alice', blocks), [fact('blocked', 'bob', 'alice')]);
    assert.deepEqual(blockFacts('bob', blocks), []);
  });
});

describe('Étape 1 : même règle, plusieurs groupes', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  it('Alice écrit dans atelier mais pas dans projet', function () {
    const groups = createGroups();
    groups.set('projet', newGroup('bob'));
    const dansAtelier = policy.decide({ user: 'alice', action: 'gbroadcast', group: 'atelier' }, factsFor('atelier', groups));
    const dansProjet = policy.decide({ user: 'alice', action: 'gbroadcast', group: 'projet' }, factsFor('projet', groups));
    assert.equal(dansAtelier.allowed, true);
    assert.deepEqual(dansAtelier.recipients, ['bob']);
    assert.equal(dansProjet.allowed, false);
  });

  it('refuse sur un groupe inconnu', function () {
    const verdict = policy.decide({ user: 'alice', action: 'gbroadcast', group: 'inconnu' }, factsFor('inconnu', createGroups()));
    assert.equal(verdict.allowed, false);
  });

  it('Bob garde projet après avoir quitté atelier', function () {
    const groups = createGroups();
    groups.set('projet', newGroup('bob'));
    groups.get('atelier').members.delete('bob');
    groups.get('atelier').roles.delete('bob');
    const surAtelier = policy.decide({ user: 'bob', action: 'gbroadcast', group: 'atelier' }, factsFor('atelier', groups));
    const surProjet = policy.decide({ user: 'bob', action: 'gbroadcast', group: 'projet' }, factsFor('projet', groups));
    assert.equal(surAtelier.allowed, false);
    assert.equal(surProjet.allowed, true);
  });
});
