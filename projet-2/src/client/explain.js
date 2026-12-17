'use strict';

// Étape 3 : traduire la décision du moteur Datalog en phrase lisible, et
// savoir quand le client ne peut pas décider seul.

const PRIVATE = ['blocked'];

const MESSAGES = {
  'not-member': "vous n'êtes pas membre de ce groupe",
  muted: 'vous êtes en sourdine dans ce groupe',
  'send-restricted': "l'envoi est réservé aux administrateurs de ce groupe",
  'rank-required': 'il faut être propriétaire ou administrateur, avec un rang supérieur à celui de la cible',
  'target-protected': 'cette personne ne peut pas être visée par cette action',
  'target-not-member': "la personne visée n'est pas membre de ce groupe",
  'self-target': 'cette action ne peut pas vous viser vous-même',
  'already-member': 'vous êtes déjà membre de ce groupe',
  banned: 'vous êtes banni de ce groupe',
  'invitation-required': 'il faut une invitation pour entrer dans ce groupe',
  'group-full': 'le groupe est complet',
  'owner-cannot-leave': 'le propriétaire ne peut pas quitter le groupe',
};

// Prédicats qui disent « il faut un rôle » quand ils manquent pour l'auteur.
const ROLE_PREDICATES = ['role', 'can_moderate', 'above', 'group_admin'];

function refusalCodes(request, obstacles) {
  const { user, dest } = request;
  const top = obstacles.filter(o => o.depth === 0);
  const all = obstacles;
  const codes = [];
  const add = code => { if (!codes.includes(code)) codes.push(code); };

  // Ne pas être membre explique tout le reste : on le dit seul.
  if (top.some(o => o.kind === 'positive-no-match' && o.predicate === 'member' && o.terms[1] === user)
    && request.action !== 'join') return ['not-member'];

  for (const o of all) {
    const negative = o.kind === 'negative-contradicted';
    const missing = o.kind === 'positive-no-match';
    if (negative && o.predicate === 'muted' && o.terms[1] === user) add('muted');
    else if (negative && o.predicate === 'setting' && o.terms[1] === 'send') add('send-restricted');
    else if (negative && o.predicate === 'role' && o.terms[1] === dest) add('target-protected');
    else if (negative && o.predicate === 'role' && o.terms[1] === user && o.terms[2] === 'owner'
      && request.action === 'leave') add('owner-cannot-leave');
    else if (negative && o.predicate === 'member' && o.terms[1] === user) add('already-member');
    else if (negative && o.predicate === 'banned' && o.terms[1] === user) add('banned');
    else if (missing && o.predicate === 'invited' && o.terms[1] === user) add('invitation-required');
    else if (missing && o.predicate === 'has_room') add('group-full');
    else if (missing && o.predicate === 'member' && o.terms[1] === dest && dest !== '-') add('target-not-member');
    else if (o.kind === 'comparison-false') add('self-target');
  }
  // Pour publier, la sourdine ou le réglage d'envoi sont la vraie cause ;
  // l'absence de rôle d'administrateur n'est que l'autre voie, non prise.
  const sending = codes.filter(c => c === 'muted' || c === 'send-restricted');
  if (sending.length) return sending;
  // Un rôle manquant pour l'auteur, alors qu'aucune autre cause n'est trouvée.
  const roleMissing = top.some(o => o.kind === 'positive-no-match' && ROLE_PREDICATES.includes(o.predicate)
    && o.terms[1] === user);
  if (roleMissing && !codes.some(c => ['self-target', 'target-not-member', 'target-protected'].includes(c))) {
    return ['rank-required'];
  }
  return codes;
}

function explain(request, verdict) {
  if (verdict.allowed) return { allowed: true, codes: [], text: '' };
  const codes = refusalCodes(request, verdict.obstacles);
  const text = codes.length ? codes.map(code => MESSAGES[code]).join(' ; ') : 'aucune règle ne le permet';
  return { allowed: false, codes, text };
}

// Lecture simple du texte des règles : pour chaque prédicat de tête, les
// prédicats cités dans les corps. Sert à savoir si une décision dépend
// d'une donnée privée que le client ne reçoit pas.
function ruleGraph(source) {
  const rules = [];
  for (const raw of source.split(/\.\s*(?:\n|$)/)) {
    const text = raw.trim();
    if (!text.includes(':-')) continue;
    const [head, body] = text.split(':-');
    const name = /^\s*([a-z_]+)\(/.exec(head)?.[1];
    if (!name) continue;
    const uses = [...body.matchAll(/([a-z_]+)\(/g)].map(m => m[1]).filter(p => !['not', 'count'].includes(p));
    rules.push({ name, head: head.trim(), uses });
  }
  return rules;
}

function needsPrivateData(source, action) {
  const rules = ruleGraph(source);
  const seen = new Set();
  const stack = rules.filter(r => r.name === 'allow' && r.head.includes(`"${action}"`)).flatMap(r => r.uses);
  while (stack.length) {
    const p = stack.pop();
    if (PRIVATE.includes(p)) return p;
    if (seen.has(p)) continue;
    seen.add(p);
    for (const r of rules) if (r.name === p) stack.push(...r.uses);
  }
  return null;
}

function coversAction(source, action) {
  return ruleGraph(source).some(r => r.name === 'allow' && r.head.includes(`"${action}"`));
}

module.exports = { explain, refusalCodes, needsPrivateData, coversAction, MESSAGES, PRIVATE };
