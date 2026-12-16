# ESTLC · Cycle 2 · Projet 1

Avec Node.js 22 ou plus récent, lancer `npm ci` pour installer le moteur Datalog 0.27.1 et Mocha, puis `npm test`. Les deux tests de la politique initiale doivent passer.

Lancer `npm run serve` dans un terminal et, dans un autre, exécuter `npm run client -- alice`, puis `npm run client -- carol`. Alice fait partie du groupe `atelier` et son message est remis à Bob. Carol ne fait pas partie du groupe et son message est refusé. `PORT` permet de changer le port 7011 dans les deux terminaux.

Le serveur de départ utilise `const GROUP = 'atelier'` pour illustrer la politique avec un groupe et deux membres. Le travail de l’étape 1 consiste à décrire chaque groupe dans une `Map` et à produire les faits du groupe nommé dans la commande.

Le client présente le nom choisi dans `client-hello` avec `sender`. Après `server-hello`, il peut envoyer `gbroadcast` avec `sender`, `group` et `msg`. Le serveur utilise le nom associé à la connexion pour interroger la politique. Le banc tourne sur 127.0.0.1 avec des comptes fictifs et simule la remise des messages.

Le banc ajoute un saut de ligne `\n` après chaque `JSON.stringify(message)` pour délimiter le flux TCP. Si vous adaptez un client et un serveur existants, gardez le cadrage commun défini par les équipes.
