{
const $ = i => document.getElementById(i), MAX_OUT = 16.7e6;   // iOS 画布上限约 1677 万像素
const el = {}; for (const i of ['status','stage','before','after','clip','live','bar','split','zoom','info','msg','file','pickbox','go','save','busy','prog','eta','stop','noise','fine','opts','hqbox','hqtext','hqget','noisebox','resume','resumetext','cont','drop','logs','logtext','logcopy','logclear']) el[i] = $(i);
let srcFile = null, restored = false;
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
  el.go.hidden = !src || busy || !!pending; el.resume.hidden = !pending || busy; el.cont.disabled = !ready; el.go.disabled = !ready; el.save.hidden = !result || busy;
  el.pickbox.classList.toggle('main', !src); el.pickbox.firstChild.data = src ? '换一张' : '选照片';
  el.pickbox.hidden = busy; el.busy.hidden = !busy; el.opts.disabled = busy;
  el.go.classList.toggle('main', !result); el.go.textContent = result ? '重新处理' : '变清晰';
 el.noisebox.hidden = hq(); el.hqbox.hidden = !hq(); el.hqget.hidden = hqSaved || hqLoaded || loading; el.hqget.disabled = !ready;
  el.go.disabled = !ready || loading;
  const slow = mode() === 'max' ? '每块换 8 个方向各算一遍再合成，假纹理更少、更接近原图，时间约为高画质的 8 倍。请接上电源。' : '细节比标准模式更细，时间约为标准的十几倍。';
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
  src = null; pending = null; el.resume.hidden = true; el.go.hidden = el.save.hidden = true;   // 新照片载入前不能处理
  const u = URL.createObjectURL(f);
  try {
    const i = await load(u);
    show('before', f); src = i; srcFile = f; name = f.name.replace(/\.[^.]*$/, '') || 'photo';
    result = null; show('after'); el.after.hidden = true; bw = i.naturalWidth; bh = i.naturalHeight; zoom = 0; el.split.value = 50; layout(); refresh();
  } catch (e) { error(e.message); } finally { URL.revokeObjectURL(u); }
};
el.opts.onchange = () => { try { localStorage.setItem('opts', JSON.stringify([scale(), el.noise.value, el.fine.checked, mode()])); } catch {} refresh(); if (result) el.info.textContent = '设置已更改，点“重新处理”生效。'; };
try { const o = JSON.parse(localStorage.getItem('opts')); if (o) { document.querySelector(`[name=scale][value="${+o[0]}"]`).checked = true; el.noise.value = o[1]; el.fine.checked = o[2]; if (o[3]) document.querySelector(`[name=model][value="${o[3] === 'max' ? 'max' : o[3] === 'std' ? 'std' : 'hq'}"]`).checked = true; } } catch {}

/* ---- 运行日志 ---- */
const VERSION = '5', lines = [];
const clock = t => new Date(t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function drawLog() { if (el.logs.open) { el.logtext.textContent = lines.slice(-400).join('\n') || '还没有记录'; el.logtext.scrollTop = el.logtext.scrollHeight; } }
function lg(text) { const l = clock(Date.now()) + '  ' + text; lines.push(l); store.log(l).catch(() => {}); drawLog(); }
el.logs.ontoggle = drawLog;
el.logclear.onclick = () => { lines.length = 0; store.clearLog().catch(() => {}); drawLog(); };
el.logcopy.onclick = async () => {
  try { await navigator.clipboard.writeText(lines.join('\n')); el.logcopy.textContent = '已复制'; }
  catch { const r = document.createRange(); r.selectNodeContents(el.logtext); getSelection().removeAllRanges(); getSelection().addRange(r); el.logcopy.textContent = '请手动复制选中的文字'; }
  setTimeout(() => { el.logcopy.textContent = '复制日志'; }, 2500);
};
addEventListener('error', e => lg('页面报错：' + (e.message || '未知')));
addEventListener('unhandledrejection', e => lg('页面报错：' + (e.reason?.message || e.reason)));

/* ---- 处理 ---- */
let worker, own = true, cur = null, lastAct = 0, gap = 0, hidAt = 0, tileAt = 0, relaunch = false;
const beat = extra => { if (cur && own && !cur.nostore) store.put('hb', { t: Date.now(), n: cur.n, total: cur.total, hidden: document.hidden, used: used(), fixed: cur.fixed0 + cur.fixed, bad: cur.bad0 + cur.bad, ...extra }).catch(() => {}); };
const used = () => cur.used0 + (t0 ? (performance.now() - t0) / 1000 : 0);
function end() { busy = false; cur = null; relaunch = false; lock?.release?.().catch(() => {}); lock = null; ctx = null; el.live.width = el.live.height = 1; el.live.hidden = true; refresh(); }
async function awake() {
  if (!busy || lock || document.hidden) return;
  try { const l = await navigator.wakeLock.request('screen'); if (!busy) return l.release(); lock = l; lg('屏幕常亮：已开启'); l.addEventListener('release', () => { if (lock === l) lock = null; if (busy) lg('屏幕常亮：被系统取消'); }); }
  catch (e) { lg('屏幕常亮：开启失败（' + (e.name || e) + '）'); }
}
// 把处理交给计算线程；cur.done 里的图块已经算好，会跳过
async function launch() {
  const p = cur.p, id = ++job;
  try {
    const c = document.createElement('canvas'); c.width = p.pw; c.height = p.ph;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, p.pw, p.ph); g.drawImage(src, 0, 0, p.pw, p.ph);
    const d = g.getImageData(0, 0, p.pw, p.ph).data.buffer; c.width = c.height = 1;
    if (!ctx) { el.live.width = p.w; el.live.height = p.h; ctx = el.live.getContext('2d'); }
    if (!ctx) throw Error('内存不足，请选更小的输出尺寸。');
    if (cur.load) { for (const i of cur.load) { const t = await store.getTile(i); if (t) { ctx.putImageData(new ImageData(new Uint8ClampedArray(t.data), t.w, t.h), t.x, t.y); cur.done.add(i); } } cur.load = null; }
    el.live.hidden = false; cur.n = cur.base = cur.done.size; lastAct = performance.now(); layout();
    worker.postMessage({ type: 'run', id, data: d, w: p.pw, h: p.ph, k: p.k, denoise: cur.noise / 100, mode: cur.mode, skip: [...cur.done] }, [d]);
  } catch (e) { lg('没能开始：' + e.message); error(e.message); end(); }
}
function begin(c) {
  cur = { done: new Set(), n: 0, base: 0, total: 0, used0: 0, fixed0: 0, bad0: 0, fixed: 0, bad: 0, restarts: 0, ...c };
  busy = true; pending = null; result = null; t0 = 0; gap = 0; error(''); el.prog.value = 0; el.eta.textContent = '准备中…'; el.after.hidden = true;
  refresh(); awake();
}
el.go.onclick = async () => {
  if (!src || busy) return;
  const p = makePlan(), meta = { p, mode: mode(), noise: +el.noise.value, scale: scale(), fine: el.fine.checked, name, auto: 0 };
  begin(meta); const mine = cur;
  lg(`开始：${MODE[meta.mode]}，原图 ${mp(src.naturalWidth, src.naturalHeight)}，处理 ${mp(p.pw, p.ph)}，输出 ${mp(p.w, p.h)}，${engine}`);
  if (own) try {
    await store.clearJob();
    await store.put('src', { buf: await srcFile.arrayBuffer(), type: srcFile.type });
    await store.put('job', { ...meta, used: 0 }); beat();
  } catch (e) { cur.nostore = true; lg('进度无法保存在本机，这次中断后不能接着算：' + e.message); }
  else cur.nostore = true;
  await new Promise(r => setTimeout(r, 30));
  if (cur === mine) launch();
};
const giveUp = () => { pending = null; if (own) store.clearJob().catch(() => {}); };
el.hqget.onclick = () => { loading = true; error(''); el.hqtext.textContent = '正在下载高画质模型…'; refresh(); worker.postMessage({ type: 'loadhq' }); };
el.stop.onclick = () => { if (!cur) return; lg('手动停止'); giveUp(); job++; worker.postMessage({ type: 'stop' }); end(); el.info.textContent = '已停止。'; };
function remain(n, total) { const d = n - cur.base; if (d <= 0) return ''; const s = Math.ceil((performance.now() - t0) / d * (total - n) / 1000); return s > 0 ? `，约剩 ${s > 90 ? Math.ceil(s / 60) + ' 分钟' : s + ' 秒'}` : ''; }

// 计算线程死掉或卡住时，换一个新的，从已算好的地方继续
function restart(why) {
  lg(why);
  worker.terminate();
  if (cur) { if (t0) cur.used0 = used(); t0 = 0; cur.fixed0 += cur.fixed; cur.bad0 += cur.bad; cur.fixed = cur.bad = 0; }
  const go = cur && ++cur.restarts <= 3;
  ready = false; hqLoaded = false; relaunch = !!go; el.eta.textContent = '计算中断，正在自动恢复…'; status();
  if (cur && !go) { lg('连续恢复 3 次没有进展，已停下'); const keep = !cur.nostore; end(); error('连续几次没有进展，已停下。请把运行日志发给开发者。'); if (keep) offer('上次的进度还在，可以稍后再继续。'); }
  spawn();
}
setInterval(() => {
  if (!busy || !cur || document.hidden || !lastAct || !ready) return;
  const quiet = performance.now() - lastAct;
  if (quiet > (window.watchdogMs || Math.max(gap ? 60e3 : 180e3, gap * 10))) { lastAct = performance.now(); restart(`计算线程 ${Math.round(quiet / 1000)} 秒没有反应，重新启动`); }
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hidAt = Date.now(); if (busy) lg(`进入后台或锁屏（第 ${cur.n + 1} 块）`); }
  else { if (busy && hidAt) lg(`回到前台，离开了 ${Math.round((Date.now() - hidAt) / 1000)} 秒`); lastAct = performance.now(); awake(); }
  beat();
});
addEventListener('pagehide', () => { if (busy) lg('页面关闭或刷新'); beat({ closed: true }); });

/* ---- 断点 ---- */
let pending = null;
function offer(text) { pending = true; el.resumetext.textContent = text; refresh(); }
async function restore(force) {
  if (!own) return;
  const [j, hb, s, r] = await Promise.all(['job', 'hb', 'src', 'result'].map(store.get));
  if (!j || !s || src || busy) return;
  const f = new Blob([s.buf], { type: s.type }), u = URL.createObjectURL(f);
  try {
    const i = await load(u);
    if (src || busy) return;
    show('before', f); src = i; srcFile = f; name = j.name; bw = i.naturalWidth; bh = i.naturalHeight; zoom = 0; el.after.hidden = true;
    document.querySelector(`[name=scale][value="${j.scale}"]`).checked = true; document.querySelector(`[name=model][value="${j.mode}"]`).checked = true; el.noise.value = j.noise; el.fine.checked = j.fine;
  } catch { return giveUp(); } finally { URL.revokeObjectURL(u); }
  if (r) {
    const blob = new Blob([r.buf], { type: 'image/jpeg' }); result = { ...r, buf: null, blob };
    show('after', blob); el.after.hidden = false; refresh();
    el.info.textContent = '上次处理好的照片还没保存。' + el.info.textContent; lg('找回上次处理好、还没保存的照片'); return;
  }
  const keys = await store.tileKeys(), at = hb ? clock(hb.t) : '未知时间', where = hb?.total ? `第 ${Math.min(hb.total, Math.floor(hb.n) + 1)} / ${hb.total} 块` : '刚开始时';
  const why = !hb ? '原因不明' : hb.closed ? '页面被关闭或刷新' : hb.hidden ? '当时在后台或锁屏，多半是被系统清掉' : '当时在前台，多半是内存不足或崩溃，也可能是手动划掉';
  if (!force) lg(`上次没有算完：${at} 停在${where}，${why}。已存 ${keys.length} 块`);
  j.keys = keys;
  const resume = auto => {
    begin({ ...j, load: keys, used0: hb?.used || 0, fixed0: hb?.fixed || 0, bad0: hb?.bad || 0 });
    lg(auto ? `自动接着算（第 ${j.auto + 1} 次）` : '接着算'); launch();
  };
  if (force) return resume(false);
  if (hb && !hb.hidden && !hb.closed && Date.now() - hb.t < 180e3 && j.auto < 3 && !document.hidden) { await store.put('job', { ...j, keys: undefined, auto: j.auto + 1 }).catch(() => {}); return resume(true); }
  offer(`上次停在${where}（${why}）。可以从这里接着算。`);
}
el.cont.onclick = () => { if (busy || !ready) return; src = null; pending = null; restore(true).catch(e => { lg('读取进度失败：' + e.message); error('读取进度失败，请重新选照片。'); }); };
el.drop.onclick = () => { lg('放弃上次的进度'); giveUp(); refresh(); };

function spawn() {
  const w = worker = new Worker('worker.js');
  w.onerror = e => { if (w === worker) { const t = '计算线程出错：' + (e.message || '无法加载'); if (cur) restart(t); else { lg(t); error(t + '。请重新打开页面。'); } } };
  w.onmessage = e => { if (w === worker) receive(e.data); };
  const avoid = cur?.restarts > 1 ? ['webgpu'] : [];   // 同一处卡住两次，就不再用 WebGPU
  if (avoid.length) lg('WebGPU 在同一处反复卡住，改用其他方式计算');
  w.postMessage({ type: 'init', force: new URLSearchParams(location.search).get('engine'), avoid });
}
async function receive(m) {
  const now = performance.now(); if (busy && t0 && (m.type === 'step' || m.type === 'tile')) gap = Math.max(gap, document.hidden ? 0 : now - Math.max(lastAct, t0)); lastAct = now;
  if (m.type === 'log') return lg(m.text);
  if (m.type === 'ready') {
    ready = true; hqSaved = m.hqSaved; engine = ENGINE[m.backend]; window.engineInfo = m; status(); refresh(); lg('计算引擎：' + engine + (m.log.length ? '（' + m.log.join('；') + '）' : ''));
    if (relaunch && cur) { relaunch = false; launch(); } else if (!restored) { restored = true; restore().catch(e => lg('读取进度失败：' + e.message)); }
    return;
  }
  if (m.type === 'engine') { engine = ENGINE[m.backend]; return status(); }
  if (m.type === 'load') {
    const t = `${m.local ? '正在读取' : '正在下载'}高画质模型：${Math.floor(m.p * 100)}%`;
    if (busy) { el.eta.textContent = t; el.prog.value = m.p; } else el.hqtext.textContent = t;
    if (m.p === 1) (busy ? el.eta : el.hqtext).textContent = '正在载入高画质模型…';
    return;
  }
  if (m.type === 'hqready') { loading = false; hqLoaded = true; hqSaved = m.saved; window.hqInfo = m; lg('高画质模型已就绪' + (m.saved ? '' : '，但没能存到本机')); return refresh(); }
  if (m.type === 'error' && loading && !busy) { loading = false; lg(m.message); error(m.message + '。'); return refresh(); }
  if (m.type === 'error' && !ready) { lg('启动失败：' + m.message); if (cur) end(); el.status.className = 'bad'; el.status.textContent = '启动失败：' + m.message; return; }
  if (m.id !== job || !cur) return;
  if (m.type === 'error') { lg('处理失败：' + m.message); const keep = !cur.nostore && cur.done.size; end(); error('处理失败：' + m.message + '。'); if (keep) offer('已算好的部分还在，可以接着算。'); return; }
  if (m.type === 'begin') {
    if (hq()) { hqLoaded = true; caches?.has?.('qingxi-hq-v1').then(async () => { const c = await caches.open('qingxi-hq-v1'); hqSaved = !!await c.match('model/hq-2.bin'); }).catch(() => {}); }
    t0 = tileAt = performance.now(); el.eta.textContent = `正在处理第 ${cur.n + 1} 块…`; return;
  }
  if (m.type === 'step') {
    cur.n = m.n; cur.total = m.total; el.prog.value = m.n / m.total;
    el.eta.textContent = `第 ${Math.ceil(m.n)} / ${m.total} 块` + remain(m.n, m.total); beat();
  }
  if (m.type === 'tile' && ctx) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(m.data), m.w, m.h), m.x, m.y);
    cur.n = m.n; cur.total = m.total; cur.fixed = m.fixed; cur.bad = m.bad; cur.done.add(m.i); cur.restarts = 0;
    el.prog.value = m.n / m.total; el.eta.textContent = `第 ${m.n} / ${m.total} 块` + remain(m.n, m.total);
    const c = cur, s = (now - tileAt) / 1000; tileAt = now;
    if (c.mode !== 'std' || m.n % 10 === 0 || m.n === m.total) lg(`第 ${m.n} / ${m.total} 块完成，${s.toFixed(1)} 秒`);
    if (!c.nostore) {
      beat();
      store.tile(m.i, { x: m.x, y: m.y, w: m.w, h: m.h, data: m.data }).catch(e => { if (!c.nostore) { c.nostore = true; lg('进度存不下了，中断后不能接着算：' + (e?.message || e)); store.clearJob().catch(() => {}); } });
      if (c.auto) { c.auto = 0; const { p, mode, noise, scale, fine, name } = c; store.put('job', { p, mode, noise, scale, fine, name, auto: 0 }).catch(() => {}); }
    }
  }
  if (m.type === 'done') {
    el.eta.textContent = '正在生成图片…';
    const c = cur, sec = Math.max(1, Math.round(used()));
    const blob = await new Promise(r => el.live.toBlob(r, 'image/jpeg', .95));
    if (cur !== c) return;
    if (!blob) { lg('生成图片失败，多半是内存不足'); const keep = !c.nostore; end(); error('内存不足，图片没有生成。'); if (keep) offer('已算好的部分还在，关掉其他 app 后可以再试。'); return; }
    const info = { w: el.live.width, h: el.live.height, sec, mode: c.mode, fixed: c.fixed0 + m.fixed, bad: c.bad0 + m.bad };
    if (!c.nostore) try { await store.put('result', { ...info, buf: await blob.arrayBuffer() }); await store.clearTiles(); } catch (e) { lg('结果没能暂存：' + e.message); }
    if (cur !== c) return;
    result = { ...info, blob }; lg(`全部完成，用时 ${sec} 秒，重算 ${info.fixed} 处`);
    show('after', blob); try { await el.after.decode(); } catch {}
    el.after.hidden = false; end();
  }
}
/* ---- 保存：claude 页面用下载，手机用系统分享面板 ---- */
el.save.onclick = async () => {
  error('');
  const file = new File([result.blob], name + '_清晰.jpg', { type: 'image/jpeg' });
  try {
    const kept = result, ok = () => { lg('已保存'); if (own && result === kept && !busy) store.clearJob().catch(() => {}); };
    if (dl) { await dl.save({ filename: file.name, data: result.blob }); return ok(); }
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return ok(); }
    if (window.claude) return error('这里不能直接保存，请长按处理后的图片存储。');
    const a = document.createElement('a'); a.href = urls.after; a.download = file.name; a.click(); ok();
  } catch (e) { if (e.name !== 'AbortError') error('没有保存成功，可以再点一次。'); }
};
window.claude?.use?.('downloads').then(d => dl = d).catch(() => {});

/* ---- 离线 ---- */
let engine = '';
function status() { el.status.textContent = !ready ? '正在准备模型…' : `已就绪，使用本机 ${engine}。${offline}`; }
if (!window.claude && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => { offline = '可以断网使用。'; document.documentElement.dataset.offline = 1; status(); navigator.storage?.persist?.(); }).catch(() => { offline = '离线文件没有存好，请联网重新打开。'; status(); });
}
el.before.src = 'sample-before.jpg'; el.after.src = 'sample-after.jpg';
el.before.onload = () => { if (!src) { bw = el.before.naturalWidth; bh = el.before.naturalHeight; layout(); } };
// 同一时间只让一个窗口读写进度
(async () => {
  try { lines.push(...await store.logs()); store.trimLog(600).catch(() => {}); } catch {}
  if (navigator.locks) own = await Promise.race([new Promise(r => navigator.locks.request('qingxi-job', { ifAvailable: true }, l => { r(!!l); return l && new Promise(() => {}); }).catch(() => r(true))), new Promise(r => setTimeout(r, 1500, true))]);
  lg(`打开 app，版本 ${VERSION}，${(navigator.userAgent.match(/(iPhone|iPad|Mac|Windows|Android)[^;)]*/) || ['未知设备'])[0]}，${matchMedia('(display-mode:standalone)').matches ? '主屏幕' : '浏览器'}` + (own ? '' : '，另一个窗口正在使用进度'));
  spawn();
})();
}
