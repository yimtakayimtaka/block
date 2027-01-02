// node tools/test-jobs.js - the source-to-target rules and every job in data/jobs.json
const assert = require('assert');
const M = require('../js/jobs/model.js'), D = require('../data/jobs.json');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const job = { capacity: 1, pay: 3, penalty: 2, radius: 2, things: [{ tags: ['a'], pos: [0, 0] }, { tags: ['b'], pos: [10, 0] }], places: [{ tags: ['b'], pos: [0, 10] }, { tags: ['a'], pos: [10, 10] }] };

t('matching tags within the radius score; the wrong place does not', () => {
  const r = M.createRun(job);
  assert.strictEqual(M.press(r, [0, 0]).kind, 'pickup');
  assert.strictEqual(M.press(r, [0, 10]).kind, 'wrong'); assert.strictEqual(r.points, 0); assert.strictEqual(r.cash, -2); assert.strictEqual(r.carried.length, 1);
  assert.strictEqual(M.press(r, [10, 7]).kind, 'none');   // 3 away: outside the radius
  assert.strictEqual(M.press(r, [10, 9]).kind, 'deposit'); assert.strictEqual(r.points, 1); assert.strictEqual(r.cash, 1); assert(!r.over);
  M.press(r, [10, 0]); M.press(r, [0, 10]); assert(r.over && r.won); assert.strictEqual(M.result(r).stars, 2);
});
t('full hands, dropping, and the clock', () => {
  const r = M.createRun({ ...job, time: 5 });
  M.press(r, [0, 0]); assert.strictEqual(M.press(r, [10, 0]).kind, 'full');
  M.drop(r, [4, 4]); assert.deepStrictEqual(r.sources[0].pos, [4, 4]); assert.strictEqual(M.press(r, [4, 4]).kind, 'pickup');
  M.tick(r, 6); assert(r.over && !r.won); assert.strictEqual(M.press(r, [10, 10]).kind, 'none');
});

// a robot that plays each job through the same calls the game makes
function play(j) {
  const r = M.createRun(j, () => 0.3);
  const goto = (p) => p.slice();
  for (let guard = 0; !r.over && guard < 500; guard++) {
    M.tick(r, 0.5);
    const want = (s) => r.targets.find((p) => !p.station && M.isHere(r, p) && p.got < p.need && M.matches(s.tags, p.tags));
    const held = r.carried.map((id) => M.byId(r, id)).find((s) => want(s));
    if (held) {
      if (held.ride) { M.letOut(r, goto(want(held).pos)); continue; }
      if (!held.passed) { M.passStations(r, goto(r.targets.find((p) => p.station === held.via).pos)); continue; }
      M.press(r, goto(want(held).pos)); continue;
    }
    const tool = r.carried.map((id) => M.byId(r, id)).find((s) => s.reusable);
    if (tool) M.drop(r, goto(tool.pos));
    const s = r.sources.find((q) => q.state === 'waiting' && M.isHere(r, q) && q.required !== false && want(q));
    if (!s) continue;
    if (s.ride) M.board(r, goto(s.pos)); else { const a = M.press(r, goto(s.pos)); assert(a.kind === 'pickup' || a.kind === 'deposit', j.id + ' ' + a.kind + ' ' + s.name); }
  }
  return r;
}
for (const j of D.jobs) t(j.id + ' can be finished with no mistakes', () => {
  const r = play(j), res = M.result(r);
  assert(r.won, j.id + ' ' + res.done + '/' + res.total); assert.strictEqual(res.wrong, 0); assert.strictEqual(res.stars, 3); assert(res.cash > 0);
});
console.log(n + ' passed');
