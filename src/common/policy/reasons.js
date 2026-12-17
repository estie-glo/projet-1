'use strict';

const MESSAGES = {
  muted: 'Vous êtes en sourdine dans ce groupe.',
  'send-restricted': "L'envoi est réservé aux administrateurs de ce groupe.",
  'invite-restricted': 'Seuls les administrateurs peuvent inviter dans ce groupe.',
  'admin-required': 'Il faut être administrateur du groupe.',
  'owner-required': 'Seul le propriétaire du groupe peut faire cela.',
  'rank-required': 'Il faut un rang supérieur à celui de la cible.',
  'already-muted': 'Cette personne est déjà en sourdine.',
  'already-member': 'Cette personne est déjà membre du groupe.',
  'already-invited': 'Cette personne est déjà invitée.',
  'target-protected': 'Cette personne ne peut pas être visée par cette action.',
  'invitation-required': 'Il faut une invitation pour entrer dans ce groupe.',
  banned: 'Vous êtes banni de ce groupe.',
  'group-full': 'Le groupe est complet.',
  'owner-cannot-leave': 'Le propriétaire ne peut pas quitter le groupe.',
  'name-taken': 'Ce nom de groupe est déjà utilisé.',
  'self-target': 'Cette action ne peut pas vous viser vous-même.',
};

const OUTSIDER_CODES = ['banned', 'invitation-required', 'group-full', 'name-taken', 'self-target'];

const isUser = (o, request) => o.terms[1] === request.user;
const isTarget = (o, request) => o.terms[1] === request.dest;

const RULES = [
  { actions: ['gbroadcast'], kind: 'negative-contradicted', predicate: 'muted', code: 'muted' },
  { actions: ['gbroadcast'], kind: 'negative-contradicted', predicate: 'setting', code: 'send-restricted' },

  { actions: ['invite'], kind: 'negative-contradicted', predicate: 'setting', code: 'invite-restricted' },
  { actions: ['invite'], kind: 'negative-contradicted', predicate: 'member', code: 'already-member' },
  { actions: ['invite'], kind: 'negative-contradicted', predicate: 'invited', code: 'already-invited' },

  { actions: ['set', 'unmute', 'unban'], kind: 'positive-no-match', predicate: 'group_admin', code: 'admin-required' },

  { actions: ['promote', 'demote', 'ban'], kind: 'positive-no-match', predicate: 'role', code: 'owner-required',
    when: (o, request) => isUser(o, request) && o.terms[2] === 'owner' },
  { actions: ['promote', 'demote'], kind: 'positive-no-match', predicate: 'role', code: 'target-protected',
    when: isTarget },
  { actions: ['ban'], kind: 'negative-contradicted', predicate: 'role', code: 'target-protected', when: isTarget },
  { actions: ['ban', 'block', 'unblock'], kind: 'comparison-false', code: 'self-target' },

  { actions: ['kick', 'mute'], kind: 'positive-no-match', predicate: 'above', code: 'rank-required' },
  { actions: ['mute'], kind: 'negative-contradicted', predicate: 'muted', code: 'already-muted' },

  { actions: ['join'], kind: 'negative-contradicted', predicate: 'banned', code: 'banned', when: isUser },
  { actions: ['join'], kind: 'negative-contradicted', predicate: 'member', code: 'already-member' },
  { actions: ['join'], kind: 'positive-no-match', predicate: 'invited', code: 'invitation-required', when: isUser },
  { actions: ['join'], kind: 'positive-no-match', predicate: 'has_room', code: 'group-full' },

  { actions: ['leave'], kind: 'negative-contradicted', predicate: 'role', code: 'owner-cannot-leave',
    when: (o, request) => isUser(o, request) && o.terms[2] === 'owner' },

  { actions: ['cgroupe'], kind: 'negative-contradicted', predicate: 'group', code: 'name-taken' },
];

const sameFact = (a, b) => a.predicate === b.predicate && a.terms.length === b.terms.length
  && a.terms.every((term, index) => term === b.terms[index]);

function visibleFacts(user, group, facts) {
  const isMember = facts.some(f => f.predicate === 'member' && f.terms[0] === group && f.terms[1] === user);
  if (isMember) return facts;
  return facts.filter(f => f.predicate === 'group' || (['banned', 'invited'].includes(f.predicate) && f.terms[1] === user));
}

function reasonsFor(request, obstacles, visible) {
  const top = obstacles.filter(o => o.depth === 0);
  if (top.some(o => o.kind === 'positive-no-match' && o.predicate === 'group')) return [];
  const isMember = visible.some(f => f.predicate === 'member' && f.terms[0] === request.group && f.terms[1] === request.user);
  const codes = [];
  for (const obstacle of top) {
    for (const rule of RULES) {
      if (!rule.actions.includes(request.action) || rule.kind !== obstacle.kind) continue;
      if (rule.predicate && rule.predicate !== obstacle.predicate) continue;
      if (rule.when && !rule.when(obstacle, request)) continue;
      if (obstacle.kind === 'negative-contradicted'
        && !visible.some(f => sameFact(f, { predicate: obstacle.predicate, terms: obstacle.terms }))) continue;
      if (!isMember && !OUTSIDER_CODES.includes(rule.code)) continue;
      if (!codes.includes(rule.code)) codes.push(rule.code);
    }
  }
  const banned = visible.some(f => f.predicate === 'banned' && f.terms[0] === request.group && f.terms[1] === request.user);
  const final = request.action === 'join' && banned ? ['banned'] : codes;
  return final.map(code => ({ code, message: MESSAGES[code] }));
}

module.exports = { reasonsFor, visibleFacts };
