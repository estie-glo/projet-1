'use strict';
// Le vocabulaire de la politique : à compléter au fil du projet 1.
// Chaque prédicat est décrit par [nom, nombre de termes, sorte] ; les sortes sont
// 'edb', 'policy-fact', 'idb' et 'query' (voir policy.js).
const DOMAIN = {
  name: 'chat',
  predicates: [
    // Le contrat avec policy.js : ces trois lignes ne changent pas.
    ['request', 4, 'edb'],   // request(utilisateur, action, groupe, cible)
    ['allow', 4, 'query'],   // allow(utilisateur, action, groupe, cible)
    ['deliver', 1, 'query'], // deliver(destinataire)

    // Les faits que votre serveur fournit. Ajoutez les vôtres.
    ['group', 1, 'edb'],     // group(groupe)
    ['member', 2, 'edb'],    // member(groupe, utilisateur)
    ['role', 3, 'edb'],      // role(groupe, utilisateur, rôle)
    ['invited', 2, 'edb'],   // invited(groupe, utilisateur)
    ['banned', 2, 'edb'],    // banned(groupe, utilisateur)
  ],
  // Tous les symboles écrits entre guillemets dans chat.dl doivent figurer ici.
  atoms: ['-', 'gbroadcast', 'cgroupe', 'join', 'leave', 'owner',
    'members', 'msgs', 'states', 'invite', 'kick', 'ban', 'unban'],
};

module.exports = { DOMAIN };
