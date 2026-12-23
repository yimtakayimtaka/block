'use strict';

/*
 * Character Studio - Quick Edit mode (right click in the part editor opens it, right click again leaves it).
 * A small 3D-package style editor: perspective / top / left / right / bottom views, a cursor driven by the left stick (or the
 * mouse), hover highlighting, and point / face / edge / object modes. Hold X (or the left mouse button) on something to drag it.
 *
 *   Start / Tab   next view (top, left, right, bottom, front, back, perspective)     R3 / V  enter or leave quick edit
 *   R1            next mode (point, face, edge, object)
 *   hold L1       left stick pans up / down / left / right in every view (perspective too)
 *   L2 / R2       zoom out / in (dragging gets finer the closer you are)     right stick  zoom (ortho) / orbit (perspective)
 *                 mouse wheel zoom, middle drag pan / orbit
 *   T             wireframe / rendered view     R1 also enters PAINT mode (see charstudio_paint.js)
 *   Triangle      menu for what is under the cursor / selected (delete, split, extrude ...)
 *   Square        point mode over a line between two points: insert a point there
 *   Select / Z    undo (with L1 held: redo)        Circle or right click: leave
 *
 * Everything geometric lives here as plain vector maths so it works the same with the mock three.js used by the tests.
 */
(() => {
  const A = CharStudio.api, { S, h } = A;
  const M = CharRig.MeshOps, clone = CharRig.clone;

  // ------------------------------------------------------------------ vector / matrix helpers (arrays)
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mat = (m) => m.elements || m.e;
  const xf = (e, p) => [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]];
  const xfDir = (e, d) => [e[0] * d[0] + e[4] * d[1] + e[8] * d[2], e[1] * d[0] + e[5] * d[1] + e[9] * d[2], e[2] * d[0] + e[6] * d[1] + e[10] * d[2]];
  const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function affInv(e) { // inverse of an affine column-major 4x4
    const a = e[0], b = e[4], c = e[8], d = e[1], f = e[5], g = e[9], i = e[2], j = e[6], k = e[10];
    const A0 = f * k - g * j, B0 = g * i - d * k, C0 = d * j - f * i;
    let det = a * A0 + b * B0 + c * C0; if (Math.abs(det) < 1e-12) det = 1e-12;
    const r = 1 / det;
    const m00 = A0 * r, m01 = (c * j - b * k) * r, m02 = (b * g - c * f) * r;
    const m10 = B0 * r, m11 = (a * k - c * i) * r, m12 = (c * d - a * g) * r;
    const m20 = C0 * r, m21 = (b * i - a * j) * r, m22 = (a * f - b * d) * r;
    const tx = e[12], ty = e[13], tz = e[14];
    return [m00, m10, m20, 0, m01, m11, m21, 0, m02, m12, m22, 0, -(m00 * tx + m01 * ty + m02 * tz), -(m10 * tx + m11 * ty + m12 * tz), -(m20 * tx + m21 * ty + m22 * tz), 1];
  }

  // ------------------------------------------------------------------ camera model (our own, so picking is exact and testable)
  const FOV = 40, TANH = Math.tan(FOV * Math.PI / 360);
  const ORTHO = {
    top: { fwd: [0, -1, 0], up: [0, 0, -1], name: 'TOP' }, bottom: { fwd: [0, 1, 0], up: [0, 0, 1], name: 'BOTTOM' },
    left: { fwd: [1, 0, 0], up: [0, 1, 0], name: 'LEFT' }, right: { fwd: [-1, 0, 0], up: [0, 1, 0], name: 'RIGHT' },
    front: { fwd: [0, 0, -1], up: [0, 1, 0], name: 'FRONT' }, back: { fwd: [0, 0, 1], up: [0, 1, 0], name: 'BACK' },
  };
  const VIEW_ORDER = ['top', 'left', 'right', 'bottom', 'front', 'back', 'persp'];
  function canvasSize() { const c = S.vp && S.vp.canvas; return { W: Math.max(50, (c && (c.clientWidth || S.vp.w)) || 800), H: Math.max(50, (c && (c.clientHeight || S.vp.h)) || 600) }; }
  function persp(target, yaw, pitch, dist) {
    const cp = Math.cos(pitch), off = [Math.sin(yaw) * cp * dist, Math.sin(pitch) * dist, Math.cos(yaw) * cp * dist];
    const pos = add(target, off), fwd = norm(mul(off, -1)), right = norm(cross(fwd, [0, 1, 0])), up = cross(right, fwd);
    const { W, H } = canvasSize();
    return { persp: true, pos, fwd, right, up, W, H, aspect: W / H, half: 0 };
  }
  function ortho(view, st) {
    const d = ORTHO[view], right = norm(cross(d.fwd, d.up)), up = d.up;
    const pos = add(add(mul(right, st.cx), mul(up, st.cy)), mul(d.fwd, -30));
    const { W, H } = canvasSize();
    return { persp: false, pos, fwd: d.fwd, right, up, W, H, aspect: W / H, half: st.half };
  }
  // camera used by the plain (non quick) studio viewport, so face / point clicking works there too
  function vpBasis() { const vp = S.vp; return persp(vp.target, vp.yaw, vp.pitch, vp.dist); }
  function project(b, p) { // -> {x,y} in pixels (canvas relative), z = depth along the view direction
    const d = sub(p, b.pos), x = dot(d, b.right), y = dot(d, b.up), z = dot(d, b.fwd);
    let nx, ny;
    if (b.persp) { const zz = Math.max(z, 1e-4); nx = x / (zz * TANH * b.aspect); ny = y / (zz * TANH); }
    else { nx = x / (b.half * b.aspect); ny = y / b.half; }
    return { x: (nx * 0.5 + 0.5) * b.W, y: (0.5 - ny * 0.5) * b.H, z };
  }
  function ray(b, px, py) {
    const nx = px / b.W * 2 - 1, ny = 1 - py / b.H * 2;
    if (b.persp) return { o: b.pos, d: norm(add(add(b.fwd, mul(b.right, nx * TANH * b.aspect)), mul(b.up, ny * TANH))) };
    return { o: add(add(b.pos, mul(b.right, nx * b.half * b.aspect)), mul(b.up, ny * b.half)), d: b.fwd };
  }
  function rayTri(r, a, b, c) { // Moller-Trumbore, two sided -> t or -1
    const e1 = sub(b, a), e2 = sub(c, a), p = cross(r.d, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-12) return -1;
    const inv = 1 / det, t0 = sub(r.o, a), u = dot(t0, p) * inv; if (u < 0 || u > 1) return -1;
    const q = cross(t0, e1), v = dot(r.d, q) * inv; if (v < 0 || u + v > 1) return -1;
    const t = dot(e2, q) * inv; return t > 1e-5 ? t : -1;
  }
  function rayFace(r, wv, f) { let best = -1; for (let k = 1; k < f.length - 1; k++) { const t = rayTri(r, wv[f[0]], wv[f[k]], wv[f[k + 1]]); if (t > 0 && (best < 0 || t < best)) best = t; } return best; }
  function rayPlane(r, p0, n) { const dn = dot(r.d, n); if (Math.abs(dn) < 1e-7) return null; const t = dot(sub(p0, r.o), n) / dn; return add(r.o, mul(r.d, t)); }
  function segDist(px, py, a, b) { // pixel distance from point to segment a-b (screen points), plus t along it
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 < 1e-9 ? 0 : clamp(((px - a.x) * dx + (py - a.y) * dy) / l2, 0, 1);
    return { d: Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t)), t };
  }

  // ------------------------------------------------------------------ preview mesh bookkeeping
  function findMesh(partId, primId) {
    const p = S.preview; if (!p || !p.rig) return null; let found = null;
    p.rig.root.traverse(o => { if (!found && o.isMesh && o.userData && o.userData.primId === primId && o.userData.partId === partId && !o.userData.mirrored) found = o; });
    return found;
  }
  function makeEntry(part, prim, mesh) {
    const e = Array.from(mat(mesh.matrixWorld)), pe = mesh.parent ? Array.from(mat(mesh.parent.matrixWorld)) : IDENT.slice();
    let verts, faces;
    if (prim.type === 'mesh') { verts = prim.verts; faces = prim.faces; }
    else { const u = M.fromPrim(Object.assign({}, prim, { size: [1, 1, 1], scale: 1 })); verts = u.verts; faces = u.faces; }
    const edges = [], seen = new Set();
    faces.forEach((f, fi) => { for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length], k = a < b ? a + '_' + b : b + '_' + a; if (!seen.has(k)) { seen.add(k); edges.push({ a, b, fi, ei: i }); } } });
    return { prim, mesh, e, inv: affInv(e), pinv: affInv(pe), verts, faces, edges, wv: verts.map(v => xf(e, v)), isMesh: prim.type === 'mesh' };
  }
  // an added part (type 'part') is a group of meshes: give it a box-shaped stand-in (its bounds in the group's own space) so it can be hovered, picked and moved
  function makePartEntry(part, prim, grp) {
    const inv = new THREE.Matrix4().copy(grp.matrixWorld).invert();
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let any = false;
    grp.traverse(m => {
      if (!m.isMesh || !m.geometry) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox; if (!bb) return;
      const mm = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
      for (let i = 0; i < 8; i++) {
        const v = new THREE.Vector3(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(mm);
        lo[0] = Math.min(lo[0], v.x); lo[1] = Math.min(lo[1], v.y); lo[2] = Math.min(lo[2], v.z); hi[0] = Math.max(hi[0], v.x); hi[1] = Math.max(hi[1], v.y); hi[2] = Math.max(hi[2], v.z); any = true;
      }
    });
    if (!any) { lo[0] = lo[1] = lo[2] = -0.1; hi[0] = hi[1] = hi[2] = 0.1; }
    const stand = Object.assign({}, prim, { type: 'box', size: [1, 1, 1], scale: 1 });
    const en = makeEntry(part, stand, grp);
    const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], d = [Math.max(0.02, hi[0] - lo[0]), Math.max(0.02, hi[1] - lo[1]), Math.max(0.02, hi[2] - lo[2])];
    en.verts = en.verts.map(v => [v[0] * d[0] + c[0], v[1] * d[1] + c[1], v[2] * d[2] + c[2]]);
    en.wv = en.verts.map(v => xf(en.e, v));
    en.prim = prim; en.isMesh = false; en.isPart = true;
    return en;
  }
  function pickFace(part, prim, ev) { // used by the point editor: which face of this prim is under the mouse?
    const mesh = findMesh(part.id, prim.id); if (!mesh || prim.type !== 'mesh') return -1;
    mesh.parent && mesh.parent.updateMatrixWorld && S.preview.rig.root.updateMatrixWorld(true);
    const en = makeEntry(part, prim, mesh), c = S.vp.canvas.getBoundingClientRect(), r = ray(vpBasis(), ev.clientX - c.left, ev.clientY - c.top);
    let best = -1, bt = 1e9; en.faces.forEach((f, fi) => { const t = rayFace(r, en.wv, f); if (t > 0 && t < bt) { bt = t; best = fi; } });
    return best;
  }
  function pickVertex(part, prim, ev, radius) {
    const mesh = findMesh(part.id, prim.id); if (!mesh || prim.type !== 'mesh') return -1;
    S.preview.rig.root.updateMatrixWorld(true);
    const en = makeEntry(part, prim, mesh), c = S.vp.canvas.getBoundingClientRect(), b = vpBasis(), px = ev.clientX - c.left, py = ev.clientY - c.top;
    let best = -1, bd = radius || 18; en.wv.forEach((w, k) => { const s = project(b, w); if (s.z > 0) { const d = Math.hypot(s.x - px, s.y - py); if (d < bd) { bd = d; best = k; } } });
    return best;
  }
  function toMesh(prim) {
    const m = M.fromPrim(prim);
    Object.assign(prim, { type: 'mesh', verts: m.verts, faces: m.faces, size: [1, 1, 1], scale: 1 });
    delete prim.seg; delete prim.taper; delete prim.tex; delete prim.faceTarget;
  }
  A.Q = { project, ray, rayFace, vpBasis, pickFace, pickVertex, toMesh, affInv, makeEntry, findMesh };

  // ================================================================== the screen
  A.registerScreen('quick', (params) => {
    const scr = { title: 'Quick edit' };
    const part = params.part, skelDef = CharRig.getSkeleton(params.skel), slot = CharRig.getSlot(skelDef, params.slot.id || params.slot);
    const base = clone(params.base); CharRig.normalizeChar(base);
    scr.colorCtx = () => base;
    scr.noStickNav = true;

    const MODES = ['point', 'face', 'edge', 'object', 'paint'];
    const MODE_LABEL = { point: 'POINT', face: 'FACE', edge: 'EDGE', object: 'OBJECT', paint: 'PAINT' };
    let view = 'persp', mode = 'object', entries = [], hov = null, hovKey = '', sel = null, activePid = params.primId || null;
    let cursor = { x: 200, y: 200 }, cursorIn = true, mouseLeft = false, midDrag = null, crossPrev = false, drag = null, dirty = true, ov = null;
    const undoStack = [], redoStack = [];
    let bev = null, painting = false, paintCtl = null, renderWire = false, wireBtn = null;
    const z = slot.zoom || {}, tgt0 = [0, z.y || 0.85, 0];
    const P = { target: tgt0.slice(), yaw: 0.6, pitch: 0.3, dist: Math.max(1.2, (z.d || 2.4) * 0.9) };
    const O = {}; for (const k of Object.keys(ORTHO)) { const d = ORTHO[k], r = norm(cross(d.fwd, d.up)); O[k] = { cx: dot(tgt0, r), cy: dot(tgt0, d.up), half: Math.max(0.35, (z.d || 2.4) * 0.45) }; }
    let pcam = null, ocam = null, hud = null, curEl = null, hintEl = null;
    let badge = null, badgeKey = '', refAdj = false, refDrag = null, refBtn = null, refPanel = null, refBackdropOn = false;

    // ---------------------------------------------------------------- camera
    const basis = () => (view === 'persp' ? persp(P.target, P.yaw, P.pitch, P.dist) : ortho(view, O[view]));
    function ensureCams() {
      if (pcam) return;
      pcam = new THREE.PerspectiveCamera(FOV, 1, 0.05, 80);
      ocam = THREE.OrthographicCamera ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 120) : pcam;
    }
    scr.updateCamera = () => {
      ensureCams(); const b = basis(), cam = b.persp ? pcam : ocam;
      cam.position.set(b.pos[0], b.pos[1], b.pos[2]); cam.up.set(b.up[0], b.up[1], b.up[2]);
      if (b.persp) { cam.aspect = b.aspect; } else { cam.left = -b.half * b.aspect; cam.right = b.half * b.aspect; cam.top = b.half; cam.bottom = -b.half; }
      cam.lookAt(b.pos[0] + b.fwd[0], b.pos[1] + b.fwd[1], b.pos[2] + b.fwd[2]);
      cam.updateProjectionMatrix && cam.updateProjectionMatrix(); cam.updateMatrixWorld && cam.updateMatrixWorld();
      scr.camera = cam;
    };
    scr.onResize = () => { dirty = true; };
    function setView(v) {
      view = v; scr.updateCamera(); dirty = true; hovKey = '';
      if (refAdj && !A.ref.has(refE())) { refAdj = false; refDrag = null; } // each view has its own picture
      applyFade(); updateHud(); fillRefPanel(); A.toast(view === 'persp' ? 'Perspective view' : ORTHO[view].name + ' view', 900);
    }
    function nextView() { setView(VIEW_ORDER[(VIEW_ORDER.indexOf(view) + 1) % VIEW_ORDER.length]); }
    function pan(dx, dy) { // in "fractions of the view": +dx moves the camera right, +dy up
      if (view === 'persp') { const b = basis(), k = P.dist * 0.9; P.target = add(P.target, add(mul(b.right, dx * k), mul(b.up, dy * k))); }
      else { const st = O[view]; st.cx += dx * st.half * 2; st.cy += dy * st.half * 2; }
      dirty = true;
    }
    function zoomBy(f) { if (view === 'persp') P.dist = clamp(P.dist * f, 0.4, 20); else O[view].half = clamp(O[view].half * f, 0.08, 12); dirty = true; }
    function orbit(dyaw, dpitch) { P.yaw -= dyaw; P.pitch = clamp(P.pitch + dpitch, -1.45, 1.45); dirty = true; }
    function fpsLook(dyaw, dpitch) { // turn on the spot: keep the eye where it is
      const b = persp(P.target, P.yaw, P.pitch, P.dist), eye = b.pos;
      P.yaw -= dyaw; P.pitch = clamp(P.pitch + dpitch, -1.45, 1.45);
      const cp = Math.cos(P.pitch); P.target = sub(eye, [Math.sin(P.yaw) * cp * P.dist, Math.sin(P.pitch) * P.dist, Math.cos(P.yaw) * cp * P.dist]); dirty = true;
    }
    function fpsMove(side, fwdAmt) { const b = persp(P.target, P.yaw, P.pitch, P.dist); P.target = add(P.target, add(mul(b.right, side), mul(b.fwd, fwdAmt))); dirty = true; }

    // ---------------------------------------------------------------- geometry cache (rebuilt after every preview rebuild)
    function refreshEntries() {
      entries = []; const rig = S.preview && S.preview.rig; if (!rig) return;
      rig.root.updateMatrixWorld(true);
      rig.root.traverse(o => {
        if (!o.userData || o.userData.partId !== part.id || !o.userData.primId || o.userData.mirrored) return;
        const prim = part.prims.find(q => q.id === o.userData.primId); if (!prim) return;
        if (o.isMesh) entries.push(makeEntry(part, prim, o));
        else if (prim.type === 'part') { const en = makePartEntry(part, prim, o); if (en) entries.push(en); }   // an added part / imported voxel object: selectable as one block
      });
      dirty = true; hovKey = '';
    }
    function applyWire(rig) { rig = rig || (S.preview && S.preview.rig); if (!rig || !rig._mats) return; for (const m of rig._mats) { if (m.wireframe !== renderWire) { m.wireframe = renderWire; m.needsUpdate = true; } } }
    function toggleWire(quiet) {
      renderWire = !renderWire; applyWire(); if (wireBtn) { wireBtn.classList.toggle('on', renderWire); wireBtn.textContent = renderWire ? '▦ Wireframe' : '◼ Rendered'; }
      dirty = true; if (!quiet) A.toast(renderWire ? 'Wireframe view' : 'Rendered view', 900);
    }
    scr.afterRebuild = (rig) => {
      if (S.preview) S.preview.still = true;
      CharRig.resetBones(rig); refreshEntries(); applyFade(); applyWire(rig);
    };

    // ---------------------------------------------------------------- reference image: one per view, locked to that view's pan / zoom
    // The picture sits on a plane (ortho views: the plane of the view through the origin; perspective: the plane the camera was
    // looking at when the picture was placed) so panning, zooming and - in perspective - orbiting all carry it along.
    const refE = () => A.ref.entry(view);
    const viewName = () => (view === 'persp' ? 'PERSPECTIVE' : ORTHO[view].name);
    function refPlane() {
      const e = refE();
      if (view === 'persp') return e.plane || (e.plane = { o: P.target.slice(), r: basis().right.slice(), u: basis().up.slice() });
      const d = ORTHO[view]; return { o: [0, 0, 0], r: norm(cross(d.fwd, d.up)), u: d.up };
    }
    function refInit() { // first placement or reset: centred on what is on screen, about 80% of the view wide
      const e = refE(); if (!A.ref.has(e)) return;
      const b = basis(), asp = A.ref.aspect(e);
      if (view === 'persp') { e.plane = { o: P.target.slice(), r: b.right.slice(), u: b.up.slice() }; e.x = 0; e.y = 0; }
      else { e.x = O[view].cx; e.y = O[view].cy; }
      const vw = b.persp ? 2 * TANH * b.aspect * P.dist : 2 * b.half * b.aspect, vh = vw / b.aspect;
      e.w = Math.min(vw * 0.8, vh * 0.85 / asp); e.placed = true;
    }
    function refCorners() {
      const e = refE(); if (!A.ref.has(e)) return null; if (!e.placed) refInit();
      const pl = refPlane(), b = basis(), hw = e.w / 2, hh = e.w * A.ref.aspect(e) / 2;
      const pt = (sx, sy) => { const s = project(b, add(add(pl.o, mul(pl.r, e.x + sx * hw)), mul(pl.u, e.y + sy * hh))); return b.persp && s.z < 0.05 ? null : [s.x, s.y]; };
      const c = [pt(-1, 1), pt(1, 1), pt(1, -1), pt(-1, -1)];
      return c.every(Boolean) ? c : null;
    }
    function refSync() {
      const e = refE(), has = A.ref.has(e);
      A.ref.place(e, has ? refCorners() : null);
      if (has !== refBackdropOn) { refBackdropOn = has; A.ref.backdrop(has); }
    }
    function applyFade() { const e = refE(); A.ref.fade(S.preview && S.preview.rig, A.ref.has(e) ? e.alpha : 1); }
    function refHit() { // where the cursor touches the picture's plane, in plane coordinates
      const pl = refPlane(), b = basis(), hit = rayPlane(ray(b, cursor.x, cursor.y), pl.o, cross(pl.r, pl.u));
      return hit ? { x: dot(sub(hit, pl.o), pl.r), y: dot(sub(hit, pl.o), pl.u) } : null;
    }
    function refScale(f) { // about the cursor, so the spot under it stays put
      const e = refE(); if (!A.ref.has(e)) return;
      const nf = clamp(e.w * f, 0.02, 80) / e.w, h = refHit(); e.w *= nf;
      if (h) { e.x = h.x + (e.x - h.x) * nf; e.y = h.y + (e.y - h.y) * nf; }
    }
    function setRefAdj(on) {
      if (on && !A.ref.has(refE())) return A.toast('Load a reference image for this view first', 1600);
      if (on) { if (drag) pressUp(); if (bev) return; }
      refAdj = !!on; refDrag = null; hov = null; hovKey = ''; dirty = true; updateHud(); fillRefPanel();
      A.toast(refAdj ? 'Reference image: drag to move it, wheel / L2 R2 to scale it, ○ when done' : 'Reference image locked to the view', 2200);
    }
    function loadRef() { A.toast('Choose an image file…', 1200); A.ref.pick(refE(), () => { refInit(); applyFade(); fillRefPanel(); A.toast('Reference image set for the ' + viewName() + ' view', 1800); }); }
    function setAlpha(a) { const e = refE(); e.alpha = clamp(Math.round(a * 100) / 100, 0.1, 1); applyFade(); }
    function removeRef() { setRefAdj(false); A.ref.clear(refE()); applyFade(); fillRefPanel(); refSync(); }
    function fillRefPanel() {
      if (!refPanel) return;
      const e = refE(), has = A.ref.has(e); refPanel.textContent = '';
      const btn = (label, fn, cls) => h('div', { class: 'cs-rbtn' + (cls ? ' ' + cls : ''), onclick: fn }, label);
      refPanel.appendChild(h('div', { class: 'cs-rhead' }, 'Reference image — ' + viewName() + ' view'));
      if (!has) {
        refPanel.appendChild(h('div', null, 'A picture to trace over. It sits behind the model in this view only, follows pan / zoom, and is never saved.'));
        refPanel.appendChild(btn('📂 Load image…', loadRef));
      } else {
        refPanel.appendChild(h('div', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:230px' }, e.name));
        refPanel.appendChild(btn(refAdj ? '✔ Done moving / scaling' : '✥ Move / scale image', () => setRefAdj(!refAdj), refAdj ? 'on' : ''));
        const val = h('span', { style: 'min-width:34px;text-align:right' }, Math.round(e.alpha * 100) + '%');
        const rng = h('input', { type: 'range', min: 10, max: 100, step: 5, value: Math.round(e.alpha * 100) });
        rng.addEventListener('input', () => { setAlpha(rng.value / 100); val.textContent = Math.round(e.alpha * 100) + '%'; });
        rng.addEventListener('change', () => rng.blur());
        refPanel.appendChild(h('div', { class: 'cs-rrow' }, h('label', null, 'Model opacity'), rng, val));
        refPanel.appendChild(h('div', { class: 'cs-rrow' }, btn('⟲ Reset position', () => { refInit(); }), btn('📂 Replace…', loadRef)));
        refPanel.appendChild(btn('🗑 Remove image', removeRef));
      }
      if (refBtn) refBtn.classList.toggle('on', has);
    }
    function viewMenu() { // △ over empty space: view settings (reference image)
      const e = refE(), has = A.ref.has(e), title = viewName() + ' view — reference image';
      if (!has) return A.menuModal(title, [{ key: 'cross', label: 'Load a reference image…', run: loadRef }, { key: 'square', label: renderWire ? 'Switch to rendered view' : 'Switch to wireframe view', run: () => toggleWire() }, { key: 'circle', label: 'Cancel' }], { note: 'A picture to trace over, shown behind the model in this view only.' });
      A.menuModal(title, [
        { key: 'cross', label: refAdj ? 'Stop moving / scaling the image' : 'Move / scale the image', run: () => setRefAdj(!refAdj) },
        { key: 'l1', label: 'Model opacity −10%   (now ' + Math.round(e.alpha * 100) + '%)', run: () => { setAlpha(e.alpha - 0.1); fillRefPanel(); viewMenu(); } },
        { key: 'r1', label: 'Model opacity +10%', run: () => { setAlpha(e.alpha + 0.1); fillRefPanel(); viewMenu(); } },
        { key: 'square', label: 'Reset image position', run: () => refInit() },
        { key: 'triangle', label: 'Load a different image…', run: loadRef },
        { key: 'l2', label: 'Remove the image', danger: true, run: removeRef },
        { key: 'r2', label: renderWire ? 'Switch to rendered view' : 'Switch to wireframe view', run: () => toggleWire() },
        { key: 'circle', label: 'Cancel' }]);
    }
    const entryOf = (pid) => entries.find(en => en.prim.id === pid) || null;
    const candidates = () => { const m = entries.filter(en => en.isMesh); const a = activePid && m.find(en => en.prim.id === activePid); return a ? [a] : m; };

    // ---------------------------------------------------------------- undo
    const snap = () => JSON.stringify(part.prims);
    function pushUndo(s) { undoStack.push(s || snap()); if (undoStack.length > 60) undoStack.shift(); redoStack.length = 0; }
    function restore(s) { part.prims = JSON.parse(s); sel = null; A.rebuildPreview(); }
    function undo() { if (!undoStack.length) return A.toast('Nothing to undo', 800); redoStack.push(snap()); restore(undoStack.pop()); }
    function redo() { if (!redoStack.length) return A.toast('Nothing to redo', 800); undoStack.push(snap()); restore(redoStack.pop()); }
    function commit() { part.prims.forEach(p => { if (p.type === 'mesh') { p.verts = p.verts.map(v => v.map(x => Math.round(x * 10000) / 10000)); } }); params.onChange && params.onChange(); A.rebuildPreview(); }

    // ---------------------------------------------------------------- hover
    function computeHover() {
      let nh = null;
      if (cursorIn) {
        const b = basis(), px = cursor.x, py = cursor.y;
        if (mode === 'object' || mode === 'face' || mode === 'paint') {
          const r = ray(b, px, py); let bt = 1e9;
          for (const en of (mode === 'face' ? candidates() : mode === 'paint' ? entries.filter(q => !q.isPart) : entries)) en.faces.forEach((f, fi) => { const t = rayFace(r, en.wv, f); if (t > 0 && t < bt) { bt = t; nh = mode !== 'object' ? { kind: 'face', pid: en.prim.id, fi } : { kind: 'object', pid: en.prim.id }; } });
        } else if (mode === 'point') {
          let bd = 14;
          for (const en of candidates()) en.wv.forEach((w, vi) => { const s = project(b, w); if (s.z > 0) { const d = Math.hypot(s.x - px, s.y - py); if (d < bd) { bd = d; nh = { kind: 'point', pid: en.prim.id, vi }; } } });
          if (!nh) { // no point near: maybe the cursor is on the line between two points (square inserts a point there)
            let ed = 7;
            for (const en of candidates()) for (const ge of en.edges) {
              const sa = project(b, en.wv[ge.a]), sb = project(b, en.wv[ge.b]); if (sa.z <= 0 || sb.z <= 0) continue;
              const r = segDist(px, py, sa, sb); if (r.d < ed && r.t > 0.03 && r.t < 0.97) { ed = r.d; nh = { kind: 'edgepoint', pid: en.prim.id, a: ge.a, b: ge.b, t: r.t }; }
            }
          }
        } else if (mode === 'edge') {
          let ed = 9;
          for (const en of candidates()) for (const ge of en.edges) {
            const sa = project(b, en.wv[ge.a]), sb = project(b, en.wv[ge.b]); if (sa.z <= 0 || sb.z <= 0) continue;
            const r = segDist(px, py, sa, sb); if (r.d < ed) { ed = r.d; nh = { kind: 'edge', pid: en.prim.id, a: ge.a, b: ge.b }; }
          }
        }
      }
      const key = JSON.stringify(nh); if (key !== hovKey) { hovKey = key; hov = nh; dirty = true; updateHud(); }
    }

    // ---------------------------------------------------------------- overlay (what is highlighted)
    function clearOv() { if (!ov) return; S.vp.group.remove(ov); ov.traverse(o => { o.geometry && o.geometry.dispose && o.geometry.dispose(); o.material && o.material.dispose && o.material.dispose(); }); ov = null; }
    function worldPerPx(b, p) { return b.persp ? 2 * TANH * Math.max(0.1, dot(sub(p, b.pos), b.fwd)) / b.H : 2 * b.half / b.H; }
    function drawOverlay() {
      clearOv(); ov = new THREE.Group(); const b = basis();
      const lines = (pairs, color) => { if (!pairs.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pairs, 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: false })); l.renderOrder = 20; ov.add(l); };
      const cube = (p, px, color) => { const s = worldPerPx(b, p) * px; const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial({ color, depthTest: false })); m.position.set(p[0], p[1], p[2]); m.renderOrder = 30; ov.add(m); };
      const fill = (en, fi, color, op) => {
        const f = en.faces[fi], pos = []; f.forEach(i => pos.push(...en.wv[i])); const idx = []; for (let k = 1; k < f.length - 1; k++) idx.push(0, k, k + 1);
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthTest: false, side: 2 })); m.renderOrder = 15; ov.add(m);
        const pr = []; for (let i = 0; i < f.length; i++) pr.push(...en.wv[f[i]], ...en.wv[f[(i + 1) % f.length]]); lines(pr, color);
      };
      const wire = (en, color) => { const pr = []; for (const ge of en.edges) pr.push(...en.wv[ge.a], ...en.wv[ge.b]); lines(pr, color); };
      const HOV = 0xfbbf24, SEL = 0xf97316, WIRE = 0x7dd3fc, PT = 0x22d3ee;
      if (mode === 'object') {
        if (hov && hov.kind === 'object') { const en = entryOf(hov.pid); en && wire(en, HOV); }
        if (sel && sel.pid) { const en = entryOf(sel.pid); en && wire(en, SEL); }
      } else {
        if (mode !== 'paint') for (const en of candidates()) wire(en, WIRE);
        const H = hov, Sl = sel;
        if (mode === 'point') {
          for (const en of candidates()) en.wv.forEach((w, vi) => { if (!((H && H.kind === 'point' && H.pid === en.prim.id && H.vi === vi) || (Sl && Sl.kind === 'point' && Sl.pid === en.prim.id && Sl.vi === vi))) cube(w, 5, PT); });
          if (H && H.kind === 'point') { const en = entryOf(H.pid); en && cube(en.wv[H.vi], 10, HOV); }
          if (H && H.kind === 'edgepoint') { const en = entryOf(H.pid); if (en) { lines([...en.wv[H.a], ...en.wv[H.b]], HOV); cube(lerp(en.wv[H.a], en.wv[H.b], H.t), 9, HOV); } }
          if (Sl && Sl.kind === 'point') { const en = entryOf(Sl.pid); en && cube(en.wv[Sl.vi], 10, SEL); }
        } else if (mode === 'edge') {
          if (H && H.kind === 'edge') { const en = entryOf(H.pid); if (en) { lines([...en.wv[H.a], ...en.wv[H.b]], HOV); cube(en.wv[H.a], 6, HOV); cube(en.wv[H.b], 6, HOV); } }
          if (Sl && Sl.kind === 'edge') { const en = entryOf(Sl.pid); if (en) { lines([...en.wv[Sl.a], ...en.wv[Sl.b]], SEL); cube(en.wv[Sl.a], 6, SEL); cube(en.wv[Sl.b], 6, SEL); } }
        } else if (mode === 'paint') {
          if (H && H.kind === 'face') { const en = entryOf(H.pid); en && fill(en, H.fi, 0x22d3ee, 0.25); }
        } else if (mode === 'face') {
          if (H && H.kind === 'face') { const en = entryOf(H.pid); en && fill(en, H.fi, HOV, 0.35); }
          if (Sl && Sl.kind === 'face') { const en = entryOf(Sl.pid); en && en.faces[Sl.fi] && fill(en, Sl.fi, SEL, 0.45); }
        }
      }
      S.vp.group.add(ov); dirty = false;
    }

    // ---------------------------------------------------------------- selection + dragging
    function validSel() {
      if (!sel) return;
      const en = entryOf(sel.pid); if (!en) { sel = null; return; }
      if ((sel.kind === 'point' && !en.verts[sel.vi]) || (sel.kind === 'face' && !en.faces[sel.fi]) || (sel.kind === 'edge' && (!en.verts[sel.a] || !en.verts[sel.b]))) sel = null;
    }
    function elementCenter(en, s) {
      if (s.kind === 'object') { const c = [0, 0, 0]; en.wv.forEach(w => { c[0] += w[0]; c[1] += w[1]; c[2] += w[2]; }); return mul(c, 1 / Math.max(1, en.wv.length)); }
      if (s.kind === 'point') return en.wv[s.vi];
      if (s.kind === 'edge') return lerp(en.wv[s.a], en.wv[s.b], 0.5);
      const f = en.faces[s.fi], c = [0, 0, 0]; f.forEach(i => { const w = en.wv[i]; c[0] += w[0]; c[1] += w[1]; c[2] += w[2]; }); return mul(c, 1 / f.length);
    }
    function pressDown() {
      if (S.modal || bev) return;
      if (mode === 'paint') {
        if (hov && hov.pid) {
          const hp = part.prims.find(q => q.id === hov.pid);
          // a shape that is still a box / plane / ... (e.g. the second plane of a part) becomes an editable mesh the first time it is clicked, so every shape can be painted
          if (hp && hp.type !== 'mesh' && hp.type !== 'part') { pushUndo(); toMesh(hp); activePid = hp.id; commit(); A.toast('"' + hp.id + '" converted to an editable mesh - click again to paint it', 2200); return; }
          activePid = hov.pid;
        }
        painting = true; paintCtl.down(); return;
      }
      if (hov && hov.kind !== 'edgepoint') { sel = Object.assign({}, hov); activePid = hov.pid; }
      else if (hov && hov.kind === 'edgepoint') { sel = null; A.toast('Press ◻ to insert a point on this line', 1200); }
      else sel = null;
      dirty = true; updateHud();
      if (!sel) return;
      const en = entryOf(sel.pid); if (!en) return;
      const b = basis(), anchor = elementCenter(en, sel), hit0 = rayPlane(ray(b, cursor.x, cursor.y), anchor, b.fwd);
      if (!hit0) return;
      const st = { before: snap(), hit0, anchor, nrm: b.fwd, pid: sel.pid, kind: sel.kind, moved: false, last: null };
      if (sel.kind === 'object') st.pos0 = (en.prim.pos || [0, 0, 0]).slice();
      else if (sel.kind === 'point') st.idx = [sel.vi];
      else if (sel.kind === 'edge') st.idx = [sel.a, sel.b];
      else st.idx = Array.from(new Set(en.faces[sel.fi]));
      if (st.idx) st.p0 = st.idx.map(i => en.verts[i].slice());
      drag = st;
    }
    function dragMove() {
      if (!drag) return; const en = entryOf(drag.pid); if (!en) return;
      const b = basis(), hit = rayPlane(ray(b, cursor.x, cursor.y), drag.anchor, drag.nrm); if (!hit) return;
      const dW = sub(hit, drag.hit0), key = dW.map(v => Math.round(v * 5000)).join(',');
      if (key === drag.last) return; drag.last = key;
      if (drag.kind === 'object') {
        const dl = xfDir(en.pinv, dW); en.prim.pos = drag.pos0.map((v, i) => Math.round((v + dl[i]) * 10000) / 10000);
      } else {
        const dl = xfDir(en.inv, dW); const prim = en.prim;
        drag.idx.forEach((vi, k) => { prim.verts[vi] = [drag.p0[k][0] + dl[0], drag.p0[k][1] + dl[1], drag.p0[k][2] + dl[2]]; });
      }
      drag.moved = true; commit();
    }
    function pressUp() {
      if (painting) { painting = false; paintCtl.up(); return; }
      if (!drag) return;
      if (drag.moved) pushUndo(drag.before);
      drag = null; hovKey = ''; dirty = true;
    }

    // ---------------------------------------------------------------- structural edits (menu)
    function meshOf(en) { return { verts: en.prim.verts, faces: en.prim.faces }; }
    function store(en, m) { en.prim.verts = m.verts; en.prim.faces = m.faces; }
    function edit(fn) { const s = snap(); const ok = fn(); if (ok === false) return false; pushUndo(s); commit(); return true; }
    function newId(base) { let n = 2, id = base.replace(/\d+$/, '') + n; while (part.prims.some(p => p.id === id)) id = base.replace(/\d+$/, '') + (++n); return id; }
    function weld(en, vi) {
      const m = meshOf(en); let best = -1, bd = 1e9;
      m.verts.forEach((v, k) => { if (k !== vi) { const d = len(sub(v, m.verts[vi])); if (d < bd) { bd = d; best = k; } } });
      if (best < 0) return false;
      m.faces = m.faces.map(f => { const g = f.map(i => (i === vi ? best : i)); return g.filter((i, k) => i !== g[(k + 1) % g.length]); }).filter(f => f.length >= 3);
      if (!m.faces.length) return false;
      M.removeUnused(m); store(en, m); return true;
    }
    function menuFor(target) {
      const en = entryOf(target.pid); if (!en) return;
      const E = (fn, after) => () => { if (edit(fn) && after) after(); };
      const k = target.kind;
      if (k === 'object') {
        const pr = en.prim;
        A.menuModal('Object "' + pr.id + '"', [
          { key: 'cross', label: 'Duplicate', run: E(() => { const c = clone(pr); c.id = newId(pr.id); c.pos = (c.pos || [0, 0, 0]).map((v, i) => (i === 0 ? v + 0.06 : v)); part.prims.splice(part.prims.indexOf(pr) + 1, 0, c); activePid = c.id; sel = { kind: 'object', pid: c.id }; }) },
          { key: 'square', label: pr.mirror ? 'Stop mirroring' : 'Mirror to the other side', run: E(() => { pr.mirror = pr.mirror ? undefined : true; }) },
          { key: 'triangle', label: 'Change colour…', run: () => A.pickColor(pr.color || '@accent', true, (v) => { edit(() => { pr.color = v; }); }) },
          { key: 'l1', label: pr.type === 'mesh' ? 'Already an editable mesh' : 'Convert to editable mesh', run: () => { if (pr.type === 'mesh') return; const go = () => edit(() => { toMesh(pr); }); pr.tex && pr.tex.png ? A.confirmModal('Converting resets the painted texture of this shape. Continue?', go) : go(); } },
          { key: 'r1', label: 'Delete', danger: true, run: E(() => { if (part.prims.length < 2) { A.toast('A part needs at least one shape'); return false; } part.prims.splice(part.prims.indexOf(pr), 1); sel = null; activePid = part.prims[0] && part.prims[0].id; }) },
          { key: 'circle', label: 'Cancel' }]);
      } else if (k === 'point') {
        A.menuModal('Point ' + target.vi, [
          { key: 'cross', label: 'Delete point (and the faces using it)', danger: true, run: E(() => { const m = meshOf(en); if (!M.deleteVertex(m, target.vi)) { A.toast('A shape needs at least one face'); return false; } store(en, m); sel = null; }) },
          { key: 'square', label: 'Type in a position…', run: () => A.prompt('Position  x y z', en.prim.verts[target.vi].map(v => Math.round(v * 1000) / 1000).join(' '), (v) => { const t = String(v).trim().split(/\s+/).map(Number); if (t.length >= 3 && t.every(x => !isNaN(x))) edit(() => { en.prim.verts[target.vi] = t.slice(0, 3); }); }) },
          { key: 'triangle', label: 'Weld to the nearest point', run: E(() => { const ok = weld(en, target.vi); if (ok) sel = null; return ok; }) },
          { key: 'circle', label: 'Cancel' }]);
      } else if (k === 'edge') {
        A.menuModal('Edge', [
          { key: 'cross', label: 'Split (new point in the middle)', run: E(() => { const g = en.edges.find(x => (x.a === target.a && x.b === target.b) || (x.a === target.b && x.b === target.a)); if (!g) return false; const m = meshOf(en), nv = M.splitEdge(m, g.fi, g.ei, 0.5); store(en, m); sel = null; mode = 'point'; sel = { kind: 'point', pid: target.pid, vi: nv }; }) },
          { key: 'square', label: 'Extrude edge', run: E(() => { const m = meshOf(en), r = M.extrudeEdge(m, target.a, target.b, 0.08); store(en, m); mode = 'edge'; sel = { kind: 'edge', pid: target.pid, a: r.verts[0], b: r.verts[1] }; A.toast('Hold ✕ on the edge to pull it out', 1800); }) },
          { key: 'triangle', label: 'Delete edge (and its faces)', danger: true, run: E(() => { const m = meshOf(en); if (!M.deleteEdge(m, target.a, target.b)) { A.toast('Can\'t delete that edge'); return false; } store(en, m); sel = null; }) },
          { key: 'circle', label: 'Cancel' }]);
      } else if (k === 'face') {
        A.menuModal('Face ' + target.fi, [
          { key: 'cross', label: 'Extrude', run: E(() => { const m = meshOf(en); const fi = M.extrudeFace(m, target.fi, 0.08); store(en, m); sel = { kind: 'face', pid: target.pid, fi }; A.toast('Hold ✕ on the face to pull it out', 1800); }) },
          { key: 'square', label: 'Bevel…  (inset / extrude / angle)', run: () => startBevel(en, target.fi) },
          { key: 'triangle', label: 'Split into smaller faces', run: E(() => { const m = meshOf(en); M.splitFace(m, target.fi); store(en, m); sel = null; }) },
          { key: 'l1', label: 'Collapse (weld all its points into one)', run: E(() => { const m = meshOf(en); if (!M.collapseFace(m, target.fi)) { A.toast('Can\'t collapse that face'); return false; } store(en, m); sel = null; }) },
          { key: 'l2', label: 'Resize / flip…', run: () => A.menuModal('Face ' + target.fi + ' — resize / flip', [
            { key: 'cross', label: 'Reduce face size', run: E(() => { const m = meshOf(en); M.scaleFace(m, target.fi, 0.8); store(en, m); }) },
            { key: 'square', label: 'Expand face size', run: E(() => { const m = meshOf(en); M.scaleFace(m, target.fi, 1.25); store(en, m); }) },
            { key: 'triangle', label: 'Flip direction', run: E(() => { const m = meshOf(en); M.flipFace(m, target.fi); store(en, m); }) },
            { key: 'circle', label: 'Back' }]) },
          { key: 'r1', label: 'Delete face', danger: true, run: E(() => { const m = meshOf(en); if (!M.deleteFace(m, target.fi)) { A.toast('A shape needs at least one face'); return false; } store(en, m); sel = null; }) },
          { key: 'circle', label: 'Cancel' }]);
      }
    }
    // ---- bevel mode: left/right = inset, up/down = extrude, L2/R2 = angle, X accepts, Circle cancels (and undoes)
    function startBevel(en, fi) {
      bev = { pid: en.prim.id, fi, base: { verts: JSON.parse(JSON.stringify(en.prim.verts)), faces: JSON.parse(JSON.stringify(en.prim.faces)) }, before: snap(), inset: 0.15, extrude: 0.1, angle: 0 };
      drag = null; hov = null; hovKey = ''; applyBevel(); updateHud();
      A.toast('Bevel: ←→ inset   ↑↓ extrude   L2/R2 angle   ✕ accept   ○ cancel', 3500);
    }
    function applyBevel() {
      const prim = part.prims.find(p => p.id === bev.pid); if (!prim) return;
      const m = { verts: JSON.parse(JSON.stringify(bev.base.verts)), faces: JSON.parse(JSON.stringify(bev.base.faces)) };
      const nf = M.bevelFace(m, bev.fi, bev.inset, bev.extrude, bev.angle);
      prim.verts = m.verts; prim.faces = m.faces; sel = { kind: 'face', pid: bev.pid, fi: nf };
      commit(); updateHud();
    }
    function bevelAdjust(dInset, dExtrude, dAngle) {
      bev.inset = clamp(Math.round((bev.inset + dInset) * 1000) / 1000, 0, 0.95);
      bev.extrude = Math.round((bev.extrude + dExtrude) * 1000) / 1000;
      bev.angle = clamp(Math.round((bev.angle + dAngle) * 10) / 10, -75, 75);
      applyBevel();
    }
    function bevelEnd(accept) {
      if (!bev) return;
      if (accept) { pushUndo(bev.before); A.toast('Bevel applied', 900); }
      else { part.prims = JSON.parse(bev.before); sel = null; A.rebuildPreview(); A.toast('Bevel cancelled', 900); }
      bev = null; hovKey = ''; dirty = true; updateHud();
    }
    function insertPoint(hv) {
      const en = entryOf(hv.pid); if (!en) return;
      const g = en.edges.find(x => (x.a === hv.a && x.b === hv.b) || (x.a === hv.b && x.b === hv.a)); if (!g) return;
      // in the face that owns the edge it may run b->a, then the parameter flips
      const f = en.faces[g.fi], flipped = f[g.ei] !== hv.a;
      edit(() => { const m = meshOf(en), nv = M.splitEdge(m, g.fi, g.ei, flipped ? 1 - hv.t : hv.t); store(en, m); sel = { kind: 'point', pid: hv.pid, vi: nv }; });
      A.toast('Point added — hold ✕ on it to move it', 1500);
    }

    // ---------------------------------------------------------------- paint mode (the tools live in charstudio_paint.js)
    paintCtl = A.Paint.create({
      hit() {
        if (!cursorIn) return null;
        const b = basis(), r = ray(b, cursor.x, cursor.y); let best = null, bt = 1e9;
        for (const en of entries) { if (en.isPart) continue; en.faces.forEach((f, fi) => { const t = rayFace(r, en.wv, f); if (t > 0 && t < bt) { bt = t; best = { en, fi }; } }); }
        if (!best) return null;
        best.local = xf(best.en.inv, add(r.o, mul(r.d, bt))); best.pid = best.en.prim.id; return best;
      },
      snapshot: snap, pushUndo: (t) => pushUndo(t),
      changed() { commit(); },
      addPrim(prim, before) { part.prims.push(prim); pushUndo(before); commit(); },
      uniqueId: newId, colorCtx: () => base, toast: (m, ms) => A.toast(m, ms),
    });

    // ---------------------------------------------------------------- modes
    function setMode(m) {
      if (m === mode) return;
      if (m !== 'object') {
        const pid = activePid || (sel && sel.pid) || (hov && hov.pid) || (part.prims[0] && part.prims[0].id), pr = part.prims.find(p => p.id === pid);
        if (!pr) return A.toast('This part has no shapes yet');
        if (pr.type !== 'mesh') {
          const go = () => { pushUndo(); toMesh(pr); activePid = pr.id; if (mode === 'paint') { painting = false; paintCtl.close(); } mode = m; sel = null; if (m === 'paint') paintCtl.open(S.ui.overlay); commit(); A.toast(MODE_LABEL[m] + ' mode  (shape converted to an editable mesh)', 1800); updateHud(); };
          if (pr.tex && pr.tex.png) return A.confirmModal('"' + pr.id + '" must become an editable mesh for ' + m + ' editing. Its painted texture will be reset. Continue?', go);
          return go();
        }
        activePid = pr.id;
      }
      if (mode === 'paint') { painting = false; paintCtl.close(); }
      mode = m; if (!sel || (sel.kind !== m)) sel = (m === 'object' && activePid) ? { kind: 'object', pid: activePid } : null;
      if (m === 'paint') { sel = null; paintCtl.open(S.ui.overlay); }
      hovKey = ''; dirty = true; updateHud(); A.toast(MODE_LABEL[m] + ' mode', 900);
    }
    const nextMode = () => setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);

    // ---------------------------------------------------------------- HUD / cursor
    // big, bold "what am I editing" badge at the top centre of the viewport
    const MODE_BADGE = {
      point: { color: '#22d3ee', text: 'Point mode', sub: 'drag points  ·  ◻ on a line adds a point' },
      edge: { color: '#a3e635', text: 'Edge mode', sub: 'drag edges  ·  △ split / extrude' },
      face: { color: '#fb923c', text: 'Face mode', sub: 'drag faces  ·  △ extrude / bevel' },
      object: { color: '#c4b5fd', text: 'Object mode', sub: 'drag whole shapes  ·  R1 for point / edge / face / paint' },
      paint: { color: '#f472b6', text: 'Paint mode', sub: 'hold ✕ / left mouse to paint  ·  pick a tool in the panel  ·  △ tools menu' },
    };
    function updateBadge() {
      if (!badge) return;
      let b = MODE_BADGE[mode], key = mode;
      if (bev) { b = { color: '#f472b6', text: 'Bevel', sub: 'inset ' + bev.inset.toFixed(2) + '   extrude ' + bev.extrude.toFixed(2) + '   angle ' + bev.angle.toFixed(0) + '°' }; key = 'bevel'; }
      else if (refAdj) { b = { color: '#fbbf24', text: 'Reference image', sub: 'drag = move  ·  wheel / L2 R2 = scale  ·  ○ done' }; key = 'ref'; }
      badge.style.color = b.color;
      if (badge._t !== b.text || badge._s !== b.sub) { badge._t = b.text; badge._s = b.sub; badge.textContent = ''; badge.appendChild(document.createTextNode(b.text)); badge.appendChild(h('small', null, b.sub)); }
      if (key !== badgeKey) { badgeKey = key; badge.style.animation = 'none'; void badge.offsetWidth; badge.style.animation = 'csPop .32s ease-out'; }
    }
    function updateHud() {
      if (!hud) return;
      updateBadge();
      const name = viewName();
      if (bev) { hud.textContent = 'BEVEL   inset ' + bev.inset.toFixed(2) + '   extrude ' + bev.extrude.toFixed(2) + '   angle ' + bev.angle.toFixed(0) + '°'; S.ui.info.textContent = '←→ inset   ↑↓ extrude   L2 / R2 angle   ✕ accept   ○ cancel (undoes)'; return; }
      if (refAdj) { hud.textContent = name + '   ·   moving the reference image'; S.ui.info.textContent = 'Drag (left mouse or hold ✕) to move the image.   Mouse wheel or L2 / R2 scales it.   ○ or right-click when done.'; return; }
      const what = hov ? (hov.kind === 'edgepoint' ? 'line — ◻ inserts a point' : hov.kind + ' ' + (hov.vi != null ? hov.vi : hov.fi != null ? hov.fi : hov.a != null ? hov.a + '–' + hov.b : hov.pid)) : '';
      hud.textContent = name + (activePid ? '   ·   ' + activePid : '') + (what ? '   ·   over: ' + what : '');
      if (mode === 'paint') { S.ui.info.textContent = 'Hold ✕ (or left mouse) on a face to paint it with the chosen tool.   △ tool menu.   R1 mode.   Start view.   T wireframe.   ○ or right-click to leave.'; return; }
      S.ui.info.textContent = 'Hold ✕ (or left mouse) on something to drag it.   △ menu.   R1 mode.   Start view.   Right-click or ○ to leave.';
    }
    function placeCursor() { if (curEl) curEl.style.transform = 'translate(' + (cursor.x - 11) + 'px,' + (cursor.y - 11) + 'px)'; }

    scr.enter = () => {
      S.ui.leftCol.style.display = 'none'; S.ui.rightCol.style.display = 'none';
      const cfg = clone(base); cfg.parts[slot.id] = part.id;
      A.setPreview(cfg, { partOverrides: { [slot.id]: part } });
      ensureCams(); scr.updateCamera();
      hud = h('div', { style: 'position:absolute;left:10px;top:8px;padding:4px 10px;background:#0b1224d9;border:1px solid #334155;border-radius:6px;color:#e2e8f0;font:600 12px sans-serif;pointer-events:none' });
      curEl = h('div', { style: 'position:absolute;left:0;top:0;width:22px;height:22px;pointer-events:none;will-change:transform' },
        h('div', { style: 'position:absolute;left:10px;top:0;width:2px;height:22px;background:#fff;box-shadow:0 0 2px #000' }),
        h('div', { style: 'position:absolute;left:0;top:10px;width:22px;height:2px;background:#fff;box-shadow:0 0 2px #000' }));
      badge = h('div', { class: 'cs-modebadge' });
      refBtn = h('div', { class: 'cs-rbtn', onclick: () => { refPanel.classList.toggle('open'); } }, '🖼 Reference image');
      refPanel = h('div', { class: 'cs-refpanel' });
      wireBtn = h('div', { class: 'cs-rbtn' + (renderWire ? ' on' : ''), title: 'T', onclick: () => toggleWire() }, renderWire ? '▦ Wireframe' : '◼ Rendered');
      const tool = h('div', { class: 'cs-reftool' }, wireBtn, refBtn, refPanel);
      S.ui.overlay.appendChild(hud); S.ui.overlay.appendChild(badge); S.ui.overlay.appendChild(tool); S.ui.overlay.appendChild(curEl);
      S.ui.info.style.top = '42px';
      const { W, H } = canvasSize(); cursor = { x: W / 2, y: H / 2 }; placeCursor();
      if (activePid && part.prims.find(p => p.id === activePid)) sel = { kind: 'object', pid: activePid };
      fillRefPanel(); updateHud();
      A.setHints([['cross', 'Hold: drag'], ['L-stick', 'Cursor'], ['triangle', 'Menu / reference image'], ['r1', 'Mode'], ['start', 'View'], ['l1', 'Hold: move camera'], ['square', 'Insert point'], ['l2', 'Zoom out'], ['r2', 'Zoom in'], ['select', 'Undo (L1: redo)'], ['r3', 'Leave']]);
    };
    scr.exit = () => {
      if (bev) bevelEnd(true); pressUp(); paintCtl.close(); if (renderWire) { renderWire = false; applyWire(); } clearOv(); hud && hud.remove(); curEl && curEl.remove(); if (S.preview) S.preview.still = false;
      A.ref.fade(S.preview && S.preview.rig, 1); A.ref.hide(); A.ref.backdrop(false); S.ui.info.style.top = '';
      params.onSelect && params.onSelect(activePid);
    };

    // ---------------------------------------------------------------- input
    scr.onContext = () => { if (refAdj) setRefAdj(false); else A.back(); };
    scr.onWheel = (e) => { if (refAdj) refScale(1 - Math.sign(e.deltaY) * 0.08); else zoomBy(1 + Math.sign(e.deltaY) * 0.1); return true; };
    function setCursorFromMouse(e) { const r = S.vp.canvas.getBoundingClientRect(); cursor.x = clamp(e.clientX - r.left, 0, r.width); cursor.y = clamp(e.clientY - r.top, 0, r.height); cursorIn = true; placeCursor(); }
    scr.onPointer = (kind, e) => {
      if (kind === 'down') {
        setCursorFromMouse(e);
        if (e.button === 0) { mouseLeft = true; }
        else if (e.button === 1) midDrag = { x: e.clientX, y: e.clientY };
        return true;
      }
      if (kind === 'move') {
        setCursorFromMouse(e);
        if (midDrag) { const dx = e.clientX - midDrag.x, dy = e.clientY - midDrag.y; midDrag.x = e.clientX; midDrag.y = e.clientY; const { W, H } = canvasSize(); if (view === 'persp') orbit(dx * 0.01, dy * 0.01); else pan(-dx / H, dy / H); }
        return true;
      }
      if (kind === 'up') { if (e.button === 0) mouseLeft = false; if (e.button === 1) midDrag = null; return true; }
      return false;
    };
    scr.onFrame = (dt, ax) => {
      if (S.modal) { if (drag || painting) pressUp(); return; }
      if (paintCtl.busy()) { scr.updateCamera(); return; } // the image mapper is open
      const l1 = A.held('l1'), { W, H } = canvasSize();
      // left stick: cursor, or camera while L1 is held
      if (l1) { // hold L1: the left stick pans up / down / left / right in EVERY view (perspective included)
        if (ax.lx || ax.ly) pan(ax.lx * dt * 0.5, -ax.ly * dt * 0.5);
        if (view === 'persp') { if (ax.rx || ax.ry) orbit(ax.rx * dt * 2.2, ax.ry * dt * 1.8); } else if (ax.ry) zoomBy(Math.exp(ax.ry * dt * 1.5));
      } else {
        if (ax.lx || ax.ly) { cursor.x = clamp(cursor.x + ax.lx * dt * 520, 0, W); cursor.y = clamp(cursor.y + ax.ly * dt * 520, 0, H); cursorIn = true; placeCursor(); }
        if (view === 'persp') { if (ax.rx || ax.ry) orbit(ax.rx * dt * 2.2, ax.ry * dt * 1.8); } else if (ax.ry) zoomBy(Math.exp(ax.ry * dt * 1.5));
      }
      // L2 / R2: zoom out / in -- or the bevel angle while bevelling. Everything you drag scales with the zoom (world units per pixel).
      const hl2 = A.held('l2'), hr2 = A.held('r2');
      if (bev) {
        if (ax.lx || ax.ly || hl2 || hr2) bevelAdjust(ax.lx * dt * 0.5, -ax.ly * dt * 0.5, ((hl2 ? -1 : 0) + (hr2 ? 1 : 0)) * dt * 45);
        scr.updateCamera(); if (dirty) drawOverlay(); return;
      }
      const down = A.held('cross') || mouseLeft;
      if (refAdj) { // moving / scaling the reference image: L2 / R2 scale it instead of zooming the view
        if (hl2 && !l1) refScale(Math.exp(-dt * 0.9)); if (hr2 && !l1) refScale(Math.exp(dt * 0.9));
        scr.updateCamera();
        const e = refE();
        if (down && !crossPrev) { const hit = refHit(); if (hit) refDrag = { h0: hit, x0: e.x, y0: e.y }; } else if (!down) refDrag = null;
        if (refDrag) { const hit = refHit(); if (hit) { e.x = refDrag.x0 + hit.x - refDrag.h0.x; e.y = refDrag.y0 + hit.y - refDrag.h0.y; } }
        crossPrev = down; refSync(); if (dirty) drawOverlay();
        return;
      }
      if (hl2 && !l1) zoomBy(Math.exp(dt * 1.3)); if (hr2 && !l1) zoomBy(Math.exp(-dt * 1.3));
      scr.updateCamera();
      refSync();
      if (!drag) computeHover();
      if (down && !crossPrev) pressDown(); else if (!down && crossPrev) pressUp();
      crossPrev = down;
      if (drag) dragMove();
      if (painting) paintCtl.move();
      if (dirty) drawOverlay();
    };
    scr.onAction = (a) => {
      if (bev) {
        if (a === 'cross') { bevelEnd(true); return true; }
        if (a === 'circle') { bevelEnd(false); return true; }
        if (a === 'left') bevelAdjust(-0.02, 0, 0); else if (a === 'right') bevelAdjust(0.02, 0, 0);
        else if (a === 'up') bevelAdjust(0, 0.02, 0); else if (a === 'down') bevelAdjust(0, -0.02, 0);
        else if (a === 'l2') bevelAdjust(0, 0, -5); else if (a === 'r2') bevelAdjust(0, 0, 5);
        return true;
      }
      if (paintCtl.busy()) { if (a === 'cross' || a === 'circle') paintCtl.mapAction(a); return true; }
      if (a === 'toggle') { toggleWire(); return true; }
      if (a === 'cross') return true; // handled as a held button in onFrame
      if (refAdj) { // moving the reference image: ○ finishes, the d-pad nudges the cursor like usual
        if (a === 'circle' || a === 'r3') { setRefAdj(false); return true; }
        if (a === 'triangle') { viewMenu(); return true; }
        if (a === 'l2' || a === 'r2' || a === 'l1') return true;
      }
      if (a === 'r3') { A.back(); return true; }
      const l1 = A.held('l1');
      if (a === 'up' || a === 'down' || a === 'left' || a === 'right') {
        const dx = a === 'left' ? -1 : a === 'right' ? 1 : 0, dy = a === 'up' ? -1 : a === 'down' ? 1 : 0;
        if (l1) pan(dx * 0.05, -dy * 0.05); else { const { W, H } = canvasSize(); cursor.x = clamp(cursor.x + dx * 10, 0, W); cursor.y = clamp(cursor.y + dy * 10, 0, H); placeCursor(); }
        return true;
      }
      if (a === 'start' || a === 'next') { nextView(); return true; }
      if (a === 'r1') { nextMode(); return true; }
      if (a === 'l1') return true;
      if (a === 'select') { if (l1) redo(); else undo(); return true; }
      if (a === 'l2' || a === 'r2') return true; // held: zoom (see onFrame)
      if (a === 'square') { if (mode === 'point' && hov && hov.kind === 'edgepoint') insertPoint(hov); else A.toast(mode === 'point' ? 'Put the cursor on a line between two points first' : 'Square inserts a point in POINT mode (R1 to change mode)', 1500); return true; }
      if (a === 'triangle' && mode === 'paint') {
        if (painting) pressUp();
        const T = A.Paint.TOOL_LABEL, set = (k) => () => { paintCtl.setTool(k); A.toast(T[k], 900); };
        A.menuModal('Paint tool', [{ key: 'cross', label: T.brush, run: set('brush') }, { key: 'square', label: T.fill, run: set('fill') }, { key: 'triangle', label: T.pattern, run: set('pattern') },
          { key: 'l1', label: T.map, run: set('map') }, { key: 'r1', label: T.stamp, run: set('stamp') }, { key: 'r2', label: renderWire ? 'Switch to rendered view' : 'Switch to wireframe view', run: () => toggleWire() }, { key: 'circle', label: 'Cancel' }],
          { note: 'Choose the tool, then pick patterns / stamps / pictures in the panel on the left.' });
        return true;
      }
      if (a === 'triangle') {
        if (drag) pressUp();
        const t = (hov && hov.kind !== 'edgepoint') ? hov : (sel && sel.kind === mode ? sel : null);
        if (!t) { viewMenu(); return true; }
        sel = Object.assign({}, t); activePid = t.pid; dirty = true; menuFor(sel); return true;
      }
      if (a === 'circle') { A.back(); return true; }
      return false;
    };
    scr.debug = { paint: () => paintCtl, wire: () => renderWire, toggleWire, pan, P: () => P, host: () => null, ref: () => ({ adj: refAdj, entry: refE(), corners: refCorners, init: refInit, setAdj: setRefAdj, scale: refScale, hit: refHit }), badge: () => badge, setView, setMode, bevel: () => bev, basis, project, entries: () => entries, hov: () => hov, sel: () => sel, mode: () => mode, view: () => view, cursor: () => cursor, part: () => part, drag: () => drag, press: pressDown, release: pressUp, tick: (dt) => scr.onFrame(dt || 0.016, { lx: 0, ly: 0, rx: 0, ry: 0 }) };
    return scr;
  });
})();
