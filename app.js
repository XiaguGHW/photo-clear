{
const $ = i => document.getElementById(i), MAX_OUT = 16.7e6;   // iOS 画布上限约 1677 万像素
const el = {}; for (const i of ['status','stage','before','after','clip','live','bar','split','zoom','info','msg','file','pickbox','go','save','busy','prog','eta','stop','noise','fine','opts','hqbox','hqtext','hqget','noisebox']) el[i] = $(i);
let src = null, bw = 1, bh = 1, zoom = 0, ox = 0, oy = 0, job = 0, busy = false, ready = false, result = null, urls = {}, t0 = 0, plan = null, lock = null, ctx = null, name = 'photo', dl = null, offline = '';
const scale = () => +document.querySelector('[name=scale]:checked').value;
const mode = () => document.querySelector('[name=model]:checked').value, hq = () => mode() !== 'std', MODE = { std: '标准', hq: '高画质', max: '极致' };

const ENGINE = { webgpu: 'GPU（WebGPU）', webgl: 'GPU（WebGL）', wasm: 'CPU（较慢）' };
let hqSaved = false, hqLoaded = false, loading = false;
const mp = (w, h) => `${w}×${h}`;

/* ---- 看片台 ---- */
function layout() {
  const W = el.stage.clientWidth, H = el.stage.clientHeight, fit = Math.min(W / bw, H / bh), s = zoom || fit;
  ox = bw * s <= W ? (W - bw * s) / 2 : Math.min(0, Math.max(W - bw * s, ox));
  oy = bh * s <= H ? (H - bh * s) / 2 : Math.min(0, Math.max(H - bh * s, oy));
  for (const e of [el.before, el.after, el.live]) { e.style.width = bw * s + 'px'; e.style.height = bh * s + 'px'; e.style.transform = `translate(${ox}px,${oy}px)`; }
  const p = +el.split.value, two = !src || result || busy;
  el.bar.hidden = !two; document.querySelectorAll('.tag').forEach(t => t.hidden = !two);
  el.clip.style.clipPath = `inset(0 0 0 ${p}%)`; el.bar.style.left = p + '%';
  el.stage.classList.toggle('zoom', !!zoom); el.zoom.textContent = zoom ? '看整图' : '看细节';
}
function setZoom(on, cx = el.stage.clientWidth / 2, cy = el.stage.clientHeight / 2) {
  const fit = Math.min(el.stage.clientWidth / bw, el.stage.clientHeight / bh);
  if (on) { const z = fit * 3.5, ix = (cx - ox) / fit, iy = (cy - oy) / fit; zoom = z; ox = cx - ix * z; oy = cy - iy * z; } else zoom = 0;
  layout();
}
let drag = null;
el.stage.onpointerdown = e => { drag = { x: e.clientX, y: e.clientY, ox, oy }; el.stage.setPointerCapture(e.pointerId); };
el.stage.onpointermove = e => {
  if (!drag) return;
  if (zoom) { ox = drag.ox + e.clientX - drag.x; oy = drag.oy + e.clientY - drag.y; }
  else { const r = el.stage.getBoundingClientRect(); el.split.value = (e.clientX - r.left) / r.width * 100; }
  layout();
};
el.stage.onpointerup = el.stage.onpointercancel = () => drag = null;
el.stage.ondblclick = e => { const r = el.stage.getBoundingClientRect(); setZoom(!zoom, e.clientX - r.left, e.clientY - r.top); };
el.split.oninput = layout; el.zoom.onclick = () => setZoom(!zoom);
const stageWatch = new ResizeObserver(layout); stageWatch.observe(el.stage);

const load = u => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error('这个文件无法打开，请换一张照片。')); i.src = u; });
function show(which, blob) { if (urls[which]) URL.revokeObjectURL(urls[which]); urls[which] = blob ? URL.createObjectURL(blob) : ''; if (blob) el[which].src = urls[which]; return urls[which]; }

/* ---- 处理方案：输出 = 处理尺寸 × k，k 取 1/2/4 ---- */
function makePlan() {
  if (!src) return;
  const w = src.naturalWidth, h = src.naturalHeight, s = Math.min(scale(), Math.sqrt(MAX_OUT / (w * h))), cap = el.fine.checked ? 4.2e6 : 1.05e6;
  let k = 1; const tw = w * s, th = h * s;
  while (k < 4 && (tw * th / k / k > cap || tw / k > w * 1.001)) k *= 2;
  const pw = Math.max(1, Math.floor(tw / k + .001)), ph = Math.max(1, Math.floor(th / k + .001));
  plan = { pw, ph, k, w: pw * k, h: ph * k };
  return plan;
}
function refresh() {
  const p = makePlan(); layout();
  el.go.hidden = !src || busy; el.go.disabled = !ready; el.save.hidden = !result || busy;
  el.pickbox.classList.toggle('main', !src); el.pickbox.firstChild.data = src ? '换一张' : '选照片';
  el.pickbox.hidden = busy; el.busy.hidden = !busy; el.opts.disabled = busy;
  el.go.classList.toggle('main', !result); el.go.textContent = result ? '重新处理' : '变清晰';
 el.noisebox.hidden = hq(); el.hqbox.hidden = !hq(); el.hqget.hidden = hqSaved || hqLoaded || loading; el.hqget.disabled = !ready;
  el.go.disabled = !ready || loading;
  const slow = mode() === 'max' ? '每块换 8 个方向各算一遍再合成，假纹理更少、更接近原图，时间约为高画质的 8 倍。处理时请保持 app 在前台并接上电源。' : '细节比标准模式更细，时间约为标准的十几倍。';
  if (!loading) el.hqtext.textContent = hqSaved ? '模型已存在本机，不用再下载。' + slow : hqLoaded ? '模型已载入，但没能存到本机，下次打开需要重新下载。' : '首次使用需要下载约 32 MB，建议连 Wi-Fi。' + slow;
  if (!p) return;
  const from = mp(src.naturalWidth, src.naturalHeight);
  if (result) el.info.textContent = `原图 ${from}，处理后 ${mp(result.w, result.h)}，${MODE[result.mode]}模式用时 ${result.sec > 90 ? Math.round(result.sec / 60) + ' 分钟' : result.sec + ' 秒'}。` + (result.fixed ? `发现并重算了 ${result.fixed} 处出错的图块。` : '') + (result.bad ? `其中 ${result.bad} 处可能仍有瑕疵，请放大检查。` : '');
  else el.info.textContent = `原图 ${from}，将输出 ${mp(p.w, p.h)}。` + (p.pw < src.naturalWidth * .99 ? '照片较大，会先缩小再重建；原图本来就清楚的话，效果可能不如原图。' : '');
}
function error(t) { el.msg.textContent = t || ''; }

el.file.onchange = async () => {
  const f = el.file.files[0]; el.file.value = ''; if (!f) return;
  error('');
  src = null; el.go.hidden = el.save.hidden = true;   // 新照片载入前不能处理
  const u = URL.createObjectURL(f);
  try {
    const i = await load(u);
    show('before', f); src = i; name = f.name.replace(/\.[^.]*$/, '') || 'photo';
    result = null; show('after'); el.after.hidden = true; bw = i.naturalWidth; bh = i.naturalHeight; zoom = 0; el.split.value = 50; layout(); refresh();
  } catch (e) { error(e.message); } finally { URL.revokeObjectURL(u); }
};
el.opts.onchange = () => { try { localStorage.setItem('opts', JSON.stringify([scale(), el.noise.value, el.fine.checked, mode()])); } catch {} refresh(); if (result) el.info.textContent = '设置已更改，点“重新处理”生效。'; };
try { const o = JSON.parse(localStorage.getItem('opts')); if (o) { document.querySelector(`[name=scale][value="${+o[0]}"]`).checked = true; el.noise.value = o[1]; el.fine.checked = o[2]; if (o[3]) document.querySelector(`[name=model][value="${o[3] === 'max' ? 'max' : o[3] === 'std' ? 'std' : 'hq'}"]`).checked = true; } } catch {}

/* ---- 处理 ---- */
const worker = new Worker('worker.js');
function end() { busy = false; lock?.release?.().catch(() => {}); lock = null; ctx = null; el.live.width = el.live.height = 1; el.live.hidden = true; refresh(); }
el.go.onclick = async () => {
  if (!src || busy) return;
  const p = makePlan(), id = ++job;
  busy = true; result = null; error(''); el.prog.value = 0; el.eta.textContent = '准备中…'; el.after.hidden = true;
  refresh();
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  await new Promise(r => setTimeout(r, 30));
  try {
    const c = document.createElement('canvas'); c.width = p.pw; c.height = p.ph;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, p.pw, p.ph); g.drawImage(src, 0, 0, p.pw, p.ph);
    const d = g.getImageData(0, 0, p.pw, p.ph).data.buffer; c.width = c.height = 1;
    el.live.width = p.w; el.live.height = p.h; el.live.hidden = false; ctx = el.live.getContext('2d'); if (!ctx) throw Error('内存不足，请选更小的输出尺寸。');
    t0 = performance.now(); layout();
    worker.postMessage({ type: 'run', id, data: d, w: p.pw, h: p.ph, k: p.k, denoise: el.noise.value / 100, mode: mode() }, [d]);
  } catch (e) { error(e.message); end(); }
};
el.hqget.onclick = () => { loading = true; error(''); el.hqtext.textContent = '正在下载高画质模型…'; refresh(); worker.postMessage({ type: 'loadhq' }); };
el.stop.onclick = () => { worker.postMessage({ type: 'stop' }); el.eta.textContent = '正在停止…'; };
function remain(n, total) { const s = Math.ceil((performance.now() - t0) / n * (total - n) / 1000); return s > 0 ? `，约剩 ${s > 90 ? Math.ceil(s / 60) + ' 分钟' : s + ' 秒'}` : ''; }
worker.onerror = e => { error('计算线程出错：' + (e.message || '无法加载') + '。请重新打开页面。'); if (busy) end(); };
worker.onmessage = async ({ data: m }) => {
  if (m.type === 'ready') { ready = true; hqSaved = m.hqSaved; engine = ENGINE[m.backend]; window.engineInfo = m; status(); refresh(); return; }
  if (m.type === 'engine') { engine = ENGINE[m.backend]; return status(); }
  if (m.type === 'load') {
    const t = `${m.local ? '正在读取' : '正在下载'}高画质模型：${Math.floor(m.p * 100)}%`;
    if (busy) { el.eta.textContent = t; el.prog.value = m.p; } else el.hqtext.textContent = t;
    if (m.p === 1) (busy ? el.eta : el.hqtext).textContent = '正在载入高画质模型…';
    return;
  }
  if (m.type === 'hqready') { loading = false; hqLoaded = true; hqSaved = m.saved; window.hqInfo = m; return refresh(); }
  if (m.type === 'begin') { if (hq()) { hqLoaded = true; caches?.has?.('qingxi-hq-v1').then(async () => { const c = await caches.open('qingxi-hq-v1'); hqSaved = !!await c.match('model/hq-2.bin'); }).catch(() => {}); } t0 = performance.now(); el.prog.value = 0; el.eta.textContent = '正在处理第 1 块…'; return; }
  if (m.type === 'error' && loading && !busy) { loading = false; error(m.message + '。'); return refresh(); }
  if (m.type === 'error') { if (!ready) { el.status.className = 'bad'; el.status.textContent = '启动失败：' + m.message; } else { error('处理失败：' + m.message + '。可以换更小的输出尺寸再试。'); end(); } return; }
  if (m.id !== job) return;
  if (m.type === 'step') {
    el.prog.value = m.n / m.total;
    el.eta.textContent = `第 ${Math.ceil(m.n)} / ${m.total} 块` + remain(m.n, m.total);
  }
  if (m.type === 'tile' && ctx) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(m.data), m.w, m.h), m.x, m.y);
    el.prog.value = m.n / m.total;
    el.eta.textContent = `第 ${m.n} / ${m.total} 块` + (m.n > 1 ? remain(m.n, m.total) : '');
  }
  if (m.type === 'stopped') { end(); el.info.textContent = '已停止。'; }
  if (m.type === 'done') {
    el.eta.textContent = '正在生成图片…';
    const sec = Math.max(1, Math.round((performance.now() - t0) / 1000));
    const blob = await new Promise(r => el.live.toBlob(r, 'image/jpeg', .95));
    if (!blob) { error('内存不足，图片没有生成。请选更小的输出尺寸。'); return end(); }
    result = { blob, w: el.live.width, h: el.live.height, sec, mode: mode(), fixed: m.fixed, bad: m.bad };
    show('after', blob); try { await el.after.decode(); } catch {}
    el.after.hidden = false; end();
  }
};
/* ---- 保存：claude 页面用下载，手机用系统分享面板 ---- */
el.save.onclick = async () => {
  error('');
  const file = new File([result.blob], name + '_清晰.jpg', { type: 'image/jpeg' });
  try {
    if (dl) return await dl.save({ filename: file.name, data: result.blob });
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] });
    if (window.claude) return error('这里不能直接保存，请长按处理后的图片存储。');
    const a = document.createElement('a'); a.href = urls.after; a.download = file.name; a.click();
  } catch (e) { if (e.name !== 'AbortError') error('没有保存成功，可以再点一次。'); }
};
window.claude?.use?.('downloads').then(d => dl = d).catch(() => {});

/* ---- 离线 ---- */
let engine = '';
function status() { if (ready) el.status.textContent = `已就绪，使用本机 ${engine}。${offline}`; }
if (!window.claude && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => { offline = '可以断网使用。'; document.documentElement.dataset.offline = 1; status(); navigator.storage?.persist?.(); }).catch(() => { offline = '离线文件没有存好，请联网重新打开。'; status(); });
}
el.before.src = 'sample-before.jpg'; el.after.src = 'sample-after.jpg';
el.before.onload = () => { if (!src) { bw = el.before.naturalWidth; bh = el.before.naturalHeight; layout(); } };
worker.postMessage({ type: 'init', force: new URLSearchParams(location.search).get('engine') });
}
