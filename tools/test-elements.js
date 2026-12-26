// node tools/test-elements.js — pure logic of update 40: fire / water, ballistics, turrets, code regions.
const assert = require('assert');
const El = require('../js/powers/elements.js'), Bal = require('../js/powers/ballistics.js'), Tur = require('../js/powers/turret.js'), Reg = require('../js/powers/coderegions.js');
let n = 0; const test = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL ' + name); throw e; } };

function makeWorld(water) {
  const m = new Map(), k = (x, y, z) => x + ',' + y + ',' + z;
  const info = (t) => ({ dry_wood: { burnable: true, burn: { time: 3, into: 'ash' } }, thorns: { burnable: true, burn: { time: 2, into: '' } } }[t] || {});
  const w = El.create({ get: (x, y, z) => m.get(k(Math.round(x), Math.round(y), Math.round(z))), remove: (b) => m.delete(k(b.x, b.y, b.z)), place: (x, y, z, type) => m.set(k(x, y, z), { x, y, z, type }), info, liquid: water || (() => false) });
  const put = (x, type, meta) => { const b = { x, y: 1, z: 0, type, meta }; m.set(k(x, 1, 0), b); return b; };
  return { w, put, get: (x) => m.get(k(x, 1, 0)), run: (s) => { for (let t = 0; t < s; t += 0.05) w.tick(0.05); } };
}
test('fire spreads to flammable neighbours only, then leaves ash', () => {
  const t = makeWorld(); t.put(0, 'dry_wood'); t.put(1, 'dry_wood'); t.put(-1, 'stone');
  assert(t.w.igniteAt(0, 1, 0)); t.run(1.5); assert(t.get(1).burn); assert(!t.get(-1).burn); t.run(8); assert.strictEqual(t.get(0).type, 'ash');
});
test('burnt thorns are gone', () => { const t = makeWorld(); t.put(0, 'thorns'); t.w.igniteAt(0, 1, 0); t.run(3); assert(!t.get(0)); });
test('water puts out fire and keeps the tile wet for a while', () => {
  const t = makeWorld(); const b = t.put(0, 'dry_wood'); t.w.ignite(b); t.w.splash(0, 1, 0, 1); assert(!b.burn); assert(!t.w.ignite(b)); t.run(El.CFG.wetTime + 0.5); assert(t.w.ignite(b));
});
test('per-block setting overrides the tile', () => {
  const t = makeWorld(); assert(!t.w.ignite(t.put(0, 'dry_wood', { props: { burnable: false } }))); assert(t.w.ignite(t.put(1, 'stone', { props: { burnable: true } })));
});
test('preview path stops on the first solid cell', () => {
  const r = Bal.path({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 10 }, 0, (x, y, z) => z === 5); assert(r.hit && r.hit.z >= 4.5 && r.hit.z < 5);
});
test('ball reflects off a flat face', () => {
  const wall = { x: 0, y: 1, z: 3 }, at = (x, y, z) => (x === 0 && y === 1 && z === 3 ? wall : null);
  let p = { x: 0, y: 1, z: 0 }, v = { x: 0, y: 0, z: 10 }, hit = false;
  for (let i = 0; i < 30; i++) { const s = Bal.stepBall(p, v, 1 / 60, at, 0.14); p = s.pos; v = s.vel; hit = hit || !!s.hit; }
  assert(hit && v.z < 0);
});
test('ball leaves a turned block at an angle', () => {
  const v = Bal.reflect({ x: 0, y: 0, z: 10 }, Bal.boxBounce({ x: 0, y: 0, z: -0.6 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 0, rotationDeg: 30 }, 0.14), 1);
  assert(Math.abs(v.x) > 1 && v.z < 10);
});
test('turret range, arc, strengths and defence', () => {
  const c = Object.assign({}, Tur.DEFAULTS, { radius: 5, angleFrom: 90, angleTo: 180, strong: ['cow'], weak: ['chicken'] }), at = (x, z) => ({ pos: { x, y: 0, z } }), block = { x: 0, y: 0, z: 0 };
  assert(Tur.pick(block, c, [at(2, -2)], 0)); assert(!Tur.pick(block, c, [at(-2, 2)], 0)); assert(!Tur.pick(block, c, [at(9, -1)], 0));
  assert.strictEqual(Tur.multiplier(c, 'cow'), 2); assert.strictEqual(Tur.multiplier(c, 'chicken'), 0.5); assert.strictEqual(Tur.damageTaken(10, 4), 6); assert.strictEqual(Tur.damageTaken(2, 4), 1);
});
test('flip-flop region runs once on the way in and once on the way out', () => {
  const r = Object.assign({}, Reg.DEFAULTS, { cooldown: 0, enter: 'in', exit: 'out' }), st = {};
  assert.deepStrictEqual([false, true, true, false, false].map(i => Reg.step(r, st, i, 0.1)), ['', 'in', '', 'out', '']);
});
test('continuous region repeats at its cooldown', () => {
  const r = Object.assign({}, Reg.DEFAULTS, { style: 'continuous', cooldown: 2, enter: 'hurt 5' }), st = {}; let runs = 0;
  for (let t = 0; t < 5; t += 0.1) if (Reg.step(r, st, true, 0.1)) runs++;
  assert.strictEqual(runs, 3);
});
console.log('test-elements: ' + n + ' passed');
