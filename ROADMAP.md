# Feuille de route

Mise à jour à la fin de chaque tâche. Le plus récent en haut de chaque partie.

## Fait
- **06/12/2026** : bonnes pratiques du projet. GESTION.md, ROADMAP.md, DECISIONS.md et CLAUDE.md ; design tokens réorganisés en primitives + rôles (standards-ui), sans changement visible.
- **28/11/2026 (v12)** : Mon mois en 7 étapes avec Récapitulatif ; virements par compte dans Budget, Bilan et Mon mois ; carte « Solde du budget général » en haut du Bilan ; bouton ± et montants négatifs en rouge ; « + Ajouter un budget » depuis l'onglet Budget ; mise à jour de l'appli sans cache périmé.
- **28/11/2026** : onglet Virements (dépense payée par Jimmy ou Jennifer, statut « à faire » puis « fait ») ; vue Budget général / mois ; saisie groupée des montants actuels.
- **28/11/2026** : refonte de Budget en enveloppes à solde cumulé ; Mon mois devient la configuration du mois, appliquée aux budgets par « Commencer la budgétisation » / « Mettre à jour le budget ».
- **27/11/2026** : appli PWA Firebase (connexion Google, Firestore, brouillon puis envoi avec confirmation, mouvements dépense / entrée, onglet Conseils, KPI, règle 50/30/20) ; Apps Script du Google Sheet (miroir, notifications) déployé et branché ; mise en ligne sur GitHub Pages.
- **27/11/2026** : fichier Excel structuré v1 (Tableau de bord, KPI, Revenus, Épargne, Prélèvements, Répartition, Mouvements, Envois, Journal, Paramètres) et contrat de données appli ↔ Sheet.

## En cours
- Rien.

## À faire
Priorité haute
- Vérifier sur les deux téléphones que la notification arrive bien à l'autre personne à chaque mise à jour du budget (le test direct de l'Apps Script est impossible depuis le cloud).
- Valider les hypothèses H1 à H7 de l'onglet « Lisez-moi » du fichier Excel.
- Corriger dans le fichier d'origine le bug Déc.-26 AG49 (pointe vers la table d'octobre).

Qualité du code (refactorisations non faites car plus risquées, à faire par petites étapes vérifiées)
- `app.js` : remplacer les ~60 attributs `style="…"` écrits dans le HTML généré par des classes utilitaires dans `index.html` (`.mt-2`, `.text-danger`…).
- `index.html` : passer les marges et espacements internes (`padding`, `gap`, `margin`) sur l'échelle `--space-*`, et les tailles de texte restantes (10,5 / 11,5 / 17 / 19 / 22 / 25 px) sur l'échelle `--text-*`, en acceptant de petits arrondis.
- `app.js` (843 lignes, un seul fichier) : le découper en modules (`calculs.js`, `vues/*.js`, `firestore.js`) une fois des tests en place.
- Ajouter des tests automatiques des calculs (reste à répartir, répartition ≤ 100 %, soldes cumulés, virements) avec les émulateurs Firebase.
- Ajouter une vérification automatique sur GitHub (Actions) à chaque pull request : syntaxe JS, tokens CSS tous définis, pas d'adresse e-mail ni de `firestore.rules` réel dans le dépôt.
- Le logo de l'écran de connexion utilise encore des couleurs écrites en dur dans le SVG (`fill="#F2F5F3"`).

Fonctionnalités
- Retour Excel → appli (déclencheur Apps Script qui relit les modifications faites à la main dans le Sheet).
- Version Firebase : `10.12.2` à mettre à jour un jour, en testant aux émulateurs avant.
