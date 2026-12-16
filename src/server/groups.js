'use strict';
// État des groupes du serveur et description de cet état pour le moteur Datalog.

function newGroup(owner) {
  return {
    owner,
    members: new Set([owner]),
    roles: new Map([[owner, 'owner']]), // un seul rôle par membre : owner, admin ou member
    invited: new Set(),
    banned: new Set(),
    messages: [],
    events: [],
  };
}

// Groupes présents au démarrage : atelier, dont Alice est propriétaire, avec Bob comme membre.
function createGroups() {
  const groups = new Map();
  const atelier = newGroup('alice');
  atelier.members.add('bob');
  atelier.roles.set('bob', 'member');
  groups.set('atelier', atelier);
  return groups;
}

// Les faits (EDB) qui décrivent un groupe. Un groupe inconnu ne produit aucun fait.
function factsFor(name, groups) {
  const group = groups.get(name);
  if (!group) return [];
  const facts = [{ predicate: 'group', terms: [name] }];
  for (const user of group.members) {
    facts.push({ predicate: 'member', terms: [name, user] });
    facts.push({ predicate: 'role', terms: [name, user, group.roles.get(user) ?? 'member'] });
  }
  for (const user of group.invited) facts.push({ predicate: 'invited', terms: [name, user] });
  for (const user of group.banned) facts.push({ predicate: 'banned', terms: [name, user] });
  return facts;
}

module.exports = { newGroup, createGroups, factsFor };
