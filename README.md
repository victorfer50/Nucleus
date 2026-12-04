# Nucléus

**Nucléus** organise vos projets de développement autour d'agents IA. Chaque projet gravite autour d'un
noyau central, avec ses agents et sous-agents sur une profondeur illimitée. Chaque agent a ses instructions,
son modèle et ses conversations. Les réponses viennent de Claude, via l'API Anthropic ou via Claude Code avec
un forfait claude.ai. Toutes les données restent sur votre poste.

Electron · React · TypeScript · SQLite

## Prérequis

- Windows 10 ou 11
- Node.js 22 ou plus récent, npm

Aucun outil de compilation C++ n’est nécessaire : SQLite est fourni précompilé.

## Commandes

| Commande                  | Effet                                                                       |
| ------------------------- | --------------------------------------------------------------------------- |
| `npm install`             | Installe les dépendances                                                    |
| `npm run dev`             | Lance l’application en développement (rechargement à chaud, F12 = outils)   |
| `npm run build`           | Construit l’application dans `out/`                                         |
| `npm start`               | Lance la version construite                                                 |
| `npm run check`           | Types + lint + tests unitaires                                              |
| `npm run test:e2e`        | Construit puis teste l’application Electron de bout en bout                 |
| `npm run dist`            | Produit l’installateur Windows dans `dist/`                                 |
| `npm run icon`            | Régénère `resources/icon.png`                                               |
| `npm run splash-wordmark` | Régénère le nom « Nucléus » du splashscreen (`src/main/splash/wordmark.ts`) |

Lors du premier `npm install`, si Electron n’a pas été téléchargé, lancer `npx install-electron`.

## Données

Les données sont stockées dans `%APPDATA%\Nucléus` :

- `nucleus.db` : base SQLite (projets, agents, types d’agent, conversations, journal de consommation,
  réglages, clé API et jetons des intégrations chiffrés, copie locale des tickets) ;
- `backups\` : copie automatique avant chaque migration, avant chaque suppression de projet, avant une
  restauration et une fois par jour (7 conservées par type, réglable) ;
- `logs\nucleus.log` : journal de diagnostic (avertissements et erreurs, sans clé ni conversation) ;
- `sounds\` : son de fin de réponse importé depuis les réglages.

Réglages › Données permet de sauvegarder, restaurer, exporter, importer ou tout effacer.

En développement, la variable `NUCLEUS_USER_DATA` permet d’utiliser un autre dossier ; les dossiers des
projets se créent alors par défaut dans son sous-dossier `Projets`, jamais dans les Documents.
`NUCLEUS_SEED=stress` charge 300 agents et 10 000 conversations de test dans une base vide.
`NUCLEUS_AI_PROVIDER=fake` remplace Anthropic par un fournisseur simulé (réponses sans réseau ni clé).
`NUCLEUS_INTEGRATIONS=fake` remplace Jira, Azure DevOps, Trello, Gemini, GitHub et GitLab par des services
simulés (jetons fictifs).
`NUCLEUS_EXCHANGE_RATES=fake` remplace le fichier des taux de la BCE par des taux fixes (sans réseau).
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

### Créer des agents avec l’IA

Dans le panneau d’informations d’un projet, le bouton **IA** de la rubrique Agents (à côté de « Ajouter »)
propose une équipe d’agents à partir de vos besoins, décrits librement : types, rôles, instructions propres au
projet, outils, permissions, modèle et effort, sous-agents compris (12 agents au plus). La proposition
s’affiche en arbre : décochez, renommez, changez un type ou demandez un ajustement à l’IA ; rien n’est créé
avant **Créer les N agents**, et les agents existants ne sont pas modifiés. Le même bouton, dans la rubrique
Sous-agents d’un agent, propose ses sous-agents. Les agents proposés sont en lecture seule ou demandent
confirmation avant d’agir, jamais autonomes. La demande passe par le moteur choisi dans les réglages et compte
dans la consommation.

### Consommation

L’icône graphique de la barre de titre ouvre la page **Consommation** : tokens traités (entrée, cache, sortie),
requêtes, échecs, délais, et un **équivalent API** indicatif, calculé aux tarifs publics d’Anthropic (rien
n’est facturé au token avec un forfait). Il s’affiche en dollars, en euros ou en livres sterling, au choix dans
Réglages › Général › **Monnaie** : les tarifs, fixés en dollars, sont alors convertis au taux de référence de
la BCE, téléchargé au plus une fois par jour (fichier public, aucune donnée envoyée). Filtres par période, projet, agent (avec ses
sous-agents), moteur et modèle ; courbe, répartition par modèle, classements par projet, agent et type, moments
d’activité, conversations les plus coûteuses, limites du forfait signalées par Claude Code et détail des
requêtes, exportable en CSV pour un tableur.

## Ouverture

Au lancement, un splashscreen s’affiche au centre de l’écran dès qu’il peut être dessiné : les particules de l’emblème se
rassemblent, puis un électron tourne autour du noyau tant que dure le chargement. Pendant ce temps, la fenêtre
principale se prépare cachée (projets, agents, réglages, disposition, conversations, dernière conversation,
polices) et Claude Code est vérifié ; elle s’affiche complète dès que tout est prêt, et le splash s’efface en
fondu. Il reste au moins 0,9 s pour que l’animation ne soit pas coupée, sans attente au-delà du chargement.
Avec « Réduire les animations » (Réglages › Apparence ou Windows), l’emblème reste immobile.

Le splash est une fenêtre native sans page web : ses images sont calculées par le processus principal, ce qui
lui permet de s’afficher avant que Windows ait démarré le processus de l’interface. Il attend seulement le
processus GPU de Chromium, qui dessine toutes les fenêtres : affiché plus tôt, il resterait blanc.

## Espace Nucléus

Les projets tournent autour du noyau ; cliquer sur un projet ou un agent déplie sa branche. La vue garde
l’ensemble des projets à l’écran, le projet choisi écarté de l’orbite et mis en avant, et se recadre seule
quand un panneau s’ouvre ou se ferme pour profiter de la place. Après un déplacement ou un zoom à la main, la
vue reste où vous l’avez mise ; le bouton « Recentrer » la ramène.

## Dossiers de conversations

Le panneau des conversations range les conversations dans des dossiers et sous-dossiers, propres à chaque
projet : un projet (ou l’un de ses agents) sélectionné ne montre que ses dossiers ; « Tous les projets » les
montre tous, chacun avec la pastille de couleur de son projet. Une conversation ne se range que dans un dossier
de son projet, par glisser-déposer ou par « Déplacer vers… ». Pour créer un dossier, sélectionnez d’abord son
projet.

## Dossiers des projets

Chaque nouveau projet peut avoir son propre dossier sur le disque, pour y ranger son code ou un dépôt Git. Il
se crée dans l’emplacement choisi dans Réglages › Général › **Dossiers des projets** (par défaut
`Documents\Nucléus`), sous un nom tiré du projet : « Projet Alpha » donne `projet-alpha`. La fenêtre
« Nouveau projet » montre le chemin, permet de changer le nom ou de ne pas créer de dossier, et peut
initialiser un dépôt Git : local, ou créé aussi sur GitHub ou GitLab (voir ci-dessous). La section **Dossier** de la fiche d’un projet l’ouvre dans
l’Explorateur, copie son chemin, relie un autre dossier ou en crée un pour un projet qui n’en a pas.

Nucléus ne supprime, ne déplace ni ne renomme jamais un dossier : renommer ou supprimer un projet laisse son
dossier intact.

## GitHub et GitLab

Dans **Réglages › Intégrations › Hébergement du code**, reliez vous-même votre compte **GitHub** et/ou
**GitLab** (gitlab.com ou votre propre serveur) avec un jeton d’accès personnel : « Ouvrir la page des jetons »
ouvre la page du service déjà remplie (GitHub : portée `repo` ; GitLab : portée `api`), puis « Vérifier et
relier » contrôle le compte avant de garder le jeton, chiffré par Windows.

**Initialiser Git** (fiche d’un projet ou fenêtre « Nouveau projet ») propose alors GitHub, GitLab ou « Local
» (dépôt local seulement), avec le nom du dépôt (celui du dossier) et sa visibilité (privé par défaut). Le dépôt est créé vide
sur votre compte et relié au dossier comme `origin` : Nucléus ne fait ni commit ni envoi, le premier
`git push` vous revient. La bulle **GitHub · compte/dépôt** de la fiche ouvre le dépôt dans le navigateur ; un
« Dépôt Git local » se publie d’un clic sur sa bulle.

Un projet client peut aussi être relié au dossier qui contient ses dépôts déjà clonés (front, back,
documentation d’API…) : Nucléus les trouve, sur deux niveaux, et montre une bulle par dépôt, par exemple
**Azure DevOps · front**, qui ouvre sa page (dev.azure.com, visualstudio.com ou Azure DevOps Server). Leurs
liens ne sont pas à saisir : chaque dépôt cloné connaît le sien. « Initialiser Git » n’est alors pas proposé.

## Intégrations de tickets

Nucléus lit les tickets de **Jira Cloud**, **Azure DevOps**, **Trello** et **Gemini** (Countersoft), en lecture
seule : il ne modifie rien chez ces services. Vous vous connectez vous-même dans **Réglages › Intégrations**,
avec un jeton créé sur le service :

| Service      | À saisir                                     | Où créer le jeton                                                                                               |
| ------------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Jira Cloud   | site (`acme`), e-mail du compte, jeton d’API | [id.atlassian.com › Jetons d’API](https://id.atlassian.com/manage-profile/security/api-tokens)                  |
| Azure DevOps | organisation, jeton d’accès personnel        | `https://dev.azure.com/<organisation>/_usersSettings/tokens`, portées Work Items et Project and Team en lecture |
| Trello       | clé d’application, jeton                     | clé sur [trello.com/apps/admin](https://trello.com/apps/admin), puis « Obtenir un jeton » dans Nucléus          |
| Gemini       | adresse du serveur, utilisateur, clé d’API   | profil Gemini, onglet Password                                                                                  |

« Tester et enregistrer » vérifie le jeton avant de le garder. Les jetons sont chiffrés par Windows, restent dans
le processus principal et ne sont envoyés qu’au service concerné.

Ensuite, l’onglet **Tickets** du panneau d’informations d’un projet relie une ou plusieurs sources (projet Jira
ou Azure DevOps, tableau Trello, projet Gemini), avec un filtre JQL ou WIQL facultatif. Les tickets sont copiés
localement et actualisés à l’ouverture ou par un bouton ; recherche, filtres Tous / À moi / Ouverts et statut.
**Discuter de ce ticket** ouvre une conversation avec l’agent choisi : le premier message reprend le ticket, à
relire et compléter avant de l’envoyer.

## Structure

```
src/
├── shared/     types et contrat IPC partagés (ni Node ni DOM)
├── main/       processus principal : fenêtre, splashscreen (splash/), sécurité, IPC, règles métier (domain/), IA (ai/), tickets (integrations/), GitHub et GitLab (git/), base SQLite, réglages
├── preload/    pont sécurisé : expose window.nucleus à l’interface
└── renderer/   interface React : espace Nucléus (React Flow), inspecteur modifiable, dialogues, thèmes
tests/
├── unit/       Vitest : schéma, règles métier (cycles, cascades, conversations conservées), validation, réglages, sécurité, sauvegardes, disposition
└── e2e/        Playwright : lancement réel de l’application Electron
```

## Contribuer

Branches, format des commits et numéros de version : [CONTRIBUTING.md](CONTRIBUTING.md).
