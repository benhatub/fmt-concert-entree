// Billetterie et entrée du Concert pour Fardati, Fondation Mbae Trambwe
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, query, where, getDoc, getDocFromServer, getDocs, getDocsFromServer, setDoc, deleteDoc,
  onSnapshot, runTransaction, writeBatch, getCountFromServer, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyA6w49yHtAZ5ope0ircZII2_tecVCXjUt0',
  authDomain: 'fmt-entree-concert.firebaseapp.com',
  projectId: 'fmt-entree-concert',
  storageBucket: 'fmt-entree-concert.firebasestorage.app',
  messagingSenderId: '957362900243',
  appId: '1:957362900243:web:2554c35a26d165caef9ee6'
};
const EV = '40c6962ab5e2b4cf083076959a984403';
const ADM_SALT = 'fmt-admin:';
const USER_SALT = 'fmt-user:';
const TYPES = {
  prevente: { label: 'Prévente', prix: 'prixPrevente' },
  vip: { label: 'VIP', prix: 'prixVip' },
  surplace: { label: 'Sur place', prix: 'prixSurPlace' }
};
const ROLES = { sup: 'Superviseur', vendeur: 'Équipe', vip: 'Vendeur VIP' };
const H_ALPHA = 'ACDEFGHJKMNPQRTUVWXY3479';

const $ = id => document.getElementById(id);
const fmt = n => (Math.round(n) || 0).toLocaleString('fr-FR');
const kmf = n => fmt(n) + ' KMF';
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dhm = t => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const pad = s => String(s).padStart(4, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const randCode = (len, prefix = '') => prefix + [...crypto.getRandomValues(new Uint8Array(len))].map(x => H_ALPHA[x % H_ALPHA.length]).join('');

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
// Le code personnel sert d'identifiant et de mot de passe : rien d'autre à retenir
const emailOf = async code => 'u' + (await sha(USER_SALT + code)).slice(0, 24) + '@fmt-fardati.app';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

const st = {
  cfg: { packSize: 50, prixPrevente: 2500, prixSurPlace: 3000, prixVip: 5000, nbBillets: 1000, nbVip: 0 },
  codes: null, online: false, me: null, uid: null,
  mine: new Map(), myHon: new Map(), myRem: new Map(), myDot: new Map(), presence: new Map(), mouv: new Map(), scans: new Map(), ventes: new Map(), hon: new Map(), rec: new Map(), packs: new Map(), team: new Map(),
  live: new Set(), unsubs: []
};
const R = (...parts) => doc(db, 'events', EV, ...parts);
const C = name => collection(db, 'events', EV, name);
const myName = () => st.me?.name || 'Moi';
const isSup = () => st.me?.role === 'sup';
const isVipSeller = () => st.me?.role === 'vip';
const canSellVip = () => isSup() || isVipSeller();     // seul le vendeur VIP (et les superviseurs) vendent les VIP
const isOnline = () => navigator.onLine !== false && st.online;
const denied = e => e && e.code === 'permission-denied';

/* ---------- toast, son ---------- */
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3000); }
let actx;
function beep(ok) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = ok ? 'sine' : 'square'; o.frequency.value = ok ? 1046 : 220;
    g.gain.setValueAtTime(0.25, actx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + (ok ? 0.18 : 0.5));
    o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + (ok ? 0.2 : 0.5));
  } catch {}
  try { navigator.vibrate && navigator.vibrate(ok ? 70 : [220, 80, 220]); } catch {}
}

/* ---------- connexion par code personnel ---------- */
async function login() {
  const code = $('pin').value.trim().toUpperCase().replace(/\s+/g, '');
  if (code.length < 6) { $('loginErr').textContent = 'Entrez votre code personnel.'; return; }
  $('loginErr').textContent = 'Connexion…'; $('loginBtn').disabled = true;
  const email = await emailOf(code);
  try {
    await signInWithEmailAndPassword(auth, email, code);
  } catch (e) {
    if (e.code === 'auth/network-request-failed') { $('loginErr').textContent = 'Pas de réseau : la première connexion demande internet.'; $('loginBtn').disabled = false; return; }
    // Premier passage du superviseur principal : son compte est créé à partir du code superviseur
    if (!await bootstrap(code, email)) { $('loginErr').textContent = 'Code incorrect.'; $('loginBtn').disabled = false; return; }
  }
  $('pin').value = ''; $('loginBtn').disabled = false;
}
let bootstrapping = false;
async function bootstrap(code, email) {
  // On vérifie d'abord que c'est bien le code superviseur, avant de créer quoi que ce soit
  try { await timeout(setDoc(R('adm', await sha(ADM_SALT + code)), { t: serverTimestamp() }), 8000); } catch { return false; }
  let cred;
  bootstrapping = true;
  try { cred = await createUserWithEmailAndPassword(auth, email, code); } catch { bootstrapping = false; return false; }
  try {
    const name = (prompt('Code superviseur reconnu. Votre nom :', 'Ben Hatub') || 'Superviseur').trim();
    const b = writeBatch(db);
    b.set(R('adm', await sha(ADM_SALT + code)), { t: serverTimestamp() });
    b.set(R('vendeurs', cred.user.uid), { name, role: 'sup', actif: true, at: Date.now(), by: name });
    await timeout(b.commit(), 10000);
    bootstrapping = false;
    return true;
  } catch {
    try { await cred.user.delete(); } catch {}
    try { await signOut(auth); } catch {}
    bootstrapping = false;
    return false;
  }
}
$('loginBtn').addEventListener('click', login);
$('pin').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
$('logout').addEventListener('click', async () => {
  if (!confirm('Se déconnecter ? Il faudra retaper votre code pour revenir.')) return;
  await signOut(auth); location.reload();
});

/* ---------- onglets ---------- */
const VIEWS = ['vendre', 'honneur', 'entree', 'bilan', 'reglages'];
let pendingInvite = null, pendingTicket = null;
function show() {
  const inv = location.hash.match(/^#i=(H[A-Z0-9]{5})$/i);
  if (inv) { pendingInvite = inv[1].toUpperCase(); history.replaceState(null, '', location.pathname + '#entree'); }
  const tk = location.hash.match(/^#t=(\d{4}|V\d{3})$/i);
  if (tk) { pendingTicket = tk[1].toUpperCase(); history.replaceState(null, '', location.pathname + '#entree'); }
  let v = (location.hash || '#vendre').slice(1);
  if (!VIEWS.includes(v)) v = 'vendre';
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === v));
  if (!st.me) return;
  if (v === 'honneur') listen('honneur');
  if (v === 'entree') { listen('scans'); listen('ventes'); listen('honneur'); listen('presence'); listen('mouvements'); }
  if (v === 'bilan') loadBilan();
  if (v === 'reglages' && isSup()) listen('team');
  // QR d'invitation scanné avec l'appareil photo du téléphone : on demande confirmation avant de valider
  if (pendingTicket) { const code = pendingTicket; pendingTicket = null; ticketLink(code); }
  if (pendingInvite) {
    const code = pendingInvite; pendingInvite = null;
    showRes('inRes', 'vipc', 'Invitation ' + code, 'Scannée avec l\'appareil photo.', [
      { label: 'Valider l\'entrée', run: () => enterHonneur(code) },
      { label: 'Annuler', run: () => showRes('inRes', '', 'Prêt', 'Scannez un billet ou un QR d\'invité d\'honneur.') }
    ]);
  }
}
addEventListener('hashchange', show);

/* ---------- réseau ---------- */
function net() {
  const on = isOnline();
  $('net').className = 'net ' + (on ? 'on' : 'off');
  $('netTxt').textContent = on ? 'En ligne' : 'Hors ligne';
}
addEventListener('online', net); addEventListener('offline', () => { st.online = false; net(); });

/* ---------- lecture des codes ---------- */
function normalize(raw) {
  // Les QR d'honneur contiennent un lien vers l'appli : on en extrait le code
  const link = String(raw || '').match(/[#?&]i=(H[A-Z0-9]{5})/i);
  if (link) return { kind: 'h', code: link[1].toUpperCase() };
  // Les QR des billets contiennent aussi un lien : …#t=0001 ou …#t=V001
  const tl = String(raw || '').match(/[#?&]t=(\d{4}|V\d{3})/i);
  if (tl) return { kind: 't', code: tl[1].toUpperCase() };
  const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const v = s.match(/^V(\d{1,3})$/);
  if (v) return { kind: 't', code: 'V' + v[1].padStart(3, '0') };
  if (/^H[A-Z0-9]{5}$/.test(s)) return { kind: 'h', code: s };
  const d = s.replace(/\D/g, '');
  if (!d) return null;
  return { kind: 't', code: d.length <= 4 ? pad(d) : d };
}
const isVip = code => /^V\d{3}$/.test(code);
const hLink = code => location.origin + location.pathname + '#i=' + code;
const vipTotal = () => +st.cfg.nbVip || 0;
const numTotal = () => +st.cfg.nbBillets || 0;
const packOf = code => /^\d+$/.test(code) ? Math.ceil(+code / (+st.cfg.packSize || 50)) : null;
// Un billet est valable s'il est dans la série fixée par le superviseur (ou dans le CSV importé)
const known = code => {
  if (st.codes && st.codes.has(code)) return true;
  if (isVip(code)) { const n = +code.slice(1); return n >= 1 && n <= vipTotal(); }
  if (/^\d{4}$/.test(code)) { const n = +code; return n >= 1 && n <= numTotal(); }
  return false;
};

/* ---------- affichage d'un résultat ---------- */
let pending = null;
function showRes(boxId, kind, title, sub, actions) {
  const r = $(boxId); r.className = 'res ' + (kind || ''); r.innerHTML = '';
  const b = document.createElement('b'); b.textContent = title;
  const s = document.createElement('span'); s.textContent = sub || '';
  r.append(b, s);
  const f = $('flash'); f.className = (kind || '') + ' show';
  f.querySelector('b').textContent = title; f.querySelector('span').textContent = sub || '';
  const fa = f.querySelector('.acts'); fa.innerHTML = '';
  clearTimeout(f._t);
  if (actions && actions.length) {
    const ra = document.createElement('div'); ra.className = 'acts';
    for (const a of actions) {
      for (const box of [ra, fa]) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = a.label;
        btn.addEventListener('click', () => { pending = null; f.classList.remove('show'); fa.innerHTML = ''; ra.remove(); a.run(); });
        box.append(btn);
      }
    }
    r.append(ra);
    pending = true;
  } else {
    pending = null;
    f._t = setTimeout(() => f.classList.remove('show'), 1700);
  }
  if (kind) beep(kind === 'ok' || kind === 'vipc');
}
async function conflict(coll, id, rec) {
  try {
    const cur = await getDocFromServer(R(coll, id));
    const d = cur.exists() ? cur.data() : null;
    if (d && d.at === rec.at && d.uid === rec.uid) return;
    await setDoc(R('doublons', coll + '-' + id + '-' + rec.at), { coll, id, ...rec, premier: d });
    if (coll === 'ventes') { st.mine.delete(id); drawMine(); }
    toast('Attention : le N° ' + id + ' avait déjà été enregistré par ' + (d?.by || 'un autre téléphone') + '.');
  } catch {}
}

/* ---------- fiche d'argent d'une personne (un seul total, détail clair) ---------- */
function newPerson(uid, name, role) { return { uid, name, role, prevente: { n: 0, m: 0 }, surplace: { n: 0, m: 0 }, vip: { n: 0, m: 0 }, hon: { n: 0, m: 0 }, remis: 0, last: null, confies: 0, hist: [] }; }
function addSale(p, v) { const c = p[v.type] || p.prevente; c.n++; c.m += +v.prix || 0; }
function addEnv(p, h) { p.hon.n++; p.hon.m += +h.amount || 0; }
function addRemise(p, r) { p.remis += +r.amount || 0; if (!p.last || r.at > p.last.at) p.last = r; }
const totalOf = p => p.prevente.m + p.surplace.m + p.vip.m + p.hon.m;
function personCard(p, opts = {}) {
  const line = (label, c, unit) => c.n ? `<div class="ln"><span>${label} : ${c.n}${unit ? ' × ' + kmf(unit) : ''}</span><span>${kmf(c.m)}</span></div>` : '';
  const tot = totalOf(p), reste = tot - p.remis;
  const lines = line('Préventes', p.prevente, st.cfg.prixPrevente) + line('Sur place', p.surplace, st.cfg.prixSurPlace) + line('VIP', p.vip, st.cfg.prixVip)
    + (p.hon.n ? `<div class="ln"><span>Enveloppes d'honneur : ${p.hon.n}</span><span>${kmf(p.hon.m)}</span></div>` : '');
  return `<div class="pcard"><div class="ph"><span><b>${esc(p.name)}</b>${p.role && p.role !== 'vendeur' ? ` <span class="tag ${p.role === 'vip' ? 'vip' : 'h'}">${ROLES[p.role] || ''}</span>` : ''}</span>
      ${opts.remiseBtn && p.uid ? `<span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button type="button" class="btn ghost" style="min-height:40px;padding:0 12px" data-remise="${esc(p.uid)}" data-name="${esc(p.name)}" data-reste="${reste}">+ Remise</button></span>` : ''}</div>
    ${lines || '<div class="ln"><span>Rien encaissé pour l\'instant</span><span></span></div>'}
    <div class="ln tot"><span style="color:inherit">Total encaissé</span><span>${kmf(tot)}</span></div>
    <div class="ln"><span>Déjà remis${p.last ? ' (dernière remise le ' + dhm(p.last.at) + ' à ' + esc(p.last.by) + ')' : ''}</span><span>${kmf(p.remis)}</span></div>
    <div class="ln"><span class="reste ${reste > 0 ? 'due' : 'ok'}" style="color:inherit">${reste > 0 ? 'Reste à remettre' : tot ? 'Tout est remis' : 'Rien à remettre'}</span><span class="reste ${reste > 0 ? 'due' : 'ok'}">${reste > 0 ? kmf(reste) : ''}</span></div>
    ${p.confies ? (() => { const vendus = p.prevente.n + p.surplace.n + p.vip.n, rest = p.confies - vendus;
        return `<div class="pk">Billets confiés : <b>${p.confies}</b> · vendus : <b>${vendus}</b> · ${rest >= 0 ? 'encore en main : <b>' + rest + '</b>' : '<b style="color:var(--bad)">' + (-rest) + ' vendus en plus de ceux confiés</b>'}</div>`; })() : ''}
    ${opts.remiseBtn && p.hist.length ? `<details class="pk" style="margin-top:8px"><summary>Historique (ventes, billets confiés, remises)</summary>
      ${p.hist.sort((a, b) => b.at - a.at).map(x => x.kind === 'sale'
        ? `<div class="ln"><span>${dhm(x.at)} · vente <b>N° ${esc(x.code)}</b> · ${TYPES[x.type]?.label || ''} · ${kmf(x.prix)}</span>
            <button type="button" class="btn danger" style="min-height:34px;padding:0 10px;font-size:13px" data-cancel="${esc(x.code)}">Annuler</button></div>`
        : `<div class="ln"><span>${dhm(x.at)} · ${x.kind === 'dot' ? (x.count > 0 ? x.count + ' billets confiés' : -x.count + ' billets rendus') : 'remise de ' + kmf(x.amount)} · par ${esc(x.by)}</span>
            <button type="button" class="btn danger" style="min-height:34px;padding:0 10px;font-size:13px" data-delh="${x.kind}:${esc(x.id)}">Supprimer</button></div>`).join('')}</details>` : ''}</div>`;
}

/* ---------- billet scanné avec l'appareil photo du téléphone ---------- */
// L'appli regarde où en est le billet et propose la bonne action : vendre, faire entrer, ou refuser
async function ticketLink(code) {
  showRes('inRes', '', 'Billet N° ' + code, 'Vérification…');
  if (!known(code)) { showRes('inRes', 'warn', 'Billet inconnu', 'N° ' + code + ' ne fait pas partie des billets prévus.'); return; }
  let scan = null, vente = null;
  try {
    const [a, b] = await timeout(Promise.all([getDoc(R('scans', code)), getDoc(R('ventes', code))]), 6000);
    scan = a.exists() ? a.data() : null; vente = b.exists() ? b.data() : null;
  } catch { scan = st.scans.get(code) || null; vente = st.ventes.get(code) || null; }
  if (scan) {
    st.scans.set(code, scan); await refreshPresence(code);
    if (isInside(code)) {
      showRes('inRes', 'warn', 'Billet à l\'intérieur', 'N° ' + code + ' est entré à ' + hm(scan.at) + '. La personne sort ?', [
        { label: 'Noter la sortie', run: () => exitScan(code) },
        { label: 'Fermer', run: READY }
      ]);
    } else returnFlow(code, 'N° ' + code);
    return;
  }
  if (vente) {
    showRes('inRes', vente.type === 'vip' ? 'vipc' : 'ok', 'Billet vendu · ' + (TYPES[vente.type]?.label || ''), 'N° ' + code + ' vendu par ' + (vente.by || '?') + '. Pas encore entré.', [
      { label: 'Valider l\'entrée', run: () => enter(code) },
      { label: 'Fermer', run: () => showRes('inRes', '', 'Prêt', 'Scannez un billet ou un QR d\'invité d\'honneur.') }
    ]);
    return;
  }
  const sellBtn = t => ({ label: 'Vendre · ' + TYPES[t].label + ' ' + kmf(st.cfg[TYPES[t].prix]), run: async () => { await sell(code, { type: t, box: 'inRes' }) !== false && showRes('inRes', t === 'vip' ? 'vipc' : 'ok', 'Vente enregistrée', 'N° ' + code + ' · ' + TYPES[t].label + ' · ' + kmf(st.cfg[TYPES[t].prix])); } });
  showRes('inRes', 'warn', 'Billet pas encore vendu', 'N° ' + code + '. Que voulez-vous faire ?', [
    ...(isVip(code) ? (canSellVip() ? [sellBtn('vip')] : []) : (isVipSeller() ? [] : [sellBtn('prevente'), sellBtn('surplace')])),
    { label: 'Fermer', run: () => showRes('inRes', '', 'Prêt', 'Scannez un billet ou un QR d\'invité d\'honneur.') }
  ]);
}

/* ---------- VENDRE ---------- */
let saleType = 'prevente';
function drawTypes() {
  $('lblPre').textContent = kmf(st.cfg.prixPrevente);
  $('lblVip').textContent = kmf(st.cfg.prixVip);
  $('lblSur').textContent = kmf(st.cfg.prixSurPlace);
  if (isVipSeller()) saleType = 'vip';
  else if (!canSellVip() && saleType === 'vip') saleType = 'prevente';
  document.querySelectorAll('#saleType button').forEach(b => {
    b.classList.toggle('on', b.dataset.t === saleType);
    b.classList.toggle('hidden', isVipSeller() ? b.dataset.t !== 'vip' : (b.dataset.t === 'vip' && !canSellVip()));
  });
  $('saleCode').placeholder = saleType === 'vip' ? 'N° VIP (ex. 12)' : 'N° 0000';
  $('vipInfo').textContent = saleType === 'vip'
    ? (vipTotal() ? 'Billets VIP V001 à V' + String(vipTotal()).padStart(3, '0') + '. Tapez juste le numéro, ex. 12 pour V012.' : 'Le nombre de billets VIP n\'est pas encore fixé par le superviseur.')
    : (canSellVip() ? 'Les billets VIP scannés sont reconnus tout seuls.' : 'Les billets VIP sont vendus uniquement par le vendeur VIP.');
}
$('saleType').addEventListener('click', e => {
  const b = e.target.closest('button[data-t]'); if (!b) return;
  saleType = b.dataset.t; drawTypes();
  if (saleType === 'vip') vipLeft().then(n => { if (n !== null) toast(n > 0 ? 'Billets VIP restants : ' + n : 'Tous les billets VIP sont vendus.'); });
});
async function vipLeft() {
  if (!isOnline() || !vipTotal()) return null;
  try { const c = await timeout(getCountFromServer(query(C('ventes'), where('type', '==', 'vip'))), 5000); return vipTotal() - c.data().count; }
  catch { return null; }
}
async function sell(raw, opts = {}) {
  const box = opts.box || 'saleRes';
  const mode = opts.type || saleType;
  // En mode VIP, un numéro court (1 à 3 chiffres) désigne un billet VIP : 12 = V012
  if (mode === 'vip' && /^\s*\d{1,3}\s*$/.test(String(raw))) raw = 'V' + String(raw).trim();
  const n = normalize(raw); if (!n) return;
  if (n.kind === 'h') { showRes(box, 'warn', 'Code d\'invitation', 'Les invitations d\'honneur se gèrent dans l\'onglet Honneur.'); return false; }
  if (mode === 'vip' && !isVip(n.code)) { showRes(box, 'warn', 'Billet normal', 'N° ' + n.code + ' n\'est pas un billet VIP. Choisissez Prévente ou Sur place.'); return false; }
  const code = n.code;
  if (isVip(code) && !canSellVip()) { showRes(box, 'warn', 'Billet VIP', 'N° ' + code + ' : les billets VIP sont vendus uniquement par le vendeur VIP.'); return false; }
  if (isVipSeller() && !isVip(code)) { showRes(box, 'warn', 'Billet normal', 'N° ' + code + ' : votre code sert uniquement aux billets VIP.'); return false; }
  const type = isVip(code) ? 'vip' : mode;
  if (!known(code)) { showRes(box, 'warn', 'Billet inconnu', 'N° ' + code + ' ne fait pas partie des billets prévus.'); return false; }
  const rec = { code, type, prix: +st.cfg[TYPES[type].prix] || 0, by: myName(), uid: st.uid, at: Date.now(), pack: packOf(code) };
  const ref = R('ventes', code);
  if (isOnline()) {
    try {
      const prev = await timeout(runTransaction(db, async tx => {
        const s = await tx.get(ref);
        if (s.exists()) return s.data();
        tx.set(ref, rec); return null;
      }), 6000);
      if (prev) { showRes(box, 'bad', 'Déjà vendu', 'N° ' + code + ' vendu par ' + (prev.by || '?') + ' le ' + dhm(prev.at) + ' (' + (TYPES[prev.type]?.label || prev.type) + ')'); return false; }
      saleDone(rec, box, false); return true;
    } catch (e) { if (denied(e)) { showRes(box, 'bad', 'Refusé', 'N° ' + code + ' déjà vendu ou accès refusé.'); return false; } }
  }
  const local = st.ventes.get(code) || st.mine.get(code);
  if (local) { showRes(box, 'bad', 'Déjà vendu', 'N° ' + code + ' vendu par ' + (local.by || '?')); return false; }
  setDoc(ref, rec).catch(() => conflict('ventes', code, rec));
  saleDone(rec, box, true); return true;
}
function saleDone(rec, box, offline) {
  st.mine.set(rec.code, rec); st.ventes.set(rec.code, rec); drawMine();
  if (box === 'saleRes') showRes(box, rec.type === 'vip' ? 'vipc' : 'ok', 'Vente enregistrée', 'N° ' + rec.code + ' · ' + TYPES[rec.type].label + ' · ' + kmf(rec.prix) + (offline ? ' · hors ligne, envoi au retour du réseau' : ''));
}
$('fSale').addEventListener('submit', e => { e.preventDefault(); const v = $('saleCode').value; $('saleCode').value = ''; sell(v); });
$('saleCode').addEventListener('input', () => { const v = $('saleCode').value; if ((saleType !== 'vip' && /^\d{4}$/.test(v)) || (saleType === 'vip' && /^\d{3}$/.test(v)) || /^V\d{3}$/i.test(v)) $('fSale').requestSubmit(); });

function drawMine() {
  const list = [...st.mine.values()].sort((a, b) => b.at - a.at);
  const me = newPerson(st.uid, myName(), st.me?.role);
  list.forEach(v => addSale(me, v)); st.myHon.forEach(h => addEnv(me, h)); st.myRem.forEach(r => addRemise(me, r));
  st.myDot.forEach(d => { me.confies += +d.count || 0; });
  $('myCard').innerHTML = personCard(me);
  $('myN').textContent = list.length ? '· ' + list.length : '';
  const rem = [...st.myRem.values()].sort((a, b) => b.at - a.at);
  $('myRemList').innerHTML = rem.map(r => `<li><span>Remis à <b>${esc(r.by)}</b></span><small class="muted">${dhm(r.at)} · ${kmf(r.amount)}</small></li>`).join('');
  $('myLog').innerHTML = list.length ? list.map(v => `<li><span><b>N° ${esc(v.code)}</b> <span class="tag ${v.type === 'vip' ? 'vip' : v.type === 'surplace' ? 's' : ''}">${esc(TYPES[v.type]?.label || v.type)}</span></span><small class="muted">${dhm(v.at)} · ${kmf(v.prix)}</small></li>`).join('')
    + '<li class="muted" style="font-size:13.5px">Une erreur ? Demandez à un superviseur d\'annuler la vente.</li>' : '<li class="muted">Aucune vente pour l\'instant.</li>';
}

/* ---------- HONNEUR ---------- */
$('fH').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('hName').value.trim(), amount = Math.max(0, +$('hAmt').value || 0), places = Math.max(1, Math.min(20, +$('hPl').value || 1));
  if (!name) return $('hName').focus();
  const btn = e.submitter || $('fH').querySelector('button'); btn.disabled = true;
  let code = randCode(5, 'H');
  try {
    for (let i = 0; i < 4 && isOnline(); i++) {
      const s = await timeout(getDocFromServer(R('honneur', code)), 5000).catch(() => null);
      if (!s || !s.exists()) break; code = randCode(5, 'H');
    }
    const rec = { code, name, amount, places, tel: $('hTel').value.trim(), at: Date.now(), by: myName(), uid: st.uid };
    st.hon.set(code, rec); drawHon();
    setDoc(R('honneur', code), rec).catch(() => toast('Non enregistré : vérifiez la connexion.'));
    $('fH').reset(); $('hPl').value = 1;
    await drawCard(rec);
    toast('Invité enregistré. Code ' + code + '.');
  } finally { btn.disabled = false; }
});

let cardRec = null;
const logo = new Image(); logo.src = 'icons/logo-blanc.png';
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function fitText(g, text, maxW, size, weight) {
  let s = size; do { g.font = `${weight} ${s}px Poppins, sans-serif`; s -= 2; } while (g.measureText(text).width > maxW && s > 24);
}
async function drawCard(rec) {
  cardRec = rec;
  $('qrCard').classList.remove('hidden');
  try { await Promise.all([document.fonts.load('700 40px Poppins'), document.fonts.load('500 40px Poppins'), logo.decode().catch(() => {})]); } catch {}
  const c = $('qrCanvas'), g = c.getContext('2d'), W = 1080, H = 1350;
  g.fillStyle = '#0F5F56'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#F2C14E'; g.fillRect(0, 0, W, 14); g.fillRect(0, H - 14, W, 14);
  if (logo.complete && logo.naturalWidth) g.drawImage(logo, W / 2 - 60, 50, 120, 120);
  g.textAlign = 'center'; g.fillStyle = '#F2C14E'; g.font = '600 34px Poppins, sans-serif';
  g.fillText('INVITATION D\'HONNEUR', W / 2, 225);
  g.fillStyle = '#fff'; fitText(g, rec.name, W - 140, 64, 700); g.fillText(rec.name, W / 2, 305);
  g.font = '500 32px Poppins, sans-serif'; g.fillStyle = '#d7ece8';
  g.fillText('Concert pour Fardati · samedi 2 janvier 2027 · 20h', W / 2, 360);
  g.fillText('Foyer Nour-Zaman, Koimbani Oichili', W / 2, 404);
  const box = 600, bx = (W - box) / 2, by = 450;
  g.fillStyle = '#fff'; roundRect(g, bx, by, box, box, 36); g.fill();
  const qr = window.qrcode(0, 'M'); qr.addData(hLink(rec.code)); qr.make();
  const n = qr.getModuleCount(), cell = Math.floor((box - 80) / n), off = bx + (box - cell * n) / 2, offY = by + (box - cell * n) / 2;
  g.fillStyle = '#0f2724';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect(off + col * cell, offY + r * cell, cell, cell);
  g.fillStyle = '#fff'; g.font = '700 58px Poppins, sans-serif';
  g.fillText(rec.code.split('').join(' '), W / 2, by + box + 90);
  g.font = '500 34px Poppins, sans-serif'; g.fillStyle = '#F2C14E';
  g.fillText(rec.places > 1 ? 'Valable pour ' + rec.places + ' personnes' : 'Valable pour 1 personne', W / 2, by + box + 150);
  g.font = '400 28px Poppins, sans-serif'; g.fillStyle = '#d7ece8';
  g.fillText('Présentez ce code à l\'entrée. Merci pour votre soutien.', W / 2, by + box + 205);
  g.fillText('Fondation Mbae Trambwe', W / 2, H - 50);
  $('qrCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const cardBlob = () => new Promise(r => $('qrCanvas').toBlob(r, 'image/png'));
const cardFile = async () => new File([await cardBlob()], 'Invitation_' + (cardRec?.name || 'FMT').replace(/[^\p{L}\p{N}]+/gu, '_') + '_' + cardRec?.code + '.png', { type: 'image/png' });
$('qrShare').addEventListener('click', async () => {
  if (!cardRec) return;
  const file = await cardFile();
  const text = 'Bonjour ' + cardRec.name + ', voici votre invitation pour le Concert pour Fardati du 2 janvier. Présentez ce code à l\'entrée. Merci pour votre soutien. Fondation Mbae Trambwe';
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); } catch {}
  } else { download(file); toast('Image enregistrée : envoyez-la depuis votre galerie.'); }
});
$('qrSave').addEventListener('click', async () => { if (cardRec) download(await cardFile()); });
function download(file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function hUsed(code) { let k = 0; for (const id of st.scans.keys()) if (id.startsWith(code + '-')) k++; return k; }
function drawHon() {
  const q = $('hSearch').value.trim().toLowerCase();
  const all = [...st.hon.values()].sort((a, b) => b.at - a.at);
  const list = q ? all.filter(h => (h.name || '').toLowerCase().includes(q) || (h.code || '').toLowerCase().includes(q)) : all;
  const sum = all.reduce((s, h) => s + (+h.amount || 0), 0);
  $('hCount').textContent = all.length ? '· ' + all.length + ' · ' + kmf(sum) : '';
  $('hList').innerHTML = list.length ? list.map(h => {
    const used = hUsed(h.code);
    return `<li><span><b>${esc(h.name)}</b> <span class="tag h">${esc(h.code)}</span><br><small class="muted">${kmf(h.amount)} · ${h.places} place${h.places > 1 ? 's' : ''}${used ? ' · ' + used + ' entré' + (used > 1 ? 's' : '') : ''} · noté par ${esc(h.by)}</small></span>
      <span style="display:flex;gap:6px"><button type="button" class="btn ghost" style="min-height:40px" data-qr="${esc(h.code)}">QR</button>${isSup() ? `<button type="button" class="btn danger" style="min-height:40px" data-hdel="${esc(h.code)}">Suppr.</button>` : ''}</span></li>`;
  }).join('') : '<li class="muted">' + (q ? 'Aucun résultat.' : 'Aucun invité d\'honneur pour l\'instant.') + '</li>';
}
$('hSearch').addEventListener('input', drawHon);
$('hList').addEventListener('click', e => {
  const q = e.target.closest('button[data-qr]');
  if (q) { const h = st.hon.get(q.dataset.qr); if (h) drawCard(h); return; }
  const d = e.target.closest('button[data-hdel]'); if (!d) return;
  if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'Sûr ?'; setTimeout(() => { d.dataset.sure = ''; d.textContent = 'Suppr.'; }, 4000); return; }
  const code = d.dataset.hdel;
  deleteDoc(R('honneur', code)).then(() => { st.hon.delete(code); drawHon(); toast('Invité supprimé.'); }).catch(e2 => toast(denied(e2) ? 'Réservé aux superviseurs.' : 'Suppression impossible : vérifiez la connexion.'));
});

/* ---------- ENTRÉE : présence (dedans / sorti) ---------- */
// Un billet entré est « dedans ». À la sortie on le note « sorti » ; au retour il redevient « dedans ».
// Un billet déjà dedans ne peut pas faire entrer une deuxième personne.
let doorMode = 'in';
const READY = () => showRes('inRes', '', 'Prêt', doorMode === 'in' ? 'Scannez un billet ou un QR d\'invité d\'honneur.' : 'Mode sortie : scannez le billet de la personne qui sort.');
function setDoor(m) {
  doorMode = m; document.body.classList.toggle('door-out', m === 'out');
  document.querySelectorAll('#doorMode button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  $('doorScanTxt').textContent = m === 'in' ? 'Scanner à l\'entrée' : 'Scanner une sortie';
  $('doorValid').textContent = m === 'in' ? 'Valider' : 'Sortie';
  READY();
}
$('doorMode').addEventListener('click', e => { const b = e.target.closest('button[data-m]'); if (b) setDoor(b.dataset.m); });
const isInside = id => { const p = st.presence.get(id); return p ? p.dedans !== false : st.scans.has(id); };
async function refreshPresence(id) {
  if (!isOnline()) return;
  try { const s = await timeout(getDoc(R('presence', id)), 4000); if (s.exists()) st.presence.set(id, s.data()); } catch {}
}
async function movePresence(id, toInside, label) {
  const at = Date.now(), ref = R('presence', id);
  const rec = { dedans: toInside, at, by: myName(), uid: st.uid };
  const mv = { id, kind: toInside ? 'retour' : 'sortie', label, at, by: myName(), uid: st.uid };
  if (isOnline()) {
    try {
      const res = await timeout(runTransaction(db, async tx => {
        const s = await tx.get(ref);
        const cur = s.exists() ? s.data().dedans !== false : true;
        if (cur === toInside) return { conflict: true, d: s.exists() ? s.data() : null };
        tx.set(ref, { ...rec, n: ((s.exists() && s.data().n) || 0) + 1 });
        tx.set(R('mouvements', id + '-' + at), mv);
        return { ok: true };
      }), 6000);
      if (res.conflict) { if (res.d) st.presence.set(id, res.d); return res; }
      st.presence.set(id, rec); st.mouv.set(id + '-' + at, mv); drawEntree(); return { ok: true };
    } catch (e) { if (denied(e)) return { denied: true }; }
  }
  if (isInside(id) === toInside) return { conflict: true, d: st.presence.get(id) };
  setDoc(ref, rec).catch(() => {}); setDoc(R('mouvements', id + '-' + at), mv).catch(() => {});
  st.presence.set(id, rec); st.mouv.set(id + '-' + at, mv); drawEntree();
  return { ok: true, offline: true };
}
// Retour d'une personne sortie : on exige le tampon sur la main
async function returnFlow(id, label) {
  await refreshPresence(id);
  const p = st.presence.get(id);
  if (isInside(id)) {
    showRes('inRes', 'bad', 'Déjà à l\'intérieur', label + ' est déjà dedans' + (p ? ' depuis ' + hm(p.at) : '') + '. Pour ressortir et revenir, il faut d\'abord scanner la sortie.');
    return;
  }
  showRes('inRes', 'warn', 'Retour · ' + label, 'Sorti à ' + (p ? hm(p.at) : '?') + '. Vérifiez le tampon sur la main avant de laisser entrer.', [
    { label: 'Tampon vérifié · entrer', run: async () => {
      const r = await movePresence(id, true, label);
      if (r.ok) showRes('inRes', 'ok', 'Retour validé', label + (r.offline ? ' · hors ligne' : ''));
      else if (r.denied) showRes('inRes', 'bad', 'Refusé', 'Accès refusé.');
      else showRes('inRes', 'bad', 'Déjà à l\'intérieur', label + ' vient d\'être validé sur un autre téléphone.');
    } },
    { label: 'Pas de tampon · refuser', run: () => showRes('inRes', 'bad', 'Retour refusé', label + ' · pas de tampon') }
  ]);
}
async function exitScan(raw) {
  const n = normalize(raw); if (!n) return;
  let id, label;
  if (n.kind === 'h') {
    let h = st.hon.get(n.code);
    if (!h && isOnline()) { try { const s = await timeout(getDoc(R('honneur', n.code)), 4000); if (s.exists()) { h = s.data(); st.hon.set(n.code, h); } } catch {} }
    if (!h) { showRes('inRes', 'bad', 'Invitation inconnue', 'Le code ' + n.code + ' n\'existe pas.'); return; }
    const places = +h.places || 1;
    for (let i = 1; i <= places; i++) await refreshPresence(n.code + '-' + i);
    let slot = 0;
    for (let i = 1; i <= places; i++) if (st.scans.has(n.code + '-' + i) && isInside(n.code + '-' + i)) { slot = i; break; }
    if (!slot) { showRes('inRes', 'warn', 'Personne à l\'intérieur', h.name + ' : aucune place de cette invitation n\'est dedans.'); return; }
    id = n.code + '-' + slot; label = h.name + (places > 1 ? ' (place ' + slot + ')' : '');
  } else {
    id = n.code; label = 'N° ' + n.code;
    if (!st.scans.has(id) && isOnline()) { try { const s = await timeout(getDoc(R('scans', id)), 4000); if (s.exists()) st.scans.set(id, s.data()); } catch {} }
    if (!st.scans.has(id)) { showRes('inRes', 'warn', 'Jamais entré', label + ' n\'a pas été scanné à l\'entrée.'); return; }
    await refreshPresence(id);
    if (!isInside(id)) { const p = st.presence.get(id); showRes('inRes', 'warn', 'Déjà sorti', label + ' est noté sorti depuis ' + (p ? hm(p.at) : '?') + '.'); return; }
  }
  const r = await movePresence(id, false, label);
  if (r.ok) showRes('inRes', 'warn', 'Sortie notée', label + '. Au retour : billet scanné ET tampon vérifié.' + (r.offline ? ' (hors ligne)' : ''));
  else if (r.denied) showRes('inRes', 'bad', 'Sortie non enregistrée', 'Les sorties ne sont pas encore activées côté serveur. Prévenez un superviseur.');
  else showRes('inRes', 'warn', 'Déjà sorti', label + ' vient d\'être noté sorti sur un autre téléphone.');
}

/* ---------- ENTRÉE ---------- */
async function enter(raw) {
  const n = normalize(raw); if (!n) return;
  if (n.kind === 'h') return enterHonneur(n.code);
  const code = n.code;
  if (!known(code)) { showRes('inRes', 'warn', 'Billet inconnu', 'N° ' + code + ' ne fait pas partie des billets prévus.'); return; }
  if (st.scans.has(code)) return returnFlow(code, 'N° ' + code);
  let v = st.ventes.get(code);
  if (!v && isOnline()) { try { const s = await timeout(getDoc(R('ventes', code)), 4000); if (s.exists()) { v = s.data(); st.ventes.set(code, v); } } catch {} }
  if (!v) {
    const t = isVip(code) ? 'vip' : 'surplace';
    showRes('inRes', 'warn', 'Billet non enregistré', 'N° ' + code + ' n\'a pas été noté comme vendu.', [
      ...((t === 'vip' ? canSellVip() : !isVipSeller()) ? [{ label: 'Vendu ici · ' + kmf(st.cfg[TYPES[t].prix]), run: async () => { if (await sell(code, { type: t, box: 'inRes' }) !== false) admit(code, { type: t }); } }] : []),
      { label: 'Laisser entrer', run: () => admit(code, { type: null, nonVendu: true }) },
      { label: 'Refuser', run: () => showRes('inRes', '', 'Entrée refusée', 'N° ' + code) }
    ]);
    return;
  }
  admit(code, { type: v.type });
}
async function admit(id, extra) {
  const rec = { code: id, at: Date.now(), by: myName(), uid: st.uid, ...extra };
  const ref = R('scans', id);
  let offline = true;
  if (isOnline()) {
    try {
      const prev = await timeout(runTransaction(db, async tx => {
        const s = await tx.get(ref); if (s.exists()) return s.data();
        tx.set(ref, rec); return null;
      }), 6000);
      if (prev) { st.scans.set(id, prev); returnFlow(id, extra.honneur ? extra.name + (extra.places > 1 ? ' (place ' + extra.slot + ')' : '') : 'N° ' + id); return 'retour'; }
      offline = false;
    } catch (e) { if (denied(e)) { showRes('inRes', 'bad', 'Déjà entré', id); return false; } }
  }
  if (offline) setDoc(ref, rec).catch(() => conflict('scans', id, rec));
  // présence notée à part : si elle échoue, l'entrée reste valable (un billet entré compte comme « dedans »)
  setDoc(R('presence', id), { dedans: true, at: rec.at, by: rec.by, uid: st.uid, n: 0 }).catch(() => {});
  st.scans.set(id, rec); st.presence.set(id, { dedans: true, at: rec.at, by: rec.by }); drawEntree();
  const vip = extra.type === 'vip', hon = !!extra.honneur;
  const title = hon ? 'Invité d\'honneur' : vip ? 'VIP · Entrée validée' : 'Entrée validée';
  const sub = (hon ? extra.name + ' · place ' + extra.slot + '/' + extra.places : 'N° ' + id + (extra.type ? ' · ' + TYPES[extra.type].label : ' · vente non notée')) + (offline ? ' · hors ligne' : '');
  showRes('inRes', vip || hon ? 'vipc' : 'ok', title, sub);
  return true;
}
async function enterHonneur(code) {
  let h = st.hon.get(code);
  if (!h && isOnline()) { try { const s = await timeout(getDoc(R('honneur', code)), 4000); if (s.exists()) { h = s.data(); st.hon.set(code, h); } } catch {} }
  if (!h) { showRes('inRes', 'bad', 'Invitation inconnue', 'Le code ' + code + ' n\'existe pas.'); return; }
  const places = +h.places || 1;
  if (isOnline()) {
    try {
      const snaps = await timeout(Promise.all(Array.from({ length: places }, (_, i) => getDocFromServer(R('scans', code + '-' + (i + 1))))), 5000);
      snaps.forEach((s, i) => { if (s.exists()) st.scans.set(code + '-' + (i + 1), s.data()); });
    } catch {}
  }
  let slot = 0;
  for (let i = 1; i <= places; i++) if (!st.scans.has(code + '-' + i)) { slot = i; break; }
  if (!slot) {
    // toutes les places sont déjà entrées : retour possible seulement pour une place notée « sortie »
    for (let i = 1; i <= places; i++) await refreshPresence(code + '-' + i);
    for (let i = 1; i <= places; i++) if (!isInside(code + '-' + i)) return returnFlow(code + '-' + i, h.name + (places > 1 ? ' (place ' + i + ')' : ''));
    showRes('inRes', 'bad', 'Déjà à l\'intérieur', h.name + ' · ' + (places > 1 ? 'les ' + places + ' places sont dedans' : 'déjà dedans') + '. Pour ressortir et revenir, il faut d\'abord scanner la sortie.');
    return;
  }
  const ok = await admit(code + '-' + slot, { honneur: code, name: h.name, slot, places });
  if (ok === false && slot < places) enterHonneur(code);
}
$('fIn').addEventListener('submit', e => { e.preventDefault(); const v = $('inCode').value; $('inCode').value = ''; doorMode === 'in' ? enter(v) : exitScan(v); });
$('inCode').addEventListener('input', () => { const v = $('inCode').value; if (/^\d{4}$/.test(v) || /^H[A-Z0-9]{5}$/i.test(v) || /^V\d{3}$/i.test(v)) $('fIn').requestSubmit(); });

function drawEntree() {
  const n = st.scans.size;
  let expected = st.ventes.size; for (const h of st.hon.values()) expected += +h.places || 1;
  let out = 0; for (const id of st.scans.keys()) if (!isInside(id)) out++;
  $('nIn').textContent = n;
  $('barIn').style.width = expected ? Math.min(100, n / expected * 100) + '%' : '0';
  let vip = 0, hon = 0, nv = 0; for (const s of st.scans.values()) { if (s.honneur) hon++; else if (s.type === 'vip') vip++; if (s.nonVendu) nv++; }
  $('inDetail').textContent = (expected ? 'sur ' + expected + ' attendus · ' : '') + 'à l\'intérieur maintenant : ' + (n - out) + (out ? ' · sortis : ' + out : '') + ' · VIP ' + vip + ' · honneur ' + hon + (nv ? ' · ventes non notées ' + nv : '');
  const ev = [...st.scans.entries()].map(([id, s]) => ({ at: s.at, by: s.by, html: `<b>${s.honneur ? esc(s.name) : 'N° ' + esc(id)}</b> ${s.honneur ? '<span class="tag h">Honneur</span>' : s.type === 'vip' ? '<span class="tag vip">VIP</span>' : s.nonVendu ? '<span class="tag">non noté</span>' : ''}` }))
    .concat([...st.mouv.values()].map(m => ({ at: m.at, by: m.by, html: `<b>${esc(m.label || m.id)}</b> <span class="tag ${m.kind === 'sortie' ? '' : 's'}">${m.kind === 'sortie' ? 'Sortie' : 'Retour'}</span>` })))
    .sort((a, b) => b.at - a.at).slice(0, 20);
  $('inLog').innerHTML = ev.length ? ev.map(e => `<li><span>${e.html}</span><span class="muted">${hm(e.at)} · ${esc(e.by)}</span></li>`).join('') : '<li class="muted">Aucun passage pour l\'instant.</li>';
}

/* ---------- scanner caméra ---------- */
let stream = null, reader = null, loopT = null, lastCode = '', lastAt = 0, scanMode = 'entree';
function onCode(text) {
  if (pending) return;
  const n = normalize(text); const now = Date.now();
  if (!n || (n.code === lastCode && now - lastAt < 3500)) return;
  lastCode = n.code; lastAt = now;
  if (scanMode === 'vendre') sell(n.code); else if (doorMode === 'out') exitScan(text); else enter(text);
}
// Caméra en Full HD + mise au point continue : les QR des billets sont petits (1,5 cm), il faut assez de pixels
let decoder = null;
function makeDecoder() {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const hints = new Map();
  hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.QR_CODE, ZXing.BarcodeFormat.CODE_128]);
  hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
  const zx = new ZXing.MultiFormatReader(); zx.setHints(hints);
  let flip = 0;
  return function decode(video) {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw || !vh) return null;
    flip = (flip + 1) % 3;
    // 2 fois sur 3 : le carré central (le cadre affiché) à pleine résolution ; 1 fois sur 3 : l'image entière
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (flip) { const c = Math.round(Math.min(vw, vh) * 0.75); sx = (vw - c) / 2; sy = (vh - c) / 2; sw = sh = c; }
    const k = Math.min(1, 1000 / Math.max(sw, sh));
    canvas.width = Math.round(sw * k); canvas.height = Math.round(sh * k);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    try {
      const bmp = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(canvas)));
      return zx.decodeWithState(bmp).getText();
    } catch { return null; } finally { zx.reset(); }
  };
}
async function openScan(mode) {
  scanMode = mode; pending = null; beep(true);
  $('scanHint').textContent = (mode === 'vendre' ? 'Vente ' + TYPES[saleType].label : doorMode === 'out' ? 'SORTIE' : 'Entrée') + ' · QR dans le cadre, à 15-20 cm';
  $('scanner').classList.remove('hidden');
  const video = $('video');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    video.setAttribute('playsinline', ''); video.muted = true; video.srcObject = stream; await video.play();
    const track = stream.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    } catch {}
    // Détecteur intégré au téléphone (Android) s'il sait lire les QR, sinon lecture par ZXing (iPhone)
    const formats = window.BarcodeDetector && BarcodeDetector.getSupportedFormats ? await BarcodeDetector.getSupportedFormats().catch(() => []) : [];
    const det = formats.includes('qr_code') ? new BarcodeDetector({ formats: formats.includes('code_128') ? ['qr_code', 'code_128'] : ['qr_code'] }) : null;
    if (!det && !window.ZXing) throw new Error('no-lib');
    decoder = decoder || (window.ZXing ? makeDecoder() : null);
    const tick = async () => {
      if (!stream) return;
      let text = null;
      if (det) { try { const r = await det.detect(video); if (r[0]) text = r[0].rawValue; } catch {} }
      if (!text && decoder && (!det || Math.random() < 0.3)) text = decoder(video);
      if (text) onCode(text);
      loopT = setTimeout(tick, det ? 100 : 60);
    };
    tick();
  } catch (e) {
    closeScan();
    toast(e && e.name === 'NotAllowedError' ? 'Autorisez l\'accès à la caméra dans les réglages du navigateur.' : 'Caméra indisponible : tapez le numéro.');
  }
}
function closeScan() {
  clearTimeout(loopT); pending = null;
  if (reader) { try { reader.reset(); } catch {} reader = null; }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  $('video').srcObject = null; $('flash').classList.remove('show');
  $('scanner').classList.add('hidden');
}
document.querySelectorAll('[data-scan]').forEach(b => b.addEventListener('click', () => openScan(b.dataset.scan)));
$('closeScan').addEventListener('click', closeScan);
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('scanner').classList.contains('hidden')) closeScan(); });

/* ---------- BILAN (visible par toute l'équipe, modifiable par les superviseurs) ---------- */
let bilanBusy = false, lastSold = new Map();
async function loadBilan() {
  if (bilanBusy) return; bilanBusy = true;
  $('bilanAt').textContent = 'Chargement…';
  try {
    const get = name => (isOnline() ? timeout(getDocsFromServer(C(name)), 10000) : getDocs(C(name))).catch(() => getDocs(C(name)));
    const [v, h, r, p, nIn] = await Promise.all([get('ventes'), get('honneur'), get('recettes'), get('dotations'),
      isOnline() ? timeout(getCountFromServer(C('scans')), 8000).then(c => c.data().count).catch(() => null) : Promise.resolve(null)]);
    const ventes = v.docs.map(d => d.data());
    st.rec = new Map(r.docs.map(d => [d.id, d.data()]));
    const dots = p.docs.map(d => ({ id: d.id, ...d.data() }));
    for (const d of h.docs) st.hon.set(d.id, d.data());
    const by = t => ventes.filter(x => x.type === t);
    const sum = a => a.reduce((s, x) => s + (+x.prix || +x.amount || 0), 0);
    const pre = by('prevente'), vip = by('vip'), sur = by('surplace');
    const hon = h.docs.map(d => d.data()), oth = [...st.rec.values()];
    $('bPre').textContent = pre.length + ' · ' + kmf(sum(pre));
    $('bVip').textContent = vip.length + (vipTotal() ? '/' + vipTotal() : '') + ' · ' + kmf(sum(vip));
    $('bSur').textContent = sur.length + ' · ' + kmf(sum(sur));
    $('bHon').textContent = hon.length + ' · ' + kmf(sum(hon));
    $('bOth').textContent = kmf(sum(oth));
    $('bIn').textContent = nIn === null ? String(st.scans.size || '–') : String(nIn);
    $('bTot').textContent = kmf(sum(ventes) + sum(hon) + sum(oth));
    const [remSnap, teamSnap] = await Promise.all([get('remises'), get('vendeurs')]);
    st.team = new Map(teamSnap.docs.map(d => [d.id, d.data()]));
    const people = new Map();
    const person = (uid, name) => {
      const k = uid || name;
      if (!people.has(k)) { const t = st.team.get(uid); people.set(k, newPerson(uid, t?.name || name, t?.role)); }
      return people.get(k);
    };
    // Tous les membres actifs de l'équipe (vendeurs et vendeur VIP) figurent dans la liste, même sans vente
    // Les superviseurs qui vendent aussi ont leur fiche : visible de tous dès qu'ils ont une activité,
    // et toujours visible pour les superviseurs, pour pouvoir leur confier des billets
    // Un superviseur n'a une fiche que s'il a une activité (billets confiés, ventes, enveloppes, remises)
    for (const [uid, t] of st.team) if (t.actif && t.role !== 'sup') person(uid, t.name);
    for (const x of ventes) { const pp = person(x.uid, x.by); addSale(pp, x); pp.hist.push({ kind: 'sale', ...x }); }
    for (const x of hon) addEnv(person(x.uid, x.by), x);
    for (const x of remSnap.docs.map(d => ({ id: d.id, ...d.data() }))) { const pp = person(x.uid, x.name); addRemise(pp, x); pp.hist.push({ kind: 'rem', ...x }); }
    for (const d of dots) { const pp = person(d.uid, d.name); pp.confies += +d.count || 0; pp.hist.push({ kind: 'dot', ...d }); }
    // une fiche de superviseur sans rien dedans (par exemple après suppression d'une erreur) disparaît
    for (const [k, pp] of people) { const t = st.team.get(pp.uid); if (t?.role === 'sup' && !totalOf(pp) && !pp.remis && !pp.confies && !pp.hist.length && !(pp.prevente.n + pp.surplace.n + pp.vip.n + pp.hon.n)) people.delete(k); }
    drawDotWho();
    const confies = dots.reduce((a, d) => a + (+d.count || 0), 0), total = numTotal() + vipTotal();
    $('bStock').innerHTML = `<div class="kpi"><small>Billets imprimés</small><b>${total}</b></div><div class="kpi"><small>Confiés aux vendeurs</small><b>${confies}</b></div>
      <div class="kpi"><small>Vendus</small><b>${ventes.length}</b></div><div class="kpi"><small>Pas encore distribués</small><b>${Math.max(0, total - confies)}</b></div>`;
    const sup = isSup();
    $('bSellers').innerHTML = people.size ? [...people.values()]
      .sort((a, b) => (totalOf(b) - b.remis) - (totalOf(a) - a.remis) || totalOf(b) - totalOf(a) || a.name.localeCompare(b.name))
      .map(p => personCard(p, { remiseBtn: sup })).join('') : '<p class="muted">Aucun membre pour l\'instant.</p>';
    lastSold = new Map();
    for (const x of ventes) { if (!x.pack) continue; lastSold.set(x.pack, (lastSold.get(x.pack) || 0) + 1); }
    drawRec();
    $('bilanAt').textContent = 'Mis à jour à ' + hm(Date.now()) + (isOnline() ? '' : ' · hors ligne, chiffres partiels');
  } catch { $('bilanAt').textContent = 'Chargement impossible : vérifiez la connexion.'; }
  bilanBusy = false;
}
$('bilanRefresh').addEventListener('click', loadBilan);
function drawDotWho() {
  const cur = $('dotWho').value;
  $('dotWho').innerHTML = '<option value="">Choisir…</option>' + [...st.team.entries()].filter(([, t]) => t.actif)
    .sort((a, b) => a[1].name.localeCompare(b[1].name))
    .map(([uid, t]) => `<option value="${esc(uid)}"${uid === cur ? ' selected' : ''}>${esc(t.name)}${t.role !== 'vendeur' ? ' (' + (ROLES[t.role] || '') + ')' : ''}</option>`).join('');
}
$('fDot').addEventListener('submit', async e => {
  e.preventDefault();
  const uid = $('dotWho').value, t = st.team.get(uid), count = Math.round(+$('dotN').value || 0);
  if (!uid || !t) { toast('Choisissez la personne.'); return; }
  if (!count) { $('dotN').focus(); return; }
  try {
    await timeout(setDoc(R('dotations', 'd' + Date.now()), { uid, name: t.name, count, at: Date.now(), by: myName(), byUid: st.uid }), 8000);
    toast((count > 0 ? count + ' billets confiés à ' : -count + ' billets rendus par ') + t.name + '.'); $('dotWho').value = ''; loadBilan();
  } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Non enregistré : vérifiez la connexion.'); }
});
$('bSellers').addEventListener('click', async e => {
  const can = e.target.closest('button[data-cancel]');
  if (can) {
    if (can.dataset.sure !== '1') { can.dataset.sure = '1'; can.textContent = 'Confirmer'; return; }
    const code = can.dataset.cancel;
    try {
      const snap = await timeout(getDocFromServer(R('ventes', code)), 6000);
      if (!snap.exists()) { toast('Cette vente a déjà été annulée.'); loadBilan(); return; }
      const b = writeBatch(db);
      b.set(R('annulations', code + '-' + Date.now()), { ...snap.data(), annuleLe: Date.now(), annulePar: myName(), uidAnnule: st.uid });
      b.delete(R('ventes', code));
      await timeout(b.commit(), 8000);
      toast('Vente du N° ' + code + ' annulée. Elle reste dans l\'historique des annulations.'); loadBilan();
    } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Annulation impossible : vérifiez la connexion.'); }
    return;
  }
  const del = e.target.closest('button[data-delh]');
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'Confirmer'; return; }
    const [kind, id] = del.dataset.delh.split(':');
    try { await timeout(deleteDoc(R(kind === 'dot' ? 'dotations' : 'remises', id)), 8000); toast('Enregistrement supprimé.'); loadBilan(); }
    catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Suppression impossible : vérifiez la connexion.'); }
    return;
  }
  const b = e.target.closest('button[data-remise]'); if (!b) return;
  const raw = prompt('Argent remis par ' + b.dataset.name + ' (KMF) :', b.dataset.reste > 0 ? b.dataset.reste : '');
  const amount = Math.round(+String(raw || '').replace(/\s/g, ''));
  if (!amount || amount <= 0) return;
  try {
    await timeout(setDoc(R('remises', 'm' + Date.now()), { uid: b.dataset.remise, name: b.dataset.name, amount, at: Date.now(), by: myName(), byUid: st.uid }), 8000);
    toast('Remise de ' + kmf(amount) + ' enregistrée pour ' + b.dataset.name + '.'); loadBilan();
  } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Non enregistré : vérifiez la connexion.'); }
});
$('fr').addEventListener('submit', e => {
  e.preventDefault();
  const amt = Math.max(0, +$('rAmt').value || 0); if (!amt) { $('rAmt').focus(); return; }
  const id = 'r' + Date.now();
  const rec = { kind: $('rKind').value, amount: amt, note: $('rNote').value.trim(), at: Date.now(), by: myName(), uid: st.uid };
  setDoc(R('recettes', id), rec).then(() => { $('rAmt').value = ''; $('rNote').value = ''; toast('Recette ajoutée.'); loadBilan(); })
    .catch(e2 => toast(denied(e2) ? 'Réservé aux superviseurs.' : 'Non enregistré : vérifiez la connexion.'));
});
function drawRec() {
  const recs = [...st.rec.entries()].sort((a, b) => b[1].at - a[1].at);
  $('rList').innerHTML = recs.length ? recs.map(([id, r]) => `<li><span><b>${esc(r.kind)}</b> · ${kmf(r.amount)}${r.note ? ' · ' + esc(r.note) : ''}<br><small class="muted">${dhm(r.at)} · noté par ${esc(r.by)}</small></span>${isSup() ? `<button type="button" class="btn danger" style="min-height:40px" data-del="${esc(id)}">Supprimer</button>` : ''}</li>`).join('') : '<li class="muted">Aucune autre recette.</li>';
}
$('rList').addEventListener('click', e => {
  const b = e.target.closest('button[data-del]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirmer'; return; }
  deleteDoc(R('recettes', b.dataset.del)).then(loadBilan).catch(e2 => toast(denied(e2) ? 'Réservé aux superviseurs.' : 'Suppression impossible.'));
});

/* ---------- RÉGLAGES ---------- */
const CFG = [['pPre', 'prixPrevente'], ['pSur', 'prixSurPlace'], ['pVip', 'prixVip'], ['nbB', 'nbBillets'], ['nbV', 'nbVip']];
function drawCfg() {
  for (const [id, k] of CFG) if ($(id) !== document.activeElement) $(id).value = st.cfg[k];
  $('priceInfo').textContent = 'Prévente ' + kmf(st.cfg.prixPrevente) + ' · Sur place ' + kmf(st.cfg.prixSurPlace) + ' · VIP ' + kmf(st.cfg.prixVip);
  drawTypes(); drawList();
}
function drawList() {
  const n = numTotal(), v = vipTotal();
  const txt = n + ' billets normaux (0001 à ' + pad(n) + ')' + (v ? ' et ' + v + ' billets VIP (V001 à V' + String(v).padStart(3, '0') + ')' : ', pas encore de billets VIP') + '.' + (st.codes ? ' Plus ' + st.codes.size + ' codes importés par CSV.' : '');
  $('listInfo').textContent = txt; $('listInfo2').textContent = txt;
}
for (const [id, k] of CFG) {
  $(id).addEventListener('change', async () => {
    const val = Math.max(0, +$(id).value || 0);
    try { await timeout(setDoc(R('config', 'main'), { [k]: val }, { merge: true }), 10000); st.cfg = { ...st.cfg, [k]: val }; drawCfg(); toast('Enregistré.'); }
    catch (err) { $(id).value = st.cfg[k]; toast(denied(err) ? 'Réservé aux superviseurs.' : 'Non enregistré : vérifiez la connexion.'); }
  });
}
$('csvBtn').addEventListener('click', () => $('csv').click());
$('csv').addEventListener('change', async () => {
  const file = $('csv').files[0]; $('csv').value = '';
  if (!file) return;
  const lines = (await file.text()).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) { toast('Fichier vide.'); return; }
  const sep = lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map(h => h.replace(/"/g, '').trim().toLowerCase());
  let col = head.findIndex(h => h.includes('code'));
  const rows = col >= 0 ? lines.slice(1) : lines;
  if (col < 0) col = 0;
  const codes = [...new Set(rows.map(l => normalize((l.split(sep)[col] || '').replace(/"/g, ''))).filter(x => x && x.kind === 't').map(x => x.code))].sort();
  if (!codes.length) { toast('Aucun code trouvé dans ce fichier.'); return; }
  const merged = [...new Set([...(st.codes || []), ...codes])].sort();
  try {
    await timeout(setDoc(R('config', 'billets'), { codes: merged, count: merged.length, importedAt: Date.now(), by: myName(), file: file.name }), 10000);
    toast(codes.length + ' billets importés (' + merged.length + ' au total).');
  } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Import impossible : vérifiez la connexion.'); }
});

/* ---------- équipe (superviseurs) ---------- */
let newCodeTxt = '';
$('fTeam').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('tName').value.trim(), role = $('tRole').value;
  if (!name) return;
  if (!isOnline()) { toast('Il faut du réseau pour créer un code.'); return; }
  const btn = e.submitter || $('fTeam').querySelector('button'); btn.disabled = true;
  const code = randCode(8);
  // Compte créé sur une instance à part, pour ne pas déconnecter le superviseur
  const helper = initializeApp(firebaseConfig, 'creation-' + Date.now());
  const hAuth = getAuth(helper);
  try {
    const cred = await createUserWithEmailAndPassword(hAuth, await emailOf(code), code);
    await timeout(setDoc(R('vendeurs', cred.user.uid), { name, role, actif: true, at: Date.now(), by: myName() }), 10000);
    await signOut(hAuth);
    $('tName').value = ''; $('tRole').value = 'vendeur';
    newCodeTxt = 'Bonjour ' + name + ', voici ton code personnel pour l\'appli du Concert pour Fardati : ' + code + '\nLien : ' + location.origin + location.pathname + '\nGarde-le pour toi, il est à ton nom.';
    $('ncName').textContent = name + ' · ' + ROLES[role];
    $('ncCode').textContent = code;
    $('newCode').classList.remove('hidden');
    $('newCode').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {
    toast(denied(err) ? 'Réservé aux superviseurs.' : 'Création impossible : réessayez.');
  } finally { btn.disabled = false; }
});
$('ncShare').addEventListener('click', async () => {
  if (!newCodeTxt) return;
  if (navigator.share) { try { await navigator.share({ text: newCodeTxt }); return; } catch {} }
  try { await navigator.clipboard.writeText(newCodeTxt); toast('Message copié : collez-le dans WhatsApp.'); } catch { toast('Copiez le code à la main.'); }
});
function drawTeam() {
  const list = [...st.team.entries()].sort((a, b) => (b[1].actif - a[1].actif) || a[1].name.localeCompare(b[1].name));
  $('teamList').innerHTML = list.length ? list.map(([uid, m]) => `<li><span><b>${esc(m.name)}</b> <span class="tag ${m.role === 'sup' ? 'h' : ''}">${ROLES[m.role] || m.role}</span>${m.actif ? '' : ' <span class="tag">désactivé</span>'}<br><small class="muted">créé le ${dhm(m.at)} par ${esc(m.by)}</small></span>
    ${uid === st.uid ? '<small class="muted">vous</small>' : `<button type="button" class="btn ${m.actif ? 'danger' : 'ghost'}" style="min-height:40px" data-tog="${esc(uid)}">${m.actif ? 'Désactiver' : 'Réactiver'}</button>`}</li>`).join('') : '<li class="muted">Aucun membre.</li>';
}
$('teamList').addEventListener('click', e => {
  const b = e.target.closest('button[data-tog]'); if (!b) return;
  const m = st.team.get(b.dataset.tog); if (!m) return;
  if (m.actif && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirmer'; return; }
  setDoc(R('vendeurs', b.dataset.tog), { actif: !m.actif }, { merge: true })
    .then(() => toast(m.name + (m.actif ? ' ne peut plus se connecter.' : ' peut de nouveau se connecter.')))
    .catch(e2 => toast(denied(e2) ? 'Réservé aux superviseurs.' : 'Non enregistré : vérifiez la connexion.'));
});

$('fCancel').addEventListener('submit', async e => {
  e.preventDefault();
  const n = normalize($('cancelCode').value); if (!n || n.kind !== 't') return;
  try {
    const s = await timeout(getDocFromServer(R('ventes', n.code)), 6000);
    if (!s.exists()) { toast('Le N° ' + n.code + ' n\'est pas enregistré comme vendu.'); return; }
    const v = s.data();
    if (!confirm('Annuler la vente du N° ' + n.code + ' (' + TYPES[v.type]?.label + ', ' + kmf(v.prix) + ', vendu par ' + v.by + ') ?')) return;
    const b = writeBatch(db);
    b.set(R('annulations', n.code + '-' + Date.now()), { ...v, annuleLe: Date.now(), annulePar: myName(), uidAnnule: st.uid });
    b.delete(R('ventes', n.code));
    await timeout(b.commit(), 8000);
    $('cancelCode').value = ''; toast('Vente du N° ' + n.code + ' annulée. Elle reste dans l\'historique.');
  } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Annulation impossible : vérifiez la connexion.'); }
});

$('fCancelIn').addEventListener('submit', async e => {
  e.preventDefault();
  const n = normalize($('cancelInCode').value); if (!n) return;
  let ids = [n.code];
  if (n.kind === 'h') {                                  // invitation : toutes ses places
    let h = st.hon.get(n.code);
    try { if (!h) { const s = await timeout(getDoc(R('honneur', n.code)), 5000); if (s.exists()) h = s.data(); } } catch {}
    ids = Array.from({ length: +(h?.places) || 1 }, (_, i) => n.code + '-' + (i + 1));
  }
  try {
    const found = (await timeout(Promise.all(ids.map(id => getDocFromServer(R('scans', id)))), 6000)).filter(s => s.exists());
    if (!found.length) { toast(n.code + ' n\'a pas d\'entrée enregistrée.'); return; }
    if (!confirm('Annuler l\'entrée de ' + n.code + ' (avec ses sorties et retours) ? La vente reste enregistrée.')) return;
    const b = writeBatch(db);
    for (const id of ids) {
      b.delete(R('scans', id)); b.delete(R('presence', id));
      const mv = await timeout(getDocsFromServer(query(C('mouvements'), where('id', '==', id))), 6000);
      mv.docs.forEach(d => b.delete(d.ref));
    }
    await timeout(b.commit(), 8000);
    ids.forEach(id => { st.scans.delete(id); st.presence.delete(id); for (const [k, m] of st.mouv) if (m.id === id) st.mouv.delete(k); });
    drawEntree(); $('cancelInCode').value = '';
    toast('Entrée de ' + n.code + ' annulée. Le billet peut de nouveau entrer.');
  } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Annulation impossible : vérifiez la connexion.'); }
});

let resetArm = 0;
const RESET_TXT = 'Effacer les entrées et les ventes de test';
$('resetBtn').addEventListener('click', async () => {
  if (Date.now() - resetArm > 4000) { resetArm = Date.now(); $('resetBtn').textContent = 'Appuyez encore pour confirmer'; setTimeout(() => $('resetBtn').textContent = RESET_TXT, 4000); return; }
  $('resetBtn').textContent = 'Effacement…';
  try {
    for (const name of ['scans', 'ventes', 'doublons', 'annulations', 'remises', 'dotations', 'presence', 'mouvements']) {
      const snap = await getDocsFromServer(C(name));
      let batch = writeBatch(db), n = 0;
      for (const d of snap.docs) { batch.delete(d.ref); if (++n % 400 === 0) { await batch.commit(); batch = writeBatch(db); } }
      await batch.commit();
    }
    st.scans.clear(); st.presence.clear(); st.mouv.clear(); st.ventes.clear(); st.mine.clear(); st.myRem.clear(); st.myDot.clear(); drawMine(); drawEntree(); toast('Entrées, ventes et remises de test effacées.');
  } catch (err) { toast(denied(err) ? 'Réservé aux superviseurs.' : 'Effacement impossible : vérifiez la connexion.'); }
  $('resetBtn').textContent = RESET_TXT;
});

let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('installBtn').addEventListener('click', async () => {
  if (installEvt) { installEvt.prompt(); installEvt = null; return; }
  toast(isIOS ? 'Sur iPhone : bouton Partager, puis « Sur l\'écran d\'accueil ».' : 'Menu du navigateur (⋮), puis « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».');
});
if (standalone) $('installBtn').classList.add('hidden');

/* ---------- écoutes en direct ---------- */
function listen(name) {
  if (st.live.has(name)) return; st.live.add(name);
  const keep = u => st.unsubs.push(u);
  if (name === 'scans') keep(onSnapshot(C('scans'), s => { st.scans = new Map(s.docs.map(d => [d.id, d.data()])); drawEntree(); drawHon(); }, () => {}));
  if (name === 'ventes') keep(onSnapshot(C('ventes'), s => { st.ventes = new Map(s.docs.map(d => [d.id, d.data()])); drawEntree(); }, () => {}));
  if (name === 'honneur') keep(onSnapshot(C('honneur'), s => { st.hon = new Map(s.docs.map(d => [d.id, d.data()])); drawHon(); drawEntree(); }, () => {}));
  if (name === 'presence') keep(onSnapshot(C('presence'), s => { st.presence = new Map(s.docs.map(d => [d.id, d.data()])); drawEntree(); }, () => {}));
  if (name === 'mouvements') keep(onSnapshot(C('mouvements'), s => { st.mouv = new Map(s.docs.map(d => [d.id, d.data()])); drawEntree(); }, () => {}));
  if (name === 'team') keep(onSnapshot(C('vendeurs'), s => { st.team = new Map(s.docs.map(d => [d.id, d.data()])); drawTeam(); }, () => {}));
}
function stopAll() { st.unsubs.forEach(u => { try { u(); } catch {} }); st.unsubs = []; st.live.clear(); }

function applyMe() {
  document.body.classList.toggle('adm-on', isSup());
  $('who').textContent = myName();
  $('meName').textContent = myName();
  $('meRole').textContent = ROLES[st.me?.role] || '';
  drawHon(); drawRec(); drawTypes(); drawMine();
}
function enterApp() {
  hideSplash(); $('login').classList.add('hidden'); $('app').classList.remove('hidden');
  applyMe(); drawCfg(); drawMine(); drawEntree(); net();
  const keep = u => st.unsubs.push(u);
  keep(onSnapshot(R('config', 'main'), { includeMetadataChanges: true }, s => {
    st.online = !s.metadata.fromCache; net();
    if (s.exists()) { st.cfg = { ...st.cfg, ...s.data() }; drawCfg(); }
  }, () => { st.online = false; net(); }));
  keep(onSnapshot(R('config', 'billets'), s => { st.codes = s.exists() ? new Set(s.data().codes || []) : null; drawList(); }, () => {}));
  keep(onSnapshot(query(C('ventes'), where('uid', '==', st.uid)), s => { st.mine = new Map(s.docs.map(d => [d.id, d.data()])); drawMine(); }, () => {}));
  keep(onSnapshot(query(C('honneur'), where('uid', '==', st.uid)), s => { st.myHon = new Map(s.docs.map(d => [d.id, d.data()])); drawMine(); }, () => {}));
  keep(onSnapshot(query(C('remises'), where('uid', '==', st.uid)), s => { st.myRem = new Map(s.docs.map(d => [d.id, d.data()])); drawMine(); }, () => {}));
  keep(onSnapshot(query(C('dotations'), where('uid', '==', st.uid)), s => { st.myDot = new Map(s.docs.map(d => [d.id, d.data()])); drawMine(); }, () => {}));
  show();
}
// Au démarrage, un écran d'attente aux couleurs de la Fondation s'affiche le temps que le téléphone
// retrouve la session : la page de connexion n'apparaît que si personne n'est connecté
const hideSplash = () => $('splash').classList.add('hidden');
const MEKEY = 'fmt_me';
const cachedMe = uid => { try { const c = JSON.parse(localStorage.getItem(MEKEY) || 'null'); return c && c.uid === uid ? c.me : null; } catch { return null; } };
const saveMe = (uid, me) => { try { localStorage.setItem(MEKEY, JSON.stringify({ uid, me })); } catch {} };
function showLogin(msg) {
  stopAll(); st.me = null; hideSplash();
  try { localStorage.removeItem(MEKEY); } catch {}
  $('app').classList.add('hidden'); $('login').classList.remove('hidden');
  $('loginErr').textContent = msg || '';
}
setTimeout(() => { if (!started && !$('splash').classList.contains('hidden')) showLogin(); }, 10000);

let started = false, meUnsub = null;
onAuthStateChanged(auth, user => {
  if (meUnsub) { meUnsub(); meUnsub = null; }
  if (!user) { started = false; showLogin(); return; }
  st.uid = user.uid;
  // Déjà connecté sur ce téléphone : on ouvre l'appli tout de suite avec le profil gardé en mémoire,
  // le serveur le confirme (ou le refuse) juste après
  const mem = cachedMe(user.uid);
  if (mem && mem.actif && !started) { st.me = mem; started = true; enterApp(); }
  // Le profil (nom, rôle, actif) est créé par un superviseur : sans lui, aucun accès
  meUnsub = onSnapshot(R('vendeurs', user.uid), { includeMetadataChanges: true }, s => {
    if (!s.exists()) {
      if (s.metadata.fromCache || bootstrapping) return; // on attend la réponse du serveur ou la création du profil
      signOut(auth); showLogin('Ce compte n\'est pas reconnu.'); return;
    }
    const me = s.data();
    if (!me.actif) { signOut(auth); showLogin('Ce code a été désactivé par un superviseur.'); return; }
    st.me = me; saveMe(user.uid, me);
    if (!started) { started = true; enterApp(); } else applyMe();
  }, e => { if (denied(e)) { signOut(auth); showLogin('Ce compte n\'est pas reconnu.'); } });
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
