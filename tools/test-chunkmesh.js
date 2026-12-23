// node tools/test-chunkmesh.js - greedy meshing of static cubes
const assert = require('assert'), CM = require('../js/chunkmesh.js');
const setOf = (cells) => { const s = new Set(cells.map(c => c.join())); return (x, y, z) => s.has([x, y, z].join()); };
// one cube: 6 quads, 12 triangles (same as an instanced cube)
let c1 = [[0, 0, 0]], m = CM.mesh(c1, setOf(c1)); assert.strictEqual(m.quads, 6); assert.strictEqual(m.tris, 12);
// 8x8 floor, 1 thick: top + bottom are ONE quad each, 4 sides one quad each = 6 quads / 12 tris instead of 64 cubes x 12 = 768
const floor = []; for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) floor.push([x, 0, z]);
m = CM.mesh(floor, setOf(floor)); assert.strictEqual(m.quads, 6, 'floor merges to 6 quads'); assert.strictEqual(m.tris, 12);
// solid 4x4x4 block: only its surface remains - 6 quads
const cube = []; for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) for (let z = 0; z < 4; z++) cube.push([x, y, z]);
m = CM.mesh(cube, setOf(cube)); assert.strictEqual(m.quads, 6);
// remove an interior cell: 6 inner faces appear
const hole = cube.filter(c => !(c[0] === 1 && c[1] === 1 && c[2] === 1)); m = CM.mesh(hole, setOf(hole)); assert.strictEqual(m.quads, 12, '6 outer + 6 inner faces');
// a neighbouring opaque cell from another type hides the shared face
const a = [[0, 0, 0]], other = [[1, 0, 0]]; const both = new Set([...a, ...other].map(c => c.join())); m = CM.mesh(a, (x, y, z) => both.has([x, y, z].join())); assert.strictEqual(m.quads, 5);
// winding: every triangle's geometric normal matches the stored normal
const mm = CM.mesh(hole, setOf(hole)), P = mm.positions, N = mm.normals;
for (let i = 0; i < mm.indices.length; i += 3) {
  const [i0, i1, i2] = [mm.indices[i], mm.indices[i + 1], mm.indices[i + 2]], g = (k) => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]];
  const A = g(i0), B = g(i1), C = g(i2), e1 = B.map((v, k) => v - A[k]), e2 = C.map((v, k) => v - A[k]);
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  assert(n[0] * N[i0 * 3] + n[1] * N[i0 * 3 + 1] + n[2] * N[i0 * 3 + 2] > 0, 'winding faces the stored normal');
}
assert.strictEqual(CM.chunkKey(0, 0, 0), '0,0,0'); assert.strictEqual(CM.chunkKey(-1, 16, 15), '-1,1,0');
console.log('chunkmesh tests passed');
