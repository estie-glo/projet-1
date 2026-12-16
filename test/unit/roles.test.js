'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const fact = (predicate, ...terms) => ({ predicate, terms });
const membre = (user, role) => [fact('member', 'atelier', user), fact('role', 'atelier', user, role)];

const groupe = [
  fact('group', 'atelier'),
  ...membre('alice', 'owner'),
  ...membre('bob', 'admin'),
  ...membre('carol', 'member'),
  ...membre('dave', 'admin'),
];
const muet = user => fact('muted', 'atelier', user);
const banni = user => fact('banned', 'atelier', user);

const CAS = [
  ['promote : Alice promeut Carol', 'alice', 'promote', 'carol', [], true],
  ['promote : Bob est déjà admin', 'alice', 'promote', 'bob', [], false],
  ['promote : un admin ne promeut pas', 'bob', 'promote', 'carol', [], false],
  ['promote : Alice ne se promeut pas', 'alice', 'promote', 'alice', [], false],

  ['demote : Alice rétrograde Bob', 'alice', 'demote', 'bob', [], true],
  ['demote : on ne rétrograde pas le propriétaire', 'alice', 'demote', 'alice', [], false],
  ['demote : Carol est déjà simple membre', 'alice', 'demote', 'carol', [], false],
  ['demote : un admin ne rétrograde pas', 'bob', 'demote', 'dave', [], false],

  ['mute : Bob (admin) met Carol en sourdine', 'bob', 'mute', 'carol', [], true],
  ['mute : Bob ne touche pas Alice', 'bob', 'mute', 'alice', [], false],
  ['mute : deux admins, même rang', 'bob', 'mute', 'dave', [], false],
  ['mute : Alice met Bob en sourdine', 'alice', 'mute', 'bob', [], true],
  ['mute : un simple membre ne peut pas', 'carol', 'mute', 'bob', [], false],
  ['mute : déjà en sourdine', 'bob', 'mute', 'carol', [muet('carol')], false],

  ['unmute : Bob lève la sourdine de Carol', 'bob', 'unmute', 'carol', [muet('carol')], true],
  ['unmute : Carol n’est pas en sourdine', 'bob', 'unmute', 'carol', [], false],
  ['unmute : un simple membre ne peut pas', 'carol', 'unmute', 'dave', [muet('dave')], false],

  ['kick : Alice exclut un admin', 'alice', 'kick', 'bob', [], true],
  ['kick : un admin exclut un simple membre', 'bob', 'kick', 'carol', [], true],
  ['kick : deux admins, même rang', 'bob', 'kick', 'dave', [], false],
  ['kick : un admin n’exclut pas le propriétaire', 'bob', 'kick', 'alice', [], false],
  ['kick : un simple membre ne peut pas', 'carol', 'kick', 'bob', [], false],

  ['ban : Alice bannit un simple membre', 'alice', 'ban', 'carol', [], true],
  ['ban : on ne bannit pas un admin', 'alice', 'ban', 'bob', [], false],
  ['ban : on ne se bannit pas', 'alice', 'ban', 'alice', [], false],
  ['ban : un admin ne peut pas bannir', 'bob', 'ban', 'carol', [], false],

  ['unban : un admin lève un bannissement', 'bob', 'unban', 'erin', [banni('erin')], true],
  ['unban : un simple membre ne peut pas', 'carol', 'unban', 'erin', [banni('erin')], false],

  ['gbroadcast : un membre non muet écrit', 'carol', 'gbroadcast', '-', [], true],
  ['gbroadcast : un membre muet est refusé', 'carol', 'gbroadcast', '-', [muet('carol')], false],
  ['gbroadcast : un admin muet écrit quand même', 'bob', 'gbroadcast', '-', [muet('bob')], true],
  ['gbroadcast : promue, Carol écrit malgré le fait muted', 'carol', 'gbroadcast', '-',
    [muet('carol'), fact('role', 'atelier', 'carol', 'admin')], true],
];

describe('Étape 4 : rôles, rangs et sourdine', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  for (const [titre, user, action, dest, extra, attendu] of CAS) {
    it(`${titre} → ${attendu ? 'autorisé' : 'refusé'}`, function () {
      const faits = extra.some(f => f.predicate === 'role' && f.terms[1] === user)
        ? [...groupe.filter(f => !(f.predicate === 'role' && f.terms[1] === user)), ...extra]
        : [...groupe, ...extra];
      const verdict = policy.decide({ user, action, group: 'atelier', dest }, faits);
      assert.equal(verdict.allowed, attendu);
    });
  }

  it('un membre muet reçoit quand même les messages', function () {
    const verdict = policy.decide({ user: 'alice', action: 'gbroadcast', group: 'atelier' }, [...groupe, muet('carol')]);
    assert.equal(verdict.recipients.includes('carol'), true);
  });
});
