// node tools/test-plantpots.js - a plant pot block grows its own plant, is rendered in the pot and survives save / restore
const assert = require('assert'), fs = require('fs'), path = require('path');
const { PlantSim } = require('../js/plantsim.js'); const D = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/plants.json'), 'utf8'));
const mk = () => ({ position: { set() { }, copy() { return this; }, add() { return this; }, multiplyScalar() { return this; } }, add(c) { (this.children = this.children || []).push(c); c.parent = this; }, remove(c) { this.children = this.children.filter(x => x !== c); c.parent = null; }, traverse(f) { f(this); (this.children || []).forEach(c => c.traverse && c.traverse(f)); }, quaternion: { setFromUnitVectors() { } }, rotation: {} });
class V3 { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; } multiplyScalar(k) { return new V3(this.x * k, this.y * k, this.z * k); } distanceTo(o) { return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); } clone() { return new V3(this.x, this.y, this.z); } sub(o) { return new V3(this.x - o.x, this.y - o.y, this.z - o.z); } add(o) { return new V3(this.x + o.x, this.y + o.y, this.z + o.z); } normalize() { return this; } copy(o) { Object.assign(this, o); return this; } }
class Obj { constructor() { this.position = new V3(0, 0, 0); this.quaternion = { setFromUnitVectors() { } }; this.rotation = {}; this.children = []; } add(c) { this.children.push(c); c.parent = this; } remove(c) { this.children = this.children.filter(x => x !== c); c.parent = null; } traverse(f) { f(this); this.children.forEach(c => c.traverse(f)); } }
const T = { Group: Obj, Mesh: class extends Obj { constructor(g, m) { super(); this.geometry = g; this.material = m; } }, CylinderGeometry: class { dispose() { } }, SphereGeometry: class { dispose() { } }, BoxGeometry: class { dispose() { } },
  MeshLambertMaterial: class { dispose() { } }, Color: class { constructor(c) { this.c = c; } lerp() { return this; } }, Vector3: V3 };
global.window = { PlantSim, THREE: T, addEventListener() { }, setTimeout }; global.THREE = T; global.document = { createElement() { return {}; } }; global.localStorage = { getItem() { return null; }, setItem() { } };
global.fetch = async () => ({ ok: true, json: async () => D }); global.performance = { now: () => 0 };
global.PlantSim = PlantSim; global.requestAnimationFrame = () => 0;
require('../js/plantgame.js');
(async () => {
  const P = global.window.Plants; await P.load();
  const b = { x: 3, y: 1, z: 4, type: 'plant_pot', meta: {} }, parent = new Obj(), list = [{ b }];
  P.potTick(0.1, list, parent); assert.strictEqual(parent.children.length, 0, 'empty pot draws nothing'); assert(/empty/.test(P.potLabel(b)));
  const e = P.potEntry(b); e.sim = new PlantSim(D, { plant: 'tomato', pot: D.pots[0].id, soil: D.soils[0].id, area: D.areas[0].id, depth: 0.4, seed: 5 }); e.sig = 'x';
  assert(/tomato/i.test(P.potLabel(b)) || /Tomato/.test(P.potLabel(b)), P.potLabel(b));
  for (let i = 0; i < 400; i++) { e.sim.water(30); P.potTick(1, list, parent); }
  assert.strictEqual(parent.children.length, 1, 'the plant is drawn in the pot'); assert(e.sim.t > 1, 'it grew in the world (t=' + e.sim.t.toFixed(1) + ')');
  assert(b.meta.pot && b.meta.pot.sim, 'saved in the block meta');
  // a second pot has its own plant
  const b2 = { x: 5, y: 1, z: 4, type: 'plant_pot', meta: {} }, e2 = P.potEntry(b2); assert(e2 !== e && !e2.sim);
  // editing pauses world growth
  const t0 = e.sim.t; e.editing = true; P.potTick(5, list, parent); assert.strictEqual(e.sim.t, t0);
  console.log('plant pot tests passed');
})().catch(e => { console.error(e); process.exit(1); });
