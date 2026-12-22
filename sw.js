const APP_VERSION = '2026.12.22-3';
const CACHE_NAME = 'neurocodex-offline-v14';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];
const EXTERNAL_ASSETS = [
  'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js'
];

async function precacheAll() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(
    CORE_ASSETS.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) await cache.put(url, res);
      } catch (_) {}
    })
  );
  await Promise.all(
    EXTERNAL_ASSETS.map(async (url) => {
      try {
        const req = new Request(url, { mode: 'no-cors' });
        const res = await fetch(req);
        if (res) await cache.put(url, res);
      } catch (_) {}
    })
  );
}

async function notifyAllClients(payload) {
  try {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    list.forEach((client) => {
      try { client.postMessage(payload); } catch (_) {}
    });
  } catch (_) {}
}

function responseSignature(res) {
  if (!res) return '';
  const etag = res.headers.get('etag') || '';
  const lm = res.headers.get('last-modified') || '';
  const cl = res.headers.get('content-length') || '';
  return `${etag}|${lm}|${cl}`;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheAll().then(async () => {
      // Activate immediately only on fresh first-time install; when updating an existing
      // installation, remain in waiting state so the app shows the in-app Update Banner.
      const existingClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (existingClients.length === 0) {
        await self.skipWaiting();
      }
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'REFRESH_CACHE') {
    event.waitUntil(
      precacheAll().then(() => {
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: 'CACHE_REFRESHED', cache: CACHE_NAME, version: APP_VERSION });
        }
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isExternalTailwind = EXTERNAL_ASSETS.includes(request.url);

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = (await cache.match('./index.html')) || (await cache.match('./'));
        const prevSig = responseSignature(cached);
        const networkPromise = fetch(request, { cache: 'no-cache' })
          .then(async (res) => {
            if (res && res.ok) {
              const nextSig = responseSignature(res);
              let changed = Boolean(cached && prevSig && nextSig && prevSig !== nextSig);
              if (cached && (!prevSig || !nextSig)) {
                try {
                  const [oldTxt, newTxt] = await Promise.all([cached.clone().text(), res.clone().text()]);
                  changed = oldTxt.length !== newTxt.length || oldTxt !== newTxt;
                } catch (_) {}
              }
              await cache.put('./index.html', res.clone());
              await cache.put('./', res.clone());
              if (changed) {
                notifyAllClients({ type: 'APP_UPDATE_AVAILABLE', version: APP_VERSION });
              }
            }
            return res;
          })
          .catch(() => null);
        // Instant offline-first load when cached; refresh & notify in background
        return cached || (await networkPromise) || new Response('NeuroCodex offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })
    );
    return;
  }

  if (isSameOrigin || isExternalTailwind) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: isSameOrigin });
        const networkPromise = fetch(isExternalTailwind ? new Request(request.url, { mode: 'no-cors' }) : request)
          .then((res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(isExternalTailwind ? request.url : request, res.clone());
            }
            return res;
          })
          .catch(() => null);
        const result = cached || (await networkPromise);
        return result || Response.error();
      })
    );
  }
});
