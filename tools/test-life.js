// node tools/test-life.js — life cycle and pet rules (update 41).
const assert = require('assert');
const L = require('../js/life/lifecycle.js'), P = require('../js/life/pets.js'), data = require('../data/lifecycles.json');
let n = 0; const test = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL ' + name); throw e; } };
const H = 3600, D = 86400;
const stage = (id, o) => Object.assign({ id, name: id, duration: { n: 2, unit: 'days' }, every: { n: 1, unit: 'days' }, food: 'apple', amount: 2, water: 0, temp: null, pass: 50, next: [] }, o);
const cyc = { id: 'c', start: 'a', stages: [stage('a', { next: [{ to: 'b', need: 70 }, { to: 'c', need: 80 }, { to: 'd', need: 90 }] }), stage('b'), stage('c'), stage('d', { duration: null })] };

test('units', () => { assert.strictEqual(L.secondsOf({ n: 2, unit: 'months' }), 60 * D); assert.strictEqual(L.secondsOf({ n: 1, unit: 'years' }), 120 * D); });
test('the example: 80 rating reaches B and C only, C twice as likely', () => {
  const c = L.chances(cyc.stages[0].next, 80); assert.deepStrictEqual(c.map(x => x.to), ['b', 'c']); assert(Math.abs(c[1].p - 2 / 3) < 1e-9);
});
function feedRun(perDay, rng) {
  const st = L.newState(cyc, 'a', 0), s = cyc.stages[0];
  for (let day = 0; day < 2; day++) { L.feed(st, s, 'apple', perDay[day]); L.advance(st, cyc, (day + 1) * D, { rng }); }
  return st;
}
test('rating is how well each meal was met', () => { assert.strictEqual(feedRun([2, 1], () => 0).history[0].rating, 75); });
test('75 moves to the only branch it reaches', () => { assert.strictEqual(feedRun([2, 1], () => 0.99).stage, 'b'); });
test('full care can reach the top branch', () => { assert.strictEqual(feedRun([2, 2], () => 0.99).stage, 'd'); });
test('below every requirement the stage starts again', () => { const st = feedRun([0, 0]); assert.strictEqual(st.stage, 'a'); assert.strictEqual(st.history[0].rating, 0); });
test('wrong food and overfeeding are refused', () => { const st = L.newState(cyc, 'a', 0); assert.strictEqual(L.feed(st, cyc.stages[0], 'bread', 1), 0); assert.strictEqual(L.feed(st, cyc.stages[0], 'apple', 9), 2); });
test('last stage with a duration dies, without one lives forever', () => {
  const a = L.newState(cyc, 'b', 0); L.advance(a, cyc, 3 * D, {}); assert(a.dead);
  const b = L.newState(cyc, 'd', 0); L.advance(b, cyc, 500 * D, {}); assert(!b.dead); assert(b.scores.length <= 40);
});
test('a clock set backwards does no harm', () => { const st = L.newState(cyc, 'a', 10 * D); L.advance(st, cyc, D, {}); assert.strictEqual(st.win, 0); assert.strictEqual(st.start, D); });
test('plants: temperature and water both count', () => {
  const s = stage('p', { food: '', amount: 0, water: 2, temp: { min: 10, max: 20 }, duration: { n: 1, unit: 'days' }, next: [{ to: 'q', need: 0 }], pass: 0 }), c = { id: 'p', start: 'p', stages: [s, stage('q', { duration: null })] };
  const st = L.newState(c, 'p', 0); L.water(st, s, 1); let t = 15;
  L.advance(st, c, 12 * H, { temp: () => t }); t = 30; L.advance(st, c, D, { temp: () => t });
  assert.strictEqual(st.history[0].rating, 50);
});
test('a cub starts at its own stage', () => { assert.strictEqual(L.findStart(data.cycles, 'baby_bear').stage.id, 'cub'); assert.strictEqual(L.findStart(data.cycles, 'bear').stage.id, 'grown'); assert.strictEqual(L.findStart(data.cycles, 'bear').cycle.id, 'bear'); });
test('the sample data has no broken branches', () => { for (const c of data.cycles) { assert(L.stageOf(c, c.start)); for (const s of c.stages) for (const b of s.next) assert(L.stageOf(c, b.to), c.id + ' ' + b.to); } });
test('tastes are decided after a few gifts, then grow one way', () => {
  const pet = {}; let t = 0, r;
  const rng = () => 0.1;   // decides after 2, likes
  assert.strictEqual(P.gift(pet, 'x', t, rng).result, 'unsure');
  assert.strictEqual(P.gift(pet, 'x', t + 1, rng).result, 'wait');
  r = P.gift(pet, 'x', t += 700, rng); assert.strictEqual(r.result, 'newlike');
  r = P.gift(pet, 'x', t += 700, rng); assert.strictEqual(r.score, 20);
  for (let i = 0; i < 20; i++) r = P.gift(pet, 'x', t += 700, rng); assert.strictEqual(r.score, 100);
  const bad = {}; P.gift(bad, 'y', 0, () => 0.9); for (let i = 1; i < 6; i++) r = P.gift(bad, 'y', i * 700, () => 0.9); assert(r.score < -10);
});
console.log('test-life: ' + n + ' passed');
