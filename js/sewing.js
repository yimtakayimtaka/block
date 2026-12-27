/* Sewing - the two sewing machine mini games (opened from the Sewing Machine craft: set "minigame" on the craft, see data/crafts.json).
 * The pattern is black lines of some thickness on white: made from polygon data (data/sewing.json "patterns") or loaded from an image.
 * Left stick moves the needle; Square puts the needle down (sewing mode: you can no longer walk about) and lifts it again.
 *  MANUAL  : in sewing mode left / right turns the red arrow, the tilt sets how long it is. X sews a row of yellow stitches to the arrow's tip.
 *  AUTOMATIC: in sewing mode the foot is down: left / right turns the whole picture round the needle (the red line always points up).
 *            Hold X to sew: a stitch is made every time you have moved one stitch length.
 * The camera always stays on the needle. Score = the share of stitch length that lies inside the black lines, times how much of the lines
 * got stitched (gaps cost points). Circle / Esc finishes (it also finishes by itself once nearly everything is stitched).
 * Pad: stick, Square, X, Circle. Keyboard: WASD / arrows, Space = Square, Enter or X = X, C = Circle, Esc = quit.
 * The rules (class SewingGame) are separate from the drawing: tools/test-sewing.js plays both modes in Node.
 */
(function () {
  'use strict';
  const W = 800, H = 600;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---- black-line masks
  function maskFromPolys(polys, thickness, w, h) {
    const m = new Uint8Array(w * h), r = thickness / 2, r2 = r * r;
    const disc = (cx, cy) => { for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) { const dx = x - cx, dy = y - cy; if (dx * dx + dy * dy <= r2) m[y * w + x] = 1; } };
    for (const poly of polys) {
      const pts = poly.pts, n = poly.closed === false ? pts.length - 1 : pts.length;
      for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(len / (r * 0.6))); for (let j = 0; j <= k; j++) disc(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k); }
    }
    return m;
  }
  function maskFromGray(rgba, w, h, threshold) {   // dark pixels = the lines
    const m = new Uint8Array(w * h), th = threshold || 110;
    for (let i = 0; i < w * h; i++) { const a = rgba[i * 4 + 3] / 255, lum = (rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11) * a + 255 * (1 - a); if (lum < th) m[i] = 1; }
    return m;
  }
  const polysOf = (pat) => (pat.shapes ? pat.shapes : [{ pts: pat.poly, closed: pat.closed !== false }]).map(s => ({ pts: s.pts || s, closed: s.closed !== false }));

  class SewingGame {
    // pattern: { poly | shapes, thickness } or { mask, w, h } (a loaded image)   mode: 'manual' | 'auto'
    constructor(pattern, mode, opts) {
      opts = opts || {}; this.mode = mode === 'auto' ? 'auto' : 'manual'; this.pattern = pattern || {};
      this.W = pattern.w || W; this.H = pattern.h || H; this.thick = pattern.thickness || 22; this.L = opts.stitchLength || 12;
      this.mask = pattern.mask || maskFromPolys(polysOf(pattern), this.thick, this.W, this.H);
      this.black = 0; for (let i = 0; i < this.mask.length; i++) if (this.mask[i]) this.black++;
      this.reach = new Uint8Array(this.W * this.H); this.covered = 0;
      const p0 = pattern.start || (pattern.poly && pattern.poly[0]) || (pattern.shapes && pattern.shapes[0].pts[0]) || [this.W / 2, this.H / 2];
      this.needle = { x: p0[0], y: p0[1] }; this.sew = false; this.h = 0; this.ang = 0; this.len = 0; this.maxLen = opts.maxArrow || 120; this.minLen = 16;
      this.stitches = []; this.inCount = 0; this.total = 0; this.status = 'run'; this.t = 0; this.last = null; this.holdX = false; this.doneT = 0; this.final = null; this.msg = '';
    }
    dir(a) { return { x: Math.sin(a), y: -Math.cos(a) }; }
    get accuracy() { return this.total ? this.inCount / this.total : 0; }
    get coverage() { return this.black ? Math.min(1, this.covered / this.black) : 0; }
    get score() { return Math.round(this.accuracy * Math.min(1, this.coverage / 0.9) * 100); }
    insideAt(x, y) { const ix = Math.round(x), iy = Math.round(y); return ix >= 0 && iy >= 0 && ix < this.W && iy < this.H && this.mask[iy * this.W + ix] === 1; }
    stamp(x, y) {
      const r = this.thick / 2, r2 = r * r;
      for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(this.H - 1, Math.ceil(y + r)); yy++) for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(this.W - 1, Math.ceil(x + r)); xx++) {
        const dx = xx - x, dy = yy - y, i = yy * this.W + xx; if (dx * dx + dy * dy <= r2 && !this.reach[i]) { this.reach[i] = 1; if (this.mask[i]) this.covered++; }
      }
    }
    addStitch(x0, y0, x1, y1) {   // one stitch: every 2 units of it is checked against the black lines
      const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / 2)); let inside = 0;
      for (let k = 0; k <= n; k++) { const x = x0 + (x1 - x0) * k / n, y = y0 + (y1 - y0) * k / n, ok = this.insideAt(x, y); if (ok) inside++; this.total++; if (ok) this.inCount++; if (k % 3 === 0) this.stamp(x, y); }
      this.stitches.push({ x0, y0, x1, y1, ok: inside / (n + 1) });
    }
    // ---- one frame. inp: { mx, my (-1..1), sq, x (edge), xHeld, circle }
    step(dt, inp) {
      if (this.status === 'done') return; this.t += dt;
      if (this.status === 'ending') { this.doneT -= dt; if (this.doneT <= 0) this.finish(); return; }
      const mx = inp.mx || 0, my = inp.my || 0;
      if (inp.sq) { this.sew = !this.sew; this.last = null; this.msg = this.sew ? (this.mode === 'auto' ? 'Foot down - turn with left / right, hold X to sew' : 'Needle down - tilt the stick to aim, X sews') : 'Needle up - move to the next spot'; this.len = 0; }
      if (inp.circle) { this.finish(); return; }
      if (!this.sew) {   // walk about: in the automatic game the picture may be turned, so the stick is relative to it
        const c = Math.cos(this.h), s = Math.sin(this.h), sp = 170 * dt;
        this.needle.x = clamp(this.needle.x + (mx * c - my * s) * sp, 0, this.W); this.needle.y = clamp(this.needle.y + (mx * s + my * c) * sp, 0, this.H);
      } else if (this.mode === 'manual') {
        // the arrow IS the stick: same direction, length = how far it is tilted, nothing when it is let go
        const tilt = Math.min(1, Math.hypot(mx, my)); if (tilt > 0.15) { this.ang = Math.atan2(mx, -my); this.len = this.maxLen * tilt; } else this.len = 0;
        if (inp.x && this.len > 0) {
          const d = this.dir(this.ang), tx = clamp(this.needle.x + d.x * this.len, -60, this.W + 60), ty = clamp(this.needle.y + d.y * this.len, -60, this.H + 60), dist = Math.hypot(tx - this.needle.x, ty - this.needle.y), n = Math.max(1, Math.round(dist / this.L));
          for (let k = 0; k < n; k++) this.addStitch(this.needle.x + (tx - this.needle.x) * k / n, this.needle.y + (ty - this.needle.y) * k / n, this.needle.x + (tx - this.needle.x) * (k + 1) / n, this.needle.y + (ty - this.needle.y) * (k + 1) / n);
          this.needle.x = tx; this.needle.y = ty;
        }
      } else {
        this.h += mx * 1.5 * dt;
        if (inp.xHeld) {
          if (!this.last) this.last = { x: this.needle.x, y: this.needle.y };
          const d = this.dir(this.h), sp = 75 * dt; this.needle.x = clamp(this.needle.x + d.x * sp, -60, this.W + 60); this.needle.y = clamp(this.needle.y + d.y * sp, -60, this.H + 60);
          while (Math.hypot(this.needle.x - this.last.x, this.needle.y - this.last.y) >= this.L) {
            const dd = Math.hypot(this.needle.x - this.last.x, this.needle.y - this.last.y), nx = this.last.x + (this.needle.x - this.last.x) / dd * this.L, ny = this.last.y + (this.needle.y - this.last.y) / dd * this.L;
            this.addStitch(this.last.x, this.last.y, nx, ny); this.last = { x: nx, y: ny };
          }
        }   // letting go of X keeps the last needle hole: a stitch only appears once a full stitch length has been sewn from it
      }
      if (this.coverage >= 0.97 && this.status === 'run') { this.status = 'ending'; this.doneT = 1.2; this.msg = 'All stitched!'; }
    }
    finish() {
      if (this.status === 'done') return; this.status = 'done';
      const s = this.score; this.final = { score: s, accuracy: Math.round(this.accuracy * 100), coverage: Math.round(this.coverage * 100), stitches: this.stitches.length, stars: s >= 90 ? 3 : s >= 70 ? 2 : s > 0 ? 1 : 0 };
    }
  }

  const pure = { SewingGame, maskFromPolys, maskFromGray, W, H };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // ------------------------------------------------------------------ data + screen
  const FALLBACK_PATTERN = { id: 'square', name: 'Square', thickness: 22, poly: [[250, 180], [550, 180], [550, 420], [250, 420]] };
  let D = { patterns: [FALLBACK_PATTERN], settings: { stitchLength: 12 } }, activeFlag = false;
  async function load() {
    let d = null;
    try { const r = await fetch('data/sewing.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.SEWING_FALLBACK) d = window.SEWING_FALLBACK;
    if (d && Array.isArray(d.patterns) && d.patterns.length) D = d;
    return D;
  }
  const patternById = (id) => D.patterns.find(p => p.id === id) || D.patterns[Math.floor(Math.random() * D.patterns.length)] || FALLBACK_PATTERN;
  function loadImagePattern(url, thickness) {   // a picture of black lines on white
    return new Promise((res) => {
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => { try { const sc = Math.min(W / im.width, H / im.height), w = Math.round(im.width * sc), h = Math.round(im.height * sc), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(im, (W - w) / 2, (H - h) / 2, w, h); const data = x.getImageData(0, 0, W, H).data; res({ id: 'image', name: 'Picture', thickness: thickness || 20, w: W, h: H, mask: maskFromGray(data, W, H), image: c }); } catch (e) { res(null); } };
      im.onerror = () => res(null); im.src = url;
    });
  }

  // start({ mode: 'choose' | 'manual' | 'auto', pattern: id | object, image: url }, done({score,...}))
  async function start(opts, done) {
    if (activeFlag) return false; activeFlag = true;
    opts = opts || {}; if (!D.loaded) { await load(); D.loaded = true; }
    let pat = opts.pattern && typeof opts.pattern === 'object' ? opts.pattern : patternById(opts.pattern);
    if (opts.image) { const ip = await loadImagePattern(opts.image, opts.thickness); if (ip) pat = ip; }
    const root = document.createElement('div'); root.id = 'modal-sewing';
    root.style.cssText = 'position:fixed;inset:0;z-index:99995;background:#1e1b16;display:flex;align-items:center;justify-content:center;user-select:none';
    const cv = document.createElement('canvas'); cv.width = 1000; cv.height = 640; cv.style.cssText = 'max-width:100vw;max-height:100vh;width:min(100vw,calc(100vh*1.5625))'; root.appendChild(cv); document.body.appendChild(root);
    const ctx = cv.getContext('2d'), VW = cv.width, VH = cv.height, ZOOM = 1.5;
    // the picture drawn once
    const pic = document.createElement('canvas'); pic.width = W; pic.height = H; const pc = pic.getContext('2d');
    if (pat.image) pc.drawImage(pat.image, 0, 0); else { pc.fillStyle = '#fff'; pc.fillRect(0, 0, W, H); pc.strokeStyle = '#000'; pc.lineWidth = pat.thickness || 22; pc.lineCap = 'round'; pc.lineJoin = 'round'; for (const s of polysOf(pat)) { pc.beginPath(); s.pts.forEach((p, i) => (i ? pc.lineTo(p[0], p[1]) : pc.moveTo(p[0], p[1]))); if (s.closed) pc.closePath(); pc.stroke(); } }
    let stitch = +(opts.stitchLength || localStorage.getItem('bf_sew_stitch') || (D.settings && D.settings.stitchLength) || 12);
    let g = null, mode = opts.mode === 'manual' || opts.mode === 'auto' ? opts.mode : 'choose', raf = 0, last = performance.now(), closed = false;
    const keys = new Set(), prev = { x: true, sq: true, c: true, q: true, k1: true, k2: true, lf: true, rt: true };   // a button still held from opening the machine is not a choice
    const onDown = (e) => { if (!e.repeat) keys.add(e.code); if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.code)) e.preventDefault(); e.stopImmediatePropagation(); };
    const onUp = (e) => { keys.delete(e.code); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', onDown, true); window.addEventListener('keyup', onUp, true);
    const edge = (n, on) => { const w = prev[n]; prev[n] = on; return on && !w; };
    function read() {
      let mx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0), my = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
      let sq = keys.has('Space'), x = keys.has('Enter') || keys.has('KeyX'), c = keys.has('KeyC'), q = keys.has('Escape'), k1 = keys.has('Digit1'), k2 = keys.has('Digit2');
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      for (const pd0 of pads) { if (pd0.buttons[14] && pd0.buttons[14].pressed) mx = -1; if (pd0.buttons[15] && pd0.buttons[15].pressed) mx = 1; }
      for (const pd of pads) { const st = Sticks.read(pd, 'left'); if (st.x || st.y) { mx = st.x; my = st.y; } const b = (i) => !!(pd.buttons[i] && pd.buttons[i].pressed); sq = sq || b(2); x = x || b(0); c = c || b(1); q = q || b(9); }
      const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
      return { mx, my, xHeld: x, lf: edge('lf', mx < -0.6 || pads.some(g => g.axes[0] < -0.6)), rt: edge('rt', mx > 0.6 || pads.some(g => g.axes[0] > 0.6)), x: edge('x', x), sq: edge('sq', sq), circle: edge('c', c), quit: edge('q', q), k1: edge('k1', k1), k2: edge('k2', k2) };
    }
    function finish(res) { if (closed) return; closed = true; cancelAnimationFrame(raf); window.removeEventListener('keydown', onDown, true); window.removeEventListener('keyup', onUp, true); root.remove(); activeFlag = false; if (done) done(res); }
    const text = (t, x, y, size, col, al) => { ctx.font = '700 ' + size + 'px system-ui,sans-serif'; ctx.fillStyle = col || '#fff'; ctx.textAlign = al || 'left'; ctx.fillText(t, x, y); ctx.textAlign = 'left'; };
    function drawStitch(s) {
      const dx = s.x1 - s.x0, dy = s.y1 - s.y0, len = Math.hypot(dx, dy); if (!len) return;
      const gap = Math.min(len * 0.22, 3) / len, ax = s.x0 + dx * gap, ay = s.y0 + dy * gap, bx = s.x1 - dx * gap, by = s.y1 - dy * gap;
      const line = (w, col, off) => { ctx.lineWidth = w; ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(ax, ay + off); ctx.lineTo(bx, by + off); ctx.stroke(); };
      ctx.lineCap = 'round'; line(4.5, 'rgba(0,0,0,.45)', 1); line(3.5, s.ok > 0.9 ? '#facc15' : s.ok > 0.5 ? '#fb923c' : '#ef4444', 0); line(1, 'rgba(255,255,255,.65)', -0.8);
      ctx.fillStyle = '#57534e'; for (const [x, y] of [[s.x0, s.y0], [s.x1, s.y1]]) { ctx.beginPath(); ctx.arc(x, y, 1.3, 0, 7); ctx.fill(); }
    }
    function draw() {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#3b2f24'; ctx.fillRect(0, 0, VW, VH);
      // the camera stays on the needle (the automatic game turns the picture, the red line always points up)
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.translate(VW / 2, VH / 2); ctx.scale(ZOOM, ZOOM); ctx.rotate(-g.h); ctx.translate(-g.needle.x, -g.needle.y);
      ctx.drawImage(pic, 0, 0); ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 2; ctx.strokeRect(0, 0, g.W, g.H);
      ctx.lineCap = 'round'; ctx.lineWidth = 4;
      for (const s of g.stitches) drawStitch(s);
      if (g.mode === 'auto' && g.sew && g.last) { ctx.strokeStyle = 'rgba(250,204,21,.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(g.last.x, g.last.y); ctx.lineTo(g.needle.x, g.needle.y); ctx.stroke(); }   // loose thread
      if (g.mode === 'manual' && g.sew && g.len > 0) { const d = g.dir(g.ang); ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(g.needle.x, g.needle.y); ctx.lineTo(g.needle.x + d.x * g.len, g.needle.y + d.y * g.len); ctx.stroke(); const ex = g.needle.x + d.x * g.len, ey = g.needle.y + d.y * g.len; ctx.fillStyle = '#dc2626'; ctx.beginPath(); ctx.arc(ex, ey, 4, 0, 7); ctx.fill(); }
      if (g.mode === 'auto' && g.sew) { ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(g.needle.x, g.needle.y); const d = g.dir(g.h); ctx.lineTo(g.needle.x + d.x * 70, g.needle.y + d.y * 70); ctx.stroke(); }
      ctx.strokeStyle = g.sew ? '#0ea5e9' : '#475569'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(g.needle.x, g.needle.y, 6, 0, 7); ctx.moveTo(g.needle.x - 10, g.needle.y); ctx.lineTo(g.needle.x + 10, g.needle.y); ctx.moveTo(g.needle.x, g.needle.y - 10); ctx.lineTo(g.needle.x, g.needle.y + 10); ctx.stroke();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = 'rgba(15,23,42,.82)'; ctx.fillRect(0, 0, VW, 40); ctx.fillRect(0, VH - 38, VW, 38);
      text((g.mode === 'auto' ? '🧵 Automatic' : '🧵 Manual') + '   accuracy ' + Math.round(g.accuracy * 100) + '%   stitched ' + Math.round(g.coverage * 100) + '%   score ' + g.score, 12, 26, 18);
      text(g.sew ? (g.mode === 'auto' ? 'Foot DOWN  -  left / right: turn the picture  -  hold X: sew  -  SQ: lift foot  -  Circle: finish' : 'Needle DOWN  -  tilt the stick: aim and length  -  X: stitch to the arrow tip  -  SQ: lift  -  Circle: finish') : 'Needle up  -  stick: move  -  SQ: put the needle down  -  Circle: finish', 12, VH - 14, 15, '#e2e8f0');
      if (g.msg) text(g.msg, VW / 2, 74, 20, '#fde047', 'center');
      if (g.status === 'done') {
        ctx.fillStyle = 'rgba(2,6,23,.88)'; ctx.fillRect(0, 0, VW, VH); const f = g.final;
        text('Sewing finished', VW / 2, 190, 40, '#fff', 'center'); text(f.score + '%', VW / 2, 270, 64, f.score >= 70 ? '#4ade80' : '#fbbf24', 'center');
        text('★'.repeat(f.stars) + '☆'.repeat(3 - f.stars), VW / 2, 320, 34, '#fde047', 'center');
        text('accuracy ' + f.accuracy + '%  -  stitched ' + f.coverage + '% of the lines  -  ' + f.stitches + ' stitches', VW / 2, 370, 20, '#cbd5e1', 'center'); text('X / Enter to continue', VW / 2, 460, 18, '#94a3b8', 'center');
      }
    }
    function chooser(inp) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#3b2f24'; ctx.fillRect(0, 0, VW, VH);
      text('🧵 Sewing machine', VW / 2, 160, 44, '#fff', 'center'); text('Follow the black lines with your stitches', VW / 2, 210, 20, '#cbd5e1', 'center');
      text('Square / 1:   Manual   (aim an arrow, X stitches to its tip)', VW / 2, 300, 24, '#fde047', 'center'); text('X / 2:   Automatic   (hold X to sew, turn the picture)', VW / 2, 350, 24, '#fde047', 'center'); text('Stitch length  ◀  ' + stitch + '  ▶', VW / 2, 420, 22, '#7dd3fc', 'center'); text('left / right changes it  -  Esc / Start: leave', VW / 2, 460, 16, '#94a3b8', 'center');
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.setLineDash([Math.max(2, stitch - 6), 6]); ctx.beginPath(); ctx.moveTo(VW / 2 - 150, 490); ctx.lineTo(VW / 2 + 150, 490); ctx.stroke(); ctx.setLineDash([]);
      if (inp.lf || inp.rt) { stitch = clamp(stitch + (inp.rt ? 2 : -2), 6, 40); try { localStorage.setItem('bf_sew_stitch', stitch); } catch (e) { /* not saved */ } }
      if (inp.sq || inp.k1) return 'manual'; if (inp.x || inp.k2) return 'auto'; return null;
    }
    function frame(now) {
      if (closed) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now, inp = read();
      if (!g) {
        const m = mode === 'choose' ? chooser(inp) : mode; if (inp.quit) { finish({ quit: true }); return; }
        if (m) { g = new SewingGame(pat, m, { stitchLength: stitch }); }
      } else if (g.status === 'done') { if (inp.x || inp.sq || inp.quit) { finish(Object.assign({ mode: g.mode }, g.final)); return; } draw(); }
      else { if (inp.quit) { finish({ quit: true }); return; } g.step(dt, inp); draw(); }
      raf = requestAnimationFrame(frame);
    }
    let inp = null; raf = requestAnimationFrame(frame);
    return true;
  }
  window.Sewing = { start, load, active: () => activeFlag, data: () => D, patternById };
  load().then(() => { D.loaded = true; });
})();
