// Tests du script du Google Sheet (apps-script/Code.gs) : formules au format du Sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { charger, lire } from './extraire.mjs';

const avecSeparateur = sep => {
  const ss = { getSheetByName: () => ({ getRange: () => ({ getFormula: () => '=SUMIFS(Rev_Montant' + sep + 'Rev_Mois' + sep + 'SelMois)' }) }), getSpreadsheetLocale: () => 'fr_FR' };
  return charger('apps-script/Code.gs', ['sep_', 'loc_'], { SEP_: null, ss_: () => ss }).fn;
};

test('Code.gs : syntaxe valide', () => { new Function(lire('apps-script/Code.gs')); });

test('loc_ : Sheet en français → « ; » et « \\ » dans les tableaux, texte entre guillemets intact', () => {
  const { loc_ } = avecSeparateur(';');
  assert.equal(loc_('=IF(A1="a,b",SUM(B1,B2),0)'), '=IF(A1="a,b";SUM(B1;B2);0)');
  assert.equal(loc_('=MATCH(X,{"Mensuel","Annuel"},0)'), '=MATCH(X;{"Mensuel"\\"Annuel"};0)');
});

test('loc_ : Sheet en anglais → formule inchangée', () => {
  const { loc_ } = avecSeparateur(',');
  assert.equal(loc_('=SUM(B1,B2)'), '=SUM(B1,B2)');
});
