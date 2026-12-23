// Stocky QOD — Service Worker
//
// Keeps on the device what Stocky needs to open without internet:
//  • the app itself: every JS/CSS file of ONE build plus the page that loads
//    them, stored together when this worker installs. The build writes the
//    list below (offline-build.ts), so each deploy brings a new worker.
//    Online, pages still come from the network first and ask for the newest
//    files; the stored page is only used offline, with the files of its own
//    build, so versions never mix.
//  • product photos downloaded with "Mode hors ligne" (src/utils/offlinePhotos.ts).

const BUILD = { version: 'dev', files: [] };

const APP_CACHE = `stocky-app-${BUILD.version}`;
const PHOTO_CACHE = 'stocky-photos-v1';   // same name in src/utils/offlinePhotos.ts
const ASSET_CACHE = 'stocky-company-v1';  // logos and stamps, for PDFs
const SHELL_URL = '/';
const BUILD_FILES = new Set(BUILD.files);
// On a connection that is up but does not answer, open the stored app.
const NAVIGATION_TIMEOUT_MS = 8000;

const isHtml = response => (response.headers.get('content-type') || '').includes('text/html');

async function storeApp() {
  const cache = await caches.open(APP_CACHE);
  const shell = await fetch(SHELL_URL, { cache: 'no-store' });
  if (!shell.ok || !isHtml(shell)) throw new Error('App page unavailable');
  const html = await shell.clone().text();
  // During a deploy the page and this worker could come from two builds.
  const entry = BUILD.files.length ? (html.match(/src="(\/assets\/[^"]+\.js)"/) || [])[1] : null;
  if (BUILD.files.length && !BUILD_FILES.has(entry)) throw new Error('Page and worker come from different builds');

  const queue = [...BUILD.files];
  const next = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      // File names carry a hash of their content: one already stored for an
      // earlier build is the same file.
      const known = await caches.match(url);
      const response = known || await fetch(url);
      // The server answers an unknown address with the app's page.
      if (!response.ok || isHtml(response)) throw new Error(`${url} unavailable`);
      await cache.put(url, response);
    }
  };
  await Promise.all(Array.from({ length: 6 }, next));
  await cache.put(SHELL_URL, shell);
}

self.addEventListener('install', (event) => {
  event.waitUntil(storeApp());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = [APP_CACHE, PHOTO_CACHE, ASSET_CACHE];
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith('stocky-') && !keep.includes(k)).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

async function openPage(request) {
  const network = fetch(request);
  network.catch(() => {}); // handled below, or no longer needed
  const stored = async () => (await caches.open(APP_CACHE)).match(SHELL_URL);
  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(resolve, NAVIGATION_TIMEOUT_MS); });
  try {
    const answer = await Promise.race([network, slow]);
    return answer || (await stored()) || await network;
  } catch {
    return (await stored()) || new Response('Hors ligne', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  } finally {
    clearTimeout(timer);
  }
}

async function appFile(request, path) {
  return (await (await caches.open(APP_CACHE)).match(path)) || fetch(request);
}

// The stored copy, looked up without the query some callers add to skip the
// browser's cache. Without internet, the small photo replaces a missing large one.
async function productPhoto(request, url) {
  const cache = await caches.open(PHOTO_CACHE);
  const address = url.origin + url.pathname;
  const hit = await cache.match(address, { ignoreVary: true });
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch (error) {
    const small = await cache.match(address.replace(/\.[^./]+$/, '.thumb.jpg'), { ignoreVary: true });
    if (small) return small;
    throw error;
  }
}

async function companyImage(request, url) {
  const cache = await caches.open(ASSET_CACHE);
  const address = url.origin + url.pathname;
  try {
    const response = await fetch(request);
    if (response.ok && response.type !== 'opaque') await cache.put(address, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    const hit = await cache.match(address, { ignoreVary: true });
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') { event.respondWith(openPage(request)); return; }

  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (BUILD_FILES.has(url.pathname)) event.respondWith(appFile(request, url.pathname));
    else if (url.pathname.startsWith('/catalogue-images/')) event.respondWith(productPhoto(request, url));
    return;
  }
  if (url.pathname.startsWith('/storage/v1/object/public/product-photos/')) event.respondWith(productPhoto(request, url));
  else if (url.pathname.startsWith('/storage/v1/object/public/company-assets/')) event.respondWith(companyImage(request, url));
  // Everything else (database, functions) goes straight to the network.
});

// ===== Web Push (Tasks / Delivery module) =====

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'Notification', body: event.data ? event.data.text() : '' }; }

  const title = data.title || 'Notification';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon-192x192.png',
    badge: '/icon-192x192.png',
    tag: data.tag || data.task_id || undefined,
    renotify: !!data.tag || !!data.task_id,
    requireInteraction: !!data.requireInteraction,
    data: { url: data.url || '/tasks', task_id: data.task_id || null },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only open pages of this app, whatever the notification carries.
  const requested = (event.notification.data && event.notification.data.url) || '/tasks';
  let targetUrl = '/tasks';
  try {
    const url = new URL(requested, self.location.origin);
    if (url.origin === self.location.origin) targetUrl = url.pathname + url.search + url.hash;
  } catch (e) { /* keep /tasks */ }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      // Focus an existing tab if one is open, otherwise open a new one.
      const existing = clientsArr.find(c => 'focus' in c);
      if (existing) {
        existing.navigate(targetUrl).catch(() => {});
        return existing.focus();
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
