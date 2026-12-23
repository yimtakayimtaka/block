'use strict';

/* ViewEngine - camera views loaded from data/views.json.
 * A view = id, name, description, base type (third / fps / overhead / side / shooter / iso / beltscroll / fighter / cgi) and the
 * properties of that base type (distance, FOV, height ...).  New views are made by copying / editing existing ones (e.g. "Car view" =
 * 3rd person with a chase camera) and are picked by game modes (data/modes.json "view").  Built-in views are the originals and can not
 * be deleted.  The camera code (ui.js for 3rd / FPS / top, viewmodes.js for the screen modes) reads the active view's numbers from here. */
(() => {
  const FILE = 'views.json';
  // [key, label, min, max, step, default, kind]   kind 'bool' = on / off
  const N = (k, l, a, b, st, d, kind) => ({ k, l, min: a, max: b, step: st, def: d, kind });
  const CAR = [N('carChase', 'Chase camera when driving', 0, 1, 1, 1, 'bool'), N('carDistance', 'Car: distance (0 = vehicle setting)', 0, 40, 0.5, 0), N('carHeight', 'Car: height (0 = vehicle setting)', 0, 20, 0.5, 0), N('carFov', 'Car: FOV (0 = vehicle setting)', 0, 120, 1, 0), N('carLag', 'Car: camera lag (0 = vehicle setting)', 0, 12, 0.5, 0)];
  const BASES = [
    { v: 'third', l: '3rd person', i: '🎥', schema: [N('distance', 'Distance (0 = player zoom)', 0, 40, 0.5, 0), N('pitch', 'Tilt (0 = player controls)', 0, 1.38, 0.05, 0), N('height', 'Camera height offset', -2, 12, 0.1, 1.6), N('lookUp', 'Look at height above feet', -2, 6, 0.1, 1.0), N('fov', 'FOV', 20, 120, 1, 62), N('spanZoom', 'Zoom out per block of player spread', 0, 2, 0.05, 0.95)].concat(CAR) },
    { v: 'fps', l: 'First person', i: '👁', schema: [N('fov', 'FOV', 30, 130, 1, 62), N('eyeHeight', 'Eye height', 0.4, 4, 0.02, 1.52)].concat(CAR.slice(0, 1)) },
    { v: 'overhead', l: 'Overhead', i: '🦅', schema: [N('fov', 'FOV', 20, 120, 1, 62), N('height', 'Height', 3, 60, 0.5, 15.5), N('back', 'Offset behind (tilt)', -20, 30, 0.5, 8.5)].concat(CAR.slice(0, 1)) },
    { v: 'side', l: 'Side scroller', i: '➡', schema: [N('fov', 'FOV', 15, 90, 1, 38), N('minDist', 'Closest distance', 3, 60, 0.5, 13), N('maxDist', 'Furthest distance', 5, 120, 1, 46), N('margin', 'Margin around players', 0, 15, 0.1, 3), N('lookUp', 'Aim above feet', -2, 8, 0.1, 1.6), N('smooth', 'Follow speed', 1, 20, 0.5, 7)] },
    { v: 'shooter', l: 'Top-down shooter', i: '🎯', schema: [N('fov', 'FOV', 15, 90, 1, 50), N('baseHalfDepth', 'Blocks visible up / down', 4, 40, 0.5, 11), N('scrollSpeed', 'Scroll speed (blocks/s)', 0, 10, 0.1, 1.6), N('maxStretch', 'Shared screen max zoom out', 1, 4, 0.1, 1.9), N('margin', 'Margin', 0, 10, 0.1, 2), N('smooth', 'Follow speed', 1, 20, 0.5, 6)] },
    { v: 'iso', l: 'Isometric', i: '◆', schema: [N('fov', 'FOV', 8, 70, 1, 22), N('pitch', 'Tilt (radians)', 0.2, 1.4, 0.01, 0.6155), N('baseYaw', 'Turn (radians)', -3.14, 3.14, 0.05, 0.7854), N('minDist', 'Closest distance', 6, 80, 1, 24), N('maxDist', 'Furthest distance', 10, 200, 1, 90), N('margin', 'Margin', 0, 15, 0.1, 3), N('lookUp', 'Aim above feet', -2, 8, 0.1, 0.8), N('smooth', 'Follow speed', 1, 20, 0.5, 6), N('yawSmooth', 'Turn speed', 1, 20, 0.5, 9)] },
    { v: 'beltscroll', l: 'Beat em up (side)', i: '👊', schema: [N('fov', 'FOV', 15, 90, 1, 32), N('pitch', 'Tilt (radians)', 0, 1, 0.01, 0.3), N('minDist', 'Closest distance', 6, 80, 1, 16), N('maxDist', 'Furthest distance', 10, 160, 1, 60), N('margin', 'Margin', 0, 15, 0.1, 3.2), N('lookUp', 'Aim above feet', -2, 8, 0.1, 0.8), N('smooth', 'Follow speed', 1, 20, 0.5, 6), N('yawSmooth', 'Turn speed', 1, 20, 0.5, 9), N('laneDepth', 'Lane depth (blocks each side)', 1, 12, 0.5, 4)] },
    { v: 'fighter', l: 'Fighter', i: '🥊', schema: [N('fov', 'FOV', 15, 90, 1, 30), N('minDist', 'Closest distance', 3, 40, 0.5, 6.5), N('maxDist', 'Furthest distance', 6, 80, 1, 26), N('margin', 'Margin', 0, 10, 0.1, 1.1), N('lookUp', 'Aim above feet', -2, 6, 0.05, 0.75), N('smooth', 'Follow speed', 1, 20, 0.5, 8)] },
    { v: 'cgi', l: 'CGI scene', i: '🎬', schema: [N('tetherRadius', 'Max player spread (shared screen)', 4, 60, 1, 14)] },
  ];
  for (const b of BASES) b.schema.push(N('showClock', 'Show date / season / time on screen', 0, 1, 1, 1, 'bool'));
  const baseOf = (v) => BASES.find(b => b.v === v) || BASES[0];
  const defaultsOf = (base) => { const o = {}; for (const r of baseOf(base).schema) o[r.k] = r.def; return o; };
  const NAMES = { third: 'Third person', fps: 'First person', overhead: 'Top view', side: 'Side scroller', shooter: 'Shooter', iso: 'Isometric', beltscroll: 'Beat em up', fighter: 'Fighter', cgi: 'CGI scene' };
  const SEED = () => BASES.map(b => ({ id: b.v === 'fps' ? 'first_person' : b.v === 'overhead' ? 'top_view' : b.v, name: NAMES[b.v], description: 'The standard ' + b.l.toLowerCase() + ' view.', base: b.v, builtin: true, props: defaultsOf(b.v) }))
    .concat([{ id: 'car_view', name: 'Car view', description: '3rd person that snaps to the car you drive: chase camera, closer and lower than the standard one.', base: 'third', builtin: false, props: Object.assign(defaultsOf('third'), { carChase: 1, carDistance: 8.5, carHeight: 3.2, carFov: 70, carLag: 5 }) }]);

  let data = { version: 1, views: SEED() };
  const listeners = new Set();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const clampN = (v, a, b, d) => { v = Number(v); if (!isFinite(v)) v = d; return Math.max(a, Math.min(b, v)); };

  function norm(v) {
    const o = Object.assign({ id: 'view', name: 'New view', description: '', base: 'third', builtin: false, props: {} }, clone(v || {}));
    if (!BASES.some(b => b.v === o.base)) o.base = 'third';
    o.id = String(o.id || 'view'); o.name = String(o.name || o.id); o.description = String(o.description || ''); o.builtin = !!o.builtin;
    const props = {};
    for (const r of baseOf(o.base).schema) props[r.k] = clampN(o.props && o.props[r.k], r.min, r.max, r.def);
    o.props = props;
    return o;
  }
  function set(json) {
    const list = Array.isArray(json && json.views) ? json.views.map(norm) : [];
    for (const s of SEED()) if (s.builtin && !list.some(x => x.id === s.id)) list.unshift(norm(s));   // the originals always exist
    data = { version: 1, views: list };
    listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } });
  }
  async function load() {
    const ov = window.InventoryEngine && InventoryEngine.overlay && InventoryEngine.overlay(FILE);
    try { const r = await fetch('data/' + FILE, { cache: 'no-cache' }); if (r.ok) set(ov || await r.json()); else throw new Error('no file'); }
    catch (e) { set(ov || window.VIEWS_FALLBACK || data); }
    return data;
  }
  set(window.VIEWS_FALLBACK || data);
  const list = () => data.views;
  const get = (id) => data.views.find(v => v.id === id) || null;
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const save = () => (window.InventoryEngine ? InventoryEngine.save(FILE, data) : null);
  function upsert(v) { const c = norm(v); const i = data.views.findIndex(x => x.id === c.id); if (i >= 0) data.views[i] = c; else data.views.push(c); listeners.forEach(fn => fn()); return save(); }
  function remove(id) { const v = get(id); if (!v || v.builtin) return null; data.views = data.views.filter(x => x.id !== id); listeners.forEach(fn => fn()); return save(); }
  function copy(id) {
    const v = get(id); if (!v) return null;
    const ids = data.views.map(x => x.id); let n = 2, nid = id.replace(/_copy\d*$/, '') + '_copy'; while (ids.includes(nid)) nid = id.replace(/_copy\d*$/, '') + '_copy' + (n++);
    const c = clone(v); c.id = nid; c.name = v.name + ' copy'; c.builtin = false; return c;
  }
  function create(base, name) {
    const ids = data.views.map(x => x.id); let id = String(name || 'view').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'view', n = 2; const b0 = id;
    while (ids.includes(id)) id = b0 + '_' + (n++);
    return norm({ id, name: name || 'New view', base, props: defaultsOf(base) });
  }

  // ------------------------------------------------------------------ the view in effect
  const st = () => window.StateStore && StateStore.state;
  const effectiveBase = () => { const s = st(); if (!s) return 'third'; return s.viewMode && s.viewMode !== 'classic' ? s.viewMode : (s.cameraMode || 'third'); };
  let applied = '';
  function current() {
    const s = st(); if (!s || !s.viewId) return null;
    const v = get(s.viewId);
    return v && v.base === effectiveBase() ? v : null;       // the player switched camera by hand: the view no longer applies
  }
  // pushes the numbers of the active view into ViewModes.CONFIG (defaults for every other mode)
  function sync() {
    const v = current(), key = v ? v.id + JSON.stringify(v.props) : '-';
    if (key === applied) return v;
    applied = key;
    const VM = window.ViewModes; if (!VM || !VM.DEFAULTS) return v;
    for (const m of Object.keys(VM.DEFAULTS)) { const tgt = VM.CONFIG[m]; Object.assign(tgt, clone(VM.DEFAULTS[m])); if (v && v.base === m) for (const k of Object.keys(v.props)) if (k in tgt) tgt[k] = v.props[k]; }
    return v;
  }
  function props() { const v = sync(); return v && (v.base === 'third' || v.base === 'fps' || v.base === 'overhead') ? v.props : {}; }
  function carCam(cc) {
    const p = props();
    if (p.carChase === 0) return null;
    const o = Object.assign({}, cc);
    if (p.carDistance > 0) o.chaseDistance = p.carDistance;
    if (p.carHeight > 0) o.chaseHeight = p.carHeight;
    if (p.carFov > 0) o.fov = p.carFov;
    if (p.carLag > 0) o.chaseLag = p.carLag;
    return o;
  }
  // make a view the camera of the running game
  function apply(id) {
    const v = get(id), s = st(); if (!v || !s) return false;
    s.viewId = v.id;
    if (v.base === 'third' || v.base === 'fps' || v.base === 'overhead') { window.UIEngine ? UIEngine.applyViewMode('classic', false) : ViewModes.setMode('classic'); s.cameraMode = v.base; }
    else if (window.UIEngine) UIEngine.applyViewMode(v.base, false); else ViewModes.setMode(v.base);
    applied = ''; sync();
    return true;
  }
  function clear() { const s = st(); if (s) s.viewId = null; applied = ''; sync(); }
  // which view a mode uses (a mode may still only name a plain camera)
  const viewForCamera = (cam) => data.views.find(v => v.builtin && v.base === cam) || null;

  // ------------------------------------------------------------------ preview camera (the editor's test layout)
  // ctx = { targets: [{ pos:{x,y,z}, yaw }], car: { pos, yaw } | null, aspect, st: {} (kept between frames), dt }
  function previewCamera(v, cam, ctx) {
    const P = v.props, base = v.base, T = ctx.targets, s = ctx.st, asp = ctx.aspect;
    const setFov = (f) => { if (Math.abs(cam.fov - f) > 0.01 || Math.abs(cam.aspect - asp) > 0.001) { cam.fov = f; cam.aspect = asp; cam.near = 0.1; cam.updateProjectionMatrix(); } };
    const avg = () => { const c = { x: 0, y: 0, z: 0 }; for (const t of T) { c.x += t.pos.x; c.y += t.pos.y; c.z += t.pos.z; } const n = Math.max(1, T.length); c.x /= n; c.y /= n; c.z /= n; return c; };
    const driving = !!ctx.car && P.carChase !== 0 && (base === 'third' || base === 'fps' || base === 'overhead');
    if (base === 'third') {
      const f = driving ? ctx.car.pos : avg();
      let span = 0; if (!driving) for (const a of T) for (const b of T) span = Math.max(span, Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z));
      const baseDist = driving ? (P.carDistance > 0 ? P.carDistance : 10.5) : (P.distance > 0 ? P.distance : 10.5);
      const dist = driving ? baseDist : (T.length > 1 ? Math.max(baseDist, Math.min(34, baseDist + span * P.spanZoom)) : baseDist);
      const pitch = driving ? 0.3 : (P.pitch > 0 ? P.pitch : 0.42);
      const yaw = driving ? (ctx.car.yaw + Math.PI) : (s.orbitYaw || 0);
      const hgt = driving ? (P.carHeight > 0 ? P.carHeight : 4.2) : P.height;
      setFov(driving ? (P.carFov > 0 ? P.carFov : 64) : P.fov);
      cam.position.set(f.x + Math.sin(yaw) * Math.cos(pitch) * dist, f.y + (driving ? 0 : Math.sin(pitch) * dist) + hgt, f.z + Math.cos(yaw) * Math.cos(pitch) * dist);
      cam.lookAt(f.x, f.y + (driving ? 0.6 : P.lookUp), f.z);
      return true;
    }
    if (base === 'fps') {
      const t = driving ? { pos: { x: ctx.car.pos.x, y: ctx.car.pos.y + 0.6, z: ctx.car.pos.z }, yaw: ctx.car.yaw } : T[0]; if (!t) return false;
      setFov(P.fov);
      cam.position.set(t.pos.x, t.pos.y + P.eyeHeight, t.pos.z);
      cam.lookAt(t.pos.x + Math.sin(t.yaw), t.pos.y + P.eyeHeight - 0.05, t.pos.z + Math.cos(t.yaw));
      return true;
    }
    if (base === 'overhead') {
      const f = driving ? ctx.car.pos : avg(); setFov(P.fov);
      cam.position.set(f.x, f.y + P.height, f.z + P.back); cam.lookAt(f.x, f.y + 0.6, f.z);
      return true;
    }
    if (!window.ViewModes) return false;
    const cfg = Object.assign(clone(ViewModes.DEFAULTS[base] || {}), P);
    const c = base === 'cgi' ? 'third' : base;
    if (base === 'cgi') { setFov(50); const f = avg(); cam.position.set(f.x + 8, f.y + 7, f.z + 14); cam.lookAt(f.x, f.y + 1, f.z); return true; }   // needs a baked scene: stand-in
    const f = avg();
    return ViewModes.updateCamera(cam, null, asp, { mode: c, cfg, targets: T.map(t => ({ pos: new THREE.Vector3(t.pos.x, t.pos.y, t.pos.z) })), st: s, lockZ: 0, layerY: 0, scrollZ: f.z, dt: ctx.dt });
  }

  window.ViewEngine = { FILE, BASES, baseOf, defaultsOf, seed: SEED, norm, set, load, list, get, onChange, upsert, remove, copy, create, save, current, sync, props, carCam, apply, clear, viewForCamera, previewCamera };
})();
