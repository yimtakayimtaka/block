const R = require('../js/fishregion.js'), S = require('../js/savegame.js');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const rect = (w, h) => { const c = []; for (let x = 0; x < w; x++) for (let z = 0; z < h; z++) c.push([x, z]); return c; };
let b = R.traceBoundary(rect(3, 2)); ok(b.length === 4, 'rectangle = 4 corners, got ' + b.length);
ok(b.some(p => p.x === -0.5 && p.z === -0.5) && b.some(p => p.x === 2.5 && p.z === 1.5), 'corners at tile edges');
const L = rect(3, 3).filter(c => !(c[0] >= 1 && c[1] <= 1)); b = R.traceBoundary(L); ok(b.length === 6, 'L shape = 6 corners, got ' + b.length);
const ring = rect(5, 5).filter(c => !(c[0] === 2 && c[1] === 2)); b = R.traceBoundary(ring); ok(b.length === 4, 'hole ignored, outer outline only: ' + b.length);
ok(R.traceBoundary([[4, 4]]).length === 4, 'single tile');
// flood
const water = new Set(rect(4, 4).map(c => c.join(',')).concat(['9,9']));
const f = R.flood(0, 0, (x, z) => water.has(x + ',' + z), 100); ok(f.cells.length === 16 && !f.truncated, 'flood stays connected: ' + f.cells.length);
ok(R.flood(0, 0, (x, z) => true, 50).truncated, 'flood cap');
ok(R.inPoly(1, 1, [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 3 }, { x: 0, z: 3 }]) && !R.inPoly(5, 1, [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 3 }, { x: 0, z: 3 }]), 'point in polygon');
// pools
const pool = { seasons: ['summer'], from: '06:00', to: '18:00', fish: [{ id: 'a', chance: 60, daily: 2 }, { id: 'b', chance: 30, daily: 0 }, { id: 'c', chance: 0, daily: 0 }] };
ok(R.eligible(pool, { season: 'winter', minuteOfDay: 700 }, {}).length === 0, 'wrong season');
ok(R.eligible(pool, { season: 'summer', minuteOfDay: 300 }, {}).length === 0, 'before the window');
ok(R.eligible(pool, { season: 'summer', minuteOfDay: 700 }, {}).length === 2, 'zero chance never listed');
ok(R.eligible(pool, { season: 'summer', minuteOfDay: 700 }, { a: 2 }).map(x => x.id).join() === 'b', 'daily limit reached');
ok(R.inWindow(23 * 60, '22:00', '04:00') && R.inWindow(60, '22:00', '04:00') && !R.inWindow(12 * 60, '22:00', '04:00'), 'window over midnight');
ok(R.pick([{ id: 'a', chance: 60 }, { id: 'b', chance: 30 }], 0.1).id === 'a' && R.pick([{ id: 'a', chance: 60 }, { id: 'b', chance: 30 }], 0.7).id === 'b' && R.pick([{ id: 'a', chance: 60 }, { id: 'b', chance: 30 }], 0.95) === null, 'chances are percent of a cast, rest = nothing');
let na = 0; for (let i = 0; i < 4000; i++) if (R.pick([{ id: 'a', chance: 25 }], Math.random())) na++; ok(na > 800 && na < 1200, '25% is about 25%: ' + na);
// clock
const t = S.timeOf('autumn', 12, 14, 30, 2); const p = S.parts(t); ok(p.season === 'autumn' && p.day === 12 && p.hour === 14 && p.minute === 30 && p.year === 2, 'clock round trip ' + JSON.stringify(p));
ok(S.parts(S.START_T).hour === 8 && S.parts(0).season === 'spring', 'start of the game');
ok(S.parts(30 * 86400).season === 'summer' && S.parts(120 * 86400).year === 2, 'seasons / years roll over');
ok(/Spring 1, Year 1\s+08:00/.test(S.label(S.parts(S.START_T))), 'label ' + S.label(S.parts(S.START_T)));
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
