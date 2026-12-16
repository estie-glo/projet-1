'use strict';
const DOMAIN = {
  name: 'chat',
  predicates: [
    ['request', 4, 'edb'],
    ['allow', 4, 'query'],
    ['deliver', 1, 'query'],

    ['group', 1, 'edb'],
    ['member', 2, 'edb'],
    ['role', 3, 'edb'],
    ['invited', 2, 'edb'],
    ['banned', 2, 'edb'],
  ],
  atoms: ['-', 'gbroadcast', 'cgroupe', 'join', 'leave', 'owner',
    'members', 'msgs', 'states', 'invite', 'kick', 'ban', 'unban'],
};

module.exports = { DOMAIN };
