const CACHE = "ss-pos-v2";
const ASSETS = ["/manifest.webmanifest", "/app-icon-192.png?v=2", "/app-icon-512.png?v=2", "/app-icon-maskable-512.png?v=2"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((path) => new Request(path, { cache: "reload" })))));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const safeAsset = url.origin === self.location.origin && ASSETS.includes(url.pathname + url.search);
  if (!safeAsset) return;
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});
