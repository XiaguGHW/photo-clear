// 推理线程：标准 = Real-ESRGAN general-x4v3，高画质 = RealESRGAN_x4plus，全部在本机运行
// 隐私限制：本线程只能从本站下载文件，不能外发数据
{
  const real = self.fetch.bind(self);
  self.fetch = (u, o) => {
    const q = new Request(u, o);
    return q.method === 'GET' && new URL(q.url).origin === location.origin ? real(q) : Promise.reject(new TypeError('已拦截外发请求'));
  };
  for (const n of ['XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport']) try { self[n] = undefined; } catch {}
}
self.regeneratorRuntime = undefined;   // 预先声明，推理库就不会动态执行代码（会被隐私限制拦截）
importScripts('lib/tf.min.js', 'lib/tf-backend-webgpu.min.js', 'lib/tf-backend-wasm.min.js');
const PAD = 12, HQ_CACHE = 'qingxi-hq-v1', HQ_FILES = ['model/hq-1.bin', 'model/hq-2.bin'], HQ_BYTES = 33395974;
let HQ = null;
let shapes, raw = {}, W = null, blended = -1, stop = false, chain = Promise.resolve();

function half(buf) {
  const u = new Uint16Array(buf), o = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) {
    const h = u[i], s = h & 0x8000 ? -1 : 1, e = h >> 10 & 31, f = h & 1023;
    o[i] = e ? s * 2 ** (e - 15) * (1 + f / 1024) : s * 2 ** -14 * (f / 1024);
  }
  return o;
}
// 两套官方权重按比例混合，得到不同的降噪强度
function setDenoise(d) {
  if (d === blended) return;
  W?.forEach(t => t.dispose());
  let p = 0;
  W = shapes.map(s => {
    const n = s.reduce((a, b) => a * b, 1), v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = raw.clean[p + i] * d + raw.keep[p + i] * (1 - d);
    p += n;
    return tf.tensor(v, s);
  });
  blended = d;
}
// x: [1,h,w,3] 0..1；k: 输出倍数 1/2/4
function net(x, k) {
  return tf.tidy(() => {
    let i = 0, y = x;
    // 权重顺序：conv.w conv.b prelu … 最后一层 conv.w conv.b
    while (i < W.length) {
      y = tf.add(tf.conv2d(y, W[i], 1, 'same'), W[i + 1]);
      i += 2;
      if (i < W.length) y = tf.prelu(y, W[i++].reshape([1, 1, 64]));
    }
    y = tf.clipByValue(tf.depthToSpace(tf.add(y, tf.tile(x, [1, 1, 1, 16])), 4), 0, 1);
    return k === 4 ? y : tf.avgPool(y, 4 / k, 4 / k, 'valid');
  });
}
// 高画质网络（RRDBNet，23 组）
function netHQ(x, k) {
  return tf.tidy(() => {
    let i = 0;
    const conv = (y, act) => { const r = tf.fused.conv2d({ x: y, filter: HQ[i], bias: HQ[i + 1], strides: 1, pad: 'same', ...(act ? { activation: 'leakyrelu', leakyreluAlpha: .2 } : {}) }); i += 2; return r; };
    const first = conv(x);
    let y = first;
    for (let b = 0; b < 23; b++) y = tf.tidy(() => {
      let z = y;
      for (let r = 0; r < 3; r++) z = tf.tidy(() => {
        let all = z;
        for (let c = 0; c < 4; c++) all = tf.concat([all, conv(all, true)], 3);
        return tf.add(z, tf.mul(conv(all), .2));
      });
      return tf.add(y, tf.mul(z, .2));
    });
    y = tf.add(first, conv(y));
    for (let u = 0; u < 2; u++) y = conv(tf.image.resizeNearestNeighbor(y, [y.shape[1] * 2, y.shape[2] * 2]), true);
    y = tf.clipByValue(conv(conv(y, true)), 0, 1);
    return k === 4 ? y : tf.avgPool(y, 4 / k, 4 / k, 'valid');
  });
}
const openCache = async () => { try { return await caches.open(HQ_CACHE); } catch { return null; } };
const hqSaved = async () => { const c = await openCache(); if (!c) return false; for (const f of HQ_FILES) if (!await c.match(f)) return false; return true; };
// 先读本机已存的文件，没有才下载；下载完整后存起来供离线使用
async function hqBytes() {
  const c = await openCache(), all = new Uint8Array(HQ_BYTES);
  let got = 0;
  for (const [n, f] of HQ_FILES.entries()) {
    const size = n ? HQ_BYTES - 16697986 : 16697986, start = got, hit = await c?.match(f);
    let r = hit;
    if (!r) { try { r = await fetch(f); } catch { throw Error('高画质模型下载失败，请检查网络'); } }
    if (!r.ok) throw Error('高画质模型下载失败（' + r.status + '）');
    const rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      if (got + value.length > start + size) throw Error('高画质模型文件不完整，请重试');
      all.set(value, got); got += value.length;
      postMessage({ type: 'load', p: got / HQ_BYTES, local: !!hit });
    }
    if (got !== start + size) throw Error('高画质模型下载中断，请重试');
    if (!hit) try { await c?.put(f, new Response(all.slice(start, got), { headers: { 'Content-Type': 'application/octet-stream' } })); } catch {}
  }
  return all.buffer;
}
async function loadHQ() {
  if (HQ) return;
  const [s, ref, buf] = await Promise.all([fetch('model/hq-shapes.json').then(r => r.json()), fetch('model/hq-check.json').then(r => r.json()), hqBytes()]);
  const v = half(buf); let p = 0;
  HQ = s.map(q => { const n = q.reduce((a, b) => a * b, 1), t = tf.tensor(v.slice(p, p + n), q); p += n; return t; });
  const r = await check(netHQ), d = Math.max(...r.map((q, i) => Math.abs(q - ref[i])));
  self.hqCheck = r;
  if (!(d < .03) && ref.some(q => q)) { HQ.forEach(t => t.dispose()); HQ = null; throw Error('高画质模型在这台设备上自检未通过，请用标准模式'); }
}
// 自检：固定输入与预存结果对比，算错的显卡后端不用
async function check(f = net) {
  const v = new Float32Array(32 * 32 * 3);
  for (let i = 0; i < v.length; i++) v[i] = .5 + .5 * Math.sin(i * .037) * Math.cos(i * .0011);
  const x = tf.tensor(v, [1, 32, 32, 3]), y = f(x, 4), q = tf.avgPool(y, 16, 16, 'valid');
  const r = await q.data();
  tf.dispose([x, y, q]);
  return Array.from(r);
}
async function init(force, avoid = []) {
  const get = async (u, t) => { const r = await fetch(u); if (!r.ok) throw Error(u + ' ' + r.status); return r[t](); };
  const [s, c, k, ref] = await Promise.all([get('model/shapes.json', 'json'), get('model/clean.bin', 'arrayBuffer'), get('model/keep.bin', 'arrayBuffer'), get('model/check.json', 'json')]);
  shapes = s; raw = { clean: half(c), keep: half(k) };
  tf.wasm.setWasmPaths('lib/');
  const log = [];
  for (const b of (force ? [force] : ['webgpu', 'webgl', 'wasm']).filter((q, i, l) => !avoid.includes(q) || i === l.length - 1)) {
    try {
      if (b === 'webgpu' && !self.navigator.gpu) throw Error('不支持');
      W = null; blended = -1;
      if (!await tf.setBackend(b)) throw Error('无法启动');
      await tf.ready();
      setDenoise(1);
      const r = await check(), d = Math.max(...r.map((q, i) => Math.abs(q - ref[i])));
      if (!(d < .03) && !force) throw Error('自检偏差 ' + d);
      return { backend: b, log, check: r };
    } catch (e) { log.push(b + ': ' + e.message); }
  }
  throw Error('没有可用的计算方式（' + log.join('；') + '）');
}
// 边缘用镜像填充，避免照片四边出现条纹
const mirror = (i, n) => { if (n === 1) return 0; const p = 2 * n - 2; i = ((i % p) + p) % p; return i < n ? i : p - i; };
// 计算一块，并收集显卡报错。任何一步失败都返回 null
async function infer(fn, v, T, k) {
  const gpu = tf.getBackend() === 'webgpu' ? tf.backend().device : null, scopes = ['out-of-memory', 'validation', 'internal'];
  const say = t => postMessage({ type: 'log', text: t });
  let inp, out, f = null;
  try {
    if (gpu) for (const n of scopes) gpu.pushErrorScope(n);
    inp = tf.tensor(v, [1, T, T, 3]); out = fn(inp, k);
    f = await (gpu ? Promise.race([out.data(), gpu.lost.then(() => { throw Error('显卡连接中断'); })]) : out.data());
  } catch (e) { say('计算报错：' + (e?.message || e)); }
  if (gpu) for (const _ of scopes) { const e = await gpu.popErrorScope().catch(x => ({ message: '无法读取显卡状态 ' + (x?.message || '') })); if (e) { f = null; say('显卡报错：' + String(e.message).slice(0, 200)); } }
  try { tf.dispose([inp, out].filter(Boolean)); } catch {}
  return f;
}
// 核对：结果缩小后应和原图块基本一致。iPhone 的显卡偶尔会混入别的图块的内容，这里能认出来
function deviation(v, f, T, k) {
  const B = 8, n = T / B, a = new Float32Array(n * n * 3), b = new Float32Array(n * n * 3), S = T * k, K = B * k;
  for (let y = 0, p = 0; y < T; y++) for (let x = 0; x < T; x++) { const q = ((y / B | 0) * n + (x / B | 0)) * 3; a[q] += v[p++]; a[q + 1] += v[p++]; a[q + 2] += v[p++]; }
  for (let y = 0, p = 0; y < S; y++) for (let x = 0; x < S; x++) { const q = ((y / K | 0) * n + (x / K | 0)) * 3; b[q] += f[p++]; b[q + 1] += f[p++]; b[q + 2] += f[p++]; }
  let sum = 0, max = 0;
  for (let q = 0; q < a.length; q++) { const d = Math.abs(a[q] / (B * B) - b[q] / (K * K)); if (!(d <= 1)) return { mean: 1, max: 1 }; sum += d; if (d > max) max = d; }
  return { mean: sum / a.length, max };
}
const LIMIT = { mean: .055, max: .2 };
// 第 t 种摆放：t % 4 次旋转，t > 3 再左右翻转；back 为还原
function turn(v, S, t, back) {
  if (!t) return v;
  const o = new Float32Array(v.length), r = t % 4, m = t > 3;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let u = m ? S - 1 - x : x, w = y;
    for (let i = 0; i < r; i++) [u, w] = [S - 1 - w, u];
    const p = (y * S + x) * 3, q = (w * S + u) * 3, d = back ? q : p, s = back ? p : q;
    o[d] = v[s]; o[d + 1] = v[s + 1]; o[d + 2] = v[s + 2];
  }
  return o;
}
// 这种计算方式反复出错时，换下一种（WebGPU → WebGL → CPU），从当前图块继续
async function fallback() {
  const list = ['webgpu', 'webgl', 'wasm'];
  for (const b of list.slice(list.indexOf(tf.getBackend()) + 1)) {
    try { W?.forEach(t => t.dispose()); HQ?.forEach(t => t.dispose()); } catch {}
    W = HQ = null; blended = -1;
    try { if (await tf.setBackend(b)) {
      postMessage({ type: 'log', text: '改用 ' + b + ' 计算' }); await tf.ready(); postMessage({ type: 'engine', backend: b }); return true; } } catch {}
  }
  return false;
}
async function run({ id, data, w, h, k, denoise, mode, skip = [] }) {
  stop = false;
  const had = new Set(skip);
  const hq = mode !== 'std', passes = mode === 'max' ? 8 : 1, prep = async () => { if (hq) await loadHQ(); else setDenoise(denoise); };
  await prep();
  postMessage({ type: 'begin', id });
  const TILE = hq ? 128 : 192, S = TILE * k, fn = hq ? netHQ : net;   // 大模型用小块，控制内存
  const core = TILE - 2 * PAD, nx = Math.ceil(w / core), ny = Math.ceil(h / core), total = nx * ny, px = new Uint8ClampedArray(data);
  let n = had.size, fixed = 0, bad = 0;
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
    if (had.has(ty * nx + tx)) continue;
    const x0 = tx * core, y0 = ty * core, cw = Math.min(core, w - x0), ch = Math.min(core, h - y0);
    const v = new Float32Array(TILE * TILE * 3);
    for (let y = 0, o = 0; y < TILE; y++) {
      const sy = mirror(y0 - PAD + y, h) * w;
      for (let x = 0; x < TILE; x++) {
        const p = (sy + mirror(x0 - PAD + x, w)) * 4;
        v[o++] = px[p] / 255; v[o++] = px[p + 1] / 255; v[o++] = px[p + 2] / 255;
      }
    }
    let f = null;
    for (let t = 0; t < passes; t++) {
      const vt = turn(v, TILE, t);
      let r = null, best = null, tries = 0, wrong = false;
      while (!r) {
        if (stop) return postMessage({ type: 'stopped', id });
        const c = await infer(fn, vt, TILE, k), d = c ? deviation(vt, c, TILE, k) : null;
        if (d && d.mean < LIMIT.mean && d.max < LIMIT.max) { r = c; break; }
        wrong = true;
        if (d) postMessage({ type: 'log', text: `第 ${ty * nx + tx + 1} 块结果不对（偏差 ${d.mean.toFixed(3)} / ${d.max.toFixed(3)}），第 ${tries + 1} 次重算` });
        if (d && (!best || d.mean < best.mean)) best = { mean: d.mean, c };
        if (++tries < 3) { await new Promise(q => setTimeout(q, 200 * tries)); continue; }
        if (await fallback()) { await prep(); tries = 0; continue; }
        if (!best || best.mean > .1) throw Error('有一块反复计算出错');
        r = best.c; bad++;
      }
      if (wrong) fixed++;
      if (passes === 1) f = r;
      else { const b = turn(r, S, t, true); if (!f) f = new Float32Array(b.length); for (let i = 0; i < b.length; i++) f[i] += b[i] / passes; }
      if (passes > 1) postMessage({ type: 'step', id, n: n + (t + 1) / passes, total });
      await new Promise(q => setTimeout(q));
    }
    const ow = cw * k, oh = ch * k, img = new Uint8ClampedArray(ow * oh * 4);
    for (let y = 0, o = 0; y < oh; y++) {
      let p = ((y + PAD * k) * S + PAD * k) * 3;
      for (let x = 0; x < ow; x++) { img[o++] = f[p++] * 255; img[o++] = f[p++] * 255; img[o++] = f[p++] * 255; img[o++] = 255; }
    }
    postMessage({ type: 'tile', id, x: x0 * k, y: y0 * k, w: ow, h: oh, data: img.buffer, i: ty * nx + tx, fixed, bad, n: ++n, total }, [img.buffer]);
  }
  postMessage({ type: 'done', id, fixed, bad });
}
onmessage = ({ data: m }) => {
  if (m.type === 'stop') { stop = true; return; }
  chain = chain.then(async () => {
    try {
      if (m.type === 'init') postMessage({ type: 'ready', ...await init(m.force, m.avoid), hqSaved: await hqSaved() });
      else if (m.type === 'loadhq') { await loadHQ(); postMessage({ type: 'hqready', saved: await hqSaved(), check: self.hqCheck }); }
      else await run(m);
    } catch (e) { postMessage({ type: 'error', id: m.id, message: e.message || String(e) }); }
  });
};
