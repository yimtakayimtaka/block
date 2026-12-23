'use strict';

/* Character Studio - Voxels tab.  Pick X / Y / Z cells and a voxel size, then click voxels in the 3D view to paint / add / erase them.
 * Views: orbit (drag), top / bottom / front / back / left / right.  A "layer" slider hides the upper layers so inner voxels can be reached.
 * Saving groups face-connected voxels of the same colour into single mesh objects (VoxelEngine.toPrims); the object can then be
 * textured with the normal part editor and is available everywhere as a part (library "Voxel model"). */
(() => {
  const A = CharStudio.api, VE = window.VoxelEngine, IE = window.InventoryEngine, clone = CharRig.clone;
  if (!VE || !A.editorScreen) return;
  const where = (r) => (r === 'file' ? ' → data/voxels.json' : ' (browser storage — run tools/devserver.py to write the file, or ⬇ Export)');
  const PALETTE = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1', '#1e88e5', '#8e24aa', '#ec407a', '#6d4c41', '#ffffff', '#9e9e9e', '#212121'];
  const VIEWS = { orbit: null, top: [0, 1.45], bottom: [0, -1.2], front: [0, 0], back: [Math.PI, 0], left: [-Math.PI / 2, 0], right: [Math.PI / 2, 0] };
  const group = () => { const g = new THREE.Group(); g.name = 'voxel-edit'; return g; };
  let cur = null;   // active editor state (so the preview / tab can clean up)

  function previewModel(m) { try { const vp = A.ensureViewport(); A.clearPreview(); return vp; } catch (e) { return null; } }

  // ------------------------------------------------------------------ the tab
  A.registerTab('voxels', {
    label: 'Voxels',
    cards() {
      const cards = VE.list().map(m => ({ kind: 'card', id: m.id, label: m.name || m.id, sub: m.nx + '×' + m.ny + '×' + m.nz + ' @ ' + m.size, icon: '🧱', data: m }));
      cards.push({ kind: 'card', id: 'new', label: '+ New voxel model', sub: 'build from voxels', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) {
      A.clearPreview();
      if (card.isNew) { info.textContent = 'Create a voxel model'; return; }
      try { A.previewPrims(card.data.prims && card.data.prims.length ? card.data.prims : VE.toPrims(card.data), card.label); } catch (e) { /* no viewport */ }
      info.textContent = (card.data.description || card.label) + '  [' + card.id + ']';
    },
    choose(card, scr) { if (card.isNew) return create(scr); A.go('voxeledit', { id: card.id }); },
    edit(card) { if (!card.isNew) A.go('voxeledit', { id: card.id }); },
    copy(card, scr) { if (card.isNew) return; const c = clone(card.data); c.id = IE.uniqueId(VE.list().map(p => p.id), c.id + '_copy'); c.name += ' copy'; VE.upsert(c).then(() => { A.toast('Copied'); scr.refresh(); }); },
    del(card, scr) { if (card.isNew) return; A.confirmModal('Delete voxel model "' + card.label + '"?', async () => { await VE.remove(card.id); A.toast('Deleted'); scr.refresh(); }); },
  });
  function create(scr) {
    const ask = (t, d, cb) => A.prompt(t, String(d), (v) => { if (v === null || v === undefined || v === '') return; cb(v); });
    ask('Model name', 'My Voxel Model', (name) => ask('Width  (X cells, 1-48)', 8, (x) => ask('Height  (Y cells, 1-48)', 8, (y) => ask('Depth  (Z cells, 1-48)', 8, (z) => ask('Voxel size  (units, e.g. 0.1 = 10 cm)', 0.1, (sz) => {
      const m = VE.newModel(x, y, z, sz, name);
      m.id = IE.uniqueId(VE.list().map(q => q.id), name);
      VE.upsert(m).then(() => { scr.refresh(); A.go('voxeledit', { id: m.id }); });
    })))));
  }

  // ------------------------------------------------------------------ the editor
  A.registerScreen('voxeledit', (params) => {
    const src = params.model ? null : VE.get(params.id);
    const draft = clone(params.model || src || VE.newModel(8, 8, 8, 0.1, params.id));
    if (!draft.id) draft.id = params.id;
    let saved = params.model ? '' : JSON.stringify(draft), scr, map = VE.toMap(draft);   // a model made from shapes starts 'unsaved'
    const st = { tool: 'paint', color: PALETTE[5], view: 'orbit', layer: draft.ny - 1, hover: null, root: null, mesh: null, box: null, hl: null, dirtyMesh: true };
    cur = st;
    const dirty = () => { sync(); return JSON.stringify(draft) !== saved; };
    const sync = () => { VE.fromMap(draft, map); };
    const touch = () => { st.dirtyMesh = true; if (draft.textured) { draft.textured = false; A.toast('Voxels changed — the object will be rebuilt (texture edits reset) when saved', 3200); } };
    const key = (x, y, z) => x + ',' + y + ',' + z;
    const inBox = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < draft.nx && y < draft.ny && z < draft.nz;
    const shown = (x, y, z) => y <= st.layer && map.has(key(x, y, z));

    // ---- 3D display: exterior faces of the visible voxels in one vertex-coloured mesh
    function rebuild() {
      st.dirtyMesh = false;
      if (!st.root) return;
      if (st.mesh) { st.root.remove(st.mesh); if (st.mesh.geometry) st.mesh.geometry.dispose(); st.mesh = null; }
      if (showObject()) return;   // textured: only the textured object is drawn
      const s = draft.size, pos = [], nor = [], col = [], idx = [];
      const ox = -draft.nx * s / 2, oz = -draft.nz * s / 2;
      let base = 0;
      for (const [k, c] of map) {
        const [x, y, z] = k.split(',').map(Number); if (y > st.layer) continue;
        const color = new THREE.Color(c);
        for (let d = 0; d < 3; d++) for (const sg of [-1, 1]) {
          const n = [x, y, z]; n[d] += sg; if (shown(n[0], n[1], n[2])) continue;
          const u = (d + 1) % 3, v = (d + 2) % 3, plane = [x, y, z][d] + (sg > 0 ? 1 : 0);
          const corner = (a, b) => { const q = [0, 0, 0]; q[d] = plane; q[u] = [x, y, z][u] + a; q[v] = [x, y, z][v] + b; return [ox + q[0] * s, q[1] * s, oz + q[2] * s]; };
          let quad = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]; if (sg < 0) quad = quad.reverse();
          const nn = [0, 0, 0]; nn[d] = sg;
          for (const q of quad) { pos.push(q[0], q[1], q[2]); nor.push(nn[0], nn[1], nn[2]); col.push(color.r, color.g, color.b); }
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3); base += 4;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      st.mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
      st.root.add(st.mesh);
    }
    function buildFrame() {
      if (!st.root) return;
      if (st.box) { st.root.remove(st.box); st.box = null; }
      const w = draft.nx * draft.size, h = draft.ny * draft.size, d = draft.nz * draft.size;
      try {
        const g = new THREE.BoxGeometry(w, h, d);
        st.box = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x4a6fa5 }));
        st.box.position.set(0, h / 2, 0); st.root.add(st.box);
      } catch (e) { /* mock renderer */ }
      const vp = A.S.vp;
      if (vp) { vp.target = [0, h / 2, 0]; vp.dist = Math.max(w, h, d) * 2.4 + 0.3; if (vp.floor) vp.floor.scale.set(Math.max(w, d) * 0.55 + 0.05, 1, Math.max(w, d) * 0.55 + 0.05); }
    }
    function setHighlight(cell) {
      st.hover = cell;
      if (!st.root) return;
      if (!st.hl) { try { st.hl = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xffff00 })); st.root.add(st.hl); } catch (e) { return; } }
      st.hl.visible = !!cell;
      if (cell) { const s = draft.size; st.hl.scale.set(s * 1.02, s * 1.02, s * 1.02); st.hl.position.set(-draft.nx * s / 2 + (cell[0] + 0.5) * s, (cell[1] + 0.5) * s, -draft.nz * s / 2 + (cell[2] + 0.5) * s); }
    }

    // ---- picking: walk the ray through the grid (so empty cells can be targeted as well)
    function castCell(e) {
      const vp = A.S.vp; if (!vp || !vp.renderer || !THREE.Raycaster) return null;
      const r = vp.canvas.getBoundingClientRect();
      const rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), vp.camera);
      const s = draft.size, o = rc.ray.origin, dv = rc.ray.direction;
      const org = [o.x / s + draft.nx / 2, o.y / s, o.z / s + draft.nz / 2], dir = [dv.x, dv.y, dv.z], dims = [draft.nx, draft.ny, draft.nz];
      return VE.raycast(org, dir, dims, (x, y, z) => shown(x, y, z), st.layer);
    }
    function act(e) {
      const hit = castCell(e); if (!hit) return;
      const [x, y, z] = hit.cell;
      if (st.tool === 'paint') { if (hit.solid) { map.set(key(x, y, z), st.color.toLowerCase()); touch(); } else if (hit.ground) { map.set(key(hit.ground[0], 0, hit.ground[1]), st.color.toLowerCase()); touch(); } }
      else if (st.tool === 'add') { const t = hit.solid ? hit.prev : hit.ground ? [hit.ground[0], 0, hit.ground[1]] : null; if (t && inBox(t[0], t[1], t[2]) && t[1] <= st.layer) { map.set(key(t[0], t[1], t[2]), st.color.toLowerCase()); touch(); } }
      else if (st.tool === 'erase') { if (hit.solid) { map.delete(key(x, y, z)); touch(); } }
      else if (st.tool === 'pick') { if (hit.solid) { st.color = map.get(key(x, y, z)); scr.refill(true); } }
      rebuild(); scr.refill(true);
    }
    // the screen hooks the studio viewport calls
    const hooks = {
      onPick: (obj, e) => act(e),
      onHover: (e) => { const h = castCell(e); setHighlight(h ? (st.tool === 'add' && h.solid ? h.prev : h.cell) : null); },
    };

    const VIEW_ORDER = Object.keys(VIEWS);
    function setView(v) {
      st.view = v; const vp = A.S.vp; if (!vp) return;
      vp.auto = false; if (VIEWS[v]) { vp.yaw = VIEWS[v][0]; vp.pitch = VIEWS[v][1]; } else { vp.yaw = 0.7; vp.pitch = 0.5; }
      // the side / top views look through a very narrow lens (nearly orthographic, like the part editor's views); orbit uses the normal lens
      const fov = VIEWS[v] ? 10 : 40;
      if (vp.camera && vp.camera.fov !== fov) { vp.camera.fov = fov; vp.camera.updateProjectionMatrix(); }
      const w = draft.nx * draft.size, h = draft.ny * draft.size, d = draft.nz * draft.size;
      vp.target = [0, h / 2, 0]; vp.dist = (Math.max(w, h, d) * 2.4 + 0.3) * (VIEWS[v] ? Math.tan(20 * Math.PI / 180) / Math.tan(5 * Math.PI / 180) : 1);
      if (scr && scr.refill) scr.refill(true);
    }
    const nextView = () => setView(VIEW_ORDER[(VIEW_ORDER.indexOf(st.view) + 1) % VIEW_ORDER.length]);
    const TOOLS = ['paint', 'add', 'erase', 'pick'];
    const cycleTool = (d) => { st.tool = TOOLS[(TOOLS.indexOf(st.tool) + d + TOOLS.length) % TOOLS.length]; A.toast('Tool: ' + st.tool, 900); scr.refill(true); };
    function hints() { A.setHints([['mouse', 'Click: use tool'], ['mouse', 'Right click: next view'], ['l1', 'Previous tool'], ['r1', 'Next tool'], ['start', 'Next view'], ['↑↓', 'Row'], ['←→', 'Change value'], ['circle', 'Back']]); }
    // the textured object (after "texture / edit as an object") is shown INSTEAD of the plain voxels, never on top of them
    function showObject() {
      if (st.obj) { st.root.remove(st.obj); st.obj = null; }
      if (!st.root || !draft.textured || !draft.prims || !draft.prims.length) return false;
      try { const g = CharRig.buildPrimsGroup(clone(draft.prims), {}, null); st.obj = g; st.root.add(g); return true; } catch (e) { console.warn(e); return false; }
    }
    function detach() {
      const vp = A.S.vp;
      if (vp && st.root) { vp.scene.remove(st.root); }
      if (st.mesh && st.mesh.geometry) st.mesh.geometry.dispose();
      st.root = null; st.mesh = null; st.box = null; st.hl = null; st.obj = null;
      if (A.S.fxTick === tick) A.S.fxTick = null;
      A.S.noAuto = false;
      if (vp) { vp.auto = true; vp.target = [0, 0.85, 0]; vp.dist = 3.4; if (vp.floor) vp.floor.scale.set(1, 1, 1); if (vp.camera && vp.camera.fov !== 40) { vp.camera.fov = 40; vp.camera.updateProjectionMatrix(); } }
    }
    const tick = () => { if (st.dirtyMesh) rebuild(); };
    function start() {
      const vp = A.ensureViewport(); A.clearPreview();
      if (!vp) return;
      detach();   // never keep two copies in the scene
      st.root = group(); vp.scene.add(st.root); A.S.noAuto = true;
      Object.assign(scr, hooks);
      buildFrame(); rebuild(); setView('orbit'); hints();
      A.S.fxTick = tick;
    }
    function stop() { detach(); cur = null; }

    // "edit as voxels": the result is written back into the shape list of the part / tile that was opened
    function applyBack() {
      sync();
      const prims = VE.toPrims(draft), off = draft.offset || [0, 0, 0];
      for (const q of prims) q.pos = off.slice();
      params.onApply(prims); saved = JSON.stringify(draft);
      A.toast('Written back into the object (' + prims.length + ' shape' + (prims.length === 1 ? '' : 's') + ') — save the object to keep it', 4200);
    }
    async function save() {
      if (params.onApply) { applyBack(); scr.refill(true); return; }
      sync(); const r = await VE.upsert(draft); saved = JSON.stringify(draft);
      const stt = VE.stats(draft);
      A.toast('Saved "' + draft.name + '" — ' + stt.voxels + ' voxels → ' + stt.groups + ' object' + (stt.groups === 1 ? '' : 's') + where(r), 4200); scr.refill(true);
    }
    async function textureAsObject() {
      if (params.onApply) { applyBack(); A.back(); return; }
      await save();
      const m = VE.get(draft.id);
      A.openModel({ id: m.id, name: m.name, prims: clone(m.prims) }, 'Voxel object — ' + m.name + ' (texture / edit)', null, async (p) => {
        const c = VE.get(draft.id) || clone(draft); c.prims = clone(p.prims); c.textured = true; draft.textured = true; draft.prims = clone(p.prims);
        const r = await VE.upsert(Object.assign(clone(c), { textured: true, prims: clone(p.prims) })); A.toast('Object saved as a part' + where(r), 3200);
      });
    }
    const R = (fn) => (v) => { fn(v); };
    function items() {
      const stt = VE.stats(Object.assign({}, draft, { voxels: (sync(), draft.voxels) }));
      const dim = (label, k) => ({ kind: 'num', label, get: () => draft[k], set: (v) => { sync(); VE.resize(draft, k === 'nx' ? v : draft.nx, k === 'ny' ? v : draft.ny, k === 'nz' ? v : draft.nz); map = VE.toMap(draft); st.layer = Math.min(st.layer, draft.ny - 1); touch(); buildFrame(); rebuild(); scr.refill(true); }, step: 1, dec: 0, min: 1, max: 48 });
      return [
        { kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'info', label: 'Now', get: () => stt.voxels + ' voxels  →  ' + stt.groups + ' object' + (stt.groups === 1 ? '' : 's') + ' when saved' },
        { kind: 'info', label: 'Showing', get: () => (draft.textured ? 'the textured object (editing a voxel goes back to plain voxels and resets the texture)' : 'plain voxels') },
        { kind: 'header', label: 'Box' },
        dim('Width (X cells)', 'nx'), dim('Height (Y cells)', 'ny'), dim('Depth (Z cells)', 'nz'),
        { kind: 'num', label: 'Voxel size (units)', get: () => draft.size, set: (v) => { draft.size = v; buildFrame(); st.dirtyMesh = true; }, step: 0.01, dec: 2, min: 0.01, max: 2 },
        { kind: 'header', label: 'Editing' },
        { kind: 'choice', label: 'Tool', get: () => st.tool, options: [{ v: 'paint', l: '🖌 Paint (recolour a voxel)' }, { v: 'add', l: '➕ Add (next to a voxel)' }, { v: 'erase', l: '⌫ Erase' }, { v: 'pick', l: '💧 Pick colour' }], set: (v) => { st.tool = v; } },
        { kind: 'color', label: 'Colour', get: () => st.color, set: (v) => { st.color = v; } },
        { kind: 'choice', label: 'Palette', get: () => (PALETTE.includes(st.color) ? st.color : 'custom'), options: PALETTE.map(v => ({ v, l: v })).concat(PALETTE.includes(st.color) ? [] : [{ v: 'custom', l: st.color }]), set: (v) => { if (v !== 'custom') { st.color = v; scr.refill(true); } } },
        { kind: 'choice', label: 'View', get: () => st.view, options: Object.keys(VIEWS).map(v => ({ v, l: v === 'orbit' ? 'orbit (drag to rotate)' : v })), set: (v) => setView(v) },
        { kind: 'num', label: 'Show layers up to (Y)', get: () => st.layer + 1, set: (v) => { st.layer = Math.max(0, Math.min(draft.ny - 1, Math.round(v) - 1)); st.dirtyMesh = true; }, step: 1, dec: 0, min: 1, max: draft.ny },
        { kind: 'action', label: '🪣 Fill the whole box with the colour', onSelect: () => { A.confirmModal('Fill every cell with ' + st.color + '?', () => { for (let x = 0; x < draft.nx; x++) for (let y = 0; y < draft.ny; y++) for (let z = 0; z < draft.nz; z++) map.set(key(x, y, z), st.color.toLowerCase()); touch(); rebuild(); scr.refill(true); }); } },
        { kind: 'action', label: '🗑 Clear all voxels', onSelect: () => { A.confirmModal('Remove every voxel?', () => { map.clear(); touch(); rebuild(); scr.refill(true); }); } },
        { kind: 'header', label: 'Save' },
        { kind: 'action', label: '💾 Save (merges connected voxels into objects)', onSelect: save },
        { kind: 'action', label: '🎨 Save, then texture / edit as an object…', onSelect: textureAsObject },
        { kind: 'action', label: '⬇ Export voxels.json', onSelect: () => IE.exportFile('voxels.json') },
      ];
    }
    scr = A.editorScreen('Voxel editor', { items, dirty, save, enter: start, exit: stop });
    scr.suspend = detach;                 // another screen (the part editor) is opened on top: take our model out of the 3D view
    scr.onContext = null;                // views change on R3 (right stick click), not on right click
    const baseAction = scr.onAction;
    scr.onAction = (a) => {
      if (a === 'l1') { cycleTool(-1); return true; }
      if (a === 'r1') { cycleTool(1); return true; }
      if (a === 'r3' || a === 'start' || a === 'next') { nextView(); return true; }
      return baseAction(a);
    };
    return scr;
  });
})();
