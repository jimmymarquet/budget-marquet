# Gestion du projet Budget Marquet

Règles de travail pour toute personne (ou Claude) qui intervient sur ce dépôt. À lire au début de chaque fil, avec [ROADMAP.md](ROADMAP.md) et [DECISIONS.md](DECISIONS.md).

## Le projet en bref
- Appli de budget familial pour Jimmy et Jennifer, installée sur leurs deux téléphones Android (PWA).
- En ligne : https://jimmymarquet.github.io/budget-marquet/ (GitHub Pages, branche `main`, fichiers à la racine).
- Données : Firebase Firestore (forfait gratuit Spark), connexion Google, accès limité aux deux comptes.
- Recopie dans le Google Sheet « Budget Familial MARQUET » et notifications : Apps Script lié au Sheet (`apps-script/`).
- Langue : tout en français (interface, code commenté, documents).

## Règles de travail
1. **Au début de chaque fil** : lire GESTION.md, ROADMAP.md et DECISIONS.md.
2. **À la fin de chaque tâche** : mettre à jour ROADMAP.md (fait / en cours / à faire, en cases à cocher `- [x]` / `- [ ]`) et DECISIONS.md (une ligne par choix) soi-même, dans le même commit que le travail.
3. **Jamais de copie d'un fichier existant** (pas de `app-v2.js`, `index-old.html`, `copie de…`) : on modifie l'original, Git garde l'historique.
4. **Rien ne doit casser en production** : l'appli sert tous les jours. Tout changement passe par une branche et une pull request, vérifiée avant fusion dans `main`.
5. **Gratuit uniquement** : rester sur le forfait Firebase Spark (pas de Blaze, pas de Cloud Functions), GitHub Pages, Apps Script.
6. **Dépôt public** : aucune donnée de budget, aucune adresse e-mail, aucun fichier `firestore.rules` réel. Les valeurs de `config.js` sont publiques par nature (la sécurité vient des règles Firestore et du contrôle fait par l'Apps Script).
7. **Skills à appliquer** : `methode-projet` (plan court avant gros changement, réponses courtes), `standards-ui` (tokens et composants communs), `choix-techniques` (2 à 3 options comparées avant tout nouvel outil ou service).
8. **Expliquer simplement** à Jimmy toute action qu'il doit faire lui-même (console Firebase, Apps Script, GitHub), pas à pas.

## Livrer une nouvelle version de l'appli
À chaque changement de `index.html`, `app.js` ou `config.js` (sinon les téléphones peuvent garder l'ancienne version en cache), passer de N à N+1 :
- `?v=N` des deux balises `<script>` en bas de `index.html` ;
- `const CACHE = 'budget-vN'` dans `firebase-messaging-sw.js` ;
- `const APP_VERSION = N` en haut de `app.js` (affiché dans l'en-tête, sous « Jimmy & Jennifer », et dans Réglages > Compte).

Le skill du projet `/livrer-version` (`.claude/skills/livrer-version/`) fait ces étapes et les vérifications.

Si `apps-script/Code.gs` change : Jimmy le recolle dans le Google Sheet (Extensions > Apps Script), puis Déployer > Gérer les déploiements > crayon > Nouvelle version. L'URL `/exec` ne change pas. Si le Tableau de bord ou les KPI doivent être recalés (structure du fichier), menu du Sheet « Budget Marquet > Aligner les calculs sur l'appli » (fonction `alignerBaseSheet`, relançable).

## Architecture
| Fichier | Rôle |
|---|---|
| `index.html` | Structure de l'appli et **tous les styles** (bloc `:root` = design tokens, puis composants). |
| `app.js` | Logique : connexion, synchro Firestore, écrans (Bilan, Mon mois, Budget, Virements, Conseils, Réglages). |
| `config.js` | Configuration publique Firebase, clé VAPID, URL de l'Apps Script. |
| `firebase-messaging-sw.js` | Service worker : notifications en arrière-plan et fonctionnement hors connexion. |
| `manifest.webmanifest`, `icons/` | Installation sur Android. |
| `apps-script/` | Script du Google Sheet (miroir Excel + notifications). |
| `firestore.rules.exemple` | Modèle des règles de sécurité, à coller dans la console avec les vraies adresses. |

Données Firestore (sous `foyers/marquet`) : `parametres` (dans le document ; `parametres.moisDepart` = point de départ, les mois d'avant ne sont pas chargés), `mois/{AAAA-MM}`, `brouillons/{uid}_{AAAA-MM}`, `mouvements/{id}`, `journal/{id}`, `membres/{uid}`.

Contrat avec le Google Sheet : noms d'onglets et de colonnes figés. Les listes Parties, Types et Groupes des Paramètres sont repérées **par leur position** : ne jamais les réordonner. Le 3e groupe (« Appartement ») est le groupe locatif : ses loyers et ses charges donnent le net locatif, base des enveloppes en %.

## Automatisations Claude Code (dans `.claude/`)
- **Hook `protege-depot`** : bloque la création d'une copie de fichier (`*-copie*`, `*-old*`, `*-v2*`…) et d'un vrai `firestore.rules`.
- **Skill `/livrer-version`** : numéro de version, cache, vérifications, mise à jour de ROADMAP et DECISIONS.
- Autres recommandations, à installer plus tard si besoin : voir « Outillage » dans ROADMAP.md.

## Styles (standards-ui)
- Toutes les couleurs, polices, tailles, rayons et ombres passent par les tokens du bloc `:root` de `index.html`. Pas de deuxième fichier de tokens.
- Deux couches : primitives (palette brute, `--green-700`, `--neutral-50`…) puis rôles (`--color-primary`, `--color-text`, `--chart-1`…). Les composants et `app.js` n'utilisent que les rôles.
- Échelles : `--text-2xs` à `--text-xl`, `--space-1` à `--space-6`, `--radius-sm` à `--radius-full`, `--shadow-md`.
- Thème sombre : seuls les rôles changent, dans le bloc `@media (prefers-color-scheme: dark)`.
- Composants communs déjà définis : `.card`, `.btn` (`.ghost`, `.danger`), `.field`, `.item`/`.list`, `.chip`, `.pill`, `.seg`, `.note`, `.toast`, `.sheet`, `.tabs`. Les réutiliser avant d'en créer.

## Tests automatiques
- `node --test tests/*.test.mjs` : calculs de `app.js` (base des %, reste à répartir, répartition, virements, soldes des budgets) et formules de `Code.gs` (format du Sheet en français). Les tests recopient les fonctions de `app.js` dans un bac à sable (`tests/extraire.mjs`) : l'appli n'est pas modifiée. Si une fonction testée est renommée, mettre à jour la liste `NOMS` du test.
- `node tests/verifier-depot.mjs` : tokens CSS tous définis, aucune adresse e-mail réelle, pas de `firestore.rules`.
- GitHub Actions (`.github/workflows/verifications.yml`) lance tout cela à chaque pull request : une croix rouge sur la PR = ne pas fusionner.

## Tester sans toucher aux vraies données
Émulateurs Firebase (auth 9099, firestore 8080), puis ouvrir `http://localhost:<port>/?emu`. Dans la console du navigateur : `__test.login('jimmy@test.fr')`.
