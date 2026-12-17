'use strict';
const crypto = require('node:crypto');
const { Policy } = require('../common/policy/policy');
const { GroupCopy, EVENT_ACTIONS } = require('./state');
const { explain } = require('./explain');

const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

// Logique du client, sans réseau : chaque message reçu du serveur passe
// par handle(). Les réponses à envoyer passent par send(), les lignes à
// afficher par log(). La même classe sert au rejeu de fichier et au TCP.
class ClientSession {
  constructor({ user, group, send = () => {}, log = () => {} }) {
    this.user = user;
    this.group = group;
    this.send = send;
    this.log = log;
    this.announced = null;   // { id, fingerprint } reçu dans server-hello
    this.policy = null;      // politique chargée et vérifiée (étape 1)
    this.copy = null;        // GroupCopy (étape 2)
    this.suspended = null;   // motif de suspension des décisions
    this.incidents = [];     // incohérences détectées (étape 4)
    this.failed = null;      // erreur fatale (politique refusée)
  }

  async handle(message) {
    if (this.failed) return;
    switch (message?.action) {
      case 'server-hello': return this.onHello(message);
      case 'policy-ok': return this.onPolicy(message);
      case 'facts-ok': return this.onFacts(message);
      case 'facts-denied': return this.log(`Instantané refusé pour ${message.group ?? this.group}.`);
      case 'event': return this.onEvent(message);
      default: return this.log(`Message ignoré : ${JSON.stringify(message)}`);
    }
  }

  fail(reason) {
    this.failed = reason;
    this.log(`ERREUR : ${reason}`);
  }

  // Étape 1 : la politique annoncée doit être celle qu'on reçoit et qu'on charge.
  onHello(message) {
    if (message.sender !== this.user) return this.fail(`le serveur accueille ${message.sender}, pas ${this.user}`);
    if (!message.policy?.id || !message.policy?.fingerprint) return this.fail('server-hello sans politique annoncée');
    this.announced = { id: message.policy.id, fingerprint: String(message.policy.fingerprint) };
    this.log(`Connecté en tant que ${this.user}. Politique annoncée : ${this.announced.id} (${short(this.announced.fingerprint)}).`);
    this.send({ action: 'policy' });
  }

  async onPolicy(message) {
    if (!this.announced) return this.fail('policy-ok reçu avant server-hello');
    const { id, fingerprint, source, domain } = message;
    if (id !== this.announced.id || String(fingerprint) !== this.announced.fingerprint) {
      return this.fail('la politique publiée ne correspond pas à celle annoncée dans server-hello');
    }
    if (typeof source !== 'string' || sha256(source) !== message.sha256) {
      return this.fail('empreinte SHA-256 du texte de la politique incorrecte');
    }
    let policy;
    try { policy = await Policy.load(domain, source, id); } catch (error) {
      return this.fail(`la politique ne se charge pas : ${error.message}`);
    }
    if (String(policy.fingerprint) !== this.announced.fingerprint) {
      policy.close();
      return this.fail('empreinte calculée par le moteur différente de celle annoncée');
    }
    this.policy?.close();
    this.policy = policy;
    this.log(`Politique ${id} vérifiée (SHA-256 ${short(message.sha256)}, empreinte moteur ${short(policy.fingerprint)}).`);
    this.send({ action: 'facts', group: this.group });
  }

  samePolicy(message) {
    if (!this.policy) { this.log(`${message.action} ignoré : politique pas encore vérifiée.`); return false; }
    if (String(message.policy) !== String(this.policy.fingerprint)) {
      this.log(`${message.action} ignoré : il cite une autre politique (${short(message.policy)}).`);
      return false;
    }
    if (message.group !== this.group) { this.log(`${message.action} ignoré : groupe ${message.group} non suivi.`); return false; }
    return true;
  }

  // Étape 2 : l'instantané remplace la copie et lève une éventuelle suspension.
  onFacts(message) {
    if (!this.samePolicy(message)) return;
    if (!Number.isInteger(message.revision)) return this.log('facts-ok ignoré : révision absente.');
    this.copy = GroupCopy.fromSnapshot(message);
    this.suspended = null;
    this.log(`Copie locale de ${this.group} initialisée : révision ${this.copy.revision}, ${this.copy.facts.length} faits.`);
  }

  // Étapes 2 et 4 : application séquentielle et contrôle avant application.
  onEvent(event) {
    if (!this.samePolicy(event)) return;
    if (!this.copy) return this.log(`Événement ${event.revision} ignoré : pas encore de copie.`);
    if (this.suspended) return this.log(`Événement ${event.revision} ignoré : décisions suspendues, resynchronisation en attente.`);
    const expected = this.copy.revision + 1;
    if (event.revision < expected) return this.log(`Événement ${event.revision} déjà connu, ignoré.`);
    if (event.revision > expected) {
      return this.resync(`révision ${expected} attendue, ${event.revision} reçue`);
    }

    const action = EVENT_ACTIONS[event.type];
    if (!action) return this.resync(`type d'événement « ${event.type} » non vérifiable`);

    const request = { user: event.by, action, group: this.group, dest: event.dest };
    const verdict = this.policy.decide(request, this.copy.facts);
    const what = describe(event);
    if (verdict.allowed) {
      this.copy = this.copy.applied(event);
      this.log(`Révision ${event.revision} acceptée : ${what}.`);
      return;
    }
    const reason = explain(request, verdict, this.copy.facts).text;
    this.incidents.push({ revision: event.revision, event, reason });
    this.log(`INCOHÉRENCE révision ${event.revision} : ${what}, mais la politique le refuse (${reason}). `
      + `Événement non appliqué, copie conservée à la révision ${this.copy.revision}.`);
  }

  resync(reason) {
    this.suspended = reason;
    this.log(`Trou dans les révisions (${reason}) : décisions suspendues, nouvel instantané demandé.`);
    this.send({ action: 'facts', group: this.group });
  }

  // Étape 3 : décision locale, sans aller au serveur.
  why(line) {
    const [cmd, action, group = this.group, dest = '-'] = line.split(';').map(s => s.trim());
    if (cmd !== 'why' || !action) return 'Syntaxe : why;action;groupe[;cible]';
    if (!this.policy) return 'Impossible de décider : politique pas encore vérifiée.';
    if (!this.copy || group !== this.copy.group) return `Pas de copie locale pour le groupe ${group}.`;
    if (this.suspended) return `Décision suspendue (révision ${this.copy.revision}) : ${this.suspended}.`;
    const request = { user: this.user, action, group, dest: action === 'gbroadcast' ? '-' : dest };
    const verdict = this.policy.decide(request, this.copy.facts);
    const { allowed, text } = explain(request, verdict, this.copy.facts);
    return `${allowed ? 'Autorisé' : 'Refusé'} (révision ${this.copy.revision}) : ${text}.`;
  }

  close() { this.policy?.close(); this.policy = null; }
}

function describe(event) {
  if (event.type === 'muted') return `${event.by} a mis ${event.dest} en sourdine`;
  if (event.type === 'kicked') return `${event.by} a exclu ${event.dest}`;
  return `${event.type} par ${event.by}`;
}

const short = value => `${String(value).slice(0, 12)}…`;

module.exports = { ClientSession, sha256 };
