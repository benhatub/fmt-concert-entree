// Garde l'appli disponible sans réseau
const CACHE = 'fmt-entree-v12';
const SHELL = ['./', 'index.html', 'app.js?v=12', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/logo-blanc.png', 'icons/apple-touch-icon.png', 'vendor/qrcode.js', 'vendor/zxing.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname.includes('firestore.googleapis.com') || u.hostname.includes('googleapis.com') && u.pathname.includes('/google.firestore')) return;
  const cdn = /gstatic\.com|jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com/.test(u.hostname);
  if (u.origin === location.origin || cdn) {
    // réseau d'abord, cache en secours
    e.respondWith(fetch(e.request).then(r => { if (r && (r.ok || r.type === 'opaque')) { const c = r.clone(); caches.open(CACHE).then(k => k.put(e.request, c)); } return r; }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
  }
});
