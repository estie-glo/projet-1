# ESTLC · Cycle 2 · Projet 1 — Serveur de discussion autorisé par Datalog

Serveur TCP de discussion de groupe. Chaque commande reçue est traduite en une requête `request(U, action, G, D)` et soumise, avec les faits du groupe, à une politique écrite en Datalog (`src/common/policy/chat.dl`). Le serveur n'applique une action que si le moteur dérive le fait `allow` correspondant. En cas de refus, il renvoie les motifs lisibles tirés de l'explication du moteur.

## Prérequis

- Node.js 22 ou plus récent
- Accès à GitHub pour télécharger le moteur `@maelys-dev/datalog` 0.27.1 (WASM)

## Installation et tests

```bash
cd projet-1
npm ci
npm test        # 130 tests Mocha
```

| Fichier de test | Ce qu'il vérifie |
|---|---|
| `policy.test.js` | Politique de départ : écriture d'un membre, refus d'un non-membre avec l'obstacle `member` |
| `groups.test.js` | Étape 1 : faits produits par `factsFor` pour plusieurs groupes, sans mélange |
| `commandes-groupe.test.js` | Étapes 2-3 : `cgroupe`, `join`, `leave`, consultations, `invite`, `kick`, `ban`, `unban` |
| `roles.test.js` | Étape 4 : rangs owner > admin > member, `promote`, `demote`, `mute`, `unmute` |
| `reglages.test.js` | Étape 5 : réglages `join` / `send` / `invite`, capacité de 3, `block` / `unblock` |
| `reasons.test.js` | Étape 6 : motifs de refus, et silence vis-à-vis des personnes extérieures au groupe |

## Lancer le serveur et le client

Terminal 1 :

```bash
npm run serve                 # écoute sur 127.0.0.1:7011
```

Terminal 2 (le client envoie une seule commande puis se déconnecte) :

```bash
npm run client -- alice gbroadcast atelier "Bonjour"    # {"status":"delivered"}
npm run client -- carol gbroadcast atelier              # refusé : Carol n'est pas membre
npm run client -- alice invite atelier carol
npm run client -- carol join atelier
npm run client -- alice mute atelier bob
npm run client -- bob can gbroadcast atelier            # question sans exécution
npm run client -- alice kick atelier carol "spam"       # kick et ban exigent un motif
npm run client -- alice set atelier send admins
npm run client -- bob block alice                       # blocage personnel
```

La variable `PORT` change le port dans les deux terminaux. Les comptes reconnus sont `alice`, `bob`, `carol` et `dave`. Au démarrage, le groupe `atelier` contient Alice (propriétaire) et Bob (membre).

## Commandes

| Commande | Champs | Règle principale |
|---|---|---|
| `gbroadcast` | `group`, `msg` | Membre non muet (et `send=all`), ou admin/propriétaire |
| `cgroupe` | `group` | Le nom n'est pas pris ; le créateur devient propriétaire |
| `join` | `group` | `join=open`, ou invitation en `join=invite` ; pas banni, pas déjà membre, place libre |
| `leave` | `group` | Membre, sauf le propriétaire |
| `members`, `msgs`, `states` | `group` | Réservé aux membres |
| `invite` | `group`, `dest` | Membre (ou admin si `invite=admins`) ; cible ni membre, ni bannie, ni déjà invitée |
| `kick` | `group`, `dest`, `reason` | Rang strictement supérieur à la cible |
| `ban` | `group`, `dest`, `reason` | Propriétaire ; cible ni propriétaire ni admin |
| `unban` | `group`, `dest` | Admin ou propriétaire ; cible bannie |
| `promote` / `demote` | `group`, `dest` | Propriétaire ; cible membre / admin |
| `mute` / `unmute` | `group`, `dest` | Rang supérieur (mute) ; admin (unmute) |
| `set` | `group`, `key`, `value` | Admin ou propriétaire ; `join`∈{open, invite}, `send`∈{all, admins}, `invite`∈{all, admins} |
| `block` / `unblock` | `dest` | Personne d'autre que soi |
| `can` | `what` + champs de la commande | Répond `allowed` et les motifs, sans rien exécuter |

## Protocole

Une ligne JSON par message, terminée par `\n`.

1. Le client envoie `{"sender":"alice","action":"client-hello"}`.
2. Le serveur répond `server-hello` avec la version de la politique : `{"id":"chat.v1","fingerprint":"…"}`.
3. Chaque commande porte `sender` (qui doit être le nom présenté), `action` et ses champs.
4. Réponses possibles : `ok`, `delivered`, `denied` (avec `reasons` et `policy`), `invalid-request`, `invalid-json`, `policy-error`.

Le serveur écrit dans sa console une ligne de journal par décision : date, action, décision, identifiant et empreinte de la politique.

## Organisation du code

```
projet-1/
├── src/
│   ├── client.js                 client en ligne de commande (une commande par connexion)
│   ├── server/
│   │   ├── server.js             validation, décision, application, journal
│   │   └── groups.js             état des groupes (Map) et production des faits
│   └── common/policy/
│       ├── chat.dl               politique Datalog
│       ├── domain.js             prédicats (edb, idb, query) et atomes
│       ├── policy.js             adaptateur du moteur (decide, obstacles)
│       └── reasons.js            obstacles → motifs lisibles, filtrage des faits visibles
└── test/unit/                    tests Mocha des étapes 1 à 6
```

Le rapport du projet (`RAPPORT-projet-1`) détaille la conception, les choix et les résultats des tests.
