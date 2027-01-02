// washing/ui.js - the sink. The rules live in washing/model.js; here is the drawing and the controls.
// Open with Washing.open() or Washing.open({ shift: 'lunch' }).
(function () {
  'use strict';
  const M = window.WashModel, A = window.WashArt;
  const W = 1200, H = 760, TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const SINK = { x: 600, y: 365 }, PILE = { x: 1050, y: 450 }, RACK = { x: 155, y: 150 };

  let data = null, open_ = false, S = null;

  async function load() {
    let d = null;
    try { const r = await fetch('data/washing.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    d = d || window.WASHING_FALLBACK;
    if (d && Array.isArray(d.items) && Array.isArray(d.shifts)) data = d;
    return data;
  }

  // ---------------------------------------------------------------- sound
  let actx = null;
  function beep(freq, dur = 0.08, type = 'triangle', vol = 0.06) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
      o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur);
    } catch (e) { /* no sound */ }
  }

  // ---------------------------------------------------------------- input: pad + keyboard + on-screen buttons
  const KEYS = { l2: ['KeyQ'], r2: ['KeyE'], a: ['Space', 'Enter'], b: ['KeyC', 'Escape'], up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'] };
  const PAD = { l2: [6], r2: [7], a: [0], b: [1, 9], up: [12], down: [13] };
  function makeInput(cv) {
    const keys = new Set(), virtual = new Set(), prev = {};
    for (const k of Object.keys(PAD)) prev[k] = true;   // buttons still down from opening do not count
    const clicks = [];
    const used = new Set(['Space', 'Tab', 'Escape', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    const kd = (e) => { keys.add(e.code); if (!e.repeat) for (const [n, list] of Object.entries(KEYS)) if (list.includes(e.code)) virtual.add(n); if (used.has(e.code)) e.preventDefault(); e.stopImmediatePropagation(); };
    const ku = (e) => { keys.delete(e.code); e.stopImmediatePropagation(); };
    const blur = () => keys.clear();
    window.addEventListener('keydown', kd, true); window.addEventListener('keyup', ku, true); window.addEventListener('blur', blur);
    cv.addEventListener('pointerdown', (e) => { const r = cv.getBoundingClientRect(); clicks.push({ x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }); });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());

    function read() {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      const k = (c) => (keys.has(c) ? 1 : 0);
      // sticks are read raw (not through the response curve) so that a full circle stays a full circle
      const out = { L: { x: k('KeyD') - k('KeyA'), y: k('KeyS') - k('KeyW') }, R: { x: k('ArrowRight') - k('ArrowLeft'), y: k('ArrowDown') - k('ArrowUp') }, edge: {}, click: clicks.shift() || null };
      for (const p of pads) {
        if (Math.hypot(p.axes[0] || 0, p.axes[1] || 0) > 0.25) out.L = { x: p.axes[0], y: p.axes[1] };
        if (Math.hypot(p.axes[2] || 0, p.axes[3] || 0) > 0.25) out.R = { x: p.axes[2], y: p.axes[3] };
      }
      for (const [name, idx] of Object.entries(PAD)) {
        const on = pads.some((p) => idx.some((i) => p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5)));
        out.edge[name] = (on && !prev[name]) || virtual.has(name);
        prev[name] = on;
      }
      // the left stick also moves up and down the shift list
      const tilt = pads.some((p) => p.axes[1] < -0.6) ? -1 : pads.some((p) => p.axes[1] > 0.6) ? 1 : 0;
      if (tilt && tilt !== prev.tilt) out.edge[tilt < 0 ? 'up' : 'down'] = true;
      prev.tilt = tilt;
      virtual.clear();
      return out;
    }
    const dispose = () => { window.removeEventListener('keydown', kd, true); window.removeEventListener('keyup', ku, true); window.removeEventListener('blur', blur); };
    return { read, dispose };
  }

  const text = (g, t, x, y, size = 18, colour = '#f8fafc', align = 'left', weight = 700) => { g.font = weight + ' ' + size + 'px system-ui, sans-serif'; g.fillStyle = colour; g.textAlign = align; g.fillText(t, x, y); g.textAlign = 'left'; };
  const button = (g, x, y, w, h, label, fill, act) => { A.rr(g, x, y, w, h, 12, fill, 'rgba(255,255,255,.25)'); text(g, label, x + w / 2, y + h / 2 + 6, 17, '#fff', 'center', 800); S.buttons.push({ x, y, w, h, act }); };
  const clock = (t) => Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');
  const best = () => { try { return JSON.parse(localStorage.getItem('bf_wash_best') || '{}'); } catch (e) { return {}; } };
  const say = (m, secs = 2) => { S.msg = m; S.msgT = secs; };

  // ---------------------------------------------------------------- session
  function begin(id) {
    const shift = data.shifts.find((s) => s.id === id || s.name.toLowerCase() === String(id).toLowerCase());
    if (!shift) return false;
    Object.assign(S, { mode: 'play', shift, w: M.makeShift(data, shift), result: null, msg: '', msgT: 0, quitAsk: 0, fly: [], bubbles: [], stroke: { L: null, R: null }, fade: [], shake: 0 });
    say('Press R2 to pick up the first item', 4);
    return true;
  }
  function doPickUp() {
    const w = S.w;
    if (w.hands) { S.shake = 0.35; say('Your hands are full: put this one away with L2'); beep(120, 0.12, 'square'); return; }
    if (!M.pickUp(w)) return;
    S.fade = M.actionsOf(w.hands.steps).map(() => 1);
    S.fly.push({ def: w.hands.def, seed: w.hands.seed, levels: S.fade.slice(), from: PILE, to: SINK, t: 0, into: true });
    beep(420, 0.07);
  }
  function doPutAway() {
    const w = S.w;
    if (!w.hands) { say('Nothing in your hands: R2 picks up'); return; }
    const hands = w.hands;
    if (!M.putAway(w)) return;
    const r = w.racked[w.racked.length - 1];
    S.fly = S.fly.filter((f) => !f.into);
    S.fly.push({ def: hands.def, seed: hands.seed, levels: M.actionsOf(hands.steps).map((a) => (a.done ? 0 : 1)), from: SINK, to: RACK, t: 0 });
    if (!r.clean) say(hands.def.name + ' put away dirty!');
    else S.msgT = 0;
    beep(r.clean ? 660 : 200, 0.09);
    if (w.finished) finish();
  }
  function finish() {
    const r = M.score(S.w);
    S.mode = 'done'; S.result = r; r.coins = 0; r.best = false;
    const p = window.WorldEngine?.players?.[0], full = data.reward?.[S.shift.id] || 0;
    const coins = r.stars >= 3 ? full : r.stars === 2 ? Math.floor(full / 2) : 0;
    if (coins && p && window.InventoryEngine?.add) { try { window.InventoryEngine.add(p, 'coin', coins); r.coins = coins; } catch (e) { console.warn('washing reward', e); } }
    try {
      const all = best(), old = all[S.shift.id];
      if (!old || r.score > old.score || (r.score === old.score && r.time < old.time)) { all[S.shift.id] = { score: r.score, time: r.time }; localStorage.setItem('bf_wash_best', JSON.stringify(all)); r.best = true; }
    } catch (e) { /* not saved */ }
    beep(880, 0.18); setTimeout(() => beep(1320, 0.3), 130);
  }

  // ---------------------------------------------------------------- one frame
  function tick(dt, inp) {
    S.t += dt;
    let act = null;
    if (inp.click) { const b = S.buttons.find((q) => inp.click.x >= q.x && inp.click.x <= q.x + q.w && inp.click.y >= q.y && inp.click.y <= q.y + q.h); if (b) act = b.act; }
    S.buttons = [];
    if (S.mode === 'menu') {
      const n = data.shifts.length;
      if (inp.edge.up) S.sel = (S.sel + n - 1) % n;
      if (inp.edge.down) S.sel = (S.sel + 1) % n;
      if (act && act.startsWith('shift:')) S.sel = Number(act.slice(6));
      if (inp.edge.a || inp.edge.r2 || act === 'start') { begin(data.shifts[S.sel].id); return draw(inp); }
      if (inp.edge.b || act === 'quit') return close();
    } else if (S.mode === 'done') {
      if (inp.edge.a || act === 'again') { begin(S.shift.id); return draw(inp); }
      if (inp.edge.b || act === 'menu') { S.mode = 'menu'; return draw(inp); }
    } else play(dt, inp, act);
    draw(inp);
  }
  function play(dt, inp, act) {
    const w = S.w;
    S.quitAsk = Math.max(0, S.quitAsk - dt); S.msgT = Math.max(0, S.msgT - dt); S.shake = Math.max(0, S.shake - dt);
    if (inp.edge.b || act === 'quit') {
      if (S.quitAsk > 0) { S.mode = 'menu'; return; }
      S.quitAsk = 2.5; say('Press again to give up on this shift', 2.5);
    }
    if (inp.edge.r2 || act === 'r2') doPickUp();
    if (inp.edge.l2 || act === 'l2') doPutAway();
    if (S.mode !== 'play') return;
    const r = M.washStep(w, dt, inp);
    for (const a of r.done) {
      S.stroke[a.stick] = { move: a.move, t: 0 };
      beep(520 + 60 * M.actionsOf(w.hands.steps).filter((q) => q.done).length, 0.09);
      for (let i = 0; i < 14; i++) S.bubbles.push({ x: SINK.x + (Math.random() - 0.5) * 240, y: SINK.y + (Math.random() - 0.5) * 200, r: 5 + Math.random() * 14, life: 0.5 + Math.random() * 0.8 });
    }
    if (r.mistakes) { S.shake = 0.2; beep(110, 0.08, 'square', 0.04); }
    if (r.cleaned) { say('Squeaky clean! L2 puts it away'); beep(990, 0.2); }
    if (w.hands) M.actionsOf(w.hands.steps).forEach((a, i) => { if (a.done) S.fade[i] = Math.max(0, S.fade[i] - dt * 3.5); });
    for (const side of ['L', 'R']) if (S.stroke[side] && (S.stroke[side].t += dt) > 0.45) S.stroke[side] = null;
    for (const b of S.bubbles) { b.life -= dt; b.y -= dt * 26; }
    S.bubbles = S.bubbles.filter((b) => b.life > 0);
    for (const f of S.fly) f.t += dt * 6;
    S.fly = S.fly.filter((f) => f.t < 1);
  }

  // ---------------------------------------------------------------- drawing
  function kitchen(g) {
    g.fillStyle = '#0f172a'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#1e293b'; g.lineWidth = 3;
    for (let x = 0; x <= W; x += 80) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 640); g.stroke(); }
    for (let y = 0; y <= 640; y += 80) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    g.fillStyle = '#475569'; g.fillRect(0, 610, W, H - 610); g.fillStyle = '#94a3b8'; g.fillRect(0, 610, W, 10);
  }
  // where the sponge (left stick) or brush (right stick) is just now
  function toolPos(side, inp) {
    const home = { x: SINK.x + (side === 'L' ? -175 : 175), y: SINK.y + 70 };
    const s = inp[side], st = S.stroke[side];
    if (Math.hypot(s.x, s.y) > 0.25) { const m = Math.max(1, Math.hypot(s.x, s.y)); return { x: SINK.x + s.x / m * 105 + (side === 'L' ? -30 : 30), y: SINK.y + s.y / m * 105, busy: true }; }
    if (!st) return { ...home, busy: false };
    const k = st.t / 0.45, side0 = SINK.x + (side === 'L' ? -40 : 40);
    if (st.move === 'cw' || st.move === 'ccw') { const a = -Math.PI / 2 + (st.move === 'cw' ? 1 : -1) * k * TAU; return { x: SINK.x + Math.cos(a) * 100, y: SINK.y + Math.sin(a) * 100, busy: true }; }
    const v = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[st.move], d = -90 + 200 * k;
    return { x: side0 + v[0] * d, y: SINK.y + v[1] * d, busy: true };
  }
  function tool(g, side, p) {
    g.save(); g.translate(p.x, p.y); g.rotate(side === 'L' ? -0.25 : 0.25);
    if (side === 'L') { A.rr(g, -44, -28, 88, 46, 14, '#facc15', '#a16207'); A.rr(g, -44, 16, 88, 16, 7, '#16a34a', '#14532d'); }
    else { A.rr(g, -16, 0, 32, 96, 14, '#38bdf8', '#075985'); A.rr(g, -36, -30, 72, 34, 12, '#e2e8f0', '#64748b'); g.strokeStyle = '#64748b'; g.lineWidth = 4; for (let x = -28; x <= 28; x += 8) { g.beginPath(); g.moveTo(x, -30); g.lineTo(x, -46); g.stroke(); } }
    g.restore();
    text(g, side, p.x, p.y + 6, 18, '#0f172a', 'center', 900);
  }
  function drawPlay(g, inp) {
    const w = S.w, h = w.hands;
    // sink
    A.rr(g, 330, 140, 540, 450, 40, '#cbd5e1', '#64748b');
    A.rr(g, 352, 162, 496, 406, 30, '#1e6f8f', '#475569');
    for (let i = 0; i < 26; i++) { const x = 375 + (i * 73) % 450, y = 185 + (i * 131) % 360 + Math.sin(S.t * 1.7 + i) * 5; A.ell(g, x, y, 6 + i % 4 * 4, 6 + i % 4 * 4, 'rgba(224,242,254,.14)', 'rgba(224,242,254,.3)', 1.5); }
    A.rr(g, 578, 108, 44, 60, 10, '#e2e8f0', '#64748b'); A.rr(g, 560, 96, 80, 26, 10, '#94a3b8', '#475569');
    // dirty pile
    A.ell(g, PILE.x, PILE.y + 150, 130, 26, 'rgba(0,0,0,.3)');
    const shown = w.pile.slice(0, 6);
    for (let i = shown.length - 1; i >= 0; i--) {
      const p = shown[i], sc = 82 / p.def.size;
      A.item(g, p.def, p.seed, M.actionsOf(M.parsePattern(p.def.pattern)).map(() => 1), PILE.x + Math.sin(p.seed) * 16, PILE.y + 110 - i * 40, sc * (p.def.shape === 'platter' ? 0.85 : 1), ['knife', 'fork', 'spoon'].includes(p.def.shape) ? Math.PI / 2 : Math.sin(p.seed * 3) * 0.12);
    }
    text(g, 'DIRTY  ' + w.pile.length, PILE.x, 228, 22, '#fca5a5', 'center', 900);
    // drying rack (washed things go on the left, the dirty pile waits on the right)
    A.rr(g, 20, 110, 265, 480, 18, 'rgba(15,23,42,.65)', '#64748b');
    text(g, 'PUT AWAY  ' + w.racked.length + ' / ' + w.total, 152, 138, 19, '#86efac', 'center', 900);
    const inFlight = S.fly.filter((f) => !f.into).length;
    w.racked.slice(0, w.racked.length - inFlight).forEach((r, i) => {
      const x = 55 + (i % 4) * 65, y = 185 + Math.floor(i / 4) * 62;
      A.item(g, r.def, r.seed, M.actionsOf(M.parsePattern(r.def.pattern)).map((_, j) => (j < r.done ? 0 : 1)), x, y, 26 / r.def.size * (r.def.shape === 'platter' ? 0.85 : 1), ['glass', 'knife', 'fork', 'spoon'].includes(r.def.shape) ? 0.5 : 0);
      text(g, r.clean ? '✓' : '✗', x + 20, y + 24, 20, r.clean ? '#4ade80' : '#f87171', 'center', 900);
    });
    // what is in hand
    const sx = SINK.x + (S.shake > 0 ? Math.sin(S.t * 70) * 9 : 0);
    if (h && !S.fly.some((f) => f.into)) {
      const tilt = (inp.L.x + inp.R.x) * 0.05;
      A.item(g, h.def, h.seed, S.fade, sx, SINK.y, 1, tilt);
      if (M.isClean(h) && S.fade.every((v) => v < 0.4)) for (let i = 0; i < 5; i++) { const a = i * 1.7 + 0.4; A.sparkle(g, sx + Math.cos(a) * 130, SINK.y + Math.sin(a) * 120, 14 + 9 * Math.sin(S.t * 5 + i)); }
    }
    for (const f of S.fly) {
      const k = f.t * f.t * (3 - 2 * f.t), sc = f.into ? 0.45 + 0.55 * k : 1 - 0.75 * k;
      A.item(g, f.def, f.seed, f.levels, f.from.x + (f.to.x - f.from.x) * k, f.from.y + (f.to.y - f.from.y) * k - Math.sin(k * Math.PI) * 90, sc);
    }
    if (h) { for (const side of ['L', 'R']) tool(g, side, toolPos(side, inp)); }
    for (const b of S.bubbles) A.ell(g, b.x, b.y, b.r, b.r, 'rgba(255,255,255,' + Math.min(0.5, b.life) + ')', 'rgba(186,230,253,' + Math.min(0.9, b.life) + ')', 2);

    // the pattern
    if (h) {
      text(g, h.def.name.toUpperCase(), SINK.x, 80, 30, '#fde68a', 'center', 900);
      const steps = h.steps, widths = steps.map((s) => s.length * 70 + (s.length - 1) * 14), total = widths.reduce((a, b) => a + b, 0) + (steps.length - 1) * 30;
      let x = SINK.x - total / 2;
      steps.forEach((step, i) => {
        if (i === h.index) A.rr(g, x - 6, 628, widths[i] + 12, 90, 20, 'rgba(250,204,21,.22)', '#facc15');
        else if (step.length > 1) A.rr(g, x - 6, 628, widths[i] + 12, 90, 20, 'rgba(148,163,184,.14)', '#64748b');
        step.forEach((a, j) => { g.globalAlpha = i <= h.index ? 1 : 0.45; A.glyph(g, a, x + 35 + j * 84, 674, 30, M.progressOf(a)); g.globalAlpha = 1; });
        x += widths[i] + 30;
      });
    } else text(g, 'Empty hands: press R2 to pick up', SINK.x, 674, 24, '#e2e8f0', 'center', 800);
    // clock and buttons
    text(g, clock(w.time), 30, 66, 46, w.time > w.par ? '#f87171' : '#f8fafc', 'left', 900);
    text(g, 'target ' + clock(w.par), 32, 94, 17, '#94a3b8');
    button(g, 1060, 110, 110, 40, 'Give up', '#7f1d1d', 'quit');
    button(g, 30, 692, 170, 52, 'L2 / Q  Put away', h ? '#15803d' : '#334155', 'l2');
    button(g, 1000, 692, 170, 52, 'R2 / E  Pick up', !h ? '#1d4ed8' : '#334155', 'r2');
    if (S.msgT > 0) { g.font = '800 20px system-ui, sans-serif'; const tw = g.measureText(S.msg).width + 34; A.rr(g, SINK.x - tw / 2, 548, tw, 38, 12, 'rgba(2,6,23,.88)'); text(g, S.msg, SINK.x, 574, 20, '#fef9c3', 'center', 800); }
  }
  function drawMenu(g) {
    text(g, 'WASHING UP', 600, 66, 44, '#7dd3fc', 'center', 900);
    text(g, 'R2 picks up, do the pattern on the sticks (each move lifts one stain), L2 puts it away. Clean and quick wins.', 600, 100, 18, '#cbd5e1', 'center', 600);
    const bests = best();
    data.shifts.forEach((s, i) => {
      const y = 135 + i * 100, on = i === S.sel, n = Object.values(s.counts).reduce((a, b) => a + b, 0), b = bests[s.id];
      A.rr(g, 40, y, 420, 86, 16, on ? '#075985' : '#1e293b', on ? '#7dd3fc' : '#475569');
      text(g, s.name, 62, y + 34, 24, '#fff', 'left', 900);
      text(g, n + ' items · ' + s.description, 62, y + 57, 15, '#cbd5e1', 'left', 600);
      text(g, b ? 'Best ' + b.score + ' in ' + clock(b.time) : 'Not washed yet', 62, y + 77, 14, '#fde68a', 'left', 700);
      S.buttons.push({ x: 40, y, w: 420, h: 86, act: 'shift:' + i });
    });
    button(g, 40, 450, 270, 56, 'Start  (A / Space)', '#15803d', 'start');
    button(g, 325, 450, 135, 56, 'Leave (B)', '#7f1d1d', 'quit');
    text(g, 'Keyboard: WASD = left stick, arrows = right stick,', 40, 545, 16, '#94a3b8');
    text(g, 'E = R2, Q = L2. Roll from key to key to spin.', 40, 568, 16, '#94a3b8');
    // pattern guide
    A.rr(g, 490, 125, 680, 610, 18, 'rgba(2,6,23,.6)', '#475569');
    text(g, 'PATTERNS', 510, 156, 20, '#fde68a', 'left', 900);
    const inShift = data.shifts[S.sel].counts;
    data.items.forEach((d, i) => {
      const y = 190 + i * 55, acts = M.parsePattern(d.pattern);
      g.globalAlpha = inShift[d.id] ? 1 : 0.3;
      A.item(g, d, 1, null, 535, y, 22 / d.size * (d.shape === 'platter' || d.shape === 'pan' ? 0.75 : 1), ['knife', 'fork', 'spoon'].includes(d.shape) ? 0.7 : 0);
      text(g, d.name, 580, y + 6, 18, '#e2e8f0');
      if (inShift[d.id]) text(g, '×' + inShift[d.id], 790, y + 6, 18, '#7dd3fc', 'right', 900);
      let x = 850;
      acts.forEach((step) => {
        if (step.length > 1) A.rr(g, x - 27, y - 26, step.length * 62 - 8, 52, 14, 'rgba(148,163,184,.18)', '#64748b');
        step.forEach((a, j) => A.glyph(g, a, x + j * 62, y, 19, 0));
        x += step.length * 62 + 8;
      });
      g.globalAlpha = 1;
    });
  }
  function drawDone(g) {
    const r = S.result;
    A.rr(g, 300, 120, 600, 500, 26, 'rgba(2,6,23,.92)', '#7dd3fc');
    text(g, S.shift.name.toUpperCase() + ' DONE', 600, 180, 30, '#7dd3fc', 'center', 900);
    text(g, '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars), 600, 255, 68, '#facc15', 'center', 900);
    text(g, r.score + ' points', 600, 310, 40, '#fff', 'center', 900);
    text(g, 'Time ' + clock(r.time) + '  (target ' + clock(r.par) + ')', 600, 355, 20, '#cbd5e1', 'center');
    text(g, r.clean + ' washed properly, ' + r.dirty + ' put away dirty', 600, 388, 20, r.dirty ? '#fca5a5' : '#86efac', 'center');
    text(g, r.mistakes + ' wrong moves', 600, 421, 18, '#94a3b8', 'center');
    if (r.coins) text(g, 'The restaurant pays you ' + r.coins + ' coins', 600, 458, 20, '#fde68a', 'center');
    if (r.best) text(g, 'New best for this shift!', 600, 490, 18, '#f9a8d4', 'center');
    button(g, 340, 530, 250, 58, 'Again (A / Space)', '#15803d', 'again');
    button(g, 610, 530, 250, 58, 'Shifts (B / Esc)', '#1d4ed8', 'menu');
  }
  function draw(inp) {
    const g = S.g;
    kitchen(g);
    if (S.mode === 'menu') drawMenu(g);
    else if (S.mode === 'done') drawDone(g);
    else drawPlay(g, inp);
  }

  // open({ shift: id or name }, done(result)) - result: { shift, score, stars, time } or { quit: true }
  async function open(opts = {}, onDone) {
    if (open_) return false;
    open_ = true;
    if (!data) await load();
    if (!data) { open_ = false; return false; }
    if (!open_) return false;
    if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { /* not locked */ } }
    const root = document.createElement('div');
    root.id = 'modal-washing';
    root.style.cssText = 'position:fixed;inset:0;z-index:99995;background:#020617;display:flex;align-items:center;justify-content:center;user-select:none;touch-action:none';
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H; cv.style.cssText = `width:min(100vw, calc(100vh * ${W / H}));max-height:100vh;touch-action:none`;
    root.appendChild(cv); document.body.appendChild(root);
    let last = performance.now();
    S = { g: cv.getContext('2d'), root, input: makeInput(cv), mode: 'menu', sel: 0, t: 0, buttons: [], done: onDone, result: null };
    if (opts.shift) begin(opts.shift);
    const loop = (now) => {
      if (!open_ || !S) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
      const inp = S.input.read();
      try { tick(dt, inp); } catch (e) { console.error('washing', e); }
      if (open_ && S) S.raf = requestAnimationFrame(loop);
    };
    S.raf = requestAnimationFrame(loop);
    return true;
  }
  function close() {
    if (!open_) return;
    open_ = false;
    if (!S) return;
    const s = S; S = null;
    cancelAnimationFrame(s.raf);
    s.input.dispose(); s.root.remove();
    if (s.done) s.done(s.result ? { shift: s.shift.id, score: s.result.score, stars: s.result.stars, time: s.result.time } : { quit: true });
  }

  window.Washing = { open, close, load, active: () => open_, data: () => data, session: () => S };
  load();
})();
