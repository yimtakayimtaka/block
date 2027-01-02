/* Camera15 - the camera weapon and the Pictures store.
 * A picture is NOT a bitmap: the shutter saves JSON - every block, animal, enemy, player, item and spell inside the frame, plus the camera's view data
 * (position, look direction, field of view, zoom, colour depth, night mode). The Pictures tab of the user menu draws that data again as a little piece of
 * the level (like a blueprint with a camera). Object detection (a camera setting) also saves a summary: how many of each tile, animal, enemy, item...
 * so a quest like "take a picture of 3 different butterflies" can look at pic.detect.animals ({ blue_butterfly: 2, ... }).
 * Weapon data: { type:'camera', camera:{ canzoom:true, zoomamount:4, memory:12, colordepth:'full'|'16'|'bw', nightvision:'none'|'bw'|'green',
 *                objectdetection:false, motiondetection:false, waterproof:false } }
 * Use: Square with the camera equipped enters the viewfinder (first person), Square again = shutter, Circle / V leaves, + / - or L2 / R2 zoom.
 * Pure helpers (inFrame, capture summary, palette, project) are exported for tools/test-camera.js.
 */
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const LS = 'bf_pictures_v1';
  const PAL16 = [[0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170], [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170], [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255], [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255]];
  const DEF = { canzoom: true, zoomamount: 4, memory: 12, colordepth: 'full', nightvision: 'none', objectdetection: false, motiondetection: false, waterproof: false };
  const cfgOf = (wd) => Object.assign({}, DEF, (wd && wd.camera) || {});
  const rgbOf = (c) => { if (typeof c === 'string') { let h = c.replace('#', ''); if (h.length === 3) h = h.split('').map(x => x + x).join(''); c = parseInt(h, 16) || 0; } c = c | 0; return [(c >> 16) & 255, (c >> 8) & 255, c & 255]; };
  const hash = (s) => { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  const kindColor = (k) => { const h = hash(k) % 360, a = 0.6, f = (n) => { const kk = (n + h / 30) % 12; return Math.round(255 * (0.55 - a * 0.4 * Math.max(-1, Math.min(kk - 3, 9 - kk, 1)))); }; return [f(0), f(8), f(4)]; };
  const norm = (v) => { const l = Math.hypot(v.x, v.y, v.z) || 1; return { x: v.x / l, y: v.y / l, z: v.z / l }; };
  const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
  // camera basis from the saved view
  function basis(view) {
    const f = norm({ x: view.dx, y: view.dy, z: view.dz }); let r = cross(f, { x: 0, y: 1, z: 0 }); if (Math.hypot(r.x, r.y, r.z) < 1e-4) r = { x: 1, y: 0, z: 0 }; r = norm(r);
    return { f, r, u: cross(r, f) };
  }
  // fov = vertical degrees, already divided by the zoom. Returns { x, y (pixels), z (depth), s (pixels per metre) } or null when behind the camera.
  function project(view, B, W, H, px, py, pz) {
    const dx = px - view.x, dy = py - view.y, dz = pz - view.z, zc = dx * B.f.x + dy * B.f.y + dz * B.f.z; if (zc < 0.15) return null;
    const xc = dx * B.r.x + dy * B.r.y + dz * B.r.z, yc = dx * B.u.x + dy * B.u.y + dz * B.u.z, k = (H / 2) / Math.tan(clamp(view.fov, 5, 140) * Math.PI / 360);
    return { x: W / 2 + xc / zc * k, y: H / 2 - yc / zc * k, z: zc, s: k / zc };
  }
  function inFrame(view, aspect, px, py, pz, maxDist, pad) {
    const B = basis(view), P = project(view, B, 1000 * aspect, 1000, px, py, pz); if (!P || P.z > (maxDist || 40)) return false; pad = pad || 0;
    return P.x > -pad * P.s * 1000 / 1000 - 40 && P.x < 1000 * aspect + 40 + pad * P.s && P.y > -40 - pad * P.s && P.y < 1040 + pad * P.s;
  }
  // v2 pictures hold a named scene list: pic.tiles = [{n:name,x,y,z,...props}] (scanned top-left -> bottom-right); v1 pictures hold pic.blocks = [x,y,z,name,colour]
  const tilesOf = (pic) => pic.tiles ? pic.tiles.map(t => t.n) : (pic.blocks || []).map(b => b[3]);
  function summarize(pic) {
    const d = { tiles: {}, animals: {}, enemies: {}, items: {}, players: 0, spells: {} };
    for (const n of tilesOf(pic)) d.tiles[n] = (d.tiles[n] || 0) + 1;
    for (const e of pic.ents) {
      if (e.k === 'animal') d.animals[e.kind] = (d.animals[e.kind] || 0) + 1; else if (e.k === 'enemy') d.enemies[e.kind] = (d.enemies[e.kind] || 0) + 1;
      else if (e.k === 'item') d.items[e.kind] = (d.items[e.kind] || 0) + 1; else if (e.k === 'player') d.players++; else if (e.k === 'spell') d.spells[e.kind] = (d.spells[e.kind] || 0) + 1;
    }
    return d;
  }
  // does a picture contain `n` of `kind` (animals / enemies / items / tiles)? needs object detection on the shot.
  function contains(pic, kind, n) { if (!pic || !pic.detect) return false; const d = pic.detect; return ((d.animals[kind] || 0) + (d.enemies[kind] || 0) + (d.items[kind] || 0) + (d.tiles[kind] || 0) + (d.spells[kind] || 0)) >= (n || 1); }
  // colour pipeline: night vision -> colour depth
  function filter(rgb, pic) {
    let [r, g, b] = rgb; const gray = 0.3 * r + 0.59 * g + 0.11 * b;
    if (pic.night && pic.view.nv && pic.view.nv !== 'none') { const v = Math.min(255, gray * 1.8 + 25); return pic.view.nv === 'green' ? [Math.round(v * 0.15), Math.round(v), Math.round(v * 0.25)] : [v, v, v]; }
    const cd = pic.view.colordepth;
    if (cd === 'bw') { const v = gray > 110 ? 255 : gray > 60 ? 140 : 20; return [v, v, v]; }
    if (cd === '16') { let best = 0, bd = 1e9; for (let i = 0; i < 16; i++) { const p = PAL16[i], d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2; if (d < bd) { bd = d; best = i; } } return PAL16[best]; }
    return [r, g, b];
  }
  const css = (c) => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
  // draw a saved picture into a 2D canvas context (W x H), extra zoom multiplies the saved zoom, pan = {x,y} pixels
  function renderPicture(g, W, H, pic, zoom, pan) {
    const v = Object.assign({}, pic.view); v.fov = pic.view.fov / (pic.view.zoom || 1) / (zoom || 1); const B = basis(v); pan = pan || { x: 0, y: 0 };
    const sky = pic.night ? [10, 14, 30] : [135, 190, 235]; g.fillStyle = css(filter(sky, pic)); g.fillRect(0, 0, W, H);
    const draws = [];
    for (const b of pic.blocks) {
      const P = project(v, B, W, H, b[0], b[1], b[2]); if (!P) continue; const c = rgbOf(b[4]);
      draws.push({ z: P.z, f: () => { const s = P.s * 1.02, X = P.x + pan.x, Y = P.y + pan.y; g.fillStyle = css(filter(c, pic)); g.fillRect(X - s / 2, Y - s / 2, s + 1, s + 1); g.fillStyle = css(filter([c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], pic)); g.fillRect(X - s / 2, Y + s * 0.3, s + 1, s * 0.2 + 1); } });
    }
    for (const e of pic.ents) {
      const P = project(v, B, W, H, e.x, e.y + (e.h || 0.5) / 2 - (e.k === 'item' || e.k === 'spell' ? 0 : 0.5), e.z); if (!P) continue; const col = e.k === 'player' ? [56, 189, 248] : e.k === 'item' ? [253, 224, 71] : e.k === 'spell' ? [244, 114, 182] : e.k === 'enemy' ? [239, 68, 68] : kindColor(e.kind);
      draws.push({ z: P.z, f: () => { const w = Math.max(3, (e.w || 0.6) * P.s), h = Math.max(3, (e.h || 0.6) * P.s), X = P.x + pan.x, Y = P.y + pan.y; g.fillStyle = css(filter(col, pic)); g.fillRect(X - w / 2, Y - h / 2, w, h); g.fillStyle = css(filter([0, 0, 0], pic)); g.fillRect(X - w * 0.25, Y - h * 0.25, Math.max(1, w * 0.1), Math.max(1, h * 0.1)); g.fillRect(X + w * 0.15, Y - h * 0.25, Math.max(1, w * 0.1), Math.max(1, h * 0.1)); } });
    }
    draws.sort((a, b) => b.z - a.z); for (const d of draws) d.f();
  }
  const pure = { tilesOf, DEF, cfgOf, basis, project, inFrame, summarize, contains, filter, renderPicture, PAL16 };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // ------------------------------------------------------------------ runtime
  let C = null, store = null, overlay = null, flashEl = null; const US = new Map(), prevK = new Map();
  const ud = (p) => { let u = US.get(p.id); if (!u) { u = { on: false, nv: false, md: false, l3: false, zoom: 1, motT: 0, cool: 0, last: new Map(), prevCam: null, prevFov: null }; US.set(p.id, u); } return u; };
  function load() { if (store) return store; try { store = JSON.parse(localStorage.getItem(LS) || 'null') || {}; } catch (e) { store = {}; } return store; }
  function persist() { try { localStorage.setItem(LS, JSON.stringify(store)); } catch (e) { /* quota */ } }
  const key = (p) => 'p' + (p.id || 0);
  const list = (p) => (load()[key(p)] = load()[key(p)] || []);
  function init(ctx) { C = ctx; }
  const toast = (p, m) => { if (C && C.toast) C.toast(p, m); };
  const tone = (f, d, t, g) => { const S = window.SoundEngine; if (S && S.playTone) S.playTone({ freq: f, duration: d, type: t || 'square', gain: g || 0.08 }); };
  function isNight() {
    try { const n = window.SaveGame && SaveGame.now && SaveGame.now(); const h = n && (n.hour != null ? n.hour : n.h); if (h != null) return h < 6 || h >= 20; } catch (e) { /* none */ }
    return false;
  }
  function camOf(p) { return C && C.camera ? C.camera(p) : null; }
  function setFov(p, fov) { const c = camOf(p); if (c && c.fov != null) { c.fov = fov; c.updateProjectionMatrix && c.updateProjectionMatrix(); } }
  function enter(p, wd) {
    const u = ud(p), cfg = cfgOf(wd); if (u.on) return;
    u.on = true; u.zoom = 1; u.prevCam = C.cameraMode(); const c = camOf(p); u.prevFov = c ? c.fov : null; u.baseFov = c && c.fov ? c.fov : 60;
    if (C.setCameraMode) C.setCameraMode('fps'); toast(p, '📷 Viewfinder: Square = shutter' + (cfg.canzoom ? ', + / - or L2 / R2 = zoom' : '') + ', Circle = put away');
  }
  function leave(p) { const u = ud(p); if (!u.on) return; u.on = false; if (u.prevCam && C.setCameraMode) C.setCameraMode(u.prevCam); if (u.prevFov != null) setFov(p, u.prevFov); if (overlay) overlay.style.display = 'none'; }
  function press(p, wd) { const u = ud(p); if (!u.on) return enter(p, wd); shoot(p, wd, false); }

  // ---- v2 preview: rebuild the scene from the libraries by name, apply the stored properties, render once with a shared offscreen renderer
  let R3 = null; const SC = new Map();
  function r3() {
    if (R3) return R3; if (typeof THREE === 'undefined') return null;
    try { const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(480, 320, false); R3 = r; } catch (e) { R3 = null; } return R3;
  }
  function boxMesh(w, h, d, col) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: col })); }
  function tileMesh(t) {
    let m = null; const WE = window.WorldEngine;
    try { if (WE && WE.createSpecialBlockMesh) m = WE.createSpecialBlockMesh(t.n, t.f || null, t.props || null); } catch (e) { m = null; }
    if (!m) { const d = window.TilesetEngine && TilesetEngine.lookup && TilesetEngine.lookup(t.n); m = boxMesh(1, 1, 1, (d && d.data && d.data.color) || 0x888888); }
    if (t.p) m.position.set(t.p[0], t.p[1], t.p[2]); else m.position.set(t.x, t.y, t.z);
    if (t.r) m.rotation.set(t.r[0], t.r[1], t.r[2]); if (t.s) m.scale.set(t.s[0], t.s[1], t.s[2]); return m;
  }
  function entMesh(e) {
    let g = null;
    try {
      if ((e.k === 'animal' || e.k === 'enemy') && window.AnimalEngine) { const b = AnimalEngine.build(e.kind); if (b) { g = b.group; window.CharRig?.ground?.(g); } }
      else if (e.k === 'item' && C && C.itemMesh) g = C.itemMesh(e.kind, Math.max(0.3, e.w || 0.4));
    } catch (er) { g = null; }
    if (!g) { const col = e.k === 'player' ? 0x38bdf8 : e.k === 'item' ? 0xfde047 : e.k === 'spell' ? 0xf472b6 : e.k === 'enemy' ? 0xef4444 : parseInt(kindColor(e.kind).map(x => ('0' + (x | 0).toString(16)).slice(-2)).join(''), 16); g = boxMesh(e.w || 0.6, e.h || 0.6, e.w || 0.6, col); g.position.y = (e.h || 0.6) / 2; const w = new THREE.Group(); w.add(g); g = w; }
    // a creature's position is half a tile above the floor it is drawn on; a plain stand-in box is centred, so lift it by half its height
    const stands = e.k === 'player' || e.k === 'animal' || e.k === 'enemy', box = !!g.isMesh;
    g.position.set(e.x, stands && box ? e.y - 0.5 + (e.h || 0.6) / 2 : e.y, e.z); g.rotation.y = e.yaw || 0; if (e.sc) g.scale.multiplyScalar(e.sc); return g;
  }
  function sceneOf(pic) {
    let o = SC.get(pic.id); if (o) return o;
    const scene = new THREE.Scene(); scene.background = new THREE.Color(pic.night ? 0x0a0e1e : 0x87beeb);
    scene.add(new THREE.AmbientLight(0xffffff, pic.night ? 0.45 : 0.75)); const dl = new THREE.DirectionalLight(0xffffff, pic.night ? 0.3 : 0.7); dl.position.set(0.4, 1, 0.6); scene.add(dl);
    for (const t of pic.tiles) scene.add(tileMesh(t)); for (const e of pic.ents) scene.add(entMesh(e));
    o = { scene }; SC.set(pic.id, o); if (SC.size > 3) SC.delete(SC.keys().next().value); return o;
  }
  // cx, cy = the part of the picture in the middle of the view, as a fraction of its width / height from the centre (panning a zoomed picture)
  function drawPicture(cv, pic, zoom, cx, cy) {
    cx = cx || 0; cy = cy || 0; zoom = zoom || 1;
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, r = pic.v >= 2 ? r3() : null;
    if (!r) return renderPicture(g, W, H, pic.v >= 2 ? { view: pic.view, night: pic.night, ents: pic.ents, blocks: pic.tiles.map(t => [t.x, t.y, t.z, t.n, (window.TilesetEngine && TilesetEngine.lookup(t.n) && TilesetEngine.lookup(t.n).data.color) || 0x888888]) } : pic, zoom, { x: -cx * W * zoom, y: -cy * H * zoom });
    const o = sceneOf(pic), v = pic.view, cam = new THREE.PerspectiveCamera(clamp(v.fov / (v.zoom || 1), 5, 140), W / H, 0.1, 200);
    if (zoom > 1) cam.setViewOffset(W, H, (0.5 + cx - 0.5 / zoom) * W, (0.5 + cy - 0.5 / zoom) * H, W / zoom, H / zoom);   // a true pan and zoom inside the picture
    cam.position.set(v.x, v.y, v.z); cam.lookAt(v.x + v.dx, v.y + v.dy, v.z + v.dz); r.setSize(W, H, false); r.render(o.scene, cam);
    g.drawImage(r.domElement, 0, 0, W, H);
    if (pic.night || (v.colordepth && v.colordepth !== 'full')) { const id = g.getImageData(0, 0, W, H), d = id.data; for (let i = 0; i < d.length; i += 4) { const c = filter([d[i], d[i + 1], d[i + 2]], pic); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } g.putImageData(id, 0, 0); }
  }
  // ---- import / export (.json)
  function validPic(o) { return o && typeof o === 'object' && o.view && (Array.isArray(o.tiles) || Array.isArray(o.blocks)) && Array.isArray(o.ents || []); }
  function download(name, obj) { try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); } catch (e) { /* ignore */ } }
  function exportPics(p, all, sel) { const L = list(p); if (!L.length) return; if (all) download('blockforge-pictures.json', { blockforge: 'pictures', v: 2, pictures: L }); else if (L[sel]) download('picture-' + L[sel].id + '.json', L[sel]); }
  function importText(p, text) {
    let o; try { o = JSON.parse(text); } catch (e) { return 'Not a valid JSON file'; }
    const arr = Array.isArray(o) ? o : Array.isArray(o.pictures) ? o.pictures : [o]; let n = 0;
    for (const q of arr) { if (!validPic(q)) continue; q.ents = q.ents || []; if (!q.id || list(p).some(x => x.id === q.id)) q.id = 'pic' + Date.now().toString(36) + Math.floor(Math.random() * 1e4); q.t = q.t || Date.now(); q.detect = q.detect || (q.detectOn ? summarize(q) : null); list(p).push(q); n++; }
    persist(); return n ? 'Imported ' + n + ' picture' + (n > 1 ? 's' : '') : 'No pictures found in that file';
  }
  // ---- capture
  function capture(p, wd, auto) {
    const cfg = cfgOf(wd), u = ud(p), eye = C.eye(p), look = C.look(p), zoom = cfg.canzoom ? u.zoom : 1, night = isNight();
    const view = { x: eye.x, y: eye.y, z: eye.z, dx: look.x, dy: look.y, dz: look.z, fov: (u.baseFov || 60), zoom, colordepth: cfg.colordepth, nv: u.nv ? cfg.nightvision : 'none' };
    const vf = view.fov / zoom, aspect = 1.5, vv = Object.assign({}, view, { fov: vf }), R = 36, tiles = [], ents = [];
    const pic = { v: 2, id: 'pic' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), t: Date.now(), wid: wd.id, auto: !!auto, night, view, detectOn: !!cfg.objectdetection, tiles, ents, detect: null };
    const B = basis(vv), near = [], r2 = (n) => +(+n).toFixed(3);
    for (const b of C.blocks().values()) {
      if (!b || b.type == null) continue; const dx = b.x - eye.x, dy = b.y - eye.y, dz = b.z - eye.z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > R * R) continue;
      const zc = dx * B.f.x + dy * B.f.y + dz * B.f.z; if (zc < 0.2) continue; if (!inFrame(vv, aspect, b.x, b.y, b.z, R, 0.7)) continue; near.push([d2, b]);
    }
    near.sort((a, b) => a[0] - b[0]);
    const W = 1000 * aspect, H = 1000;
    for (const [, b] of near.slice(0, 1600)) {
      // the tile as it is drawn right now: library name + the live transform (spinner angle, platform position) + its own properties
      const t = { n: b.type, x: b.x, y: b.y, z: b.z }, m = b.mesh;
      if (m) {
        if (Math.abs(m.position.x - b.x) + Math.abs(m.position.y - b.y) + Math.abs(m.position.z - b.z) > 1e-3) t.p = [r2(m.position.x), r2(m.position.y), r2(m.position.z)];
        if (m.rotation.x || m.rotation.y || m.rotation.z) t.r = [r2(m.rotation.x), r2(m.rotation.y), r2(m.rotation.z)];
        if (m.scale && (m.scale.x !== 1 || m.scale.y !== 1 || m.scale.z !== 1)) t.s = [r2(m.scale.x), r2(m.scale.y), r2(m.scale.z)];
      } else if (b.rotationDeg) t.r = [0, r2(b.rotationDeg * Math.PI / 180), 0];
      if (b.facingDir) t.f = { x: b.facingDir.x || 0, z: b.facingDir.z || 0 };
      const props = b.meta ? JSON.parse(JSON.stringify(b.meta)) : {}; if (b.motion) { props.sizeX = b.motion.sizeX; props.sizeY = b.motion.sizeY; props.sizeZ = b.motion.sizeZ; props.angle = r2(b.motion.angle || 0); }
      if (Object.keys(props).length) t.props = props;
      const P = project(vv, B, W, H, b.x, b.y, b.z); t._k = P ? [Math.round(P.y / 40), P.x] : [0, 0]; tiles.push(t);
    }
    tiles.sort((a, b) => (a._k[0] - b._k[0]) || (a._k[1] - b._k[1])); for (const t of tiles) delete t._k;
    const add = (k, kind, pos, w, h, src) => { if (!pos) return; if (inFrame(vv, aspect, pos.x, pos.y + h / 2, pos.z, R, Math.max(w, h))) { const e = { k, kind, x: +pos.x.toFixed(2), y: +pos.y.toFixed(2), z: +pos.z.toFixed(2), w, h }; const m = src && src.mesh; if (m) { e.yaw = r2(m.rotation.y); if (m.scale && m.scale.x !== 1) e.sc = r2(m.scale.x); } else if (src && typeof src.yaw === 'number') e.yaw = r2(src.yaw); ents.push(e); } };
    for (const a of C.animals()) if (a && a.pos && a.hp > 0) { const sz = C.animalSize ? C.animalSize(a) : 1; add(a.hostile || (a.def && a.def.hostile) ? 'enemy' : 'animal', a.kind, a.pos, sz, sz, a); }
    for (const q of C.players()) if (q && q !== p && q.pos && q.hp > 0) add('player', 'player' + (q.id + 1), q.pos, 0.6, 1.7, q);
    for (const it of (C.items ? C.items() : [])) if (it && it.pos) add('item', it.matType || it.id || 'item', it.pos, 0.35, 0.35, it);
    for (const s of (C.spells ? C.spells() : [])) if (s && s.pos) add('spell', s.id || s.kind || 'spell', s.pos, 0.8, 0.8);
    if (cfg.objectdetection) pic.detect = summarize(pic);
    return pic;
  }
  function flash() {
    if (!flashEl) { flashEl = document.createElement('div'); flashEl.style.cssText = 'position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:9990;transition:opacity .25s'; document.body.appendChild(flashEl); }
    flashEl.style.transition = 'none'; flashEl.style.opacity = '0.85'; void flashEl.offsetWidth; flashEl.style.transition = 'opacity .35s'; flashEl.style.opacity = '0';
  }
  function shoot(p, wd, auto) {
    const cfg = cfgOf(wd), u = ud(p);
    if (!C.eye || !C.blocks) return false;
    if (p.inWater && !cfg.waterproof) { if (!auto) toast(p, '💧 This camera is not waterproof'); return false; }
    if (isNight() && !(u.nv && cfg.nightvision !== 'none')) { if (!auto) toast(p, cfg.nightvision === 'none' ? '🌙 Too dark - this camera has no night vision' : '🌙 Too dark - press Triangle for night vision'); return false; }
    const mine = list(p).filter(x => x.wid === wd.id);
    if (mine.length >= (cfg.memory | 0)) { if (!auto) toast(p, '💾 Memory full (' + cfg.memory + ') - delete pictures in the Pictures tab'); return false; }
    const pic = capture(p, wd, auto); list(p).push(pic); persist();
    tone(1800, 0.04, 'square', 0.09); setTimeout(() => tone(900, 0.07, 'square', 0.09), 55); C.rumble(p, auto ? 0.3 : 0.6, 140); flash();
    toast(p, (auto ? '📷 Motion detected - ' : '📷 Click! ') + (mine.length + 1) + '/' + cfg.memory + (pic.detect ? '  ' + describe(pic.detect) : '')); return true;
  }
  function describe(d) { const a = [], f = (o) => Object.keys(o).forEach(k => a.push(o[k] + ' ' + k.replace(/_/g, ' '))); f(d.animals); f(d.enemies); f(d.items); if (d.players) a.push(d.players + ' player' + (d.players > 1 ? 's' : '')); return a.join(', ') || 'nothing notable'; }
  // ---- per frame
  function update(p, dt, wd, pad) {
    const u = ud(p), eq = !!(wd && wd.type === 'camera'); u.eq = eq;
    if (!eq) { if (u.on) leave(p); u.nv = false; u.md = false; u.wd = null; return; }
    u.wd = wd;
    const cfg = cfgOf(wd), k = C.keys(), P2 = p.id === 1;
    const on = (codes, btn) => codes.some(c => k.has(c)) || !!(pad && pad.buttons && pad.buttons[btn] && pad.buttons[btn].pressed);
    if (u.on) {
      const zin = (k.has(P2 ? 'Period' : 'Equal') || k.has('NumpadAdd') ? 1 : 0) + (pad && pad.buttons && pad.buttons[7] ? pad.buttons[7].value : 0), zout = (k.has(P2 ? 'Comma' : 'Minus') || k.has('NumpadSubtract') ? 1 : 0) + (pad && pad.buttons && pad.buttons[6] ? pad.buttons[6].value : 0);
      if (cfg.canzoom) { u.zoom = clamp(u.zoom * (1 + (zin - zout) * 1.2 * dt), 1, Math.max(1, cfg.zoomamount)); setFov(p, (u.baseFov || 60) / u.zoom); } else u.zoom = 1;
      const circ = on([P2 ? 'KeyN' : 'KeyV'], 1), was = prevK.get(p.id); prevK.set(p.id, circ); if (circ && !was) leave(p);
    }
    const l3 = on([P2 ? 'KeyU' : 'KeyO'], 10);   // L3: motion detection on / off (cameras that have it)
    if (l3 && !u.l3 && cfgOf(wd).motiondetection && !p.uiOpen) { u.md = !u.md; u.last = new Map(); toast(p, u.md ? '👁 Motion detection ON' : 'Motion detection off'); tone(u.md ? 1200 : 600, 0.06); }
    u.l3 = l3;
    // motion detection: any animal in view that moved since the last look triggers the shutter
    if (cfg.motiondetection && u.md) {
      u.cool -= dt; u.motT += dt;
      if (u.motT > 0.25) {
        u.motT = 0; const eye = C.eye(p), look = C.look(p), vv = { x: eye.x, y: eye.y, z: eye.z, dx: look.x, dy: look.y, dz: look.z, fov: ((u.baseFov || 60) / (u.on ? u.zoom : 1)) }; let moved = false; const seen = new Map();
        for (const a of C.animals()) { if (!a || !a.pos || a.hp <= 0 || !inFrame(vv, 1.5, a.pos.x, a.pos.y, a.pos.z, 24, 0.5)) continue; const o = u.last.get(a); if (o && Math.hypot(a.pos.x - o.x, a.pos.z - o.z, a.pos.y - o.y) > 0.12) moved = true; seen.set(a, { x: a.pos.x, y: a.pos.y, z: a.pos.z }); }
        u.last = seen; if (moved && u.cool <= 0) { if (shoot(p, wd, true)) u.cool = 3; else u.cool = 1; }
      }
    }
  }
  function hud(p, wd) {
    const u = US.get(p.id); if (!wd || wd.type !== 'camera') return ''; const cfg = cfgOf(wd), n = list(p).filter(x => x.wid === wd.id).length;
    let h = '<div>📷 ' + n + '/' + cfg.memory + ' pics' + (cfg.motiondetection ? ' • motion ' + (u && u.md ? 'ON' : 'off') : '') + (cfg.nightvision !== 'none' ? ' • night ' + (u && u.nv ? 'ON' : 'off') : '') + (cfg.objectdetection ? ' • detect' : '') + (cfg.waterproof ? ' • 💧' : '') + '</div>';
    if (!u || !u.on) h += '<div style="font-size:11px;opacity:.8">Square: open viewfinder</div>'; else h += '<div style="font-size:11px;opacity:.8">Square: shutter • Circle / V: put away' + (cfg.canzoom ? ' • zoom x' + u.zoom.toFixed(1) : '') + '</div>';
    return h;
  }
  function drawOverlay() {
    if (!overlay) { overlay = document.createElement('div'); overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9980;display:none'; overlay.innerHTML = '<div style="position:absolute;left:12%;right:12%;top:12%;bottom:12%;border:2px solid rgba(255,255,255,.85)"></div><div style="position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px;border:2px solid rgba(255,255,255,.9);border-radius:50%"></div><div id="cam15-z" style="position:absolute;right:13%;bottom:13%;color:#fff;font:700 14px ui-monospace,monospace;text-shadow:0 0 4px #000"></div>'; document.body.appendChild(overlay); }
    return overlay;
  }
  function tick() {
    let any = false; for (const [id, u] of US) if (u.on) { any = true; const o = drawOverlay(); o.style.display = 'block'; const z = o.querySelector('#cam15-z'); if (z) z.textContent = 'x' + u.zoom.toFixed(1); }
    if (!any && overlay) overlay.style.display = 'none';
    // night vision tints the live view while the camera is in first person
    let nv = false; for (const u of US.values()) if (u.eq && u.nv) nv = true;
    const cv = document.getElementById('game-canvas'), want = nv && C && C.cameraMode() === 'fps' ? 'brightness(1.9) grayscale(1) sepia(1) hue-rotate(62deg) saturate(4)' : '';
    if (cv && cv.style && cv.style.filter !== want) cv.style.filter = want;
  }
  function wantsOverlay(p) { const u = US.get(p.id); return !!(u && (u.on || u.eq)); }
  const equipped = (p) => !!US.get(p.id)?.eq;
  // Triangle with a night-vision camera in first person toggles it instead of opening the menu
  function triangle(p) {
    const u = US.get(p.id); if (!u || !u.eq || !u.wd || cfgOf(u.wd).nightvision === 'none' || C.cameraMode() !== 'fps') return false;
    u.nv = !u.nv; toast(p, u.nv ? '🌙 Night vision ON' : 'Night vision off'); tone(u.nv ? 1500 : 700, 0.07); return true;
  }
  function clear() { const cv = document.getElementById('game-canvas'); if (cv && cv.style) cv.style.filter = ''; for (const [id, u] of US) u.on = false, u.nv = false, u.md = false, u.eq = false; if (overlay) overlay.style.display = 'none'; }
  // ---- Pictures tab (called by CharMenu15)
  function ms(M) { return M.cam = M.cam || { sel: 0, zoom: 1, info: false, px: 0, py: 0 }; }
  const MAXZOOM = 12;
  function keepInside(s) { s.zoom = clamp(s.zoom, 1, MAXZOOM); const m = (1 - 1 / s.zoom) / 2; s.px = clamp(s.px, -m, m); s.py = clamp(s.py, -m, m); }
  // redraw just the picture (the menu is not rebuilt, so this is smooth while a stick or trigger is held)
  function redraw(p, M) {
    const s = ms(M), cv = M.root && M.root.querySelector('#cam15-cv'), pic = list(p)[s.sel]; if (!cv || !pic) return;
    drawPicture(cv, pic, s.zoom, s.px, s.py);
    const z = M.root.querySelector('#cam15-zm'); if (z) z.textContent = 'x' + s.zoom.toFixed(1);
  }
  // every frame the menu is open: right stick pans, R2 zooms in, L2 zooms out
  function analog(p, M, g, dt) {
    const s = ms(M), ax = (i) => { const v = g.axes[i] || 0; return Math.abs(v) < 0.18 ? 0 : v; }, tr = (i) => { const b = g.buttons[i]; return b ? b.value || (b.pressed ? 1 : 0) : 0; };
    const rs = window.Sticks ? Sticks.read(g, 'right') : { x: ax(2), y: ax(3) }, x = rs.x, y = rs.y, zin = tr(7), zout = tr(6), dz = (zin > 0.05 ? zin : 0) - (zout > 0.05 ? zout : 0);
    if (!x && !y && !dz) return;
    const before = s.zoom + ',' + s.px + ',' + s.py;
    if (dz) s.zoom *= Math.exp(dz * 1.6 * dt);
    s.px += x * 0.7 * dt / s.zoom; s.py += y * 0.7 * dt / s.zoom; keepInside(s);
    if (before !== s.zoom + ',' + s.px + ',' + s.py) redraw(p, M);
  }
  function bindMouse(cv, p, M) {
    let last = null; const s = ms(M); cv.style.cursor = 'grab'; cv.style.touchAction = 'none';
    cv.onpointerdown = (e) => { last = e; cv.setPointerCapture(e.pointerId); };
    cv.onpointerup = () => { last = null; };
    cv.onpointermove = (e) => { if (!last) return; const r = cv.getBoundingClientRect(); s.px -= (e.clientX - last.clientX) / r.width / s.zoom; s.py -= (e.clientY - last.clientY) / r.height / s.zoom; last = e; keepInside(s); redraw(p, M); };
    cv.onwheel = (e) => { e.preventDefault(); s.zoom *= e.deltaY < 0 ? 1.15 : 1 / 1.15; keepInside(s); redraw(p, M); };
  }
  function menuHtml(p, M) {
    const s = ms(M), L = list(p); s.sel = clamp(s.sel, 0, Math.max(0, L.length - 1)); const pic = L[s.sel];
    let h = '<h4>PICTURES ' + L.length + '</h4>';
    const io = ' <button class="b" data-c="imp">📥 Import .json</button><input id="cam15-file" type="file" accept=".json,application/json" style="display:none">';
    if (!pic) return h + '<div style="opacity:.7">No pictures yet. Equip a camera, press Square to open the viewfinder and Square again to take one.</div><div style="margin-top:6px">' + io + '</div>';
    h += '<canvas id="cam15-cv" width="480" height="320" style="width:100%;max-width:480px;background:#000;border:1px solid #475569;border-radius:8px"></canvas>';
    h += '<div style="margin:6px 0">◀ ' + (s.sel + 1) + ' / ' + L.length + ' ▶ &nbsp; zoom <span id="cam15-zm">x' + s.zoom.toFixed(1) + '</span> &nbsp; <button class="b" data-c="prev">◀</button> <button class="b" data-c="next">▶</button> <button class="b" data-c="zin">🔍+</button> <button class="b" data-c="zout">🔍-</button> <button class="b" data-c="info">ℹ Items</button> <button class="b" data-c="del">🗑 Delete</button> <button class="b" data-c="exp">📤 Export</button> <button class="b" data-c="expall">📤 Export all</button>' + io + '</div>';
    h += '<div style="opacity:.8">' + new Date(pic.t).toLocaleString() + (pic.auto ? ' (motion)' : '') + (pic.night ? ' 🌙' : '') + ' • ' + tilesOf(pic).length + ' tiles, ' + pic.ents.length + ' things in frame</div>';
    if (s.info) {
      if (!pic.detect) h += '<div style="margin-top:6px;color:#fca5a5">Object detection was not enabled on the camera for this picture.</div>';
      else {
        const d = pic.detect, sec = (t, o) => { const k = Object.keys(o).sort((a, b) => o[b] - o[a]); return k.length ? '<div><b>' + t + '</b> ' + k.map(x => o[x] + ' × ' + x.replace(/_/g, ' ')).join(', ') + '</div>' : ''; };
        h += '<div style="margin-top:6px">' + sec('Tiles', d.tiles) + sec('Animals', d.animals) + sec('Enemies', d.enemies) + sec('Items', d.items) + sec('Spells', d.spells) + (d.players ? '<div><b>Players</b> ' + d.players + '</div>' : '') + '</div>';
      }
    }
    return h + '<div style="opacity:.6;margin-top:6px">←→ browse • right stick / drag: pan • L2 R2 / ↑↓ / wheel: zoom • Cross / Enter: items • Square / F: delete</div>';
  }
  function afterRender(root, p, M) {
    const cv = root.querySelector('#cam15-cv'); if (!cv) return; const s = ms(M), pic = list(p)[s.sel]; if (!pic) return;
    keepInside(s); drawPicture(cv, pic, s.zoom, s.px, s.py); bindMouse(cv, p, M);
    const fi = root.querySelector('#cam15-file'); if (fi) fi.onchange = () => { const f = fi.files && fi.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { M.msg = importText(p, String(rd.result)); if (M.render) M.render(); }; rd.readAsText(f); };
  }
  function nav(dx, dy, M, p) { const s = ms(M), n = list(p).length; if (dx) { s.sel = clamp(s.sel + dx, 0, Math.max(0, n - 1)); s.zoom = 1; s.px = s.py = 0; } if (dy) { s.zoom *= dy < 0 ? 1.4 : 1 / 1.4; keepInside(s); } }
  function enterKey(M) { const s = ms(M); s.info = !s.info; }
  function del(M, p) { const s = ms(M), L = list(p); if (!L[s.sel]) return; L.splice(s.sel, 1); persist(); M.msg = 'Picture deleted'; s.sel = clamp(s.sel, 0, Math.max(0, L.length - 1)); }
  function click(what, M, p) { const s = ms(M); if (what === 'prev') nav(-1, 0, M, p); else if (what === 'next') nav(1, 0, M, p); else if (what === 'zin') nav(0, -1, M, p); else if (what === 'zout') nav(0, 1, M, p); else if (what === 'info') enterKey(M); else if (what === 'del') del(M, p); else if (what === 'exp') exportPics(p, false, s.sel); else if (what === 'expall') exportPics(p, true); else if (what === 'imp') { const f = M.root && M.root.querySelector('#cam15-file'); if (f) f.click(); } }
  window.Camera15 = Object.assign({ equipped, triangle, analog, init, press, update, hud, tick, wantsOverlay, clear, menuHtml, afterRender, nav, enter: enterKey, del, click, list, shoot, leave, pictures: (p) => list(p), count: (p, kind, n) => list(p).filter(x => contains(x, kind, n)).length }, pure);
})();
