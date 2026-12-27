// 本机存储：运行日志 + 断点。全部在 IndexedDB 里，只留在这台设备上
const store = (() => {
  let dbp = null;
  const open = () => dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('qingxi', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('tiles'); r.result.createObjectStore('log', { autoIncrement: true }); };
    r.onsuccess = () => { r.result.onclose = () => { dbp = null; }; ok(r.result); };
    r.onerror = () => { dbp = null; no(r.error); };
  });
  const tx = async (names, mode, fn) => {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction(names, mode); let out;
      t.oncomplete = () => ok(out?.result); t.onerror = t.onabort = () => no(t.error || Error('写入中断'));
      out = fn(...[].concat(names).map(n => t.objectStore(n)));
    });
  };
  return {
    get: k => tx('kv', 'readonly', s => s.get(k)),
    put: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
    tile: (i, v) => tx('tiles', 'readwrite', s => s.put(v, i)),
    tileKeys: () => tx('tiles', 'readonly', s => s.getAllKeys()),
    getTile: i => tx('tiles', 'readonly', s => s.get(i)),
    clearTiles: () => tx('tiles', 'readwrite', s => s.clear()),
    clearJob: () => tx(['kv', 'tiles'], 'readwrite', (a, b) => { a.clear(); return b.clear(); }),
    log: line => tx('log', 'readwrite', s => s.add(line)),
    logs: () => tx('log', 'readonly', s => s.getAll()),
    trimLog: async keep => { const ks = await tx('log', 'readonly', s => s.getAllKeys()); if (ks.length > keep) await tx('log', 'readwrite', s => s.delete(IDBKeyRange.upperBound(ks[ks.length - keep - 1]))); },
    clearLog: () => tx('log', 'readwrite', s => s.clear()),
  };
})();
