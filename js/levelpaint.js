'use strict';

/* LevelPaint - the Level Painter tool: a top view of the whole map that is painted with colours.
 *
 *   Paint        a colour stands for a tile (palette = colour -> tile, kept in data/paintmaps.json); paint the top tile of columns
 *   Raise/Lower  terrain tools: add / remove the top tile of a column (brush radius)
 *   Scatter      drag an area, choose objects, density and spacing, and they are scattered on top of the terrain
 *   Image tiles  import a picture, every pixel is matched to the nearest palette colour and becomes that tile
 *   Image height import a picture: dark = low, white = high (min / max tiles), colour picks the tile type (browns dirt, greens grass ...)
 *   Triangle     opens the level properties (gravity, light, sky ... see LevelProps)
 * Everything works on the live level (WorldEngine blocks) and has Undo (Z / L2). Pad: left stick = cursor, X = paint, R1/L1 = next/previous tool,
 * D-pad = palette colour, L2/R2 = brush size, Square = undo, Triangle = level properties, Circle = close. */
(() => {
  const FILE = 'paintmaps.json';
  const MAXC = 44, YMIN = -4, YMAX = 28, SIZE = MAXC * 2 + 1;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const SEED = () => ({
    version: 1,
    palettes: [
      { id: 'terrain', name: 'Terrain', entries: [{ color: '#4ade80', tile: 'grass' }, { color: '#8b5a2b', tile: 'dirt' }, { color: '#808890', tile: 'stone' }, { color: '#e8f4ff', tile: 'ice' }, { color: '#3b82f6', tile: 'water' }, { color: '#a16207', tile: 'wood' }, { color: '#166534', tile: 'leaves' }, { color: '#7c5a3a', tile: 'mud' }] },
    ],
  });
  let data = SEED();
  const listeners = new Set();
  function normPal(p) { return { id: String(p.id || 'pal'), name: String(p.name || p.id || 'Palette'), entries: (Array.isArray(p.entries) ? p.entries : []).filter(e => e && /^#[0-9a-f]{6}$/i.test(e.color) && e.tile).map(e => ({ color: e.color.toLowerCase(), tile: String(e.tile) })) }; }
  function setData(j) { const l = Array.isArray(j && j.palettes) ? j.palettes.map(normPal) : []; if (!l.length) l.push(...SEED().palettes); data = { version: 1, palettes: l }; listeners.forEach(f => { try { f(); } catch (e) { } }); }
  async function load() {
    const ov = window.InventoryEngine && InventoryEngine.overlay && InventoryEngine.overlay(FILE);
    try { const r = await fetch('data/' + FILE, { cache: 'no-cache' }); if (r.ok) setData(ov || await r.json()); else throw new Error('no file'); }
    catch (e) { setData(ov || window.PAINTMAPS_FALLBACK || data); }
    return data;
  }
  setData(window.PAINTMAPS_FALLBACK || data);
  const save = () => (window.InventoryEngine ? InventoryEngine.save(FILE, data) : null);

  // ------------------------------------------------------------------ colour helpers
  const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const rgbHex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // nearest palette entry to an rgb colour; { entry, d } (d = distance 0..441)
  function nearest(entries, rgb) {
    let best = null, bd = Infinity;
    for (const e of entries) { const d = dist2(e._rgb || (e._rgb = hexRgb(e.color)), rgb); if (d < bd) { bd = d; best = e; } }
    return best ? { entry: best, d: Math.sqrt(bd) } : null;
  }

  // ------------------------------------------------------------------ tiles
  function tileList() { return window.TileStore ? TileStore.all().filter(t => t && t.name && !/^trap_/.test(t.name)) : []; }
  function tileInfo(name) { const t = window.TileStore && TileStore.get(name); return t || null; }
  function tileHex(name) {
    const t = tileInfo(name); if (!t) return '#888888';
    const d = t.data || {};
    if (typeof d.hex === 'string' && /^#[0-9a-f]{6}$/i.test(d.hex)) return d.hex;
    const c = typeof d.color === 'number' ? d.color : (d.parts && d.parts[0] && d.parts[0].color);
    return typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : '#888888';
  }
  const isScenery = (b) => { const t = tileInfo(b.type); const d = t && t.data; return !!(d && (d.scenery || d.isCollectible || d.solid === false)); };

  // ------------------------------------------------------------------ world access
  const WE = () => window.WorldEngine;
  const inMap = (x, z) => Math.abs(x) <= MAXC && Math.abs(z) <= MAXC;
  const getB = (x, y, z) => WE().getBlock(x, y, z);
  // highest terrain (solid, non-scenery) block of a column, or null
  function topTerrain(x, z) { for (let y = YMAX; y >= YMIN; y--) { const b = getB(x, y, z); if (b && !isScenery(b)) return b; } return null; }
  function topAny(x, z) { for (let y = YMAX; y >= YMIN; y--) { const b = getB(x, y, z); if (b) return b; } return null; }

  // ------------------------------------------------------------------ undo (one entry per stroke)
  let undoStack = [], cur = null;
  function beginStroke(label) { cur = { label, ops: [] }; }
  function endStroke() { if (cur && cur.ops.length) { undoStack.push(cur); if (undoStack.length > 60) undoStack.shift(); } cur = null; dirtyView = true; flushWorld(); }
  function put(x, y, z, type, meta) {
    if (!inMap(x, z) || y < YMIN || y > YMAX) return false;
    const prev = getB(x, y, z);
    if (cur) cur.ops.push({ x, y, z, type: prev ? prev.type : null, meta: prev && prev.meta ? clone(prev.meta) : null });
    if (type) WE().setBlock(x, y, z, type, false, null, meta || null); else if (prev) WE().removeBlock(x, y, z, false);
    markCol(x, z); worldDirty = true;
    return true;
  }
  function undo() {
    const s = undoStack.pop(); if (!s) return toast('Nothing to undo');
    for (let i = s.ops.length - 1; i >= 0; i--) { const o = s.ops[i]; if (o.type) WE().setBlock(o.x, o.y, o.z, o.type, false, null, o.meta); else WE().removeBlock(o.x, o.y, o.z, false); markCol(o.x, o.z); }
    refreshWorld(); dirtyView = true; toast('Undid: ' + s.label);
  }
  // rebuilding the 3D batches is the expensive part: while dragging it is done at most ~8 times a second, and always when the stroke / operation ends
  let worldDirty = false, lastWorld = 0;
  function refreshWorld(force) { worldDirty = true; if (force !== false) flushWorld(); }
  function flushWorld() { if (!worldDirty) return; worldDirty = false; lastWorld = performance.now(); try { WE().rebuildDirtyBatches(); } catch (e) { /* not ready */ } }
  // ---- column cache: colour + top height of every column, kept up to date per edited column (no full rescan per frame)
  let colDirty = new Set(), imgDirty = true;
  const colIdx = (x, z) => (z + MAXC) * SIZE + (x + MAXC);
  function markCol(x, z) { if (inMap(x, z)) colDirty.add(colIdx(x, z)); }

  // ------------------------------------------------------------------ editing primitives
  // replace the type of the top terrain tile (an empty column gets one at the base level)
  function paintCell(x, z, tile, baseY) {
    const t = topTerrain(x, z);
    if (t) { if (t.type === tile) return false; return put(x, t.y, z, tile, null); }
    return put(x, baseY, z, tile, null);
  }
  function raiseCell(x, z, tile, baseY) {
    const t = topTerrain(x, z);
    const y = t ? t.y + 1 : baseY;
    const above = t ? getB(x, y, z) : null;
    if (above && !isScenery(above)) return false;
    const type = t ? (tile || t.type) : (tile || 'grass');
    if (above) { const m = above.meta ? clone(above.meta) : null, ty = above.type; put(x, y + 1, z, ty, m); }
    return put(x, y, z, type, null);
  }
  function lowerCell(x, z) {
    const t = topTerrain(x, z); if (!t) return false;
    const above = getB(x, t.y + 1, z);
    put(x, t.y, z, null);
    if (above && isScenery(above)) { const m = above.meta ? clone(above.meta) : null, ty = above.type; put(x, t.y + 1, z, null); put(x, t.y, z, ty, m); }   // objects drop with the ground
    return true;
  }
  function brushCells(cx, cz, r, shape) {
    const out = [];
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (shape === 'round' && dx * dx + dz * dz > r * r + 0.3) continue;
      const x = cx + dx, z = cz + dz; if (inMap(x, z)) out.push([x, z]);
    }
    return out;
  }
  // mulberry32
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // scatter objects over a rectangle
  function scatter(rect, objs, o) {
    if (!objs.length) return 0;
    const rnd = rng(o.seed), placed = [];
    let n = 0;
    beginStroke('scatter');
    for (let x = rect.x0; x <= rect.x1; x++) for (let z = rect.z0; z <= rect.z1; z++) {
      if (!inMap(x, z) || rnd() * 100 >= o.density) continue;
      if (o.spacing > 0 && placed.some(p => Math.hypot(p[0] - x, p[1] - z) < o.spacing)) continue;
      const t = topTerrain(x, z); if (!t) continue;
      if (o.onlyOn.length && !o.onlyOn.includes(t.type)) continue;
      const y = t.y + 1; if (getB(x, y, z)) continue;
      put(x, y, z, objs[Math.floor(rnd() * objs.length)], null); placed.push([x, z]); n++;
    }
    endStroke(); refreshWorld();
    return n;
  }

  // image -> pixels on a grid of w x h cells starting at (x0, z0)
  function sampleImage(img, w, h) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  }
  function imageToTiles(img, o) {
    const px = sampleImage(img, o.w, o.h), ents = o.palette.entries; let n = 0;
    if (!ents.length) return 0;
    beginStroke('image to tiles');
    for (let j = 0; j < o.h; j++) for (let i = 0; i < o.w; i++) {
      const k = (j * o.w + i) * 4; if (px[k + 3] < 128) continue;
      const m = nearest(ents, [px[k], px[k + 1], px[k + 2]]);
      if (!m || (o.tolerance < 441 && m.d > o.tolerance)) continue;
      if (paintCell(o.x0 + i, o.z0 + j, m.entry.tile, o.baseY)) n++;
    }
    endStroke(); refreshWorld();
    return n;
  }
  function imageToHeight(img, o) {
    const px = sampleImage(img, o.w, o.h), ents = o.palette.entries; let n = 0;
    beginStroke('image to terrain');
    for (let j = 0; j < o.h; j++) for (let i = 0; i < o.w; i++) {
      const k = (j * o.w + i) * 4; if (px[k + 3] < 128) continue;
      const x = o.x0 + i, z = o.z0 + j; if (!inMap(x, z)) continue;
      const rgb = [px[k], px[k + 1], px[k + 2]];
      let lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255; if (o.invert) lum = 1 - lum;
      const tiles = Math.max(o.minTiles, Math.round(o.minTiles + lum * (o.maxTiles - o.minTiles)));
      const m = ents.length ? nearest(ents, rgb) : null; const tile = m ? m.entry.tile : 'grass';
      const fill = o.fill === 'same' ? tile : (o.fill === 'none' ? null : o.fill);
      // clear what stood on this column above the base level, then build up
      if (o.clear) for (let y = o.baseY; y <= YMAX; y++) if (getB(x, y, z)) put(x, y, z, null);
      for (let t = 0; t < tiles; t++) {
        const top = t === tiles - 1; const type = top ? tile : fill; if (!type) continue;
        put(x, o.baseY + t, z, type, null);
      }
      n++;
    }
    endStroke(); refreshWorld();
    return n;
  }

  // ------------------------------------------------------------------ UI
  let root = null, canvas = null, g = null, ui = {}, raf = 0, open_ = false, dirtyView = true;
  const S = {
    tool: 'paint', pal: 0, sel: 0, brush: 1, shape: 'round', baseY: 0, zoom: 8, panX: 0, panZ: 0, height: false, grid: true,
    hover: null, drag: null, area: null, tile: 'grass', stamp: { objs: [], density: 20, spacing: 1, seed: 1, onlyOn: '', filter: '' },
    img: null, imgName: '', imgOpts: { w: 45, h: 45, x0: -22, z0: -22, tolerance: 441, minTiles: 1, maxTiles: 5, invert: false, fill: 'same', clear: true },
    cache: null, pad: { prev: [] },
  };
  const TOOLS = [['paint', '🖌 Paint'], ['raise', '⬆ Raise'], ['lower', '⬇ Lower'], ['scatter', '🌿 Scatter'], ['imgtile', '🖼 Image → tiles'], ['imgheight', '⛰ Image → height']];
  const pal = () => data.palettes[S.pal] || data.palettes[0];
  const ZMIN = 2, ZMAX = 60;
  // zoom: keeps the cell under (px, py) where it is (the view centre when no point is given)
  function zoomAt(f, px, py) {
    if (!canvas) return; const w = canvas.width || 800, h = canvas.height || 600; px = px == null ? w / 2 : px; py = py == null ? h / 2 : py;
    const nz = Math.max(ZMIN, Math.min(ZMAX, S.zoom * f)); if (nz === S.zoom) return;
    const wx = (px - w / 2) / S.zoom + S.panX, wz = (py - h / 2) / S.zoom + S.panZ;
    S.zoom = nz; S.panX = wx - (px - w / 2) / nz; S.panZ = wz - (py - h / 2) / nz; dirtyView = true; updateZoomLabel();
  }
  function zoomFit() { if (!canvas) return; const w = canvas.width || 800, h = canvas.height || 600; S.zoom = Math.max(ZMIN, Math.min(ZMAX, Math.min(w, h) / (SIZE + 2))); S.panX = 0; S.panZ = 0; dirtyView = true; updateZoomLabel(); }
  function updateZoomLabel() { if (ui.zoomLbl) ui.zoomLbl.textContent = S.zoom.toFixed(1) + ' px/cell'; }
  // shows the "working" message in the middle of the screen, lets the browser paint it, then runs the heavy function
  function busy(msg, fn) {
    if (!ui.loading) return fn();
    ui.loadMsg.textContent = msg; ui.loading.style.display = 'flex';
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { try { fn(); } catch (e) { console.warn(e); toast('Something went wrong: ' + (e && e.message)); } finally { if (ui.loading) ui.loading.style.display = 'none'; } }, 0)));
  }
  function toast(m) { if (ui.msg) { ui.msg.textContent = m; ui.msg.style.opacity = 1; clearTimeout(toast.t); toast.t = setTimeout(() => { ui.msg.style.opacity = 0; }, 2600); } }

  function css() {
    if (document.getElementById('lp-css')) return;
    const s = document.createElement('style'); s.id = 'lp-css';
    s.textContent = `#lpaint{position:fixed;inset:0;z-index:72;background:#0b1224;color:#e2e8f0;font:12px ui-monospace,monospace;display:flex}
#lpaint .side{width:290px;overflow:auto;background:#0f172a;border-right:1px solid #334155;padding:8px;display:flex;flex-direction:column;gap:6px}
#lpaint .side.r{border-right:0;border-left:1px solid #334155;width:300px}
#lpaint .mid{flex:1;position:relative;min-width:0}
#lpaint canvas{width:100%;height:100%;display:block;cursor:crosshair;image-rendering:pixelated}
#lpaint h4{margin:6px 0 2px;color:#7dd3fc;font-size:12px}
#lpaint button,#lpaint select,#lpaint input{font:inherit;background:#1e293b;color:#e2e8f0;border:1px solid #475569;border-radius:6px;padding:3px 6px}
#lpaint button{cursor:pointer}#lpaint button:hover{background:#334155}#lpaint button.on{background:#0ea5e9;color:#022;border-color:#38bdf8}
#lpaint .row{display:flex;gap:6px;align-items:center;justify-content:space-between}
#lpaint .tools{display:grid;grid-template-columns:1fr 1fr;gap:4px}
#lpaint .sw{width:22px;height:22px;border-radius:5px;border:2px solid #475569;flex:none}
#lpaint .ent{display:flex;gap:4px;align-items:center;padding:2px;border-radius:6px;border:1px solid transparent;cursor:pointer}
#lpaint .ent.on{border-color:#facc15;background:#2b2a12}
#lpaint .chips{display:flex;flex-wrap:wrap;gap:3px;max-height:150px;overflow:auto}
#lpaint .chip{padding:2px 5px;border-radius:10px;background:#1e293b;border:1px solid #475569;cursor:pointer;font-size:11px}
#lpaint .chip.on{background:#16a34a;border-color:#4ade80;color:#fff}
#lpaint .info{position:absolute;left:8px;bottom:8px;background:#0f172acc;padding:4px 8px;border-radius:6px}
#lpaint .msg{position:absolute;left:50%;top:10px;transform:translateX(-50%);background:#0ea5e9;color:#022;padding:4px 12px;border-radius:8px;opacity:0;transition:opacity .2s;pointer-events:none}
#lpaint input[type=number]{width:64px}#lpaint input[type=color]{width:34px;height:24px;padding:0}
#lpaint .loading{position:absolute;inset:0;z-index:9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:rgba(2,6,23,.86);font-size:17px;color:#e2e8f0}
#lpaint .spin{width:38px;height:38px;border:4px solid #334155;border-top-color:#38bdf8;border-radius:50%;animation:lpspin .8s linear infinite}
@keyframes lpspin{to{transform:rotate(360deg)}}
#lpaint .zoomctl{position:absolute;right:10px;bottom:10px;display:flex;gap:4px;align-items:center;background:#0f172acc;padding:4px;border-radius:8px}
#lpaint .zoomctl button{min-width:30px}
#lpprops .box.wide{width:min(760px,96vw)}
#lpprops{position:fixed;inset:0;z-index:74;background:#000a;display:flex;align-items:center;justify-content:center}
#lpprops .box{background:#0f172a;border:1px solid #475569;border-radius:12px;padding:12px;width:min(420px,94vw);max-height:90vh;overflow:auto;color:#e2e8f0}`;
    document.head.appendChild(s);
  }
  const el = (tag, props, ...kids) => { const e = document.createElement(tag); if (props) for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') e.style.cssText = v; else if (v !== undefined && v !== null) e[k] = v; } for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c)); return e; };
  const num = (get, set, min, max, step) => el('input', { type: 'number', value: get(), min, max, step: step || 1, onchange: (e) => { const v = Number(e.target.value); if (isFinite(v)) set(Math.max(min, Math.min(max, v))); } });
  const sel = (opts, get, set) => { const s = el('select', { onchange: (e) => set(e.target.value) }, opts.map(([v, l]) => el('option', { value: v, selected: String(v) === String(get()) }, l))); return s; };
  const row = (label, ctl) => el('div', { class: 'row' }, el('span', null, label), ctl);

  function renderSide() {
    const L = ui.left; L.textContent = '';
    L.append(el('h4', null, 'LEVEL'), el('div', { class: 'tools' }, el('button', { onclick: openLevelOptions }, '⚙ Level options'), el('button', { onclick: openProps }, '🌤 Properties (T)')),
      el('div', { style: 'color:#94a3b8' }, 'Save / load / new size / resize / clear, gravity, light, sky ...'));
    L.append(el('h4', null, 'TOOLS'));
    L.append(el('div', { class: 'tools' }, TOOLS.map(([id, l]) => el('button', { class: S.tool === id ? 'on' : '', onclick: () => { S.tool = id; S.area = null; renderSide(); dirtyView = true; } }, l))));
    const t = S.tool;
    if (t === 'paint' || t === 'raise' || t === 'lower') {
      L.append(el('h4', null, 'BRUSH'), row('Radius', num(() => S.brush, v => { S.brush = Math.round(v); }, 0, 12)), row('Shape', sel([['round', 'round'], ['square', 'square']], () => S.shape, v => { S.shape = v; })));
      L.append(row('Base level (empty column starts at y)', num(() => S.baseY, v => { S.baseY = Math.round(v); }, YMIN, YMAX)));
      if (t === 'raise') L.append(el('div', { style: 'color:#94a3b8' }, 'Adds a tile on top: the colour selected on the right, or the same tile as the column when "Use column tile" is on.'), row('Use column tile', el('input', { type: 'checkbox', checked: !!S.useTop, onchange: (e) => { S.useTop = e.target.checked; } })));
    }
    if (t === 'scatter') {
      const st = S.stamp;
      L.append(el('h4', null, 'SCATTER'), el('div', { style: 'color:#94a3b8' }, 'Drag a rectangle on the map, pick objects below, then Scatter.'),
        row('Density % per cell', num(() => st.density, v => { st.density = v; }, 1, 100)), row('Min spacing (cells)', num(() => st.spacing, v => { st.spacing = v; }, 0, 20)),
        row('Random seed', num(() => st.seed, v => { st.seed = Math.round(v); }, 0, 999999)),
        row('Only on tile', sel([['', 'any terrain']].concat(tileList().filter(x => x.data && x.data.solid !== false && !x.data.scenery).map(x => [x.name, x.name])), () => st.onlyOn, v => { st.onlyOn = v; })),
        el('button', { onclick: () => { if (!S.area) return toast('Drag an area on the map first'); const o = { density: st.density, spacing: st.spacing, seed: st.seed, onlyOn: st.onlyOn ? [st.onlyOn] : [] }; busy('Scattering objects…', () => { const n = scatter(S.area, st.objs, o); toast(st.objs.length ? n + ' objects scattered' : 'Choose some objects first'); }); } }, '🌿 Scatter in area'),
        el('button', { onclick: () => { st.seed = Math.floor(Math.random() * 99999); renderSide(); } }, '🎲 New seed'));
    }
    if (t === 'imgtile' || t === 'imgheight') {
      const o = S.imgOpts;
      L.append(el('h4', null, t === 'imgtile' ? 'IMAGE → TILES (nearest palette colour)' : 'IMAGE → HEIGHT (dark low, white high)'),
        el('button', { onclick: pickImage }, S.img ? '📂 Change image (' + S.imgName + ')' : '📂 Import image…'),
        row('Width (cells)', num(() => o.w, v => { o.w = Math.round(v); }, 1, SIZE)), row('Depth (cells)', num(() => o.h, v => { o.h = Math.round(v); }, 1, SIZE)),
        row('Left cell x', num(() => o.x0, v => { o.x0 = Math.round(v); }, -MAXC, MAXC)), row('Top cell z', num(() => o.z0, v => { o.z0 = Math.round(v); }, -MAXC, MAXC)),
        el('button', { onclick: () => { o.w = o.h = SIZE; o.x0 = o.z0 = -MAXC; renderSide(); } }, 'Fit to whole map'),
        row('Base level y', num(() => S.baseY, v => { S.baseY = Math.round(v); }, YMIN, YMAX)));
      if (t === 'imgtile') L.append(row('Colour tolerance (441 = nearest always)', num(() => o.tolerance, v => { o.tolerance = v; }, 5, 441)));
      else L.append(row('Min tiles high', num(() => o.minTiles, v => { o.minTiles = Math.round(v); }, 1, 30)), row('Max tiles high', num(() => o.maxTiles, v => { o.maxTiles = Math.round(v); }, 1, 30)),
        row('Invert (white = low)', el('input', { type: 'checkbox', checked: o.invert, onchange: (e) => { o.invert = e.target.checked; } })),
        row('Under the top tile', sel([['same', 'same tile'], ['none', 'nothing (hollow)']].concat(['dirt', 'stone'].map(x => [x, x])), () => o.fill, v => { o.fill = v; })),
        row('Remove old terrain first', el('input', { type: 'checkbox', checked: o.clear, onchange: (e) => { o.clear = e.target.checked; } })));
      L.append(el('button', { onclick: () => busy('Applying the image…', runImage) }, '▶ Apply image to the map'), el('div', { style: 'color:#94a3b8' }, 'The palette on the right says which colour becomes which tile' + (t === 'imgheight' ? ' (e.g. browns = dirt, greens = grass).' : '.')));
    }
    L.append(el('h4', null, 'VIEW'), row('Show heights', el('input', { type: 'checkbox', checked: S.height, onchange: (e) => { S.height = e.target.checked; imgDirty = true; dirtyView = true; } })),
      row('Grid', el('input', { type: 'checkbox', checked: S.grid, onchange: (e) => { S.grid = e.target.checked; dirtyView = true; } })),
      el('div', { class: 'row' }, el('button', { onclick: () => { undo(); } }, '↶ Undo (Z)'), el('button', { onclick: () => { S.cache = null; dirtyView = true; } }, '⟳ Refresh map')),
      el('button', { onclick: openProps }, '△ Level properties (Triangle)'), el('button', { onclick: close }, '✕ Close (Esc / Circle)'));
  }
  function renderRight() {
    const R = ui.right; R.textContent = '';
    const p = pal();
    R.append(el('h4', null, 'COLOUR → TILE PALETTE'),
      el('div', { class: 'row' }, sel(data.palettes.map((x, i) => [i, x.name]), () => S.pal, v => { S.pal = Number(v); S.sel = 0; renderRight(); }),
        el('button', { title: 'New palette', onclick: () => { const n = prompt('New palette name', 'My palette'); if (!n) return; const id = n.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + data.palettes.length; data.palettes.push({ id, name: n, entries: clone(p.entries) }); S.pal = data.palettes.length - 1; save(); renderRight(); } }, '＋'),
        el('button', { title: 'Delete palette', onclick: () => { if (data.palettes.length < 2) return toast('Keep at least one palette'); if (!confirm('Delete palette "' + p.name + '"?')) return; data.palettes.splice(S.pal, 1); S.pal = 0; save(); renderRight(); } }, '🗑'),
        el('button', { title: 'Rename', onclick: () => { const n = prompt('Palette name', p.name); if (n) { p.name = n; save(); renderRight(); } } }, '✎')));
    p.entries.forEach((e, i) => {
      const tiles = tileList();
      R.append(el('div', { class: 'ent' + (i === S.sel ? ' on' : ''), onclick: () => { S.sel = i; renderRight(); } },
        el('input', { type: 'color', value: e.color, onchange: (ev) => { e.color = ev.target.value; delete e._rgb; save(); } }),
        sel(tiles.map(t => [t.name, (t.data && t.data.label) || t.name]).concat(tiles.some(t => t.name === e.tile) ? [] : [[e.tile, e.tile]]), () => e.tile, v => { e.tile = v; save(); renderRight(); }),
        el('span', { class: 'sw', style: 'background:' + tileHex(e.tile), title: 'tile colour' }),
        el('button', { title: 'Remove', onclick: (ev) => { ev.stopPropagation(); p.entries.splice(i, 1); S.sel = 0; save(); renderRight(); } }, '✕')));
    });
    R.append(el('button', { onclick: () => { p.entries.push({ color: '#c8c8c8', tile: 'stone' }); S.sel = p.entries.length - 1; save(); renderRight(); } }, '＋ Add colour'));
    if (S.tool === 'scatter') {
      const st = S.stamp, all = tileList().filter(x => !(x.data && x.data.solid && !x.data.scenery && x.group === 'map'));
      R.append(el('h4', null, 'OBJECTS TO SCATTER (' + st.objs.length + ')'), el('input', { placeholder: 'filter…', value: st.filter, oninput: (e) => { st.filter = e.target.value; renderChips(); } }), el('div', { class: 'chips', id: 'lpchips' }));
      renderChips(all);
    }
  }
  function renderChips(all) {
    const host = document.getElementById('lpchips'); if (!host) return; host.textContent = '';
    const st = S.stamp, f = st.filter.toLowerCase();
    all = all || tileList();
    for (const t of all) {
      const label = (t.data && t.data.label) || t.name; if (f && !(t.name + ' ' + label).toLowerCase().includes(f)) continue;
      host.append(el('span', { class: 'chip' + (st.objs.includes(t.name) ? ' on' : ''), title: t.group, onclick: () => { const i = st.objs.indexOf(t.name); if (i >= 0) st.objs.splice(i, 1); else st.objs.push(t.name); renderChips(all); } }, label));
    }
  }

  function pickImage() {
    const inp = el('input', { type: 'file', accept: 'image/*' });
    inp.onchange = () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      const url = URL.createObjectURL(f), im = new Image();
      im.onload = () => { S.img = im; S.imgName = f.name; const o = S.imgOpts; const r = im.naturalWidth / im.naturalHeight; o.w = Math.min(SIZE, im.naturalWidth); o.h = Math.max(1, Math.min(SIZE, Math.round(o.w / r))); o.x0 = -Math.floor(o.w / 2); o.z0 = -Math.floor(o.h / 2); renderSide(); toast('Image loaded: ' + im.naturalWidth + '×' + im.naturalHeight + ' → ' + o.w + '×' + o.h + ' cells'); dirtyView = true; };
      im.src = url;
    };
    inp.click();
  }
  function runImage() {
    if (!S.img) return toast('Import an image first');
    const o = Object.assign({}, S.imgOpts, { palette: pal(), baseY: S.baseY });
    const n = S.tool === 'imgtile' ? imageToTiles(S.img, o) : imageToHeight(S.img, o);
    toast(n + ' columns changed' + (n ? '  (Undo available)' : ''));
  }
  function openProps() {
    if (!window.LevelProps) return;
    const m = el('div', { id: 'lpprops' }), box = el('div', { class: 'box' }), host = el('div');
    box.append(host, el('div', { style: 'margin-top:8px;text-align:right' }, el('button', { onclick: () => m.remove() }, 'Done (Circle)')));
    m.append(box); root.append(m); LevelProps.buildPanel(host); LevelProps.refreshPanel(host);
    m.addEventListener('click', (e) => { if (e.target === m) closeOverlay(m); });
  }
  function closeOverlay(m) { restoreLevelBlock(); if (m) m.remove(); }
  // ---- level options: the save / load / create / resize / properties block that used to live in World / Group now opens here
  let levelBlockHandler = null;
  function restoreLevelBlock() {
    const blk = document.getElementById('lp-level-block'), hold = document.getElementById('lp-level-holder');
    if (blk && hold && blk.parentNode !== hold) { if (levelBlockHandler) blk.removeEventListener('click', levelBlockHandler, true); hold.appendChild(blk); }
  }
  function openLevelOptions() {
    const blk = document.getElementById('lp-level-block'); if (!blk) return toast('Level options are not available');
    if (document.getElementById('lpprops')) return;
    try { window.UIEngine && UIEngine.renderWorldModal && UIEngine.renderWorldModal(); } catch (e) { /* refresh is best effort */ }
    const m = el('div', { id: 'lpprops' }), box = el('div', { class: 'box wide' });
    box.append(el('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px' }, el('b', { style: 'color:#7dd3fc;font-size:14px' }, '⚙ Level options'), el('button', { onclick: () => closeOverlay(m) }, 'Done (Circle)')), blk);
    m.append(box); root.append(m);
    levelBlockHandler = (e) => {   // loading a level closes the painter; anything else that changes the map rebuilds the painter's picture
      const t = e.target && e.target.closest ? e.target.closest('button, [data-load-lvl]') : null; if (!t) return;
      if (t.hasAttribute('data-load-lvl')) setTimeout(() => close(), 80);
      else setTimeout(() => { if (open_) { S.cache = null; colDirty.clear(); dirtyView = true; } }, 120);
    };
    blk.addEventListener('click', levelBlockHandler, true);
    m.addEventListener('click', (e) => { if (e.target === m) closeOverlay(m); });
  }

  // ------------------------------------------------------------------ map drawing
  const cx = () => canvas.width / 2 - S.panX * S.zoom, cz = () => canvas.height / 2 - S.panZ * S.zoom;
  const toCell = (px, py) => [Math.round((px - canvas.width / 2) / S.zoom + S.panX), Math.round((py - canvas.height / 2) / S.zoom + S.panZ)];
  const mini = { cv: null, g: null, im: null };
  function scanCol(c, x, z) {
    const b = topAny(x, z), i = colIdx(x, z);
    if (b) { c.col[i] = hexRgb(tileHex(b.type)); c.h[i] = b.y; } else { c.col[i] = null; c.h[i] = -99; }
  }
  function buildCache() {
    // colour + height of the top block of every column (a full scan: only on open / refresh)
    const c = { col: new Array(SIZE * SIZE), h: new Int16Array(SIZE * SIZE), lo: 0, hi: 0 };
    for (let x = -MAXC; x <= MAXC; x++) for (let z = -MAXC; z <= MAXC; z++) scanCol(c, x, z);
    S.cache = c; colDirty.clear(); imgDirty = true; dirtyView = true;
  }
  function updateCache() {
    if (!S.cache) return buildCache();
    if (colDirty.size) {
      const c = S.cache;
      for (const i of colDirty) { const x = (i % SIZE) - MAXC, z = Math.floor(i / SIZE) - MAXC; scanCol(c, x, z); }
      colDirty.clear(); imgDirty = true;
    }
  }
  // the whole map as one 89x89 picture, drawn scaled up with a single drawImage (instead of thousands of rectangles per frame)
  function updateMini() {
    const c = S.cache;
    if (!mini.cv) { mini.cv = document.createElement('canvas'); mini.cv.width = mini.cv.height = SIZE; mini.g = mini.cv.getContext('2d'); mini.im = mini.g.createImageData(SIZE, SIZE); }
    let lo = 99, hi = -99; for (let i = 0; i < c.h.length; i++) if (c.h[i] > -99) { if (c.h[i] < lo) lo = c.h[i]; if (c.h[i] > hi) hi = c.h[i]; }
    c.lo = lo; c.hi = hi;
    const d = mini.im.data;
    for (let i = 0; i < c.col.length; i++) {
      const col = c.col[i], k = i * 4;
      if (!col) { d[k] = 17; d[k + 1] = 27; d[k + 2] = 51; d[k + 3] = 255; continue; }
      let r = col[0], g2 = col[1], b = col[2];
      if (S.height) { const t = hi > lo ? (c.h[i] - lo) / (hi - lo) : 0.5; if (t > 0.5) { const a = (t - 0.5) * 0.9; r += (255 - r) * a; g2 += (255 - g2) * a; b += (255 - b) * a; } else { const a = 1 - (0.5 - t) * 0.9; r *= a; g2 *= a; b *= a; } }
      d[k] = r; d[k + 1] = g2; d[k + 2] = b; d[k + 3] = 255;
    }
    mini.g.putImageData(mini.im, 0, 0); imgDirty = false;
  }
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    updateCache();
    if (imgDirty || !mini.cv) updateMini();
    const c = S.cache, z = S.zoom;
    g.fillStyle = '#0b1224'; g.fillRect(0, 0, canvas.width, canvas.height);
    const ox = cx(), oz = cz();
    g.imageSmoothingEnabled = false;
    g.drawImage(mini.cv, ox - (MAXC + 0.5) * z, oz - (MAXC + 0.5) * z, SIZE * z, SIZE * z);
    if (S.height && z >= 16) { g.fillStyle = '#fff'; g.font = '9px monospace'; const x0 = Math.max(-MAXC, Math.floor((-ox) / z)), x1 = Math.min(MAXC, Math.ceil((canvas.width - ox) / z)), z0 = Math.max(-MAXC, Math.floor((-oz) / z)), z1 = Math.min(MAXC, Math.ceil((canvas.height - oz) / z)); for (let x = x0; x <= x1; x++) for (let zz = z0; zz <= z1; zz++) { const hh = c.h[colIdx(x, zz)]; if (hh > -99) g.fillText(String(hh), ox + (x - 0.5) * z + 2, oz + (zz - 0.5) * z + 10); } }
    if (S.grid && z >= 6) { g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 1; g.beginPath(); for (let k = -MAXC; k <= MAXC + 1; k++) { const px = ox + (k - 0.5) * z, py = oz + (k - 0.5) * z; g.moveTo(px, oz - (MAXC + 0.5) * z); g.lineTo(px, oz + (MAXC + 0.5) * z); g.moveTo(ox - (MAXC + 0.5) * z, py); g.lineTo(ox + (MAXC + 0.5) * z, py); } g.stroke(); }
    g.strokeStyle = 'rgba(250,204,21,.5)'; g.beginPath(); g.moveTo(ox, 0); g.lineTo(ox, canvas.height); g.moveTo(0, oz); g.lineTo(canvas.width, oz); g.stroke();
    try { for (const p of (WE().players || [])) if (p && p.pos) { g.fillStyle = '#ef4444'; g.beginPath(); g.arc(ox + p.pos.x * z, oz + p.pos.z * z, Math.max(3, z * 0.4), 0, 7); g.fill(); } } catch (e) { }
    if ((S.tool === 'imgtile' || S.tool === 'imgheight') && S.img) { const o = S.imgOpts; g.strokeStyle = '#38bdf8'; g.setLineDash([6, 4]); g.strokeRect(ox + (o.x0 - 0.5) * z, oz + (o.z0 - 0.5) * z, o.w * z, o.h * z); g.setLineDash([]); g.globalAlpha = 0.35; g.drawImage(S.img, ox + (o.x0 - 0.5) * z, oz + (o.z0 - 0.5) * z, o.w * z, o.h * z); g.globalAlpha = 1; }
    if (S.area) { g.strokeStyle = '#4ade80'; g.fillStyle = 'rgba(74,222,128,.15)'; const a = S.area; g.fillRect(ox + (a.x0 - 0.5) * z, oz + (a.z0 - 0.5) * z, (a.x1 - a.x0 + 1) * z, (a.z1 - a.z0 + 1) * z); g.strokeRect(ox + (a.x0 - 0.5) * z, oz + (a.z0 - 0.5) * z, (a.x1 - a.x0 + 1) * z, (a.z1 - a.z0 + 1) * z); }
    if (S.hover && ['paint', 'raise', 'lower'].includes(S.tool)) {
      g.fillStyle = S.tool === 'paint' ? (pal().entries[S.sel] ? pal().entries[S.sel].color + '88' : '#fff4') : (S.tool === 'raise' ? 'rgba(74,222,128,.35)' : 'rgba(248,113,113,.35)');
      for (const [x, zz] of brushCells(S.hover[0], S.hover[1], S.brush, S.shape)) g.fillRect(ox + (x - 0.5) * z, oz + (zz - 0.5) * z, z, z);
    }
    dirtyView = false;
    if (S.hover) { const b = topAny(S.hover[0], S.hover[1]); ui.info.textContent = 'x ' + S.hover[0] + '  z ' + S.hover[1] + '   ' + (b ? b.type + ' @ y ' + b.y : 'empty') + '   zoom ' + S.zoom.toFixed(0) + '   tool: ' + (TOOLS.find(t => t[0] === S.tool) || [])[1]; }
  }

  // ------------------------------------------------------------------ input
  function stroke(cell) {
    const [x, z] = cell, t = S.tool, e = pal().entries[S.sel];
    let n = 0;
    for (const [bx, bz] of brushCells(x, z, S.brush, S.shape)) {
      const key = bx + ',' + bz; if (S.drag.seen.has(key)) continue; S.drag.seen.add(key);
      if (t === 'paint') { if (e && paintCell(bx, bz, e.tile, S.baseY)) n++; }
      else if (t === 'raise') { if (raiseCell(bx, bz, S.useTop ? null : (e ? e.tile : null), S.baseY)) n++; }
      else if (t === 'lower') { if (lowerCell(bx, bz)) n++; }
    }
    if (n) { refreshWorld(false); dirtyView = true; }
  }
  function onDown(ev) {
    const r = canvas.getBoundingClientRect(), px = (ev.clientX - r.left) * canvas.width / r.width, py = (ev.clientY - r.top) * canvas.height / r.height;
    if (ev.button === 1 || ev.button === 2 || ev.shiftKey) { S.drag = { kind: 'pan', x: ev.clientX, y: ev.clientY }; return; }
    const cell = toCell(px, py);
    if (S.tool === 'scatter') { S.drag = { kind: 'area', a: cell }; S.area = { x0: cell[0], z0: cell[1], x1: cell[0], z1: cell[1] }; dirtyView = true; return; }
    if (['paint', 'raise', 'lower'].includes(S.tool)) { beginStroke(S.tool); S.drag = { kind: 'stroke', seen: new Set() }; stroke(cell); }
    canvas.setPointerCapture && canvas.setPointerCapture(ev.pointerId);
  }
  function onMove(ev) {
    const r = canvas.getBoundingClientRect(), px = (ev.clientX - r.left) * canvas.width / r.width, py = (ev.clientY - r.top) * canvas.height / r.height;
    const cell = toCell(px, py); S.hover = cell; dirtyView = true;
    const d = S.drag; if (!d) return;
    if (d.kind === 'pan') { S.panX -= (ev.clientX - d.x) / S.zoom; S.panZ -= (ev.clientY - d.y) / S.zoom; d.x = ev.clientX; d.y = ev.clientY; }
    else if (d.kind === 'area') S.area = { x0: Math.min(d.a[0], cell[0]), z0: Math.min(d.a[1], cell[1]), x1: Math.max(d.a[0], cell[0]), z1: Math.max(d.a[1], cell[1]) };
    else if (d.kind === 'stroke') stroke(cell);
  }
  function onUp() { if (S.drag && S.drag.kind === 'stroke') endStroke(); S.drag = null; }
  function onWheel(ev) {
    ev.preventDefault(); const r = canvas.getBoundingClientRect();
    zoomAt(ev.deltaY < 0 ? 1.15 : 1 / 1.15, (ev.clientX - r.left) * canvas.width / r.width, (ev.clientY - r.top) * canvas.height / r.height);
  }
  function onKey(ev) {
    if (!open_ || (window.MusicEditor && MusicEditor.isOpen())) return;
    if (ev.target && /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) && ev.key !== 'Escape') return;
    if (ev.code === 'Escape') { const m = document.getElementById('lpprops'); if (m) closeOverlay(m); else close(); ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.code === 'KeyZ') { undo(); ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.code === 'KeyT') { openProps(); ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.code === 'Equal' || ev.code === 'NumpadAdd') { zoomAt(1.25); ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.code === 'Minus' || ev.code === 'NumpadSubtract') { zoomAt(0.8); ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.code === 'Digit0' || ev.code === 'Numpad0') { zoomFit(); ev.preventDefault(); ev.stopPropagation(); }
    else if (ev.code === 'BracketRight') { S.brush = Math.min(12, S.brush + 1); renderSide(); }
    else if (ev.code === 'BracketLeft') { S.brush = Math.max(0, S.brush - 1); renderSide(); }
    else if (/^Digit[1-6]$/.test(ev.code)) { S.tool = TOOLS[Number(ev.code.slice(5)) - 1][0]; S.area = null; renderSide(); renderRight(); }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(ev.code)) ev.stopPropagation();
  }
  // gamepad: left stick cursor / pan, X paint
  function padTick(dt) {
    const pads = navigator.getGamepads && !(window.MusicEditor && MusicEditor.isOpen()) ? [...navigator.getGamepads()].filter(Boolean) : [];
    const pad = pads[0]; if (!pad) return;
    const b = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed), prev = S.pad.prev, edge = (i) => b(i) && !prev[i];
    const ls = Sticks.read(pad, 'left'), rs = Sticks.read(pad, 'right');
    const lx = ls.x, ly = ls.y, rx = rs.x, ry = rs.y;
    S.padCur = S.padCur || [0, 0];
    S.padCur[0] += lx * dt * 18; S.padCur[1] += ly * dt * 18;
    S.panX += rx * dt * 30; S.panZ += ry * dt * 30;
    const cell = [Math.round(S.padCur[0]), Math.round(S.padCur[1])];
    if (lx || ly || rx || ry) { S.hover = cell; dirtyView = true; }
    if (!S.padActive && (lx || ly)) S.padActive = true;
    if (document.getElementById('lpprops')) { if (edge(1)) closeOverlay(document.getElementById('lpprops')); S.pad.prev = pad.buttons.map(x => !!(x && x.pressed)); return; }
    if (S.padActive && ['paint', 'raise', 'lower'].includes(S.tool)) {
      if (b(0) && !S.drag) { beginStroke(S.tool); S.drag = { kind: 'stroke', seen: new Set(), pad: true }; }
      if (b(0) && S.drag && S.drag.pad) stroke(cell);
      if (!b(0) && S.drag && S.drag.pad) { endStroke(); S.drag = null; }
    }
    if (S.tool === 'scatter' && S.padActive) { if (edge(0)) { S.area = { x0: cell[0], z0: cell[1], x1: cell[0], z1: cell[1] }; S.padA = cell; } if (b(0) && S.padA) S.area = { x0: Math.min(S.padA[0], cell[0]), z0: Math.min(S.padA[1], cell[1]), x1: Math.max(S.padA[0], cell[0]), z1: Math.max(S.padA[1], cell[1]) }; else S.padA = null; }
    if (edge(5)) { S.tool = TOOLS[(TOOLS.findIndex(t => t[0] === S.tool) + 1) % TOOLS.length][0]; S.area = null; renderSide(); renderRight(); }
    if (edge(4)) { S.tool = TOOLS[(TOOLS.findIndex(t => t[0] === S.tool) + TOOLS.length - 1) % TOOLS.length][0]; S.area = null; renderSide(); renderRight(); }
    if (edge(13) || edge(15)) { S.sel = (S.sel + 1) % Math.max(1, pal().entries.length); renderRight(); }
    if (edge(12) || edge(14)) { S.sel = (S.sel + pal().entries.length - 1) % Math.max(1, pal().entries.length); renderRight(); }
    if (edge(7)) { S.brush = Math.min(12, S.brush + 1); renderSide(); }
    if (edge(6)) { S.brush = Math.max(0, S.brush - 1); renderSide(); }
    if (edge(10)) zoomAt(0.8); if (edge(11)) zoomAt(1.25);   // stick clicks: zoom out / in
    if (edge(2)) undo();
    if (edge(3)) openProps();
    if (edge(1)) close();
    S.pad.prev = pad.buttons.map(x => !!(x && x.pressed));
  }
  let last = 0;
  function loop(now) { if (!open_) return; raf = requestAnimationFrame(loop); const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now; padTick(dt); if (worldDirty && now - lastWorld > 120) flushWorld(); if (dirtyView || !S.cache) draw(); }

  // ------------------------------------------------------------------ open / close
  function open() {
    if (open_) return close();
    if (!window.WorldEngine || !window.TileStore) return;
    css(); open_ = true;
    for (const p of (WE().players || [])) if (p) { p._lpUi = p.uiOpen; p.uiOpen = true; }   // the game ignores the pad / keys while the tool is up
    root = el('div', { id: 'lpaint' });
    ui.left = el('div', { class: 'side' }); ui.right = el('div', { class: 'side r' });
    canvas = el('canvas'); ui.info = el('div', { class: 'info' }, 'Level Painter'); ui.msg = el('div', { class: 'msg' });
    const mid = el('div', { class: 'mid' }, canvas, ui.info, ui.msg);
    ui.zoomLbl = el('span', { style: 'min-width:78px;text-align:center' }, '');
    const zoomctl = el('div', { class: 'zoomctl' }, el('button', { title: 'Zoom out (-)', onclick: () => zoomAt(0.8) }, '−'), ui.zoomLbl, el('button', { title: 'Zoom in (+)', onclick: () => zoomAt(1.25) }, '+'), el('button', { title: 'Fit the whole map (0)', onclick: zoomFit }, 'Fit'));
    mid.append(zoomctl);
    ui.loadMsg = el('div', null, 'Preparing the Level Painter…'); ui.loading = el('div', { class: 'loading' }, el('div', { class: 'spin' }), ui.loadMsg, el('div', { style: 'font-size:12px;color:#94a3b8' }, 'reading the map - one moment'));
    root.append(ui.left, mid, ui.right, ui.loading); document.body.append(root);
    g = canvas.getContext('2d');
    canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false }); canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', onKey, true);
    S.cache = null; colDirty.clear(); dirtyView = true; S.padActive = false; S.pad.prev = [];
    // the first scan of the whole map is slow: the message above is painted first, then the work is done and the message removed
    const mine = root;
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
      if (!open_ || root !== mine) return;
      try { canvas.width = canvas.clientWidth || 800; canvas.height = canvas.clientHeight || 600; renderSide(); renderRight(); buildCache(); updateMini(); zoomFit(); } catch (e) { console.warn('Level painter start', e); }
      ui.loading.style.display = 'none'; last = 0; raf = requestAnimationFrame(loop);
      toast('Left drag = tool · right / shift drag = pan · wheel / + − = zoom · 0 = fit · Z undo · T / Triangle properties');
    }, 0)));
  }
  function close() {
    if (!open_) return;
    open_ = false; cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerup', onUp);
    for (const p of (WE().players || [])) if (p) { p.uiOpen = p._lpUi || false; p.uiSuppressUntil = performance.now() + 250; }
    restoreLevelBlock(); if (root) root.remove(); root = null; undoStack = [];
    flushWorld();
  }

  if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => { document.getElementById('btn-open-levelpaint')?.addEventListener('click', () => open()); });
  window.LevelPaint = { FILE, load, open, close, isOpen: () => open_, data: () => data, setData, save, nearest, hexRgb, rgbHex, scatter, imageToTiles, imageToHeight, paintCell, raiseCell, lowerCell, topTerrain, brushCells, undo, beginStroke, endStroke, SIZE, SEED };
})();
