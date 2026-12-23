'use strict';
// =====================================================================================================
// CGI MODE (view mode 'cgi')  -  pre-rendered backgrounds with live 3D characters in front.
//
// Authoring (level editor > "CGI scene" panel, saved with the level as `cgi`):
//   1. Build the scene, frame it in the editor and press "Save camera from view".  The camera position,
//      direction and field of view are stored.
//   2. "Bake background" renders the whole level from that camera into an image (wider than the screen so
//      the camera can pan).  "Bake foreground" renders only the tiles inside a box (transparent elsewhere)
//      into a separate image that is placed at its own depth, so characters walk behind it.
//   3. Each layer's depth (distance from the camera) can be changed afterwards.
//
// Play: the level geometry is hidden (it still collides), the images are drawn as planes perpendicular to the
// saved camera axis, and the camera stays at the saved position and only ROTATES (pans / tilts) to follow the
// characters.  A pure rotation of a fixed camera moves a baked image exactly like the real scene would, so the
// pre-rendered pictures stay glued to the world.  The pan is limited to the area that was baked.
// =====================================================================================================
window.CgiMode = (() => {
  const BAKE = { w: 1792, h: 896, margin: 1.5, bgDist: 150, jpeg: 0.86 };   // baked frame is 2:1 and `margin` x the view
  let cgi = null;                  // saved data (see snapshot)
  const rt = { group: null, bg: null, layers: new Map(), quat: new THREE.Quaternion(), pos: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1), yaw: null, pitch: null, key: '', tex: new Map() };
  const hiddenWorld = new Set();
  const blobs = new Map();
  let blobGeo = null, blobMat = null;

  const WE = () => window.WorldEngine;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ready = () => !!(cgi && cgi.cam);
  const get = () => cgi;
  const snapshot = () => (cgi ? JSON.parse(JSON.stringify(cgi)) : undefined);
  const tanB = () => Math.tan((cgi.cam.fov || 40) * Math.PI / 360) * BAKE.margin;

  function load(data) {
    cgi = data && data.cam ? JSON.parse(JSON.stringify(data)) : null;
    if (cgi) { cgi.fg = cgi.fg || []; if (cgi.follow === undefined) cgi.follow = 1; if (cgi.hideWorld === undefined) cgi.hideWorld = true; }
    rebuild();
    if (cgi && cgi.autoMode !== false && window.StateStore && StateStore.state.viewMode !== 'cgi') { try { window.UIEngine?.applyViewMode ? UIEngine.applyViewMode('cgi', false) : window.ViewModes?.setMode('cgi'); } catch (e) { /* ignore */ } }
    refreshPanel();
    return cgi;
  }
  function clear() { load(null); }

  // ---------------------------------------------------------------- baked camera frame
  function baseFrame() {
    const c = cgi.cam;
    rt.pos.set(c.pos[0], c.pos[1], c.pos[2]);
    const cam = new THREE.PerspectiveCamera(c.fov || 40, 2, 0.1, 220);
    cam.position.copy(rt.pos); cam.up.set(0, 1, 0);
    cam.lookAt(c.target[0], c.target[1], c.target[2]);
    cam.updateMatrixWorld(true);
    rt.quat.copy(cam.quaternion);
    rt.fwd.set(0, 0, -1).applyQuaternion(rt.quat);
  }
  // direction the baked camera looks along on the ground: movement is relative to this
  function heading() { if (!ready()) return 0; return Math.atan2(rt.fwd.x, rt.fwd.z); }

  // ---------------------------------------------------------------- layers in the 3D scene
  function texFrom(url, key) {
    let t = rt.tex.get(key);
    if (t && t.userData.url === url) return t;
    if (t) t.dispose();
    const img = new Image();
    t = new THREE.Texture(img);
    t.userData.url = url;
    img.onload = () => { t.needsUpdate = true; };
    img.src = url;
    if (THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
    else if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    rt.tex.set(key, t);
    return t;
  }
  function makePlane(url, key, dist, isBg) {
    const t = tanB();
    const mat = new THREE.MeshBasicMaterial({ map: texFrom(url, key), fog: false, toneMapped: false, transparent: !isBg, depthWrite: false, side: THREE.DoubleSide });
    if (!isBg) mat.alphaTest = 0.01;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.scale.set(4 * dist * t, 2 * dist * t, 1);
    m.position.copy(rt.pos).addScaledVector(rt.fwd, dist);
    m.quaternion.copy(rt.quat);
    m.renderOrder = isBg ? -10 : 5;
    m.frustumCulled = false;
    m.matrixAutoUpdate = true;
    return m;
  }
  function rebuild() {
    if (rt.group) { rt.group.parent && rt.group.parent.remove(rt.group); rt.group.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); rt.group = null; }
    rt.layers.clear(); rt.bg = null; rt.yaw = rt.pitch = null;
    if (!cgi) return;
    baseFrame();
    rt.group = new THREE.Group(); rt.group.name = 'cgi-layers'; rt.group.visible = false;
    if (cgi.bg && cgi.bg.img) { rt.bg = makePlane(cgi.bg.img, 'bg', cgi.bg.dist || BAKE.bgDist, true); rt.group.add(rt.bg); }
    for (const l of cgi.fg) {
      if (!l.img) continue;
      const m = makePlane(l.img, 'fg:' + l.id, l.dist, false);
      m.visible = l.on !== false; rt.layers.set(l.id, m); rt.group.add(m);
    }
    WE().scene.add(rt.group);
  }
  function setLayerDepth(id, d) {
    const l = cgi.fg.find(x => x.id === id), m = rt.layers.get(id); if (!l || !m) return;
    l.dist = clamp(Number(d) || 1, 0.5, 200);
    const t = tanB();
    m.scale.set(4 * l.dist * t, 2 * l.dist * t, 1);
    m.position.copy(rt.pos).addScaledVector(rt.fwd, l.dist);
  }

  // ---------------------------------------------------------------- per-frame: visibility of layers / world, blob shadows
  function perFrame() {
    const st = window.StateStore && StateStore.state;
    const on = !!(st && window.ViewModes && ViewModes.active() === 'cgi' && ready());
    if (rt.group) rt.group.visible = on && !!rt.group.children.length;
    const bgImg = rt.bg && rt.bg.material && rt.bg.material.map && rt.bg.material.map.image;
    // only hide the real level once the baked background picture has actually loaded (otherwise the screen would be empty)
    const hide = on && cgi.hideWorld !== false && !!rt.bg && !!(bgImg && bgImg.complete !== false && (bgImg.naturalWidth === undefined || bgImg.naturalWidth > 0) && (bgImg.width === undefined || bgImg.width > 0));
    const ctx = WE() && WE().getActiveContext && WE().getActiveContext();
    if (hide && ctx && ctx.worldGroup && ctx.worldGroup.visible) { ctx.worldGroup.visible = false; hiddenWorld.add(ctx); }
    if (!hide && hiddenWorld.size) { for (const c of hiddenWorld) if (c.worldGroup) c.worldGroup.visible = true; hiddenWorld.clear(); }
    // the hidden ground can not receive shadows: a soft blob under each character instead
    if (on && hide) {
      if (!blobGeo) { blobGeo = new THREE.CircleGeometry(0.5, 20); blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, fog: false }); }
      for (const p of (WE().players || [])) {
        if (!p || !p.pos) continue;
        let b = blobs.get(p);
        if (!b) { b = new THREE.Mesh(blobGeo, blobMat); b.rotation.x = -Math.PI / 2; b.renderOrder = 1; blobs.set(p, b); }
        if (b.parent !== rt.group && rt.group) rt.group.add(b);
        let y = p.pos.y;
        if (!p.grounded && WE().findSurfaceY) { const sy = WE().findSurfaceY(Math.round(p.pos.x), Math.round(p.pos.z)); if (typeof sy === 'number' && isFinite(sy) && sy <= p.pos.y) y = sy; }
        b.position.set(p.pos.x, y + 0.03, p.pos.z);
        const s = clamp(1 - (p.pos.y - y) * 0.12, 0.4, 1) * 1.5; b.scale.set(s, s, 1);
        b.visible = p.hp > 0;
      }
    } else for (const b of blobs.values()) b.visible = false;
  }

  // ---------------------------------------------------------------- camera
  // targets = players the camera follows. The position never changes; only the rotation.
  function updateCamera(cam, targets, aspect, k) {
    if (!ready()) return false;
    if (!rt.group) rebuild();
    const fov = cgi.cam.fov || 40;
    if (Math.abs(cam.fov - fov) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001 || Math.abs(cam.near - 0.1) > 1e-6) { cam.fov = fov; cam.aspect = aspect; cam.near = 0.1; cam.updateProjectionMatrix(); }
    let yaw = 0, pitch = 0;
    if (targets && targets.length) {
      const f = clamp(cgi.follow === undefined ? 1 : cgi.follow, 0, 1);
      const pt = new THREE.Vector3();
      for (const t of targets) pt.x += t.pos.x, pt.y += t.pos.y + 1.0, pt.z += t.pos.z;
      pt.multiplyScalar(1 / targets.length);
      // the base camera aims at `target`; measure how far the characters are from that aim, in the camera's own frame
      const inv = rt.quat.clone().invert();
      const local = pt.sub(rt.pos).applyQuaternion(inv);
      // desired = look at the characters, but only a fraction `f` of the way from the base aim
      const dy = Math.atan2(local.x, -local.z), dp = Math.atan2(local.y, Math.hypot(local.x, local.z));
      yaw = dy * f; pitch = dp * f;
    }
    const tv = Math.tan(fov * Math.PI / 360), tb = tanB();
    const yawLim = Math.max(0, Math.atan(2 * tb) - Math.atan(tv * aspect)) * 0.92;
    const pitLim = Math.max(0, Math.atan(tb) - Math.atan(tv)) * 0.92;
    yaw = clamp(yaw, -yawLim, yawLim); pitch = clamp(pitch, -pitLim, pitLim);
    rt.yaw = rt.yaw === null ? yaw : rt.yaw + (yaw - rt.yaw) * k;
    rt.pitch = rt.pitch === null ? pitch : rt.pitch + (pitch - rt.pitch) * k;
    const cp = Math.cos(rt.pitch);
    const dir = new THREE.Vector3(Math.sin(rt.yaw) * cp, Math.sin(rt.pitch), -Math.cos(rt.yaw) * cp).applyQuaternion(rt.quat);
    cam.up.set(0, 1, 0);
    cam.position.copy(rt.pos);
    cam.lookAt(rt.pos.x + dir.x, rt.pos.y + dir.y, rt.pos.z + dir.z);
    return true;
  }

  // ---------------------------------------------------------------- authoring: camera + baking
  function setCameraFromView(fovOverride) {
    const cam = WE().camera;
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    const pos = cam.getWorldPosition(new THREE.Vector3());
    const tgt = pos.clone().addScaledVector(dir, 20);
    const fov = Number(fovOverride) || cam.fov || 50;
    const old = cgi;
    cgi = { v: 1, cam: { pos: [+pos.x.toFixed(3), +pos.y.toFixed(3), +pos.z.toFixed(3)], target: [+tgt.x.toFixed(3), +tgt.y.toFixed(3), +tgt.z.toFixed(3)], fov: +fov.toFixed(2) },
      bg: null, fg: [], follow: old ? old.follow : 1, hideWorld: old ? old.hideWorld : true, autoMode: old ? old.autoMode : true };
    rebuild(); refreshPanel();
    return cgi;
  }

  // renders the level from the saved camera into a canvas (main renderer, resized for the capture)
  function renderBake(clipBox) {
    const r = WE().renderer, scene = WE().scene;
    const ctx = WE().getActiveContext();
    const old = { size: r.getSize(new THREE.Vector2()), ratio: r.getPixelRatio(), vp: r.getViewport(new THREE.Vector4()), sc: r.getScissor(new THREE.Vector4()), sct: r.getScissorTest(),
      clear: r.getClearColor(new THREE.Color()), ca: r.getClearAlpha(), bg: scene.background, planes: r.clippingPlanes, auto: r.autoClear };
    const hidden = [];
    const hide = (o) => { if (o.visible) { o.visible = false; hidden.push(o); } };
    scene.children.forEach(o => { if (o === ctx.group || o.isLight) return; if (o === rt.group || o.isMesh || o.isLine || o.isPoints || o.isSprite) hide(o); else if (o.isGroup && o !== ctx.group) hide(o); });
    ctx.group.children.forEach(o => { if (o === ctx.worldGroup || o.isLight) return; hide(o); });
    const wasWorld = ctx.worldGroup.visible; ctx.worldGroup.visible = true;
    const wasGroup = ctx.group.visible; ctx.group.visible = true;
    const cam = new THREE.PerspectiveCamera(Math.atan(tanB()) * 360 / Math.PI, BAKE.w / BAKE.h, 0.1, 220);
    cam.position.copy(rt.pos); cam.quaternion.copy(rt.quat); cam.updateMatrixWorld(true);
    const cv = document.createElement('canvas'); cv.width = BAKE.w; cv.height = BAKE.h;
    try {
      r.setPixelRatio(1); r.setSize(BAKE.w, BAKE.h, false); r.setViewport(0, 0, BAKE.w, BAKE.h); r.setScissorTest(false);
      if (clipBox) {
        const mn = clipBox.min, mx = clipBox.max;
        r.clippingPlanes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), -mn[0]), new THREE.Plane(new THREE.Vector3(-1, 0, 0), mx[0]),
          new THREE.Plane(new THREE.Vector3(0, 1, 0), -mn[1]), new THREE.Plane(new THREE.Vector3(0, -1, 0), mx[1]),
          new THREE.Plane(new THREE.Vector3(0, 0, 1), -mn[2]), new THREE.Plane(new THREE.Vector3(0, 0, -1), mx[2])];
        scene.background = null; r.setClearColor(0x000000, 0);
      }
      r.clear(); r.render(scene, cam);
      cv.getContext('2d').drawImage(r.domElement, 0, 0, BAKE.w, BAKE.h);
    } finally {
      r.clippingPlanes = old.planes || []; scene.background = old.bg; r.setClearColor(old.clear, old.ca);
      r.setPixelRatio(old.ratio); r.setSize(old.size.x, old.size.y, false); r.setViewport(old.vp); r.setScissor(old.sc); r.setScissorTest(old.sct);
      hidden.forEach(o => { o.visible = true; }); ctx.worldGroup.visible = wasWorld; ctx.group.visible = wasGroup;
    }
    return cv;
  }
  function bakeBackground() {
    if (!ready()) return { ok: false, msg: 'Save the camera first' };
    const cv = renderBake(null);
    cgi.bg = { img: cv.toDataURL('image/jpeg', BAKE.jpeg), dist: BAKE.bgDist };
    rebuild(); refreshPanel();
    return { ok: true };
  }
  function nearestDepth(box) {
    let m = Infinity;
    for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
      m = Math.min(m, new THREE.Vector3(x, y, z).sub(rt.pos).dot(rt.fwd));
    }
    return m;
  }
  function bakeForeground(box, name, id) {
    if (!ready()) return { ok: false, msg: 'Save the camera first' };
    const b = { min: box.min.map(Number), max: box.max.map(Number) };
    for (let i = 0; i < 3; i++) if (b.min[i] > b.max[i]) { const t = b.min[i]; b.min[i] = b.max[i]; b.max[i] = t; }
    b.min = b.min.map(v => v - 0.5); b.max = b.max.map(v => v + 0.5);   // tile centres are on whole numbers; include their full cubes
    const cv = renderBake(b);
    const img = cv.toDataURL('image/png');
    const dist = clamp(+(nearestDepth(b) - 0.05).toFixed(2), 0.6, 200);
    let l = id && cgi.fg.find(x => x.id === id);
    if (l) { l.img = img; l.box = b; } else { l = { id: 'fg' + Date.now().toString(36), name: name || ('Foreground ' + (cgi.fg.length + 1)), img, box: b, dist, on: true }; cgi.fg.push(l); }
    rebuild(); refreshPanel();
    return { ok: true, id: l.id };
  }
  function removeLayer(id) { if (!cgi) return; cgi.fg = cgi.fg.filter(l => l.id !== id); rebuild(); refreshPanel(); }
  function setOpt(k, v) { if (!cgi) return; cgi[k] = v; if (k === 'follow') cgi.follow = clamp(Number(v) || 0, 0, 1); }

  // ---------------------------------------------------------------- editor panel (World menu, below Level Properties)
  const btn = 'voxel-btn px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs';
  const inp = 'px-1 py-0.5 rounded bg-slate-900 border border-slate-600 text-white font-mono-code text-center text-xs';
  function msg(t) { const e = document.getElementById('cgi-msg'); if (e) e.textContent = t; try { window.UIEngine?.showToast?.(t); } catch (e2) { /* ignore */ } }
  function buildPanel() {
    const host = document.getElementById('cgi-panel'); if (!host || host.dataset.built) return;
    host.dataset.built = '1';
    host.addEventListener('click', onClick); host.addEventListener('input', onInput); host.addEventListener('change', onInput);
    refreshPanel();
  }
  function refreshPanel() {
    const host = document.getElementById('cgi-panel'); if (!host || !host.dataset.built) return;
    const keep = host.querySelector('[data-box]') ? Array.from(host.querySelectorAll('[data-box]')).map(e => e.value) : null;
    const camTxt = ready() ? 'camera saved (fov ' + cgi.cam.fov + ')' : 'no camera saved yet';
    let h = '<div class="font-bold text-sky-300 text-xs mb-1">CGI scene <span class="text-slate-400 font-normal">(pre-rendered view, saved with this level)</span></div>' +
      '<div class="text-xs text-slate-300 mb-1">' + camTxt + (cgi && cgi.bg ? ' - background baked' : '') + ' - ' + (cgi ? cgi.fg.length : 0) + ' foreground layer(s)</div>' +
      '<div class="flex flex-wrap gap-1 mb-1"><button class="' + btn + '" data-cgi="cam">1. Save camera from view</button>' +
      '<label class="text-xs text-slate-300">FOV <input data-cgi-fov type="number" min="15" max="100" value="' + (ready() ? cgi.cam.fov : 50) + '" class="w-14 ' + inp + '"></label>' +
      '<button class="' + btn + '" data-cgi="bg">2. Bake background</button></div>';
    if (ready()) {
      const bx = keep || ['0', '0', '0', '4', '4', '4'];
      h += '<div class="text-xs text-slate-300 mb-1">3. Foreground box (tile coordinates)</div><div class="grid grid-cols-6 gap-1 mb-1">' +
        ['min x', 'min y', 'min z', 'max x', 'max y', 'max z'].map((l, i) => '<input data-box="' + i + '" type="number" step="1" title="' + l + '" placeholder="' + l + '" value="' + bx[i] + '" class="w-full ' + inp + '">').join('') + '</div>' +
        '<div class="flex flex-wrap gap-1 mb-1"><button class="' + btn + '" data-cgi="boxme">Fill around player 1</button><button class="' + btn + '" data-cgi="fg">Bake foreground</button></div>';
      h += (cgi.fg.length ? cgi.fg.map(l => '<div class="flex items-center gap-1 text-xs text-slate-200 mb-0.5"><input type="checkbox" data-lon="' + l.id + '" ' + (l.on !== false ? 'checked' : '') + '><span class="flex-1 truncate">' + (l.name || l.id) + '</span>depth <input data-ldist="' + l.id + '" type="number" step="0.5" min="0.5" value="' + l.dist + '" class="w-16 ' + inp + '"><button class="' + btn + '" data-cgi="rebake" data-id="' + l.id + '">Rebake</button><button class="' + btn + '" data-cgi="del" data-id="' + l.id + '">x</button></div>').join('') : '') +
        '<div class="grid grid-cols-1 gap-1 text-xs text-slate-200 mt-1"><label class="flex items-center justify-between gap-2">Camera follows characters (0-1)<input data-cgi-opt="follow" type="number" min="0" max="1" step="0.1" value="' + cgi.follow + '" class="w-16 ' + inp + '"></label>' +
        '<label class="flex items-center justify-between gap-2">Hide the 3D tiles when playing<input data-cgi-opt="hideWorld" type="checkbox" ' + (cgi.hideWorld !== false ? 'checked' : '') + '></label>' +
        '<label class="flex items-center justify-between gap-2">Switch to CGI mode when this level loads<input data-cgi-opt="autoMode" type="checkbox" ' + (cgi.autoMode !== false ? 'checked' : '') + '></label></div>' +
        '<div class="flex gap-1 mt-1"><button class="' + btn + '" data-cgi="preview">Preview (CGI mode)</button><button class="' + btn + '" data-cgi="clear">Remove CGI scene</button></div>';
    }
    h += '<div id="cgi-msg" class="text-xs text-amber-300 mt-1"></div>';
    host.innerHTML = h;
  }
  function boxFromPanel() {
    const v = Array.from(document.querySelectorAll('#cgi-panel [data-box]')).map(e => Number(e.value) || 0);
    return { min: v.slice(0, 3), max: v.slice(3, 6) };
  }
  function onClick(e) {
    const b = e.target.closest('[data-cgi]'); if (!b) return;
    const a = b.dataset.cgi;
    try {
      if (a === 'cam') { const f = document.querySelector('#cgi-panel [data-cgi-fov]'); setCameraFromView(f ? f.value : null); msg('Camera saved from the current view. Now bake the background.'); }
      else if (a === 'bg') { const r = bakeBackground(); msg(r.ok ? 'Background baked.' : r.msg); }
      else if (a === 'boxme') {
        const p = (WE().players || [])[0]; if (!p) return;
        const q = [Math.round(p.pos.x) - 2, Math.round(p.pos.y), Math.round(p.pos.z) - 2, Math.round(p.pos.x) + 2, Math.round(p.pos.y) + 5, Math.round(p.pos.z) + 2];
        document.querySelectorAll('#cgi-panel [data-box]').forEach((el, i) => { el.value = q[i]; });
      }
      else if (a === 'fg') { const r = bakeForeground(boxFromPanel()); msg(r.ok ? 'Foreground layer baked. Adjust its depth if a character should pass in front / behind.' : r.msg); }
      else if (a === 'rebake') { const l = cgi.fg.find(x => x.id === b.dataset.id); if (l) { const r = bakeForeground(l.box ? { min: l.box.min.map(v => v + 0.5), max: l.box.max.map(v => v - 0.5) } : boxFromPanel(), l.name, l.id); msg(r.ok ? 'Layer rebaked.' : r.msg); } }
      else if (a === 'del') removeLayer(b.dataset.id);
      else if (a === 'clear') { clear(); msg('CGI scene removed.'); }
      else if (a === 'preview') { window.UIEngine?.applyViewMode ? UIEngine.applyViewMode('cgi', true) : window.ViewModes?.setMode('cgi'); msg('CGI mode selected - use Play-test to see it.'); }
    } catch (err) { msg('CGI: ' + (err && err.message || err)); console.error(err); }
  }
  function onInput(e) {
    const t = e.target; if (!cgi) return;
    if (t.dataset.ldist) setLayerDepth(t.dataset.ldist, t.value);
    else if (t.dataset.lon) { const l = cgi.fg.find(x => x.id === t.dataset.lon), m = rt.layers.get(t.dataset.lon); if (l) { l.on = t.checked; if (m) m.visible = t.checked; } }
    else if (t.dataset.cgiOpt) setOpt(t.dataset.cgiOpt, t.type === 'checkbox' ? t.checked : t.value);
  }
  if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', buildPanel);

  return { BAKE, ready, get, snapshot, load, clear, heading, updateCamera, perFrame, setCameraFromView, bakeBackground, bakeForeground, removeLayer, setLayerDepth, buildPanel, refreshPanel };
})();
