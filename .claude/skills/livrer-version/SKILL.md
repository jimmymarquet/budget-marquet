---
name: livrer-version
description: Prépare une nouvelle version de l'appli Budget Marquet pour la mise en ligne (numéro de version, cache, vérifications, ROADMAP et DECISIONS). À utiliser à la fin de toute modification de index.html, app.js ou config.js.
---

# Livrer une version de Budget Marquet

1. Lire le numéro actuel N dans `index.html` (`app.js?v=N`). Le nouveau est N+1.
2. Mettre N+1 aux 3 endroits, dans les fichiers d'origine :
   - `index.html` : `config.js?v=N+1` et `app.js?v=N+1` ;
   - `firebase-messaging-sw.js` : `const CACHE = 'budget-vN+1'` ;
   - `app.js` : `const APP_VERSION = N+1;` (affiché dans l'en-tête et dans Réglages > Compte).
3. Vérifier :
   - `node --check app.js` ne signale rien ;
   - `node --test tests/*.test.mjs` et `node tests/verifier-depot.mjs` passent (les mêmes vérifications tournent sur GitHub à chaque PR) ;
   - chaque `var(--…)` utilisé dans `index.html` et `app.js` est défini dans le bloc `:root` de `index.html` ;
   - aucune couleur en dur (`#…`) hors du bloc des tokens (sauf le logo Google de l'écran de connexion) ;
   - aucune adresse e-mail réelle ni fichier `firestore.rules` dans le dépôt.
4. Si possible, tester aux émulateurs (`http://localhost:<port>/?emu`, voir GESTION.md) : Bilan, Mon mois, Budget, Virements, Conseils, Réglages, en clair et en sombre.
5. Mettre à jour ROADMAP.md (ligne datée dans « Fait ») et DECISIONS.md si un choix a été fait.
6. Commit sur une branche, pull request vers `main`. La fusion met l'appli en ligne : ne jamais pousser directement sur `main`.
7. Si `apps-script/Code.gs` a changé : expliquer à Jimmy pas à pas comment le recoller et redéployer (Gérer les déploiements > crayon > Nouvelle version).
