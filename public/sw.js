// Offline cold launch for the Today screen. Registered as /sw.js?v=<build>, so
// every deploy installs a new worker with its own cache and drops the old one.
const CACHE = `aloft-${new URL(self.location.href).searchParams.get('v') ?? ''}`;
const SHELL = '/';
// vinext emits content-hashed, immutable build assets here.
const isAsset = (url) =>
  url.origin === self.location.origin &&
  url.pathname.startsWith('/_next/static/');
// Never store sign-in redirects or error pages.
const storable = (response) =>
  response.ok && response.type === 'basic' && !response.redirected;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// The first page load happens before this worker controls it, so the page
// sends the build assets it loaded and the worker stores them with the shell.
self.addEventListener('message', (event) => {
  const urls = event.data?.precache;
  if (!Array.isArray(urls)) return;
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const wanted = [
        SHELL,
        ...urls.filter(
          (url) => typeof url === 'string' && isAsset(new URL(url)),
        ),
      ];
      await Promise.all(
        wanted.map(async (url) => {
          if (await cache.match(url)) return;
          const response = await fetch(url, { credentials: 'same-origin' });
          if (storable(response)) await cache.put(url, response);
        }),
      );
    }),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (isAsset(url)) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (storable(response)) void cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  // Only the Today document is kept; /api/* and every other request go
  // straight to the network and are never stored.
  if (
    request.mode !== 'navigate' ||
    url.origin !== self.location.origin ||
    url.pathname !== SHELL
  )
    return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (storable(response)) {
          const copy = response.clone();
          void caches.open(CACHE).then((cache) => cache.put(SHELL, copy));
        }
        return response;
      })
      .catch(async () => (await caches.match(SHELL)) ?? Response.error()),
  );
});
