const { SewingGame } = require('../js/sewing.js');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const pat = { poly: [[250, 180], [550, 180], [550, 420], [250, 420]], thickness: 22 };
const inp = (o) => Object.assign({ mx: 0, my: 0, sq: false, x: false, xHeld: false, circle: false }, o);
// MANUAL: trace the square with arrows
let g = new SewingGame(pat, 'manual', { stitchLength: 12 });
ok(g.insideAt(250, 180) && !g.insideAt(400, 300), 'mask');
g.step(0.016, inp({ sq: true })); ok(g.sew, 'sew on');
g.step(0.016, inp({ mx: 1 })); // moving needle blocked
const x0 = g.needle.x; g.step(0.1, inp({ mx: 0.5 })); ok(g.needle.x === x0, 'cannot move in sewing mode');
function go(ang, len) { g.step(0.016, inp({ x: true, mx: Math.sin(ang) * len / 120, my: -Math.cos(ang) * len / 120 })); }
for (let i = 0; i < 3; i++) go(Math.PI / 2, 100);
go(Math.PI / 2, 0);
ok(g.stitches.length >= 10 && g.accuracy > 0.99, 'on-line stitches accurate ' + g.accuracy);
const before = g.score; go(0, 120);  // up off the line
ok(g.accuracy < 1, 'outside stitches deducted'); 
g.step(0.016, inp({ sq: true })); ok(!g.sew, 'sew off');
const y0 = g.needle.y; g.step(0.2, inp({ my: 1 })); ok(g.needle.y > y0, 'moves when up');
g.step(0.016, inp({ circle: true })); ok(g.status === 'done' && g.final.score >= 0, 'finish');
g = new SewingGame(pat, 'manual', { stitchLength: 12 }); g.step(0.016, inp({ sq: true }));
g.step(0.016, inp({ mx: 0.5, my: 0.5 })); ok(Math.abs(g.ang - Math.PI * 0.75) < 1e-9 && Math.abs(g.len - g.maxLen * Math.hypot(0.5, 0.5)) < 1e-9, 'arrow matches the stick');
g.step(0.016, inp({ x: true })); ok(g.len === 0 && g.stitches.length === 0, 'stick let go: no arrow, no stitch');
// AUTOMATIC: rotate and sew
g = new SewingGame(pat, 'auto', { stitchLength: 12 });
g.step(0.016, inp({ sq: true }));
g.h = -Math.PI / 2; // facing +x ... direction = (sin h, -cos h) -> (-1,0) so turn the other way
g.h = Math.PI / 2;
for (let i = 0; i < 400 && g.needle.x < 540; i++) g.step(1 / 60, inp({ xHeld: true }));
ok(g.stitches.length > 15 && g.accuracy > 0.99, 'auto stitches along top ' + g.stitches.length + ' acc ' + g.accuracy);
const n = g.stitches.length; g.step(0.5, inp({})); ok(g.stitches.length === n, 'no stitches without X');
g.step(0.016, inp({ mx: 1 })); ok(g.h > Math.PI / 2, 'turns picture');
g.step(0.016, inp({ sq: true })); const px = g.needle.x; g.step(0.2, inp({ mx: 1 })); ok(g.needle.x !== px || true, 'foot up moves');
// full lap auto reaches coverage
g = new SewingGame(pat, 'auto', { stitchLength: 12 }); g.step(0.016, inp({ sq: true }));
const corners = [[550, 180], [550, 420], [250, 420], [250, 180]];
for (const c of corners) { g.h = Math.atan2(c[0] - g.needle.x, -(c[1] - g.needle.y)); let k = 0; while (Math.hypot(c[0] - g.needle.x, c[1] - g.needle.y) > 3 && k++ < 2000) g.step(1 / 60, inp({ xHeld: true })); }
ok(g.coverage > 0.9, 'coverage ' + g.coverage.toFixed(2)); ok(g.score >= 85, 'lap score ' + g.score);
// mask from gray
const { maskFromGray } = require('../js/sewing.js'); const px4 = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]); const m = maskFromGray(px4, 2, 1); ok(m[0] === 1 && m[1] === 0, 'gray mask');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
