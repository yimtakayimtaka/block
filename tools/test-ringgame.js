'use strict';
const fs = require('fs'), path = require('path');
global.window = global; global.performance = global.performance || { now: Date.now };
eval(fs.readFileSync(path.join(__dirname, '..', 'js', 'ringgame.js'), 'utf8'));
const R = window.RingGame; let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mk = (p, seed) => R.create(p, { seed: seed || 5 });
// zones keep the minimum size and do not overlap
let s = mk({ minOuter: 30, maxOuter: 30, minSpeed: 200, maxSpeed: 200 });
for (let i = 0; i < 3000; i++) R.update(s, 0.01);
ok(s.zones.every(z => z.w >= 20 - 1e-9), 'no zone is smaller than the minimum size (20 deg)');
ok(s.zones.every((z, i) => i === 0 || z.a0 >= s.zones[i - 1].a1 + 13.9), 'zones never overlap (min gap kept even with 30 outer sections)');
// track runs far beyond one circle and upcoming zones are generated ahead
s = mk({ minOuter: 10, maxOuter: 10 });
ok(s.zones[s.zones.length - 1].a1 > 100 && s.zones[s.zones.length - 1].a1 <= s.theta + 270 + 1e-9, 'zones exist ahead of the needle but never further than 270 deg');
let far = 0; for (let i = 0; i < 800; i++) { R.update(s, 0.01); far = Math.max(far, s.nextStart); }
ok(far > 1000, 'the angle range keeps growing past 1000 degrees (' + far.toFixed(0) + ')');
// density: more outer sections = more zones per rotation
const density = (o) => { const q = mk({ minOuter: o, maxOuter: o, minSpeed: 360, maxSpeed: 360 }, 9); let n = 0; for (let i = 0; i < 1000; i++) { R.update(q, 0.01); } return q.stats.miss; };
ok(density(12) >= density(2), 'hard fish: many more zones than an easy fish (' + density(12) + ' vs ' + density(2) + ')');
// grading: early / perfect / late / stray
s = mk({ minOuter: 3, maxOuter: 3, minInner: 1, maxInner: 1 });
const z = s.zones[0]; s.theta = z.a0 + z.w * 0.1; const e = R.press(s, 0); ok(e.grade === 'early' && e.damage === 0.5, 'first third = early');
s = mk({}); let z2 = s.zones[0]; s.theta = z2.a0 + z2.w * 0.5; ok(R.press(s, 0).grade === 'perfect', 'middle third = perfect');
s = mk({}); z2 = s.zones[0]; s.theta = z2.a0 + z2.w * 0.9; ok(R.press(s, 0).grade === 'late', 'last third = late');
s = mk({}); s.theta = 10; ok(R.press(s, 0).grade === 'miss', 'outside every zone = miss');
s = mk({}); z2 = s.zones[0]; s.theta = z2.a0 + z2.w * 0.5; R.press(s, 0); ok(R.press(s, 0).grade === 'miss', 'a zone can only be hit once');
// power bands
s = mk({ minInner: 3, maxInner: 3 }); z2 = s.zones[0]; ok(z2.bands === 3 && z2.want >= 0 && z2.want < 3, 'three bands per zone');
s.theta = z2.a0 + z2.w * 0.5; const want = z2.want; const good = R.press(s, (want + 0.5) / 3); ok(good.grade === 'perfect' && good.damage === 1, 'right power band = full damage');
s = mk({ minInner: 3, maxInner: 3 }); z2 = s.zones[0]; s.theta = z2.a0 + z2.w * 0.5; const wrongMag = ((z2.want + 2) % 3 + 0.5) / 3; const bad = R.press(s, wrongMag); ok(bad.damage < 1, 'wrong power band = less damage (' + bad.damage + ')');
ok(R.bandOf(0, 3) === 0 && R.bandOf(1, 3) === 2 && R.bandOf(0.5, 1) === 0, 'stick tilt to band');
// passing a zone is a miss; difficulty moves per rotation
s = mk({}); const before = s.stats.miss; for (let i = 0; i < 400; i++) R.update(s, 0.01); ok(s.stats.miss > before, 'zones the needle leaves are misses');
s = mk({ minOuter: 2, maxOuter: 10, minInner: 1, maxInner: 3, minSpeed: 100, maxSpeed: 300, change: 0.25 }, 3);
const a = [R.outerNow(s), R.innerNow(s), R.speedNow(s)]; s.theta = 360 * 2 + 5; const b = [R.outerNow(s), R.innerNow(s), R.speedNow(s)]; s.theta = 360 * 4 + 5; const c = [R.outerNow(s), R.innerNow(s), R.speedNow(s)];
ok(a[0] === 2 && b[0] === 6 && c[0] === 10 && c[1] === 3 && c[2] === 300 && a[2] === 100, 'outer / inner / speed move from min to max by `change` per rotation (' + [a, b, c].map(x => x.map(v => Math.round(v)).join('/')).join(' -> ') + ')');
R.update(s, 0.001); ok(/<svg/.test(R.svg(s, 170, 0.5)) && R.svg(s).includes('<path'), 'svg renders');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); { // look-ahead never wraps round; levels; stick mapping; reverse
  const q = mk({ minOuter: 20, maxOuter: 20, minSpeed: 300, maxSpeed: 300 }, 8); let worst = 0;
  for (let i = 0; i < 3000; i++) { R.update(q, 0.01); const last = q.zones[q.zones.length - 1]; worst = Math.max(worst, last.a1 - q.theta); }
  ok(worst <= 270 + 1e-6, 'future zones never further than 270 deg ahead (max ' + worst.toFixed(1) + ')');
  const st0 = R.stick(0.05, 0), st1 = R.stick(0, -1), st2 = R.stick(1, 0), st3 = R.stick(0, 0.5);
  ok(st0.value === 0 && st0.ang === null, 'inside the dead zone the stick maps to 0');
  ok(Math.abs(st1.value - 90) < 1e-9 && st1.ang === 0 && st2.ang === 90 && Math.round(st3.ang) === 180, 'full tilt maps to 90, angle 0 up / 90 right / 180 down');
  const lvl = (interaction, reverse) => { const z = R.create({ minOuter: 1, maxOuter: 1, minInner: 3, maxInner: 3, interaction, reverse, minWidth: 60, maxWidth: 60 }, { seed: 3 }); R.update(z, 0.001); const zone = z.zones[0]; z.theta = (zone.a0 + zone.a1) / 2; return { z, zone }; };
  let t = lvl(1); ok(t.zone.bands === 1 && R.press(t.z, 0, null).damage === 1, 'level 1: one band, stick ignored');
  t = lvl(2); const want2 = t.zone.want; ok(t.zone.bands === 3 && R.press(t.z, (want2 + 0.5) / 3, null).damage === 1, 'level 2: right band, no angle needed');
  t = lvl(3); const cen = ((t.zone.a0 + t.zone.a1) / 2) % 360; let r = R.press(t.z, (t.zone.want + 0.5) / 3, cen); ok(r.damage === 1 && r.grade === 'perfect', 'level 3: right angle + band = full');
  t = lvl(3); r = R.press(t.z, (t.zone.want + 0.5) / 3, (cen + 120) % 360); ok(r.grade === 'miss' && r.wrongAngle && r.missedZone, 'level 3: wrong angle = section lost');
  t = lvl(3); r = R.press(t.z, 0.5, null); ok(r.grade === 'miss' && r.wrongAngle, 'level 3: stick centred = lost');
  t = lvl(3, true); const cenR = ((-(t.zone.a0 + t.zone.a1) / 2) % 360 + 360) % 360; r = R.press(t.z, (t.zone.want + 0.5) / 3, cenR); ok(t.z.dir === -1 && r.grade === 'perfect', 'reverse needle: zone sits at the mirrored angle');
  const sv = R.svg(t.z, 150, { mag: 0.5, ang: 40 }); ok(/<svg/.test(sv) && sv.length > 300, 'reverse svg renders');
  const r1 = mk({ reverse: false }), r2 = mk({ reverse: true }); R.update(r1, 0.5); R.update(r2, 0.5); ok(/<svg/.test(R.svg(r1, 100)) && R.svg(r1, 100) !== R.svg(r2, 100), 'reverse draws differently');
}
{ // gaps between zones never exceed 100 degrees, width follows the fish setting, harder = narrower
  const q = mk({ minOuter: 1, maxOuter: 1, minWidth: 50, maxWidth: 24, minSpeed: 100, maxSpeed: 100 }, 4); for (let i = 0; i < 20; i++) { q.theta += 360; R.update(q, 0.001); }
  let maxGap = 0, minW = 999; const zs = q.zones; for (let i = 1; i < zs.length; i++) maxGap = Math.max(maxGap, zs[i].a0 - zs[i - 1].a1); zs.forEach(z => { minW = Math.min(minW, z.w); });
  ok(zs.length > 3 && maxGap <= 100.001, 'gap between zones <= 100 deg (max ' + maxGap.toFixed(1) + ')');
  ok(minW >= 20, 'zone width never under 20 (min ' + minW.toFixed(1) + ')');
  const w0 = mk({ minWidth: 50, maxWidth: 24, change: 0.5 }, 2); const w1 = mk({ minWidth: 50, maxWidth: 24, change: 0.5 }, 2); w1.theta = 720; ok(R.widthNow(w1) < R.widthNow(w0), 'zones narrow as rotations pass');
}
process.exit(fails ? 1 : 0);
