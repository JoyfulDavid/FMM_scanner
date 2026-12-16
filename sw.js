const CACHE_NAME = 'fmm27-scanner-v1';
const ASSETS = ['./', './index.html', './manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Web Share Target POST 수신 (갤러리에서 공유로 보낸 사진 캐시 저장 후 리다이렉트)
  if (event.request.method === 'POST' && url.searchParams.get('share-target') === '1') {
    event.respondWith((async () => {
      try {
        const formData = await event.request.formData();
        const files = formData.getAll('images');
        const cache = await caches.open('fmm27-shared-files');
        let idx = 0;
        for (const file of files) {
          if (file && file.size > 0) {
            await cache.put(
              `./shared-image-${Date.now()}-${idx++}`,
              new Response(file, {
                headers: {
                  'Content-Type': file.type || 'image/jpeg',
                  'X-File-Name': encodeURIComponent(file.name || `shared_${idx}.jpg`)
                }
              })
            );
          }
        }
      } catch (e) {}
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  // 정적 파일 캐시 우선 + 네트워크 폴백
  if (event.request.method === 'GET') {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        return (
          cached ||
          fetch(event.request)
            .then((res) => {
              if (res && res.status === 200 && url.origin === location.origin) {
                const copy = res.clone();
                caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
              }
              return res;
            })
            .catch(() => cached)
        );
      })
    );
  }
});
