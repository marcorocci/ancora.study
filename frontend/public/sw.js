// ==============================================================================
// Ancora Service Worker unificato (F-56 Web Push, F-60 App Shell PWA, F-61 Share Target Android)
// Regola di sicurezza NF-05: non memorizza mai in cache /api/* né URL firmati S3.
// ==============================================================================

const SHELL_CACHE = 'ancora-shell-v19';
const ASSETS_CACHE = 'ancora-assets-v19';
const MAX_ASSETS_ENTRIES = 120;
const SHARE_DB_NAME = 'ancora-share-target';
const SHARE_STORE_NAME = 'shared_items';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/logo.svg',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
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
            .filter((k) => k !== SHELL_CACHE && k !== ASSETS_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharedPayload(payload) {
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
    tx.objectStore(SHARE_STORE_NAME).put(payload, 'latest');
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function handleShareTargetPost(request) {
  try {
    const formData = await request.formData();
    const rawFile = formData.get('file');
    const title = String(formData.get('title') || '').trim();
    const text = String(formData.get('text') || '').trim();
    const url = String(formData.get('url') || '').trim();

    let fileRecord = null;
    if (rawFile && typeof rawFile === 'object' && 'arrayBuffer' in rawFile && rawFile.size > 0) {
      const bytes = await rawFile.arrayBuffer();
      fileRecord = {
        name: rawFile.name || 'condiviso.pdf',
        type: rawFile.type || 'application/octet-stream',
        lastModified: rawFile.lastModified || Date.now(),
        bytes,
      };
    }

    await saveSharedPayload({
      fileRecord,
      title,
      text,
      url,
      receivedAt: Date.now(),
    });

    return Response.redirect(new URL('/share-target?shared=1', self.location.origin).href, 303);
  } catch {
    return Response.redirect(new URL('/library', self.location.origin).href, 303);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // F-61: Intercetta invio multipart da Android Web Share Target
  if (
    url.origin === self.location.origin &&
    url.pathname === '/share-target' &&
    request.method === 'POST'
  ) {
    event.respondWith(handleShareTargetPost(request));
    return;
  }

  // Non intercetta mai richieste non-GET, rotte API/Actuator/Stats o origini esterne (NF-05)
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/actuator') ||
    url.pathname.startsWith('/stats')
  ) {
    return;
  }

  // Asset statici con hash (/assets/*): Cache First (NF-23)
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSETS_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          return cached;
        }
        const net = await fetch(request);
        if (net.ok) {
          void cache.put(request, net.clone()).then(async () => {
            const keys = await cache.keys();
            if (keys.length > MAX_ASSETS_ENTRIES) {
              const overflow = keys.slice(0, keys.length - MAX_ASSETS_ENTRIES);
              await Promise.all(overflow.map((k) => cache.delete(k)));
            }
          });
        }
        return net;
      })
    );
    return;
  }

  // Navigazioni SPA: Network First con fallback su /index.html in cache per funzionamento offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put('/index.html', clone));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
        })
    );
    return;
  }

  // Icone, manifest e logo: Stale-While-Revalidate
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = fetch(request)
        .then((res) => {
          if (res.ok) {
            void cache.put(request, res.clone());
          }
          return res;
        })
        .catch(() => cached || Response.error());
      return cached || networkPromise;
    })
  );
});

// F-56: Notifiche Web Push VAPID (anche su iOS con PWA aggiunta alla schermata Home)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Ancora',
    body: 'Hai carte in scadenza da ripassare',
    url: '/study',
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || payload.url,
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: payload.url },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/study';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
