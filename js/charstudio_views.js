'use strict';

/* Character Studio - Views tab: the view editor.  Cards list every view in data/views.json (X = edit, Triangle menu: rename / delete /
 * clone).  A new view is based on one of the base types (3rd person, FPS, top, side scroller, shooter, isometric, beat em up, fighter,
 * CGI) and every number of that type can be changed, named and described.  The editor shows a PREVIEW WINDOW: a small test level with
 * two walking characters (and, optionally, a car) seen through the view being edited, so every change shows at once.
 * Game modes pick a view in the Modes tab. */
(() => {
  const A = CharStudio.api, VE = window.ViewEngine, IE = window.InventoryEngine, clone = CharRig.clone;
  if (!VE || !A.editorScreen) return;
  const where = (r) => (r === 'file' ? ' → data/views.json' : ' (browser storage — run tools/devserver.py to write the file, or ⬇ Export)');
  const usedBy = (id) => (window.ModeEngine ? ModeEngine.list().filter(m => m.view === id).map(m => m.name) : []);

  A.registerTab('views', {
    label: 'Views',
    cards() {
      const cards = VE.list().map(v => ({ kind: 'card', id: v.id, label: VE.baseOf(v.base).i + ' ' + v.name, sub: VE.baseOf(v.base).l + (v.builtin ? ' • built in' : ' • custom'), icon: VE.baseOf(v.base).i, data: v }));
      cards.push({ kind: 'card', id: 'new', label: '+ New view', sub: 'based on a view type', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) {
      A.clearPreview();
      if (card.isNew) { info.textContent = 'Create a view from one of the base types'; return; }
      const u = usedBy(card.id);
      info.textContent = (card.data.description || 'No description') + (u.length ? '   Used by: ' + u.join(', ') : '');
    },
    choose(card, scr) { if (card.isNew) return create(scr); A.go('viewedit', { id: card.id }); },
    edit(card) { if (!card.isNew) A.go('viewedit', { id: card.id }); },
    copy(card, scr) { if (!card.isNew) cloneView(card.data, scr); },
    del(card, scr) { if (!card.isNew) deleteView(card.data, scr); },
    menu(card, scr) {
      const v = card.data;
      return [
        { key: 'square', label: 'Rename', run: () => rename(v, scr) },
        { key: 'triangle', label: 'Delete', danger: true, run: () => deleteView(v, scr) },
        { key: 'circle', label: 'Edit this view', run: () => A.go('viewedit', { id: v.id }) },
        { key: 'r1', label: 'Clone', run: () => cloneView(v, scr) },
      ];
    },
  });
  function create(scr) {
    A.pickOption('Base view type', VE.BASES.map(b => ({ v: b.v, l: b.i + ' ' + b.l })), 'third', (base) => {
      A.prompt('New view name', 'My view', async (n) => {
        if (!n) return;
        const v = VE.create(base, n); await VE.upsert(v); scr.refresh(); A.go('viewedit', { id: v.id });
      });
    });
  }
  function rename(v, scr) { A.prompt('Rename view', v.name, async (n) => { if (!n) return; const c = clone(v); c.name = n; await VE.upsert(c); scr && scr.refresh(); A.toast('Renamed'); }); }
  async function cloneView(v, scr) { const c = VE.copy(v.id); await VE.upsert(c); A.toast('Cloned as "' + c.name + '"'); scr && scr.refresh(); }
  function deleteView(v, scr) {
    if (v.builtin) return A.toast('Built-in views can not be deleted (clone one instead)', 2600);
    const u = usedBy(v.id);
    A.confirmModal('Delete view "' + v.name + '"?' + (u.length ? '  Used by: ' + u.join(', ') + ' (they fall back to the standard view)' : ''), async () => { await VE.remove(v.id); A.toast('Deleted'); scr && scr.refresh(); });
  }

  // ------------------------------------------------------------------ preview window: test layout
  function buildPreview() {
    const root = new THREE.Group(); root.name = 'view-preview';
    const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
    const box = (w, h, d, c, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c)); m.position.set(x, y, z); root.add(m); return m; };
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), mat(0x3f6b3a)); floor.rotation.x = -Math.PI / 2; root.add(floor);
    const grid = new THREE.GridHelper(80, 80, 0x2b4b2a, 0x2f5a2e); grid.position.y = 0.02; root.add(grid);
    for (let i = -8; i <= 8; i++) box(1, 1 + (Math.abs(i) % 3), 1, i % 2 ? 0x8a8f9c : 0x6b7283, i * 2.2, (1 + (Math.abs(i) % 3)) / 2, -4);       // a wall of blocks behind the lane
    for (const [x, z, h, c] of [[-6, 6, 2, 0xb45309], [7, 5, 3, 0x1d4ed8], [0, 9, 1, 0xa21caf], [-10, -9, 4, 0x15803d], [11, -7, 2, 0xca8a04], [3, -10, 3, 0x0f766e], [-12, 2, 1, 0xdc2626]]) box(1.6, h, 1.6, c, x, h / 2, z);
    const person = (color) => {
      const g = new THREE.Group();
      const add = (w, h, d, c, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c)); m.position.y = y; g.add(m); };
      add(0.5, 0.7, 0.3, color, 1.05); add(0.38, 0.38, 0.38, 0xf1c9a5, 1.58); add(0.2, 0.7, 0.25, 0x1f2937, 0.35); add(0.2, 0.7, 0.25, 0x1f2937, 0.35).position.x = 0.26;
      root.add(g); return g;
    };
    const p1 = person(0x2563eb), p2 = person(0xdc2626);
    const car = new THREE.Group();
    const cb = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.7, 4), mat(0xf59e0b)); cb.position.y = 0.6; car.add(cb);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.6, 1.8), mat(0x1e293b)); cab.position.set(0, 1.2, -0.2); car.add(cab);
    root.add(car);
    return { root, p1, p2, car };
  }

  A.registerScreen('viewedit', (params) => {
    const src = VE.get(params.id);
    const draft = clone(src || VE.create('third', params.id));
    let saved = JSON.stringify(draft), scr, pv = null, t = 0;
    const opt = { players: 2, car: false, orbit: true };
    const camState = {};           // per-frame state of the preview camera
    const dirty = () => JSON.stringify(draft) !== saved;
    const refill = () => scr.refill(true);
    async function save() { Object.assign(draft, VE.norm(draft)); const r = await VE.upsert(draft); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); refill(); }
    const base = () => VE.baseOf(draft.base);

    function items() {
      const b = base();
      const it = [{ kind: 'header', label: b.i + ' ' + draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'info', label: 'Based on', get: () => b.l + (draft.builtin ? '  (built-in view)' : '') },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description, set: (v) => { draft.description = String(v); } },
        { kind: 'header', label: 'Properties' }];
      for (const r of b.schema) {
        if (r.kind === 'bool') it.push({ kind: 'toggle', label: r.l, get: () => !!draft.props[r.k], set: (v) => { draft.props[r.k] = v ? 1 : 0; camState.fresh = true; } });
        else it.push({ kind: 'num', label: r.l, get: () => draft.props[r.k], set: (v) => { draft.props[r.k] = Math.max(r.min, Math.min(r.max, v)); camState.fresh = true; }, step: r.step, dec: r.step >= 1 ? 0 : (r.step >= 0.1 ? 1 : 2), min: r.min, max: r.max });
      }
      it.push({ kind: 'action', label: '↺ Reset the numbers to the defaults of ' + b.l, onSelect: () => { draft.props = VE.defaultsOf(draft.base); camState.fresh = true; refill(); } });
      it.push({ kind: 'header', label: 'Preview window (test layout)' },
        { kind: 'choice', label: 'Characters', get: () => opt.players, options: [{ v: 1, l: '1 player' }, { v: 2, l: '2 players (shared screen)' }], set: (v) => { opt.players = v; camState.fresh = true; } },
        { kind: 'toggle', label: 'Car in the scene (driven by player 1)', get: () => opt.car, set: (v) => { opt.car = v; camState.fresh = true; } },
        { kind: 'toggle', label: 'Slowly orbit (3rd person)', get: () => opt.orbit, set: (v) => { opt.orbit = v; } });
      const u = usedBy(draft.id);
      it.push({ kind: 'info', label: 'Used by modes', get: () => (u.length ? u.join(', ') : 'none') });
      it.push({ kind: 'header', label: 'Actions' },
        { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '⧉ Save as a new view…', onSelect: () => A.prompt('Name for the new view', draft.name + ' 2', async (n) => { if (!n) return; const c = VE.create(draft.base, n); c.props = clone(draft.props); c.description = draft.description; await VE.upsert(c); A.toast('Saved as "' + n + '"'); A.back(); }) },
        { kind: 'action', label: '⬇ Export views.json', onSelect: () => IE.exportFile('views.json') });
      return it;
    }

    // walking paths: lane based views walk left and right in a line, the others in circles
    function place(dt) {
      t += dt;
      const lane = ['side', 'fighter', 'beltscroll'].includes(draft.base);
      const a = [], put = (g, x, z, yaw) => { g.position.set(x, 0, z); g.rotation.y = yaw; g.visible = true; a.push({ pos: { x, y: 0, z }, yaw }); };
      const w = (ph, rx, rz) => { const x = Math.sin(t * 0.45 + ph) * rx; return { x, vx: Math.cos(t * 0.45 + ph) * rx }; };
      if (lane) {
        const z0 = draft.base === 'beltscroll' ? Math.sin(t * 0.3) * Math.min(draft.props.laneDepth || 4, 3) : 0;
        const q1 = w(0, 6), q2 = w(2.1, 6);
        put(pv.p1, q1.x, z0, q1.vx >= 0 ? Math.PI / 2 : -Math.PI / 2);
        if (opt.players > 1) put(pv.p2, q2.x, draft.base === 'beltscroll' ? -z0 : 0, q2.vx >= 0 ? Math.PI / 2 : -Math.PI / 2); else pv.p2.visible = false;
        if (draft.base === 'fighter' && opt.players > 1) { pv.p1.position.x = -2.2 + Math.sin(t * 0.7) * 1.2; pv.p2.position.x = 2.2 + Math.sin(t * 0.7 + 1) * 1.2; pv.p1.rotation.y = Math.PI / 2; pv.p2.rotation.y = -Math.PI / 2; a[0].pos.x = pv.p1.position.x; a[1].pos.x = pv.p2.position.x; a[0].yaw = Math.PI / 2; a[1].yaw = -Math.PI / 2; }
      } else {
        const r1 = 5, ang1 = t * 0.5, r2 = 5, ang2 = t * 0.5 + Math.PI;
        put(pv.p1, Math.cos(ang1) * r1, Math.sin(ang1) * r1, -ang1);       
        if (opt.players > 1) put(pv.p2, Math.cos(ang2) * r2, Math.sin(ang2) * r2, -ang2); else pv.p2.visible = false;
      }
      let car = null;
      pv.car.visible = !!opt.car && !lane;
      if (pv.car.visible) {
        const ca = t * 0.55, R = 9; pv.car.position.set(Math.cos(ca) * R, 0, Math.sin(ca) * R); pv.car.rotation.y = -ca;
        car = { pos: { x: pv.car.position.x, y: 0, z: pv.car.position.z }, yaw: pv.car.rotation.y };
        a[0].pos = { x: car.pos.x, y: 0.6, z: car.pos.z }; a[0].yaw = car.yaw; pv.p1.visible = false;   // player 1 is inside
      }
      return { targets: a, car };
    }

    scr = A.editorScreen('View editor', {
      items, dirty, save,
      enter() {
        const vp = A.ensureViewport();
        pv = buildPreview(); vp.scene.add(pv.root); vp.auto = false; A.S.noAuto = true; vp.camera.far = 220; vp.camera.updateProjectionMatrix();
        vp.floor && (vp.floor.visible = false);
        scr.camera = vp.camera; camState.fresh = true; camState.yaw = 0.6;
        A.clearPreview && A.clearPreview();
        A.setHints([['cross', 'Edit / pick'], ['↑↓', 'Row'], ['←→', 'Change value'], ['square', 'Step size'], ['circle', 'Back']]);
        A.S.ui.info.textContent = 'Preview: blue and red characters walk about the test level; the picture is what this view shows.';
      },
      exit() { const vp = A.S.vp; if (pv && vp) { vp.scene.remove(pv.root); } pv = null; if (vp) { vp.floor && (vp.floor.visible = true); vp.camera.far = 80; vp.camera.fov = 40; vp.camera.updateProjectionMatrix(); } A.S.noAuto = false; scr.camera = null; },
    });
    scr.updateCamera = (dt) => {
      if (!pv) return;
      const vp = A.S.vp, aspect = Math.max(0.2, (vp.w || 1) / (vp.h || 1));
      const { targets, car } = place(dt);
      if (opt.orbit) camState.yaw = (camState.yaw || 0) + dt * 0.25;
      const fresh = !!camState.fresh; camState.fresh = false;
      const st = camState.vm || (camState.vm = { t: 0, fresh: true, mode: draft.base });
      if (fresh) { st.fresh = true; delete st.cx; delete st.cy; delete st.cz; delete st.dist; delete st.yaw; }
      st.mode = draft.base;
      st.orbitYaw = camState.yaw;
      try { VE.previewCamera(draft, vp.camera, { targets, car, aspect, st, dt }); } catch (e) { console.warn('view preview', e); }
      vp.camera.updateMatrixWorld && vp.camera.updateMatrixWorld();
    };
    return scr;
  });
})();
