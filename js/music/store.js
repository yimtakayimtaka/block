/* Music library. Shipped songs come from data/music.json (or js/music/fallback.js for file://).
 * Your edits go to data/music.json when tools/devserver.py is running, otherwise they are kept in this browser (IndexedDB). */
(function () {
  'use strict';
  const M = window.MusicModel;
  let songs = new Map(), insts = new Map(), base = new Map(), removed = new Set(), removedInst = new Set(), loading = null, rev = 1;
  const listeners = new Set();
  const changed = () => { rev++; listeners.forEach(f => { try { f(); } catch (e) { console.warn(e); } }); };
  const DB = 'bf_music', TABLE = 'kv';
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
  const addSongs = (map, list) => { for (const s of list || []) { const n = M.normalize(s); map.set(n.id, n); } };
  const addInsts = (list) => { for (const i of list || []) { const n = M.normalizeInstrument(i); insts.set(n.id, n); } };
  function seed() { const f = window.MUSIC_FALLBACK || {}; addSongs(base, f.songs); addSongs(songs, f.songs); addInsts(f.instruments); }
  function load() {
    if (loading) return loading;
    loading = (async () => {
      try { const r = await fetch('data/music.json', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); base = new Map(); addSongs(base, j.songs); songs = new Map(base); insts = new Map(); addInsts(j.instruments); } } catch (e) { /* file:// */ }
      const o = await idb('readonly', (s) => s.get('overlay'));
      if (o && o !== true) {
        addSongs(songs, o.songs); addInsts(o.instruments);
        removed = new Set(o.removed || []); removedInst = new Set(o.removedInst || []);
        for (const id of removed) songs.delete(id); for (const id of removedInst) insts.delete(id);
      }
      changed();
    })();
    return loading;
  }
  let writing = Promise.resolve();
  async function write() {
    const body = M.exportText(list(), instruments());
    try {
      const r = await fetch('data/music.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
      if (r.ok) { removed.clear(); removedInst.clear(); base = new Map(); addSongs(base, list()); await idb('readwrite', (s) => s.delete('overlay')); return 'file'; }
    } catch (e) { /* no dev server */ }
    const mine = list().filter(s => !base.has(s.id) || JSON.stringify(base.get(s.id)) !== JSON.stringify(s));
    const ok = await idb('readwrite', (s) => s.put({ songs: mine, instruments: instruments(), removed: [...removed], removedInst: [...removedInst] }, 'overlay'));
    return ok === undefined ? 'failed' : 'local';
  }
  const save = () => (writing = writing.then(write, write));
  const list = () => [...songs.values()].sort((a, c) => a.name.localeCompare(c.name));
  const instruments = () => [...insts.values()].sort((a, c) => a.name.localeCompare(c.name));
  // look a song up the way scripts, scenes and levels refer to it: by name, then id, then a name it used to have
  function find(ref) {
    const r = String(ref == null ? '' : ref).trim().toLowerCase(); if (!r) return null;
    const all = list();
    return all.find(s => s.name.toLowerCase() === r) || songs.get(r) || all.find(s => s.aliases.some(a => a.toLowerCase() === r)) || null;
  }
  // first song whose name, then description, contains every word
  function search(text) {
    const words = String(text == null ? '' : text).toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return list();
    const has = (s, t) => words.every(w => t.includes(w));
    const all = list(), byName = all.filter(s => has(s, s.name.toLowerCase()));
    return byName.concat(all.filter(s => !byName.includes(s) && has(s, (s.name + ' ' + s.desc).toLowerCase())));
  }
  const freeId = (name) => { const b = M.slug(name); let id = b, i = 2; while (songs.has(id)) id = b + '_' + i++; return id; };
  // add or replace (by id). Names stay unique, so that a name always means one song.
  function put(s) {
    const n = M.normalize(s);
    const reserved = Object.keys((window.SceneAudio && SceneAudio.MUSIC) || {});      // names of the built-in loops
    n.name = M.uniqueName(n.name, list().filter(x => x.id !== n.id).map(x => x.name).concat(reserved));
    songs.set(n.id, n); removed.delete(n.id); changed(); return n;
  }
  function remove(id) { songs.delete(id); if (base.has(id)) removed.add(id); changed(); }
  function putInstrument(i) { const n = M.normalizeInstrument(i); if (M.builtin(n.id)) return n; insts.set(n.id, n); removedInst.delete(n.id); changed(); return n; }
  function removeInstrument(id) { insts.delete(id); removedInst.add(id); changed(); }
  // a song carries copies of the custom instruments it uses, so its .json file works anywhere
  function instrument(song, id) { return M.builtin(id) || (song && song.instruments.find(i => i.id === id)) || insts.get(id) || M.builtin('piano'); }
  function embed(song) {
    const used = [];
    for (const id of new Set(song.tracks.map(t => t.inst))) { if (M.builtin(id)) continue; const i = song.instruments.find(x => x.id === id) || insts.get(id); if (i) used.push(M.clone(i)); }
    song.instruments = used; return song;
  }
  function importText(txt) {
    const r = M.parseFile(txt); if (!r.ok) return r;
    for (const i of r.instruments) putInstrument(i);
    const out = r.songs.map(s => {
      s.id = freeId(s.name);
      const n = put(s);
      for (const i of n.instruments) if (!insts.has(i.id) && !M.builtin(i.id)) putInstrument(i);
      return n;
    });
    return { ok: true, songs: out, instruments: r.instruments };
  }
  function download(items, filename, instList) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([M.exportText(items, instList || [])], { type: 'application/json' }));
    a.download = M.slug(filename || 'music') + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  seed();
  window.MusicStore = { load, save, list, find, search, put, remove, freeId, instruments, instrument, putInstrument, removeInstrument, embed, importText, download,
    get: (id) => songs.get(id) || null, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); }, get rev() { return rev; } };
  load();
})();
