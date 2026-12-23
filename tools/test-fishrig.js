// FishRig checks with a stubbed THREE:  node tools/test-fishrig.js
const fs = require('fs'), path = require('path'); const root = path.join(__dirname, '..');
global.window = global; let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
class V3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } multiplyScalar(k) { this.x *= k; this.y *= k; this.z *= k; return this; } sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; } }
class O3 { constructor() { this.children = []; this.position = new V3(); this.scale = new V3(1, 1, 1); this.rotation = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }; this.userData = {}; } add(c) { c.parent = this; this.children.push(c); } }
class Geo { constructor() { this.userData = {}; } }
global.THREE = { Group: O3, Mesh: class extends O3 { constructor(g, m) { super(); this.geometry = g; this.material = m; } }, SphereGeometry: Geo, ConeGeometry: Geo, ShapeGeometry: Geo, Shape: class { moveTo() { } lineTo() { } closePath() { } },
  Color: class { }, DoubleSide: 2, FrontSide: 0, MeshLambertMaterial: class { }, Box3: class { setFromObject() { return this; } getSize(v) { v.set(1, 1, 1); } getCenter(v) { v.set(0, 0, 0); } }, Vector3: V3 };
const ev = (f) => eval(fs.readFileSync(path.join(root, 'js', f), 'utf8'));
ev('fishrig.js'); const FR = window.FishRig;
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/fishrig.json'), 'utf8'));
ev('fishrig_fallback.js'); ok(JSON.stringify(window.FISHRIG_FALLBACK) === JSON.stringify(data), 'fishrig fallback in sync with data/fishrig.json');
ok(JSON.stringify(data.skeletons) === JSON.stringify(FR.defaults()), 'data/fishrig.json matches the built-in skeleton');
const fish = JSON.parse(fs.readFileSync(path.join(root, 'data/fishing.json'), 'utf8')).fish;
for (const f of fish) {
  const r = FR.build(f.rig), b = r.bones;
  ok(['root', 'head', 'jaw', 'lipU', 'lipL', 'body1', 'body2', 'body3', 'tail1', 'tail2', 'tailfin', 'dorsal', 'pectL', 'pectR'].every(k => b[k]), f.id + ': all bones exist');
  let meshes = 0; const walk = (o) => { if (o.geometry) meshes++; o.children.forEach(walk); }; walk(r.group); ok(meshes >= 20, f.id + ': ' + meshes + ' meshes');
  ok(b.tail1.parent === b.body3 && b.head.parent === b.body1 && b.lipL.parent === b.jaw, f.id + ': bones are nested (bending propagates)');
  // swim: bend grows toward the tail
  let maxHead = 0, maxTail = 0, maxFin = 0; for (let i = 0; i < 200; i++) { FR.animate(r, 0.02, { swim: 1 }); maxHead = Math.max(maxHead, Math.abs(b.head.rotation.y)); maxTail = Math.max(maxTail, Math.abs(b.tail2.rotation.y)); maxFin = Math.max(maxFin, Math.abs(b.tailfin.rotation.y)); }
  ok(maxTail > maxHead * 3 && maxFin >= maxTail, f.id + ': tail bends more than the head (' + maxHead.toFixed(2) + ' < ' + maxTail.toFixed(2) + ' < ' + maxFin.toFixed(2) + ')');
  FR.animate(r, 0.01, { gape: 1 }); ok(b.jaw.rotation.z < -0.4 && b.lipU.rotation.z > 0, f.id + ': mouth opens'); FR.animate(r, 0.01, { gape: 0 }); ok(Math.abs(b.jaw.rotation.z) < 1e-9, f.id + ': mouth closes');
  FR.animate(r, 0.01, { swim: 0 }); ok(Math.abs(b.tail2.rotation.y) < 1e-9, f.id + ': swim 0 = straight');
}
const a = FR.build({ length: 0.3, height: 0.05, width: 0.04 }), c = FR.build({ length: 1.2, height: 0.4, width: 0.3 });
ok(Math.abs(c.bones.tail2.position.x / a.bones.tail2.position.x - 4) < 1e-6 && Math.abs(c.bones.head.position.y / a.bones.head.position.y - 8) < 1e-6, 'same skeleton, different sizes');
const circ = FR.build({}); FR.circle(circ, 0.5, 0, 0, 0, 1, 1, {}); ok(isFinite(circ.group.position.x) && isFinite(circ.group.rotation.y), 'circle swimming path');
process.exit(fails ? 1 : 0);
