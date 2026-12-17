/* FMM27 선수 스캐너 - 서비스 워커
 * 하는 일: (1) 앱 파일을 저장해 오프라인에서도 열기 (2) 갤러리 "공유" 로 받은 사진을 앱에 넘기기
 * 모든 경로는 상대 경로(GitHub Pages 하위 주소 /저장소이름/ 에서도 동작)
 * 앱 파일을 고친 뒤에는 아래 VERSION 숫자를 올려야 새 파일이 반영된다.
 */
const VERSION = 'v1';
const SHELL = 'fmm27-shell-' + VERSION;
const RUNTIME = 'fmm27-runtime';
const SHARED = 'fmm27-shared';
const SHELL_FILES = ['./', './index.html', './app.js', './scanner-core.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k.startsWith('fmm27-shell-') && k !== SHELL).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

async function handleShare(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('screenshots').filter((f) => f && f.name);
    const cache = await caches.open(SHARED);
    const old = await cache.keys();
    await Promise.all(old.map((k) => cache.delete(k)));
    let n = 0;
    for (const f of files) {
      await cache.put('shared/' + (n++) + '/' + encodeURIComponent(f.name),
        new Response(f, { headers: { 'Content-Type': f.type || 'image/jpeg' } }));
    }
  } catch (e) { /* 실패해도 앱은 열어준다 */ }
  return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  const scopeUrl = new URL(self.registration.scope);

  if (req.method === 'POST' && url.origin === scopeUrl.origin && url.pathname === scopeUrl.pathname) {
    event.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET') return;

  if (url.origin === scopeUrl.origin) {
    // 우리 앱 파일: 인터넷이 되면 최신 파일을, 안 되면 저장된 파일을 사용
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
    return;
  }
  // 외부 파일(Tailwind, Tesseract, 글꼴): 저장된 게 있으면 바로 쓰고, 뒤에서 새로 받아 둔다
  event.respondWith(
    caches.open(RUNTIME).then((cache) => cache.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(() => hit);
      return hit || net;
    }))
  );
});
