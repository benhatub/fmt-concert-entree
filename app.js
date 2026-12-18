// Entrée du Concert pour Fardati — Fondation Mbae Trambwe
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, getDocFromServer, setDoc, deleteDoc, onSnapshot, runTransaction, writeBatch, getDocs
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

const $ = id => document.getElementById(id);
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const fmt = n => (Math.round(n) || 0).toLocaleString('fr-FR');
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const pad = s => String(s).padStart(4, '0');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

let EV = ls.get('fmt_ev', null);
const st = {
  scans: new Map(), packs: new Map(), rec: new Map(),
  cfg: { packSize: 50, prixPrevente: 2500, prixSurPlace: 3000 },
  codes: null, online: false
};
const P = (...parts) => ['events', EV, ...parts];

/* ---------- toast & son ---------- */
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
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
  if (!name) { $('loginErr').textContent = 'Donnez un nom à ce téléphone.'; $('devName').focus(); return; }
  $('loginErr').textContent = 'Vérification…';
  const ev = await sha(SALT + pin);
  try {
    await getDocFromServer(doc(db, 'events', ev, 'config', 'main'));
  } catch (e) {
    if (e.code === 'permission-denied') { $('loginErr').textContent = 'Code incorrect.'; return; }
    // hors ligne : on accepte, la vérification se fera au retour du réseau
  }
  EV = ev; ls.set('fmt_ev', ev); ls.set('fmt_dev', name);
  start();
}
$('loginBtn').addEventListener('click', login);
$('pin').addEventListener('keydown', e => { if (e.key === 'Enter') $('devName').focus(); });
$('devName').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
$('logout').addEventListener('click', () => { ls.del('fmt_ev'); location.reload(); });

/* ---------- onglets ---------- */
function show() {
  const v = (location.hash || '#entree').slice(1);
  const ok = ['entree', 'paquets', 'recettes', 'reglages'].includes(v) ? v : 'entree';
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === 'v-' + ok));
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === ok));
}
addEventListener('hashchange', show);

/* ---------- réseau ---------- */
function net() {
  const on = navigator.onLine !== false && st.online;
  $('net').className = 'net ' + (on ? 'on' : 'off');
  $('netTxt').textContent = on ? 'En ligne' : 'Hors ligne';
}
addEventListener('online', net); addEventListener('offline', () => { st.online = false; net(); });

/* ---------- validation d'un billet ---------- */
const devName = () => ls.get('fmt_dev', 'Téléphone') || 'Téléphone';
function normalize(raw) {
  const s = String(raw).trim();
  const d = s.replace(/\D/g, '');
  if (!d) return null;
  return d.length <= 4 ? pad(d) : d;
}
function result(kind, title, sub) {
  const r = $('res'); r.className = kind; r.innerHTML = '';
  const b = document.createElement('b'); b.textContent = title;
  const s = document.createElement('span'); s.textContent = sub || '';
  r.append(b, s);
  const f = $('flash'); f.className = 'flash ' + kind + ' show';
  f.querySelector('b').textContent = title; f.querySelector('span').textContent = sub || '';
  clearTimeout(f._t); f._t = setTimeout(() => f.classList.remove('show'), 1600);
  if (kind) beep(kind === 'ok');
}
const surPlace = () => $('here').checked || $('here2').checked;

async function check(raw) {
  const code = normalize(raw);
  if (!code) return;
  if (st.codes && !st.codes.has(code)) { result('warn', 'Billet inconnu', 'N° ' + code + ' n\'est pas dans la liste.'); return; }
  const prev = st.scans.get(code);
  if (prev) { result('bad', 'Déjà utilisé', 'N° ' + code + ' passé à ' + hm(prev.at) + ' · ' + (prev.by || '')); return; }
  const rec = { code, at: Date.now(), by: devName(), surPlace: surPlace() };
  const ref = doc(db, ...P('scans', code));
  if (navigator.onLine !== false && st.online) {
    try {
      const out = await Promise.race([
        runTransaction(db, async tx => {
          const s = await tx.get(ref);
          if (s.exists()) return s.data();
          tx.set(ref, rec); return null;
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))
      ]);
      if (out) { result('bad', 'Déjà utilisé', 'N° ' + code + ' passé à ' + hm(out.at) + ' · ' + (out.by || '')); return; }
      ok(code, rec); return;
    } catch (e) { if (e.code === 'permission-denied') { result('bad', 'Déjà utilisé', 'N° ' + code); return; } }
  }
  // hors ligne : enregistré localement, envoyé au retour du réseau
  st.scans.set(code, rec); render();
  setDoc(ref, rec).catch(async () => {
    try {
      const cur = await getDocFromServer(ref);
      const d = cur.exists() ? cur.data() : null;
      if (d && d.at === rec.at && d.by === rec.by) return; // notre propre passage, déjà enregistré
      await setDoc(doc(db, ...P('doublons', code + '-' + rec.at)), { ...rec, premier: d });
    } catch {}
  });
  ok(code, rec, true);
}
function ok(code, rec, offline) {
  st.scans.set(code, rec); render();
  result('ok', 'Entrée validée', 'N° ' + code + (rec.surPlace ? ' · vendu à l\'entrée' : '') + (offline ? ' · hors ligne' : ''));
}

$('f').addEventListener('submit', e => { e.preventDefault(); const v = $('code').value; $('code').value = ''; check(v); });
$('code').addEventListener('input', () => { if ($('code').value.replace(/\D/g, '').length === 4) $('f').requestSubmit(); });
$('here').addEventListener('change', () => { $('here2').checked = $('here').checked; });
$('here2').addEventListener('change', () => { $('here').checked = $('here2').checked; });

/* ---------- scanner caméra ---------- */
let stream = null, reader = null, loopT = null, lastCode = '', lastAt = 0;
function onCode(text) {
  const code = normalize(text); const now = Date.now();
  if (!code || (code === lastCode && now - lastAt < 3500)) return;
  lastCode = code; lastAt = now; check(code);
}
async function openScan() {
  beep(true);
  $('scanner').classList.remove('hidden');
  const video = $('video');
  try {
    const native = 'BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats?.() || []).includes('code_128');
    if (native) {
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
    } else {
      throw new Error('no-lib');
    }
  } catch (e) {
    closeScan();
    toast(e && e.name === 'NotAllowedError' ? 'Autorisez l\'accès à la caméra dans les réglages du navigateur.' : 'Caméra indisponible : tapez le numéro du billet.');
  }
}
function closeScan() {
  clearTimeout(loopT);
  if (reader) { try { reader.reset(); } catch {} reader = null; }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  $('video').srcObject = null;
  $('scanner').classList.add('hidden');
}
$('openScan').addEventListener('click', openScan);
$('closeScan').addEventListener('click', closeScan);
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('scanner').classList.contains('hidden')) closeScan(); });

/* ---------- import CSV ---------- */
$('csvBtn').addEventListener('click', () => $('csv').click());
$('csv').addEventListener('change', async () => {
  const file = $('csv').files[0]; $('csv').value = '';
  if (!file) return;
  const text = await file.text();
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) { toast('Fichier vide.'); return; }
  const sep = lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map(h => h.replace(/"/g, '').trim().toLowerCase());
  let col = head.findIndex(h => h.includes('code'));
  const rows = col >= 0 ? lines.slice(1) : lines;
  if (col < 0) col = 0;
  const codes = [...new Set(rows.map(l => normalize((l.split(sep)[col] || '').replace(/"/g, ''))).filter(Boolean))].sort();
  if (!codes.length) { toast('Aucun code trouvé dans ce fichier.'); return; }
  try {
    await setDoc(doc(db, ...P('config', 'billets')), { codes, count: codes.length, importedAt: Date.now(), by: devName(), file: file.name });
    toast(codes.length + ' billets importés.');
  } catch { toast('Import impossible : vérifiez la connexion.'); }
});

/* ---------- réglages ---------- */
function drawCfg() {
  for (const [id, k] of [['packSize', 'packSize'], ['pPre', 'prixPrevente'], ['pSur', 'prixSurPlace']]) if ($(id) !== document.activeElement) $(id).value = st.cfg[k];
  if ($('dev') !== document.activeElement) $('dev').value = devName();
}
for (const [id, k] of [['packSize', 'packSize'], ['pPre', 'prixPrevente'], ['pSur', 'prixSurPlace']]) {
  $(id).addEventListener('change', async () => {
    st.cfg = { ...st.cfg, [k]: +$(id).value || st.cfg[k] }; drawPacks(); totals();
    try { await setDoc(doc(db, ...P('config', 'main')), st.cfg, { merge: true }); toast('Enregistré.'); } catch {}
  });
}
$('dev').addEventListener('change', () => { const v = $('dev').value.trim(); if (v) { ls.set('fmt_dev', v); $('who').textContent = 'Concert pour Fardati · ' + v; } });
let resetArm = 0;
$('resetBtn').addEventListener('click', async () => {
  if (Date.now() - resetArm > 4000) { resetArm = Date.now(); $('resetBtn').textContent = 'Appuyez encore pour confirmer'; setTimeout(() => $('resetBtn').textContent = 'Effacer toutes les entrées', 4000); return; }
  $('resetBtn').textContent = 'Effacement…';
  try {
    for (const name of ['scans', 'doublons']) {
      const snap = await getDocs(collection(db, ...P(name)));
      let batch = writeBatch(db), n = 0;
      for (const d of snap.docs) { batch.delete(d.ref); if (++n % 400 === 0) { await batch.commit(); batch = writeBatch(db); } }
      await batch.commit();
    }
    st.scans.clear(); render(); toast('Entrées effacées. Compteur à zéro.');
  } catch { toast('Effacement impossible : vérifiez la connexion.'); }
  $('resetBtn').textContent = 'Effacer toutes les entrées';
});

/* ---------- installation ---------- */
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('installBtn').addEventListener('click', async () => {
  if (installEvt) { installEvt.prompt(); installEvt = null; return; }
  toast(isIOS ? 'Sur iPhone : bouton Partager, puis « Sur l\'écran d\'accueil ».' : 'Menu du navigateur (⋮), puis « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».');
});
if (standalone) $('installBtn').classList.add('hidden');

/* ---------- paquets ---------- */
function packList() {
  const size = +st.cfg.packSize || 50, total = st.codes ? st.codes.size : 1000, n = Math.ceil(total / size);
  return Array.from({ length: n }, (_, i) => ({ id: 'p' + size + '-' + (i + 1), i: i + 1, from: i * size + 1, to: Math.min(total, (i + 1) * size) }));
}
function drawPacks() {
  const box = $('packs'), list = packList();
  const key = st.cfg.packSize + ':' + list.length;
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = list.map(p => `<div class="pk" data-id="${p.id}">
      <div class="t">Paquet ${p.i} <span>${pad(p.from)} à ${pad(p.to)}</span></div>
      <label for="h-${p.id}">Responsable</label><input id="h-${p.id}" data-f="holder" placeholder="Nom">
      <label for="s-${p.id}">Vendus</label><input id="s-${p.id}" data-f="sold" type="number" inputmode="numeric" min="0" max="${p.to - p.from + 1}" placeholder="0">
      <label for="c-${p.id}">Encaissé</label><input id="c-${p.id}" data-f="cash" type="number" inputmode="numeric" min="0" placeholder="0 KMF">
      <label class="back"><input id="r-${p.id}" data-f="back" type="checkbox"> Paquet rendu et compté</label>
    </div>`).join('');
  }
  for (const p of list) {
    const d = st.packs.get(p.id) || {};
    for (const [pre, f] of [['h', 'holder'], ['s', 'sold'], ['c', 'cash'], ['r', 'back']]) {
      const el = $(pre + '-' + p.id); if (!el || el === document.activeElement) continue;
      if (f === 'back') el.checked = !!d.back; else el.value = d[f] ?? '';
    }
    box.querySelector(`[data-id="${p.id}"]`)?.classList.toggle('done', !!d.back);
  }
}
$('packs').addEventListener('change', async e => {
  const el = e.target, row = el.closest('.pk'); if (!row || !el.dataset.f) return;
  const id = row.dataset.id, f = el.dataset.f;
  let val = f === 'back' ? el.checked : f === 'holder' ? el.value.trim() : (el.value === '' ? null : Math.max(0, +el.value));
  if (f === 'sold' && val !== null) { const p = packList().find(x => x.id === id); val = Math.min(val, p.to - p.from + 1); el.value = val; }
  const cur = { ...(st.packs.get(id) || {}), [f]: val, at: Date.now(), by: devName() };
  st.packs.set(id, cur); drawPacks(); totals();
  setDoc(doc(db, ...P('packs', id)), cur).catch(() => toast('Non enregistré : vérifiez la connexion.'));
});

/* ---------- recettes ---------- */
$('fr').addEventListener('submit', e => {
  e.preventDefault();
  const amt = Math.max(0, +$('rAmt').value || 0); if (!amt) { $('rAmt').focus(); return; }
  const id = 'r' + Date.now();
  const rec = { kind: $('rKind').value, amount: amt, note: $('rNote').value.trim(), at: Date.now(), by: devName() };
  st.rec.set(id, rec); $('rAmt').value = ''; $('rNote').value = ''; render();
  setDoc(doc(db, ...P('recettes', id)), rec).then(() => toast('Recette ajoutée.')).catch(() => toast('Non enregistré : vérifiez la connexion.'));
});
$('rList').addEventListener('click', e => {
  const b = e.target.closest('button[data-del]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Confirmer'; return; }
  const id = b.dataset.del; st.rec.delete(id); render();
  deleteDoc(doc(db, ...P('recettes', id))).catch(() => {});
});

/* ---------- affichage ---------- */
function totals() {
  let sold = 0, cash = 0;
  for (const p of packList()) { const d = st.packs.get(p.id) || {}; sold += +d.sold || 0; cash += +d.cash || 0; }
  const exp = sold * st.cfg.prixPrevente;
  const surN = [...st.scans.values()].filter(s => s.surPlace).length, sur = surN * st.cfg.prixSurPlace;
  let oth = 0; for (const r of st.rec.values()) oth += +r.amount || 0;
  $('kSold').textContent = fmt(sold); $('kExp').textContent = fmt(exp) + ' KMF'; $('kCash').textContent = fmt(cash) + ' KMF'; $('kGap').textContent = fmt(Math.max(0, exp - cash)) + ' KMF';
  $('rPre').textContent = fmt(cash) + ' KMF'; $('rSur').textContent = fmt(sur) + ' KMF (' + surN + ' billets)'; $('rOth').textContent = fmt(oth) + ' KMF';
  $('rTot').textContent = fmt(cash + sur + oth) + ' KMF';
}
function render() {
  const total = st.codes ? st.codes.size : 0;
  const n = st.scans.size;
  $('nIn').textContent = n; $('nIn2').textContent = n; $('nTot').textContent = total || '—';
  $('barIn').style.width = total ? Math.min(100, n / total * 100) + '%' : '0';
  $('noList').classList.toggle('hidden', !!st.codes);
  const last = [...st.scans.values()].sort((a, b) => b.at - a.at).slice(0, 12);
  $('log').innerHTML = last.length ? last.map(s => `<li><b>N° ${esc(s.code)}</b><span class="muted">${hm(s.at)} · ${esc(s.by)}${s.surPlace ? ' · vendu ici' : ''}</span></li>`).join('') : '<li class="muted">Aucun passage pour l\'instant.</li>';
  const recs = [...st.rec.entries()].sort((a, b) => b[1].at - a[1].at);
  $('rList').innerHTML = recs.length ? recs.map(([id, r]) => `<li><span><b>${esc(r.kind)}</b> · ${fmt(r.amount)} KMF${r.note ? ' · ' + esc(r.note) : ''}<br><small class="muted">${hm(r.at)} · ${esc(r.by)}</small></span><button type="button" class="btn danger" style="min-height:40px" data-del="${esc(id)}">Supprimer</button></li>`).join('') : '<li class="muted">Aucune recette ajoutée.</li>';
  $('listInfo').textContent = st.codes ? st.codes.size + ' billets dans la liste (' + [...st.codes][0] + ' à ' + [...st.codes].at(-1) + ').' : 'Aucune liste importée.';
  totals();
}

/* ---------- démarrage ---------- */
function start() {
  $('login').classList.add('hidden'); $('app').classList.remove('hidden');
  $('who').textContent = 'Concert pour Fardati · ' + devName();
  show(); drawCfg(); drawPacks(); render(); net();
  const fail = e => { if (e && e.code === 'permission-denied') { ls.del('fmt_ev'); alert('Code d\'accès invalide. Reconnectez-vous.'); location.reload(); } else { st.online = false; net(); } };
  onSnapshot(collection(db, ...P('scans')), { includeMetadataChanges: true }, s => {
    st.scans = new Map(s.docs.map(d => [d.id, { code: d.id, ...d.data() }]));
    st.online = !s.metadata.fromCache; net(); render();
  }, fail);
  onSnapshot(collection(db, ...P('packs')), s => { st.packs = new Map(s.docs.map(d => [d.id, d.data()])); drawPacks(); totals(); }, () => {});
  onSnapshot(collection(db, ...P('recettes')), s => { st.rec = new Map(s.docs.map(d => [d.id, d.data()])); render(); }, () => {});
  onSnapshot(doc(db, ...P('config', 'main')), s => { if (s.exists()) { st.cfg = { ...st.cfg, ...s.data() }; drawCfg(); drawPacks(); totals(); } }, () => {});
  onSnapshot(doc(db, ...P('config', 'billets')), s => { st.codes = s.exists() ? new Set(s.data().codes || []) : null; drawPacks(); render(); }, () => {});
  if (!standalone) {
    const tip = $('installTip');
    tip.textContent = isIOS ? 'Astuce : bouton Partager puis « Sur l\'écran d\'accueil » pour l\'installer comme une appli.' : 'Astuce : installez l\'appli depuis Réglages pour l\'ouvrir en un geste.';
    tip.classList.remove('hidden');
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (EV) start();
