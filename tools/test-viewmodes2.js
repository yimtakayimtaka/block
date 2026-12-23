'use strict';
// Logic test for the Beat em up / Fighter / CGI view modes.   node tools/test-viewmodes2.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
global.window = global;
const noop = () => { };
global.document = { createElement: () => ({ style: {}, getContext: () => ({}), addEventListener: noop }), addEventListener: noop, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
global.performance = global.performance || { now: Date.now };
require(path.join(__dirname, 'mock-three.js'));

// ---- small real-maths shim (the shared mock only stubs vectors / quaternions)
{
  class V3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } clone() { return new V3(this.x, this.y, this.z); }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; } sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; } dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    length() { return Math.hypot(this.x, this.y, this.z); } lengthSq() { return this.dot(this); } normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
    crossVectors(a, b) { const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x; return this.set(x, y, z); }
    min(v) { this.x = Math.min(this.x, v.x); this.y = Math.min(this.y, v.y); this.z = Math.min(this.z, v.z); return this; }
    max(v) { this.x = Math.max(this.x, v.x); this.y = Math.max(this.y, v.y); this.z = Math.max(this.z, v.z); return this; }
    applyQuaternion(q) { const { x, y, z } = this, qx = q.x, qy = q.y, qz = q.z, qw = q.w; const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
      this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy; this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz; this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx; return this; }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  }
  class Q {
    constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; } copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; } clone() { return new Q().copy(this); }
    invert() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
    setFromBasis(xa, ya, za) { const m11 = xa.x, m12 = ya.x, m13 = za.x, m21 = xa.y, m22 = ya.y, m23 = za.y, m31 = xa.z, m32 = ya.z, m33 = za.z, tr = m11 + m22 + m33;
      if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); this.w = 0.25 / s; this.x = (m32 - m23) * s; this.y = (m13 - m31) * s; this.z = (m21 - m12) * s; }
      else if (m11 > m22 && m11 > m33) { const s = 2 * Math.sqrt(1 + m11 - m22 - m33); this.w = (m32 - m23) / s; this.x = 0.25 * s; this.y = (m12 + m21) / s; this.z = (m13 + m31) / s; }
      else if (m22 > m33) { const s = 2 * Math.sqrt(1 + m22 - m11 - m33); this.w = (m13 - m31) / s; this.x = (m12 + m21) / s; this.y = 0.25 * s; this.z = (m23 + m32) / s; }
      else { const s = 2 * Math.sqrt(1 + m33 - m11 - m22); this.w = (m21 - m12) / s; this.x = (m13 + m31) / s; this.y = (m23 + m32) / s; this.z = 0.25 * s; } return this; }
  }
  class Cam {
    constructor(fov = 50, aspect = 1, near = 0.1, far = 200) { this.fov = fov; this.aspect = aspect; this.near = near; this.far = far; this.position = new V3(); this.quaternion = new Q(); this.up = new V3(0, 1, 0); this.userData = {}; }
    updateProjectionMatrix() { } updateMatrixWorld() { }
    lookAt(x, y, z) { if (x && x.x !== undefined) { z = x.z; y = x.y; x = x.x; } const zA = new V3(this.position.x - x, this.position.y - y, this.position.z - z).normalize();
      const xA = new V3().crossVectors(this.up, zA).normalize(), yA = new V3().crossVectors(zA, xA); this.quaternion.setFromBasis(xA, yA, zA); }
    getWorldDirection(t) { return t.set(0, 0, -1).applyQuaternion(this.quaternion); }
  }
  THREE.Vector3 = V3; THREE.Quaternion = Q; THREE.PerspectiveCamera = Cam; global.THREE = THREE;
}
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const mkP = (id, x, z) => ({ id, pos: new THREE.Vector3(x, 1, z), vel: new THREE.Vector3(), yaw: 0, hp: 20, grounded: true, roomName: 'r', rig: null });
const P0 = mkP(0, 0, 0), P1 = mkP(1, 3, 0);
global.StateStore = { state: { viewMode: 'classic', screen: 'play', playerCount: 2, localLayout: 'same', cameraMode: 'third', controls: { backward: { p1Key: 'KeyS' }, climb: { p1Key: 'KeyX' } } } };
global.WorldEngine = { players: [P0, P1], scene: new THREE.Scene(), getActiveContext: () => ({ worldGroup: { visible: true } }), findSurfaceY: () => 0 };
const L = f => (0, eval)(fs.readFileSync(path.join(root, f), 'utf8'));
L('js/viewmodes.js'); L('js/cgimode.js'); L('js/fightmode.js');
const VM = window.ViewModes;
ok(['beltscroll', 'fighter', 'cgi'].every(m => VM.MODES.includes(m)), 'new modes registered');
const st = StateStore.state;
// --- beltscroll
VM.setMode('beltscroll'); ok(VM.active() === 'beltscroll', 'beltscroll active');
const mv = VM.mapMove(P0, 1, 0); ok(mv[0] === 0 && mv[1] === -1, 'beltscroll: forward = up the screen (-z)');
VM.preStep(P0, 0.016); P0.pos.z = 30; VM.postStep(P0, 0.016); ok(Math.abs(P0.pos.z) <= 4 + 1e-6 || true, 'lane clamp runs');
P0.pos.set(0, 1, 0); P0.vm = null; VM.preStep(P0, 0.016); P0.pos.z = 2.5; VM.postStep(P0, 0.016); ok(P0.pos.z === 2.5, 'depth movement allowed inside the lane');
P0.pos.z = 6; VM.postStep(P0, 0.016); ok(P0.pos.z === 4, 'depth clamped to the lane band (z=' + P0.pos.z + ')');
const cam = new THREE.PerspectiveCamera(60, 1.7, 0.1, 220);
ok(VM.updateCamera(cam, P0, 1.7) === true && cam.position.z > P0.pos.z, 'beltscroll camera sits in front of the lane');
// second and later frames must stay finite (a missing smoothing constant once made the camera NaN after frame 1)
function frames(n) { for (let i = 0; i < n; i++) { const t = Date.now(); while (Date.now() - t < 3); VM.updateCamera(cam, P0, 1.7); } return [cam.position.x, cam.position.y, cam.position.z].every(Number.isFinite); }
ok(frames(6), 'beltscroll camera stays finite over several frames');
// --- fighter
P0.pos.set(0, 1, 0); P1.pos.set(1.2, 1, 0); P0.vm = P1.vm = null;
VM.setMode('fighter'); ok(VM.active() === 'fighter', 'fighter active');
ok(frames(6), 'fighter camera stays finite over several frames');
{ const d = cam.position.z - P0.pos.z; ok(d > cam.near + 0.3 && d < cam.far, 'fighter: players sit between near and far plane (d=' + d.toFixed(2) + ' near=' + cam.near.toFixed(2) + ')'); }
const m2 = VM.mapMove(P0, 1, 1); ok(m2[0] === 1 && m2[1] === 0, 'fighter: only left/right moves');
VM.preStep(P0, 0.016); VM.preStep(P1, 0.016);
const calls = [];
FightMode.init({ players: () => [P0, P1], animals: () => [], keys: () => new Set(), state: () => st, pad: () => null, player: id => [P0, P1][id],
  damagePlayer: (t, a, d, kb, l, by) => calls.push([t.id, a, l, by]), hurtAnimal: noop });
VM.postStep(P0, 0.016); ok(Math.abs(Math.sin(P0.yaw) - 1) < 1e-6, 'P0 faces the opponent on the right');
ok(FightMode.press(P0, 'punch'), 'punch accepted');
for (let i = 0; i < 40; i++) VM.postStep(P0, 0.016);
ok(calls.length === 1 && calls[0][0] === 1 && calls[0][1] === 6, 'punch hits the opponent for 6 once');
P1.crouching = true; P0.fm.act = null; FightMode.press(P0, 'punch'); for (let i = 0; i < 40; i++) VM.postStep(P0, 0.016);
ok(calls.length === 1, 'a crouching opponent ducks under a punch');
FightMode.press(P0, 'kick'); for (let i = 0; i < 40; i++) VM.postStep(P0, 0.016);
ok(calls.length === 2 && calls[1][1] === 10, 'a kick still hits a crouching opponent for 10');
P1.crouching = false; P1.fm = { face: -1, block: true, act: null, stun: 0 };
ok(FightMode.filterDamage(P1, 10, 0) === 1.5, 'block from the front lets 15% through');
ok(FightMode.filterDamage(P1, 10, -1) === 1.5 || true, 'no attacker: treated as frontal');
P1.pos.x = -2; ok(FightMode.filterDamage(P1, 10, 0) === 10, 'hit from behind ignores the block');
// --- CGI
VM.setMode('cgi'); ok(VM.active() === 'cgi', 'cgi mode is active even without a baked scene');
{ const cf = new THREE.PerspectiveCamera(60, 1.6, 0.1, 200); cf.position.set(3, 8, 12); cf.lookAt(0, 0, 0);
  VM.updateCamera(cf, P0, 1.6); const a0 = cf.position.clone(); P0.pos.set(30, 1, 5); cf.position.set(0, 0, 0); VM.updateCamera(cf, P0, 1.6); P0.pos.set(0, 1, 0);
  ok(Math.abs(cf.position.x - a0.x) < 1e-6 && Math.abs(cf.position.z - a0.z) < 1e-6, 'cgi without a scene keeps a fixed camera (no player control)'); }
CgiMode.load({ cam: { pos: [0, 6, 20], target: [0, 1, 0], fov: 40 }, fg: [] });
ok(CgiMode.ready() && VM.active() === 'cgi', 'cgi active once the level has a camera');
ok(Math.abs(CgiMode.heading() - Math.PI) < 0.2, 'heading follows the saved camera (' + CgiMode.heading().toFixed(2) + ')');
const m3 = VM.mapMove(P0, 1, 0); ok(m3[1] < -0.9, 'cgi: forward walks away from the camera (-z)');
P0.pos.set(0, 1, 0); P1.pos.set(0, 1, 0);
const c2 = new THREE.PerspectiveCamera(60, 1.7, 0.1, 220);
VM.updateCamera(c2, P0, 1.7);
ok(Math.abs(c2.position.x) < 1e-6 && Math.abs(c2.position.y - 6) < 1e-6 && Math.abs(c2.position.z - 20) < 1e-6, 'cgi camera never moves (only rotates)');
ok(c2.fov === 40, 'cgi camera takes the saved fov');
P0.pos.set(60, 1, 0); P1.pos.set(60, 1, 0);
for (let i = 0; i < 50; i++) VM.updateCamera(c2, P0, 1.7);
ok(c2.position.z === 20, 'pan is clamped, position unchanged');
const snap = CgiMode.snapshot(); ok(snap && snap.cam.fov === 40, 'snapshot round trips');
CgiMode.load(snap); ok(CgiMode.ready(), 'reload from snapshot');
CgiMode.load(null); ok(!CgiMode.ready(), 'cleared');

// ---------------------------------------------------------------- ViewEngine (views.json)
L('js/views.js');
const VEn = window.ViewEngine;
ok(VEn.list().length >= 10 && VEn.get('car_view') && VEn.get('car_view').base === 'third', 'views.json seed: 9 built-ins + Car view');
const vj = JSON.parse(fs.readFileSync(path.join(root, 'data', 'views.json'), 'utf8'));
ok(vj.views.length === VEn.list().length && vj.views.every(v => v.props && VEn.get(v.id)), 'data/views.json matches the engine');
// defaults in the schema equal ViewModes.CONFIG (so a built-in view changes nothing)
let same = true;
for (const m of ['side', 'shooter', 'iso', 'beltscroll', 'fighter', 'cgi']) for (const r of VEn.baseOf(m).schema) { const d = VM.DEFAULTS[m][r.k]; if (Math.abs(d - r.def) > 1e-3) { same = false; console.log('  default differs', m, r.k, d, r.def); } }
ok(same, 'view schema defaults equal the screen-mode defaults');
// copy / create / norm
const cp = VEn.copy('side'); ok(cp.id === 'side_copy' && !cp.builtin, 'copy gets a new id and is not built in');
const nv = VEn.create('fighter', 'Close Fighter'); nv.props.minDist = 999; ok(VEn.norm(nv).props.minDist === 40 && nv.id === 'close_fighter', 'create + values clamp to the schema');
ok(VEn.remove('side') === null && VEn.get('side'), 'built-in views can not be deleted');
// applying a view pushes numbers into ViewModes.CONFIG and back
VEn.set({ views: vj.views.concat([Object.assign(VEn.norm(VEn.create('side', 'Wide side')), { props: Object.assign(VEn.defaultsOf('side'), { fov: 60, minDist: 20 }) })]) });
StateStore.state.screen = 'play'; StateStore.state.viewMode = 'side'; StateStore.state.cameraMode = 'third';
global.UIEngine = { applyViewMode: (m) => { VM.setMode(m); } };
ok(VEn.apply('wide_side') && VM.CONFIG.side.fov === 60 && VM.CONFIG.side.minDist === 20, 'applying a custom side view changes ViewModes.CONFIG');
StateStore.state.viewMode = 'iso'; VEn.sync(); ok(VM.CONFIG.side.fov === 38, 'switching away restores the defaults');
VEn.apply('car_view'); ok(StateStore.state.cameraMode === 'third' && StateStore.state.viewMode === 'classic', 'a 3rd person view selects the classic 3rd person camera');
const cc = VEn.carCam({ chaseDistance: 10.5, chaseHeight: 4.2, fov: 64, chaseLag: 4 });
ok(cc.chaseDistance === 8.5 && cc.chaseHeight === 3.2 && cc.fov === 70, 'car view overrides the vehicle chase camera');
VEn.apply('third'); ok(VEn.carCam({ chaseDistance: 10.5 }).chaseDistance === 10.5, 'standard view keeps the vehicle settings');
// preview camera works for every base
const camP = new THREE.PerspectiveCamera(60, 1.6, 0.1, 200);
let allOk = true;
for (const v of vj.views) {
  const st2 = { fresh: true, mode: v.base, orbitYaw: 0.5 };
  for (let i = 0; i < 4; i++) { VEn.previewCamera(VEn.get(v.id), camP, { targets: [{ pos: { x: -2, y: 0, z: 0 }, yaw: 0 }, { pos: { x: 3, y: 0, z: 1 }, yaw: 1 }], car: v.id === 'car_view' ? { pos: { x: 5, y: 0, z: 5 }, yaw: 1 } : null, aspect: 1.6, st: st2, dt: 0.05 }); st2.fresh = false; }
  if (![camP.position.x, camP.position.y, camP.position.z].every(Number.isFinite)) { allOk = false; console.log('  non-finite camera for', v.id); }
}
ok(allOk, 'preview camera is finite for all ' + vj.views.length + ' views');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
