'use strict';

/* Character Studio - part editor, texture / UVW / face painting and point (vertex) editing. */
(() => {
  const A = CharStudio.api, { S, h, Panel } = A;
  const TYPES = ['box', 'sphere', 'cylinder', 'cone', 'plane', 'torus', 'ring', 'disc'];
  const ADD_TYPES = TYPES.concat(['part']);   // 'part' = a whole other model (tile, character / animal part, weapon, skin, item, spell)
  const clone = CharRig.clone;
  const round = (v, n) => Math.round(v * (n || 1000)) / (n || 1000);

  // ---- keep the thing being edited in the middle of the 3D preview
  // (the preview camera orbits around S.vp.target, so gliding that point onto the selection keeps it centred while you orbit / zoom)
  function primMesh(rig, partId, primId) {
    let found = null;
    rig.root.traverse(o => { if (!found && o.isMesh && o.userData && o.userData.partId === partId && o.userData.primId === primId && !o.userData.mirrored && !o.userData.faceMarker) found = o; });
    return found;
  }
  function toWorld(mesh, p) { const e = mesh.matrixWorld && (mesh.matrixWorld.elements || mesh.matrixWorld.e); if (!e) return p.slice(); return [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]]; }
  function localCentre(prim) { // middle of a shape in its own space: primitives are centred on their origin, meshes use their bounding box
    if (prim.type !== 'mesh' || !prim.verts || !prim.verts.length) return [0, 0, 0];
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const v of prim.verts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], v[i]); hi[i] = Math.max(hi[i], v[i]); }
    return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  }
  function worldPoint(localPoint, partId, prim) { // null while there is no preview rig yet
    const p = S.preview; if (!p || !p.rig) return null;
    const m = primMesh(p.rig, partId, prim.id); if (!m) return null;
    p.rig.root.updateMatrixWorld(true);
    return toWorld(m, localPoint || localCentre(prim));
  }
  function glideTarget(c, dt) { if (!c) return; const t = S.vp.target, k = 1 - Math.exp(-Math.min(0.1, dt) * 9); for (let i = 0; i < 3; i++) t[i] += (c[i] - t[i]) * k; }

  // ==================================================================== PART EDITOR
  A.registerScreen('partedit', (params) => {
    const scr = { title: 'Part editor' };
    const skelDef = CharRig.getSkeleton(params.skel);
    const slot = CharRig.getSlot(skelDef, params.slot);
    const file = slot.file;
    const part = params.part ? clone(params.part) : clone(CharRig.getPart(skelDef, slot.id, params.partId));
    part.prims = part.prims || [];
    let saved = JSON.stringify(part), selId = part.prims[0] ? part.prims[0].id : null;
    let list, insp, addType = 'box';
    const base = clone(params.base || A.chars().find(c => c.skeleton === params.skel) || A.newCharacter(params.skel));
    CharRig.normalizeChar(base);
    scr.colorCtx = () => base;
    const sel = () => part.prims.find(p => p.id === selId) || null;
    const dirty = () => JSON.stringify(part) !== saved;
    const allSockets = () => {
      const set = new Set((skelDef.sockets || []).map(s => s.id));
      for (const sl of skelDef.slots) if (sl.file && sl.kind !== 'face') for (const p of CharRig.getItems(sl.file)) Object.keys(p.sockets || {}).forEach(k => set.add(k));
      return [...set];
    };
    function refreshPreview(keepCam) {
      const cfg = clone(base); cfg.parts[slot.id] = part.id;
      A.setPreview(cfg, { partOverrides: { [slot.id]: part } }, S.preview && S.preview.anim);
      S.ui.info.textContent = (part.name || part.id) + '  —  ' + slot.label + (dirty() ? '  •  unsaved' : '');
    }
    scr.afterRebuild = (rig) => {
      const s = sel(); if (!s) return;
      rig.root.traverse(o => {
        if (o.isGroup && o.userData.partId === part.id && o.userData.primId === s.id && THREE.BoxHelper) { try { rig.root.add(new THREE.BoxHelper(o, 0xfbbf24)); } catch (e) { } return; }
        if (o.isMesh && o.userData.partId === part.id && o.userData.primId === s.id && THREE.EdgesGeometry && THREE.LineSegments) {
          const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry), new THREE.LineBasicMaterial({ color: 0xfbbf24 }));
          o.add(e);
        }
      });
    };
    const touch = (items) => { refreshPreview(); if (items) fillInspector(true); };
    const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set: (v) => { set(v); refreshPreview(); } }, o || {});
    const vecRows = (prefix, arr, o) => ['X', 'Y', 'Z'].map((ax, i) => num(prefix + ' ' + ax, () => (arr()[i] == null ? 0 : arr()[i]), (v) => { const a = arr(); a[i] = v; }, o));
    function fillInspector(keep) {
      const s = sel();
      const items = [{ kind: 'header', label: 'Part  (' + file + ')' },
        { kind: 'text', label: 'Name', get: () => part.name || part.id, set: (v) => { part.name = v; refreshPreview(); } },
        { kind: 'choice', label: 'Attached to bone', get: () => part.bone || slot.bone, options: skelDef.bones.map(b => ({ v: b.id, l: b.label || b.id })), set: (v) => { part.bone = v === slot.bone ? undefined : v; refreshPreview(); } }];
      if (slot.accessory) items.push({ kind: 'choice', label: 'Snaps to socket', get: () => part.attach || '', options: [{ v: '', l: 'bone origin' }].concat(allSockets().map(k => ({ v: k, l: k }))), set: (v) => { part.attach = v || undefined; refreshPreview(); } });
      part.pivot = part.pivot || [0, 0, 0];
      items.push(...vecRows('Pivot', () => part.pivot));
      if (!slot.accessory) {
        items.push({ kind: 'header', label: 'Sockets other parts snap to' });
        part.sockets = part.sockets || {};
        for (const [name, pos] of Object.entries(part.sockets)) items.push({ kind: 'row', label: '⚓ ' + name, value: pos.map(x => round(x, 100)).join(', '), onSelect: () => A.prompt('Socket  "name x y z"  (empty name = delete)', name + ' ' + pos.join(' '), (v) => { const t = String(v).trim().split(/\s+/); delete part.sockets[name]; if (t[0] && t.length >= 4) part.sockets[t[0]] = [Number(t[1]) || 0, Number(t[2]) || 0, Number(t[3]) || 0]; refreshPreview(); fillInspector(true); }) });
        items.push({ kind: 'action', label: '+ Add socket', onSelect: () => A.prompt('New socket "name x y z"', 'head_top 0 0.55 0', (v) => { const t = String(v).trim().split(/\s+/); if (t[0]) { part.sockets[t[0]] = [Number(t[1]) || 0, Number(t[2]) || 0, Number(t[3]) || 0]; fillInspector(true); } }) });
      }
      items.push({ kind: 'header', label: 'Add a shape' });
      items.push({ kind: 'choice', label: '＋ Add', get: () => addType, options: ADD_TYPES.map(t => ({ v: t, l: t === 'part' ? 'part (load a model…)' : t })), set: (v) => { addType = v; if (v === 'part') addPartShape(); }, onSelect: () => (addType === 'part' ? addPartShape() : addShape(addType)) });
      if (s) {
        items.push({ kind: 'header', label: 'Shape: ' + s.id + '  (' + s.type + ')   [L1/R1 = prev/next]' });
        if (s.type === 'part') { items.push({ kind: 'info', label: 'Model', get: () => partLabel(s.ref) }); items.push({ kind: 'action', label: '🔁 Change part…', onSelect: () => choosePart((ref) => { s.ref = ref; touch(true); }) }); }
        else if (s.type !== 'mesh') items.push({ kind: 'choice', label: 'Type', get: () => s.type, options: TYPES.map(t => ({ v: t, l: t })), set: (v) => { s.type = v; if (v !== 'box' && v !== 'plane' && !s.seg) s.seg = 8; touch(true); } });
        items.push(...vecRows('Move', () => s.pos || (s.pos = [0, 0, 0])));
        items.push(...vecRows('Rotate°', () => s.rot || (s.rot = [0, 0, 0]), { step: 5, dec: 0 }));
        if (s.type !== 'mesh') items.push(...vecRows('Size', () => s.size || (s.size = [0.2, 0.2, 0.2]), { min: 0.01 }));
        items.push(num('Scale', () => (typeof s.scale === 'number' ? s.scale : 1), (v) => { s.scale = v; }, { step: 0.05, min: 0.05 }));
        if (s.type !== 'part' && (s.type === 'sphere' || s.type === 'cylinder' || s.type === 'cone')) items.push(num('Segments', () => s.seg || 8, (v) => { s.seg = Math.round(v); }, { step: 1, min: 3, max: 24, dec: 0 }));
        if (s.type === 'cylinder') items.push(num('Taper (top/bottom)', () => (typeof s.taper === 'number' ? s.taper : 1), (v) => { s.taper = v; }, { step: 0.05, min: 0, max: 2 }));
        if (s.type !== 'part') {
        items.push({ kind: 'color', label: 'Colour', tokens: true, get: () => s.color || '@accent', set: (v) => { s.color = v; touch(true); } });
        items.push(num('Opacity', () => (typeof s.opacity === 'number' ? s.opacity : 1), (v) => { s.opacity = v >= 1 ? undefined : v; }, { step: 0.05, min: 0.05, max: 1 }));
        items.push({ kind: 'toggle', label: 'Cut out clear texture pixels', get: () => !!s.cutout, set: (v) => { s.cutout = v || undefined; touch(true); } });
        items.push({ kind: 'toggle', label: 'Make one colour transparent', get: () => !!s.keyColor, set: (v) => { if (v) { s.keyColor = s.keyColor || '#ff00ff'; } else { delete s.keyColor; } touch(true); fillInspector(true); } });
        if (s.keyColor) {
          items.push({ kind: 'color', label: '   transparent colour', get: () => s.keyColor, set: (v) => { s.keyColor = String(v).startsWith('#') ? v : s.keyColor; touch(true); } });
          items.push(num('   colour tolerance %', () => (typeof s.keyTol === 'number' ? s.keyTol : 8), (v) => { s.keyTol = v; }, { step: 2, min: 0, max: 60 }));
        }
        items.push({ kind: 'toggle', label: 'Mirror to the other side', get: () => !!s.mirror, set: (v) => { s.mirror = v || undefined; touch(true); } });
        items.push({ kind: 'choice', label: 'On bone', get: () => s.bone || '', options: [{ v: '', l: 'part default' }].concat(skelDef.bones.map(b => ({ v: b.id, l: b.id }))), set: (v) => { s.bone = v || undefined; touch(true); } });
        items.push({ kind: 'choice', label: 'Tag (body part / car mount)', get: () => s.tag || '', options: [{ v: '', l: 'none' }].concat((window.BodyParts ? BodyParts.tagList() : []).concat(['foot', 'hand']).map(t => ({ v: t, l: t + (t === 'pelvis' ? '  (a seat: the driver sits here)' : t === 'foot' ? '  (a pedal: a foot goes here)' : t === 'hand' ? '  (steering wheel: a hand goes here)' : '') }))), set: (v) => { s.tag = v || undefined; touch(false); } });
        if (slot.id === 'head' || s.faceTarget) items.push({ kind: 'toggle', label: 'Character face is drawn here', get: () => !!s.faceTarget, set: (v) => { s.faceTarget = v || undefined; touch(true); } });
        items.push({ kind: 'header', label: 'Texture' });
        items.push({ kind: 'choice', label: 'Pattern', get: () => (s.tex && s.tex.lib) || '', options: [{ v: '', l: 'none' }].concat(CharRig.getItems('char_textures.json').map(t => ({ v: t.id, l: t.name || t.id }))), set: (v) => { if (v) { s.tex = s.tex || { res: CharRig.DEFAULT_TEX_RES }; s.tex.lib = v; } else if (s.tex) { delete s.tex.lib; if (!s.tex.png) s.tex = undefined; } touch(true); } });
        items.push({ kind: 'action', label: '🎨 Paint UVW template…', onSelect: () => openPaint('uvw') });
        items.push({ kind: 'action', label: '🖌 Paint a single face…', onSelect: () => openPaint('face') });
        if (s.tex && s.tex.png) items.push({ kind: 'action', label: 'Clear painted texture', danger: true, onSelect: () => { delete s.tex.png; if (!s.tex.lib) s.tex = undefined; touch(true); } });
        items.push({ kind: 'action', label: '✏ Edit points (vertices / faces)…', onSelect: () => openPoints() });
        items.push({ kind: 'action', label: '🧱 Edit this object as voxels…', onSelect: () => editAsVoxels() });
        }
        if (s.type === 'part') { items.push({ kind: 'toggle', label: 'Mirror to the other side', get: () => !!s.mirror, set: (v) => { s.mirror = v || undefined; touch(true); } }); items.push({ kind: 'choice', label: 'On bone', get: () => s.bone || '', options: [{ v: '', l: 'part default' }].concat(skelDef.bones.map(b => ({ v: b.id, l: b.id }))), set: (v) => { s.bone = v || undefined; touch(true); } }); }
        items.push({ kind: 'action', label: '⧉ Duplicate shape', onSelect: () => { const c = clone(s); c.id = uniqueShapeId(s.id); c.pos = (c.pos || [0, 0, 0]).map((v, i) => (i === 0 ? v + 0.05 : v)); part.prims.splice(part.prims.indexOf(s) + 1, 0, c); selId = c.id; refreshList(); touch(true); } });
        items.push({ kind: 'action', label: '🗑 Delete shape', danger: true, onSelect: () => { const i = part.prims.indexOf(s); part.prims.splice(i, 1); selId = (part.prims[i] || part.prims[i - 1] || {}).id || null; refreshList(); touch(true); } });
      }
      items.push({ kind: 'header', label: 'Motion (the part animates by itself: swing, spin, flap, bob)' });
      part.motion = Array.isArray(part.motion) ? part.motion : [];
      part.motion.forEach((m, i) => {
        items.push({ kind: 'choice', label: (i + 1) + '. Moves', get: () => m.prim || '', options: () => [{ v: '', l: 'the whole model' }].concat(part.prims.map(q => ({ v: q.id, l: 'shape ' + q.id }))), set: (v) => { m.prim = v || undefined; touch(false); } },
          { kind: 'choice', label: '   around', get: () => m.axis || 'y', options: ['x', 'y', 'z'].map(v => ({ v, l: v + ' axis' })), noPicker: true, set: (v) => { m.axis = v; touch(false); } },
          num('   swing (°)', () => Number(m.amp) || 0, (v) => { m.amp = v; }, { step: 5, dec: 0, min: -720, max: 720 }),
          num('   speed', () => Number(m.speed) || 1, (v) => { m.speed = v; }, { step: 0.5, dec: 1, min: 0, max: 40 }),
          num('   rest angle (°)', () => Number(m.base) || 0, (v) => { m.base = v; }, { step: 5, dec: 0, min: -360, max: 360 }),
          num('   start offset', () => Number(m.phase) || 0, (v) => { m.phase = v; }, { step: 0.25, dec: 2, min: -6.3, max: 6.3 }),
          { kind: 'action', label: '   ✖ remove this motion', danger: true, onSelect: () => { part.motion.splice(i, 1); fillInspector(true); touch(false); } });
      });
      items.push({ kind: 'action', label: '➕ Add a motion', onSelect: () => { part.motion.push({ axis: 'y', amp: 30, speed: 3, base: 0, phase: 0 }); fillInspector(true); touch(false); } });
      items.push({ kind: 'header', label: 'Part file' });
      items.push({ kind: 'action', label: '💾 Save part', onSelect: () => save(false) });
      if (!params.saveFn) items.push({ kind: 'action', label: '＋ Save as a new part', onSelect: () => A.prompt('Name for the new part', (part.name || part.id) + ' 2', (n) => { if (n) { part.id = CharRig.uniqueId(file, n); part.name = n; save(true); } }) });
      if (!params.saveFn) items.push({ kind: 'action', label: '⬇ Export ' + file, onSelect: () => CharRig.exportFile(file) });
      items.push({ kind: 'action', label: '↩ Revert to last save', danger: true, onSelect: () => { Object.assign(part, JSON.parse(saved)); part.prims = JSON.parse(saved).prims; selId = part.prims[0] && part.prims[0].id; refreshList(); touch(true); } });
      insp.set(items, keep);
    }
    // ---- edit the whole object as voxels: sample its shapes into an X x Y x Z grid, edit in the voxel editor, write the result back
    function editAsVoxels() {
      if (!window.VoxelEngine) return A.toast('Voxel engine not loaded');
      A.prompt('Voxel box size "X Y Z" (blocks, max 48 each)', '16 16 16', (v) => {
        const t = String(v).trim().split(/[\s,x×]+/).map(Number);
        const m = VoxelEngine.fromPrims(part.prims, t[0], t[1] || t[0], t[2] || t[0]);
        m.id = '__shape_' + (part.id || 'part'); m.name = (part.name || part.id || 'Object') + ' (voxels)';
        A.go('voxeledit', { id: m.id, model: m, onApply: (prims) => { part.prims = prims; selId = prims[0] && prims[0].id; refreshList(); touch(true); } });
      });
    }
    function uniqueShapeId(base) { let n = 2, id = base.replace(/\d+$/, '') + n; while (part.prims.some(p => p.id === id)) id = base.replace(/\d+$/, '') + (++n); return id; }
    const SRC_ICON = { charpart: '🧍', weapon: '🔫', skin: '🎨', tile: '🧱', item: '🎒', spell: '✨', spellfx: '✨' };
    function partLabel(ref) { if (!ref) return '— nothing —'; const c = CharRig.listPartChoices(ref.src).find(o => o.v === ref.id); return (SRC_ICON[ref.src] || '') + ' ' + ref.src + ': ' + (c ? c.l : ref.id); }
    // two steps: where from (tiles / character parts / weapons / skins / items / spells), then a tile grid with a preview of each model
    function choosePart(cb) {
      const srcs = CharRig.listPartSources().filter(x => x.src !== 'spellfx');
      A.pickOption('Load a part from…', srcs.map(x => ({ v: x.src, l: x.label, icon: SRC_ICON[x.src] || '📦' })), null, (src) => {
        const opts = CharRig.listPartChoices(src);
        if (!opts.length) return A.toast('Nothing available in that library yet');
        A.pickOption(srcs.find(x => x.src === src).label, opts.map(o => Object.assign({ key: src + ':' + o.v }, o)), null, (id) => cb({ src, id }));
      });
    }
    function addPartShape() {
      choosePart((ref) => {
        const p = CharRig.newPrim('part', { id: uniqueShapeId('part1'), pos: [0, 0.3, 0], size: [1, 1, 1], ref });
        delete p.color; delete p.seg;
        part.prims.push(p); selId = p.id; refreshList(); touch(true); A.toast('Added part: ' + partLabel(ref));
      });
    }
    function addShape(type) {
      const p = CharRig.newPrim(type, { id: uniqueShapeId('shape1'), pos: [0, 0.3, 0] });
      part.prims.push(p); selId = p.id; refreshList(); touch(true); A.toast('Added ' + type);
    }
    // whole object: remove every texture, or turn edited meshes back into boxes
    function lighten(op, what) {
      const n = window.PerfTools[op](part.prims); if (!n) return A.toast('Nothing to change on this object');
      selId = part.prims[0] && part.prims[0].id; refreshList(); fillInspector(false); touch(true); A.toast(n + ' ' + what + ' - save to keep it');
    }
    function refreshList() {
      list.set([{ kind: 'row', label: '🧽 Remove ALL textures', sub: 'whole object', onSelect: () => A.confirmModal('Remove every texture and sticker from this object?', () => lighten('removeTextures', 'textures removed'), () => { }) }, { kind: 'row', label: '⬛ Meshes to plain boxes', sub: 'whole object', onSelect: () => A.confirmModal('Turn every edited mesh in this object back into a plain box?', () => lighten('simplifyMeshes', 'meshes turned into boxes'), () => { }) }].concat(part.prims.map(p => ({ kind: 'row', label: p.id, sub: p.type + (p.mirror ? ' • mirrored' : '') + (p.tex ? ' • textured' : ''), onSelect: () => select(p.id) }))), true);
      const i = part.prims.findIndex(p => p.id === selId); if (i >= 0) list.setIndex(i + 2, true);
    }
    function select(id) { selId = id; const i = part.prims.findIndex(p => p.id === id); if (i >= 0) list.setIndex(i + 2, true); fillInspector(false); refreshPreview(); }
    async function save(asNew) {
      const where = params.saveFn ? await params.saveFn(part) : await CharRig.saveItem(file, part);
      saved = JSON.stringify(part); CharRig.clearThumbs();
      if (params.onSaved) params.onSaved(part.id);
      A.toast('Saved "' + (part.name || part.id) + '"' + (where === 'file' ? ' → data/' + file : ' (browser storage — use ⬇ Export, or run tools/devserver.py to write the file)'), 3800);
      refreshPreview(); fillInspector(true);
    }
    function openPaint(mode) { const s = sel(); if (!s) return; A.go('paint', { mode, part, prim: s, base, slot, onChange: () => { refreshPreview(); } }); }
    function openPoints() {
      const s = sel(); if (!s) return;
      const go = () => A.go('points', { part, prim: s, base, slot, onChange: () => { refreshPreview(); } });
      if (s.type === 'mesh') return go();
      A.confirmModal('Convert "' + s.id + '" to an editable mesh? (shape + size are kept, a painted texture is reset; this cannot be turned back into a primitive)', () => {
        const m = CharRig.MeshOps.fromPrim(s);
        Object.assign(s, { type: 'mesh', verts: m.verts, faces: m.faces, size: [1, 1, 1], scale: 1 }); delete s.seg; delete s.taper; delete s.tex; delete s.faceTarget;
        refreshPreview(); go();
      }, () => { });
    }
    scr.enter = (returning) => {
      S.ui.leftTitle.textContent = 'Shapes in this part'; S.ui.rightTitle.textContent = 'Inspector';
      list = new Panel(S.ui.left); insp = new Panel(S.ui.right);
      refreshList(); fillInspector(false); refreshPreview();
      const z = slot.zoom || {}; if (!returning) { A.viewFor(params.skel); S.vp.target = [0, z.y || 0.85, 0]; S.vp.dist = (z.d || 2.5) * 0.9; S.vp.yaw = z.yaw != null ? z.yaw + 0.5 : 0.6; S.vp.auto = false; }
      A.setHints([['cross', 'Edit / press'], ['↑↓', 'Move'], ['←→', 'Change value'], ['square', 'Step size'], ['l1', 'Prev shape'], ['r1', 'Next shape'], ['circle', 'Back'], ['mouse', 'Click shape to pick'], ['mouse', 'Right-click: quick edit']]);
    };
    scr.refresh = () => { fillInspector(true); };
    // the selected shape always stays in the middle of the preview (also while the idle animation moves it)
    scr.onFrame = (dt) => { const s = sel(); if (s) glideTarget(worldPoint(null, part.id, s), dt); };
    scr.onContext = () => A.go('quick', { part, skel: params.skel, slot, base, primId: selId, onSelect: (id) => { if (id && part.prims.some(p => p.id === id)) selId = id; } });
    scr.onPick = (mesh) => { if (mesh && mesh.userData.partId === part.id) select(mesh.userData.primId); };
    scr.onAction = (a) => {
      if (a === 'r3') { scr.onContext(); return true; }
      if (a === 'up' || a === 'down') { insp.move(a); return true; }
      if (a === 'left' || a === 'right') { insp.adjust(a); if (insp.cur() && insp.cur().kind !== 'choice') { /* value rows already refresh the preview */ } return true; }
      if (a === 'cross') { insp.activate(); return true; }
      if (a === 'square') { S.step = A.STEPS[(A.STEPS.indexOf(S.step) + 1) % A.STEPS.length]; A.toast('Step size ' + S.step); return true; }
      if (a === 'triangle') { A.menuModal('Shape', [{ key: 'square', label: 'Duplicate', run: () => { const s = sel(); if (s) { const c = clone(s); c.id = uniqueShapeId(s.id); part.prims.push(c); selId = c.id; refreshList(); touch(true); } } }, { key: 'r1', label: 'Delete', danger: true, run: () => { const s = sel(); if (s) { part.prims.splice(part.prims.indexOf(s), 1); selId = part.prims[0] && part.prims[0].id; refreshList(); touch(true); } } }, { key: 'circle', label: 'Cancel' }]); return true; }
      if (a === 'l1' || a === 'r1') { const i = part.prims.findIndex(p => p.id === selId); if (part.prims.length) { select(part.prims[(i + (a === 'r1' ? 1 : -1) + part.prims.length) % part.prims.length].id); } return true; }
      if (a === 'l2') { A.zoom(1.12); return true; } if (a === 'r2') { A.zoom(0.89); return true; }
      if (a === 'circle') {
        if (!dirty()) { A.back(); return true; }
        A.menuModal('Unsaved changes', [{ key: 'cross', label: 'Save part & leave', run: async () => { await save(false); A.back(); } }, { key: 'square', label: 'Discard changes', danger: true, run: () => A.back() }, { key: 'circle', label: 'Keep editing' }]);
        return true;
      }
      return false;
    };
    return scr;
  });

  // ==================================================================== PAINT  (UVW template / single face / head faces)
  A.registerScreen('paint', (params) => {
    const scr = { title: params.faceId ? 'Face painter' : (params.mode === 'face' ? 'Paint a face' : 'UVW texture') };
    Object.defineProperty(scr, 'noStickNav', { get: () => mode === 'canvas' });
    const isFace = !!params.faceId;
    const faceItem = isFace ? clone(CharRig.getFace(params.faceId)) : null;
    const prim = params.prim;
    const base = params.base ? clone(params.base) : A.newCharacter('humanoid');
    CharRig.normalizeChar(base);
    scr.colorCtx = () => base;
    let layout, res, canvas, ctx, disp, dctx, wrap, panel, view, zoom = 1, cur = { x: 4, y: 4 }, last = null, painting = false, tool = 'pencil', color = '#ef4444', size = 1, faceSel = 'all', grid = true, labels = true, loaded = false, mode = 'canvas';
    let uz = 1, trueShape = false, exportColours = true, fitZoom = 1, dispSx = 1, dispSy = 1;
    let box = null, cdisp = null, refAdj = false, refDrag = null;
    scr.rsZoom = true;
    const undo = [];
    const colorHex = () => (isFace ? CharRig.resolveColor('@skin', base) : CharRig.resolveColor(prim.color, base));
    // ---- setup the working overlay canvas
    function setup() {
      if (isFace) { layout = { cols: 1, rows: 1, cells: [{ id: 'all', col: 0, row: 0 }] }; res = 64; }
      else { layout = CharRig.primLayout(prim); res = (prim.tex && prim.tex.res) || CharRig.DEFAULT_TEX_RES; }
      canvas = document.createElement('canvas'); canvas.width = layout.cols * res; canvas.height = layout.rows * res; ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      const src = isFace ? faceItem.png : (prim.tex && prim.tex.png);
      if (isFace && !src && faceItem.ops && faceItem.ops.length) { // rasterise the old vector face so it can be edited by hand
        const k = res / 128; ctx.save(); drawOpsLocal(ctx, faceItem.ops, k); ctx.restore(); loaded = true;
      } else if (src) { const img = new Image(); img.onload = () => { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); loaded = true; redraw(); }; img.src = src; }
      else loaded = true;
      setView(params.mode === 'face' && !isFace ? faceSel : 'all');
    }
    function drawOpsLocal(c, ops, k) {
      for (const o of ops) {
        c.fillStyle = o.c || '#000'; c.strokeStyle = o.c || '#000';
        if (o.op === 'rect') c.fillRect(o.x * k, o.y * k, o.w * k, o.h * k);
        else if (o.op === 'circle') { c.beginPath(); c.arc(o.x * k, o.y * k, o.r * k, 0, 7); c.fill(); }
        else if (o.op === 'line') { c.lineWidth = (o.w || 4) * k; c.lineCap = 'round'; c.beginPath(); c.moveTo(o.pts[0] * k, o.pts[1] * k); for (let i = 2; i < o.pts.length; i += 2) c.lineTo(o.pts[i] * k, o.pts[i + 1] * k); c.stroke(); }
        else if (o.op === 'poly') { c.beginPath(); c.moveTo(o.pts[0] * k, o.pts[1] * k); for (let i = 2; i < o.pts.length; i += 2) c.lineTo(o.pts[i] * k, o.pts[i + 1] * k); c.closePath(); c.fill(); }
      }
    }
    // proportions (width / height) of the real surface a template cell is painted on
    function cellAspect(c) {
      const pr = isFace ? hoverPrim() : prim; if (!pr || !c || c.shape === 'poly') return 1; // 'poly' faces are already drawn with their real proportions
      const k = typeof pr.scale === 'number' ? pr.scale : 1, sz = (pr.size || [1, 1, 1]).map(v => v * k);
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * k;
      let w = 1, hh = 1;
      if (pr.type === 'box') { if (c.id === 'front' || c.id === 'back') { w = sz[0]; hh = sz[1]; } else if (c.id === 'left' || c.id === 'right') { w = sz[2]; hh = sz[1]; } else { w = sz[0]; hh = sz[2]; } }
      else if (pr.type === 'plane') { w = sz[0]; hh = sz[1]; }
      else if (pr.type === 'sphere') { w = Math.PI * (sz[0] + sz[2]) / 2; hh = Math.PI * sz[1] / 2; }
      else if (pr.type === 'cylinder' || pr.type === 'cone') {
        if (c.id === 'side') { const r = (sz[0] + sz[2]) / 4, tp = pr.type === 'cone' ? 0 : (typeof pr.taper === 'number' ? pr.taper : 1); w = 2 * Math.PI * r * (1 + tp) / 2; hh = sz[1]; }
      } else if (pr.type === 'mesh') {
        const f = (pr.faces || [])[parseInt(String(c.id).slice(1), 10)], V = f && f.map(i => pr.verts[i]);
        if (V && V.length === 4) { w = (dist(V[0], V[1]) + dist(V[3], V[2])) / 2; hh = (dist(V[0], V[3]) + dist(V[1], V[2])) / 2; }
        else if (V && V.length === 3) { w = dist(V[0], V[1]); hh = dist(V[0], V[2]); }
      }
      return Math.max(0.05, w) / Math.max(0.05, hh);
    }
    function faceOptions() { if (isFace || layout.cells.length === 1) return [{ v: 'all', l: 'whole template' }]; return [{ v: 'all', l: 'All faces' }].concat(layout.cells.map(c => ({ v: c.id, l: c.id }))); }
    function setView(v) {
      faceSel = v;
      const c = layout.cells.find(x => x.id === v);
      view = c ? { x: c.col * res, y: c.row * res, w: (c.w || 1) * res, h: (c.h || 1) * res } : { x: 0, y: 0, w: canvas.width, h: canvas.height };
      layoutDisplay(true);
      cur.x = Math.min(view.w - 1, Math.max(0, cur.x)); cur.y = Math.min(view.h - 1, Math.max(0, cur.y));
      redraw();
    }

    // size the on-screen canvas: fit to the window x the user's texture zoom; optionally with the proportions of the real face
    function layoutDisplay(refit) {
      if (!disp) return;
      const single = layout.cells.length === 1 || faceSel !== 'all', cell = layout.cells.find(x => x.id === faceSel) || (layout.cells.length === 1 ? layout.cells[0] : null);
      const r = trueShape && single && cell ? cellAspect(cell) : 1;
      dispSx = r >= 1 ? r : 1; dispSy = r >= 1 ? 1 : 1 / r;
      const aw = wrap ? Math.max(60, wrap.clientWidth - 40) : 600, ah = wrap ? Math.max(60, wrap.clientHeight - 40) : 500;
      if (refit) fitZoom = Math.max(0.5, Math.min(aw / (view.w * dispSx), ah / (view.h * dispSy)));
      if (refit && fitZoom >= 1) fitZoom = Math.floor(fitZoom);
      zoom = fitZoom * uz;
      disp.width = view.w; disp.height = view.h;
      const cw = Math.round(view.w * zoom * dispSx), chh = Math.round(view.h * zoom * dispSy);
      disp.style.width = cw + 'px'; disp.style.height = chh + 'px';
      if (cdisp) { const dpr = window.devicePixelRatio || 1; cdisp.width = Math.max(1, Math.round(cw * dpr)); cdisp.height = Math.max(1, Math.round(chh * dpr)); cdisp.style.width = cw + 'px'; cdisp.style.height = chh + 'px'; }
      refSync();
    }
    function setTexZoom(f) { uz = Math.max(0.25, Math.min(16, uz * f)); layoutDisplay(false); ensureVisible(); redraw(); }
    function ensureVisible() {
      if (!wrap || !disp || !view) return;
      const ox = box ? box.offsetLeft : disp.offsetLeft, oy = box ? box.offsetTop : disp.offsetTop;
      const px = cur.x / view.w * disp.clientWidth + ox, py = cur.y / view.h * disp.clientHeight + oy, m = 30;
      if (px < wrap.scrollLeft + m) wrap.scrollLeft = px - m; else if (px > wrap.scrollLeft + wrap.clientWidth - m) wrap.scrollLeft = px - wrap.clientWidth + m;
      if (py < wrap.scrollTop + m) wrap.scrollTop = py - m; else if (py > wrap.scrollTop + wrap.clientHeight - m) wrap.scrollTop = py - wrap.clientHeight + m;
    }

    // ---- export / import of the texture (a face or the whole model)
    function regionOf() { return faceSel === 'all' || layout.cells.length === 1 ? { x: 0, y: 0, w: canvas.width, h: canvas.height, name: 'uvw' } : { x: view.x, y: view.y, w: view.w, h: view.h, name: faceSel }; }
    function compositeInto(c, rx, ry, rw, rh, withBase) {
      c.imageSmoothingEnabled = false; c.clearRect(0, 0, rw, rh);
      if (withBase) {
        c.fillStyle = colorHex(); c.fillRect(0, 0, rw, rh);
        const lib = !isFace && prim.tex && prim.tex.lib ? CharRig.getTexture(prim.tex.lib) : null;
        if (lib) { const tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height; const t = tmp.getContext('2d'); for (const cl of layout.cells) for (let tx = 0; tx < (cl.w || 1); tx++) for (let ty = 0; ty < (cl.h || 1); ty++) { t.save(); t.translate((cl.col + tx) * res, (cl.row + ty) * res); drawOpsLocal(t, lib.ops, res / 128); t.restore(); } c.drawImage(tmp, rx, ry, rw, rh, 0, 0, rw, rh); }
      }
      c.drawImage(canvas, rx, ry, rw, rh, 0, 0, rw, rh);
    }
    function download(blob, name) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
    function exportTexture() {
      const r = regionOf(), c = document.createElement('canvas'); c.width = r.w; c.height = r.h; compositeInto(c.getContext('2d'), r.x, r.y, r.w, r.h, exportColours);
      const name = (isFace ? faceItem.id : prim.id) + '_' + r.name + '.png';
      c.toBlob((b) => { if (b) { download(b, name); A.toast('Exported ' + name + '  (' + r.w + '×' + r.h + ')', 2500); } }, 'image/png');
      return name;
    }
    function importImage(img) {
      if (!loaded) return; const r = regionOf(); snapshot();
      ctx.save(); ctx.clearRect(r.x, r.y, r.w, r.h); ctx.imageSmoothingEnabled = img.width > r.w || img.height > r.h; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, img.width, img.height, r.x, r.y, r.w, r.h); ctx.restore();
      commit(true); A.toast('Imported texture into ' + (r.name === 'uvw' ? 'the whole model' : 'face "' + r.name + '"') + '  (' + img.width + '×' + img.height + ' → ' + r.w + '×' + r.h + ')', 2800);
    }
    function importFile(file) {
      if (!file) return; const u = URL.createObjectURL(file), img = new Image();
      img.onload = () => { importImage(img); URL.revokeObjectURL(u); }; img.onerror = () => { A.toast('That file is not an image'); URL.revokeObjectURL(u); }; img.src = u;
    }
    function pickImportFile() {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif'; inp.style.display = 'none'; document.body.appendChild(inp);
      inp.onchange = () => { importFile(inp.files && inp.files[0]); inp.remove(); };
      try { inp.click(); } catch (e) { A.toast('Use the mouse (or drop a PNG on the canvas) to import'); }
      setTimeout(() => { if (!inp.files || !inp.files.length) { /* leave it for onchange */ } }, 0);
    }
    scr.exportTexture = exportTexture; scr.importFile = importFile;

    // outlines of every face of the template (circles for caps, triangles, lat/long lines on spheres ...) + the face under the cursor
    function drawGuides() {
      const hov = hoverInfo && hoverInfo.cell;
      for (const c of layout.cells) {
        const isPoly = c.shape === 'poly' && c.poly;
        if (!isPoly && !(trueShape && (c.shape === 'circle' || c.shape === 'tri' || c.shape === 'ngon'))) continue;
        const x = c.col * res - view.x, y = c.row * res - view.y, w = (c.w || 1) * res, hh = (c.h || 1) * res;
        if (x + w <= 0 || y + hh <= 0 || x >= view.w || y >= view.h) continue;
        dctx.save(); dctx.beginPath(); dctx.rect(x, y, w, hh);
        if (isPoly) { c.poly.forEach((q, k) => { if (k) dctx.lineTo(x + q[0] * w, y + q[1] * hh); else dctx.moveTo(x + q[0] * w, y + q[1] * hh); }); dctx.closePath(); }
        else if (c.shape === 'tri') { dctx.moveTo(x, y + hh); dctx.lineTo(x + w, y + hh); dctx.lineTo(x, y); dctx.closePath(); } else dctx.arc(x + w / 2, y + hh / 2, w / 2, 0, Math.PI * 2);
        dctx.fillStyle = 'rgba(0,0,0,0.55)'; dctx.fill('evenodd'); dctx.restore();
      }
      for (const c of layout.cells) {
        const x = c.col * res - view.x, y = c.row * res - view.y, w = (c.w || 1) * res, hh = (c.h || 1) * res;
        if (x + w <= 0 || y + hh <= 0 || x >= view.w || y >= view.h) continue;
        const lw = Math.max(0.08, 1 / zoom), isHov = hov && hov.id === c.id;
        dctx.strokeStyle = isHov ? 'rgba(251,191,36,0.95)' : 'rgba(255,255,255,0.45)'; dctx.lineWidth = isHov ? lw * 2 : lw;
        dctx.beginPath();
        if (c.shape === 'circle') { dctx.arc(x + w / 2, y + hh / 2, w / 2 - 0.5 / zoom, 0, Math.PI * 2); for (let k = 0; k < (c.grid ? c.grid[0] : 0); k++) { const a = k / c.grid[0] * Math.PI * 2; dctx.moveTo(x + w / 2, y + hh / 2); dctx.lineTo(x + w / 2 + Math.cos(a) * w / 2, y + hh / 2 + Math.sin(a) * w / 2); } }
        else if (c.shape === 'tri') { dctx.moveTo(x, y + hh); dctx.lineTo(x + w, y + hh); dctx.lineTo(x, y); dctx.closePath(); }
        else if (c.shape === 'ngon') { dctx.arc(x + w / 2, y + hh / 2, w / 2 - 0.5 / zoom, 0, Math.PI * 2); }
        else if (c.shape === 'poly' && c.poly) { c.poly.forEach((q, k) => { if (k) dctx.lineTo(x + q[0] * w, y + q[1] * hh); else dctx.moveTo(x + q[0] * w, y + q[1] * hh); }); dctx.closePath(); }
        else { dctx.rect(x + 0.5 / zoom, y + 0.5 / zoom, w - 1 / zoom, hh - 1 / zoom); }
        if (c.grid && c.shape === 'rect') { for (let k = 1; k < c.grid[0]; k++) { dctx.moveTo(x + w * k / c.grid[0], y); dctx.lineTo(x + w * k / c.grid[0], y + hh); } for (let k = 1; k < c.grid[1]; k++) { dctx.moveTo(x, y + hh * k / c.grid[1]); dctx.lineTo(x + w, y + hh * k / c.grid[1]); } }
        dctx.stroke();
        if (labels && layout.cells.length > 1) { dctx.fillStyle = isHov ? '#fbbf24' : 'rgba(255,255,255,0.85)'; dctx.font = Math.max(3, res / 6) + 'px sans-serif'; dctx.fillText(c.id, x + 1, y + res / 5); }
      }
    }
    // ---- hover: which face / which point of the real model is under the cursor? shown live on the preview model
    let hoverInfo = null, hoverKey = '', hoverObj = null;
    function previewMeshFor(pr) {
      const p = S.preview; if (!p || !p.rig) return null; let found = null;
      p.rig.root.traverse(o => { if (!found && o.isMesh && o.userData.primId === pr.id && !o.userData.mirrored && !o.userData.faceMarker) found = o; });
      return found;
    }
    function hoverPrim() {
      if (!isFace) return prim;
      const pt = CharRig.getPart(CharRig.getSkeleton(base.skeleton || 'humanoid'), 'head', base.parts.head);
      return pt && pt.prims.find(q => q.faceTarget) || null;
    }
    function clearHoverObj() { if (hoverObj && hoverObj.parent) hoverObj.parent.remove(hoverObj); hoverObj = null; }
    function hoverUpdate(force) {
      if (!view || !layout) return;
      const key = Math.floor(cur.x) + ',' + Math.floor(cur.y) + faceSel + res;
      if (!force && key === hoverKey) return; hoverKey = key;
      const pr = hoverPrim(); if (!pr) return;
      const ax = view.x + Math.floor(cur.x) + 0.5, ay = view.y + Math.floor(cur.y) + 0.5, lay = isFace ? CharRig.primLayout(pr) : layout;
      let cell = null, cx = 0, cy = 0;
      if (isFace) { cell = lay.cells.find(c => c.id === 'front') || lay.cells[0]; cx = (cur.x) / view.w; cy = cur.y / view.h; }
      else for (const c of lay.cells) { const x0 = c.col * res, y0 = c.row * res, w = (c.w || 1) * res, hh = (c.h || 1) * res; if (ax >= x0 && ax < x0 + w && ay >= y0 && ay < y0 + hh) { cell = c; cx = (ax - x0) / w; cy = (ay - y0) / hh; break; } }
      hoverInfo = cell ? { cell, cx, cy } : null;
      clearHoverObj();
      const target = cell && previewMeshFor(pr), hit = cell && CharRig.uvToLocal(pr, cell.id, cx, cy);
      if (!target || !hit) { S.ui.info.textContent = cell ? '' : 'Cursor is outside the template faces'; return; }
      const g = new THREE.Group(); g.userData.faceMarker = true;
      const sc = target.scale || { x: 1, y: 1, z: 1 };
      if (hit.p) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfbbf24, depthTest: false }));
        m.position.set(hit.p[0], hit.p[1], hit.p[2]); m.scale.set(0.022 / Math.abs(sc.x || 1), 0.022 / Math.abs(sc.y || 1), 0.022 / Math.abs(sc.z || 1)); m.renderOrder = 9; g.add(m);
      }
      const o = hit.outline, arr = []; for (let k = 0; k < o.length; k++) { const a = o[k], b = o[(k + 1) % o.length]; arr.push(a[0], a[1], a[2], b[0], b[1], b[2]); }
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const ln = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xf43f5e, depthTest: false })); ln.renderOrder = 8; g.add(ln);
      target.add(g); hoverObj = g;
      if (!hit.p) { S.ui.info.textContent = 'Face: ' + cell.id + '   (outside the shape of this face — nothing is painted here)'; return; }
      const wp = [hit.p[0] * (sc.x || 1), hit.p[1] * (sc.y || 1), hit.p[2] * (sc.z || 1)].map(v => Math.round(v * 1000) / 1000);
      S.ui.info.textContent = 'Face: ' + cell.id + '   u ' + cx.toFixed(2) + '  v ' + (1 - cy).toFixed(2) + '   point ' + wp.join(', ');
    }
    scr.afterRebuild = () => { hoverObj = null; hoverUpdate(true); };
    // ---- composite for display: colour + library pattern + painted layer + guides
    function redraw() {
      if (!dctx) return;
      dctx.imageSmoothingEnabled = false;
      compositeInto(dctx, view.x, view.y, view.w, view.h, true);
      if (grid) drawGuides();
      drawCursor();
      refSync();
      hoverUpdate();
    }
    // The paint cursor: a crisp white outline round the brush area (black when the texture under it is white / light), drawn on its own
    // canvas above the texture so it stays sharp and is not faded with the texture's opacity.
    function drawCursor() {
      if (!cdisp || !dctx || !view) return;
      const g = cdisp.getContext('2d'); g.clearRect(0, 0, cdisp.width, cdisp.height);
      if (refAdj) return;
      const brush = tool === 'pencil' || tool === 'eraser' ? size : 1, off = brush > 1 ? Math.floor(brush / 2) : 0;
      const x0 = Math.floor(cur.x) - off, y0 = Math.floor(cur.y) - off;
      let lum = 0;
      const sx = Math.max(0, x0), sy = Math.max(0, y0), sw = Math.min(view.w, x0 + brush) - sx, sh = Math.min(view.h, y0 + brush) - sy;
      if (sw > 0 && sh > 0) {
        try { const d = dctx.getImageData(sx, sy, sw, sh).data; let t = 0; for (let i = 0; i < d.length; i += 4) t += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; lum = t / (d.length / 4) / 255; } catch (e) { lum = 0; }
      }
      const dpr = window.devicePixelRatio || 1, lw = Math.max(2, Math.round(2 * dpr));
      const kx = cdisp.width / view.w, ky = cdisp.height / view.h;
      g.lineWidth = lw; g.strokeStyle = lum > 0.72 ? '#000000' : '#ffffff';
      g.strokeRect(x0 * kx + lw / 2, y0 * ky + lw / 2, Math.max(1, brush * kx - lw), Math.max(1, brush * ky - lw));
    }
    function snapshot() { undo.push(ctx.getImageData(0, 0, canvas.width, canvas.height)); if (undo.length > 25) undo.shift(); }
    function stamp(x, y, erase) {
      const px = Math.floor(x) + view.x, py = Math.floor(y) + view.y, s = size, o = Math.floor(s / 2);
      if (erase) ctx.clearRect(px - o, py - o, s, s); else { ctx.fillStyle = color; ctx.fillRect(px - o, py - o, s, s); }
    }
    function line(a, b, erase) { const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), 1) * 2; for (let i = 0; i <= n; i++) stamp(a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n, erase); }
    function fill(x, y) {
      const w = canvas.width, hh = canvas.height, img = ctx.getImageData(0, 0, w, hh), d = img.data;
      const sx = Math.floor(x) + view.x, sy = Math.floor(y) + view.y; const at = (px, py) => (py * w + px) * 4;
      const t = d.slice(at(sx, sy), at(sx, sy) + 4); const rgb = hexRgb(color);
      if (t[0] === rgb[0] && t[1] === rgb[1] && t[2] === rgb[2] && t[3] === 255) return;
      const inView = (px, py) => px >= view.x && py >= view.y && px < view.x + view.w && py < view.y + view.h;
      const stack = [[sx, sy]];
      while (stack.length) {
        const [px, py] = stack.pop(); if (!inView(px, py)) continue; const i = at(px, py);
        if (d[i] !== t[0] || d[i + 1] !== t[1] || d[i + 2] !== t[2] || d[i + 3] !== t[3]) continue;
        d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
      }
      ctx.putImageData(img, 0, 0);
    }
    const hexRgb = (hx) => { const m = /^#?([0-9a-f]{6})$/i.exec(hx) || [0, '000000']; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
    function eyedrop(x, y) { const tc = document.createElement('canvas'); tc.width = view.w; tc.height = view.h; const tx = tc.getContext('2d'); compositeInto(tx, view.x, view.y, view.w, view.h, true); const p = tx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data; color = '#' + [p[0], p[1], p[2]].map(v => v.toString(16).padStart(2, '0')).join(''); fillPanel(true); A.toast('Picked ' + color); }
    function applyAt(x, y, erase, begin) {
      if (!loaded) return;
      if (tool === 'fill' && !erase) { if (begin) { snapshot(); fill(x, y); commit(true); } return; }
      if (tool === 'picker' && !erase) { if (begin) eyedrop(x, y); return; }
      if (begin) { snapshot(); last = null; }
      const p = { x, y };
      if (last) line(last, p, erase || tool === 'eraser'); else stamp(x, y, erase || tool === 'eraser');
      last = p; painting = true;
    }
    function endStroke() { if (painting) { painting = false; last = null; commit(true); } }
    // ---- write back into the part / face
    function isBlank() { const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return false; return true; }
    function commit(live) {
      const png = isBlank() ? null : canvas.toDataURL('image/png');
      if (isFace) {
        faceItem.png = png || undefined; faceItem.ops = png ? [] : (faceItem.ops || []);
        CharRig.getFace(faceItem.id).png = faceItem.png; CharRig.getFace(faceItem.id).ops = faceItem.ops;
        S.preview && S.preview.opts && (S.preview.opts.faceOverride = clone(faceItem)); A.rebuildPreview();
      } else {
        if (png) { prim.tex = prim.tex || {}; prim.tex.res = res; prim.tex.png = png; } else if (prim.tex) { delete prim.tex.png; if (!prim.tex.lib) prim.tex = undefined; }
        params.onChange && params.onChange();
      }
      redraw();
    }
    function reres(r) {
      const old = canvas, prevRes = res; res = r; const nc = document.createElement('canvas'); nc.width = layout.cols * res; nc.height = layout.rows * res; const nctx = nc.getContext('2d'); nctx.imageSmoothingEnabled = false; nctx.drawImage(old, 0, 0, nc.width, nc.height);
      canvas = nc; ctx = nctx; if (!isFace) { prim.tex = prim.tex || {}; prim.tex.res = res; }
      const re = refE(); if (re.placed && prevRes) { const f = res / prevRes; re.x *= f; re.y *= f; re.w *= f; }
      setView(faceSel); commit(true);
    }
    const toolOptions = [{ v: 'pencil', l: '✏ Pencil' }, { v: 'eraser', l: '⌫ Eraser' }, { v: 'fill', l: '🪣 Fill' }, { v: 'picker', l: '💧 Pick colour' }];
    function fillPanel(keep) {
      const items = [{ kind: 'header', label: isFace ? 'Painting face "' + faceItem.name + '"' : 'Painting ' + prim.id + ' (' + prim.type + ')' },
        { kind: 'choice', label: 'Tool', get: () => tool, options: toolOptions, set: (v) => { tool = v; redraw(); } },
        { kind: 'color', label: 'Colour', get: () => color, set: (v) => { color = v; } },
        { kind: 'num', label: 'Brush size', get: () => size, set: (v) => { size = Math.round(v); redraw(); }, step: 1, min: 1, max: 12, dec: 0 }];
      if (!isFace) {
        if (layout.cells.length > 1) items.push({ kind: 'choice', label: params.mode === 'face' ? 'Face to paint' : 'View', get: () => faceSel, options: faceOptions, set: (v) => setView(v) });
        items.push({ kind: 'choice', label: 'Texture detail', get: () => res, options: [16, 32, 64, 128].map(v => ({ v, l: v + ' px / face' })), set: (v) => reres(v) });
      }
      items.push({ kind: 'header', label: 'View' });
      items.push({ kind: 'toggle', label: 'Show faces in their real shape', get: () => trueShape, set: (v) => { trueShape = v; if (v && faceSel === 'all' && layout.cells.length > 1) { setView(layout.cells[0].id); A.toast('Showing "' + layout.cells[0].id + '" in its real proportions — pick another face with View', 2600); } else { layoutDisplay(true); redraw(); } fillPanel(true); } });
      items.push({ kind: 'num', label: 'Texture zoom', get: () => Math.round(uz * 100) / 100, set: (v) => { uz = Math.max(0.25, Math.min(16, v)); layoutDisplay(false); ensureVisible(); redraw(); }, step: 0.25, min: 0.25, max: 16, dec: 2 });
      items.push({ kind: 'num', label: 'Model zoom', get: () => Math.round(3.4 / S.vp.dist * 100) / 100, set: (v) => { S.vp.dist = Math.max(0.5, Math.min(14, 3.4 / Math.max(0.2, v))); }, step: 0.1, min: 0.25, max: 6, dec: 2 });
      items.push({ kind: 'toggle', label: 'Show face outlines', get: () => grid, set: (v) => { grid = v; redraw(); } });
      items.push({ kind: 'toggle', label: 'Show face names', get: () => labels, set: (v) => { labels = v; redraw(); } });
      items.push({ kind: 'header', label: 'Reference image' });
      const re = refE();
      if (!A.ref.has(re)) items.push({ kind: 'action', label: '📂 Load reference image…', onSelect: loadRef });
      else {
        items.push({ kind: 'toggle', label: 'Move / scale the image', get: () => refAdj, set: (v) => setRefAdj(v) });
        items.push({ kind: 'num', label: 'Texture opacity', get: () => Math.round(re.alpha * 100), set: (v) => { re.alpha = Math.max(0.1, Math.min(1, v / 100)); refSync(); }, step: 5, min: 10, max: 100, dec: 0, unit: '%' });
        items.push({ kind: 'action', label: '⟲ Reset image position', onSelect: () => { refInit(); refSync(); } });
        items.push({ kind: 'action', label: '📂 Replace image…', onSelect: loadRef });
        items.push({ kind: 'action', label: '🗑 Remove image', danger: true, onSelect: () => { setRefAdj(false); A.ref.clear(re); refSync(); fillPanel(true); } });
      }
      items.push({ kind: 'header', label: 'Texture file' });
      items.push({ kind: 'toggle', label: 'Export includes colour + pattern', get: () => exportColours, set: (v) => { exportColours = v; } });
      items.push({ kind: 'action', label: '⬇ Export ' + (faceSel === 'all' || layout.cells.length === 1 ? 'whole texture' : 'face "' + faceSel + '"') + ' as PNG', onSelect: () => exportTexture() });
      items.push({ kind: 'action', label: '⬆ Import PNG into ' + (faceSel === 'all' || layout.cells.length === 1 ? 'the whole texture' : 'face "' + faceSel + '"') + '…', onSelect: () => pickImportFile() });
      items.push({ kind: 'action', label: '↶ Undo stroke', onSelect: () => { const u = undo.pop(); if (u) { ctx.putImageData(u, 0, 0); commit(true); } } });
      items.push({ kind: 'action', label: 'Clear' + (faceSel !== 'all' ? ' this face' : ' everything'), danger: true, onSelect: () => { snapshot(); ctx.clearRect(view.x, view.y, view.w, view.h); commit(true); } });
      if (isFace) items.push({ kind: 'action', label: 'Use a vector face as the start', onSelect: () => A.toast('Pick a face in the library, copy it (△ → Copy) and then edit the copy') });
      items.push({ kind: 'action', label: '✔ Done', onSelect: () => finish() });
      panel.set(items, keep);
    }
    async function finish() {
      commit(false);
      if (isFace) { const w = await CharRig.saveItem('char_faces.json', faceItem); CharRig.clearThumbs(); A.toast('Face saved' + (w === 'file' ? ' → data/char_faces.json' : ' (browser storage — ⬇ Export or use tools/devserver.py)')); }
      A.back();
    }
    // ---- reference image (a picture to trace over, shown behind the texture; it is laid out in texture pixels of the visible
    // template, so it scrolls and zooms together with the texture. Never saved.)
    const refE = () => A.ref.entry('tex');
    function refGeom() { const dr = disp.getBoundingClientRect(), lr = S.ui.refLayer.getBoundingClientRect(); return { ox: dr.left - lr.left, oy: dr.top - lr.top, kx: dr.width / Math.max(1, view.w), ky: dr.height / Math.max(1, view.h) }; }
    function refInit() { // fit the whole picture inside the visible template
      const e = refE(); if (!A.ref.has(e) || !disp || !view) return;
      const g = refGeom(), asp = A.ref.aspect(e);
      e.w = Math.min(view.w, view.h * g.ky / (g.kx * asp));
      e.x = (view.w - e.w) / 2; e.y = (view.h * g.ky - e.w * asp * g.kx) / (2 * g.ky); e.placed = true;
    }
    function refSync() {
      if (!disp) return;
      const e = refE(), has = A.ref.has(e);
      disp.style.opacity = has ? e.alpha : 1;
      if (!has || !view) { A.ref.place(e, null); return; }
      if (!e.placed) refInit();
      const g = refGeom(), x = g.ox + e.x * g.kx, y = g.oy + e.y * g.ky, w = e.w * g.kx, hh = w * A.ref.aspect(e);
      A.ref.place(e, [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]]);
    }
    function refScaleAt(f, clientX, clientY) { // about the mouse (or the middle of the picture when called without one)
      const e = refE(); if (!A.ref.has(e) || !view) return;
      const g = refGeom(), dr = disp.getBoundingClientRect(), asp = A.ref.aspect(e);
      const tx = clientX != null ? (clientX - dr.left) / g.kx : e.x + e.w / 2, ty = clientY != null ? (clientY - dr.top) / g.ky : e.y + (e.w * asp * g.kx / g.ky) / 2;
      const nf = Math.max(1, Math.min(8192, e.w * f)) / e.w; e.w *= nf; e.x = tx + (e.x - tx) * nf; e.y = ty + (e.y - ty) * nf; refSync();
    }
    function setRefAdj(on) {
      if (on && !A.ref.has(refE())) { A.toast('Load a reference image first'); return; }
      refAdj = !!on; refDrag = null; if (on) endStroke();
      wrap && wrap.classList.toggle('refadj', refAdj); drawCursor(); hints();
      A.toast(refAdj ? 'Reference image: drag to move it, wheel (or L2 / R2) to scale it, ○ when done' : 'Reference image locked to the texture view', 2200);
      if (panel) fillPanel(true);
    }
    function loadRef() { A.toast('Choose an image file…', 1200); A.ref.pick(refE(), () => { refInit(); refSync(); fillPanel(true); A.toast('Reference image set — Move / scale it, and use Texture opacity to see through the texture', 3200); }); }

    // ---- input
    scr.enter = () => {
      S.ui.leftCol.style.display = 'none';
      S.ui.rightCol.style.width = '400px';
      S.ui.rightTitle.textContent = 'Tools';
      wrap = h('div', { class: 'cs-paintwrap' });
      wrap.addEventListener('wheel', (e) => { e.preventDefault(); if (refAdj) refScaleAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY); else setTexZoom(e.deltaY < 0 ? 1.18 : 1 / 1.18); }, { passive: false });
      wrap.addEventListener('scroll', () => refSync());
      // moving the reference image: drag anywhere on the work area
      wrap.addEventListener('pointerdown', (e) => { if (!refAdj || e.button !== 0) return; e.preventDefault(); refDrag = { x: e.clientX, y: e.clientY }; try { wrap.setPointerCapture(e.pointerId); } catch { } });
      wrap.addEventListener('pointermove', (e) => { if (!refDrag) return; const re = refE(), g = refGeom(); re.x += (e.clientX - refDrag.x) / g.kx; re.y += (e.clientY - refDrag.y) / g.ky; refDrag.x = e.clientX; refDrag.y = e.clientY; refSync(); });
      wrap.addEventListener('pointerup', () => { refDrag = null; });
      wrap.addEventListener('dragover', (e) => { e.preventDefault(); });
      wrap.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) importFile(f); });
      wrap.style.pointerEvents = 'auto';
      disp = h('canvas'); dctx = disp.getContext('2d', { willReadFrequently: true }); cdisp = h('canvas', { class: 'pcur' });
      box = h('div', { class: 'pbox' }, disp, cdisp); wrap.appendChild(box); S.ui.center.insertBefore(wrap, S.ui.center.firstChild);
      S.ui.center.style.background = '#080d1a';
      // 3D preview moves to the top of the right column
      const vpHost = h('div', { style: 'height:250px;position:relative;background:#0d1426;flex:none' }); S.ui.right.insertBefore(vpHost, S.ui.right.firstChild);
      S.vp.canvas.parentElement !== vpHost && vpHost.appendChild(S.vp.canvas);
      panel = new Panel(S.ui.right);
      const baseCfg = clone(base);
      if (isFace) { baseCfg.parts.face = faceItem.id; A.setPreview(baseCfg, { faceOverride: clone(faceItem) }); S.vp.target = [0, 1.4, 0]; S.vp.dist = 1.6; S.vp.yaw = 0.4; }
      else { baseCfg.parts[params.slot.id] = params.part.id; A.setPreview(baseCfg, { partOverrides: { [params.slot.id]: params.part } }); const z = params.slot.zoom || {}; S.vp.target = [0, z.y || 0.85, 0]; S.vp.dist = (z.d || 2.4) * 0.9; }
      S.vp.auto = true; S.vp.w = 0;
      scr.vpHost = vpHost;
      setup(); setTimeout(() => setView(faceSel), 30);
      fillPanel(false);
      hints();
      // mouse painting
      const pos = (e) => { const r = disp.getBoundingClientRect(); return { x: Math.max(0, Math.min(view.w - 0.001, (e.clientX - r.left) / r.width * view.w)), y: Math.max(0, Math.min(view.h - 0.001, (e.clientY - r.top) / r.height * view.h)) }; };
      let mdown = false;
      disp.addEventListener('pointerdown', (e) => { if (refAdj) return; e.preventDefault(); const p = pos(e); cur = p; mdown = true; disp.setPointerCapture(e.pointerId); applyAt(p.x, p.y, e.button === 2, true); redraw(); });
      disp.addEventListener('pointermove', (e) => { if (refAdj) return; const p = pos(e); cur = p; if (mdown) applyAt(p.x, p.y, e.buttons === 2); redraw(); });
      disp.addEventListener('pointerup', () => { mdown = false; if (!refAdj) endStroke(); });
      disp.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    function hints() { if (refAdj) return A.setHints([['mouse', 'Drag: move image'], ['mouse', 'Wheel: scale image'], ['L-stick', 'Move image'], ['l2', 'Smaller'], ['r2', 'Larger'], ['circle', 'Done moving image']]); A.setHints(mode === 'canvas' ? [['cross', 'Paint (hold)'], ['square', 'Erase (hold)'], ['triangle', 'Pick colour'], ['l1', 'Smaller brush'], ['r1', 'Larger brush'], ['L-stick', 'Move cursor'], ['l2', 'Texture zoom out'], ['r2', 'Texture zoom in'], ['R-stick', 'Rotate / zoom model'], ['start', 'Tool menu'], ['circle', 'Done']] : [['cross', 'Choose'], ['↑↓', 'Move'], ['←→', 'Change'], ['start', 'Back to canvas'], ['circle', 'Done']]); }
    scr.exit = () => {
      endStroke(); clearHoverObj(); A.ref.hide(); S.ui.center.style.background = ''; box = null; cdisp = null;
      if (S.vp && S.vp.canvas.parentElement !== S.ui.center) { S.ui.center.insertBefore(S.vp.canvas, S.ui.center.firstChild); S.vp.w = 0; }
      if (scr.vpHost) scr.vpHost.remove();
      if (wrap) wrap.remove();
      S.ui.rightCol.style.width = ''; S.ui.leftCol.style.display = '';
    };
    let heldPrev = false, heldSq = false;
    scr.onFrame = (dt, ax) => {
      if (mode !== 'canvas' || S.modal) { return; }
      if (refAdj) {
        const re = refE();
        if (ax.lx || ax.ly) { re.x += ax.lx * dt * view.w * 0.6; re.y += ax.ly * dt * view.h * 0.6; }
        if (A.held('l2')) refScaleAt(Math.exp(-dt * 0.9)); if (A.held('r2')) refScaleAt(Math.exp(dt * 0.9));
        refSync(); return;
      }
      const sp = 28 / Math.max(1, zoom / 8) * dt * Math.max(1, view.w / 32);
      if (ax.lx || ax.ly) { cur.x = Math.max(0, Math.min(view.w - 0.001, cur.x + ax.lx * sp * 3)); cur.y = Math.max(0, Math.min(view.h - 0.001, cur.y + ax.ly * sp * 3)); }
      if (A.held('l2')) setTexZoom(Math.exp(-dt * 1.6)); if (A.held('r2')) setTexZoom(Math.exp(dt * 1.6));
      ensureVisible();
      const hc = A.held('cross'), hs = A.held('square');
      if (hc || hs) { applyAt(cur.x, cur.y, hs && !hc, !(heldPrev || heldSq)); }
      else if (heldPrev || heldSq) endStroke();
      heldPrev = hc; heldSq = hs;
      redraw();
    };
    scr.onAction = (a) => {
      if (a === 'start' || a === 'tab') { mode = mode === 'canvas' ? 'panel' : 'canvas'; panel.setDim(mode === 'canvas'); hints(); return true; }
      if (refAdj && mode === 'canvas') { if (a === 'circle' || a === 'cross' || a === 'triangle') { setRefAdj(false); return true; } if (['l1', 'r1', 'square', 'l2', 'r2', 'up', 'down', 'left', 'right'].includes(a)) return true; }
      if (a === 'circle') { finish(); return true; }
      if (mode === 'panel') {
        if (a === 'l2') { A.zoom(1.12); return true; } if (a === 'r2') { A.zoom(0.89); return true; }
        if (a === 'up' || a === 'down') panel.move(a); else if (a === 'left' || a === 'right') panel.adjust(a); else if (a === 'cross') panel.activate();
        else return false; return true;
      }
      if (a === 'up') cur.y = Math.max(0, cur.y - 1); else if (a === 'down') cur.y = Math.min(view.h - 0.001, cur.y + 1);
      else if (a === 'left') cur.x = Math.max(0, cur.x - 1); else if (a === 'right') cur.x = Math.min(view.w - 0.001, cur.x + 1);
      else if (a === 'triangle') eyedrop(cur.x, cur.y);
      else if (a === 'l1') { size = Math.max(1, size - 1); fillPanel(true); } else if (a === 'r1') { size = Math.min(12, size + 1); fillPanel(true); }
      else if (a === 'l2' || a === 'r2') { /* held: texture zoom (see onFrame) */ }
      else if (a === 'cross' || a === 'square') { /* handled in onFrame (hold to paint) */ }
      else return false;
      redraw(); return true;
    };
    return scr;
  });

  // ==================================================================== POINT EDITING
  A.registerScreen('points', (params) => {
    const scr = { title: 'Point editing' };
    const prim = params.prim;
    const M = CharRig.MeshOps;
    const mesh = { verts: prim.verts, faces: prim.faces };
    const undo = [];
    let panel, mode = 'vertex', vi = 0, fi = 0, ei = 0, extrude = 0.1, overlay = null, base = params.base, hoverFi = -1;
    scr.colorCtx = () => base;
    const snap = () => { undo.push(JSON.stringify(mesh)); if (undo.length > 40) undo.shift(); };
    const clamp = () => { vi = Math.max(0, Math.min(mesh.verts.length - 1, vi)); fi = Math.max(0, Math.min(mesh.faces.length - 1, fi)); ei = Math.max(0, Math.min((mesh.faces[fi] || []).length - 1, ei)); };
    function commit(rebuildPanel) {
      prim.verts = mesh.verts.map(v => v.map(x => Math.round(x * 10000) / 10000)); prim.faces = mesh.faces; mesh.verts = prim.verts; mesh.faces = prim.faces; delete prim.tex && 0;
      clamp(); params.onChange && params.onChange(); if (rebuildPanel !== false) fill(true);
    }
    const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set }, o || {});
    function fill(keep) {
      clamp();
      const v = mesh.verts[vi] || [0, 0, 0];
      const items = [
        { kind: 'header', label: mesh.verts.length + ' points • ' + mesh.faces.length + ' faces' },
        { kind: 'choice', label: 'Select by', get: () => mode, options: [{ v: 'vertex', l: 'Point' }, { v: 'face', l: 'Face' }], set: (m) => { mode = m; scr.afterRebuild && S.preview && scr.afterRebuild(S.preview.rig); } },
        num('Point #', () => vi, (x) => { vi = Math.round(x); clamp(); fill(true); refreshOverlay(); }, { step: 1, dec: 0, min: 0, max: mesh.verts.length - 1 }),
        num('Point X', () => v[0], (x) => { snap(); mesh.verts[vi] = [x, v[1], v[2]]; commit(false); fill(true); }),
        num('Point Y', () => v[1], (x) => { snap(); mesh.verts[vi] = [v[0], x, v[2]]; commit(false); fill(true); }),
        num('Point Z', () => v[2], (x) => { snap(); mesh.verts[vi] = [v[0], v[1], x]; commit(false); fill(true); }),
        { kind: 'action', label: '🗑 Delete this point (and its faces)', danger: true, onSelect: () => { snap(); if (!M.deleteVertex(mesh, vi)) { undo.pop(); A.toast('A shape needs at least one face'); } else { commit(); } } },
        { kind: 'header', label: 'Faces' },
        num('Face #', () => fi, (x) => { fi = Math.round(x); clamp(); ei = 0; fill(true); refreshOverlay(); }, { step: 1, dec: 0, min: 0, max: mesh.faces.length - 1 }),
        num('Extrude distance', () => extrude, (x) => { extrude = x; }, { step: 0.02 }),
        { kind: 'action', label: '⬆ Extrude face', onSelect: () => { snap(); M.extrudeFace(mesh, fi, extrude); commit(); } },
        { kind: 'action', label: '⇲ Shrink face (×0.8)', onSelect: () => { snap(); M.scaleFace(mesh, fi, 0.8); commit(); } },
        { kind: 'action', label: '⇱ Expand face (×1.25)', onSelect: () => { snap(); M.scaleFace(mesh, fi, 1.25); commit(); } },
        { kind: 'action', label: '✂ Split face', onSelect: () => { snap(); M.splitFace(mesh, fi); commit(); } },
        num('Edge # of this face', () => ei, (x) => { ei = Math.round(x); clamp(); refreshOverlay(); }, { step: 1, dec: 0, min: 0, max: Math.max(0, (mesh.faces[fi] || []).length - 1) }),
        { kind: 'action', label: '＋ Add point in the middle of that edge', onSelect: () => { snap(); vi = M.splitEdge(mesh, fi, ei); mode = 'vertex'; commit(); } },
        { kind: 'action', label: '⇄ Flip face direction', onSelect: () => { snap(); M.flipFace(mesh, fi); commit(); } },
        { kind: 'action', label: '🗑 Delete face', danger: true, onSelect: () => { snap(); if (M.deleteFace(mesh, fi)) commit(); else { undo.pop(); A.toast('A shape needs at least one face'); } } },
        { kind: 'header', label: 'Edit' },
        { kind: 'action', label: '↶ Undo', onSelect: () => { const u = undo.pop(); if (u) { const m = JSON.parse(u); mesh.verts = m.verts; mesh.faces = m.faces; commit(); } } },
        { kind: 'action', label: '✔ Done', onSelect: () => A.back() },
      ];
      panel.set(items, keep);
    }
    // ---- overlay: wire + point markers parented to the edited mesh so they follow its transform
    function refreshOverlay() {
      const p = S.preview; if (p && p.rig) scr.afterRebuild(p.rig);
    }
    scr.afterRebuild = (rig) => {
      let target = null;
      rig.root.traverse(o => { if (o.isMesh && o.userData.primId === prim.id && !o.userData.mirrored && o.userData.partId === params.part.id) target = o; });
      if (!target) return;
      const s = typeof prim.scale === 'number' ? prim.scale : 1;
      const g = new THREE.Group();
      const edge = [], selEdge = [], hovEdge = [];
      mesh.faces.forEach((f, k) => { for (let i = 0; i < f.length; i++) { const a = mesh.verts[f[i]], b = mesh.verts[f[(i + 1) % f.length]]; if (!a || !b) continue; (mode === 'face' && k === fi ? selEdge : (mode === 'face' && k === hoverFi ? hovEdge : edge)).push(a[0], a[1], a[2], b[0], b[1], b[2]); } });
      const mk = (arr, col) => { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: col, depthTest: false })); l.renderOrder = 5; return l; };
      if (edge.length) g.add(mk(edge, 0x38bdf8)); if (hovEdge.length) g.add(mk(hovEdge, 0xfbbf24)); if (selEdge.length) g.add(mk(selEdge, 0xf43f5e));
      const msz = 0.03 / s;
      mesh.verts.forEach((v, k) => { const m = new THREE.Mesh(new THREE.BoxGeometry(msz, msz, msz), new THREE.MeshBasicMaterial({ color: k === vi && mode === 'vertex' ? 0xfbbf24 : 0x22d3ee, depthTest: false })); m.position.set(v[0], v[1], v[2]); m.renderOrder = 6; if (k === vi && mode === 'vertex') m.scale.set(1.8, 1.8, 1.8); g.add(m); });
      target.add(g); overlay = g;
    };
    // the camera follows whatever is selected: the point, or the middle of the face
    scr.onFrame = (dt) => {
      let c = null;
      if (mode === 'face' && mesh.faces[fi]) { const f = mesh.faces[fi], s = [0, 0, 0]; for (const i of f) { const v = mesh.verts[i]; s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; } c = s.map(x => x / f.length); }
      else if (mesh.verts[vi]) c = mesh.verts[vi];
      if (c) glideTarget(worldPoint(c, params.part.id, prim), dt);
    };
    scr.enter = (returning) => {
      S.ui.leftCol.style.display = 'none'; S.ui.rightTitle.textContent = 'Points & faces';
      panel = new Panel(S.ui.right); fill(false);
      const cfg = clone(base); cfg.parts[params.slot.id] = params.part.id;
      A.setPreview(cfg, { partOverrides: { [params.slot.id]: params.part } });
      S.vp.dist = 1.5; S.vp.auto = false;
      A.setHints([['l1', 'Prev point / face'], ['r1', 'Next'], ['↑↓', 'Move'], ['←→', 'Change value'], ['cross', 'Do it'], ['square', 'Step size'], ['circle', 'Done'], ['mouse', 'Click a point to select']]);
      S.ui.info.textContent = 'Editing points of "' + prim.id + '"  (yellow = selected point, red = selected face)';
    };
    scr.exit = () => { S.ui.leftCol.style.display = ''; };
    scr.onPick = (_m, e) => {
      if (!e || !A.Q) return;
      if (mode === 'face') { const k = A.Q.pickFace(params.part, prim, e); if (k >= 0) { fi = k; ei = 0; fill(true); refreshOverlay(); } return; }
      const k = A.Q.pickVertex(params.part, prim, e, 18); if (k >= 0) { vi = k; mode = 'vertex'; fill(true); refreshOverlay(); }
    };
    scr.onHover = (e) => {
      if (mode !== 'face' || !A.Q) { if (hoverFi !== -1) { hoverFi = -1; refreshOverlay(); } return; }
      const k = A.Q.pickFace(params.part, prim, e); if (k !== hoverFi) { hoverFi = k; refreshOverlay(); }
    };
    scr.onContext = () => A.go('quick', { part: params.part, skel: base.skeleton || 'humanoid', slot: params.slot, base, primId: prim.id, onSelect: () => { } });
    scr.onAction = (a) => {
      if (a === 'r3') { scr.onContext(); return true; }
      if (a === 'up' || a === 'down') { panel.move(a); return true; }
      if (a === 'left' || a === 'right') { panel.adjust(a); return true; }
      if (a === 'cross') { panel.activate(); return true; }
      if (a === 'square') { S.step = A.STEPS[(A.STEPS.indexOf(S.step) + 1) % A.STEPS.length]; A.toast('Step size ' + S.step); return true; }
      if (a === 'l1' || a === 'r1') { const d = a === 'r1' ? 1 : -1; if (mode === 'vertex') vi = (vi + d + mesh.verts.length) % mesh.verts.length; else { fi = (fi + d + mesh.faces.length) % mesh.faces.length; ei = 0; } fill(true); refreshOverlay(); return true; }
      if (a === 'l2') { A.zoom(1.12); return true; } if (a === 'r2') { A.zoom(0.89); return true; }
      if (a === 'circle') { A.back(); return true; }
      return false;
    };
    return scr;
  });
})();
