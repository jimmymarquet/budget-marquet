# Journal des décisions

Une ligne par choix, la plus récente en haut. Format : `AAAA-MM-JJ — Choix : X plutôt que Y — Raison : …`

- 2026-12-06 — Choix : règles « pas de copie » et « pas de firestore.rules » imposées par un hook Claude Code plutôt que seulement écrites — Raison : le dépôt est public et la règle s'applique même si un fil oublie de lire GESTION.md.
- 2026-12-06 — Choix : tokens à deux couches (primitives puis rôles `--color-*`) dans le bloc `:root` de `index.html` plutôt qu'un fichier `tokens.css` séparé — Raison : l'appli tient en un seul fichier HTML de styles (règle standards-ui) et un fichier de plus serait une requête et un cache de plus à gérer.
- 2026-12-06 — Choix : thème sombre suivant uniquement le réglage du téléphone (`prefers-color-scheme`) — Raison : le sélecteur `data-theme` n'était utilisé nulle part dans `app.js` ; son bloc en double a été retiré.
- 2026-12-06 — Choix : fichiers de suivi GESTION.md, ROADMAP.md, DECISIONS.md à la racine du dépôt plutôt que dans le dossier du projet Claude — Raison : une seule version, historisée par Git, lisible sur GitHub depuis le téléphone.
- 2026-11-28 — Choix : budgets = enveloppes à solde cumulé (mois « appliqués » + entrées − dépenses + corrections) plutôt qu'un budget recalculé chaque mois — Raison : suivre ce qui reste réellement dans chaque enveloppe d'un mois sur l'autre.
- 2026-11-28 — Choix : virement validé par suppression puis recréation du mouvement plutôt qu'une modification — Raison : les règles Firestore interdisent la modification des mouvements (historique fiable).
- 2026-11-27 — Choix : GitHub Pages (dépôt public `jimmymarquet/budget-marquet`) plutôt que Firebase Hosting ou le PC de Jimmy — Raison : gratuit, sans carte bancaire, mise en ligne par simple fusion dans `main` ; contrepartie : dépôt public, donc aucune donnée ni adresse dedans.
- 2026-11-27 — Choix : Apps Script lié au Google Sheet (application web) plutôt que Cloud Functions — Raison : Cloud Functions exige le forfait payant Blaze ; le script fait le miroir Excel et envoie les notifications gratuitement, en vérifiant le jeton Firebase de l'appelant.
- 2026-11-27 — Choix : Firebase Spark (Firestore en région eur3, connexion Google) plutôt qu'un hébergement o2switch avec base MySQL — Raison : synchro temps réel entre deux téléphones et notifications Android sans serveur à maintenir, gratuit ; contrepartie : fournisseur américain (Cloud Act) même si les données sont en Europe. Usage strictement familial.
- 2026-11-27 — Choix : Google Sheet comme miroir structuré plutôt que le fichier .xlsm d'origine — Raison : un .xlsx sur Drive ne peut pas être modifié ligne par ligne par l'API ; le Sheet reste téléchargeable en Excel.
- 2026-11-27 — Choix : appli web installable (PWA) plutôt qu'une appli Android du Play Store — Raison : gratuit, une seule base de code, mise à jour instantanée sur les deux téléphones.
