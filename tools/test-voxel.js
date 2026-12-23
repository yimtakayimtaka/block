const V = (global.window = {}, require('../js/voxel.js'));
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const m = V.newModel(4, 4, 4, 0.5);
const put = (x, y, z, c) => m.voxels.push([x, y, z, c]);
for (let x = 0; x < 3; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 2; z++) put(x, y, z, '#ff0000');   // 3x2x2 red block
put(3, 3, 3, '#ff0000');                                                                                      // detached red voxel
put(0, 2, 0, '#00ff00');                                                                                      // green on top of red
const comps = V.components(V.toMap(m));
ok(comps.length === 3, 'components: block + lone red + green = 3 (got ' + comps.length + ')');
const prims = V.toPrims(m);
ok(prims.length === 3 && prims.every(p => p.type === 'mesh'), 'one mesh prim per group');
const block = prims.find(p => p.color === '#ff0000' && p.faces.length > 1);
ok(block.faces.length === 6, 'solid cuboid merges to 6 faces (got ' + block.faces.length + ')');
ok(block.verts.length === 8, 'cuboid has 8 verts');
const lone = prims.find(p => p.color === '#ff0000' && p !== block);
ok(lone.faces.length === 6, 'single voxel = 6 faces');
// outward winding: normal of every face points away from the centroid
let good = true;
for (const p of prims) {
  const c = [0, 1, 2].map(i => p.verts.reduce((s, v) => s + v[i], 0) / p.verts.length);
  for (const f of p.faces) {
    const a = p.verts[f[0]], b = p.verts[f[1]], d = p.verts[f[2]];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (n[0] * (a[0] - c[0]) + n[1] * (a[1] - c[1]) + n[2] * (a[2] - c[2]) <= 0) good = false;
  }
}
ok(good, 'all faces wind outward');
// L shape merges into fewer faces than 1 per voxel face
const l = V.newModel(3, 3, 3, 1); for (const q of [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0]]) l.voxels.push(q.concat('#0000ff'));
const lp = V.toPrims(l); ok(lp.length === 1 && lp[0].faces.length === 10, 'L shape: 1 group, 10 faces (got ' + lp[0].faces.length + ')');
// hollow cube has inner faces
const h = V.newModel(3, 3, 3, 1); for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) if (!(x === 1 && y === 1 && z === 1)) h.voxels.push([x, y, z, '#fff']);
ok(V.toPrims(h)[0].faces.length === 12, 'cube with hole: 6 outer + 6 inner faces (got ' + V.toPrims(h)[0].faces.length + ')');
// resize drops voxels outside
V.resize(m, 2, 2, 2); ok(m.voxels.every(v => v[0] < 2 && v[1] < 2 && v[2] < 2), 'resize clips');
// ray traversal
{
  const filled = new Set(['2,0,2']); const f = (x, y, z) => filled.has(x + ',' + y + ',' + z);
  const r = V.raycast([2.5, 5, 2.5], [0, -1, 0], [5, 5, 5], f);
  ok(r && r.solid && r.cell.join() === '2,0,2' && r.prev.join() === '2,1,2', 'ray from above hits voxel, prev is the cell above');
  const g = V.raycast([0.5, 5, 0.5], [0, -1, 0], [5, 5, 5], f);
  ok(g && !g.solid && g.ground.join() === '0,0', 'ray into empty column lands on the floor cell');
  ok(V.raycast([9, 9, 9], [1, 0, 0], [5, 5, 5], f) === null, 'ray missing the box = null');
  const s2 = V.raycast([-2, 0.5, 2.5], [1, 0, 0], [5, 5, 5], f);
  ok(s2 && s2.solid && s2.cell.join() === '2,0,2' && s2.prev.join() === '1,0,2', 'sideways ray enters the box and hits');
  const lay = V.raycast([2.5, 5, 2.5], [0, -1, 0], [5, 5, 5], (x, y, z) => y <= 0 && f(x, y, z), 0);
  ok(lay && lay.solid, 'layer limit still hits at layer 0');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
