'use strict';

// Étape 2 : copie locale de l'état public d'un groupe.
// La copie est un ensemble de faits Datalog et un numéro de révision.

const EVENT_ACTIONS = { muted: 'mute', kicked: 'kick' };

const sameFact = (a, b) => a.predicate === b.predicate && a.terms.length === b.terms.length
  && a.terms.every((t, i) => t === b.terms[i]);

class GroupCopy {
  constructor(group, revision, facts) {
    this.group = group;
    this.revision = revision;
    this.facts = facts.map(f => ({ predicate: f.predicate, terms: [...f.terms] }));
  }

  // Ne garde que les faits du groupe suivi : un instantané ne doit pas
  // pouvoir glisser des faits privés (blocked) ou d'un autre groupe.
  static fromSnapshot(snapshot) {
    const facts = snapshot.facts.filter(f => ['member', 'role', 'muted'].includes(f.predicate)
      && f.terms[0] === snapshot.group);
    return new GroupCopy(snapshot.group, snapshot.revision, facts);
  }

  has(fact) { return this.facts.some(f => sameFact(f, fact)); }

  // Renvoie une nouvelle copie : l'ancienne reste intacte si l'événement est refusé.
  applied(event) {
    const next = new GroupCopy(this.group, event.revision, this.facts);
    const { dest } = event;
    if (event.type === 'muted') {
      const fact = { predicate: 'muted', terms: [this.group, dest] };
      if (!next.has(fact)) next.facts.push(fact);
    } else if (event.type === 'kicked') {
      next.facts = next.facts.filter(f => !(['member', 'role', 'muted'].includes(f.predicate) && f.terms[1] === dest));
    } else {
      throw new Error(`type d'événement inconnu : ${event.type}`);
    }
    return next;
  }
}

module.exports = { GroupCopy, EVENT_ACTIONS };
