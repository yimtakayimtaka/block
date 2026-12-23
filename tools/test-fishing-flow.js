// Integration test of the fishing flow with stubbed THREE / game context:  node tools/test-fishing-flow.js
const fs = require('fs'), path = require('path'); const root = path.join(__dirname, '..');
global.window = global; global.performance = global.performance || { now: Date.now };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
class V3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { return this.set(v.x, v.y, v.z); } clone() { return new V3(this.x, this.y, this.z); } sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; } multiplyScalar(k) { this.x *= k; this.y *= k; this.z *= k; return this; } setScalar(k) { return this.set(k, k, k); } lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; } normalize() { const l = Math.sqrt(this.lengthSq()) || 1; return this.multiplyScalar(1 / l); } lerpVectors(a, b, t) { return this.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t); } }
class O3 { constructor() { this.children = []; this.position = new V3(); this.scale = new V3(1, 1, 1); this.rotation = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }; this.userData = {}; this.parent = null; this.visible = true; } add(...c) { for (const x of c) { x.parent = this; this.children.push(x); } return this; } remove(x) { const i = this.children.indexOf(x); if (i >= 0) this.children.splice(i, 1); x.parent = null; } traverse(f) { f(this); this.children.forEach(c => c.traverse(f)); } }
class Geo { constructor() { this.userData = {}; this.attributes = { position: { setXYZ() { }, needsUpdate: false } }; } dispose() { } setFromPoints() { return this; } }
class Mesh extends O3 { constructor(g, m) { super(); this.geometry = g || new Geo(); this.material = m || { dispose() { } }; this.isMesh = true; } }
global.THREE = { Vector3: V3, Group: O3, Mesh, Line: Mesh, BufferGeometry: Geo, SphereGeometry: Geo, RingGeometry: Geo, ConeGeometry: Geo, ShapeGeometry: Geo,
  Shape: class { moveTo() { } lineTo() { } closePath() { } }, Color: class { constructor(c) { this.c = c; } }, DoubleSide: 2, FrontSide: 0,
  MeshLambertMaterial: class { dispose() { } }, MeshBasicMaterial: class { dispose() { } }, LineBasicMaterial: class { dispose() { } },
  Box3: class { setFromObject() { return this; } getSize(v) { v.set(1, 1, 1); } getCenter(v) { v.set(0, 0, 0); } } };
const ev = (f) => eval(fs.readFileSync(path.join(root, 'js', f), 'utf8'));
ev('ringgame.js'); ev('fishrig_fallback.js'); ev('fishrig.js'); ev('fishing_fallback.js'); ev('fishing15.js');
const rumbles = [], vib = []; Object.defineProperty(global, 'navigator', { value: { vibrate: (x) => vib.push(x), getGamepads: () => [] }, configurable: true });
const foods = JSON.parse(fs.readFileSync(path.join(root, 'data/foods.json'), 'utf8')).foods;
global.InventoryEngine = { data: { foods }, count: () => 0, remove() { } };
global.CharRig = { buildPrimsGroup: () => new O3() };
const scene = new O3(), toasts = [], added = []; let fire = false, circle = false; const keys = new Set();
const C = { scene: () => scene, toast: (p, m) => toasts.push(m), look: () => ({ x: 0, y: 0, z: 1 }), eye: () => new V3(0, 1.6, 0), fireHeld: () => fire, circleHeld: () => circle, keys: () => keys,
  addItem: (p, id) => added.push(id), spawnDrop() { }, cameraMode: () => 'fps', selectedTile: () => null, isLiquidAt: (x, y) => y <= 0, anim() { }, rumble: (p, a, ms) => rumbles.push([a, ms]) };
const F = window.Fishing15, R = window.RingGame;
const wd = { type: 'fishing', fishing: { castDistance: 14, maxWeight: 20, biteMin: 1, biteMax: 2, fakeDips: 2 } };
const only = (id) => { const d = JSON.parse(JSON.stringify(F.data())); d.any = { radius: 4, fish: [id] }; d.fish.forEach(f => { f.ring.interaction = f._lv || f.ring.interaction; }); F.setData(d); };
function newPlayer() { return { id: 0, pos: new V3(0, 1, 0), yaw: 0 }; }
const st = (p) => p.u15 && p.u15.fish && p.u15.fish.state;
function toBite(p) {
  fire = true; F.press(p, wd); for (let i = 0; i < 6; i++) F.update(p, 0.05, wd, null); fire = false; F.update(p, 0.05, wd, null);
  let n = 0; while (st(p) === 'wait' && n++ < 600) F.update(p, 0.05, wd, null); return st(p);
}
// a bot that hits the perfect middle of every zone with the right band / angle
function play(p, opts) {
  const fsx = p.u15.fish; let n = 0; opts = opts || {};
  while (st(p) === 'fight' && n++ < 20000) {
    const r = fsx.ring, z = R.zoneAt(r, r.theta); let pad = { axes: [0, 0], buttons: [] }, press = false;
    const next = r.zones.find(q => !q.res && q.a1 > r.theta - 1);
    if (next && !opts.skip) {
      const aim = next, bands = aim.bands, mag = R.DEF.stickDead + ((aim.want + 0.5) / bands) * (R.DEF.stickSat - R.DEF.stickDead);
      const cen = (r.dir * (aim.a0 + aim.a1) / 2) * Math.PI / 180;
      if (r.p.interaction >= 2 && r.theta > aim.a0 - 20) { pad.axes = r.p.interaction >= 3 ? [Math.sin(cen) * mag, -Math.cos(cen) * mag] : [0, -mag]; }
      if (z === aim && r.theta >= (aim.a0 + aim.a1) / 2) press = true;
    }
    F.update(p, 0.016, wd, pad); if (st(p) !== 'fight') break;
    if (press) F.press(p, wd);
  }
}
(async () => {
  await F.load(); F.init(C); await F.load();
  const p = newPlayer(); only('koi'); // interaction level 3
  ok(toBite(p) === 'bite', 'cast -> wait -> bite'); ok(rumbles.length > 0 && vib.length > 0, 'vibration on dips / bite (' + rumbles.length + ' rumbles)');
  F.press(p, wd); ok(st(p) === 'fight', 'press on bite -> hooked / fight'); const fsx = p.u15.fish;
  ok(fsx.ring.p.interaction === 3 && !!fsx.fishObj && !!fsx.fishObj.rig, 'level 3 ring + fish skeleton swimming round the float');
  const html = F.hud(p, wd); ok(/Fish power/.test(html) && /<svg/.test(html), 'HUD shows the fish power meter and ring');
  // missing a section makes the fish regain power
  fsx.hp = 50; const before = fsx.hp; let n = 0; while (fsx.hp <= before && n++ < 5000 && st(p) === 'fight') F.update(p, 0.016, wd, { axes: [0, 0], buttons: [] });
  ok(fsx.hp > before, 'a missed section: fish power rises (' + before + ' -> ' + fsx.hp.toFixed(1) + ')');
  fsx.hp = 100; fsx.misses = 0; play(p);
  ok(st(p) === 'show', 'bot with right timing, band and angle catches it (state ' + st(p) + ')');
  ok(!!fsx.showObj && !fsx.fishObj && toasts.every(t => !/Caught a/.test(t)) && added.length === 0, 'catch card: model shown, item not in the bag yet');
  ok(/kg/.test(F.hud(p, wd)) && /Koi/i.test(F.hud(p, wd)), 'catch card shows name and weight');
  F.update(p, 0.3, wd, null); F.press(p, wd); ok(st(p) === 'show', 'too early to dismiss');
  F.update(p, 0.6, wd, null); F.press(p, wd); ok(p.u15.fish === null && added[0] === 'fish_koi' && toasts.some(t => /Caught a Golden Koi/.test(t)), 'Square after the card: item added, fishing ends');
  // wrong angle at level 3 loses the section
  only('koi'); const q = newPlayer(); toBite(q); F.press(q, wd); const f2 = q.u15.fish; const zz = f2.ring.zones[0]; f2.ring.theta = (zz.a0 + zz.a1) / 2;
  const h0 = f2.hp; const cen = (f2.ring.dir * (zz.a0 + zz.a1) / 2 + 150) * Math.PI / 180;
  F.update(q, 0.0001, wd, { axes: [Math.sin(cen), -Math.cos(cen)], buttons: [] }); F.press(q, wd); ok(f2.hp > h0 - 1e-9 && /wrong spot/.test(f2.lastTxt), 'pointing the stick at the wrong place = lost section, fish recovers');
  F.reset(q); // circle cancels and winds the hook back in
  const c = newPlayer(); only('minnow'); toBite(c); F.press(c, wd); ok(st(c) === 'fight', 'minnow hooked (level 1)');
  circle = true; F.update(c, 0.016, wd, null); ok(st(c) === 'retract', 'Circle -> hook retracts to the rod'); circle = false;
  for (let i = 0; i < 40 && c.u15.fish; i++) F.update(c, 0.016, wd, null); ok(c.u15.fish === null && toasts.some(t => /Hook back|let the fish go/.test(t)), 'hook is back on the rod, line removed');
  ok(scene.children.length === 0, 'scene is clean after every fishing session (' + scene.children.length + ' objects left)');
  // level 1: stick ignored
  const d = newPlayer(); only('minnow'); toBite(d); F.press(d, wd); play(d); ok(st(d) === 'show', 'level 1 fish caught by timing alone');
  F.update(d, 1, wd, null); F.press(d, wd);
  // reverse ring still runs through the game code path
  const dd = JSON.parse(JSON.stringify(F.data())); dd.fish.forEach(f => { f.ring.reverse = true; }); F.setData(dd); only('trout'); const e = newPlayer(); toBite(e); F.press(e, wd); ok(e.u15.fish.ring.dir === -1, 'reverse flag reaches the fight ring'); play(e); ok(st(e) === 'show', 'reversed needle can still be played and caught');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('ERR', e); process.exit(2); });
