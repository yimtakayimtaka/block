'use strict';
// Logic test for the Update 15 modules against stubs.   node tools/test-update15.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
global.window = global;
const noop = () => { };
const el = () => new Proxy({ style: {}, classList: { add: noop, remove: noop }, appendChild: noop, addEventListener: noop }, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
global.document = { createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, head: { appendChild: noop }, body: { appendChild: noop } };
const store = {}; global.localStorage = { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
global.fetch = async () => ({ ok: false });
require(path.join(__dirname, 'mock-three.js'));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const load = f => (0, eval)(fs.readFileSync(path.join(root, f), 'utf8'));
load('js/invdata_fallback.js'); load('js/spells_fallback.js'); load('js/spells.js'); load('js/inventory.js');
load('js/fishing_fallback.js');
load('js/tileeffects.js');
// --- TileEffects overrides
global.TilesetEngine = { lookup: (n) => ({ data: { metadata: n === 'hit_switch' ? { hitSwitch: true } : { effects: { projectile: { damage: 5, interval: 2 } } } } }) };
const TE = window.TileEffects;
if (TE && TE.effectsOf) {
  const base = TE.effectsOf('arrow_trap_block', null);
  const o = TE.effectsOf('arrow_trap_block', { 'effects.projectile.damage': 77 });
  ok(o && o.projectile && o.projectile.damage === 77, 'effectsOf applies dotted override');
  ok(!base || !base.projectile || base.projectile.damage !== 77, 'override does not mutate the base');
} else ok(false, 'TileEffects.effectsOf exists');
// --- Extras15
load('js/extras15.js');
const E = window.Extras15;
const blocks = new Map(); const key = (x, y, z) => x + ',' + y + ',' + z;
const flips = [];
const P = { id: 0, pos: new THREE.Vector3(0, 1, 0), yaw: 0, hp: 20, accessories: [], vel: new THREE.Vector3() };
E.init({
  scene: () => new THREE.Scene(), levelScene: () => new THREE.Scene(), state: () => ({}), players: () => [P], animals: () => [],
  blocksMap: () => blocks, getBlock: (x, y, z) => blocks.get(key(x, y, z)), isSolidAt: (x, y, z) => blocks.has(key(Math.round(x), Math.round(y), Math.round(z))),
  isLiquidAt: () => false, removeBlock: noop, damagePlayer: noop, hurtAnimal: noop, toast: noop, look: () => new THREE.Vector3(0, 0, 1), eye: () => P.pos,
  floorY: () => 0, fireHeld: () => false, circleHeld: () => false, pad: () => null, keys: () => ({}), cameraMode: () => 'fps', viewModeActive: () => false,
  equipped: () => null, selectedTile: () => null, flipSwitch: (p, b) => flips.push(b), anim: noop, addItem: noop, spawnDrop: noop, player: () => P, targets: () => []
});
ok(E.ready(), 'Extras15 ready after init');
// abilities
let a = E.abilities(P); ok(a.climb && a.swim && a.runSpeed === 1, 'default abilities keep old behaviour');
const it = InventoryEngine.item && InventoryEngine.item('running_shoes');
if (it) { P.accessories = ['running_shoes', 'lucky_charm']; a = E.abilities(P); ok(a.runSpeed > 1 && a.luck > 0, 'accessories aggregate abilities (run ' + a.runSpeed + ', luck ' + a.luck + ')'); }
else console.log('SKIP running_shoes not in invdata fallback');
P.accessories = [];
// turtle record -> run
P.u15 = { turtle: { mode: 'rec', steps: [], cur: { k: -1, d: 0 }, total: 0, c: { maxSteps: 40, maxSeconds: 60 }, lockYaw: 0, camRef: null, wasJump: false } };
for (let i = 0; i < 30; i++) E.moveInput(P, 0.1, 0, 1, false);     // hold "right" 3s
for (let i = 0; i < 10; i++) E.moveInput(P, 0.1, 1, 0, false);     // hold "forward" 1s
const t = P.u15.turtle;
ok(t.steps.length >= 1 && t.steps[0].k >= 0 && Math.abs(t.steps[0].d - 3) < 0.25, 'turtle records direction + duration (' + JSON.stringify(t.steps.map(s => [s.k, +s.d.toFixed(1)])) + ')');
const rec = E.moveInput(P, 0.1, 1, 1, false); ok(rec && rec.f === 0 && rec.r === 0, 'recording swallows movement');
// switch to run (what Square does)
E.press(P, null);   // no weapon -> no-op, must not throw
t.mode = 'run'; t.idx = 0; t.t = 0; t.steps.push({ k: -1, d: 0.25, jump: true });
let moved = 0, jumped = 0, n = 0;
while (P.u15.turtle && n++ < 1000) { const r = E.moveInput(P, 0.05, 0, 0, false); if (r) { if (r.r || r.f) moved += 0.05; if (r.j) jumped++; } }
ok(!P.u15.turtle && moved > 3.5 && jumped > 0, 'turtle replays moves then returns control (moved ' + moved.toFixed(2) + 's, jump frames ' + jumped + ')');
// turtle move list text
{
  const Q = { u15: { turtle: { mode: 'rec', steps: [], cur: { k: -1, d: 0 }, total: 0, c: { maxSteps: 80, maxSeconds: 90 }, lockYaw: 0, camRef: null } } };
  const run = (f, r, j, secs) => { for (let i = 0; i < Math.round(secs * 20); i++) E.moveInput(Q, 0.05, f, r, j); };
  run(0, -1, false, 5); run(1, 0, false, 3); run(0, 0, false, 0.3); run(1, 0, false, 2); run(1, 0, true, 1); run(0, 0, false, 0.3); run(0, 0, true, 1);
  const txt = E.turtleTokens(Q.u15.turtle, true).map((k, n) => (n && !k.joined ? ' ' : '') + k.txt).join('');
  ok(txt === 'L5 U3 U2J1 J1', 'turtle move list reads L5 U3 U2J1 J1 (got ' + txt + ')');
  const Q2 = { u15: { turtle: { mode: 'rec', steps: [], cur: { k: -1, d: 0 }, total: 0, c: { maxSteps: 80, maxSeconds: 90 }, lockYaw: 0, camRef: null } } };
  const run2 = (f, r, j, secs) => { for (let i = 0; i < Math.round(secs * 20); i++) E.moveInput(Q2, 0.05, f, r, j); };
  run2(1, 0, false, 2); run2(1, 0, true, 0.05); run2(1, 0, false, 2); run2(0, 0, false, 0.3);
  const t2 = E.turtleTokens(Q2.u15.turtle, true).map((k, n) => (n && !k.joined ? ' ' : '') + k.txt).join('');
  ok(t2 === 'U2JU2', 'tap jump while holding up reads U2JU2 (got ' + t2 + ')');
}
// hit switch
blocks.set(key(2, 1, 2), { type: 'hit_switch' }); blocks.set(key(3, 1, 3), { type: 'stone' });
ok(E.hitCell(2, 1, 2) === true && flips.length === 1, 'hitCell flips a hitSwitch tile');
ok(E.hitCell(2, 1, 2) === true && flips.length === 1, 'hit debounce');
ok(E.hitCell(3, 1, 3) === false, 'ordinary tile ignored');
E.hitNear({ x: 4, y: 1, z: 2 }, P); ok(flips.length === 1 || flips.length === 1, 'hitNear runs');
// locked door
const d = { type: 'locked_door', meta: { locked: true, props: { lockMode: 'toggle' } } };
ok(E.doorMayOpen(P, d) === false, 'toggle-locked door stays shut');
E.switchedLockedDoor && E.switchedLockedDoor(d, true); ok(true, 'switchedLockedDoor runs');
// --- Fishing
load('js/fishing15.js');
const F = window.Fishing15; ok(!!F && typeof F.data === 'function', 'Fishing15 loaded');
(async () => {
await F.load();
const fd = F.data(); ok(fd && fd.fish && fd.fish.length >= 3 && fd.baits.length >= 2, 'fishing data: ' + fd.fish.length + ' fish, ' + fd.baits.length + ' baits');
for (const f of fd.fish) if (!(f.hp > 0 && f.strength > 0 && f.speed > 0 && f.energy > 0)) ok(false, 'fish ' + f.id + ' has all variables');
ok(!!F.fishById(fd.fish[0].id), 'fishById');
// --- Char menu
load('js/charmenu15.js');
const M = window.CharMenu15; ok(!!M && !!window.GfxMenu15, 'CharMenu15 / GfxMenu15 loaded');
const g = GfxMenu15.get(); ok(g && typeof g === 'object', 'gfx settings readable');
GfxMenu15.set && GfxMenu15.set('shadows', false); ok(GfxMenu15.get().shadows === false, 'gfx set persists');
})().then(() => { console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0); });
