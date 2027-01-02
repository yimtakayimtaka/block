/* Scene editor: viewport (free view or through the scene camera) + inspector + timeline.  Open with SceneEditor.open().
 * Every change goes through edit(), which records undo, rebuilds the preview and saves shortly after. */
(function () {
  'use strict';
  const M = window.SceneModel, O = window.SceneOverlay, A = window.SceneAudio, D = window.CutScenes, Store = window.SceneStore;
  const DEG = Math.PI / 180, W = () => window.WorldEngine;
  const LEFT = 210, RIGHT = 320, TOP = 46;
  const COLORS = ['#38bdf8', '#f472b6', '#facc15', '#4ade80', '#c084fc', '#fb923c', '#2dd4bf', '#f87171'];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (t) => (Math.round(t * 100) / 100).toFixed(2);
  const r2 = (v) => Math.round(v * 100) / 100;

  let E = null;   // editor state while open

  const CSS = `
  #scene-editor{position:fixed;inset:0;z-index:99970;pointer-events:none;font:12px Inter,system-ui,sans-serif;color:#e2e8f0}
  #scene-editor>*{pointer-events:auto}
  #scene-editor *{box-sizing:border-box}
  .se-bar{background:#0f172a;border-bottom:1px solid #334155;display:flex;align-items:center;gap:5px;padding:0 8px;position:absolute;left:0;right:0;top:0;height:${TOP}px;overflow-x:auto;white-space:nowrap}
  #scene-editor button{background:#1e293b;border:1px solid #475569;color:#e2e8f0;border-radius:6px;padding:4px 8px;cursor:pointer;font:600 12px Inter,system-ui}
  #scene-editor button:hover{background:#334155}
  #scene-editor button.on{background:#0ea5e9;border-color:#7dd3fc;color:#04202e}
  #scene-editor button.go{background:#059669;border-color:#34d399;color:#fff}
  #scene-editor button.warn{background:#7f1d1d;border-color:#b91c1c}
  #scene-editor button:disabled{opacity:.4;cursor:default}
  #scene-editor input,#scene-editor select,#scene-editor textarea{background:#020617;border:1px solid #475569;color:#f1f5f9;border-radius:5px;padding:3px 5px;font:12px Inter,system-ui;min-width:0;user-select:text}
  #scene-editor textarea{width:100%;resize:vertical;font-family:'JetBrains Mono',monospace;font-size:11px}
  .se-side{position:absolute;right:0;top:${TOP}px;width:${RIGHT}px;background:#0f172a;border-left:1px solid #334155;overflow-y:auto;padding:10px}
  .se-row{display:flex;align-items:center;gap:6px;margin:5px 0}
  .se-row>label{width:92px;flex:none;color:#94a3b8}
  .se-row>.c{flex:1;display:flex;gap:4px;min-width:0;align-items:center}
  .se-row>.c>input:not([type=checkbox]):not([type=color]),.se-row>.c>select{flex:1;width:100%}
  .se-h{font-weight:800;color:#7dd3fc;margin:12px 0 4px;border-bottom:1px solid #1e293b;padding-bottom:3px}
  .se-help{color:#94a3b8;font-size:11px;line-height:1.45;margin:4px 0}
  .se-tl{position:absolute;left:0;right:0;bottom:0;background:#0b1222;border-top:2px solid #334155;display:flex;flex-direction:column}
  .se-grip{height:6px;margin-top:-4px;cursor:ns-resize}
  .se-tools{display:flex;gap:5px;align-items:center;padding:2px 8px 5px;white-space:nowrap;overflow-x:auto;flex:none}
  .se-scroll{flex:1;overflow:auto;position:relative}
  .se-line{display:flex;height:27px;border-bottom:1px solid #1e293b;min-width:max-content}
  .se-name{width:${LEFT}px;flex:none;position:sticky;left:0;z-index:4;background:#111c33;border-right:1px solid #334155;display:flex;align-items:center;gap:5px;padding:0 6px;cursor:pointer;overflow:hidden}
  .se-name span.n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .se-name i{font-style:normal;opacity:.55;padding:0 2px}
  .se-line.sel .se-name{background:#1d4ed8}
  .se-lane{position:relative;flex:none;cursor:crosshair}
  .se-line.sel .se-lane{background:rgba(29,78,216,.16)}
  .se-ruler{position:sticky;top:0;z-index:6;height:24px;background:#111c33}
  .se-ruler .se-name{cursor:default;z-index:7}
  .se-ruler .se-lane{cursor:ew-resize}
  .se-tick{position:absolute;top:0;bottom:0;border-left:1px solid #475569;padding-left:3px;color:#94a3b8;font:10px 'JetBrains Mono',monospace;pointer-events:none}
  .se-key{position:absolute;top:7px;width:13px;height:13px;margin-left:-6.5px;transform:rotate(45deg);background:#e2e8f0;border:2px solid #0f172a;border-radius:2px;cursor:grab;z-index:2}
  .se-key.ev{transform:none;border-radius:7px}
  .se-key.on{background:#fde047;border-color:#fff;box-shadow:0 0 8px #fde047;z-index:3}
  .se-key.cond{border-color:#f472b6}
  .se-span{position:absolute;top:4px;height:19px;border-radius:4px;background:#334155;overflow:hidden;white-space:nowrap;font-size:10px;padding:3px 6px 0 9px;color:#e2e8f0;pointer-events:none}
  .se-link{position:absolute;top:13px;height:0;border-top:2px solid #64748b;pointer-events:none}
  .se-head{position:absolute;top:0;bottom:0;width:0;border-left:2px solid #ef4444;z-index:3;pointer-events:none}
  .se-end{position:absolute;top:0;bottom:0;right:0;background:rgba(2,6,23,.55);pointer-events:none}
  .se-view{position:absolute;left:0;top:${TOP}px;right:${RIGHT}px;cursor:grab;outline:none}
  .se-vbar{position:absolute;left:8px;top:8px;display:flex;gap:5px;align-items:center;flex-wrap:wrap;right:8px;pointer-events:none}
  .se-vbar>*{pointer-events:auto}
  .se-hint{position:absolute;left:8px;bottom:6px;right:8px;text-shadow:0 1px 3px #000;pointer-events:none;font-size:11px}
  .se-pip{position:absolute;border:2px solid #f8fafc;border-radius:4px;pointer-events:none;box-shadow:0 4px 18px #000a}
  .se-menu{position:fixed;z-index:99999;background:#111c33;border:1px solid #475569;border-radius:8px;padding:5px;max-height:70vh;overflow:auto;box-shadow:0 10px 30px #000c;display:flex;flex-direction:column;gap:2px;min-width:230px}
  .se-menu button{text-align:left}
  .se-menu .se-h{margin:6px 4px 2px}
  #scene-editor .se-hide{display:none}
  `;

  // ---------------------------------------------------------------- open / close
  async function open(id) {
    if (E || !window.THREE) return;
    await Store.load(); if (window.TalkStore) await TalkStore.ready();
    const state = StateStore.state, fromMenu = state.screen === 'menu';
    if (fromMenu) UIEngine.setScreenMode('edit');
    const p = W().players[0]; if (!p) { UIEngine.showToast?.('Load a level first'); return; }
    E = { fromMenu, t: 0, sel: { track: null, keys: new Set() }, view: 'free', tool: null, playing: false, auto: true, pps: 60, snap: 0.1, undo: [], redo: [], clip: [], pending: null, keys: new Set(), height: Math.round(Math.max(230, window.innerHeight * 0.36)), gizmoDirty: true, gizmos: new THREE.Group(), free: null, settings: false, lastId: id };
    document.body.classList.add('scene-editing');
    if (document.pointerLockElement) document.exitPointerLock();
    W().updateEditFloorGrid?.(false, state.mapBounds); if (W().hoverBox) W().hoverBox.visible = false; if (W().hoverFaceHighlight) W().hoverFaceHighlight.visible = false;
    for (const pl of W().players) if (pl) pl.uiOpen = true;
    W().camera.updateMatrixWorld();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(W().camera.quaternion);
    E.free = { pos: [p.pos.x, p.pos.y + 7, p.pos.z + 12], yaw: 180, pitch: -26, fov: 55 };
    if (!fromMenu) E.free = { pos: W().camera.position.toArray(), yaw: Math.atan2(f.x, f.z) / DEG, pitch: Math.asin(f.y) / DEG, fov: W().camera.fov };
    if (W().camera.position.distanceTo(p.pos) > 40) E.free = { pos: [p.pos.x, p.pos.y + 7, p.pos.z + 12], yaw: 180, pitch: -26, fov: 55 };
    E.overlay = O.create(); E.overlay.canvas.style.zIndex = 99969;   // under the editor, so bars never cover its buttons
    build();
    const first = (id && Store.get(id)) || Store.list()[0];
    await loadScene(first ? first.id : newSceneData().id);
  }

  async function close() {
    if (!E) return;
    await flushSave();
    E.stage && E.stage.dispose(false); E.gizmos.parent && E.gizmos.parent.remove(E.gizmos); disposeGizmos();
    E.overlay.remove(); E.root.remove(); E.menu && E.menu.remove(); E.style.remove();
    window.removeEventListener('keydown', onKeyDown, true); window.removeEventListener('keyup', onKeyUp, true); window.removeEventListener('resize', onResize);
    A.stopAll(0.1);
    document.body.classList.remove('scene-editing');
    for (const p of W().players) if (p) { p.uiOpen = false; p.uiSuppressUntil = performance.now() + 350; if (p.rig && p.rig.root) p.rig.root.visible = true; }
    W().renderer.setScissorTest(false); W().renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    const back = E.fromMenu; E = null;
    if (back) UIEngine.setScreenMode('menu');
  }

  function newSceneData() {
    let n = 1, id = 'new_scene'; while (Store.get(id)) id = 'new_scene_' + (++n);
    const p = W().players[0], at = [r2(p.pos.x), r2(p.pos.y), r2(p.pos.z)], cam = M.uid('tr'), who = M.uid('tr');
    const f = E.free;
    return Store.put({ id, name: 'New scene' + (n > 1 ? ' ' + n : ''), duration: 12, origin: at, tracks: [
      { id: M.uid('tr'), type: 'shots', name: 'Shots', keys: [{ t: 0, camera: cam }] },
      { id: cam, type: 'camera', name: 'Camera 1', keys: [{ t: 0, pos: f.pos.map(r2), yaw: r2(f.yaw), pitch: r2(f.pitch), fov: r2(f.fov) }] },
      { id: who, type: 'actor', name: 'Hero', settings: { model: 'player' }, keys: [{ t: 0, pos: at, yaw: r2((p.yaw || 0) / DEG) }] }
    ] });
  }

  async function loadScene(id) {
    await flushSave();
    const s = Store.get(id); if (!s) return;
    E.scene = M.clone(s); E.undo = []; E.redo = []; E.t = 0; E.sel = { track: null, keys: new Set() }; E.settings = false; E.tool = null; E.pending = null;
    E.stage && E.stage.dispose(false);
    E.stage = new D.Stage(E.scene, { player: W().players[0] });
    await E.stage.prepare();
    E.dirty = false; refresh();
  }

  // ---------------------------------------------------------------- changing the scene
  let saveTimer = 0;
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 1200); }
  async function flushSave() {
    clearTimeout(saveTimer); saveTimer = 0; if (!E || !E.dirty || !E.scene) return;
    E.dirty = false; Store.put(E.scene); const r = await Store.save();
    status(r === 'file' ? 'Saved to data/cutscenes.json' : r === 'local' ? 'Saved in this browser' : 'COULD NOT SAVE - use Export now');
  }
  function status(msg) { if (E && E.root) E.root.querySelector('[data-status]').textContent = msg; }
  function pushUndo(before) { E.undo.push(before); if (E.undo.length > 200) E.undo.shift(); E.redo.length = 0; }
  // run fn() which changes E.scene.  merge: consecutive edits with the same tag are one undo step.
  function edit(fn, merge) {
    const before = JSON.stringify(E.scene); fn();
    for (const tr of E.scene.tracks) M.sortKeys(tr);
    if (JSON.stringify(E.scene) === before) return;
    if (!merge || merge !== E.mergeTag || performance.now() - E.mergeAt > 700) pushUndo(before);
    E.mergeTag = merge; E.mergeAt = performance.now();
    changed();
  }
  function changed(light) {
    E.dirty = true; scheduleSave(); E.stage.reset(E.scene); E.gizmoDirty = true;
    const needs = E.scene.level || E.scene.tracks.some(tr => tr.type === 'world' && tr.keys.some(k => k.action === 'level' && k.level));
    if (needs) E.stage.prepare().then(() => { if (E) E.gizmoDirty = true; });
    if (!light) refresh();
  }
  function history(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(E.scene)); E.scene = M.normalize(JSON.parse(from.pop()));
    E.sel.keys = new Set([...E.sel.keys].filter(k => findKey(k))); if (E.sel.track && !track(E.sel.track)) E.sel.track = null;
    E.mergeTag = null; changed();
  }
  const track = (id) => E.scene.tracks.find(t => t.id === id) || null;
  function findKey(id) { for (const tr of E.scene.tracks) { const k = tr.keys.find(x => x.id === id); if (k) return { tr, k }; } return null; }
  const selKey = () => (E.sel.keys.size === 1 ? findKey([...E.sel.keys][0]) : null);
  const firstOf = (type) => E.scene.tracks.find(t => t.type === type) || null;
  const actors = () => E.scene.tracks.filter(t => t.type === 'actor');
  const cameras = () => E.scene.tracks.filter(t => t.type === 'camera');
  const color = (tr) => COLORS[Math.max(0, E.scene.tracks.filter(t => t.type === tr.type).findIndex(t => t.id === tr.id)) % COLORS.length];
  function ensureTrack(type, name) {
    let tr = M.TYPES[type].single || !['camera', 'actor', 'text'].includes(type) ? firstOf(type) : null;
    if (E.sel.track && track(E.sel.track) && track(E.sel.track).type === type) tr = track(E.sel.track);
    if (!tr) { tr = M.normalizeTrack({ type, name: name || M.TYPES[type].label.replace(/ \(.*\)/, '') }); if (type === 'shots') E.scene.tracks.unshift(tr); else E.scene.tracks.push(tr); }
    return tr;
  }
  function select(trackId, keyId, add) {
    E.settings = false; E.sel.track = trackId;
    if (!add) E.sel.keys = new Set();
    if (keyId) { if (add && E.sel.keys.has(keyId)) E.sel.keys.delete(keyId); else E.sel.keys.add(keyId); }
    const tr = trackId && track(trackId);
    if (tr && tr.type === 'camera') E.view = 'camera';
    E.gizmoDirty = true; refresh();
  }
  function setTime(t, snap) {
    const s = E.snap; t = Math.max(0, Math.min(E.scene.duration, snap ? Math.round(t / s) * s : t));
    if (t !== E.t) E.pending = null;
    E.t = M.round(t); E.gizmoDirty = E.gizmoDirty || false; updateHead();
  }
  function grow(t) { if (t > E.scene.duration) E.scene.duration = Math.ceil(t + 0.5); }

  // ---------------------------------------------------------------- places in the world
  function viewRect() {
    const v = E.view_el.getBoundingClientRect(); let r = { x: v.left, y: v.top, w: v.width, h: v.height };
    if (E.view === 'camera') { const a = window.innerWidth / window.innerHeight; let w = r.w, h = w / a; if (h > r.h) { h = r.h; w = h * a; } r = { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }; }
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.max(2, Math.round(r.w)), h: Math.max(2, Math.round(r.h)) };
  }
  const ray = new THREE.Raycaster();
  function rayFrom(cx, cy) {
    const r = E.rect; ray.setFromCamera({ x: ((cx - r.x) / r.w) * 2 - 1, y: -((cy - r.y) / r.h) * 2 + 1 }, E.view === 'camera' ? E.stage.cam : E.freeCam); return ray;
  }
  // block surface under the mouse: { point:[x,y,z], cell, next } in world coordinates
  function hitWorld(cx, cy) {
    rayFrom(cx, cy);
    const ctx = E.stage.levelAt(E.t);
    const hits = E.stage.inContext(ctx, () => { const list = W().getRayCastTargets().filter(Boolean); ctx.group.updateMatrixWorld(true); return ray.intersectObjects(list, true); });
    const h = hits.find(x => x.face && x.object.visible);
    if (h) {
      const n = h.face.normal.clone(); if (h.instanceId === undefined) n.transformDirection(h.object.matrixWorld);
      const p = h.point, cell = [Math.round(p.x - n.x * 0.5), Math.round(p.y - n.y * 0.5), Math.round(p.z - n.z * 0.5)], next = [Math.round(p.x + n.x * 0.5), Math.round(p.y + n.y * 0.5), Math.round(p.z + n.z * 0.5)];
      // characters stand half a block above the drawn surface (the game's own convention), so points do too
      return { point: [r2(p.x), r2(n.y > 0.5 ? p.y + 0.5 : cell[1]), r2(p.z)], cell, next };
    }
    const y = E.stage.startPos[1], o = ray.ray.origin, d = ray.ray.direction, k = (y - o.y) / d.y;
    if (!(k > 0)) return null;
    const p = [r2(o.x + d.x * k), r2(y), r2(o.z + d.z * k)];
    return { point: p, cell: [Math.round(p[0]), Math.round(y - 1), Math.round(p[2])], next: [Math.round(p[0]), Math.round(y), Math.round(p[2])] };
  }
  function lookingAt() { const r = E.rect || viewRect(); const h = hitWorld(r.x + r.w / 2, r.y + r.h * 0.55); return h ? h.point : E.stage.startPos.slice(); }
  const local = (p) => E.stage.fromWorld(p);
  const localCell = (c) => { const o = E.stage.off.map(Math.round); return [c[0] - o[0], c[1] - o[1], c[2] - o[2]]; };
  function useTool(name, hint, fn, keep) { E.tool = { name, hint, fn, keep }; if (E.view === 'camera') E.view = 'free'; E.gizmoDirty = true; refresh(); }

  // ---------------------------------------------------------------- cameras
  const viewCamera = () => { const tr = E.sel.track && track(E.sel.track); if (tr && tr.type === 'camera') return tr; return null; };
  function camEffective(tr, t) { return M.sample(tr.keys, t, Object.assign({ mode: 'free', fov: 55 }, tr.settings)); }
  // write the camera fields a mode uses, at the current time
  function writeCamera(tr, values, merge) {
    if (!E.auto) { E.pending = Object.assign(E.pending && E.pending.track === tr.id ? E.pending.values : {}, values); E.pending = { track: tr.id, values: E.pending }; applyPending(); return; }
    edit(() => { const t = track(tr.id), k = M.keyAt(t, E.t); Object.assign(k, values); E.sel = { track: tr.id, keys: new Set([k.id]) }; }, merge);
  }
  function applyPending() {
    if (!E.pending) return;
    const s = M.clone(E.scene), tr = s.tracks.find(t => t.id === E.pending.track); if (!tr) return;
    Object.assign(M.keyAt(tr, E.t), E.pending.values); E.stage.reset(s); refresh();
  }
  // mouse / keys while looking through a camera: move it in the way that fits its mode
  function flyCamera(tr, d, merge) {
    const t = E.t, shown = E.pending && E.pending.track === tr.id ? Object.assign({}, camEffective(tr, t), E.pending.values) : camEffective(tr, t);
    const pose = E.stage.cameraPose(E.stage.tracks.find(x => x.id === tr.id) || tr, t);
    const v = {};
    if (shown.mode === 'orbit') {
      if (d.lookX) v.angle = r2((shown.angle || 0) - d.lookX * 0.35);
      if (d.lookY) v.height = r2((shown.height == null ? 2 : shown.height) + d.lookY * 0.03);
      if (d.dolly) v.radius = r2(Math.max(0.8, (shown.radius == null ? 5 : shown.radius) - d.dolly));
      if (d.up) v.height = r2((shown.height == null ? 2 : shown.height) + d.up);
    } else if (shown.mode === 'follow') {
      const o = (shown.offset || [0, 2.5, -4.5]).slice();
      if (d.lookX) { const a = -d.lookX * 0.35 * DEG, x = o[0], z = o[2]; o[0] = x * Math.cos(a) + z * Math.sin(a); o[2] = -x * Math.sin(a) + z * Math.cos(a); }
      o[1] += (d.lookY || 0) * 0.03 + (d.up || 0); o[0] += d.right || 0;
      if (d.dolly) { const l = Math.hypot(o[0], o[2]) || 1, n = Math.max(0.6, l - d.dolly); o[0] *= n / l; o[2] *= n / l; }
      v.offset = o.map(r2);
    } else if (shown.mode === 'head') {
      v.yaw = r2((shown.yaw || 0) - (d.lookX || 0) * 0.3); v.pitch = r2(Math.max(-80, Math.min(80, (shown.pitch || 0) - (d.lookY || 0) * 0.3)));
    } else if (shown.mode === 'path') {
      v.u = r2(Math.max(0, Math.min(1, (shown.u || 0) + (d.dolly || 0) * 0.04 + (d.lookX || 0) * 0.002)));
    } else {
      let yaw = pose.yaw - (d.lookX || 0) * 0.25, pitch = Math.max(-89, Math.min(89, pose.pitch - (d.lookY || 0) * 0.25)), pos = pose.pos.slice();
      move(pos, yaw, pitch, d);
      v.pos = local(pos); v.yaw = r2(yaw); v.pitch = r2(pitch);
      if (shown.aim && shown.aim !== 'own' && d.lookX) v.aim = 'own';
    }
    if (Object.keys(v).length) writeCamera(tr, v, merge);
  }
  function move(pos, yaw, pitch, d) {
    const y = yaw * DEG, p = pitch * DEG, f = [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)], rt = [-Math.cos(y), 0, Math.sin(y)];
    for (let i = 0; i < 3; i++) pos[i] += f[i] * (d.dolly || 0) + rt[i] * (d.right || 0);
    pos[1] += d.up || 0;
  }

  // ---------------------------------------------------------------- adding things
  function addCamera(mode) {
    edit(() => {
      const n = cameras().length + 1, f = E.view === 'camera' ? E.stage.poseAt(E.t) : E.free, who = actors()[0];
      const tr = M.normalizeTrack({ type: 'camera', name: (mode === 'orbit' ? 'Orbit ' : mode === 'follow' ? 'Follow ' : mode === 'head' ? 'Head cam ' : mode === 'path' ? 'Path cam ' : 'Camera ') + n });
      if (mode === 'orbit' && who) { tr.settings = { mode, target: who.id }; tr.keys = [{ id: M.uid('k'), t: E.t, tween: 'linear', angle: 0, radius: 5, height: 1.8, fov: 55 }, { id: M.uid('k'), t: M.round(E.t + 6), angle: 360 }]; grow(E.t + 6); }
      else if (mode === 'follow' && who) { tr.settings = { mode, target: who.id }; tr.keys = [{ id: M.uid('k'), t: E.t, offset: [0, 2.5, -4.5], fov: 55 }]; }
      else if (mode === 'head' && who) { tr.settings = { mode, target: who.id }; tr.keys = [{ id: M.uid('k'), t: E.t, yaw: 0, pitch: 0, fov: 70 }]; }
      else if (mode === 'path') {
        const a = f.pos.map(r2), h = lookingAt(); tr.settings = { mode, path: [local(a), local([(a[0] + h[0]) / 2, a[1], (a[2] + h[2]) / 2])], target: who ? who.id : undefined };
        tr.keys = [{ id: M.uid('k'), t: E.t, u: 0, fov: 55 }, { id: M.uid('k'), t: M.round(E.t + 5), u: 1 }]; grow(E.t + 5);
      } else tr.keys = [{ id: M.uid('k'), t: E.t, pos: local(f.pos), yaw: r2(f.yaw), pitch: r2(f.pitch), fov: r2(f.fov) }];
      E.scene.tracks.splice(E.scene.tracks.filter(t => t.type === 'camera' || t.type === 'shots').length, 0, tr);
      const shots = ensureTrack('shots'); M.keyAt(shots, E.t).camera = tr.id;
      E.sel = { track: tr.id, keys: new Set([tr.keys[0].id]) }; E.view = 'camera'; E.settings = false;
    });
  }
  function addActor(model) {
    const pos = lookingAt();
    edit(() => {
      const label = (D.characterChoices().find(c => c.ref === model) || {}).label || model;
      const tr = M.normalizeTrack({ type: 'actor', name: model === 'player' ? 'Hero' : String(label).replace(/ \(.*\)/, ''), settings: { model } });
      const k = { id: M.uid('k'), t: 0, pos: local(pos), yaw: r2(((E.free.yaw + 180) % 360)) }; tr.keys.push(k);
      if (E.t > 0.01) { k.visible = false; tr.keys.push({ id: M.uid('k'), t: E.t, visible: true, tween: 'ease', pos: local(pos) }); k.tween = 'hold'; }
      E.scene.tracks.push(tr); E.sel = { track: tr.id, keys: new Set() };
    });
    E.view = 'free'; refresh();
  }
  // add a key on an event (or text / env) track at the playhead and select it
  function addKey(type, props, name, newTrack) {
    edit(() => {
      const tr = newTrack ? M.normalizeTrack({ type, name }) : ensureTrack(type, name); if (newTrack) E.scene.tracks.push(tr);
      let k = M.TYPES[type].props || M.TYPES[type].single ? M.keyAt(tr, E.t) : null;
      if (!k) { k = { id: M.uid('k'), t: M.round(E.t) }; tr.keys.push(k); }
      Object.assign(k, props); E.sel = { track: tr.id, keys: new Set([k.id]) }; E.settings = false;
      grow(E.t + (props.dur || 0.5));
    });
  }
  function addTitle() {
    edit(() => {
      const t = E.t, tr = M.normalizeTrack({ type: 'text', name: 'Title', settings: { text: 'Your title', font: 'Georgia' } });
      tr.keys = [{ id: M.uid('k'), t, x: 50, y: 45, size: 14, color: '#ffffff', alpha: 0 }, { id: M.uid('k'), t: M.round(t + 0.8), alpha: 1 }, { id: M.uid('k'), t: M.round(t + 2.8), alpha: 1 }, { id: M.uid('k'), t: M.round(t + 3.6), alpha: 0 }];
      E.scene.tracks.push(tr); grow(t + 3.6); E.sel = { track: tr.id, keys: new Set() }; E.settings = false;
    });
    E.view = 'camera'; setTime(E.t + 1); refresh();
  }
  const dialogDefaults = () => { const a = E.sel.track && track(E.sel.track); const who = a && a.type === 'actor' ? a : actors()[0]; return { speaker: who ? who.id : '', text: 'Hello.', advance: 'press', hold: true }; };
  function worldPick(action) {
    const label = { open: 'the door to OPEN', close: 'the door to CLOSE', break: 'the block to BREAK', explode: 'the block to EXPLODE', place: 'where to PLACE a block' }[action];
    useTool('world', 'Click ' + label + ' (at ' + fmt(E.t) + 's). Esc cancels.', (hit) => addKey('world', { action, pos: localCell(action === 'place' ? hit.next : hit.cell), tile: action === 'place' ? 'stone' : undefined }, 'World'));
  }
  function spellPick() {
    const s = (window.SpellEngine && SpellEngine.list()[0]) || {};
    useTool('spell', 'Click where the spell should hit. Esc cancels.', (hit) => addKey('spell', { spell: s.id, pos: local(hit.point) }, 'Spells'));
  }
  function addMenu(at) {
    menu(at, [
      { h: 'People and cameras' },
      { l: '🧍 Character…', f: () => menu(at, [{ h: 'Who?' }].concat(D.characterChoices().map(c => ({ l: c.label, f: () => addActor(c.ref) })))) },
      { l: '🎥 Camera (from my current view)', f: () => addCamera('free') },
      { l: '🎥 Camera that orbits a character', f: () => addCamera('orbit') },
      { l: '🎥 Camera that follows a character', f: () => addCamera('follow') },
      { l: '🎥 Camera in a character\'s head', f: () => addCamera('head') },
      { l: '🎥 Camera on a path', f: () => addCamera('path') },
      { l: '🎞 Switch camera here (shot)', f: () => { if (!cameras().length) return addCamera('free'); addKey('shots', { camera: (viewCamera() || cameras()[0]).id }, 'Shots'); } },
      { h: 'Story' },
      { l: '💬 Dialogue line', f: () => addKey('talk', dialogDefaults(), 'Dialogue') },
      { l: '🔤 Title / text (fades in and out)', f: addTitle },
      { h: 'Screen and mood' },
      { l: '🌓 Fade in from black', f: () => addKey('transition', { type: 'fade', mode: 'in', dur: 1.5, color: '#000000' }, 'Screen effect') },
      { l: '🌓 Fade out to black', f: () => addKey('transition', { type: 'fade', mode: 'out', dur: 1.5, color: '#000000' }, 'Screen effect') },
      { l: '🌓 Change shot with a transition', f: () => addKey('transition', { type: 'cubes', mode: 'cross', dur: 1 }, 'Screen effect') },
      { l: '💡 Lighting / sky', f: () => { const b = window.LevelProps ? LevelProps.get() : {}; addKey('env', { light: b.light === undefined ? 1 : b.light, skyColor: b.skyColor || '#7dd3fc', fogDensity: b.fogDensity === undefined ? 0.01 : b.fogDensity }, 'Lighting'); } },
      { l: '🔊 Sound effect', f: () => addKey('sound', { sound: 'chime', vol: 1 }, 'Sounds') },
      { l: '🎵 Background music…', f: () => musicMenu(at) },
      { l: '🎼 Compose new music for this moment', f: () => composeForScene(null) },
      { h: 'World' },
      { l: '🚪 Open a door (click it)', f: () => worldPick('open') },
      { l: '🚪 Close a door (click it)', f: () => worldPick('close') },
      { l: '⛏ Break blocks (click)', f: () => worldPick('break') },
      { l: '💥 Explode blocks (click)', f: () => worldPick('explode') },
      { l: '🧱 Place blocks (click)', f: () => worldPick('place') },
      { l: '✨ Cast a spell (click a spot)', f: spellPick },
      { l: '🗺 Load another level', f: () => addKey('world', { action: 'level', level: Object.keys(GameConfig.LEVEL_DATA || {})[0] || '' }, 'World') },
      { h: 'Rules' },
      { l: '🎮 Give / take player control', f: () => addKey('control', { control: 'move' }, 'Player control') },
      { l: '⌨ Script / query', f: () => addKey('code', { code: '' }, 'Scripts') }
    ]);
  }
  // ---- music made in the composer (js/music/editor.js)
  // music already starting at the red line is changed rather than doubled up
  function addMusicKey(ref) {
    for (const tr of E.scene.tracks) if (tr.type === 'music') {
      const k = tr.keys.find(x => Math.abs(x.t - E.t) <= 0.049);
      if (k) { edit(() => { const x = findKey(k.id).k; x.music = ref; delete x.query; }); E.sel = { track: tr.id, keys: new Set([k.id]) }; E.settings = false; return refresh(); }   // same music again: nothing changes, but still show it
    }
    addKey('music', { music: ref, vol: 0.8, fade: 1.5, loop: true }, 'Music');
  }
  function musicMenu(at) {
    const songs = window.MusicStore ? MusicStore.list() : [];
    menu(at, [{ h: 'Your music' }]
      .concat(songs.map(s => ({ l: '🎼 ' + s.name + (s.desc ? ' - ' + s.desc.slice(0, 40) : ''), f: () => addMusicKey('song:' + s.name) })))
      .concat([{ l: '＋ None of these: compose new music…', f: () => composeForScene(null) }, { h: 'Built-in loops' }])
      .concat(Object.entries(A.MUSIC).map(([n, v]) => ({ l: '🎵 ' + v.label, f: () => addMusicKey(n) }))));
  }
  // open the composer over the scene editor; "Use in scene" comes back with the song on the key (a new key at the red line when keyId is null)
  function composeForScene(keyId, name) {
    if (!window.MusicEditor) return;
    A.stopAll(0); E.playing = false; E.keys.clear();
    MusicEditor.open({
      name, isNew: !name || !MusicStore.find(name), newName: name || (E.scene.name + ' music'), newDesc: 'Music for the scene "' + E.scene.name + '"',
      returnLabel: 'Use in scene',
      onUse: (song) => {
        if (!E) return;
        if (keyId && findKey(keyId)) edit(() => { const k = findKey(keyId).k; k.music = 'song:' + song; delete k.query; });
        else addMusicKey('song:' + song);
        status('Music "' + song + '" is in the scene');
      },
      onClose: () => { if (E) refresh(); }
    });
  }
  function menu(at, items) {
    E.menu && E.menu.remove();
    const m = E.menu = document.createElement('div'); m.className = 'se-menu';
    for (const it of items) {
      if (it.h) { const h = document.createElement('div'); h.className = 'se-h'; h.textContent = it.h; m.appendChild(h); continue; }
      const b = document.createElement('button'); b.type = 'button'; b.textContent = it.l; b.onclick = () => { m.remove(); E.menu = null; it.f(); }; m.appendChild(b);
    }
    E.root.appendChild(m); const r = at.getBoundingClientRect();
    m.style.left = Math.min(r.left, window.innerWidth - m.offsetWidth - 8) + 'px';
    m.style.top = Math.max(8, r.bottom + m.offsetHeight < window.innerHeight ? r.bottom + 2 : r.top - m.offsetHeight - 2) + 'px';
  }

  // ---------------------------------------------------------------- key actions
  function deleteSelection() {
    if (E.sel.keys.size) edit(() => { for (const tr of E.scene.tracks) tr.keys = tr.keys.filter(k => !E.sel.keys.has(k.id)); E.sel.keys = new Set(); });
    else if (E.sel.track) deleteTrack(E.sel.track);
  }
  function deleteTrack(id) {
    const tr = track(id); if (!tr) return;
    edit(() => {
      E.scene.tracks = E.scene.tracks.filter(t => t.id !== id);
      if (tr.type === 'camera') for (const t of E.scene.tracks) if (t.type === 'shots') t.keys = t.keys.filter(k => k.camera !== id);
      E.sel = { track: null, keys: new Set() };
    });
    status('Deleted "' + tr.name + '" - Ctrl+Z brings it back');
  }
  function copyKeys() { E.clip = [...E.sel.keys].map(findKey).filter(Boolean).map(({ tr, k }) => ({ track: tr.id, k: M.clone(k) })); status(E.clip.length + ' key(s) copied'); }
  function pasteKeys() {
    if (!E.clip.length) return;
    const t0 = Math.min(...E.clip.map(c => c.k.t)), target = E.sel.track && track(E.sel.track);
    edit(() => {
      const ids = new Set();
      for (const c of E.clip) {
        const src = track(c.track), tr = target && src && target.type === src.type ? target : src; if (!tr) continue;
        const k = Object.assign(M.clone(c.k), { id: M.uid('k'), t: M.round(E.t + c.k.t - t0) });
        if (M.TYPES[tr.type].props) tr.keys = tr.keys.filter(x => Math.abs(x.t - k.t) > 0.049);
        tr.keys.push(k); ids.add(k.id); grow(k.t);
      }
      E.sel.keys = ids;
    });
  }
  // a key holding everything the track shows right now, so it can be changed from here
  function insertKey(tr, t) {
    edit(() => {
      const target = track(tr.id), had = target.keys.length;
      const k = M.keyAt(target, t);
      if (M.TYPES[tr.type].props && had) {
        const v = M.sample(target.keys.filter(x => x !== k), t, {}); for (const p in v) if (k[p] === undefined) k[p] = M.clone(v[p]);
      } else if (!had || !M.TYPES[tr.type].props) {
        if (tr.type === 'camera') Object.assign(k, { pos: local(E.free.pos), yaw: r2(E.free.yaw), pitch: r2(E.free.pitch), fov: r2(E.free.fov) });
        if (tr.type === 'talk') Object.assign(k, dialogDefaults());
        if (tr.type === 'shots') k.camera = (cameras()[0] || {}).id;
        if (tr.type === 'transition') Object.assign(k, { type: 'fade', mode: 'cross', dur: 1 });
        if (tr.type === 'sound') Object.assign(k, { sound: 'chime' });
        if (tr.type === 'music') Object.assign(k, { music: 'calm', fade: 1 });
        if (tr.type === 'control') k.control = 'move';
        if (tr.type === 'world') Object.assign(k, { action: 'open', pos: localCell(hitCellAhead()) });
        if (tr.type === 'spell') Object.assign(k, { spell: ((window.SpellEngine && SpellEngine.list()[0]) || {}).id, pos: local(lookingAt()) });
      }
      E.sel = { track: tr.id, keys: new Set([k.id]) }; E.settings = false;
    });
    setTime(t); refresh();
  }
  const hitCellAhead = () => lookingAt().map(Math.round);
  function walkTool(tr) {
    useTool('walk', 'Click where ' + tr.name + ' should walk next. Keep clicking to add more points. Esc / Done to finish.', (hit) => {
      edit(() => {
        const t = track(tr.id), from = E.stage.fromWorld(E.stage.rawPos(E.stage.actorTrack(tr.id) || t, E.t)), to = local(hit.point);
        const k = M.keyAt(t, E.t); if (!k.pos) k.pos = from; k.tween = 'linear';
        const dur = Math.max(0.3, Math.round(Math.hypot(to[0] - k.pos[0], to[2] - k.pos[2]) / 3.2 * 10) / 10), end = M.round(E.t + dur);
        t.keys = t.keys.filter(x => !(x.pos && x.t > E.t + 0.001 && x.t < end));
        const e = M.keyAt(t, end); e.pos = to; e.tween = 'linear'; grow(end);
        E.t = end; E.sel = { track: t.id, keys: new Set([e.id]) };
      });
      updateHead();
    }, true);
  }

  // ---------------------------------------------------------------- user interface
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function btn(label, fn, title, cls) { const b = el('button', cls, label); b.type = 'button'; if (title) b.title = title; b.onclick = () => { b.blur(); fn(b); }; return b; }
  function build() {
    E.style = document.createElement('style'); E.style.textContent = CSS; document.head.appendChild(E.style);
    const root = E.root = el('div'); root.id = 'scene-editor';
    const view = E.view_el = el('div', 'se-view'); const vbar = E.vbar = el('div', 'se-vbar'), hint = E.hint = el('div', 'se-hint'), pip = E.pip = el('div', 'se-pip'); view.append(vbar, hint, pip);
    E.top = el('div', 'se-bar'); E.side = el('div', 'se-side');
    const tl = E.tl = el('div', 'se-tl'); const grip = el('div', 'se-grip'); E.tools = el('div', 'se-tools'); E.scroll = el('div', 'se-scroll'); tl.append(grip, E.tools, E.scroll);
    root.append(view, E.top, E.side, tl); document.body.appendChild(root);
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel', 'contextmenu', 'pointerdown', 'pointerup']) root.addEventListener(type, (e) => e.stopPropagation());
    root.addEventListener('pointerdown', (e) => { if (E.menu && !E.menu.contains(e.target)) { E.menu.remove(); E.menu = null; } A.music(''); }, true);
    window.addEventListener('keydown', onKeyDown, true); window.addEventListener('keyup', onKeyUp, true); window.addEventListener('resize', onResize);
    viewportEvents(view);
    grip.addEventListener('pointerdown', (e) => drag(e, (ev) => { E.height = Math.max(130, Math.min(window.innerHeight - 200, window.innerHeight - ev.clientY)); layout(); }));
    layout();
  }
  function onResize() { if (E) { layout(); E.stage && E.stage.snaps.clear(); } }
  function layout() { E.tl.style.height = E.height + 'px'; E.side.style.bottom = E.height + 'px'; E.view_el.style.bottom = E.height + 'px'; }
  function drag(e, onMove, onUp) {
    e.preventDefault();
    const mv = (ev) => onMove(ev), up = (ev) => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); onUp && onUp(ev); };
    window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
  }
  function refresh() {
    if (!E || !E.scene) return;
    drawTop(); drawViewBar(); drawTimeline();
    // don't rebuild the inspector under the cursor while someone is typing in it
    const a = document.activeElement; if (!(a && E.side.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'range' && a.type !== 'color')) drawInspector();
  }

  function drawTop() {
    const bar = E.top; bar.textContent = '';
    bar.append(el('b', '', '🎬 Scene'));
    const sel = el('select'); for (const s of Store.list()) { const o = el('option', '', s.name); o.value = s.id; sel.appendChild(o); } sel.value = E.scene.id; sel.onchange = () => { sel.blur(); loadScene(sel.value); }; bar.append(sel);
    bar.append(btn('＋ New', async () => { await flushSave(); const s = newSceneData(); await loadScene(s.id); E.dirty = true; scheduleSave(); }),
      btn('⧉ Copy', async () => { await flushSave(); const c = M.clone(E.scene); let i = 2; while (Store.get(E.scene.id + '_' + i)) i++; c.id = E.scene.id + '_' + i; c.name += ' (copy)'; Store.put(c); await loadScene(c.id); E.dirty = true; scheduleSave(); }),
      btn(E.armed ? 'Click again to delete' : '🗑', async () => { if (!E.armed) { E.armed = true; drawTop(); setTimeout(() => { if (E && E.armed) { E.armed = false; drawTop(); } }, 2500); return; } E.armed = false; const id = E.scene.id; E.dirty = false; clearTimeout(saveTimer); Store.remove(id); await Store.save(); const n = Store.list()[0]; await loadScene(n ? n.id : newSceneData().id); }, 'Delete this scene', E.armed ? 'warn' : ''),
      btn('⚙ Settings', () => { E.settings = true; E.sel = { track: null, keys: new Set() }; refresh(); }, 'Scene settings', E.settings ? 'on' : ''));
    const u = btn('↶ Undo', () => history(E.undo, E.redo), 'Ctrl+Z'), r = btn('↷', () => history(E.redo, E.undo), 'Ctrl+Y'); u.disabled = !E.undo.length; r.disabled = !E.redo.length;
    bar.append(u, r, btn('💾 Save', () => { E.dirty = true; flushSave(); }, 'Ctrl+S (changes are also saved by themselves)'),
      btn('⬇ Export', () => Store.exportFile([E.scene], E.scene.id), 'This scene as a .json file'), btn('⬇ All', () => Store.exportFile(Store.list(), 'cutscenes')), btn('⬆ Import', importFile),
      btn('▶ Preview', () => preview(0), 'Play the whole scene exactly as the player sees it', 'go'), btn('▶ From here', () => preview(E.t), 'Preview from the red line', 'go'),
      btn('✕ Close', close));
    const st = el('span', 'se-help'); st.dataset.status = '1'; bar.append(st);
  }
  function importFile() {
    const inp = el('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = async () => { const f = inp.files[0]; if (!f) return; const r = Store.importText(await f.text(), 'new'); if (!r.ok) return status(r.error); await Store.save(); await loadScene(r.scenes[0].id); status('Imported ' + r.scenes.length + ' scene(s)'); };
    inp.click();
  }
  function drawViewBar() {
    const v = E.vbar; v.textContent = '';
    v.append(btn('🧭 Free view', () => { E.view = 'free'; if (viewCamera()) E.sel = { track: null, keys: new Set() }; E.gizmoDirty = true; refresh(); }, 'Fly around and see paths, cameras and characters', E.view === 'free' ? 'on' : ''),
      btn('🎥 Camera view', () => { E.view = 'camera'; E.tool = null; refresh(); }, 'What the player will see', E.view === 'camera' ? 'on' : ''));
    const cam = viewCamera();
    if (E.view === 'camera') {
      const shown = cam || (E.stage.activeCamera(E.t).tr);
      v.append(el('span', '', shown ? (cam ? 'Editing ' : 'Live: ') + shown.name : 'No camera yet'));
      if (!cam && shown) v.append(btn('✎ Move this camera', () => select(shown.id)));
    }
    if (cam) {
      v.append(btn(E.auto ? '● Auto-key ON' : '○ Auto-key off', () => { E.auto = !E.auto; E.pending = null; E.stage.reset(E.scene); refresh(); }, 'On: moving the camera writes a keyframe at the red line. Off: press "Set keyframe" when happy.', E.auto ? 'on' : ''));
      if (E.pending) v.append(btn('✔ Set keyframe @ ' + fmt(E.t) + 's', () => { const p = E.pending; E.pending = null; edit(() => { const k = M.keyAt(track(p.track), E.t); Object.assign(k, p.values); E.sel = { track: p.track, keys: new Set([k.id]) }; }); }, 'Overwrite the key at the red line with this view', 'go'));
      v.append(btn('⊕ Use free view', () => { const f = E.free; const eff = camEffective(cam, E.t); if (eff.mode !== 'free') return status('Only free cameras can copy the free view'); writeCamera(cam, { pos: local(f.pos), yaw: r2(f.yaw), pitch: r2(f.pitch), fov: r2(f.fov), aim: 'own' }); }, 'Overwrite with the Free view position'));
    }
    if (E.tool) v.append(btn('✔ Done', () => { E.tool = null; refresh(); }, 'Esc', 'go'));
    E.hint.textContent = E.tool ? '👉 ' + E.tool.hint : E.view === 'camera'
      ? (cam ? 'Drag = look / turn • right-drag = slide • wheel = closer • WASD, Q/E = fly • this changes the keyframe at the red line' : 'This is what plays. Drag a title to move it. Select a camera to change its shot.')
      : 'Drag = look • right-drag = slide • wheel = zoom • WASD, Q/E = fly • click things to select, drag dots to move them (Shift = up/down)';
  }

  // ---- timeline
  function timelineWidth() { return Math.max(E.scroll.clientWidth - LEFT, (E.scene.duration + 3) * E.pps); }
  function keyText(tr, k) {
    if (tr.type === 'shots') return ((track(k.camera) || {}).name || '?') + (k.blend === 'smooth' ? ' (glide)' : '');
    if (tr.type === 'talk') return ((track(k.speaker) || {}).name || '') + ': ' + (k.file || (k.script ? 'talk script' : k.text || ''));
    if (tr.type === 'transition') return (k.type || 'fade') + ' ' + (k.mode || 'in');
    if (tr.type === 'world') return k.action + (k.action === 'level' ? ' ' + k.level : '');
    if (tr.type === 'spell') return k.spell || '';
    if (tr.type === 'sound') return k.sound && k.sound.startsWith('asset:') ? (E.scene.assets[k.sound.slice(6)] || {}).name || 'file' : k.sound || '';
    if (tr.type === 'music') return k.query ? '? ' + k.query : !k.music ? 'stop' : k.music.startsWith('song:') ? k.music.slice(5) : k.music.startsWith('asset:') ? (E.scene.assets[k.music.slice(6)] || {}).name || 'file' : k.music;
    if (tr.type === 'control') return k.control === 'none' ? 'locked' : k.control === 'move' ? 'can walk' : 'full control';
    if (tr.type === 'code') return k.code || '';
    return '';
  }
  function drawTimeline() {
    const tools = E.tools; tools.textContent = '';
    const addB = btn('＋ Add ▾', (b) => addMenu(b), 'Add a character, camera, dialogue, effect…', 'go');
    tools.append(addB,
      btn('⏮', () => { E.playing = false; setTime(0); refresh(); }, 'Home'),
      btn(E.playing ? '⏸' : '⏵ Scrub', () => { E.playing = !E.playing; if (E.playing && E.t >= E.scene.duration) E.t = 0; refresh(); }, 'Space: run the picture here (Preview plays talk and sound too)'),
      btn('⏭', () => { setTime(E.scene.duration); refresh(); }, 'End'));
    E.timeLabel = el('b', 'font-mono-code', ''); E.timeLabel.style.cssText = 'min-width:96px;display:inline-block;text-align:center'; tools.append(E.timeLabel);
    const len = el('input'); len.type = 'number'; len.min = 1; len.step = 1; len.value = E.scene.duration; len.style.width = '62px'; len.onchange = () => { len.blur(); edit(() => { E.scene.duration = Math.max(1, +len.value || 10); }); };
    tools.append(el('span', '', 'Length'), len, el('span', '', 's   Zoom'));
    const z = el('input'); z.type = 'range'; z.min = 15; z.max = 220; z.value = E.pps; z.oninput = () => { E.pps = +z.value; drawRows(); }; tools.append(z);
    const sn = el('select'); for (const [v, l] of [[0.01, 'no snap'], [0.1, 'snap 0.1s'], [0.5, 'snap 0.5s'], [1, 'snap 1s']]) { const o = el('option', '', l); o.value = v; sn.appendChild(o); } sn.value = E.snap; sn.onchange = () => { sn.blur(); E.snap = +sn.value; }; tools.append(sn);
    tools.append(btn('◆ Key here', () => { const tr = E.sel.track && track(E.sel.track); if (!tr) return status('Click a track name first'); insertKey(tr, E.t); }, 'K: add / overwrite a keyframe on the selected track'),
      btn('⧉', copyKeys, 'Copy selected keys (Ctrl+C)'), btn('📋', pasteKeys, 'Paste at the red line (Ctrl+V)'), btn('🗑 Delete', deleteSelection, 'Delete key(s) or track (Del)'),
      btn('⇥ Insert 1s', () => edit(() => M.shiftTime(E.scene, E.t, 1)), 'Push everything after the red line later'),
      btn('⇤ Remove 1s', () => edit(() => M.shiftTime(E.scene, E.t, -1)), 'Cut one second out at the red line'));
    drawRows();
  }
  function drawRows() {
    const sc = E.scroll, keep = [sc.scrollLeft, sc.scrollTop]; sc.textContent = '';
    const w = timelineWidth(), px = (t) => t * E.pps;
    const ruler = el('div', 'se-line se-ruler'), corner = el('div', 'se-name', 'Track'), lane = el('div', 'se-lane'); lane.style.width = w + 'px';
    const step = E.pps >= 120 ? 0.5 : E.pps >= 50 ? 1 : E.pps >= 25 ? 2 : 5;
    for (let t = 0; t <= w / E.pps; t += step) { const k = el('div', 'se-tick', (Math.round(t * 10) / 10) + 's'); k.style.left = px(t) + 'px'; lane.appendChild(k); }
    lane.addEventListener('pointerdown', (e) => scrub(e, lane)); ruler.append(corner, lane); sc.appendChild(ruler);
    for (const tr of E.scene.tracks) {
      const def = M.TYPES[tr.type], row = el('div', 'se-line' + (E.sel.track === tr.id ? ' sel' : '')), name = el('div', 'se-name'), l = el('div', 'se-lane'); l.style.width = w + 'px';
      const n = el('span', 'n', def.icon + ' ' + tr.name); if (['actor', 'camera'].includes(tr.type)) n.style.color = color(tr);
      const mute = el('i', '', tr.muted ? '🚫' : '👁'); mute.title = 'Turn this track off / on'; mute.onclick = (e) => { e.stopPropagation(); edit(() => { track(tr.id).muted = !tr.muted; }); };
      name.append(n); if (tr.if) name.append(el('i', '', '❓')); name.append(mute);
      name.onclick = () => select(tr.id);
      // spans and links
      tr.keys.forEach((k, i) => {
        const next = tr.keys[i + 1];
        if (def.props) { if (next) { const ln = el('div', 'se-link'); ln.style.left = px(k.t) + 'px'; ln.style.width = px(next.t - k.t) + 'px'; if (k.tween === 'hold') ln.style.borderTopStyle = 'dotted'; else if (k.tween === 'linear') ln.style.borderColor = '#38bdf8'; else ln.style.borderColor = '#a78bfa'; l.appendChild(ln); } return; }
        let end = next ? next.t : E.scene.duration;
        if (tr.type === 'transition') end = k.t + (k.dur || 1);
        else if (tr.type === 'talk') end = Math.min(next ? next.t : 1e9, k.t + 1 + String(k.text || '').length / 25);
        else if (['sound', 'spell', 'world', 'code'].includes(tr.type)) end = Math.min(next ? next.t : 1e9, k.t + 1.4);
        const s = el('div', 'se-span', keyText(tr, k)); s.style.left = px(k.t) + 'px'; s.style.width = Math.max(14, px(end - k.t) - 2) + 'px';
        if (tr.type === 'shots') { const c = track(k.camera); if (c) s.style.background = color(c) + '55'; }
        l.appendChild(s);
      });
      for (const k of tr.keys) {
        const d = el('div', 'se-key' + (def.props ? '' : ' ev') + (E.sel.keys.has(k.id) ? ' on' : '') + (k.if ? ' cond' : '')); d.style.left = px(k.t) + 'px'; d.dataset.key = k.id;
        d.title = fmt(k.t) + 's ' + keyText(tr, k) + (k.if ? '\nOnly if: ' + k.if : '');
        d.addEventListener('pointerdown', (e) => dragKeys(e, tr, k));
        l.appendChild(d);
      }
      l.addEventListener('pointerdown', (e) => { if (e.target !== l) return; E.sel = { track: tr.id, keys: new Set() }; E.settings = false; scrub(e, l, true); });
      l.addEventListener('dblclick', (e) => { if (e.target !== l) return; insertKey(tr, M.round(Math.round(((e.clientX - l.getBoundingClientRect().left) / E.pps) / E.snap) * E.snap)); });
      row.append(name, l); sc.appendChild(row);
    }
    if (!E.scene.tracks.length) sc.appendChild(el('div', 'se-help', 'Empty scene. Press ＋ Add.'));
    const head = E.head = el('div', 'se-head'); head.style.height = (24 + E.scene.tracks.length * 27) + 'px'; sc.appendChild(head);
    sc.scrollLeft = keep[0]; sc.scrollTop = keep[1];
    updateHead();
  }
  function updateHead() {
    if (!E.head) return;
    E.head.style.left = (LEFT + E.t * E.pps) + 'px';
    E.head.style.display = LEFT + E.t * E.pps - E.scroll.scrollLeft < LEFT ? 'none' : '';
    if (E.timeLabel) E.timeLabel.textContent = fmt(E.t) + ' / ' + E.scene.duration + 's';
  }
  function scrub(e, lane, isTrack) {
    E.playing = false;
    const at = (ev) => { setTime((ev.clientX - lane.getBoundingClientRect().left) / E.pps, true); };
    const left = lane.getBoundingClientRect().left;
    setTime((e.clientX - left) / E.pps, true);
    drag(e, (ev) => { setTime((ev.clientX - (LEFT + E.scroll.getBoundingClientRect().left - E.scroll.scrollLeft)) / E.pps, true); E.gizmoDirty = true; }, () => { E.gizmoDirty = true; refresh(); });
    if (isTrack) refresh();
    void at;
  }
  function dragKeys(e, tr, k) {
    e.stopPropagation(); E.playing = false;
    if (e.shiftKey || e.ctrlKey || e.metaKey) return select(tr.id, k.id, true);
    if (!E.sel.keys.has(k.id)) { E.sel = { track: tr.id, keys: new Set([k.id]) }; E.settings = false; }
    E.sel.track = tr.id; setTime(k.t); if (tr.type === 'camera') E.view = 'camera'; E.gizmoDirty = true;
    const before = JSON.stringify(E.scene), x0 = e.clientX, moving = [...E.sel.keys].map(findKey).filter(Boolean).map(f => ({ k: f.k, t: f.k.t }));
    const minT = Math.min(...moving.map(m => m.t));
    let moved = false;
    refresh();
    drag(e, (ev) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return; moved = true;
      let d = (ev.clientX - x0) / E.pps; d = Math.round(Math.max(-minT, d) / E.snap) * E.snap;
      for (const m of moving) m.k.t = M.round(Math.max(0, m.t + d));
      setTime(findKey(k.id).k.t); drawRows();
    }, () => { if (moved) { for (const t of E.scene.tracks) M.sortKeys(t); for (const m of moving) grow(m.k.t); pushUndo(before); E.mergeTag = null; changed(); } else refresh(); });
  }

  // ---- inspector
  function row(label, ...controls) { const r = el('div', 'se-row'), l = el('label', '', label), c = el('div', 'c'); c.append(...controls); r.append(l, c); E.side.appendChild(r); return r; }
  const head = (t) => E.side.appendChild(el('div', 'se-h', t));
  const help = (t) => E.side.appendChild(el('div', 'se-help', t));
  const line = (...b) => { const r = el('div', 'se-row'); r.style.flexWrap = 'wrap'; r.append(...b); E.side.appendChild(r); };
  function input(type, value, set, attrs) {
    const i = el(type === 'textarea' ? 'textarea' : 'input'); if (type !== 'textarea') i.type = type;
    Object.assign(i, attrs || {});
    if (type === 'checkbox') i.checked = !!value; else i.value = value === undefined || value === null ? '' : value;
    const read = () => (type === 'checkbox' ? i.checked : type === 'number' || type === 'range' ? (i.value === '' ? undefined : +i.value) : i.value);
    if (type === 'range' || type === 'color') { i.oninput = () => set(read()); i.onchange = () => i.blur(); }
    else i.onchange = () => set(read());
    return i;
  }
  function choose(options, value, set) {
    const s = el('select'); for (const o of options) { const [v, l] = Array.isArray(o) ? o : [o, o]; const e = el('option', '', l); e.value = v; s.appendChild(e); }
    s.value = value === undefined || value === null ? '' : value; s.onchange = () => { s.blur(); set(s.value); }; return s;
  }
  // bindings to the selected key / track: empty values are removed, so the value is inherited again
  function put(obj, prop, v) { if (v === undefined || v === '') delete obj[prop]; else obj[prop] = v; }
  const setK = (id, prop, tag) => (v) => edit(() => { const f = findKey(id); if (f) put(f.k, prop, v); }, tag ? id + prop : null);
  const setS = (id, prop, tag) => (v) => edit(() => { const t = track(id); if (t) put(t.settings, prop, v); }, tag ? id + prop : null);
  const setScene = (prop) => (v) => edit(() => { E.scene[prop] = v; });
  const actorOptions = (none) => (none ? [['', none]] : []).concat(actors().map(a => [a.id, a.name]));
  const levelOptions = () => { const s = new Set(Object.keys(GameConfig.LEVEL_DATA || {}).concat(Object.keys((E.scene && E.scene.levels) || {}))); for (const l of StateStore.state.savedLevels || []) if (l && l.name) s.add(l.name); return [...s]; };
  function vecRow(label, v, set, pickHint, asCell) {
    const vals = (v || [0, 0, 0]).slice();
    const boxes = [0, 1, 2].map(i => input('number', v ? r2(vals[i]) : '', (n) => { vals[i] = n || 0; set(vals.slice()); }, { step: asCell ? 1 : 0.25, title: 'XYZ'[i] }));
    if (pickHint) boxes.push(btn('📍', () => useTool('pick', pickHint, (hit) => { set(asCell === 'next' ? localCell(hit.next) : asCell ? localCell(hit.cell) : local(hit.point)); E.tool = null; refresh(); }), 'Click in the world'));
    return row(label, ...boxes);
  }
  function condRow(value, set) {
    const i = input('text', value, (v) => { set(v); const c = v && window.QLang ? QLang.check(window.Talk ? Talk.translate(v) : v, true) : { ok: true }; status(c.ok ? '' : 'Query error: ' + c.error); }, { placeholder: 'always, or a query e.g. inventory apple > 2', title: 'Same query language as talk and quests' });
    row('Only if', i);
  }
  function assetPick(accept, done) {
    const inp = el('input'); inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => { const f = inp.files[0]; if (!f) return; if (f.size > 12e6) return status('That file is over 12 MB - use a smaller one'); const r = new FileReader(); r.onload = () => { const id = M.uid('a'); edit(() => { E.scene.assets[id] = { name: f.name, data: r.result }; done('asset:' + id); }); }; r.readAsDataURL(f); };
    inp.click();
  }
  const soundOptions = (base) => base.concat(Object.entries(E.scene.assets).map(([id, a]) => ['asset:' + id, '📄 ' + a.name]));

  function drawInspector() {
    const side = E.side, keep = side.scrollTop; side.textContent = '';
    const f = selKey(), tr = f ? f.tr : E.sel.track ? track(E.sel.track) : null;
    if (E.settings) sceneInspector();
    else if (f) keyInspector(f.tr, f.k);
    else if (E.sel.keys.size > 1) { head(E.sel.keys.size + ' keys selected'); help('Drag any of them on the timeline to move them together. Ctrl+C / Ctrl+V copies, Del deletes.'); row('Tween all', choose([['', '—']].concat(M.TWEENS), '', (v) => edit(() => { for (const id of E.sel.keys) { const x = findKey(id); if (x && v) x.k.tween = v; } }))); }
    else if (tr) trackInspector(tr);
    else {
      head('How it works');
      help('1. Press ＋ Add to put characters, cameras, dialogue and effects on the timeline, at the red line.');
      help('2. Click the time ruler to move the red line. Drag the dots to change when things happen.');
      help('3. Click a camera dot to look through it, then drag in the picture to re-frame that moment.');
      help('4. Select a character and press "Walk to…", then click the ground.');
      help('5. Press ▶ Preview to watch it.');
      line(btn('⚙ Scene settings', () => { E.settings = true; refresh(); }));
    }
    side.scrollTop = keep;
  }
  function sceneInspector() {
    const s = E.scene; head('Scene settings');
    row('Name', input('text', s.name, setScene('name')));
    help('Start it from code with:  scene play ' + s.id);
    row('Description', input('text', s.desc, setScene('desc')));
    row('Length (s)', input('number', s.duration, (v) => edit(() => { s.duration = Math.max(1, v || 1); }), { min: 1 }));
    row('Level', choose([['', 'Wherever the player is']].concat(levelOptions()), s.level, (v) => edit(() => { s.level = v; })));
    help('Another level is built on the side; the player and their level are untouched and come back afterwards.');
    row('Positions', choose([['world', 'Fixed places in the level'], ['player', 'Move with the player (start anywhere)']], s.anchor, (v) => edit(() => { const p = E.stage.startPos; if (v === 'player' && s.anchor !== 'player') s.origin = p.map(r2); else if (v === 'world' && s.anchor === 'player') shiftAll(s, E.stage.off); s.anchor = v; })));
    row('Control', choose([['none', 'Locked: just watch'], ['move', 'Player can walk and jump'], ['full', 'Full control']], s.control, setScene('control')));
    help('Use a "Player control" track to change this part way through.');
    for (const [k, l] of [['pauseWorld', 'Freeze enemies and the world while locked'], ['keepChanges', 'Keep broken / placed blocks and opened doors afterwards'], ['skippable', 'Player can skip (hold Esc / Start)'], ['once', 'Only ever play once'], ['letterbox', 'Black cinema bars']]) {
      const c = input('checkbox', s[k], setScene(k)); const r = el('label', 'se-row'); r.append(c, el('span', '', l)); E.side.appendChild(r);
    }
  }
  function shiftAll(scene, off) {
    const add = (v, cell) => v.map((n, i) => r2(n + (cell ? Math.round(off[i]) : off[i])));
    for (const tr of scene.tracks) {
      if (tr.settings.path) tr.settings.path = tr.settings.path.map(p => add(p));
      if (tr.settings.point) tr.settings.point = add(tr.settings.point);
      for (const k of tr.keys) { if (k.pos) k.pos = add(k.pos, tr.type === 'world'); if (k.to) k.to = add(k.to, true); if (k.point) k.point = add(k.point); }
    }
  }
  function trackInspector(tr) {
    const id = tr.id, s = tr.settings;
    head(M.TYPES[tr.type].icon + ' ' + M.TYPES[tr.type].label);
    row('Name', input('text', tr.name, (v) => edit(() => { track(id).name = v || tr.name; })));
    condRow(tr.if, (v) => edit(() => { track(id).if = v; }));
    if (tr.type === 'actor') actorTrackRows(tr);
    if (tr.type === 'camera') {
      cameraModeRows(s, (p, tag) => setS(id, p, tag), false);
      line(btn('🎞 Show this camera from here', () => addKey('shots', { camera: id }, 'Shots')), btn('🎥 Look through it', () => select(id)));
    }
    if (tr.type === 'text') {
      row('Text', input('textarea', s.text, setS(id, 'text'), { rows: 2 }));
      row('Font', choose(O.FONTS, s.font || 'Inter', setS(id, 'font')));
      row('Bold', input('checkbox', s.bold !== false, setS(id, 'bold'))); row('Italic', input('checkbox', s.italic, setS(id, 'italic'))); row('Outline', input('checkbox', s.outline !== false, setS(id, 'outline')));
      help('Position, size, colour, alpha and rotation live on the keys, so they can be animated. Select a dot, or double-click the lane to add one.');
    }
    line(btn('◆ Key at ' + fmt(E.t) + 's', () => insertKey(tr, E.t)), btn('⧉ Copy track', () => edit(() => { const c = M.clone(track(id)); c.id = M.uid('tr'); c.name += ' 2'; for (const k of c.keys) k.id = M.uid('k'); E.scene.tracks.push(c); E.sel = { track: c.id, keys: new Set() }; })), btn('▲', () => reorder(id, -1), 'Move up'), btn('▼', () => reorder(id, 1), 'Move down'), btn('🗑 Delete track', () => deleteTrack(id), '', 'warn'));
  }
  function reorder(id, d) { edit(() => { const a = E.scene.tracks, i = a.findIndex(t => t.id === id), j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; }); }
  function actorTrackRows(tr) {
    const id = tr.id, s = tr.settings, models = D.characterChoices().map(c => [c.ref, c.label]);
    row('Looks like', choose(models, s.model || 'player', setS(id, 'model')));
    line(btn('🚶 Walk to… (click the ground)', () => walkTool(tr), 'From the red line', 'go'), btn('📍 Place here', () => useTool('place', 'Click where ' + tr.name + ' should stand at ' + fmt(E.t) + 's', (hit) => { edit(() => { M.keyAt(track(id), E.t).pos = local(hit.point); }); E.tool = null; refresh(); })));
    line(btn('👁 Appear now', () => edit(() => { const k = M.keyAt(track(id), E.t); k.visible = true; })), btn('🚫 Leave now', () => edit(() => { const k = M.keyAt(track(id), E.t); k.visible = false; k.tween = 'hold'; })), btn('💬 Say something', () => addKey('talk', Object.assign(dialogDefaults(), { speaker: id }), 'Dialogue')));
    if (/^player/.test(s.model || 'player')) { const r = el('label', 'se-row'); r.append(input('checkbox', s.keepPosition, setS(id, 'keepPosition')), el('span', '', 'Leave the player where this character ends up')); E.side.appendChild(r); }
    outfitRows(s.model || 'player', s.outfit || {}, (o) => edit(() => { put(track(id).settings, 'outfit', Object.keys(o).length ? o : undefined); }));
    head('Different look depending on a query');
    (s.variants || []).forEach((v, i) => {
      row('If', input('text', v.if, (x) => edit(() => { track(id).settings.variants[i].if = x; }), { placeholder: 'query' }));
      row('…looks like', choose(models, v.model, (x) => edit(() => { track(id).settings.variants[i].model = x; })), btn('✕', () => edit(() => { track(id).settings.variants.splice(i, 1); })));
    });
    line(btn('＋ Add rule', () => edit(() => { const t = track(id); (t.settings.variants = t.settings.variants || []).push({ if: 'inventory apple > 0', model: models[2] ? models[2][0] : 'player' }); })));
  }
  function outfitRows(model, outfit, set) {
    const base = D.modelCfg(model).cfg, skel = CharRig.getSkeleton(base.skeleton || 'humanoid');
    const d = el('details'); const sum = el('summary', 'se-h', 'Clothes and colours'); d.appendChild(sum); d.open = !!E.outfitOpen; d.ontoggle = () => { E.outfitOpen = d.open; }; E.side.appendChild(d);
    const addRow = (label, ...c) => d.appendChild(row(label, ...c));
    for (const slot of skel.slots || []) {
      if (slot.kind === 'face') continue;
      const parts = CharRig.listParts(skel, slot.id); if (!parts.length) continue;
      const cur = outfit.parts && outfit.parts[slot.id] !== undefined ? outfit.parts[slot.id] || '__none' : '';
      addRow(slot.label || slot.name || slot.id, choose([['', 'as usual'], ['__none', 'nothing']].concat(parts.map(p => [p.id, p.name || p.id])), cur, (v) => { const o = M.clone(outfit); o.parts = o.parts || {}; if (v === '') delete o.parts[slot.id]; else o.parts[slot.id] = v === '__none' ? null : v; if (!Object.keys(o.parts).length) delete o.parts; set(o); }));
    }
    for (const [c, l] of [['shirtColor', 'Shirt'], ['pantsColor', 'Trousers'], ['skinColor', 'Skin'], ['hairColor', 'Hair'], ['accentColor', 'Accent']]) {
      addRow(l + ' colour', input('color', outfit[c] || base[c] || '#888888', (v) => { const o = M.clone(outfit); o[c] = v; set(o); }), btn('as usual', () => { const o = M.clone(outfit); delete o[c]; set(o); }));
    }
  }
  function cameraModeRows(obj, set, isKey) {
    const inherit = isKey ? [['', '(no change)']] : [];
    row('Camera type', choose(inherit.concat([['free', 'Free'], ['follow', 'Follows a character'], ['orbit', 'Orbits a character'], ['head', 'In a character\'s head'], ['path', 'Locked to a path']]), obj.mode || (isKey ? '' : 'free'), set('mode')));
    row('Character', choose([['', isKey ? '(no change)' : 'first one']].concat(actorOptions()), obj.target, set('target')));
    row('Looks at', choose([['', isKey ? '(no change)' : 'automatic'], ['own', 'Its own direction'], ['target', 'The character'], ['point', 'A fixed point']], obj.aim, set('aim')));
    if (obj.aim === 'point') vecRow('Point', obj.point, set('point'), 'Click what the camera should look at');
    if (!isKey) {
      row('Aim height', input('number', obj.lookHeight, set('lookHeight'), { step: 0.1, placeholder: '1.1' }));
      if (obj.mode === 'follow') row('Turns with them', input('checkbox', obj.relative !== false, set('relative')));
    }
  }
  function keyInspector(tr, k) {
    const id = k.id, def = M.TYPES[tr.type];
    head(def.icon + ' ' + tr.name + ' @ ' + fmt(k.t) + 's');
    row('Time (s)', input('number', k.t, (v) => { edit(() => { const x = findKey(id).k; x.t = M.round(Math.max(0, v || 0)); grow(x.t); }); setTime(v || 0); }, { step: 0.1, min: 0 }));
    if (def.props) row('Then', choose(M.TWEENS, k.tween || 'ease', setK(id, 'tween')));
    const num = (label, prop, attrs, ph) => row(label, input('number', k[prop], setK(id, prop), Object.assign({ step: 0.1, placeholder: ph || 'no change' }, attrs || {})));
    const slider = (label, prop, min, max, step, dflt) => { const eff = M.sampleProp(tr.keys, prop, k.t); const v = eff === undefined ? dflt : eff; const out = el('span', '', String(r2(v))); out.style.width = '38px'; row(label, input('range', v, (x) => { out.textContent = r2(x); edit(() => { findKey(id).k[prop] = x; }, id + prop); }, { min, max, step }), out); };
    const check = (label, prop, dflt) => row(label, input('checkbox', k[prop] === undefined ? dflt : k[prop], (v) => edit(() => { findKey(id).k[prop] = v; })));
    const pick = (label, prop, options, dflt) => row(label, choose(options, k[prop] === undefined ? dflt : k[prop], setK(id, prop)));

    if (tr.type === 'camera') {
      const eff = camEffective(tr, k.t);
      help('Drag in the picture to change this shot.');
      if (eff.mode === 'orbit') { num('Angle °', 'angle', { step: 5 }); num('Distance', 'radius', { min: 0.5 }); num('Height', 'height'); }
      else if (eff.mode === 'follow') vecRow('Offset x y z', k.offset || eff.offset || [0, 2.5, -4.5], setK(id, 'offset'));
      else if (eff.mode === 'path') slider('Along path', 'u', 0, 1, 0.01, 0);
      else if (eff.mode === 'head') { num('Turn °', 'yaw', { step: 5 }); num('Tilt °', 'pitch', { step: 5 }); }
      else { vecRow('Position', k.pos || eff.pos, setK(id, 'pos')); num('Turn °', 'yaw', { step: 5 }); num('Tilt °', 'pitch', { step: 5 }); }
      slider('Lens (zoom)', 'fov', 15, 110, 1, 55); slider('Roll °', 'roll', -45, 45, 1, 0); slider('Shake', 'shake', 0, 1.5, 0.05, 0);
      head('Change from this moment');
      cameraModeRows(k, (p) => setK(id, p), true);
      if (eff.mode === 'path') pathRows(tr);
    } else if (tr.type === 'shots') {
      pick('Camera', 'camera', cameras().map(c => [c.id, c.name]), '');
      pick('How', 'blend', [['', 'Cut'], ['smooth', 'Glide from the previous camera']], '');
      if (k.blend === 'smooth') num('Glide time (s)', 'dur', { min: 0.1 }, '1');
      line(btn('🌓 Add a screen transition here', () => { setTime(k.t); addKey('transition', { type: 'cubes', mode: 'cross', dur: 1 }, 'Screen effect'); }));
    } else if (tr.type === 'actor') {
      vecRow('Stands at', k.pos, setK(id, 'pos'), 'Click where they should be');
      num('Facing °', 'yaw', { step: 15 }, 'walk direction');
      pick('Looks at', 'lookAt', [['', 'no change'], ['camera', 'The camera']].concat(actors().filter(a => a.id !== tr.id).map(a => [a.id, a.name])), '');
      const skel = D.modelCfg(tr.settings.model || 'player').cfg.skeleton || 'humanoid';
      pick('Animation', 'anim', [['', 'no change'], ['auto', 'automatic (stand / walk)']].concat(CharRig.listAnimations(skel).map(a => [a.id, a.name || a.id])), '');
      pick('Visible', 'visible_', [['', 'no change'], ['1', 'Yes (appear)'], ['0', 'No (gone)']], k.visible === undefined ? '' : k.visible ? '1' : '0');
      E.side.lastChild.querySelector('select').onchange = (e) => edit(() => { const x = findKey(id).k; if (e.target.value === '') delete x.visible; else x.visible = e.target.value === '1'; });
      num('Size', 'scale', { min: 0.1, max: 8 });
      help('"Then" = Smooth curve makes a curved path through the dots. Jump = teleport.');
      line(btn('🚶 Walk on from here…', () => { setTime(k.t); walkTool(tr); }, '', 'go'));
      outfitRows(tr.settings.model || 'player', k.outfit || {}, (o) => edit(() => { put(findKey(id).k, 'outfit', Object.keys(o).length ? o : undefined); }));
    } else if (tr.type === 'talk') {
      pick('Speaker', 'speaker', actorOptions('(name below)'), '');
      if (!k.speaker) row('Name', input('text', k.speakerName, setK(id, 'speakerName')));
      row('Says', input('textarea', k.text, setK(id, 'text'), { rows: 3, placeholder: 'Use <hro> for the player\'s name, <? query> for a value' }));
      pick('Then', 'advance', [['press', 'Wait for a button press'], ['auto', 'Carry on by itself']], 'press');
      if (k.advance === 'auto') num('…after (s)', 'delay', { min: 0 }, '1.2');
      num('Letters / s', 'speed', { min: 5, step: 5 }, '40');
      check('Pause scene', 'hold', true);
      help('Paused: the timeline waits until the line is done. Not paused: things keep moving while they talk.');
      head('Branching talk (optional)');
      const files = window.TalkStore ? TalkStore.list() : [];
      pick('Talk file', 'file', [['', 'none']].concat(files), '');
      pick('2nd person', 'other', actorOptions('none'), '');
      row('Script', input('textarea', k.script, setK(id, 'script'), { rows: 6, placeholder: '<talk n\\Who are you?\\<t>\n<if\\<i? apple 1\n<if true\\<talk n\\Is that an apple?\\<t>' }));
      help('Same language as the 💬 talk editor. A script or file replaces "Says".');
      if (k.script && window.Talk) for (const w of Talk.parseScript(k.script).warnings) if (!/No <E>/.test(w.msg)) help('⚠ line ' + w.row + ': ' + w.msg);
    } else if (tr.type === 'text') {
      slider('Across %', 'x', 0, 100, 0.5, 50); slider('Down %', 'y', 0, 100, 0.5, 40); slider('Size', 'size', 2, 40, 0.5, 10); slider('Alpha', 'alpha', 0, 1, 0.05, 1); slider('Rotation °', 'rot', -180, 180, 1, 0);
      row('Colour', input('color', M.sampleProp(tr.keys, 'color', k.t) || '#ffffff', setK(id, 'color', true)));
      row('Text change', input('text', k.text, setK(id, 'text'), { placeholder: 'no change' }));
      help('Drag the text in Camera view to move it. Font is on the track.');
    } else if (tr.type === 'transition') {
      pick('Effect', 'type', O.KINDS, 'fade');
      pick('Direction', 'mode', [['in', 'Reveal the scene'], ['out', 'Cover the screen'], ['cross', 'From the previous shot to this one']], 'in');
      num('Takes (s)', 'dur', { min: 0.1 }, '1');
      if (k.mode !== 'cross') row('Colour', input('color', k.color || '#000000', setK(id, 'color', true)));
    } else if (tr.type === 'env') {
      slider('Daylight', 'light', 0, 1, 0.02, 1);
      row('Sky', input('color', M.sampleProp(tr.keys, 'skyColor', k.t) || '#7dd3fc', setK(id, 'skyColor', true)));
      slider('Fog', 'fogDensity', 0, 0.08, 0.002, 0.01);
    } else if (tr.type === 'world') {
      pick('Do', 'action', [['open', 'Open door'], ['close', 'Close door'], ['break', 'Break blocks'], ['explode', 'Explode blocks'], ['place', 'Place blocks'], ['level', 'Load level']], 'open');
      if (k.action === 'level') { pick('Level', 'level', [['', 'back to the scene\'s level']].concat(levelOptions()), ''); help('Characters and cameras carry on in the new level.'); }
      else {
        vecRow('Block', k.pos, setK(id, 'pos'), 'Click the block', k.action === 'place' ? 'next' : 'cell');
        if (k.action !== 'open' && k.action !== 'close') {
          vecRow('Up to (box)', k.to || k.pos, setK(id, 'to'), 'Click the other corner', k.action === 'place' ? 'next' : 'cell');
          row('Walls only', input('checkbox', k.hollow, setK(id, 'hollow')));
        }
        if (k.action === 'place') pick('Tile', 'tile', Object.entries(GameConfig.BLOCK_DEFS).map(([n, d]) => [n, d.label || n]), 'stone');
      }
    } else if (tr.type === 'spell') {
      pick('Spell', 'spell', ((window.SpellEngine && SpellEngine.list()) || []).map(s => [s.id, s.name || s.id]), '');
      pick('At', 'target', actorOptions('the spot below'), '');
      if (!k.target) vecRow('Spot', k.pos, setK(id, 'pos'), 'Click where the spell hits');
      check('Breaks blocks', 'breakTiles', false);
      help('Spells animate in ▶ Preview.');
    } else if (tr.type === 'sound') {
      pick('Sound', 'sound', soundOptions(Object.entries(A.SFX).map(([n, v]) => [n, v[0]])), 'chime');
      num('Volume', 'vol', { min: 0, max: 1 }, '1');
      line(btn('🔊 Hear it', () => A.sfx(k.sound, { vol: k.vol, asset: E.scene.assets[String(k.sound).slice(6)] })), btn('⬆ Import audio file', () => assetPick('audio/*', (ref) => { findKey(id).k.sound = ref; })));
    } else if (tr.type === 'music') {
      const songs = window.MusicStore ? MusicStore.list() : [];
      const chosen = String(k.music || ''), hit = chosen.startsWith('song:') && window.MusicStore ? MusicStore.find(chosen.slice(5)) : null;
      const options = [['', '(stop the music)']].concat(songs.map(x => ['song:' + x.name, '🎼 ' + x.name]), Object.entries(A.MUSIC).map(([n, v]) => [n, v.label]));
      if (chosen.startsWith('song:') && !(hit && hit.name === chosen.slice(5))) options.push([chosen, hit ? '🎼 ' + hit.name + ' (was ' + chosen.slice(5) + ')' : '⚠ ' + chosen.slice(5) + ' (not found)']);
      pick('Music', 'music', soundOptions(options), '');
      if (hit && hit.desc) help(hit.desc);
      if (chosen.startsWith('song:') && !hit) help('⚠ There is no music called "' + chosen.slice(5) + '". Compose it below, or pick another.');
      row('Or by query', input('text', k.query, (v) => { setK(id, 'query')(v); const c = v && window.QLang ? QLang.check(v, true) : { ok: true }; status(c.ok ? '' : 'Query error: ' + c.error); }, { placeholder: 'e.g. music find battle', title: 'Gives a music name when the scene plays. If it gives nothing, the choice above is used.' }));
      num('Volume', 'vol', { min: 0, max: 1 }, '0.8'); num('Fade (s)', 'fade', { min: 0 }, '0');
      check('Loop', 'loop', true);
      line(btn('🔊 Hear it', () => setTimeout(() => A.music(k.music, { vol: k.vol, asset: E.scene.assets[String(k.music).slice(6)] }), 50), 'Click anywhere to stop'), btn('⬆ Import music file', () => assetPick('audio/*', (ref) => { findKey(id).k.music = ref; })));
      line(btn('🎼 Compose new…', () => composeForScene(id)), btn(chosen.startsWith('song:') && !hit ? '🎼 Compose "' + chosen.slice(5) + '"' : '✎ Edit this music', () => composeForScene(id, chosen.slice(5)), '', hit || (chosen.startsWith('song:') && !hit) ? '' : 'se-hide'));
    } else if (tr.type === 'control') {
      pick('Player', 'control', [['none', 'Locked: just watch'], ['move', 'Can walk and jump'], ['full', 'Full control']], 'none');
      help('While the player has control, their own character is used, and a scene camera can still move.');
    } else if (tr.type === 'code') {
      row('Run', input('textarea', k.code, (v) => { setK(id, 'code')(v); const c = window.QLang && QLang.check(v); status(c && !c.ok ? 'Query error: ' + c.error : ''); }, { rows: 5, placeholder: 'inventory apple 1\nstat hp += 10\nscene play other_scene' }));
      const c = k.code && window.QLang ? QLang.check(k.code) : null; if (c && !c.ok) help('⚠ ' + c.error);
    }
    condRow(k.if, setK(id, 'if'));
    line(btn('⧉ Duplicate +1s', () => edit(() => { const x = findKey(id), n = Object.assign(M.clone(x.k), { id: M.uid('k'), t: M.round(x.k.t + 1) }); x.tr.keys.push(n); grow(n.t); E.sel.keys = new Set([n.id]); })), btn('🗑 Delete key', deleteSelection, '', 'warn'), btn('Track settings', () => select(tr.id)));
  }
  function pathRows(tr) {
    const id = tr.id, path = tr.settings.path || [];
    head('The path (' + path.length + ' points)');
    help('Drag the numbered dots in Free view (Shift = height).');
    line(btn('＋ Point at free view', () => edit(() => { (track(id).settings.path = track(id).settings.path || []).push(local(E.free.pos)); })), btn('＋ Click points', () => useTool('path', 'Click to add camera path points (they sit 2.5 above the ground). Done when finished.', (hit) => edit(() => { const p = hit.point.slice(); p[1] += 2.5; (track(id).settings.path = track(id).settings.path || []).push(local(p)); }), true)), btn('－ Last point', () => edit(() => { track(id).settings.path.pop(); })));
    row('Curved', input('checkbox', tr.settings.smoothPath !== false, setS(id, 'smoothPath')));
  }

  // ---------------------------------------------------------------- gizmos (paths, cameras, markers)
  function disposeGizmos() {
    if (!E) return;
    E.gizmos.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { o.material.map && o.material.map.dispose(); o.material.dispose(); } });
    while (E.gizmos.children.length) E.gizmos.remove(E.gizmos.children[0]);
  }
  const mat = (c, o) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: o === undefined ? 0.95 : o });
  function dot(p, c, size, pick) { const m = new THREE.Mesh(new THREE.SphereGeometry(size, 10, 8), mat(c)); m.position.set(p[0], p[1], p[2]); m.renderOrder = 20; m.userData.pick = pick; E.gizmos.add(m); return m; }
  function polyline(pts, c, o) { const g = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(p[0], p[1], p[2]))); const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: o === undefined ? 0.9 : o })); l.renderOrder = 18; E.gizmos.add(l); return l; }
  function label(text, p, c) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 48; const g = cv.getContext('2d');
    g.font = '700 26px Inter,sans-serif'; g.textAlign = 'center'; g.lineWidth = 6; g.strokeStyle = '#000'; g.strokeText(text, 128, 33); g.fillStyle = c; g.fillText(text, 128, 33);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true })); s.scale.set(2.4, 0.45, 1); s.position.set(p[0], p[1], p[2]); s.renderOrder = 21; E.gizmos.add(s);
  }
  function buildGizmos() {
    disposeGizmos();
    const S = E.stage, dur = E.scene.duration, step = Math.max(0.1, dur / 600), live = S.tracks;
    for (const tr of live.filter(t => t.type === 'actor')) {
      const c = color(tr), pts = [];
      for (let t = 0; t <= dur; t += step) { const p = S.rawPos(tr, t); pts.push([p[0], p[1] + 0.1, p[2]]); }
      polyline(pts, c);
      // arrows along the way show the direction of travel
      for (let i = 8; i < pts.length; i += 12) { const a = pts[i - 1], b = pts[i]; const d = new THREE.Vector3(b[0] - a[0], 0, b[2] - a[2]); if (d.length() < 0.03) continue; const cone = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 6), mat(c)); cone.position.set(b[0], b[1], b[2]); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); cone.renderOrder = 19; E.gizmos.add(cone); }
      for (const k of tr.keys) if (k.pos) { const p = S.toWorld(k.pos); dot([p[0], p[1] + 0.1, p[2]], E.sel.keys.has(k.id) ? '#ffffff' : c, E.sel.keys.has(k.id) ? 0.24 : 0.15, { kind: 'key', track: tr.id, key: k.id, y: 0.1 }); }
      const st = S.actorState(tr, E.t), sc = st.scale;
      label(tr.name + (st.visible ? '' : ' (hidden)'), [st.pos[0], st.pos[1] + 2.35 * sc, st.pos[2]], c);
      const y = st.yaw * DEG; polyline([[st.pos[0], st.pos[1] + 0.15, st.pos[2]], [st.pos[0] + Math.sin(y), st.pos[1] + 0.15, st.pos[2] + Math.cos(y)]], '#ffffff', E.sel.track === tr.id ? 1 : 0.5);
    }
    const shown = S.activeCamera(E.t).tr;
    for (const tr of live.filter(t => t.type === 'camera')) {
      const c = color(tr), sel = E.sel.track === tr.id, pose = S.cameraPose(tr, E.t);
      const times = tr.keys.map(k => k.t);
      if (times.length > 1) { const pts = [], a = times[0], b = times[times.length - 1]; for (let t = a; t <= b + 1e-6; t += Math.max(0.1, (b - a) / 240)) pts.push(S.cameraPose(tr, t).pos); polyline(pts, c, sel ? 1 : 0.45); }
      for (const k of tr.keys) { const p = S.cameraPose(tr, k.t).pos; dot(p, E.sel.keys.has(k.id) ? '#ffffff' : c, E.sel.keys.has(k.id) ? 0.2 : 0.12, { kind: 'camkey', track: tr.id, key: k.id }); }
      if (tr.settings.path && camEffective(tr, E.t).mode === 'path') {
        const P = tr.settings.path.map(p => S.toWorld(p)), pts = [];
        for (let i = 0; i <= 80; i++) pts.push(M.pathPoint(P, i / 80, tr.settings.smoothPath !== false));
        polyline(pts, '#ffffff', 0.7);
        P.forEach((p, i) => { dot(p, '#ffffff', 0.17, { kind: 'path', track: tr.id, i }); label(String(i + 1), [p[0], p[1] + 0.45, p[2]], '#ffffff'); });
      }
      const g = new THREE.Group(); const body = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.42), mat(c, 0.9)); body.userData.pick = { kind: 'camera', track: tr.id }; body.renderOrder = 20; g.add(body);
      const d = 1.3, h = Math.tan(pose.fov * DEG / 2) * d, w = h * 1.7, v = [[-w, -h, d], [w, -h, d], [w, h, d], [-w, h, d]], lines = [];
      for (let i = 0; i < 4; i++) lines.push([0, 0, 0], v[i], v[(i + 1) % 4], [0, 0, 0]);
      const fr = new THREE.Line(new THREE.BufferGeometry().setFromPoints(lines.map(p => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color: shown && shown.id === tr.id ? '#ffffff' : c, depthTest: false })); fr.renderOrder = 19; g.add(fr);
      g.position.set(...pose.pos); g.rotation.order = 'YXZ'; g.rotation.set(-pose.pitch * DEG, pose.yaw * DEG, pose.roll * DEG); E.gizmos.add(g);
      label(tr.name + (shown && shown.id === tr.id ? ' ●' : ''), [pose.pos[0], pose.pos[1] + 0.6, pose.pos[2]], c);
    }
    for (const { k, tr } of S.events('world')) {
      if (k.action === 'level' || !k.pos) continue;
      const cells = S.cellsOf(k); if (!cells.length) continue;
      const a = cells[0], b = cells[cells.length - 1], sel = E.sel.keys.has(k.id);
      const box = new THREE.Mesh(new THREE.BoxGeometry(b[0] - a[0] + 1.06, b[1] - a[1] + 1.06, b[2] - a[2] + 1.06), mat(sel ? '#fde047' : k.action === 'open' ? '#4ade80' : k.action === 'place' ? '#60a5fa' : '#f87171', sel ? 1 : 0.6));
      box.material.wireframe = true; box.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); box.userData.pick = { kind: 'event', track: tr.id, key: k.id }; box.renderOrder = 17; E.gizmos.add(box);
    }
    for (const { k, tr } of S.events('spell')) {
      const p = k.target && S.actorTrack(k.target) ? S.actorState(S.actorTrack(k.target), k.t).pos : S.toWorld(k.pos || E.scene.origin);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.07, 6, 24), mat(E.sel.keys.has(k.id) ? '#fde047' : '#e879f9')); ring.rotation.x = Math.PI / 2; ring.position.set(p[0], p[1] + 0.1, p[2]); ring.userData.pick = { kind: 'event', track: tr.id, key: k.id }; ring.renderOrder = 17; E.gizmos.add(ring);
      label('✨ ' + (k.spell || ''), [p[0], p[1] + 0.8, p[2]], '#e879f9');
    }
    E.gizmoDirty = false; E.gizmoT = E.t;
  }

  // ---------------------------------------------------------------- mouse and keyboard in the viewport
  function pickAt(cx, cy) {
    if (E.view !== 'free') return null;
    rayFrom(cx, cy); E.gizmos.updateMatrixWorld(true);
    const hits = ray.intersectObjects(E.gizmos.children, true);
    for (const want of ['key', 'path', 'camkey', 'camera', 'event']) { const h = hits.find(x => x.object.userData.pick && x.object.userData.pick.kind === want); if (h) return h.object.userData.pick; }
    const holders = [...E.stage.actors.entries()].filter(([, a]) => a.holder.visible);
    const h = ray.intersectObjects(holders.map(([, a]) => a.holder), true)[0];
    if (h) { let o = h.object; while (o && !o.userData.actorId) o = o.parent; if (o) return { kind: 'actor', track: o.userData.actorId }; }
    return null;
  }
  // text overlay under the mouse in camera view
  function textAt(cx, cy) {
    const r = E.rect, ctx = E.overlay.canvas.getContext('2d');
    for (const t of E.stage.textsAt(E.t).reverse()) {
      const x = r.x + t.x / 100 * r.w, y = r.y + t.y / 100 * r.h, px = t.size / 100 * r.h; ctx.font = '800 ' + px + 'px "' + t.font + '"';
      const lines = String(t.text).split('\n'), w = Math.max(...lines.map(s => ctx.measureText(s).width));
      if (Math.abs(cx - x) < w / 2 + 8 && Math.abs(cy - y) < lines.length * px * 0.7 + 8) return t;
    }
    return null;
  }
  function viewportEvents(view) {
    view.addEventListener('contextmenu', (e) => e.preventDefault());
    view.addEventListener('pointerdown', (e) => {
      if (e.target !== view) return;
      document.activeElement && document.activeElement.blur && document.activeElement.blur();
      E.playing = false;
      const x0 = e.clientX, y0 = e.clientY, button = e.button, merge = 'fly' + performance.now();
      let lx = x0, ly = y0, moved = false;
      const picked = button === 0 && !E.tool ? pickAt(x0, y0) : null;
      const title = button === 0 && E.view === 'camera' ? textAt(x0, y0) : null;
      let dragPick = null;
      if (title) select(title.track);
      else if (picked) {
        if (picked.kind === 'actor' || picked.kind === 'key') dragPick = picked;
        if (picked.kind === 'path' || picked.kind === 'camkey') dragPick = picked;
        const kid = picked.key;
        E.sel = { track: picked.track, keys: new Set(kid ? [kid] : []) }; E.settings = false;
        if (kid) setTime(findKey(kid).k.t);
        E.gizmoDirty = true; refresh();
      }
      const before = JSON.stringify(E.scene);
      let grabY = null, keyId = null;
      drag(e, (ev) => {
        const dx = ev.clientX - lx, dy = ev.clientY - ly; lx = ev.clientX; ly = ev.clientY;
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true;
        if (title) {
          const nx = r2(Math.max(0, Math.min(100, (ev.clientX - E.rect.x) / E.rect.w * 100))), ny = r2(Math.max(0, Math.min(100, (ev.clientY - E.rect.y) / E.rect.h * 100)));
          edit(() => { const k = M.keyAt(track(title.track), E.t); k.x = nx; k.y = ny; }, merge);
          return;
        }
        if (dragPick) {
          const tr = track(dragPick.track); if (!tr) return;
          let cur;
          if (dragPick.kind === 'path') cur = E.stage.toWorld(tr.settings.path[dragPick.i]);
          else if (dragPick.kind === 'camkey') { const k = findKey(dragPick.key).k; if (!k.pos) return; cur = E.stage.toWorld(k.pos); }
          else if (dragPick.kind === 'key') cur = E.stage.toWorld(findKey(dragPick.key).k.pos);
          else { cur = E.stage.rawPos(E.stage.actorTrack(tr.id), E.t); }
          if (grabY === null) grabY = cur[1];
          let next;
          if (ev.shiftKey) { next = [cur[0], cur[1] - dy * 0.03, cur[2]]; grabY = next[1]; }
          else if (dragPick.kind === 'key' || dragPick.kind === 'actor') { const h = hitWorld(ev.clientX, ev.clientY); if (!h) return; next = h.point; }
          else { rayFrom(ev.clientX, ev.clientY); const o = ray.ray.origin, d = ray.ray.direction, k = (grabY - o.y) / d.y; if (!(k > 0)) return; next = [o.x + d.x * k, grabY, o.z + d.z * k]; }
          const v = local(next);
          if (dragPick.kind === 'path') tr.settings.path[dragPick.i] = v;
          else if (dragPick.kind === 'actor') { if (!keyId) keyId = M.keyAt(tr, E.t).id; findKey(keyId).k.pos = v; }
          else findKey(dragPick.key).k.pos = v;
          E.stage.reset(E.scene); E.gizmoDirty = true;
          return;
        }
        const cam = E.view === 'camera' ? viewCamera() : null;
        if (E.view === 'camera') {
          if (!cam) return;
          flyCamera(cam, button === 2 || button === 1 || ev.shiftKey ? { right: -dx * 0.02, up: dy * 0.02 } : { lookX: dx, lookY: dy }, merge);
        } else {
          const f = E.free;
          if (button === 2 || button === 1 || ev.shiftKey) { move(f.pos, f.yaw, f.pitch, { right: -dx * 0.03 }); f.pos[1] += dy * 0.03; }
          else { f.yaw -= dx * 0.25; f.pitch = Math.max(-89, Math.min(89, f.pitch - dy * 0.25)); }
        }
      }, (ev) => {
        if (dragPick && moved) { if (JSON.stringify(E.scene) !== before) { pushUndo(before); E.mergeTag = null; changed(); } return; }
        if (!moved && button === 0 && E.tool) {
          const h = hitWorld(ev.clientX, ev.clientY); if (!h) return status('Click on the level');
          const tool = E.tool; if (!tool.keep) E.tool = null; tool.fn(h); E.gizmoDirty = true; refresh();
        }
      });
    });
    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      const d = -Math.sign(e.deltaY) * (e.shiftKey ? 3 : 0.8);
      if (E.view === 'camera') { const c = viewCamera(); if (c) flyCamera(c, { dolly: d }, 'wheel'); }
      else { move(E.free.pos, E.free.yaw, E.free.pitch, { dolly: d }); }
    }, { passive: false });
  }

  function typing() { const a = document.activeElement; return a && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && !['checkbox', 'range', 'button', 'color'].includes(a.type))); }
  function onKeyDown(e) {
    if (!E || E.previewing || (window.MusicEditor && MusicEditor.isOpen())) return;
    e.stopImmediatePropagation();
    if (typing()) { if (e.code === 'Escape' || (e.code === 'Enter' && document.activeElement.tagName === 'INPUT')) document.activeElement.blur(); return; }
    const c = e.ctrlKey || e.metaKey, k = e.code;
    const done = () => e.preventDefault();
    if (c && k === 'KeyZ') { done(); return history(e.shiftKey ? E.redo : E.undo, e.shiftKey ? E.undo : E.redo); }
    if (c && k === 'KeyY') { done(); return history(E.redo, E.undo); }
    if (c && k === 'KeyS') { done(); E.dirty = true; return flushSave(); }
    if (c && k === 'KeyC') { done(); return copyKeys(); }
    if (c && k === 'KeyV') { done(); return pasteKeys(); }
    if (c) return;
    if (k === 'Escape') { done(); if (E.menu) { E.menu.remove(); E.menu = null; } else if (E.tool) E.tool = null; else { E.sel = { track: null, keys: new Set() }; E.settings = false; } E.gizmoDirty = true; return refresh(); }
    if (k === 'Space') { done(); E.playing = !E.playing; if (E.playing && E.t >= E.scene.duration) E.t = 0; return refresh(); }
    if (k === 'Delete' || k === 'Backspace') { done(); return deleteSelection(); }
    if (k === 'KeyK') { const tr = E.sel.track && track(E.sel.track); if (tr) insertKey(tr, E.t); return; }
    if (k === 'ArrowLeft' || k === 'ArrowRight') { done(); setTime(E.t + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : Math.max(0.1, E.snap)), true); E.gizmoDirty = true; return refresh(); }
    if (k === 'Home') { done(); setTime(0); return refresh(); }
    if (k === 'End') { done(); setTime(E.scene.duration); return refresh(); }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft'].includes(k)) { done(); if (!E.keys.size) E.flyTag = 'keys' + performance.now(); E.keys.add(k); }
  }
  function onKeyUp(e) { if (E && !E.previewing) { E.keys.delete(e.code); e.stopImmediatePropagation(); } }

  // ---------------------------------------------------------------- preview
  async function preview(from) {
    if (E.previewing) return;
    await flushSave(); E.previewing = true; E.playing = false; E.keys.clear(); A.stopAll(0);
    E.stage.dispose(false); disposeGizmos(); E.gizmos.parent && E.gizmos.parent.remove(E.gizmos);
    E.root.style.display = 'none'; E.overlay.canvas.style.display = 'none';
    document.body.classList.remove('scene-editing');
    W().renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    const back = async () => {
      if (!E) return;
      document.body.classList.add('scene-editing'); E.root.style.display = ''; E.overlay.canvas.style.display = '';
      E.stage = new D.Stage(E.scene, { player: W().players[0] }); await E.stage.prepare();
      for (const p of W().players) if (p) p.uiOpen = true;
      E.previewing = false; E.gizmoDirty = true; refresh();
    };
    if (!D.play(M.clone(E.scene), { preview: true, from, onEnd: back })) back();
  }

  // ---------------------------------------------------------------- every frame
  function frame(dt) {
    if (!E || !E.scene || !E.stage || E.previewing) return;
    // fly with the keyboard
    if (E.keys.size) {
      const s = dt * (E.keys.has('ShiftLeft') ? 14 : 5), h = (k) => (E.keys.has(k) ? s : 0);
      const d = { dolly: h('KeyW') - h('KeyS'), right: h('KeyD') - h('KeyA'), up: h('KeyE') - h('KeyQ') };
      if (d.dolly || d.right || d.up) { if (E.view === 'camera') { const c = viewCamera(); if (c) flyCamera(c, d, E.flyTag); } else move(E.free.pos, E.free.yaw, E.free.pitch, d); }
    }
    if (E.playing) {
      setTime(E.t + dt);
      E.gizmoDirty = true;
      if (E.t >= E.scene.duration) { E.playing = false; drawTimeline(); }
    }
    const S = E.stage, rect = E.rect = viewRect(), r = W().renderer;
    r.setScissorTest(false); r.setViewport(0, 0, window.innerWidth, window.innerHeight); r.setClearColor(0x020617, 1); r.clear();
    const stand = S.playerStandIns();
    for (const p of W().players) if (p && p.rig && p.rig.root) p.rig.root.visible = !stand.has(p);
    const camTr = viewCamera();
    if (E.view === 'camera') {
      E.gizmos.visible = false; E.pip.style.display = 'none';
      const own = camTr && S.tracks.find(t => t.id === camTr.id);
      let pose;
      if (own) { S.evaluate(E.t); pose = S.cameraPose(own, E.t); }
      // editing a camera shows its raw shot: fades and bars would hide what you are framing
      const hidden = camTr && S.transitionAt(E.t);
      if (hidden) { S.setCamera(S.cam, pose, rect.w / rect.h); S.renderView(S.cam, rect); const o = E.overlay.begin(rect); for (const tx of S.textsAt(E.t)) O.text(o.g, o.W, o.H, tx); }
      else S.draw(E.t, E.t, rect, E.overlay, { pose });
      drawSubtitle(rect);
    } else {
      S.evaluate(E.t);
      const f = E.freeCam || (E.freeCam = new THREE.PerspectiveCamera(55, 1, 0.1, 700));
      S.setCamera(f, { pos: E.free.pos, yaw: E.free.yaw, pitch: E.free.pitch, roll: 0, fov: E.free.fov }, rect.w / rect.h);
      // keep the scene camera in step: "look at camera" and the preview window use it
      const pose = S.poseAt(E.t);
      if (E.gizmos.parent !== S.ctx.group) S.ctx.group.add(E.gizmos);
      if (E.gizmoDirty || E.gizmoT !== E.t) buildGizmos();
      E.gizmos.visible = true;
      S.renderView(f, rect);
      // small "what the player sees" window
      const pw = Math.min(300, rect.w * 0.3), ph = pw * window.innerHeight / window.innerWidth, pr = { x: Math.round(rect.x + rect.w - pw - 10), y: Math.round(rect.y + rect.h - ph - 26), w: Math.round(pw), h: Math.round(ph) };
      E.gizmos.visible = false;
      S.setCamera(S.cam, pose, pr.w / pr.h); S.renderView(S.cam, pr);
      E.gizmos.visible = true;
      Object.assign(E.pip.style, { display: '', left: (pr.x - rect.x - 2) + 'px', top: (pr.y - rect.y - 2) + 'px', width: (pr.w + 4) + 'px', height: (pr.h + 4) + 'px' });
      const o = E.overlay.begin(pr);
      const tra = S.transitionAt(E.t);
      if (tra && tra.key.mode !== 'cross') O.transition(o.g, o.W, o.H, tra.kind, tra.k, tra.key.color || '#000000');
      for (const tx of S.textsAt(E.t)) O.text(o.g, o.W, o.H, tx);
    }
  }
  // the line being spoken at this moment, so dialogue can be placed by eye
  function drawSubtitle(rect) {
    let said = null;
    for (const { k } of E.stage.events('talk')) if (k.t <= E.t + 1e-9 && E.t - k.t < 2.5) said = k;
    if (!said) return;
    const g = E.overlay.canvas.getContext('2d'), sp = track(said.speaker);
    O.text(g, rect.w, rect.h, { text: '💬 ' + ((sp && sp.name) || said.speakerName || '') + ': ' + String(said.text || said.file || 'talk script').slice(0, 80), x: 50, y: 86, size: 4.2, color: '#fde047' });
  }

  window.SceneEditor = { open, close, isOpen: () => !!E, frame, get state() { return E; }, preview: (t) => preview(t || 0) };
})();
