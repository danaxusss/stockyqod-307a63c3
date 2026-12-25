# Lecteur des boîtes mail (Leads)

Petit programme qui lit les nouvelles demandes dans les boîtes mail reliées dans
Stocky (Leads > Réglages) et les transmet à la fonction `leads`, qui les trie.

- Il lit seulement : aucun email n'est marqué comme lu, déplacé ou supprimé.
- Il n'a pas accès à la base Stocky, seulement à la fonction `leads`, avec sa clé.
- Il contrôle aussi chaque boîte toutes les 30 minutes : espace, domaine, serveurs
  mail (MX), SPF et dernier email reçu. Stocky affiche ce qu'il faut réparer.
- Les mots de passe des boîtes sont chiffrés dans le navigateur. Seul ce
  programme peut les ouvrir, avec `reader-private-key.pem`, créé au premier
  démarrage. Ce fichier ne doit jamais quitter le serveur. S'il est perdu :
  Leads > Réglages > Réinitialiser le lecteur, puis ressaisir les mots de passe.

## Installation

Il doit tourner en permanence : un VPS avec Node.js 20 ou plus (il n'ouvre aucun
port).

1. Appliquer la migration `20261225120000_leads.sql`.
2. Créer la clé : `openssl rand -hex 32`, puis l'enregistrer dans les secrets
   Supabase sous le nom `LEADS_READER_KEY`.
3. Déployer la fonction `leads` (GitHub > Actions > Deploy Supabase functions).
4. Sur le serveur, dans ce dossier :

   ```bash
   npm ci --omit=dev
   cp .env.example .env && chmod 600 .env   # y coller la clé
   node --env-file=.env reader.js
   ```

5. Dans Stocky, Leads > Réglages indique « Lecteur actif ». Relier les boîtes.

Pour qu'il redémarre tout seul, avec systemd (`/etc/systemd/system/stocky-leads.service`) :

```ini
[Unit]
Description=Stocky leads reader
After=network-online.target

[Service]
User=stocky
WorkingDirectory=/opt/stocky-leads-reader
ExecStart=/usr/bin/node --env-file=.env reader.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

Sur un VPS avec Docker, `docker-compose.yml` fait tout cela : il suffit de lui donner
`LEADS_READER_KEY` et `READER_COMMIT` (le commit à utiliser).

`npm test` vérifie la lecture sans toucher à une vraie boîte.
