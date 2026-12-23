const { MilkingGame } = require('../js/milking.js');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
let g = new MilkingGame({ target: 5, perPull: 0.6 });
ok(g.activeSide() === 0 && Math.abs(g.posOf(0) + g.posOf(1) - 1) < 1e-6, 'mirrored markers');
g.ph = 1.0001; ok(g.activeSide() === 1, 'right active on the way up for left');
// perfect player: hold the active side's trigger only while in zone
g = new MilkingGame({ target: 5, perPull: 0.6 }); let n = 0; const sp0 = g.speed;
while (g.status === 'run' && n++ < 100000) { const h = [false, false], ph0 = g.ph; g.ph += g.speed / 60; const s = g.activeSide(), z = g.inZone(s); g.ph = ph0; h[s] = z; g.step(1 / 60, h); }
ok(g.status === 'done' && g.final.complete && g.final.items === 5, 'perfect fills the bucket ' + JSON.stringify(g.final));
ok(g.bestSpeed > sp0, 'speed rose'); ok(g.final.time >= 5 / 0.6 - 0.1, 'milk rate respected ' + g.final.time.toFixed(1));
ok(g.misses < 0.5, 'almost no misses ' + g.misses);
// mashing both triggers: wrong holds slow it down to min speed, still some milk
g = new MilkingGame({ target: 5 }); for (let i = 0; i < 600; i++) g.step(1 / 60, [true, true]);
ok(g.speed <= g.o.startSpeed && g.misses > 0, 'mashing slows');
// holding only the inactive side does nothing
g = new MilkingGame({}); g.ph = 0.5; g.step(0.1, [false, true]); ok(g.milk === 0 && g.speed < g.o.startSpeed, 'inactive bar punished');
// outside the zone while active
g = new MilkingGame({ zoneSize: 0.2 }); g.ph = 0.05; g.step(0.05, [true, false]); ok(g.milk === 0, 'outside area gives nothing');
// quit keeps partial
g = new MilkingGame({ target: 5, perPull: 1 }); g.ph = 0.5 - 0.001; g.step(0.05, [true, false]); g.quit(); ok(g.final.milk > 0 && !g.final.complete && g.final.items === Math.floor(g.milk), 'partial quit');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
