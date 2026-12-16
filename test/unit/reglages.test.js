'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const fact = (predicate, ...terms) => ({ predicate, terms });
const membre = (user, role) => [fact('member', 'atelier', user), fact('role', 'atelier', user, role)];

function etat({ join = 'invite', send = 'all', invite = 'all', membres = ['alice', 'bob', 'carol'] } = {}, extra = []) {
  const roles = { alice: 'owner', bob: 'admin', carol: 'member', dave: 'member' };
  return [
    fact('group', 'atelier'),
    fact('setting', 'atelier', 'join', join),
    fact('setting', 'atelier', 'send', send),
    fact('setting', 'atelier', 'invite', invite),
    ...membres.flatMap(user => membre(user, roles[user])),
    ...extra,
  ];
}

const DEUX = ['alice', 'bob'];

const CAS = [
  ['set : Alice (propriétaire) règle', 'alice', 'set', 'atelier', '-', etat(), true],
  ['set : Bob (admin) règle', 'bob', 'set', 'atelier', '-', etat(), true],
  ['set : Carol (simple membre) est refusée', 'carol', 'set', 'atelier', '-', etat(), false],

  ['send=all : Carol écrit', 'carol', 'gbroadcast', 'atelier', '-', etat({ send: 'all' }), true],
  ['send=admins : Carol est refusée', 'carol', 'gbroadcast', 'atelier', '-', etat({ send: 'admins' }), false],
  ['send=admins : Bob (admin) écrit', 'bob', 'gbroadcast', 'atelier', '-', etat({ send: 'admins' }), true],

  ['invite=all : Carol invite Erin', 'carol', 'invite', 'atelier', 'erin', etat({ invite: 'all' }), true],
  ['invite=admins : Carol est refusée', 'carol', 'invite', 'atelier', 'erin', etat({ invite: 'admins' }), false],
  ['invite=admins : Bob (admin) invite Erin', 'bob', 'invite', 'atelier', 'erin', etat({ invite: 'admins' }), true],
  ['invite=admins : Bob n’invite pas un membre', 'bob', 'invite', 'atelier', 'carol', etat({ invite: 'admins' }), false],

  ['join open : Erin entre sans invitation', 'erin', 'join', 'atelier', '-', etat({ join: 'open', membres: DEUX }), true],
  ['join open : Erin bannie est refusée', 'erin', 'join', 'atelier', '-', etat({ join: 'open', membres: DEUX }, [fact('banned', 'atelier', 'erin')]), false],
  ['join open : un membre est refusé', 'bob', 'join', 'atelier', '-', etat({ join: 'open', membres: DEUX }), false],
  ['join invite : sans invitation, refus', 'erin', 'join', 'atelier', '-', etat({ join: 'invite', membres: DEUX }), false],
  ['join invite : avec invitation, entrée', 'erin', 'join', 'atelier', '-', etat({ join: 'invite', membres: DEUX }, [fact('invited', 'atelier', 'erin')]), true],
  ['join invite : invitée mais bannie', 'erin', 'join', 'atelier', '-', etat({ join: 'invite', membres: DEUX }, [fact('invited', 'atelier', 'erin'), fact('banned', 'atelier', 'erin')]), false],

  ['capacité : à deux membres, la dernière place', 'erin', 'join', 'atelier', '-',
    etat({ join: 'invite', membres: ['alice', 'bob'] }, [fact('invited', 'atelier', 'erin')]), true],
  ['capacité : à trois membres, le groupe est plein', 'dave', 'join', 'atelier', '-',
    etat({ join: 'invite' }, [fact('invited', 'atelier', 'dave')]), false],
  ['capacité : plein aussi en mode open', 'dave', 'join', 'atelier', '-', etat({ join: 'open' }), false],
  ['capacité : les membres d’un autre groupe ne comptent pas', 'erin', 'join', 'atelier', '-',
    etat({ join: 'open', membres: ['alice', 'bob'] }, [
      fact('group', 'projet'), fact('member', 'projet', 'a'), fact('member', 'projet', 'b'),
      fact('member', 'projet', 'c'), fact('member', 'projet', 'd'),
    ]), true],

  ['block : Bob bloque Alice', 'bob', 'block', '-', 'alice', [], true],
  ['block : on ne se bloque pas', 'bob', 'block', '-', 'bob', [], false],
  ['unblock : Bob débloque Alice', 'bob', 'unblock', '-', 'alice', [], true],
  ['unblock : on ne se débloque pas', 'bob', 'unblock', '-', 'bob', [], false],
];

describe('Étape 5 : réglages, capacité et blocages', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  for (const [titre, user, action, group, dest, faits, attendu] of CAS) {
    it(`${titre} → ${attendu ? 'autorisé' : 'refusé'}`, function () {
      const verdict = policy.decide({ user, action, group, dest }, faits);
      assert.equal(verdict.allowed, attendu);
    });
  }

  const envoyer = (user, extra) =>
    policy.decide({ user, action: 'gbroadcast', group: 'atelier' }, etat({}, extra)).recipients.sort();

  it('avant le blocage, Alice est remise à Bob et Carol', function () {
    assert.deepEqual(envoyer('alice', []), ['bob', 'carol']);
  });
  it('après le blocage par Bob, seule Carol reçoit', function () {
    assert.deepEqual(envoyer('alice', [fact('blocked', 'bob', 'alice')]), ['carol']);
  });
  it('le blocage de Bob n’empêche pas Bob d’écrire à Alice', function () {
    assert.deepEqual(envoyer('bob', [fact('blocked', 'bob', 'alice')]), ['alice', 'carol']);
  });
  it('le blocage n’enlève pas à Alice le droit d’écrire', function () {
    const verdict = policy.decide({ user: 'alice', action: 'gbroadcast', group: 'atelier' },
      etat({}, [fact('blocked', 'bob', 'alice'), fact('blocked', 'carol', 'alice')]));
    assert.equal(verdict.allowed, true);
    assert.deepEqual(verdict.recipients, []);
  });
});
