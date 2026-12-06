// Extrait des fonctions de app.js ou de Code.gs pour les tester sans navigateur ni Firebase.
// Le code de l'appli n'est pas modifié : on recopie le texte des fonctions voulues dans un bac à sable.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const lire = chemin => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

// Texte d'une déclaration de haut niveau : « function nom(…) { … } » ou « const nom = … ; » (une ligne).
export function source(code, nom) {
  const fn = code.search(new RegExp('^function ' + nom + '\\(', 'm'));
  if (fn >= 0) {
    let i = code.indexOf('{', code.indexOf(')', fn)), prof = 0;
    for (; i < code.length; i++) { if (code[i] === '{') prof++; else if (code[i] === '}' && --prof === 0) break; }
    return code.slice(fn, i + 1);
  }
  const m = code.match(new RegExp('^const ' + nom + ' = .*$', 'm'));
  if (!m) throw new Error('Introuvable : ' + nom);
  return m[0];
}

// Charge les déclarations demandées dans un contexte qui fournit les variables globales données.
export function charger(chemin, noms, globales = {}) {
  const code = lire(chemin);
  const ctx = vm.createContext({ ...globales });
  vm.runInContext(noms.map(n => source(code, n)).join('\n') + '\n;this.__ = {' + noms.join(',') + '};', ctx);
  return { fn: ctx.__, ctx };
}
