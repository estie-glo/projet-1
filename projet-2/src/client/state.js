'use strict';

// Étape 2 : copie locale de l'état public d'un groupe.
// La copie est un ensemble de faits Datalog, un numéro de révision et
// l'empreinte de la politique avec laquelle ces faits ont été reçus.

// Faits publics qu'un instantané peut contenir. Les préférences privées
// (blocked) restent chez le serveur et sont écartées si elles arrivent.
const PUBLIC = ['group', 'member', 'role', 'muted', 'invited', 'banned', 'setting'];

// Type d'événement -> commande qui l'a produit et qui en est l'auteur.
// joined et left sont faits par la personne elle-même (by), sans cible.
const EVENT_ACTIONS = {
  muted: { action: 'mute', target: 'dest' },
  unmuted: { action: 'unmute', target: 'dest' },
  kicked: { action: 'kick', target: 'dest' },
  invited: { action: 'invite', target: 'dest' },
  banned: { action: 'ban', target: 'dest' },
  unbanned: { action: 'unban', target: 'dest' },
  promoted: { action: 'promote', target: 'dest' },
  demoted: { action: 'demote', target: 'dest' },
  setting: { action: 'set', target: null },
  joined: { action: 'join', target: null },
  left: { action: 'leave', target: null },
};

const sameFact = (a, b) => a.predicate === b.predicate && a.terms.length === b.terms.length
  && a.terms.every((t, i) => t === b.terms[i]);

class GroupCopy {
  constructor(group, revision, policy, facts) {
    this.group = group;
    this.revision = revision;
    this.policy = String(policy);
    this.facts = facts.map(f => ({ predicate: f.predicate, terms: [...f.terms] }));
  }

  // Ne garde que les faits publics du groupe suivi.
  static fromSnapshot(snapshot) {
    const facts = (snapshot.facts ?? []).filter(f => PUBLIC.includes(f.predicate)
      && Array.isArray(f.terms) && f.terms[0] === snapshot.group);
    return new GroupCopy(snapshot.group, snapshot.revision, snapshot.policy, facts);
  }

  has(predicate, ...terms) { return this.facts.some(f => sameFact(f, { predicate, terms })); }

  members() { return this.facts.filter(f => f.predicate === 'member').map(f => f.terms[1]); }

  // Renvoie une nouvelle copie : l'ancienne reste intacte si l'événement est refusé.
  applied(event) {
    const next = new GroupCopy(this.group, event.revision, this.policy, this.facts);
    const g = this.group;
    const add = (predicate, ...terms) => { if (!next.has(predicate, ...terms)) next.facts.push({ predicate, terms }); };
    const drop = test => { next.facts = next.facts.filter(f => !test(f)); };
    const about = (user, ...predicates) => f => predicates.includes(f.predicate) && f.terms[1] === user;

    switch (event.type) {
      case 'muted': add('muted', g, event.dest); break;
      case 'unmuted': drop(about(event.dest, 'muted')); break;
      case 'joined':
        drop(about(event.by, 'invited'));
        add('member', g, event.by);
        add('role', g, event.by, 'member');
        break;
      case 'left': drop(about(event.by, 'member', 'role', 'muted')); break;
      case 'kicked': drop(about(event.dest, 'member', 'role', 'muted')); break;
      case 'invited': add('invited', g, event.dest); break;
      case 'banned':
        drop(about(event.dest, 'member', 'role', 'muted', 'invited'));
        add('banned', g, event.dest);
        break;
      case 'unbanned': drop(about(event.dest, 'banned')); break;
      case 'promoted':
        drop(about(event.dest, 'role'));
        add('role', g, event.dest, 'admin');
        break;
      case 'demoted':
        drop(about(event.dest, 'role'));
        add('role', g, event.dest, 'member');
        break;
      case 'setting':
        drop(f => f.predicate === 'setting' && f.terms[1] === event.key);
        add('setting', g, event.key, event.value);
        break;
      default:
        throw new Error(`type d'événement inconnu : ${event.type}`);
    }
    return next;
  }
}

module.exports = { GroupCopy, EVENT_ACTIONS, PUBLIC };
