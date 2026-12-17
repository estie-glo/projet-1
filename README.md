# ESTLC · Cycle 2 · Projets 1 & 2 — Droits Datalog

Ce repository contient les deux projets du Cycle 2 sur la gestion des droits d'accès avec Datalog.

## Structure

```
droits-datalog/
├── projet-1/          # Projet 1 — Serveur de messagerie TCP avec autorisations
├── projet-2/          # Projet 2 — Vérification des droits côté client
└── README.md          # Ce fichier (rapport combiné)
```

---

## Projet 1 — Serveur de messagerie TCP avec autorisations

### Objectif
Implémenter un serveur TCP qui gère des groupes de discussion et applique une politique d'autorisation écrite en Datalog. Le serveur décide si une action est autorisée selon les règles et l'état du groupe.

### Fonctionnalités principales
- **Commandes groupe** : `cgroupe`, `join`, `leave`, `invite`, `kick`, `ban`, `unban`, `promote`, `demote`, `mute`, `unmute`, `set`
- **Commandes lecture** : `members`, `msgs`, `states`
- **Messagerie** : `gbroadcast` avec remise aux membres non bloqués
- **Politique Datalog** : Règles d'autorisation (`allow`), remise (`deliver`), rôles (`rank`, `group_admin`, `above`), capacité (`capacity`, `has_room`), blocage personnel (`block`, `unblock`)

### Politique de référence (`projet-1/src/common/policy/chat.dl`)
- **Publication** : Membre non en sourdine, ou admin/owner
- **Remise** : Aux membres non bloqués par l'expéditeur
- **Modération** : `can_moderate` (owner/admin au-dessus dans la hiérarchie)
- **Rôles** : owner (3) > admin (2) > member (1)
- **Capacité** : 3 membres max par groupe
- **Blocage** : Personnel, géré côté serveur uniquement

### Lancer le projet 1
```bash
cd projet-1
npm ci
npm test          # Tests unitaires
npm run serve     # Serveur sur port 7011
npm run client -- alice   # Client Alice (dans un autre terminal)
```

### Tests fournis
- `policy.test.js` : Politique de base
- `reasons.test.js` : Diagnostics de refus
- `roles.test.js` / `reglages.test.js` : Rôles et paramètres
- `commandes-groupe.test.js` : Commandes de groupe
- `groups.test.js` : Gestion des groupes

---

## Projet 2 — Vérification des droits côté client

### Objectif
Développer un client qui :
1. Récupère la politique Datalog du serveur et vérifie son intégrité (empreinte SHA-256)
2. Maintient une copie locale de l'état du groupe (faits + révision)
3. Évalue localement les autorisations avec la commande `why` (sans aller au serveur)
4. Contrôle les événements reçus (cohérence avec la politique avant mise à jour locale)
5. Dialogue en TCP interactif avec le serveur (étape 5)

### Étapes du projet

| Étape | Description |
|-------|-------------|
| **1** | Vérifier la politique annoncée : `server-hello` → `policy` → `policy-ok`, vérification SHA-256 et empreinte moteur |
| **2** | Construire la copie d'état : `facts` → `facts-ok` (instantané révision 1), puis application séquentielle des `event` (révision 2, 3…) |
| **3** | Interroger les droits : commande locale `why;action;groupe` → décision + explication (ex: « Refusé (révision 2) : vous êtes en sourdine ») |
| **4** | Contrôler les événements : vérifier l'autorisation *avant* d'appliquer le changement, signaler incohérence (ex: exclusion par Bob non autorisée) |
| **5** | Dialogue TCP interactif : `client-hello` → `server-hello` → `policy`/`facts` → événements temps réel |

### Politique du scénario (`projet-2/src/common/policy/chat.dl`)
Version simplifiée centrée sur `gbroadcast`, `kick`, `mute` et `can_moderate`, complétée à l'étape 5 par `facts` (réservé aux membres) et `join` :
```datalog
allow(U, "gbroadcast", G, "-") :- request(U, "gbroadcast", G, "-"), member(G, U), not(muted(G, U)).
allow(U, "gbroadcast", G, "-") :- request(U, "gbroadcast", G, "-"), member(G, U), role(G, U, "admin").
allow(U, "gbroadcast", G, "-") :- request(U, "gbroadcast", G, "-"), member(G, U), role(G, U, "owner").

deliver(D) :- request(U, "gbroadcast", G, "-"), member(G, D), U != D, not(blocked(D, U)).

can_moderate(G, U, D) :- role(G, U, "owner"), member(G, D), U != D.
can_moderate(G, U, D) :- role(G, U, "admin"), member(G, D), U != D, not(role(G, D, "owner")), not(role(G, D, "admin")).
allow(U, "kick", G, D) :- request(U, "kick", G, D), can_moderate(G, U, D).
allow(U, "mute", G, D) :- request(U, "mute", G, D), can_moderate(G, U, D).

allow(U, "facts", G, "-") :- request(U, "facts", G, "-"), member(G, U).
allow(U, "join", G, "-") :- request(U, "join", G, "-"), not(member(G, U)).
```

### Scénario de rejeu (`scenario.js`)
5 messages serveur pour le groupe `atelier` utilisateur `bob` :
1. `server-hello` — annonce policy `chat.v1` + empreinte
2. `policy-ok` — texte Datalog + domaine + SHA-256
3. `facts-ok` — instantané révision 1 (membres: alice/owner, bob/member, carol/member)
4. `event` révision 2 — `muted` par alice sur bob
5. `event` révision 3 — `kicked` par bob sur carol (incohérent: bob n'a pas le droit)

### Lancer le projet 2
```bash
cd projet-2
npm ci
npm test                    # Test scénario (politique + décisions)
npm run --silent scenario > scenario.ndjson  # Générer fichier de test
npm run --silent client -- bob --file scenario.ndjson --why "why;gbroadcast;atelier"
npm run serve               # Serveur de rejeu sur port 7012
npm run --silent client -- bob --port 7012
npm run interactive         # Serveur de dialogue (étape 5) sur port 7013
npm run --silent client -- bob   # puis, dans un autre terminal : client alice, mute;atelier;bob
```

### Tests fournis
- `scenario.test.js` : Vérifie cohérence du scénario, empreintes, décisions sur les 2 événements
- `client.test.js` : 22 tests des étapes 1 à 4 (politique, 11 transitions, révisions, `why`, données privées, incohérences, deux groupes, politique d'une autre équipe)
- `dialogue.test.js` : 7 tests de l'étape 5 (`client-hello`, `sender`, événements poussés, `facts-denied`, cadrage TCP)

---

## Rapport combiné — Points communs et différences

### Politique Datalog : Projet 1 vs Projet 2

| Aspect | Projet 1 (Serveur) | Projet 2 (Client/Scénario) |
|--------|-------------------|---------------------------|
| **Portée** | Complète (toutes commandes) | Restreinte (gbroadcast, kick, mute, moderation) |
| **Rôles** | `rank` + `group_admin` + `above` | `can_moderate` direct (owner/admin) |
| **Blocage** | `blocked(D, U)` côté serveur | Présent dans `deliver` mais privé (inconnu client) |
| **Capacité** | `capacity(3)` + `has_room` | Absente |
| **Invitation/Ban** | Règles complètes | Absentes |
| **Settings** | `setting(G, key, value)` | Absents |

### Architecture client-serveur

```
┌─────────────────────────────────────────────────────────────┐
│                      PROJET 1 (Serveur)                     │
│  • État autoritaire des groupes                             │
│  • Politique complète + données privées (blocked)           │
│  • Décide et applique les actions                           │
│  • Envoie events aux clients concernés                      │
└──────────────────────────┬──────────────────────────────────┘
                           │ TCP
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                      PROJET 2 (Client)                      │
│  • Charge policy (vérif SHA-256 + empreinte)                │
│  • Copie locale: faits publics + révision                   │
│  • why: décision locale sans réseau                         │
│  • Contrôle events: vérif autorisation avant apply          │
│  • Signale incohérence, demande resync (facts) si trou      │
└─────────────────────────────────────────────────────────────┘
```

### Flux de messages (Étape 5 — Dialogue interactif)

```
Client (Bob)                              Serveur
    │                                        │
    ├─ client-hello {sender:"bob"} ────────►│
    │                                        │
    │◄─ server-hello {policy:{id, fingerprint}}─┤
    │                                        │
    ├─ policy ─────────────────────────────►│
    │                                        │
    │◄─ policy-ok {source, domain, sha256} ──┤
    │    → Vérif SHA-256(source)             │
    │    → Charge policy, vérif empreinte    │
    │                                        │
    ├─ facts {group:"atelier"} ────────────►│
    │                                        │
    │◄─ facts-ok {revision:1, facts:[...]} ──┤
    │    → Init copie locale (rev 1)         │
    │                                        │
    │◄─ event {revision:2, type:"muted",...}─┤ (temps réel)
    │    → Vérif autorisation (copie rev 1)  │
    │    → Applique, avance à rev 2          │
    │                                        │
    │    why;gbroadcast;atelier  (local)     │
    │    → « Refusé (révision 2): sourdine » │
    │                                        │
```

### Points clés de l'interopérabilité

1. **Versioning** : `policy.id` + `policy.fingerprint` dans `server-hello` doivent matcher `policy-ok`
2. **Intégrité** : `sha256` dans `policy-ok` = hash UTF-8 de `source` ; empreinte moteur = `policy.fingerprint`
3. **Révisions** : Monotones, séquentielles. Trou → suspension décisions + demande `facts`
4. **Faits publics vs privés** : `facts-ok` ne contient pas `blocked` (privé serveur)
5. **Contrôle events** : Évaluer `allow(by, action, group, dest)` sur copie *avant* l'event
6. **Incohérence** : Event refusé par règles mais envoyé → signaler, ne pas appliquer, garder copie
7. **why vs can** : `why` = local, public seulement ; `can` = serveur, avec données privées

### Messages du projet 2 (implémentés dans `projet-2/src/client/`)

| Côté | Commande | Description |
|------|----------|-------------|
| Client→Serveur | `client-hello` | Présente l'utilisateur |
| Serveur→Client | `server-hello` | Accueil + policy id/fingerprint |
| Client→Serveur | `policy` | Demande texte policy + domaine |
| Serveur→Client | `policy-ok` | Texte Datalog + domaine + SHA-256 |
| Client→Serveur | `facts` | Demande instantané groupe |
| Serveur→Client | `facts-ok` / `facts-denied` | Faits + révision + policy fingerprint |
| Serveur→Client | `event` | Notification changement (révision incrémentée) |
| **Local** | `why;action;group` | Décision + explication (sans réseau) |

---

## Démarrage rapide

### Projet 1
```bash
cd projet-1 && npm ci && npm test
# Terminal 1:
npm run serve
# Terminal 2:
npm run client -- alice
```

### Projet 2
```bash
cd projet-2 && npm ci && npm test
npm run interactive                         # Terminal 1
npm run --silent client -- bob --port 7013  # Terminal 2, puis why;gbroadcast;atelier
```

---

## Références

- [Maelys Datalog 0.27.1](https://github.com/maelys-dev/maelys-datalog) — Moteur Datalog WASM
- Spécification complète dans les `README.md` de chaque projet
- Code de la politique : `projet-1/src/common/policy/chat.dl` et `projet-2/src/common/policy/chat.dl`