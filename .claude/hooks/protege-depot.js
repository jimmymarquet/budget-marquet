// Hook PreToolUse (Write/Edit) : protège le dépôt public.
// Bloque : une copie d'un fichier existant (règle GESTION.md n°3) et un vrai fichier firestore.rules (adresses e-mail).
const fs = require('fs'), path = require('path');
let input = '';
process.stdin.on('data', d => input += d).on('end', () => {
  const p = (JSON.parse(input || '{}').tool_input || {}).file_path || '';
  const nom = path.basename(p);
  const stop = msg => { process.stderr.write(msg); process.exit(2); };
  if (nom === 'firestore.rules') stop('Interdit : le vrai firestore.rules contient les adresses e-mail. Modifier firestore.rules.exemple.');
  if (fs.existsSync(p)) process.exit(0); // modification d'un fichier existant : toujours permis
  if (/(copie|copy|backup|[-_.](old|bak|ancien|v\d+))(\.|$)/i.test(nom))
    stop('Interdit : ne jamais créer de copie d\'un fichier existant. Modifier l\'original (Git garde l\'historique).');
  process.exit(0);
});
