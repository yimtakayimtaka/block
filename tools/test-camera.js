// node tools/test-camera.js - camera pictures (project / frame / detection / filters / render) and the net catch circle
const assert = require('assert'); const Cam = require('../js/camera15.js'), Net = require('../js/net15.js');
const view = { x: 0, y: 1.6, z: 0, dx: 0, dy: 0, dz: 1, fov: 60, zoom: 1, colordepth: 'full', nv: 'none' };
assert(Cam.inFrame(view, 1.5, 0, 1.6, 10, 40, 0), 'straight ahead is in frame');
assert(!Cam.inFrame(view, 1.5, 0, 1.6, -10, 40, 0), 'behind is not');
assert(!Cam.inFrame(view, 1.5, 30, 1.6, 5, 40, 0), 'far left/right is not');
assert(!Cam.inFrame(Object.assign({}, view, { fov: 10 }), 1.5, 4, 1.6, 10, 40, 0), 'zoomed in narrows the frame');
const pic = { v: 1, view, night: false, blocks: [[0, 0, 5, 'grass', 0x22aa22], [1, 0, 5, 'grass', 0x22aa22], [0, 1, 5, 'stone', 0x888888]],
  ents: [{ k: 'animal', kind: 'blue_butterfly', x: 0, y: 2, z: 4, w: 0.3, h: 0.3 }, { k: 'animal', kind: 'blue_butterfly', x: 1, y: 2, z: 4, w: 0.3, h: 0.3 }, { k: 'animal', kind: 'red_butterfly', x: 1, y: 2, z: 6, w: 0.3, h: 0.3 }, { k: 'enemy', kind: 'slime', x: 0, y: 0, z: 7 }, { k: 'item', kind: 'coin', x: 0, y: 0, z: 3 }, { k: 'player', kind: 'player2', x: 0, y: 0, z: 3 }] };
const d = Cam.summarize(pic);
assert.strictEqual(d.tiles.grass, 2); assert.strictEqual(d.animals.blue_butterfly, 2); assert.strictEqual(d.enemies.slime, 1); assert.strictEqual(d.items.coin, 1); assert.strictEqual(d.players, 1);
pic.detect = d; assert(Cam.contains(pic, 'blue_butterfly', 2)); assert(!Cam.contains(pic, 'blue_butterfly', 3)); assert(!Cam.contains({ blocks: [], ents: [], detect: null }, 'blue_butterfly', 1), 'no detection = no info');
assert.deepStrictEqual(Cam.filter([200, 10, 10], { night: false, view: { colordepth: 'bw' } }).map(x => x === 255 || x === 140 || x === 20), [true, true, true]);
assert(Cam.PAL16.some(c => c.join() === Cam.filter([250, 80, 80], { night: false, view: { colordepth: '16' } }).join()), '16 colour palette');
const g = Cam.filter([100, 100, 100], { night: true, view: { nv: 'green', colordepth: 'full' } }); assert(g[1] > g[0] && g[1] > g[2], 'green night vision');
assert.deepStrictEqual(Cam.filter([5, 6, 7], { night: false, view: { colordepth: 'full' } }), [5, 6, 7]);
let rects = 0; const ctx = { fillRect() { rects++; }, set fillStyle(v) { } }; Cam.renderPicture(ctx, 480, 320, pic, 1, { x: 0, y: 0 }); assert(rects > 10, 'rendered ' + rects);
const r1 = rects; Cam.renderPicture(ctx, 480, 320, pic, 3, { x: 0, y: 0 }); assert(rects > r1);
assert.strictEqual(Cam.cfgOf({ camera: { memory: 3 } }).memory, 3); assert.strictEqual(Cam.cfgOf({}).colordepth, 'full');
// v2 pictures: named tile list (spinner keeps its captured rotation), summarised and counted by name
const p2 = { v: 2, id: 'x', view, night: false, tiles: [{ n: 'moving_rot', x: 0, y: 0, z: 5, r: [0, 1.2, 0], props: { sizeX: 6, angle: 1.2 } }, { n: 'grass', x: 1, y: 0, z: 5 }, { n: 'grass', x: 2, y: 0, z: 5 }], ents: [{ k: 'animal', kind: 'red_butterfly', x: 0, y: 1, z: 3, yaw: 0.5 }] };
assert.deepStrictEqual(Cam.tilesOf(p2), ['moving_rot', 'grass', 'grass']); const d2 = Cam.summarize(p2); assert.strictEqual(d2.tiles.grass, 2); assert.strictEqual(d2.tiles.moving_rot, 1); assert.strictEqual(d2.animals.red_butterfly, 1);
assert.deepStrictEqual(Cam.tilesOf(pic).slice(0, 2), ['grass', 'grass'], 'v1 still readable');
// net: swipe goes right -> left, circle sits `length` away, only smaller things are caught
const pos = { x: 0, y: 0, z: 0 }, h0 = Net.headAt(pos, 0, 0, 2, 150), h1 = Net.headAt(pos, 0, 1, 2, 150), hm = Net.headAt(pos, 0, 0.5, 2, 150);
assert(h0.x < 0 && h1.x > 0, 'faces +z: right of the user is -x here (start), left is +x (end)'.replace('right of the user is -x here (start), left is +x (end)', 'sweeps across'));
assert(Math.abs(Math.hypot(h0.x, h0.z) - 2) < 1e-9 && Math.abs(hm.z - 2) < 1e-9 && Math.abs(hm.x) < 1e-9, 'head is `length` away; middle is straight ahead');
assert(Net.caught(hm, 1, { x: 0.1, y: 0.8, z: 2 }, 0.3, 0.8), 'butterfly in the net'); assert(!Net.caught(hm, 1, { x: 0.1, y: 0.8, z: 2 }, 1.2, 0.8), 'too big'); assert(!Net.caught(hm, 1, { x: 3, y: 0.8, z: 2 }, 0.3, 0.8), 'too far');
assert.strictEqual(Net.itemFor('blue_butterfly'), 'caught_blue_butterfly'); assert.strictEqual(Net.itemFor('dragon'), 'caught_critter');
console.log('camera + net tests passed');
