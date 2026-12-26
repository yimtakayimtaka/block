// node tools/test-animalfood.js
const assert = require('assert'), F = require('../js/animalfood.js');
function world(kind, held) {
  const p = { hp: 100, pos: { x: 4, z: 0 } }, a = { kind, hp: 40, maxHp: 50, speed: 2, pos: { x: 0, z: 0 } };
  const w = { p, a, held, count: 2, hurt: 0 };
  w.env = { def: () => null, players: () => [p], held: () => (w.count > 0 ? w.held : ''), take: () => { w.count--; return true; }, move: (an, dx, dz, s, dt) => { an.pos.x += dx * s * dt; an.pos.z += dz * s * dt; }, face() { }, idle() { }, hurt: (q, n) => { w.hurt += n; }, say() { } };
  w.run = (sec) => { let r = false; for (let i = 0; i < sec * 20; i++) r = F.step(a, 0.05, w.env); return r; };
  return w;
}
let w = world('cow', 'apple'); assert(w.run(4)); assert.strictEqual(w.count, 1); assert(Math.abs(w.a.pos.x - 4) < 1.3);
w.run(6); assert.strictEqual(w.count, 0); assert(!w.run(1), 'nothing left to follow');
w = world('cow', 'apple'); w.run(0.5); w.p.pos.x = 30; assert(!w.run(0.1), 'gives up when too far');
w = world('sheep', 'chilli'); w.run(8); assert(w.a.pos.x < -3, 'ran away'); assert(!w.a.food);
w = world('cow', 'burnt_cake'); w.run(5); assert(w.hurt > 0);
w = world('chicken', 'chilli'); assert(!w.run(0.2)); assert.strictEqual(F.speedFactor(w.a), 0.45); w.a.hp = 30; w.run(0.05); assert.strictEqual(w.a.hp, 20);
assert.deepStrictEqual(F.tastes({ likes: [], dislikes: [] }, 'cow').likes, []);
assert(F.treats([{ kind: 'cow' }]).includes('apple'));
console.log('animal food ALL PASSED');
