# Nucléus

**Nucléus** organise vos projets de développement autour d'agents IA. Chaque projet gravite autour d'un
noyau central, avec ses agents et sous-agents sur une profondeur illimitée. Chaque agent a ses instructions,
son modèle et ses conversations. Les réponses viennent de Claude, via l'API Anthropic ou via Claude Code avec
un forfait claude.ai. Toutes les données restent sur votre poste.

Electron · React · TypeScript · SQLite

Conception, architecture et décisions : [docs/conception.md](docs/conception.md).

## Prérequis

- Windows 10 ou 11
- Node.js 22 ou plus récent, npm

Aucun outil de compilation C++ n’est nécessaire : SQLite est fourni précompilé.

## Commandes

| Commande           | Effet                                                                     |
| ------------------ | ------------------------------------------------------------------------- |
| `npm install`      | Installe les dépendances                                                  |
| `npm run dev`      | Lance l’application en développement (rechargement à chaud, F12 = outils) |
| `npm run build`    | Construit l’application dans `out/`                                       |
| `npm start`        | Lance la version construite                                               |
| `npm run check`    | Types + lint + tests unitaires                                            |
| `npm run test:e2e` | Construit puis teste l’application Electron de bout en bout               |
| `npm run dist`     | Produit l’installateur Windows dans `dist/`                               |
| `npm run icon`     | Régénère `resources/icon.png`                                             |

Lors du premier `npm install`, si Electron n’a pas été téléchargé, lancer `npx install-electron`.

## Données

Les données sont stockées dans `%APPDATA%\Nucléus` :

- `nucleus.db` : base SQLite (projets, agents, conversations, réglages, clé API chiffrée) ;
- `backups\` : copie automatique avant chaque migration, avant chaque suppression de projet et une fois par jour (7 conservées par type).

En développement, la variable `NUCLEUS_USER_DATA` permet d’utiliser un autre dossier.
`NUCLEUS_SEED=stress` charge 300 agents et 10 000 conversations de test dans une base vide.
`NUCLEUS_AI_PROVIDER=fake` remplace Anthropic par un fournisseur simulé (réponses sans réseau ni clé).
`NUCLEUS_CLAUDE_CODE` (exécutable) et `NUCLEUS_CLAUDE_CODE_SCRIPT` (script) remplacent Claude Code par une
imitation, par exemple `node` et `tests/fixtures/fake-claude.cjs`.
Ces variables ne sont lues qu’en développement, jamais par l’application installée.

## Intelligence artificielle

Les réponses des agents passent par Claude, avec l’un des deux moteurs proposés dans les réglages (icône de
la barre de titre) :

- **Clé API Anthropic** : saisissez votre clé ; elle est chiffrée par Windows et ne quitte jamais le processus
  principal. Les requêtes sont facturées sur votre compte Anthropic, selon le modèle choisi pour chaque agent.
- **Claude Code (forfait)** : Nucléus lance Claude Code installé sur le poste, qui utilise votre forfait
  claude.ai (quota du forfait, sans facturation API). Installez la version autonome puis connectez-la :

  ```powershell
  irm https://claude.ai/install.ps1 | iex
  & "$env:USERPROFILE\.local\bin\claude.exe" auth login
  ```

  Claude Code est lancé sans outils ni personnalisations et n’enregistre aucune session. Anthropic réserve la
  connexion par forfait à ses propres applications : usage personnel uniquement.

## Structure

```
src/
├── shared/     types et contrat IPC partagés (ni Node ni DOM)
├── main/       processus principal : fenêtre, sécurité, IPC, règles métier (domain/), IA (ai/), base SQLite, réglages
├── preload/    pont sécurisé : expose window.nucleus à l’interface
└── renderer/   interface React : espace Nucléus (React Flow), inspecteur modifiable, dialogues, thèmes
tests/
├── unit/       Vitest : schéma, règles métier (cycles, cascades, conversations conservées), validation, réglages, sécurité, sauvegardes, disposition
└── e2e/        Playwright : lancement réel de l’application Electron
```
