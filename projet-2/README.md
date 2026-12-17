# ESTLC · Cycle 2 · Projet 2 — Vérifier les droits côté client

Client de messagerie TCP qui ne croit pas le serveur sur parole. Il récupère la politique Datalog publiée et vérifie qu'elle est bien celle annoncée. Il garde une copie de l'état public de chaque groupe suivi, répond lui-même à « ai-je le droit ? » (`why`) et rejoue la décision du serveur avant d'appliquer chaque événement reçu. Le projet contient aussi le serveur de dialogue de l'étape 5.

## Prérequis

- Node.js 22 ou plus récent
- Accès à GitHub pour télécharger le moteur `@maelys-dev/datalog` 0.27.1 (WASM)

## Installation et tests

```bash
cd projet-2
npm ci
npm test        # 30 tests (node --test)
```

| Fichier de test | Tests | Ce qu'il vérifie |
|---|---|---|
| `test/scenario.test.js` | 1 | (fourni) le scénario contient un événement autorisé et un événement refusé |
| `test/client.test.js` | 22 | Étapes 1 à 4 : SHA-256 faux, autre texte avec son SHA-256, domaine incomplet, empreinte changée en cours de route ; les 11 transitions ; doublon, trou, événement avant instantané, autre empreinte ; `why` avant/après `muted` sans envoi réseau ; donnée privée ; exclusion par Bob (incohérente) et par Alice (appliquée) ; deux groupes indépendants ; politique d'une autre équipe |
| `test/dialogue.test.js` | 7 | Étape 5 : attente de `client-hello`, `policy` / `facts`, `sender` contrôlé, événement poussé après `mute`, `facts-denied` pour un extérieur puis instantané après `join`, cadrage (ligne coupée, deux lignes collées) |

## Utilisation

### 1. Rejouer le scénario depuis un fichier (étapes 1 à 4)

```bash
npm run --silent scenario > scenario.ndjson
npm run --silent client -- bob --file scenario.ndjson --why "why;gbroadcast;atelier"
```

```
Connecté en tant que bob. Politique annoncée : chat.v1 (6db459a443c3…).
Politique chat.v1 vérifiée (SHA-256 2dcc520e1ea6…, empreinte moteur 6db459a443c3…).
Copie locale de atelier : révision 1, 4 faits publics.
Révision 2 de atelier appliquée : alice a mis bob en sourdine.
INCOHÉRENCE atelier révision 3 : bob a exclu carol, mais la politique le refuse (il faut être propriétaire ou administrateur, avec un rang supérieur à celui de la cible). Événement non appliqué, copie conservée à la révision 2.
bob> why;gbroadcast;atelier
Refusé (révision 2) : vous êtes en sourdine dans ce groupe.
1 incohérence(s) signalée(s).
```

### 2. Banc de rejeu TCP (port 7012)

```bash
npm run serve                                 # terminal 1
npm run --silent client -- bob --port 7012    # terminal 2
```

Le banc envoie les cinq lignes du scénario dès la connexion puis ferme la socket.

### 3. Dialogue interactif (étape 5, port 7013)

```bash
npm run interactive                    # terminal 1
npm run --silent client -- bob         # terminal 2
npm run --silent client -- alice       # terminal 3
```

Dans le terminal d'Alice, tapez `mute;atelier;bob`. Le terminal de Bob affiche l'événement, puis `why;gbroadcast;atelier` répond « Refusé (révision 2) : vous êtes en sourdine dans ce groupe. ».

| Saisie dans le client | Effet |
|---|---|
| `why;action;groupe[;cible]` | Décision locale, rien n'est envoyé au serveur |
| `etat` ou `etat atelier` | Révision et faits de la copie locale |
| `facts;groupe` | Demande un instantané |
| `mute;groupe;cible`, `kick;groupe;cible` | Commandes de modération |
| `join;groupe` | Entrer dans un groupe |
| `gbroadcast;groupe;message` | Publier |
| `quit` | Fermer |

Options : `--group` (répétable, défaut `atelier`), `--port` (défaut `PORT` ou 7013), `--file`, `--why` (répétable), `--idle` (sans terminal, arrêt après ce silence en ms, défaut 2000).

Le serveur connaît `alice` (propriétaire), `bob` et `carol` (membres) dans `atelier`, et `dave`, extérieur. Il garde un blocage privé, « carol bloque bob », qui n'est jamais envoyé aux clients.

## Messages

| Sens | Message | Contenu |
|---|---|---|
| C → S | `client-hello` | `sender` |
| S → C | `server-hello` | `policy.id`, `policy.fingerprint` |
| C → S | `policy` | `sender` |
| S → C | `policy-ok` | `id`, `fingerprint`, `sha256`, `source`, `domain` |
| C → S | `facts` | `sender`, `group` |
| S → C | `facts-ok` | `group`, `revision`, `policy`, `facts` (publics) |
| S → C | `facts-denied` | `{"action":"facts-denied","status":"denied","code":"not-allowed"}` |
| S → C | `event` | `group`, `revision`, `policy`, `type`, `by`, `dest` (ou `key`, `value`) |
| C (local) | `why` | aucun message réseau |

Toute commande dont le `sender` diffère du nom présenté reçoit `{"status":"invalid-request","code":"sender-mismatch"}`.

## Règles appliquées par le client

1. **Politique** : `policy-ok` doit reprendre l'`id` et l'empreinte de `server-hello`, le SHA-256 de `source` doit égaler `sha256`, le moteur doit accepter le domaine, et l'empreinte qu'il calcule doit égaler l'annonce. Sinon les décisions sont indisponibles jusqu'à un nouvel échange valide. Une nouvelle annonce en cours de session suspend tout jusqu'à une politique et un instantané cohérents.
2. **Copie** : une copie par groupe (faits, révision, empreinte). Seuls `group`, `member`, `role`, `muted`, `invited`, `banned` et `setting` sont gardés ; `blocked` reste au serveur.
3. **Révisions** : doublon ignoré ; révision manquante, événement avant l'instantané, autre empreinte ou type inconnu donnent une vérification indisponible et une nouvelle demande `facts`.
4. **Contrôle** : la demande reconstituée (`muted` → `mute`, `kicked` → `kick`, `joined` → `join` par `by`…) est évaluée sur la copie d'avant l'événement. Refusée : incohérence signalée, copie conservée.
5. **why** : « Autorisé (révision N) », « Refusé (révision N) : motif. » ou « Décision indisponible : raison. » (pas de politique, pas d'instantané, suspension, action non décrite, ou règle qui dépend de faits privés).

## Politique

`src/common/policy/chat.dl` est la politique de référence du scénario, complétée pour l'étape 5 par deux règles :

```
allow(U, "facts", G, "-") :- request(U, "facts", G, "-"), member(G, U).
allow(U, "join", G, "-") :- request(U, "join", G, "-"), not(member(G, U)).
```

## Organisation du code

```
projet-2/
├── scenario.js                   (fourni) scénario et banc de rejeu
├── src/
│   ├── client.js                 client en ligne de commande (fichier ou TCP, console)
│   ├── client/
│   │   ├── session.js            logique du client, sans réseau (étapes 1 à 4)
│   │   ├── state.js              copie d'un groupe et ses 11 transitions
│   │   └── explain.js            obstacles → motif ; détection des données privées
│   ├── server/interactive.js     serveur de dialogue (étape 5)
│   └── common/policy/            politique, domaine, adaptateur du moteur
└── test/
    ├── scenario.test.js          (fourni)
    ├── client.test.js            étapes 1 à 4
    ├── dialogue.test.js          étape 5
    └── fixtures/                 politique d'une autre équipe (même contrat)
```
