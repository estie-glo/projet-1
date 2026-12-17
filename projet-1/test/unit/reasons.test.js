'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');
const { reasonsFor, visibleFacts } = require('../../src/common/policy/reasons');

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

describe('Étape 6 : motifs de refus', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  function motifs(user, action, group, dest, faits) {
    const request = { user, action, group, dest };
    const verdict = policy.decide(request, faits);
    assert.equal(verdict.allowed, false);
    return reasonsFor(request, verdict.obstacles, visibleFacts(user, group, faits));
  }
  const codes = liste => liste.map(r => r.code).sort();

  const CAS = [
    ['sourdine : Carol muette est informée', 'carol', 'gbroadcast', 'atelier', '-', etat({}, [fact('muted', 'atelier', 'carol')]), ['muted']],
    ['envoi réservé aux admins', 'carol', 'gbroadcast', 'atelier', '-', etat({ send: 'admins' }), ['send-restricted']],
    ['rang insuffisant pour exclure', 'carol', 'kick', 'atelier', 'bob', etat(), ['rank-required']],
    ['rang insuffisant pour mettre en sourdine', 'bob', 'mute', 'atelier', 'alice', etat(), ['rank-required']],
    ['cible déjà en sourdine', 'alice', 'mute', 'atelier', 'carol', etat({}, [fact('muted', 'atelier', 'carol')]), ['already-muted']],
    ['invitation réservée aux admins', 'carol', 'invite', 'atelier', 'dave', etat({ invite: 'admins' }), ['invite-restricted']],
    ['cible déjà membre', 'bob', 'invite', 'atelier', 'alice', etat(), ['already-member']],
    ['cible déjà invitée', 'bob', 'invite', 'atelier', 'erin', etat({}, [fact('invited', 'atelier', 'erin')]), ['already-invited']],
    ['réglage réservé aux admins', 'carol', 'set', 'atelier', '-', etat(), ['admin-required']],
    ['promotion réservée au propriétaire', 'bob', 'promote', 'atelier', 'carol', etat(), ['owner-required']],
    ['le propriétaire ne part pas', 'alice', 'leave', 'atelier', '-', etat(), ['owner-cannot-leave']],
    ['on ne se bloque pas soi-même', 'bob', 'block', '-', 'bob', [], ['self-target']],

    ['extérieur : invitation requise', 'erin', 'join', 'atelier', '-', etat({ membres: ['alice', 'bob'] }), ['invitation-required']],
    ['extérieur : groupe complet', 'erin', 'join', 'atelier', '-', etat({}, [fact('invited', 'atelier', 'erin')]), ['group-full']],
    ['extérieur banni : seul le bannissement est annoncé', 'erin', 'join', 'atelier', '-',
      etat({ membres: ['alice', 'bob'] }, [fact('invited', 'atelier', 'erin'), fact('banned', 'atelier', 'erin')]), ['banned']],
    ['extérieur : nom de groupe déjà pris', 'erin', 'cgroupe', 'atelier', '-', etat(), ['name-taken']],

    ['extérieur : consultation sans motif', 'erin', 'members', 'atelier', '-', etat(), []],
    ['extérieur : envoi sans motif', 'erin', 'gbroadcast', 'atelier', '-', etat(), []],
    ['extérieur : exclusion sans motif', 'erin', 'kick', 'atelier', 'carol', etat(), []],
    ['groupe inconnu : aucun motif', 'erin', 'join', 'projet', '-', etat(), []],
  ];

  for (const [titre, user, action, group, dest, faits, attendu] of CAS) {
    it(titre, function () {
      assert.deepEqual(codes(motifs(user, action, group, dest, faits)), attendu);
    });
  }

  it('chaque motif contient seulement un code et un message', function () {
    const liste = motifs('carol', 'gbroadcast', 'atelier', '-', etat({}, [fact('muted', 'atelier', 'carol')]));
    assert.equal(liste.length, 1);
    assert.deepEqual(Object.keys(liste[0]).sort(), ['code', 'message']);
    assert.equal(typeof liste[0].message, 'string');
  });

  it('un blocage personnel n’apparaît jamais dans les motifs', function () {
    const faits = etat({}, [fact('muted', 'atelier', 'carol'), fact('blocked', 'bob', 'carol')]);
    const texte = JSON.stringify(motifs('carol', 'gbroadcast', 'atelier', '-', faits));
    assert.equal(/bloqu|blocked/i.test(texte), false);
  });

  it('un motif n’est jamais répété', function () {
    const faits = etat({ send: 'admins' }, [fact('muted', 'atelier', 'carol')]);
    const liste = codes(motifs('carol', 'gbroadcast', 'atelier', '-', faits));
    assert.equal(new Set(liste).size, liste.length);
  });
});
