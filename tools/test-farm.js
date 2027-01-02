// node tools/test-farm.js - farming rules (js/farm/model.js) and plants (data/farmplants.json)
const assert = require('assert');
const M = require('../js/farm/model.js');
const data = require('../data/farmplants.json'), items = require('../data/items.json').items;
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok - ' + name); };
const P = Object.fromEntries(data.plants.map((p) => [p.id, M.normalise(p)])), of = (id) => P[id];
const ctx = { day: 0 };
const run = (tool, tile, rec, p) => M.act(tool, tile, rec, p || (rec && rec.plant && P[rec.plant]), ctx);
const sow = (id) => run('seed_bag', M.SOIL, { prev: 'grass' }, P[id]).rec;
// a day with perfect needs
const good = (p, day) => ({ day, season: p.seasons[0], rain: false, temp: (p.temp.min + p.temp.max) / 2, sun: 10 });
const grow = (rec, days, from) => { const p = P[rec.plant]; for (let d = from || 0; d < (from || 0) + days; d++) { rec.watered = d; M.processDay(rec, p, good(p, d), false); } return rec; };

test('every plant: seeds and produce are real items, and it has stages', () => {
  const ids = new Set(items.map((i) => i.id));
  for (const p of Object.values(P)) { assert(ids.has(p.seed), p.seed); p.harvest.gives.forEach((g) => assert(ids.has(g.item), g.item)); assert(p.stages.length >= 2 && p.seasons.length); }
});
test('hoe: grass and dirt become soil, planted soil goes back to empty soil', () => {
  assert.strictEqual(run('hoe', 'grass').op, 'till'); assert.strictEqual(run('hoe', 'dirt').rec.prev, 'dirt');
  assert.strictEqual(run('hoe', 'stone'), null); assert.strictEqual(run('hoe', M.SOIL, { prev: 'grass' }), null);
  const r = run('hoe', M.SOIL, sow('wheat')); assert.strictEqual(r.op, 'untill'); assert(!r.rec.plant);
});
test('seeds only go on empty tilled soil', () => {
  assert.strictEqual(run('seed_bag', 'grass', null, P.wheat), null);
  assert.strictEqual(sow('wheat').plant, 'wheat');
  assert.strictEqual(run('seed_bag', M.SOIL, sow('wheat'), P.tomato), null);
});
test('watering only planted soil, once a day', () => {
  assert.strictEqual(run('watering_can', M.SOIL, { prev: 'grass' }), null);
  const r = run('watering_can', M.SOIL, sow('wheat')); assert.strictEqual(r.rec.watered, 0); assert.strictEqual(run('watering_can', M.WET, r.rec), null);
});
test('a watered plant in season reaches harvest after its growing days', () => {
  for (const p of Object.values(P)) {
    const r = grow(sow(p.id), M.growDays(p) - 1); assert(!r.ripe, p.id);
    grow(r, 1, M.growDays(p)); assert(r.ripe && !r.dead, p.id); assert.strictEqual(r.stage, p.stages.length - 1);
  }
});
test('unmet needs kill after `hardiness` days, and the dead plant only yields to the scythe', () => {
  const p = P.wheat, r = sow('wheat');
  M.processDay(r, p, good(p, 0), false); assert.strictEqual(r.why, 'no water'); assert(!r.dead);
  M.processDay(r, p, good(p, 1), false); assert(r.dead);
  assert(run('hoe', M.SOIL, r).refuse); assert.strictEqual(run('watering_can', M.SOIL, r), null);
  assert.strictEqual(run('scythe', M.SOIL, r).op, 'clear');
  for (const [w, why] of [[{ season: 'winter' }, 'wrong season'], [{ temp: -10 }, 'too cold'], [{ temp: 50 }, 'too hot'], [{ sun: 1 }, 'not enough light']]) {
    const q = sow('wheat'); q.watered = 0; assert.strictEqual(M.problem(q, p, Object.assign(good(p, 0), w), false), why);
  }
});
test('scythe cuts a young plant but not one you pick by hand once ripe', () => {
  assert.strictEqual(run('scythe', M.SOIL, sow('tomato')).op, 'cut');
  const r = grow(sow('tomato'), 20); assert(run('scythe', M.SOIL, r).refuse); assert.strictEqual(run('hand', M.SOIL, r).op, 'harvest');
});
test('wheat: scythe, gives wheat and seeds, removes the plant', () => {
  const r = grow(sow('wheat'), 20); assert(run('hand', M.SOIL, r).refuse);
  const h = run('scythe', M.SOIL, r); assert.deepStrictEqual(h.gives.map((g) => g.item), ['wheat', 'wheat_seeds']); assert(!h.rec.plant);
});
test('tomato: keeps growing for 4 crops, then dries out', () => {
  let r = grow(sow('tomato'), 20), day = 100;
  for (let i = 1; i <= 4; i++) {
    r = run('hand', M.SOIL, r).rec;
    if (i < 4) { assert(!r.ripe && !r.dead); grow(r, 1, day++); assert(!r.ripe); grow(r, 1, day++); assert(r.ripe, 'crop ' + (i + 1)); }
  }
  assert(r.dead);
});
test('midnight: advance processes each day once, rain waters, gaps are capped', () => {
  const state = { day: 0, tiles: { a: sow('wheat') } };
  assert.strictEqual(M.advance(state, 0, of), 0);
  assert.strictEqual(M.advance(state, 3, of), 3); assert.strictEqual(M.advance(state, 3, of), 0);
  assert.strictEqual(M.advance({ day: 0, tiles: {} }, 1000, of), 120);
  let rainy = 0; for (let d = 1; d < 120; d++) if (M.weather(d).rain) rainy++;
  assert(rainy > 10 && rainy < 60, String(rainy));
  const wet = [...Array(200).keys()].find((d) => d > 0 && M.weather(d).rain), s2 = { day: wet - 1, tiles: { a: { prev: 'grass' }, b: { prev: 'grass' } } };
  M.advance(s2, wet, of, (k) => k === 'b'); assert.strictEqual(s2.tiles.a.watered, wet); assert.strictEqual(s2.tiles.b.watered, undefined);
});
test('patterns unlock with the tool level and turn with the player', () => {
  assert.strictEqual(M.unlocked(1).length, 1); assert.strictEqual(M.unlocked(5).length, 5);
  assert.strictEqual(M.pattern(3, 'single').id, 'single'); assert.strictEqual(M.pattern(2, 'around').id, 'line2');
  assert.deepStrictEqual(M.cellsFor('line3', 0, 0, 0), [{ x: 0, z: 1 }, { x: 0, z: 2 }, { x: 0, z: 3 }]);
  assert.deepStrictEqual(M.cellsFor('line2', 0, 0, Math.PI / 2), [{ x: 1, z: 0 }, { x: 2, z: 0 }]);
  assert.strictEqual(M.cellsFor('tee', 0, 0, 0).length, 4);
  const a = M.cellsFor('around', 5, 5, 0); assert.strictEqual(a.length, 8); assert(!a.some((c) => c.x === 5 && c.z === 5));
});
test('vehicles: till never ploughs a crop, harvest takes only ripe plants, water waters', () => {
  assert.strictEqual(M.vehicleAct('till', 'grass', null, null, ctx).op, 'till');
  assert.strictEqual(M.vehicleAct('till', M.SOIL, sow('wheat'), P.wheat, ctx), null);
  assert.strictEqual(M.vehicleAct('harvest', M.SOIL, sow('wheat'), P.wheat, ctx), null);
  for (const id of ['wheat', 'tomato']) assert.strictEqual(M.vehicleAct('harvest', M.SOIL, grow(sow(id), 20), P[id], ctx).op, 'harvest');
  assert.strictEqual(M.vehicleAct('water', M.SOIL, sow('wheat'), P.wheat, ctx).op, 'water');
});
console.log(n + ' farm tests passed');
