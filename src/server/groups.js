'use strict';

function newGroup(owner) {
  return {
    owner,
    members: new Set([owner]),
    roles: new Map([[owner, 'owner']]),
    muted: new Set(),
    invited: new Set(),
    banned: new Set(),
    messages: [],
    events: [],
  };
}

function createGroups() {
  const groups = new Map();
  const atelier = newGroup('alice');
  atelier.members.add('bob');
  atelier.roles.set('bob', 'member');
  groups.set('atelier', atelier);
  return groups;
}

function factsFor(name, groups) {
  const group = groups.get(name);
  if (!group) return [];
  const facts = [{ predicate: 'group', terms: [name] }];
  for (const user of group.members) {
    facts.push({ predicate: 'member', terms: [name, user] });
    facts.push({ predicate: 'role', terms: [name, user, group.roles.get(user) ?? 'member'] });
  }
  for (const user of group.muted) facts.push({ predicate: 'muted', terms: [name, user] });
  for (const user of group.invited) facts.push({ predicate: 'invited', terms: [name, user] });
  for (const user of group.banned) facts.push({ predicate: 'banned', terms: [name, user] });
  return facts;
}

module.exports = { newGroup, createGroups, factsFor };
