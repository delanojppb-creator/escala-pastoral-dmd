/* ============================================================================
 * Coroinhas DMD — Service Worker (PWA Offline-First)
 * Versão do Cache de App Shell: dmd-shell-v1.0.0
 * IMPORTANTE: Este Service Worker gerencia APENAS cache de arquivos estáticos.
 * Os dados do usuário ficam no IndexedDB (CoroinhasDMD_DB) e NUNCA são apagados
 * quando o Service Worker ou a versão do aplicativo é atualizada.
 * ============================================================================ */
const SW_VERSION = '1.5.0';
const CACHE_NAME = `coroinhas-dmd-shell-v${SW_VERSION}`;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('coroinhas-dmd-shell-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data.type === 'GET_SW_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: SW_VERSION, cacheName: CACHE_NAME });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Ignore non-http(s) schemes and internal /api/* calls (handled locally in page engine)
  if (!url.protocol.startsWith('http')) return;
  if (url.pathname.includes('/api/')) return;

  // Navigation requests (HTML shell): Network-First with fast fallback to cached index.html
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
    event.respondWith(
      fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.ok && networkResp.type === 'basic') {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('./index.html', copy.clone());
              cache.put(req, copy);
            }).catch(() => {});
          }
          return networkResp;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cached = (await cache.match(req, { ignoreSearch: true }))
            || (await cache.match('./index.html'))
            || (await cache.match('./'));
          if (cached) return cached;
          return new Response(
            '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Coroinhas DMD — Offline</title></head><body style="font-family:system-ui,sans-serif;background:#0f172a;color:#fff;padding:2rem;text-align:center"><h2>Coroinhas DMD</h2><p>Abra o aplicativo uma vez com internet para concluir o armazenamento offline.</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // Same-origin static assets (manifest, icons): Cache-First with background refresh
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const fetchPromise = fetch(req)
          .then((resp) => {
            if (resp && resp.ok && resp.type === 'basic') {
              cache.put(req, resp.clone()).catch(() => {});
            }
            return resp;
          })
          .catch(() => null);
        return cached || (await fetchPromise) || new Response('', { status: 404 });
      })
    );
  }
});
