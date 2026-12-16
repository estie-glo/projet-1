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
    ['muted', 2, 'edb'],
    ['rank', 2, 'policy-fact'],
    ['group_admin', 2, 'idb'],
    ['above', 3, 'idb'],
    ['setting', 3, 'edb'],
    ['blocked', 2, 'edb'],
    ['capacity', 1, 'policy-fact'],
    ['size', 2, 'idb'],
    ['has_room', 1, 'idb'],
  ],
  atoms: ['-', 'gbroadcast', 'cgroupe', 'join', 'leave', 'owner',
    'members', 'msgs', 'states', 'invite', 'kick', 'ban', 'unban',
    'admin', 'member', 'promote', 'demote', 'mute', 'unmute',
    'set', 'block', 'unblock', 'open', 'send', 'admins'],
};

module.exports = { DOMAIN };
