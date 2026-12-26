/* Elements - fire and water (update 40).
 * Every block can be burnable or not. A placed block carries: burn (burning state) and wetUntil (wetness timer).
 * Defaults come from tiles.json -> metadata.burn {flammable, time, into}, else DEFAULTS below; the L3 menu overrides per block
 * (meta.props.burnable / burnTime / burnsInto). The rules are pure: the world is reached through an adapter, see tools/test-elements.js.
 */
(function (root) {
  'use strict';
  const CFG = { spreadAfter: 1.2, spreadEvery: 0.9, wetTime: 10, dampTime: 3, contactEvery: 0.6, contactDamage: 8 };
  const DEFAULTS = {
    wood: { time: 6, into: 'ash' }, dry_wood: { time: 4, into: 'ash' }, leaves: { time: 2.5 }, crate: { time: 5 }, ladder: { time: 4 },
    vines: { time: 3 }, thorns: { time: 3 }, bamboo_stalk: { time: 3 }, short_grass: { time: 1.5 }, tall_grass: { time: 2 },
    chair: { time: 4 }, bench: { time: 4 }, stool: { time: 4 }, scenery_crate: { time: 4 }, scenery_chest: { time: 5 }
  };
  // info(type) -> metadata.burn from the tileset, or null
  function flagsOf(b, info) {
    if (!b) return { flammable: false, time: 0, into: '' };
    const type = String(b.type).replace(/^trap_/, ''), md = (info && info(type)) || null, m = (md && md.burn) || null, d = DEFAULTS[type] || null;
    const p = (b.meta && b.meta.props) || {};
    let flammable = m && m.flammable !== undefined ? !!m.flammable : md && md.burnable !== undefined ? !!md.burnable : !!d;
    if (p.ov && p.ov.burnable !== undefined) flammable = !!p.ov.burnable;
    if (p.burnable !== undefined) flammable = !!p.burnable;
    return {
      flammable,
      time: Number(p.burnTime) || Number(m && m.time) || (d && d.time) || 4,
      into: p.burnsInto !== undefined ? p.burnsInto : (m && m.into !== undefined ? m.into : (d && d.into) || '')
    };
  }
  const NEAR = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

  // world = { get(x,y,z), remove(b), place(x,y,z,type), info(type), liquid(x,y,z), onStart(b), onStop(b), onChange(before) }
  function create(world) {
    const burning = new Set();
    let now = 0;
    const key = (x, y, z) => Math.round(x) + ',' + Math.round(y) + ',' + Math.round(z);
    const damp = new Map();   // cell -> time until which nothing can ignite there (keeps a doused fire tile / burnt-out cell wet)
    const flags = (b) => flagsOf(b, world.info);
    const isWet = (b) => !!b && (b.wetUntil || 0) > now;
    const nextToWater = (b) => !!world.liquid && NEAR.some(([x, y, z]) => world.liquid(b.x + x, b.y + y, b.z + z));
    function ignite(b) {
      if (!b || b.burn || isWet(b) || !flags(b).flammable) return false;
      const f = flags(b);
      b.burn = { t: 0, dur: f.time, next: CFG.spreadAfter, into: f.into };
      burning.add(b); world.onStart && world.onStart(b);
      return true;
    }
    function stop(b) { if (!b.burn) return; b.burn = null; burning.delete(b); world.onStop && world.onStop(b); }
    // water on one cell: puts fire out, soaks the block, and removes a plain 'fire' tile
    function douse(x, y, z) {
      const b = world.get(x, y, z); let put = false;
      damp.set(key(x, y, z), now + CFG.dampTime);
      if (!b) return false;
      if (b.burn) { stop(b); put = true; }
      b.wetUntil = now + CFG.wetTime;
      if (b.type === 'fire') { world.onChange && world.onChange(b); world.remove(b); put = true; }
      return put;
    }
    function splash(x, y, z, radius) {
      const r = Math.max(0, Math.ceil(radius || 1)); let n = 0;
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
        if (Math.hypot(dx, dy, dz) > (radius || 1) + 0.25) continue;
        if (douse(Math.round(x) + dx, Math.round(y) + dy, Math.round(z) + dz)) n++;
      }
      return n;
    }
    function igniteAt(x, y, z) { return ignite(world.get(x, y, z)); }
    // is there flame in this cell (a burning block or a fire tile)?
    function flameAt(x, y, z) { const b = world.get(x, y, z); return !!(b && (b.burn || b.type === 'fire')); }
    function tick(dt) {
      now += dt;
      for (const b of Array.from(burning)) {
        if (!b.burn) { burning.delete(b); continue; }
        if (world.get(b.x, b.y, b.z) !== b) { stop(b); continue; }        // removed / moved by something else
        if (nextToWater(b) && b.burn.t > 0.5) { stop(b); b.wetUntil = now + CFG.wetTime; continue; }
        const s = b.burn; s.t += dt; s.next -= dt;
        if (s.next <= 0) {
          s.next = CFG.spreadEvery;
          for (const [x, y, z] of NEAR) {
            const n = world.get(b.x + x, b.y + y, b.z + z);
            if (n && !((damp.get(key(n.x, n.y, n.z)) || 0) > now) && !nextToWater(n)) ignite(n);
          }
        }
        if (s.t >= s.dur) {
          const into = s.into, x = b.x, y = b.y, z = b.z;
          stop(b); world.onChange && world.onChange(b); world.remove(b);
          if (into) world.place(x, y, z, into);
        }
      }
    }
    function clear() { for (const b of Array.from(burning)) stop(b); damp.clear(); }
    return { ignite, igniteAt, douse, splash, flameAt, tick, stop, clear, flags, isWet, burning, now: () => now };
  }
  const api = { create, flagsOf, CFG, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Elements = api;
})(typeof window !== 'undefined' ? window : this);
