// Valeurs publiques de l'appli. Aucun secret ici : la sécurité vient des règles Firestore
// (seules vos deux adresses Google y ont accès) et de la vérification faite par le script du Google Sheet.
self.BUDGET_CONFIG = {
  firebase: {
    apiKey: "AIzaSyC7F5yp-mzmZxI4WkGdihQwZBX-0zZOAYQ",
    authDomain: "budget-marquet.firebaseapp.com",
    projectId: "budget-marquet",
    storageBucket: "budget-marquet.firebasestorage.app",
    messagingSenderId: "960603643602",
    appId: "1:960603643602:web:580462ed0b831660d0570b"
  },
  // Clé publique « Certificats Web Push » (Paramètres du projet > Cloud Messaging)
  vapidKey: "BI-aW7DRYdB4YapLtGZtFEcIT3rfbuztNlvdGZn5E5pB6PV77825r05TkgIMcpJL2tTPlVysLzHNOUwuw-48p80",
  // Adresse de l'application web Apps Script du Google Sheet (se termine par /exec)
  scriptUrl: "https://script.google.com/macros/s/AKfycbyNQWKt9GkJmkqtHDSPmayY8QCvbx2jWqHy8xcVIJUXK6S51wieNCXZNQY4RvVdvswQGQ/exec"
};
