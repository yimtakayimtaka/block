/* PerfTools - strip the expensive parts out of a model: textures (painted / pattern / sticker shapes) and hand edited meshes.
 * Works on the studio's shape list (prims); tiles go through TileStore.toPrims / fromPrims. Pure, so tools/test-perftools.js runs it in Node. */
(function () {
  'use strict';
  const hasTex = (p) => !!(p && (p.decal || (p.tex && (p.tex.lib || p.tex.png))));
  // changes the list in place; returns how many shapes were changed or removed
  function removeTextures(prims) {
    let n = 0;
    for (let i = prims.length - 1; i >= 0; i--) {
      const p = prims[i];
      if (p.decal) { prims.splice(i, 1); n++; continue; }   // a sticker is nothing but a texture
      if (p.tex !== undefined) { if (hasTex(p)) n++; delete p.tex; delete p.faceTarget; delete p.keyColor; delete p.cutout; }
    }
    return n;
  }
  // an edited mesh becomes the plain box that surrounds it
  function simplifyMeshes(prims) {
    let n = 0; const D = Math.PI / 180;
    for (const p of prims) {
      if (p.type !== 'mesh' || !Array.isArray(p.verts) || !p.verts.length) continue;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const v of p.verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
      const s = typeof p.scale === 'number' ? p.scale : 1, r = p.rot || [0, 0, 0];
      let c = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2 * s);
      // the box centre turns with the shape (same order as three.js XYZ: z first, then y, then x)
      const turn = (v, a, i, j) => { const x = v[i], y = v[j], C = Math.cos(a), S = Math.sin(a); v[i] = x * C - y * S; v[j] = x * S + y * C; };
      turn(c, r[2] * D, 0, 1); turn(c, r[1] * D, 2, 0); turn(c, r[0] * D, 1, 2);
      const round = (x) => Math.round(x * 10000) / 10000;
      p.type = 'box'; p.pos = (p.pos || [0, 0, 0]).map((v, k) => round(v + c[k])); p.size = [0, 1, 2].map(k => round(Math.max(0.02, (hi[k] - lo[k]) * s))); p.scale = 1;
      delete p.verts; delete p.faces; delete p.tex; delete p.faceTarget; n++;
    }
    return n;
  }
  // tile definition (data.parts) <-> the same two operations
  function onTile(tile, op) {
    const { prims, keep } = window.TileStore.toPrims(tile), n = op(prims);
    if (n) tile.data.parts = window.TileStore.fromPrims(prims, keep);
    return n;
  }
  const api = { removeTextures, simplifyMeshes, onTile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.PerfTools = api;
})();
