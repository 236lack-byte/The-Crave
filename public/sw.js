// Service Worker for The Crave PWA & Expo Wrapper
const CACHE_NAME = 'the-crave-v3';
const IMAGE_CACHE_NAME = 'the-crave-images-v1';
const MAX_CACHED_IMAGES = 180;
const STATIC_ASSETS = [
  '/manifest.json',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
  '/app-icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME && key !== IMAGE_CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Cache Firebase Storage photos locally on the device. Image URLs are immutable
  // after upload, so a cache-first response avoids repeat Storage downloads.
  const firebaseImageHost = [
    'firebasestorage.googleapis.com',
    'storage.googleapis.com',
    'firebasestorage.app',
  ].includes(url.hostname);
  if (event.request.destination === 'image' && firebaseImageHost) {
    event.respondWith((async () => {
      const cache = await caches.open(IMAGE_CACHE_NAME);
      const cachedResponse = await cache.match(event.request);
      if (cachedResponse) return cachedResponse;

      const response = await fetch(event.request);
      if (response.ok || response.type === 'opaque') {
        event.waitUntil((async () => {
          try {
            await cache.put(event.request, response.clone());
            const requests = await cache.keys();
            const excess = requests.length - MAX_CACHED_IMAGES;
            if (excess > 0) {
              await Promise.all(requests.slice(0, excess).map((request) => cache.delete(request)));
            }
          } catch {
            // A full or unavailable device cache must not block image display.
          }
        })());
      }
      return response;
    })());
    return;
  }


  // Skip API, Firebase, dev server, and third-party origins
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/node_modules/') ||
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('firebase') ||
    url.hostname.includes('identitytoolkit') ||
    url.hostname !== self.location.hostname
  ) {
    return;
  }

  // Network-first for HTML navigations so fresh deploys never get stuck on old cached shells
  if (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request).then((res) => res || caches.match('/')))
    );
    return;
  }

  // Cache-first + background refresh for static icons/images/assets
  if (STATIC_ASSETS.includes(url.pathname) || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(event.request).then((cachedResponse) => {
          const fetchPromise = fetch(event.request)
            .then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                cache.put(event.request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => cachedResponse);

          return cachedResponse || fetchPromise;
        });
      })
    );
  }
});
