'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const fact = (predicate, ...terms) => ({ predicate, terms });

describe('Politique : écrire dans un groupe', function () {
  let policy;

  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  it('permet à un membre d’écrire et livre aux autres membres', function () {
    const verdict = policy.decide(
      { user: 'alice', action: 'gbroadcast', group: 'atelier' },
      [fact('member', 'atelier', 'alice'), fact('member', 'atelier', 'bob')],
    );
    assert.equal(verdict.allowed, true);
    assert.deepEqual(verdict.recipients, ['bob']);
  });

  it('refuse à un non-membre et dit quelle condition a manqué', function () {
    const verdict = policy.decide(
      { user: 'carol', action: 'gbroadcast', group: 'atelier' },
      [fact('member', 'atelier', 'alice')],
    );
    assert.equal(verdict.allowed, false);
    assert.deepEqual(verdict.obstacles.find(o => o.rule === 1 && o.depth === 0), {
      rule: 1, depth: 0, kind: 'positive-no-match',
      predicate: 'member', terms: ['atelier', 'carol'], comparison: null,
    });
  });
});
