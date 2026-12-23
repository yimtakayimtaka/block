// Body-part hit detection / damage / car-mount posing:  node tools/test-bodyparts.js
const fs = require('fs'), path = require('path'); const root = path.join(__dirname, '..');
global.window = global; global.fetch = undefined;
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
eval(fs.readFileSync(path.join(root, 'js/bodyparts.js'), 'utf8')); const BP = window.BodyParts;
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/bodyparts.json'), 'utf8'));
eval(fs.readFileSync(path.join(root, 'js/bodyparts_fallback.js'), 'utf8')); ok(JSON.stringify(window.BODYPARTS_FALLBACK) === JSON.stringify(data), 'bodyparts fallback in sync');
const skels = JSON.parse(fs.readFileSync(path.join(root, 'data/char_skeletons.json'), 'utf8')).skeletons;
const fb = eval('(' + fs.readFileSync(path.join(root, 'js/chardata_fallback.js'), 'utf8').replace(/^[^]*?window\.CHAR_DATA_FALLBACK = /, '').replace(/;\s*$/, '') + ')');
ok(JSON.stringify(fb['char_skeletons.json'].skeletons.find(s => s.id === 'humanoid').bones.map(b => b.tag)) === JSON.stringify(skels.find(s => s.id === 'humanoid').bones.map(b => b.tag)), 'skeleton tags are in the fallback too');
// a rig at rest pose: translation-only world matrices
function restRig(id, at) {
  const sk = skels.find(s => s.id === id), bones = {}, world = {};
  for (const b of sk.bones) { const pp = b.parent ? world[b.parent] : at; world[b.id] = [pp[0] + b.pos[0], pp[1] + b.pos[1], pp[2] + b.pos[2]]; bones[b.id] = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, world[b.id][0], world[b.id][1], world[b.id][2], 1] } }; }
  return { skeleton: sk, bones, root: { updateMatrixWorld() { } } };
}
const H = restRig('humanoid', [0, 0, 0]);
const shot = (rig, y, x, dir) => BP.hit(rig, [x || 0, y, 3], [x || 0, y, dir === undefined ? -3 : dir]);   // along -z through the body
ok(BP.hasVolumes(H), 'humanoid has tagged bones');
ok(shot(H, 1.4).tag === 'head', 'shot at head height -> head (' + (shot(H, 1.4) || {}).tag + ')');
ok(shot(H, 0.85).tag === 'torso', 'shot at chest height -> torso (' + (shot(H, 0.85) || {}).tag + ')');
ok(/^[lr]leg$/.test((shot(H, 0.15, -0.16) || {}).tag), 'shot low beside the middle -> a leg (' + (shot(H, 0.15, -0.16) || {}).tag + ')');
ok((shot(H, 0.9, -0.43) || {}).tag === 'larm', 'shot at x = -0.43 -> left arm');
ok((shot(H, 0.9, 0.43) || {}).tag === 'rarm', 'shot at x = +0.43 -> right arm');
ok(shot(H, 1.4, 1.5) === null && shot(H, 3, 0) === null, 'shots that pass beside / above miss');
ok(BP.hit(H, [0, 1.4, 50], [0, 1.4, -50]).tag === 'head', 'very fast projectile (100 m step) does not tunnel through');
const first = BP.hit(H, [0, 1.4, 3], [0, 1.4, -3]); ok(first.s < 0.49 && first.point[2] > 0, 'hit point is on the near side of the path (s ' + first.s.toFixed(2) + ')');
ok(shot(H, 0.15, -0.16).tag !== 'head', 'feet are not the head');
// damage
const d = (t) => BP.damage(20, t).amount;
ok(d('head') === 40 && d('torso') === 20 && d('pelvis') === 20 && d('lleg') === 10 && d('rarm') === 10 && d('tail') === 10, 'damage 20 -> head 40, torso / pelvis 20, limbs 10');
ok(BP.damage(1, 'lleg').amount === 1 && BP.damage(0, 'head').amount === 0, 'a hit always does at least 1; zero stays zero');
ok(BP.damage(20, 'head').label === 'Head' && BP.damage(20, 'zzz').group === 'limb', 'labels and unknown tags');
// animals
const Q = restRig('quadruped', [0, 0, 0]);
ok(shot(Q, 0.9, 0.0).tag !== undefined && BP.hit(Q, [0, 0.8, 3], [0, 0.8, -3]).tag === 'head', 'quadruped: shot along the spine axis meets the head first (' + BP.hit(Q, [0, 0.8, 3], [0, 0.8, -3]).tag + ')');
ok(BP.hit(Q, [3, 0.62, 0], [-3, 0.62, 0]).tag === 'torso', 'quadruped: broadside -> body');
ok(/leg$/.test(BP.hit(Q, [3, 0.2, 0.3], [-3, 0.2, 0.3]).tag), 'quadruped: low broadside -> a leg');
// scaled (animal) rigs keep working: radius follows the matrix scale
const Qs = restRig('quadruped', [0, 0, 0]); for (const k in Qs.bones) { const e = Qs.bones[k].matrixWorld.elements; e[0] = e[5] = e[10] = 2; e[12] *= 2; e[13] *= 2; e[14] *= 2; }
ok(BP.volumes(Qs)[0].r > BP.volumes(Q)[0].r * 1.9, 'capsule radius follows the world scale');
// tags guessed from bone names for skeletons without tags
const NT = { skeleton: { bones: [{ id: 'head', pos: [0, 1, 0] }, { id: 'armL', pos: [-.4, 1, 0] }, { id: 'legFR', pos: [.2, .5, .3] }, { id: 'tail', pos: [0, .5, -.3] }, { id: 'foo', pos: [0, 0, 0] }] }, bones: {}, root: { updateMatrixWorld() { } } };
NT.skeleton.bones.forEach(b => { NT.bones[b.id] = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, b.pos[0], b.pos[1], b.pos[2], 1] } }; });
ok(BP.volumes(NT).map(v => v.tag).join() === 'head,larm,rleg,tail', 'untagged skeleton: tags guessed from bone names');
// segment maths
ok(Math.abs(BP.segSeg([0, 0, 0], [1, 0, 0], [0.5, 1, -1], [0.5, 1, 1]).d - 1) < 1e-9, 'segment distance');
// ---- car mounts: seat (pelvis) / pedals (foot) / wheel (hand) pose a character
function mount(tag, x, y, z) { return [x, y, z]; }
const yaw = 0.7, cw = (v) => [v[0] * Math.cos(yaw) + v[2] * Math.sin(yaw), v[1], -v[0] * Math.sin(yaw) + v[2] * Math.cos(yaw)];   // car-local -> world for a car heading `yaw`
const M = { pelvis: [cw([0, 0.72, -0.2])], foot: [cw([-0.14, 0.5, 0.12]), cw([0.14, 0.5, 0.12])], hand: [cw([-0.22, 1.02, 0.28]), cw([0.22, 1.02, 0.28])] };
const rig = { skeleton: skels.find(s => s.id === 'humanoid'), bones: {}, root: { position: { set(x, y, z) { this.x = x; this.y = y; this.z = z; } }, rotation: { y: 0 } } };
for (const b of rig.skeleton.bones) rig.bones[b.id] = { rotation: { x: 9, y: 0, z: 0 } };
ok(BP.poseSeated(rig, M, yaw) === true, 'poseSeated runs');
const pos = (id) => rig.skeleton.bones.find(b => b.id === id).pos, Rx = (v, a) => [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];
function tip(top, mid, len) { const h = pos(top), k = pos(mid), a = rig.bones[top].rotation.x, b = rig.bones[mid].rotation.x, u = Rx(k, a), l = Rx([0, -len, 0], a + b); return [h[0] + u[0] + l[0], h[1] + u[1] + l[1], h[2] + u[2] + l[2]]; }
const R0 = rig.root.position, local = (w) => { const dx = w[0] - R0.x, dz = w[2] - R0.z, c = Math.cos(-yaw), s = Math.sin(-yaw); return [dx * c + dz * s, w[1] - R0.y, -dx * s + dz * c]; };
ok(Math.abs(R0.x - M.pelvis[0][0]) < 1e-9 && Math.abs(R0.y - (0.72 - 0.42)) < 1e-9 && Math.abs(R0.z - M.pelvis[0][2]) < 1e-9 && rig.root.rotation.y === yaw, 'pelvis (hips) sit on the seat mount, facing the car');
const near = (tipv, targetWorld, what) => { const t = local(targetWorld); const e = Math.hypot(tipv[1] - t[1], tipv[2] - t[2]); ok(e < 1e-3, what + ' (error ' + e.toExponential(1) + ')'); };
near(tip('legL', 'kneeL', 0.2), M.foot[0], 'left foot reaches its pedal'); near(tip('legR', 'kneeR', 0.2), M.foot[1], 'right foot reaches its pedal');
near(tip('armL', 'elbowL', 0.32), M.hand[0], 'left hand reaches the wheel'); near(tip('armR', 'elbowR', 0.32), M.hand[1], 'right hand reaches the wheel');
ok(rig.bones.kneeL.rotation.x !== 9 && rig.bones.legL.rotation.x < 0, 'thighs swing forward (rotation.x ' + rig.bones.legL.rotation.x.toFixed(2) + ')');
// no pelvis mount -> untouched; no pedals -> a plain seated leg pose
const r2 = JSON.parse(JSON.stringify({ a: 1 })); ok(BP.poseSeated(rig, { pelvis: [], foot: [], hand: [] }, 0) === false, 'no seat mount: left alone');
BP.poseSeated(rig, { pelvis: [[0, 0.7, 0]], foot: [], hand: [] }, 0); ok(rig.bones.legL.rotation.x < -1 && rig.bones.kneeL.rotation.x > 1, 'seat only: legs fold into a sitting pose');
// unreachable target is clamped, not NaN
const far = BP.solveLimb(0.22, 0.2, 5, -5, 1); ok(isFinite(far.upper) && isFinite(far.lower), 'unreachable foot target stays finite');
// mounts() reads userData.tag from a group (tag aliases seat / pedal / wheel)
const mk = (tag, x, y, z) => ({ userData: { tag }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1] } });
const grp = { updateMatrixWorld() { }, traverse(f) { [mk('seat', 0, 1, 0), mk('pedal', 1, 1, 1), mk('wheel', 2, 2, 2), mk('head', 9, 9, 9), { userData: {}, matrixWorld: { elements: [] } }].forEach(f); } };
const mm = BP.mounts(grp); ok(mm.pelvis.length === 1 && mm.foot.length === 1 && mm.hand.length === 1, 'mounts(): seat / pedal / wheel aliases');
{ // tile parts keep their tag through the part editor round trip (TileStore.toPrims / fromPrims)
  global.localStorage = { getItem() { return null; }, setItem() { } }; eval(fs.readFileSync(path.join(root, 'js/tilestore.js'), 'utf8'));
  const TS = window.TileStore, tile = { name: 'car_x', data: { color: 0xff0000, parts: [{ shape: 'box', x: 1, y: 0.2, z: 1, px: 0, py: 0.7, pz: 0, tag: 'pelvis' }, { shape: 'cylinder', x: 0.1, y: 0.3, z: 0.1, px: 0.2, py: 0.5, pz: 0.3, tag: 'foot' }, { shape: 'box', x: 1, y: 1, z: 1, px: 0, py: 0, pz: 0 }] } };
  const r = TS.toPrims(tile), back = TS.fromPrims(r.prims, r.keep);
  ok(r.prims.map(p => p.tag).join() === 'pelvis,foot,' && back.map(p => p.tag).join() === 'pelvis,foot,', 'tile part tags survive the editor round trip');
}
process.exit(fails ? 1 : 0);
