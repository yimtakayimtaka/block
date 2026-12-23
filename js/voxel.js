'use strict';

/* VoxelEngine - voxel models for the Character Studio "Voxels" tab.
 * A model is a box of nx*ny*nz cells of `size` units, each cell empty or one colour.  While editing every voxel is separate; on
 * save (toPrims) face-connected voxels of the SAME colour are grouped and each group becomes ONE `mesh` primitive, built from its
 * exterior faces only, with coplanar neighbouring faces merged into larger rectangles (so it stays cheap to draw).  The resulting
 * prims are normal parts: they can be textured / edited with the usual tools and used anywhere a part can (part source "voxel"). */
(() => {
  const FILE = 'voxels.json';
  const DIRS = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  let data = { version: 1, models: [] };
  const listeners = new Set();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const key = (x, y, z) => x + ',' + y + ',' + z;

  // ------------------------------------------------------------------ model helpers
  function newModel(nx, ny, nz, size, name) {
    const c = (v, d) => Math.max(1, Math.min(48, Math.round(Number(v) || d)));
    return { id: 'voxel', name: name || 'Voxel model', description: '', nx: c(nx, 8), ny: c(ny, 8), nz: c(nz, 8), size: Math.max(0.01, Math.min(2, Number(size) || 0.1)), voxels: [] };
  }
  // voxels -> Map "x,y,z" -> colour (inside the box only)
  function toMap(m) {
    const map = new Map();
    for (const v of (m.voxels || [])) if (v[0] >= 0 && v[0] < m.nx && v[1] >= 0 && v[1] < m.ny && v[2] >= 0 && v[2] < m.nz) map.set(key(v[0], v[1], v[2]), String(v[3] || '#cccccc').toLowerCase());
    return map;
  }
  function fromMap(m, map) {
    m.voxels = [];
    for (const [k, c] of map) { const p = k.split(',').map(Number); m.voxels.push([p[0], p[1], p[2], c]); }
    return m;
  }
  // changing the box size keeps the voxels that still fit
  function resize(m, nx, ny, nz) {
    const map = toMap(m); const c = (v, d) => Math.max(1, Math.min(48, Math.round(Number(v) || d)));
    m.nx = c(nx, m.nx); m.ny = c(ny, m.ny); m.nz = c(nz, m.nz);
    return fromMap(m, toMap(Object.assign({}, m, { voxels: [...map].map(([k, col]) => k.split(',').map(Number).concat([col])) })));
  }

  // ------------------------------------------------------------------ connected groups (same colour, sharing a face)
  function components(map) {
    const seen = new Set(), out = [];
    for (const [k, col] of map) {
      if (seen.has(k)) continue;
      const comp = { color: col, cells: new Set([k]) }; seen.add(k);
      const stack = [k];
      while (stack.length) {
        const [x, y, z] = stack.pop().split(',').map(Number);
        for (let d = 0; d < 3; d++) for (const s of [-1, 1]) {
          const nk = key(x + DIRS[d][0] * s, y + DIRS[d][1] * s, z + DIRS[d][2] * s);
          if (!seen.has(nk) && map.get(nk) === col) { seen.add(nk); comp.cells.add(nk); stack.push(nk); }
        }
      }
      out.push(comp);
    }
    return out;
  }

  // ------------------------------------------------------------------ one group -> a mesh {verts, faces} (exterior faces, greedy merged)
  function meshOfCells(cells, size, origin) {
    const set = cells instanceof Set ? cells : new Set(cells);
    const pts = [...set].map(k => k.split(',').map(Number));
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const p of pts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
    const verts = [], faces = [], vmap = new Map();
    const vert = (x, y, z) => {
      const k = x + '|' + y + '|' + z; let i = vmap.get(k);
      if (i === undefined) { i = verts.length; vmap.set(k, i); verts.push([+((x * size) - origin[0]).toFixed(5), +((y * size) - origin[1]).toFixed(5), +((z * size) - origin[2]).toFixed(5)]); }
      return i;
    };
    const has = (x, y, z) => set.has(key(x, y, z));
    for (let d = 0; d < 3; d++) {
      const u = (d + 1) % 3, v = (d + 2) % 3;
      for (const s of [-1, 1]) {
        for (let w = lo[d]; w <= hi[d]; w++) {
          // mask of exposed faces in this slice
          const nu = hi[u] - lo[u] + 1, nv = hi[v] - lo[v] + 1, mask = new Uint8Array(nu * nv);
          for (let a = 0; a < nu; a++) for (let b = 0; b < nv; b++) {
            const c = [0, 0, 0]; c[d] = w; c[u] = lo[u] + a; c[v] = lo[v] + b;
            if (!has(c[0], c[1], c[2])) continue;
            const n = c.slice(); n[d] += s;
            if (!has(n[0], n[1], n[2])) mask[a * nv + b] = 1;
          }
          for (let a = 0; a < nu; a++) for (let b = 0; b < nv; b++) {
            if (!mask[a * nv + b]) continue;
            let wd = 1; while (b + wd < nv && mask[a * nv + b + wd]) wd++;
            let ht = 1;
            outer: while (a + ht < nu) { for (let k = 0; k < wd; k++) if (!mask[(a + ht) * nv + b + k]) break outer; ht++; }
            for (let i = 0; i < ht; i++) for (let k = 0; k < wd; k++) mask[(a + i) * nv + b + k] = 0;
            const plane = w + (s > 0 ? 1 : 0);
            const corner = (au, bv) => { const c = [0, 0, 0]; c[d] = plane; c[u] = lo[u] + au; c[v] = lo[v] + bv; return vert(c[0], c[1], c[2]); };
            const q = [corner(a, b), corner(a + ht, b), corner(a + ht, b + wd), corner(a, b + wd)];   // normal = +d
            faces.push(s > 0 ? q : q.slice().reverse());
          }
        }
      }
    }
    return { verts, faces };
  }


  // ------------------------------------------------------------------ shapes -> voxels ("edit as voxels")
  // Samples every box / sphere / cylinder shape (any other type counts as its bounding box) into an nx*ny*nz grid. Returns a model
  // whose box covers the shapes; `size` is chosen so the longest side fits the grid.
  function fromPrims(prims, nx, ny, nz) {
    const c = (v, d) => Math.max(1, Math.min(48, Math.round(Number(v) || d)));
    nx = c(nx, 16); ny = c(ny, 16); nz = c(nz, 16);
    const D = Math.PI / 180, list = [];
    for (const p of (prims || [])) {
      if (!p || p.hidden) continue;
      const pos = p.pos || [0, 0, 0], sz = p.size || [1, 1, 1], r = (p.rot || [0, 0, 0]).map(v => v * D);
      const cx = Math.cos(r[0]), sx = Math.sin(r[0]), cy = Math.cos(r[1]), sy = Math.sin(r[1]), cz = Math.cos(r[2]), sz2 = Math.sin(r[2]);
      // THREE 'XYZ' euler: R = Rx * Ry * Rz ; inverse = Rz^T * Ry^T * Rx^T
      const inv = (x, y, z) => {
        let a = x * cz + y * sz2, b = -x * sz2 + y * cz, d = z; x = a; y = b; z = d;          // Rz^-1
        a = x * cy - z * sy; d = x * sy + z * cy; x = a; z = d;                                   // Ry^-1
        b = y * cx + z * sx; d = -y * sx + z * cx; y = b; z = d;                                  // Rx^-1
        return [x, y, z];
      };
      const hx = (Math.abs(sz[0] * Math.cos(r[1]) * Math.cos(r[2])) + Math.abs(sz[1] * Math.sin(r[2])) + Math.abs(sz[2] * Math.sin(r[1]))) / 2;
      const hy = (Math.abs(sz[1] * Math.cos(r[0]) * Math.cos(r[2])) + Math.abs(sz[0] * Math.sin(r[2])) + Math.abs(sz[2] * Math.sin(r[0]))) / 2;
      const hz = (Math.abs(sz[2] * Math.cos(r[0]) * Math.cos(r[1])) + Math.abs(sz[0] * Math.sin(r[1])) + Math.abs(sz[1] * Math.sin(r[0]))) / 2;
      list.push({ p, pos, sz, inv, ext: [hx, hy, hz], type: p.type, color: String(p.color || '#cccccc').toLowerCase() });
    }
    const m = newModel(nx, ny, nz, 0.1, 'Voxels from shapes');
    if (!list.length) return m;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const q of list) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q.pos[k] - q.ext[k]); hi[k] = Math.max(hi[k], q.pos[k] + q.ext[k]); }
    const dim = [nx, ny, nz];
    const size = Math.max(0.005, Math.max((hi[0] - lo[0]) / nx, (hi[1] - lo[1]) / ny, (hi[2] - lo[2]) / nz));
    m.size = Math.min(2, size);
    // the grid is centred on x / z and stands on y = 0 (as toPrims builds it): shift so the shapes sit inside it
    const ox = (lo[0] + hi[0]) / 2 - nx * m.size / 2, oy = lo[1], oz = (lo[2] + hi[2]) / 2 - nz * m.size / 2;
    m.offset = [ox + nx * m.size / 2, oy, oz + nz * m.size / 2];   // remember where the shapes were (informational)
    const map = new Map();
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
      const w = [ox + (x + 0.5) * m.size, oy + (y + 0.5) * m.size, oz + (z + 0.5) * m.size];
      for (let i = list.length - 1; i >= 0; i--) {       // later shapes win
        const q = list[i], l = q.inv(w[0] - q.pos[0], w[1] - q.pos[1], w[2] - q.pos[2]);
        const ux = l[0] / (q.sz[0] || 1e-6), uy = l[1] / (q.sz[1] || 1e-6), uz = l[2] / (q.sz[2] || 1e-6);
        let inside = Math.abs(ux) <= 0.5 && Math.abs(uy) <= 0.5 && Math.abs(uz) <= 0.5;
        if (inside && q.type === 'sphere') inside = ux * ux + uy * uy + uz * uz <= 0.25;
        else if (inside && (q.type === 'cylinder' || q.type === 'cone')) inside = ux * ux + uz * uz <= 0.25;
        if (inside) { map.set(x + ',' + y + ',' + z, q.color.length === 7 ? q.color : '#cccccc'); break; }
      }
    }
    return fromMap(m, map);
  }

  // ------------------------------------------------------------------ whole model -> prims (centred on x / z, standing on y = 0)
  function toPrims(m) {
    const map = toMap(m), size = m.size;
    const origin = [m.nx * size / 2, 0, m.nz * size / 2];
    const comps = components(map);
    return comps.map((c, i) => {
      const mesh = meshOfCells(c.cells, size, origin);
      return { id: 'vx' + (i + 1), type: 'mesh', pos: [0, 0, 0], size: [1, 1, 1], color: c.color, verts: mesh.verts, faces: mesh.faces, name: 'Voxel group ' + (i + 1) };
    });
  }
  const stats = (m) => { const map = toMap(m); const comps = components(map); return { voxels: map.size, groups: comps.length, faces: comps.reduce((n, c) => n + meshOfCells(c.cells, 1, [0, 0, 0]).faces.length, 0) }; };


  // ------------------------------------------------------------------ ray through the grid (grid units: 1 = one voxel, box from 0..dims)
  // isFilled(x,y,z) -> bool.  Returns { cell, prev, solid, ground } or null.  `solid`: first filled cell hit (prev = the empty cell in front of it).
  // If no voxel is hit, `ground` = [x,z] of the floor cell (y = 0) the ray lands on, when inside the box.
  function raycast(org, dir, dims, isFilled, topLayer) {
    let t0 = 0, t1 = 1e9;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dir[i]) < 1e-9) { if (org[i] < 0 || org[i] > dims[i]) return null; continue; }
      let a = (0 - org[i]) / dir[i], b = (dims[i] - org[i]) / dir[i]; if (a > b) { const t = a; a = b; b = t; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return null;
    }
    const p = [0, 1, 2].map(i => org[i] + dir[i] * (t0 + 1e-6));
    const cell = p.map((v, i) => Math.max(0, Math.min(dims[i] - 1, Math.floor(v))));
    const step = dir.map(d => (d > 0 ? 1 : -1)), tDelta = dir.map(d => (Math.abs(d) < 1e-9 ? 1e9 : Math.abs(1 / d)));
    const tMax = [0, 1, 2].map(i => { if (Math.abs(dir[i]) < 1e-9) return 1e9; const nb = step[i] > 0 ? cell[i] + 1 : cell[i]; return (nb - org[i]) / dir[i]; });
    let prev = null, guard = dims[0] + dims[1] + dims[2] + 4;
    while (guard-- > 0) {
      if (cell[1] <= (topLayer === undefined ? 1e9 : topLayer) && isFilled(cell[0], cell[1], cell[2])) return { cell: cell.slice(), prev, solid: true };
      prev = cell.slice();
      const ax = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      cell[ax] += step[ax]; tMax[ax] += tDelta[ax];
      if (cell[ax] < 0 || cell[ax] >= dims[ax]) break;
    }
    // nothing solid: the floor (y = 0) plane
    if (Math.abs(dir[1]) > 1e-9) {
      const t = -org[1] / dir[1];
      if (t > 0) { const x = Math.floor(org[0] + dir[0] * t), z = Math.floor(org[2] + dir[2] * t); if (x >= 0 && z >= 0 && x < dims[0] && z < dims[2]) return { cell: [x, 0, z], prev: null, solid: false, ground: [x, z] }; }
    }
    return null;
  }

  // ------------------------------------------------------------------ data
  function set(json) {
    data = { version: 1, models: Array.isArray(json && json.models) ? json.models : [] };
    listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } });
  }
  async function load() {
    const ov = window.InventoryEngine && InventoryEngine.overlay && InventoryEngine.overlay(FILE);
    try { const r = await fetch('data/' + FILE, { cache: 'no-cache' }); if (r.ok) { set(ov || await r.json()); return data; } } catch (e) { /* file:// */ }
    set(ov || window.VOXELS_FALLBACK || data);
    return data;
  }
  set(window.VOXELS_FALLBACK || data);
  const list = () => data.models;
  const get = (id) => data.models.find(m => m.id === id) || null;
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  function save() { set(data); return window.InventoryEngine ? InventoryEngine.save(FILE, data) : null; }
  // saving also stores the generated prims (`prims`) so the model is a ready-to-use part; textured edits made later in the part editor
  // replace them (and `textured` is set, so a later save keeps them)
  function upsert(m) {
    const c = clone(m); c.prims = m.prims && m.textured ? clone(m.prims) : toPrims(m); if (!m.textured) delete c.textured;
    const i = data.models.findIndex(x => x.id === c.id);
    if (i >= 0) data.models[i] = c; else data.models.push(c);
    return save();
  }
  function remove(id) { data.models = data.models.filter(m => m.id !== id); return save(); }

  const api = { FILE, fromPrims, newModel, toMap, fromMap, resize, components, meshOfCells, raycast, toPrims, stats, load, set, list, get, onChange, save, upsert, remove, clone };
  if (typeof window !== 'undefined') window.VoxelEngine = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
