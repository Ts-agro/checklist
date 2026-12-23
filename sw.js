/* VERSÃO 1.4 */
/* Guarda os arquivos do app no celular para abrir sem internet.
   A cada versão nova do app, aumente o número abaixo. */
const CACHE = 'checklist-app-4';
const ARQUIVOS = ['./', 'index.html', 'app.js', 'estilo.css', 'jsqr.js', 'manifest.webmanifest',
  'logo.png', 'icone-180.png', 'icone-192.png', 'icone-512.png',
  'chakra.woff2', 'plex400.woff2', 'plex600.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(ARQUIVOS.map(a => new Request(a, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('checklist-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
