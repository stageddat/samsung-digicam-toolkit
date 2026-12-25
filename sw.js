// Offline support: the app's own files are fetched from the network (revalidated, so every file comes
// from the same version) and a copy is kept; without a connection the copy is used instead.
// Photos are never cached or sent anywhere: only the app's own static files go through here.
const CACHE = 'es70-toolkit-v6';
const FILES = [
  './', 'index.html', 'style.css', 'font.js',
  'js/exif.js', 'js/stamp.js', 'js/adjust.js', 'js/redeye.js', 'js/eyes.js', 'js/app.js', 'vendor/jszip.min.js', 'docs/before-after.webp', 'docs/sample.jpg',
  'manifest.webmanifest', 'icon.svg', 'docs/icon-48.png', 'docs/icon-180.png', 'docs/icon-192.png', 'docs/icon-512.png',
];
// The face finder (~18 MB) is not fetched up front: it is cached the first time red eyes are looked for.
const LAZY = [
  'vendor/mediapipe/vision_bundle.mjs', 'vendor/mediapipe/face_landmarker.task',
  'vendor/mediapipe/wasm/vision_wasm_internal.js', 'vendor/mediapipe/wasm/vision_wasm_internal.wasm',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // only the app's own files: anything else goes straight to the network, untouched and uncached
  const scope = new URL(self.registration.scope);
  const rel = url.pathname.startsWith(scope.pathname) ? url.pathname.slice(scope.pathname.length) : null;
  if (rel === null || !(FILES.includes(rel === '' ? './' : rel) || LAZY.includes(rel))) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok && res.type === 'basic') e.waitUntil(cache.put(req, res.clone()));
      return res;
    } catch (err) {
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      throw err;
    }
  }));
});
