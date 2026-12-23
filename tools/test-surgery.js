const S = require('../js/surgery.js'), { SurgeryGame, clipSeg } = S, fs = require('fs'), path = require('path');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/surgery.json'), 'utf8'));
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('PASS', m); };
const DT = 1 / 60, none = { mx: 0, my: 0, sq: false, x: false, circle: false, r2: 0 };
const tick = (g, o) => g.step(DT, Object.assign({}, none, o || {}));
function goto(g, x, y, extra) { for (let i = 0; i < 1500; i++) { const dx = x - g.cur.x, dy = y - g.cur.y, d = Math.hypot(dx, dy); if (d < 2) return; const sp = 280 * DT, k = Math.min(1, d / sp); tick(g, Object.assign({ mx: dx / d * k, my: dy / d * k }, extra)); } }
function waitStage(g, name) { for (let i = 0; i < 400 && g.stage !== name && g.status === 'run'; i++) tick(g); }
const did = (g, n) => g.results.some(r => r.stage === n);
const hard = Object.assign({}, data.difficulties[2], { timed: false, helpers: {} });
const g = new SurgeryGame(data.patients[0], hard, 42);
ok(g.sites.length >= 2 && g.circles.length >= 6, 'hard case has several sites and circles: ' + g.sites.length + '/' + g.circles.length);
ok(g.sites.every(s => s.circles.every(c => c.x > s.rect.x0 && c.x < s.rect.x1 && c.y > s.rect.y0 && c.y < s.rect.y1)), 'site area surrounds all its circles');
ok(g.circles.every(c => c.hasObject || c.poison > 0), 'every circle has an object, poison or both');
// 1 scan
tick(g, { sq: true }); for (const c of g.circles) goto(g, c.x, c.y); waitStage(g, 'shave'); ok(did(g, 'scan') && g.circles.every(c => c.found), 'scan finds every circle');
// 2 shave: SQ then hold R2 and sweep each site
ok(g.stage === 'shave' && g.pct < 100, 'shave starts below 100% (hair on)');
tick(g, { sq: true });
for (const s of g.sites) for (let y = s.rect.y0 + 4, dir = 1; y < s.rect.y1 + 20; y += 22, dir = -dir) { goto(g, dir > 0 ? s.rect.x0 - 20 : s.rect.x1 + 20, y, { r2: 1 }); goto(g, dir > 0 ? s.rect.x1 + 20 : s.rect.x0 - 20, y, { r2: 1 }); }
waitStage(g, 'gel'); ok(did(g, 'shave'), 'shave reaches 100% after clearing the site areas');
// 3 gel
tick(g, { sq: true });
for (const s of g.sites) for (let y = s.rect.y0 + 4, dir = 1; y < s.rect.y1 + 20; y += 22, dir = -dir) { goto(g, dir > 0 ? s.rect.x0 - 20 : s.rect.x1 + 20, y); goto(g, dir > 0 ? s.rect.x1 + 20 : s.rect.x0 - 20, y); }
waitStage(g, 'scalpel'); ok(did(g, 'gel'), 'gel reaches 100%');
// 4 scalpel: cut a site only half way -> not done, then fully
const s0 = g.sites[0], mid = (s0.rect.y0 + s0.rect.y1) / 2, w = s0.rect.x1 - s0.rect.x0;
goto(g, s0.rect.x0 - 10, mid); tick(g, { sq: true }); goto(g, s0.rect.x0 + w * 0.4, mid); tick(g, { sq: true });
ok(s0.cutDone < 0.9 && g.pct < 100, 'a short cut is not 100%: ' + s0.cutDone.toFixed(2));
ok(!g.circles.some(c => g.objVisible(c)), 'objects stay hidden before the cut');
for (const s of g.sites) { const m = (s.rect.y0 + s.rect.y1) / 2; if (s.cutAxis === 'x') { goto(g, s.rect.x0 - 10, m); tick(g, { sq: true }); goto(g, s.rect.x1 + 10, m); tick(g, { sq: true }); } else { const cx = (s.rect.x0 + s.rect.x1) / 2; goto(g, cx, s.rect.y0 - 10); tick(g, { sq: true }); goto(g, cx, s.rect.y1 + 10); tick(g, { sq: true }); } }
waitStage(g, 'inject'); ok(did(g, 'scalpel'), 'cutting side to side reaches 100%'); ok(g.circles.some(c => g.objVisible(c)), 'the cut reveals foreign objects');
// 5 inject
for (const c of g.circles) { goto(g, c.x, c.y); tick(g, { sq: true }); for (let i = 0; i < 400 && g.st.needle; i++) tick(g, { r2: 1 }); if (g.st.needle) tick(g, { sq: true }); }
waitStage(g, 'extract'); ok(did(g, 'inject'), 'injecting every circle reaches 100%');
// 6 extract: wrong direction hurts, too fast hurts, slow and straight works
const oc = g.circles.find(c => c.hasObject); goto(g, oc.x, oc.y);
let p0 = g.pain; for (let i = 0; i < 60; i++) tick(g, { r2: 1, mx: -Math.cos(oc.objAng), my: -Math.sin(oc.objAng) }); ok(g.pain > p0 && g.bleed > 0, 'pulling the wrong way adds pain and bleeding');
tick(g, { circle: true }); goto(g, oc.x, oc.y); let p1 = g.pain; for (let i = 0; i < 40; i++) tick(g, { r2: 1 }); ok(g.pain === p1 && oc.pulled === 0, 'not dragging does nothing and costs nothing');
p1 = g.pain; for (let i = 0; i < 30; i++) tick(g, { r2: 1, mx: Math.cos(oc.objAng), my: Math.sin(oc.objAng) }); ok(g.pain > p1, 'too fast adds pain');
g.pain = 0; g.bleed = 0; g.health = 100;
for (const c of g.circles.filter(q => q.hasObject)) { goto(g, c.x, c.y); for (let i = 0; i < 4000 && c.hasObject; i++) tick(g, { r2: 1, mx: 0.5 * Math.cos(c.objAng), my: 0.5 * Math.sin(c.objAng) }); tick(g, { circle: true }); }
waitStage(g, 'syringe'); ok(did(g, 'extract') && g.circles.every(c => !c.hasObject), 'extracting everything slowly reaches 100%'); ok(g.circles.some(c => c.woundMark), 'an extracted object leaves a wound area');
// 7 syringe
for (const c of g.circles.filter(q => q.poison > 0)) { goto(g, c.x, c.y); tick(g, { sq: true }); for (let i = 0; i < 600 && g.st.needle; i++) tick(g, { r2: 1 }); if (g.st.needle) tick(g, { sq: true }); }
waitStage(g, 'suture'); ok(did(g, 'syringe'), 'syringe reaches 100%');
// 8 suture: stitches that all stay on one side are refused; a zigzag covers 80%
const s1 = g.sites[0]; goto(g, s1.rect.x0 + 6, s1.rect.y0 + 4); tick(g, { sq: true }); goto(g, s1.rect.x0 + 20, s1.rect.y0 + 4); let pn = g.pain; tick(g, { x: true }); ok(g.pain > pn && s1.stitches.length === 0, 'a stitch that does not cross the wound is refused');
for (const s of g.sites) {
  const ax = s.cutAxis, lo = ax === 'x' ? s.rect.x0 : s.rect.y0, hi = ax === 'x' ? s.rect.x1 : s.rect.y1, a0 = ax === 'x' ? s.rect.y0 + 3 : s.rect.x0 + 3, a1 = ax === 'x' ? s.rect.y1 - 3 : s.rect.x1 - 3;
  const at = (u, v) => (ax === 'x' ? [u, v] : [v, u]); let side = 0; let [px, py] = at(lo + 4, a0); goto(g, px, py); tick(g, { sq: true });
  for (let u = lo + 4; u <= hi; u += 8) { side ^= 1; const [x, y] = at(u, side ? a1 : a0); goto(g, x, y); tick(g, { x: true }); }
}
waitStage(g, 'bandage'); ok(did(g, 'suture'), 'zigzag stitches covering over 80% reach 100%');
// 9 bandage
tick(g, { sq: true }); for (const s of g.sites) for (let y = s.rect.y0; y < s.rect.y1 + 60; y += 55) for (let x = s.rect.x0; x < s.rect.x1 + 90; x += 100) { goto(g, x, y); tick(g, { x: true }); }
waitStage(g, 'x'); ok(did(g, 'bandage'), 'bandage covering the whole wound reaches 100%');
for (let i = 0; i < 200 && g.status === 'run'; i++) tick(g);
ok(g.status === 'done' && g.final && g.final.stars >= 1 && g.results.length === 9, 'operation completes with a score: ' + JSON.stringify(g.final));
// helpers / options
const easy = new SurgeryGame(data.patients[0], Object.assign({}, data.difficulties[0]), 7); ok(easy.circles.every(c => c.found) && easy.stage === 'shave', 'easy: sites are shown and there are fewer stages');
const bald = new SurgeryGame(data.patients[2], Object.assign({}, data.difficulties[0], { stages: ['shave', 'gel'] }), 3); ok(bald.stage === 'shave' && bald.st.ended && bald.pct === 100, 'no hair: shaving is already 100%');
const med = Object.assign({}, data.difficulties[1], { timed: true, idealTime: 1, failMult: 2, stages: ['shave'] }); const tg = new SurgeryGame(data.patients[0], med, 5); tick(tg, { sq: true }); for (let i = 0; i < 400; i++) tick(tg); ok(tg.status === 'failed', 'timed stage: far too slow = fail');
const t2 = new SurgeryGame(data.patients[0], Object.assign({}, med, { idealTime: 30, failMult: 3 }), 5); tick(t2, { sq: true }); for (let i = 0; i < 600; i++) tick(t2); ok(t2.status === 'run' && t2.st.elapsed > 9, 'timer only starts with the first action');
const more = new SurgeryGame(data.patients[0], Object.assign({}, hard, { sites: [3, 3], circles: [5, 5] }), 9), few = new SurgeryGame(data.patients[0], Object.assign({}, hard, { sites: [1, 1], circles: [2, 2] }), 9); ok(more.circles.length > few.circles.length, 'harder = more circles');
const pz = new SurgeryGame(data.patients[0], Object.assign({}, hard, { poisonChance: 1, poisonAmount: 3, objectChance: 0 }), 9); ok(pz.circles.every(c => c.poison > 1.5 && !c.hasObject), 'poison amount is configurable');
ok(clipSeg(0, 5, 10, 5, { x0: 2, y0: 0, x1: 8, y1: 10 })[0] === 0.2 && clipSeg(0, 20, 10, 20, { x0: 2, y0: 0, x1: 8, y1: 10 }) === null, 'segment clipping');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
