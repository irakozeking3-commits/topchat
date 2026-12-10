/* Tokpat service worker. BUILD is replaced by the server so every release gets a new cache. */
const BUILD = '__BUILD__';
const STATIC = 'tc-static-' + BUILD;
const PRECACHE = ['/offline', '/manifest.webmanifest', '/logo-192.png', '/logo-64.png', '/icon-512.png'];
const SENSITIVE = /^\/(api|tc-control)(\/|$)/;

// one missing file must never stop the app from installing
self.addEventListener('install', (e) => { e.waitUntil(caches.open(STATIC).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {}))))); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('tc-') && k !== STATIC) await caches.delete(k); await self.clients.claim(); })());
});
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
  if (e.data === 'clear') e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('tc-')).map((k) => caches.delete(k)))));
});
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return; // never touch third-party (e.g. private storage) requests
  if (SENSITIVE.test(url.pathname)) return; // API and admin responses are never cached
  if (req.mode === 'navigate') {
    // Pages are server-rendered per session (auth redirects), so never serve a cached copy of them; only the offline page when the network is down.
    e.respondWith(fetch(req).catch(async () => (await caches.match('/offline')) || new Response('Offline', { status: 503 })));
    return;
  }
  if (/\.(js|css|png|svg|webmanifest|ico|woff2?)$/.test(url.pathname)) {
    e.respondWith((async () => {
      const cache = await caches.open(STATIC);
      // versioned URLs (?v=build) never change, so the cache is always right; unversioned ones are network-first so a release is never mixed with old files
      if (url.searchParams.has('v')) {
        const hit = await cache.match(req); if (hit) return hit;
        try { const r = await fetch(req); if (r.ok) cache.put(req, r.clone()); return r; } catch { return new Response('', { status: 504 }); }
      }
      try { const r = await fetch(req); if (r.ok) cache.put(req, r.clone()); return r; } catch { return (await cache.match(req)) || new Response('', { status: 504 }); }
    })());
  }
});
// Web Push: the server only ever sends a short title/body/url; nothing private is cached here.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Tokpat', body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => { const wins = await clients.matchAll({ type: 'window', includeUncontrolled: true }); if (wins.some((w) => w.visibilityState === 'visible' && w.focused)) return; /* the open app already shows it live */ return self.registration.showNotification(String(d.title || 'Tokpat').slice(0, 80), { body: String(d.body || '').slice(0, 200), icon: '/logo-192.png', badge: '/logo-64.png', tag: d.tag || undefined, data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/home' }, renotify: !!d.tag }); })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = (e.notification.data && e.notification.data.url) || '/home';
  e.waitUntil((async () => { const all = await clients.matchAll({ type: 'window', includeUncontrolled: true }); for (const c of all) if ('focus' in c) { await c.focus(); if ('navigate' in c) c.navigate(url); return; } await clients.openWindow(url); })());
});
