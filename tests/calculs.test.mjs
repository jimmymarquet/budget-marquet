// Tests des calculs de l'appli (app.js) : lancer avec « node --test tests/ ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { charger } from './extraire.mjs';

const PARAMS = { comptes: [], types: ['Besoin', 'Envie', 'Épargne'], parties: ['Besoins du mois', 'Charges fixes', 'Budgets anticipés'], groupes: ['Foyer', 'Maison', 'Appartement'] };
const NOMS = ['FREQ', 'mens', 'numIn', 'calcData', 'virComptes', 'slug', 'bidOf', 'envLines', 'allocOf', 'monthData', 'isPending', 'budgets'];

function appli(etat = {}) {
  const F = { params: PARAMS, months: {}, drafts: {}, mvts: [], ...etat };
  const { fn, ctx } = charger('app.js', NOMS, { F, P: () => F.params, cur: etat.cur || '2026-12' });
  return { ...fn, F, ctx };
}
const proche = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg} : ${a} au lieu de ${b}`);

// Mois type : 2 salaires, un loyer, le crédit de l'appartement, une enveloppe en %, une en €, une répartition.
const mois = () => ({
  revenus: [
    { id: 'r1', source: 'Salaire A', montant: 2500, groupe: 'Foyer', compte: 'Courant B' },
    { id: 'r2', source: 'Salaire B', montant: 2000, groupe: 'Foyer', compte: 'Courant B' },
    { id: 'r3', source: 'Loyer', montant: 600, groupe: 'Appartement', compte: 'IMMO' },
  ],
  epargne: [
    { id: 'e1', enveloppe: 'ETF', montant: 0, pct: 0.10, compte: 'Livret', type: 2 },
    { id: 'e2', enveloppe: 'Enfant 1', montant: 50, pct: 0, compte: 'Enfant 1', type: 2 },
  ],
  prelevements: [
    { id: 'p1', partie: 1, nom: 'Crédit appartement', compte: 'IMMO', type: 0, groupe: 'Appartement', frequence: 'Mensuel', montant: 621.46 },
    { id: 'p2', partie: 0, nom: 'Courses', compte: 'Courant B', type: 0, groupe: 'Foyer', frequence: 'Mensuel', montant: 500 },
    { id: 'p3', partie: 2, nom: 'Vacances', compte: 'Livret', type: 1, groupe: 'Foyer', frequence: 'Annuel', montant: 1200 },
  ],
  repartition: [
    { id: 'x1', poste: 'Loisirs', pct: 0.5, compte: 'Livret', type: 1 },
    { id: 'x2', poste: 'Travaux', pct: 0.3, compte: 'Livret', type: 1 },
  ],
});

test('mens : montant ramené au mois selon la fréquence', () => {
  const { mens } = appli();
  assert.equal(mens({ montant: 1200, frequence: 'Annuel' }), 100);
  assert.equal(mens({ montant: 300, frequence: 'Trimestriel' }), 100);
  assert.equal(mens({ montant: 600, frequence: 'Semestriel' }), 100);
  assert.equal(mens({ montant: 100, frequence: 'Mensuel' }), 100);
  assert.equal(mens({ montant: 100 }), 100, 'sans fréquence = mensuel');
});

test('numIn : montants tapés à la main', () => {
  const { numIn } = appli();
  assert.equal(numIn('1 234,56 €'), 1234.56);
  assert.equal(numIn('−12'), -12);
  assert.equal(numIn(''), 0);
  assert.equal(numIn('abc'), 0);
});

test('calcData : base des % = revenus hors loyer + net locatif (effort locatif déduit)', () => {
  const c = appli().calcData(mois());
  proche(c.R, 5100, 'revenus');
  proche(c.RHL, 4500, 'revenus hors loyer');
  proche(c.chargesLoc, 621.46, 'charges de l\'appartement');
  proche(c.netLoc, -21.46, 'net locatif');
  proche(c.base, 4478.54, 'base des %');
  proche(c.E, 0.10 * 4478.54 + 50, 'épargne : % sur la base, plus le fixe');
});

test('calcData : sans loyer, la base = les revenus', () => {
  const m = mois(); m.revenus = m.revenus.filter(r => r.groupe !== 'Appartement');
  const c = appli().calcData(m);
  proche(c.chargesLoc, 0, 'pas de charges locatives sans loyer');
  proche(c.base, 4500, 'base');
});

test('calcData : reste à répartir et répartition ≤ 100 %', () => {
  const c = appli().calcData(mois());
  const prelev = 621.46 + 500 + 100;
  proche(c.C, prelev, 'prélèvements mensuels');
  proche(c.reste, 5100 - c.E - prelev, 'reste à répartir');
  proche(c.pctTot, 0.8, '% réparti');
  proche(c.RP, 0.8 * c.reste, 'montant réparti');
  proche(c.nonReparti, 0.2 * c.reste, 'reste non affecté');
});

test('calcData : reste négatif = rien à répartir', () => {
  const m = mois(); m.prelevements.push({ id: 'p9', partie: 1, nom: 'Gros', type: 0, groupe: 'Foyer', frequence: 'Mensuel', montant: 9000 });
  const c = appli().calcData(m);
  assert.ok(c.reste < 0);
  proche(c.RP, 0, 'montant réparti');
});

test('calcData : ratios du Bilan sans les charges de l\'appartement, effort locatif en besoin', () => {
  const c = appli().calcData(mois());
  proche(c.secHL[1], 0, 'charges fixes hors appartement');
  proche(c.byTypeHL[0], 500 + 21.46, 'besoins = courses + effort locatif');
});

test('virComptes : virements par compte, revenus déjà crédités déduits', () => {
  const L = appli().virComptes(mois());
  const v = Object.fromEntries(L.map(x => [x.compte, x.net]));
  proche(v['IMMO'], 21.46, 'IMMO : crédit − loyer = effort à verser');
  proche(v['Enfant 1'], 50, 'compte enfant');
  assert.ok(v['Courant B'] < 0, 'le compte qui reçoit les salaires est « à prendre sur »');
  const tot = L.reduce((a, x) => a + x.net, 0);
  const c = appli().calcData(mois());
  proche(tot, (c.E + c.C + c.RP) - 5100, 'somme des virements = affecté − revenus');
});

test('budgets : solde cumulé des mois mis à jour, dépenses, virements à faire, corrections', () => {
  const nov = { ...mois(), applique: true }, dec = { ...mois(), applique: true }, jan = { ...mois(), applique: false };
  const a = appli({ cur: '2026-12', months: { '2026-11': nov, '2026-12': dec, '2027-01': jan }, mvts: [
    { id: 'm1', mois: '2026-12', ligneId: 'e2', bid: 'b-enfant-1', sens: 'Dépense', montant: 30 },
    { id: 'm2', mois: '2026-12', ligneId: 'e2', bid: 'b-enfant-1', sens: 'Entrée', montant: 5 },
    { id: 'm3', mois: '2026-12', ligneId: 'e2', bid: 'b-enfant-1', sens: 'Dépense', montant: 8, payePar: 'Jimmy', statut: 'aFaire' },
    { id: 'm4', mois: '2026-12', ligneId: 'x2', bid: 'b-travaux', sens: 'Entrée', montant: 12, ajustement: true },
  ] });
  const B = a.budgets();
  proche(B['b-enfant-1'].alloc, 100, '2 mois mis à jour × 50 € (janvier pas encore)');
  proche(B['b-enfant-1'].solde, 100 - 30 + 5, 'solde : la dépense « virement à faire » ne sort pas encore');
  proche(B['b-enfant-1'].aVirer, 8, 'virement à faire');
  proche(B['b-vacances'].solde, 200, 'budget anticipé annuel lissé : 2 × 100');
  assert.equal(B['b-courses'], undefined, 'les besoins du mois ne sont pas des budgets');
  const c = a.calcData(dec);
  proche(B['b-travaux'].solde, 2 * 0.3 * c.reste + 12, 'répartition + correction');
});
