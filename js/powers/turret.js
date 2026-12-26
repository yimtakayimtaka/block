/* Turret - the pure targeting rules (update 40). tools/test-elements.js */
(function (root) {
  'use strict';
  const DEFAULTS = { on: false, mode: 'auto', speed: 14, cooldown: 2, radius: 6, angleFrom: 0, angleTo: 360, power: 5, defence: 4, energy: 50, bullet: '', strong: [], weak: [] };
  const norm = (d) => ((d % 360) + 360) % 360;
  // is `deg` (relative to the way the block faces) inside from..to? A span of 360 or more = all round.
  function inArc(deg, from, to) {
    if (to - from >= 360) return true;
    const a = norm(deg - from), span = norm(to - from);
    return a <= span + 0.001;
  }
  const midAngle = (c) => (c.angleTo - c.angleFrom >= 360 ? 0 : c.angleFrom + norm(c.angleTo - c.angleFrom) / 2);
  const multiplier = (c, kind) => ((c.strong || []).includes(kind) ? 2 : (c.weak || []).includes(kind) ? 0.5 : 1);
  const damageTaken = (dmg, defence) => Math.max(1, (Number(dmg) || 0) - (Number(defence) || 0));
  // nearest target in range and arc
  function pick(block, c, targets, facingDeg) {
    let best = null, bd = Infinity;
    for (const t of targets) {
      const dx = t.pos.x - block.x, dz = t.pos.z - block.z, d = Math.hypot(dx, dz);
      if (d < 0.4 || d > c.radius || Math.abs(t.pos.y - block.y) > c.radius) continue;
      if (!inArc(Math.atan2(dx, dz) * 180 / Math.PI - facingDeg, c.angleFrom, c.angleTo)) continue;
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }
  const api = { DEFAULTS, inArc, midAngle, multiplier, damageTaken, pick };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Turret = api;
})(typeof window !== 'undefined' ? window : this);
