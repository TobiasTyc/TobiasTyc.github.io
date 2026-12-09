/* Service worker: aplikace funguje i bez signálu. Při změně souborů zvyšte VERZE. */
const VERZE = 'vp-1';
const SOUBORY = ['./', 'index.html', 'styles.css', 'app.js', 'xlsx.js', 'sablona-akce.xlsx',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERZE).then(c => c.addAll(SOUBORY)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERZE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// nejdřív síť (aby se nová verze projevila), bez signálu z mezipaměti
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const kopie = r.clone(); caches.open(VERZE).then(c => c.put(e.request, kopie)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
