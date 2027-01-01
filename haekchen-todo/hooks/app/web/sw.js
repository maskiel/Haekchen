// Hält die Oberfläche offline verfügbar. Daten liegen separat im Speicher der App.
const CACHE = 'haekchen'
const FILES = ['/', '/app.js', '/index.css', '/theme.js', '/icon.svg', '/manifest.webmanifest']
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())))
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || !FILES.includes(url.pathname)) return
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(url.pathname, copy)) }
    return r
  }).catch(() => caches.match(url.pathname)))
})
