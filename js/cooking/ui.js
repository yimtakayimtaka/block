// cooking/ui.js - the kitchen screen: a recipe card, and one station for each kind of step.
// The rules live in cooking/model.js; here is the drawing and the controls. Open with Cooking.open({ recipe: 'omelette' }).
(function () {
  'use strict';
  const M = window.CookModel, A = window.CookArt;
  const W = 1200, H = 760, TAU = Math.PI * 2;
  const clamp = M.clamp;
  const STATIONS = [
    { id: 'board', name: 'Chop', icon: '🔪', types: ['cut'] },
    { id: 'pour', name: 'Measure', icon: '⚖️', types: ['pour'] },
    { id: 'mix', name: 'Mix', icon: '🥄', types: ['mix'] },
    { id: 'hob', name: 'Hob', icon: '🍳', types: ['fry'] },
    { id: 'oven', name: 'Oven', icon: '🔥', types: ['oven'] },
    { id: 'micro', name: 'Microwave', icon: '📡', types: ['microwave'] },
    { id: 'cold', name: 'Fridge', icon: '❄️', types: ['chill'] },
    { id: 'blend', name: 'Blender', icon: '🌀', types: ['blend'] },
    { id: 'plate', name: 'Plate', icon: '🍽️', types: ['plate', 'sauce'] }
  ];
  const APPLIANCE = { oven: 'oven', micro: 'microwave', cold: 'fridge' };

  let data = null, open_ = false, S = null;

  async function load() {
    let d = null;
    try { const r = await fetch('data/cooking.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    d = d || window.COOKING_FALLBACK;
    if (d && d.ingredients && Array.isArray(d.recipes)) data = d;
    return data;
  }
  const ING = (id) => data.ingredients[id];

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
  const ding = () => { beep(880, 0.18); setTimeout(() => beep(1320, 0.3), 130); };

  // ---------------------------------------------------------------- input: pad + keyboard + mouse, read once a frame
  const KEYS = { a: ['Space'], b: ['KeyC'], x: ['Enter', 'KeyX'], y: ['KeyV'], l1: ['BracketLeft'], r1: ['BracketRight', 'Tab'], start: ['Escape'], r3: ['KeyF'], up: ['KeyI'], down: ['KeyK'], left: ['KeyJ'], right: ['KeyL'] };
  const PAD = { a: 0, b: 1, x: 2, y: 3, l1: 4, r1: 5, start: 9, r3: 11, up: 12, down: 13, left: 14, right: 15 };
  function makeInput(cv) {
    const keys = new Set(), virtual = new Set(), held = {}, prev = {};
    for (const k of Object.keys(PAD)) prev[k] = true;   // buttons still down from opening the kitchen do not count
    const mouse = { x: 0, y: 0, down: false, right: false, moved: false, clicked: false, wheel: 0 };
    const used = new Set(['Space', 'Tab', 'Escape', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'BracketLeft', 'BracketRight']);
    const kd = (e) => { if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return; keys.add(e.code); if (!e.repeat) virtual.add('key:' + e.code); if (used.has(e.code)) e.preventDefault(); e.stopImmediatePropagation(); };
    const ku = (e) => { keys.delete(e.code); e.stopImmediatePropagation(); };
    const blur = () => { keys.clear(); mouse.down = mouse.right = false; held.l2 = held.r2 = false; };
    window.addEventListener('keydown', kd, true); window.addEventListener('keyup', ku, true); window.addEventListener('blur', blur);
    const at = (e) => { const r = cv.getBoundingClientRect(); mouse.x = (e.clientX - r.left) / r.width * W; mouse.y = (e.clientY - r.top) / r.height * H; };
    cv.addEventListener('pointerdown', (e) => { at(e); if (e.button === 2) mouse.right = true; else { mouse.down = true; mouse.clicked = true; } try { cv.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } });
    cv.addEventListener('pointermove', (e) => { at(e); mouse.moved = true; });
    const up = () => { mouse.down = mouse.right = false; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); mouse.wheel += Math.sign(e.deltaY); }, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());

    function read() {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      const k = (c) => keys.has(c);
      const out = {
        lx: (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0), ly: (k('KeyS') ? 1 : 0) - (k('KeyW') ? 1 : 0),
        rx: (k('ArrowRight') ? 1 : 0) - (k('ArrowLeft') ? 1 : 0), ry: (k('ArrowDown') ? 1 : 0) - (k('ArrowUp') ? 1 : 0),
        l2: k('KeyQ') || held.l2 ? 1 : 0, r2: k('KeyE') || held.r2 ? 1 : 0, edge: {}, mouse
      };
      out.rawL = { x: out.lx, y: out.ly }; out.rawR = { x: out.rx, y: out.ry };
      for (const p of pads) {
        const ls = window.Sticks ? Sticks.read(p, 'left') : { x: p.axes[0], y: p.axes[1] }, rs = window.Sticks ? Sticks.read(p, 'right') : { x: p.axes[2], y: p.axes[3] };
        if (ls.x || ls.y) { out.lx = ls.x; out.ly = ls.y; }
        if (rs.x || rs.y) { out.rx = rs.x; out.ry = rs.y; }
        if (Math.hypot(p.axes[0] || 0, p.axes[1] || 0) > 0.3) out.rawL = { x: p.axes[0], y: p.axes[1] };
        if (Math.hypot(p.axes[2] || 0, p.axes[3] || 0) > 0.3) out.rawR = { x: p.axes[2], y: p.axes[3] };
        const v = (i) => { const b = p.buttons[i]; return b ? b.value || (b.pressed ? 1 : 0) : 0; };
        out.l2 = Math.max(out.l2, v(6)); out.r2 = Math.max(out.r2, v(7));
      }
      for (const [name, idx] of Object.entries(PAD)) {
        const on = pads.some((p) => p.buttons[idx] && p.buttons[idx].pressed);
        out.edge[name] = (on && !prev[name]) || virtual.has(name) || (KEYS[name] || []).some((c) => virtual.has('key:' + c));
        prev[name] = on;
      }
      out.clicked = mouse.clicked; out.wheel = mouse.wheel; out.moved = mouse.moved;
      mouse.clicked = false; mouse.wheel = 0; mouse.moved = false; virtual.clear();
      return out;
    }
    const dispose = () => { window.removeEventListener('keydown', kd, true); window.removeEventListener('keyup', ku, true); window.removeEventListener('blur', blur); };
    return { read, dispose, press: (n) => virtual.add(n), hold: (n, on) => { held[n] = on; }, mouse };
  }

  // ---------------------------------------------------------------- drawing helpers
  const text = (g, t, x, y, size = 18, colour = '#f8fafc', align = 'left', weight = 700) => { g.font = weight + ' ' + size + 'px system-ui, sans-serif'; g.fillStyle = colour; g.textAlign = align; g.fillText(t, x, y); g.textAlign = 'left'; };
  const box = (g, x, y, w, h, r, fill, stroke) => { g.beginPath(); g.roundRect(x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); } };
  const bar = (g, x, y, w, frac, colour, zone) => { box(g, x, y, w, 16, 8, '#0f172a', '#475569'); if (zone) { g.fillStyle = 'rgba(74,222,128,.35)'; g.fillRect(x + w * zone[0], y + 2, w * (zone[1] - zone[0]), 12); } if (frac > 0.01) box(g, x + 2, y + 2, Math.max(8, (w - 4) * clamp(frac, 0, 1)), 12, 6, colour); };

  // the food prepared so far, as pieces that can be shown in the bowl, pan, plate ...
  function preparedBits(limit = 60) {
    const all = [];
    for (const step of S.K.recipe.steps) {
      const food = step.type === 'cut' && step.id in S.K.scores && S.prep[step.id];
      if (!food) continue;
      for (const pc of food.pieces) all.push({ item: step.item, poly: pc.poly, cook: ING(step.item).cook, step: step.id });
    }
    if (all.length <= limit) return all;
    return Array.from({ length: limit }, (_, i) => all[Math.floor(i * all.length / limit)]);
  }
  const poured = (into) => S.K.recipe.steps.filter((s) => s.type === 'pour' && (!into || s.into === into) && s.id in S.K.scores).map((s) => ({ item: s.item, amount: S.amounts[s.id] || 0, def: ING(s.item) }));
  function mixture(into) {
    const parts = poured(into).filter((p) => p.def.kind !== 'solid' && p.amount > 0).map((p) => ({ colour: p.def.colour, weight: p.amount * (p.item === 'cocoa' ? 14 : 1) }));
    return M.mixColour(parts);
  }

  // ---------------------------------------------------------------- session
  function newSession(recipe) {
    const app = { oven: M.makeAppliance('oven'), micro: M.makeAppliance('microwave'), cold: M.makeAppliance('fridge') };
    return { recipe, K: M.makeRecipe(recipe), station: 'board', st: {}, prep: {}, amounts: {}, app, msg: '', msgT: 0, result: null, quitAsk: 0, t: 0, groups: null, sauce: [], particles: [] };
  }
  const say = (m, secs = 3.5) => { S.msg = m; S.msgT = secs; };
  const stepFor = (station) => { const st = STATIONS.find((s) => s.id === station); return M.openSteps(S.K).find((s) => st.types.includes(s.type)) || null; };
  const stationOf = (step) => STATIONS.find((s) => s.types.includes(step.type)).id;
  const usedStations = () => STATIONS.filter((st) => S.recipe.steps.some((s) => st.types.includes(s.type)));

  function done(step, score, note) {
    M.complete(S.K, step.id, score);
    ding();
    say((note ? note + '  ' : '') + score + '% ' + '★'.repeat(M.stars(score)), 4);
    delete S.st[S.station];
    if (M.finished(S.K)) finishRecipe();
    else {
      const open = M.openSteps(S.K);
      if (!open.some((s) => stationOf(s) === S.station)) {
        const next = open.find((s) => !(APPLIANCE[stationOf(s)] && S.app[stationOf(s)].inside)) || open[0];
        S.station = stationOf(next);
      }
    }
  }
  function finishRecipe() {
    const t = M.total(S.K);
    S.result = { ...t, given: null };
    const p = window.WorldEngine?.players?.[0], id = S.recipe.reward;
    if (t.stars > 0 && id && p && window.InventoryEngine?.add) {
      try { window.InventoryEngine.add(p, id, t.stars >= 3 ? 2 : 1); S.result.given = (window.InventoryEngine.info?.(id)?.name || id) + (t.stars >= 3 ? ' x2' : ''); } catch (e) { console.warn('cooking reward', e); }
    }
    try {
      const best = JSON.parse(localStorage.getItem('bf_cook_best') || '{}');
      if (!(best[S.recipe.id] >= t.score)) { best[S.recipe.id] = t.score; localStorage.setItem('bf_cook_best', JSON.stringify(best)); }
    } catch (e) { /* not saved */ }
  }

  // ================================================================ stations
  // Each: init(step) -> state; update(state, dt, input, step); draw(g, state, step); help(state) -> [[button label, action]]
  const views = {};

  // ---- chopping board --------------------------------------------------
  const BX = 700, BY = 410, BS = 3;
  views.board = {
    init(step) {
      const def = ING(step.item), n = step.count || 1, pieces = [];
      const cols = Math.min(2, n), rows = Math.ceil(n / cols);
      for (let i = 0; i < n; i++) {
        const x = (i % cols - (cols - 1) / 2) * (def.w + 14), y = (Math.floor(i / cols) - (rows - 1) / 2) * (def.h + 14);
        pieces.push(...M.makeFood(def, [x, y]).pieces);
      }
      return { food: { pieces }, x: -def.w / 2, y: 0, angle: Math.PI / 2, undo: [], chop: 0, cuts: 0 };
    },
    update(v, dt, inp, step) {
      const m = inp.mouse;
      v.x = clamp(v.x + inp.lx * dt * 90, -140, 140); v.y = clamp(v.y + inp.ly * dt * 90, -95, 95);
      if (inp.moved && m.x > 290 && m.y > 140 && m.y < 670) { v.x = (m.x - BX) / BS; v.y = (m.y - BY) / BS; }
      v.angle += inp.rx * dt * 1.6 + inp.wheel * Math.PI / 24;
      if (inp.edge.y) v.angle = Math.abs(Math.sin(v.angle)) > 0.7 ? 0 : Math.PI / 2;
      v.chop = Math.max(0, v.chop - dt * 6);
      const r2 = inp.r2 > 0.5 && !v.r2; v.r2 = inp.r2 > 0.5;
      const click = inp.clicked && m.x > 290 && m.y > 140 && m.y < 670;
      if (inp.edge.a || r2 || click) {
        const before = v.food.pieces;
        const n = M.cut(v.food, v.x, v.y, v.angle);
        v.chop = 1;
        if (n) { v.undo.push(before); v.cuts++; beep(150, 0.07, 'square', 0.08); }
        else beep(90, 0.05, 'sine', 0.05);
      }
      if (inp.edge.b && v.undo.length) { v.food.pieces = v.undo.pop(); v.cuts--; }
      if (inp.edge.x) {
        if (!v.cuts) { say('Make some cuts first'); return; }
        const r = M.scoreCut(v.food, step.style, step.size);
        S.prep[step.id] = v.food;
        done(step, r.score, `${r.pieces} pieces, about ${Math.round(r.average)} mm.`);
      }
    },
    draw(g, v, step) {
      const def = ING(step.item);
      box(g, 320, 150, 760, 520, 26, '#c98b4b', '#8a5a2b');
      g.strokeStyle = 'rgba(110,65,25,.28)'; g.lineWidth = 2;
      for (let y = 180; y < 660; y += 34) { g.beginPath(); g.moveTo(340, y); g.bezierCurveTo(520, y - 9, 800, y + 11, 1060, y - 3); g.stroke(); }
      for (const pc of v.food.pieces) {
        const c = M.centroid(pc.poly), x = BX + (c[0] + pc.dx) * BS, y = BY + (c[1] + pc.dy) * BS;
        g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 8; g.shadowOffsetY = 5; g.fillStyle = def.skin; A.path(g, pc.poly, BX + pc.dx * BS, BY + pc.dy * BS, BS); g.fill(); g.restore();
        A.piece(g, step.item, def, pc.poly, x, y, BS, 0, 0, !pc.cut);
      }
      // ruler: one mark every requested thickness
      g.fillStyle = '#fef3c7'; g.fillRect(BX - 150, 640, 300, 3);
      for (let mm = -50; mm <= 50; mm += step.size) g.fillRect(BX + mm * BS, 632, 2, 12);
      text(g, `ruler: ${step.size} mm steps`, BX - 160, 648, 14, '#451a03', 'right');
      // knife: guide line, then the blade itself (lifted unless chopping)
      const kx = BX + v.x * BS, ky = BY + v.y * BS, lift = (1 - v.chop) * 16;
      g.save(); g.translate(kx, ky); g.rotate(v.angle);
      g.setLineDash([8, 7]); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 2; g.beginPath(); g.moveTo(-330, 0); g.lineTo(330, 0); g.stroke(); g.setLineDash([]);
      g.translate(0, -lift);
      g.globalAlpha = 0.9;
      const grad = g.createLinearGradient(0, -34, 0, 0); grad.addColorStop(0, '#94a3b8'); grad.addColorStop(1, '#f8fafc');
      g.beginPath(); g.moveTo(-110, 0); g.lineTo(110, 0); g.quadraticCurveTo(80, -26, -110, -26); g.closePath(); g.fillStyle = grad; g.fill(); g.strokeStyle = '#475569'; g.lineWidth = 1.5; g.stroke();
      box(g, -205, -26, 95, 22, 8, '#1f2937', '#0f172a');
      g.restore();
      // how thick the slice under the knife would be
      const nx = -Math.sin(v.angle), ny = Math.cos(v.angle), c = v.x * nx + v.y * ny;
      let thick = 0;
      for (const pc of v.food.pieces) {
        const ds = M.placed(pc).map((p) => p[0] * nx + p[1] * ny - c), lo = Math.min(...ds), hi = Math.max(...ds);
        if (lo < -0.5 && hi > 0.5) { const t = Math.min(-lo, hi); if (!thick || t < thick) thick = t; }
      }
      const good = thick && Math.abs(thick - step.size) < step.size * 0.22;
      text(g, `${step.style === 'dice' ? 'Dice' : 'Slice'} the ${def.name.toLowerCase()}: ${step.size} mm${step.style === 'dice' ? ' cubes (cut both ways)' : ' thick'}`, BX, 186, 24, '#451a03', 'center', 800);
      if (thick) { box(g, BX - 130, 196, 260, 30, 15, good ? '#166534' : '#1e293b'); text(g, `this cut: ${Math.round(thick)} mm`, BX, 217, 17, good ? '#bbf7d0' : '#e2e8f0', 'center'); }
      text(g, `${v.food.pieces.length} pieces`, 1060, 648, 16, '#451a03', 'right');
    },
    help: () => [['L stick / WASD: move knife'], ['R stick / ←→ / wheel: angle'], ['A: chop', 'a'], ['Y: square angle', 'y'], ['B: undo', 'b'], ['X: finished', 'x']]
  };

  // ---- measuring and pouring ---------------------------------------------
  views.pour = {
    init(step) {
      const all = S.recipe.steps.filter((s) => s.type === 'pour').map((s) => s.item);
      const shelf = [...new Set(all.concat(['flour', 'sugar', 'water', 'milk']))].slice(0, 7).sort();
      return { shelf, sel: 0, held: false, p: null, parts: [], wrong: 0 };
    },
    update(v, dt, inp, step) {
      const def = ING(step.item), m = inp.mouse;
      if (!v.held) {
        const nav = inp.lx > 0.6 ? 1 : inp.lx < -0.6 ? -1 : 0;
        if (inp.edge.left || (nav < 0 && v.nav !== nav)) v.sel = (v.sel + v.shelf.length - 1) % v.shelf.length;
        if (inp.edge.right || (nav > 0 && v.nav !== nav)) v.sel = (v.sel + 1) % v.shelf.length;
        v.nav = nav;
        let pick = inp.edge.a;
        if (inp.clicked && m.y > 560 && m.y < 670 && m.x > 300) { const i = Math.floor((m.x - 300) / (880 / v.shelf.length)); if (i >= 0 && i < v.shelf.length) { v.sel = i; pick = true; } }
        if (pick) {
          if (v.shelf[v.sel] !== step.item) { v.wrong++; beep(110, 0.2, 'sawtooth'); say(`The recipe needs ${def.name.toLowerCase()} here`); return; }
          v.held = true; v.p = M.makePour(def, step.amount); beep(520);
        }
        return;
      }
      const out = M.pourStep(v.p, dt, inp.r2 - inp.l2);
      if (out > 0) {
        const n = def.kind === 'solid' ? out : def.kind === 'liquid' ? 2 : 4;
        for (let i = 0; i < n; i++) v.parts.push({ x: 640 + Math.random() * 16, y: 300 + Math.random() * 14, vx: 60 + Math.random() * 50, vy: Math.random() * 40, spin: Math.random() * TAU });
        if (def.kind === 'solid') beep(200 + Math.random() * 80, 0.05, 'sine', 0.05);
      }
      for (const q of v.parts) { q.vy += 900 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.spin += dt * 5; }
      v.parts = v.parts.filter((q) => q.y < 540);
      if (inp.edge.b && v.p.poured === 0) v.held = false;
      if (inp.edge.x) {
        if (!v.p.poured) { say('Nothing has been poured yet'); return; }
        S.amounts[step.id] = v.p.poured;
        done(step, Math.max(0, M.scorePour(v.p) - v.wrong * 5), def.kind === 'solid' ? `${v.p.poured} of ${step.amount} ${def.unit}.` : `${Math.round(v.p.poured)} ${unit(def)} of ${step.amount}.`);
      }
    },
    draw(g, v, step) {
      const def = ING(step.item), liquid = def.kind === 'liquid';
      const dest = step.into === 'blender' ? 'blender' : liquid ? 'measuring jug' : 'mixing bowl';
      text(g, def.kind === 'solid' ? `Tip ${step.amount} ${def.unit} into the ${dest}` : `Measure ${step.amount} ${unit(def)} of ${def.name.toLowerCase()} into the ${dest}`, 740, 180, 24, '#f8fafc', 'center', 800);
      g.fillStyle = '#57534e'; g.fillRect(280, 540, 920, 14);
      // destination
      const got = v.p ? v.p.poured : 0, cx = 800;
      const fill = clamp(got / (step.amount * 1.5), 0, 1);
      if (liquid || step.into === 'blender') {
        const already = step.into === 'blender' ? poured('blender') : [];
        const below = clamp(already.reduce((a, p) => a + (p.def.kind === 'solid' ? p.amount * 15 : p.amount), 0) / 600, 0, 0.6);
        g.fillStyle = 'rgba(186,230,253,.18)'; g.strokeStyle = '#bae6fd'; g.lineWidth = 3; box(g, cx - 90, 300, 180, 240, 12, g.fillStyle, g.strokeStyle);
        if (below) { g.fillStyle = mixture('blender'); g.fillRect(cx - 86, 536 - below * 230, 172, below * 230); }
        const h = fill * (230 * (1 - below)), top = 536 - below * 230;
        g.fillStyle = def.kind === 'solid' ? def.skin : def.colour; if (got && def.kind !== 'solid') g.fillRect(cx - 86, top - h, 172, h);
        if (def.kind === 'solid') for (let i = 0; i < got; i++) A.piece(g, step.item, def, M.outline(def), cx - 58 + (i % 4) * 38, top - 20 - Math.floor(i / 4) * 30, 0.9, (i * 2.3) % 3, 0, true);
        for (let i = 0; i <= 6; i++) { const y = 536 - i / 6 * 230; g.fillStyle = '#e0f2fe'; g.fillRect(cx + 60, y, i % 2 ? 16 : 28, 2); if (i && !(i % 2)) text(g, String(Math.round(step.amount * 1.5 * i / 6)), cx + 100, y + 5, 14, '#e0f2fe'); }
        if (liquid) { const ty = top - clamp(step.amount / (step.amount * 1.5), 0, 1) * 230 * (1 - below); g.strokeStyle = '#4ade80'; g.setLineDash([6, 5]); g.beginPath(); g.moveTo(cx - 90, ty); g.lineTo(cx + 90, ty); g.stroke(); g.setLineDash([]); }
      } else {
        // bowl on scales
        g.beginPath(); g.moveTo(cx - 140, 410); g.quadraticCurveTo(cx, 560, cx + 140, 410); g.closePath(); g.fillStyle = '#e2e8f0'; g.fill();
        const rx = 118 * Math.min(1, 0.4 + fill), ry = 30 * Math.min(1, 0.4 + fill);
        A.ellipse(g, cx, 412, 140, 34, 0, '#94a3b8');
        if (def.kind === 'solid') for (let i = 0; i < got; i++) A.piece(g, step.item, def, M.outline(def), cx - 66 + (i % 5) * 33, 420 - Math.floor(i / 5) * 24, 0.9, (i * 2.3) % 3, 0, true);
        else if (got) A.heap(g, def, cx, 414 - fill * 14, rx, ry + fill * 14, got);
        box(g, cx - 80, 494, 160, 44, 8, '#334155', '#64748b');
      }
      box(g, cx + 150, 440, 170, 66, 10, '#022c22', '#10b981');
      text(g, def.kind === 'solid' ? `${Math.round(got)} / ${step.amount}` : `${Math.round(got)} ${unit(def)}`, cx + 235, 484, 28, got > step.amount * 1.08 ? '#fca5a5' : '#6ee7b7', 'center', 800);
      bar(g, cx + 150, 516, 170, got / (step.amount * 1.5), got > step.amount * 1.08 ? '#f87171' : '#34d399', [0.63, 0.70]);
      // source container
      if (v.held) {
        const tilt = v.p.tilt, left = v.p.stock / (v.p.stock + v.p.poured || 1);
        g.save(); g.translate(590, 300); g.rotate(tilt * 1.9);
        box(g, -110, -10, 120, 130, 14, 'rgba(226,232,240,.25)', '#e2e8f0');
        g.save(); g.beginPath(); g.roundRect(-108, -8, 116, 126, 12); g.clip();
        if (def.kind === 'solid') { for (let i = 0; i < Math.min(20, v.p.stock); i++) A.piece(g, step.item, def, M.outline(def), -88 + (i % 4) * 30, 98 - Math.floor(i / 4) * 24, 0.8, (i * 1.7) % 3, 0, true); }
        else { g.translate(-50, 118 - 110 * left); g.rotate(-tilt * 1.9); g.fillStyle = def.colour; g.fillRect(-160, 0, 320, 260); }
        g.restore(); g.restore();
        for (const q of v.parts) {
          if (def.kind === 'solid') A.piece(g, step.item, def, M.outline(def), q.x, q.y, 0.9, q.spin, 0, true);
          else A.ellipse(g, q.x, q.y, liquid ? 4 : def.kind === 'lumps' ? 7 : 3, liquid ? 9 : def.kind === 'lumps' ? 7 : 3, 0, def.colour);
        }
        text(g, `tilt ${Math.round(v.p.tilt * 100)}%`, 530, 500, 18, '#cbd5e1', 'center');
        bar(g, 450, 510, 160, v.p.tilt, '#38bdf8');
      } else text(g, 'Pick the ingredient up from the shelf', 560, 330, 20, '#cbd5e1', 'center');
      const w = 880 / v.shelf.length;
      v.shelf.forEach((id, i) => {
        const d = ING(id), x = 300 + i * w, on = i === v.sel;
        box(g, x + 4, 564, w - 8, 100, 12, on ? '#1d4ed8' : '#1e293b', on ? '#93c5fd' : '#475569');
        text(g, d.icon, x + w / 2, 614, 36, '#fff', 'center');
        text(g, d.name, x + w / 2, 648, 13, '#e2e8f0', 'center');
      });
    },
    help: (v) => (v.held ? [['R2 / E: tilt more', 'hold:r2'], ['L2 / Q: tilt back', 'hold:l2'], ['X: enough', 'x'], ['B: put back (before pouring)', 'b']] : [['L stick / J L: choose'], ['A: pick up', 'a']])
  };

  // ---- mixing bowl -----------------------------------------------------------
  const MX = 640, MY = 410, MR = 220;
  views.mix = {
    init(step) {
      const bits = preparedBits(46).map((b, i) => ({ ...b, a: i * 2.39996, r: Math.sqrt((i + 0.5) / 47) * 0.86, rot: i }));
      for (const p of poured('bowl')) if (p.def.kind === 'lumps') for (let i = 0; i < 14; i++) bits.push({ lump: p.def.colour, a: i * 1.7, r: 0.2 + (i % 7) / 10, rot: i });
      return { m: M.makeMix(step.gestures), bits, turn: 0, drag: null };
    },
    update(v, dt, inp, step) {
      let L = inp.rawL, R = inp.rawR;
      const m = inp.mouse;
      if (m.down && Math.hypot(m.x - MX, m.y - MY) < MR + 60) L = { x: (m.x - MX) / 100, y: (m.y - MY) / 100 };
      if (m.right) R = { x: (m.x - MX) / 100, y: (m.y - MY) / 100 };
      const before = v.m.index, spin = v.m.spin;
      const finished = M.mixStep(v.m, { L, R });
      v.turn += v.m.spin - spin;
      if (v.m.index !== before) beep(660 + v.m.index * 90, 0.1);
      v.sticks = { L, R };
      if (finished || inp.edge.x) done(step, M.scoreMix(v.m), finished ? 'Beautifully mixed.' : 'Stopped early.');
    },
    draw(g, v, step) {
      const blend = v.m.blend, colour = mixture('bowl');
      A.ellipse(g, MX, MY + 10, MR + 34, MR + 34, 0, 'rgba(0,0,0,.25)'); A.ellipse(g, MX, MY, MR + 26, MR + 26, 0, '#e2e8f0'); A.ellipse(g, MX, MY, MR, MR, 0, '#94a3b8');
      g.save(); g.beginPath(); g.arc(MX, MY, MR - 8, 0, TAU); g.clip();
      g.fillStyle = colour; g.fillRect(MX - MR, MY - MR, MR * 2, MR * 2);
      // unmixed patches fade as the blend goes on
      const parts = poured('bowl').filter((p) => p.def.kind !== 'solid' && p.def.kind !== 'lumps');
      g.globalAlpha = 1 - blend;
      parts.forEach((p, i) => { const a = v.turn + i * TAU / Math.max(1, parts.length); A.ellipse(g, MX + Math.cos(a) * 100, MY + Math.sin(a) * 100, 100, 74, a, p.def.colour); });
      g.globalAlpha = 0.25 + 0.3 * blend; g.strokeStyle = A.shade(colour, -0.2); g.lineWidth = 8; g.lineCap = 'round';
      for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(MX, MY, 34 + i * 36, v.turn * (1 + i * 0.12) + i, v.turn * (1 + i * 0.12) + i + 2.3); g.stroke(); }
      g.globalAlpha = 1;
      for (const b of v.bits) {
        const a = b.a + v.turn * (1.1 - b.r * 0.4), x = MX + Math.cos(a) * b.r * (MR - 26), y = MY + Math.sin(a) * b.r * (MR - 26);
        if (b.lump) A.ellipse(g, x, y, 9, 9, 0, b.lump);
        else { const d = ING(b.item); A.piece(g, b.item, d, b.poly, x, y, Math.min(1.35, 56 / Math.max(d.w, d.h) + 0.5), b.rot + v.turn * 0.6, 0, false); }
      }
      g.restore();
      // the card
      text(g, 'Mix it like this', 1030, 190, 22, '#f8fafc', 'center', 800);
      step.gestures.forEach((q, i) => {
        const y = 210 + i * 92, now = i === v.m.index, over = i < v.m.index;
        box(g, 910, y, 250, 80, 14, over ? '#14532d' : now ? '#1d4ed8' : '#1e293b', now ? '#93c5fd' : '#475569');
        text(g, q.dir === 'cw' ? '↻' : '↺', 945, y + 55, 46, '#fde047', 'center');
        text(g, `${q.stick === 'L' ? 'Left' : 'Right'} stick`, 980, y + 30, 18);
        text(g, `${q.dir === 'cw' ? 'clockwise' : 'anticlockwise'} × ${q.turns}`, 980, y + 52, 15, '#cbd5e1');
        if (now) bar(g, 980, y + 59, 160, v.m.done / (q.turns * TAU), '#fde047');
        if (over) text(g, '✓', 1135, y + 50, 30, '#4ade80', 'center');
      });
      for (const [key, x, label] of [['L', 340, 'left stick'], ['R', 340, 'right stick']]) {
        const y = key === 'L' ? 260 : 420, s = v.sticks?.[key] || { x: 0, y: 0 }, len = Math.max(1, Math.hypot(s.x, s.y));
        A.ellipse(g, x, y, 46, 46, 0, '#1e293b'); A.ellipse(g, x + s.x / len * 30, y + s.y / len * 30, 18, 18, 0, '#38bdf8'); text(g, label, x, y + 70, 14, '#94a3b8', 'center');
      }
      bar(g, MX - 160, 660, 320, blend, '#4ade80');
    },
    help: () => [['Circle the L stick (WASD / drag)'], ['Circle the R stick (arrows / right-drag)'], ['X: stop early', 'x']]
  };

  // ---- hob and frying pan ------------------------------------------------------
  const HX = 500, HY = 410, HU = 150;
  views.hob = {
    init() {
      const bits = preparedBits(56);
      const egg = poured('bowl').find((p) => p.item === 'egg');
      const liquid = egg && egg.amount ? { amount: egg.amount, colour: mixture('bowl'), cook: egg.def.cook } : null;
      return { pan: M.makePan(bits, liquid), heat: 0, over: false, sizzle: 0 };
    },
    update(v, dt, inp, step) {
      const p = v.pan, m = inp.mouse;
      if (inp.edge.up || (inp.edge.a && p.gas === 0)) p.gas = Math.min(5, p.gas + 1);
      if (inp.edge.down) p.gas = Math.max(0, p.gas - 1);
      if (inp.clicked && m.y > 600 && m.x > 300 && m.x < 660) p.gas = clamp(Math.floor((m.x - 300) / 60), 0, 5);
      if (inp.edge.r3 || inp.edge.y) { M.flip(p); beep(300, 0.12, 'sine'); }
      const r = M.panStep(p, dt, { mx: inp.lx, my: inp.ly, tx: inp.rx, ty: inp.ry });
      v.heat = r.heat; v.over = r.overPlate;
      v.sizzle -= dt;
      if (r.heat > 0.15 && v.sizzle <= 0) { beep(2500 + Math.random() * 3000, 0.02, 'square', 0.008); v.sizzle = 0.09 - r.heat * 0.06; }
      const force = inp.edge.x;
      if (r.left === 0 || force) {
        let penalty = 0;
        if (force && r.left) { for (const b of p.bits) if (!b.floor) b.plated = true; if (p.liquid) p.liquid.plated = true; penalty = 5; }
        const s = M.scorePan(p, step);
        S.panFood = p;
        done(step, Math.max(0, s.score - penalty), `${M.doneWord(s.average)}${s.lost ? `, ${s.lost} dropped` : ''}.`);
      }
    },
    draw(g, v, step) {
      const p = v.pan;
      box(g, 290, 150, 500, 440, 18, '#111827', '#374151');
      for (let i = 0; i < 3; i++) { g.strokeStyle = '#4b5563'; g.lineWidth = 8; g.beginPath(); g.arc(HX, HY, 60 + i * 34, 0, TAU); g.stroke(); }
      if (p.gas > 0) for (let i = 0; i < 26; i++) {
        const a = i / 26 * TAU, r0 = 56, r1 = r0 + p.gas * 13 + Math.sin(p.t * 30 + i * 3) * 5;
        g.strokeStyle = '#3b82f6'; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.moveTo(HX + Math.cos(a) * r0, HY + Math.sin(a) * r0); g.lineTo(HX + Math.cos(a) * r1, HY + Math.sin(a) * r1); g.stroke();
        g.strokeStyle = '#bfdbfe'; g.lineWidth = 3; g.beginPath(); g.moveTo(HX + Math.cos(a) * r0, HY + Math.sin(a) * r0); g.lineTo(HX + Math.cos(a) * (r0 + (r1 - r0) * 0.5), HY + Math.sin(a) * (r0 + (r1 - r0) * 0.5)); g.stroke();
      }
      // the plate to serve on
      const px = HX + M.PLATE_X * HU;
      A.ellipse(g, px, HY, 150, 150, 0, '#f8fafc'); A.ellipse(g, px, HY, 112, 112, 0, '#e2e8f0');
      // pan, leaning with the tilt
      const cx = HX + p.x * HU, cy = HY + p.y * HU;
      g.save(); g.translate(cx, cy);
      g.save(); g.rotate(-Math.PI * 0.75); box(g, HU - 8, -18, 120, 36, 16, '#1f2937', '#6b7280'); g.restore();
      A.ellipse(g, p.tx * 8, p.ty * 8, HU + 12, HU + 12, 0, 'rgba(0,0,0,.45)');
      A.ellipse(g, 0, 0, HU + 8, HU + 8, 0, '#6b7280');
      const grad = g.createRadialGradient(-p.tx * 90, -p.ty * 90, 20, 0, 0, HU);
      grad.addColorStop(0, '#4b5563'); grad.addColorStop(1, '#1f2937'); A.ellipse(g, 0, 0, HU - 4, HU - 4, 0, grad);
      g.restore();
      const posOf = (b) => (b.plated ? [px + b.x * HU * 0.7, HY + b.y * HU * 0.7] : [cx + b.x * HU, cy + b.y * HU]);
      const L = p.liquid;
      if (L) {
        const [x, y] = posOf(L), rad = Math.min(128, 60 + Math.sqrt(L.amount) * 5) * (L.plated ? 0.72 : 1), vis = L.done[1 - L.side] * 2;
        g.save(); g.globalAlpha = 0.92; A.ellipse(g, x, y, rad, rad * 0.96, 0, L.colour);
        g.globalAlpha = clamp(vis * 0.5, 0, 0.75); A.ellipse(g, x, y, rad, rad * 0.96, 0, vis > 1.5 ? '#3f1d06' : '#c98a1e'); g.restore();
      }
      for (const b of p.bits) {
        if (b.floor) continue;
        const [x, y] = posOf(b), d = ING(b.art.item), lift = b.hop > 0 ? Math.sin(b.hop * Math.PI) * 60 : 0, scale = Math.min(1.1, 40 / Math.max(d.w, d.h) + 0.45) * (b.plated ? 0.75 : 1);
        if (lift) A.ellipse(g, x, y, 14, 10, 0, 'rgba(0,0,0,.35)');
        A.piece(g, b.art.item, d, b.art.poly, x, y - lift, scale * (1 + lift / 200), b.side * 1.3 + b.x, b.done[1 - b.side] * 2, false);
        if (b.done[b.side] * 2 > 1.7 && Math.sin(p.t * 7 + b.x * 20) > 0.6) A.ellipse(g, x + Math.sin(p.t * 3 + b.y * 9) * 8, y - 22 - (p.t * 40 % 30), 7, 7, 0, 'rgba(160,160,160,.45)');
      }
      // gas knob and readouts
      text(g, 'Gas (D-pad / I K)', 300, 620, 15, '#cbd5e1');
      for (let i = 0; i <= 5; i++) { box(g, 300 + i * 60, 630, 54, 40, 8, p.gas === i ? '#1d4ed8' : '#1e293b', p.gas === i ? '#93c5fd' : '#475569'); text(g, i ? String(i) : 'off', 327 + i * 60, 657, 18, '#fff', 'center'); }
      const live = p.bits.filter((b) => !b.floor).concat(L ? [L] : []);
      const avg = (side) => live.reduce((a, b) => a + b.done[side ? b.side : 1 - b.side], 0) / Math.max(1, live.length) * 2;
      for (const [label, val, y] of [['underneath', avg(true), 622], ['on top', avg(false), 656]]) { text(g, `${label}: ${M.doneWord(val)}`, 690, y + 13, 16); bar(g, 930, y, 240, val / 2.4, val > 1.8 ? '#7f1d1d' : val > 0.6 ? '#f59e0b' : '#fda4af', [0.25, 0.54]); }
      text(g, `Cook on gas ${step.gas ? step.gas.join('–') : 'any'}${step.flip ? ', flip it' : ''}${step.shake ? ', keep shaking it' : ''}, then tip it onto the plate`, 740, 180, 20, '#fde68a', 'center');
      if (v.over) text(g, 'over the plate: tilt to serve →', px, HY - 165, 17, '#86efac', 'center');
    },
    help: () => [['L stick: move pan, wiggle to shake'], ['R stick: tilt'], ['R3 / Y: flip', 'y'], ['Gas up', 'up'], ['Gas down', 'down'], ['X: take off the heat', 'x']]
  };

  // ---- oven, microwave, fridge / freezer -----------------------------------------
  function applianceView(key) {
    return {
      init() { return {}; },
      update(v, dt, inp, step) {
        const a = S.app[key], m = inp.mouse;
        const nav = inp.lx > 0.6 ? 'r' : inp.lx < -0.6 ? 'l' : inp.ly < -0.6 ? 'u' : inp.ly > 0.6 ? 'd' : '';
        const tap = (n) => inp.edge[{ l: 'left', r: 'right', u: 'up', d: 'down' }[n]] || (nav === n && v.nav !== n);
        const dirs = { l: tap('l'), r: tap('r'), u: tap('u'), d: tap('d') };
        v.nav = nav;
        if (a.kind === 'oven') {
          if (dirs.l) a.set = Math.max(50, a.set - 10);
          if (dirs.r) a.set = Math.min(250, a.set + 10);
          const order = ['bottom', 'middle', 'top'], i = order.indexOf(a.shelf);
          if ((dirs.u || dirs.d) && !a.inside) a.shelf = order[clamp(i + (dirs.u ? 1 : -1), 0, 2)];
        } else if (a.kind === 'microwave') {
          if (dirs.l) a.set = Math.max(10, a.set - 10);
          if (dirs.r) a.set = Math.min(100, a.set + 10);
        } else if ((dirs.l || dirs.r) && !a.inside) a.kind = a.kind === 'fridge' ? 'freezer' : 'fridge';
        const l2 = inp.l2 > 0.5, r2 = inp.r2 > 0.5;
        if (l2 && !v.l2) a.timer = Math.max(0, Math.ceil(a.timer) - (a.timer > 10 ? 5 : 1));
        if (r2 && !v.r2) a.timer = Math.min(90, Math.ceil(a.timer) + (a.timer >= 10 ? 5 : 1));
        v.l2 = l2; v.r2 = r2;
        if (inp.edge.y || (inp.clicked && m.x > 420 && m.x < 820 && m.y > 230 && m.y < 520)) { a.door = !a.door; a.ringing = false; if (a.kind === 'microwave' && !a.door) a.on = false; beep(220, 0.08, 'square'); }
        if (inp.edge.a) {
          a.ringing = false;
          if (a.kind === 'oven') a.on = !a.on;
          else if (a.kind === 'microwave') { if (!a.door) say('Close the door first'); else if (!a.on) { if (a.timer <= 0) a.timer = 1; a.on = true; } else a.on = false; }
          else say('The fridge is always cold: just put it in and shut the door');
        }
        if (inp.edge.x) {
          if (a.door) { say('Open the door first (Y)'); beep(100, 0.15, 'sawtooth'); }
          else if (!a.inside) {
            if (!step) { say('Nothing is ready to go in yet'); return; }
            const preheated = a.kind === 'oven' && a.on && a.temp >= a.set - 8;
            a.inside = { step: step.id, done: 0, time: 0, heatSum: 0, temp: step.temp, minutes: step.minutes, shelf: a.shelf, preheated, want: step.appliance, colour: mixture(step.type === 'chill' ? null : 'bowl') };
            beep(440);
          } else {
            const s = S.recipe.steps.find((q) => q.id === a.inside.step), score = M.scoreAppliance(a, s), d = a.inside.done;
            S[a.inside.step] = a.inside; S.baked = a.inside; a.inside = null; a.timer = 0; a.ringing = false; if (a.kind === 'microwave') a.on = false;
            done(s, score, s.type === 'chill' ? (d >= 0.95 ? 'Nicely chilled.' : 'Not cold yet.') : d < 0.85 ? 'Under-done.' : d > 1.2 ? 'Over-done.' : 'Just right.');
          }
        }
      },
      draw(g, v, step) {
        const a = S.app[key], it = a.inside, cold = a.kind === 'fridge' || a.kind === 'freezer';
        const s = step || (it && S.recipe.steps.find((q) => q.id === it.step));
        if (s) text(g, s.type === 'oven' ? `Preheat to ${s.temp}°, ${s.shelf} shelf, bake ${s.minutes} minutes` : s.type === 'microwave' ? `Microwave at ${s.power.join('–')}% for ${s.minutes} minutes` : `Chill in the ${s.appliance} for ${s.minutes} minutes`, 740, 180, 22, '#fde68a', 'center', 800);
        box(g, 390, 200, 520, 440, 20, cold ? '#cbd5e1' : '#4b5563', '#1f2937');
        const inner = cold ? '#e0f2fe' : a.on && a.kind === 'oven' ? '#7c2d12' : a.on ? '#854d0e' : '#111827';
        box(g, 420, 230, 400, 290, 10, inner, '#0f172a');
        const shelfY = { top: 330, middle: 405, bottom: 480 };
        if (a.kind === 'oven') { for (const [n, y] of Object.entries(shelfY)) { g.fillStyle = a.shelf === n ? '#fbbf24' : '#9ca3af'; g.fillRect(430, y, 380, a.shelf === n ? 5 : 3); text(g, n, 838, y + 5, 13, a.shelf === n ? '#fbbf24' : '#d1d5db'); } }
        else if (cold) for (const y of [330, 405, 480]) { g.fillStyle = 'rgba(100,116,139,.5)'; g.fillRect(430, y, 380, 4); }
        if (it) {
          const y = a.kind === 'oven' ? shelfY[a.shelf] : 480, d = it.done;
          box(g, 520, y - 30, 200, 30, 6, '#9ca3af', '#4b5563');
          if (a.kind === 'oven') { const rise = Math.min(1, d) * 34; g.beginPath(); g.ellipse(620, y - 30, 92, 8 + rise, 0, Math.PI, 0); g.fillStyle = it.colour; g.fill(); if (d > 0.3) { g.fillStyle = d > 1.2 ? `rgba(15,8,2,${Math.min(0.85, (d - 1.1) * 1.5)})` : `rgba(120,60,10,${(d - 0.3) * 0.4})`; g.fill(); } }
          else { box(g, 540, y - 56, 160, 30, 8, it.colour); if (a.kind === 'microwave' && a.on) for (let i = 0; i < 4; i++) text(g, '〜', 560 + i * 40, y - 66 - Math.sin(S.t * 4 + i) * 6, 22, '#e2e8f0', 'center'); }
          bar(g, 520, 540, 200, d / 1.5, d > 1.2 ? '#ef4444' : d > 0.9 ? '#4ade80' : '#fbbf24', [0.6, 0.73]);
          text(g, `in for ${Math.floor(it.time)} min`, 620, 576, 16, '#f8fafc', 'center');
        } else text(g, step ? 'empty: open the door and press X' : 'empty', 620, 380, 18, cold ? '#334155' : '#cbd5e1', 'center');
        if (a.door) { g.fillStyle = cold ? 'rgba(226,232,240,.3)' : 'rgba(30,41,59,.28)'; g.fillRect(424, 234, 392, 282); box(g, 440, 244, 360, 14, 7, '#e5e7eb'); text(g, 'door closed', 620, 508, 14, cold ? '#334155' : '#e5e7eb', 'center'); }
        else { box(g, 290, 250, 100, 260, 8, 'rgba(148,163,184,.55)', '#e2e8f0'); text(g, 'door', 340, 385, 16, '#0f172a', 'center'); text(g, 'open', 340, 405, 16, '#0f172a', 'center'); }
        box(g, 930, 240, 240, 300, 16, '#0f172a', '#334155');
        const row = (label, value, y, colour) => { text(g, label, 950, y, 14, '#94a3b8'); text(g, value, 950, y + 30, 28, colour || '#f8fafc', 'left', 800); };
        if (a.kind === 'oven') { row('set (← →)', a.set + ' °C', 270); row(a.on ? 'heating (A)' : 'off (A)', Math.round(a.temp) + ' °C', 340, a.temp >= a.set - 8 && a.on ? '#4ade80' : '#fbbf24'); row('shelf (↑ ↓)', a.shelf, 410); }
        else if (a.kind === 'microwave') { row('power (← →)', a.set + ' %', 270); row('state (A)', a.on ? 'running' : 'stopped', 340, a.on ? '#4ade80' : '#f8fafc'); }
        else { row('appliance (← →)', a.kind, 270); }
        row('timer (L2 / R2)', a.ringing ? 'DING!' : Math.ceil(a.timer) + ' min', 480, a.ringing ? '#f87171' : '#f8fafc');
        text(g, 'You can leave this running: change station with L1 / R1.', 650, 668, 15, '#94a3b8', 'center');
      },
      help: () => [['← →: setting', 'right'], ['L2 / R2: timer', 'hold:r2'], ['Y: door', 'y'], ['A: on / off', 'a'], ['X: put in / take out', 'x']]
    };
  }
  views.oven = applianceView('oven'); views.micro = applianceView('micro'); views.cold = applianceView('cold');

  // ---- blender -----------------------------------------------------------------
  views.blend = {
    init() {
      const bits = [];
      for (const p of poured('blender')) if (p.def.kind === 'solid') for (let i = 0; i < Math.min(12, p.amount); i++) bits.push({ item: p.item, poly: M.outline(p.def) });
      return { b: M.makeBlender(), bits: bits.concat(preparedBits(24)), spin: 0 };
    },
    update(v, dt, inp, step) {
      const speed = Math.max(inp.r2, inp.mouse.down && inp.mouse.x > 480 && inp.mouse.x < 800 && inp.mouse.y > 200 && inp.mouse.y < 640 ? 1 : 0);
      M.blendStep(v.b, dt, speed);
      v.spin += dt * speed * 14;
      if (speed > 0.1 && Math.floor(v.spin * 2) !== Math.floor((v.spin - dt * speed * 14) * 2)) beep(90 + speed * 60 + Math.random() * 20, 0.09, 'sawtooth', 0.03);
      if (inp.edge.x) { if (!v.b.level) { say('Hold R2 to blend'); return; } S.blendLevel = v.b.level; done(step, M.scoreBlend(v.b, step.target), `It is ${M.consistency(v.b.level)}.`); }
    },
    draw(g, v, step) {
      const k = v.b.level / 100, on = v.b.running, sh = on ? (Math.random() - 0.5) * 5 : 0;
      text(g, 'Blend until smooth: stop in the green', 740, 180, 24, '#f8fafc', 'center', 800);
      g.save(); g.translate(sh, 0);
      box(g, 540, 540, 200, 100, 18, '#334155', '#64748b'); A.ellipse(g, 640, 590, 22, 22, 0, on ? '#4ade80' : '#94a3b8');
      g.beginPath(); g.moveTo(500, 220); g.lineTo(780, 220); g.lineTo(735, 540); g.lineTo(545, 540); g.closePath(); g.fillStyle = 'rgba(186,230,253,.16)'; g.fill(); g.strokeStyle = '#bae6fd'; g.lineWidth = 4; g.stroke();
      g.save(); g.clip();
      const liquid = mixture('blender'), solid = poured('blender').find((p) => p.def.kind === 'solid');
      const colour = solid ? M.mixColour([{ colour: liquid, weight: 1.4 - k }, { colour: solid.def.flesh, weight: k * 1.6 }]) : liquid;
      g.fillStyle = colour; g.beginPath(); g.moveTo(480, 320);
      for (let x = 480; x <= 800; x += 20) g.lineTo(x, 320 + (on ? Math.sin(x / 30 + v.spin * 3) * 14 + Math.abs(x - 640) * -0.25 + 25 : 0));
      g.lineTo(800, 560); g.lineTo(480, 560); g.fill();
      v.bits.forEach((b, i) => {
        if (i / v.bits.length < k * 1.1 - 0.05) return;   // blended away
        const a = i * 2.39996 + v.spin * (0.5 + (i % 3) * 0.2), r = 20 + (i * 37) % 90, d = ING(b.item);
        A.piece(g, b.item, d, b.poly, 640 + Math.cos(a) * r, 380 + ((i * 53) % 140) + Math.sin(a) * 14, (1 - k * 0.7) * Math.min(1.2, 40 / Math.max(d.w, d.h) + 0.45), a, 0, false);
      });
      g.restore();
      box(g, 495, 200, 290, 24, 8, '#1f2937');
      g.restore();
      text(g, M.consistency(v.b.level), 960, 330, 30, '#fde047', 'center', 800);
      bar(g, 830, 350, 260, k, k >= step.target[0] / 100 && k <= step.target[1] / 100 ? '#4ade80' : '#38bdf8', [step.target[0] / 100, step.target[1] / 100]);
    },
    help: () => [['Hold R2 / E: blend', 'hold:r2'], ['X: pour it out', 'x']]
  };

  // ---- plating and sauce -------------------------------------------------------------
  const PX = 700, PY = 420, PR = 240;
  function buildGroups() {
    const out = [], steps = S.recipe.steps, has = (t) => steps.find((s) => s.type === t && s.id in S.K.scores);
    const add = (g) => { const i = out.length; out.push(Object.assign({ x: -1.45, y: -0.6 + i * 0.42, placed: false, rot: 0 }, g)); };
    if (has('fry')) add({ kind: 'fried', name: 'from the pan' });
    if (has('oven')) add({ kind: 'cake', name: 'cake' });
    if (has('blend')) add({ kind: 'glass', name: 'glass' });
    if (has('microwave')) add({ kind: 'bowl', name: 'porridge' });
    for (const s of steps) {
      if (!(s.id in S.K.scores)) continue;
      const afterCook = has('fry') || has('blend');
      if (s.type === 'cut' && !afterCook && S.prep[s.id]) add({ kind: 'cut', step: s, name: ING(s.item).name.toLowerCase() });
      if (s.type === 'pour' && ING(s.item).kind === 'lumps' && has('microwave') && steps.indexOf(s) > steps.indexOf(has('microwave'))) add({ kind: 'lumps', step: s, name: ING(s.item).name.toLowerCase() });
    }
    return out;
  }
  function drawGroup(g, gr) {
    const x = PX + gr.x * PR, y = PY + gr.y * PR;
    g.save(); g.translate(x, y); g.rotate(gr.rot); g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 6;
    if (gr.kind === 'cut') {
      const pcs = S.prep[gr.step.id].pieces, d = ING(gr.step.item), n = Math.min(40, pcs.length);
      for (let i = 0; i < n; i++) { const pc = pcs[Math.floor(i * pcs.length / n)], a = i * 2.39996, r = Math.sqrt(i / n) * 52; A.piece(g, gr.step.item, d, pc.poly, Math.cos(a) * r, Math.sin(a) * r, Math.min(1, 34 / Math.max(d.w, d.h) + 0.4), a, 0, false); }
    } else if (gr.kind === 'fried') {
      const p = S.panFood, L = p?.liquid;
      if (L && !L.floor) { A.ellipse(g, 0, 0, 96, 78, 0, L.colour); g.globalAlpha = clamp(Math.max(...L.done), 0, 0.75); A.ellipse(g, 0, 0, 96, 78, 0, Math.max(...L.done) > 0.8 ? '#4a2306' : '#c98a1e'); g.globalAlpha = 1; }
      for (const b of (p ? p.bits.filter((q) => !q.floor) : [])) { const d = ING(b.art.item); A.piece(g, b.art.item, d, b.art.poly, b.x * 85, b.y * 70, Math.min(0.9, 34 / Math.max(d.w, d.h) + 0.35), b.x * 7, (b.done[0] + b.done[1]), false); }
    } else if (gr.kind === 'cake') {
      const c = S.baked || {}, d = c.done || 0;
      A.ellipse(g, 0, 0, 120, 120, 0, c.colour || '#7c4a2d'); g.fillStyle = d > 1.2 ? 'rgba(15,8,2,.7)' : 'rgba(90,45,10,.25)'; g.fill(); A.ellipse(g, -20, -22, 70, 60, 0, 'rgba(255,255,255,.12)');
    } else if (gr.kind === 'glass') {
      A.ellipse(g, 0, 0, 74, 74, 0, 'rgba(186,230,253,.8)'); A.ellipse(g, 0, 0, 62, 62, 0, A.shade(mixture('blender'), -0.04)); A.ellipse(g, 0, 0, 62, 62, 0, 'rgba(251,113,133,.45)'); g.fillStyle = '#f43f5e'; g.fillRect(6, -88, 10, 88);
    } else if (gr.kind === 'bowl') {
      A.ellipse(g, 0, 0, 128, 128, 0, '#cbd5e1'); A.ellipse(g, 0, 0, 108, 108, 0, mixture('bowl')); A.ellipse(g, -24, -20, 46, 30, 0, 'rgba(255,255,255,.3)');
    } else {
      const d = ING(gr.step.item); for (let i = 0; i < 22; i++) { const a = i * 2.39996, r = Math.sqrt(i / 22) * 50; A.ellipse(g, Math.cos(a) * r, Math.sin(a) * r, 9, 9, 0, A.shade(d.colour, (i % 3) * 0.12)); }
    }
    g.restore();
  }
  views.plate = {
    init(step) {
      if (!S.groups) S.groups = buildGroups();
      // things already tipped out of the pan start on the plate
      for (const gr of S.groups) if (gr.kind === 'fried' && !gr.placed) { gr.x = 0; gr.y = 0; gr.placed = true; }
      return { cx: 0, cy: 0, held: null, mode: step?.type };
    },
    update(v, dt, inp, step) {
      const m = inp.mouse, sauce = step.type === 'sauce';
      v.mode = step.type;
      v.cx = clamp(v.cx + inp.lx * dt * 0.9, -1.7, 1.6); v.cy = clamp(v.cy + inp.ly * dt * 0.9, -1.05, 1.0);
      const inArea = m.x > 290 && m.y > 140 && m.y < 670;
      if ((inp.moved || inp.clicked) && inArea) { v.cx = (m.x - PX) / PR; v.cy = (m.y - PY) / PR; }
      if (sauce) {
        const squeeze = inp.r2 > 0.3 || (m.down && inArea);
        if (squeeze && S.sauce.length < 1500) {
          const last = v.last;
          if (!last || Math.hypot(v.cx - last.x, v.cy - last.y) > 0.018) {
            const from = last || { x: v.cx, y: v.cy }, n = Math.max(1, Math.ceil(Math.hypot(v.cx - from.x, v.cy - from.y) / 0.03));
            for (let i = 1; i <= n; i++) S.sauce.push({ x: from.x + (v.cx - from.x) * i / n, y: from.y + (v.cy - from.y) * i / n, r: 0.022 + 0.016 * Math.max(inp.r2, m.down ? 0.6 : 0), c: ING(step.sauce).colour });
            v.last = { x: v.cx, y: v.cy };
            if (Math.random() < 0.15) beep(130 + Math.random() * 60, 0.04, 'sine', 0.03);
          }
        } else v.last = null;
        if (inp.edge.y) S.sauce = [];
        if (inp.edge.x) { if (!S.sauce.length) { say('Hold R2 to squeeze'); return; } const r = M.scoreSauce(S.sauce, step.pattern); done(step, r.score, `${step.pattern} decoration.`); }
        return;
      }
      const click = inp.clicked && inArea, release = !m.down && v.wasDown;
      v.wasDown = m.down;
      if (inp.edge.a || click) {
        if (v.held) { if (!click) v.held = null; }
        else {
          const near = [...S.groups].reverse().find((q) => Math.hypot(q.x - v.cx, q.y - v.cy) < 0.36);
          if (near) { v.held = near; v.byMouse = click; beep(420, 0.05); }
        }
      }
      if (v.held) { v.held.x = v.cx; v.held.y = v.cy; v.held.placed = Math.hypot(v.cx, v.cy) <= 1; v.held.rot += inp.rx * dt * 2 + inp.wheel * 0.2; if (release && v.byMouse) v.held = null; }
      if (inp.edge.x) { const score = M.scorePlate(S.groups); v.held = null; done(step, score, 'Served.'); }
    },
    draw(g, v, step) {
      const sauce = (v.mode || step?.type) === 'sauce';
      box(g, 290, 150, 890, 520, 18, '#7c2d12', '#431407');
      A.ellipse(g, PX, PY + 8, PR + 8, PR + 8, 0, 'rgba(0,0,0,.3)'); A.ellipse(g, PX, PY, PR, PR, 0, '#f8fafc'); A.ellipse(g, PX, PY, PR * 0.78, PR * 0.78, 0, '#eef2f7');
      for (const gr of S.groups || []) drawGroup(g, gr);
      g.lineCap = 'round';
      for (const d of S.sauce) { A.ellipse(g, PX + d.x * PR, PY + d.y * PR, d.r * PR, d.r * PR, 0, d.c); }
      for (let i = 0; i < S.sauce.length; i += 3) { const d = S.sauce[i]; A.ellipse(g, PX + d.x * PR - 2, PY + d.y * PR - 2, 1.8, 1.8, 0, 'rgba(255,255,255,.55)'); }
      if (step?.type === 'sauce') {
        g.save(); g.setLineDash([3, 9]); g.strokeStyle = 'rgba(30,41,59,.55)'; g.lineWidth = 3; g.beginPath();
        M.patternPoints(step.pattern).forEach((p, i) => (i ? g.lineTo(PX + p[0] * PR, PY + p[1] * PR) : g.moveTo(PX + p[0] * PR, PY + p[1] * PR))); g.stroke(); g.restore();
      }
      const x = PX + v.cx * PR, y = PY + v.cy * PR;
      if (sauce && step) {
        g.save(); g.translate(x, y); g.rotate(-0.5); box(g, -16, -98, 32, 70, 12, ING(step.sauce).colour, '#1f2937'); g.beginPath(); g.moveTo(-9, -28); g.lineTo(9, -28); g.lineTo(2, -3); g.lineTo(-2, -3); g.closePath(); g.fillStyle = '#e2e8f0'; g.fill(); g.restore();
        text(g, `${ING(step.sauce).name}: trace the ${step.pattern}`, PX, 180, 22, '#fde68a', 'center', 800);
      } else {
        g.strokeStyle = v.held ? '#22c55e' : '#1d4ed8'; g.lineWidth = 4; g.beginPath(); g.arc(x, y, v.held ? 30 : 16, 0, TAU); g.stroke();
        text(g, 'Arrange everything neatly on the plate', PX, 180, 22, '#fde68a', 'center', 800);
        for (const gr of S.groups || []) if (!gr.placed) text(g, gr.name, PX + gr.x * PR, PY + gr.y * PR + 72, 14, '#fed7aa', 'center');
      }
    },
    help: (v) => (v.mode === 'sauce' ? [['L stick / mouse: nozzle'], ['Hold R2 / E: squeeze', 'hold:r2'], ['Y: wipe', 'y'], ['X: done', 'x']] : [['L stick / drag: move'], ['A: pick up / put down', 'a'], ['R stick: turn it'], ['X: serve', 'x']])
  };

  const unit = (def) => (def.kind === 'solid' ? def.unit : def.unit || '');

  // ================================================================ the screen
  function drawFrame(g) {
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1f2937'); bg.addColorStop(1, '#0f172a'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(148,163,184,.08)'; g.lineWidth = 1;
    for (let x = 270; x < W; x += 62) { g.beginPath(); g.moveTo(x, 120); g.lineTo(x, 690); g.stroke(); }
    for (let y = 120; y < 690; y += 62) { g.beginPath(); g.moveTo(270, y); g.lineTo(W, y); g.stroke(); }
  }
  function stationTabs() {
    const list = usedStations(), w = Math.min(118, 900 / list.length);
    return list.map((s, i) => ({ s, x: 280 + i * w, y: 58, w: w - 6, h: 52 }));
  }
  function drawHud(g) {
    box(g, 0, 0, W, 48, 0, '#020617');
    text(g, `${S.recipe.icon} ${S.recipe.name}`, 14, 32, 22, '#fff', 'left', 800);
    const chips = [];
    for (const [key, a] of Object.entries(S.app)) if (a.inside || a.ringing || a.timer > 0 || (key === 'oven' && a.on)) chips.push([key, (a.kind === 'oven' ? `🔥 ${Math.round(a.temp)}°` : a.kind === 'microwave' ? '📡' : '❄️') + (a.inside ? ` ${Math.floor(a.inside.time)} min in` : '') + (a.ringing ? '  DING!' : a.timer > 0 ? `  ⏲ ${Math.ceil(a.timer)}` : ''), a.ringing]);
    chips.forEach(([, label, ring], i) => { box(g, 420 + i * 230, 8, 220, 32, 16, ring && Math.floor(S.t * 4) % 2 ? '#b91c1c' : '#1e293b', '#475569'); text(g, label, 530 + i * 230, 30, 15, '#fff', 'center'); });
    for (const tab of stationTabs()) {
      const on = tab.s.id === S.station, has = !!stepFor(tab.s.id);
      box(g, tab.x, tab.y, tab.w, tab.h, 12, on ? '#1d4ed8' : '#1e293b', on ? '#93c5fd' : has ? '#fbbf24' : '#334155');
      text(g, tab.s.icon, tab.x + tab.w / 2, tab.y + 24, 20, '#fff', 'center'); text(g, tab.s.name, tab.x + tab.w / 2, tab.y + 44, 12, has || on ? '#f8fafc' : '#64748b', 'center');
    }
    text(g, 'L1 / R1', 1192, 130, 12, '#64748b', 'right');
    box(g, 8, 56, 256, 634, 14, '#fefce8', '#a16207');
    text(g, 'Recipe', 22, 84, 20, '#713f12', 'left', 800);
    const open = M.openSteps(S.K), rowH = Math.min(52, 590 / S.recipe.steps.length);
    S.recipe.steps.forEach((s, i) => {
      const y = 98 + i * rowH, over = s.id in S.K.scores, now = open.includes(s);
      if (now) box(g, 14, y, 244, rowH - 5, 8, stationOf(s) === S.station ? '#fde047' : '#fef08a');
      text(g, over ? '✓' : now ? '▶' : '○', 24, y + rowH * 0.6, 15, over ? '#15803d' : '#854d0e');
      g.font = (now ? 800 : 500) + ' 13px system-ui, sans-serif'; g.fillStyle = over ? '#65a30d' : '#422006';
      g.fillText(describe(s), 44, y + rowH * 0.6, over ? 170 : 208);
      if (over) text(g, S.K.scores[s.id] + '%', 250, y + rowH * 0.6, 13, '#15803d', 'right', 800);
    });
  }
  function describe(s) {
    const d = s.item && ING(s.item);
    if (s.type === 'cut') return `${s.style === 'dice' ? 'Dice' : 'Slice'} ${s.count > 1 ? s.count + ' ' : ''}${d.name.toLowerCase()}${s.count > 1 && !d.name.endsWith('s') ? (d.name.endsWith('o') ? 'es' : 's') : ''} (${s.size} mm)`;
    if (s.type === 'pour') return `Measure ${s.amount} ${unit(d)} ${d.kind === 'solid' ? '' : d.name.toLowerCase()}`;
    return { mix: 'Mix the bowl', fry: 'Fry, then plate it up', oven: `Bake ${s.temp}° · ${s.minutes} min`, microwave: `Microwave ${s.minutes} min`, chill: `Chill ${s.minutes} min`, blend: 'Blend until smooth', plate: 'Arrange on the plate', sauce: `Decorate: ${ING(s.sauce || 'ketchup').name.toLowerCase()}` }[s.type];
  }
  function helpButtons(g) {
    const view = views[S.station], v = S.st[S.station];
    const list = (view && v ? view.help(v) : []).concat([['Start / Esc: leave', 'start']]);
    let x = 10, y = 700;
    S.buttons = [];
    g.font = '700 14px system-ui, sans-serif';
    for (const [label, action] of list) {
      const w = g.measureText(label).width + 22;
      if (x + w > W - 8) { x = 10; y += 30; }
      box(g, x, y, w, 26, 8, action ? '#334155' : '#111827', action ? '#64748b' : '#1f2937');
      text(g, label, x + 11, y + 18, 14, action ? '#f8fafc' : '#94a3b8');
      if (action) S.buttons.push({ x, y, w, h: 26, action });
      x += w + 6;
    }
  }

  function menuFrame(g, inp) {
    const list = data.recipes, m = inp.mouse;
    let best = {}; try { best = JSON.parse(localStorage.getItem('bf_cook_best') || '{}'); } catch (e) { /* none */ }
    const nav = inp.ly > 0.6 || inp.lx > 0.6 ? 1 : inp.ly < -0.6 || inp.lx < -0.6 ? -1 : 0;
    if (inp.edge.down || inp.edge.right || (nav > 0 && S.nav !== nav)) S.sel = (S.sel + 1) % list.length;
    if (inp.edge.up || inp.edge.left || (nav < 0 && S.nav !== nav)) S.sel = (S.sel + list.length - 1) % list.length;
    S.nav = nav;
    let pick = inp.edge.a || inp.edge.x;
    if (inp.clicked || inp.moved) list.forEach((r, i) => { const y = 120 + i * 88; if (m.x > 190 && m.x < 1010 && m.y > y && m.y < y + 78) { S.sel = i; if (inp.clicked) pick = true; } });
    drawFrame(g);
    text(g, '🍳 Kitchen: what shall we cook?', W / 2, 74, 36, '#fff', 'center', 800);
    list.forEach((r, i) => {
      const y = 120 + i * 88, on = i === S.sel;
      box(g, 190, y, 820, 78, 16, on ? '#1d4ed8' : '#1e293b', on ? '#93c5fd' : '#475569');
      text(g, r.icon, 228, y + 52, 36, '#fff', 'center');
      text(g, r.name, 272, y + 34, 22, '#fff', 'left', 800); text(g, r.description, 272, y + 60, 15, '#cbd5e1');
      const sc = best[r.id];
      text(g, sc === undefined ? `${r.steps.length} steps` : '★'.repeat(M.stars(sc)) + '☆'.repeat(3 - M.stars(sc)) + `  ${sc}%`, 990, y + 46, 18, '#fde047', 'right');
    });
    text(g, 'Stick / D-pad to choose · A to start · Start or Esc to leave', W / 2, 700, 17, '#94a3b8', 'center');
    if (inp.edge.start || inp.edge.b) return close();
    if (pick) begin(list[S.sel].id);
  }

  function resultFrame(g, inp) {
    drawFrame(g);
    const r = S.result;
    text(g, `${S.recipe.icon} ${S.recipe.name} is served!`, W / 2, 100, 38, '#fff', 'center', 800);
    text(g, '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars), W / 2, 180, 60, '#fde047', 'center');
    text(g, r.score + '%', W / 2, 240, 40, r.score >= 65 ? '#4ade80' : '#fbbf24', 'center', 800);
    S.recipe.steps.forEach((s, i) => { const y = 290 + i * 34; text(g, describe(s), 360, y, 18, '#e2e8f0', 'left', 500); text(g, S.K.scores[s.id] + '%', 840, y, 18, '#fde047', 'right', 800); });
    if (r.given) text(g, `Added to your bag: ${r.given}`, W / 2, 650, 22, '#86efac', 'center');
    text(g, 'A: cook something else · Start / Esc: leave the kitchen', W / 2, 700, 17, '#94a3b8', 'center');
    if (inp.edge.a || inp.edge.x || inp.clicked) toMenu();
    else if (inp.edge.start || inp.edge.b) close();
  }

  function tick(dt, inp) {
    const g = S.g;
    S.t += dt;
    if (!S.recipe) return menuFrame(g, inp);
    if (S.result) return resultFrame(g, inp);
    // appliances run whichever station you are at
    for (const a of Object.values(S.app)) { const was = a.ringing; M.applianceStep(a, dt); if (a.ringing && !was) { ding(); setTimeout(ding, 500); say(`${a.kind === 'oven' ? 'Oven' : a.kind === 'microwave' ? 'Microwave' : 'Fridge'} timer: DING!`); } }
    // pointer on tabs and on-screen buttons
    const m = inp.mouse;
    if (inp.clicked) {
      const tab = stationTabs().find((q) => m.x >= q.x && m.x <= q.x + q.w && m.y >= q.y && m.y <= q.y + q.h);
      if (tab) { S.station = tab.s.id; inp.clicked = false; }
      const btn = (S.buttons || []).find((q) => m.x >= q.x && m.x <= q.x + q.w && m.y >= q.y && m.y <= q.y + q.h);
      if (btn) { if (btn.action.startsWith('hold:')) { S.holding = btn.action.slice(5); S.input.hold(S.holding, true); } else S.input.press(btn.action); inp.clicked = false; }
    }
    if (S.holding && !m.down) { S.input.hold(S.holding, false); S.holding = null; }
    const list = usedStations(), at = list.findIndex((s) => s.id === S.station);
    if (inp.edge.r1) S.station = list[(at + 1) % list.length].id;
    if (inp.edge.l1) S.station = list[(at + list.length - 1) % list.length].id;
    S.quitAsk = Math.max(0, S.quitAsk - dt);
    if (inp.edge.start) { if (S.quitAsk > 0) return toMenu(); S.quitAsk = 3; say('Press Start / Esc again to give up this recipe', 3); }

    // after moving to another station, sticks still being held or circled do nothing until they are let go
    if (S.station !== S.seen) { S.seen = S.station; S.settle = true; }
    if (S.settle) {
      if (Math.hypot(inp.lx, inp.ly) < 0.2 && Math.hypot(inp.rx, inp.ry) < 0.2) S.settle = false;
      else { inp.lx = inp.ly = inp.rx = inp.ry = 0; inp.rawL = { x: 0, y: 0 }; inp.rawR = { x: 0, y: 0 }; }
    }
    const station = S.station, view = views[station], step = stepFor(station), isApp = !!APPLIANCE[station];
    if (!S.st[station] && (step || isApp || (station === 'plate' && S.groups))) S.st[station] = view.init(step);
    const v = S.st[station];
    if (v && (step || isApp)) view.update(v, dt, inp, step);
    if (!S || S.result) return;

    drawFrame(g);
    const nowStation = S.station, nowStep = stepFor(nowStation);
    if (!S.st[nowStation] && (nowStep || APPLIANCE[nowStation])) S.st[nowStation] = views[nowStation].init(nowStep);
    const nv = S.st[nowStation];
    if (nv && (nowStep || APPLIANCE[nowStation])) views[nowStation].draw(g, nv, nowStep);
    else {
      const later = S.recipe.steps.some((s) => !(s.id in S.K.scores) && stationOf(s) === nowStation);
      if (nowStation === 'plate' && S.groups && !later) views.plate.draw(g, { cx: 9, cy: 9 }, null);
      text(g, later ? 'Not yet: finish the earlier steps first' : 'All done at this station', 735, 410, 28, '#94a3b8', 'center');
    }
    drawHud(g);
    helpButtons(g);
    if (S.msgT > 0) { S.msgT -= dt; g.font = '800 22px system-ui, sans-serif'; const w = g.measureText(S.msg).width + 40; box(g, 735 - w / 2, 118, w, 38, 19, 'rgba(2,6,23,.92)', '#fbbf24'); text(g, S.msg, 735, 144, 22, '#fde047', 'center', 800); }
  }

  function begin(id) {
    const r = data.recipes.find((q) => q.id === id || q.name === id);
    if (!r) return false;
    const keep = { g: S.g, root: S.root, input: S.input, raf: S.raf, last: S.last, sel: S.sel, done: S.done };
    S = Object.assign(newSession(r), keep);
    S.station = stationOf(r.steps[0]);
    return true;
  }
  function toMenu() {
    S = { g: S.g, root: S.root, input: S.input, raf: S.raf, last: S.last, sel: S.sel || 0, done: S.done, recipe: null, t: 0, lastResult: S.result };
  }

  // open({ recipe: id or name, player }, done(result)) - result: { recipe, score, stars } or { quit: true }
  async function open(opts = {}, onDone) {
    if (open_) return false;
    open_ = true;
    if (!data) await load();
    if (!data) { open_ = false; return false; }
    if (!open_) return false;
    if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { /* not locked */ } }
    const root = document.createElement('div');
    root.id = 'modal-cooking';
    root.style.cssText = 'position:fixed;inset:0;z-index:99995;background:#020617;display:flex;align-items:center;justify-content:center;user-select:none;touch-action:none';
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H; cv.style.cssText = `width:min(100vw, calc(100vh * ${W / H}));max-height:100vh;touch-action:none`;
    root.appendChild(cv); document.body.appendChild(root);
    let last = performance.now(), result = null;
    S = { g: cv.getContext('2d'), root, input: makeInput(cv), sel: 0, recipe: null, t: 0, done: onDone, lastResult: null };
    if (opts.recipe) begin(opts.recipe);
    const loop = (now) => {
      if (!open_ || !S) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
      const inp = S.input.read();
      try { tick(dt, inp); } catch (e) { console.error('kitchen', e); }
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
    const r = s.result || s.lastResult;
    if (s.done) s.done(r && s.recipe !== undefined ? { recipe: s.recipe?.id, score: r.score, stars: r.stars } : { quit: true });
  }

  window.Cooking = { open, close, load, active: () => open_, data: () => data, session: () => S };
  load();
})();
