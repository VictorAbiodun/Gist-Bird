// Service Worker for Gist Bird — reliable network-first navigation + cache-first assets
const CACHE_NAME = 'gist-bird-v5';
const PAGE_CACHE = 'gist-bird-pages-v5';

const PRECACHE_URLS = [
  '/offline',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/bird-typing.svg',
  '/icons/paper.png',
  '/icons/map.png',
  '/emojis/heart.svg',
  '/emojis/laugh.svg',
  '/emojis/shock.svg',
  '/emojis/cry.svg',
  '/emojis/shy.svg',
  '/emojis/side-eye.svg',
  '/emojis/moon.svg',
  '/mascot/wave.jpg',
  '/mascot/cool.jpg',
  '/mascot/curious.jpg',
  '/mascot/fly.jpg',
  '/images/home-bird.jpg',
  '/assets/message-tree.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME && key !== PAGE_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Static assets: cache-first with network fallback
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/mascot/') ||
    url.pathname.startsWith('/avatars/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/crests/') ||
    url.pathname.startsWith('/emojis/') ||
    url.pathname.startsWith('/images/') ||
    url.pathname.startsWith('/assets/')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // Page navigations: always network-first so fresh deploys & dynamic data never go stale,
  // falling back to cached copy or /offline only when truly offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(PAGE_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return caches.match('/offline');
        })
    );
  }
});

// ───────────────────────── Native Push Notifications & Clicks ─────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = (event.notification.data && event.notification.data.url) || '/home';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clientList.length > 0 && 'focus' in clientList[0] && 'navigate' in clientList[0]) {
        clientList[0].focus();
        return clientList[0].navigate(targetUrl);
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  try {
    const payload = event.data.json();
    const title = payload.title || 'Gist Bird';
    const options = {
      body: payload.body || 'You have a new message',
      icon: payload.icon || '/icons/icon.svg',
      badge: payload.badge || '/icons/paper.png',
      data: { url: payload.url || '/home' },
      tag: payload.tag || 'gist-bird-message',
      renotify: true,
      vibrate: [180, 90, 180],
      actions: [
        { action: 'open', title: 'Reply' },
        { action: 'dismiss', title: 'Mark read' },
      ],
    };
    event.waitUntil(self.registration.showNotification(title, options));
  } catch (_e) {
    event.waitUntil(
      self.registration.showNotification('Gist Bird', {
        body: event.data.text(),
        icon: '/icons/icon.svg',
        badge: '/icons/paper.png',
      })
    );
  }
});
