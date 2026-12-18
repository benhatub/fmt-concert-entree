// Billetterie et entrée du Concert pour Fardati, Fondation Mbae Trambwe
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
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
const SALT = 'fmt-fardati:';
const ADM_SALT = 'fmt-admin:';
const TYPES = {
  prevente: { label: 'Prévente', prix: 'prixPrevente' },
  vip: { label: 'VIP', prix: 'prixVip' },
  surplace: { label: 'Sur place', prix: 'prixSurPlace' }
};
const H_ALPHA = 'ACDEFGHJKMNPQRTUVWXY3479';

const $ = id => document.getElementById(id);
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const fmt = n => (Math.round(n) || 0).toLocaleString('fr-FR');
const kmf = n => fmt(n) + ' KMF';
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dhm = t => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const pad = s => String(s).padStart(4, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

let EV = ls.get('fmt_ev', null);
const st = {
  cfg: { packSize: 50, prixPrevente: 2500, prixSurPlace: 3000, prixVip: 5000, nbBillets: 1000, nbVip: 0 },
  codes: null, online: false,
  mine: new Map(),            // mes ventes
  scans: new Map(), ventes: new Map(), hon: new Map(), rec: new Map(), packs: new Map(),
  live: new Set()             // écoutes déjà lancées
};
const P = (...parts) => ['events', EV, ...parts];
const R = (...parts) => doc(db, ...P(...parts));
const C = name => collection(db, ...P(name));
const devName = () => ls.get('fmt_dev', 'Téléphone') || 'Téléphone';
const isOnline = () => navigator.onLine !== false && st.online;

/* ---------- toast, son ---------- */
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800); }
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

/* ---------- connexion ---------- */
$('devName').value = ls.get('fmt_dev', '');
$('pin').value = '';
async function login() {
  const pin = $('pin').value.trim().toUpperCase();
  const name = $('devName').value.trim();
  if (!pin) { $('loginErr').textContent = 'Entrez le code d\'accès.'; return; }
  if (!name) { $('loginErr').textContent = 'Entrez votre nom.'; $('devName').focus(); return; }
  $('loginErr').textContent = 'Vérification…';
  const ev = await sha(SALT + pin);
  try { await getDocFromServer(doc(db, 'events', ev, 'config', 'main')); }
  catch (e) { if (e.code === 'permission-denied') { $('loginErr').textContent = 'Code incorrect.'; return; } }
  EV = ev; ls.set('fmt_ev', ev); ls.set('fmt_dev', name);
  start();
}
$('loginBtn').addEventListener('click', login);
$('pin').addEventListener('keydown', e => { if (e.key === 'Enter') $('devName').focus(); });
$('devName').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
$('logout').addEventListener('click', () => { ls.del('fmt_ev'); location.reload(); });

/* ---------- onglets ---------- */
const VIEWS = ['vendre', 'honneur', 'entree', 'bilan', 'reglages'];
function show() {
  let v = (location.hash || '#' + ls.get('fmt_tab', 'vendre')).slice(1);
  if (!VIEWS.includes(v)) v = 'vendre';
  ls.set('fmt_tab', v);
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === v));
  if (!EV) return;
  if (v === 'honneur') listen('honneur');
  if (v === 'entree') { listen('scans'); listen('ventes'); listen('honneur'); }
  if (v === 'bilan') loadBilan();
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
  const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const v = s.match(/^V(\d{1,3})$/);
  if (v) return { kind: 't', code: 'V' + v[1].padStart(3, '0') };
  if (/^H[A-Z0-9]{5}$/.test(s)) return { kind: 'h', code: s };
  const d = s.replace(/\D/g, '');
  if (!d) return null;
  return { kind: 't', code: d.length <= 4 ? pad(d) : d };
}
const packOf = code => /^\d+$/.test(code) ? Math.ceil(+code / (+st.cfg.packSize || 50)) : null;
const isVip = code => /^V\d{3}$/.test(code);
const vipTotal = () => +st.cfg.nbVip || 0;
const numTotal = () => +st.cfg.nbBillets || 0;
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

/* ---------- VENDRE ---------- */
let saleType = 'prevente';
function drawTypes() {
  $('lblPre').textContent = kmf(st.cfg.prixPrevente);
  $('lblVip').textContent = kmf(st.cfg.prixVip);
  $('lblSur').textContent = kmf(st.cfg.prixSurPlace);
  document.querySelectorAll('#saleType button').forEach(b => b.classList.toggle('on', b.dataset.t === saleType));
  $('saleCode').placeholder = saleType === 'vip' ? 'N° VIP (ex. 12)' : 'N° 0000';
  $('vipInfo').textContent = saleType === 'vip' ? (vipTotal() ? 'Billets VIP V001 à V' + String(vipTotal()).padStart(3, '0') + '. Tapez juste le numéro, ex. 12 pour V012.' : 'Le nombre de billets VIP n\'est pas encore fixé par le superviseur.') : 'Les billets VIP scannés sont reconnus tout seuls.';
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
  if (mode === 'vip' && n.kind === 't' && !isVip(n.code)) { showRes(box, 'warn', 'Billet normal', 'N° ' + n.code + ' n\'est pas un billet VIP. Choisissez Prévente ou Sur place.'); return false; }
  if (n.kind === 'h') { showRes(box, 'warn', 'Code d\'invitation', 'Les invitations d\'honneur se gèrent dans l\'onglet Honneur.'); return; }
  const code = n.code;
  const type = isVip(code) ? 'vip' : (opts.type || saleType);
  if (!known(code)) { showRes(box, 'warn', 'Billet inconnu', 'N° ' + code + ' ne fait pas partie des billets prévus.'); return false; }
  const rec = {
    code, type, prix: +st.cfg[TYPES[type].prix] || 0, by: devName(), at: Date.now(), pack: packOf(code)
  };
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
    } catch (e) {
      if (e.code === 'permission-denied') { showRes(box, 'bad', 'Déjà vendu', 'N° ' + code); return false; }
    }
  }
  const local = st.ventes.get(code) || st.mine.get(code);
  if (local && local.at !== rec.at) { showRes(box, 'bad', 'Déjà vendu', 'N° ' + code + ' vendu par ' + (local.by || '?')); return false; }
  setDoc(ref, rec).catch(() => conflict('ventes', code, rec));
  saleDone(rec, box, true); return true;
}
function saleDone(rec, box, offline) {
  st.mine.set(rec.code, rec); st.ventes.set(rec.code, rec); drawMine();
  if (box === 'saleRes') showRes(box, rec.type === 'vip' ? 'vipc' : 'ok', 'Vente enregistrée', 'N° ' + rec.code + ' · ' + TYPES[rec.type].label + ' · ' + kmf(rec.prix) + (offline ? ' · hors ligne, envoi au retour du réseau' : ''));
}
async function conflict(coll, id, rec) {
  try {
    const cur = await getDocFromServer(R(coll, id));
    const d = cur.exists() ? cur.data() : null;
    if (d && d.at === rec.at && d.by === rec.by) return;
    await setDoc(R('doublons', coll + '-' + id + '-' + rec.at), { coll, id, ...rec, premier: d });
    if (coll === 'ventes') { st.mine.delete(id); drawMine(); }
    toast('Attention : le N° ' + id + ' avait déjà été enregistré par ' + (d?.by || 'un autre téléphone') + '.');
  } catch {}
}
$('fSale').addEventListener('submit', e => { e.preventDefault(); const v = $('saleCode').value; $('saleCode').value = ''; sell(v); });
$('saleCode').addEventListener('input', () => { const v = $('saleCode').value; if ((saleType !== 'vip' && /^\d{4}$/.test(v)) || (saleType === 'vip' && /^\d{3}$/.test(v)) || /^V\d{3}$/i.test(v)) $('fSale').requestSubmit(); });

function drawMine() {
  const list = [...st.mine.values()].sort((a, b) => b.at - a.at);
  $('myN').textContent = list.length;
  $('mySum').textContent = kmf(list.reduce((s, v) => s + (+v.prix || 0), 0));
  $('myLog').innerHTML = list.length ? list.map(v => `<li><span><b>N° ${esc(v.code)}</b> <span class="tag ${v.type === 'vip' ? 'vip' : v.type === 'surplace' ? 's' : ''}">${esc(TYPES[v.type]?.label || v.type)}</span><br><small class="muted">${dhm(v.at)} · ${kmf(v.prix)}</small></span><button type="button" class="btn danger" style="min-height:40px" data-undo="${esc(v.code)}">Annuler</button></li>`).join('') : '<li class="muted">Aucune vente pour l\'instant.</li>';
}
$('myLog').addEventListener('click', e => {
  const b = e.target.closest('button[data-undo]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirmer'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Annuler'; }, 4000); return; }
  const code = b.dataset.undo; st.mine.delete(code); st.ventes.delete(code); drawMine();
  deleteDoc(R('ventes', code)).then(() => toast('Vente du N° ' + code + ' annulée.')).catch(() => toast('Annulation impossible : vérifiez la connexion.'));
});

/* ---------- HONNEUR ---------- */
function newHCode() {
  const r = crypto.getRandomValues(new Uint8Array(5));
  return 'H' + [...r].map(x => H_ALPHA[x % H_ALPHA.length]).join('');
}
$('fH').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('hName').value.trim(), amount = Math.max(0, +$('hAmt').value || 0), places = Math.max(1, Math.min(20, +$('hPl').value || 1));
  if (!name) return $('hName').focus();
  const btn = e.submitter || $('fH').querySelector('button'); btn.disabled = true;
  let code = newHCode();
  try {
    for (let i = 0; i < 4 && isOnline(); i++) {
      const s = await timeout(getDocFromServer(R('honneur', code)), 5000).catch(() => null);
      if (!s || !s.exists()) break; code = newHCode();
    }
    const rec = { code, name, amount, places, tel: $('hTel').value.trim(), at: Date.now(), by: devName() };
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
  const qr = window.qrcode(0, 'M'); qr.addData(rec.code); qr.make();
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
    return `<li><span><b>${esc(h.name)}</b> <span class="tag h">${esc(h.code)}</span><br><small class="muted">${kmf(h.amount)} · ${h.places} place${h.places > 1 ? 's' : ''}${used ? ' · ' + used + ' entré' + (used > 1 ? 's' : '') : ''} · ${esc(h.by)}</small></span>
      <span style="display:flex;gap:6px"><button type="button" class="btn ghost" style="min-height:40px" data-qr="${esc(h.code)}">QR</button><button type="button" class="btn danger" style="min-height:40px" data-hdel="${esc(h.code)}">Suppr.</button></span></li>`;
  }).join('') : '<li class="muted">' + (q ? 'Aucun résultat.' : 'Aucun invité d\'honneur pour l\'instant.') + '</li>';
}
$('hSearch').addEventListener('input', drawHon);
$('hList').addEventListener('click', e => {
  const q = e.target.closest('button[data-qr]');
  if (q) { const h = st.hon.get(q.dataset.qr); if (h) drawCard(h); return; }
  const d = e.target.closest('button[data-hdel]'); if (!d) return;
  if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'Sûr ?'; setTimeout(() => { d.dataset.sure = ''; d.textContent = 'Suppr.'; }, 4000); return; }
  const code = d.dataset.hdel; st.hon.delete(code); drawHon();
  deleteDoc(R('honneur', code)).then(() => toast('Invité supprimé.')).catch(() => toast('Suppression impossible : vérifiez la connexion.'));
});

/* ---------- ENTRÉE ---------- */
async function enter(raw) {
  const n = normalize(raw); if (!n) return;
  if (n.kind === 'h') return enterHonneur(n.code);
  const code = n.code;
  if (!known(code)) { showRes('inRes', 'warn', 'Billet inconnu', 'N° ' + code + ' ne fait pas partie des billets prévus.'); return; }
  const prev = st.scans.get(code);
  if (prev) { showRes('inRes', 'bad', 'Déjà entré', 'N° ' + code + ' passé à ' + hm(prev.at) + ' · ' + (prev.by || '')); return; }
  let v = st.ventes.get(code);
  if (!v && isOnline()) { try { const s = await timeout(getDoc(R('ventes', code)), 4000); if (s.exists()) { v = s.data(); st.ventes.set(code, v); } } catch {} }
  if (!v) {
    showRes('inRes', 'warn', 'Billet non enregistré', 'N° ' + code + ' n\'a pas été noté comme vendu.', [
      { label: 'Vendu ici · ' + kmf(isVip(code) ? st.cfg.prixVip : st.cfg.prixSurPlace), run: async () => { const t = isVip(code) ? 'vip' : 'surplace'; if (await sell(code, { type: t, box: 'inRes' }) !== false) admit(code, { type: t }); } },
      { label: 'Laisser entrer', run: () => admit(code, { type: null, nonVendu: true }) },
      { label: 'Refuser', run: () => showRes('inRes', '', 'Entrée refusée', 'N° ' + code) }
    ]);
    return;
  }
  admit(code, { type: v.type });
}
async function admit(id, extra) {
  const rec = { code: id, at: Date.now(), by: devName(), ...extra };
  const ref = R('scans', id);
  let offline = true;
  if (isOnline()) {
    try {
      const prev = await timeout(runTransaction(db, async tx => {
        const s = await tx.get(ref); if (s.exists()) return s.data();
        tx.set(ref, rec); return null;
      }), 6000);
      if (prev) { st.scans.set(id, prev); showRes('inRes', 'bad', 'Déjà entré', 'N° ' + id + ' passé à ' + hm(prev.at) + ' · ' + (prev.by || '')); return false; }
      offline = false;
    } catch (e) { if (e.code === 'permission-denied') { showRes('inRes', 'bad', 'Déjà entré', id); return false; } }
  }
  if (offline) setDoc(ref, rec).catch(() => conflict('scans', id, rec));
  st.scans.set(id, rec); drawEntree();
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
  let slot = 0;
  if (isOnline()) {
    try {
      const refs = Array.from({ length: places }, (_, i) => R('scans', code + '-' + (i + 1)));
      const snaps = await timeout(Promise.all(refs.map(r => getDocFromServer(r))), 5000);
      snaps.forEach((s, i) => { if (s.exists()) st.scans.set(code + '-' + (i + 1), s.data()); });
    } catch {}
  }
  for (let i = 1; i <= places; i++) if (!st.scans.has(code + '-' + i)) { slot = i; break; }
  if (!slot) { showRes('inRes', 'bad', 'Invitation déjà utilisée', h.name + ' · ' + places + ' place' + (places > 1 ? 's' : '') + ' déjà entrée' + (places > 1 ? 's' : '')); return; }
  const ok = await admit(code + '-' + slot, { honneur: code, name: h.name, slot, places });
  if (ok === false && slot < places) enterHonneur(code);
}
$('fIn').addEventListener('submit', e => { e.preventDefault(); const v = $('inCode').value; $('inCode').value = ''; enter(v); });
$('inCode').addEventListener('input', () => { const v = $('inCode').value; if (/^\d{4}$/.test(v) || /^H[A-Z0-9]{5}$/i.test(v) || /^V\d{3}$/i.test(v)) $('fIn').requestSubmit(); });

function drawEntree() {
  const n = st.scans.size;
  let expected = st.ventes.size; for (const h of st.hon.values()) expected += +h.places || 1;
  $('nIn').textContent = n;
  $('barIn').style.width = expected ? Math.min(100, n / expected * 100) + '%' : '0';
  let vip = 0, hon = 0, nv = 0; for (const s of st.scans.values()) { if (s.honneur) hon++; else if (s.type === 'vip') vip++; if (s.nonVendu) nv++; }
  $('inDetail').textContent = expected ? 'sur ' + expected + ' attendus (billets vendus et invitations) · VIP ' + vip + ' · honneur ' + hon + (nv ? ' · ventes non notées ' + nv : '') : 'VIP ' + vip + ' · honneur ' + hon;
  const last = [...st.scans.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 15);
  $('inLog').innerHTML = last.length ? last.map(([id, s]) => `<li><span><b>${s.honneur ? esc(s.name) : 'N° ' + esc(id)}</b> ${s.honneur ? '<span class="tag h">Honneur</span>' : s.type === 'vip' ? '<span class="tag vip">VIP</span>' : s.nonVendu ? '<span class="tag">non noté</span>' : ''}</span><span class="muted">${hm(s.at)} · ${esc(s.by)}</span></li>`).join('') : '<li class="muted">Aucun passage pour l\'instant.</li>';
}

/* ---------- scanner caméra ---------- */
let stream = null, reader = null, loopT = null, lastCode = '', lastAt = 0, scanMode = 'entree';
function onCode(text) {
  if (pending) return;
  const n = normalize(text); const now = Date.now();
  if (!n || (n.code === lastCode && now - lastAt < 3500)) return;
  lastCode = n.code; lastAt = now;
  if (scanMode === 'vendre') sell(n.code); else enter(text);
}
async function openScan(mode) {
  scanMode = mode; pending = null; beep(true);
  $('scanHint').textContent = mode === 'vendre' ? 'Vente ' + TYPES[saleType].label + ' · placez le code dans le cadre' : 'Entrée · placez le billet ou le QR dans le cadre';
  $('scanner').classList.remove('hidden');
  const video = $('video');
  try {
    const formats = window.BarcodeDetector ? await BarcodeDetector.getSupportedFormats?.() || [] : [];
    if (formats.includes('code_128') && formats.includes('qr_code')) {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play();
      const det = new BarcodeDetector({ formats: ['code_128', 'qr_code'] });
      const tick = async () => {
        if (!stream) return;
        try { const r = await det.detect(video); if (r[0]) onCode(r[0].rawValue); } catch {}
        loopT = setTimeout(tick, 120);
      };
      tick();
    } else if (window.ZXing) {
      const hints = new Map();
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.QR_CODE]);
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      reader = new ZXing.BrowserMultiFormatReader(hints, 150);
      await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, r => { if (r) onCode(r.getText()); });
    } else throw new Error('no-lib');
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

/* ---------- BILAN ---------- */
let bilanBusy = false;
async function loadBilan() {
  if (bilanBusy) return; bilanBusy = true;
  $('bilanAt').textContent = 'Chargement…';
  try {
    const get = name => (isOnline() ? timeout(getDocsFromServer(C(name)), 10000) : getDocs(C(name))).catch(() => getDocs(C(name)));
    const [v, h, r, p, nIn] = await Promise.all([get('ventes'), get('honneur'), get('recettes'), get('packs'),
      isOnline() ? timeout(getCountFromServer(C('scans')), 8000).then(c => c.data().count).catch(() => null) : Promise.resolve(null)]);
    const ventes = v.docs.map(d => d.data());
    st.rec = new Map(r.docs.map(d => [d.id, d.data()]));
    st.packs = new Map(p.docs.map(d => [d.id, d.data()]));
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
    const sellers = new Map();
    for (const x of ventes) { const s = sellers.get(x.by) || { n: 0, m: 0 }; s.n++; s.m += +x.prix || 0; sellers.set(x.by, s); }
    $('bSellers').innerHTML = sellers.size ? [...sellers].sort((a, b) => b[1].m - a[1].m).map(([k, s]) => `<tr><td>${esc(k)}</td><td>${s.n}</td><td>${kmf(s.m)}</td></tr>`).join('') : '<tr><td colspan="3" class="muted">Aucune vente.</td></tr>';
    const packs = new Map();
    for (const x of ventes) { if (!x.pack) continue; const s = packs.get(x.pack) || { n: 0, m: 0 }; s.n++; s.m += +x.prix || 0; packs.set(x.pack, s); }
    drawPacks(packs);
    drawRec();
    $('bilanAt').textContent = 'Mis à jour à ' + hm(Date.now()) + (isOnline() ? '' : ' · hors ligne, chiffres partiels');
  } catch { $('bilanAt').textContent = 'Chargement impossible : vérifiez la connexion.'; }
  bilanBusy = false;
}
$('bilanRefresh').addEventListener('click', loadBilan);
function drawPacks(sold) {
  const size = +st.cfg.packSize || 50, total = numTotal(), n = Math.ceil(total / size);
  let html = '';
  for (let i = 1; i <= n; i++) {
    const d = st.packs.get('p' + i) || {}, s = sold.get(i) || { n: 0, m: 0 };
    const gap = s.m - (+d.remis || 0);
    html += `<tr data-p="${i}"><td><b>${i}</b><br><small class="muted">${pad((i - 1) * size + 1)}-${pad(Math.min(total, i * size))}</small></td>
      <td><input data-f="holder" value="${esc(d.holder || '')}" placeholder="Nom" aria-label="Responsable du paquet ${i}"></td>
      <td>${s.n}</td><td>${kmf(s.m)}${gap > 0 && d.remis != null ? `<br><small style="color:var(--bad)">reste ${kmf(gap)}</small>` : ''}</td>
      <td><input data-f="remis" type="number" inputmode="numeric" min="0" value="${d.remis ?? ''}" placeholder="0" aria-label="Argent remis pour le paquet ${i}"></td></tr>`;
  }
  $('bPacks').innerHTML = html;
}
$('bPacks').addEventListener('change', e => {
  const el = e.target, row = el.closest('tr[data-p]'); if (!row || !el.dataset.f) return;
  const id = 'p' + row.dataset.p, f = el.dataset.f;
  const val = f === 'holder' ? el.value.trim() : (el.value === '' ? null : Math.max(0, +el.value));
  const cur = { ...(st.packs.get(id) || {}), [f]: val, at: Date.now(), by: devName() };
  st.packs.set(id, cur);
  setDoc(R('packs', id), cur).then(() => toast('Paquet ' + row.dataset.p + ' enregistré.')).catch(() => toast('Non enregistré : vérifiez la connexion.'));
});
$('fr').addEventListener('submit', e => {
  e.preventDefault();
  const amt = Math.max(0, +$('rAmt').value || 0); if (!amt) { $('rAmt').focus(); return; }
  const id = 'r' + Date.now();
  const rec = { kind: $('rKind').value, amount: amt, note: $('rNote').value.trim(), at: Date.now(), by: devName() };
  st.rec.set(id, rec); $('rAmt').value = ''; $('rNote').value = ''; drawRec();
  setDoc(R('recettes', id), rec).then(() => { toast('Recette ajoutée.'); loadBilan(); }).catch(() => toast('Non enregistré : vérifiez la connexion.'));
});
function drawRec() {
  const recs = [...st.rec.entries()].sort((a, b) => b[1].at - a[1].at);
  $('rList').innerHTML = recs.length ? recs.map(([id, r]) => `<li><span><b>${esc(r.kind)}</b> · ${kmf(r.amount)}${r.note ? ' · ' + esc(r.note) : ''}<br><small class="muted">${dhm(r.at)} · ${esc(r.by)}</small></span><button type="button" class="btn danger" style="min-height:40px" data-del="${esc(id)}">Supprimer</button></li>`).join('') : '<li class="muted">Aucune autre recette.</li>';
}
$('rList').addEventListener('click', e => {
  const b = e.target.closest('button[data-del]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirmer'; return; }
  const id = b.dataset.del; st.rec.delete(id); drawRec();
  deleteDoc(R('recettes', id)).then(loadBilan).catch(() => {});
});

/* ---------- RÉGLAGES ---------- */
const CFG = [['pPre', 'prixPrevente'], ['pSur', 'prixSurPlace'], ['pVip', 'prixVip'], ['nbB', 'nbBillets'], ['nbV', 'nbVip']];
function drawCfg() {
  for (const [id, k] of CFG) if ($(id) !== document.activeElement) $(id).value = st.cfg[k];
  if ($('dev') !== document.activeElement) $('dev').value = devName();
  $('priceInfo').textContent = 'Prévente ' + kmf(st.cfg.prixPrevente) + ' · Sur place ' + kmf(st.cfg.prixSurPlace) + ' · VIP ' + kmf(st.cfg.prixVip);
  drawTypes(); drawList();
}
$('dev').addEventListener('change', () => { const v = $('dev').value.trim(); if (v) { ls.set('fmt_dev', v); $('who').textContent = v; listenMine(); } });

/* ---------- superviseur ---------- */
const admKey = () => ls.get('fmt_adm', null);
function drawAdm() { document.body.classList.toggle('adm-on', !!admKey()); }
// Chaque écriture réservée passe avec la preuve du code superviseur, vérifiée par les règles Firebase
async function admWrite(fill) {
  const k = admKey(); if (!k) throw new Error('no-admin');
  const b = writeBatch(db);
  b.set(R('adm', k), { t: serverTimestamp(), by: devName() });
  fill(b);
  await timeout(b.commit(), 10000);
}
$('fAdm').addEventListener('submit', async e => {
  e.preventDefault();
  const pin = $('admPin').value.trim().toUpperCase(); if (!pin) return;
  const k = await sha(ADM_SALT + pin);
  try {
    await timeout(setDoc(R('adm', k), { t: serverTimestamp(), by: devName() }), 8000);
    ls.set('fmt_adm', k); $('admPin').value = ''; drawAdm(); drawCfg(); toast('Mode superviseur activé.');
  } catch (err) {
    toast(err.code === 'permission-denied' ? 'Code superviseur incorrect.' : 'Vérification impossible : il faut du réseau.');
  }
});
$('admOff').addEventListener('click', () => { ls.del('fmt_adm'); drawAdm(); toast('Mode superviseur désactivé sur ce téléphone.'); });
for (const [id, k] of CFG) {
  $(id).addEventListener('change', async () => {
    const val = Math.max(0, +$(id).value || 0);
    try { await admWrite(b => b.set(R('config', 'main'), { [k]: val }, { merge: true })); st.cfg = { ...st.cfg, [k]: val }; drawCfg(); toast('Enregistré.'); }
    catch (err) { $(id).value = st.cfg[k]; toast(err.code === 'permission-denied' ? 'Réservé au superviseur.' : 'Non enregistré : vérifiez la connexion.'); }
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
  // on garde les billets déjà importés (ex. liste normale puis liste VIP)
  const merged = [...new Set([...(st.codes || []), ...codes])].sort();
  try {
    await admWrite(b => b.set(R('config', 'billets'), { codes: merged, count: merged.length, importedAt: Date.now(), by: devName(), file: file.name }));
    toast(codes.length + ' billets importés (' + merged.length + ' au total).');
  } catch (err) { toast(err.code === 'permission-denied' ? 'Réservé au superviseur.' : 'Import impossible : vérifiez la connexion.'); }
});
function drawList() {
  const n = numTotal(), v = vipTotal();
  const txt = n + ' billets normaux (0001 à ' + pad(n) + ')' + (v ? ' et ' + v + ' billets VIP (V001 à V' + String(v).padStart(3, '0') + ')' : ', pas encore de billets VIP') + '.' + (st.codes ? ' Plus ' + st.codes.size + ' codes importés par CSV.' : '');
  $('listInfo').textContent = txt; $('listInfo2').textContent = txt;
}

let resetArm = 0;
const RESET_TXT = 'Effacer les entrées et les ventes de test';
$('resetBtn').addEventListener('click', async () => {
  if (Date.now() - resetArm > 4000) { resetArm = Date.now(); $('resetBtn').textContent = 'Appuyez encore pour confirmer'; setTimeout(() => $('resetBtn').textContent = RESET_TXT, 4000); return; }
  $('resetBtn').textContent = 'Effacement…';
  try {
    for (const name of ['scans', 'ventes', 'doublons']) {
      const snap = await getDocsFromServer(C(name));
      let batch = writeBatch(db), n = 0;
      for (const d of snap.docs) { batch.delete(d.ref); if (++n % 400 === 0) { await batch.commit(); batch = writeBatch(db); } }
      await batch.commit();
    }
    st.scans.clear(); st.ventes.clear(); st.mine.clear(); drawMine(); drawEntree(); toast('Entrées et ventes effacées.');
  } catch { toast('Effacement impossible : vérifiez la connexion.'); }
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
const fail = e => { if (e && e.code === 'permission-denied') { ls.del('fmt_ev'); alert('Code d\'accès invalide. Reconnectez-vous.'); location.reload(); } else { st.online = false; net(); } };
function listen(name) {
  if (st.live.has(name)) return; st.live.add(name);
  if (name === 'scans') onSnapshot(C('scans'), s => { st.scans = new Map(s.docs.map(d => [d.id, d.data()])); drawEntree(); drawHon(); }, () => {});
  if (name === 'ventes') onSnapshot(C('ventes'), s => { st.ventes = new Map(s.docs.map(d => [d.id, d.data()])); drawEntree(); }, () => {});
  if (name === 'honneur') onSnapshot(C('honneur'), s => { st.hon = new Map(s.docs.map(d => [d.id, d.data()])); drawHon(); drawEntree(); }, () => {});
}
let mineUnsub = null;
function listenMine() {
  if (mineUnsub) mineUnsub();
  mineUnsub = onSnapshot(query(C('ventes'), where('by', '==', devName())), s => {
    st.mine = new Map(s.docs.map(d => [d.id, d.data()])); drawMine();
  }, () => {});
}

function start() {
  $('login').classList.add('hidden'); $('app').classList.remove('hidden');
  $('who').textContent = devName();
  drawAdm(); drawCfg(); drawList(); drawMine(); drawHon(); drawEntree(); net();
  onSnapshot(R('config', 'main'), { includeMetadataChanges: true }, s => {
    st.online = !s.metadata.fromCache; net();
    if (s.exists()) { st.cfg = { ...st.cfg, ...s.data() }; drawCfg(); }
  }, fail);
  onSnapshot(R('config', 'billets'), s => {
    st.codes = s.exists() ? new Set(s.data().codes || []) : null;
    drawList();
  }, () => {});
  listenMine();
  show();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (EV) start();
