// node tools/test-cooking.js - the kitchen rules
const assert = require('assert');
const M = require('../js/cooking/model.js'), D = require('../data/cooking.json');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const I = D.ingredients;
const slices = (item, size) => { const f = M.makeFood(I[item]); const half = I[item].w / 2; for (let x = -half + size; x < half - 1; x += size) { const spread = f.pieces.reduce((a, p) => Math.max(a, Math.abs(p.dx)), 0); M.cut(f, x + f.pieces.find((p) => p.poly.some((q) => q[0] > x))?.dx, 0, Math.PI / 2); } return f; };

t('a cut makes two pieces and keeps the food', () => {
  const f = M.makeFood(I.tomato), before = M.area(f.pieces[0].poly);
  assert.strictEqual(M.cut(f, 0, 0, Math.PI / 2), 1); assert.strictEqual(f.pieces.length, 2);
  assert(Math.abs(f.pieces.reduce((a, p) => a + M.area(p.poly), 0) - before) < 1);
});
t('a knife that does not reach across does not cut', () => {
  const f = M.makeFood(I.carrot);
  assert.strictEqual(M.cut(f, 0, 0, 0, 60), 0);            // blade along a long carrot, far too short
  assert.strictEqual(M.cut(f, 0, 200, 0), 0);              // misses
});
t('slices of the asked thickness score higher than rough ones', () => {
  const good = M.scoreCut(slices('cucumber', 6), 'slice', 6), rough = M.scoreCut(slices('cucumber', 30), 'slice', 6);
  assert(good.score > 85, good.score); assert(rough.score < 30, rough.score); assert.strictEqual(M.scoreCut(M.makeFood(I.cucumber), 'slice', 6).score, 0);
});
t('dicing needs cuts both ways', () => {
  const strips = slices('tomato', 15), only = M.scoreCut(strips, 'dice', 15).score;
  for (let y = -23; y < 38; y += 15) M.cut(strips, 0, y, 0, 400);
  const both = M.scoreCut(strips, 'dice', 15).score; assert(both > only + 30, `${only} -> ${both}`);
});
t('tilting further pours faster, and lumps fall several at a time', () => {
  const amount = (tilt) => { const p = M.makePour(I.milk, 200); p.tilt = tilt; for (let i = 0; i < 60; i++) M.pourStep(p, 1 / 60, 0); return p.poured; };
  assert.strictEqual(amount(0.2), 0); assert(amount(0.9) > amount(0.6) * 1.5);
  const s = M.makePour(I.strawberry, 8); s.tilt = 0.9; const drops = []; for (let i = 0; i < 300 && s.stock > 0; i++) { const d = M.pourStep(s, 1 / 60, 0, () => 0.5); if (d) drops.push(d); }
  assert(drops.some((d) => d > 1), String(drops));
  const p = M.makePour(I.milk, 100); p.poured = 102; assert.strictEqual(M.scorePour(p), 100); p.poured = 160; assert(M.scorePour(p) < 20);
});
t('stick circles are counted in the right direction only', () => {
  const m = M.makeMix([{ stick: 'L', dir: 'cw', turns: 1 }, { stick: 'R', dir: 'ccw', turns: 2 }]);
  const spin = (key, sign, turns) => { let done = false; for (let i = 0; i <= turns * 32; i++) { const a = sign * i / 32 * Math.PI * 2; done = M.mixStep(m, { [key]: { x: Math.cos(a), y: Math.sin(a) } }); } M.mixStep(m, {}); return done; };
  spin('L', -1, 1); assert.strictEqual(m.index, 0); spin('L', 1, 1); assert.strictEqual(m.index, 1); assert(spin('R', -1, 2)); assert(M.scoreMix(m) > 60);
});
t('mixture colour is the blend of what went in', () => assert.strictEqual(M.mixColour([{ colour: '#ff0000', weight: 1 }, { colour: '#0000ff', weight: 1 }]), '#800080'));
const items = () => Array.from({ length: 12 }, () => ({ cook: 10 }));
let seed = 1; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
t('more gas cooks faster; an off-centre pan heats less', () => {
  const run = (gas, x) => { const p = M.makePan(items(), null, rand); p.gas = gas; p.x = x; for (let i = 0; i < 300; i++) M.panStep(p, 1 / 30, {}); return p.bits.reduce((a, b) => a + b.done[0] + b.done[1], 0); };
  assert(run(5, 0) > run(2, 0) * 2); assert(run(5, 1.2) < run(5, 0) * 0.6);
});
t('flip turns food over, a fast wiggle shakes it', () => {
  const p = M.makePan(items(), null, rand); M.flip(p); assert(p.bits.filter((b) => b.side === 1).length >= 6);
  for (let i = 0; i < 24; i++) M.panStep(p, 1 / 30, { mx: Math.floor(i / 3) % 2 ? 1 : -1 }); assert(p.shakes >= 1);
});
t('tilting over the plate serves; tilting hard elsewhere drops', () => {
  const p = M.makePan(items(), null, rand); p.x = M.PLATE_X; for (let i = 0; i < 200; i++) M.panStep(p, 1 / 30, { tx: 1 }); assert(p.bits.every((b) => b.plated));
  const q = M.makePan(items(), null, rand); for (let i = 0; i < 200; i++) M.panStep(q, 1 / 30, { tx: 1 }); assert(q.bits.every((b) => b.floor)); assert.strictEqual(M.scorePan(q, {}).score, 0);
});
t('the oven: preheating, shelf and time all count', () => {
  const step = { type: 'oven', temp: 180, minutes: 30, shelf: 'middle', preheat: true };
  const bake = (shelf, secs, pre) => { const o = M.makeAppliance('oven'); o.on = true; o.set = 180; if (pre) o.temp = 180; o.shelf = shelf; o.inside = { done: 0, time: 0, heatSum: 0, temp: 180, minutes: 30, shelf, preheated: pre }; for (let i = 0; i < secs * 10; i++) M.applianceStep(o, 0.1); return M.scoreAppliance(o, step); };
  assert(bake('middle', 30, true) >= 95); assert(bake('middle', 15, true) < 20); assert(bake('middle', 55, true) < 20); assert(bake('top', 30, true) < bake('middle', 30, true)); assert(bake('middle', 33, false) < 90);
});
t('any power in the microwave range does well for the stated time', () => {
  for (const power of [60, 70, 80]) { const m = M.makeAppliance('microwave'); m.on = true; m.set = power; m.timer = 4; m.inside = { done: 0, time: 0, heatSum: 0, minutes: 4 }; for (let i = 0; i < 50; i++) M.applianceStep(m, 0.1); assert(M.scoreAppliance(m, { type: 'microwave', power: [60, 80] }) >= 95, String(power)); }
});
t('blending has a sweet spot', () => { const b = M.makeBlender(); while (M.consistency(b.level) !== 'smooth') M.blendStep(b, 0.1, 1); assert.strictEqual(M.scoreBlend(b, [70, 88]), 100); for (let i = 0; i < 200; i++) M.blendStep(b, 0.1, 1); assert(M.scoreBlend(b, [70, 88]) < 70); });
t('sauce following the pattern beats a blob', () => {
  const on = M.patternPoints('spiral').map((p) => ({ x: p[0], y: p[1] }));
  assert(M.scoreSauce(on, 'spiral').score > 95); assert(M.scoreSauce([{ x: 0.9, y: 0.9 }], 'spiral').score < 10);
});
t('every recipe is complete and can be finished step by step', () => {
  for (const r of D.recipes) {
    const k = M.makeRecipe(r); let guard = 0;
    while (!M.finished(k)) { const open = M.openSteps(k); assert(open.length, r.id + ' is stuck'); for (const s of open) { if (s.item || s.sauce) assert(I[s.item || s.sauce], r.id + ' ' + s.id); M.complete(k, s.id, 90); } assert(guard++ < 50); }
    assert.strictEqual(M.total(k).stars, 3);
  }
  const cake = M.makeRecipe(D.recipes.find((r) => r.id === 'cake')); for (const id of ['flour', 'sugar', 'cocoa', 'egg', 'milk', 'mix']) M.complete(cake, id, 1);
  assert.deepStrictEqual(M.openSteps(cake).map((s) => s.id).sort(), ['bake', 'strawberry']);   // decorate while it bakes
});
console.log(n + ' passed');
