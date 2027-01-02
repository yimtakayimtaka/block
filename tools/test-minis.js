// Run: node tools/test-minis.js  - checks the mini game rules by playing them with simple bots.
'use strict';
const M = require('../js/minis/model.js');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const dt = 1 / 60;
const none = { x: 0, y: 0 };
const toward = (dx, dy) => { const l = Math.hypot(dx, dy) || 1, k = Math.min(1, l * 3); return { x: dx / l * k, y: dy / l * k }; };

// ---- till: turn each pack with the stick until the code faces us, aim, scan
function solveTurn(t) {
  // push the stick whichever way brings the barcode face round, exactly as a player would
  const f = M.FACE[M.product(t.held.kind).code];
  for (let i = 0; i < 1200 && M.barcode(t.held).facing < 0.9; i++) {
    const n = M.qRot(t.held.q, f);
    let L = { x: -Math.sign(n[0]) * (Math.abs(n[0]) > 0.08), y: Math.sign(n[1]) * (Math.abs(n[1]) > 0.08) };
    if (!L.x && !L.y) L = { x: 1, y: 0 };
    M.tillStep(t, dt, { L, R: none });
  }
}
function aim(t) {
  for (let i = 0; i < 600; i++) {
    const b = M.barcode(t.held), dx = b.x - t.scanner[0], dy = b.y - t.scanner[1];
    if (Math.hypot(dx, dy) < 0.05) return;
    const s = toward(dx, -dy);
    M.tillStep(t, dt, { L: none, R: s });
  }
}
function front(t) { for (let i = 0; i < 2000 && t.belt[0] && t.belt[0].s > M.TILL.reach; i++) M.tillStep(t, dt, {}); }
for (let seed = 1; seed <= 40; seed++) {
  const t = M.makeTill(seed);
  while (!t.over_) {
    front(t);
    ok(M.tillPickUp(t) === 'held', 'pick up ' + seed);
    ok(M.tillPickUp(t) === 'full', 'one at a time');
    ok(!M.barcodeVisible(t), 'code hidden at first ' + seed);
    ok(M.tillScan(t) === 'miss', 'no scan when hidden');
    ok(M.tillQty(t, 1) === false, 'no quantity before scan');
    solveTurn(t);
    ok(M.barcodeVisible(t), 'can turn ' + t.held.kind + ' ' + seed);
    aim(t);
    ok(M.tillScan(t) === 'beep', 'scan ' + t.held.kind + ' ' + seed);
    const same = t.belt.filter((b) => b.kind === t.held.kind).length;
    for (let i = 0; i < same; i++) M.tillQty(t, 1);
    M.tillBasket(t);
  }
  const r = M.tillResult(t);
  ok(!r.over && !r.missed, 'clean till ' + seed);
  ok(t.lines.reduce((n, l) => n + l.qty, 0) === t.total, 'all charged');
}
{ // overcharge, undercharge and no scan
  const t = M.makeTill(3);
  front(t); M.tillPickUp(t); solveTurn(t); aim(t); M.tillScan(t);
  const kind = t.held.kind, have = 1 + t.belt.filter((b) => b.kind === kind).length;
  for (let i = 0; i < have + 1; i++) M.tillQty(t, 1);
  for (let i = 0; i < 20; i++) M.tillQty(t, -1);
  ok(t.held.qty === 1, 'quantity stops at 1');
  for (let i = 0; i < have + 1; i++) M.tillQty(t, 1);
  const out = M.tillBasket(t);
  ok(out.over === 2 && out.moved.length === have, 'overcharge by two');
  front(t); M.tillPickUp(t); M.tillBasket(t);
  const r = M.tillResult(t);
  ok(r.over === 2 && r.missed === 1 && r.refund > 0 && r.lost > 0 && r.total > r.time + 29, 'penalties');
  const u = M.makeTill(5);
  front(u); const n = u.belt.length; M.tillPickUp(u); solveTurn(u); aim(u); M.tillScan(u); M.tillBasket(u);
  ok(u.belt.length === n - 1 && !M.count(u.over), 'choosing fewer leaves the rest on the belt');
}
// ---- shopping and returns
for (let seed = 1; seed <= 20; seed++) {
  const s = M.makeShop(seed);
  ok(!M.shopCheck(s).ok && s.extra === 5, 'empty trolley refused');
  for (const [id, n] of Object.entries(s.list)) for (let i = 0; i < n; i++) M.shopAdd(s, id);
  const spare = M.PRODUCTS.find((p) => !s.list[p.id]).id;
  M.shopAdd(s, spare);
  ok(M.shopCheck(s).spare[spare] === 1, 'spare item noticed');
  ok(M.shopRemove(s, spare) && !M.shopRemove(s, spare), 'put back only what is there');
  ok(M.shopCheck(s).ok && s.over_, 'shopping done');
  const b = M.makeReturns(seed);
  ok(!M.returnsCheck(b), 'not done yet');
  for (const box of b.boxes) while (M.returnOne(b, box.id));
  ok(M.returnsLeft(b) === 0 && M.returnsCheck(b), 'returns done');
}
for (const s of M.SHELVES) { const a = M.nearShelf(s.x + 1.2, s.z), b = M.nearShelf(s.x - 1.2, s.z); ok(a === s && b === s, 'reach shelf from both sides ' + s.id); }
ok(new Set(M.SHELVES.map((s) => s.id)).size === 12, 'every product has a shelf');
ok(!M.nearShelf(0, 0) && M.nearTill(0, 9), 'aisle middle and till');
// ---- fish: collect, escape, sharks, reef
for (let seed = 1; seed <= 30; seed++) {
  const g = M.makeFish(seed);
  ok(g.sharks.length >= 4 && g.strays.length >= 10, 'level filled ' + seed + ' ' + g.sharks.length + ' ' + g.strays.length);
}
{
  const g = M.makeFish(2);
  g.sharks = []; g.rocks = [];
  for (const f of g.strays.slice()) { g.lead.x = f.x; g.lead.z = f.z; g.chain.forEach((c, i) => { c.x = f.x - 0.1 * i; c.z = f.z; }); M.fishStep(g, dt, {}); }
  ok(g.chain.length === g.total, 'all joined ' + g.chain.length + '/' + g.total);
  const tail = g.chain[g.chain.length - 1];
  g.rocks = [[Math.round(tail.x), Math.round(tail.z)]];
  const before = g.chain.length;
  ok(M.fishStep(g, dt, {}).includes('lost') && g.chain.length < before, 'reef knocks a follower off');
  g.rocks = []; g.lead.x = 16.5; g.lead.z = 0;
  g.chain.forEach((c) => { c.x = 14; c.z = 0; });
  ok(M.fishStep(g, dt, {}).includes('escape') && M.fishResult(g).saved > 0, 'escape');
  const h = M.makeFish(4);
  h.lead.x = h.sharks[0].x + 2.5; h.lead.z = h.sharks[0].z;
  let ev = [];
  for (let i = 0; i < 200 && !h.over_; i++) ev = ev.concat(M.fishStep(h, dt, {}));
  ok(ev.includes('wake') && h.eaten, 'sleeping shark wakes and bites');
}
// ---- mole
for (let seed = 1; seed <= 30; seed++) {
  const g = M.makeMole(seed);
  ok(g.treasure.size === 8, 'treasure laid');
  ok(M.moleDig(g, 0, 1) === null, 'no digging while looking');
  for (let i = 0; i < 300; i++) M.moleStep(g, dt);
  const rock = [...g.rocks][0].split(',').map(Number);
  g.mole = [rock[0], rock[1] - 1];
  ok(M.moleDig(g, 0, 1) === 'rock' && g.stun === 2, 'rock stuns');
  ok(M.moleDig(g, 1, 0) === null, 'stunned');
  for (let i = 0; i < 4000 && !g.over_; i++) M.moleStep(g, dt);
  ok(g.over_, 'time runs out');
}
// ---- herding: walk behind each sheep and bark it towards its own gate
function herdBot(seed, level) {
  const g = M.makeHerd(seed, level);
  for (let i = 0; i < 60 * 400 && !g.over_; i++) {
    const s = g.sheep.filter((q) => !q.penned).sort((a, b) => a.z - b.z)[0];
    if (!s) break;
    const p = g.pens.find((q) => q.colour === s.colour);
    // aim for the gate from below, then push straight in
    const under = Math.abs(s.x - p.x) < 1.1 && s.z > p.z2 - 1;
    const tx = p.x, tz = under ? p.z1 + 1.5 : (s.z < p.z2 + 1 && !M.inPen(p, s.x, s.z) ? p.z2 + 4 : p.z2 + 1.6);
    const l = Math.hypot(tx - s.x, tz - s.z) || 1, bx = s.x - (tx - s.x) / l * 3, bz = s.z - (tz - s.z) / l * 3;
    const off = Math.hypot(bx - g.dog.x, bz - g.dog.z);
    let L = none;
    if (off > 0.7) {   // go round, not through, the sheep
      let gx = bx - g.dog.x, gz = bz - g.dog.z;
      const sd = Math.hypot(s.x - g.dog.x, s.z - g.dog.z);
      if (sd < 3 && off > sd) { gx += (g.dog.x - s.x) * 3; gz += (g.dog.z - s.z) * 3; }
      L = toward(gx, gz);
    }
    M.herdStep(g, dt, { L });
    if (off < 1.6) M.herdBark(g, s.x - g.dog.x, s.z - g.dog.z);
  }
  return g;
}
for (const level of ['easy', 'two', 'three']) {
  let won = 0, time = 0;
  for (let seed = 1; seed <= 10; seed++) { const g = herdBot(seed, level); if (g.over_) { won++; time += g.time; } ok(g.sheep.every((s) => Number.isFinite(s.x) && Math.abs(s.x) <= 16 && Math.abs(s.z) <= 12), 'sheep stay in the field'); }
  console.log('herd', level, 'bot finished', won, 'of 10, average', (time / Math.max(1, won)).toFixed(0), 's');
  ok(won >= 6, 'herding can be finished: ' + level);
}
// ---- tree
for (let seed = 1; seed <= 40; seed++) {
  const g = M.makeTree(seed);
  for (let i = 0; i < 60 * 120 && !g.over_; i++) {
    // steer for the nearest clear angle of the next branch height
    const next = g.branches.filter((b) => !b.hit && b.h > g.h).sort((a, b) => a.h - b.h)[0];
    let turn = 0;
    if (next) {
      const level = g.branches.filter((b) => b.h === next.h);
      for (let k = 0; k <= 64; k++) {
        const d = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.1;
        if (!level.some((b) => M.blocked({ a: b.a, half: b.half + 0.08 }, g.a + d))) { turn = d ? Math.sign(d) * Math.min(1, Math.abs(d) * 20) : 0; break; }
      }
    }
    M.treeStep(g, dt, turn);
  }
  ok(g.won && g.lives === 3, 'a perfect climb is possible ' + seed + ' lives ' + g.lives + ' h ' + g.h.toFixed(0));
  const h = M.makeTree(seed);
  for (let i = 0; i < 60 * 200 && !h.over_; i++) M.treeStep(h, dt, 0);
  if (seed < 3) ok(h.lives < 3, 'standing still hits branches');
}
console.log(fails ? fails + ' FAILS' : 'mini game rules: all passed');
process.exit(fails ? 1 : 0);
