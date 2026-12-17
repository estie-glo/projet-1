'use strict';

// Étape 3 : traduire la décision du moteur Datalog en phrase lisible.
// Les refus s'appuient sur les obstacles renvoyés par explainFalse ;
// les accords s'appuient sur les faits publics de la copie locale.

const MESSAGES = {
  'not-member': "vous n'êtes pas membre du groupe",
  muted: 'vous êtes en sourdine',
  'moderator-required': 'il faut être propriétaire ou administrateur du groupe',
  'target-protected': 'un administrateur ne peut viser ni le propriétaire ni un autre administrateur',
  'target-not-member': "la personne visée n'est pas membre du groupe",
  'self-target': 'vous ne pouvez pas vous viser vous-même',
  'unknown-action': "cette action n'est pas couverte par la politique du client",
};

const has = (facts, predicate, ...terms) => facts.some(f => f.predicate === predicate
  && f.terms.length === terms.length && f.terms.every((t, i) => t === terms[i]));

function roleOf(facts, group, user) {
  if (has(facts, 'role', group, user, 'owner')) return 'owner';
  if (has(facts, 'role', group, user, 'admin')) return 'admin';
  return has(facts, 'member', group, user) ? 'member' : null;
}

function refusalCodes(request, obstacles) {
  const { user, action, dest } = request;
  const codes = [];
  const add = code => { if (!codes.includes(code)) codes.push(code); };

  if (action === 'gbroadcast') {
    for (const o of obstacles) {
      if (o.kind === 'positive-no-match' && o.predicate === 'member' && o.terms[1] === user) add('not-member');
    }
    if (codes.length) return codes;
    for (const o of obstacles) {
      if (o.kind === 'negative-contradicted' && o.predicate === 'muted') add('muted');
    }
    return codes;
  }

  if (action === 'kick' || action === 'mute') {
    const missingRoles = obstacles.filter(o => o.kind === 'positive-no-match' && o.predicate === 'role'
      && o.terms[1] === user).map(o => o.terms[2]);
    if (missingRoles.includes('owner') && missingRoles.includes('admin')) return ['moderator-required'];
    for (const o of obstacles) {
      if (o.kind === 'comparison-false') add('self-target');
      else if (o.kind === 'positive-no-match' && o.predicate === 'member' && o.terms[1] === dest) add('target-not-member');
      else if (o.kind === 'negative-contradicted' && o.predicate === 'role' && o.terms[1] === dest) add('target-protected');
    }
    return codes;
  }
  return ['unknown-action'];
}

function approval(request, facts) {
  const role = roleOf(facts, request.group, request.user);
  if (request.action === 'gbroadcast') {
    if (role === 'owner') return 'vous êtes propriétaire du groupe';
    if (role === 'admin') return 'vous êtes administrateur du groupe';
    return 'vous êtes membre du groupe et pas en sourdine';
  }
  if (role === 'owner') return `vous êtes propriétaire du groupe et ${request.dest} en est membre`;
  return `vous êtes administrateur et ${request.dest} est un simple membre`;
}

function explain(request, verdict, facts) {
  if (verdict.allowed) return { allowed: true, codes: [], text: approval(request, facts) };
  const codes = refusalCodes(request, verdict.obstacles);
  const text = codes.length ? codes.map(code => MESSAGES[code]).join(' ; ') : 'aucune règle ne le permet';
  return { allowed: false, codes, text };
}

module.exports = { explain, refusalCodes, roleOf, MESSAGES };
