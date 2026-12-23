'use strict';
// Logic test for the Level Painter (terrain tools, scatter, image import).   node tools/test-levelpaint.js
const fs = require('fs'), path = require('path');
global.window = global; global.localStorage = { getItem: () => null, setItem: () => { } };
const blocks = new Map(); const key = (x, y, z) => x + ',' + y + ',' + z;
global.WorldEngine = {
  players: [], getBlock: (x, y, z) => blocks.get(key(x, y, z)) || null,
  setBlock: (x, y, z, type, _l, _f, meta) => { if (!type) return null; blocks.set(key(x, y, z), { x, y, z, type, meta: meta || {} }); },
  removeBlock: (x, y, z) => { blocks.delete(key(x, y, z)); }, rebuildDirtyBatches() { },
};
const TILES = { grass: { solid: true }, dirt: { solid: true }, stone: { solid: true }, flower: { solid: false, scenery: true }, tree: { solid: false, scenery: true } };
global.TileStore = { all: () => Object.keys(TILES).map(n => ({ name: n, group: 'map', data: Object.assign({ label: n, hex: '#808080' }, TILES[n]) })), get: (n) => TILES[n] ? { name: n, data: Object.assign({ hex: '#808080' }, TILES[n]) } : null };
let pix = null;   // pixels the fake canvas returns
global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ clearRect() { }, drawImage() { }, getImageData: (x, y, w, h) => ({ data: pix(w, h) }) }) }), addEventListener() { } };
eval(fs.readFileSync(path.join(__dirname, '..', 'js', 'levelpaint.js'), 'utf8'));
const LP = window.LevelPaint; let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const top = (x, z) => { const t = LP.topTerrain(x, z); return t ? t.y : null; };

ok(LP.data().palettes.length >= 1 && LP.data().palettes[0].entries.some(e => e.tile === 'grass'), 'seed palette has colour -> tile entries');
ok(LP.nearest([{ color: '#ff0000', tile: 'a' }, { color: '#00ff00', tile: 'b' }], [10, 240, 20]).entry.tile === 'b', 'nearest colour match');
// paint / raise / lower
LP.beginStroke('t'); ok(LP.paintCell(0, 0, 'grass', 0) && LP.topTerrain(0, 0).type === 'grass' && top(0, 0) === 0, 'paint on an empty column builds at the base level'); LP.endStroke();
LP.raiseCell(0, 0, null, 0); LP.raiseCell(0, 0, 'dirt', 0); ok(top(0, 0) === 2 && LP.topTerrain(0, 0).type === 'dirt', 'raise adds tiles on top');
LP.paintCell(0, 0, 'stone', 0); ok(top(0, 0) === 2 && LP.topTerrain(0, 0).type === 'stone', 'paint replaces only the top tile');
blocks.set(key(0, 3, 0), { x: 0, y: 3, z: 0, type: 'flower', meta: {} });
LP.lowerCell(0, 0); ok(top(0, 0) === 1 && blocks.get(key(0, 2, 0)) && blocks.get(key(0, 2, 0)).type === 'flower' && !blocks.get(key(0, 3, 0)), 'lower removes the top tile and objects drop with it');
LP.undo(); ok(top(0, 0) === 2 || top(0, 0) === 1, 'undo runs without error');
// brush
ok(LP.brushCells(0, 0, 1, 'square').length === 9 && LP.brushCells(0, 0, 1, 'round').length === 5, 'brush shapes');
ok(LP.brushCells(44, 44, 2, 'square').every(c => Math.abs(c[0]) <= 44 && Math.abs(c[1]) <= 44), 'brush stays inside the map');
// scatter
blocks.clear();
for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) LP.paintCell(x, z, 'grass', 0);
const n = LP.scatter({ x0: 0, z0: 0, x1: 9, z1: 9 }, ['flower', 'tree'], { density: 100, spacing: 0, seed: 3, onlyOn: [] });
ok(n === 100 && blocks.get(key(4, 1, 4)), 'density 100 fills the area (' + n + ')');
const n2 = LP.scatter({ x0: 0, z0: 0, x1: 9, z1: 9 }, ['tree'], { density: 100, spacing: 0, seed: 3, onlyOn: [] }); ok(n2 === 0, 'occupied cells are skipped');
blocks.clear(); for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) LP.paintCell(x, z, 'grass', 0);
const n3 = LP.scatter({ x0: 0, z0: 0, x1: 19, z1: 19 }, ['tree'], { density: 100, spacing: 4, seed: 1, onlyOn: [] }); ok(n3 > 5 && n3 < 60, 'min spacing thins the result (' + n3 + ')');
const a = []; blocks.forEach(b => { if (b.type === 'tree') a.push(b); }); let minD = 99; for (const p of a) for (const q of a) if (p !== q) minD = Math.min(minD, Math.hypot(p.x - q.x, p.z - q.z)); ok(minD >= 4, 'spacing respected (min ' + minD.toFixed(2) + ')');
blocks.clear(); const n4 = LP.scatter({ x0: 0, z0: 0, x1: 5, z1: 5 }, ['tree'], { density: 100, spacing: 0, seed: 1, onlyOn: [] }); ok(n4 === 0, 'nothing scattered on empty ground');
// image -> tiles
blocks.clear();
pix = (w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const left = (i % w) < w / 2; d.set(left ? [74, 222, 128, 255] : [139, 90, 43, 255], i * 4); } return d; };
const pal = { entries: [{ color: '#4ade80', tile: 'grass' }, { color: '#8b5a2b', tile: 'dirt' }] };
const c1 = LP.imageToTiles({}, { w: 4, h: 2, x0: 0, z0: 0, tolerance: 441, palette: pal, baseY: 0 });
ok(c1 === 8 && LP.topTerrain(0, 0).type === 'grass' && LP.topTerrain(3, 1).type === 'dirt', 'image colours become palette tiles');
blocks.clear(); ok(LP.imageToTiles({}, { w: 4, h: 2, x0: 0, z0: 0, tolerance: 5, palette: { entries: [{ color: '#0000ff', tile: 'stone' }] }, baseY: 0 }) === 0, 'tolerance skips unmatched colours');
// image -> height
blocks.clear();
pix = (w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const v = Math.round(255 * (i % w) / (w - 1)); d.set([v, v, v, 255], i * 4); } return d; };
LP.imageToHeight({}, { w: 5, h: 1, x0: 0, z0: 0, minTiles: 1, maxTiles: 5, invert: false, fill: 'same', clear: true, palette: { entries: [{ color: '#808080', tile: 'stone' }] }, baseY: 0 });
const hs = [0, 1, 2, 3, 4].map(x => { let n = 0; for (let y = -4; y < 29; y++) if (blocks.get(key(x, y, 0))) n++; return n; });
ok(hs[0] === 1 && hs[4] === 5 && hs.every((v, i) => i === 0 || v >= hs[i - 1]), 'darker = lower: heights ' + hs.join(','));
blocks.clear(); LP.imageToHeight({}, { w: 5, h: 1, x0: 0, z0: 0, minTiles: 2, maxTiles: 3, invert: true, fill: 'none', clear: true, palette: { entries: [] }, baseY: 0 });
ok(blocks.get(key(0, 2, 0)) && !blocks.get(key(0, 0, 0)) && !blocks.get(key(0, 1, 0)), 'inverted + hollow: dark pixel is the tallest, only the top tile is built');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
