# Feuille de route

Mise à jour à la fin de chaque tâche. Le plus récent en haut de chaque partie.
Format : cases à cocher, `- [x]` fait, `- [ ]` à faire. Une tâche terminée passe de « À faire » à « Fait », cochée et datée.

## Fait
- [x] **06/12/2026** : appli réglée avec Jimmy, pas à pas : point de départ en décembre 2026, comptes budget choisis, revenus et charges de l'appartement dans le groupe « Appartement » sur le compte IMMO, épargne des enfants séparée en deux, budget de décembre envoyé et montants actuels saisis.
- [x] **06/12/2026** : notifications testées par Jimmy sur les deux téléphones, dans les deux sens (dépense de test).
- [x] **06/12/2026** : nouveau `Code.gs` recollé et redéployé par Jimmy, `alignerBaseSheet` exécuté : Tableau de bord et KPI du Google Sheet sur la même base que l'appli. Le Sheet est réglé en français (formules avec « ; »), le script s'y adapte.
- [x] **06/12/2026** : hypothèses H1 à H7 du fichier Excel validées. Bug de la cellule AG49 de décembre corrigé dans l'ancien fichier (gardé hors du dépôt).
- [x] **06/12/2026 (Apps Script)** : Google Sheet aligné sur l'appli v15. Menu « Budget Marquet > Aligner les calculs sur l'appli » (fonction `alignerBaseSheet` de `Code.gs`) : enveloppes en % du Tableau de bord et des KPI calculées sur la base (revenus hors loyer + net locatif) ; taux d'épargne, charges fixes, besoins et envies sans les charges de l'appartement, l'effort locatif comptant en besoin. Nouvelles lignes : Tableau de bord B24:C25 et KPI lignes 34-35 (charges de l'appartement, base des %). Vérifié avec LibreOffice sur un mois type (résultats identiques à l'appli). Relançable sans risque.
- [x] **06/12/2026 (v15)** : numéro de version affiché dans l'en-tête (« Jimmy & Jennifer · v15 »), une seule source `APP_VERSION` dans `app.js`. Bilan : « Revenus du mois » hors loyers ; les charges du groupe Appartement sortent des rubriques et seul l'effort locatif (net négatif) apparaît dans la répartition. Taux d'épargne, poids des charges fixes, règle 50/30/20, évolution sur 6 mois et Conseils calculés sur la base (revenus hors loyer − effort locatif), sans les charges locatives. Onglet Budget : deux gros boutons « − Ajouter une dépense » (choix du budget par compte / nom / type, puis montant et qui a payé) et « ⇄ Virements à faire » (virements du mois vers les comptes + remboursements avec « Fait ✓ »), pensés pour Jennifer. ROADMAP en cases à cocher.
- [x] **06/12/2026 (v14)** : net locatif (loyers − charges du 3e groupe « Appartement ») ; les enveloppes en % se calculent sur revenus hors loyers + net locatif ; carte « Effort locatif » / « Net locatif » dans le Bilan et détail dans Mon mois > Revenus. Point de départ dans Réglages (« Débuter avec l'appli ») : les mois d'avant restent dans Firestore mais ne comptent plus, réversible. Bouton « Saisir les montants actuels » lisible en thème sombre. Testé aux émulateurs (clair et sombre).
- [x] **06/12/2026 (v13)** : bonnes pratiques du projet. GESTION.md, ROADMAP.md, DECISIONS.md et CLAUDE.md ; design tokens réorganisés en primitives + rôles (standards-ui), couleurs en dur de `app.js` remplacées par des tokens, bloc du thème sombre en double retiré ; hook anti-copie et skill `/livrer-version`. Vérifié aux émulateurs : 30 écrans identiques avant / après (clair et sombre).
- [x] **28/11/2026 (v12)** : Mon mois en 7 étapes avec Récapitulatif ; virements par compte dans Budget, Bilan et Mon mois ; carte « Solde du budget général » en haut du Bilan ; bouton ± et montants négatifs en rouge ; « + Ajouter un budget » depuis l'onglet Budget ; mise à jour de l'appli sans cache périmé.
- [x] **28/11/2026** : onglet Virements (dépense payée par Jimmy ou Jennifer, statut « à faire » puis « fait ») ; vue Budget général / mois ; saisie groupée des montants actuels.
- [x] **28/11/2026** : refonte de Budget en enveloppes à solde cumulé ; Mon mois devient la configuration du mois, appliquée aux budgets par « Commencer la budgétisation » / « Mettre à jour le budget ».
- [x] **27/11/2026** : appli PWA Firebase (connexion Google, Firestore, brouillon puis envoi avec confirmation, mouvements dépense / entrée, onglet Conseils, KPI, règle 50/30/20) ; Apps Script du Google Sheet (miroir, notifications) déployé et branché ; mise en ligne sur GitHub Pages.
- [x] **27/11/2026** : fichier Excel structuré v1 (Tableau de bord, KPI, Revenus, Épargne, Prélèvements, Répartition, Mouvements, Envois, Journal, Paramètres) et contrat de données appli ↔ Sheet.

## En cours
- Rien pour l'instant.

## À faire
### Priorité haute

### Qualité du code (refactorisations non faites car plus risquées, à faire par petites étapes vérifiées)
- [ ] `app.js` : remplacer les ~60 attributs `style="…"` écrits dans le HTML généré par des classes utilitaires dans `index.html` (`.mt-2`, `.text-danger`…).
- [ ] `app.js` : quelques tailles de texte en dur dans le HTML généré (14 à 20 px) à passer sur `--text-*`.
- [ ] `index.html` : passer les marges et espacements internes (`padding`, `gap`, `margin`) sur l'échelle `--space-*`, et les tailles de texte restantes (10,5 / 11,5 / 17 / 19 / 22 / 25 px) sur l'échelle `--text-*`, en acceptant de petits arrondis.
- [ ] `app.js` (843 lignes, un seul fichier) : le découper en modules (`calculs.js`, `vues/*.js`, `firestore.js`) une fois des tests en place.
- [ ] Ajouter des tests automatiques des calculs (reste à répartir, répartition ≤ 100 %, soldes cumulés, virements) avec les émulateurs Firebase.
- [ ] Ajouter une vérification automatique sur GitHub (Actions) à chaque pull request : syntaxe JS, tokens CSS tous définis, pas d'adresse e-mail ni de `firestore.rules` réel dans le dépôt.

### Outillage Claude Code (recommandations du skill claude-code-setup, non installées)
- [ ] Serveur MCP **Playwright** : permettrait à Claude de vérifier l'appli à l'écran à chaque changement.
- [ ] Sous-agent **revue-ui** (`.claude/agents/`) : relit chaque modification d'interface selon standards-ui (contraste AA, zones de 44 px, états).
- [ ] Hook **après modification** : lancer `node --check app.js` et la vérification des tokens automatiquement.

### Fonctionnalités
- [ ] Onglets « Dette » et « Bourse » de l'ancien fichier : mis de côté, à décider plus tard.
- [ ] **Point de départ, suppression définitive** (si Jimmy le demande) : effacer les mois archivés dans Firestore et le Google Sheet, avec confirmation.
- [ ] Retour Excel → appli (déclencheur Apps Script qui relit les modifications faites à la main dans le Sheet).
- [ ] Version Firebase : `10.12.2` à mettre à jour un jour, en testant aux émulateurs avant.
