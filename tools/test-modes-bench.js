global.window = {}; global.performance = { now: () => Date.now() };
const ME = require('../js/modes.js'), BE = require('../js/bench.js'), PS = require('../js/perfstats.js');
const fs = require('fs'), path = require('path');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };

// ---- modes
const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'modes.json'), 'utf8'));
ok(j.modes.length >= 5 && j.modes.every(m => m.name && m.description && 'level' in m && 'timeLimit' in m && m.camera && m.screen && Array.isArray(m.rules) && Array.isArray(m.bots) && m.maxPlayers && 'teams' in m && m.blockSize && Array.isArray(m.weapons)), 'modes.json: every mode has all the fields');
const n = ME.norm({ id: 'x', maxPlayers: 99, teams: 1, camera: 'bogus', screen: 'weird', rules: [{ type: 'nope' }, { type: 'coins', target: '12' }], bots: new Array(20).fill({}), blockSize: 100 });
ok(n.maxPlayers === 8 && n.teams === 0 && n.camera === 'third' && n.screen === 'single', 'norm clamps players / teams / camera / screen');
ok(n.rules.length === 1 && n.rules[0].target === 12, 'norm drops unknown rules, parses targets');
ok(n.maxPlayers + n.bots.length <= 8 && n.blockSize === 4, 'norm limits humans+bots to 8 and block size to 4');
const d = ME.describe(ME.norm(j.modes.find(m => m.id === 'team_battle')));
ok(d.some(x => x.i === '👥') && d.some(x => x.i === '⏱') && d.some(x => x.i === '🤖') && d.some(x => x.i === '🏳'), 'describe gives player / time / bot / team icons');
ok(ME.fmtTime(0) === '∞' && ME.fmtTime(185) === '3:05', 'time formatting');
ME.set(j); ok(ME.list().length === j.modes.length && ME.get('coin_rush'), 'set/get');
ok(ME.ruleText({ type: 'break', target: 0 }).includes('as many as you can'), 'rule text without target');
// rule progress counters
ME.note('break'); ok(true, 'note() is harmless without an active mode');

// ---- benchmark
ok(BE.rampCount({ start: 10, step: 10, max: 35 }, 0) === 10 && BE.rampCount({ start: 10, step: 10, max: 35 }, 9) === 35, 'ramp starts at start and is capped at max');
const seq = BE.kindSequence([{ kind: 'a', weight: 3 }, { kind: 'b', weight: 1 }], 40);
ok(seq.filter(x => x === 0).length === 30 && seq.filter(x => x === 1).length === 10, 'weighted sequence keeps the 3:1 mix');
const pre = BE.kindSequence([{ kind: 'a', weight: 1 }, { kind: 'b', weight: 1 }], 6); ok(pre.slice(0, 2).includes(0) && pre.slice(0, 2).includes(1), 'every prefix is mixed');
const r1 = BE.mulberry32(5), r2 = BE.mulberry32(5); ok(r1() === r2() && r1() === r2(), 'seeded random is repeatable');
const steps = [10, 20, 30, 40, 50].map((c, i) => ({ count: c, p95Ms: [5, 10, 15, 25, 60][i], potentialFps: 1000 / [4, 8, 12, 20, 50][i], tris: c * 1000, calls: c }));
const s = BE.summarizeRun(steps);
ok(s.maxObjects60 === 30 && s.maxObjects30 === 40, '60 fps holds to 30 objects (p95 <= 16.7ms), 30 fps to 40 (got ' + s.maxObjects60 + '/' + s.maxObjects30 + ')');
ok(s.maxPolygons60 === 30000 && s.maxPolygons30 === 40000 && s.maxFps === 250, 'polygons at 30/60 and max fps');
ok(BE.summarizeRun([{ count: 5, p95Ms: 90, potentialFps: 10, tris: 5, calls: 1 }]).maxObjects30 === 0, 'a run that never holds 30 fps reports 0');
const sc = BE.normScene({ id: 't', screen: 'single', players: 4 }); ok(sc.players === 1 && sc.ramp.max > 0 && sc.spawners.length, 'scene normalised (single => 1 player)');
const idx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'benchmarks.json'), 'utf8'));
const kinds = new Set(); let splitSeen = false;
for (const f of idx.scenes) { const o = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8')); const ns = BE.normScene(o); ok(ns.spawners.every(x => ['ball', 'car', 'character', 'animal', 'tile', 'particle'].includes(x.kind)), f + ': known spawner kinds'); o.spawners.forEach(x => kinds.add(x.kind)); if (ns.screen === 'split') splitSeen = true; }
ok(['ball', 'car', 'character', 'animal', 'tile', 'particle'].every(k => kinds.has(k)) && splitSeen, 'scene files cover every spawner kind and a split-screen variant');

// ---- PerfStats
const st = PS.summarize([10, 10, 20, 10], [16, 16, 33, 16]);
ok(Math.abs(st.avgMs - 12.5) < 1e-9 && Math.abs(st.potentialFps - 80) < 1e-9 && st.maxMs === 20, 'PerfStats: avg 12.5ms = 80 potential fps');
for (let i = 0; i < 30; i++) PS.push(5, 16.6); ok(Math.abs(PS.stats(30).potentialFps - 200) < 1e-6, 'PerfStats ring buffer');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
