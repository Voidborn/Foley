// Keeps the app on the device so it opens without a connection.
// Raise VERSION with every release, otherwise phones keep the old one.
const VERSION = 'foley-8';
const FILES = ['./', 'app.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', ...['500', '600', '700'].map(w => `fonts/barlow-semi-condensed-latin-${w}-normal.woff2`), ...['main', 'ui', 'model', 'store', 'audio', 'timeline', 'curve', 'eq', 'zip', 'dsp', 'clean', 'vendor/ogg-encoder', 'hits', 'worker', 'rec-worklet'].map(f => `js/${f}.js`), 'js/vendor/ogg.wasm'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('foley-') && n !== VERSION).map(n => caches.delete(n)))).then(() => clients.claim())));
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });
self.addEventListener('fetch', e => { if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; e.respondWith(caches.open(VERSION).then(c => c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request))); });
