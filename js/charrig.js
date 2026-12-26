'use strict';

/*
 * CharRig - data driven skeleton / body-part rigs.
 *
 *   data/char_skeletons.json   bones (parent + pivot position), sockets (attach points), slots (which part list feeds which bone)
 *   data/char_<slot>.json      one library per slot: heads, hair, hats, torsos, arms, bottoms, shoes, tails, backs ...
 *   data/char_faces.json       face paint ops for the head's front face
 *   data/char_textures.json    tileable texture library for primitives
 *   data/char_animations.json  frame based animations (sparse bone keys + tweening), shared by every character on a skeleton
 *
 * A character is just   { name, skeleton, parts:{slot:partId}, skinColor.., anims:{win,lose,taunt,idle,walk} }.
 * buildRig(character) returns the same object shape the old hard-coded rig did (root, pivot, headGroup, leftArmPivot ...)
 * so gameplay code keeps working, plus rig.bones (every bone by id) for the animator.
 *
 * Edits made in the Character Studio are kept in a localStorage overlay and, when tools/devserver.py is running,
 * written straight back into data/*.json.  Export/Import buttons cover the plain static-server case.
 */
window.CharRig = (() => {
  const DEG = Math.PI / 180;
  const OVERLAY_KEY = 'bf3d_chardata_overlay_v1';
  const FIXED_FILES = { skeletons: 'char_skeletons.json', faces: 'char_faces.json', textures: 'char_textures.json', animations: 'char_animations.json', stamps: 'char_stamps.json', weapons: 'weapons.json' };
  const COLOR_TOKENS = ['skin', 'shirt', 'pants', 'accent', 'shoe', 'hair'];

  const store = { files: {}, loaded: false, serverState: null };
  const hooks = {}; // buildHeldToolMesh, buildGlider, buildJetpack, buildShield (set by character.js)
  let loadPromise = null;
  const listeners = new Set();

  // ------------------------------------------------------------------ small helpers
  const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));
  const stripPriv = (k, v) => (typeof k === 'string' && k[0] === '_' ? undefined : v);
  const toJSON = (o, space) => JSON.stringify(o, stripPriv, space);
  function hashStr(s) {
    let h = 5381;
    s = String(s);
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + s.length.toString(36);
  }
  const vec = (a, d) => (Array.isArray(a) ? [Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0] : (d || [0, 0, 0]).slice());
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function emitChange(what) { listeners.forEach(fn => { try { fn(what); } catch (e) { console.warn(e); } }); }

  function collKey(file) {
    for (const [k, f] of Object.entries(FIXED_FILES)) if (f === file) return k;
    return 'parts';
  }

  // ------------------------------------------------------------------ data store
  function ingest(file, json) {
    const key = collKey(file);
    const meta = {};
    let items = [];
    if (json && typeof json === 'object') {
      for (const [k, v] of Object.entries(json)) { if (k !== key) meta[k] = v; }
      items = Array.isArray(json[key]) ? json[key].filter(x => x && typeof x === 'object' && x.id) : [];
    }
    store.files[file] = { key, meta, items, _idx: null };
  }

  function fileObj(file, create) {
    let f = store.files[file];
    if (!f && create) { ingest(file, {}); f = store.files[file]; f.meta = { version: 1 }; }
    return f || null;
  }
  const getItems = (file) => (fileObj(file)?.items || []);
  function getItem(file, id) {
    const f = fileObj(file);
    if (!f || id == null) return null;
    if (!f._idx) { f._idx = new Map(f.items.map(i => [i.id, i])); }
    return f._idx.get(id) || null;
  }
  function loadOverlay() {
    try { return JSON.parse(localStorage.getItem(OVERLAY_KEY) || '{}') || {}; } catch { return {}; }
  }
  function saveOverlay(ov) {
    try { localStorage.setItem(OVERLAY_KEY, toJSON(ov)); } catch (e) { console.warn('CharRig overlay not saved', e); }
  }
  function applyOverlay(ov) {
    for (const [file, o] of Object.entries(ov)) {
      const f = fileObj(file, true);
      for (const it of Object.values(o.upsert || {})) {
        const i = f.items.findIndex(x => x.id === it.id);
        if (i >= 0) f.items[i] = clone(it); else f.items.push(clone(it));
      }
      if (Array.isArray(o.remove)) f.items = f.items.filter(x => !o.remove.includes(x.id));
      f._idx = null;
    }
  }

  async function load() {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const fetchJSON = async (name) => {
        try {
          const r = await fetch('data/' + name, { cache: 'no-cache' });
          if (!r.ok) throw new Error(r.status);
          return await r.json();
        } catch {
          const fb = window.CHAR_DATA_FALLBACK && window.CHAR_DATA_FALLBACK[name];
          return fb ? clone(fb) : null;
        }
      };
      const skel = await fetchJSON(FIXED_FILES.skeletons);
      ingest(FIXED_FILES.skeletons, skel || { skeletons: [] });
      const slotFiles = new Set();
      for (const s of getItems(FIXED_FILES.skeletons)) for (const sl of (s.slots || [])) if (sl.file && sl.kind !== 'face') slotFiles.add(sl.file);
      const names = [...new Set([FIXED_FILES.faces, FIXED_FILES.textures, FIXED_FILES.animations, FIXED_FILES.stamps, FIXED_FILES.weapons, ...slotFiles])];
      const results = await Promise.all(names.map(fetchJSON));
      names.forEach((n, i) => ingest(n, results[i] || {}));
      applyOverlay(loadOverlay());
      store.loaded = true;
      emitChange('loaded');
      return true;
    })();
    return loadPromise;
  }

  // ------------------------------------------------------------------ persistence (dev server -> data/*.json, else overlay + export)
  async function detectServer() {
    if (store.serverState !== null) return store.serverState;
    try {
      const r = await fetch('__bf/ping', { cache: 'no-store' });
      store.serverState = !!(r.ok && (await r.json()).bf === true);
    } catch { store.serverState = false; }
    return store.serverState;
  }
  function serialiseFile(file) {
    const f = fileObj(file);
    if (!f) return null;
    return Object.assign({}, f.meta, { [f.key]: f.items });
  }
  async function writeToServer(file, obj) {
    const r = await fetch('data/' + file, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: toJSON(obj, 1) });
    return r.ok;
  }
  async function persistFile(file) {
    const ov = loadOverlay();
    if (await detectServer()) {
      try {
        if (await writeToServer(file, serialiseFile(file))) { delete ov[file]; saveOverlay(ov); return 'file'; }
      } catch (e) { console.warn(e); }
    }
    return 'local';
  }
  function overlayFor(ov, file) { return (ov[file] = ov[file] || { upsert: {}, remove: [] }); }

  async function saveItem(file, item) {
    const f = fileObj(file, true);
    item = JSON.parse(toJSON(item));
    const i = f.items.findIndex(x => x.id === item.id);
    if (i >= 0) f.items[i] = item; else f.items.push(item);
    f._idx = null;
    const ov = loadOverlay();
    const o = overlayFor(ov, file);
    o.upsert[item.id] = item;
    o.remove = o.remove.filter(x => x !== item.id);
    saveOverlay(ov);
    invalidateCaches();
    const where = await persistFile(file);
    emitChange('saved');
    return where;
  }
  async function removeItem(file, id) {
    const f = fileObj(file);
    if (!f) return 'local';
    f.items = f.items.filter(x => x.id !== id);
    f._idx = null;
    const ov = loadOverlay();
    const o = overlayFor(ov, file);
    delete o.upsert[id];
    if (!o.remove.includes(id)) o.remove.push(id);
    saveOverlay(ov);
    invalidateCaches();
    const where = await persistFile(file);
    emitChange('removed');
    return where;
  }
  function uniqueId(file, base) {
    base = String(base || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item';
    let id = base, n = 2;
    while (getItem(file, id)) id = base + '_' + n++;
    return id;
  }
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportFile(file) { download(file, toJSON(serialiseFile(file), 1)); }
  function exportBundle() {
    const bundle = {};
    for (const file of Object.keys(store.files)) bundle[file] = serialiseFile(file);
    download('blockforge_character_data_bundle.json', toJSON(bundle));
  }
  async function importText(text) {
    const obj = JSON.parse(text);
    let n = 0;
    const apply = async (file, json) => {
      const key = collKey(file);
      for (const it of (json[key] || [])) { if (it && it.id) { await saveItem(file, it); n++; } }
    };
    if (obj && typeof obj === 'object' && Object.keys(obj).some(k => /^char_.*\.json$/.test(k))) {
      for (const [file, json] of Object.entries(obj)) if (/^char_.*\.json$/.test(file)) await apply(file, json);
    } else {
      throw new Error('Use the bundle file made by Export All.');
    }
    return n;
  }
  async function resetOverlay() { saveOverlay({}); loadPromise = null; store.files = {}; store.loaded = false; invalidateCaches(); await load(); }

  async function saveCharacterPresets(list) {
    if (!(await detectServer())) return 'local';
    try {
      let cur = {};
      try { const r = await fetch('data/characters.json', { cache: 'no-store' }); if (r.ok) cur = await r.json(); } catch {}
      cur.presets = list;
      return (await writeToServer('characters.json', cur)) ? 'file' : 'local';
    } catch { return 'local'; }
  }

  // ------------------------------------------------------------------ skeleton / slot / part lookups
  const getSkeleton = (id) => getItem(FIXED_FILES.skeletons, id) || getItem(FIXED_FILES.skeletons, 'humanoid');
  const listSkeletons = () => getItems(FIXED_FILES.skeletons);
  const getSlot = (skel, slotId) => (skel?.slots || []).find(s => s.id === slotId) || null;
  const getPart = (skel, slotId, partId) => { const s = getSlot(skel, slotId); return s && partId ? getItem(s.file, partId) : null; };
  const listParts = (skel, slotId) => { const s = getSlot(skel, slotId); return s ? getItems(s.file) : []; };
  const getFace = (id) => getItem(FIXED_FILES.faces, id);
  const getTexture = (id) => getItem(FIXED_FILES.textures, id);
  const getAnimation = (id) => getItem(FIXED_FILES.animations, id);
  const listAnimations = (skeletonId) => getItems(FIXED_FILES.animations).filter(a => !skeletonId || a.skeleton === skeletonId);

  // ------------------------------------------------------------------ characters: migration from the old flat style fields
  const LEGACY_PART_FIELDS = { head: 'headStyle', torso: 'shirtStyle', arms: 'armStyle', bottoms: 'bottomStyle', shoes: 'shoeStyle', hair: 'hairStyle', face: 'face' };
  const LEGACY_DEFAULT = { head: 'helmet', torso: 'tee', arms: 'blocky', bottoms: 'trousers', shoes: 'boots', hair: 'short_crop', face: 'visor' };
  function normalizeChar(cfg) {
    const c = cfg || {};
    if (!c.skeleton) c.skeleton = 'humanoid';
    if (!c.parts || typeof c.parts !== 'object') {
      c.parts = {};
      for (const [slot, field] of Object.entries(LEGACY_PART_FIELDS)) {
        const v = c[field] || LEGACY_DEFAULT[slot];
        c.parts[slot] = v === 'none' ? null : v;
      }
      c.parts.hat = c.wearHat ? 'classic_hat' : null;
      c.parts.tail = c.wearTail ? 'fox_tail' : null;
      c.parts.back = null;
    }
    if (!c.anims || typeof c.anims !== 'object') c.anims = {};
    return c;
  }
  function defaultAnimFor(skeletonId, category) {
    const a = listAnimations(skeletonId).find(x => x.category === category);
    return a ? a.id : null;
  }
  // which animation a character uses for a role (win / lose / taunt / idle / walk); idle & walk stay procedural unless assigned
  function resolveAnim(cfg, role) {
    const c = normalizeChar(cfg);
    const picked = c.anims[role];
    if (picked && getAnimation(picked)) return getAnimation(picked);
    if (role === 'idle' || role === 'walk') return null;
    return getAnimation(defaultAnimFor(c.skeleton, role));
  }

  // ------------------------------------------------------------------ colours, geometry, textures
  function resolveColor(c, cfg) {
    if (typeof c !== 'string') return '#ffffff';
    if (c[0] !== '@') return c;
    switch (c.slice(1)) {
      case 'skin': return cfg.skinColor || '#f59e0b';
      case 'shirt': return cfg.shirtColor || '#10b981';
      case 'pants': return cfg.pantsColor || '#1e293b';
      case 'accent': return cfg.accentColor || '#f97316';
      case 'shoe': return cfg.shoeColor || cfg.accentColor || '#334155';
      case 'hair': return cfg.hairColor || cfg.accentColor || '#451a03';
      default: return '#ffffff';
    }
  }

  // Box faces in the unwrapped "cross" template:      [top]
  //                                              [left][front][right][back]
  //                                                   [bottom]
  const BOX_FACES = [
    { id: 'front', n: [0, 0, 1], cell: [1, 1], c: [[-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]] },
    { id: 'back', n: [0, 0, -1], cell: [3, 1], c: [[.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]] },
    { id: 'right', n: [1, 0, 0], cell: [2, 1], c: [[.5, -.5, .5], [.5, -.5, -.5], [.5, .5, -.5], [.5, .5, .5]] },
    { id: 'left', n: [-1, 0, 0], cell: [0, 1], c: [[-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5]] },
    { id: 'top', n: [0, 1, 0], cell: [1, 0], c: [[-.5, .5, .5], [.5, .5, .5], [.5, .5, -.5], [-.5, .5, -.5]] },
    { id: 'bottom', n: [0, -1, 0], cell: [1, 2], c: [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5], [-.5, -.5, .5]] },
  ];
  const BOX_GRID = { cols: 4, rows: 3 };
  const geoCache = new Map();

  function cellRect(col, row, cols, rows) {
    return { u0: col / cols, u1: (col + 1) / cols, v0: 1 - (row + 1) / rows, v1: 1 - row / rows };
  }
  function boxGeometry() {
    const pos = [], nor = [], uv = [], idx = [];
    BOX_FACES.forEach((f, fi) => {
      const r = cellRect(f.cell[0], f.cell[1], BOX_GRID.cols, BOX_GRID.rows);
      const uvs = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]];
      f.c.forEach((p, i) => { pos.push(...p); nor.push(...f.n); uv.push(...uvs[i]); });
      const b = fi * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }
  // Cylinders and cones get a readable UV template (see primLayout): side strip on top (2 cells wide),
  // caps underneath. three.js' own layout overlaps the caps over the side, which made painting unusable.
  function remapRoundUVs(g, seg, hasTop) {
    const uvA = g && g.attributes && g.attributes.uv; if (!uvA || !uvA.array) return;
    const a = uvA.array, T = (seg + 1) * 2, C = seg + (seg + 1);
    const caps = hasTop ? [[0, 1], [1, 1]] : [[1, 1]];
    const n = a.length / 2;
    for (let i = 0; i < n; i++) {
      const u = a[i * 2], v = a[i * 2 + 1];
      if (i < T) { a[i * 2] = u; a[i * 2 + 1] = 0.5 + v * 0.5; continue; }
      const c = caps[Math.min(caps.length - 1, Math.floor((i - T) / C))];
      a[i * 2] = c[0] * 0.5 + u * 0.5; a[i * 2 + 1] = v * 0.5;
    }
    uvA.needsUpdate = true;
  }
  function getGeometry(p) {
    const seg = Math.max(3, Math.min(32, p.seg | 0 || 8));
    const taper = typeof p.taper === 'number' ? p.taper : 1;
    const key = p.type + '|' + seg + '|' + taper;
    let g = geoCache.get(key);
    if (g) return g;
    switch (p.type) {
      case 'sphere': g = new THREE.SphereGeometry(0.5, Math.max(6, seg), Math.max(4, Math.round(seg * 0.86))); break;
      case 'cylinder': g = new THREE.CylinderGeometry(0.5 * taper, 0.5, 1, seg); break;
      case 'cone': g = new THREE.ConeGeometry(0.5, 1, seg); break;
      case 'plane': g = new THREE.PlaneGeometry(1, 1); break;
      case 'torus': g = new THREE.TorusGeometry(0.5, 0.08, 8, Math.max(12, seg * 3)); break;
      case 'ring': g = new THREE.RingGeometry(0.36, 0.5, Math.max(12, seg * 4)); g.rotateX(-Math.PI / 2); break;
      case 'disc': g = new THREE.CircleGeometry(0.5, Math.max(12, seg * 4)); g.rotateX(-Math.PI / 2); break;
      default: g = boxGeometry();
    }
    if (p.type === 'cylinder' || p.type === 'cone') remapRoundUVs(g, seg, p.type === 'cylinder' && taper > 0);
    g.userData = g.userData || {};
    g.userData.shared = true;
    geoCache.set(key, g);
    return g;
  }

  // ---- polygon meshes (edited / "point mode" shapes): { verts:[[x,y,z]..], faces:[[i,j,k,(l..)]..] }
  const faceCells = (n) => { const cols = Math.max(1, Math.ceil(Math.sqrt(n))); return { cols, rows: Math.max(1, Math.ceil(n / cols)) }; };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function faceNormal(mesh, fi) {
    const f = mesh.faces[fi], v = mesh.verts;
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < f.length; i++) {
      const a = v[f[i]], b = v[f[(i + 1) % f.length]];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return nrm([nx, ny, nz]);
  }
  function faceCenter(mesh, fi) {
    const f = mesh.faces[fi], c = [0, 0, 0];
    for (const i of f) { const v = mesh.verts[i]; c[0] += v[0]; c[1] += v[1]; c[2] += v[2]; }
    return c.map(x => x / f.length);
  }
  // The flat (2D) shape of one mesh face, used as its texture template.
  //   { kind: 'rect' }                       a true rectangle: the texture cell is stretched over it (as boxes are)
  //   { kind: 'poly', pts: [[x,y],..] }      anything else (triangles, trapezoids, kites, n-gons...): the face is unfolded
  //                                          onto its own plane, keeping its real proportions, and fitted into the cell.
  //                                          pts are in cell display coordinates: 0..1, y pointing DOWN, one per face vertex.
  const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
  function faceFlat(mesh, fi) {
    const f = mesh.faces[fi], V = f.map(i => mesh.verts[i]), n = V.length;
    if (n === 4) {
      const e1 = sub(V[1], V[0]), e2 = sub(V[3], V[0]), l1 = vlen(e1), l2 = vlen(e2);
      const miss = vlen(sub([V[0][0] + V[2][0], V[0][1] + V[2][1], V[0][2] + V[2][2]], [V[1][0] + V[3][0], V[1][1] + V[3][1], V[1][2] + V[3][2]]));
      if (l1 > 1e-6 && l2 > 1e-6 && miss < 1e-3 * Math.max(l1, l2) && Math.abs(dot(e1, e2)) < 1e-3 * l1 * l2) return { kind: 'rect', l1, l2, e1: nrm(e1), e2: nrm(e2), nn: faceNormal(mesh, fi), fx: 0.98 / l1, fy: 0.98 / l2 };
    }
    const nn = faceNormal(mesh, fi);
    let e1 = null;
    for (let k = 0; k < n && !e1; k++) { // first usable edge direction, projected into the face plane
      const d = sub(V[(k + 1) % n], V[k]), pd = [d[0] - nn[0] * dot(d, nn), d[1] - nn[1] * dot(d, nn), d[2] - nn[2] * dot(d, nn)];
      if (vlen(pd) > 1e-6) e1 = nrm(pd);
    }
    if (!e1) e1 = nrm(cross(nn, Math.abs(nn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const e2 = cross(nn, e1); // "up" in the template: the interior lies to the left of the first edge
    const q = V.map(v => { const d = sub(v, V[0]); return [dot(d, e1), dot(d, e2)]; });
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of q) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const s = 0.98 / Math.max(x1 - x0, y1 - y0, 1e-6), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return { kind: 'poly', pts: q.map(p => [0.5 + (p[0] - cx) * s, 0.5 - (p[1] - cy) * s]), e1, e2, nn, fx: s, fy: s };
  }
  function meshGeometry(mesh) {
    const pos = [], nor = [], uv = [], idx = [];
    const { cols, rows } = faceCells(mesh.faces.length);
    let base = 0;
    mesh.faces.forEach((f, fi) => {
      if (f.length < 3) return;
      const n = faceNormal(mesh, fi);
      const cell = cellRect(fi % cols, Math.floor(fi / cols), cols, rows);
      const du = cell.u1 - cell.u0, dv = cell.v1 - cell.v0;
      const flat = faceFlat(mesh, fi);
      f.forEach((vi, k) => {
        const v = mesh.verts[vi];
        pos.push(v[0], v[1], v[2]); nor.push(n[0], n[1], n[2]);
        if (flat.kind === 'rect') { const [u, w] = [[0, 0], [1, 0], [1, 1], [0, 1]][k]; uv.push(cell.u0 + u * du * 0.98 + du * 0.01, cell.v0 + w * dv * 0.98 + dv * 0.01); }
        else uv.push(cell.u0 + flat.pts[k][0] * du, cell.v0 + (1 - flat.pts[k][1]) * dv);
      });
      for (let k = 1; k < f.length - 1; k++) idx.push(base, base + k, base + k + 1);
      base += f.length;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.userData = { shared: false };
    return g;
  }

  const MeshOps = (() => {
    const orient = (m) => {
      // make every face wind outwards (convex starting shapes): compare face normal with direction from the mesh centre
      const c = [0, 0, 0];
      m.verts.forEach(v => { c[0] += v[0]; c[1] += v[1]; c[2] += v[2]; });
      c[0] /= m.verts.length; c[1] /= m.verts.length; c[2] /= m.verts.length;
      m.faces.forEach((f, fi) => { if (dot(faceNormal(m, fi), sub(faceCenter(m, fi), c)) < 0) f.reverse(); });
      return m;
    };
    function fromPrim(p) {
      const sz = vec(p.size, [1, 1, 1]), s = typeof p.scale === 'number' ? p.scale : 1;
      const S = (v) => [v[0] * sz[0] * s, v[1] * sz[1] * s, v[2] * sz[2] * s];
      let verts = [], faces = [];
      const seg = Math.max(3, Math.min(16, p.seg | 0 || 8));
      if (p.type === 'mesh') return { verts: clone(p.verts), faces: clone(p.faces) };
      if (p.type === 'box') {
        const key = (v) => v.join(',');
        const map = new Map();
        for (const f of BOX_FACES) { const face = []; for (const c of f.c) { const k = key(c); if (!map.has(k)) { map.set(k, verts.length); verts.push(S(c)); } face.push(map.get(k)); } faces.push(face); }
      } else if (p.type === 'plane') {
        verts = [[-.5, -.5, 0], [.5, -.5, 0], [.5, .5, 0], [-.5, .5, 0]].map(S); faces = [[0, 1, 2, 3]];
      } else if (p.type === 'cylinder' || p.type === 'cone') {
        const taper = p.type === 'cone' ? 0 : (typeof p.taper === 'number' ? p.taper : 1);
        const bot = [], top = [];
        for (let k = 0; k < seg; k++) { const a = k / seg * Math.PI * 2; bot.push(verts.length); verts.push(S([Math.cos(a) * .5, -.5, Math.sin(a) * .5])); }
        if (taper > 0.001) { for (let k = 0; k < seg; k++) { const a = k / seg * Math.PI * 2; top.push(verts.length); verts.push(S([Math.cos(a) * .5 * taper, .5, Math.sin(a) * .5 * taper])); } }
        const apex = taper > 0.001 ? -1 : verts.push(S([0, .5, 0])) - 1;
        for (let k = 0; k < seg; k++) { const k2 = (k + 1) % seg; faces.push(apex >= 0 ? [bot[k], bot[k2], apex] : [bot[k], bot[k2], top[k2], top[k]]); }
        faces.push(bot.slice()); if (top.length) faces.push(top.slice());
      } else { // sphere
        const lon = Math.max(6, Math.min(12, seg)), lat = Math.max(4, Math.round(lon * 0.6));
        const rings = [];
        verts.push(S([0, .5, 0]));
        for (let j = 1; j < lat; j++) { const th = j / lat * Math.PI; const ring = []; for (let k = 0; k < lon; k++) { const a = k / lon * Math.PI * 2; ring.push(verts.length); verts.push(S([Math.sin(th) * Math.cos(a) * .5, Math.cos(th) * .5, Math.sin(th) * Math.sin(a) * .5])); } rings.push(ring); }
        const south = verts.push(S([0, -.5, 0])) - 1;
        for (let k = 0; k < lon; k++) { const k2 = (k + 1) % lon; faces.push([0, rings[0][k], rings[0][k2]]); faces.push([south, rings[rings.length - 1][k2], rings[rings.length - 1][k]]); for (let j = 0; j < rings.length - 1; j++) faces.push([rings[j][k], rings[j + 1][k], rings[j + 1][k2], rings[j][k2]]); }
      }
      return orient({ verts: verts.map(v => v.map(x => Math.round(x * 10000) / 10000)), faces });
    }
    function removeUnused(m) {
      const used = new Set(); m.faces.forEach(f => f.forEach(i => used.add(i)));
      const remap = new Map(); const verts = [];
      m.verts.forEach((v, i) => { if (used.has(i)) { remap.set(i, verts.length); verts.push(v); } });
      m.verts = verts; m.faces = m.faces.map(f => f.map(i => remap.get(i)));
      return m;
    }
    function insertOnEdge(m, a, b, nv) {
      m.faces.forEach((f, fi) => {
        for (let i = 0; i < f.length; i++) {
          const p = f[i], q = f[(i + 1) % f.length];
          if ((p === a && q === b) || (p === b && q === a)) { f.splice(i + 1, 0, nv); return; }
        }
      });
    }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    function splitEdge(m, fi, ei, t) {
      const f = m.faces[fi]; const a = f[ei % f.length], b = f[(ei + 1) % f.length];
      const k = t == null ? 0.5 : Math.max(0.02, Math.min(0.98, t)), A = m.verts[a], B = m.verts[b];
      const nv = m.verts.push([A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k]) - 1;
      insertOnEdge(m, a, b, nv);
      return nv;
    }
    function splitFace(m, fi) {
      const f = m.faces[fi].slice(); const n = f.length;
      const mids = [];
      for (let i = 0; i < n; i++) {
        const a = f[i], b = f[(i + 1) % n];
        // the midpoint is also inserted into any neighbouring face that shares the edge, so no cracks open up
        const nv = m.verts.push(mid(m.verts[a], m.verts[b])) - 1;
        insertOnEdge(m, a, b, nv);
        mids.push(nv);
      }
      const c = m.verts.push(faceCenter({ verts: m.verts, faces: [f] }, 0)) - 1;
      const out = [];
      if (n === 3) { out.push([f[0], mids[0], mids[2]], [f[1], mids[1], mids[0]], [f[2], mids[2], mids[1]], [mids[0], mids[1], mids[2]]); }
      else { for (let i = 0; i < n; i++) out.push([f[i], mids[i], c, mids[(i + n - 1) % n]]); }
      m.faces.splice(fi, 1, ...out);
      return fi;
    }
    function extrudeFace(m, fi, d) {
      const f = m.faces[fi]; const n = faceNormal(m, fi);
      const nf = f.map(vi => m.verts.push([m.verts[vi][0] + n[0] * d, m.verts[vi][1] + n[1] * d, m.verts[vi][2] + n[2] * d]) - 1);
      const sides = f.map((vi, i) => [vi, f[(i + 1) % f.length], nf[(i + 1) % f.length], nf[i]]);
      m.faces.splice(fi, 1, nf, ...sides);
      return fi;
    }
    function scaleFace(m, fi, k) {
      const c = faceCenter(m, fi);
      for (const vi of new Set(m.faces[fi])) { const v = m.verts[vi]; m.verts[vi] = [c[0] + (v[0] - c[0]) * k, c[1] + (v[1] - c[1]) * k, c[2] + (v[2] - c[2]) * k]; }
    }
    function deleteFace(m, fi) { if (m.faces.length > 1) { m.faces.splice(fi, 1); removeUnused(m); return true; } return false; }
    function deleteVertex(m, vi) {
      const keep = m.faces.filter(f => !f.includes(vi));
      if (keep.length < 1) return false;
      m.faces = keep.map(f => f.slice());
      m.faces = m.faces.map(f => f.map(i => (i > vi ? i - 1 : i)));
      m.verts.splice(vi, 1);
      removeUnused(m);
      return true;
    }
    function flipFace(m, fi) { m.faces[fi].reverse(); }
    function cleanFaces(m) {
      m.faces = m.faces.map(f => { const g = f.filter((i, k) => i !== f[(k + 1) % f.length]); return g; }).filter(f => f.length >= 3);
      removeUnused(m);
    }
    // weld every point of a face into one point (at the middle of the face)
    function collapseFace(m, fi) {
      const f = Array.from(new Set(m.faces[fi])); if (f.length < 2) return false;
      const c = faceCenter(m, fi), keep = f[0], drop = new Set(f.slice(1));
      m.verts[keep] = c;
      m.faces = m.faces.map(q => q.map(i => (drop.has(i) ? keep : i)));
      cleanFaces(m);
      return m.faces.length > 0;
    }
    // inset + extrude with a draft angle (degrees): the new top is pushed along the normal, and sideways by sin(angle)
    // (positive angle flares outwards). Returns the index of the new top face. inset 0..0.95, extrude may be negative.
    function bevelFace(m, fi, inset, extrude, angle) {
      const f = m.faces[fi], n = f.length, nrm = faceNormal(m, fi), c = faceCenter(m, fi);
      const ins = Math.max(0, Math.min(0.95, inset || 0)), a = (angle || 0) * Math.PI / 180;
      const ring = ins > 1e-6 ? f.map(vi => { const v = m.verts[vi]; return m.verts.push([c[0] + (v[0] - c[0]) * (1 - ins), c[1] + (v[1] - c[1]) * (1 - ins), c[2] + (v[2] - c[2]) * (1 - ins)]) - 1; }) : f;
      const out = [];
      if (ring !== f) for (let i = 0; i < n; i++) out.push([f[i], f[(i + 1) % n], ring[(i + 1) % n], ring[i]]);
      let top = ring;
      if (Math.abs(extrude || 0) > 1e-6) {
        top = ring.map(vi => {
          const v = m.verts[vi]; let r = [v[0] - c[0], v[1] - c[1], v[2] - c[2]];
          const dn = r[0] * nrm[0] + r[1] * nrm[1] + r[2] * nrm[2]; r = [r[0] - nrm[0] * dn, r[1] - nrm[1] * dn, r[2] - nrm[2] * dn];
          const rl = Math.hypot(r[0], r[1], r[2]) || 1, e = extrude, ca = Math.cos(a), sa = Math.sin(a);
          return m.verts.push([v[0] + nrm[0] * e * ca + r[0] / rl * e * sa, v[1] + nrm[1] * e * ca + r[1] / rl * e * sa, v[2] + nrm[2] * e * ca + r[2] / rl * e * sa]) - 1;
        });
        for (let i = 0; i < n; i++) out.push([ring[i], ring[(i + 1) % n], top[(i + 1) % n], top[i]]);
      }
      out.push(top.slice());
      m.faces.splice(fi, 1, ...out);
      return fi + out.length - 1;
    }
    const usesEdge = (f, a, b) => { for (let i = 0; i < f.length; i++) { const p = f[i], q = f[(i + 1) % f.length]; if ((p === a && q === b) || (p === b && q === a)) return true; } return false; };
    // delete the faces that touch an edge
    function deleteEdge(m, a, b) {
      const keep = m.faces.filter(f => !usesEdge(f, a, b));
      if (keep.length < 1 || keep.length === m.faces.length) return false;
      m.faces = keep; removeUnused(m); return true;
    }
    // pull a new quad out of an edge, in the direction of the average normal of the faces that share it
    function extrudeEdge(m, a, b, d) {
      const n = [0, 0, 0]; let cnt = 0;
      m.faces.forEach((f, fi) => { if (usesEdge(f, a, b)) { const fn = faceNormal(m, fi); n[0] += fn[0]; n[1] += fn[1]; n[2] += fn[2]; cnt++; } });
      const dir = cnt ? nrm(n) : [0, 1, 0];
      const A = m.verts[a], B = m.verts[b];
      const na = m.verts.push([A[0] + dir[0] * d, A[1] + dir[1] * d, A[2] + dir[2] * d]) - 1, nb = m.verts.push([B[0] + dir[0] * d, B[1] + dir[1] * d, B[2] + dir[2] * d]) - 1;
      m.faces.push([a, b, nb, na]);
      return { face: m.faces.length - 1, verts: [na, nb] };
    }
    function moveVertex(m, vi, d) { const v = m.verts[vi]; m.verts[vi] = [v[0] + d[0], v[1] + d[1], v[2] + d[2]]; }
    function addVertexAtFaceCenter(m, fi) { return m.verts.push(faceCenter(m, fi)) - 1; }
    return { fromPrim, splitEdge, splitFace, extrudeFace, scaleFace, deleteFace, deleteVertex, flipFace, collapseFace, bevelFace, deleteEdge, extrudeEdge, usesEdge, moveVertex, removeUnused, addVertexAtFaceCenter, faceNormal, faceCenter, orient };
  })();

  // ---- texture compositing: colour + library pattern + painted png + face
  const texCache = new Map();
  const imgCache = new Map();

  function drawOps(ctx, ops, ox, oy, size) {
    const k = size / 128;
    for (const o of ops || []) {
      ctx.fillStyle = o.c || '#000'; ctx.strokeStyle = o.c || '#000';
      if (o.op === 'rect') ctx.fillRect(ox + o.x * k, oy + o.y * k, o.w * k, o.h * k);
      else if (o.op === 'circle') { ctx.beginPath(); ctx.arc(ox + o.x * k, oy + o.y * k, o.r * k, 0, Math.PI * 2); ctx.fill(); }
      else if (o.op === 'line' && o.pts && o.pts.length >= 4) {
        ctx.lineWidth = (o.w || 4) * k; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(ox + o.pts[0] * k, oy + o.pts[1] * k);
        for (let i = 2; i < o.pts.length; i += 2) ctx.lineTo(ox + o.pts[i] * k, oy + o.pts[i + 1] * k);
        ctx.stroke();
      } else if (o.op === 'poly' && o.pts && o.pts.length >= 6) {
        ctx.beginPath(); ctx.moveTo(ox + o.pts[0] * k, oy + o.pts[1] * k);
        for (let i = 2; i < o.pts.length; i += 2) ctx.lineTo(ox + o.pts[i] * k, oy + o.pts[i + 1] * k);
        ctx.closePath(); ctx.fill();
      }
    }
  }
  function primLayout(p) {
    if (p.type === 'box') return { cols: BOX_GRID.cols, rows: BOX_GRID.rows, cells: BOX_FACES.map(f => ({ id: f.id, col: f.cell[0], row: f.cell[1], w: 1, h: 1, shape: 'rect' })) };
    if (p.type === 'mesh') {
      const { cols, rows } = faceCells((p.faces || []).length);
      const m = { verts: p.verts || [], faces: p.faces || [] };
      return { cols, rows, cells: m.faces.map((f, i) => { const c = { id: 'f' + i, col: i % cols, row: Math.floor(i / cols), w: 1, h: 1, shape: 'rect' }; if (f.length >= 3) { const fl = faceFlat(m, i); if (fl.kind === 'poly') { c.shape = 'poly'; c.poly = fl.pts; } } return c; }) };
    }
    if (p.type === 'cylinder' || p.type === 'cone') {
      const seg = Math.max(3, Math.min(32, p.seg | 0 || 8)), taper = typeof p.taper === 'number' ? p.taper : 1;
      const cells = [{ id: 'side', col: 0, row: 0, w: 2, h: 1, shape: 'rect', grid: [seg, 1] }];
      if (p.type === 'cylinder' && taper > 0) cells.push({ id: 'top', col: 0, row: 1, w: 1, h: 1, shape: 'circle', grid: [seg, 0] });
      cells.push({ id: 'bottom', col: 1, row: 1, w: 1, h: 1, shape: 'circle', grid: [seg, 0] });
      return { cols: 2, rows: 2, cells };
    }
    if (p.type === 'sphere') { const seg = Math.max(3, Math.min(32, p.seg | 0 || 8)); return { cols: 1, rows: 1, cells: [{ id: 'all', col: 0, row: 0, w: 1, h: 1, shape: 'rect', grid: [Math.max(6, seg), Math.max(4, Math.round(seg * 0.86))] }] }; }
    return { cols: 1, rows: 1, cells: [{ id: 'all', col: 0, row: 0, w: 1, h: 1, shape: 'rect' }] };
  }

  // Where is a point of the painted template on the 3D shape?  (cx, cy) are 0..1 inside the cell, cy downward.
  // Returns { p:[x,y,z], outline:[[x,y,z],..] } in the shape's own (unit) space, i.e. the space of its mesh before size/scale.
  function uvToLocal(p, cellId, cx, cy) {
    const tv = 1 - cy, TAU = Math.PI * 2;
    const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    if (p.type === 'box') {
      const f = BOX_FACES.find(q => q.id === cellId); if (!f) return null;
      const c = f.c, bot = lerp3(c[0], c[1], cx), top = lerp3(c[3], c[2], cx);
      return { p: lerp3(bot, top, tv), outline: c.slice() };
    }
    if (p.type === 'plane') return { p: [cx - 0.5, tv - 0.5, 0], outline: [[-.5, -.5, 0], [.5, -.5, 0], [.5, .5, 0], [-.5, .5, 0]] };
    if (p.type === 'sphere') {
      const seg = Math.max(3, Math.min(32, p.seg | 0 || 8)), ws = Math.max(6, seg), hs = Math.max(4, Math.round(seg * 0.86));
      const at = (u, r) => { const ph = u * TAU, th = r * Math.PI; return [-0.5 * Math.cos(ph) * Math.sin(th), 0.5 * Math.cos(th), 0.5 * Math.sin(ph) * Math.sin(th)]; };
      const i = Math.min(ws - 1, Math.floor(cx * ws)), j = Math.min(hs - 1, Math.floor((1 - tv) * hs));
      return { p: at(cx, 1 - tv), outline: [at(i / ws, j / hs), at((i + 1) / ws, j / hs), at((i + 1) / ws, (j + 1) / hs), at(i / ws, (j + 1) / hs)] };
    }
    if (p.type === 'cylinder' || p.type === 'cone') {
      const seg = Math.max(3, Math.min(32, p.seg | 0 || 8)), taper = typeof p.taper === 'number' ? p.taper : 1;
      const rTop = p.type === 'cone' ? 0 : 0.5 * taper, rBot = 0.5;
      if (cellId === 'side') {
        const rad = (t) => rTop + (1 - t) * (rBot - rTop), at = (u, t) => [rad(t) * Math.sin(u * TAU), t - 0.5, rad(t) * Math.cos(u * TAU)];
        const i = Math.min(seg - 1, Math.floor(cx * seg));
        return { p: at(cx, tv), outline: [at(i / seg, 1), at((i + 1) / seg, 1), at((i + 1) / seg, 0), at(i / seg, 0)] };
      }
      const top = cellId === 'top', r = top ? rTop : rBot, sign = top ? 1 : -1, y = top ? 0.5 : -0.5;
      const c = (cx - 0.5) * 2, sn = (tv - 0.5) * 2 / sign;
      const ring = []; for (let k = 0; k < seg; k++) ring.push([r * Math.sin(k / seg * TAU), y, r * Math.cos(k / seg * TAU)]);
      return { p: [r * sn, y, r * c], outline: ring };
    }
    if (p.type === 'mesh') {
      const fi = parseInt(String(cellId).slice(1), 10), f = (p.faces || [])[fi]; if (!f) return null;
      const V = f.map(i => p.verts[i]), n = V.length;
      const flat = faceFlat({ verts: p.verts, faces: p.faces }, fi);
      if (flat.kind === 'rect') return { p: lerp3(lerp3(V[0], V[1], cx), lerp3(V[3], V[2], cx), tv), outline: V };
      // unfolded polygon: find the fan triangle (0,k,k+1) of the flat shape that contains the cursor and interpolate inside it.
      // Outside the polygon there is no matching spot on the model: p is null but the outline of the face is still returned.
      const P = flat.pts;
      for (let k = 1; k < n - 1; k++) {
        const a = P[0], b = P[k], c = P[k + 1], det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(det) < 1e-12) continue;
        const l1 = ((b[1] - c[1]) * (cx - c[0]) + (c[0] - b[0]) * (cy - c[1])) / det, l2 = ((c[1] - a[1]) * (cx - c[0]) + (a[0] - c[0]) * (cy - c[1])) / det, l3 = 1 - l1 - l2, e = -1e-6;
        if (l1 >= e && l2 >= e && l3 >= e) return { p: [0, 1, 2].map(j => l1 * V[0][j] + l2 * V[k][j] + l3 * V[k + 1][j]), outline: V };
      }
      return { p: null, outline: V };
    }
    return null;
  }
  // The opposite of uvToLocal: a point on a mesh face (in the shape's own space) -> where it sits in that face's texture cell
  // ({cx, cy} 0..1 across the cell, cy downward). `inside` says whether the point really is within the face.
  function uvFromLocal(p, fi, pt) {
    const f = (p.faces || [])[fi]; if (!f || f.length < 3) return null;
    const m = { verts: p.verts, faces: p.faces }, V = f.map(i => p.verts[i]), flat = faceFlat(m, fi), cl = (v) => Math.max(0, Math.min(1, v));
    if (flat.kind === 'rect') {
      const e1 = sub(V[1], V[0]), e2 = sub(V[3], V[0]), d = sub(pt, V[0]), a = dot(d, e1) / dot(e1, e1), b = dot(d, e2) / dot(e2, e2);
      return { cx: 0.01 + 0.98 * cl(a), cy: 0.99 - 0.98 * cl(b), inside: a >= 0 && a <= 1 && b >= 0 && b <= 1 };
    }
    let best = null;
    for (let k = 1; k < V.length - 1; k++) {
      const v0 = sub(V[k], V[0]), v1 = sub(V[k + 1], V[0]), v2 = sub(pt, V[0]), d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1), den = d00 * d11 - d01 * d01;
      if (Math.abs(den) < 1e-12) continue;
      const l1 = (d11 * d20 - d01 * d21) / den, l2 = (d00 * d21 - d01 * d20) / den, l0 = 1 - l1 - l2, mn = Math.min(l0, l1, l2);
      if (!best || mn > best.mn) best = { mn, cx: l0 * flat.pts[0][0] + l1 * flat.pts[k][0] + l2 * flat.pts[k + 1][0], cy: l0 * flat.pts[0][1] + l1 * flat.pts[k][1] + l2 * flat.pts[k + 1][1] };
    }
    return best ? { cx: cl(best.cx), cy: cl(best.cy), inside: best.mn >= -1e-4 } : null;
  }
  // Outline of a mesh face in its texture cell (display coordinates 0..1, y down) plus how texture fractions relate to model units
  function faceTemplate(p, fi) {
    const f = (p.faces || [])[fi]; if (!f || f.length < 3) return null;
    const fl = faceFlat({ verts: p.verts, faces: p.faces }, fi);
    if (fl.kind === 'rect') return { kind: 'rect', poly: [[0.01, 0.99], [0.99, 0.99], [0.99, 0.01], [0.01, 0.01]], fx: fl.fx, fy: fl.fy, e1: fl.e1, e2: fl.e2, nn: fl.nn, l1: fl.l1, l2: fl.l2 };
    return { kind: 'poly', poly: fl.pts, fx: fl.fx, fy: fl.fy, e1: fl.e1, e2: fl.e2, nn: fl.nn };
  }
  const DEFAULT_TEX_RES = 64;
  function texRes(p, hasFace) { return (p.tex && p.tex.res) || DEFAULT_TEX_RES; }

  function getPrimTexture(p, colorHex, faceDef) {
    const hasTex = !!(p.tex && (p.tex.lib || p.tex.png));
    const hasFace = !!(p.faceTarget && faceDef);
    if (!hasTex && !hasFace) return null;
    const res = texRes(p, hasFace);
    const layout = primLayout(p);
    const lib = hasTex && p.tex.lib ? getTexture(p.tex.lib) : null;
    const key = [p.type, p.decal ? 'decal' : '', p.keyColor ? p.keyColor + (p.keyTol || 8) : '', res, layout.cols, layout.rows, colorHex, lib ? lib.id + hashStr(JSON.stringify(lib.ops)) : '', hasTex && p.tex.png ? hashStr(p.tex.png) : '', hasFace ? faceDef.id + hashStr(faceDef.png || JSON.stringify(faceDef.ops)) : ''].join('~');
    if (texCache.has(key)) return texCache.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = layout.cols * res; canvas.height = layout.rows * res;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    const paint = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!p.decal) { ctx.fillStyle = colorHex; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      if (lib) for (const c of layout.cells) for (let tx = 0; tx < (c.w || 1); tx++) for (let ty = 0; ty < (c.h || 1); ty++) drawOps(ctx, lib.ops, (c.col + tx) * res, (c.row + ty) * res, res);
      const png = hasTex && p.tex.png;
      if (png) { const img = imgCache.get(png); if (img && img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, canvas.width, canvas.height); }
      if (hasFace) {
        const fc = p.type === 'box' ? layout.cells.find(c => c.id === 'front') : layout.cells[0];
        if (fc) {
          if (faceDef.png) { const img = imgCache.get(faceDef.png); if (img && img.complete && img.naturalWidth) ctx.drawImage(img, fc.col * res, fc.row * res, res, res); }
          drawOps(ctx, faceDef.ops, fc.col * res, fc.row * res, res);
        }
      }
      if (p.keyColor && /^#[0-9a-f]{6}$/i.test(p.keyColor)) {   // "make this colour transparent": pixels close to the key colour lose their alpha
        try {
          const kr = parseInt(p.keyColor.slice(1, 3), 16), kg = parseInt(p.keyColor.slice(3, 5), 16), kb = parseInt(p.keyColor.slice(5, 7), 16), tol = Math.max(0, Math.min(100, Number(p.keyTol) || 8)) * 2.55;
          const im = ctx.getImageData(0, 0, canvas.width, canvas.height), d = im.data;
          for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - kr) <= tol && Math.abs(d[i + 1] - kg) <= tol && Math.abs(d[i + 2] - kb) <= tol) d[i + 3] = 0;
          ctx.putImageData(im, 0, 0);
        } catch (e) { /* tainted canvas: leave as is */ }
      }
      tex.needsUpdate = true;
    };
    const pending = [];
    if (hasTex && p.tex.png) pending.push(p.tex.png);
    if (hasFace && faceDef.png) pending.push(faceDef.png);
    for (const src of pending) {
      if (!imgCache.has(src)) { const img = new Image(); img.onload = paint; img.src = src; imgCache.set(src, img); }
      else if (!imgCache.get(src).complete) imgCache.get(src).addEventListener('load', paint);
    }
    paint();
    texCache.set(key, tex);
    return tex;
  }
  function invalidateCaches() { texCache.clear(); }

  // ------------------------------------------------------------------ rig builder
  function configure(h) { Object.assign(hooks, h); }
  const isReady = () => store.loaded && !!getItem(FIXED_FILES.skeletons, 'humanoid');

  function mirrorPrim(p) {
    const q = Object.assign({}, p);
    q.pos = vec(p.pos); q.pos[0] = -q.pos[0];
    const r = vec(p.rot); q.rot = [r[0], -r[1], -r[2]];
    q._mirrored = true;
    return q;
  }

  function buildRig(cfgIn, opts) {
    opts = opts || {};
    const cfg = normalizeChar(cfgIn);
    const skel = getSkeleton(cfg.skeleton);
    const root = new THREE.Group();
    const bones = {};
    const motions = [];
    const rig = { root, bones, motions, cfg, skeleton: skel, parts: {}, groups: {}, sockets: {}, playable: !!skel.playable };

    for (const b of skel.bones) {
      const g = new THREE.Group();
      g.name = 'bone:' + b.id;
      const pos = vec(b.pos);
      g.position.set(pos[0], pos[1], pos[2]);
      g.userData.rest = { pos, rot: vec(b.rot) };
      g.rotation.set(g.userData.rest.rot[0] * DEG, g.userData.rest.rot[1] * DEG, g.userData.rest.rot[2] * DEG);
      (b.parent && bones[b.parent] ? bones[b.parent] : root).add(g);
      bones[b.id] = g;
    }
    const rootBone = bones[skel.rootBone || skel.bones[0].id];
    const boneDef = (id) => skel.bones.find(b => b.id === id);

    // sockets: skeleton defaults, then whatever the chosen parts define
    const sockets = {};
    for (const s of (skel.sockets || [])) sockets[s.id] = { bone: s.bone, pos: vec(s.pos) };

    // resolve parts for each slot
    const equipped = [];
    for (const slot of (skel.slots || [])) {
      let part = opts.partOverrides && opts.partOverrides[slot.id] !== undefined ? opts.partOverrides[slot.id] : null;
      if (!part) { const pid = cfg.parts[slot.id]; part = slot.kind === 'face' ? null : getPart(skel, slot.id, pid); }
      if (opts.hideSlots && opts.hideSlots.includes(slot.id)) part = null;
      if (part) { equipped.push({ slot, part }); rig.parts[slot.id] = part; }
    }
    for (const { slot, part } of equipped) {
      if (slot.accessory) continue;
      for (const [name, p] of Object.entries(part.sockets || {})) sockets[name] = { bone: (sockets[name] && sockets[name].bone) || part.bone || slot.bone, pos: vec(p) };
    }
    // joints (elbow / knee): sockets below the joint (the hand) ride on the lower bone
    const jointsOf = (id) => opts.noJoints ? null : (skel.joints || []).find(j => j.bone === id && bones[j.child]);
    for (const so of Object.values(sockets)) { const j = jointsOf(so.bone); if (j && so.pos[1] < j.y) { so.bone = j.child; so.pos = [so.pos[0], so.pos[1] - j.y, so.pos[2]]; } }
    // splits one prim at its bone's joint: [{prim, bone}] (box / cylinder crossing the joint are cut in two, others follow their centre)
    function splitAtJoint(p, boneId) {
      const j = jointsOf(boneId);
      if (!j) return [{ prim: p, bone: boneId }];
      const pos = vec(p.pos), sz = vec(p.size, [1, 1, 1]), eps = 1e-4;
      const flat = !p.rot || p.rot.every(v => !v);
      const top = pos[1] + sz[1] / 2, bot = pos[1] - sz[1] / 2;
      const lower = (q, y) => Object.assign({}, q, { pos: [pos[0], y - j.y, pos[2]] });
      if (bot >= j.y - eps) return [{ prim: p, bone: boneId }];
      if (top <= j.y + eps) return [{ prim: lower(p, pos[1]), bone: j.child }];
      if ((p.type === 'box' || p.type === 'cylinder') && flat && !p.taper) {
        const uh = top - j.y, lh = j.y - bot;
        return [{ prim: Object.assign({}, p, { pos: [pos[0], j.y + uh / 2, pos[2]], size: [sz[0], uh, sz[2]] }), bone: boneId },
                { prim: Object.assign({}, p, { pos: [pos[0], -lh / 2, pos[2]], size: [sz[0], lh, sz[2]] }), bone: j.child }];
      }
      return pos[1] < j.y ? [{ prim: lower(p, pos[1]), bone: j.child }] : [{ prim: p, bone: boneId }];
    }
    rig.sockets = sockets;
    const overrides = {};
    for (const { part } of equipped) Object.assign(overrides, part.overrides || {});

    const faceDef = cfg.parts.face ? (opts.faceOverride || getFace(cfg.parts.face)) : null;
    const matCache = new Map();
    const getMat = (color, tex, p) => {
      const key = color + '|' + (tex ? tex.uuid || tex.id || Math.random() : '') + '|' + (p.opacity || 1) + '|' + (p.type === 'plane' ? 'd' : 's') + (p.decal ? 'D' : '') + (p.keyColor || p.cutout ? 'K' : '');
      let m = matCache.get(key);
      if (!m) {
        const o = { color: new THREE.Color(color) };
        if (tex) { o.map = tex; o.color = new THREE.Color('#ffffff'); }
        if (typeof p.opacity === 'number' && p.opacity < 1) { o.transparent = true; o.opacity = p.opacity; }
        if (p.decal || p.keyColor || p.cutout) { o.transparent = true; o.alphaTest = 0.02; if (p.keyColor || p.cutout) o.side = THREE.DoubleSide; }
        if (p.type === 'plane' || p.type === 'mesh') o.side = THREE.DoubleSide;
        m = new THREE.MeshLambertMaterial(o);
        rig._mats = rig._mats || [];
        rig._mats.push(m);
        matCache.set(key, m);
      }
      return m;
    };

    const build = (pass) => {
      for (const { slot, part } of equipped) {
        if (!!slot.accessory !== pass) continue;
        const baseBone = part.bone || slot.bone;
        let attachBone = baseBone, attachPos = [0, 0, 0];
        if (part.attach && sockets[part.attach]) { attachBone = sockets[part.attach].bone; attachPos = sockets[part.attach].pos; }
        const pv = vec(part.pivot);
        const groups = {};
        const groupFor = (boneId) => {
          if (!bones[boneId]) boneId = baseBone;
          if (groups[boneId]) return groups[boneId];
          const g = new THREE.Group();
          g.name = 'part:' + slot.id + ':' + part.id;
          g.userData.slot = slot.id; g.userData.partId = part.id;
          const isAttachBone = boneId === attachBone && part.attach;
          g.position.set(pv[0] + (isAttachBone ? attachPos[0] : 0), pv[1] + (isAttachBone ? attachPos[1] : 0), pv[2] + (isAttachBone ? attachPos[2] : 0));
          bones[boneId].add(g);
          groups[boneId] = g;
          return g;
        };
        const primMeshes = {};
        const addPrim = (p0, boneId, mirrored) => {
          let p = Object.assign({}, p0, overrides[p0.id] || {});
          if (mirrored) p = mirrorPrim(p);
          const mesh = makePrimMesh(p, cfg, faceDef, getMat);
          mesh.userData = { primId: p0.id, slot: slot.id, partId: part.id, mirrored: !!mirrored };
          groupFor(boneId).add(mesh);
          (primMeshes[p0.id] = primMeshes[p0.id] || []).push(mesh);
          return mesh;
        };
        for (const p of (part.prims || [])) {
          const boneId = p.bone || baseBone;
          for (const seg of splitAtJoint(p, boneId)) {   // arms / legs bend: the lower half rides on the elbow / knee bone
            addPrim(seg.prim, seg.bone, false);
            if (p.mirror) {
              const mb = boneDef(seg.bone)?.mirror;
              addPrim(seg.prim, mb && bones[mb] ? mb : seg.bone, true);
            }
          }
        }
        const mainGroup = groups[baseBone] || groups[attachBone] || groupFor(baseBone);
        rig.groups[slot.id] = mainGroup;
        for (const m of (part.motion || [])) {
          const obj = m.prim ? (primMeshes[m.prim] && primMeshes[m.prim][0]) : mainGroup;
          if (!obj) continue;
          const ax = m.axis || 'y';
          motions.push({ obj, axis: ax, init: obj.rotation[ax], amp: Number(m.amp) || 0, speed: Number(m.speed) || 1, base: Number(m.base) || 0, phase: Number(m.phase) || 0, byId: !!m.phaseById });
        }
      }
    };
    build(false);
    build(true);

    // legacy interface used by gameplay code
    const leg = skel.legacy || {};
    rig.pivot = rootBone;
    for (const [field, boneId] of Object.entries(leg)) {
      if (field === 'heldToolHolder') continue;
      rig[field] = bones[boneId] || null;
    }
    rig.hatGroup = rig.groups.hat || new THREE.Group();
    if (!opts.bare) {
      const hand = sockets.hand_r;
      const holder = new THREE.Group();
      if (hand && bones[hand.bone]) { holder.position.set(hand.pos[0], hand.pos[1], hand.pos[2]); bones[hand.bone].add(holder); }
      rig.heldToolHolder = holder;
      rig.currentToolMesh = hooks.buildHeldToolMesh ? hooks.buildHeldToolMesh('punch') : new THREE.Group();
      holder.add(rig.currentToolMesh);
      rig.equippedVisualId = 'punch';
      if (skel.playable) {
        if (hooks.buildGlider) { rig.gliderGroup = hooks.buildGlider(); root.add(rig.gliderGroup); }
        if (hooks.buildJetpack) { rig.jetpackGroup = hooks.buildJetpack(); rootBone.add(rig.jetpackGroup); }
        if (hooks.buildShield) { rig.shieldGroup = hooks.buildShield(); rootBone.add(rig.shieldGroup); }
      }
    }
    return rig;
  }

  // ---- "part" shapes: a shape that is a whole other model (map tile, character / animal part, weapon, skin, item, spell ...)
  // { type:'part', ref:{ src:'tile'|'charpart'|'weapon'|'skin'|'item'|'spell', id }, pos, rot, size (scale ×), scale }
  const partSources = {};
  let partDepth = 0;
  function registerPartSource(src, o) { partSources[src] = o; }
  const listPartSources = () => Object.keys(partSources).map(k => ({ src: k, label: partSources[k].label || k }));
  function listPartChoices(src) { const o = partSources[src]; try { return o ? o.list() : []; } catch (e) { return []; } }
  function resolvePartPrims(ref) {
    const o = ref && partSources[ref.src];
    if (!o) return [];
    try { return o.prims(ref.id) || []; } catch (e) { return []; }
  }
  function makePartGroup(p, cfg) {
    const g = new THREE.Group();
    if (partDepth > 3) return g;   // a part that (indirectly) contains itself stops here
    partDepth++;
    try { g.add(buildPrimsGroup(p._inline || resolvePartPrims(p.ref), cfg)); } finally { partDepth--; }
    return g;
  }
  function makePrimMesh(p, cfg, faceDef, getMat) {
    if (p.type === 'part') {
      const g = makePartGroup(p, cfg);
      const pos0 = vec(p.pos), rot0 = vec(p.rot), s0 = typeof p.scale === 'number' ? p.scale : 1, sz0 = vec(p.size, [1, 1, 1]);
      g.position.set(pos0[0], pos0[1], pos0[2]);
      g.rotation.set(rot0[0] * DEG, rot0[1] * DEG, rot0[2] * DEG);
      g.scale.set(sz0[0] * s0 * (p._mirrored ? -1 : 1), sz0[1] * s0, sz0[2] * s0);
      if (p.tag) g.userData.tag = p.tag;
      return g;
    }
    const color = resolveColor(p.color, cfg);
    const geo = p.type === 'mesh' ? meshGeometry({ verts: p.verts || [], faces: p.faces || [] }) : getGeometry(p);
    const tex = getPrimTexture(p, color, faceDef);
    const mesh = new THREE.Mesh(geo, getMat(color, tex, p));
    const pos = vec(p.pos), rot = vec(p.rot);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
    const s = typeof p.scale === 'number' ? p.scale : 1;
    const sz = p.type === 'mesh' ? [1, 1, 1] : vec(p.size, [1, 1, 1]);
    mesh.scale.set(sz[0] * s * (p._mirrored && p.type === 'mesh' ? -1 : 1), sz[1] * s, sz[2] * s);
    mesh.castShadow = p.cast !== false;
    if (p.tag) mesh.userData.tag = p.tag;   // body-part / car-mount tag (see js/bodyparts.js)
    return mesh;
  }


  // A plain group of meshes from a list of shapes (used for held weapons, bullets and shields in the game itself).
  // Shapes use the same format as character parts, so anything made in the part editor works. Colours may use the character tokens (@accent ...).
  function buildPrimsGroup(prims, cfg, motionDefs) {
    const group = new THREE.Group(), cache = new Map(), mats = [];
    cfg = cfg || {};
    const getMat = (color, tex, p) => {
      const key = color + '|' + (tex ? tex.uuid || tex.id || Math.random() : '') + '|' + (p.opacity || 1) + '|' + (p.type === 'plane' ? 'd' : 's') + (p.decal ? 'D' : '') + (p.keyColor || p.cutout ? 'K' : '') + (p.glow ? 'G' : '');
      let m = cache.get(key);
      if (!m) {
        const o = { color: new THREE.Color(color) };
        if (tex) { o.map = tex; o.color = new THREE.Color('#ffffff'); }
        if (typeof p.opacity === 'number' && p.opacity < 1) { o.transparent = true; o.opacity = p.opacity; }
        if (p.decal || p.keyColor || p.cutout) { o.transparent = true; o.alphaTest = 0.02; if (p.keyColor || p.cutout) o.side = THREE.DoubleSide; }
        if (p.type === 'plane' || p.type === 'mesh') o.side = THREE.DoubleSide;
        m = p.glow ? new THREE.MeshBasicMaterial(o) : new THREE.MeshLambertMaterial(o); // glow = unlit (bullets, lenses, flames)
        mats.push(m); cache.set(key, m);
      }
      return m;
    };
    for (const p of (prims || [])) {
      try { const m = makePrimMesh(p, cfg, null, getMat); m.userData = { primId: p.id }; if (p.type === 'plane' || p.type === 'mesh') m.castShadow = false; group.add(m); } catch (e) { console.warn('weapon shape skipped', e); }
    }
    group.userData.mats = mats;
    // procedural motion (same data as a part's "motion" list): [{prim, axis, amp, speed, base, phase}]
    if (Array.isArray(motionDefs) && motionDefs.length) {
      group.userData.motions = [];
      for (const m of motionDefs) {
        const obj = m.prim ? group.children.find(c => c.userData && c.userData.primId === m.prim) : group;
        if (!obj) continue;
        const ax = m.axis || 'y';
        group.userData.motions.push({ obj, axis: ax, init: obj.rotation[ax], amp: Number(m.amp) || 0, speed: Number(m.speed) || 1, base: Number(m.base) || 0, phase: Number(m.phase) || 0 });
      }
    }
    return group;
  }

  function animateGroup(group, tSec) {
    const ms = group && group.userData && group.userData.motions;
    if (!ms) return;
    for (const m of ms) m.obj.rotation[m.axis] = m.init + (m.base + m.amp * Math.sin(tSec * m.speed + m.phase)) * DEG;
  }
  function disposeRig(rig) {
    if (!rig || !rig.root) return;
    rig.root.traverse(o => { if (o.isMesh && o.geometry && o.geometry.userData && o.geometry.userData.shared === false) o.geometry.dispose(); });
    (rig._mats || []).forEach(m => m.dispose && m.dispose());
  }

  // ------------------------------------------------------------------ per-frame: part motion, bone reset, animation sampling
  function updateMotion(rig, tSec, id) {
    if (!rig || !rig.motions) return;
    for (const m of rig.motions) {
      m.obj.rotation[m.axis] = m.init + (m.base + m.amp * Math.sin(tSec * m.speed + m.phase + (m.byId ? (id || 0) : 0))) * DEG;
    }
  }
  function resetBones(rig, ids) {
    for (const [id, g] of Object.entries(rig.bones || {})) {
      if (ids && !ids.includes(id)) continue;
      const r = g.userData.rest;
      g.position.set(r.pos[0], r.pos[1], r.pos[2]);
      g.rotation.set(r.rot[0] * DEG, r.rot[1] * DEG, r.rot[2] * DEG);
    }
  }

  const EASE = {
    linear: t => t,
    sine: t => 0.5 - 0.5 * Math.cos(Math.PI * t),
    in: t => t * t,
    out: t => 1 - (1 - t) * (1 - t),
    step: () => 0,
  };
  const EASES = Object.keys(EASE);

  function buildTracks(anim) {
    const tracks = {};
    for (const fr of (anim.frames || [])) {
      for (const [bone, d] of Object.entries(fr.bones || {})) {
        const t = tracks[bone] = tracks[bone] || { r: [], p: [] };
        if (d.r) t.r.push({ f: fr.f, v: vec(d.r), e: fr.ease || 'sine' });
        if (d.p) t.p.push({ f: fr.f, v: vec(d.p), e: fr.ease || 'sine' });
      }
    }
    for (const t of Object.values(tracks)) { t.r.sort((a, b) => a.f - b.f); t.p.sort((a, b) => a.f - b.f); }
    anim._tracks = tracks;
    return tracks;
  }
  function sampleTrack(list, fr, length, loop) {
    if (!list.length) return null;
    if (list.length === 1) return list[0].v;
    let k0 = null, k1 = null;
    for (let i = 0; i < list.length; i++) { if (list[i].f <= fr) k0 = list[i]; else { k1 = list[i]; break; } }
    let f0, f1;
    if (!k0) { if (!loop) return list[0].v; k0 = list[list.length - 1]; f0 = k0.f - length; k1 = list[0]; f1 = k1.f; }
    else if (!k1) { if (!loop) return k0.v; k1 = list[0]; f0 = k0.f; f1 = k1.f + length; }
    else { f0 = k0.f; f1 = k1.f; }
    const span = f1 - f0;
    if (span <= 0) return k0.v;
    const t = (EASE[k0.e] || EASE.sine)((fr - f0) / span);
    return [k0.v[0] + (k1.v[0] - k0.v[0]) * t, k0.v[1] + (k1.v[1] - k0.v[1]) * t, k0.v[2] + (k1.v[2] - k0.v[2]) * t];
  }
  function sampleAnim(anim, frame) {
    const tracks = anim._tracks || buildTracks(anim);
    const L = Math.max(1, anim.length || 1);
    let fr = frame;
    if (anim.loop) { fr = ((fr % L) + L) % L; } else fr = Math.max(0, Math.min(L, fr));
    const pose = {};
    for (const [bone, t] of Object.entries(tracks)) {
      const r = sampleTrack(t.r, fr, L, anim.loop), p = sampleTrack(t.p, fr, L, anim.loop);
      if (r || p) pose[bone] = { r, p };
    }
    return pose;
  }
  function applyPose(rig, pose, weight) {
    const w = weight == null ? 1 : weight;
    for (const [bone, d] of Object.entries(pose)) {
      const g = rig.bones[bone]; if (!g) continue;
      const rest = g.userData.rest;
      if (d.r) g.rotation.set((rest.rot[0] + d.r[0] * w) * DEG, (rest.rot[1] + d.r[1] * w) * DEG, (rest.rot[2] + d.r[2] * w) * DEG);
      if (d.p) g.position.set(rest.pos[0] + d.p[0] * w, rest.pos[1] + d.p[1] * w, rest.pos[2] + d.p[2] * w);
    }
  }
  function playAt(rig, anim, timeSec) {
    resetBones(rig);
    applyPose(rig, sampleAnim(anim, timeSec * (anim.fps || 24)));
  }
  const animDuration = (a) => (a.length || 1) / (a.fps || 24);

  // knees and elbows follow the swing of the hip / shoulder (called every frame before emotes; an emote's own keys win)
  function jointBend(rig) {
    const b = rig && rig.bones; if (!b || !b.kneeL) return;
    for (const s of ['L', 'R']) {
      const leg = b['leg' + s], knee = b['knee' + s], arm = b['arm' + s], el = b['elbow' + s];
      if (leg && knee) knee.rotation.x = Math.min(2.2, Math.max(0, leg.rotation.x) * 0.9 + 0.03);
      if (arm && el) el.rotation.x = -(0.1 + Math.min(0.8, Math.abs(arm.rotation.x) * 0.3));
    }
  }
  // emotes (win / lose / taunt / any animation id) layered on top of the normal locomotion pose
  function startEmote(player, animOrRole, opts) {
    if (!player || !player.rig || !player.rig.bones) return false;
    const anim = typeof animOrRole === 'string' && ['win', 'lose', 'taunt', 'death'].includes(animOrRole) ? resolveAnim(player.rig.cfg, animOrRole) : (typeof animOrRole === 'string' ? getAnimation(animOrRole) : animOrRole);
    if (!anim) return false;
    player.emote = { anim: anim.id, t: 0, sticky: !!(opts && opts.sticky) || anim.category === 'win' || anim.category === 'lose', role: animOrRole };
    return true;
  }
  function stopEmote(player) {
    if (player && player.emote) { player.emote = null; if (player.rig) resetBones(player.rig); }
  }
  function updateEmote(player, dt, moving) {
    const e = player.emote;
    if (!e || !player.rig) return false;
    const anim = getAnimation(e.anim);
    if (!anim) { player.emote = null; return false; }
    if (moving && !e.sticky) { stopEmote(player); return false; }
    e.t += dt;
    const dur = animDuration(anim);
    if (!anim.loop && e.t >= dur && !anim.hold) { stopEmote(player); return false; }
    playAt(player.rig, anim, anim.loop ? e.t : Math.min(e.t, dur));
    return true;
  }
  // data-driven idle / walk when a character has them assigned (otherwise gameplay keeps its procedural swing)
  function locomotion(player, dt, speed, walkCycle) {
    const rig = player.rig;
    if (!rig || !rig.cfg) return false;
    const moving = speed > 0.25;
    const anim = resolveAnim(rig.cfg, moving ? 'walk' : 'idle');
    if (!anim) return false;
    resetBones(rig);
    const frame = moving ? ((walkCycle / (Math.PI * 2)) % 1) * anim.length : ((performance.now() / 1000) * (anim.fps || 24)) % Math.max(1, anim.length);
    applyPose(rig, sampleAnim(anim, frame));
    return true;
  }

  // simple actor for NPCs / animals / enemies: const a = CharRig.createActor({skeleton:'quadruped', parts:{...}}); a.update(dt, speed)
  function createActor(cfg, opts) {
    const rig = buildRig(cfg, Object.assign({ bare: true }, opts || {}));
    const actor = { rig, root: rig.root, t: 0, walkCycle: 0, id: Math.floor(Math.random() * 100) };
    actor.update = (dt, speed) => {
      actor.t += dt;
      const moving = (speed || 0) > 0.2;
      const anim = getAnimation(rig.cfg.anims[moving ? 'walk' : 'idle']) || listAnimations(rig.skeleton.id).find(a => a.category === (moving ? 'walk' : 'idle'));
      if (anim) { resetBones(rig); applyPose(rig, sampleAnim(anim, actor.t * (anim.fps || 24) * (moving ? Math.max(0.5, Math.min(2, speed / 3)) : 1))); }
      updateMotion(rig, actor.t, actor.id);
    };
    return actor;
  }

  // ------------------------------------------------------------------ thumbnails (one shared offscreen renderer)
  let thumb = null;
  const thumbCache = new Map();
  function ensureThumb() {
    if (thumb !== null) return thumb || null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setSize(128, 128, false);
      renderer.setClearColor(0x000000, 0);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.0));
      const d = new THREE.DirectionalLight(0xffffff, 0.8);
      d.position.set(2, 4, 3);
      scene.add(d);
      const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 60);
      thumb = { renderer, scene, camera, canvas };
    } catch (e) { console.warn('CharRig thumbnails unavailable', e); thumb = false; }
    return thumb || null;
  }
  function renderThumb(cfg, o) {
    o = o || {};
    const t = ensureThumb();
    if (!t) return null;
    cfg = normalizeChar(cfg);
    const key = o.cacheKey || (hashStr(JSON.stringify([cfg.skeleton, cfg.parts, cfg.skinColor, cfg.shirtColor, cfg.pantsColor, cfg.accentColor, cfg.shoeColor, cfg.hairColor, o.slot || '', o.partId || '', o.size || 0])) + (o.partOverride ? hashStr(JSON.stringify(o.partOverride)) : ''));
    if (thumbCache.has(key)) return thumbCache.get(key);
    const skel = getSkeleton(cfg.skeleton);
    const slot = o.slot ? getSlot(skel, o.slot) : null;
    const rigOpts = { bare: true };
    if (o.slot && o.partOverride !== undefined) rigOpts.partOverrides = { [o.slot]: o.partOverride };
    const rig = buildRig(o.slot && o.partId !== undefined && o.partOverride === undefined ? Object.assign({}, cfg, { parts: Object.assign({}, cfg.parts, { [o.slot]: o.partId }) }) : cfg, rigOpts);
    // make the thumbnail pose the figure with a neutral idle frame
    const idle = listAnimations(skel.id).find(a => a.category === 'idle');
    if (idle) playAt(rig, idle, 0);
    t.scene.add(rig.root);
    const view = slot && slot.zoom ? slot.zoom : (skel.view || { y: 0.85, d: 3.5 });
    const yaw = (slot && slot.zoom && slot.zoom.yaw != null ? slot.zoom.yaw : 0) + 0.55;
    t.camera.position.set(Math.sin(yaw) * view.d, view.y + view.d * 0.12, Math.cos(yaw) * view.d);
    t.camera.lookAt(0, view.y, 0);
    t.renderer.render(t.scene, t.camera);
    const url = t.canvas.toDataURL('image/png');
    t.scene.remove(rig.root);
    disposeRig(rig);
    thumbCache.set(key, url);
    return url;
  }
  // Renders any THREE.Object3D (a weapon model, a tile) to a data URL, auto-framed. Cached when o.cacheKey is given.
  function renderObject(obj, o) {
    o = o || {};
    const t = ensureThumb();
    if (!t || !obj) return null;
    if (o.cacheKey && thumbCache.has(o.cacheKey)) return thumbCache.get(o.cacheKey);
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z) || 1;
    const holder = new THREE.Group();
    obj.position.sub(c);
    holder.add(obj);
    holder.rotation.y = o.yaw != null ? o.yaw : 0.6;
    t.scene.add(holder);
    const d = r * 1.9 + 0.3;
    t.camera.position.set(d * 0.55, d * 0.45, d * 0.8);
    t.camera.lookAt(0, 0, 0);
    t.renderer.render(t.scene, t.camera);
    const url = t.canvas.toDataURL('image/png');
    t.scene.remove(holder);
    if (o.cacheKey) thumbCache.set(o.cacheKey, url);
    return url;
  }
  function clearThumbs() { thumbCache.clear(); }

  // Animated avatar for 2D UI (e.g. the match results screen): plays the character's `role` animation
  // (win / lose / taunt / idle ...) and draws each frame onto `canvas` using the shared offscreen renderer.
  //   const av = CharRig.createAvatar(cfg, 'win', canvas);  av.draw(timeSeconds);  av.dispose();
  function createAvatar(cfg, role, canvas, o) {
    o = o || {};
    const t = ensureThumb();
    if (!t || !canvas) return null;
    cfg = normalizeChar(cfg);
    const skel = getSkeleton(cfg.skeleton);
    const rig = buildRig(cfg, { bare: true });
    const anim = resolveAnim(cfg, role) || listAnimations(skel.id).find(a => a.category === role) || listAnimations(skel.id).find(a => a.category === 'idle') || null;
    const dur = anim ? animDuration(anim) : 1;
    const view = skel.view || { y: 0.85, d: 3.5 };
    const yaw = o.yaw != null ? o.yaw : 0.3;
    const ctx2d = canvas.getContext('2d');
    let dead = false;
    return {
      anim, rig,
      draw(timeSec) {
        if (dead || !ctx2d) return;
        if (anim) {
          // win / lose animations are usually one-shots: loop them so the avatar keeps celebrating / sulking
          const tt = (timeSec || 0);
          playAt(rig, anim, anim.loop ? tt : (dur > 0 ? tt % dur : 0));
        }
        t.scene.add(rig.root);
        t.camera.position.set(Math.sin(yaw) * view.d, view.y + view.d * 0.12, Math.cos(yaw) * view.d);
        t.camera.lookAt(0, view.y, 0);
        t.renderer.render(t.scene, t.camera);
        ctx2d.clearRect(0, 0, canvas.width, canvas.height);
        ctx2d.drawImage(t.canvas, 0, 0, t.canvas.width, t.canvas.height, 0, 0, canvas.width, canvas.height);
        t.scene.remove(rig.root);
      },
      dispose() { if (!dead) { dead = true; try { t.scene.remove(rig.root); disposeRig(rig); } catch (e) { /* ignore */ } } }
    };
  }

  // ------------------------------------------------------------------ misc exposed helpers
  function newPrim(type, extra) {
    return Object.assign({ id: 'p' + Math.floor(Math.random() * 1e6).toString(36), type, pos: [0, 0, 0], size: type === 'plane' ? [0.3, 0.3, 1] : [0.2, 0.2, 0.2], color: '@accent', seg: type === 'box' || type === 'plane' ? undefined : 8 }, extra || {});
  }

  // The world stands things at block y + 1 while a block is drawn up to y + 0.5: draw them down by the difference.
  // Only the picture moves; positions, collisions and hit tests are unchanged.
  const FOOT_DROP = -0.5;
  function ground(obj) {
    const root = obj && (obj.root || obj); if (!root || root.userData.lift) return obj;
    const lift = new THREE.Group(); lift.name = 'ground-lift'; lift.position.y = FOOT_DROP;
    for (const c of root.children.slice()) lift.add(c);
    root.add(lift); root.userData.lift = lift; return obj;
  }
  // seats, swings, vehicles and ropes already place the body by eye: no drop there
  function settle(players) {
    for (const p of players || []) {
      const lift = p && p.rig && p.rig.root && p.rig.root.userData.lift; if (!lift) continue;
      const held = p.sittingChair || p.swingId || p.slideState || p.zipState || p.ropeState || p.poleState || (p.drivingCarId !== null && p.drivingCarId !== undefined);
      lift.position.y = held ? 0 : FOOT_DROP;
    }
  }
  return {
    ground, settle, FOOT_DROP,
    renderObject, registerPartSource, listPartSources, listPartChoices, resolvePartPrims, animateGroup,
    DEG, COLOR_TOKENS, FIXED_FILES, EASES, BOX_FACES, BOX_GRID, MeshOps,
    load, isReady, isLoaded: () => store.loaded, onChange, configure,
    getItems, getItem, saveItem, removeItem, uniqueId, exportFile, exportBundle, importText, resetOverlay, saveCharacterPresets, detectServer,
    getSkeleton, listSkeletons, getSlot, getPart, listParts, getFace, getTexture, getAnimation, listAnimations, defaultAnimFor, resolveAnim,
    normalizeChar, resolveColor, primLayout, uvToLocal, uvFromLocal, faceTemplate, texRes, DEFAULT_TEX_RES, getPrimTexture, meshGeometry, hashStr,
    buildRig, buildPrimsGroup, disposeRig, updateMotion, resetBones, sampleAnim, applyPose, playAt, animDuration, startEmote, stopEmote, updateEmote, jointBend, locomotion, createActor,
    renderThumb, clearThumbs, createAvatar, newPrim, clone, vec, _store: store,
  };
})();
