/* Scene library. Shipped scenes come from data/cutscenes.json (or js/scenes/fallback.js for file://).
 * Your edits are written to data/cutscenes.json when tools/devserver.py is running, otherwise kept in this browser (IndexedDB, so imported audio fits). */
(function () {
  'use strict';
  const M = window.SceneModel;
  let scenes = new Map(), base = new Map(), removed = new Set(), loading = null;
  const DB = 'bf_cutscenes', TABLE = 'kv';
  function idb(mode, fn) {
    return new Promise((res) => {
      try {
        const o = indexedDB.open(DB, 1);
        o.onupgradeneeded = () => o.result.createObjectStore(TABLE);
        o.onerror = () => res(undefined);
        o.onsuccess = () => { const tx = o.result.transaction(TABLE, mode), rq = fn(tx.objectStore(TABLE)); tx.oncomplete = () => { res(rq.result === undefined ? true : rq.result); o.result.close(); }; tx.onerror = tx.onabort = () => { res(undefined); o.result.close(); }; };
      } catch (e) { res(undefined); }
    });
  }
  const add = (map, list) => { for (const s of list || []) { const n = M.normalize(s); map.set(n.id, n); } };
  function seed() { add(base, (window.CUTSCENE_FALLBACK || {}).scenes); add(scenes, (window.CUTSCENE_FALLBACK || {}).scenes); }
  function load() {
    if (loading) return loading;
    loading = (async () => {
      try { const r = await fetch('data/cutscenes.json', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); base = new Map(); add(base, j.scenes); scenes = new Map(base); } } catch (e) { /* file:// */ }
      const o = await idb('readonly', (s) => s.get('overlay'));
      if (o && o !== true) { add(scenes, o.scenes); removed = new Set(o.removed || []); for (const id of removed) scenes.delete(id); }
    })();
    return loading;
  }
  async function persist() {
    const body = M.exportText(list());
    try { const r = await fetch('data/cutscenes.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }); if (r.ok) { removed.clear(); base = new Map(); add(base, list()); await idb('readwrite', (s) => s.delete('overlay')); return 'file'; } } catch (e) { /* no dev server */ }
    const changed = list().filter(s => !base.has(s.id) || JSON.stringify(base.get(s.id)) !== JSON.stringify(s));
    const ok = await idb('readwrite', (s) => s.put({ scenes: changed, removed: [...removed] }, 'overlay'));
    return ok === undefined ? 'failed' : 'local';
  }
  const list = () => [...scenes.values()].sort((a, b) => a.name.localeCompare(b.name));
  function exportFile(items, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([M.exportText(items)], { type: 'application/json' }));
    a.download = (name || 'cutscenes') + '.json'; document.body.appendChild(a); a.click(); a.remove();
  }
  seed();
  window.SceneStore = {
    load, list, get: (id) => scenes.get(String(id).toLowerCase()) || null,
    put(s) { const n = M.normalize(s); scenes.set(n.id, n); removed.delete(n.id); return n; },
    remove(id) { scenes.delete(id); if (base.has(id)) removed.add(id); },
    save: persist, exportFile,
    importText(txt, mode) { const r = M.importText(txt, list(), mode); if (r.ok) for (const s of r.scenes) this.put(s); return r; }
  };
  load();
})();
