// Budget Marquet : appli partagée Jimmy & Jennifer (Firebase Spark + Apps Script du Google Sheet)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, onSnapshot, setDoc, deleteDoc, writeBatch, query, where, orderBy, limit, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getMessaging, getToken, onMessage, isSupported } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js';

// Numéro de version affiché dans l'en-tête et Réglages (à changer à chaque livraison, voir /livrer-version).
const APP_VERSION = 15;
const CFG = self.BUDGET_CONFIG;
const fbCfg = { ...CFG.firebase };
// Sur l'hébergement Firebase, la connexion passe par le même domaine que l'appli (plus fiable sur Android).
if (/\.(web\.app|firebaseapp\.com)$/.test(location.hostname)) fbCfg.authDomain = location.hostname;
const app = initializeApp(fbCfg);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
const FOYER = 'foyers/marquet';
// Tests en local uniquement (http://localhost/?emu) : émulateurs Firebase.
if (location.hostname === 'localhost' && location.search.includes('emu')) {
  const { connectAuthEmulator, signInWithCredential } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js');
  const { connectFirestoreEmulator } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js');
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings:true });
  connectFirestoreEmulator(db, 'localhost', 8080);
  self.__test = { login: (email) => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true }))), importData: r => importData(r) };
}
const col = name => collection(db, FOYER + '/' + name);
const ref = (name, id) => doc(db, FOYER + '/' + name, id);

/* ---------- Outils ---------- */
const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const MCOURT = ['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
const TCOL = ['var(--color-besoin)','var(--color-envie)','var(--color-epargne)'];
const FREQ = { Mensuel:1, Trimestriel:3, Semestriel:6, Annuel:12 };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const eur = (n, d=0) => (Number(n)||0).toLocaleString('fr-FR',{style:'currency',currency:'EUR',minimumFractionDigits:d,maximumFractionDigits:d});
const pct = (n, d=0) => ((Number(n)||0)*100).toLocaleString('fr-FR',{maximumFractionDigits:d}) + ' %';
const mLabel = k => { const [y,m] = k.split('-'); return MOIS[+m-1] + ' ' + y; };
const shiftKey = (k, d) => { let [y,m] = k.split('-').map(Number); m += d; while(m<1){m+=12;y--} while(m>12){m-=12;y++} return y + '-' + String(m).padStart(2,'0'); };
const rid = p => p + '-' + crypto.randomUUID().replace(/-/g,'').slice(0,10);
const clone = o => JSON.parse(JSON.stringify(o));
const nowKey = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0'); };
// Montant tapé à la main : accepte la virgule, les espaces et le signe moins.
const numIn = t => { const v = parseFloat(String(t||'').replace(/[\s\u202f€]/g,'').replace('−','-').replace(',','.')); return isNaN(v) ? 0 : v; };
const mens = p => (+p.montant||0) / (FREQ[p.frequence]||1);

/* ---------- État ---------- */
const F = { user:null, nom:null, params:null, foyerOk:null, months:{}, drafts:{}, mvts:[], journal:[], online:navigator.onLine };
let cur = nowKey(), view = 'bilan', step = 0, budgetMode = 'compte', budgetQ = '', budgetVue = 'general';
const P = () => F.params || { comptes:[], typesPrelevement:[], types:['Besoin','Envie','Épargne'], parties:['Besoins du mois','Charges fixes','Budgets anticipés'], sources:[], frequences:Object.keys(FREQ), groupes:['Foyer','Maison','Appartement'], enveloppes:[], objectifs:{besoins:.5,envies:.3,epargne:.2,chargesFixes:.45} };
const typeName = i => P().types[i] ?? '';
const monthData = k => F.drafts[k]?.data || F.months[k];
const other = () => F.nom === 'Jimmy' ? 'Jennifer' : 'Jimmy';

/* ---------- Appels au script du Google Sheet (miroir Excel + notifications) ---------- */
async function script(action, payload = {}){
  if (!CFG.scriptUrl || CFG.scriptUrl.startsWith('A_REMPLIR')) return { ok:false, skipped:true };
  try {
    const idToken = await F.user.getIdToken();
    const r = await fetch(CFG.scriptUrl, { method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify({ action, idToken, nom:F.nom, ...payload }) });
    return await r.json();
  } catch (e) { console.warn('Script', action, e); return { ok:false, error:String(e) }; }
}

/* ---------- Calculs (identiques au fichier Excel) ---------- */
const calc = k => calcData(monthData(k));
function calcData(m){
  if (!m) return null;
  const R = m.revenus.reduce((a,r)=>a+(+r.montant||0),0);
  // Locatif : revenus et prélèvements du 3e groupe (« Appartement »). Les enveloppes en % se calculent sur
  // salaires + net locatif (loyers − charges du groupe), jamais sur le loyer brut. Un net négatif réduit la base.
  const gLoc = P().groupes?.[2], loyers = gLoc ? m.revenus.filter(r=>r.groupe===gLoc).reduce((a,r)=>a+(+r.montant||0),0) : 0;
  const chargesLoc = loyers > 0 ? m.prelevements.filter(p=>p.groupe===gLoc).reduce((a,p)=>a+mens(p),0) : 0;
  const netLoc = loyers - chargesLoc, base = R - chargesLoc, RHL = R - loyers;
  // Rubriques sans les charges locatives (affichage du Bilan : le locatif est montré à part, en net).
  const isLoc = p => loyers > 0 && p.groupe===gLoc;
  const secHL = [0,0,0]; m.prelevements.forEach(p => { if (!isLoc(p)) secHL[p.partie] += mens(p); });
  const envAmt = e => (+e.montant||0) + (+e.pct||0)*base;
  const E = m.epargne.reduce((a,e)=>a+envAmt(e),0);
  const sec = [0,0,0]; m.prelevements.forEach(p => sec[p.partie] += mens(p));
  const C = sec[0]+sec[1]+sec[2], reste = R - E - C;
  const pctTot = m.repartition.reduce((a,r)=>a+(+r.pct||0),0);
  const repAmt = r => (+r.pct||0) * Math.max(reste,0);
  const RP = m.repartition.reduce((a,r)=>a+repAmt(r),0);
  const byType = [0,0,0], byCompte = {};
  const add = (t,c,v) => { byType[t] = (byType[t]||0)+v; if (c) byCompte[c] = (byCompte[c]||0)+v; };
  m.epargne.forEach(e=>add(e.type,e.compte,envAmt(e)));
  m.prelevements.forEach(p=>add(p.type,p.compte,mens(p)));
  m.repartition.forEach(r=>add(r.type,r.compte,repAmt(r)));
  // Types (besoin, envie, épargne) pour les ratios du Bilan : sans les charges locatives, l'effort locatif compte en besoin.
  const byTypeHL = [...byType]; m.prelevements.forEach(p => { if (isLoc(p)) byTypeHL[p.type] -= mens(p); }); if (netLoc < 0) byTypeHL[0] += -netLoc;
  const credits = {}; m.revenus.forEach(r=>{ if (r.compte) credits[r.compte] = (credits[r.compte]||0) + (+r.montant||0); });
  return { m, R, RHL, secHL, byTypeHL, base, gLoc, loyers, chargesLoc, netLoc, E, sec, C, reste, pctTot, repAmt, envAmt, RP, byType, byCompte, credits, annuelAnticipe: sec[2]*12, nonReparti: Math.max(reste,0)-RP };
}
function allLines(c){
  const out = [], parts = P().parties;
  c.m.epargne.forEach(e=>out.push({kind:'env', onglet:'Épargne', step:1, id:e.id, nom:e.enveloppe, compte:e.compte||'Sans compte', type:e.type, sec:'Épargne & enveloppes', v:c.envAmt(e)}));
  c.m.prelevements.forEach(p=>out.push({kind:'prel', onglet:'Prélèvements', step:2+p.partie, id:p.id, nom:p.nom, compte:p.compte||'Sans compte', type:p.type, sec:parts[p.partie], prelev:p.typePrel, v:mens(p)}));
  c.m.repartition.forEach(r=>out.push({kind:'rep', onglet:'Répartition', step:5, id:r.id, nom:r.poste, compte:r.compte||'Sans compte', type:r.type, sec:'Répartition du reste', v:c.repAmt(r)}));
  return out;
}

/* ---------- Budgets (enveloppes) : solde cumulé ----------
   Une enveloppe = une ligne d'Épargne & enveloppes, de la 3e rubrique (budgets anticipés) ou de la Répartition.
   Les besoins du mois et les charges fixes ne sont pas des enveloppes.
   Solde = montants ajoutés par chaque mois « mis à jour » + entrées − dépenses + corrections. */
const slug = s => String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const bidOf = (x, nom) => x.bid || ('b-' + slug(nom));
const isBudgetCompte = c => !Array.isArray(P().comptesBudget) || P().comptesBudget.includes(c);
function envLines(c){
  const out = [], parts = P().parties;
  c.m.epargne.forEach(e=>out.push({kind:'env', onglet:'Épargne', step:1, id:e.id, bid:bidOf(e,e.enveloppe), nom:e.enveloppe, compte:e.compte||'Sans compte', type:e.type, sec:'Épargne & enveloppes', v:c.envAmt(e)}));
  c.m.prelevements.filter(p=>p.partie===2).forEach(p=>out.push({kind:'prel', onglet:'Prélèvements', step:4, id:p.id, bid:bidOf(p,p.nom), nom:p.nom, compte:p.compte||'Sans compte', type:p.type, sec:parts[2], v:mens(p)}));
  c.m.repartition.forEach(r=>out.push({kind:'rep', onglet:'Répartition', step:5, id:r.id, bid:bidOf(r,r.poste), nom:r.poste, compte:r.compte||'Sans compte', type:r.type, sec:'Répartition du reste', v:c.repAmt(r)}));
  return out;
}
const allocOf = m => { const a = {}; if (m) envLines(calcData(m)).forEach(l=>a[l.bid]=(a[l.bid]||0)+l.v); return a; };
// Virements du mois par compte : tout ce qui est prévu sur le compte (épargne, prélèvements, répartition) moins les revenus déjà crédités dessus.
function virComptes(m){
  const c = calcData(m); if (!c) return [];
  const noms = new Set([...Object.keys(c.byCompte), ...Object.keys(c.credits)]), ordre = P().comptes;
  return [...noms].filter(n=>n && n!=='Sans compte').map(n => ({ compte:n, alloc:c.byCompte[n]||0, credit:c.credits[n]||0, net:(c.byCompte[n]||0)-(c.credits[n]||0) }))
    .filter(x=>Math.abs(x.net)>0.005).sort((a,b)=>{ const i=ordre.indexOf(a.compte), j=ordre.indexOf(b.compte); return (i<0?99:i)-(j<0?99:j); });
}
function virCard(m, titre, note){
  const L = virComptes(m); if (!L.length) return '';
  const IN = L.filter(x=>x.net>0), OUT = L.filter(x=>x.net<0), tot = IN.reduce((a,x)=>a+x.net,0);
  const row = x => `<div class="item" style="cursor:default;padding:9px 0"><div class="sp"><div class="t">${esc(x.compte)}</div><div class="m">${eur(x.alloc,2)} prévus${x.credit>0.005?' − '+eur(x.credit,2)+' de revenus reçus':''}</div></div><div class="a num" style="${x.net<0?'color:var(--color-warning)':''}">${eur(Math.abs(x.net),2)}</div></div>`;
  return `<section class="card"><div class="sechead"><div class="sp"><h2>${esc(titre)}</h2></div><div class="total num">${eur(tot,2)}</div></div>${note?`<p class="muted small" style="margin:0 0 4px">${note}</p>`:''}
    ${IN.length?`<h3 style="margin:8px 0 0">À verser vers</h3><div class="list">${IN.map(row).join('')}</div>`:''}
    ${OUT.length?`<h3 style="margin:10px 0 0">À prendre sur</h3><p class="muted small" style="margin:2px 0 0">Ces comptes reçoivent plus de revenus que ce qui y est prévu : c'est d'ici que partent les virements.</p><div class="list">${OUT.map(row).join('')}</div>`:''}</section>`;
}
const virMoisCard = () => { const m = F.months[cur], d = F.drafts[cur];
  if (m?.applique) return virCard(m, 'Virements de ' + mLabel(cur), d ? 'Selon le dernier budget mis à jour. Vos modifications en cours ne sont pas encore comptées.' : '');
  if (monthData(cur)) return virCard(monthData(cur), 'Virements prévus en ' + mLabel(cur), 'Prévisionnel : le mois n\'est pas encore budgétisé.');
  return ''; };
const isPending = k => !!monthData(k) && (!!F.drafts[k] || !F.months[k]?.applique);
function budgets(){
  const B = {}, lineBid = {}, keys = Object.keys(F.months).sort(), applied = keys.filter(k=>F.months[k].applique), lastApplied = applied[applied.length-1] || '';
  const get = bid => B[bid] || (B[bid] = { bid, nom:'', compte:'Sans compte', type:0, sec:'', lastK:'', alloc:0, allocCur:0, pending:0, entrees:0, depenses:0, ajust:0, depCur:0, aVirer:0, mv:[], hist:{}, line:null, recent:false });
  const meta = (b, l, k) => { if (k >= b.lastK) { b.lastK = k; b.nom = l.nom; b.compte = l.compte; b.type = l.type; b.sec = l.sec; } };
  for (const k of keys) { const m = F.months[k];
    envLines(calcData(m)).forEach(l => { lineBid[l.id] = l.bid; if (!m.applique) return; const b = get(l.bid); b.alloc += l.v; b.hist[k] = (b.hist[k]||0) + l.v; if (k===cur) b.allocCur += l.v; if (k===lastApplied) b.recent = true; meta(b, l, k); }); }
  const cm = monthData(cur);
  if (cm) { const now = allocOf(cm), before = F.months[cur]?.applique ? allocOf(F.months[cur]) : {}, pend = isPending(cur);
    envLines(calcData(cm)).forEach(l => { lineBid[l.id] = lineBid[l.id] || l.bid; const b = get(l.bid); b.line = b.line || l; b.recent = true; meta(b, l, cur); });
    if (pend) for (const bid of new Set([...Object.keys(now), ...Object.keys(before)])) if (B[bid]) B[bid].pending = (now[bid]||0) - (before[bid]||0); }
  for (const x of F.mvts) {
    // Les anciens mouvements (sans enveloppe) ne comptent que pour les mois mis à jour.
    const bid = x.bid || (F.months[x.mois]?.applique ? lineBid[x.ligneId] : null), b = bid && B[bid]; if (!b) continue;
    b.mv.push(x); const s = x.sens==='Entrée' ? x.montant : -x.montant;
    if (x.ajustement) b.ajust += s; else if (s > 0) b.entrees += s;
    else { if (x.mois===cur) b.depCur -= s; if (x.statut==='aFaire') b.aVirer -= s; else b.depenses -= s; } // une dépense payée par Jimmy ou Jennifer ne sort du budget qu'une fois le virement fait
  }
  Object.values(B).forEach(b => { b.solde = b.alloc + b.entrees - b.depenses + b.ajust; b.mv.sort((a,c)=>c.le-a.le); });
  return B;
}

/* ---------- Brouillon et envoi ---------- */
function ensureDraft(){
  if (!F.drafts[cur]) F.drafts[cur] = { uid:F.user.uid, mois:cur, data: clone(F.months[cur] || emptyMonth()), changes:[] };
  return F.drafts[cur].data;
}
const emptyMonth = () => ({ revenus:[], epargne:[], prelevements:[], repartition:[] });
async function draftChange(change){
  const d = F.drafts[cur]; d.changes.push({ le:Date.now(), par:F.nom, uid:F.user.uid, ...change });
  render(); toast('Modifié. Pensez à envoyer le budget quand vous avez fini.');
  try { await setDoc(ref('brouillons', F.user.uid + '_' + cur), d); } catch(e) { toast('Brouillon non sauvegardé : ' + e.message); }
}
async function discardDraft(){ const k = cur; delete F.drafts[k]; render(); await deleteDoc(ref('brouillons', F.user.uid + '_' + k)).catch(()=>{}); }
// « Mettre à jour le budget » : le mois configuré devient officiel et ses enveloppes sont ajoutées aux budgets.
async function sendDraft(){
  const k = cur, draft = F.drafts[k], old = F.months[k];
  const d = draft || { data: clone(old), changes: [] };
  const premier = !old?.applique;
  const envoi = { version:(old?.envoi?.version||0)+1, par:F.nom, le:Date.now(), nbModifs:d.changes.length, commentaire:'' };
  const data = { ...d.data, envoi, applique:true };
  const b = writeBatch(db);
  b.set(ref('mois', k), data);
  if (draft) b.delete(ref('brouillons', F.user.uid + '_' + k));
  d.changes.slice(0,450).forEach(ch => b.set(doc(col('journal')), { ...ch, mois:k }));
  b.set(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:k, action:'Envoi', onglet:'', ligneId:'', champ:'Version', ancien:String(envoi.version-1), nouveau:String(envoi.version), texte:(premier?'a lancé la budgétisation de ':'a mis à jour le budget de ') + mLabel(k) + (d.changes.length ? ' (' + d.changes.length + ' modification' + (d.changes.length>1?'s':'') + ')' : '') });
  await b.commit();
  delete F.drafts[k]; F.months[k] = data; render();
  toast('Budgets mis à jour. ' + other() + ' va recevoir une notification.');
  const r = await script('envoi', { mois:k, data, changes:d.changes });
  if (r && r.ok === false && !r.skipped) toast('Budgets mis à jour, mais le fichier Excel n\'a pas pu l\'être : ' + (r.error||'erreur'));
  pushSoldes();
}
// Recopie les soldes des budgets dans l'onglet « Budgets » du fichier Excel.
let soldesT;
function pushSoldes(){ clearTimeout(soldesT); soldesT = setTimeout(() => {
  const L = Object.values(budgets()).filter(b=>b.recent || Math.abs(b.solde)>0.005).sort((a,b)=>a.nom.localeCompare(b.nom,'fr'))
    .map(b=>({ nom:b.nom, compte:b.compte, rubrique:b.sec, type:typeName(b.type), budgetCompte:isBudgetCompte(b.compte), ajoute:+b.alloc.toFixed(2), entrees:+b.entrees.toFixed(2), depenses:+b.depenses.toFixed(2), corrections:+b.ajust.toFixed(2), solde:+b.solde.toFixed(2) }));
  script('soldes', { soldes:L });
}, 1500); }
const majLabel = k => F.months[k]?.applique ? 'Mettre à jour le budget' : 'Commencer la budgétisation';

/* ---------- Journal immédiat (mouvements, listes) ---------- */
async function journal(entry){ await setDoc(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:cur, onglet:'', ligneId:'', champ:'', ancien:'', nouveau:'', ...entry }); }

/* ---------- Toast ---------- */
let toastT;
function toast(t){ let el = document.querySelector('.toast'); if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role','status'); document.body.appendChild(el); } el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(()=>el.hidden=true, 3000); }

/* ---------- Rendu principal ---------- */
function render(){
  if (!F.user || !F.nom) return;
  $('#mLabel').textContent = mLabel(cur);
  $('#appVer').textContent = ' · v' + APP_VERSION;
  $('#whoBtn').innerHTML = `<span class="avatar av-${F.nom}">${F.nom[0]}</span>${F.nom}`;
  const s = $('#sync'); s.hidden = false; s.textContent = F.online ? 'Synchronisé' : 'Hors ligne'; s.classList.toggle('off', !F.online);
  document.querySelectorAll('.tab').forEach(t=>t.setAttribute('aria-current', t.dataset.v===view ? 'page' : 'false'));
  const v = $('#view');
  if (F.foyerOk === false) { v.innerHTML = importScreen(); bindImport(); return; }
  if (F.foyerOk === null) { v.innerHTML = '<div class="card empty"><p class="muted">Chargement du budget…</p></div>'; return; }
  const nv = virAFaire().length, vb = $('#virBadge'); if (vb) { vb.hidden = !nv; vb.textContent = nv; }
  if (view === 'virements') { v.innerHTML = virements(); bindView(); return; }
  if (depart() && cur < depart() && view !== 'reglages' && view !== 'conseils') { v.innerHTML = archiveView(); bindView(); return; }
  if (view !== 'reglages' && view !== 'comptes' && !monthData(cur)) { v.innerHTML = emptyMonthView(); bindEmpty(); return; }
  v.innerHTML = (view!=='reglages' && view!=='conseils' ? draftBanner() : '') +
    (view==='bilan' ? bilan() : view==='mois' ? mois() : view==='comptes' ? budget() : view==='conseils' ? conseils() : reglages());
  bindView();
  if (view==='mois') document.querySelector('.step[aria-current="step"]')?.scrollIntoView({inline:'center',block:'nearest'});
}

function draftBanner(){
  const d = F.drafts[cur], m = F.months[cur];
  if (!d) {
    if (m && !m.applique && (view==='mois' || view==='comptes')) return `<div class="draft"><div class="sp"><b>${mLabel(cur)} pas encore budgétisé</b><div class="small" style="opacity:.8">Vérifiez Mon mois, puis lancez : les montants s'ajoutent aux budgets.</div></div><button class="btn" data-send>Commencer</button></div>`;
    const v = m?.envoi; return v && view==='mois' ? `<div class="note" style="margin-bottom:12px">Budget mis à jour par <b>${esc(v.par)}</b> le ${new Date(v.le).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})} à ${new Date(v.le).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})} (version ${v.version}). Toute modification repasse en brouillon jusqu'à la prochaine mise à jour.</div>` : ''; }
  const n = d.changes.length;
  return `<div class="draft"><div class="sp"><b>Configuration en cours</b> · ${n} modification${n>1?'s':''}<div class="small" style="opacity:.8">Les budgets et ${other()} ne les voient pas encore.</div></div><button class="btn" data-send>Mettre à jour</button></div>`;
}

function importScreen(){
  return `<div class="card empty"><h2>Bienvenue ${esc(F.nom)} !</h2>
  <p class="muted small">Le budget n'est pas encore dans l'appli. Importez-le depuis le fichier Google Sheets « Budget Familial MARQUET » : paramètres, mois envoyés et dépenses déjà saisies.</p>
  <div class="stack" style="margin-top:14px"><button class="btn" id="doImport">Importer depuis le Google Sheet</button>
  <button class="btn ghost" id="startBlank">Commencer sans import</button></div><p class="small muted" id="impMsg" style="margin-top:12px"></p></div>`;
}
async function importData(r){
  const b = writeBatch(db); let n = 0;
  b.set(doc(db, FOYER), { parametres: r.parametres, creePar:F.nom, creeLe:Date.now() }); n++;
  for (const [k, m] of Object.entries(r.mois)) { b.set(ref('mois', k), m); n++; }
  for (const x of r.mouvements.slice(0, 450 - n)) b.set(ref('mouvements', x.id), { ...x, uid:F.user.uid });
  await b.commit();
  await journal({ action:'Import', texte:'a importé le budget depuis le Google Sheet' });
  toast('Budget importé.');
}
function bindImport(){
  $('#doImport').onclick = async () => {
    const msg = $('#impMsg'); msg.textContent = 'Lecture du fichier…';
    const r = await script('lireSheet');
    if (!r.ok) { msg.textContent = r.skipped ? 'Le lien vers le script du Google Sheet n\'est pas encore configuré.' : 'Impossible de lire le fichier : ' + (r.error||'erreur'); return; }
    msg.textContent = 'Import de ' + Object.keys(r.mois).length + ' mois…';
    await importData(r);
  };

  $('#startBlank').onclick = async () => {
    const p = P(); p.comptes = ['Compte Commun']; p.sources = ['Salaire Jimmy','Salaire Jennifer'];
    await setDoc(doc(db, FOYER), { parametres:p, creePar:F.nom, creeLe:Date.now() });
  };
}

function emptyMonthView(){
  const keys = Object.keys(F.months).sort(); const prev = keys.filter(k=>k<cur).pop() || keys[keys.length-1];
  return `<div class="card empty"><h2>Pas encore de budget pour ${mLabel(cur)}</h2>
  <p class="muted small">Le plus rapide : reprendre le dernier mois et ajuster les montants. Rien n'est partagé avant l'envoi.</p>
  <div class="stack" style="margin-top:14px">${prev?`<button class="btn" id="copyPrev" data-k="${prev}">Reprendre ${mLabel(prev)}</button>`:''}
  <button class="btn ghost" id="startEmpty">Commencer avec une page vide</button></div></div>`;
}
function bindEmpty(){
  $('#copyPrev')?.addEventListener('click', e => {
    const src = clone(F.months[e.target.dataset.k]); delete src.envoi;
    const pre = { revenus:'rev', epargne:'ep', prelevements:'pre', repartition:'rep' };
    for (const t of Object.keys(pre)) src[t].forEach(x => { x.id = rid(pre[t]); x.par = F.nom; x.le = Date.now(); });
    F.drafts[cur] = { uid:F.user.uid, mois:cur, data:src, changes:[] };
    draftChange({ action:'Création', texte:'a créé le budget de ' + mLabel(cur) + ' à partir de ' + mLabel(e.target.dataset.k) });
  });
  $('#startEmpty')?.addEventListener('click', () => { ensureDraft(); view='mois'; step=0; draftChange({ action:'Création', texte:'a créé le budget de ' + mLabel(cur) }); });
}

/* ---------- Bilan ---------- */
function donut(parts, size=112, stroke=16){
  const tot = parts.reduce((a,p)=>a+p.v,0) || 1, r = (size-stroke)/2, c = 2*Math.PI*r; let off = 0;
  const segs = parts.map(p => { const len = p.v/tot*c; const s = `<circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="${p.c}" stroke-width="${stroke}" stroke-dasharray="${Math.max(len-2,0)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size/2} ${size/2})"/>`; off += len; return s; }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Répartition besoins, envies, épargne"><circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="var(--color-surface-2)" stroke-width="${stroke}"/>${segs}</svg>`;
}
function trend(){
  const keys = []; for (let i=5;i>=0;i--) keys.push(shiftKey(cur,-i));
  const data = keys.map(k => { const c = calc(k); return c ? {k, R:c.RHL, D:c.byTypeHL[0]+c.byTypeHL[1], E:c.byTypeHL[2]} : {k}; });
  const vals = data.flatMap(d=>[d.R,d.D,d.E].filter(x=>x!=null));
  if (vals.length < 3) return '<p class="muted small">Pas encore assez de mois pour afficher une tendance.</p>';
  const W=320,H=150,pl=8,pr=8,pt=12,pb=24, max = Math.ceil(Math.max(...vals)/1000)*1000 || 1000;
  const x = i => pl + i*(W-pl-pr)/5, y = v => pt + (1-v/max)*(H-pt-pb);
  const line = (key,colr) => { const pts = data.map((d,i)=>d[key]!=null?[x(i),y(d[key])]:null).filter(Boolean); if(!pts.length) return ''; const last = pts[pts.length-1];
    return `<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${colr}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="4" fill="${colr}"/>`; };
  const grid = [0,.5,1].map(f=>`<line x1="${pl}" x2="${W-pr}" y1="${y(max*f)}" y2="${y(max*f)}" stroke="var(--color-border)"/><text x="${W-pr}" y="${y(max*f)-4}" text-anchor="end" font-size="10" fill="var(--color-text-muted)">${(max*f/1000).toLocaleString('fr-FR')} k€</text>`).join('');
  const labels = data.map((d,i)=>`<text x="${x(i)}" y="${H-6}" text-anchor="${i===0?'start':i===5?'end':'middle'}" font-size="10.5" fill="var(--color-text-muted)" font-weight="${d.k===cur?700:400}">${MCOURT[+d.k.split('-')[1]-1]}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Évolution sur 6 mois">${grid}${line('R','var(--color-primary)')}${line('D','var(--color-envie)')}${line('E','var(--color-epargne)')}${labels}</svg>
  <div class="row small muted" style="gap:14px;flex-wrap:wrap"><span class="row" style="gap:6px"><span class="dot" style="background:var(--color-primary)"></span>Revenus</span><span class="row" style="gap:6px"><span class="dot" style="background:var(--color-envie)"></span>Dépenses (besoins + envies)</span><span class="row" style="gap:6px"><span class="dot" style="background:var(--color-epargne)"></span>Épargne</span></div>`;
}
const logItem = l => { const d = new Date(l.le); return `<div class="item"><span class="avatar av-${esc(l.par)}">${esc((l.par||'?')[0])}</span><div class="sp"><div style="font-size:14px"><b>${esc(l.par)}</b> ${esc(l.texte || (l.action + ' ' + (l.nouveau||'')))}</div><div class="m">${d.toLocaleDateString('fr-FR',{day:'numeric',month:'short'})} à ${d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}${l.mois?' · '+mLabel(l.mois):''}</div></div></div>`; };
function bilan(){
  const c = calc(cur), R = c.base || 1, parts = P().parties, obj = P().objectifs || {}; // ratios sur la base : jamais le loyer brut
  const flow = [
    {n:'Épargne & enveloppes', v:c.E, col:'var(--chart-1)'}, {n:parts[0], v:c.secHL[0], col:'var(--chart-2)'}, {n:parts[1], v:c.secHL[1], col:'var(--chart-3)'},
    {n:parts[2], v:c.secHL[2], col:'var(--chart-4)'}, {n:'Répartition du reste', v:c.RP, col:'var(--chart-5)'} ];
  // Revenus du Bilan = hors loyers ; le locatif n'apparaît qu'en net (effort si négatif).
  if (c.netLoc < -0.005) flow.push({n:'Effort locatif', v:-c.netLoc, col:'var(--chart-6)'});
  const flowTot = (c.RHL + Math.max(c.netLoc, 0)) || 1;
  const tauxEp = c.byTypeHL[2]/R, cibleEp = obj.epargne ?? .2, plafFix = obj.chargesFixes ?? .45;
  const pctChip = Math.abs(c.pctTot-1) < .0005 ? `<span class="chip c-ok">100 % réparti</span>` : c.pctTot > 1 ? `<span class="chip c-bad">${pct(c.pctTot)} : dépasse 100 %</span>` : `<span class="chip c-warn">${pct(c.pctTot)} réparti</span>`;
  const target = [obj.besoins ?? .5, obj.envies ?? .3, cibleEp];
  const tb = [0,1,2].map(t => { const v = c.byTypeHL[t]/R, d = v-target[t], good = t===2 ? d >= -0.02 : d <= 0.02;
    return `<div><div class="row small"><span class="dot" style="background:${TCOL[t]}"></span><b>${esc(typeName(t))}</b><span class="sp"></span><span class="num"><b>${pct(v)}</b> <span class="muted">· cible ${pct(target[t])}</span></span></div>
      <div class="bar"><i style="width:${Math.min(v,1)*100}%;background:${TCOL[t]}"></i><u style="left:${target[t]*100}%"></u></div>
      <div class="small ${good?'muted':''}" style="margin-top:3px;${good?'':'color:var(--color-warning)'}">${eur(c.byTypeHL[t])} ${good?'':'· '+(d>0?'+':'')+pct(d)+' vs cible'}</div></div>`; }).join('');
  const top = allLines(c).filter(l=>l.kind!=='env').sort((a,b)=>b.v-a.v).slice(0,5);
  const prev = calc(shiftKey(cur,-1)), dRev = prev ? c.RHL - prev.RHL : null;
  const recent = F.journal.slice(0,4);
  const { vis } = visibleBudgets(), gTot = vis.reduce((a,b)=>a+b.solde,0), gNeg = vis.filter(b=>b.solde<-0.005), gVir = vis.reduce((a,b)=>a+b.aVirer,0);
  const GCOL = ['var(--chart-1)','var(--chart-2)','var(--chart-3)','var(--chart-4)','var(--chart-5)','var(--chart-6)','var(--chart-7)','var(--chart-8)'], gC = {};
  vis.forEach(b => gC[b.compte] = (gC[b.compte]||0) + b.solde);
  const gAll = Object.entries(gC).sort((x,y)=>y[1]-x[1]).map(([n,v],i)=>({n, v, col:GCOL[i%GCOL.length]}));
  const gParts = gAll.filter(f=>f.v>0.005), gNegC = gAll.filter(f=>f.v<-0.005), gPos = gParts.reduce((a,f)=>a+f.v,0) || 1;
  return `<div class="stack">
  <section class="card hero" id="goBud" role="button" tabindex="0" style="cursor:pointer"><div class="row"><h3 class="sp">Solde du budget général</h3><span style="font-size:20px;opacity:.8">›</span></div><div class="big num ${gTot<-0.005?'neg':''}">${eur(gTot)}</div>
    <div class="small" style="opacity:.85">${vis.length} budget${vis.length>1?'s':''}${gNeg.length?` · <span class="neg">${gNeg.length} en négatif</span>`:''}${gVir>0.005?` · ${eur(gVir)} à virer`:''}</div>
    <div class="flow">${gParts.map(f=>`<i style="width:${f.v/gPos*100}%;background:${f.col}" title="${esc(f.n)}"></i>`).join('')}</div>
    <div class="legend num">${gParts.concat(gNegC).map(f=>`<div><span class="dot" style="background:${f.col}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.n)}</span><b class="${f.v<-0.005?'neg':''}">${eur(f.v)}</b></div>`).join('')}</div></section>
  <section class="card hero"><h3>Revenus de ${mLabel(cur)}</h3><div class="big num">${eur(c.RHL)}</div>
    ${c.loyers>0.005?`<div class="small" style="opacity:.85">Hors loyers (${eur(c.loyers)}) · net locatif ${c.netLoc>0.005?'+':''}${eur(c.netLoc)}</div>`:''}
    ${dRev!=null?`<div class="small" style="opacity:.85">${dRev>=0?'+':''}${eur(dRev)} par rapport au mois précédent</div>`:''}
    <div class="flow">${flow.map(f=>`<i style="width:${f.v/flowTot*100}%;background:${f.col}" title="${esc(f.n)}"></i>`).join('')}</div>
    <div class="legend num">${flow.map(f=>`<div><span class="dot" style="background:${f.col}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.n)}</span><b>${eur(f.v)}</b></div>`).join('')}</div></section>
  ${virMoisCard()}
  <div class="kpis">
    <div class="card kpi"><h3>Taux d'épargne</h3><div class="v num">${pct(tauxEp,1)}</div><div class="s num">${eur(c.byTypeHL[2])} mis de côté</div><span class="chip ${tauxEp>=cibleEp?'c-ok':tauxEp>=cibleEp/2?'c-warn':'c-bad'}">${tauxEp>=cibleEp?'Objectif atteint':'Objectif : '+pct(cibleEp)}</span></div>
    <div class="card kpi"><h3>Reste à répartir</h3><div class="v num" style="${c.reste<0?'color:var(--color-danger)':''}">${eur(c.reste)}</div><div class="s num">${pct(c.reste/R,1)} des revenus</div>${c.reste<0?'<span class="chip c-bad">Budget dépassé</span>':pctChip}</div>
    <div class="card kpi"><h3>Poids des charges fixes</h3><div class="v num">${pct(c.secHL[1]/R)}</div><div class="s num">${eur(c.secHL[1])} par mois</div><span class="chip ${c.secHL[1]/R<=plafFix?'c-ok':'c-warn'}">${c.secHL[1]/R<=plafFix?'Sous le plafond de '+pct(plafFix):'Au-dessus de '+pct(plafFix)}</span></div>
    ${c.loyers > 0.005 ? `<div class="card kpi"><h3>${c.netLoc < -0.005 ? 'Effort locatif' : 'Net locatif'}</h3><div class="v num ${c.netLoc<-0.005?'text-danger':''}">${eur(c.netLoc)}</div><div class="s num">${eur(c.loyers)} de loyers − ${eur(c.chargesLoc)} de charges</div><span class="chip ${c.netLoc < -0.005 ? 'c-warn' : 'c-ok'}">${c.netLoc < -0.005 ? 'À compléter chaque mois' : 'Le locatif rapporte'}</span></div>` : ''}
    <div class="card kpi"><h3>Provisions annuelles</h3><div class="v num">${eur(c.annuelAnticipe)}</div><div class="s num">soit ${eur(c.sec[2])} à mettre de côté / mois</div></div>
  </div>
  <section class="card"><div class="row" style="margin-bottom:12px"><h2 class="sp">Besoins, envies, épargne</h2><span class="small muted">règle ${Math.round(target[0]*100)}/${Math.round(target[1]*100)}/${Math.round(target[2]*100)}</span></div>
    <div class="split">${donut([0,1,2].map(t=>({v:c.byTypeHL[t],c:TCOL[t]})))}<div class="bars">${tb}</div></div></section>
  <section class="card"><h2 style="margin-bottom:8px">Évolution sur 6 mois</h2>${trend()}</section>
  <section class="card"><h2 style="margin-bottom:4px">Les 5 plus gros postes</h2><div class="list">${top.map(i=>`<div class="item"><span class="tag t-${i.type}"></span><div class="sp"><div class="t">${esc(i.nom)}</div><div class="m">${esc(i.sec)}</div></div><div class="a num">${eur(i.v,2)}<small>${pct(i.v/R,1)}</small></div></div>`).join('')}</div></section>
  <section class="card log"><h2 style="margin-bottom:4px">Dernières modifications</h2>${recent.length?`<div class="list">${recent.map(logItem).join('')}</div>`:'<p class="muted small" style="margin:6px 0 0">Aucune modification pour l\'instant.</p>'}</section>
  </div>`;
}

/* ---------- Mon mois ---------- */
const STEPS = () => { const p = P().parties; return [{id:'rev',n:'Revenus'},{id:'env',n:'Épargne & enveloppes'},{id:0,n:p[0]},{id:1,n:p[1]},{id:2,n:p[2]},{id:'rep',n:'Répartition du reste'},{id:'recap',n:'Récapitulatif'}]; };
// Détail du net locatif (affiché quand un revenu est dans le groupe locatif).
const locNote = c => c.loyers > 0.005 ? `<div class="note mt-3">Loyers (${esc(c.gLoc)}) ${eur(c.loyers,2)} − charges du même groupe ${eur(c.chargesLoc,2)} = <b class="num ${c.netLoc<-0.005?'text-danger':''}">net locatif ${eur(c.netLoc,2)}</b>.<br>Les enveloppes en % se calculent sur <b class="num">${eur(c.base,2)}</b> (revenus hors loyers + net locatif).</div>` : '';
const head = (t, v, hint) => `<div class="sechead"><div class="sp"><h2>${esc(t)}</h2></div><div class="total num">${eur(v,2)}</div></div><p class="muted small" style="margin:0 0 4px">${esc(hint)}</p>`;
function mois(){
  const c = calc(cur), st = STEPS(), cs = st[step]; let body = '';
  if (cs.id === 'rev') body = head('Revenus du mois', c.R, 'Salaires, loyer perçu, CAF…') + `<div class="list">${c.m.revenus.map(r=>`<button class="item" data-edit="rev" data-id="${r.id}"><div class="sp"><div class="t">${esc(r.source)}</div><div class="m">${esc(r.groupe||'')}${r.compte?' · crédité sur '+esc(r.compte):''}</div></div><div class="a num">${eur(r.montant,2)}<small>${pct(r.montant/(c.R||1),1)}</small></div></button>`).join('')}</div><button class="add" data-add="rev">+ Ajouter un revenu</button>${locNote(c)}`;
  else if (cs.id === 'env') body = head(cs.n, c.E, 'L\'argent placé en premier : épargne, enfants, projets. En € et/ou en % des revenus. Chaque ligne est un budget : son montant s\'ajoute à l\'onglet Budget à la mise à jour.') + `<div class="list">${c.m.epargne.map(e=>`<button class="item" data-edit="env" data-id="${e.id}"><span class="tag t-${e.type}"></span><div class="sp"><div class="t">${esc(e.enveloppe)}</div><div class="m">${esc(e.compte)}${+e.pct?' · '+pct(e.pct,1)+(c.loyers>0.005?' de la base':' des revenus'):''}</div></div><div class="a num">${eur(c.envAmt(e),2)}</div></button>`).join('')}</div><button class="add" data-add="env">+ Ajouter une enveloppe</button>`;
  else if (cs.id === 'recap') { const pend = isPending(cur), delta = budgetDelta(), dTot = delta.reduce((a,x)=>a+x.v,0), v = F.months[cur]?.envoi;
    const kp = (t, val, bad) => `<div class="card kpi" style="box-shadow:none;background:var(--color-bg)"><h3>${esc(t)}</h3><div class="v num" style="font-size:20px;${bad?'color:var(--color-danger)':''}">${eur(val)}</div></div>`;
    body = `<div class="sechead"><div class="sp"><h2>Récapitulatif de ${mLabel(cur)}</h2></div></div>
      <p class="muted small" style="margin:0 0 10px">${pend ? 'Vérifiez, puis lancez : les budgets sont crédités, le fichier Excel est mis à jour et ' + other() + ' est prévenu(e).' : 'Budgets à jour' + (v ? ', mis à jour par ' + esc(v.par) + ' le ' + new Date(v.le).toLocaleDateString('fr-FR',{day:'numeric',month:'long'}) : '') + '. Toute modification d\'une étape repasse en configuration.'}</p>
      <div class="kpis" style="margin-bottom:12px">${kp('Revenus', c.R)}${kp('Épargne & enveloppes', c.E)}${kp(P().parties[0] + ' + ' + P().parties[1].toLowerCase(), c.sec[0]+c.sec[1])}${kp(P().parties[2], c.sec[2])}${kp('Répartition du reste', c.RP)}${kp('Reste non réparti', c.nonReparti, c.reste<0)}</div>
      ${pend ? (delta.length ? `<h3 style="margin-bottom:2px">Ajouté aux budgets : ${dTot>=0?'+':''}${eur(dTot,2)}</h3><div class="list">${delta.map(x=>`<div class="item" style="cursor:default;padding:7px 0"><div class="sp small">${esc(x.nom)}</div><b class="num small">${x.v>0?'+':''}${eur(x.v,2)}</b></div>`).join('')}</div>` : '<p class="muted small">Aucun montant de budget ne change.</p>') : ''}
      ${c.pctTot > 1.0005 ? '<div class="note" style="color:var(--color-danger);margin-top:10px">La répartition du reste dépasse 100 %. Corrigez-la à l\'étape précédente.</div>' : ''}
      ${pend ? `<button class="btn" data-send style="width:100%;margin-top:14px" ${c.pctTot > 1.0005?'disabled':''}>${majLabel(cur)}</button>` : ''}`; }
  else if (cs.id === 'rep') { const over = c.pctTot > 1.0005;
    body = head(cs.n, c.RP, `Ce qui reste après tout le reste (${eur(c.reste,2)}), partagé en pourcentages. Maximum 100 %. Chaque part est un budget de l'onglet Budget.`) +
      `<div class="pctmeter"><i style="width:${Math.min(c.pctTot,1)*100}%;background:${over?'var(--color-danger)':Math.abs(c.pctTot-1)<.0005?'var(--color-success)':'var(--color-warning)'}"></i></div>
       <div class="row small"><b class="num" style="${over?'color:var(--color-danger)':''}">${pct(c.pctTot,1)} réparti</b><span class="sp"></span><span class="muted num">${over?'Retirez '+pct(c.pctTot-1,1)+' pour revenir à 100 %':'Reste '+pct(1-c.pctTot,1)+' à attribuer'}</span></div>
      <div class="list" style="margin-top:6px">${c.m.repartition.map(r=>`<button class="item" data-edit="rep" data-id="${r.id}"><span class="tag t-${r.type}"></span><div class="sp"><div class="t">${esc(r.poste)}</div><div class="m">${esc(r.compte)} · ${pct(r.pct,1)}</div></div><div class="a num">${eur(c.repAmt(r),2)}</div></button>`).join('')}</div><button class="add" data-add="rep">+ Ajouter une part</button>`; }
  else { const L = c.m.prelevements.filter(p=>p.partie===cs.id);
    const hint = ['Courses, essence, abonnements perso… ce qui part chaque mois. Pas un budget : sert à calculer le reste.','Prêts, assurances, énergie, téléphone… Pas un budget : sert à calculer le reste.','Dépenses annuelles lissées : taxe foncière, entretien, Noël… Chaque ligne est un budget : le montant mensuel s\'ajoute à l\'onglet Budget.'][cs.id];
    body = head(cs.n, c.sec[cs.id], hint) + `<div class="list">${L.map(l=>`<button class="item" data-edit="prel" data-id="${l.id}"><span class="tag t-${l.type}"></span><div class="sp"><div class="t">${esc(l.nom)}</div><div class="m">${esc(l.compte)} · ${esc(l.typePrel)}</div></div><div class="a num">${eur(mens(l),2)}<small>${l.frequence!=='Mensuel'?eur(l.montant)+' / '+esc(l.frequence.toLowerCase()):'par mois'}</small></div></button>`).join('')}</div><button class="add" data-add="prel">+ Ajouter un prélèvement</button>`; }
  return `<nav class="steps" aria-label="Étapes">${st.map((x,i)=>`<button class="step" data-step="${i}" aria-current="${i===step?'step':'false'}"><b>${i+1}</b>${esc(x.n)}</button>`).join('')}</nav>
  <section class="card">${body}</section>
  ${cs.id==='recap' ? virCard(c.m, 'Virements à faire', 'Ce qu\'il faudra verser sur chaque compte pour ' + mLabel(cur) + ' avec cette configuration.') : ''}
  <div class="navsteps"><button class="btn ghost" data-go="-1" ${step===0?'disabled':''}>Précédent</button><span class="sp"></span>${step===st.length-1 ? (isPending(cur)?`<button class="btn" data-send>${majLabel(cur)}</button>`:'<button class="btn" disabled>Budgets à jour ✓</button>') : step===st.length-2 ? '<button class="btn" data-go="1">Voir le récapitulatif</button>' : '<button class="btn" data-go="1">Étape suivante</button>'}</div>
  <div class="restebar"><div class="sp"><div class="small" style="opacity:.75">Reste après dépenses et épargne</div><div class="total num" style="${c.reste<0?'color:var(--color-danger)':''}">${eur(c.reste,2)}</div></div><div class="small num" style="text-align:right;opacity:.85">${pct(c.reste/(c.R||1),1)}<br>des revenus</div></div>`;
}

/* ---------- Budget : les enveloppes et leur solde (par compte, nom, type) ---------- */
const bVal = b => budgetVue==='mois' ? b.allocCur : b.solde;
const bItem = (b, sub) => { const resteM = b.allocCur - b.depCur;
  const small = budgetVue==='mois' ? (b.depCur>0.005 ? `dépensé ${eur(b.depCur,0)} · <span style="color:${resteM<-0.005?'var(--color-danger)':'var(--color-success)'}">reste ${eur(resteM,0)}</span>` : 'alloué ce mois')
    : [b.allocCur>0.005?'+'+eur(b.allocCur,0)+' ce mois':'', b.aVirer>0.005?`<span style="color:var(--color-warning)">${eur(b.aVirer,0)} à virer</span>`:''].filter(Boolean).join(' · ');
  return `<button class="item" data-bud="${esc(b.bid)}"><span class="tag t-${b.type}"></span><div class="sp"><div class="t">${esc(b.nom)}</div><div class="m">${esc(sub)}${Math.abs(b.pending)>0.005?` · <span style="color:var(--color-warning)">${b.pending>0?'+':''}${eur(b.pending,2)} à la mise à jour</span>`:''}</div></div><div class="a num" style="${bVal(b)<-0.005?'color:var(--color-danger)':''}">${eur(bVal(b),2)}<small>${small}</small></div></button>`; };
function visibleBudgets(){
  const all = Object.values(budgets()).filter(b => b.recent || Math.abs(b.solde) > 0.005);
  return { vis: all.filter(b=>isBudgetCompte(b.compte)), cachés: all.filter(b=>!isBudgetCompte(b.compte)) };
}
function budget(){
  const { vis, cachés } = visibleBudgets(), tot = vis.reduce((a,b)=>a+bVal(b),0), aVirer = vis.reduce((a,b)=>a+b.aVirer,0);
  const vueSeg = `<div class="seg" role="group" aria-label="Vue" style="margin-top:12px">${[['general','Budget général'],['mois','Alloué en '+MCOURT[+cur.split('-')[1]-1]]].map(([k,n])=>`<button type="button" data-bv="${k}" aria-pressed="${budgetVue===k}">${n}</button>`).join('')}</div>`;
  const ajoute = vis.reduce((a,b)=>a+b.allocCur,0), dep = vis.reduce((a,b)=>a+b.depCur,0);
  const seg = `<div class="seg" role="group" aria-label="Regrouper">${[['compte','Par compte'],['nom','Par nom'],['type','Par type']].map(([k,n])=>`<button type="button" data-bm="${k}" aria-pressed="${budgetMode===k}">${n}</button>`).join('')}</div>`;
  const groups = (keyFn, subFn, order, labelFn = k=>k) => { const g = {}; vis.forEach(b=>{ const k = keyFn(b); (g[k] = g[k]||[]).push(b); });
    const keys = order ? order.filter(k=>g[k]) : Object.keys(g).sort((a,b)=>a.localeCompare(b,'fr'));
    return keys.map((k,i)=>{ const L = g[k].sort((a,b)=>a.nom.localeCompare(b.nom,'fr')), t = L.reduce((x,b)=>x+bVal(b),0);
      return `<details class="card grp" ${i===0||keys.length<4?'open':''}><summary><div class="sp"><div class="t" style="font-weight:700">${esc(labelFn(k))}</div><div class="m">${L.length} budget${L.length>1?'s':''}</div></div><b class="total num ${t<-0.005?'neg':''}" style="font-size:18px">${eur(t,2)}</b></summary><div class="list">${L.map(b=>bItem(b, subFn(b))).join('')}</div></details>`; }).join(''); };
  let body;
  if (!vis.length) body = `<section class="card empty"><h2>Aucun budget pour l'instant</h2><p class="muted small">Les budgets viennent de Mon mois : Épargne & enveloppes, ${esc(P().parties[2])} et Répartition du reste. Configurez le mois, puis « ${majLabel(cur)} ».</p></section>`;
  else if (budgetMode==='compte') body = groups(b=>b.compte, b=>b.sec);
  else if (budgetMode==='type') body = groups(b=>String(b.type), b=>b.compte + ' · ' + b.sec, ['0','1','2'], k=>typeName(+k));
  else { const q = budgetQ.toLowerCase(), L = vis.filter(b=>!q || (b.nom+' '+b.compte+' '+b.sec).toLowerCase().includes(q)).sort((a,b)=>a.nom.localeCompare(b.nom,'fr'));
    body = `<section class="card"><div class="field" style="margin-bottom:4px"><label for="bq">Rechercher</label><input id="bq" type="search" placeholder="Nom, compte ou rubrique" value="${esc(budgetQ)}"></div><div class="list">${L.map(b=>bItem(b, b.compte+' · '+b.sec)).join('') || '<p class="muted small">Aucun budget ne correspond.</p>'}</div></section>`; }
  const nVir = virAFaire().length + virComptes(F.months[cur]?.applique ? F.months[cur] : null).length;
  const quick = `<div class="quick"><button class="btn btn-lg" id="qDep">− Ajouter une dépense</button><button class="btn btn-lg ghost" id="qVir">⇄ Virements à faire${nVir?` <span class="count">${nVir}</span>`:''}</button></div>`;
  return `<div class="stack">${quick}<section class="card hero"><h3>${budgetVue==='mois'?'Alloué en '+mLabel(cur):(depart() ? 'Budget général (depuis ' + mLabel(depart()) + ')' : 'Budget général (cumul de tous les mois)')}</h3><div class="big num ${tot<-0.005?'neg':''}">${eur(tot,2)}</div>
    <div class="small" style="opacity:.9">${vis.length} budget${vis.length>1?'s':''} · ${budgetVue==='mois' ? (dep>0.005?eur(dep)+' dépensés · reste '+eur(ajoute-dep):'rien de dépensé') : (ajoute>0.005?'+'+eur(ajoute)+' ajoutés en '+mLabel(cur):'rien d\'ajouté en '+mLabel(cur))}${aVirer>0.005&&budgetVue!=='mois'?' · '+eur(aVirer)+' à virer':''}</div>
    ${vueSeg}${vis.length?'<button class="btn on-hero" id="initBud" style="margin-top:10px;width:100%">Saisir les montants actuels de mes comptes</button>':''}</section>
  ${virMoisCard()}
  <button class="add" id="newBud" style="margin:0">+ Ajouter un budget</button>
  <p class="muted small" style="margin:0 4px">Touchez un budget pour ajouter une dépense ou une entrée, modifier son budget général ou le renommer.</p>
  ${seg}${body}
  ${cachés.length?`<div class="note">${cachés.length} budget${cachés.length>1?'s sont':' est'} sur un compte qui n'est pas marqué « compte budget » (${esc([...new Set(cachés.map(b=>b.compte))].join(', '))}). Changez-le dans Réglages > Comptes bancaires.</div>`:''}
  ${!Array.isArray(P().comptesBudget)?`<div class="note">Tous les comptes sont affichés. Choisissez vos comptes budget dans Réglages > Comptes bancaires.</div>`:''}</div>`;
}

/* ---------- Conseils d'économies ---------- */
function conseils(){
  const c = calc(cur), m = c.m, R = c.base || 1, parts = P().parties;
  const lines = m.prelevements.map(p=>({id:p.id, nom:p.nom, v:mens(p), partie:p.partie, sec:parts[p.partie]}));
  const has = re => lines.filter(l => re.test(l.nom) && l.v > 0.005);
  const sum = a => a.reduce((x,l)=>x+l.v,0);
  const tips = [];
  const dec = has(/d[ée]couvert|agios/i);
  if (dec.length) tips.push({lvl:'fort', t:'Sortir du découvert', g:Object.fromEntries(dec.map(l=>[l.id,l.v])), l:dec, d:`Vous réservez ${eur(sum(dec),2)} par mois pour couvrir le découvert. Une fois remboursé, ce montant peut partir directement en épargne.`, a:'Remboursez le découvert en priorité, puis gardez 1 mois de dépenses courantes sur le fonds d\'urgence pour ne plus y retomber.'});
  const ups = [];
  for (const l of lines){ let low = null, lowK = null;
    for (let i=1;i<=9;i++){ const k = shiftKey(cur,-i), mm = F.months[k]; if (!mm) continue; const o = mm.prelevements.find(x=>x.nom===l.nom); if (!o) continue; const v = mens(o); if (v>0.005 && (low===null || v<low)) { low = v; lowK = k; } }
    if (low!==null && l.v-low > 5 && l.v > low*1.1 && !/d[ée]couvert/i.test(l.nom)) ups.push({...l, low, lowK, diff:l.v-low}); }
  ups.sort((a,b)=>b.diff-a.diff);
  if (ups.length) tips.push({lvl:'fort', t:'Ces dépenses ont augmenté', g:Object.fromEntries(ups.map(u=>[u.id,u.diff])), l:[], html:true, d:ups.slice(0,4).map(u=>`<b>${esc(u.nom)}</b> : ${eur(u.low,2)} en ${mLabel(u.lowK)}, ${eur(u.v,2)} aujourd'hui (+${eur(u.diff,2)})`).join('<br>'), a:'Appelez le fournisseur ou comparez les offres. Une hausse de forfait ou de tarif se renégocie souvent.'});
  const abo = has(/disney|netflix|canal|ligue ?1|psn|playstation|spotify|deezer|youtube|prime|amazon|apple|dashlane|finary|cookidoo|heavy|abonnement/i);
  if (abo.length >= 2) tips.push({lvl:'moyen', t:`${abo.length} abonnements à passer en revue`, g:Object.fromEntries(abo.map(l=>[l.id,l.v/3])), l:abo, d:`Ensemble, ils coûtent ${eur(sum(abo),2)} par mois, soit ${eur(sum(abo)*12)} par an. Hypothèse retenue : vous en gardez deux sur trois.`, a:'Gardez seulement ceux utilisés chaque semaine. Pour le streaming, un seul à la fois, en alternant.'});
  const ass = has(/assurance|mutuelle|kereis|groupama|gan\b/i);
  if (ass.length) { const empr = ass.filter(l=>/pr[êe]t|emprunt|cr[ée]dit/i.test(l.nom));
    tips.push({lvl:'moyen', t:'Faire jouer la concurrence sur les assurances', g:Object.fromEntries(ass.map(l=>[l.id,l.v*.15])), l:ass, d:`${ass.length} contrats pour ${eur(sum(ass),2)} par mois. Hypothèse : 15 % d'économie après comparaison.${empr.length?' L\'assurance emprunteur peut être changée à tout moment, sans frais (loi Lemoine).':''}`, a:'Auto, habitation et mutuelle se résilient à tout moment après un an de contrat. Demandez 2 ou 3 devis à garanties égales.'}); }
  const crs = has(/course|alimentation|supermarch/i);
  if (crs.length) tips.push({lvl:'moyen', t:'Courses : viser 10 % de moins', g:Object.fromEntries(crs.map(l=>[l.id,l.v*.10])), l:crs, d:`${eur(sum(crs),2)} par mois, c'est le plus gros poste du quotidien.`, a:'Menus de la semaine, liste fixe, marques distributeur et drive pour éviter les achats d\'impulsion.'});
  const nrj = has(/[ée]lectricit|gaz|edf|engie|octopus|total ?energ|granul/i);
  if (nrj.length) tips.push({lvl:'moyen', t:'Énergie : vérifier l\'offre et la mensualité', g:Object.fromEntries(nrj.map(l=>[l.id,l.v*.10])), l:nrj, d:`${eur(sum(nrj),2)} par mois. Hypothèse : 10 % d'économie en ajustant l'offre ou la puissance du compteur.`, a:'Comparez sur energie-info.fr (comparateur officiel) et vérifiez que la mensualité colle à la consommation réelle.'});
  const tel = has(/free|orange|sfr|bouygues|sosh|red by|t[ée]l[ée]com|mobile|box/i);
  if (tel.length) tips.push({lvl:'moyen', t:'Téléphone et internet', g:Object.fromEntries(tel.map(l=>[l.id,l.v*.20])), l:tel, d:`${eur(sum(tel),2)} par mois. Les forfaits sans engagement à petit prix couvrent la plupart des usages. Hypothèse : 20 % d'économie.`, a:'Vérifiez la data consommée par chaque ligne et basculez les petits consommateurs sur un forfait à quelques euros.'});
  const spt = has(/basic ?fit|muscu|sport|fitness|salle|prot[ée]ine/i);
  if (spt.length >= 3) tips.push({lvl:'info', t:`${spt.length} lignes liées au sport`, g:{}, l:spt, d:`${eur(sum(spt),2)} par mois au total. Vérifiez qu'il n'y a pas de doublon entre salle, application et matériel.`, a:''});
  const zero = m.epargne.filter(e=>c.envAmt(e)<0.005 && /urgence|matelas|s[ée]curit/i.test(e.enveloppe));
  if (zero.length) tips.push({lvl:'info', t:'Fonds d\'urgence à zéro', g:{}, l:[], d:`${zero.map(e=>e.enveloppe).join(', ')} ne reçoi${zero.length>1?'vent':'t'} rien ce mois-ci. Un fonds d'urgence évite le découvert au moindre imprévu.`, a:'Programmez un virement automatique le jour de la paie, même de 50 €.'});
  const best = {}; tips.forEach(t=>Object.entries(t.g).forEach(([id,v])=>{ best[id] = Math.max(best[id]||0, v); }));
  const total = Object.values(best).reduce((a,b)=>a+b,0), tauxNow = c.byTypeHL[2]/R, tauxNew = (c.byTypeHL[2]+total)/R, envShare = c.byTypeHL[1]/R;
  const order = {fort:0,moyen:1,info:2}; tips.sort((a,b)=>order[a.lvl]-order[b.lvl] || Object.values(b.g).reduce((x,y)=>x+y,0)-Object.values(a.g).reduce((x,y)=>x+y,0));
  const chip = {fort:'<span class="chip c-bad">Priorité</span>', moyen:'<span class="chip c-warn">À étudier</span>', info:'<span class="chip c-ok">Bon réflexe</span>'};
  return `<div class="stack"><section class="card hero"><h3>Économies possibles en ${mLabel(cur)}</h3><div class="big num">≈ ${eur(total)} <span style="font-size:18px;font-weight:600">/ mois</span></div>
    <div class="small" style="opacity:.9">soit environ ${eur(total*12)} par an mis de côté en plus</div>
    <div class="flow" style="height:10px"><i style="width:${Math.min(tauxNow,1)*100}%;background:var(--chart-1)"></i><i style="width:${Math.min(tauxNew-tauxNow,1)*100}%;background:var(--chart-5)"></i></div>
    <div class="small">Taux d'épargne : <b>${pct(tauxNow,1)}</b> aujourd'hui, <b>${pct(tauxNew,1)}</b> si tout est appliqué.</div></section>
  ${envShare>.3?`<div class="note">Les envies représentent ${pct(envShare)} des revenus pour une cible de 30 %, soit ${eur((envShare-.3)*R)} au-dessus par mois.</div>`:''}
  ${tips.map(t=>{ const g = Object.values(t.g).reduce((a,b)=>a+b,0); return `<section class="card"><div class="row" style="align-items:flex-start"><h2 class="sp">${esc(t.t)}</h2>${g>0.5?`<div class="total num" style="font-size:18px;color:var(--color-success);white-space:nowrap">+${eur(g)}<span class="small muted" style="font-family:var(--font-body);font-weight:500"> /mois</span></div>`:''}</div>${chip[t.lvl]}
    <p class="small" style="margin:10px 0 0">${t.html?t.d:esc(t.d)}</p>
    ${t.l.length?`<div class="chips" style="margin-top:10px">${t.l.slice(0,8).map(l=>`<span class="pill num" style="cursor:default">${esc(l.nom)} · ${eur(l.v,0)}</span>`).join('')}${t.l.length>8?`<span class="pill">+${t.l.length-8}</span>`:''}</div>`:''}
    ${t.a?`<p class="small muted" style="margin:10px 0 0"><b style="color:var(--color-text)">Comment faire :</b> ${esc(t.a)}</p>`:''}</section>`; }).join('')}
  <p class="muted small" style="margin:0 4px">Estimations à partir de vos lignes de budget et d'hypothèses simples, indiquées sur chaque carte. Une même ligne n'est comptée qu'une fois dans le total.</p></div>`;
}

/* ---------- Point de départ ---------- */
function archiveView(){
  return `<div class="card empty"><h2>${mLabel(cur).replace(/^./, x => x.toUpperCase())} est archivé</h2><p class="muted small">Le budget démarre en ${mLabel(depart())}. Les mois d'avant sont gardés mais ne comptent plus dans les budgets ni dans le Bilan.</p>
  <div class="stack mt-3"><button class="btn" data-gomois="${depart()}">Aller à ${mLabel(depart())}</button></div></div>`;
}
function departCard(){
  const d = depart();
  return `<section class="card"><h2>Point de départ</h2>
  <p class="muted small mt-1 mb-3">${d ? `Le budget démarre en <b>${mLabel(d)}</b>. Les mois d'avant sont archivés : ils ne comptent plus, mais rien n'est effacé.` : 'Choisissez le mois où vous commencez vraiment avec l\'appli. Les mois d\'avant ne compteront plus dans les budgets, les soldes et le Bilan. Rien n\'est effacé.'}</p>
  <div class="row"><button class="btn" id="departBtn">${d ? 'Changer le point de départ' : 'Débuter avec l\'appli'}</button>${d ? '<button class="btn ghost" id="departOff">Retirer</button>' : ''}</div></section>`;
}
function openDepart(off){
  const d = off ? '' : cur, avant = k => d ? k < d : false;
  const nM = Object.keys(RAW.months).filter(avant).length, nMv = RAW.mvts.filter(x => avant(x.mois||'')).length;
  sheet(off ? `<h2>Retirer le point de départ ?</h2><p class="muted small">Tous les mois archivés comptent de nouveau dans les budgets, les soldes et le Bilan, sur les deux téléphones.</p>
    <div class="navsteps"><button class="btn ghost" id="dCancel">Annuler</button><button class="btn sp" id="dOk">Retirer</button></div>`
  : `<h2>Débuter en ${mLabel(d)} ?</h2>
    <p class="small">Le budget démarre au mois affiché en haut de l'écran (changez de mois avec les flèches avant d'ouvrir ce réglage).</p>
    <div class="note mb-3">${nM ? `<b>${nM} mois</b> avant ${mLabel(d)}` : 'Aucun mois'} et <b>${nMv} dépense${nMv>1?'s':''} ou entrée${nMv>1?'s':''}</b> ne compteront plus. Les soldes des budgets repartent de ${mLabel(d)}. Rien n'est effacé : vous pourrez retirer le point de départ ici.</div>
    <p class="muted small">Ensuite, dans Budget, utilisez « Saisir les montants actuels de mes comptes » pour repartir des vrais soldes.</p>
    <div class="navsteps"><button class="btn ghost" id="dCancel">Annuler</button><button class="btn sp" id="dOk">Débuter en ${mLabel(d)}</button></div>`, true);
  $('#dCancel').onclick = closeSheet;
  $('#dOk').onclick = async () => {
    const np = clone(P()); if (d) np.moisDepart = d; else delete np.moisDepart;
    await setDoc(doc(db, FOYER), { parametres:np }, { merge:true });
    await journal({ action:'Point de départ', champ:'Mois de départ', ancien:depart(), nouveau:d, texte: d ? 'a fixé le début du budget en ' + mLabel(d) : 'a retiré le point de départ du budget' });
    F.params = np; applyDepart(); closeSheet(); render(); pushSoldes(); toast(d ? 'Le budget démarre en ' + mLabel(d) + '.' : 'Tous les mois comptent de nouveau.');
  };
}

/* ---------- Réglages ---------- */
const LISTES = {
  comptes:{t:'Comptes bancaires', h:'Touchez un compte pour le renommer ou choisir s\'il est un compte budget (●). Seuls les comptes budget apparaissent dans l\'onglet Budget.', champs:[['revenus','compte'],['epargne','compte'],['prelevements','compte'],['repartition','compte']]},
  typesPrelevement:{t:'Types de prélèvement', h:'Charges fixes, mensualisation, variables, provisions…', champs:[['prelevements','typePrel']]},
  sources:{t:'Sources de revenus', h:'Proposées quand vous ajoutez un revenu.', champs:[['revenus','source']]},
  enveloppes:{t:'Noms d\'enveloppes', h:'Proposés quand vous ajoutez une enveloppe. Pour renommer un budget existant, passez par l\'onglet Budget.', champs:[['epargne','enveloppe']]},
  groupes:{t:'Groupes', h:'Foyer, maison, appartement… Les 3 premiers ne changent pas de place. Le 3e est le groupe locatif : ses loyers et ses charges donnent le net locatif.', champs:[['revenus','groupe'],['prelevements','groupe']], fixes:3},
  parties:{t:'Rubriques du parcours', h:'Renommez-les librement. Leur ordre reste fixe.', champs:[], fixes:3, renommerSeul:true},
  types:{t:'Types de dépense', h:'Besoin, envie, épargne : ils alimentent la règle 50/30/20.', champs:[], fixes:3, renommerSeul:true},
};
function reglages(){
  const p = P();
  const list = key => { const L = LISTES[key]; return `<section class="card"><h2>${L.t}</h2><p class="muted small" style="margin:4px 0 10px">${L.h}</p><div class="chips">${(p[key]||[]).map((v,i)=>`<button class="pill" data-ren="${key}" data-i="${i}" ${key==='comptes'&&isBudgetCompte(v)&&Array.isArray(p.comptesBudget)?'style="border-color:var(--color-primary);color:var(--color-primary);font-weight:600"':''}>${key==='comptes'&&Array.isArray(p.comptesBudget)&&isBudgetCompte(v)?'● ':''}${esc(v)}</button>`).join('')}${L.renommerSeul?'':`<button class="pill addp" data-newl="${key}">+ Ajouter</button>`}</div></section>`; };
  const notifState = !('Notification' in self) ? 'Ce navigateur ne gère pas les notifications.' : Notification.permission==='granted' ? 'Activées sur ce téléphone.' : Notification.permission==='denied' ? 'Bloquées : autorisez-les dans les réglages du téléphone (Chrome > Notifications).' : 'Pas encore activées sur ce téléphone.';
  return `<div class="stack">
  <section class="card"><h2>Notifications</h2><p class="muted small" style="margin:4px 0 10px">${notifState} Vous êtes prévenu quand ${other()} envoie le budget ou ajoute une dépense.</p>${'Notification' in self && Notification.permission!=='denied'?`<button class="btn" id="notifBtn">${Notification.permission==='granted'?'Réenregistrer ce téléphone':'Activer les notifications'}</button>`:''}</section>
  ${departCard()}
  ${['parties','comptes','typesPrelevement','types','sources','enveloppes','groupes'].map(list).join('')}
  <section class="card"><h2>Fichier Excel sur Google Drive</h2><p class="muted small" style="margin:4px 0 10px">Chaque budget envoyé, chaque dépense et chaque renommage sont recopiés dans le Google Sheet « Budget Familial MARQUET ».</p><span class="chip ${CFG.scriptUrl && !CFG.scriptUrl.startsWith('A_REMPLIR')?'c-ok':'c-warn'}">${CFG.scriptUrl && !CFG.scriptUrl.startsWith('A_REMPLIR')?'Relié':'Pas encore relié'}</span></section>
  <section class="card log"><h2>Historique</h2>${F.journal.length?`<div class="list">${F.journal.map(logItem).join('')}</div>`:'<p class="muted small" style="margin:6px 0 0">Rien pour l\'instant.</p>'}</section>
  <section class="card"><h2>Compte</h2><p class="muted small" style="margin:4px 0 10px">Connecté en tant que ${esc(F.nom)} (${esc(F.user.email)}). Version de l'appli : ${APP_VERSION}.</p><button class="btn ghost" id="logout">Se déconnecter</button></section>
  </div>`;
}

/* ---------- Interactions ---------- */
function bindView(){
  const v = $('#view');
  v.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>{step=+b.dataset.step;render();});
  v.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{step=Math.max(0,Math.min(STEPS().length-1,step+ +b.dataset.go));render();window.scrollTo({top:0});});
  v.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEditor(b.dataset.edit,b.dataset.id));
  v.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>openEditor(b.dataset.add,null));
  v.querySelectorAll('[data-ren]').forEach(b=>b.onclick=()=>renameList(b.dataset.ren,+b.dataset.i));
  v.querySelectorAll('[data-newl]').forEach(b=>b.onclick=()=>renameList(b.dataset.newl,-1));
  v.querySelectorAll('[data-bm]').forEach(b=>b.onclick=()=>{budgetMode=b.dataset.bm;render();});
  v.querySelectorAll('[data-bud]').forEach(b=>b.onclick=()=>openBudget(b.dataset.bud));
  v.querySelectorAll('[data-bv]').forEach(b=>b.onclick=()=>{budgetVue=b.dataset.bv;render();});
  v.querySelectorAll('[data-vir]').forEach(b=>b.onclick=()=>setVirement(b.dataset.vir, true));
  v.querySelectorAll('[data-virundo]').forEach(b=>b.onclick=()=>{ if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent='Remettre ?'; return; } setVirement(b.dataset.virundo, false); });
  const ib = $('#initBud'); if (ib) ib.onclick = openInit;
  const db1 = $('#departBtn'); if (db1) db1.onclick = () => openDepart(false);
  const db2 = $('#departOff'); if (db2) db2.onclick = () => openDepart(true);
  v.querySelectorAll('[data-gomois]').forEach(b=>b.onclick=()=>{ cur = b.dataset.gomois; render(); });
  const gb = $('#goBud'); if (gb) gb.onclick = () => { view = 'comptes'; budgetVue = 'general'; render(); window.scrollTo({top:0}); };
  const nbu = $('#newBud'); if (nbu) nbu.onclick = openNewBudget;
  const qd = $('#qDep'); if (qd) qd.onclick = () => openQuickDep();
  const qv = $('#qVir'); if (qv) qv.onclick = openQuickVir;
  v.querySelectorAll('[data-send]').forEach(b=>b.onclick=openSend);
  const bq = $('#bq'); if (bq) bq.oninput = () => { budgetQ = bq.value; render(); const n = $('#bq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  const nb = $('#notifBtn'); if (nb) nb.onclick = enableNotifications;
  const lo = $('#logout'); if (lo) lo.onclick = () => signOut(auth);
}
function sheet(html, still){
  const l = $('#layer'); l.innerHTML = `<div class="scrim" id="scrim"><div class="sheet"${still?' style="animation:none"':''} role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  $('#scrim').addEventListener('click', e => { if (e.target.id==='scrim') closeSheet(); });
  if (!still) { const f = l.querySelector('input'); if (f) setTimeout(()=>f.focus(),60); }
  const red = i => i.classList.toggle('neg', numIn(i.value) < 0);
  l.querySelectorAll('[data-neg]').forEach(b => { const i = document.getElementById(b.dataset.neg); red(i); i.addEventListener('input', () => red(i)); });
  l.querySelectorAll('[data-neg]').forEach(b => b.onclick = () => { const i = document.getElementById(b.dataset.neg), t = i.value.trim(); i.value = t.startsWith('-') ? t.slice(1) : '-' + t; i.dispatchEvent(new Event('input')); i.focus(); });
}
const closeSheet = () => $('#layer').innerHTML = '';
const opts = (arr, sel, empty) => (empty?`<option value="" ${!sel?'selected':''}>${empty}</option>`:'') + arr.map(v=>`<option value="${esc(v)}" ${v===sel?'selected':''}>${esc(v)}</option>`).join('');
const optsIdx = (arr, sel) => arr.map((v,i)=>`<option value="${i}" ${i===sel?'selected':''}>${esc(v)}</option>`).join('');
const TAB = { rev:'revenus', env:'epargne', prel:'prelevements', rep:'repartition' };
const ONGLET = { rev:'Revenus', env:'Épargne', prel:'Prélèvements', rep:'Répartition' };
const nameOf = (kind, x) => kind==='rev' ? x.source : kind==='env' ? x.enveloppe : kind==='prel' ? x.nom : x.poste;
function summary(kind, x){ const c = calc(cur);
  if (kind==='rev') return eur(x.montant,2);
  if (kind==='env') return eur((+x.montant||0) + (+x.pct||0)*c.base, 2);
  if (kind==='rep') return pct(x.pct,1);
  return eur(mens(x),2) + ' / mois'; }

function openEditor(kind, id, opt = {}){
  const p = P(), m = monthData(cur), arr = m[TAB[kind]], it0 = id ? arr.find(x=>x.id===id) : null, isNew = !it0;
  const partie = opt.partie ?? (typeof STEPS()[step].id === 'number' ? STEPS()[step].id : 0);
  const it = it0 ? {...it0} : { id: rid({rev:'rev',env:'ep',prel:'pre',rep:'rep'}[kind]), source:'', enveloppe:'', nom:'', poste:'', montant:0, pct:0, compte: kind==='rev' ? '' : (p.comptes[0]||''), groupe:'Foyer', type: kind==='env'?2:0, partie, typePrel: partie===2 ? 'Provisions' : (p.typesPrelevement[0]||''), frequence: partie===2 ? 'Annuel' : 'Mensuel', note:'' };
  const t = {rev:'revenu', env:'enveloppe', rep:'part du reste', prel:'prélèvement'}[kind];
  const num = (fid,label,val,stepv='0.01') => `<div class="field"><label for="${fid}">${label}</label><input id="${fid}" type="number" inputmode="decimal" step="${stepv}" value="${+val||0}"></div>`;
  const nomField = { rev:['source','Salaire Jimmy','sources'], env:['enveloppe','Épargne Mahé','enveloppes'], prel:['nom','Électricité',null], rep:['poste','Vacances',null] }[kind];
  let f = `<div class="field"><label for="f-nom">Nom</label><input id="f-nom" value="${esc(it[nomField[0]])}" placeholder="Ex. ${nomField[1]}" ${nomField[2]?'list="dl-nom"':''} autocomplete="off">${nomField[2]?`<datalist id="dl-nom">${(p[nomField[2]]||[]).map(v=>`<option value="${esc(v)}">`).join('')}</datalist>`:''}</div>`;
  if (kind==='rev') f += num('f-montant','Montant (€)',it.montant) + `<div class="two"><div class="field"><label for="f-groupe">Groupe</label><select id="f-groupe">${opts(p.groupes,it.groupe)}</select></div><div class="field"><label for="f-compte">Crédité sur</label><select id="f-compte">${opts(p.comptes,it.compte,'—')}</select></div></div>`;
  else f += `<div class="two"><div class="field"><label for="f-compte">Compte</label><select id="f-compte">${opts(p.comptes,it.compte)}</select></div><div class="field"><label for="f-type">Type</label><select id="f-type">${optsIdx(p.types,it.type)}</select></div></div>`;
  if (kind==='prel') f += `<div class="two"><div class="field"><label for="f-prelev">Type de prélèvement</label><select id="f-prelev">${opts(p.typesPrelevement,it.typePrel)}</select></div><div class="field"><label for="f-partie">Rubrique</label><select id="f-partie">${optsIdx(p.parties,it.partie)}</select></div></div>
    <div class="two"><div class="field"><label for="f-montant">Montant (€)</label><input id="f-montant" type="number" inputmode="decimal" step="0.01" value="${+it.montant||0}"></div><div class="field"><label for="f-freq">Fréquence</label><select id="f-freq">${opts(Object.keys(FREQ),it.frequence)}</select></div></div>
    <div class="field"><label for="f-groupe">Groupe</label><select id="f-groupe">${opts(p.groupes,it.groupe)}</select></div><p class="muted small" style="margin:-4px 0 12px" id="f-calc"></p>`;
  if (kind==='env') f += `<div class="two">${num('f-montant','Montant fixe (€)',it.montant)}${num('f-pct','% des revenus',+((it.pct||0)*100).toFixed(2),'0.1')}</div><p class="muted small" style="margin:-4px 0 12px" id="f-calc"></p>`;
  if (kind==='rep') f += num('f-pct','Part du reste (%)',+((it.pct||0)*100).toFixed(2),'0.1') + `<p class="muted small" style="margin:-4px 0 12px" id="f-calc"></p>`;
  f += `<div class="field"><label for="f-note">Note</label><input id="f-note" value="${esc(it.note||'')}" placeholder="Facultatif"></div>`;
  if (opt.fromBudget) f += `<div class="field"><label for="f-init">Montant actuel du budget (€)</label><div class="row" style="gap:8px"><input id="f-init" class="sp" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00"><button type="button" class="btn ghost" data-neg="f-init" aria-label="Changer le signe (positif / négatif)" style="padding:8px 12px;font-size:16px">±</button></div></div><p class="muted small" style="margin:-6px 0 12px">Ce qu'il y a déjà sur le compte pour ce budget. Facultatif.</p>`;
  sheet(`<h2 style="margin-bottom:14px">${opt.fromBudget?'Nouveau budget · '+esc(opt.titre):isNew?'Nouveau '+t:'Modifier'}</h2><form id="ed">${f}
    <div class="row" style="margin-top:6px">${isNew?'':'<button type="button" class="btn danger" id="del">Supprimer</button>'}<span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn" type="submit">Enregistrer</button></div></form>`);
  const live = () => { const c = calc(cur), o = $('#f-calc'); if (!o) return;
    if (kind==='prel') o.textContent = 'Soit ' + eur((+$('#f-montant').value||0)/(FREQ[$('#f-freq').value]||1), 2) + ' à prévoir chaque mois.';
    else if (kind==='env') o.textContent = 'Soit ' + eur((+$('#f-montant').value||0) + (+$('#f-pct').value||0)/100*c.base, 2) + ' ce mois-ci.';
    else { const others = c.m.repartition.filter(r=>r.id!==it.id).reduce((a,r)=>a+(+r.pct||0),0), pv = (+$('#f-pct').value||0)/100; o.textContent = 'Soit ' + eur(pv*Math.max(c.reste,0),2) + ' ce mois-ci. Total réparti : ' + pct(others+pv,1) + (others+pv>1.0005?' (au-dessus de 100 %)':''); o.style.color = others+pv>1.0005?'var(--color-danger)':''; } };
  document.querySelectorAll('#ed input, #ed select').forEach(i=>i.addEventListener('input',live)); live();
  $('#cancel').onclick = closeSheet;
  const del = $('#del'); if (del) del.onclick = () => { if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent='Confirmer'; return; }
    const a2 = ensureDraft()[TAB[kind]]; a2.splice(a2.findIndex(x=>x.id===it0.id),1); closeSheet();
    draftChange({ action:'Suppression', onglet:ONGLET[kind], ligneId:it0.id, champ:'', ancien:nameOf(kind,it0), nouveau:'', texte:'a supprimé « ' + nameOf(kind,it0) + ' »' }); };
  $('#ed').onsubmit = async e => { e.preventDefault();
    const nom = $('#f-nom').value.trim(); if (!nom) { $('#f-nom').focus(); $('#f-nom').style.borderColor='var(--color-danger)'; return; }
    const n = {...it, [nomField[0]]:nom, note:$('#f-note').value.trim(), par:F.nom, le:Date.now()};
    if (kind==='rev') { n.montant = +$('#f-montant').value||0; n.groupe = $('#f-groupe').value; n.compte = $('#f-compte').value; }
    else { n.compte = $('#f-compte').value; n.type = +$('#f-type').value; }
    if (kind==='prel') { n.typePrel = $('#f-prelev').value; n.partie = +$('#f-partie').value; n.montant = +$('#f-montant').value||0; n.frequence = $('#f-freq').value; n.groupe = $('#f-groupe').value; }
    if (kind==='env') { n.montant = +$('#f-montant').value||0; n.pct = (+$('#f-pct').value||0)/100; }
    if (kind==='rep') n.pct = (+$('#f-pct').value||0)/100;
    if (kind==='env' || kind==='rep' || (kind==='prel' && n.partie===2)) { // ligne-budget : garder le même budget même si le nom change
      if (!n.bid) { if (it0) n.bid = bidOf(it0, nameOf(kind, it0)); else { const ex = Object.values(budgets()).find(b=>slug(b.nom)===slug(nom)); n.bid = ex ? ex.bid : 'b-' + slug(nom); } } }
    if (kind==='rep') { const others = calc(cur).m.repartition.filter(r=>r.id!==n.id).reduce((a,r)=>a+(+r.pct||0),0); if (others + n.pct > 1.0005) { $('#f-pct').style.borderColor='var(--color-danger)'; toast('La répartition dépasserait 100 %. Baissez ce pourcentage ou un autre.'); return; } }
    const before = it0 ? summary(kind,it0) : '', after = summary(kind,n), init = opt.fromBudget ? Math.round(numIn($('#f-init').value)*100)/100 : 0;
    const a2 = ensureDraft()[TAB[kind]], i2 = a2.findIndex(x=>x.id===n.id); if (i2>=0) a2[i2] = n; else a2.push(n);
    closeSheet();
    draftChange({ action: isNew?'Ajout':'Modification', onglet:ONGLET[kind], ligneId:n.id, champ: isNew?'':'Montant', ancien:before, nouveau:after,
      texte: isNew ? 'a ajouté « ' + nom + ' » (' + after + ')' : 'a modifié « ' + nom + ' »' + (before!==after ? ' : ' + before + ' → ' + after : '') });
    if (opt.fromBudget) {
      if (Math.abs(init) >= 0.01) await addMvt({ bid:n.bid, nom, solde:0, line:{ id:n.id, onglet:ONGLET[kind] } }, 'Montant de départ', init>0?'Entrée':'Dépense', Math.abs(init), { ajustement:true });
      toast('« ' + nom + ' » ajouté dans Mon mois. Appuyez sur « ' + majLabel(cur) + ' » pour le créditer.'); } };
}
// « + Ajouter un budget » depuis l'onglet Budget : crée la ligne dans Mon mois (rubrique au choix).
function openNewBudget(){
  if (!monthData(cur)) { toast('Créez d\'abord ' + mLabel(cur) + ' dans Mon mois.'); return; }
  const R = [['env', 'Épargne & enveloppes', 'Montant fixe et/ou % des revenus chaque mois.', 1, undefined], ['prel', P().parties[2], 'Dépense annuelle ou ponctuelle lissée sur les mois.', 4, 2], ['rep', 'Répartition du reste', 'Un pourcentage de ce qui reste.', 5, undefined]];
  sheet(`<h2 style="margin-bottom:6px">Ajouter un budget</h2><p class="muted small" style="margin:0 0 12px">Il est ajouté à ${mLabel(cur)} dans Mon mois, puis crédité à la prochaine mise à jour du budget.</p>
  <div class="list">${R.map((r,i)=>`<button class="item" data-nb="${i}"><div class="sp"><div class="t">${esc(r[1])}</div><div class="m">${esc(r[2])}</div></div><span class="muted">›</span></button>`).join('')}</div>
  <div class="row" style="margin-top:12px"><span class="sp"></span><button class="btn ghost" id="cancel">Annuler</button></div>`);
  $('#cancel').onclick = closeSheet;
  document.querySelectorAll('[data-nb]').forEach(b => b.onclick = () => { const r = R[+b.dataset.nb]; step = r[3]; openEditor(r[0], null, { fromBudget:true, titre:r[1], partie:r[4] }); });
}

// Ce que la prochaine mise à jour ajoutera à chaque budget (écart avec la dernière version mise à jour).
function budgetDelta(){
  const c = calc(cur); if (!c) return [];
  const now = allocOf(monthData(cur)), before = F.months[cur]?.applique ? allocOf(F.months[cur]) : {}, noms = {};
  envLines(c).forEach(l=>noms[l.bid] = l.nom);
  return Object.keys({...now, ...before}).map(bid=>({ nom: noms[bid] || Object.values(budgets()).find(b=>b.bid===bid)?.nom || bid, v:(now[bid]||0)-(before[bid]||0) })).filter(x=>Math.abs(x.v)>0.005).sort((a,b)=>b.v-a.v);
}
function openSend(){
  const c = calc(cur), L = F.drafts[cur]?.changes || [], over = c.pctTot > 1.0005, premier = !F.months[cur]?.applique;
  const delta = budgetDelta(), dTot = delta.reduce((a,x)=>a+x.v,0);
  sheet(`<h2>${premier?'Commencer la budgétisation de':'Mettre à jour le budget de'} ${mLabel(cur)} ?</h2>
  <p class="muted small" style="margin:6px 0 12px">Les montants ci-dessous ${dTot>=0?'s\'ajoutent':'s\'appliquent'} aux budgets, sur les deux téléphones et dans le fichier Excel. ${other()} recevra une notification.</p>
  <div class="kpis" style="margin-bottom:12px">
   <div class="card kpi" style="box-shadow:none"><h3>Revenus</h3><div class="v num" style="font-size:20px">${eur(c.R)}</div></div>
   <div class="card kpi" style="box-shadow:none"><h3>Ajouté aux budgets</h3><div class="v num" style="font-size:20px">${dTot>=0?'+':''}${eur(dTot)}</div></div>
   <div class="card kpi" style="box-shadow:none"><h3>Reste</h3><div class="v num" style="font-size:20px;${c.reste<0?'color:var(--color-danger)':''}">${eur(c.reste)}</div></div>
   <div class="card kpi" style="box-shadow:none"><h3>Réparti</h3><div class="v num" style="font-size:20px;${over?'color:var(--color-danger)':''}">${pct(c.pctTot)}</div></div></div>
  ${delta.length?`<h3 style="margin-bottom:4px">Budgets crédités</h3><div class="list" style="margin-bottom:12px">${delta.slice(0,10).map(x=>`<div class="item" style="cursor:default;padding:8px 0"><div class="sp small">${esc(x.nom)}</div><b class="num small">${x.v>0?'+':''}${eur(x.v,2)}</b></div>`).join('')}${delta.length>10?`<p class="muted small">et ${delta.length-10} autre(s)</p>`:''}</div>`:'<p class="muted small" style="margin-bottom:12px">Aucun montant de budget ne change.</p>'}
  ${L.length?`<h3 style="margin-bottom:4px">${L.length} modification${L.length>1?'s':''}</h3>
  <div class="list" style="margin-bottom:12px">${L.slice(-6).reverse().map(l=>`<div class="item" style="cursor:default"><span class="avatar av-${esc(l.par)}">${esc(l.par[0])}</span><div class="sp small"><b>${esc(l.par)}</b> ${esc(l.texte)}</div></div>`).join('')}${L.length>6?`<p class="muted small">et ${L.length-6} autre(s)</p>`:''}</div>`:''}
  ${(() => { const V = virComptes(monthData(cur)).filter(x=>x.net>0); return V.length ? `<h3 style="margin-bottom:4px">Virements à faire</h3><div class="list" style="margin-bottom:12px">${V.map(x=>`<div class="item" style="cursor:default;padding:8px 0"><div class="sp small">${esc(x.compte)}</div><b class="num small">${eur(x.net,2)}</b></div>`).join('')}</div>` : ''; })()}
  ${over?'<div class="note" style="color:var(--color-danger);margin-bottom:12px">La répartition du reste dépasse 100 %. Corrigez-la avant de continuer.</div>':''}
  ${c.reste<0?'<div class="note" style="margin-bottom:12px">Attention : les dépenses prévues dépassent les revenus de '+eur(-c.reste,2)+'.</div>':''}
  <div class="row">${F.drafts[cur]?'<button class="btn danger" id="discard">Annuler mes modifications</button>':''}<span class="sp"></span><button class="btn ghost" id="cancel">Plus tard</button><button class="btn" id="confirmSend" ${over?'disabled':''}>Confirmer</button></div>`);
  $('#cancel').onclick = closeSheet;
  const d = $('#discard'); if (d) d.onclick = async () => { if (!d.classList.contains('sure')) { d.classList.add('sure'); d.textContent='Confirmer l\'annulation'; return; } closeSheet(); await discardDraft(); toast('Modifications annulées. Les budgets sont inchangés.'); };
  const cs = $('#confirmSend'); cs.onclick = async () => { cs.disabled = true; cs.textContent = 'Mise à jour…'; try { closeSheet(); await sendDraft(); } catch(e) { toast('Mise à jour impossible : ' + e.message); } };
}

const budOf = bid => budgets()[bid];
async function addMvt(b, nom, sens, mt, extra = {}){
  const x = { id:rid('mvt'), mois:cur, bid:b.bid, ligneId: b.line?.id || b.bid, onglet: b.line?.onglet || 'Budget', ligneNom:b.nom, nom, sens, montant:mt, par:F.nom, uid:F.user.uid, le:Date.now(), resteApres: +(b.solde + (extra.statut==='aFaire' ? 0 : sens==='Dépense' ? -mt : mt)).toFixed(2), ...extra };
  F.mvts.push(x); render();
  await setDoc(ref('mouvements', x.id), x);
  await journal({ action: extra.ajustement ? 'Correction' : 'Mouvement', onglet:'Mouvements', ligneId:x.id, champ:sens, nouveau:eur(mt,2),
    texte: extra.ajustement ? 'a corrigé le budget « ' + b.nom + ' » à ' + eur(x.resteApres,2) : (sens==='Dépense'?'a ajouté une dépense « ':'a ajouté une entrée « ') + nom + ' » de ' + eur(mt,2) + ' sur ' + b.nom + (extra.statut==='aFaire' ? ', payée par ' + extra.payePar : '') });
  script('mouvement', { mvt:x }); pushSoldes();
  return x;
}
/* ---------- Dépense rapide : 1) choisir le budget, 2) montant + qui a payé. Même logique que la fiche d'un budget (addMvt). ---------- */
let quickMode = 'compte';
function openQuickDep(again){
  const { vis } = visibleBudgets();
  const tile = b => `<button class="tile" data-qb="${esc(b.bid)}"><span class="tag t-${b.type}"></span><span class="sp"><b>${esc(b.nom)}</b><small>${esc(b.compte)}</small></span><b class="num ${b.solde<-0.005?'text-danger':''}">${eur(b.solde,0)}</b></button>`;
  const grp = (keyFn, labelFn = k=>k, order) => { const g = {}; vis.forEach(b => (g[keyFn(b)] = g[keyFn(b)] || []).push(b));
    return (order ? order.filter(k=>g[k]) : Object.keys(g).sort((a,b)=>a.localeCompare(b,'fr'))).map(k => `<h3 class="mt-3">${esc(labelFn(k))}</h3><div class="tiles">${g[k].sort((a,b)=>a.nom.localeCompare(b.nom,'fr')).map(tile).join('')}</div>`).join(''); };
  const body = !vis.length ? '<p class="muted">Aucun budget pour l\'instant.</p>'
    : quickMode==='compte' ? grp(b=>b.compte) : quickMode==='type' ? grp(b=>String(b.type), k=>typeName(+k), ['0','1','2'])
    : `<div class="tiles mt-3">${[...vis].sort((a,b)=>a.nom.localeCompare(b.nom,'fr')).map(tile).join('')}</div>`;
  sheet(`<h2>Ajouter une dépense</h2><p class="muted small mt-1 mb-3">1. Touchez le budget concerné.</p>
    <div class="seg" role="group" aria-label="Regrouper">${[['compte','Par compte'],['nom','Par nom'],['type','Par type']].map(([k,n])=>`<button type="button" data-qm="${k}" aria-pressed="${quickMode===k}">${n}</button>`).join('')}</div>
    ${body}<button class="btn ghost btn-lg mt-3" id="qClose">Fermer</button>`, again);
  document.querySelectorAll('[data-qm]').forEach(x => x.onclick = () => { quickMode = x.dataset.qm; openQuickDep(true); });
  document.querySelectorAll('[data-qb]').forEach(x => x.onclick = () => openQuickForm(x.dataset.qb));
  $('#qClose').onclick = closeSheet;
}
function openQuickForm(bid){
  const b = budOf(bid); if (!b) return closeSheet();
  let pay = '';
  sheet(`<button class="btn ghost" id="qBack">‹ Changer de budget</button>
    <h2 class="mt-3">${esc(b.nom)}</h2><p class="muted small mt-1 mb-3">${esc(b.compte)} · reste <b class="num">${eur(b.solde,2)}</b></p>
    <form id="qf"><div class="field"><label for="q-mt">2. Montant dépensé (€)</label><input id="q-mt" class="input-lg num" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off"></div>
    <div class="field"><label for="q-nom">Pour quoi ?</label><input id="q-nom" placeholder="Ex. Courses Carrefour" autocomplete="off"></div>
    <div class="field"><label>Qui a payé ?</label><div class="choices">${[['Compte','Payé depuis '+b.compte],['Jimmy','Jimmy (à lui rembourser)'],['Jennifer','Jennifer (à lui rembourser)']].map(([k,n])=>`<button type="button" class="choice" data-pay="${k}" aria-pressed="false">${esc(n)}</button>`).join('')}</div></div>
    <button class="btn btn-lg" id="qOk">Enregistrer la dépense</button></form>`, true);
  setTimeout(() => $('#q-mt')?.focus(), 60);
  $('#qBack').onclick = () => openQuickDep(true);
  document.querySelectorAll('[data-pay]').forEach(x => x.onclick = () => { pay = x.dataset.pay; document.querySelectorAll('[data-pay]').forEach(y => y.setAttribute('aria-pressed', y===x)); });
  $('#qf').onsubmit = async e => { e.preventDefault();
    const mt = Math.round(Math.abs(numIn($('#q-mt').value))*100)/100, nom = $('#q-nom').value.trim() || 'Dépense';
    if (!mt) { $('#q-mt').classList.add('neg'); $('#q-mt').focus(); toast('Indiquez le montant.'); return; }
    if (!pay) { toast('Indiquez qui a payé.'); return; }
    const extra = pay==='Compte' ? { payePar:'Compte' } : { payePar:pay, statut:'aFaire' };
    closeSheet(); await addMvt(b, nom, 'Dépense', mt, extra);
    toast(extra.statut ? 'Dépense enregistrée. Virement à faire : ' + eur(mt,2) + ' à ' + pay + '.' : 'Dépense de ' + eur(mt,2) + ' enregistrée sur ' + b.nom + '.'); };
}
// Virements à faire : virements du mois vers les comptes + remboursements, avec « Fait ✓ ».
function openQuickVir(again){
  const B = budgets(), pend = virAFaire().sort((a,b)=>a.le-b.le);
  const remb = pend.map(x => `<div class="item vir" style="cursor:default"><div class="sp"><div class="t">Virer <b class="num">${eur(x.montant,2)}</b> à <b>${esc(x.payePar)}</b></div><div class="m">depuis ${esc(B[x.bid]?.compte || 'le compte du budget')} · ${esc(x.nom)} (${esc(B[x.bid]?.nom || x.ligneNom)})</div></div><button class="btn" data-qvir="${x.id}">Fait ✓</button></div>`).join('');
  sheet(`<h2>Virements à faire</h2><p class="muted small mt-1 mb-3">Faites chaque virement dans l'appli de la banque.</p>
    <div class="stack">${virMoisCard() || `<div class="note">Pas de virement de mois pour ${mLabel(cur)}.</div>`}
    <section class="card"><h2>Remboursements (${pend.length})</h2>${pend.length ? `<div class="list">${remb}</div>` : '<p class="muted small mt-1">Aucun remboursement en attente.</p>'}</section></div>
    <button class="btn ghost btn-lg mt-3" id="qClose">Fermer</button>`, again);
  document.querySelectorAll('[data-qvir]').forEach(x => x.onclick = async () => { await setVirement(x.dataset.qvir, true); openQuickVir(true); });
  $('#qClose').onclick = closeSheet;
}

function openBudget(bid, again){
  const b = budOf(bid); if (!b) return closeSheet();
  const used = b.allocCur>0 ? b.depCur/b.allocCur : 0;
  let sens = 'Dépense';
  sheet(`<div class="row" style="align-items:flex-start"><div class="sp"><h2>${esc(b.nom)}</h2><div class="muted small">${esc(b.compte)} · ${esc(b.sec)}</div></div><span class="tag t-${b.type}" style="width:10px;height:36px"></span></div>
  <div class="kpis" style="grid-template-columns:repeat(3,1fr);margin:14px 0 8px">
    <div><h3>Budget général</h3><div class="num" style="font-weight:700;font-size:19px;color:${b.solde<-0.005?'var(--color-danger)':'var(--color-success)'}">${eur(b.solde,2)}</div></div>
    <div><h3>Ajouté en ${MCOURT[+cur.split('-')[1]-1]}</h3><div class="num" style="font-weight:700;font-size:17px">${eur(b.allocCur,2)}</div>${Math.abs(b.pending)>0.005?`<div class="small num" style="color:var(--color-warning)">${b.pending>0?'+':''}${eur(b.pending,2)} en attente</div>`:''}</div>
    <div><h3>Dépensé en ${MCOURT[+cur.split('-')[1]-1]}</h3><div class="num" style="font-weight:700;font-size:17px">${eur(b.depCur,2)}</div></div></div>
  ${b.allocCur>0.005?`<div class="pctmeter"><i style="width:${Math.min(used,1)*100}%;background:${used>1?'var(--color-danger)':used>.85?'var(--color-warning)':'var(--color-success)'}"></i></div><p class="small muted" style="margin:0 0 14px">${pct(used)} de l'ajout du mois dépensé.</p>`:'<div style="height:10px"></div>'}
  <form id="mvf" class="card" style="box-shadow:none;background:var(--color-bg)">
    <div class="seg" id="mvsens" style="margin-bottom:12px"><button type="button" data-s="Dépense" aria-pressed="true">− Dépense</button><button type="button" data-s="Entrée" aria-pressed="false">+ Entrée d'argent</button></div>
    <div class="two"><div class="field"><label for="mv-nom">Nom</label><input id="mv-nom" placeholder="Ex. Carrefour" autocomplete="off"></div><div class="field"><label for="mv-mt">Montant (€)</label><input id="mv-mt" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0,00"></div></div>
    <div class="field" id="mv-payw"><label for="mv-pay">Qui a payé ?</label><select id="mv-pay"><option value="">Choisir…</option><option value="Jimmy">Jimmy : à lui rembourser par virement</option><option value="Jennifer">Jennifer : à lui rembourser par virement</option><option value="Compte">Payé directement depuis ${esc(b.compte)}</option></select></div>
    <button class="btn" style="width:100%" id="mvok">Ajouter la dépense</button></form>
  ${Object.keys(b.hist).length?`<details style="margin-top:12px"><summary class="small" style="cursor:pointer;font-weight:600">Ajouts par mois (${Object.keys(b.hist).length})</summary><div class="list">${Object.entries(b.hist).sort((x,y)=>y[0].localeCompare(x[0])).map(([k,v])=>`<div class="item" style="cursor:default;padding:6px 0"><div class="sp small">${mLabel(k)}</div><b class="num small">+${eur(v,2)}</b></div>`).join('')}${Math.abs(b.ajust)>0.005?`<div class="item" style="cursor:default;padding:6px 0"><div class="sp small">Corrections</div><b class="num small">${b.ajust>0?'+':'−'}${eur(Math.abs(b.ajust),2)}</b></div>`:''}</div></details>`:''}
  <div class="row" style="margin:12px 0 0;gap:8px;flex-wrap:wrap"><button class="btn ghost" id="fixSolde">Modifier le budget général</button><button class="btn ghost" id="renBud">Renommer</button>${b.line?'<button class="btn ghost" id="planEdit">Montant du mois</button>':''}</div>
  <h3 style="margin:16px 0 2px">Mouvements</h3>
  <div class="list">${b.mv.length ? b.mv.slice(0,40).map(x=>`<div class="item" style="cursor:default"><span class="avatar av-${esc(x.par)}">${esc((x.par||'?')[0])}</span><div class="sp"><div class="t">${esc(x.nom)}</div><div class="m">${new Date(x.le).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric'})} · ${esc(x.par)}${x.payePar&&x.payePar!=='Compte'?' · payé par '+esc(x.payePar)+(x.statut==='aFaire'?' · <span style="color:var(--color-warning)">virement à faire</span>':' · remboursé'):''}</div></div><div class="a num" style="color:${x.sens==='Dépense'?'var(--color-text)':'var(--color-success)'}">${x.sens==='Dépense'?'−':'+'}${eur(x.montant,2)}</div><button class="btn ghost" style="padding:6px 10px" data-mvdel="${x.id}" aria-label="Supprimer ${esc(x.nom)}">✕</button></div>`).join('') : '<p class="muted small">Aucun mouvement pour l\'instant.</p>'}</div>
  <div class="row" style="margin-top:12px"><span class="sp"></span><button class="btn ghost" id="cancel">Fermer</button></div>`, again);
  document.querySelectorAll('#mvsens button').forEach(x=>x.onclick=()=>{ sens=x.dataset.s; document.querySelectorAll('#mvsens button').forEach(y=>y.setAttribute('aria-pressed',y===x)); $('#mvok').textContent = sens==='Dépense'?'Ajouter la dépense':'Ajouter l\'entrée d\'argent'; $('#mv-payw').hidden = sens!=='Dépense'; });
  $('#cancel').onclick = closeSheet;
  const pe = $('#planEdit'); if (pe) pe.onclick = () => { step = b.line.step; view = 'mois'; render(); openEditor(b.line.kind, b.line.id); };
  $('#fixSolde').onclick = () => openFixSolde(bid);
  $('#renBud').onclick = () => openRenameBudget(bid);
  $('#mvf').onsubmit = async e => { e.preventDefault(); const nom = $('#mv-nom').value.trim(), mt = Math.round(Math.abs(+$('#mv-mt').value||0)*100)/100;
    if (!nom) { $('#mv-nom').style.borderColor='var(--color-danger)'; $('#mv-nom').focus(); return; }
    if (!mt) { $('#mv-mt').style.borderColor='var(--color-danger)'; $('#mv-mt').focus(); return; }
    const pay = $('#mv-pay').value; if (sens==='Dépense' && !pay) { $('#mv-pay').style.borderColor='var(--color-danger)'; $('#mv-pay').focus(); toast('Indiquez qui a payé.'); return; }
    const extra = sens==='Dépense' ? (pay==='Compte' ? { payePar:'Compte' } : { payePar:pay, statut:'aFaire' }) : {};
    const p = addMvt(b, nom, sens, mt, extra); openBudget(bid, true); await p;
    if (extra.statut) toast('Ajouté aux virements à faire : ' + eur(mt,2) + ' à ' + pay + '.'); };
  document.querySelectorAll('[data-mvdel]').forEach(x=>x.onclick=async ()=>{ if (!x.classList.contains('sure')) { x.classList.add('sure'); x.textContent='Suppr. ?'; x.style.color='var(--color-danger)'; return; }
    const m = F.mvts.find(y=>y.id===x.dataset.mvdel); F.mvts = F.mvts.filter(y=>y!==m); render(); openBudget(bid, true);
    await deleteDoc(ref('mouvements', m.id));
    await journal({ action:'Suppression', onglet:'Mouvements', ligneId:m.id, ancien:m.nom, texte:'a supprimé le mouvement « ' + m.nom + ' » sur ' + b.nom });
    script('mouvementSuppr', { id:m.id, nomLigne:b.nom, nomMvt:m.nom }); pushSoldes(); });
}
// Corriger le montant d'un budget (démarrage, rattrapage) : enregistre l'écart comme une correction.
function openFixSolde(bid){
  const b = budOf(bid);
  sheet(`<h2 style="margin-bottom:6px">Budget général « ${esc(b.nom)} »</h2><p class="muted small" style="margin:0 0 14px">Indiquez le montant réel disponible aujourd'hui sur le compte pour ce budget. L'écart avec ${eur(b.solde,2)} est enregistré comme une correction, visible dans l'historique et le fichier Excel.</p>
  <form id="fx"><div class="field"><label for="fx-v">Montant officiel (€)</label><div class="row" style="gap:8px"><input id="fx-v" class="sp" type="text" inputmode="decimal" autocomplete="off" value="${b.solde.toFixed(2).replace('.',',')}"><button type="button" class="btn ghost" data-neg="fx-v" aria-label="Changer le signe (positif / négatif)" style="padding:8px 12px;font-size:16px">±</button></div></div><p class="small muted" style="margin:-6px 0 8px">Un budget peut être négatif : touchez ± pour changer le signe.</p><p class="small muted" id="fx-d" style="margin:-4px 0 12px"></p>
  <div class="row"><span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  const live = () => { const d = numIn($('#fx-v').value) - b.solde; $('#fx-d').textContent = Math.abs(d)<0.005 ? 'Pas de changement.' : 'Correction de ' + (d>0?'+':'−') + eur(Math.abs(d),2) + '.'; };
  $('#fx-v').oninput = live; live(); $('#cancel').onclick = () => openBudget(bid);
  $('#fx').onsubmit = async e => { e.preventDefault(); const v = Math.round(numIn($('#fx-v').value)*100)/100, d = Math.round((v - b.solde)*100)/100;
    if (Math.abs(d) < 0.005) return openBudget(bid);
    const p = addMvt(b, 'Correction du montant', d>0?'Entrée':'Dépense', Math.abs(d), { ajustement:true }); openBudget(bid); await p; toast('« ' + b.nom + ' » est maintenant à ' + eur(v,2) + '.'); };
}
// Saisir d'un coup les montants actuels de tous les budgets (démarrage) : une correction par budget modifié.
function openInit(){
  const { vis } = visibleBudgets(), g = {};
  vis.forEach(b => (g[b.compte] = g[b.compte] || []).push(b));
  sheet(`<h2 style="margin-bottom:6px">Montants actuels</h2><p class="muted small" style="margin:0 0 12px">Recopiez ce qu'il y a réellement sur vos comptes pour chaque budget. Pour un montant négatif, touchez ±. Seuls les montants changés sont enregistrés, comme des corrections visibles dans l'historique.</p>
  <form id="ini">${Object.keys(g).sort((a,b)=>a.localeCompare(b,'fr')).map(c=>`<h3 style="margin:14px 0 6px">${esc(c)}</h3>${g[c].sort((a,b)=>a.nom.localeCompare(b.nom,'fr')).map(b=>`<div class="row" style="gap:10px;margin-bottom:8px"><label class="sp small" for="ini-${esc(b.bid)}">${esc(b.nom)}</label><input id="ini-${esc(b.bid)}" data-ini="${esc(b.bid)}" type="text" inputmode="decimal" autocomplete="off" value="${b.solde.toFixed(2).replace('.',',')}" style="width:110px;text-align:right"><button type="button" class="btn ghost" data-neg="ini-${esc(b.bid)}" aria-label="Changer le signe (positif / négatif)" style="padding:8px 12px;font-size:16px">±</button></div>`).join('')}`).join('')}
  <p class="small muted" id="ini-n" style="margin:10px 0"></p>
  <div class="row" style="position:sticky;bottom:0;background:var(--color-surface);padding:8px 0"><span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  const B = budgets(), diff = () => [...document.querySelectorAll('[data-ini]')].map(i=>({ b:B[i.dataset.ini], d: Math.round((numIn(i.value) - B[i.dataset.ini].solde)*100)/100 })).filter(x=>Math.abs(x.d)>=0.01);
  const live = () => { const n = diff().length; $('#ini-n').textContent = n ? n + ' budget' + (n>1?'s':'') + ' modifié' + (n>1?'s':'') + '.' : 'Aucun changement.'; };
  document.querySelectorAll('[data-ini]').forEach(i=>i.oninput = live); live();
  $('#cancel').onclick = closeSheet;
  $('#ini').onsubmit = async e => { e.preventDefault(); const L = diff(); closeSheet(); if (!L.length) return;
    const wb = writeBatch(db), now = Date.now(), out = [];
    L.forEach(({b, d}) => { const x = { id:rid('mvt'), mois:cur, bid:b.bid, ligneId: b.line?.id || b.bid, onglet: b.line?.onglet || 'Budget', ligneNom:b.nom, nom:'Correction du montant', sens: d>0?'Entrée':'Dépense', montant:Math.abs(d), par:F.nom, uid:F.user.uid, le:now, resteApres:+(b.solde+d).toFixed(2), ajustement:true };
      wb.set(ref('mouvements', x.id), x); F.mvts.push(x); out.push(x); });
    wb.set(doc(col('journal')), { le:now, par:F.nom, uid:F.user.uid, mois:cur, action:'Correction', onglet:'Budgets', ligneId:'', champ:'Solde', ancien:'', nouveau:String(L.length), texte:'a saisi les montants actuels de ' + L.length + ' budget' + (L.length>1?'s':'') });
    await wb.commit(); render(); toast(L.length + ' budget' + (L.length>1?'s':'') + ' mis à jour.');
    script('corrections', { mvts:out }); pushSoldes(); };
}

/* ---------- Virements à faire depuis l'appli de la banque ---------- */
const virs = () => F.mvts.filter(x => x.sens==='Dépense' && x.payePar && x.payePar!=='Compte');
const virAFaire = () => virs().filter(x=>x.statut==='aFaire');
function virements(){
  const B = budgets(), pend = virAFaire().sort((a,b)=>a.le-b.le), done = virs().filter(x=>x.statut==='fait').sort((a,b)=>(b.valideLe||0)-(a.valideLe||0)).slice(0,30);
  const tot = {}; pend.forEach(x => tot[x.payePar] = (tot[x.payePar]||0) + x.montant);
  const bud = x => B[x.bid] || { nom:x.ligneNom, compte:'' };
  const item = x => { const b = bud(x), d = new Date(x.le), f = x.statut==='fait';
    return `<div class="item vir ${f?'fait':''}" style="cursor:default"><div class="sp"><div class="t">Transférer <b class="num">${eur(x.montant,2)}</b> du budget <b>${esc(b.nom)}</b>${b.compte?' ('+esc(b.compte)+')':''} à <b>${esc(x.payePar)}</b></div>
      <div class="m">${esc(x.nom)} · saisi par ${esc(x.par)} le ${d.toLocaleDateString('fr-FR',{day:'numeric',month:'short'})}${f?' · fait par '+esc(x.valideePar||'')+' le '+new Date(x.valideLe).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):''}</div></div>
      ${f?`<button class="btn ghost" style="padding:6px 10px" data-virundo="${x.id}" aria-label="Remettre à faire">↺</button>`:`<button class="btn" style="padding:8px 14px" data-vir="${x.id}">Fait ✓</button>`}</div>`; };
  return `<div class="stack"><section class="card hero"><h3>Virements à faire</h3><div class="big num">${eur(pend.reduce((a,x)=>a+x.montant,0),2)}</div>
    <div class="small" style="opacity:.9">${pend.length ? Object.entries(tot).map(([n,v])=>eur(v,2)+' à '+esc(n)).join(' · ') : 'Tout est à jour.'}</div></section>
  <p class="muted small" style="margin:0 4px">Faites le virement dans l'appli de la banque, puis touchez « Fait ✓ » : la ligne se barre et le budget est débité. Une dépense payée par Jimmy ou Jennifer arrive ici automatiquement.</p>
  <section class="card"><h2 style="margin-bottom:4px">À faire (${pend.length})</h2>${pend.length?`<div class="list">${pend.map(item).join('')}</div>`:'<p class="muted small" style="margin:6px 0 0">Aucun virement en attente.</p>'}</section>
  ${done.length?`<section class="card"><h2 style="margin-bottom:4px">Faits</h2><div class="list">${done.map(item).join('')}</div></section>`:''}</div>`;
}
// Valider (ou annuler) un virement : le mouvement est réécrit avec son nouvel état.
async function setVirement(id, fait){
  const x = F.mvts.find(y=>y.id===id); if (!x) return;
  const n = { ...x, id:rid('mvt'), uid:F.user.uid, statut: fait ? 'fait' : 'aFaire', valideePar: fait ? F.nom : '', valideLe: fait ? Date.now() : 0, origine: x.origine || x.id };
  F.mvts = F.mvts.filter(y=>y!==x).concat(n); render();
  const b = budgets()[n.bid], wb = writeBatch(db);
  wb.delete(ref('mouvements', x.id)); wb.set(ref('mouvements', n.id), n);
  wb.set(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:x.mois, action: fait ? 'Virement fait' : 'Virement à refaire', onglet:'Mouvements', ligneId:n.id, champ:'Virement', ancien:'', nouveau:eur(x.montant,2),
    texte: fait ? 'a fait le virement de ' + eur(x.montant,2) + ' du budget ' + (b?.nom||x.ligneNom) + ' à ' + x.payePar : 'a remis à faire le virement de ' + eur(x.montant,2) + ' à ' + x.payePar });
  try { await wb.commit(); } catch(e) { toast('Impossible : ' + e.message); return; }
  if (fait) toast('Virement noté. ' + (b?.nom||'Le budget') + ' : ' + eur(b?.solde||0,2) + '.');
  script('virementFait', { ancienId:x.id, mvt:n, budget:b?.nom||x.ligneNom, fait }); pushSoldes();
}

// Renommer un budget : toutes les lignes de tous les mois, le brouillon et le fichier Excel.
function openRenameBudget(bid){
  const b = budOf(bid), old = b.nom;
  sheet(`<h2 style="margin-bottom:14px">Renommer le budget</h2><form id="rb"><div class="field"><label for="rb-n">Nom</label><input id="rb-n" value="${esc(old)}"></div>
  <p class="muted small" style="margin:-4px 0 12px">Le nouveau nom s'applique partout : Budget, Mon mois (tous les mois) et le fichier Excel.</p>
  <div class="row"><span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  $('#cancel').onclick = () => openBudget(bid);
  $('#rb').onsubmit = async e => { e.preventDefault(); const nv = $('#rb-n').value.trim(); if (!nv || nv===old) return openBudget(bid);
    const clash = Object.values(budgets()).find(x=>x.bid!==bid && slug(x.nom)===slug(nv));
    if (clash) { toast('Un budget « ' + clash.nom + ' » existe déjà.'); return; }
    closeSheet();
    const fix = m => { let ch = false;
      m.epargne.forEach(x=>{ if (bidOf(x,x.enveloppe)===bid) { x.bid = bid; x.enveloppe = nv; ch = true; } });
      m.prelevements.forEach(x=>{ if (x.partie===2 && bidOf(x,x.nom)===bid) { x.bid = bid; x.nom = nv; ch = true; } });
      m.repartition.forEach(x=>{ if (bidOf(x,x.poste)===bid) { x.bid = bid; x.poste = nv; ch = true; } });
      return ch; };
    const wb = writeBatch(db); let n = 0;
    for (const [k, m] of Object.entries(F.months)) { const mm = clone(m); if (fix(mm)) { wb.set(ref('mois', k), mm); F.months[k] = mm; n++; } }
    for (const [k, d] of Object.entries(F.drafts)) { const dd = clone(d); if (fix(dd.data)) { wb.set(ref('brouillons', F.user.uid + '_' + k), dd); F.drafts[k] = dd; } }
    const np = clone(P()); if ((np.enveloppes||[]).includes(old)) { np.enveloppes = np.enveloppes.map(x=>x===old?nv:x); wb.set(doc(db, FOYER), { parametres:np }, { merge:true }); }
    wb.set(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:'', action:'Renommage', onglet:'Budgets', ligneId:bid, champ:'Nom', ancien:old, nouveau:nv, texte:'a renommé le budget « ' + old + ' » en « ' + nv + ' »' });
    await wb.commit(); render(); toast('Renommé' + (n ? ' dans ' + n + ' mois.' : '.'));
    script('renommageBudget', { ancien:old, nouveau:nv }); pushSoldes(); };
}

function renameList(key, i){
  const L = LISTES[key], p = P(), old = i>=0 ? p[key][i] : '';
  const isC = key==='comptes', budC = isC && (i>=0 ? (Array.isArray(p.comptesBudget) ? p.comptesBudget.includes(old) : true) : false);
  sheet(`<h2 style="margin-bottom:14px">${i>=0?(isC?'Compte bancaire':'Renommer'):'Ajouter'}</h2><form id="rf"><div class="field"><label for="r-n">${esc(L.t)}</label><input id="r-n" value="${esc(old)}"></div>
  ${isC?`<div class="field"><label for="r-b">Compte dédié aux budgets</label><select id="r-b"><option value="1" ${budC?'selected':''}>Oui : affiché dans l'onglet Budget</option><option value="0" ${budC?'':'selected'}>Non</option></select></div>`:''}
  ${i>=0&&L.champs.length?'<p class="muted small" style="margin:-4px 0 12px">Toutes les lignes qui utilisent « '+esc(old)+' » seront mises à jour, sur tous les mois, et dans le fichier Excel.</p>':''}
  <div class="row"><span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  $('#cancel').onclick = closeSheet;
  $('#rf').onsubmit = async e => { e.preventDefault(); const nv = $('#r-n').value.trim(); if (!nv) return closeSheet();
    const wantB = isC && $('#r-b').value === '1', flagChange = isC && wantB !== budC;
    if (nv===old && !flagChange) return closeSheet();
    if (nv!==old && (p[key]||[]).includes(nv)) { toast('« ' + nv + ' » existe déjà dans la liste.'); return; }
    closeSheet();
    const np = clone(p); np[key] = np[key] || [];
    if (isC) { let cb = Array.isArray(np.comptesBudget) ? np.comptesBudget : (flagChange ? [...np.comptes] : null);
      if (cb) { cb = cb.filter(c=>c!==old && c!==nv); if (wantB) cb.push(nv); np.comptesBudget = cb; } }
    const b = writeBatch(db);
    if (nv===old) { b.set(doc(db, FOYER), { parametres:np }, { merge:true }); await b.commit(); toast(wantB ? '« ' + nv + ' » est un compte budget.' : '« ' + nv + ' » n\'est plus affiché dans Budget.'); pushSoldes(); return; }
    if (i<0) { np[key].push(nv); b.set(doc(db, FOYER), { parametres:np }, { merge:true });
      b.set(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:'', action:'Ajout liste', onglet:'Paramètres', ligneId:'', champ:key, ancien:'', nouveau:nv, liste:key, texte:'a ajouté « ' + nv + ' » dans ' + L.t.toLowerCase() });
      await b.commit(); script('ajoutListe', { liste:key, valeur:nv }); return; }
    np[key][i] = nv; b.set(doc(db, FOYER), { parametres:np }, { merge:true });
    let n = 0;
    for (const [k, m] of Object.entries(F.months)) { let changed = false; const mm = clone(m);
      for (const [t, f] of L.champs) mm[t].forEach(x=>{ if (x[f]===old) { x[f]=nv; changed = true; } });
      if (changed) { b.set(ref('mois', k), mm); n++; } }
    for (const [k, d] of Object.entries(F.drafts)) { let changed = false; const dd = clone(d);
      for (const [t, f] of L.champs) dd.data[t].forEach(x=>{ if (x[f]===old) { x[f]=nv; changed = true; } });
      if (changed) { b.set(ref('brouillons', F.user.uid + '_' + k), dd); F.drafts[k] = dd; } }
    b.set(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:'', action:'Renommage', onglet:'Paramètres', ligneId:'', champ:key, ancien:old, nouveau:nv, liste:key, texte:'a renommé « ' + old + ' » en « ' + nv + ' »' });
    await b.commit(); toast('Renommé' + (n?' dans ' + n + ' mois.':'.'));
    script('renommage', { liste:key, ancien:old, nouveau:nv, position:i }); };
}

function monthPicker(){
  let y = +cur.split('-')[0];
  const draw = () => { $('#mp').innerHTML = `<div class="row"><button class="btn ghost" id="py" aria-label="Année précédente">‹</button><div class="sp" style="text-align:center;font-family:var(--font-display);font-weight:700;font-size:20px">${y}</div><button class="btn ghost" id="ny" aria-label="Année suivante">›</button></div>
    <div class="mgrid">${MOIS.map((m,i)=>{ const k = y+'-'+String(i+1).padStart(2,'0'); return `<button data-k="${k}" class="${monthData(k)?'has':''} ${k===cur?'cur':''}">${MCOURT[i]}</button>`; }).join('')}</div>
    <p class="muted small" style="margin:12px 0 0">Un point vert indique un mois déjà budgété.</p>`;
    $('#py').onclick=()=>{y--;draw();}; $('#ny').onclick=()=>{y++;draw();};
    document.querySelectorAll('#mp [data-k]').forEach(b=>b.onclick=()=>{cur=b.dataset.k;closeSheet();render();}); };
  sheet(`<h2 style="margin-bottom:14px">Choisir le mois</h2><div id="mp"></div>`); draw();
}

/* ---------- Notifications ---------- */
let swReg = null;
async function enableNotifications(){
  try {
    if (!(await isSupported())) { toast('Les notifications ne sont pas disponibles sur ce navigateur.'); return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications refusées. Vous pouvez les autoriser dans les réglages de Chrome.'); render(); return; }
    swReg = swReg || await navigator.serviceWorker.register('firebase-messaging-sw.js');
    const token = await getToken(getMessaging(app), { vapidKey: CFG.vapidKey, serviceWorkerRegistration: swReg });
    await setDoc(ref('membres', F.user.uid), { nom:F.nom, email:F.user.email, majLe:Date.now() }, { merge:true });
    const r = await script('enregistrerTelephone', { token });
    toast(r.ok || r.skipped ? 'Notifications activées sur ce téléphone.' : 'Téléphone non enregistré : ' + (r.error||'erreur'));
    render();
  } catch (e) { toast('Activation impossible : ' + e.message); }
}

/* ---------- Connexion et écoute en temps réel ---------- */
let unsubs = [];
function loginScreen(msg){
  $('#main').hidden = true; const l = $('#login'); l.hidden = false;
  l.innerHTML = `<div class="login"><div><svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true"><rect width="72" height="72" rx="20" fill="var(--color-primary)"/><rect x="17" y="34" width="9" height="22" rx="4.5" fill="var(--color-logo)"/><rect x="31" y="26" width="9" height="30" rx="4.5" fill="var(--color-logo)"/><rect x="45" y="16" width="9" height="40" rx="4.5" fill="var(--color-logo-accent)"/></svg></div>
  <h1>Budget Marquet</h1><p class="muted">Le budget de Jimmy et Jennifer, synchronisé sur vos deux téléphones.</p>
  <div><button class="btn" id="gLogin"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Se connecter avec Google</button></div>
  <p class="small muted">Seuls les comptes Google de Jimmy et Jennifer ont accès aux données.</p>${msg?`<div class="note" style="color:var(--color-danger)">${esc(msg)}</div>`:''}</div>`;
  $('#gLogin').onclick = async () => { const pr = new GoogleAuthProvider(); pr.setCustomParameters({ prompt:'select_account' });
    try { await signInWithPopup(auth, pr); } catch (e) { if (/popup/.test(e.code||'')) await signInWithRedirect(auth, pr); else loginScreen('Connexion impossible : ' + e.message); } };
}
function whoScreen(){
  const l = $('#login'); l.hidden = false; $('#main').hidden = true;
  l.innerHTML = `<div class="login"><h1>Qui êtes-vous ?</h1><p class="muted">Connecté avec ${esc(F.user.email)}. Ce choix sert à signer vos modifications et à prévenir l'autre.</p>
  <div class="stack"><button class="btn" data-who="Jimmy">Je suis Jimmy</button><button class="btn" data-who="Jennifer" style="background:var(--color-envie)">Je suis Jennifer</button></div></div>`;
  l.querySelectorAll('[data-who]').forEach(b=>b.onclick = async () => { F.nom = b.dataset.who; await setDoc(ref('membres', F.user.uid), { nom:F.nom, email:F.user.email, majLe:Date.now() }, { merge:true }); start(); });
}
let loginMsg = '';
function denied(){ unsubs.forEach(u=>u()); unsubs = []; loginMsg = 'Le compte ' + F.user.email + ' n\'est pas autorisé. Connectez-vous avec le compte Google de Jimmy ou de Jennifer.'; signOut(auth); }
/* Point de départ : les mois et mouvements d'avant parametres.moisDepart sont gardés dans Firestore (archive)
   mais ne sont jamais chargés dans F : ils ne comptent dans aucun calcul. Retirer le point de départ les fait revenir. */
const RAW = { months:{}, drafts:{}, mvts:[] };
const depart = () => P().moisDepart || '';
function applyDepart(){
  const d = depart(), keep = k => !d || k >= d, pick = o => Object.fromEntries(Object.entries(o).filter(([k]) => keep(k)));
  F.months = pick(RAW.months); F.drafts = pick(RAW.drafts); F.mvts = RAW.mvts.filter(x => keep(x.mois||''));
}
function start(){
  $('#login').hidden = true; $('#main').hidden = false; render();
  const err = e => { if (e.code === 'permission-denied') denied(); else console.warn(e); };
  unsubs.push(onSnapshot(doc(db, FOYER), s => { F.foyerOk = s.exists(); if (s.exists()) F.params = s.data().parametres; applyDepart(); render(); }, err));
  unsubs.push(onSnapshot(col('mois'), s => { RAW.months = {}; s.forEach(d => RAW.months[d.id] = d.data()); applyDepart(); render(); }, err));
  unsubs.push(onSnapshot(query(col('brouillons'), where('uid','==',F.user.uid)), s => { const nd = {}; s.forEach(d => { const x = d.data(); nd[x.mois] = x; }); RAW.drafts = nd; applyDepart(); render(); }, err));
  unsubs.push(onSnapshot(col('mouvements'), s => { RAW.mvts = []; s.forEach(d => RAW.mvts.push(d.data())); applyDepart(); render(); }, err));
  unsubs.push(onSnapshot(query(col('journal'), orderBy('le','desc'), limit(100)), s => { F.journal = []; s.forEach(d => F.journal.push(d.data())); render(); }, err));
  isSupported().then(ok => { if (ok && Notification.permission === 'granted') onMessage(getMessaging(app), m => toast((m.notification?.title||'') + ' · ' + (m.notification?.body||''))); });
}
onAuthStateChanged(auth, async u => {
  unsubs.forEach(x=>x()); unsubs = []; F.user = u; F.nom = null; F.foyerOk = null;
  if (!u) { const m = loginMsg; loginMsg = ''; return loginScreen(m); }
  try {
    const me = await getDoc(ref('membres', u.uid));
    if (me.exists() && me.data().nom) { F.nom = me.data().nom; start(); } else whoScreen();
  } catch (e) { if (e.code === 'permission-denied') denied(); else loginScreen('Erreur : ' + e.message); }
});
getRedirectResult(auth).catch(e => loginScreen('Connexion impossible : ' + e.message));

/* ---------- Commandes globales ---------- */
$('#prevM').onclick = () => { cur = shiftKey(cur,-1); render(); };
$('#nextM').onclick = () => { cur = shiftKey(cur,1); render(); };
$('#mLabel').onclick = monthPicker;
document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{ view=t.dataset.v; render(); window.scrollTo({top:0}); });
document.addEventListener('keydown', e => { if (e.key==='Escape') closeSheet(); });
addEventListener('online', () => { F.online = true; render(); });
addEventListener('offline', () => { F.online = false; render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('firebase-messaging-sw.js').then(r => swReg = r).catch(()=>{});
