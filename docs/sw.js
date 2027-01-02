const PREFIX = 'revcut-pwa-';
const CACHE = PREFIX + 'a1dc1560181211382b';
const FILES = ["./","./404.html","./app.js","./assets/dub/fit-en-fitted.ogg","./assets/dub/fit-en-raw.ogg","./assets/dub/fit-es-fitted.ogg","./assets/dub/fit-es-raw.ogg","./assets/dub/fit-ja-fitted.ogg","./assets/dub/fit-ja-raw.ogg","./assets/dub/keys-duck.ogg","./assets/dub/keys-en.ogg","./assets/dub/keys-ja.ogg","./assets/dub/keys-raw.ogg","./assets/dub/keys-zh.ogg","./assets/dub/rain-duck.ogg","./assets/dub/rain-en.ogg","./assets/dub/rain-ja.ogg","./assets/dub/rain-raw.ogg","./assets/dub/rain-zh.ogg","./assets/favicon.svg","./assets/icon-192.png","./assets/icon-512.png","./course.zip","./course/course.mp4","./course/decisions.json","./course/en/1.wav","./course/en/10.wav","./course/en/11.wav","./course/en/2.wav","./course/en/3.wav","./course/en/4.wav","./course/en/5.wav","./course/en/6.wav","./course/en/7.wav","./course/en/8.wav","./course/en/9.wav","./course/ja/1.wav","./course/ja/10.wav","./course/ja/11.wav","./course/ja/2.wav","./course/ja/3.wav","./course/ja/4.wav","./course/ja/5.wav","./course/ja/6.wav","./course/ja/7.wav","./course/ja/8.wav","./course/ja/9.wav","./course/project.json","./course/revised.mp4","./course/zh/1.wav","./course/zh/10.wav","./course/zh/11.wav","./course/zh/2.wav","./course/zh/3.wav","./course/zh/4.wav","./course/zh/5.wav","./course/zh/6.wav","./course/zh/7.wav","./course/zh/8.wav","./course/zh/9.wav","./dub-review-demo.html","./dub-review.css","./dub-review.js","./index.html","./llms.txt","./manifest.webmanifest","./project.schema.json","./releases/v0.4.0.md","./releases/v0.4.1.md","./releases/v0.5.0.md","./robots.txt","./sitemap.xml","./style.css","./validator-license.txt"];
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(
        FILES.map((path) => new Request(new URL(path, self.registration.scope), { cache: 'reload' })),
      );
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(request, { ignoreSearch: true });
      if (hit && request.mode !== 'navigate') return hit;
      try {
        return await fetch(request.mode === 'navigate' ? new Request(request, { cache: 'reload' }) : request);
      } catch {
        if (hit) return hit;
        if (request.mode === 'navigate') {
          const shell = await cache.match('./index.html');
          if (shell) return shell;
        }
        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })(),
  );
});
