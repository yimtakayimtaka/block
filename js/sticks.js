// sticks.js - how the analogue sticks respond: dead zones, sensitivity, response curve and flick boost.
// One place for the maths; the game asks Sticks.read(pad, 'left' | 'right') instead of reading pad.axes.
(function () {
  'use strict';

  const KEY = 'bf3d_sticks_v1';
  const DEFAULTS = {
    analogWalk: true,   // a small push on the left stick walks slowly
    left:  { dead: 0.14, outer: 0.05, sens: 1, curve: 'linear', exp: 2, boost: 0,   invertY: false },
    right: { dead: 0.14, outer: 0.02, sens: 1, curve: 'curve',  exp: 2, boost: 0.5, invertY: false }
  };
  const LIMITS = { dead: [0, 0.6], outer: [0, 0.4], sens: [0.2, 4], exp: [1, 4], boost: [0, 2] };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function clean(raw) {
    const out = JSON.parse(JSON.stringify(DEFAULTS));
    if (!raw || typeof raw !== 'object') return out;
    if (typeof raw.analogWalk === 'boolean') out.analogWalk = raw.analogWalk;
    for (const side of ['left', 'right']) {
      const src = raw[side] || {}, dst = out[side];
      for (const k of Object.keys(LIMITS)) if (Number.isFinite(src[k])) dst[k] = clamp(src[k], LIMITS[k][0], LIMITS[k][1]);
      if (src.curve === 'linear' || src.curve === 'curve') dst.curve = src.curve;
      if (typeof src.invertY === 'boolean') dst.invertY = src.invertY;
    }
    return out;
  }

  function load() {
    try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return clean(null); }
  }
  let cfg = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* storage unavailable */ } }

  // Deflection 0..1 -> response 0..sens (before flick boost).
  function response(r, c) {
    if (!(r > c.dead)) return 0;
    const m = Math.min(1, (r - c.dead) / Math.max(0.05, 1 - c.dead - c.outer));
    return (c.curve === 'linear' ? m : Math.pow(m, c.exp)) * c.sens;
  }

  // Radial dead zone, so diagonals behave the same as straight pushes. `flick` is 0..1.
  function shape(x, y, c, flick = 0) {
    x = x || 0; y = y || 0;
    const r = Math.hypot(x, y), k = response(r, c) * (1 + flick * c.boost);
    if (!k) return { x: 0, y: 0 };
    return { x: x / r * k, y: y / r * k * (c.invertY ? -1 : 1) };
  }

  // Flick boost: how quickly the stick is being pushed outward. Fades over about half a second.
  const track = new Map();
  function flickOf(key, r, dead, now) {
    let s = track.get(key);
    if (!s || now - s.t > 250) { track.set(key, { r, t: now, f: 0 }); return 0; }
    const ms = now - s.t;
    if (ms < 4) return s.f;               // several readers in one frame share one sample
    const dt = ms / 1000;
    const speed = (r - s.r) / dt;         // full travels per second
    const hit = clamp((speed - 2) / 6, 0, 1);
    s.f = r > dead ? Math.max(s.f * Math.exp(-dt / 0.4), hit) : 0;
    s.r = r; s.t = now;
    return s.f;
  }

  function read(pad, side, now) {
    if (!pad || !pad.axes) return { x: 0, y: 0 };
    const i = side === 'right' ? 2 : 0, x = pad.axes[i] || 0, y = pad.axes[i + 1] || 0, c = cfg[side];
    const f = flickOf((pad.index || 0) + side, Math.min(1, Math.hypot(x, y)), c.dead, now ?? performance.now());
    return shape(x, y, c, f);
  }

  function set(side, key, value) {
    const next = JSON.parse(JSON.stringify(cfg));
    if (side) next[side][key] = value; else next[key] = value;
    cfg = clean(next); save();
  }
  function reset() { cfg = clean(null); save(); }

  // ---------------------------------------------------------------- settings panel (Controls window)
  const SLIDERS = [
    ['sens', 'Sensitivity', 0.05, (v) => Math.round(v * 100) + '%'],
    ['dead', 'Dead zone (centre)', 0.01, (v) => Math.round(v * 100) + '%'],
    ['outer', 'Dead zone (outer edge)', 0.01, (v) => Math.round(v * 100) + '%'],
    ['exp', 'Curve strength', 0.1, (v) => v.toFixed(1)],
    ['boost', 'Flick boost (fast push = faster)', 0.05, (v) => (v ? '+' + Math.round(v * 100) + '%' : 'off')]
  ];
  let raf = 0;

  function panelHtml(side, title) {
    const c = cfg[side];
    const sliders = SLIDERS.map(([k, label, step, fmt]) =>
      `<label class="block mt-1.5 ${k === 'exp' && c.curve === 'linear' ? 'opacity-40' : ''}"><span class="flex justify-between text-[11px] text-slate-300"><span>${label}</span><b data-out="${side}.${k}">${fmt(c[k])}</b></span>
        <input type="range" class="w-full" data-side="${side}" data-key="${k}" min="${LIMITS[k][0]}" max="${LIMITS[k][1]}" step="${step}" value="${c[k]}" ${k === 'exp' && c.curve === 'linear' ? 'disabled' : ''}></label>`).join('');
    return `<div class="rounded-xl bg-slate-900/80 border border-slate-700/70 p-3">
      <div class="flex items-center justify-between gap-2"><h3 class="text-sm font-black text-cyan-200">${title}</h3>
        <select class="px-2 py-1 rounded bg-slate-800 border border-slate-600 text-xs text-white" data-side="${side}" data-key="curve">
          <option value="linear" ${c.curve === 'linear' ? 'selected' : ''}>Linear</option>
          <option value="curve" ${c.curve === 'curve' ? 'selected' : ''}>Curved</option></select></div>
      <div class="flex gap-3 mt-2"><canvas data-graph="${side}" width="120" height="120" class="rounded bg-slate-950 shrink-0" style="width:120px;height:120px"></canvas><div class="flex-1 min-w-0">${sliders}</div></div>
      ${side === 'right'
        ? `<label class="flex items-center gap-2 mt-2 text-xs text-slate-300"><input type="checkbox" data-side="right" data-key="invertY" ${c.invertY ? 'checked' : ''}> Invert up / down</label>`
        : `<label class="flex items-center gap-2 mt-2 text-xs text-slate-300"><input type="checkbox" data-key="analogWalk" ${cfg.analogWalk ? 'checked' : ''}> Walking speed follows how far the stick is pushed</label>`}
    </div>`;
  }

  function drawGraph(canvas, side) {
    const g = canvas.getContext('2d'); if (!g) return;
    const c = cfg[side], W = canvas.width, top = Math.max(1, c.sens * (1 + c.boost));
    const px = (r) => 4 + r * (W - 8), py = (v) => W - 4 - (v / top) * (W - 8);
    g.clearRect(0, 0, W, W);
    g.fillStyle = '#334155'; g.fillRect(px(0), 4, px(c.dead) - px(0), W - 8);
    const line = (mult, colour, dash) => {
      g.strokeStyle = colour; g.lineWidth = 2; g.setLineDash(dash); g.beginPath();
      for (let i = 0; i <= 60; i++) { const r = i / 60, v = response(r, c) * mult; if (i) g.lineTo(px(r), py(v)); else g.moveTo(px(r), py(v)); }
      g.stroke(); g.setLineDash([]);
    };
    if (c.boost) line(1 + c.boost, '#f59e0b', [4, 3]);
    line(1, '#34d399', []);
    let pad = null;
    try { pad = [...(navigator.getGamepads?.() || [])].find(Boolean); } catch (e) { /* no pads */ }
    if (pad) {
      const i = side === 'right' ? 2 : 0, r = Math.min(1, Math.hypot(pad.axes[i] || 0, pad.axes[i + 1] || 0));
      const o = read(pad, side), v = Math.hypot(o.x, o.y);
      g.fillStyle = '#f8fafc'; g.beginPath(); g.arc(px(r), py(Math.min(top, v)), 4, 0, 7); g.fill();
    }
  }

  function renderPanel(host) {
    if (!host) return;
    host.innerHTML = `<h3 class="mt-4 text-sm font-black text-emerald-300">Analogue sticks</h3>
      <p class="text-[11px] text-slate-400">The graph shows stick push (across) against movement (up). Grey is the dead zone, the dashed line is a fast flick. Move a stick to see the white dot.</p>
      <div class="mt-2 grid md:grid-cols-2 gap-3">${panelHtml('left', 'Left stick (move)')}${panelHtml('right', 'Right stick (look / aim)')}</div>
      <button data-padfix class="mt-2 px-3 py-1.5 rounded-lg bg-slate-700 text-xs text-white">🕹 A stick moves the wrong way, or only right and down? Set up this pad</button>`;
    host.querySelector('[data-padfix]')?.addEventListener('click', () => window.PadFix?.wizard());
    host.querySelectorAll('input,select').forEach((el) => {
      const side = el.dataset.side || null, key = el.dataset.key;
      el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
        set(side, key, el.type === 'checkbox' ? el.checked : (el.tagName === 'SELECT' ? el.value : Number(el.value)));
        if (el.tagName === 'SELECT') { renderPanel(host); return; }
        const def = SLIDERS.find((s) => s[0] === key), out = host.querySelector(`[data-out="${side}.${key}"]`);
        if (def && out) out.textContent = def[3](cfg[side][key]);
      });
    });
    cancelAnimationFrame(raf);
    const tick = () => {
      if (!host.isConnected || !host.offsetParent) return;   // window closed
      host.querySelectorAll('canvas[data-graph]').forEach((cv) => drawGraph(cv, cv.dataset.graph));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  const api = { DEFAULTS, LIMITS, clean, response, shape, read, set, reset, renderPanel, get: () => cfg };
  if (typeof window !== 'undefined') window.Sticks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
