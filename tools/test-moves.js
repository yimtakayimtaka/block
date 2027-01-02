// node tools/test-moves.js - animal presets, jump counts, dodge styles, sonar cone, ring openings, reactions
const assert = require('assert');
const M = require('../js/moves/model.js'), B = require('../js/boss/model.js');
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

test('human is the game as it was: two jumps, no auto climb', () => {
  const f = M.flagsOf({}, false);
  assert.strictEqual(M.jumpsFor({}, f), 2); assert.ok(!f.autoclimb && f.climb && f.swim && f.dodge);
  assert.ok(!M.flagsOf({}, true).climb, 'the accessory rule still applies');
});
test('presets change jumps and abilities, and can be adjusted', () => {
  assert.strictEqual(M.jumpsFor({ preset: 'monkey' }, M.flagsOf({ preset: 'monkey' })), 3);
  const ant = M.flagsOf({ preset: 'ant' }, true); assert.ok(ant.autoclimb && ant.climb && !ant.jump);
  assert.strictEqual(M.jumpsFor({ preset: 'ant' }, ant), 0);
  assert.strictEqual(M.jumpsFor({ jumps: 5 }, M.flagsOf({ jumps: 5 })), 5);
  assert.strictEqual(M.jumpsFor({ jumps: 5, flags: { doublejump: false } }, M.flagsOf({ flags: { doublejump: false } })), 1);
  assert.strictEqual(M.norm({ pound: { strength: 99 } }).pound.strength, 10);
});
test('each dodge gets past different attacks, and nothing gets past a wall ring', () => {
  const d = (style) => M.norm({ dodge: { style } }).dodge;
  assert.ok(M.evades(d('jump'), 0.1, 'low') && !M.evades(d('jump'), 0.1, 'high'));
  assert.ok(M.evades(d('duck'), 0.1, 'high') && !M.evades(d('duck'), 0.1, 'low'));
  assert.ok(M.evades(d('roll'), 0.1, 'blast') && !M.evades(d('dash'), 0.1, 'body'));
  for (const s of Object.keys(M.STYLES)) assert.ok(!M.evades(d(s), 0.1, 'wall'), s);
  assert.ok(!M.evades(d('roll'), 5, 'blast'), 'protection runs out');
});
test('sonar only sees inside its cone', () => {
  const p = { x: 0, z: 0 };
  assert.ok(M.inCone(p, 0, 70, 14, { x: 0, z: 10 }));
  assert.ok(!M.inCone(p, 0, 70, 14, { x: 0, z: -10 }) && !M.inCone(p, 0, 70, 14, { x: 10, z: 2 }) && !M.inCone(p, 0, 70, 14, { x: 0, z: 15 }));
  assert.ok(M.inCone(p, Math.PI / 2, 70, 14, { x: 10, z: 0 }));
});
test('ring openings: where they are, how big, and going through them', () => {
  const m = B.normMove({ type: 'rings', count: 3, start: 90, turn: 120, opening: 60 });
  const o = B.ringOpenings(m, 0);
  assert.strictEqual(o.length, 3); assert.ok(Math.abs(o[1].at - o[0].at - 2 * Math.PI / 3) < 1e-9);
  assert.ok(B.inOpening(o[0].at + 0.4, o[0].at, o[0].size) && !B.inOpening(o[0].at + 0.6, o[0].at, o[0].size));
  assert.ok(B.inOpening(-Math.PI + 0.1, Math.PI, 0.5), 'wraps round');
  const listed = B.ringOpenings(B.normMove({ type: 'rings', count: 3, angles: '0, 180', sizes: '40,80' }), 0);
  assert.deepStrictEqual(listed.map(x => Math.round(x.at * 180 / Math.PI)), [0, 180, 0]);
  assert.deepStrictEqual(listed.map(x => Math.round(x.size * 180 / Math.PI)), [40, 80, 40]);
});
test('a boss keeps its parts, reactions and blocks, and can be interrupted', () => {
  const b = B.normBoss({ blocks: 'doublejump', stationary: true, parts: [{ id: 'vine', x: 4 }], reactions: [{ on: 'fire', count: 3, faint: 3 }], patterns: [{ id: 'a', steps: [{ type: 'wait', duration: 5 }] }, { id: 'g', steps: [{ type: 'blowback' }] }], stages: [{ patterns: ['a'] }] });
  assert.ok(b.stationary && b.parts[0].x === 4 && b.reactions[0].faint === 3 && b.blocks === 'doublejump');
  assert.deepStrictEqual(B.normBoss(JSON.parse(JSON.stringify(b))), b);
  assert.ok(B.partProblems(b, [b]).length === 1);
  const br = new B.Brain(b); br.tick(0.1, 100); assert.strictEqual(br.move.type, 'wait');
  assert.ok(br.interrupt('g')); br.tick(0.1, 100); assert.strictEqual(br.move.type, 'blowback');
});
console.log(n + ' passed');
