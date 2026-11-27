# Budget Marquet

Appli de budget familial installable sur Android (PWA), synchronisée entre deux téléphones.

- Données : Firebase Firestore (forfait gratuit), connexion Google.
- Accès limité à deux comptes par les règles Firestore (`firestore.rules.exemple`, à coller dans la console Firebase avec les vraies adresses).
- Recopie dans un Google Sheet et notifications : script `apps-script/Code.gs`, à installer dans le Google Sheet.

Aucune donnée de budget n'est stockée dans ce dépôt.
