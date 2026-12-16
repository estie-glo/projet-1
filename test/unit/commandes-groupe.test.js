'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const fact = (predicate, ...terms) => ({ predicate, terms });
const atelier = [
  fact('group', 'atelier'),
  fact('member', 'atelier', 'alice'), fact('role', 'atelier', 'alice', 'owner'),
  fact('member', 'atelier', 'bob'), fact('role', 'atelier', 'bob', 'member'),
];

describe('Étape 2 : cgroupe, join, leave', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });
  const decide = (user, action, group, facts) => policy.decide({ user, action, group }, facts).allowed;

  it('cgroupe : accepte un nom libre', function () {
    assert.equal(decide('bob', 'cgroupe', 'projet', atelier), true);
  });
  it('cgroupe : refuse un nom déjà pris', function () {
    assert.equal(decide('bob', 'cgroupe', 'atelier', atelier), false);
  });
  it('join : Carol peut entrer dans atelier', function () {
    assert.equal(decide('carol', 'join', 'atelier', atelier), true);
  });
  it('join : refuse un membre', function () {
    assert.equal(decide('bob', 'join', 'atelier', atelier), false);
  });
  it('join : refuse un banni', function () {
    assert.equal(decide('carol', 'join', 'atelier', [...atelier, fact('banned', 'atelier', 'carol')]), false);
  });
  it('join : refuse un groupe absent', function () {
    assert.equal(decide('carol', 'join', 'projet', atelier), false);
  });
  it('leave : Bob peut quitter', function () {
    assert.equal(decide('bob', 'leave', 'atelier', atelier), true);
  });
  it('leave : refuse à Carol, qui n’est pas membre', function () {
    assert.equal(decide('carol', 'leave', 'atelier', atelier), false);
  });
  it('leave : refuse à Alice, la propriétaire', function () {
    assert.equal(decide('alice', 'leave', 'atelier', atelier), false);
  });
});
