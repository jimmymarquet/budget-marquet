// Vérifications du dépôt public, lancées à chaque pull request (voir .github/workflows/verifications.yml).
// 1) chaque var(--…) utilisé est défini dans index.html ; 2) aucune adresse e-mail réelle ; 3) aucun vrai firestore.rules.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const racine = new URL('..', import.meta.url).pathname;
const lire = f => readFileSync(join(racine, f), 'utf8');
const erreurs = [];

// 1) Design tokens
const html = lire('index.html'), app = lire('app.js');
const definis = new Set([...html.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map(m => m[1]));
const utilises = new Set([...(html + app).matchAll(/var\((--[a-z0-9-]+)/gi)].map(m => m[1]));
for (const t of utilises) if (!definis.has(t)) erreurs.push('Token CSS non défini : ' + t);

// 2) Adresses e-mail (seuls les exemples sont permis)
const permis = /^(ADRESSE_\d+@gmail\.com|[a-z]+@test\.fr|[a-z]+@example\.(com|org))$/i;
const fichiers = [];
(function parcourir(d) {
  for (const n of readdirSync(join(racine, d))) {
    if (['.git', 'node_modules', 'icons'].includes(n)) continue;
    const p = join(d, n);
    statSync(join(racine, p)).isDirectory() ? parcourir(p) : fichiers.push(p);
  }
})('');
for (const f of fichiers) {
  for (const m of lire(f).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g))
    if (!permis.test(m[0])) erreurs.push('Adresse e-mail dans ' + f + ' : ' + m[0].replace(/^(.).*@/, '$1…@'));
}

// 3) Pas de vraies règles Firestore
if (existsSync(join(racine, 'firestore.rules'))) erreurs.push('firestore.rules ne doit pas être dans le dépôt public.');

if (erreurs.length) { console.error(erreurs.join('\n')); process.exit(1); }
console.log('Dépôt vérifié : ' + utilises.size + ' tokens CSS définis, ' + fichiers.length + ' fichiers sans adresse e-mail réelle, pas de firestore.rules.');
