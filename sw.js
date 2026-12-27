// 高画质模型（约 32 MB）由 worker.js 按需下载，存在 qingxi-hq-v1
// 首次联网时把全部文件存进手机，之后优先用本地文件
const NAME = 'qingxi-v5';
const FILES = ['./', 'index.html', 'app.js', 'store.js', 'worker.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'sample-before.jpg', 'sample-after.jpg',
  'lib/tf.min.js', 'lib/tf-backend-webgpu.min.js', 'lib/tf-backend-wasm.min.js', 'lib/tfjs-backend-wasm-simd.wasm', 'lib/tfjs-backend-wasm.wasm',
  'model/shapes.json', 'model/clean.bin', 'model/keep.bin', 'model/check.json', 'model/hq-shapes.json', 'model/hq-check.json'];
addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('qingxi-') && !k.startsWith('qingxi-hq-') && k !== NAME).map(k => caches.delete(k)))).then(() => clients.claim())));
// 隐私限制：只放行本站的 GET 下载，其余请求一律拦截；返回的程序文件也带上同样的限制
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'";
const guard = r => {
  if (!r.ok || !/html|javascript/.test(r.headers.get('Content-Type') || '')) return r;
  const h = new Headers(r.headers); h.set('Content-Security-Policy', CSP);
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};
addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url);
  if (u.protocol === 'blob:' || u.protocol === 'data:') return;
  if (u.origin === location.origin && q.method === 'GET')
    e.respondWith(caches.match(q, { ignoreSearch: true, cacheName: NAME }).then(r => r || fetch(q)).then(guard));
  else e.respondWith(Response.error());
});
