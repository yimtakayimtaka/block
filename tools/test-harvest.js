// node tools/test-harvest.js
const assert = require('assert'), H = require('../js/harvest.js');
const world = new Map(), k = (x, y, z) => x + ',' + y + ',' + z, set = (x, y, z, t) => world.set(k(x, y, z), t), typeAt = (x, y, z) => world.get(k(x, y, z)) || '';
function tree(x, z) { for (let y = 1; y <= 3; y++) set(x, y, z, 'wood'); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) set(x + a, 4, z + b, 'leaves'); }
tree(0, 0); tree(10, 0);
let r; for (let i = 1; i <= 3; i++) { r = H.hit('l', 'axe', 0, 1, 0, typeAt); assert(!r.done); assert.strictEqual(r.hits, i); }
r = H.hit('l', 'axe', 1, 4, 1, typeAt); assert(r.done); assert.strictEqual(r.cells.length, 12);
assert.strictEqual(H.hit('l', 'pickaxe', 10, 1, 0, typeAt), null, 'pickaxe does nothing to a tree');
for (let x = 20; x < 26; x++) for (let y = 1; y < 4; y++) set(x, y, 0, 'wood');
assert.strictEqual(H.hit('l', 'axe', 22, 1, 0, typeAt), null, 'a wooden wall is not a tree');
const rock = { name: 'Boulder', blocks: [0, 1, 2, 3, 4, 5].map(i => ({ dx: i % 3, dy: 0, dz: Math.floor(i / 3), type: 'stone' })) };
assert.strictEqual(H.tagOf(rock), 'rock'); assert.strictEqual(H.tagOf(Object.assign({ tag: 'none' }, rock)), '');
for (let i = 0; i < 6; i++) set(30 + i % 3, 1, Math.floor(i / 3), 'stone');
H.addObject('l', rock, { x: 30, y: 1, z: 0 });
assert(!H.hit('l', 'pickaxe', 30, 1, 0, typeAt).done); H.hit('l', 'pickaxe', 30, 1, 0, typeAt);
const snap = H.snapshot('l'); H.restore('other', snap); assert.strictEqual(H.list('other').length, H.list('l').length);
r = H.hit('l', 'pickaxe', 31, 1, 1, typeAt); assert(r.done); assert.strictEqual(H.loot(r.cells, c => c).reduce((n, p) => n + p.qty, 0), 6);
// the effects side, with a fake game
const drops = [], gone = [], env = { scene: () => ({ add() { }, remove() { } }), colour: () => 0, removeBlock: (x, y, z) => { gone.push(k(x, y, z)); world.delete(k(x, y, z)); }, drop: (i, x, y, z, q) => drops.push([i, q]), ground: () => 0, say() { }, sound() { } };
for (let i = 0; i < 4; i++) assert(H.strike(env, 'l', { pos: { x: 8, z: 0 } }, 'axe', { x: 10, y: 1, z: 0, type: 'wood' }, typeAt));
assert.strictEqual(gone.length, 12); for (let i = 0; i < 30; i++) H.tick(env, 0.05);
assert.strictEqual(drops.filter(d => d[0] === 'wood').reduce((n, d) => n + d[1], 0), 3); assert.strictEqual(drops.filter(d => d[0] === 'fiber').reduce((n, d) => n + d[1], 0), 9);
console.log('harvest ALL PASSED');
