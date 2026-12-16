'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const fact = (predicate, ...terms) => ({ predicate, terms });

// État de départ : Alice propriétaire, Bob membre, Carol à l'extérieur.
const atelier = [
  fact('group', 'atelier'),
  fact('member', 'atelier', 'alice'), fact('role', 'atelier', 'alice', 'owner'),
  fact('member', 'atelier', 'bob'), fact('role', 'atelier', 'bob', 'member'),
];

// [description, utilisateur, action, groupe, cible, faits en plus, décision attendue]
const CAS = [
  ['cgroupe : nom libre', 'bob', 'cgroupe', 'projet', '-', [], true],
  ['cgroupe : nom déjà pris', 'bob', 'cgroupe', 'atelier', '-', [], false],

  ['join : Carol invitée entre', 'carol', 'join', 'atelier', '-', [fact('invited', 'atelier', 'carol')], true],
  ['join : sans invitation, refus', 'carol', 'join', 'atelier', '-', [], false],
  ['join : invitée mais bannie, refus', 'carol', 'join', 'atelier', '-', [fact('invited', 'atelier', 'carol'), fact('banned', 'atelier', 'carol')], false],
  ['join : déjà membre, refus', 'bob', 'join', 'atelier', '-', [fact('invited', 'atelier', 'bob')], false],
  ['join : groupe absent, refus', 'carol', 'join', 'projet', '-', [], false],

  ['leave : Bob quitte', 'bob', 'leave', 'atelier', '-', [], true],
  ['leave : Carol, non membre', 'carol', 'leave', 'atelier', '-', [], false],
  ['leave : Alice propriétaire', 'alice', 'leave', 'atelier', '-', [], false],

  ['members : Bob membre', 'bob', 'members', 'atelier', '-', [], true],
  ['members : Carol extérieure', 'carol', 'members', 'atelier', '-', [], false],
  ['msgs : Bob membre', 'bob', 'msgs', 'atelier', '-', [], true],
  ['msgs : Carol extérieure', 'carol', 'msgs', 'atelier', '-', [], false],
  ['states : Bob membre', 'bob', 'states', 'atelier', '-', [], true],
  ['states : Carol extérieure', 'carol', 'states', 'atelier', '-', [], false],
  ['consultation : kick n’est pas une consultation', 'bob', 'kick', 'atelier', '-', [], false],

  ['invite : Bob invite Carol', 'bob', 'invite', 'atelier', 'carol', [], true],
  ['invite : cible déjà membre', 'bob', 'invite', 'atelier', 'alice', [], false],
  ['invite : cible déjà invitée', 'bob', 'invite', 'atelier', 'carol', [fact('invited', 'atelier', 'carol')], false],
  ['invite : cible bannie', 'bob', 'invite', 'atelier', 'carol', [fact('banned', 'atelier', 'carol')], false],
  ['invite : Carol non membre', 'carol', 'invite', 'atelier', 'dave', [], false],

  ['kick : Alice exclut Bob', 'alice', 'kick', 'atelier', 'bob', [], true],
  ['kick : Bob exclut Alice', 'bob', 'kick', 'atelier', 'alice', [], false],
  ['kick : Alice s’exclut elle-même', 'alice', 'kick', 'atelier', 'alice', [], false],
  ['kick : cible non membre', 'alice', 'kick', 'atelier', 'carol', [], false],

  ['ban : Alice bannit Bob', 'alice', 'ban', 'atelier', 'bob', [], true],
  ['ban : Alice bannit Carol', 'alice', 'ban', 'atelier', 'carol', [], true],
  ['ban : déjà banni', 'alice', 'ban', 'atelier', 'carol', [fact('banned', 'atelier', 'carol')], false],
  ['ban : Bob bannit Alice', 'bob', 'ban', 'atelier', 'alice', [], false],
  ['ban : Alice se bannit', 'alice', 'ban', 'atelier', 'alice', [], false],

  ['unban : Alice lève le ban de Carol', 'alice', 'unban', 'atelier', 'carol', [fact('banned', 'atelier', 'carol')], true],
  ['unban : cible non bannie', 'alice', 'unban', 'atelier', 'carol', [], false],
  ['unban : Bob n’est pas propriétaire', 'bob', 'unban', 'atelier', 'carol', [fact('banned', 'atelier', 'carol')], false],
];

describe('Étape 2 : règles des commandes de groupe', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  for (const [titre, user, action, group, dest, extra, attendu] of CAS) {
    it(`${titre} → ${attendu ? 'autorisé' : 'refusé'}`, function () {
      const verdict = policy.decide({ user, action, group, dest }, [...atelier, ...extra]);
      assert.equal(verdict.allowed, attendu);
    });
  }
});
