'use strict';

/* ChunkMesh - greedy mesher for the static part of a level.
 * Cubes of one type are turned into a few big quads: only faces that touch air (or a non-opaque tile) are kept and neighbouring faces on
 * the same plane are merged into rectangles, exactly like the voxel objects are merged.  The world keeps one mesh per (16x16x16 chunk, type);
 * when a tile is placed or broken only the chunks it touches are meshed again (see WorldEngine "merge mode").
 *   mesh(cells, opaque) -> { positions, normals, indices, quads, tris }
 *     cells:  array of [x, y, z] integer cube centres (all the same type)
 *     opaque: (x, y, z) -> true when the neighbour cell hides a face (a solid opaque cube)
 * Pure logic, no THREE, so it is unit-tested in Node (tools/test-chunkmesh.js). */
(() => {
  const SIZE = 16;
  const chunkOf = (v) => Math.floor(v / SIZE);
  const chunkKey = (x, y, z) => chunkOf(x) + ',' + chunkOf(y) + ',' + chunkOf(z);

  function mesh(cells, opaque) {
    const positions = [], normals = [], indices = [];
    let quads = 0;
    for (let a = 0; a < 3; a++) {
      const ua = (a + 1) % 3, va = (a + 2) % 3;
      for (const s of [1, -1]) {
        const slices = new Map();
        for (const c of cells) {
          const n = [c[0], c[1], c[2]]; n[a] += s;
          if (opaque(n[0], n[1], n[2])) continue;
          let sl = slices.get(c[a]); if (!sl) slices.set(c[a], sl = new Map());
          sl.set(c[ua] + ',' + c[va], [c[ua], c[va]]);
        }
        for (const [slice, faces] of slices) {
          const done = new Set(), list = Array.from(faces.values()).sort((p, q) => (p[1] - q[1]) || (p[0] - q[0]));
          for (const [u, v] of list) {
            if (done.has(u + ',' + v)) continue;
            let w = 1; while (faces.has((u + w) + ',' + v) && !done.has((u + w) + ',' + v)) w++;
            let h = 1, ok = true;
            while (ok) { for (let i = 0; i < w; i++) if (!faces.has((u + i) + ',' + (v + h)) || done.has((u + i) + ',' + (v + h))) { ok = false; break; } if (ok) h++; }
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) done.add((u + i) + ',' + (v + j));
            const base = positions.length / 3, plane = slice + 0.5 * s, u0 = u - 0.5, u1 = u + w - 0.5, v0 = v - 0.5, v1 = v + h - 0.5;
            for (const [pu, pv] of [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]) {
              const p = [0, 0, 0]; p[a] = plane; p[ua] = pu; p[va] = pv; positions.push(p[0], p[1], p[2]);
              const nn = [0, 0, 0]; nn[a] = s; normals.push(nn[0], nn[1], nn[2]);
            }
            if (s > 0) indices.push(base, base + 1, base + 2, base, base + 2, base + 3); else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
            quads++;
          }
        }
      }
    }
    return { positions, normals, indices, quads, tris: indices.length / 3 };
  }
  const api = { SIZE, chunkOf, chunkKey, mesh };
  if (typeof window === 'undefined') { module.exports = api; return; }
  window.ChunkMesh = api;
})();
