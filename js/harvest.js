// Trees, logs and rocks on the map. Special objects keep a record of where they stand and which blocks are theirs, so an
// axe can fell a whole tree and a pickaxe can break a whole rock. Logic first (tools/test-harvest.js), effects below.
(function (root) {
  'use strict';
  const TAGS = [{ v: '', l: 'auto' }, { v: 'tree', l: '🌳 tree' }, { v: 'log', l: '🪵 log' }, { v: 'rock', l: '🪨 rock' }, { v: 'none', l: 'not harvestable' }];
  const TOOL = { tree: 'axe', log: 'axe', rock: 'pickaxe' };
  const DROP = { wood: 'wood', leaves: 'fiber', stone: 'stone', iron: 'scrap' };
  const WOOD = (t) => t === 'wood', LEAF = (t) => t === 'leaves', STONE = (t) => t === 'stone' || t === 'iron';
  const key = (x, y, z) => x + ',' + y + ',' + z;

  // the tag chosen for a saved object, otherwise worked out from its blocks
  function tagOf(obj) {
    if (obj && obj.tag) return obj.tag === 'none' ? '' : obj.tag;
    const b = (obj && obj.blocks) || [];
    if (!b.length) return '';
    if (b.some(c => WOOD(c.type)) && b.some(c => LEAF(c.type)) && b.every(c => WOOD(c.type) || LEAF(c.type))) return 'tree';
    if (b.length <= 8 && b.every(c => WOOD(c.type))) return 'log';
    if (b.length <= 40 && b.every(c => STONE(c.type))) return 'rock';
    return '';
  }
  const hitsNeeded = (rec, n) => (rec.tag === 'rock' ? Math.max(3, Math.min(8, Math.ceil(n / 2))) : rec.tag === 'log' ? 2 : 4);

  const store = new Map();   // level name -> records
  const list = (room) => { let l = store.get(room); if (!l) store.set(room, l = []); return l; };
  const alive = (rec, typeAt) => rec.cells.filter(c => typeAt(c.x, c.y, c.z) === c.type);
  function add(room, name, tag, cells) {
    const l = list(room), taken = new Set(cells.map(c => key(c.x, c.y, c.z)));
    for (let i = l.length - 1; i >= 0; i--) { l[i].cells = l[i].cells.filter(c => !taken.has(key(c.x, c.y, c.z))); if (!l[i].cells.length) l.splice(i, 1); }   // built over an older one
    if (!tag || !TOOL[tag] || !cells.length) return null;
    const rec = { name: name || tag, tag, cells: cells.map(c => ({ x: c.x, y: c.y, z: c.z, type: c.type })), hits: 0 };
    l.push(rec); return rec;
  }
  const addObject = (room, obj, origin) => add(room, obj.name, tagOf(obj), (obj.blocks || []).map(b => ({ x: Math.round(origin.x) + Math.round(b.dx || 0), y: Math.round(origin.y) + Math.round(b.dy || 0), z: Math.round(origin.z) + Math.round(b.dz || 0), type: b.type })));
  const remove = (room, rec) => { const l = list(room), i = l.indexOf(rec); if (i >= 0) l.splice(i, 1); };

  // trees that were never placed as objects (built into a level): a trunk with leaves on it, never a wooden wall
  function naturalTree(x, y, z, typeAt) {
    const start = typeAt(x, y, z);
    if (!WOOD(start) && !LEAF(start)) return null;
    let trunk = WOOD(start) ? { x, y, z } : null;
    for (let d = 0; !trunk && d <= 3; d++) for (let dx = -2; !trunk && dx <= 2; dx++) for (let dz = -2; !trunk && dz <= 2; dz++) if (WOOD(typeAt(x + dx, y - d, z + dz))) trunk = { x: x + dx, y: y - d, z: z + dz };
    if (!trunk) return null;
    const column = (cx, cz) => { let a = trunk.y; while (WOOD(typeAt(cx, a - 1, cz)) && trunk.y - a < 16) a--; let b = trunk.y; while (WOOD(typeAt(cx, b + 1, cz)) && b - trunk.y < 16) b++; return { a, b }; };
    const { a, b } = column(trunk.x, trunk.z);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (WOOD(typeAt(trunk.x + dx, a, trunk.z + dz)) && WOOD(typeAt(trunk.x + dx, a + 1, trunk.z + dz))) return null;   // a wall
    const cells = [];
    for (let cy = a; cy <= b; cy++) cells.push({ x: trunk.x, y: cy, z: trunk.z, type: 'wood' });
    const seen = new Set(cells.map(c => key(c.x, c.y, c.z))), queue = cells.slice();
    let leaves = 0;
    while (queue.length && leaves < 60) {
      const c = queue.shift();
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const n = { x: c.x + dx, y: c.y + dy, z: c.z + dz, type: 'leaves' }, k = key(n.x, n.y, n.z);
        if (seen.has(k) || Math.abs(n.x - trunk.x) > 2 || Math.abs(n.z - trunk.z) > 2 || n.y < a + 1 || !LEAF(typeAt(n.x, n.y, n.z))) continue;
        seen.add(k); cells.push(n); queue.push(n); leaves++;
      }
    }
    return leaves >= 3 ? cells : null;
  }
  // the record the block at x y z belongs to (a built-in tree gets one the first time it is hit)
  function find(room, x, y, z, typeAt) {
    const t = typeAt(x, y, z); if (!t) return null;
    const rec = list(room).find(r => r.cells.some(c => c.x === x && c.y === y && c.z === z && c.type === t));
    if (rec) return rec;
    const cells = naturalTree(x, y, z, typeAt);
    if (!cells || !cells.some(c => c.x === x && c.y === y && c.z === z)) return null;
    return add(room, 'Tree', 'tree', cells);
  }
  // one hit with a tool: null = this tool does nothing special here
  function hit(room, tool, x, y, z, typeAt) {
    const rec = find(room, x, y, z, typeAt);
    if (!rec || TOOL[rec.tag] !== tool) return null;
    const cells = alive(rec, typeAt), need = hitsNeeded(rec, cells.length);
    rec.hits = (rec.hits || 0) + 1;
    const done = rec.hits >= need;
    if (done) remove(room, rec);
    return { rec, cells, hits: Math.min(rec.hits, need), need, done };
  }
  const snapshot = (room) => JSON.parse(JSON.stringify(list(room).map(r => ({ name: r.name, tag: r.tag, cells: r.cells }))));
  function restore(room, data) { store.set(room, []); for (const r of Array.isArray(data) ? data : []) if (r && r.cells) add(room, r.name, r.tag, r.cells); }

  // ------------------------------------------------------------------ in the game: shaking, falling and breaking
  // env: { scene(), colour(type), removeBlock(x,y,z), drop(item, x, y, z, qty), ground(x, z), say(p, text), sound(kind) }
  const fx = [];
  function cube(THREE, colour, size) { const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshLambertMaterial({ color: colour })); m.castShadow = true; return m; }
  function chips(env, at, colour, n) {
    const THREE = root.THREE; if (!THREE) return;
    for (let i = 0; i < n; i++) {
      const m = cube(THREE, colour, 0.12); m.position.set(at.x, at.y, at.z); env.scene().add(m);
      fx.push({ kind: 'chip', m, t: 0, v: { x: (Math.random() - 0.5) * 4, y: 1 + Math.random() * 3, z: (Math.random() - 0.5) * 4 } });
    }
  }
  function outline(env, cells, colour) {
    const THREE = root.THREE; if (!THREE) return;
    const g = new THREE.Group();
    for (const c of cells) { const l = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.04, 1.04, 1.04)), new THREE.LineBasicMaterial({ color: colour })); l.position.set(c.x, c.y, c.z); g.add(l); }
    env.scene().add(g); fx.push({ kind: 'shake', m: g, t: 0 });
  }
  // the pieces of a felled tree that become items: one pile per item type and column of ground
  function loot(cells, at) {
    const piles = new Map();
    for (const c of cells) {
      const item = DROP[c.type]; if (!item) continue;
      const p = at(c), k = item + ':' + Math.round(p.x) + ':' + Math.round(p.z);
      const pile = piles.get(k) || { item, x: p.x, z: p.z, y: p.y, qty: 0 }; pile.qty++; piles.set(k, pile);
    }
    return [...piles.values()];
  }
  function strike(env, room, player, tool, blk, typeAt) {
    const r = hit(room, tool, Math.round(blk.x), Math.round(blk.y), Math.round(blk.z), typeAt);
    if (!r) return false;
    const at = { x: blk.x, y: blk.y, z: blk.z };
    chips(env, at, env.colour(blk.type), 6);
    env.sound(r.rec.tag);
    if (!r.done) { outline(env, r.cells, r.rec.tag === 'rock' ? 0xe2e8f0 : 0xfde68a); env.say(player, r.rec.name + ': ' + r.hits + ' / ' + r.need); return true; }
    const THREE = root.THREE;
    if (r.rec.tag === 'tree') {   // the whole tree tips over away from whoever cut it
      const base = r.cells.filter(c => c.type === 'wood').reduce((a, c) => (!a || c.y < a.y ? c : a), null) || r.cells[0];
      let dx = base.x - player.pos.x, dz = base.z - player.pos.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      const pivot = { x: base.x, y: base.y - 0.5, z: base.z };
      let group = null;
      if (THREE) {
        group = new THREE.Group(); group.position.set(pivot.x, pivot.y, pivot.z);
        for (const c of r.cells) { const m = cube(THREE, env.colour(c.type), 0.98); m.position.set(c.x - pivot.x, c.y - pivot.y, c.z - pivot.z); group.add(m); }
        env.scene().add(group);
      }
      for (const c of r.cells) env.removeBlock(c.x, c.y, c.z);
      fx.push({ kind: 'fall', m: group, t: 0, cells: r.cells, pivot, dx, dz });
      env.say(player, 'Timber!');
    } else {   // rocks and logs burst into pieces
      for (const c of r.cells) { env.removeBlock(c.x, c.y, c.z); chips(env, c, env.colour(c.type), 3); }
      for (const p of loot(r.cells, c => c)) env.drop(p.item, p.x, p.y, p.z, p.qty);
      env.say(player, r.rec.name + ' broke apart');
    }
    return true;
  }
  const FALL = 1.2;
  // where a block of a tree that fell towards (dx, dz) ends up: its height turns into distance along the ground
  const landing = (f, c) => { const h = c.y - f.pivot.y; return { x: f.pivot.x + f.dx * h + (c.x - f.pivot.x) * Math.abs(f.dz), z: f.pivot.z + f.dz * h + (c.z - f.pivot.z) * Math.abs(f.dx) }; };
  function tick(env, dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i]; f.t += dt;
      let done = false;
      if (f.kind === 'chip') { f.v.y -= 12 * dt; f.m.position.x += f.v.x * dt; f.m.position.y += f.v.y * dt; f.m.position.z += f.v.z * dt; done = f.t > 0.7; }
      else if (f.kind === 'shake') { f.m.position.set(Math.sin(f.t * 60) * 0.06 * Math.max(0, 1 - f.t * 2.5), 0, 0); done = f.t > 0.5; }
      else if (f.kind === 'fall') {
        const k = Math.min(1, f.t / FALL), angle = k * k * Math.PI / 2;   // starts slowly, speeds up
        if (f.m) { const axis = new root.THREE.Vector3(f.dz, 0, -f.dx); f.m.quaternion.setFromAxisAngle(axis, angle); }
        if (k >= 1) {
          done = true;
          for (const p of loot(f.cells, c => { const q = landing(f, c); return { x: q.x, z: q.z, y: env.ground(q.x, q.z) }; })) env.drop(p.item, p.x, p.y, p.z, p.qty);
          env.sound('thud');
        }
      }
      if (done) { if (f.m) env.scene().remove(f.m); fx.splice(i, 1); }
    }
  }
  // drop everything still moving when the level changes
  function clearFx(scene) { for (const f of fx.splice(0)) if (f.m && scene) scene.remove(f.m); }

  const api = { TAGS, TOOL, FALL, tagOf, add, addObject, find, hit, list, naturalTree, snapshot, restore, strike, tick, clearFx, loot, landing, _fx: fx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Harvest = api;
})(typeof window !== 'undefined' ? window : globalThis);
