# ESTLC · Cycle 2 · Projet 2 — Client qui vérifie les droits localement

Client de discussion qui ne fait pas confiance aveuglément au serveur. Il récupère la politique Datalog publiée, vérifie qu'elle est bien celle annoncée, garde une copie locale de l'état public d'un groupe, répond lui-même à la question « ai-je le droit ? » (`why`) et contrôle chaque événement reçu avant de l'appliquer à sa copie.

## Prérequis

- Node.js 22 ou plus récent
- Accès à GitHub pour télécharger le moteur `@maelys-dev/datalog` 0.27.1 (WASM)

## Installation et tests

```bash
cd projet-2
npm ci
npm test        # 11 tests (node --test)
```

| Fichier de test | Ce qu'il vérifie |
|---|---|
| `test/scenario.test.js` | (fourni) le scénario contient un événement autorisé et un événement refusé |
| `test/client.test.js` | Étape 1 : acceptation de la bonne politique ; refus d'un SHA-256 faux, d'une politique non annoncée, d'une empreinte moteur différente |
| | Étapes 2 à 4 : rejeu complet, `why` avant et après la sourdine, incohérence de la révision 3, trou de révision, politique étrangère ignorée, faits privés écartés |
| | Étape 5 : dialogue TCP complet avec le serveur interactif |

## Utilisation

### 1. Rejouer le scénario depuis un fichier

```bash
npm run --silent scenario > scenario.ndjson
npm run --silent client -- bob --file scenario.ndjson --why "why;gbroadcast;atelier"
```

Sortie attendue :

```
Connecté en tant que bob. Politique annoncée : chat.v1 (5dc905102443…).
Politique chat.v1 vérifiée (SHA-256 5b1aef6bdffb…, empreinte moteur 5dc905102443…).
Copie locale de atelier initialisée : révision 1, 4 faits.
Révision 2 acceptée : alice a mis bob en sourdine.
INCOHÉRENCE révision 3 : bob a exclu carol, mais la politique le refuse (il faut être propriétaire ou administrateur du groupe). Événement non appliqué, copie conservée à la révision 2.
> why;gbroadcast;atelier
Refusé (révision 2) : vous êtes en sourdine.
1 incohérence(s) signalée(s).
```

### 2. Banc de rejeu TCP (port 7012)

```bash
npm run serve                     # terminal 1
npm run --silent client -- bob    # terminal 2
```

Le banc envoie les cinq lignes du scénario dès la connexion puis ferme. Le client les traite comme s'il les avait demandées.

### 3. Dialogue interactif (étape 5, port 7013)

```bash
npm run interactive                          # terminal 1
npm run --silent client -- bob --port 7013   # terminal 2
```

Le serveur attend `client-hello`, puis répond à `policy` et à `facts`, et pousse ensuite les deux événements toutes les 500 ms (`EVENT_DELAY_MS` pour changer le délai). Dans le terminal du client on peut taper :

| Saisie | Effet |
|---|---|
| `why;gbroadcast;atelier` | Puis-je écrire dans le groupe ? |
| `why;kick;atelier;carol` | Puis-je exclure Carol ? (`mute` de même) |
| `etat` | Affiche la révision et les faits de la copie locale |
| `quit` | Ferme le client |

Options du client : `--group` (défaut `atelier`), `--port` (défaut `PORT` ou 7012), `--file`, `--why` (répétable), `--idle` (sans terminal, arrêt après ce silence en ms, défaut 2000).

## Messages échangés

| Sens | Message | Contenu utile |
|---|---|---|
| C → S | `client-hello` | `sender` |
| S → C | `server-hello` | `policy.id`, `policy.fingerprint` |
| C → S | `policy` | — |
| S → C | `policy-ok` | `id`, `fingerprint`, `sha256`, `source`, `domain` |
| C → S | `facts` | `group` |
| S → C | `facts-ok` / `facts-denied` | `group`, `revision`, `policy`, `facts` |
| S → C | `event` | `group`, `revision`, `policy`, `type` (`muted`, `kicked`), `by`, `dest` |

## Règles appliquées par le client

1. **Politique** : `policy-ok` doit reprendre l'`id` et l'empreinte de `server-hello` ; le SHA-256 du texte reçu doit être égal à `sha256` ; l'empreinte calculée par le moteur après chargement doit être égale à l'empreinte annoncée. Sinon le client s'arrête.
2. **Copie** : `facts-ok` remplace la copie. Seuls les faits `member`, `role` et `muted` du groupe suivi sont gardés ; `blocked` reste privé au serveur.
3. **Révisions** : un événement doit porter la révision suivante. Révision déjà vue : ignorée. Révision trop grande : décisions suspendues et nouvel instantané demandé.
4. **Contrôle** : avant d'appliquer `muted` ou `kicked`, le client évalue `allow(by, mute|kick, group, dest)` sur la copie *antérieure*. Refusé : l'événement est signalé comme incohérent, il n'est pas appliqué, la copie reste à sa révision.
5. **why** : décision prise sur la copie, sans réseau, accompagnée de la révision et du motif.

## Organisation du code

```
projet-2/
├── scenario.js                   (fourni) scénario et banc de rejeu
├── src/
│   ├── client.js                 client en ligne de commande (fichier ou TCP, console why/etat)
│   ├── client/
│   │   ├── session.js            logique du client, sans réseau (étapes 1 à 4)
│   │   ├── state.js              copie locale : faits + révision, application d'un événement
│   │   └── explain.js            obstacles Datalog → phrase d'explication
│   ├── server/interactive.js     serveur de dialogue (étape 5)
│   └── common/policy/            (fourni) politique, domaine, adaptateur du moteur
└── test/                         scenario.test.js (fourni), client.test.js
```

Le rapport du projet (`RAPPORT-projet-2`) détaille la conception, les choix et les résultats.
