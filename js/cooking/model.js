// cooking/model.js - the rules of the kitchen, with no screen or browser in them (tools/test-cooking.js runs them in Node).
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TAU = Math.PI * 2;
  const stars = (s) => (s >= 85 ? 3 : s >= 65 ? 2 : s >= 40 ? 1 : 0);

  // ---------------------------------------------------------------- cutting (millimetres, 0,0 = middle of the board)
  function outline(def) {
    const pts = [], w = def.w / 2, h = def.h / 2;
    if (def.shape === 'slab') return [[-w, -h * 0.7], [-w * 0.6, -h], [w * 0.5, -h * 0.92], [w, -h * 0.4], [w * 0.92, h * 0.6], [w * 0.4, h], [-w * 0.7, h * 0.9], [-w, h * 0.3]];
    for (let i = 0; i < 36; i++) {
      const a = i / 36 * TAU, c = Math.cos(a), s = Math.sin(a);
      if (def.shape === 'long') { const e = 0.45; pts.push([Math.sign(c) * Math.pow(Math.abs(c), e) * w, Math.sign(s) * Math.pow(Math.abs(s), e) * h * (1 - 0.18 * Math.max(0, c))]); }
      else pts.push([c * w, s * h]);
    }
    return pts;
  }
  function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(a) / 2; }
  function centroid(p) { let x = 0, y = 0; for (const q of p) { x += q[0]; y += q[1]; } return [x / p.length, y / p.length]; }
  // keep the part of a convex polygon where side * (n . v - c) >= 0
  function clipHalf(poly, nx, ny, c, side) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = side * (a[0] * nx + a[1] * ny - c), db = side * (b[0] * nx + b[1] * ny - c);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }
  // narrowest width of a piece and its length at right angles to that
  function measure(poly) {
    let best = null;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.5) continue;
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      let w0 = Infinity, w1 = -Infinity, l0 = Infinity, l1 = -Infinity;
      for (const p of poly) { const w = -p[0] * uy + p[1] * ux, l = p[0] * ux + p[1] * uy; w0 = Math.min(w0, w); w1 = Math.max(w1, w); l0 = Math.min(l0, l); l1 = Math.max(l1, l); }
      if (!best || w1 - w0 < best.width) best = { width: w1 - w0, length: l1 - l0 };
    }
    return best || { width: 0, length: 0 };
  }
  // A food on the board is a list of pieces. poly is where the flesh came from (for drawing), dx/dy where it lies now.
  function makeFood(def, at = [0, 0]) { return { pieces: [{ poly: outline(def), dx: at[0], dy: at[1], cut: false }] }; }
  const placed = (pc) => pc.poly.map((p) => [p[0] + pc.dx, p[1] + pc.dy]);
  // The blade is a line segment: centre (x, y), direction `angle`, length. Returns how many pieces it cut.
  function cut(food, x, y, angle, blade = 220) {
    const tx = Math.cos(angle), ty = Math.sin(angle), nx = -ty, ny = tx;
    const out = []; let n = 0;
    for (const pc of food.pieces) {
      const world = placed(pc), c = x * nx + y * ny;
      const A = clipHalf(world, nx, ny, c, 1), B = clipHalf(world, nx, ny, c, -1);
      let ok = A.length > 2 && B.length > 2 && area(A) > 6 && area(B) > 6;
      if (ok) {   // the edge has to actually reach across this piece
        const onLine = A.filter((p) => Math.abs(p[0] * nx + p[1] * ny - c) < 1e-6).map((p) => (p[0] - x) * tx + (p[1] - y) * ty);
        const lo = Math.min(...onLine), hi = Math.max(...onLine);
        const covered = Math.min(hi, blade / 2) - Math.max(lo, -blade / 2);
        ok = onLine.length >= 2 && covered >= (hi - lo) * 0.7;
      }
      if (!ok) { out.push(pc); continue; }
      n++;
      for (const [half, side] of [[A, 1], [B, -1]]) out.push({ poly: half.map((p) => [p[0] - pc.dx, p[1] - pc.dy]), dx: pc.dx + nx * side * 1.6, dy: pc.dy + ny * side * 1.6, cut: true });
    }
    food.pieces = out;
    return n;
  }
  // style 'slice': every piece should be `size` mm thick. style 'dice': `size` mm across both ways.
  function scoreCut(food, style, size) {
    let total = 0, sum = 0, widths = 0;
    const near = (v) => Math.exp(-Math.pow((v - size) / (size * 0.55), 2));
    for (const pc of food.pieces) {
      const m = measure(pc.poly), a = area(pc.poly);
      // end pieces of a round food are naturally smaller: being under size costs less than being over
      const fit = (v) => (v < size ? 0.35 + 0.65 * near(v) : near(v));
      let s = fit(m.width);
      if (style === 'dice') s *= fit(m.length / 1.15);
      if (!pc.cut) s = 0;
      sum += s * a; total += a; widths += m.width * a;
    }
    return { score: total ? Math.round(clamp(sum / total * 1.12, 0, 1) * 100) : 0, pieces: food.pieces.length, average: total ? widths / total : 0 };
  }

  // ---------------------------------------------------------------- pouring: tilt 0..1
  function makePour(def, target) { return { def, target, tilt: 0, poured: 0, pending: 0, stock: def.kind === 'solid' ? target + 8 : target * 1.8, spilt: 0 }; }
  // returns how much left the container this frame (whole clumps for lumpy things)
  function pourStep(p, dt, input, rand = Math.random) {
    p.tilt = clamp(p.tilt + input * dt * 0.7, 0, 1);
    const start = 0.28 + 0.2 * (p.poured / (p.poured + p.stock || 1));   // an emptier container needs more tilt
    if (p.tilt <= start || p.stock <= 0) return 0;
    const flow = Math.pow((p.tilt - start) / (1 - start), 1.8);
    const solid = p.def.kind === 'solid';
    const rate = solid ? 7 : (p.def.rate || 80);
    p.pending += flow * rate * dt;
    let out = 0;
    if (solid || p.def.kind === 'lumps') {
      const piece = solid ? 1 : 2, clump = p.def.clump || 1;
      const next = () => piece * Math.max(1, Math.round((0.5 + rand()) * clump * (0.4 + flow)));
      p.next = p.next || next();
      if (p.pending >= p.next) { out = Math.min(p.next, p.stock); p.pending -= p.next; p.next = next(); }
    } else { out = Math.min(p.pending, p.stock); p.pending = 0; }
    p.poured += out; p.stock -= out;
    return out;
  }
  function scorePour(p) { const off = Math.abs(p.poured - p.target) / p.target; return Math.round(clamp(1 - Math.max(0, off - 0.04) * 2.6, 0, 1) * 100); }

  // ---------------------------------------------------------------- mixing: turn the sticks the way the card says
  function makeMix(gestures) { return { gestures, index: 0, done: 0, wrong: 0, blend: 0, spin: 0, last: { L: null, R: null } }; }
  // sticks = { L: {x,y}, R: {x,y} } with y down, so a growing angle is clockwise on screen
  function mixStep(m, sticks) {
    const want = m.gestures[m.index];
    for (const key of ['L', 'R']) {
      const s = sticks[key] || { x: 0, y: 0 };
      if (Math.hypot(s.x, s.y) < 0.55) { m.last[key] = null; continue; }
      const a = Math.atan2(s.y, s.x), prev = m.last[key];
      m.last[key] = a;
      if (prev === null) continue;
      let d = Math.atan2(Math.sin(a - prev), Math.cos(a - prev));
      if (Math.abs(d) > 2.4) continue;   // a jump across the stick is not a turn
      m.spin += d * 0.5;
      if (!want) continue;
      const good = want.stick === key && (want.dir === 'cw' ? d > 0 : d < 0);
      if (good) { m.done += Math.abs(d); m.blend = Math.min(1, m.blend + Math.abs(d) / (TAU * m.gestures.reduce((n, g) => n + g.turns, 0))); }
      else m.wrong += Math.abs(d);
      if (m.done >= want.turns * TAU - 0.15) { m.index++; m.done = 0; break; }
    }
    return m.index >= m.gestures.length;
  }
  function scoreMix(m) {
    const need = m.gestures.reduce((n, g) => n + g.turns, 0) * TAU;
    const complete = m.index >= m.gestures.length ? 1 : m.blend;
    return Math.round(clamp(complete - Math.max(0, m.wrong - 2) / need, 0, 1) * 100);
  }
  function mixColour(parts) {
    let r = 0, g = 0, b = 0, t = 0;
    for (const p of parts) { const n = parseInt(p.colour.slice(1), 16), w = p.weight; r += (n >> 16) * w; g += ((n >> 8) & 255) * w; b += (n & 255) * w; t += w; }
    const hex = (v) => Math.round(v / (t || 1)).toString(16).padStart(2, '0');
    return t ? '#' + hex(r) + hex(g) + hex(b) : '#d6d3d1';
  }

  // ---------------------------------------------------------------- frying. Stove units: the pan has radius 1, the burner is at 0,0, the plate at PLATE_X.
  const PLATE_X = 2.7;
  function makePan(items, liquid, rand = Math.random) {
    const bits = items.map((it, i) => {
      const a = i * 2.39996, r = 0.75 * Math.sqrt((i + 0.5) / items.length);
      return { x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, side: 0, done: [0, 0], cook: it.cook || 10, art: it, hop: 0, plated: false, floor: false };
    });
    return { bits, liquid: liquid ? { x: 0, y: 0, done: [0, 0], side: 0, cook: liquid.cook || 9, amount: liquid.amount, colour: liquid.colour, plated: false } : null, x: 0, y: 0, tx: 0, ty: 0, gas: 0, t: 0, flips: 0, shakes: 0, heatSum: 0, heatTime: 0, rand, hist: [], shakeCool: 0 };
  }
  // heat under a point of the stove, 0..1 per gas level 5
  const heatAt = (gas, x, y) => (gas / 5) * Math.exp(-Math.pow(Math.hypot(x, y) / 1.05, 2));
  function flip(pan) {
    pan.flips++;
    for (const b of pan.bits) if (!b.plated && !b.floor) { b.hop = 1; if (pan.rand() < 0.85) b.side ^= 1; b.vx = (pan.rand() - 0.5) * 0.9; b.vy = (pan.rand() - 0.5) * 0.9; }
    if (pan.liquid && !pan.liquid.plated) pan.liquid.side ^= 1;
  }
  function shake(pan) {
    pan.shakes++;
    const live = pan.bits.filter((b) => !b.plated && !b.floor);
    const spin = pan.rand() * TAU;
    live.forEach((b, i) => { const a = spin + i * 2.39996, r = 0.8 * Math.sqrt((i + 0.5) / live.length); b.x = Math.cos(a) * r; b.y = Math.sin(a) * r; b.vx = b.vy = 0; b.hop = 0.5; if (pan.rand() < 0.35) b.side ^= 1; });
    if (pan.liquid) { pan.liquid.x = 0; pan.liquid.y = 0; }
  }
  // input: move (left stick), tilt (right stick), gas. secondsPerMinute sets how fast the food cooks.
  function panStep(pan, dt, input, secondsPerMinute = 1.6) {
    pan.t += dt;
    const mx = input.mx || 0, my = input.my || 0;
    pan.x = clamp(pan.x + mx * dt * 2.2, -1.2, PLATE_X); pan.y = clamp(pan.y + my * dt * 2.2, -0.9, 0.9);
    pan.tx += ((input.tx || 0) - pan.tx) * Math.min(1, dt * 12); pan.ty += ((input.ty || 0) - pan.ty) * Math.min(1, dt * 12);
    // a quick back-and-forth of the left stick is a shake
    pan.shakeCool -= dt;
    const dir = Math.abs(mx) > 0.6 ? ['x', Math.sign(mx)] : Math.abs(my) > 0.6 ? ['y', Math.sign(my)] : null;
    if (dir) { const last = pan.hist[pan.hist.length - 1]; if (!last || last.a !== dir[0] || last.s !== dir[1]) pan.hist.push({ a: dir[0], s: dir[1], t: pan.t }); }
    pan.hist = pan.hist.filter((h) => pan.t - h.t < 0.6);
    if (pan.hist.length >= 4 && pan.shakeCool <= 0) { shake(pan); pan.hist = []; pan.shakeCool = 0.5; }
    const min = dt / secondsPerMinute;
    const overPlate = Math.abs(pan.x - PLATE_X) < 0.9;
    const tilted = Math.hypot(pan.tx, pan.ty);
    let heated = 0, live = 0;
    for (const b of pan.bits) {
      if (b.plated || b.floor) continue;
      live++;
      b.hop = Math.max(0, b.hop - dt * 2.2);
      if (b.hop <= 0) {
        const slide = tilted > 0.18 ? 1 : 0;   // food sticks a little until the pan is tipped enough
        b.vx += pan.tx * 3.4 * dt * slide; b.vy += pan.ty * 3.4 * dt * slide;
        const drag = Math.max(0, 1 - 3.2 * dt); b.vx *= drag; b.vy *= drag;
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
      const r = Math.hypot(b.x, b.y);
      if (r > 0.9) {
        const outward = tilted > 0.75 && (b.x * pan.tx + b.y * pan.ty) > 0;
        if (outward) { if (overPlate) b.plated = true; else b.floor = true; continue; }
        b.x *= 0.9 / r; b.y *= 0.9 / r; b.vx *= -0.25; b.vy *= -0.25;
      }
      const h = heatAt(pan.gas, pan.x + b.x, pan.y + b.y);
      heated += h;
      if (b.hop <= 0) b.done[b.side] += h * min * 2.6 / b.cook;   // 1 = that side is perfectly done
    }
    for (let i = 0; i < pan.bits.length; i++) for (let j = i + 1; j < pan.bits.length; j++) {   // bits push each other apart
      const a = pan.bits[i], b = pan.bits[j];
      if (a.plated || b.plated || a.floor || b.floor) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), gap = 0.13;
      if (d < gap && d > 1e-4) { const k = (gap - d) / d * 0.25; a.x -= dx * k; a.y -= dy * k; b.x += dx * k; b.y += dy * k; }
    }
    const L = pan.liquid;
    if (L && !L.plated) {
      const set = Math.max(L.done[0], L.done[1]);
      if (set < 0.35) { L.x = clamp(L.x + pan.tx * dt * 0.8, -0.3, 0.3); L.y = clamp(L.y + pan.ty * dt * 0.8, -0.3, 0.3); }
      const h = heatAt(pan.gas, pan.x + L.x, pan.y + L.y);
      L.done[L.side] += h * min * 2.6 / L.cook; heated += h; live++;
      if (tilted > 0.75 && overPlate) L.plated = true;
    }
    if (live && pan.gas > 0) { pan.heatSum += pan.gas; pan.heatTime += 1; }
    return { heat: live ? heated / live : 0, overPlate, left: live };
  }
  const doneness = (d) => (d < 0.55 ? clamp((d - 0.1) / 0.45, 0, 0.55) : d <= 1.3 ? 1 : clamp(1 - (d - 1.3) / 0.9, 0, 1));
  const doneWord = (d) => (d < 0.25 ? 'raw' : d < 0.6 ? 'undercooked' : d <= 1.3 ? 'cooked' : d <= 1.8 ? 'browned too far' : 'burnt');
  function scorePan(pan, step) {
    const all = pan.bits.concat(pan.liquid ? [pan.liquid] : []);
    if (!all.length) return { score: 0, average: 0, lost: 0 };
    let sum = 0, avg = 0, lost = 0;
    for (const b of all) {
      if (b.floor) { lost++; continue; }
      // two sides: each gets half the marks, so turning things over matters
      const mean = (b.done[0] + b.done[1]) / 2;
      sum += 0.55 * doneness(mean * 2) + 0.45 * Math.min(doneness(b.done[0] * 2), doneness(b.done[1] * 2)); avg += mean * 2;
    }
    let s = sum / all.length * 100;
    const gas = pan.heatTime ? pan.heatSum / pan.heatTime : 0;
    if (step.gas && (gas < step.gas[0] - 0.6 || gas > step.gas[1] + 0.6)) s -= 10;
    if (step.flip && !pan.flips) s -= 10;
    if (step.shake && !pan.shakes) s -= 10;
    return { score: Math.round(clamp(s, 0, 100)), average: avg / Math.max(1, all.length - lost), lost };
  }

  // ---------------------------------------------------------------- oven, microwave, fridge, freezer (1 second = 1 kitchen minute)
  const SHELVES = { top: 20, middle: 0, bottom: -20 };
  function makeAppliance(kind) { return { kind, on: false, set: kind === 'microwave' ? 70 : 180, temp: 20, inside: null, door: true, shelf: 'middle', timer: 0, ringing: false, minutes: 0 }; }
  function applianceStep(a, dt) {
    if (a.kind === 'oven') {
      const goal = a.on ? a.set : 20, speed = (a.on ? 14 : 3) * (a.door ? 1 : 0.25);
      a.temp += clamp(goal - a.temp, -speed * dt * (a.door ? 1 : 6), speed * dt);
      if (!a.door) a.temp = Math.max(20, a.temp - 8 * dt);
    }
    const left = a.timer;
    // a microwave only counts down while it runs
    if (a.timer > 0 && (a.kind !== 'microwave' || a.on)) { a.timer = Math.max(0, a.timer - dt); if (a.timer === 0) a.ringing = true; }
    const it = a.inside;
    if (!it || !a.door) return;
    if (a.kind === 'oven') {
      const t = a.temp + SHELVES[a.shelf];
      const rate = clamp((t - 90) / (it.temp - 90), 0, 2.2);
      it.done += rate * dt / it.minutes; it.heatSum += t * dt; it.time += dt;
    } else if (a.kind === 'microwave') {
      if (!a.on || left <= 0) return;
      const d = Math.min(dt, left);   // the magnetron stops exactly when the timer does
      it.done += (a.set / 70) * d / it.minutes; it.heatSum += a.set * d; it.time += d;
      if (a.timer === 0) a.on = false;
    } else { it.done += (a.kind === 'freezer' && it.want !== 'freezer' ? 2.5 : 1) * dt / it.minutes; it.time += dt; }
  }
  function scoreAppliance(a, step) {
    const it = a.inside;
    if (!it) return 0;
    const d = it.done;
    // the microwave has a range of allowed powers, so it forgives a little more either side
    const [lo, hi] = a.kind === 'microwave' ? [0.85, 1.15] : [1, 1.1];
    let s = d < lo ? clamp(1 - (lo - d) * 2.2, 0, 1) : clamp(1 - Math.max(0, d - hi) * 2, 0, 1);
    if (a.kind === 'fridge' || a.kind === 'freezer') { s = clamp(d, 0, 1); if (a.kind !== step.appliance) s *= 0.4; }
    s *= 100;
    if (step.type === 'oven') {
      if (step.shelf && it.shelf !== step.shelf) s -= 10;
      if (step.preheat && !it.preheated) s -= 15;
      if (it.time && Math.abs(it.heatSum / it.time - SHELVES[it.shelf] - step.temp) > 25) s -= 10;
    }
    if (step.type === 'microwave' && it.time && step.power) { const p = it.heatSum / it.time; if (p < step.power[0] - 5 || p > step.power[1] + 5) s -= 20; }
    return Math.round(clamp(s, 0, 100));
  }

  // ---------------------------------------------------------------- blender
  function makeBlender() { return { level: 0, running: false }; }
  function blendStep(b, dt, speed) { b.running = speed > 0.05; if (b.running) b.level = Math.min(100, b.level + speed * dt * 16 * (1 - b.level / 160)); }
  const consistency = (l) => (l < 25 ? 'chunky' : l < 50 ? 'lumpy' : l < 70 ? 'nearly there' : l <= 88 ? 'smooth' : 'thin and frothy');
  function scoreBlend(b, target) { const off = b.level < target[0] ? target[0] - b.level : Math.max(0, b.level - target[1]); return Math.round(clamp(100 - off * 3, 0, 100)); }

  // ---------------------------------------------------------------- sauce on a plate (plate radius 1)
  function patternPoints(name) {
    const pts = [];
    if (name === 'spiral') for (let i = 0; i <= 120; i++) { const t = i / 120, a = t * TAU * 2.5, r = 0.08 + 0.55 * t; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    else if (name === 'zigzag') { const corners = [[-0.6, -0.25], [-0.36, 0.25], [-0.12, -0.25], [0.12, 0.25], [0.36, -0.25], [0.6, 0.25]]; for (let i = 0; i + 1 < corners.length; i++) for (let k = 0; k < 20; k++) pts.push([corners[i][0] + (corners[i + 1][0] - corners[i][0]) * k / 20, corners[i][1] + (corners[i + 1][1] - corners[i][1]) * k / 20]); }
    else for (let i = 0; i <= 100; i++) { const a = i / 100 * TAU; pts.push([Math.cos(a) * 0.72, Math.sin(a) * 0.72]); }
    return pts;
  }
  function scoreSauce(dots, pattern) {
    if (!dots.length) return { score: 0, coverage: 0, accuracy: 0 };
    const pts = patternPoints(pattern), near = (p, list, d) => list.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < d);
    const line = dots.map((d) => [d.x, d.y]);
    const coverage = pts.filter((p) => near(p, line, 0.11)).length / pts.length, accuracy = line.filter((p) => near(p, pts, 0.13)).length / line.length;
    return { score: Math.round(clamp((coverage * 0.6 + accuracy * 0.4) * 1.08, 0, 1) * 100), coverage, accuracy };
  }

  // ---------------------------------------------------------------- plating: every group on the plate, not heaped on each other, roughly centred
  function scorePlate(groups) {
    if (!groups.length) return 0;
    let on = 0, mx = 0, my = 0, crowd = 0, pairs = 0;
    for (const g of groups) { if (g.placed && Math.hypot(g.x, g.y) <= 0.72) on++; mx += g.x; my += g.y; }
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) { pairs++; const d = Math.hypot(groups[i].x - groups[j].x, groups[i].y - groups[j].y); crowd += clamp(1 - d / 0.35, 0, 1); }
    const centre = clamp(1 - Math.hypot(mx / groups.length, my / groups.length) / 0.5, 0, 1);
    return Math.round(clamp(on / groups.length * (0.65 + 0.2 * centre + 0.15 * (1 - (pairs ? crowd / pairs : 0))), 0, 1) * 100);
  }

  // ---------------------------------------------------------------- the recipe: which steps are open, and the marks
  function makeRecipe(recipe) { return { recipe, scores: {} }; }
  function needsOf(recipe, i) { const s = recipe.steps[i]; return s.needs || (i ? [recipe.steps[i - 1].id] : []); }
  // a step inside an appliance does not hold up the steps that only need what came before it
  const openSteps = (k) => k.recipe.steps.filter((s, i) => !(s.id in k.scores) && needsOf(k.recipe, i).every((id) => id in k.scores));
  function complete(k, id, score) { k.scores[id] = Math.round(clamp(score, 0, 100)); }
  function total(k) { const v = k.recipe.steps.map((s) => k.scores[s.id] || 0); const score = Math.round(v.reduce((a, b) => a + b, 0) / v.length); return { score, stars: stars(score) }; }
  const finished = (k) => k.recipe.steps.every((s) => s.id in k.scores);

  const api = {
    clamp, stars, outline, area, centroid, measure, makeFood, placed, cut, scoreCut, makePour, pourStep, scorePour, makeMix, mixStep, scoreMix, mixColour,
    PLATE_X, makePan, panStep, heatAt, flip, shake, doneness, doneWord, scorePan, SHELVES, makeAppliance, applianceStep, scoreAppliance,
    makeBlender, blendStep, consistency, scoreBlend, patternPoints, scoreSauce, scorePlate, makeRecipe, openSteps, complete, total, finished
  };
  if (typeof window !== 'undefined') window.CookModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
