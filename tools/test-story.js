'use strict';
const assert = require('assert');
const P = require('../js/story/patterns.js'), F = require('../js/story/path.js'), E = require('../js/story/effects.js'), B = require('../js/story/battle_logic.js');
let n = 0; const t = (name, fn) => { fn(); n++; };
E.setDefs(require('../data/statuses.json').statuses);
const key = (c) => c.x + ',' + c.z;
t('patterns turn with the facing', () => {
  assert.deepStrictEqual(P.cells('line3', 0, 0, 0, 1).map(key), ['0,0', '0,1', '0,2']);
  assert.deepStrictEqual(P.cells('line3', 0, 0, 1, 0).map(key), ['0,0', '1,0', '2,0']);
  assert.strictEqual(P.cells('square1', 5, 5).length, 9);
  assert.deepStrictEqual(P.cells('0,0 0,3', 0, 0, 0, -1).map(key), ['0,0', '0,-3']);
  assert.strictEqual(P.forLevel(P.TOOLS.watering_can, 2), 'line3'); assert.strictEqual(P.forLevel(P.TOOLS.watering_can, 9), 'square1');
});
// a flat floor with a water channel at x=2, a 1-high step at x=4, and a climbable 3-high wall at x=6
const world = (x, y, z) => {
  if (z < -1 || z > 1 || x < 0 || x > 8) return null;
  if (y === 0) return x === 2 ? { liquid: true } : { solid: true };
  if (y === 1 && (x === 4 || x === 5)) return { solid: true };
  if (x === 6 && y >= 1 && y <= 3) return { solid: true, climbable: true };
  return null;
};
t('paths depend on what you can do', () => {
  const from = { x: 0, y: 1, z: 0 };
  assert.strictEqual(F.find(world, from, { x: 3, z: 0 }, { caps: {} }), null);
  const swim = F.find(world, from, { x: 3, z: 0 }, { caps: { swim: true } }); assert(swim && swim.some(s => s.how === 'swim'));
  assert.strictEqual(F.find(world, from, { x: 4, z: 0 }, { caps: { swim: true, jump: 0 } }), null);
  assert(F.find(world, from, { x: 4, z: 0 }, { caps: { swim: true } }).some(s => s.how === 'jump'));
  assert.strictEqual(F.find(world, from, { x: 6, z: 0 }, { caps: { swim: true } }), null);
  assert(F.find(world, from, { x: 6, z: 0 }, { caps: { swim: true, climb: true } }).some(s => s.how === 'climb'));
});
t('move range and walking it', () => {
  const r = F.reachable(world, { x: 0, y: 1, z: 0 }, 2, { caps: {} }); assert(r.every(c => c.cost <= 2) && r.some(c => c.x === 1) && !r.some(c => c.x === 2));
  const path = F.find(world, { x: 0, y: 1, z: 0 }, { x: 1, z: 0 }, {}); assert.strictEqual(F.along(path, 0.5).x, 0.5); assert(F.along(path, 9).done);
});
const unit = (o) => Object.assign({ hp: 100, maxHp: 100, mp: 20, maxMp: 20, statuses: [], notes: [], damage(v) { this.hp -= v; return v; }, heal(v) { this.hp = Math.min(this.maxHp, this.hp + v); }, note(s) { this.notes.push(s); } }, o);
t('statuses run each turn and wear off', () => {
  const u = unit(); E.add(u, 'poison'); assert.strictEqual(u.hp, 100);
  for (let i = 0; i < 4; i++) E.turnAll(u); assert.strictEqual(u.hp, 76); assert.strictEqual(u.statuses.length, 0);
  E.add(u, 'curse'); for (let i = 0; i < 10; i++) E.turnAll(u); assert(E.has(u, 'curse') && u.hp < 0);
  E.run('remstatus poison,curse,sleep', u); assert(!u.statuses.length);
});
t('modifiers last as long as the status', () => {
  const u = unit(); E.add(u, 'weaken'); E.add(u, 'haste'); assert.strictEqual(E.stat(u.statuses, 'str', 20), 10); assert.strictEqual(E.stat(u.statuses, 'spd', 10), 15);
  E.remove(u, 'weaken'); assert.strictEqual(E.stat(u.statuses, 'str', 20), 20);
});
t('effect code', () => {
  const u = unit({ hp: 50 }); E.run('hp - 10\nhp +5; mp -5\nif 1 = 1 then addstatus sleep\nif 1 = 2 then hp -40', u); assert.strictEqual(u.hp, 45); assert.strictEqual(u.mp, 15); assert(E.skips(u.statuses));
  assert.deepStrictEqual(E.lint('hp -10\nmodstr -50%\nremstatus a,b\nif 2 > 1 then say "x"'), []); assert.strictEqual(E.lint('modstr lots\nhp -').length, 2);
  for (const s of E.all()) assert.deepStrictEqual(E.lint(s.code), [], s.id);
});
t('wait meters build a queue by speed', () => {
  const b = B.create([{ id: 'slow', side: 'hero', hp: 10, spd: 4 }, { id: 'fast', side: 'foe', hp: 10, spd: 12 }]);
  let first = null; for (let i = 0; i < 100 && !first; i++) { B.fill(b, 0.1); first = B.next(b); }
  assert.strictEqual(first.id, 'fast'); B.done(b, first); assert.strictEqual(first.meter, 0);
  b.units[1].hp = 0; assert.strictEqual(B.outcome(b), 'win');
  assert.strictEqual(B.damage({}, { def: 5, statuses: [], defending: true }, 25, () => 0.5).amount, 10);
});
console.log('story: ' + n + ' passed');
