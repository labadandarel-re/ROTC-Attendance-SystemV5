const VERSION = 'adssu-rotc-v533-shell-1';
const SHELL = `${VERSION}-shell`;
// Keep the existing private photo cache so this UI refresh does not evict
// cadet photos that officers already prepared for offline training.
const PHOTOS = 'adssu-rotc-v53-shell-2-photos';
const APP_ROOT = new URL('./', self.registration.scope);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    const indexUrl = new URL('./', APP_ROOT);
    const response = await fetch(indexUrl, { cache: 'reload' });
    if (!response.ok) throw new Error(`Could not cache the ADSSU app shell (${response.status}).`);
    await cache.put(indexUrl, response.clone());

    // The service worker is registered after the first page load. Precache the
    // built script, CSS, manifest and app icons now so the very first install
    // can still launch the app when the device later goes offline.
    const html = await response.text();
    const assets = new Set([
      new URL('adssu-rotc-logo.webp', APP_ROOT).href,
      new URL('ph-army-seal.webp', APP_ROOT).href,
    ]);
    const attributePattern = /\b(?:src|href)=[\"']([^\"']+)[\"']/gi;
    let match;
    while ((match = attributePattern.exec(html)) !== null) {
      const value = match[1];
      if (!value || value.startsWith('data:') || value.startsWith('javascript:')) continue;
      try {
        const asset = new URL(value, indexUrl);
        if (asset.origin === self.location.origin && /\.(?:js|css|webmanifest|png|webp|svg|woff2?)$/i.test(asset.pathname)) {
          assets.add(asset.href);
        }
      } catch { /* Ignore malformed or external asset references. */ }
    }

    // Cache the PWA manifest and its icons.
    const webManifestUrl = [...assets].find((asset) => asset.endsWith('.webmanifest'));
    if (webManifestUrl) {
      try {
        const manifestResponse = await fetch(webManifestUrl, { cache: 'reload' });
        if (manifestResponse.ok) {
          await cache.put(webManifestUrl, manifestResponse.clone());
          const manifest = await manifestResponse.json();
          for (const icon of manifest.icons || []) {
            const iconUrl = new URL(icon.src, webManifestUrl);
            if (iconUrl.origin === self.location.origin) assets.add(iconUrl.href);
          }
        }
      } catch { /* The app can still install if an optional icon is unavailable. */ }
    }

    // React route screens are split into dynamic chunks. Cache every emitted
    // first-party JS/CSS asset on install so a screen first opened while
    // offline does not fail because its route chunk was never downloaded.
    const buildManifestUrl = new URL('manifest.json', APP_ROOT);
    try {
      const buildManifestResponse = await fetch(buildManifestUrl, { cache: 'reload' });
      if (buildManifestResponse.ok) {
        await cache.put(buildManifestUrl, buildManifestResponse.clone());
        const buildManifest = await buildManifestResponse.json();
        for (const entry of Object.values(buildManifest)) {
          const files = [entry.file, ...(entry.css || []), ...(entry.assets || [])];
          for (const file of files) {
            if (!file) continue;
            const assetUrl = new URL(file, APP_ROOT);
            if (assetUrl.origin === self.location.origin && /\.(?:js|css|webmanifest|png|webp|svg|woff2?)$/i.test(assetUrl.pathname)) {
              assets.add(assetUrl.href);
            }
          }
        }
      }
    } catch { /* Keep shell install available if a build manifest is absent. */ }

    await Promise.allSettled([...assets].map(async (asset) => {
      if (asset === webManifestUrl) return;
      const assetResponse = await fetch(asset, { cache: 'reload' });
      if (assetResponse.ok && assetResponse.type !== 'opaque') await cache.put(asset, assetResponse);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('adssu-rotc-') && ![SHELL, PHOTOS].includes(key)).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/') && !url.pathname.endsWith('/api/cadet-photo.php')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) (await caches.open(SHELL)).put(new URL('./', APP_ROOT), response.clone());
        return response;
      } catch {
        return (await caches.match(new URL('./', APP_ROOT))) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.endsWith('/api/cadet-photo.php')) {
    event.respondWith((async () => {
      const cache = await caches.open(PHOTOS);
      try {
        const response = await fetch(request);
        if (response.ok && response.type !== 'opaque') await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.includes('/assets/') || url.pathname.endsWith('.webp') || url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('.webmanifest')) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'adssu-rotc-attendance-sync') {
    event.waitUntil((async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clients.forEach((client) => client.postMessage({ type: 'ADSSU_SYNC_PENDING_ATTENDANCE' }));
    })());
  }
});
