# Feuille de route

Mise à jour à la fin de chaque tâche. Le plus récent en haut de chaque partie.

## Fait
- **06/12/2026 (v13)** : bonnes pratiques du projet. GESTION.md, ROADMAP.md, DECISIONS.md et CLAUDE.md ; design tokens réorganisés en primitives + rôles (standards-ui), couleurs en dur de `app.js` remplacées par des tokens, bloc du thème sombre en double retiré ; hook anti-copie et skill `/livrer-version`. Vérifié aux émulateurs : 30 écrans identiques avant / après (clair et sombre).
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
- `app.js` : quelques tailles de texte en dur dans le HTML généré (14 à 20 px) à passer sur `--text-*`.
- `index.html` : passer les marges et espacements internes (`padding`, `gap`, `margin`) sur l'échelle `--space-*`, et les tailles de texte restantes (10,5 / 11,5 / 17 / 19 / 22 / 25 px) sur l'échelle `--text-*`, en acceptant de petits arrondis.
- `app.js` (843 lignes, un seul fichier) : le découper en modules (`calculs.js`, `vues/*.js`, `firestore.js`) une fois des tests en place.
- Ajouter des tests automatiques des calculs (reste à répartir, répartition ≤ 100 %, soldes cumulés, virements) avec les émulateurs Firebase.
- Ajouter une vérification automatique sur GitHub (Actions) à chaque pull request : syntaxe JS, tokens CSS tous définis, pas d'adresse e-mail ni de `firestore.rules` réel dans le dépôt.

Défauts relevés (déjà présents avant la v13)
- Thème sombre, onglet Budget : le bouton « Saisir les montants actuels de mes comptes » est blanc sur fond clair, texte quasi illisible.

Outillage Claude Code (recommandations du skill claude-code-setup, non installées)
- Serveur MCP **Playwright** : permettrait à Claude de vérifier l'appli à l'écran à chaque changement.
- Sous-agent **revue-ui** (`.claude/agents/`) : relit chaque modification d'interface selon standards-ui (contraste AA, zones de 44 px, états).
- Hook **après modification** : lancer `node --check app.js` et la vérification des tokens automatiquement.

Fonctionnalités
- **Point de départ de la budgétisation** (demandé le 06/12/2026). Fonction « Débuter avec l'appli » dans Réglages : choisir le mois de départ (ici décembre 2026) ; les mois, mouvements et soldes d'avant ne comptent plus. Recommandé : réinitialisation guidée avec écran de confirmation (et rappel de ce qui sera effacé) plutôt qu'une suppression silencieuse. À trancher : supprimer les mois d'avant dans Firestore et le Google Sheet, ou les garder en archive en fixant seulement un « mois de départ » (`parametres.moisDepart`) ignoré par les calculs. Noter le choix dans DECISIONS.md.
- **Revenus locatifs en net** (validé par Jimmy le 06/12/2026). Relier chaque loyer encaissé (locataires) à son crédit et à ses charges (taxe foncière comprise) et calculer un résultat net locatif = loyer − crédit − charges. La base de l'épargne et des enveloppes en % (« se payer en premier ») devient salaires + résultat net locatif, jamais le loyer brut. Un net négatif est déduit de la base (aujourd'hui environ −21 € par mois que Jimmy complète de sa poche : base = salaires − 21 €) et affiché clairement comme un effort mensuel, avec un KPI « Effort locatif » dans le Bilan. À prévoir : lien loyer ↔ crédit dans l'étape Revenus de Mon mois, affichage du net (Mon mois et Bilan), nouveau calcul de la base dans `calcData` (et identique dans le Google Sheet), colonne(s) dans l'onglet Revenus du Sheet (contrat de données à mettre à jour).
- Retour Excel → appli (déclencheur Apps Script qui relit les modifications faites à la main dans le Sheet).
- Version Firebase : `10.12.2` à mettre à jour un jour, en testant aux émulateurs avant.
