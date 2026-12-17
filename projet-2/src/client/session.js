'use strict';
const crypto = require('node:crypto');
const { Policy } = require('../common/policy/policy');
const { GroupCopy, EVENT_ACTIONS } = require('./state');
const { explain, needsPrivateData, coversAction } = require('./explain');

const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const short = value => `${String(value).slice(0, 12)}…`;

// Logique du client, sans réseau. Chaque message du serveur passe par
// handle() ; les demandes à envoyer sortent par send(), les lignes à
// afficher par log(). La même classe sert au fichier, au rejeu et au TCP.
class ClientSession {
  constructor({ user, groups = ['atelier'], send = () => {}, log = () => {} }) {
    this.user = user;
    this.groups = [...groups];        // groupes suivis : un instantané est demandé pour chacun
    this.send = send;
    this.log = log;
    this.announced = null;            // { id, fingerprint } de server-hello
    this.policy = null;               // politique vérifiée (étape 1)
    this.unavailable = 'politique pas encore vérifiée';
    this.copies = new Map();          // groupe -> { copy, suspended, denied } (étape 2)
    this.pendingFacts = [];           // groupes dont l'instantané est demandé
    this.incidents = [];              // incohérences signalées (étape 4)
    this.rejected = [];               // vérifications de politique échouées
  }

  request(action, extra = {}) { this.send({ sender: this.user, action, ...extra }); }

  entry(group) {
    if (!this.copies.has(group)) this.copies.set(group, { copy: null, suspended: null, denied: false });
    return this.copies.get(group);
  }

  async handle(message) {
    switch (message?.action) {
      case 'server-hello': return this.onHello(message);
      case 'policy-ok': return this.onPolicy(message);
      case 'facts-ok': return this.onFacts(message);
      case 'facts-denied': return this.onFactsDenied(message);
      case 'event': return this.onEvent(message);
      case 'message': return this.log(`[${message.group}] ${message.sender} : ${message.msg}`);
      default:
        if (message?.status) return this.log(`Serveur : ${JSON.stringify(message)}`);
        return this.log(`Message ignoré : ${JSON.stringify(message)}`);
    }
  }

  // ---------- Étape 1 : la politique annoncée, reçue et chargée doit être la même.

  onHello(message) {
    if (message.sender !== this.user) {
      return this.refusePolicy(`le serveur accueille ${message.sender}, pas ${this.user}`);
    }
    const id = message.policy?.id;
    const fingerprint = message.policy?.fingerprint;
    if (!id || !fingerprint) return this.refusePolicy('server-hello sans politique annoncée');
    const changed = this.announced && (this.announced.id !== id || this.announced.fingerprint !== String(fingerprint));
    this.announced = { id, fingerprint: String(fingerprint) };
    if (changed) {
      this.dropPolicy('nouvelle politique annoncée, en attente de vérification');
      for (const entry of this.copies.values()) entry.suspended = 'politique changée, instantané à redemander';
      this.log(`Nouvelle politique annoncée : ${id} (${short(fingerprint)}). Décisions locales suspendues.`);
    } else {
      this.log(`Connecté en tant que ${this.user}. Politique annoncée : ${id} (${short(fingerprint)}).`);
    }
    this.request('policy');
  }

  dropPolicy(reason) {
    this.policy?.close();
    this.policy = null;
    this.unavailable = reason;
  }

  refusePolicy(reason) {
    this.dropPolicy(`vérification de la politique échouée : ${reason}`);
    this.rejected.push(reason);
    this.log(`POLITIQUE REFUSÉE : ${reason}. Décisions locales indisponibles.`);
  }

  async onPolicy(message) {
    if (!this.announced) return this.refusePolicy('policy-ok reçu avant server-hello');
    const { id, fingerprint, source, domain } = message;
    if (id !== this.announced.id || String(fingerprint) !== this.announced.fingerprint) {
      return this.refusePolicy('la politique publiée ne correspond pas à celle annoncée dans server-hello');
    }
    if (typeof source !== 'string' || sha256(source) !== message.sha256) {
      return this.refusePolicy('le SHA-256 du texte reçu ne correspond pas au champ sha256');
    }
    let policy;
    try { policy = await Policy.load(domain, source, id); } catch (error) {
      return this.refusePolicy(`le moteur refuse la politique (domaine incomplet ou texte invalide) : ${error.message}`);
    }
    if (String(policy.fingerprint) !== this.announced.fingerprint) {
      policy.close();
      return this.refusePolicy("l'empreinte calculée par le moteur diffère de l'empreinte annoncée");
    }
    this.dropPolicy(null);
    this.policy = policy;
    this.unavailable = null;
    this.log(`Politique ${id} vérifiée (SHA-256 ${short(message.sha256)}, empreinte moteur ${short(policy.fingerprint)}).`);
    for (const group of this.groups) this.askFacts(group);
  }

  // ---------- Étape 2 : un état par groupe, avec sa révision et son empreinte.

  askFacts(group) {
    if (this.pendingFacts.includes(group)) return;
    this.pendingFacts.push(group);
    this.request('facts', { group });
  }

  onFacts(message) {
    const { group } = message;
    this.pendingFacts = this.pendingFacts.filter(g => g !== group);
    if (!this.policy) return this.log(`Instantané de ${group} ignoré : ${this.unavailable}.`);
    if (String(message.policy) !== String(this.policy.fingerprint)) {
      return this.log(`Instantané de ${group} ignoré : il cite une autre politique (${short(message.policy)}).`);
    }
    if (!Number.isInteger(message.revision)) return this.log(`Instantané de ${group} ignoré : révision absente.`);
    const entry = this.entry(group);
    entry.copy = GroupCopy.fromSnapshot(message);
    entry.suspended = null;
    entry.denied = false;
    if (!this.groups.includes(group)) this.groups.push(group);
    this.log(`Copie locale de ${group} : révision ${entry.copy.revision}, ${entry.copy.facts.length} faits publics.`);
  }

  onFactsDenied(message) {
    const group = message.group ?? this.pendingFacts.shift();
    this.pendingFacts = this.pendingFacts.filter(g => g !== group);
    if (group) this.entry(group).denied = true;
    this.log(`Instantané de ${group ?? '?'} refusé par le serveur (${message.code ?? 'not-allowed'}).`);
  }

  // ---------- Étapes 2 et 4 : ordre des révisions, puis contrôle avant application.

  unverifiable(event, reason, { resync = true } = {}) {
    this.log(`Vérification indisponible pour ${event.group} révision ${event.revision} : ${reason}.`
      + (resync ? ' Nouvel instantané demandé.' : ''));
    if (resync && this.policy) {
      this.entry(event.group).suspended = reason;
      this.askFacts(event.group);
    }
  }

  onEvent(event) {
    const { group } = event;
    if (!this.policy) return this.unverifiable(event, this.unavailable, { resync: false });
    if (String(event.policy) !== String(this.policy.fingerprint)) {
      return this.unverifiable(event, `l'événement cite une autre politique (${short(event.policy)})`);
    }
    const entry = this.entry(group);
    if (!entry.copy) return this.unverifiable(event, "aucun instantané de ce groupe n'a encore été reçu");
    if (entry.suspended) return this.log(`Événement ${group} révision ${event.revision} ignoré : en attente d'un instantané (${entry.suspended}).`);

    const expected = entry.copy.revision + 1;
    if (event.revision < expected) {
      return this.log(`Événement ${group} révision ${event.revision} déjà appliqué, doublon ignoré.`);
    }
    if (event.revision > expected) {
      return this.unverifiable(event, `révision manquante (${expected} attendue, ${event.revision} reçue)`);
    }

    const mapping = EVENT_ACTIONS[event.type];
    if (!mapping) return this.unverifiable(event, `type d'événement inconnu « ${event.type} »`);
    if (!coversAction(this.policy.source, mapping.action)) {
      return this.unverifiable(event, `la politique ne décrit pas l'action ${mapping.action}`);
    }

    // La demande reconstituée est évaluée sur la copie d'AVANT l'événement.
    const request = { user: event.by, action: mapping.action, group, dest: mapping.target ? event[mapping.target] : '-' };
    const verdict = this.policy.decide(request, entry.copy.facts);
    const what = describe(event);
    if (verdict.allowed) {
      entry.copy = entry.copy.applied(event);
      this.log(`Révision ${event.revision} de ${group} appliquée : ${what}.`);
      return;
    }
    const reason = explain(request, verdict).text;
    this.incidents.push({ group, revision: event.revision, event, reason });
    this.log(`INCOHÉRENCE ${group} révision ${event.revision} : ${what}, mais la politique le refuse (${reason}). `
      + `Événement non appliqué, copie conservée à la révision ${entry.copy.revision}.`);
  }

  // ---------- Étape 3 : décision locale, sans aucun message réseau.

  why(line) {
    const [cmd, action, group = this.groups[0], target] = line.split(';').map(s => s.trim());
    if (cmd !== 'why' || !action) return 'Syntaxe : why;action;groupe[;cible]';
    if (!this.policy) return `Décision indisponible : ${this.unavailable}.`;
    if (!coversAction(this.policy.source, action)) {
      return `Décision indisponible : la politique chargée ne décrit pas l'action ${action}.`;
    }
    const secret = needsPrivateData(this.policy.source, action);
    if (secret) return `Décision indisponible : la règle de ${action} dépend de faits privés (${secret}) que seul le serveur connaît.`;
    const entry = this.copies.get(group);
    if (!entry?.copy) {
      return `Décision indisponible : aucun instantané de ${group}${entry?.denied ? ' (consultation refusée)' : ''}.`;
    }
    if (entry.suspended) return `Décision indisponible (révision ${entry.copy.revision}) : ${entry.suspended}.`;
    if (entry.copy.policy !== String(this.policy.fingerprint)) {
      return 'Décision indisponible : la copie a été reçue avec une autre politique.';
    }
    const request = { user: this.user, action, group, dest: target || '-' };
    const verdict = this.policy.decide(request, entry.copy.facts);
    if (verdict.allowed) return `Autorisé (révision ${entry.copy.revision})`;
    return `Refusé (révision ${entry.copy.revision}) : ${explain(request, verdict).text}.`;
  }

  copyOf(group) { return this.copies.get(group)?.copy ?? null; }

  close() { this.dropPolicy('session fermée'); }
}

function describe(event) {
  const by = event.by;
  switch (event.type) {
    case 'muted': return `${by} a mis ${event.dest} en sourdine`;
    case 'unmuted': return `${by} a levé la sourdine de ${event.dest}`;
    case 'kicked': return `${by} a exclu ${event.dest}`;
    case 'invited': return `${by} a invité ${event.dest}`;
    case 'banned': return `${by} a banni ${event.dest}`;
    case 'unbanned': return `${by} a levé le bannissement de ${event.dest}`;
    case 'promoted': return `${by} a promu ${event.dest} administrateur`;
    case 'demoted': return `${by} a rétrogradé ${event.dest}`;
    case 'setting': return `${by} a réglé ${event.key} sur ${event.value}`;
    case 'joined': return `${by} est entré dans le groupe`;
    case 'left': return `${by} a quitté le groupe`;
    default: return `${event.type} par ${by}`;
  }
}

module.exports = { ClientSession, sha256, describe };
