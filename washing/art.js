// washing/art.js - the crockery, the dirt and the motion symbols, all drawn on a canvas.
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const rng = (seed) => () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const ell = (g, x, y, rx, ry, fill, stroke, lw = 3) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); } };
  const rr = (g, x, y, w, h, r, fill, stroke) => { g.beginPath(); g.roundRect(x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 3; g.stroke(); } };
  const EDGE = 'rgba(15,23,42,.55)';

  // drawn around (0,0) at its natural size
  function shape(g, def) {
    const s = def.size, c = def.colour;
    if (def.shape === 'plate') { ell(g, 0, 0, s, s, c, EDGE); ell(g, 0, 0, s * 0.68, s * 0.68, null, 'rgba(100,116,139,.45)', 4); ell(g, 0, 0, s * 0.9, s * 0.9, null, '#60a5fa', 4); }
    else if (def.shape === 'platter') { ell(g, 0, 0, s * 1.3, s * 0.85, c, EDGE); ell(g, 0, 0, s * 0.98, s * 0.6, null, 'rgba(100,116,139,.45)', 4); ell(g, 0, 0, s * 1.19, s * 0.77, null, '#f59e0b', 5); }
    else if (def.shape === 'bowl') { ell(g, 0, 0, s, s, c, EDGE); ell(g, 0, 0, s * 0.78, s * 0.78, 'rgba(14,116,144,.14)', 'rgba(100,116,139,.45)', 4); ell(g, -s * 0.2, -s * 0.24, s * 0.22, s * 0.12, 'rgba(255,255,255,.7)'); }
    else if (def.shape === 'mug') { g.beginPath(); g.arc(s * 0.92, 0, s * 0.45, -1.4, 1.4); g.strokeStyle = c; g.lineWidth = s * 0.22; g.stroke(); ell(g, 0, 0, s, s, c, EDGE); ell(g, 0, 0, s * 0.76, s * 0.76, '#7f1d1d22', 'rgba(100,116,139,.5)', 4); }
    else if (def.shape === 'glass') { g.beginPath(); g.moveTo(-s * 0.66, -s * 1.1); g.lineTo(s * 0.66, -s * 1.1); g.lineTo(s * 0.48, s * 1.1); g.lineTo(-s * 0.48, s * 1.1); g.closePath(); g.fillStyle = 'rgba(186,230,253,.55)'; g.fill(); g.strokeStyle = '#e0f2fe'; g.lineWidth = 4; g.stroke(); ell(g, 0, -s * 1.1, s * 0.66, s * 0.16, null, '#e0f2fe', 4); rr(g, -s * 0.38, -s * 0.8, s * 0.12, s * 1.5, 6, 'rgba(255,255,255,.55)'); }
    else if (def.shape === 'knife') { g.beginPath(); g.moveTo(-s * 0.12, s * 0.15); g.lineTo(-s * 0.12, -s * 0.8); g.quadraticCurveTo(-s * 0.06, -s, s * 0.04, -s); g.quadraticCurveTo(s * 0.2, -s * 0.55, s * 0.13, s * 0.15); g.closePath(); g.fillStyle = c; g.fill(); g.strokeStyle = EDGE; g.lineWidth = 3; g.stroke(); rr(g, -s * 0.13, s * 0.12, s * 0.27, s * 0.86, s * 0.1, '#1f2937', EDGE); ell(g, 0, s * 0.38, 6, 6, '#e5e7eb'); ell(g, 0, s * 0.7, 6, 6, '#e5e7eb'); }
    else if (def.shape === 'fork') { for (let i = 0; i < 4; i++) rr(g, -s * 0.2 + i * s * 0.115, -s, s * 0.062, s * 0.48, 6, c, EDGE); rr(g, -s * 0.2, -s * 0.6, s * 0.41, s * 0.24, s * 0.1, c, EDGE); rr(g, -s * 0.07, -s * 0.42, s * 0.14, s * 1.4, s * 0.07, c, EDGE); }
    else if (def.shape === 'spoon') { rr(g, -s * 0.065, -s * 0.45, s * 0.13, s * 1.43, s * 0.065, c, EDGE); ell(g, 0, -s * 0.66, s * 0.25, s * 0.36, c, EDGE); ell(g, -s * 0.05, -s * 0.72, s * 0.11, s * 0.2, 'rgba(255,255,255,.55)'); }
    else if (def.shape === 'pan') { rr(g, s * 0.85, -s * 0.13, s * 0.95, s * 0.26, s * 0.12, '#1f2937', EDGE); ell(g, 0, 0, s, s, c, '#0f172a', 6); ell(g, 0, 0, s * 0.8, s * 0.8, '#334155', 'rgba(148,163,184,.4)', 3); }
  }
  // places inside the item's outline for the dirt
  function spot(def, r) {
    const s = def.size, a = r() * TAU, d = Math.sqrt(r()) * 0.68;
    if (def.shape === 'knife' || def.shape === 'fork' || def.shape === 'spoon') return null;
    if (def.shape === 'platter') return [Math.cos(a) * d * s * 1.25, Math.sin(a) * d * s * 0.8];
    if (def.shape === 'glass') return [Math.cos(a) * d * s * 0.6, Math.sin(a) * d * s * 1.3];
    return [Math.cos(a) * d * s, Math.sin(a) * d * s];
  }
  const DIRT = ['#92400e', '#b91c1c', '#65a30d', '#a16207', '#7c2d12', '#ca8a04'];
  // stains[i] = 1 (all there) .. 0 (gone)
  function stains(g, def, seed, levels) {
    const r = rng(seed), n = levels.length, thin = def.shape === 'knife' || def.shape === 'fork' || def.shape === 'spoon';
    levels.forEach((level, i) => {
      const p = thin ? [(r() - 0.5) * def.size * 0.1, def.size * (-0.82 + 1.6 * (i + 0.5) / n)] : spot(def, r);
      const colour = DIRT[Math.floor(r() * DIRT.length)], size = (thin ? 0.09 : 0.19) * def.size * (0.85 + r() * 0.5);
      const blobs = Array.from({ length: 6 }, () => [(r() - 0.5) * size * 1.5, (r() - 0.5) * size * 1.2, size * (0.3 + r() * 0.45)]);
      if (level <= 0) return;
      g.save(); g.globalAlpha = 0.9 * level;
      for (const [x, y, rad] of blobs) ell(g, p[0] + x, p[1] + y, rad, rad * 0.85, colour);
      g.restore();
    });
  }
  function item(g, def, seed, levels, x, y, scale = 1, tilt = 0) {
    g.save(); g.translate(x, y); g.rotate(tilt); g.scale(scale, scale);
    shape(g, def);
    if (levels) stains(g, def, seed, levels);
    g.restore();
  }
  function sparkle(g, x, y, r, colour = '#fef9c3') {
    g.fillStyle = colour; g.beginPath();
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, d = i % 2 ? r * 0.25 : r; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * d, y + Math.sin(a) * d); }
    g.fill();
  }
  // a motion symbol: a stick (L or R) with a straight arrow or a turning one. fill = 0..1
  function glyph(g, a, x, y, r, fill) {
    const done = fill >= 1, col = done ? '#4ade80' : a.stick === 'L' ? '#38bdf8' : '#fbbf24';
    ell(g, x, y, r, r, done ? '#14532d' : '#0f172a', col, 4);
    if (fill > 0 && !done) { g.beginPath(); g.arc(x, y, r + 6, -Math.PI / 2, -Math.PI / 2 + TAU * fill); g.strokeStyle = '#4ade80'; g.lineWidth = 5; g.stroke(); }
    g.save(); g.translate(x, y); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = r * 0.16; g.lineCap = 'round';
    const head = (hx, hy, dir) => { const s = r * 0.3; g.beginPath(); g.moveTo(hx + Math.cos(dir) * s, hy + Math.sin(dir) * s); g.lineTo(hx + Math.cos(dir + 2.3) * s, hy + Math.sin(dir + 2.3) * s); g.lineTo(hx + Math.cos(dir - 2.3) * s, hy + Math.sin(dir - 2.3) * s); g.fill(); };
    if (a.move === 'cw' || a.move === 'ccw') {
      const cw = a.move === 'cw', R = r * 0.52, from = cw ? -2.2 : -0.94, to = cw ? 2.6 : -5.74;
      g.beginPath(); g.arc(0, 0, R, from, to, !cw); g.stroke();
      head(Math.cos(to) * R, Math.sin(to) * R, to + (cw ? Math.PI / 2 : -Math.PI / 2));
    } else {
      const ang = { up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0 }[a.move], l = r * 0.5;
      g.beginPath(); g.moveTo(-Math.cos(ang) * l, -Math.sin(ang) * l); g.lineTo(Math.cos(ang) * l * 0.7, Math.sin(ang) * l * 0.7); g.stroke();
      head(Math.cos(ang) * l * 0.75, Math.sin(ang) * l * 0.75, ang);
    }
    g.restore();
    g.font = '800 ' + Math.round(r * 0.55) + 'px system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = col; g.fillText(a.stick, x - r * 0.85, y - r * 0.72); g.textAlign = 'left';
  }
  window.WashArt = { item, sparkle, glyph, ell, rr };
})();
