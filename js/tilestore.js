'use strict';

/*
 * TileStore - edit / add / delete map tiles (data/tiles.json) from the Character Studio.
 * Changes are written to data/tiles.json when tools/devserver.py is running, otherwise they live in a browser-storage overlay
 * (bf3d_tiles_overlay_v1) that is re-applied at start-up; "Export" downloads a complete tiles.json to drop into data/.
 */
window.TileStore = (() => {
  const KEY = 'bf3d_tiles_overlay_v1';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const loadOv = () => { try { const o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o && o.upsert) return { upsert: o.upsert, remove: o.remove || [] }; } catch (e) { } return { upsert: {}, remove: [] }; };
  const saveOv = (o) => { try { if (!Object.keys(o.upsert).length && !o.remove.length) localStorage.removeItem(KEY); else localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { } };
  const listeners = new Set();
  let server = null;

  const all = () => (window.TilesetEngine ? TilesetEngine.getAllTiles().map(t => ({ name: t.name, group: t.group, data: clone(t.data) })) : []);
  const get = (name) => all().find(t => t.name === name) || null;
  const groups = () => [...new Set(all().map(t => t.group))];
  const uniqueName = (base) => { const names = new Set(all().map(t => t.name)); base = String(base || 'tile').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'tile'; let n = base, i = 2; while (names.has(n)) n = base + '_' + i++; return n; };

  function merge(list, ov) {
    const out = list.filter(t => !ov.remove.includes(t.name)).map(t => ov.upsert[t.name] || t);
    for (const [n, t] of Object.entries(ov.upsert)) if (!out.some(x => x.name === n) && !ov.remove.includes(n)) out.push(t);
    return out;
  }
  function apply(list) {
    if (!window.TilesetEngine) return;
    TilesetEngine.loadTileset(list);
    try { window.GameConfig && GameConfig.applyTilesetToBlockDefs && GameConfig.applyTilesetToBlockDefs(); } catch (e) { console.warn(e); }
    try { window.WorldEngine && WorldEngine.refreshTilesetOverride && WorldEngine.refreshTilesetOverride(); } catch (e) { }
    listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } });
  }
  // at start-up (after tiles.json has loaded): re-apply anything saved in browser storage
  function boot() { const ov = loadOv(); if (Object.keys(ov.upsert).length || ov.remove.length) apply(merge(all(), ov)); }

  async function detectServer() {
    if (server !== null) return server;
    try { const r = await fetch('__bf/ping', { cache: 'no-store' }); server = !!(r.ok && (await r.json()).bf === true); } catch (e) { server = false; }
    return server;
  }
  async function persist(list, ov) {
    if (await detectServer()) {
      try {
        const r = await fetch('data/tiles.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tiles: list }, null, 1) });
        if (r.ok) { saveOv({ upsert: {}, remove: [] }); return 'file'; }
      } catch (e) { console.warn(e); }
    }
    saveOv(ov); return 'local';
  }
  async function save(tile) {
    tile = clone(tile);
    const list = all(); const i = list.findIndex(t => t.name === tile.name);
    if (i >= 0) list[i] = tile; else list.push(tile);
    const ov = loadOv(); ov.upsert[tile.name] = tile; ov.remove = ov.remove.filter(n => n !== tile.name);
    apply(list); return persist(list, ov);
  }
  async function remove(name) {
    const list = all().filter(t => t.name !== name); if (!list.length) return 'local';
    const ov = loadOv(); delete ov.upsert[name]; if (!ov.remove.includes(name)) ov.remove.push(name);
    apply(list); return persist(list, ov);
  }
  function exportFile() {
    const blob = new Blob([JSON.stringify({ tiles: all() }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tiles.json'; document.body.appendChild(a); a.click(); a.remove();
  }

  // ---- tile parts <-> part-editor prims
  const hex = (n) => '#' + ((Number(n) >>> 0) & 0xffffff).toString(16).padStart(6, '0');
  const num = (h) => parseInt(String(h).replace('#', ''), 16) || 0;
  const SHAPES = ['box', 'cylinder', 'cone', 'sphere', 'plane', 'part'];
  const DEG = 180 / Math.PI;
  const EXACT = ['plane', 'torus', 'ring', 'disc', 'mesh'];   // kept as the studio's own primitive so they are never turned into a cube
  function toPrims(tile) {
    const prims = [], keep = [];
    (tile.data.parts || []).forEach((p, i) => {
      if (p.prim && typeof p.prim === 'object') { prims.push(Object.assign(clone(p.prim), { id: 'p' + (i + 1) })); return; }   // exact studio shape (plane / torus / ring / disc / edited mesh)
      if (!SHAPES.includes(p.shape || 'box')) { keep.push(p); return; }
      const sh = p.shape || 'box', sx = Number(p.x) || 1, sy = Number(p.y) || 1, sz = Number(p.z) || 1;
      if (sh === 'part') { prims.push({ id: 'p' + (i + 1), type: 'part', ref: p.ref, pos: [Number(p.px) || 0, Number(p.py) || 0, Number(p.pz) || 0], rot: [(Number(p.rx) || 0) * DEG, (Number(p.ry) || 0) * DEG, (Number(p.rz) || 0) * DEG], size: [sx, sy, sz], scale: 1, tag: p.tag || undefined }); return; }
      const size = sh === 'cylinder' || sh === 'cone' ? [sx, sy, sx] : sh === 'sphere' ? [sx, sx, sx] : sh === 'plane' ? [sx, sy, 0.02] : [sx, sy, sz];
      prims.push({ id: 'p' + (i + 1), type: sh, pos: [Number(p.px) || 0, Number(p.py) || 0, Number(p.pz) || 0], rot: [(Number(p.rx) || 0) * DEG, (Number(p.ry) || 0) * DEG, (Number(p.rz) || 0) * DEG], size, scale: 1, color: hex(p.color != null ? p.color : tile.data.color), tex: p.tex ? JSON.parse(JSON.stringify(p.tex)) : undefined, tag: p.tag || undefined });
    });
    return { prims, keep };
  }
  function fromPrims(prims, keep) {
    const r = (v) => Math.round(v * 1000) / 1000;
    const parts = (prims || []).map(p => {
      const sz = p.size || [1, 1, 1], sc = Number(p.scale) || 1, t = p.type;
      const x = r(sz[0] * sc), y = r(sz[1] * sc), z = r(sz[2] * sc);
      if (t === 'part') return { shape: 'part', ref: p.ref, x: r(sz[0] * sc), y: r(sz[1] * sc), z: r(sz[2] * sc), px: r((p.pos || [0, 0, 0])[0]), py: r((p.pos || [0, 0, 0])[1]), pz: r((p.pos || [0, 0, 0])[2]), rx: r(((p.rot || [0, 0, 0])[0]) / DEG), ry: r(((p.rot || [0, 0, 0])[1]) / DEG), rz: r(((p.rot || [0, 0, 0])[2]) / DEG) };
      if (EXACT.includes(t)) {
        const q = (p.pos || [0, 0, 0]), rr = (p.rot || [0, 0, 0]);
        const e = { shape: t, x, y, z, px: r(q[0]), py: r(q[1]), pz: r(q[2]), rx: r(rr[0] / DEG), ry: r(rr[1] / DEG), rz: r(rr[2] / DEG), color: num(p.color || '#94a3b8'), prim: clone(p) };
        delete e.prim.id; return e;
      }
      const o = { shape: SHAPES.includes(t) ? t : 'box', x, y: t === 'sphere' ? x : y, z: t === 'cylinder' || t === 'cone' ? x : z, px: r((p.pos || [0, 0, 0])[0]), py: r((p.pos || [0, 0, 0])[1]), pz: r((p.pos || [0, 0, 0])[2]), rx: r(((p.rot || [0, 0, 0])[0]) / DEG), ry: r(((p.rot || [0, 0, 0])[1]) / DEG), rz: r(((p.rot || [0, 0, 0])[2]) / DEG), color: num(p.color || '#94a3b8') };
      if (p.tex && (p.tex.lib || p.tex.png)) o.tex = JSON.parse(JSON.stringify(p.tex));
      return o;
    });
    parts.forEach((o, i) => { if (prims[i] && prims[i].tag) o.tag = prims[i].tag; });   // body-part / car-mount tag
    return parts.concat(keep || []);
  }
  return { all, get, groups, uniqueName, save, remove, exportFile, boot, apply, merge, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, toPrims, fromPrims, hex, num, KEY, _loadOv: loadOv };
})();
