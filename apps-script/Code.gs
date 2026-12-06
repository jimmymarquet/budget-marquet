/**
 * Budget Marquet : pont entre l'appli et le Google Sheet « Budget Familial MARQUET ».
 * - Recopie dans le fichier chaque budget envoyé, chaque dépense / entrée et chaque renommage.
 * - Envoie la notification au téléphone de l'autre.
 * Gratuit : tourne sur le compte Google de Jimmy, sans serveur ni carte bancaire.
 *
 * Propriétés du script à remplir (Paramètres du projet > Propriétés du script) :
 *   FIREBASE_API_KEY     la valeur apiKey de firebaseConfig
 *   FIREBASE_PROJECT_ID  la valeur projectId de firebaseConfig
 *   MEMBRES              adresse1=Jimmy,adresse2=Jennifer
 *   APP_URL              adresse de l'appli (https://<projet>.web.app), pour ouvrir l'appli depuis la notification
 */

var FORMULE_REEL = '=IF(COUNTIF(Mv_IDLigne,INDEX($A:$A,ROW()))=0,"",SUMIFS(Mv_Montant,Mv_IDLigne,INDEX($A:$A,ROW()),Mv_Sens,"Dépense")-SUMIFS(Mv_Montant,Mv_IDLigne,INDEX($A:$A,ROW()),Mv_Sens,"Entrée"))';
var FORMULE_RESTE = '=IF(INDEX($K:$K,ROW())="","",INDEX($J:$J,ROW())/CHOOSE(MATCH(INDEX($I:$I,ROW()),{"Mensuel","Trimestriel","Semestriel","Annuel"},0),1,3,6,12)-INDEX($K:$K,ROW()))';
var MOIS_FR = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];

// Colonnes (1 = A) touchées par le renommage d'une valeur de liste.
var RENOMMAGE = {
  comptes:          [['Revenus', 6], ['Épargne', 6], ['Prélèvements', 5], ['Répartition', 5], ['Paramètres', 1]],
  typesPrelevement: [['Prélèvements', 6], ['Paramètres', 2]],
  types:            [['Épargne', 7], ['Prélèvements', 7], ['Répartition', 6], ['Paramètres', 3]],
  parties:          [['Prélèvements', 3], ['Paramètres', 4]],
  sources:          [['Revenus', 3], ['Paramètres', 5]],
  groupes:          [['Revenus', 5], ['Prélèvements', 8], ['Paramètres', 7]],
  enveloppes:       [['Épargne', 3], ['Paramètres', 9]]
};
var COL_PARAM = { comptes:1, typesPrelevement:2, types:3, parties:4, sources:5, frequences:6, groupes:7, membres:8, enveloppes:9 };

/* ---------- Point d'entrée ---------- */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var who = verifier_(req.idToken);
    var lock = LockService.getScriptLock(); lock.waitLock(25000);
    try {
      switch (req.action) {
        case 'lireSheet': out = lireSheet_(); break;
        case 'envoi': out = envoi_(who, req); break;
        case 'mouvement': out = mouvement_(who, req.mvt); break;
        case 'mouvementSuppr': out = mouvementSuppr_(who, req); break;
        case 'renommage': out = renommage_(who, req); break;
        case 'ajoutListe': out = ajoutListe_(who, req); break;
        case 'renommageBudget': out = renommageBudget_(who, req); break;
        case 'soldes': out = soldes_(who, req.soldes || []); break;
        case 'corrections': out = corrections_(who, req.mvts || []); break;
        case 'virementFait': out = virementFait_(who, req); break;
        case 'enregistrerTelephone': out = enregistrerTelephone_(who, req.token); break;
        default: throw new Error('Action inconnue : ' + req.action);
      }
    } finally { lock.releaseLock(); }
  } catch (err) {
    out = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput('Budget Marquet : le script fonctionne.');
}

/* ---------- Sécurité : seul un compte Google autorisé peut appeler le script ---------- */
function membres_() {
  var raw = PropertiesService.getScriptProperties().getProperty('MEMBRES') || '';
  var map = {};
  raw.split(',').forEach(function (p) { var kv = p.split('='); if (kv.length === 2) map[kv[0].trim().toLowerCase()] = kv[1].trim(); });
  return map;
}
function verifier_(idToken) {
  if (!idToken) throw new Error('Connexion requise.');
  var key = PropertiesService.getScriptProperties().getProperty('FIREBASE_API_KEY');
  var r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(key), {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) throw new Error('Jeton de connexion invalide ou expiré.');
  var u = (JSON.parse(r.getContentText()).users || [])[0];
  if (!u || !u.emailVerified) throw new Error('Compte non vérifié.');
  var email = String(u.email).toLowerCase(), nom = membres_()[email];
  if (!nom) throw new Error('Compte non autorisé.');
  return { email: email, nom: nom };
}

/* ---------- Outils fichier ---------- */
/* ---------- Formules et réglage régional du fichier ----------
 * Un Google Sheet réglé en français attend « ; » entre les arguments (et « \ » entre les colonnes d'un tableau {…}),
 * et Apps Script lit et écrit les formules dans ce réglage. Les formules du script sont écrites avec « , » :
 * loc_ les convertit si le fichier utilise « ; » (repéré sur une formule existante du Tableau de bord). */
var SEP_ = null;
function sep_() {
  if (SEP_) return SEP_;
  try { var f = ss_().getSheetByName('Tableau de bord').getRange('C12').getFormula(); if (f) SEP_ = f.indexOf(';') >= 0 ? ';' : ','; } catch (e) {}
  if (!SEP_) SEP_ = /^(en|ja|zh|ko|he|th)/.test(ss_().getSpreadsheetLocale()) ? ',' : ';';
  return SEP_;
}
function loc_(f) {
  if (sep_() === ',') return f;
  var out = '', q = false, acc = 0;
  for (var i = 0; i < f.length; i++) {
    var ch = f.charAt(i);
    if (ch === '"') q = !q;
    if (!q && ch === '{') acc++;
    if (!q && ch === '}') acc--;
    out += (!q && ch === ',') ? (acc > 0 ? '\\' : ';') : ch;
  }
  return out;
}
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function onglet_(nom) { var s = ss_().getSheetByName(nom); if (!s) throw new Error('Onglet introuvable : ' + nom); return s; }
function moisDate_(k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, 1); }
function moisCle_(d) { if (!(d instanceof Date)) d = new Date(d); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
function moisLabel_(k) { var p = k.split('-'); return MOIS_FR[+p[1] - 1] + ' ' + p[0]; }
function ms_(d) { return d instanceof Date ? d.getTime() : (d ? new Date(d).getTime() : Date.now()); }
function eur_(n) { return (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') + ' €'; }
function liste_(col) {
  var s = onglet_('Paramètres'), last = s.getLastRow();
  if (last < 2) return [];
  return s.getRange(2, col, last - 1, 1).getValues().map(function (r) { return r[0]; }).filter(function (v) { return v !== '' && v !== null; }).map(String);
}
function params_() {
  var p = {};
  Object.keys(COL_PARAM).forEach(function (k) { p[k] = liste_(COL_PARAM[k]); });
  return p;
}
// Supprime toutes les lignes d'un mois (colonne B) dans un onglet, par blocs.
function supprimerMois_(s, k) {
  var last = s.getLastRow(); if (last < 2) return;
  var vals = s.getRange(2, 2, last - 1, 1).getValues();
  for (var i = vals.length - 1; i >= 0; ) {
    if (vals[i][0] && moisCle_(vals[i][0]) === k) {
      var end = i; while (i - 1 >= 0 && vals[i - 1][0] && moisCle_(vals[i - 1][0]) === k) i--;
      s.deleteRows(i + 2, end - i + 1); i--;
    } else i--;
  }
}
// Ajoute des lignes en bas, puis pose les formules sur les colonnes indiquées.
function ajouter_(s, rows, formules) {
  if (!rows.length) return;
  var start = s.getLastRow() + 1;
  s.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
  (formules || []).forEach(function (f) { s.getRange(start, f[0], rows.length, 1).setFormula(loc_(f[1])); });
}
function journal_(rows) {
  if (!rows.length) return;
  var s = onglet_('Journal');
  s.getRange(s.getLastRow() + 1, 1, rows.length, 8).setValues(rows);
}

/* ---------- Lecture complète (import initial dans l'appli) ---------- */
function lireSheet_() {
  var p = params_();
  var obj = onglet_('Paramètres').getRange('L2:M6').getValues();
  p.objectifs = { besoins: +obj[0][1] || 0.5, envies: +obj[1][1] || 0.3, epargne: +obj[2][1] || 0.2, chargesFixes: +obj[3][1] || 0.45, seuilReste: +obj[4][1] || 50 };
  var typeIdx = function (v, def) { var i = p.types.indexOf(String(v)); return i < 0 ? def : i; };
  var mois = {};
  var m = function (d) { var k = moisCle_(d); if (!mois[k]) mois[k] = { revenus: [], epargne: [], prelevements: [], repartition: [] }; return mois[k]; };
  var data = function (nom) { var s = onglet_(nom), last = s.getLastRow(); return last < 2 ? [] : s.getRange(2, 1, last - 1, s.getLastColumn()).getValues().filter(function (r) { return r[0] && r[1]; }); };
  data('Revenus').forEach(function (r) { m(r[1]).revenus.push({ id: String(r[0]), source: String(r[2]), montant: +r[3] || 0, groupe: String(r[4] || 'Foyer'), compte: String(r[5] || ''), note: String(r[6] || ''), par: String(r[7] || ''), le: ms_(r[8]) }); });
  data('Épargne').forEach(function (r) { m(r[1]).epargne.push({ id: String(r[0]), enveloppe: String(r[2]), montant: +r[3] || 0, pct: +r[4] || 0, compte: String(r[5] || ''), type: typeIdx(r[6], 2), note: String(r[8] || ''), par: String(r[9] || ''), le: ms_(r[10]) }); });
  data('Prélèvements').forEach(function (r) { var pi = p.parties.indexOf(String(r[2])); m(r[1]).prelevements.push({ id: String(r[0]), partie: pi < 0 ? 0 : pi, nom: String(r[3]), compte: String(r[4] || ''), typePrel: String(r[5] || ''), type: typeIdx(r[6], 0), groupe: String(r[7] || 'Foyer'), frequence: String(r[8] || 'Mensuel'), montant: +r[9] || 0, note: String(r[12] || ''), par: String(r[13] || ''), le: ms_(r[14]) }); });
  data('Répartition').forEach(function (r) { m(r[1]).repartition.push({ id: String(r[0]), poste: String(r[2]), pct: +r[3] || 0, compte: String(r[4] || ''), type: typeIdx(r[5], 1), note: String(r[7] || ''), par: String(r[8] || ''), le: ms_(r[9]) }); });
  var envS = onglet_('Envois'), envLast = envS.getLastRow();
  if (envLast >= 2) envS.getRange(2, 1, envLast - 1, 5).getValues().forEach(function (r) { if (r[0] && mois[moisCle_(r[0])]) mois[moisCle_(r[0])].envoi = { version: +r[1] || 1, par: String(r[2] || ''), le: ms_(r[3]), commentaire: String(r[4] || ''), nbModifs: 0 }; });
  var mouvements = data('Mouvements').filter(function (r) { return !/^Exemple/i.test(String(r[4])); }).map(function (r) {
    return { id: String(r[0]), mois: moisCle_(r[1]), ligneId: String(r[2]), onglet: String(r[3]), nom: String(r[4]), sens: String(r[5]) === 'Entrée' ? 'Entrée' : 'Dépense', montant: Math.abs(+r[6] || 0), par: String(r[7] || ''), le: ms_(r[8]) };
  }).filter(function (x) { return x.montant > 0; });
  return { ok: true, parametres: p, mois: mois, mouvements: mouvements };
}

/* ---------- Envoi du budget : remplace les lignes du mois dans les 4 onglets ---------- */
function envoi_(who, req) {
  var k = req.mois, d = req.data, md = moisDate_(k), p = params_();
  var t = function (i) { return p.types[i] || ''; }, pa = function (i) { return p.parties[i] || ''; };
  var le = function (x) { return new Date(x.le || Date.now()); };
  var rev = d.revenus.map(function (x) { return [x.id, md, x.source, +x.montant || 0, x.groupe || '', x.compte || '', x.note || '', x.par || who.nom, le(x)]; });
  var ep = d.epargne.map(function (x) { return [x.id, md, x.enveloppe, +x.montant || '', +x.pct || 0, x.compte || '', t(x.type), '', x.note || '', x.par || who.nom, le(x)]; });
  var pre = d.prelevements.map(function (x) { return [x.id, md, pa(x.partie), x.nom, x.compte || '', x.typePrel || '', t(x.type), x.groupe || '', x.frequence || 'Mensuel', +x.montant || 0, '', '', x.note || '', x.par || who.nom, le(x)]; });
  var rep = d.repartition.map(function (x) { return [x.id, md, x.poste, +x.pct || 0, x.compte || '', t(x.type), '', x.note || '', x.par || who.nom, le(x)]; });
  [['Revenus', rev, []], ['Épargne', ep, [[8, FORMULE_REEL]]], ['Prélèvements', pre, [[11, FORMULE_REEL], [12, FORMULE_RESTE]]], ['Répartition', rep, [[7, FORMULE_REEL]]]].forEach(function (o) {
    var s = onglet_(o[0]); supprimerMois_(s, k); ajouter_(s, o[1], o[2]);
  });
  // Ligne du mois dans Envois
  var env = d.envoi || {}, es = onglet_('Envois'), last = es.getLastRow(), row = 0;
  if (last >= 2) es.getRange(2, 1, last - 1, 1).getValues().forEach(function (r, i) { if (r[0] && moisCle_(r[0]) === k) row = i + 2; });
  var line = [[md, env.version || 1, who.nom, new Date(env.le || Date.now()), env.commentaire || '']];
  if (row) es.getRange(row, 1, 1, 5).setValues(line); else es.getRange(last + 1, 1, 1, 5).setValues(line);
  // Journal
  var j = (req.changes || []).map(function (c) { return [new Date(c.le || Date.now()), c.par || who.nom, c.action || '', c.onglet || '', c.ligneId || '', c.champ || '', c.ancien || '', c.nouveau || '']; });
  j.push([new Date(), who.nom, 'Envoi', 'Envois', '', 'Version', String((env.version || 1) - 1), String(env.version || 1)]);
  journal_(j);
  var n = (req.changes || []).length;
  notifier_(who, 'Budget de ' + moisLabel_(k), who.nom + ' a mis à jour les budgets' + (n ? ' (' + n + ' modification' + (n > 1 ? 's' : '') + ')' : '') + '.');
  return { ok: true };
}

/* ---------- Mouvements réels ---------- */
// Colonnes J (Payé par) et K (Virement) de l'onglet Mouvements.
function enteteVirement_(s) { if (!s.getRange(1, 10).getValue()) s.getRange(1, 10, 1, 2).setValues([['Payé par', 'Virement']]); }
function etatVirement_(x) { return x.statut === 'aFaire' ? 'À faire' : x.statut === 'fait' ? 'Fait le ' + Utilities.formatDate(new Date(x.valideLe || Date.now()), 'Europe/Paris', 'dd/MM/yyyy') + ' par ' + (x.valideePar || '') : ''; }
function ligneMvt_(x, nom) { return [x.id, moisDate_(x.mois), x.ligneId, x.ajustement ? 'Correction' : x.onglet, x.nom, x.sens === 'Entrée' ? 'Entrée' : 'Dépense', Math.abs(+x.montant), nom, new Date(x.le || Date.now()), x.payePar === 'Compte' ? (x.payePar ? 'Compte du budget' : '') : (x.payePar || ''), etatVirement_(x)]; }
function mouvement_(who, x) {
  var s = onglet_('Mouvements'); enteteVirement_(s);
  ajouter_(s, [ligneMvt_(x, who.nom)]);
  journal_([[new Date(), who.nom, x.ajustement ? 'Correction' : 'Mouvement', 'Mouvements', x.id, x.sens, '', String(x.montant)]]);
  var signe = x.sens === 'Entrée' ? '+' : '−';
  var fin = x.statut === 'aFaire' ? ' · à virer à ' + x.payePar : (typeof x.resteApres === 'number' ? ' (reste ' + eur_(x.resteApres) + ')' : '');
  notifier_(who, who.nom + ' · ' + (x.ligneNom || 'Budget'), x.nom + ' ' + signe + eur_(x.montant) + fin);
  return { ok: true };
}
function corrections_(who, L) {
  if (!L.length) return { ok: true };
  var s = onglet_('Mouvements'); enteteVirement_(s);
  ajouter_(s, L.map(function (x) { return ligneMvt_(x, who.nom); }));
  journal_([[new Date(), who.nom, 'Correction', 'Budgets', '', 'Solde', '', String(L.length)]]);
  notifier_(who, 'Budgets', who.nom + ' a saisi les montants actuels de ' + L.length + ' budget' + (L.length > 1 ? 's' : '') + '.');
  return { ok: true };
}
// Virement fait (ou remis à faire) : la ligne du mouvement change d'identifiant et d'état.
function virementFait_(who, req) {
  var s = onglet_('Mouvements'), last = s.getLastRow(), x = req.mvt; enteteVirement_(s);
  var trouve = false;
  if (last >= 2) {
    var ids = s.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === req.ancienId) { s.getRange(i + 2, 1).setValue(x.id); s.getRange(i + 2, 11).setValue(etatVirement_(x)); trouve = true; }
  }
  if (!trouve) ajouter_(s, [ligneMvt_(x, x.par || who.nom)]);
  journal_([[new Date(), who.nom, req.fait ? 'Virement fait' : 'Virement à refaire', 'Mouvements', x.id, 'Virement', '', String(x.montant)]]);
  if (req.fait) notifier_(who, 'Virement fait', who.nom + ' a viré ' + eur_(x.montant) + ' du budget ' + (req.budget || '') + ' à ' + x.payePar + '.');
  return { ok: true };
}
function mouvementSuppr_(who, req) {
  var s = onglet_('Mouvements'), last = s.getLastRow();
  if (last >= 2) {
    var ids = s.getRange(2, 1, last - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === req.id) s.deleteRow(i + 2);
  }
  journal_([[new Date(), who.nom, 'Suppression', 'Mouvements', req.id, '', req.nomMvt || '', '']]);
  return { ok: true };
}

/* ---------- Listes ---------- */
function renommage_(who, req) {
  var cibles = RENOMMAGE[req.liste]; if (!cibles) throw new Error('Liste inconnue : ' + req.liste);
  cibles.forEach(function (c) {
    var s = onglet_(c[0]), last = s.getLastRow(); if (last < 2) return;
    s.getRange(2, c[1], last - 1, 1).createTextFinder(String(req.ancien)).matchEntireCell(true).matchCase(true).replaceAllWith(String(req.nouveau));
  });
  journal_([[new Date(), who.nom, 'Renommage', 'Paramètres', '', req.liste, req.ancien, req.nouveau]]);
  return { ok: true };
}
function ajoutListe_(who, req) {
  var col = COL_PARAM[req.liste]; if (!col) throw new Error('Liste inconnue : ' + req.liste);
  var n = liste_(col).length;
  onglet_('Paramètres').getRange(n + 2, col).setValue(req.valeur);
  journal_([[new Date(), who.nom, 'Ajout', 'Paramètres', '', req.liste, '', req.valeur]]);
  return { ok: true };
}

/* ---------- Budgets (enveloppes) ---------- */
// Renomme un budget partout : Épargne (C), Prélèvements (D), Répartition (C), liste des enveloppes (Paramètres I).
function renommageBudget_(who, req) {
  [['Épargne', 3], ['Prélèvements', 4], ['Répartition', 3], ['Paramètres', 9]].forEach(function (c) {
    var s = onglet_(c[0]), last = s.getLastRow(); if (last < 2) return;
    s.getRange(2, c[1], last - 1, 1).createTextFinder(String(req.ancien)).matchEntireCell(true).matchCase(true).replaceAllWith(String(req.nouveau));
  });
  journal_([[new Date(), who.nom, 'Renommage', 'Budgets', '', 'Nom', req.ancien, req.nouveau]]);
  return { ok: true };
}
// Onglet « Budgets » : solde de chaque enveloppe, réécrit à chaque changement (créé s'il n'existe pas).
function soldes_(who, L) {
  var ss = ss_(), s = ss.getSheetByName('Budgets');
  if (!s) { s = ss.insertSheet('Budgets'); }
  var head = ['Budget', 'Compte', 'Rubrique', 'Type', 'Compte budget', 'Total ajouté €', 'Entrées €', 'Dépenses €', 'Corrections €', 'Solde €', 'Mis à jour le', 'Par'];
  s.clearContents();
  var rows = L.map(function (b) { return [b.nom, b.compte, b.rubrique, b.type, b.budgetCompte ? 'Oui' : 'Non', b.ajoute, b.entrees, b.depenses, b.corrections, b.solde, new Date(), who.nom]; });
  s.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  if (rows.length) {
    s.getRange(2, 1, rows.length, head.length).setValues(rows);
    s.getRange(2, 6, rows.length, 5).setNumberFormat('#,##0.00 €');
    s.getRange(2, 11, rows.length, 1).setNumberFormat('dd/mm/yyyy hh:mm');
  }
  s.setFrozenRows(1);
  return { ok: true };
}

/* ---------- Notifications (Firebase Cloud Messaging, gratuit) ---------- */
function enregistrerTelephone_(who, token) {
  if (!token) throw new Error('Jeton de notification manquant.');
  var props = PropertiesService.getScriptProperties(), key = 'TEL_' + who.email;
  var list = JSON.parse(props.getProperty(key) || '[]').filter(function (t) { return t !== token; });
  list.unshift(token); props.setProperty(key, JSON.stringify(list.slice(0, 5)));
  return { ok: true };
}
function notifier_(who, titre, texte) {
  var props = PropertiesService.getScriptProperties(), projet = props.getProperty('FIREBASE_PROJECT_ID'), appUrl = props.getProperty('APP_URL') || '';
  var autres = Object.keys(membres_()).filter(function (e) { return e !== who.email; });
  autres.forEach(function (email) {
    var key = 'TEL_' + email, tokens = JSON.parse(props.getProperty(key) || '[]'), gardes = [];
    tokens.forEach(function (token) {
      var msg = { message: { token: token, notification: { title: titre, body: texte }, webpush: { notification: { icon: appUrl ? appUrl.replace(/\/?$/, '/') + 'icons/icon-192.png' : undefined, tag: 'budget' } } } };
      if (/^https:/.test(appUrl)) msg.message.webpush.fcm_options = { link: appUrl };
      var r = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + projet + '/messages:send', {
        method: 'post', contentType: 'application/json', payload: JSON.stringify(msg), muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': projet }
      });
      var code = r.getResponseCode();
      if (code === 404 || (code === 400 && /UNREGISTERED|INVALID_ARGUMENT/.test(r.getContentText()))) return; // téléphone désinscrit : on l'oublie
      if (code !== 200) console.warn('FCM ' + code + ' ' + r.getContentText());
      gardes.push(token);
    });
    props.setProperty(key, JSON.stringify(gardes));
  });
}

/* ---------- Test manuel depuis l'éditeur : vérifie l'accès au fichier ---------- */
function testerFichier() {
  var r = lireSheet_();
  console.log('Paramètres : ' + r.parametres.comptes.length + ' comptes, ' + Object.keys(r.mois).length + ' mois, ' + r.mouvements.length + ' mouvements.');
}

/* ---------- Tableau de bord et KPI : même base de calcul que l'appli (v15) ----------
 * Les enveloppes en % et les ratios (taux d'épargne, charges fixes, besoins / envies) se calculent sur
 * « revenus hors loyer + net locatif » = revenus − charges du 3e groupe (« Appartement ») quand ce groupe a des loyers.
 * Si le net locatif est négatif (effort locatif), il réduit la base et compte en besoin, comme dans l'appli.
 * À lancer une fois : menu « Budget Marquet » du Google Sheet > « Aligner les calculs sur l'appli ».
 * On peut le relancer sans risque : le résultat est le même. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Budget Marquet').addItem('Aligner les calculs sur l\'appli', 'alignerBaseSheet').addToUi();
}

// Prélèvements du mois ramenés au mois (fréquence), avec un critère SUMIFS en plus (ex. ',Pr_Groupe,X').
function mensuelF_(mois, crit) {
  return '(' + [['Mensuel', ''], ['Trimestriel', '/3'], ['Semestriel', '/6'], ['Annuel', '/12']].map(function (f) {
    return 'SUMIFS(Pr_Montant,Pr_Mois,' + mois + ',Pr_Freq,"' + f[0] + '"' + crit + ')' + f[1];
  }).join('+') + ')';
}
var GRP_LOC_ = ',Pr_Groupe,INDEX(L_Groupes,3)';
function loyersF_(mois) { return 'SUMIFS(Rev_Montant,Rev_Mois,' + mois + ',Rev_Groupe,INDEX(L_Groupes,3))'; }
// Formules de la base pour un mois : charges locatives, effort locatif, part locative d'une partie ou d'un type.
function formulesBase_(mois, chargesRef, baseRef) {
  var loc = function (crit) { return 'IF(' + chargesRef + '=0,0,' + mensuelF_(mois, GRP_LOC_ + crit) + ')'; };
  return {
    charges: '=IF(' + loyersF_(mois) + '>0,' + mensuelF_(mois, GRP_LOC_) + ',0)',
    effort: 'MAX(' + chargesRef + '-' + loyersF_(mois) + ',0)',
    partie: function (i) { return loc(',Pr_Partie,INDEX(L_Parties,' + i + ')'); },
    type: function (i) { return loc(',Pr_Type,INDEX(L_Types,' + i + ')'); },
    ratio: function (num, vide) { return '=IF(' + baseRef + '<=0,' + vide + ',(' + num + ')/' + baseRef + ')'; }
  };
}
// Remplace « SUMIFS(Ep_Pct,…)*ancien » par « SUMIFS(Ep_Pct,…)*nouveau » dans toutes les formules d'un onglet.
function remplacerBaseEnveloppes_(s, ancien, nouveau) {
  var rg = s.getDataRange(), f = rg.getFormulas(), n = 0;
  var re = new RegExp('(SUMIFS\\(Ep_Pct[,;][^()]*(?:\\([^()]*\\)[^()]*)*\\))\\*' + ancien, 'g');
  f.forEach(function (ligne, r) { ligne.forEach(function (x, c) {
    if (!x || x.indexOf('Ep_Pct') < 0) return;
    var y = x.replace(re, function (m, sumifs, col) { return sumifs + '*' + nouveau(col); });
    if (y !== x) { rg.getCell(r + 1, c + 1).setFormula(y); n++; }
  }); });
  return n;
}
function verifierLibelle_(s, a1, attendu) {
  var v = String(s.getRange(a1).getValue());
  if (v.indexOf(attendu) < 0) throw new Error('Onglet « ' + s.getName() + ' », case ' + a1 + ' : « ' + attendu + ' » attendu, « ' + v + ' » trouvé. Rien n\'a été modifié.');
}

function alignerBaseSheet() {
  var tb = onglet_('Tableau de bord'), kpi = onglet_('KPI');
  // Garde-fous : le fichier doit avoir la structure v1 (sinon on ne touche à rien).
  verifierLibelle_(tb, 'B12', 'Revenus'); verifierLibelle_(tb, 'B14', 'Épargne'); verifierLibelle_(tb, 'K35', 'épargne');
  verifierLibelle_(tb, 'K27', 'Charges fixes'); verifierLibelle_(kpi, 'B7', 'Revenus'); verifierLibelle_(kpi, 'B25', 'épargne');
  [['B24', 'Charges de l'], ['B25', 'Base des %']].forEach(function (c) {
    var v = String(tb.getRange(c[0]).getValue());
    if (v && v.indexOf(c[1]) < 0) throw new Error('Tableau de bord, case ' + c[0] + ' déjà utilisée (« ' + v + ' »). Rien n\'a été modifié.');
  });
  if (String(kpi.getRange('B34').getValue()) && String(kpi.getRange('B34').getValue()).indexOf('Charges de l') < 0) throw new Error('KPI, ligne 34 déjà utilisée. Rien n\'a été modifié.');

  // 1) Tableau de bord : C24 = charges de l'appartement, C25 = base des %.
  var t = formulesBase_('SelMois', '$C$24', '$C$25');
  tb.getRange('B23:D23').copyTo(tb.getRange('B24:D25'), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  tb.getRange('B24:C25').setValues([['   Charges de l\'appartement', ''], ['   Base des % (revenus hors loyer + net locatif)', '']]);
  tb.getRange('C24').setFormula(loc_(t.charges));
  tb.getRange('C25').setFormula(loc_('=$C$12-$C$24'));
  tb.getRange('D24:D25').clearContent();
  var nTb = remplacerBaseEnveloppes_(tb, '\\$C\\$12', function () { return '$C$25'; });
  // Ratios sans les charges de l'appartement ; l'effort locatif compte en besoin.
  tb.getRange('M12').setFormula(loc_(t.ratio('L12-' + t.type(1) + '+' + t.effort, 0)));
  tb.getRange('M13').setFormula(loc_(t.ratio('L13-' + t.type(2), 0)));
  tb.getRange('M14').setFormula(loc_(t.ratio('L14-' + t.type(3), 0)));
  tb.getRange('L27').setFormula(loc_(t.ratio('C17-' + t.partie(2), 0)));
  tb.getRange('L35').setFormula(loc_(t.ratio('L14-' + t.type(3), 0)));

  // 2) KPI : ligne 34 = charges de l'appartement, ligne 35 = base des %, pour chaque mois (C à N).
  kpi.getRange('B7:O7').copyTo(kpi.getRange('B34:O35'), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  kpi.getRange('B34:B35').setValues([['Charges de l\'appartement'], ['Base des % (revenus hors loyer + net locatif)']]);
  'CDEFGHIJKLMN'.split('').forEach(function (L) {
    var k = formulesBase_(L + '$5', L + '$34', L + '$35');
    kpi.getRange(L + '34').setFormula(loc_(k.charges));
    kpi.getRange(L + '35').setFormula(loc_('=' + L + '7-' + L + '34'));
    kpi.getRange(L + '23').setFormula(loc_(k.ratio(L + '19-' + k.type(1) + '+' + k.effort, '""')));
    kpi.getRange(L + '24').setFormula(loc_(k.ratio(L + '20-' + k.type(2), '""')));
    kpi.getRange(L + '25').setFormula(loc_(k.ratio(L + '21-' + k.type(3), '""')));
    kpi.getRange(L + '26').setFormula(loc_(k.ratio(L + '11-' + k.partie(2), '""')));
  });
  kpi.getRange('O34').setFormula(loc_('=SUM(C34:N34)')); kpi.getRange('O35').setFormula(loc_('=SUM(C35:N35)'));
  // Colonne Année : moyenne des ratios des mois remplis.
  [23, 24, 25, 26].forEach(function (r) { kpi.getRange('O' + r).setFormula(loc_('=IFERROR(AVERAGE(C' + r + ':N' + r + '),"")')); });
  var nKpi = remplacerBaseEnveloppes_(kpi, '([C-N])7\\b', function (col) { return col + '$35'; });

  // 3) Colonnes « Réel constaté € » et « Reste du budget € » des lignes déjà envoyées : réécrites au bon format régional.
  var nReel = 0;
  [['Épargne', [[8, FORMULE_REEL]]], ['Prélèvements', [[11, FORMULE_REEL], [12, FORMULE_RESTE]]], ['Répartition', [[7, FORMULE_REEL]]]].forEach(function (o) {
    var s = onglet_(o[0]), last = s.getLastRow(); if (last < 2) return;
    o[1].forEach(function (f) { s.getRange(2, f[0], last - 1, 1).setFormula(loc_(f[1])); nReel += last - 1; });
  });

  // Bilan : formules d'enveloppes déjà sur la base / restées sur l'ancien calcul (total des revenus).
  var compte = function (s, re) { var n = 0; s.getDataRange().getFormulas().forEach(function (l) { l.forEach(function (x) { if (re.test(x)) n++; }); }); return n; };
  var ok = compte(tb, /Ep_Pct[^*]*\)\*\$C\$25/) + compte(kpi, /Ep_Pct[^*]*\)\*[C-N]\$35/);
  var reste = compte(tb, /Ep_Pct[^*]*\)\*\$C\$12/) + compte(kpi, /Ep_Pct[^*]*\)\*[C-N]7\b/);
  var msg = 'Calculs alignés sur l\'appli : ' + ok + ' formules d\'enveloppes en % sur la base (revenus hors loyer + net locatif), dont ' + (nTb + nKpi) +
    ' modifiées maintenant ; ' + reste + ' encore sur l\'ancien calcul. Ratios mis à jour, ' + nReel + ' cases « Réel constaté » remises en état.';
  console.log(msg);
  // Petit message en bas à droite du Sheet : contrairement à une fenêtre, il ne bloque pas le script.
  ss_().toast(msg, 'Budget Marquet', 15);
  return msg;
}
