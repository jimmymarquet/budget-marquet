// Budget Marquet : appli partagée Jimmy & Jennifer (Firebase Spark + Apps Script du Google Sheet)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, onSnapshot, setDoc, deleteDoc, writeBatch, query, where, orderBy, limit, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getMessaging, getToken, onMessage, isSupported } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js';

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
const TCOL = ['var(--besoin)','var(--envie)','var(--epargne)'];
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
const mens = p => (+p.montant||0) / (FREQ[p.frequence]||1);

/* ---------- État ---------- */
const F = { user:null, nom:null, params:null, foyerOk:null, months:{}, drafts:{}, mvts:[], journal:[], online:navigator.onLine };
let cur = nowKey(), view = 'bilan', step = 0, budgetMode = 'compte', budgetQ = '';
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
function calc(k){
  const m = monthData(k); if (!m) return null;
  const R = m.revenus.reduce((a,r)=>a+(+r.montant||0),0);
  const envAmt = e => (+e.montant||0) + (+e.pct||0)*R;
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
  const credits = {}; m.revenus.forEach(r=>{ if (r.compte) credits[r.compte] = (credits[r.compte]||0) + (+r.montant||0); });
  return { m, R, E, sec, C, reste, pctTot, repAmt, envAmt, RP, byType, byCompte, credits, annuelAnticipe: sec[2]*12, nonReparti: Math.max(reste,0)-RP };
}
function allLines(c){
  const out = [], parts = P().parties;
  c.m.epargne.forEach(e=>out.push({kind:'env', onglet:'Épargne', step:1, id:e.id, nom:e.enveloppe, compte:e.compte||'Sans compte', type:e.type, sec:'Épargne & enveloppes', v:c.envAmt(e)}));
  c.m.prelevements.forEach(p=>out.push({kind:'prel', onglet:'Prélèvements', step:2+p.partie, id:p.id, nom:p.nom, compte:p.compte||'Sans compte', type:p.type, sec:parts[p.partie], prelev:p.typePrel, v:mens(p)}));
  c.m.repartition.forEach(r=>out.push({kind:'rep', onglet:'Répartition', step:5, id:r.id, nom:r.poste, compte:r.compte||'Sans compte', type:r.type, sec:'Répartition du reste', v:c.repAmt(r)}));
  return out;
}
const mvtsOf = id => F.mvts.filter(x=>x.ligneId===id && x.mois===cur).sort((a,b)=>a.le-b.le);
const spentOf = id => mvtsOf(id).reduce((a,x)=>a + (x.sens==='Dépense' ? x.montant : -x.montant), 0);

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
async function sendDraft(){
  const k = cur, d = F.drafts[k], old = F.months[k];
  const envoi = { version:(old?.envoi?.version||0)+1, par:F.nom, le:Date.now(), nbModifs:d.changes.length, commentaire:'' };
  const data = { ...d.data, envoi };
  const b = writeBatch(db);
  b.set(ref('mois', k), data);
  b.delete(ref('brouillons', F.user.uid + '_' + k));
  d.changes.slice(0,450).forEach(ch => b.set(doc(col('journal')), { ...ch, mois:k }));
  b.set(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:k, action:'Envoi', onglet:'', ligneId:'', champ:'Version', ancien:String(envoi.version-1), nouveau:String(envoi.version), texte:'a envoyé le budget de ' + mLabel(k) + ' (' + d.changes.length + ' modification' + (d.changes.length>1?'s':'') + ')' });
  await b.commit();
  delete F.drafts[k]; F.months[k] = data; render();
  toast('Budget envoyé. ' + other() + ' va recevoir une notification.');
  const r = await script('envoi', { mois:k, data, changes:d.changes });
  if (r && r.ok === false && !r.skipped) toast('Envoyé, mais le fichier Excel n\'a pas pu être mis à jour : ' + (r.error||'erreur'));
}

/* ---------- Journal immédiat (mouvements, listes) ---------- */
async function journal(entry){ await setDoc(doc(col('journal')), { le:Date.now(), par:F.nom, uid:F.user.uid, mois:cur, onglet:'', ligneId:'', champ:'', ancien:'', nouveau:'', ...entry }); }

/* ---------- Toast ---------- */
let toastT;
function toast(t){ let el = document.querySelector('.toast'); if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role','status'); document.body.appendChild(el); } el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(()=>el.hidden=true, 3000); }

/* ---------- Rendu principal ---------- */
function render(){
  if (!F.user || !F.nom) return;
  $('#mLabel').textContent = mLabel(cur);
  $('#whoBtn').innerHTML = `<span class="avatar av-${F.nom}">${F.nom[0]}</span>${F.nom}`;
  const s = $('#sync'); s.hidden = false; s.textContent = F.online ? 'Synchronisé' : 'Hors ligne'; s.classList.toggle('off', !F.online);
  document.querySelectorAll('.tab').forEach(t=>t.setAttribute('aria-current', t.dataset.v===view ? 'page' : 'false'));
  const v = $('#view');
  if (F.foyerOk === false) { v.innerHTML = importScreen(); bindImport(); return; }
  if (F.foyerOk === null) { v.innerHTML = '<div class="card empty"><p class="muted">Chargement du budget…</p></div>'; return; }
  if (view !== 'reglages' && !monthData(cur)) { v.innerHTML = emptyMonthView(); bindEmpty(); return; }
  v.innerHTML = (view!=='reglages' && view!=='conseils' ? draftBanner() : '') +
    (view==='bilan' ? bilan() : view==='mois' ? mois() : view==='comptes' ? budget() : view==='conseils' ? conseils() : reglages());
  bindView();
  if (view==='mois') document.querySelector('.step[aria-current="step"]')?.scrollIntoView({inline:'center',block:'nearest'});
}

function draftBanner(){
  const d = F.drafts[cur];
  if (!d) { const v = F.months[cur]?.envoi; return v && view==='mois' ? `<div class="note" style="margin-bottom:12px">Budget envoyé par <b>${esc(v.par)}</b> le ${new Date(v.le).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})} à ${new Date(v.le).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})} (version ${v.version}). Toute modification repasse en brouillon.</div>` : ''; }
  const n = d.changes.length;
  return `<div class="draft"><div class="sp"><b>Brouillon</b> · ${n} modification${n>1?'s':''} non envoyée${n>1?'s':''}<div class="small" style="opacity:.8">${other()} ne les voit pas encore.</div></div><button class="btn" data-send>Envoyer</button></div>`;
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
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Répartition besoins, envies, épargne"><circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="${stroke}"/>${segs}</svg>`;
}
function trend(){
  const keys = []; for (let i=5;i>=0;i--) keys.push(shiftKey(cur,-i));
  const data = keys.map(k => { const c = calc(k); return c ? {k, R:c.R, D:c.byType[0]+c.byType[1], E:c.byType[2]} : {k}; });
  const vals = data.flatMap(d=>[d.R,d.D,d.E].filter(x=>x!=null));
  if (vals.length < 3) return '<p class="muted small">Pas encore assez de mois pour afficher une tendance.</p>';
  const W=320,H=150,pl=8,pr=8,pt=12,pb=24, max = Math.ceil(Math.max(...vals)/1000)*1000 || 1000;
  const x = i => pl + i*(W-pl-pr)/5, y = v => pt + (1-v/max)*(H-pt-pb);
  const line = (key,colr) => { const pts = data.map((d,i)=>d[key]!=null?[x(i),y(d[key])]:null).filter(Boolean); if(!pts.length) return ''; const last = pts[pts.length-1];
    return `<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${colr}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="4" fill="${colr}"/>`; };
  const grid = [0,.5,1].map(f=>`<line x1="${pl}" x2="${W-pr}" y1="${y(max*f)}" y2="${y(max*f)}" stroke="var(--line)"/><text x="${W-pr}" y="${y(max*f)-4}" text-anchor="end" font-size="10" fill="var(--muted)">${(max*f/1000).toLocaleString('fr-FR')} k€</text>`).join('');
  const labels = data.map((d,i)=>`<text x="${x(i)}" y="${H-6}" text-anchor="${i===0?'start':i===5?'end':'middle'}" font-size="10.5" fill="var(--muted)" font-weight="${d.k===cur?700:400}">${MCOURT[+d.k.split('-')[1]-1]}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Évolution sur 6 mois">${grid}${line('R','var(--accent)')}${line('D','var(--envie)')}${line('E','var(--epargne)')}${labels}</svg>
  <div class="row small muted" style="gap:14px;flex-wrap:wrap"><span class="row" style="gap:6px"><span class="dot" style="background:var(--accent)"></span>Revenus</span><span class="row" style="gap:6px"><span class="dot" style="background:var(--envie)"></span>Dépenses (besoins + envies)</span><span class="row" style="gap:6px"><span class="dot" style="background:var(--epargne)"></span>Épargne</span></div>`;
}
const logItem = l => { const d = new Date(l.le); return `<div class="item"><span class="avatar av-${esc(l.par)}">${esc((l.par||'?')[0])}</span><div class="sp"><div style="font-size:14px"><b>${esc(l.par)}</b> ${esc(l.texte || (l.action + ' ' + (l.nouveau||'')))}</div><div class="m">${d.toLocaleDateString('fr-FR',{day:'numeric',month:'short'})} à ${d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}${l.mois?' · '+mLabel(l.mois):''}</div></div></div>`; };
function bilan(){
  const c = calc(cur), R = c.R || 1, parts = P().parties, obj = P().objectifs || {};
  const flow = [
    {n:'Épargne & enveloppes', v:c.E, col:'#9FE3C9'}, {n:parts[0], v:c.sec[0], col:'#FFFFFF'}, {n:parts[1], v:c.sec[1], col:'#FFD3B8'},
    {n:parts[2], v:c.sec[2], col:'#B9CFFF'}, {n:'Répartition du reste', v:c.RP, col:'#F7E27A'} ];
  const tauxEp = c.byType[2]/R, cibleEp = obj.epargne ?? .2, plafFix = obj.chargesFixes ?? .45;
  const pctChip = Math.abs(c.pctTot-1) < .0005 ? `<span class="chip c-ok">100 % réparti</span>` : c.pctTot > 1 ? `<span class="chip c-bad">${pct(c.pctTot)} : dépasse 100 %</span>` : `<span class="chip c-warn">${pct(c.pctTot)} réparti</span>`;
  const target = [obj.besoins ?? .5, obj.envies ?? .3, cibleEp];
  const tb = [0,1,2].map(t => { const v = c.byType[t]/R, d = v-target[t], good = t===2 ? d >= -0.02 : d <= 0.02;
    return `<div><div class="row small"><span class="dot" style="background:${TCOL[t]}"></span><b>${esc(typeName(t))}</b><span class="sp"></span><span class="num"><b>${pct(v)}</b> <span class="muted">· cible ${pct(target[t])}</span></span></div>
      <div class="bar"><i style="width:${Math.min(v,1)*100}%;background:${TCOL[t]}"></i><u style="left:${target[t]*100}%"></u></div>
      <div class="small ${good?'muted':''}" style="margin-top:3px;${good?'':'color:var(--warn)'}">${eur(c.byType[t])} ${good?'':'· '+(d>0?'+':'')+pct(d)+' vs cible'}</div></div>`; }).join('');
  const top = allLines(c).filter(l=>l.kind!=='env').sort((a,b)=>b.v-a.v).slice(0,5);
  const prev = calc(shiftKey(cur,-1)), dRev = prev ? c.R - prev.R : null;
  const recent = F.journal.slice(0,4);
  return `<div class="stack">
  <section class="card hero"><h3>Revenus de ${mLabel(cur)}</h3><div class="big num">${eur(c.R)}</div>
    ${dRev!=null?`<div class="small" style="opacity:.85">${dRev>=0?'+':''}${eur(dRev)} par rapport au mois précédent</div>`:''}
    <div class="flow">${flow.map(f=>`<i style="width:${f.v/R*100}%;background:${f.col}" title="${esc(f.n)}"></i>`).join('')}</div>
    <div class="legend num">${flow.map(f=>`<div><span class="dot" style="background:${f.col}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.n)}</span><b>${eur(f.v)}</b></div>`).join('')}</div></section>
  <div class="kpis">
    <div class="card kpi"><h3>Taux d'épargne</h3><div class="v num">${pct(tauxEp,1)}</div><div class="s num">${eur(c.byType[2])} mis de côté</div><span class="chip ${tauxEp>=cibleEp?'c-ok':tauxEp>=cibleEp/2?'c-warn':'c-bad'}">${tauxEp>=cibleEp?'Objectif atteint':'Objectif : '+pct(cibleEp)}</span></div>
    <div class="card kpi"><h3>Reste à répartir</h3><div class="v num" style="${c.reste<0?'color:var(--bad)':''}">${eur(c.reste)}</div><div class="s num">${pct(c.reste/R,1)} des revenus</div>${c.reste<0?'<span class="chip c-bad">Budget dépassé</span>':pctChip}</div>
    <div class="card kpi"><h3>Poids des charges fixes</h3><div class="v num">${pct(c.sec[1]/R)}</div><div class="s num">${eur(c.sec[1])} par mois</div><span class="chip ${c.sec[1]/R<=plafFix?'c-ok':'c-warn'}">${c.sec[1]/R<=plafFix?'Sous le plafond de '+pct(plafFix):'Au-dessus de '+pct(plafFix)}</span></div>
    <div class="card kpi"><h3>Provisions annuelles</h3><div class="v num">${eur(c.annuelAnticipe)}</div><div class="s num">soit ${eur(c.sec[2])} à mettre de côté / mois</div></div>
  </div>
  <section class="card"><div class="row" style="margin-bottom:12px"><h2 class="sp">Besoins, envies, épargne</h2><span class="small muted">règle ${Math.round(target[0]*100)}/${Math.round(target[1]*100)}/${Math.round(target[2]*100)}</span></div>
    <div class="split">${donut([0,1,2].map(t=>({v:c.byType[t],c:TCOL[t]})))}<div class="bars">${tb}</div></div></section>
  <section class="card"><h2 style="margin-bottom:8px">Évolution sur 6 mois</h2>${trend()}</section>
  <section class="card"><h2 style="margin-bottom:4px">Les 5 plus gros postes</h2><div class="list">${top.map(i=>`<div class="item"><span class="tag t-${i.type}"></span><div class="sp"><div class="t">${esc(i.nom)}</div><div class="m">${esc(i.sec)}</div></div><div class="a num">${eur(i.v,2)}<small>${pct(i.v/R,1)}</small></div></div>`).join('')}</div></section>
  <section class="card log"><h2 style="margin-bottom:4px">Dernières modifications</h2>${recent.length?`<div class="list">${recent.map(logItem).join('')}</div>`:'<p class="muted small" style="margin:6px 0 0">Aucune modification pour l\'instant.</p>'}</section>
  </div>`;
}

/* ---------- Mon mois ---------- */
const STEPS = () => { const p = P().parties; return [{id:'rev',n:'Revenus'},{id:'env',n:'Épargne & enveloppes'},{id:0,n:p[0]},{id:1,n:p[1]},{id:2,n:p[2]},{id:'rep',n:'Répartition du reste'}]; };
const head = (t, v, hint) => `<div class="sechead"><div class="sp"><h2>${esc(t)}</h2></div><div class="total num">${eur(v,2)}</div></div><p class="muted small" style="margin:0 0 4px">${esc(hint)}</p>`;
function mois(){
  const c = calc(cur), st = STEPS(), cs = st[step]; let body = '';
  if (cs.id === 'rev') body = head('Revenus du mois', c.R, 'Salaires, loyer perçu, CAF…') + `<div class="list">${c.m.revenus.map(r=>`<button class="item" data-edit="rev" data-id="${r.id}"><div class="sp"><div class="t">${esc(r.source)}</div><div class="m">${esc(r.groupe||'')}${r.compte?' · crédité sur '+esc(r.compte):''}</div></div><div class="a num">${eur(r.montant,2)}<small>${pct(r.montant/(c.R||1),1)}</small></div></button>`).join('')}</div><button class="add" data-add="rev">+ Ajouter un revenu</button>`;
  else if (cs.id === 'env') body = head(cs.n, c.E, 'L\'argent placé en premier : épargne, enfants, projets. En € et/ou en % des revenus.') + `<div class="list">${c.m.epargne.map(e=>`<button class="item" data-edit="env" data-id="${e.id}"><span class="tag t-${e.type}"></span><div class="sp"><div class="t">${esc(e.enveloppe)}</div><div class="m">${esc(e.compte)}${+e.pct?' · '+pct(e.pct,1)+' des revenus':''}</div></div><div class="a num">${eur(c.envAmt(e),2)}</div></button>`).join('')}</div><button class="add" data-add="env">+ Ajouter une enveloppe</button>`;
  else if (cs.id === 'rep') { const over = c.pctTot > 1.0005;
    body = head(cs.n, c.RP, `Ce qui reste après tout le reste (${eur(c.reste,2)}), partagé en pourcentages. Maximum 100 %.`) +
      `<div class="pctmeter"><i style="width:${Math.min(c.pctTot,1)*100}%;background:${over?'var(--bad)':Math.abs(c.pctTot-1)<.0005?'var(--ok)':'var(--warn)'}"></i></div>
       <div class="row small"><b class="num" style="${over?'color:var(--bad)':''}">${pct(c.pctTot,1)} réparti</b><span class="sp"></span><span class="muted num">${over?'Retirez '+pct(c.pctTot-1,1)+' pour revenir à 100 %':'Reste '+pct(1-c.pctTot,1)+' à attribuer'}</span></div>
      <div class="list" style="margin-top:6px">${c.m.repartition.map(r=>`<button class="item" data-edit="rep" data-id="${r.id}"><span class="tag t-${r.type}"></span><div class="sp"><div class="t">${esc(r.poste)}</div><div class="m">${esc(r.compte)} · ${pct(r.pct,1)}</div></div><div class="a num">${eur(c.repAmt(r),2)}</div></button>`).join('')}</div><button class="add" data-add="rep">+ Ajouter une part</button>`; }
  else { const L = c.m.prelevements.filter(p=>p.partie===cs.id);
    const hint = ['Courses, essence, abonnements perso… ce qui part chaque mois.','Prêts, assurances, énergie, téléphone…','Dépenses annuelles lissées : taxe foncière, entretien, Noël…'][cs.id];
    body = head(cs.n, c.sec[cs.id], hint) + `<div class="list">${L.map(l=>`<button class="item" data-edit="prel" data-id="${l.id}"><span class="tag t-${l.type}"></span><div class="sp"><div class="t">${esc(l.nom)}</div><div class="m">${esc(l.compte)} · ${esc(l.typePrel)}</div></div><div class="a num">${eur(mens(l),2)}<small>${l.frequence!=='Mensuel'?eur(l.montant)+' / '+esc(l.frequence.toLowerCase()):'par mois'}</small></div></button>`).join('')}</div><button class="add" data-add="prel">+ Ajouter un prélèvement</button>`; }
  return `<nav class="steps" aria-label="Étapes">${st.map((x,i)=>`<button class="step" data-step="${i}" aria-current="${i===step?'step':'false'}"><b>${i+1}</b>${esc(x.n)}</button>`).join('')}</nav>
  <section class="card">${body}</section>
  <div class="navsteps"><button class="btn ghost" data-go="-1" ${step===0?'disabled':''}>Précédent</button><span class="sp"></span>${step===st.length-1 ? (F.drafts[cur]?'<button class="btn" data-send>Envoyer le budget</button>':'<button class="btn" disabled>Budget à jour</button>') : '<button class="btn" data-go="1">Étape suivante</button>'}</div>
  <div class="restebar"><div class="sp"><div class="small" style="opacity:.75">Reste après dépenses et épargne</div><div class="total num" style="${c.reste<0?'color:var(--bad)':''}">${eur(c.reste,2)}</div></div><div class="small num" style="text-align:right;opacity:.85">${pct(c.reste/(c.R||1),1)}<br>des revenus</div></div>`;
}

/* ---------- Budget (par compte, nom, type) ---------- */
const bItem = (l, sub) => { const sp = spentOf(l.id), has = mvtsOf(l.id).length; return `<button class="item" data-bdetail="${l.id}"><span class="tag t-${l.type}"></span><div class="sp"><div class="t">${esc(l.nom)}</div><div class="m">${esc(sub)}</div></div><div class="a num">${eur(l.v,2)}${has?`<small style="color:${l.v-sp<0?'var(--bad)':'var(--ok)'}">reste ${eur(l.v-sp,2)}</small>`:''}</div></button>`; };
function budget(){
  const c = calc(cur), all = allLines(c), R = c.R || 1, tot = all.reduce((a,l)=>a+l.v,0);
  const ms = F.mvts.filter(x=>x.mois===cur), sp = ms.reduce((a,x)=>a+(x.sens==='Dépense'?x.montant:-x.montant),0);
  const seg = `<div class="seg" role="group" aria-label="Regrouper">${[['compte','Par compte'],['nom','Par nom'],['type','Par type']].map(([k,n])=>`<button type="button" data-bm="${k}" aria-pressed="${budgetMode===k}">${n}</button>`).join('')}</div>`;
  const groups = (keyFn, subFn, order, labelFn = k=>k) => { const g = {}; all.forEach(l=>{ const k = keyFn(l); (g[k] = g[k]||[]).push(l); });
    const keys = order ? order.filter(k=>g[k]) : Object.keys(g).sort((a,b)=>g[b].reduce((x,l)=>x+l.v,0)-g[a].reduce((x,l)=>x+l.v,0));
    return keys.map((k,i)=>{ const L = g[k].filter(l=>l.v>0.005 || budgetMode!=='compte').sort((a,b)=>b.v-a.v), t = g[k].reduce((x,l)=>x+l.v,0);
      const vir = budgetMode==='compte' && c.credits[k] ? `<div class="m">dont ${eur(c.credits[k],2)} déjà crédités : virement ${eur(t-c.credits[k],2)}</div>` : '';
      return `<details class="card grp" ${i===0?'open':''}><summary><div class="sp"><div class="t" style="font-weight:700">${esc(labelFn(k))}</div><div class="m">${L.length} ligne${L.length>1?'s':''} · ${pct(t/R,1)} des revenus</div>${vir}</div><b class="total num" style="font-size:18px">${eur(t,2)}</b></summary><div class="list">${L.map(l=>bItem(l, subFn(l))).join('')}</div></details>`; }).join(''); };
  let body;
  if (budgetMode==='compte') body = `<p class="muted small" style="margin:0 4px">Le total de chaque compte est le virement à faire en début de mois. Touchez un compte pour voir le détail.</p>` + groups(l=>l.compte, l=>l.sec + (l.prelev?' · '+l.prelev:''));
  else if (budgetMode==='type') body = groups(l=>String(l.type), l=>l.compte + ' · ' + l.sec, ['0','1','2'], k=>typeName(+k));
  else { const q = budgetQ.toLowerCase(), L = all.filter(l=>!q || (l.nom+' '+l.compte+' '+l.sec).toLowerCase().includes(q)).sort((a,b)=>a.nom.localeCompare(b.nom,'fr'));
    body = `<section class="card"><div class="field" style="margin-bottom:4px"><label for="bq">Rechercher</label><input id="bq" type="search" placeholder="Nom, compte ou rubrique" value="${esc(budgetQ)}"></div><div class="list">${L.map(l=>bItem(l, l.compte+' · '+l.sec)).join('') || '<p class="muted small">Aucune ligne ne correspond.</p>'}</div></section>`; }
  return `<div class="stack"><section class="card"><div class="sechead"><div class="sp"><h2>Budget de ${mLabel(cur)}</h2></div><div class="total num">${eur(tot,2)}</div></div>
  <p class="muted small" style="margin:0 0 12px">${all.length} lignes. Touchez une ligne pour ajouter une dépense ou une entrée d'argent.</p>
  ${ms.length?`<div class="row small" style="margin:-4px 0 6px"><span class="sp">Dépensé ce mois (${ms.length} mouvement${ms.length>1?'s':''})</span><b class="num">${eur(sp,2)} sur ${eur(tot,0)}</b></div><div class="pctmeter" style="margin:0 0 12px"><i style="width:${Math.min(sp/(tot||1),1)*100}%;background:var(--accent)"></i></div>`:''}
  ${seg}</section>${body}
  ${c.nonReparti>0.5?`<div class="note">${eur(c.nonReparti,2)} ne sont attribués à aucun compte : la répartition du reste n'atteint pas 100 %.</div>`:''}</div>`;
}

/* ---------- Conseils d'économies ---------- */
function conseils(){
  const c = calc(cur), m = c.m, R = c.R || 1, parts = P().parties;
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
  const total = Object.values(best).reduce((a,b)=>a+b,0), tauxNow = c.byType[2]/R, tauxNew = (c.byType[2]+total)/R, envShare = c.byType[1]/R;
  const order = {fort:0,moyen:1,info:2}; tips.sort((a,b)=>order[a.lvl]-order[b.lvl] || Object.values(b.g).reduce((x,y)=>x+y,0)-Object.values(a.g).reduce((x,y)=>x+y,0));
  const chip = {fort:'<span class="chip c-bad">Priorité</span>', moyen:'<span class="chip c-warn">À étudier</span>', info:'<span class="chip c-ok">Bon réflexe</span>'};
  return `<div class="stack"><section class="card hero"><h3>Économies possibles en ${mLabel(cur)}</h3><div class="big num">≈ ${eur(total)} <span style="font-size:18px;font-weight:600">/ mois</span></div>
    <div class="small" style="opacity:.9">soit environ ${eur(total*12)} par an mis de côté en plus</div>
    <div class="flow" style="height:10px"><i style="width:${Math.min(tauxNow,1)*100}%;background:#9FE3C9"></i><i style="width:${Math.min(tauxNew-tauxNow,1)*100}%;background:#F7E27A"></i></div>
    <div class="small">Taux d'épargne : <b>${pct(tauxNow,1)}</b> aujourd'hui, <b>${pct(tauxNew,1)}</b> si tout est appliqué.</div></section>
  ${envShare>.3?`<div class="note">Les envies représentent ${pct(envShare)} des revenus pour une cible de 30 %, soit ${eur((envShare-.3)*R)} au-dessus par mois.</div>`:''}
  ${tips.map(t=>{ const g = Object.values(t.g).reduce((a,b)=>a+b,0); return `<section class="card"><div class="row" style="align-items:flex-start"><h2 class="sp">${esc(t.t)}</h2>${g>0.5?`<div class="total num" style="font-size:18px;color:var(--ok);white-space:nowrap">+${eur(g)}<span class="small muted" style="font-family:var(--body);font-weight:500"> /mois</span></div>`:''}</div>${chip[t.lvl]}
    <p class="small" style="margin:10px 0 0">${t.html?t.d:esc(t.d)}</p>
    ${t.l.length?`<div class="chips" style="margin-top:10px">${t.l.slice(0,8).map(l=>`<span class="pill num" style="cursor:default">${esc(l.nom)} · ${eur(l.v,0)}</span>`).join('')}${t.l.length>8?`<span class="pill">+${t.l.length-8}</span>`:''}</div>`:''}
    ${t.a?`<p class="small muted" style="margin:10px 0 0"><b style="color:var(--ink)">Comment faire :</b> ${esc(t.a)}</p>`:''}</section>`; }).join('')}
  <p class="muted small" style="margin:0 4px">Estimations à partir de vos lignes de budget et d'hypothèses simples, indiquées sur chaque carte. Une même ligne n'est comptée qu'une fois dans le total.</p></div>`;
}

/* ---------- Réglages ---------- */
const LISTES = {
  comptes:{t:'Comptes bancaires', h:'Renommer un compte met à jour tous les mois.', champs:[['revenus','compte'],['epargne','compte'],['prelevements','compte'],['repartition','compte']]},
  typesPrelevement:{t:'Types de prélèvement', h:'Charges fixes, mensualisation, variables, provisions…', champs:[['prelevements','typePrel']]},
  sources:{t:'Sources de revenus', h:'Proposées quand vous ajoutez un revenu.', champs:[['revenus','source']]},
  enveloppes:{t:'Enveloppes d\'épargne', h:'Proposées quand vous ajoutez une enveloppe.', champs:[['epargne','enveloppe']]},
  groupes:{t:'Groupes', h:'Foyer, maison, appartement… Les 3 premiers ne changent pas de place.', champs:[['revenus','groupe'],['prelevements','groupe']], fixes:3},
  parties:{t:'Rubriques du parcours', h:'Renommez-les librement. Leur ordre reste fixe.', champs:[], fixes:3, renommerSeul:true},
  types:{t:'Types de dépense', h:'Besoin, envie, épargne : ils alimentent la règle 50/30/20.', champs:[], fixes:3, renommerSeul:true},
};
function reglages(){
  const p = P();
  const list = key => { const L = LISTES[key]; return `<section class="card"><h2>${L.t}</h2><p class="muted small" style="margin:4px 0 10px">${L.h}</p><div class="chips">${(p[key]||[]).map((v,i)=>`<button class="pill" data-ren="${key}" data-i="${i}">${esc(v)}</button>`).join('')}${L.renommerSeul?'':`<button class="pill addp" data-newl="${key}">+ Ajouter</button>`}</div></section>`; };
  const notifState = !('Notification' in self) ? 'Ce navigateur ne gère pas les notifications.' : Notification.permission==='granted' ? 'Activées sur ce téléphone.' : Notification.permission==='denied' ? 'Bloquées : autorisez-les dans les réglages du téléphone (Chrome > Notifications).' : 'Pas encore activées sur ce téléphone.';
  return `<div class="stack">
  <section class="card"><h2>Notifications</h2><p class="muted small" style="margin:4px 0 10px">${notifState} Vous êtes prévenu quand ${other()} envoie le budget ou ajoute une dépense.</p>${'Notification' in self && Notification.permission!=='denied'?`<button class="btn" id="notifBtn">${Notification.permission==='granted'?'Réenregistrer ce téléphone':'Activer les notifications'}</button>`:''}</section>
  ${['parties','comptes','typesPrelevement','types','sources','enveloppes','groupes'].map(list).join('')}
  <section class="card"><h2>Fichier Excel sur Google Drive</h2><p class="muted small" style="margin:4px 0 10px">Chaque budget envoyé, chaque dépense et chaque renommage sont recopiés dans le Google Sheet « Budget Familial MARQUET ».</p><span class="chip ${CFG.scriptUrl && !CFG.scriptUrl.startsWith('A_REMPLIR')?'c-ok':'c-warn'}">${CFG.scriptUrl && !CFG.scriptUrl.startsWith('A_REMPLIR')?'Relié':'Pas encore relié'}</span></section>
  <section class="card log"><h2>Historique</h2>${F.journal.length?`<div class="list">${F.journal.map(logItem).join('')}</div>`:'<p class="muted small" style="margin:6px 0 0">Rien pour l\'instant.</p>'}</section>
  <section class="card"><h2>Compte</h2><p class="muted small" style="margin:4px 0 10px">Connecté en tant que ${esc(F.nom)} (${esc(F.user.email)}).</p><button class="btn ghost" id="logout">Se déconnecter</button></section>
  </div>`;
}

/* ---------- Interactions ---------- */
function bindView(){
  const v = $('#view');
  v.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>{step=+b.dataset.step;render();});
  v.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{step=Math.max(0,Math.min(5,step+ +b.dataset.go));render();window.scrollTo({top:0});});
  v.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEditor(b.dataset.edit,b.dataset.id));
  v.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>openEditor(b.dataset.add,null));
  v.querySelectorAll('[data-ren]').forEach(b=>b.onclick=()=>renameList(b.dataset.ren,+b.dataset.i));
  v.querySelectorAll('[data-newl]').forEach(b=>b.onclick=()=>renameList(b.dataset.newl,-1));
  v.querySelectorAll('[data-bm]').forEach(b=>b.onclick=()=>{budgetMode=b.dataset.bm;render();});
  v.querySelectorAll('[data-bdetail]').forEach(b=>b.onclick=()=>openBudget(b.dataset.bdetail));
  v.querySelectorAll('[data-send]').forEach(b=>b.onclick=openSend);
  const bq = $('#bq'); if (bq) bq.oninput = () => { budgetQ = bq.value; render(); const n = $('#bq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  const nb = $('#notifBtn'); if (nb) nb.onclick = enableNotifications;
  const lo = $('#logout'); if (lo) lo.onclick = () => signOut(auth);
}
function sheet(html, still){
  const l = $('#layer'); l.innerHTML = `<div class="scrim" id="scrim"><div class="sheet"${still?' style="animation:none"':''} role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  $('#scrim').addEventListener('click', e => { if (e.target.id==='scrim') closeSheet(); });
  if (!still) { const f = l.querySelector('input'); if (f) setTimeout(()=>f.focus(),60); }
}
const closeSheet = () => $('#layer').innerHTML = '';
const opts = (arr, sel, empty) => (empty?`<option value="" ${!sel?'selected':''}>${empty}</option>`:'') + arr.map(v=>`<option value="${esc(v)}" ${v===sel?'selected':''}>${esc(v)}</option>`).join('');
const optsIdx = (arr, sel) => arr.map((v,i)=>`<option value="${i}" ${i===sel?'selected':''}>${esc(v)}</option>`).join('');
const TAB = { rev:'revenus', env:'epargne', prel:'prelevements', rep:'repartition' };
const ONGLET = { rev:'Revenus', env:'Épargne', prel:'Prélèvements', rep:'Répartition' };
const nameOf = (kind, x) => kind==='rev' ? x.source : kind==='env' ? x.enveloppe : kind==='prel' ? x.nom : x.poste;
function summary(kind, x){ const c = calc(cur);
  if (kind==='rev') return eur(x.montant,2);
  if (kind==='env') return eur((+x.montant||0) + (+x.pct||0)*c.R, 2);
  if (kind==='rep') return pct(x.pct,1);
  return eur(mens(x),2) + ' / mois'; }

function openEditor(kind, id){
  const p = P(), m = monthData(cur), arr = m[TAB[kind]], it0 = id ? arr.find(x=>x.id===id) : null, isNew = !it0;
  const partie = typeof STEPS()[step].id === 'number' ? STEPS()[step].id : 0;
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
  sheet(`<h2 style="margin-bottom:14px">${isNew?'Nouveau '+t:'Modifier'}</h2><form id="ed">${f}
    <div class="row" style="margin-top:6px">${isNew?'':'<button type="button" class="btn danger" id="del">Supprimer</button>'}<span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn" type="submit">Enregistrer</button></div></form>`);
  const live = () => { const c = calc(cur), o = $('#f-calc'); if (!o) return;
    if (kind==='prel') o.textContent = 'Soit ' + eur((+$('#f-montant').value||0)/(FREQ[$('#f-freq').value]||1), 2) + ' à prévoir chaque mois.';
    else if (kind==='env') o.textContent = 'Soit ' + eur((+$('#f-montant').value||0) + (+$('#f-pct').value||0)/100*c.R, 2) + ' ce mois-ci.';
    else { const others = c.m.repartition.filter(r=>r.id!==it.id).reduce((a,r)=>a+(+r.pct||0),0), pv = (+$('#f-pct').value||0)/100; o.textContent = 'Soit ' + eur(pv*Math.max(c.reste,0),2) + ' ce mois-ci. Total réparti : ' + pct(others+pv,1) + (others+pv>1.0005?' (au-dessus de 100 %)':''); o.style.color = others+pv>1.0005?'var(--bad)':''; } };
  document.querySelectorAll('#ed input, #ed select').forEach(i=>i.addEventListener('input',live)); live();
  $('#cancel').onclick = closeSheet;
  const del = $('#del'); if (del) del.onclick = () => { if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent='Confirmer'; return; }
    const a2 = ensureDraft()[TAB[kind]]; a2.splice(a2.findIndex(x=>x.id===it0.id),1); closeSheet();
    draftChange({ action:'Suppression', onglet:ONGLET[kind], ligneId:it0.id, champ:'', ancien:nameOf(kind,it0), nouveau:'', texte:'a supprimé « ' + nameOf(kind,it0) + ' »' }); };
  $('#ed').onsubmit = e => { e.preventDefault();
    const nom = $('#f-nom').value.trim(); if (!nom) { $('#f-nom').focus(); $('#f-nom').style.borderColor='var(--bad)'; return; }
    const n = {...it, [nomField[0]]:nom, note:$('#f-note').value.trim(), par:F.nom, le:Date.now()};
    if (kind==='rev') { n.montant = +$('#f-montant').value||0; n.groupe = $('#f-groupe').value; n.compte = $('#f-compte').value; }
    else { n.compte = $('#f-compte').value; n.type = +$('#f-type').value; }
    if (kind==='prel') { n.typePrel = $('#f-prelev').value; n.partie = +$('#f-partie').value; n.montant = +$('#f-montant').value||0; n.frequence = $('#f-freq').value; n.groupe = $('#f-groupe').value; }
    if (kind==='env') { n.montant = +$('#f-montant').value||0; n.pct = (+$('#f-pct').value||0)/100; }
    if (kind==='rep') n.pct = (+$('#f-pct').value||0)/100;
    if (kind==='rep') { const others = calc(cur).m.repartition.filter(r=>r.id!==n.id).reduce((a,r)=>a+(+r.pct||0),0); if (others + n.pct > 1.0005) { $('#f-pct').style.borderColor='var(--bad)'; toast('La répartition dépasserait 100 %. Baissez ce pourcentage ou un autre.'); return; } }
    const before = it0 ? summary(kind,it0) : '', after = summary(kind,n);
    const a2 = ensureDraft()[TAB[kind]], i2 = a2.findIndex(x=>x.id===n.id); if (i2>=0) a2[i2] = n; else a2.push(n);
    closeSheet();
    draftChange({ action: isNew?'Ajout':'Modification', onglet:ONGLET[kind], ligneId:n.id, champ: isNew?'':'Montant', ancien:before, nouveau:after,
      texte: isNew ? 'a ajouté « ' + nom + ' » (' + after + ')' : 'a modifié « ' + nom + ' »' + (before!==after ? ' : ' + before + ' → ' + after : '') }); };
}

function openSend(){
  const c = calc(cur), L = F.drafts[cur]?.changes || [], over = c.pctTot > 1.0005;
  sheet(`<h2>Envoyer le budget de ${mLabel(cur)} ?</h2>
  <p class="muted small" style="margin:6px 0 12px">Les budgets seront mis à jour sur les deux téléphones et ${other()} recevra une notification.</p>
  <div class="kpis" style="margin-bottom:12px">
   <div class="card kpi" style="box-shadow:none"><h3>Revenus</h3><div class="v num" style="font-size:20px">${eur(c.R)}</div></div>
   <div class="card kpi" style="box-shadow:none"><h3>Épargne</h3><div class="v num" style="font-size:20px">${eur(c.byType[2])}</div></div>
   <div class="card kpi" style="box-shadow:none"><h3>Reste</h3><div class="v num" style="font-size:20px;${c.reste<0?'color:var(--bad)':''}">${eur(c.reste)}</div></div>
   <div class="card kpi" style="box-shadow:none"><h3>Réparti</h3><div class="v num" style="font-size:20px;${over?'color:var(--bad)':''}">${pct(c.pctTot)}</div></div></div>
  <h3 style="margin-bottom:4px">${L.length} modification${L.length>1?'s':''}</h3>
  <div class="list" style="margin-bottom:12px">${L.slice(-8).reverse().map(l=>`<div class="item" style="cursor:default"><span class="avatar av-${esc(l.par)}">${esc(l.par[0])}</span><div class="sp small"><b>${esc(l.par)}</b> ${esc(l.texte)}</div></div>`).join('')}${L.length>8?`<p class="muted small">et ${L.length-8} autre(s)</p>`:''}</div>
  ${over?'<div class="note" style="color:var(--bad);margin-bottom:12px">La répartition du reste dépasse 100 %. Corrigez-la avant d\'envoyer.</div>':''}
  ${c.reste<0?'<div class="note" style="margin-bottom:12px">Attention : les dépenses prévues dépassent les revenus de '+eur(-c.reste,2)+'.</div>':''}
  <div class="row"><button class="btn danger" id="discard">Annuler mes modifications</button><span class="sp"></span><button class="btn ghost" id="cancel">Plus tard</button><button class="btn" id="confirmSend" ${over?'disabled':''}>Confirmer l'envoi</button></div>`);
  $('#cancel').onclick = closeSheet;
  const d = $('#discard'); d.onclick = async () => { if (!d.classList.contains('sure')) { d.classList.add('sure'); d.textContent='Confirmer l\'annulation'; return; } closeSheet(); await discardDraft(); toast('Modifications annulées. Le budget envoyé est inchangé.'); };
  const cs = $('#confirmSend'); cs.onclick = async () => { cs.disabled = true; cs.textContent = 'Envoi…'; try { closeSheet(); await sendDraft(); } catch(e) { toast('Envoi impossible : ' + e.message); } };
}

function openBudget(id, again){
  const c = calc(cur), l = allLines(c).find(x=>x.id===id); if (!l) return closeSheet();
  const mv = mvtsOf(id), deb = mv.filter(x=>x.sens==='Dépense').reduce((a,x)=>a+x.montant,0), cre = mv.filter(x=>x.sens==='Entrée').reduce((a,x)=>a+x.montant,0);
  const reste = l.v + cre - deb, dispo = l.v + cre, used = dispo>0 ? deb/dispo : (deb>0?1:0);
  let sens = 'Dépense';
  sheet(`<div class="row" style="align-items:flex-start"><div class="sp"><h2>${esc(l.nom)}</h2><div class="muted small">${esc(l.compte)} · ${esc(l.sec)}</div></div><span class="tag t-${l.type}" style="width:10px;height:36px"></span></div>
  <div class="kpis" style="grid-template-columns:repeat(3,1fr);margin:14px 0 8px">
    <div><h3>Prévu</h3><div class="num" style="font-weight:700;font-size:17px">${eur(l.v,2)}</div></div>
    <div><h3>Dépensé</h3><div class="num" style="font-weight:700;font-size:17px">${eur(deb,2)}</div>${cre?`<div class="small muted num">+${eur(cre,2)} entrés</div>`:''}</div>
    <div><h3>Reste</h3><div class="num" style="font-weight:700;font-size:17px;color:${reste<0?'var(--bad)':'var(--ok)'}">${eur(reste,2)}</div></div></div>
  <div class="pctmeter"><i style="width:${Math.min(used,1)*100}%;background:${used>1?'var(--bad)':used>.85?'var(--warn)':'var(--ok)'}"></i></div>
  <p class="small muted" style="margin:0 0 14px">${used>1?'Budget dépassé de '+eur(-reste,2)+'.':pct(used)+' du budget utilisé.'}</p>
  <form id="mvf" class="card" style="box-shadow:none;background:var(--bg)">
    <div class="seg" id="mvsens" style="margin-bottom:12px"><button type="button" data-s="Dépense" aria-pressed="true">− Dépense</button><button type="button" data-s="Entrée" aria-pressed="false">+ Entrée d'argent</button></div>
    <div class="two"><div class="field"><label for="mv-nom">Nom</label><input id="mv-nom" placeholder="Ex. Carrefour" autocomplete="off"></div><div class="field"><label for="mv-mt">Montant (€)</label><input id="mv-mt" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0,00"></div></div>
    <button class="btn" style="width:100%" id="mvok">Ajouter la dépense</button></form>
  <h3 style="margin:16px 0 2px">Mouvements du mois</h3>
  <div class="list">${mv.length ? mv.slice().reverse().map(x=>`<div class="item" style="cursor:default"><span class="avatar av-${esc(x.par)}">${esc(x.par[0])}</span><div class="sp"><div class="t">${esc(x.nom)}</div><div class="m">${new Date(x.le).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})} · ${esc(x.par)}</div></div><div class="a num" style="color:${x.sens==='Dépense'?'var(--ink)':'var(--ok)'}">${x.sens==='Dépense'?'−':'+'}${eur(x.montant,2)}</div><button class="btn ghost" style="padding:6px 10px" data-mvdel="${x.id}" aria-label="Supprimer ${esc(x.nom)}">✕</button></div>`).join('') : '<p class="muted small">Aucun mouvement pour l\'instant. Ajoutez une dépense dès qu\'elle passe sur le compte.</p>'}</div>
  <div class="row" style="margin-top:12px"><button class="btn ghost" id="planEdit">Modifier le montant prévu</button><span class="sp"></span><button class="btn ghost" id="cancel">Fermer</button></div>`, again);
  document.querySelectorAll('#mvsens button').forEach(b=>b.onclick=()=>{ sens=b.dataset.s; document.querySelectorAll('#mvsens button').forEach(x=>x.setAttribute('aria-pressed',x===b)); $('#mvok').textContent = sens==='Dépense'?'Ajouter la dépense':'Ajouter l\'entrée d\'argent'; });
  $('#cancel').onclick = closeSheet;
  $('#planEdit').onclick = () => { step = l.step; openEditor(l.kind, l.id); };
  $('#mvf').onsubmit = async e => { e.preventDefault(); const nom = $('#mv-nom').value.trim(), mt = Math.round(Math.abs(+$('#mv-mt').value||0)*100)/100;
    if (!nom) { $('#mv-nom').style.borderColor='var(--bad)'; $('#mv-nom').focus(); return; }
    if (!mt) { $('#mv-mt').style.borderColor='var(--bad)'; $('#mv-mt').focus(); return; }
    const x = { id:rid('mvt'), mois:cur, ligneId:id, onglet:l.onglet, ligneNom:l.nom, nom, sens, montant:mt, par:F.nom, uid:F.user.uid, le:Date.now(), resteApres: reste + (sens==='Dépense' ? -mt : mt) };
    F.mvts.push(x); render(); openBudget(id, true);
    await setDoc(ref('mouvements', x.id), x);
    await journal({ action:'Mouvement', onglet:'Mouvements', ligneId:x.id, champ:sens, nouveau:eur(mt,2), texte:(sens==='Dépense'?'a ajouté une dépense « ':'a ajouté une entrée « ') + nom + ' » de ' + eur(mt,2) + ' sur ' + l.nom });
    script('mouvement', { mvt:x }); };
  document.querySelectorAll('[data-mvdel]').forEach(b=>b.onclick=async ()=>{ if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent='Suppr. ?'; b.style.color='var(--bad)'; return; }
    const x = F.mvts.find(y=>y.id===b.dataset.mvdel); F.mvts = F.mvts.filter(y=>y!==x); render(); openBudget(id, true);
    await deleteDoc(ref('mouvements', x.id));
    await journal({ action:'Suppression', onglet:'Mouvements', ligneId:x.id, ancien:x.nom, texte:'a supprimé le mouvement « ' + x.nom + ' » sur ' + l.nom });
    script('mouvementSuppr', { id:x.id, nomLigne:l.nom, nomMvt:x.nom }); });
}

function renameList(key, i){
  const L = LISTES[key], p = P(), old = i>=0 ? p[key][i] : '';
  sheet(`<h2 style="margin-bottom:14px">${i>=0?'Renommer':'Ajouter'}</h2><form id="rf"><div class="field"><label for="r-n">${esc(L.t)}</label><input id="r-n" value="${esc(old)}"></div>
  ${i>=0&&L.champs.length?'<p class="muted small" style="margin:-4px 0 12px">Toutes les lignes qui utilisent « '+esc(old)+' » seront mises à jour, sur tous les mois, et dans le fichier Excel.</p>':''}
  <div class="row"><span class="sp"></span><button type="button" class="btn ghost" id="cancel">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  $('#cancel').onclick = closeSheet;
  $('#rf').onsubmit = async e => { e.preventDefault(); const nv = $('#r-n').value.trim(); if (!nv || nv===old) return closeSheet();
    if ((p[key]||[]).includes(nv)) { toast('« ' + nv + ' » existe déjà dans la liste.'); return; }
    closeSheet();
    const np = clone(p); np[key] = np[key] || [];
    const b = writeBatch(db);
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
  const draw = () => { $('#mp').innerHTML = `<div class="row"><button class="btn ghost" id="py" aria-label="Année précédente">‹</button><div class="sp" style="text-align:center;font-family:var(--display);font-weight:700;font-size:20px">${y}</div><button class="btn ghost" id="ny" aria-label="Année suivante">›</button></div>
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
  l.innerHTML = `<div class="login"><div><svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true"><rect width="72" height="72" rx="20" fill="var(--accent)"/><rect x="17" y="34" width="9" height="22" rx="4.5" fill="#F2F5F3"/><rect x="31" y="26" width="9" height="30" rx="4.5" fill="#F2F5F3"/><rect x="45" y="16" width="9" height="40" rx="4.5" fill="#F7E27A"/></svg></div>
  <h1>Budget Marquet</h1><p class="muted">Le budget de Jimmy et Jennifer, synchronisé sur vos deux téléphones.</p>
  <div><button class="btn" id="gLogin"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Se connecter avec Google</button></div>
  <p class="small muted">Seuls les comptes Google de Jimmy et Jennifer ont accès aux données.</p>${msg?`<div class="note" style="color:var(--bad)">${esc(msg)}</div>`:''}</div>`;
  $('#gLogin').onclick = async () => { const pr = new GoogleAuthProvider(); pr.setCustomParameters({ prompt:'select_account' });
    try { await signInWithPopup(auth, pr); } catch (e) { if (/popup/.test(e.code||'')) await signInWithRedirect(auth, pr); else loginScreen('Connexion impossible : ' + e.message); } };
}
function whoScreen(){
  const l = $('#login'); l.hidden = false; $('#main').hidden = true;
  l.innerHTML = `<div class="login"><h1>Qui êtes-vous ?</h1><p class="muted">Connecté avec ${esc(F.user.email)}. Ce choix sert à signer vos modifications et à prévenir l'autre.</p>
  <div class="stack"><button class="btn" data-who="Jimmy">Je suis Jimmy</button><button class="btn" data-who="Jennifer" style="background:var(--envie)">Je suis Jennifer</button></div></div>`;
  l.querySelectorAll('[data-who]').forEach(b=>b.onclick = async () => { F.nom = b.dataset.who; await setDoc(ref('membres', F.user.uid), { nom:F.nom, email:F.user.email, majLe:Date.now() }, { merge:true }); start(); });
}
let loginMsg = '';
function denied(){ unsubs.forEach(u=>u()); unsubs = []; loginMsg = 'Le compte ' + F.user.email + ' n\'est pas autorisé. Connectez-vous avec le compte Google de Jimmy ou de Jennifer.'; signOut(auth); }
function start(){
  $('#login').hidden = true; $('#main').hidden = false; render();
  const err = e => { if (e.code === 'permission-denied') denied(); else console.warn(e); };
  unsubs.push(onSnapshot(doc(db, FOYER), s => { F.foyerOk = s.exists(); if (s.exists()) F.params = s.data().parametres; render(); }, err));
  unsubs.push(onSnapshot(col('mois'), s => { F.months = {}; s.forEach(d => F.months[d.id] = d.data()); render(); }, err));
  unsubs.push(onSnapshot(query(col('brouillons'), where('uid','==',F.user.uid)), s => { const nd = {}; s.forEach(d => { const x = d.data(); nd[x.mois] = x; }); F.drafts = nd; render(); }, err));
  unsubs.push(onSnapshot(col('mouvements'), s => { F.mvts = []; s.forEach(d => F.mvts.push(d.data())); render(); }, err));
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
