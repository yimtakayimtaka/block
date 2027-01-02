/* farm/art.js - the 3D look of crops. A model reference is one of
 *   farm:<shape>  built in (sprout, leafy, bush, stalk, vine; fruit: ear, round, root, pod, gourd)
 *   voxel:<id>    a voxel model from the studio       item:<id>  an item's model       tile:<name>  a tile / scenery model
 */
(function () {
  'use strict';
  const box = (x, y, z, w, h, d, color, rz, rx) => ({ type: 'box', pos: [x, y, z], size: [w, h, d], color, rot: [rx || 0, 0, rz || 0] });
  const ball = (x, y, z, r, color) => ({ type: 'sphere', pos: [x, y, z], size: [r, r, r], color });
  // plant shapes stand on y = 0 and are about 0.8 high at scale 1
  const PLANTS = {
    sprout: (c) => [box(0, 0.08, 0, 0.04, 0.16, 0.04, c), box(0.07, 0.17, 0, 0.14, 0.03, 0.08, c, 25), box(-0.07, 0.17, 0, 0.14, 0.03, 0.08, c, -25)],
    leafy: (c) => [box(0, 0.16, 0, 0.05, 0.32, 0.05, c)].concat([0, 1, 2, 3].map((i) => { const a = i * Math.PI / 2; return box(Math.cos(a) * 0.14, 0.18 + (i % 2) * 0.1, Math.sin(a) * 0.14, i % 2 ? 0.12 : 0.28, 0.04, i % 2 ? 0.28 : 0.12, c, i % 2 ? 0 : (i ? -28 : 28), i % 2 ? (i === 1 ? -28 : 28) : 0); })),
    bush: (c) => [box(0, 0.22, 0, 0.07, 0.44, 0.07, '#713f12'), ball(0, 0.5, 0, 0.42, c), ball(0.18, 0.34, 0.08, 0.28, c), ball(-0.17, 0.38, -0.08, 0.3, c)],
    stalk: (c) => [[-0.22, -0.2], [0.2, -0.22], [0, 0.02], [-0.2, 0.22], [0.23, 0.18]].reduce((l, [x, z], i) => l.concat([box(x, 0.3, z, 0.04, 0.6, 0.04, c, (i - 2) * 3), box(x + 0.05, 0.28, z, 0.12, 0.025, 0.04, c, 35)]), []),
    vine: (c) => [box(0, 0.04, 0, 0.7, 0.04, 0.05, c), box(0, 0.05, 0, 0.05, 0.04, 0.7, c), box(0.25, 0.12, 0.2, 0.24, 0.03, 0.24, c, 14), box(-0.25, 0.13, -0.18, 0.26, 0.03, 0.22, c, -16), box(-0.2, 0.1, 0.25, 0.2, 0.03, 0.2, c, 8), box(0.22, 0.11, -0.24, 0.2, 0.03, 0.2, c, -8)]
  };
  const FRUITS = {
    ear: (c) => [box(0, 0, 0, 0.07, 0.17, 0.07, c)], round: (c) => [ball(0, 0, 0, 0.12, c)], pod: (c) => [box(0, -0.04, 0, 0.05, 0.14, 0.05, c, 14)],
    root: (c) => [box(0, -0.04, 0, 0.17, 0.18, 0.17, c)], gourd: (c) => [ball(0, 0, 0, 0.42, c), box(0, 0.23, 0, 0.06, 0.1, 0.06, '#365314')]
  };
  // where the fruit sits, by plant shape
  const SPOTS = {
    stalk: [[-0.22, 0.66, -0.2], [0.2, 0.66, -0.22], [0, 0.68, 0.02], [-0.2, 0.66, 0.22], [0.23, 0.66, 0.18]],
    vine: [[0.18, 0.2, 0.1], [-0.22, 0.16, 0.14], [0.05, 0.16, -0.26], [-0.2, 0.16, -0.1]],
    leafy: [[0, 0.07, 0], [0.18, 0.07, 0.1], [-0.16, 0.07, -0.12]],
    bush: [[0.34, 0.5, 0.16], [-0.3, 0.46, 0.2], [0.08, 0.66, 0.34], [-0.1, 0.56, -0.38], [0.3, 0.4, -0.22], [-0.36, 0.34, -0.12], [0.12, 0.84, 0.05], [-0.14, 0.34, 0.36], [0.4, 0.62, -0.02], [-0.02, 0.4, 0.42], [-0.3, 0.68, 0], [0.2, 0.72, -0.24]]
  };
  const hex = (c) => '#' + ('000000' + (c >>> 0).toString(16)).slice(-6);
  function tilePrims(name) {
    const t = window.TilesetEngine && TilesetEngine.lookup && TilesetEngine.lookup(name), parts = t && t.data && t.data.parts;
    return (parts || []).map((p) => ({ type: p.shape || 'box', pos: [p.px || 0, p.py || 0, p.pz || 0], size: [p.x || 0.2, p.y || 0.2, p.z || 0.2], rot: [p.rx || 0, p.ry || 0, p.rz || 0], color: typeof p.color === 'number' ? hex(p.color) : (p.color || '#888888') }));
  }
  function sourcePrims(kind, id) {
    if (kind === 'voxel') { const v = window.VoxelEngine && VoxelEngine.get(id); return v ? (v.prims && v.prims.length ? v.prims : (VoxelEngine.toPrims ? VoxelEngine.toPrims(v) : [])) : []; }
    if (kind === 'item') { const IE = window.InventoryEngine, r = IE && IE.info(id); return (r && (IE.primsOf ? IE.primsOf(id, r.prims) : r.prims)) || []; }
    if (kind === 'tile') return tilePrims(id);
    return [];
  }
  // a model of `ref` standing on y = 0, `size` across at most. Falls back to a built-in shape.
  function model(ref, color, size, fallback) {
    const [kind, id] = String(ref || '').split(':');
    const own = (kind === 'voxel' || kind === 'item' || kind === 'tile') ? sourcePrims(kind, id) : [];
    if (own.length) {
      const g = CharRig.buildPrimsGroup(own, {}), b = new THREE.Box3().setFromObject(g), sz = new THREE.Vector3(), c = new THREE.Vector3();
      b.getSize(sz); b.getCenter(c);
      const m = Math.max(sz.x, sz.y, sz.z);
      if (isFinite(m) && m > 1e-4) { const k = size / m; g.scale.setScalar(k); g.position.set(-c.x * k, -b.min.y * k, -c.z * k); const w = new THREE.Group(); w.add(g); w.userData.mats = g.userData.mats; return w; }
    }
    const shape = PLANTS[id] || FRUITS[id] || PLANTS[fallback] || FRUITS[fallback];
    return CharRig.buildPrimsGroup(shape(color), {});
  }
  const shapeOf = (ref) => String(ref || '').split(':')[1];
  // the whole plant for one tile: rec = the tile record, p = the normalised plant
  function build(rec, p) {
    const last = p.stages.length - 1, i = rec.ripe ? last : Math.min(rec.stage || 0, last), s = p.stages[i];
    const g = new THREE.Group(), mats = [];
    const add = (m) => { g.add(m); if (m.userData.mats) mats.push(...m.userData.mats); };
    const body = model(s.model, s.color, 0.8, 'sprout'); body.scale.multiplyScalar(s.scale); add(body);
    if (rec.ripe && p.fruit.count > 0) {
      const shape = shapeOf(s.model), spots = SPOTS[shape] || SPOTS.bush;
      for (let k = 0; k < Math.min(p.fruit.count, spots.length); k++) {
        const f = model(p.fruit.model || 'farm:round', p.fruit.color, shape === 'vine' ? 0.4 : 0.18, 'round'), at = spots[k];
        const w = new THREE.Group(); w.add(f); w.position.set(at[0] * s.scale, at[1] * s.scale, at[2] * s.scale); add(w);
      }
    }
    g.scale.setScalar(1.3);   // read clearly beside a character
    if (rec.dead) { for (const m of mats) if (m.color) m.color.set('#8a6a3a'); g.scale.set(1.3, 0.8, 1.3); g.rotation.z = 0.18; }
    g.userData.mats = mats;
    return g;
  }
  function dispose(g) {
    if (!g) return; g.parent && g.parent.remove(g);
    for (const m of g.userData.mats || []) m.dispose && m.dispose();
  }
  // the choices offered in the studio
  function choices(fruit) {
    const out = Object.keys(fruit ? FRUITS : PLANTS).map((k) => ({ v: 'farm:' + k, l: 'Built in: ' + k }));
    for (const v of (window.VoxelEngine ? VoxelEngine.list() : [])) out.push({ v: 'voxel:' + v.id, l: 'Voxel: ' + (v.name || v.id) });
    for (const i of ((window.InventoryEngine && InventoryEngine.data && InventoryEngine.data.items) || [])) if (sourcePrims('item', i.id).length) out.push({ v: 'item:' + i.id, l: 'Item: ' + i.name });
    for (const t of (window.TilesetEngine && TilesetEngine.getAllTiles ? TilesetEngine.getAllTiles() : [])) if (t.data && t.data.scenery && (t.data.parts || []).length) out.push({ v: 'tile:' + t.name, l: 'Tile: ' + (t.data.label || t.name) });
    return out;
  }
  window.FarmArt = { model, build, dispose, choices };
})();
