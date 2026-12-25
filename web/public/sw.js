// Keeps the app usable offline after one visit. The page and its hashed files are
// cached on install, the fonts and the solved examples as they load.
const CACHE = 'ldos-scope-v2';
const FONT_HOSTS = ['api.fontshare.com', 'cdn.fontshare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (ev) => {
  self.skipWaiting();
  // The build lists its files in precache.json. If one fails, the app still works online.
  ev.waitUntil(
    Promise.all([caches.open(CACHE), fetch('./precache.json').then((res) => res.json())])
      .then(([cache, files]) => cache.addAll(['./', ...files]))
      .catch(() => {}),
  );
});
self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !FONT_HOSTS.includes(url.hostname)) return;
  // The notebook page under try/ has a worker of its own.
  if (same && url.pathname.startsWith(new URL('./try/', self.location.href).pathname)) return;

  // Pages: network first, so a new version shows as soon as it is online.
  if (req.mode === 'navigate') {
    ev.respondWith(
      fetch(req)
        .then((res) => {
          // A page that doesn't exist must not replace the app.
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./', copy));
          }
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }

  // Result files opened with ?data= have no hash and may be replaced, so they skip the cache.
  if (same && url.pathname.endsWith('.json') && !url.pathname.includes('/assets/')) return;

  // Assets carry a content hash in their name, so the cached copy is always right.
  ev.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === 'opaque') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
