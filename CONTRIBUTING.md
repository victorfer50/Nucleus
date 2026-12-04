# Contribuer à Nucléus

## Branches

| Branche         | Rôle                                                 |
| --------------- | ---------------------------------------------------- |
| `main`          | versions publiées, stables ; jamais de commit direct |
| `develop`       | travail terminé, prochaine version                   |
| `feature/<nom>` | une fonctionnalité, créée depuis `develop`           |
| `fix/<nom>`     | une correction, créée depuis `develop`               |

Noms de branche courts, en minuscules, sans accents, mots séparés par des tirets : `feature/dossiers-projets`,
`fix/zoom-espace`.

## Cycle d’une fonctionnalité

1. Créer la branche depuis `develop` : `git switch -c feature/<nom> develop`.
2. Commiter dessus, au format ci-dessous.
3. Si `develop` a avancé entre-temps : `git rebase develop`, puis renuméroter les commits de la branche pour
   qu’ils suivent la dernière version de `develop`.
4. Fusionner sans commit de fusion : `git switch develop`, puis `git merge --ff-only feature/<nom>`.
5. Supprimer la branche : `git branch -d feature/<nom>`.

L’historique de `develop` reste ainsi une suite linéaire de versions, chaque commit portant la sienne.

## Versions

Format `vMAJEUR.MINEUR.CORRECTIF` ([SemVer](https://semver.org/lang/fr/)), sans zéro devant : `v0.1.46`.

- Chaque commit augmente le correctif de 1 et porte ce numéro dans `package.json` :
  `npm version 0.1.46 --no-git-tag-version` (met aussi à jour `package-lock.json`).
- Le mineur ou le majeur change sur décision du mainteneur ; le correctif repart alors de 0 (`v0.2.0`).
- La version s’affiche dans Réglages › À propos et dans le nom de l’installateur.

## Commits

- **Titre** : la version puis quelques mots, en français, sans point final (50 caractères environ).
- **Description**, après une ligne vide : ce qui change et pourquoi, lignes de 72 caractères au plus.

```
v0.1.46 Dossiers propres à chaque projet

- Un dossier appartient au projet sélectionné à sa création.
- La migration 10 rattache les dossiers existants à leur projet.
```

## Publication

`main` rattrape `develop` puis une étiquette annotée marque la version :

```powershell
git switch main
git merge --ff-only develop
git tag -a v0.1.46 -m "v0.1.46"
git push origin main v0.1.46
```

## Avant de commiter

- `npm run check` : types, lint et tests unitaires ;
- `npm run test:e2e` pour un changement visible dans l’application ;
- `npm run format` pour la mise en forme (Prettier).
