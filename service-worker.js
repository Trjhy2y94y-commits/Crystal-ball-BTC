const CACHE = "cristal-btc-v87-macro-validation-20261208";
const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
  "./favicon.png",
  "./jarvis-reactive-core.js",
  "./jarvis-voice-launch.js?v=1",
  "./cockpit-parallax.js?v=1",
  "./macro-source-health.js?v=2",
  "./global-m2-adapter.js?v=1",
  "./macro-regime-engine.js?v=1",
  "./macro-backtest.js?v=1",
  "./macro-us-auto.js?v=1",
  "./cockpit-night-v48.webp",
  "./cockpit-depth-v1.css?v=71",
  "./jarvis-reference-hud.js?v=67",
  "./crystal-hologram-webgl.js?v=69",
  "./cinematic-reactor-v70.js?v=701",
  "./cockpit-cinematic-depth.js?v=2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL.map(path => new Request(path, {cache:"reload"})))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith("cristal-btc-") && key !== CACHE).map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Financial datasets must never be served by the cache-first shell.
  const dataPath = new URL("./data/", self.registration.scope).pathname;
  if (url.pathname.startsWith(dataPath) || (request.mode !== "navigate" && request.cache === "no-store")) return;

  /* Navigation : réseau d'abord pour recevoir les nouvelles versions.
     En cas de coupure, retour à la dernière page mise en cache. */
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, {cache:"no-cache"});
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put("./index.html", response.clone());
        }
        return response;
      } catch (error) {
        return (await caches.match("./index.html")) || Response.error();
      }
    })());
    return;
  }

  /* Ressources statiques : cache d'abord, réseau en secours. */
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    }))
  );
});
