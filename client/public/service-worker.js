/**
 * Med-Verify PRO - Active Self-Destruct Service Worker
 * Purges all cached application shells, offline assets, claims active clients,
 * and unregisters itself to prevent stale assets or reload loops.
 */

self.addEventListener('install', (event) => {
  console.log('🧹 PWA Service Worker: Self-Destruct Installing...');
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.map((key) => {
            console.log('🧹 Flushing Cache database:', key);
            return caches.delete(key);
          })
        );

        // Claim clients before unregistering so active tabs release the legacy worker
        await self.clients.claim();

        console.log('🧹 Unregistering Service Worker...');
        await self.registration.unregister();
        console.log('🧹 Purge successful.');
      } catch (err) {
        console.error('Service Worker purge error:', err);
      }
    })()
  );
});
