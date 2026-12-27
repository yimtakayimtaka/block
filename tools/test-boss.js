// node tools/test-boss.js - move order, stages, damage windows and end conditions (js/boss/model.js)
const assert = require('assert'), fs = require('fs'), path = require('path');
const M = require('../js/boss/model.js');
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const boss = (extra) => M.normBoss(Object.assign({ patterns: [{ id: 'a', steps: [{ type: 'charge', distance: 6, speed: 12, warn: 1, recover: 0 }, { type: 'tired', duration: 2, recover: 0 }] }], stages: [{ patterns: ['a'] }] }, extra));
const run = (br, seconds, hp) => { const ev = []; for (let t = 0; t < seconds; t += 0.05) ev.push(...br.tick(0.05, typeof hp === 'function' ? hp() : hp === undefined ? 100 : hp)); return ev; };
const phases = (ev) => ev.filter(e => e.e === 'phase' && e.phase !== 'done').map(e => e.move.type + ':' + e.phase);

test('moves go warn, attack, next, and the pattern repeats', () => {
  const br = new M.Brain(boss()), p = phases(run(br, 8));
  assert.deepStrictEqual(p.slice(0, 5), ['charge:warn', 'charge:act', 'tired:act', 'charge:warn', 'charge:act']);
});
test('only the states that allow it can be hurt', () => {
  const br = new M.Brain(boss()); const seen = new Set();
  for (let i = 0; i < 80; i++) { br.tick(0.05, 100); if (br.move) seen.add(br.move.type + ':' + br.phase + ':' + br.hurtRule()); }
  assert.ok(seen.has('tired:act:any')); assert.ok(seen.has('charge:warn:none')); assert.ok(seen.has('charge:act:none'));
});
test('damage rules by direction', () => {
  const back = { dot: -0.9 }, front = { dot: 0.9 }, above = { dot: 0.9, above: true }, stomp = { dot: 0, stomp: true };
  assert.ok(M.canHurt('back', back) && !M.canHurt('back', front) && !M.canHurt('back', stomp));
  assert.ok(M.canHurt('front', front) && !M.canHurt('front', back));
  assert.ok(M.canHurt('top', above) && M.canHurt('top', stomp) && !M.canHurt('top', front));
  assert.ok(M.canHurt('backtop', back) && M.canHurt('backtop', above) && !M.canHurt('backtop', front));
  assert.ok(M.canHurt('stomp', stomp) && !M.canHurt('stomp', above));
  assert.ok(M.canHurt('any', front) && !M.canHurt('none', back));
});
test('patterns can contain patterns and repeat, without looping forever', () => {
  const b = M.normBoss({ patterns: [{ id: 'x', steps: [{ type: 'spin', times: 2 }] }, { id: 'y', steps: [{ type: 'pattern', id: 'x', times: 2 }, { type: 'blast' }, { type: 'pattern', id: 'y' }] }] });
  assert.deepStrictEqual(M.expand(b, 'y').map(m => m.type), ['spin', 'spin', 'spin', 'spin', 'blast']);
});
test('stages advance on health, time or loops', () => {
  for (const [until, hp, secs] of [[{ hpBelow: 50 }, 40, 6], [{ time: 3 }, 100, 8], [{ loops: 2 }, 100, 12]]) {
    const br = new M.Brain(boss({ stages: [{ patterns: ['a'], until }, { patterns: ['a'], speed: 2 }] }));
    const ev = run(br, secs, hp);
    assert.strictEqual(br.stageIndex, 1, JSON.stringify(until));
    if (until.loops) { const i = ev.findIndex(e => e.e === 'stage' && e.index === 1); assert.strictEqual(phases(ev.slice(0, i)).filter(p => p === 'charge:act').length, 2); }
  }
});
test('the battle can end on health or time', () => {
  let br = new M.Brain(boss({ end: { hpPct: 50 } })); assert.ok(run(br, 1, 50).some(e => e.e === 'end'));
  br = new M.Brain(boss({ end: { time: 3 } })); assert.ok(!run(br, 2.5).some(e => e.e === 'end')); assert.ok(run(br, 1).some(e => e.e === 'end'));
  br = new M.Brain(boss({ stages: [{ patterns: ['a'], until: { loops: 1 } }] })); assert.ok(run(br, 6).some(e => e.e === 'end'));
});
test('faster stages and tuning shorten warnings; longer tired time lengthens the window', () => {
  const at = (b, tune, type, phase) => { const br = new M.Brain(b, tune); for (let i = 0; i < 300; i++) { br.tick(0.05, 100); if (br.move && br.move.type === type && br.phase === phase) return br.len; } };
  assert.strictEqual(at(boss(), {}, 'charge', 'warn'), 1);
  assert.strictEqual(at(boss({ stages: [{ patterns: ['a'], speed: 2 }] }), {}, 'charge', 'warn'), 0.5);
  assert.strictEqual(at(boss(), { warn: 2 }, 'charge', 'warn'), 2);
  assert.strictEqual(at(boss(), { tired: 2 }, 'tired', 'act'), 4);
});
test('bad input is cleaned up and unwinnable bosses are reported', () => {
  const b = M.normBoss({ hp: 'lots', patterns: [{ id: 'p', steps: [{ type: 'nonsense' }, { type: 'charge', speed: 9999 }] }], stages: [{ patterns: ['p', 'missing'] }] });
  assert.strictEqual(b.hp, 200); assert.strictEqual(b.patterns[0].steps[0].type, 'wait'); assert.strictEqual(b.patterns[0].steps[1].speed, 30);
  const p = M.problems(b).join(' '); assert.ok(/missing/.test(p) && /cannot be defeated/.test(p));
});
test('every shipped boss is sound and the fallback copy matches', () => {
  const d = M.normData(JSON.parse(fs.readFileSync(path.join(__dirname, '../data/bosses.json'), 'utf8')));
  assert.ok(d.bosses.length >= 3); for (const b of d.bosses) assert.deepStrictEqual(M.problems(b), [], b.id);
  global.window = {}; require('../js/boss/fallback.js'); assert.deepStrictEqual(M.normData(window.BOSS_DATA_FALLBACK), d);
});
console.log(n + ' passed');
