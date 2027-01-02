// node tools/test-washing.js - the washing up rules
const assert = require('assert');
const M = require('../js/washing/model.js'), D = require('../data/washing.json');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const V = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const rest = { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } };
const at = (stick, x, y) => ({ ...rest, [stick]: { x, y } });
const circle = (sign, i) => ({ x: Math.cos(-Math.PI / 2 + sign * i / 24 * Math.PI * 2), y: Math.sin(-Math.PI / 2 + sign * i / 24 * Math.PI * 2) });
const shift = (ids) => { const w = M.makeShift(D, { counts: Object.fromEntries(ids) }, () => 0.99); return w; };
const flick = (w, stick, dir) => { const r = M.washStep(w, 0.05, at(stick, ...V[dir])); M.washStep(w, 0.05, rest); return r; };

t('knife: up down up down on the right stick, one stain each', () => {
  const w = shift([['knife', 1]]); M.pickUp(w);
  assert.deepStrictEqual(['up', 'down', 'up', 'down'].map((d) => flick(w, 'R', d).done.length), [1, 1, 1, 1]);
  assert(M.isClean(w.hands)); assert.strictEqual(w.mistakes, 0);
});
t('flicking straight from up to down also counts', () => {
  const w = shift([['knife', 1]]); M.pickUp(w);
  for (const y of [-1, 1, -1, 1]) M.washStep(w, 0.05, at('R', 0, y));
  assert(M.isClean(w.hands));
});
t('small plate: one clockwise spin of the left stick; the wrong way does nothing', () => {
  const w = shift([['small_plate', 1]]); M.pickUp(w);
  for (let i = 0; i <= 24; i++) M.washStep(w, 0.02, { ...rest, L: circle(-1, i) });
  assert(!M.isClean(w.hands)); assert(w.mistakes >= 1);
  M.washStep(w, 0.02, rest);
  for (let i = 0; i <= 24; i++) M.washStep(w, 0.02, { ...rest, L: circle(1, i) });
  assert(M.isClean(w.hands));
});
t('platter: left clockwise and right anticlockwise, together or one after the other', () => {
  const both = shift([['platter', 1]]); M.pickUp(both);
  for (let i = 0; i <= 24; i++) M.washStep(both, 0.02, { L: circle(1, i), R: circle(-1, i) });
  assert(M.isClean(both.hands)); assert.strictEqual(both.mistakes, 0);
  const turns = shift([['platter', 1]]); M.pickUp(turns);
  for (let i = 0; i <= 24; i++) M.washStep(turns, 0.02, { ...rest, R: circle(-1, i) });
  M.washStep(turns, 0.02, rest); assert(!M.isClean(turns.hands));
  for (let i = 0; i <= 24; i++) M.washStep(turns, 0.02, { ...rest, L: circle(1, i) });
  assert(M.isClean(turns.hands));
});
t('hands must be empty to pick up, and dirty things can still be put away', () => {
  const w = shift([['fork', 2]]);
  assert(M.pickUp(w)); assert(!M.pickUp(w)); flick(w, 'R', 'left');
  assert(M.putAway(w)); assert(!M.putAway(w)); assert.strictEqual(w.racked[0].done, 1); assert(!w.racked[0].clean); assert(!w.finished);
  M.pickUp(w); M.putAway(w); assert(w.finished); assert(M.score(w).score < 20);
});
t('clean and quick scores three stars; slow or dirty scores less', () => {
  const run = (time) => { const w = shift([['knife', 2]]); while (M.pickUp(w)) { for (const d of ['up', 'down', 'up', 'down']) flick(w, 'R', d); if (!w.pile.length) w.time = time; M.putAway(w); } return M.score(w); };
  const quick = run(3), slow = run(60); assert.strictEqual(quick.stars, 3); assert.strictEqual(quick.score, 100); assert(slow.score === 60 && slow.stars < 3);
});
t('every item has a pattern and every shift uses real items', () => {
  for (const i of D.items) assert(M.actionsOf(M.parsePattern(i.pattern)).length > 0, i.id);
  for (const s of D.shifts) for (const id of Object.keys(s.counts)) assert(D.items.some((i) => i.id === id), id);
});
console.log(n + ' passed');
