// Walkable surface shapes: slopes, slope corners and stairs.
//
// These tiles occupy one grid cell but are not flat. Gameplay asks this module how high the
// surface is at a point inside the cell, and the tile mesh is built from the same functions, so
// what you see is exactly what you stand on.
//
// Coordinates: a block is a unit cell centred on its grid position. A point inside it is described
// by (dx, dz), its offset from the cell centre in world axes. The block's rotation (snapped to
// quarter turns) maps that to local coordinates a, b in [0, 1]:
//
//   rotation 0: a grows towards world +X, b grows towards world +Z.
//   rotation 90 turns the tile the same way the editor's rotate command turns any other tile.
//
// Surface height h is measured up from the BOTTOM of the cell (0 = flat with the bottom, 1 = the top),
// so a player standing on it has pos.y = blockY + h (a full block top gives blockY + 1).
//
//   slope       h = a                       rises towards local +X (a plain ramp)
//   corner_out  h = 1 - max(a, b)           a hip corner: high at the (a=0, b=0) corner, falls away
//                                           on both sides. Joins two slopes around a convex corner,
//                                           for example the corners of a pyramid built around a cube.
//   corner_in   h = 1 - min(a, b)           a valley corner: high along the a=0 and b=0 edges, low at
//                                           the (a=1, b=1) corner. Joins two slopes at a concave corner.
//   stairs      h = ceil(a * n) / n         n flat steps rising towards local +X
//
// Every edge of every shape lines up with its neighbours when they are rotated to meet, which is
// what lets slopes and corners be chained into a continuous surface.
window.SurfaceEngine = (() => {
  const SHAPES = ['slope', 'corner_out', 'corner_in', 'stairs'];
  const MODES = ['walk', 'slide'];
  const DEFAULT_STEPS = 4;

  function normalizeSpec(raw, meta = null) {
    if (!raw || typeof raw !== 'object') return null;
    const shape = String(raw.shape || '');
    if (!SHAPES.includes(shape)) return null;
    const mode = MODES.includes(raw.mode) ? raw.mode : 'walk';
    const pick = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
    let steps = pick(meta && meta.steps);
    if (!Number.isFinite(steps)) steps = pick(raw.steps);
    if (!Number.isFinite(steps)) steps = DEFAULT_STEPS;
    steps = Math.max(2, Math.min(16, Math.round(steps)));
    return { shape, mode, steps };
  }

  // Surfaces only exist in quarter turns; any other angle is snapped to the nearest one.
  function quarterTurns(rotationDeg) {
    const deg = Number(rotationDeg) || 0;
    return ((Math.round(deg / 90) % 4) + 4) % 4;
  }

  const COS = [1, 0, -1, 0];
  const SIN = [0, 1, 0, -1];

  // World offset from the cell centre -> local (a, b) in [0, 1].
  function toLocal(dx, dz, rotationDeg) {
    const q = quarterTurns(rotationDeg);
    const c = COS[q];
    const s = SIN[q];
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    return {
      a: Math.max(0, Math.min(1, lx + 0.5)),
      b: Math.max(0, Math.min(1, lz + 0.5))
    };
  }

  function localHeight(spec, a, b) {
    switch (spec.shape) {
      case 'slope': return a;
      case 'corner_out': return 1 - Math.max(a, b);
      case 'corner_in': return 1 - Math.min(a, b);
      case 'stairs': return Math.min(spec.steps, Math.floor(a * spec.steps) + 1) / spec.steps;
      default: return 1;
    }
  }

  // Surface height (0..1 above the cell bottom) at a world offset from the cell centre.
  function heightAt(spec, dx, dz, rotationDeg = 0) {
    if (!spec) return 1;
    const { a, b } = toLocal(dx, dz, rotationDeg);
    return localHeight(spec, a, b);
  }

  // Direction (world X/Z) a ball would roll on the surface, i.e. the downhill direction, with a
  // length equal to how steep the ground is there (0 flat, ~1 for a 45 degree slope).
  function downhillAt(spec, dx, dz, rotationDeg = 0) {
    if (!spec) return { x: 0, z: 0 };
    const e = 0.04;
    const x0 = Math.max(-0.5, dx - e), x1 = Math.min(0.5, dx + e);
    const z0 = Math.max(-0.5, dz - e), z1 = Math.min(0.5, dz + e);
    const gx = (heightAt(spec, x1, dz, rotationDeg) - heightAt(spec, x0, dz, rotationDeg)) / Math.max(1e-6, x1 - x0);
    const gz = (heightAt(spec, dx, z1, rotationDeg) - heightAt(spec, dx, z0, rotationDeg)) / Math.max(1e-6, z1 - z0);
    return { x: -gx, z: -gz };
  }

  // ---- mesh ---------------------------------------------------------------------------------

  function cornerHeights(spec) {
    return {
      h00: localHeight(spec, 0, 0),
      h10: localHeight(spec, 1, 0),
      h01: localHeight(spec, 0, 1),
      h11: localHeight(spec, 1, 1)
    };
  }

  // Solid with a planar-per-triangle top, built as flat-shaded triangles. The top is split along
  // the (a=0,b=0)-(a=1,b=1) diagonal, which is exactly where corner_out / corner_in crease, so the
  // mesh matches localHeight() everywhere.
  function buildSolidGeometry(spec) {
    const { h00, h10, h01, h11 } = cornerHeights(spec);
    const P = (a, b, h) => [a - 0.5, h - 0.5, b - 0.5];
    const B = (a, b) => [a - 0.5, -0.5, b - 0.5];
    const t00 = P(0, 0, h00), t10 = P(1, 0, h10), t01 = P(0, 1, h01), t11 = P(1, 1, h11);
    const b00 = B(0, 0), b10 = B(1, 0), b01 = B(0, 1), b11 = B(1, 1);
    const pos = [];

    const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    // Adds a triangle wound so that its normal points along `hint`; degenerate triangles are skipped.
    const tri = (p, q, r, hint) => {
      const n = cross(sub(q, p), sub(r, p));
      if (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) < 1e-9) return;
      const flip = (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2]) < 0;
      if (flip) pos.push(...p, ...r, ...q); else pos.push(...p, ...q, ...r);
    };

    // top (two triangles split on the a=b diagonal)
    tri(t00, t10, t11, [0, 1, 0]);
    tri(t00, t11, t01, [0, 1, 0]);
    // bottom
    tri(b00, b10, b11, [0, -1, 0]);
    tri(b00, b11, b01, [0, -1, 0]);
    // sides: edge a=0 (-X), a=1 (+X), b=0 (-Z), b=1 (+Z)
    tri(b00, t00, t01, [-1, 0, 0]); tri(b00, t01, b01, [-1, 0, 0]);
    tri(b10, t10, t11, [1, 0, 0]); tri(b10, t11, b11, [1, 0, 0]);
    tri(b00, t00, t10, [0, 0, -1]); tri(b00, t10, b10, [0, 0, -1]);
    tri(b01, t01, t11, [0, 0, 1]); tri(b01, t11, b11, [0, 0, 1]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return geo;
  }

  function shade(color, factor) {
    const r = Math.min(255, Math.round(((color >> 16) & 255) * factor));
    const g = Math.min(255, Math.round(((color >> 8) & 255) * factor));
    const b = Math.min(255, Math.round((color & 255) * factor));
    return (r << 16) | (g << 8) | b;
  }

  // Group of meshes centred on the cell, filling [-0.5, 0.5] on every axis.
  function buildGroup(spec, color = 0x94a3b8) {
    const group = new THREE.Group();
    if (!spec) return group;
    if (spec.shape === 'stairs') {
      const n = spec.steps;
      for (let i = 0; i < n; i++) {
        const h = (i + 1) / n;
        const geo = new THREE.BoxGeometry(1 / n, h, 1);
        const mat = new THREE.MeshLambertMaterial({ color: i % 2 ? shade(color, 0.92) : color });
        const m = new THREE.Mesh(geo, mat);
        m.position.set(-0.5 + (i + 0.5) / n, -0.5 + h / 2, 0);
        group.add(m);
      }
      return group;
    }
    const mat = new THREE.MeshLambertMaterial({ color });
    const mesh = new THREE.Mesh(buildSolidGeometry(spec), mat);
    group.add(mesh);
    return group;
  }

  return {
    SHAPES,
    MODES,
    DEFAULT_STEPS,
    normalizeSpec,
    quarterTurns,
    heightAt,
    downhillAt,
    buildGroup,
    buildSolidGeometry
  };
})();
