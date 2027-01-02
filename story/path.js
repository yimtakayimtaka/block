/* Pathfinding over the block grid, by what the walker can do. Pure - the game supplies block(x,y,z) -> {solid, liquid, climbable} or null.
 * A spot {x,y,z}: y is where the feet are (one above the block stood on). caps = { jump, swim, climb, fly, drop, climbHeight } */
(function () {
  'use strict';
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const key = (s) => s.x + ',' + s.y + ',' + s.z;
  const caps_ = (c) => Object.assign({ jump: 1, swim: false, climb: false, fly: false, drop: 3, climbHeight: 4 }, c || {});
  // what kind of standing place is it? 'floor' | 'water' | 'climb' | null
  function standing(block, x, y, z, c) {
    const at = block(x, y, z), head = block(x, y + 1, z), under = block(x, y - 1, z);
    if ((at && at.solid) || (head && head.solid)) return null;
    if ((at && at.liquid) || (under && under.liquid)) return c.swim || c.fly ? 'water' : null;
    if (under && under.solid) return 'floor';
    return c.fly && under !== undefined ? 'floor' : null;
  }
  // the places one step away
  function steps(block, from, caps) {
    const c = caps_(caps), out = [];
    for (const [dx, dz] of DIRS) {
      const x = from.x + dx, z = from.z + dz;
      const up = Math.max(c.jump ? Math.floor(c.jump) : 0, c.climb ? c.climbHeight : 0);
      for (let y = from.y + up; y >= from.y - c.drop; y--) {
        const kind = standing(block, x, y, z, c); if (!kind) continue;
        const rise = y - from.y; let how = kind === 'water' ? 'swim' : 'walk', cost = kind === 'water' ? 2 : 1;
        if (rise > 0) {
          if (rise <= c.jump) { how = 'jump'; cost += 0.5; }
          else { let ok = c.climb; for (let h = from.y; ok && h < y; h++) { const w = block(x, h, z); ok = !!(w && w.climbable); } if (!ok) continue; how = 'climb'; cost += rise; }
          let room = true; for (let h = from.y + 1; h <= y + 1; h++) { const b = block(from.x, h, from.z); if (b && b.solid) room = false; } if (!room) continue;
        } else if (rise < 0) {
          let room = true; for (let h = y + 2; h <= from.y + 1; h++) { const b = block(x, h, z); if (b && b.solid) room = false; } if (!room) continue;
          how = how === 'swim' ? how : 'drop';
        }
        out.push({ x, y, z, how, cost }); break;
      }
    }
    return out;
  }
  // Dijkstra / A* from start. goal(spot) stops early. limit = most movement points. blocked(spot) = somebody is there
  function search(block, start, opts) {
    const o = opts || {}, limit = o.limit == null ? Infinity : o.limit, max = o.maxNodes || 4000;
    const h = o.to ? (s) => Math.abs(s.x - o.to.x) + Math.abs(s.z - o.to.z) : () => 0;
    const s0 = { x: Math.round(start.x), y: Math.round(start.y), z: Math.round(start.z), cost: 0, how: 'start' };
    const seen = new Map([[key(s0), s0]]), open = [s0], done = new Set();
    let n = 0;
    while (open.length && n++ < max) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].cost + h(open[i]) < open[bi].cost + h(open[bi])) bi = i;
      const cur = open.splice(bi, 1)[0]; const k = key(cur); if (done.has(k)) continue; done.add(k);
      if (o.goal && o.goal(cur)) return { found: cur, seen };
      for (const nx of steps(block, cur, o.caps)) {
        if (o.blocked && o.blocked(nx)) continue;
        const cost = cur.cost + nx.cost, nk = key(nx), was = seen.get(nk);
        if (cost > limit || (was && was.cost <= cost)) continue;
        const node = { x: nx.x, y: nx.y, z: nx.z, how: nx.how, cost, from: cur }; seen.set(nk, node); open.push(node);
      }
    }
    return { found: null, seen };
  }
  const trail = (node) => { const out = []; for (let n = node; n; n = n.from) out.unshift({ x: n.x, y: n.y, z: n.z, how: n.how }); return out; };
  // path to a tile (any height), or null
  function find(block, start, to, opts) {
    const t = { x: Math.round(to.x), z: Math.round(to.z) };
    const r = search(block, start, Object.assign({}, opts, { to: t, goal: (s) => s.x === t.x && s.z === t.z && (to.y == null || s.y === Math.round(to.y)) }));
    return r.found ? trail(r.found) : null;
  }
  // every tile within `range` movement points: [{x,y,z,cost,path}]
  function reachable(block, start, range, opts) {
    const r = search(block, start, Object.assign({}, opts, { limit: range }));
    return Array.from(r.seen.values()).map(n => ({ x: n.x, y: n.y, z: n.z, cost: n.cost, path: trail(n) }));
  }
  // where along a path you are after travelling `d` steps: realistic hop arcs, climbing straight up, swimming low
  function along(path, d) {
    const i = Math.max(0, Math.min(path.length - 1, Math.floor(d))), a = path[i], b = path[i + 1];
    if (!b) return { x: a.x, y: a.y, z: a.z, how: 'stop', done: true, dx: 0, dz: 0 };
    const f = Math.max(0, d - i), lerp = (p, q, t) => p + (q - p) * t; let x = lerp(a.x, b.x, f), z = lerp(a.z, b.z, f), y = lerp(a.y, b.y, f);
    if (b.how === 'jump') y += Math.sin(f * Math.PI) * 0.6;
    else if (b.how === 'climb') { const up = Math.min(1, f / 0.7), over = Math.max(0, (f - 0.7) / 0.3); y = lerp(a.y, b.y, up); x = lerp(a.x, b.x, over); z = lerp(a.z, b.z, over); }
    else if (b.how === 'drop') { y = a.y + (b.y - a.y) * f * f; y += Math.sin(f * Math.PI) * 0.25; }
    else if (b.how === 'swim') y = lerp(a.y, b.y, f) - 0.45 + Math.sin(d * 6) * 0.06;
    return { x, y, z, how: b.how, done: false, dx: b.x - a.x, dz: b.z - a.z };
  }
  const API = { steps, search, find, reachable, trail, along, standing };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else window.PathFind = API;
})();
