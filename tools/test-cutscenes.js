// node tools/test-cutscenes.js - the timeline scene model: tweening, paths, timeline editing, files, and the shipped demo
const assert = require('assert'); const M = require('../js/scenes/model.js');
const near = (a, b, msg) => assert(Math.abs(a - b) < 1e-6, (msg || '') + ' ' + a + ' != ' + b);
const cam = M.normalizeTrack({ type: 'camera', keys: [{ t: 20, pos: [10, 0, 0], yaw: 10, tween: 'linear' }, { t: 10, pos: [0, 0, 0], yaw: 350, tween: 'linear' }] });
assert.deepStrictEqual(cam.keys.map(k => k.t), [10, 20]);
near(M.sample(cam.keys, 15).pos[0], 5); near(M.sample(cam.keys, 15).yaw, 360, 'short way round');
near(M.sample(cam.keys, 0).pos[0], 0); near(M.sample(cam.keys, 99).pos[0], 10);
// overwriting the earlier frame changes what is tweened from
cam.keys[0].pos = [4, 0, 0]; near(M.sample(cam.keys, 15).pos[0], 7);
cam.keys[0].tween = 'hold'; near(M.sample(cam.keys, 19.9).pos[0], 4);
// a key only needs the values it changes
const mixed = [{ t: 0, alpha: 0, size: 10, tween: 'linear' }, { t: 2, size: 20 }, { t: 4, alpha: 1 }];
near(M.sample(mixed, 2).alpha, 0.5); near(M.sample(mixed, 2).size, 20);
assert.strictEqual(M.lerpHex('#000000', '#ffffff', 0.5), '#808080');
assert.deepStrictEqual(M.pathPoint([[0, 0, 0], [10, 0, 0]], 0.5), [5, 0, 0]);
// insert / remove time
const s = M.normalize({ name: 'T', duration: 10, tracks: [{ type: 'sound', keys: [{ t: 1 }, { t: 5 }, { t: 8 }] }] });
M.shiftTime(s, 4, 1); assert.deepStrictEqual(s.tracks[0].keys.map(k => k.t), [1, 6, 9]); assert.strictEqual(s.duration, 11);
M.shiftTime(s, 6, -1); assert.deepStrictEqual(s.tracks[0].keys.map(k => k.t), [1, 8]); assert.strictEqual(s.duration, 10);
// files
const out = M.importText(M.exportText([s]), [], 'new'); assert(out.ok); assert.deepStrictEqual(out.scenes[0], M.normalize(s));
const clash = M.importText(M.exportText([s]), [s], 'new'); assert.strictEqual(clash.scenes[0].id, s.id + '_2');
assert.strictEqual(M.importText(M.exportText([s]), [s], 'overwrite').scenes[0].id, s.id);
for (const bad of ['nope', '{}', '{"scenes":[{"id":"a"}]}']) assert(!M.importText(bad).ok, bad);
// the shipped demo, and its offline copy
const data = require('../data/cutscenes.json'), demo = data.scenes.find(x => x.id === 'dark_shadow');
assert(demo && demo.level === 'scene_meadow' && demo.levels.scene_meadow);
for (const tr of demo.tracks) { assert(M.TYPES[tr.type], tr.type); for (const k of tr.keys) assert(k.t >= 0 && k.t <= demo.duration, tr.name + ' key at ' + k.t); }
global.window = {}; require('../js/scenes/fallback.js'); assert.deepStrictEqual(window.CUTSCENE_FALLBACK, data, 'run: node tools/sync-cutscenes-fallback.js');
console.log('cutscene tests passed');
