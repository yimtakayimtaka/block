'use strict';

/*
 * Character Studio - PAINT mode of quick edit.
 *
 * Paints straight onto the faces of an editable mesh shape. Everything is rasterised into the shape's ONE texture file
 * (prim.tex.png: a grid with one square cell per face, see CharRig.primLayout), so the result is always a single image per object.
 *
 *   Brush       paint pixels (hold the button and drag)
 *   Fill        colour a whole face
 *   Pattern     tile a pattern over a face: tile direction, scale, rotation. Own patterns are saved to the pattern list.
 *   Map image   load picture files first, pick one, click a face, drag the face's corner points over the picture to say which part of
 *               it goes on the face. The picked parts end up in the shape's single texture file.
 *   Stamp       layer saved images on a face: scale, rotation, tint, alpha. A stamp that sticks out past the face is either clipped
 *               or kept whole as a small plane (decal) sitting on the face.
 *
 * The raster functions work on plain canvases and take face / cell coordinates, so they do not depend on the 3D view.
 */
(() => {
  const A = CharStudio.api, { S, h } = A;
  const R = CharRig;
  const PAT_FILE = 'char_textures.json', STAMP_FILE = 'char_stamps.json';
  const rasters = new Map();
  const images = []; // imported source pictures for "Map image" (this session only): { id, name, url, img }
  const imgCache = new Map();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const DEG = Math.PI / 180;


  const css = document.createElement('style'); css.textContent = `
  .cs-paintpanel{position:absolute;left:10px;top:74px;bottom:14px;width:236px;overflow:auto;display:flex;flex-direction:column;gap:6px;padding:9px 10px;background:#0b1224f2;border:1px solid #334155;border-radius:9px;color:#cbd5e1;font:600 12px system-ui,sans-serif;pointer-events:auto}
  .cs-paintpanel .cs-rhead{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:#f9a8d4}
  .cs-paintpanel .cs-rrow{display:flex;align-items:center;gap:8px}.cs-paintpanel .cs-rrow label{flex:1}
  .cs-paintpanel input[type=range]{flex:1.4;accent-color:#f472b6;min-width:0}
  .cs-paintpanel .cs-sub{font-weight:400;opacity:.8}
  .cs-paintpanel .cs-sw{border:1px solid #64748b;border-radius:4px}
  .cs-rbtn{padding:5px 10px;border-radius:7px;background:#0b1224e6;border:1px solid #334155;color:#e2e8f0;cursor:pointer;font:600 12px system-ui,sans-serif;user-select:none}
  .cs-rbtn:hover{background:#18254a}.cs-rbtn.on{background:#9d174d;border-color:#f472b6;color:#fff}`;
  document.head.appendChild(css);

  // ------------------------------------------------------------------ small image helpers
  function loadImg(url, cb) {
    let e = imgCache.get(url);
    if (e && e.complete && e.naturalWidth) { cb && cb(e); return e; }
    if (!e) { e = new Image(); imgCache.set(url, e); e.src = url; }
    if (cb) e.addEventListener('load', () => cb(e), { once: true });
    return e;
  }
  function readFile(file, cb) { const rd = new FileReader(); rd.onload = () => cb(rd.result); rd.readAsDataURL(file); }
  function pickFiles(cb, multiple) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif'; inp.multiple = !!multiple; inp.style.display = 'none'; document.body.appendChild(inp);
    inp.onchange = () => { [...(inp.files || [])].forEach(f => readFile(f, (url) => cb(url, f.name || 'image'))); inp.remove(); };
    try { inp.click(); } catch { A.toast('Could not open the file picker here'); inp.remove(); }
  }
  function drawOps(c, ops, size) {
    const k = size / 128;
    for (const o of ops || []) {
      c.fillStyle = o.c || '#000'; c.strokeStyle = o.c || '#000';
      if (o.op === 'rect') c.fillRect(o.x * k, o.y * k, o.w * k, o.h * k);
      else if (o.op === 'circle') { c.beginPath(); c.arc(o.x * k, o.y * k, o.r * k, 0, 7); c.fill(); }
      else if (o.op === 'line' && o.pts) { c.lineWidth = (o.w || 4) * k; c.lineCap = 'round'; c.beginPath(); c.moveTo(o.pts[0] * k, o.pts[1] * k); for (let i = 2; i < o.pts.length; i += 2) c.lineTo(o.pts[i] * k, o.pts[i + 1] * k); c.stroke(); }
      else if (o.op === 'poly' && o.pts) { c.beginPath(); c.moveTo(o.pts[0] * k, o.pts[1] * k); for (let i = 2; i < o.pts.length; i += 2) c.lineTo(o.pts[i] * k, o.pts[i + 1] * k); c.closePath(); c.fill(); }
    }
  }
  // a pattern library item as a tile canvas (png tiles as they are; the built in vector patterns over `baseColour`)
  function tileOf(item, baseColour, cb) {
    const mk = (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; return [c, g]; };
    if (item.png) {
      const img = loadImg(item.png, (im) => { const [c, g] = mk(im.naturalWidth, im.naturalHeight); g.drawImage(im, 0, 0); cb(c); });
      if (img.complete && img.naturalWidth) { const [c, g] = mk(img.naturalWidth, img.naturalHeight); g.drawImage(img, 0, 0); cb(c); }
    } else { const [c, g] = mk(128, 128); g.fillStyle = baseColour || '#888'; g.fillRect(0, 0, 128, 128); drawOps(g, item.ops, 128); cb(c); }
  }

  // ------------------------------------------------------------------ the shape's texture raster (one canvas, one square cell per face)
  function raster(prim, onReady) {
    const lay = R.primLayout(prim), res = (prim.tex && prim.tex.res) || R.DEFAULT_TEX_RES, sig = res + 'x' + lay.cols + 'x' + lay.rows, png = prim.tex && prim.tex.png;
    let rs = rasters.get(prim.id);
    if (rs && rs.sig === sig && rs.png === png) return rs;
    const canvas = document.createElement('canvas'); canvas.width = lay.cols * res; canvas.height = lay.rows * res;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingEnabled = false;
    rs = { canvas, ctx, res, layout: lay, sig, png, ready: true, prim };
    if (png && !(prim.tex.nf && prim.tex.nf !== (prim.faces || []).length)) {
      rs.ready = false;
      loadImg(png, (img) => { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); rs.ready = true; onReady && onReady(rs); });
    } else if (png) { prim.tex.png = undefined; rs.png = undefined; } // the shape changed since it was painted: the old picture no longer fits its faces
    rasters.set(prim.id, rs);
    return rs;
  }
  function flush(prim, rs) {
    prim.tex = prim.tex || {}; prim.tex.res = rs.res; prim.tex.nf = (prim.faces || []).length;
    prim.tex.png = rs.canvas.toDataURL('image/png'); rs.png = prim.tex.png;
  }
  function forget() { rasters.clear(); }
  // face region of the raster
  function cellOf(rs, fi) { return rs.layout.cells[fi]; }
  function regionPath(rs, prim, fi) { // the face's real outline in raster pixels
    const c = cellOf(rs, fi), t = R.faceTemplate(prim, fi), g = rs.ctx, x0 = c.col * rs.res, y0 = c.row * rs.res;
    g.beginPath(); t.poly.forEach((q, k) => { const x = x0 + q[0] * rs.res, y = y0 + q[1] * rs.res; if (k) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath();
    return { x0, y0, t };
  }
  const cellPx = (rs, fi, cx, cy) => { const c = cellOf(rs, fi); return [(c.col + cx) * rs.res, (c.row + cy) * rs.res]; };

  // ------------------------------------------------------------------ the tools (pure raster operations)
  const Tools = {
    // one square brush dab, or a line from the last dab on the same face
    brush(prim, rs, fi, cx, cy, o, last) {
      if (!rs.ready) return false;
      const g = rs.ctx, size = Math.max(1, Math.round(o.size || 1)), [px, py] = cellPx(rs, fi, cx, cy), off = Math.floor(size / 2);
      g.save(); regionPath(rs, prim, fi); if (R.faceTemplate(prim, fi).kind === 'poly') g.clip(); else { g.beginPath(); const c = cellOf(rs, fi); g.rect(c.col * rs.res, c.row * rs.res, rs.res, rs.res); g.clip(); }
      g.globalAlpha = o.alpha == null ? 1 : o.alpha;
      const dab = (x, y) => { if (o.erase) g.clearRect(Math.floor(x) - off, Math.floor(y) - off, size, size); else { g.fillStyle = o.color || '#ef4444'; g.fillRect(Math.floor(x) - off, Math.floor(y) - off, size, size); } };
      if (last && last.fi === fi) { const [lx, ly] = cellPx(rs, fi, last.cx, last.cy), n = Math.max(Math.abs(px - lx), Math.abs(py - ly), 1) * 2; for (let i = 0; i <= n; i++) dab(lx + (px - lx) * i / n, ly + (py - ly) * i / n); }
      else dab(px, py);
      g.restore(); return true;
    },
    // colour a whole face
    fill(prim, rs, fi, o) {
      if (!rs.ready) return false;
      const g = rs.ctx; g.save(); const { x0, y0 } = regionPath(rs, prim, fi);
      if (o.replace !== false) { g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; g.fill(); g.globalCompositeOperation = 'source-over'; }
      g.globalAlpha = o.alpha == null ? 1 : o.alpha; g.fillStyle = o.color || '#ef4444'; g.fill(); g.restore(); return true;
    },
    // tile a pattern over a face. dir: both | x | y | none ; scale: tile size as a fraction of the face cell (1 = one tile per cell); rot in degrees
    pattern(prim, rs, fi, tile, o) {
      if (!rs.ready || !tile) return false;
      const g = rs.ctx, c = cellOf(rs, fi), res = rs.res; g.save(); regionPath(rs, prim, fi); g.clip();
      g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; g.fillRect(c.col * res, c.row * res, res, res); g.globalCompositeOperation = 'source-over';
      const rep = o.dir === 'x' ? 'repeat-x' : o.dir === 'y' ? 'repeat-y' : o.dir === 'none' ? 'no-repeat' : 'repeat';
      const pat = g.createPattern(tile, rep), ts = Math.max(1, res * (o.scale || 1)), sx = ts / tile.width, sy = ts / tile.height;
      g.translate((c.col + 0.5) * res, (c.row + 0.5) * res); g.rotate((o.rot || 0) * DEG); g.scale(sx, sy);
      if (rep !== 'repeat') g.translate(-tile.width / 2, -tile.height / 2); // a single / one-way strip is centred on the face
      g.imageSmoothingEnabled = false; g.fillStyle = pat; const big = res * 4 / Math.min(sx, sy);
      g.fillRect(-big, -big, big * 2 + tile.width, big * 2 + tile.height); g.restore(); return true;
    },
    // paste the part of a picture given by `src` (one picture point per face corner, in picture pixels) onto the face
    mapImage(prim, rs, fi, img, src) {
      if (!rs.ready) return false;
      const t = R.faceTemplate(prim, fi), c = cellOf(rs, fi), g = rs.ctx, res = rs.res, D = t.poly.map(q => [(c.col + q[0]) * res, (c.row + q[1]) * res]);
      g.save(); g.beginPath(); g.rect(c.col * res, c.row * res, res, res); g.clip();
      g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; g.fillRect(c.col * res, c.row * res, res, res); g.globalCompositeOperation = 'source-over';
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      for (let k = 1; k < D.length - 1; k++) {
        const s0 = src[0], s1 = src[k], s2 = src[k + 1], d0 = D[0], d1 = D[k], d2 = D[k + 1];
        const det = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]); if (Math.abs(det) < 1e-9) continue;
        // affine map picture -> raster taking s0,s1,s2 to d0,d1,d2
        const a = ((d1[0] - d0[0]) * (s2[1] - s0[1]) - (d2[0] - d0[0]) * (s1[1] - s0[1])) / det, cc = ((d2[0] - d0[0]) * (s1[0] - s0[0]) - (d1[0] - d0[0]) * (s2[0] - s0[0])) / det;
        const b = ((d1[1] - d0[1]) * (s2[1] - s0[1]) - (d2[1] - d0[1]) * (s1[1] - s0[1])) / det, d = ((d2[1] - d0[1]) * (s1[0] - s0[0]) - (d1[1] - d0[1]) * (s2[0] - s0[0])) / det;
        const e = d0[0] - a * s0[0] - cc * s0[1], f = d0[1] - b * s0[0] - d * s0[1];
        g.save(); g.beginPath();
        const mx = (d0[0] + d1[0] + d2[0]) / 3, my = (d0[1] + d1[1] + d2[1]) / 3, grow = (p) => { const vx = p[0] - mx, vy = p[1] - my, l = Math.hypot(vx, vy) || 1; return [p[0] + vx / l * 0.6, p[1] + vy / l * 0.6]; };
        [d0, d1, d2].map(grow).forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.clip();
        g.setTransform(a, b, cc, d, e, f); g.drawImage(img, 0, 0); g.restore();
      }
      g.restore(); return true;
    },
    // the stamp picture with tint + alpha baked in
    stampBitmap(img, st) {
      const c = document.createElement('canvas'); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      if (st.tint && st.tint !== '#ffffff') { g.globalCompositeOperation = 'multiply'; g.fillStyle = st.tint; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'destination-in'; g.drawImage(img, 0, 0); }
      return c;
    },
    // Place a stamp centred on (cx, cy) of the face cell. st: { img, width (model units), rot (deg), tint, alpha }.
    // Returns { overhang } - whether any of it falls outside the face outline. Clipped to the face unless st.noClip.
    stamp(prim, rs, fi, cx, cy, st) {
      if (!rs.ready) return null;
      const t = R.faceTemplate(prim, fi), g = rs.ctx, res = rs.res, c = cellOf(rs, fi), aspect = (st.img.naturalHeight || st.img.height) / (st.img.naturalWidth || st.img.width);
      const w = st.width, hh = w * aspect, bmp = Tools.stampBitmap(st.img, st), rot = (st.rot || 0) * DEG;
      // does the stamp stick out? test its corners (in cell fractions) against the face outline
      const inPoly = (x, y) => { let ins = false; const P = t.poly; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { if (((P[i][1] > y) !== (P[j][1] > y)) && (x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0])) ins = !ins; } return ins; };
      const cr = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => { const ux = sx * w / 2, uy = sy * hh / 2, rx = ux * Math.cos(rot) + uy * Math.sin(rot), ry = -ux * Math.sin(rot) + uy * Math.cos(rot); return [cx + rx * t.fx, cy + ry * t.fy]; });
      const overhang = cr.some(q => !inPoly(q[0], q[1]));
      if (st.dryRun) return { overhang };
      g.save();
      if (!st.noClip) { regionPath(rs, prim, fi); g.clip(); } else { g.beginPath(); g.rect(c.col * res, c.row * res, res, res); g.clip(); }
      g.globalAlpha = st.alpha == null ? 1 : st.alpha; g.imageSmoothingEnabled = !!st.smooth;
      g.translate((c.col + cx) * res, (c.row + cy) * res); g.scale(t.fx * res, t.fy * res); g.rotate(-rot);
      g.drawImage(bmp, -w / 2, -hh / 2, w, hh); g.restore();
      return { overhang };
    },
  };

  // ------------------------------------------------------------------ decal plane for a stamp that is kept whole beyond the face
  const rotMat = (r) => { const [x, y, z] = r.map(v => v * DEG), cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
    const Rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]], Ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], Rz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
    const mm = (a, b) => a.map((row, i) => [0, 1, 2].map(j => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
    return mm(mm(Rx, Ry), Rz); }; // three.js 'XYZ' order
  const mv = (m, v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // Builds a plane prim lying on face `fi` of `prim` (in the part's space), showing the whole stamp. `pt` is the hit point on the shape.
  function decalPrim(prim, fi, pt, st, id) {
    const t = R.faceTemplate(prim, fi), s = typeof prim.scale === 'number' ? prim.scale : 1, Rm = rotMat(prim.rot || [0, 0, 0]);
    const rot = (st.rot || 0) * DEG, c = Math.cos(rot), sn = Math.sin(rot);
    const right = [t.e1[0] * c + t.e2[0] * sn, t.e1[1] * c + t.e2[1] * sn, t.e1[2] * c + t.e2[2] * sn], up = cross(t.nn, right); // stamp axes in shape space
    const r = mv(Rm, right), u = mv(Rm, up), n = mv(Rm, t.nn); // ... in part space
    const m13 = Math.max(-1, Math.min(1, n[0])); let ey, ex, ez;
    ey = Math.asin(m13);
    if (Math.abs(m13) < 0.9999999) { ex = Math.atan2(-n[1], n[2]); ez = Math.atan2(-u[0], r[0]); } else { ex = Math.atan2(u[2], u[1]); ez = 0; }
    const p0 = mv(Rm, pt.map(v => v * s)), pos = [0, 1, 2].map(i => (prim.pos ? prim.pos[i] : 0) + p0[i] + n[i] * 0.004);
    const bmp = Tools.stampBitmap(st.img, st), aspect = bmp.height / bmp.width, w = st.width * s, res = Math.max(16, Math.min(256, bmp.width));
    const out = document.createElement('canvas'); out.width = res; out.height = Math.max(1, Math.round(res * aspect)); const g = out.getContext('2d'); g.globalAlpha = st.alpha == null ? 1 : st.alpha; g.drawImage(bmp, 0, 0, out.width, out.height);
    return { id, type: 'plane', decal: true, pos: pos.map(v => Math.round(v * 10000) / 10000), rot: [ex, ey, ez].map(v => Math.round(v / DEG * 100) / 100), size: [Math.round(w * 10000) / 10000, Math.round(w * aspect * 10000) / 10000, 1], scale: 1, color: '#ffffff', tex: { res: out.width, png: out.toDataURL('image/png') } };
  }

  // ------------------------------------------------------------------ image mapping editor (drag the face's corners over a picture)
  function openMapper(host, prim, fi, srcImg, done) {
    const t = R.faceTemplate(prim, fi); if (!t) return;
    const iw = srcImg.naturalWidth, ih = srcImg.naturalHeight;
    // start with the face's own shape (true proportions for rectangles) sitting in the middle of the picture
    let shape = t.poly;
    if (t.kind === 'rect') { const a = t.l1 / t.l2, w = a >= 1 ? 1 : a, hh = a >= 1 ? 1 / a : 1; shape = [[0.5 - w / 2, 0.5 + hh / 2], [0.5 + w / 2, 0.5 + hh / 2], [0.5 + w / 2, 0.5 - hh / 2], [0.5 - w / 2, 0.5 - hh / 2]]; }
    const sz = Math.min(iw, ih) * 0.5;
    let pts = shape.map(q => [iw / 2 + (q[0] - 0.5) * sz / 0.98, ih / 2 + (q[1] - 0.5) * sz / 0.98]);
    const init = pts.map(p => p.slice());
    const canvas = h('canvas', { style: 'position:absolute;inset:0;width:100%;height:100%;cursor:crosshair' });
    const close = (ok) => { wrapEl.remove(); window.removeEventListener('keydown', onKey, true); if (ok) done(pts.map(p => p.slice())); else done(null); };
    const bar = h('div', { style: 'position:absolute;left:0;right:0;top:0;display:flex;gap:8px;align-items:center;padding:8px 12px;background:#0b1224f2;border-bottom:1px solid #334155;font:600 12px system-ui;color:#cbd5e1' },
      h('b', { style: 'color:#67e8f9' }, 'MAP IMAGE → face ' + fi), h('span', { style: 'flex:1' }, 'Drag the yellow corner points over the picture to choose which part goes on the face.  Drag inside = move all  ·  wheel = zoom  ·  drag outside = pan'),
      h('div', { class: 'cs-rbtn', onclick: () => { pts = init.map(p => p.slice()); draw(); } }, '⟲ Reset'), h('div', { class: 'cs-rbtn on', onclick: () => close(true) }, '✔ Apply (Enter)'), h('div', { class: 'cs-rbtn', onclick: () => close(false) }, '✕ Cancel (Esc)'));
    const wrapEl = h('div', { style: 'position:absolute;inset:0;background:#050a16f5;z-index:9;pointer-events:auto' }, canvas, bar);
    ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'contextmenu'].forEach(ev => wrapEl.addEventListener(ev, (e) => e.stopPropagation()));
    S.ui.center.appendChild(wrapEl);
    let k = 1, ox = 0, oy = 0, drag = null;
    const fit = () => { const W = canvas.clientWidth || 800, H = canvas.clientHeight || 600; k = Math.min((W - 40) / iw, (H - 90) / ih); ox = (W - iw * k) / 2; oy = 50 + (H - 50 - ih * k) / 2; };
    const toS = (p) => [ox + p[0] * k, oy + p[1] * k];
    function draw() {
      const W = canvas.clientWidth || 800, H = canvas.clientHeight || 600; canvas.width = W; canvas.height = H; const g = canvas.getContext('2d');
      g.imageSmoothingEnabled = k < 1; g.drawImage(srcImg, ox, oy, iw * k, ih * k);
      g.strokeStyle = '#475569'; g.strokeRect(ox, oy, iw * k, ih * k);
      g.beginPath(); pts.forEach((p, i) => { const s = toS(p); if (i) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]); }); g.closePath();
      g.fillStyle = 'rgba(251,191,36,0.18)'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fbbf24'; g.stroke();
      pts.forEach((p, i) => { const s = toS(p); g.fillStyle = i === 0 ? '#22d3ee' : '#fbbf24'; g.fillRect(s[0] - 6, s[1] - 6, 12, 12); g.strokeStyle = '#000'; g.lineWidth = 1; g.strokeRect(s[0] - 6.5, s[1] - 6.5, 13, 13); g.fillStyle = '#fff'; g.font = '11px sans-serif'; g.fillText(String(i), s[0] + 9, s[1] - 7); });
    }
    const inside = (x, y) => { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = toS(pts[i]), b = toS(pts[j]); if (((a[1] > y) !== (b[1] > y)) && (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])) ins = !ins; } return ins; };
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', (e) => {
      const [x, y] = pos(e); canvas.setPointerCapture(e.pointerId);
      const i = pts.findIndex(p => { const s = toS(p); return Math.hypot(s[0] - x, s[1] - y) < 12; });
      drag = i >= 0 ? { kind: 'pt', i } : inside(x, y) ? { kind: 'all', x, y } : { kind: 'pan', x, y };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return; const [x, y] = pos(e);
      if (drag.kind === 'pt') pts[drag.i] = [(x - ox) / k, (y - oy) / k];
      else { const dx = x - drag.x, dy = y - drag.y; drag.x = x; drag.y = y; if (drag.kind === 'all') pts = pts.map(p => [p[0] + dx / k, p[1] + dy / k]); else { ox += dx; oy += dy; } }
      draw();
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = pos(e), f = e.deltaY < 0 ? 1.15 : 1 / 1.15, nk = clamp(k * f, 0.02, 40); ox = x - (x - ox) * nk / k; oy = y - (y - oy) * nk / k; k = nk; draw(); }, { passive: false });
    const onKey = (e) => { if (e.code === 'Enter') { e.stopPropagation(); e.preventDefault(); close(true); } else if (e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); close(false); } };
    window.addEventListener('keydown', onKey, true);
    setTimeout(() => { fit(); draw(); }, 0);
    return { close, getPoints: () => pts.map(p => p.slice()), setPoints: (p) => { pts = p; draw(); }, el: wrapEl };
  }

  // ------------------------------------------------------------------ tile editor (make a pattern)
  function openTileEditor(onSaved) {
    const N = 16, Z = 20; let colour = '#ef4444', tool = 'pen';
    const data = new Array(N * N).fill(null);
    const cv = h('canvas', { width: N * Z, height: N * Z, style: 'border:1px solid #475569;cursor:crosshair;background:repeating-conic-gradient(#1e293b 0 25%,#0f172a 0 50%) 0 0/20px 20px;touch-action:none' });
    const prev = h('canvas', { width: 96, height: 96, style: 'border:1px solid #475569;image-rendering:pixelated' });
    const draw = () => {
      const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      data.forEach((c, i) => { if (c) { g.fillStyle = c; g.fillRect((i % N) * Z, Math.floor(i / N) * Z, Z, Z); } });
      g.strokeStyle = 'rgba(255,255,255,0.12)'; for (let i = 1; i < N; i++) { g.beginPath(); g.moveTo(i * Z, 0); g.lineTo(i * Z, N * Z); g.moveTo(0, i * Z); g.lineTo(N * Z, i * Z); g.stroke(); }
      const p = prev.getContext('2d'); p.clearRect(0, 0, 96, 96); p.imageSmoothingEnabled = false; const t = tileCanvas(); for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) p.drawImage(t, a * 48, b * 48, 48, 48);
    };
    const tileCanvas = () => { const c = document.createElement('canvas'); c.width = N; c.height = N; const g = c.getContext('2d'); data.forEach((col, i) => { if (col) { g.fillStyle = col; g.fillRect(i % N, Math.floor(i / N), 1, 1); } }); return c; };
    const put = (e) => { const r = cv.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * N), y = Math.floor((e.clientY - r.top) / r.height * N); if (x < 0 || y < 0 || x >= N || y >= N) return;
      if (tool === 'fill') { const t = data[y * N + x], st = [[x, y]], seen = new Set(); const nc = colour; if (t === nc) return; while (st.length) { const [a, b] = st.pop(); if (a < 0 || b < 0 || a >= N || b >= N || data[b * N + a] !== t || seen.has(b * N + a)) continue; seen.add(b * N + a); data[b * N + a] = nc; st.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]); } }
      else data[y * N + x] = tool === 'erase' ? null : colour; draw(); };
    let down = false; cv.addEventListener('pointerdown', (e) => { down = true; cv.setPointerCapture(e.pointerId); put(e); }); cv.addEventListener('pointermove', (e) => { if (down && tool !== 'fill') put(e); }); cv.addEventListener('pointerup', () => { down = false; });
    const sw = h('input', { type: 'color', value: colour, style: 'width:44px;height:28px;border:0;padding:0;background:none;cursor:pointer' }); sw.addEventListener('input', () => { colour = sw.value; });
    const tb = (id, l) => h('div', { class: 'cs-rbtn' + (tool === id ? ' on' : ''), onclick: (ev) => { tool = id; [...ev.target.parentElement.children].forEach(c => c.classList.remove('on')); ev.target.classList.add('on'); } }, l);
    const nameIn = h('input', { class: 'cs-inp', placeholder: 'Pattern name', value: 'My pattern', maxlength: 30 });
    A.openModal({ build(box) {
      box.appendChild(h('h2', null, 'New pattern tile (16 × 16)'));
      box.appendChild(h('div', { style: 'display:flex;gap:12px;align-items:flex-start' }, cv, h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, h('div', { class: 'cs-sub' }, 'Tiled preview'), prev, h('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;width:110px' }, tb('pen', '✏ Pen'), tb('erase', '⌫ Erase'), tb('fill', '🪣 Fill')), h('div', { style: 'display:flex;gap:6px;align-items:center' }, 'Colour', sw))));
      box.appendChild(h('div', { style: 'margin-top:8px' }, nameIn));
      box.appendChild(h('div', { class: 'cs-mbtns', style: 'margin-top:10px;flex-direction:row' },
        h('div', { class: 'cs-mbtn', onclick: () => pickFiles((url) => { loadImg(url, (im) => { const g = cv.getContext('2d'); const t = document.createElement('canvas'); t.width = N; t.height = N; const tg = t.getContext('2d'); tg.imageSmoothingEnabled = true; tg.drawImage(im, 0, 0, N, N); const d = tg.getImageData(0, 0, N, N).data; for (let i = 0; i < N * N; i++) data[i] = d[i * 4 + 3] > 20 ? 'rgb(' + d[i * 4] + ',' + d[i * 4 + 1] + ',' + d[i * 4 + 2] + ')' : null; draw(); }); }) }, '📂 From image'),
        h('div', { class: 'cs-mbtn', onclick: () => { A.closeModal(); onSaved && onSaved(null); } }, 'Cancel'),
        h('div', { class: 'cs-mbtn', onclick: async () => {
          if (data.every(v => !v)) return A.toast('Draw something first');
          const c = document.createElement('canvas'); c.width = 32; c.height = 32; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(tileCanvas(), 0, 0, 32, 32);
          const name = nameIn.value.trim() || 'My pattern', id = R.uniqueId(PAT_FILE, name);
          await R.saveItem(PAT_FILE, { id, name, user: true, png: c.toDataURL('image/png') }); A.closeModal(); A.toast('Pattern "' + name + '" saved to the list'); onSaved && onSaved(id);
        } }, '💾 Save pattern')));
      draw();
    }, onAction(a) { if (a === 'circle') A.closeModal(); } });
  }

  // ------------------------------------------------------------------ the paint panel + controller used by quick edit
  const TOOL_LABEL = { brush: '🖌 Brush', fill: '🪣 Fill colour', pattern: '▦ Pattern', map: '🖼 Map image', stamp: '⭐ Stamp' };
  function create(host) {
    // host: { part, entryOf(pid), hit() -> { en, fi, local, pid } | null, changed(), snapshot() -> undo token, pushUndo(tok), addPrim(prim), uniqueId(base), colorOf(prim) }
    const st = {
      tool: 'brush', colour: '#ef4444', size: 2, alpha: 1, erase: false,
      pat: { id: null, dir: 'both', scale: 0.5, rot: 0 },
      img: { id: null }, stamp: { id: null, width: 0.2, rot: 0, tint: '#ffffff', alpha: 1, over: 'clip' },
    };
    let el = null, last = null, stroke = null, lastFlush = 0, tileCache = null, mapper = null;
    const user = () => ({ pats: R.getItems(PAT_FILE), stamps: R.getItems(STAMP_FILE) });

    function target() { // the raster of the shape being painted, or null
      const hit = host.hit(); if (!hit) return null;
      const prim = hit.en.prim; if (prim.type !== 'mesh') return null;
      const rs = raster(prim, () => host.changed()); return { hit, prim, rs };
    }
    function uvOf(hit) { return R.uvFromLocal(hit.en.prim, hit.fi, hit.local); }

    function endStroke() { if (stroke) { flush(stroke.prim, stroke.rs); host.changed(); if (stroke.before) host.pushUndo(stroke.before); } stroke = null; last = null; }
    function afterOp(prim, rs, before) { host.pushUndo(before); flush(prim, rs); host.changed(); }

    function down() { // the pointer / ✕ went down on something
      const t = target(); if (!t) return host.toast('Point at a face of a shape to paint it', 1200);
      if (!t.rs.ready) return host.toast('Texture still loading…', 800);
      const { hit, prim, rs } = t, uv = uvOf(hit); if (!uv) return;
      const before = host.snapshot();
      if (st.tool === 'brush') { stroke = { prim, rs, before, moved: false }; Tools.brush(prim, rs, hit.fi, uv.cx, uv.cy, { size: st.size, color: st.colour, alpha: st.alpha, erase: st.erase }, null); last = { fi: hit.fi, cx: uv.cx, cy: uv.cy }; lastFlush = 0; flush(prim, rs); host.changed(true); return; }
      if (st.tool === 'fill') { Tools.fill(prim, rs, hit.fi, { color: st.colour, alpha: st.alpha }); return afterOp(prim, rs, before); }
      if (st.tool === 'pattern') {
        const item = user().pats.find(p => p.id === st.pat.id); if (!item) return host.toast('Pick a pattern from the list first', 1400);
        return tileOf(item, R.resolveColor(prim.color, host.colorCtx()), (tile) => { Tools.pattern(prim, rs, hit.fi, tile, st.pat); afterOp(prim, rs, before); });
      }
      if (st.tool === 'map') {
        const src = images.find(i => i.id === st.img.id); if (!src) return host.toast('Import and pick a picture first (Map image list)', 1600);
        if (mapper) return;
        mapper = openMapper(host, prim, hit.fi, src.img, (pts) => { mapper = null; if (!pts) return; const b2 = host.snapshot(); Tools.mapImage(prim, rs, hit.fi, src.img, pts); afterOp(prim, rs, b2); host.toast('Mapped onto face ' + hit.fi, 1200); });
        return;
      }
      if (st.tool === 'stamp') {
        const item = user().stamps.find(s => s.id === st.stamp.id); if (!item) return host.toast('Pick a stamp from the list first', 1400);
        loadImg(item.png, (img) => placeStamp(prim, rs, hit, uv, img, before));
      }
    }
    function placeStamp(prim, rs, hit, uv, img, before) {
      const o = { img, width: st.stamp.width, rot: st.stamp.rot, tint: st.stamp.tint, alpha: st.stamp.alpha, smooth: false };
      const probe = Tools.stamp(prim, rs, hit.fi, uv.cx, uv.cy, Object.assign({}, o, { dryRun: true }));
      if (probe && probe.overhang && st.stamp.over === 'plane') {
        const pl = decalPrim(prim, hit.fi, hit.local, o, host.uniqueId('stamp1'));
        host.addPrim(pl, before); host.toast('Stamp sticks out past the face — added as a plane (decal)', 2200); return;
      }
      Tools.stamp(prim, rs, hit.fi, uv.cx, uv.cy, o); afterOp(prim, rs, before);
    }
    function move() { // pointer moved while down
      if (!stroke) return;
      const t = target(); if (!t) return; const uv = uvOf(t.hit); if (!uv) return;
      if (Tools.brush(stroke.prim, stroke.rs, t.hit.fi, uv.cx, uv.cy, { size: st.size, color: st.colour, alpha: st.alpha, erase: st.erase }, last)) last = { fi: t.hit.fi, cx: uv.cx, cy: uv.cy };
      const now = performance.now(); if (now - lastFlush > 110) { lastFlush = now; flush(stroke.prim, stroke.rs); host.changed(true); }
    }
    function up() { endStroke(); }

    // ---- panel
    const sec = (title) => h('div', { class: 'cs-rhead', style: 'margin-top:6px' }, title);
    const btn = (label, fn, cls) => h('div', { class: 'cs-rbtn' + (cls ? ' ' + cls : ''), onclick: fn }, label);
    const slider = (label, min, max, step, get, set, fmt) => { const val = h('span', { style: 'min-width:38px;text-align:right' }, fmt(get())); const inp = h('input', { type: 'range', min, max, step, value: get() }); inp.addEventListener('input', () => { set(Number(inp.value)); val.textContent = fmt(get()); }); inp.addEventListener('change', () => inp.blur()); return h('div', { class: 'cs-rrow' }, h('label', null, label), inp, val); };
    const swatch = (get, set) => h('div', { class: 'cs-sw', style: 'width:34px;height:22px;cursor:pointer;background:' + get(), onclick: () => A.pickColor(get(), false, (v) => { set(v); render(); }) });
    const thumb = (item, selected, onclick, del) => { const d = h('div', { style: 'position:relative;width:46px;height:46px;border:2px solid ' + (selected ? '#fbbf24' : '#334155') + ';border-radius:6px;background:#0d1426;cursor:pointer;overflow:hidden', title: item.name || item.id, onclick });
      const c = document.createElement('canvas'); c.width = 44; c.height = 44; c.style.cssText = 'width:100%;height:100%;image-rendering:pixelated'; d.appendChild(c);
      const g = c.getContext('2d'); g.imageSmoothingEnabled = false; const paint = (im) => { g.clearRect(0, 0, 44, 44); const sc = Math.min(44 / im.width, 44 / im.height); g.drawImage(im, (44 - im.width * sc) / 2, (44 - im.height * sc) / 2, im.width * sc, im.height * sc); };
      if (item.url || item.png) loadImg(item.url || item.png, (im) => paint(im)); else tileOf(item, '#888', (t) => paint(t));
      if (del) d.appendChild(h('div', { style: 'position:absolute;right:0;top:0;background:#7f1d1d;color:#fff;font-size:10px;padding:0 4px;border-radius:0 0 0 5px', onclick: (e) => { e.stopPropagation(); del(); } }, '✕'));
      return d; };
    function render() {
      if (!el) return;
      el.textContent = '';
      el.appendChild(h('div', { class: 'cs-rhead' }, 'Paint tools'));
      const tools = h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px' }); Object.keys(TOOL_LABEL).forEach(k => tools.appendChild(btn(TOOL_LABEL[k], () => { st.tool = k; render(); }, st.tool === k ? 'on' : ''))); el.appendChild(tools);
      if (st.tool === 'brush' || st.tool === 'fill') {
        el.appendChild(h('div', { class: 'cs-rrow' }, h('label', null, 'Colour'), swatch(() => st.colour, (v) => { st.colour = v; })));
        el.appendChild(slider('Opacity', 5, 100, 5, () => Math.round(st.alpha * 100), (v) => { st.alpha = v / 100; }, (v) => v + '%'));
        if (st.tool === 'brush') { el.appendChild(slider('Brush size', 1, 16, 1, () => st.size, (v) => { st.size = v; }, (v) => v + ' px')); el.appendChild(btn(st.erase ? '⌫ Eraser: ON' : '⌫ Eraser: off', () => { st.erase = !st.erase; render(); }, st.erase ? 'on' : '')); }
        else el.appendChild(h('div', { class: 'cs-sub' }, 'Click a face to colour all of it.'));
      }
      if (st.tool === 'pattern') {
        const L = user().pats; el.appendChild(sec('Patterns (click to choose)'));
        const grid = h('div', { style: 'display:flex;flex-wrap:wrap;gap:5px' });
        L.forEach(p => grid.appendChild(thumb(p, st.pat.id === p.id, () => { st.pat.id = p.id; render(); }, p.user ? () => A.confirmModal('Delete pattern "' + p.name + '"?', async () => { await R.removeItem(PAT_FILE, p.id); if (st.pat.id === p.id) st.pat.id = null; render(); }, () => { }) : null)));
        el.appendChild(grid); el.appendChild(btn('＋ New pattern…', () => openTileEditor((id) => { if (id) st.pat.id = id; render(); })));
        const dirs = [['both', 'Both ↔↕'], ['x', 'Across ↔'], ['y', 'Down ↕'], ['none', 'Single']];
        el.appendChild(sec('Tile direction')); const dr = h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px' }); dirs.forEach(([v, l]) => dr.appendChild(btn(l, () => { st.pat.dir = v; render(); }, st.pat.dir === v ? 'on' : ''))); el.appendChild(dr);
        el.appendChild(slider('Scale', 0.1, 2, 0.05, () => st.pat.scale, (v) => { st.pat.scale = v; }, (v) => v.toFixed(2) + '×'));
        el.appendChild(slider('Rotation', 0, 345, 15, () => st.pat.rot, (v) => { st.pat.rot = v; }, (v) => v + '°'));
        el.appendChild(h('div', { class: 'cs-sub' }, 'Click a face to fill it with the pattern.'));
      }
      if (st.tool === 'map') {
        el.appendChild(sec('Pictures (import first, then click one)'));
        const grid = h('div', { style: 'display:flex;flex-wrap:wrap;gap:5px' });
        images.forEach(i => grid.appendChild(thumb(i, st.img.id === i.id, () => { st.img.id = i.id; render(); }, () => { images.splice(images.indexOf(i), 1); if (st.img.id === i.id) st.img.id = null; render(); })));
        el.appendChild(grid); el.appendChild(btn('📂 Import picture(s)…', () => pickFiles((url, name) => loadImg(url, (img) => { const id = 'img' + Date.now().toString(36) + Math.floor(Math.random() * 99); images.push({ id, name, url, img }); st.img.id = id; render(); }), true)));
        el.appendChild(h('div', { class: 'cs-sub' }, 'Pick a picture, click a face, drag the corner points over the picture, Apply. The parts you pick from all pictures are packed into this shape\'s single texture file.'));
      }
      if (st.tool === 'stamp') {
        const L = user().stamps; el.appendChild(sec('Stamps (click to choose)'));
        const grid = h('div', { style: 'display:flex;flex-wrap:wrap;gap:5px' });
        L.forEach(s => grid.appendChild(thumb(s, st.stamp.id === s.id, () => { st.stamp.id = s.id; render(); }, () => A.confirmModal('Delete stamp "' + s.name + '"?', async () => { await R.removeItem(STAMP_FILE, s.id); if (st.stamp.id === s.id) st.stamp.id = null; render(); }, () => { }))));
        el.appendChild(grid);
        el.appendChild(btn('＋ Add stamp from image…', () => pickFiles((url, name) => A.prompt('Stamp name', name.replace(/\.[^.]+$/, ''), async (n) => { if (n == null) return; const nm = n.trim() || 'Stamp', id = R.uniqueId(STAMP_FILE, nm); loadImg(url, async (im) => { const c = document.createElement('canvas'), sc = Math.min(1, 256 / Math.max(im.naturalWidth, im.naturalHeight)); c.width = Math.max(1, Math.round(im.naturalWidth * sc)); c.height = Math.max(1, Math.round(im.naturalHeight * sc)); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); await R.saveItem(STAMP_FILE, { id, name: nm, png: c.toDataURL('image/png') }); st.stamp.id = id; A.toast('Stamp "' + nm + '" saved to the list'); render(); }); }))));
        el.appendChild(slider('Size', 0.02, 1, 0.01, () => st.stamp.width, (v) => { st.stamp.width = v; }, (v) => v.toFixed(2)));
        el.appendChild(slider('Rotation', 0, 345, 15, () => st.stamp.rot, (v) => { st.stamp.rot = v; }, (v) => v + '°'));
        el.appendChild(slider('Alpha', 5, 100, 5, () => Math.round(st.stamp.alpha * 100), (v) => { st.stamp.alpha = v / 100; }, (v) => v + '%'));
        el.appendChild(h('div', { class: 'cs-rrow' }, h('label', null, 'Tint'), swatch(() => st.stamp.tint, (v) => { st.stamp.tint = v; }), btn('none', () => { st.stamp.tint = '#ffffff'; render(); })));
        el.appendChild(sec('If it sticks out past the face'));
        el.appendChild(h('div', { style: 'display:flex;gap:4px' }, btn('✂ Clip to face', () => { st.stamp.over = 'clip'; render(); }, st.stamp.over === 'clip' ? 'on' : ''), btn('▭ Keep as plane', () => { st.stamp.over = 'plane'; render(); }, st.stamp.over === 'plane' ? 'on' : '')));
        el.appendChild(h('div', { class: 'cs-sub' }, 'Click a face to place a stamp. Place as many as you like — they layer.'));
      }
    }
    function open(parent) { if (el) return; el = h('div', { class: 'cs-paintpanel' }); parent.appendChild(el); render(); }
    function close() { endStroke(); if (mapper) { mapper.close(false); mapper = null; } if (el) { el.remove(); el = null; } }
    return { st, open, close, render, down, move, up, endStroke, busy: () => !!mapper, mapAction: (a) => { if (!mapper) return false; if (a === 'cross') mapper.close(true); else if (a === 'circle') mapper.close(false); return true; }, tools: Tools, setTool: (k) => { st.tool = k; render(); } };
  }

  A.Paint = { create, Tools, raster, flush, forget, decalPrim, openMapper, openTileEditor, images, TOOL_LABEL, tileOf, loadImg };
})();
