// cooking/art.js - canvas drawings of the food. Each food is painted once (skin outside, flesh inside);
// a cut piece is a window onto the flesh picture, so onion rings and tomato seeds stay where they were.
(function () {
  'use strict';
  const S = 3;   // picture pixels per millimetre
  const cache = new Map();
  const TAU = Math.PI * 2;

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f))));
    return 'rgb(' + c.join(',') + ')';
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ellipse = (g, x, y, rx, ry, rot, fill) => { g.beginPath(); g.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), rot || 0, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } };
  const path = (g, poly, ox, oy, s) => { g.beginPath(); poly.forEach((p, i) => (i ? g.lineTo(p[0] * s + ox, p[1] * s + oy) : g.moveTo(p[0] * s + ox, p[1] * s + oy))); g.closePath(); };

  function paintFlesh(g, d, w, h) {
    const cx = w / 2, cy = h / 2;
    g.fillStyle = d.flesh; g.fillRect(0, 0, w, h);
    const rim = (width, colour) => { g.lineWidth = width * 2; g.strokeStyle = colour; path(g, CookModel.outline(d), cx, cy, S); g.stroke(); };
    if (d.art === 'onion') {
      for (let i = 1; i < 8; i++) { g.lineWidth = 3; g.strokeStyle = i % 2 ? '#cdbf8f' : '#fffdf3'; ellipse(g, cx, cy, w / 2 * i / 8, h / 2 * i / 8); g.stroke(); }
      rim(4, d.skin);
    } else if (d.art === 'tomato') {
      for (let k = 0; k < 5; k++) {
        const a = k / 5 * TAU + 0.3, x = cx + Math.cos(a) * w * 0.24, y = cy + Math.sin(a) * h * 0.24;
        ellipse(g, x, y, w * 0.13, h * 0.09, a + Math.PI / 2, '#dc2626');
        for (let i = 0; i < 7; i++) ellipse(g, x + (rnd() - 0.5) * w * 0.17, y + (rnd() - 0.5) * h * 0.12, 4.5, 3, rnd() * 3, '#fde68a');
      }
      ellipse(g, cx, cy, w * 0.07, h * 0.07, 0, '#fecaca'); rim(5, d.skin);
    } else if (d.art === 'pepper') {
      ellipse(g, cx, cy, w * 0.3, h * 0.32, 0, '#d9f99d');
      for (let i = 0; i < 30; i++) ellipse(g, cx + (rnd() - 0.5) * w * 0.34, cy + (rnd() - 0.5) * h * 0.36, 4, 3, rnd() * 3, '#fef08a');
      rim(8, d.skin);
    } else if (d.art === 'mushroom') {
      g.fillStyle = '#d8c3a5'; ellipse(g, cx, cy + h * 0.05, w * 0.4, h * 0.22, 0, '#8d7259'); ellipse(g, cx, cy + h * 0.22, w * 0.14, h * 0.24, 0, '#f7eedc'); rim(4, d.skin);
    } else if (d.art === 'carrot') {
      ellipse(g, cx, cy, w * 0.47, h * 0.2, 0, '#fdba74'); rim(3, d.skin);
      g.strokeStyle = 'rgba(154,52,18,.35)'; g.lineWidth = 2; for (let x = 20; x < w; x += 34) { g.beginPath(); g.moveTo(x, 6); g.lineTo(x + 8, h * 0.28); g.stroke(); }
    } else if (d.art === 'cucumber') {
      ellipse(g, cx, cy, w * 0.46, h * 0.24, 0, '#ecfccb'); for (let x = w * 0.1; x < w * 0.9; x += 22) { ellipse(g, x, cy - h * 0.12, 6, 3.5, 0.4, '#bef264'); ellipse(g, x + 11, cy + h * 0.12, 6, 3.5, -0.4, '#bef264'); } rim(5, d.skin);
    } else if (d.art === 'meat') {
      g.strokeStyle = '#fbd5d5'; g.lineWidth = 3; for (let i = 0; i < 26; i++) { const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 20, y + (rnd() - 0.5) * 30, x + 45 * rnd() + 10, y + (rnd() - 0.5) * 24); g.stroke(); }
      rim(5, '#f5e1d0');
    } else if (d.art === 'strawberry') {
      ellipse(g, cx, cy, w * 0.14, h * 0.3, 0, '#fff1f2'); g.strokeStyle = '#fb7185'; g.lineWidth = 2; for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; g.beginPath(); g.moveTo(cx + Math.cos(a) * w * 0.14, cy + Math.sin(a) * h * 0.28); g.lineTo(cx + Math.cos(a) * w * 0.38, cy + Math.sin(a) * h * 0.4); g.stroke(); } rim(5, d.skin);
    } else if (d.art === 'banana') {
      for (let x = w * 0.08; x < w * 0.92; x += 20) { ellipse(g, x, cy - 6, 3, 2, 0, '#a16207'); ellipse(g, x + 9, cy + 7, 3, 2, 0, '#a16207'); } rim(3, '#fde68a');
    }
  }
  function paintSkin(g, d, w, h) {
    const cx = w / 2, cy = h / 2, grad = g.createRadialGradient(cx - w * 0.18, cy - h * 0.22, 2, cx, cy, Math.max(w, h) * 0.62);
    grad.addColorStop(0, shade(d.skin, 0.45)); grad.addColorStop(0.5, d.skin); grad.addColorStop(1, shade(d.skin, -0.35));
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    if (d.art === 'strawberry') for (let i = 0; i < 40; i++) ellipse(g, rnd() * w, rnd() * h, 2, 3, 0, '#fde68a');
    if (d.art === 'onion') { g.strokeStyle = 'rgba(146,95,30,.45)'; g.lineWidth = 2; for (let k = -3; k <= 3; k++) { g.beginPath(); g.moveTo(8, cy); g.quadraticCurveTo(cx, cy + k * h * 0.3, w - 8, cy); g.stroke(); } }
    if (d.art === 'meat') { g.fillStyle = '#f5e1d0'; g.fillRect(0, 0, w, h * 0.16); g.strokeStyle = 'rgba(255,235,235,.6)'; g.lineWidth = 3; for (let i = 0; i < 16; i++) { const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 30 * rnd(), y + 14 * (rnd() - 0.5)); g.stroke(); } }
    if (d.art === 'cucumber' || d.art === 'pepper') { g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 5; for (let k = -2; k <= 2; k++) { g.beginPath(); g.moveTo(0, cy + k * h * 0.18); g.quadraticCurveTo(cx, cy + k * h * 0.24, w, cy + k * h * 0.18); g.stroke(); } }
    if (d.art === 'mushroom' || d.art === 'carrot' || d.art === 'banana') for (let i = 0; i < 25; i++) ellipse(g, rnd() * w, rnd() * h, 1 + rnd() * 2, 1, rnd() * 3, 'rgba(80,45,15,.3)');
  }

  function sprite(id, def) {
    let s = cache.get(id);
    if (s) return s;
    const w = Math.ceil(def.w * S), h = Math.ceil(def.h * S), make = (paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; seed = 11 + id.length; paint(c.getContext('2d'), def, w, h); return c; };
    s = { skin: make(paintSkin), flesh: make(paintFlesh), w: def.w, h: def.h };
    cache.set(id, s);
    return s;
  }

  // one piece, centred on (x, y), `scale` canvas pixels per mm. brown: 0 raw .. 1 golden .. 2 burnt
  function piece(g, id, def, poly, x, y, scale, rot, brown, whole) {
    const sp = sprite(id, def), c = CookModel.centroid(poly);
    g.save(); g.translate(x, y); g.rotate(rot || 0); g.scale(scale, scale); g.translate(-c[0], -c[1]);
    path(g, poly, 0, 0, 1);
    g.save(); g.clip();
    g.drawImage(whole ? sp.skin : sp.flesh, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
    if (brown > 0.12) {
      g.fillStyle = brown < 1.3 ? 'rgba(146,84,14,' + Math.min(0.55, brown * 0.42) + ')' : 'rgba(28,14,4,' + Math.min(0.92, 0.45 + (brown - 1.3) * 0.6) + ')';
      g.fillRect(-sp.w, -sp.h, sp.w * 2, sp.h * 2);
    }
    g.restore();
    g.lineWidth = 1.1 / scale; g.strokeStyle = 'rgba(40,20,5,.45)'; g.stroke();
    g.restore();
  }

  // a heap of dry or lumpy things, or a puddle of liquid
  function heap(g, def, x, y, rx, ry, amount) {
    if (amount <= 0) return;
    if (def.kind === 'liquid') { ellipse(g, x, y, rx, ry, 0, def.colour); return; }
    ellipse(g, x, y, rx, ry, 0, shade(def.colour, -0.08));
    seed = 23;
    const lumps = def.kind === 'lumps';
    for (let i = 0; i < (lumps ? 46 : 120); i++) {
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.9;
      ellipse(g, x + Math.cos(a) * rx * r, y + Math.sin(a) * ry * r, lumps ? 8 : 3, lumps ? 8 : 2, 0, shade(def.colour, rnd() * 0.3 - 0.12));
    }
  }

  window.CookArt = { S, sprite, piece, heap, shade, ellipse, path };
})();
