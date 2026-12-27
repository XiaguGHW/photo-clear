// 高画质模型（约 32 MB）由 worker.js 按需下载，存在 qingxi-hq-v1
// 首次联网时把全部文件存进手机，之后优先用本地文件
const NAME = 'qingxi-v2';
const FILES = ['./', 'index.html', 'app.js', 'worker.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'sample-before.jpg', 'sample-after.jpg',
  'lib/tf.min.js', 'lib/tf-backend-webgpu.min.js', 'lib/tf-backend-wasm.min.js', 'lib/tfjs-backend-wasm-simd.wasm', 'lib/tfjs-backend-wasm.wasm',
  'model/shapes.json', 'model/clean.bin', 'model/keep.bin', 'model/check.json', 'model/hq-shapes.json', 'model/hq-check.json'];
addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('qingxi-') && !k.startsWith('qingxi-hq-') && k !== NAME).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true, cacheName: NAME }).then(r => r || fetch(e.request)));
});
