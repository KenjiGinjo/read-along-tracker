const CACHE = 'readalong-runtime-v1'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || !url.pathname.includes('/runtime/')) return
  event.respondWith(serveRuntime(event.request))
})

async function serveRuntime(request) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) {
    try {
      await cache.put(request, response.clone())
    } catch {
      // A browser can refuse to cache the model. The response is still usable.
    }
  }
  return response
}
