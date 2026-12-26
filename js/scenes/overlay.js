/* 2D layer drawn over the 3D view during a scene: text overlays, screen transitions, letterbox bars. */
(function () {
  'use strict';
  const FONTS = ['Inter', 'Georgia', 'Times New Roman', 'Impact', 'Arial Black', 'Trebuchet MS', 'Verdana', 'Courier New', 'JetBrains Mono', 'Comic Sans MS', 'Papyrus', 'fantasy', 'cursive'];
  const KINDS = [['fade', 'Fade'], ['cubes', 'Cubify'], ['slide-left', 'Slide left'], ['slide-right', 'Slide right'], ['slide-up', 'Slide up'], ['slide-down', 'Slide down'], ['wipe', 'Wipe'], ['iris', 'Iris (circle)'], ['blinds', 'Blinds'], ['pixels', 'Dissolve'], ['flash', 'Flash']];
  const smooth = (u) => u * u * (3 - 2 * u);
  const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

  // draw the "cover" (a colour or a snapshot of the previous shot). k: 0 = it covers everything ... 1 = completely gone.
  function transition(g, W, H, kind, k, cover) {
    if (k >= 1) return;
    k = Math.max(0, k); const u = smooth(k), img = typeof cover !== 'string';
    const paint = (x, y, w, h) => { if (w <= 0 || h <= 0) return; if (!img) { g.fillStyle = cover; g.fillRect(x, y, w, h); } else { const sx = cover.width / W, sy = cover.height / H; g.drawImage(cover, x * sx, y * sy, w * sx, h * sy, x, y, w, h); } };
    const all = () => { if (!img) paint(0, 0, W, H); else g.drawImage(cover, 0, 0, W, H); };
    g.save();
    switch (kind) {
      case 'slide-left': case 'slide-right': case 'slide-up': case 'slide-down': {
        const dx = kind === 'slide-left' ? -W * u : kind === 'slide-right' ? W * u : 0, dy = kind === 'slide-up' ? -H * u : kind === 'slide-down' ? H * u : 0;
        g.translate(dx, dy); all(); break;
      }
      case 'wipe': paint(W * u, 0, W * (1 - u) + 1, H); break;
      case 'iris': { g.beginPath(); g.rect(0, 0, W, H); g.arc(W / 2, H / 2, u * Math.hypot(W, H) / 2 + 0.01, 0, Math.PI * 2, true); g.clip('evenodd'); all(); break; }
      case 'blinds': { const n = 10, h = H / n; for (let i = 0; i < n; i++) paint(0, i * h, W, Math.ceil(h * (1 - u))); break; }
      case 'pixels': { const s = Math.max(12, W / 48); for (let y = 0; y * s < H; y++) for (let x = 0; x * s < W; x++) if (hash(x, y) >= k) paint(x * s, y * s, Math.min(s + 1, W - x * s), Math.min(s + 1, H - y * s)); break; }
      case 'cubes': {
        const s = Math.max(40, W / 14), nx = Math.ceil(W / s), ny = Math.ceil(H / s);
        for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
          const d = (x + y) / Math.max(1, nx + ny - 2) * 0.6, q = smooth(Math.max(0, Math.min(1, (k - d) / 0.4))); if (q >= 1) continue;
          const c = Math.cos(q * Math.PI / 2), w = Math.min(s, W - x * s), h = Math.min(s, H - y * s), cx = x * s + w / 2;
          g.save(); g.translate(cx, 0); g.scale(Math.max(0.001, c), 1); g.translate(-cx, 0); paint(x * s, y * s, w + 1, h + 1);
          if (q > 0) { g.fillStyle = 'rgba(0,0,0,' + (q * 0.65) + ')'; g.fillRect(x * s, y * s, w + 1, h + 1); g.strokeStyle = 'rgba(255,255,255,' + (0.35 * c) + ')'; g.strokeRect(x * s + 1, y * s + 1, w - 2, h - 2); }
          g.restore();
        }
        break;
      }
      case 'flash': g.globalAlpha = 1 - k; g.fillStyle = typeof cover === 'string' && cover !== '#000000' ? cover : '#ffffff'; g.fillRect(0, 0, W, H); break;
      default: g.globalAlpha = 1 - u; all();
    }
    g.restore();
  }

  // t = { text, x, y (percent of the view), size (percent of height), color, alpha, rot (degrees), font, bold, italic, outline, align }. Returns its box.
  function text(g, W, H, t) {
    if (!t.text) return null;
    const px = Math.max(6, (t.size || 8) / 100 * H), lines = String(t.text).split('\n'), lh = px * 1.2;
    g.save(); g.globalAlpha = Math.max(0, Math.min(1, t.alpha == null ? 1 : t.alpha));
    g.translate((t.x == null ? 50 : t.x) / 100 * W, (t.y == null ? 50 : t.y) / 100 * H); g.rotate((t.rot || 0) * Math.PI / 180);
    g.font = (t.italic ? 'italic ' : '') + (t.bold === false ? '400 ' : '800 ') + px + 'px "' + (t.font || 'Inter') + '", sans-serif';
    g.textAlign = t.align || 'center'; g.textBaseline = 'middle'; let w = 0;
    lines.forEach((s, i) => {
      const y = (i - (lines.length - 1) / 2) * lh; w = Math.max(w, g.measureText(s).width);
      if (t.outline !== false) { g.lineJoin = 'round'; g.lineWidth = Math.max(2, px / 9); g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(s, 0, y); }
      g.fillStyle = t.color || '#ffffff'; g.fillText(s, 0, y);
    });
    g.restore();
    return { x: (t.x == null ? 50 : t.x) / 100 * W, y: (t.y == null ? 50 : t.y) / 100 * H, w, h: lh * lines.length };
  }

  function letterbox(g, W, H, amount) { const h = H * 0.085 * amount; g.fillStyle = '#000'; g.fillRect(0, 0, W, h); g.fillRect(0, H - h, W, h); }

  function create() {
    const cv = document.createElement('canvas'); cv.className = 'scene-overlay'; cv.style.cssText = 'position:fixed;pointer-events:none;z-index:99980;left:0;top:0';
    document.body.appendChild(cv); const g = cv.getContext('2d');
    return {
      canvas: cv,
      begin(rect) { const W = Math.max(1, Math.round(rect.w)), H = Math.max(1, Math.round(rect.h)); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; } cv.style.left = rect.x + 'px'; cv.style.top = rect.y + 'px'; cv.style.width = W + 'px'; cv.style.height = H + 'px'; g.clearRect(0, 0, W, H); return { g, W, H }; },
      remove() { cv.remove(); }
    };
  }
  window.SceneOverlay = { FONTS, KINDS, transition, text, letterbox, create };
})();
