/* Ballistics - pure flight maths (update 40): throw / arrow preview paths and ricochet balls. tools/test-elements.js */
(function (root) {
  'use strict';
  // same stepping as the game (velocity first, then position) so the preview lands where the shot lands
  function path(origin, vel, gravity, solid, opts) {
    const o = opts || {}, dt = o.dt || 1 / 60, max = o.time || 3;
    const p = { x: origin.x, y: origin.y, z: origin.z }, v = { x: vel.x, y: vel.y, z: vel.z }, pts = [Object.assign({}, p)];
    let hit = null;
    for (let t = 0; t < max; t += dt) {
      v.y -= gravity * dt;
      p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
      pts.push({ x: p.x, y: p.y, z: p.z });
      if (solid(Math.round(p.x), Math.round(p.y), Math.round(p.z))) { hit = { x: p.x, y: p.y, z: p.z }; break; }
      if (p.y < -6) break;
    }
    return { pts, hit, end: pts[pts.length - 1] };
  }
  // Is point p inside block b (a box turned by b.rotationDeg about Y, sized by b.tileScale)? Returns the face normal to bounce off, or null.
  // prev = where the ball was one step ago (decides which face it came through).
  function boxBounce(p, prev, b, radius) {
    const a = ((b.rotationDeg || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), h = 0.5 * (b.tileScale || 1) + (radius || 0);
    // three.js rotation.y = a maps local (x, z) to world (x c + z s, -x s + z c); this is the inverse
    const local = (q) => { const dx = q.x - b.x, dz = q.z - b.z; return { x: dx * c - dz * s, y: q.y - b.y, z: dx * s + dz * c }; };
    const l = local(p);
    if (Math.abs(l.x) >= h || Math.abs(l.y) >= h || Math.abs(l.z) >= h) return null;
    const q = local(prev);
    const over = { x: Math.abs(q.x) - h, y: Math.abs(q.y) - h, z: Math.abs(q.z) - h };
    let axis = over.x > over.y ? 'x' : 'y';
    if (over.z > over[axis]) axis = 'z';
    const sign = Math.sign(q[axis]) || 1;
    if (axis === 'y') return { x: 0, y: sign, z: 0 };
    return axis === 'x' ? { x: sign * c, y: 0, z: -sign * s } : { x: sign * s, y: 0, z: sign * c };
  }
  function reflect(v, n, keep) {
    const d = 2 * (v.x * n.x + v.y * n.y + v.z * n.z);
    const k = keep === undefined ? 1 : keep;
    return { x: (v.x - d * n.x) * k, y: (v.y - d * n.y) * k, z: (v.z - d * n.z) * k };
  }
  // one step of a bouncing ball. blockAt(x,y,z) -> block or null. Returns { pos, vel, hit: block|null }
  function stepBall(pos, vel, dt, blockAt, radius, keep) {
    let p = { x: pos.x, y: pos.y, z: pos.z }, v = { x: vel.x, y: vel.y, z: vel.z }, hit = null;
    const n = Math.max(1, Math.ceil(Math.hypot(v.x, v.y, v.z) * dt / 0.15));
    for (let i = 0; i < n; i++) {
      const q = { x: p.x + v.x * dt / n, y: p.y + v.y * dt / n, z: p.z + v.z * dt / n };
      let normal = null;
      const cx = Math.round(q.x), cy = Math.round(q.y), cz = Math.round(q.z);
      for (let dx = -1; dx <= 1 && !normal; dx++) for (let dy = -1; dy <= 1 && !normal; dy++) for (let dz = -1; dz <= 1 && !normal; dz++) {
        const b = blockAt(cx + dx, cy + dy, cz + dz);
        if (!b) continue;
        const nn = boxBounce(q, p, b, radius);
        if (nn && v.x * nn.x + v.y * nn.y + v.z * nn.z < 0) { normal = nn; hit = b; }
      }
      if (normal) v = reflect(v, normal, keep); else p = q;
    }
    return { pos: p, vel: v, hit };
  }
  const api = { path, boxBounce, reflect, stepBall };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ballistics = api;
})(typeof window !== 'undefined' ? window : this);
