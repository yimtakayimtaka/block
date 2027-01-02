// minis/model.js - the rules of the seven mini games. No drawing and no DOM, so tools/test-minis.js can run it.
(function (root) {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const stars = (good, great) => (great ? 3 : good ? 2 : 1);
  // small seeded random, so a test can replay a game
  function rngFrom(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const pickInt = (r, a, b) => a + Math.floor(r() * (b - a + 1));
  function shuffle(r, list) { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; }

  // ---------------------------------------------------------------- what the supermarket sells
  // size = width, height, depth in blocks; code = the face of the pack the barcode is printed on
  const PRODUCTS = [
    { id: 'beans', name: 'Beans', price: 60, color: '#ea580c', size: [0.34, 0.42, 0.34], code: '-z' },
    { id: 'cereal', name: 'Cereal', price: 210, color: '#dc2626', size: [0.46, 0.66, 0.2], code: '-y' },
    { id: 'milk', name: 'Milk', price: 125, color: '#e2e8f0', size: [0.3, 0.62, 0.3], code: '+x' },
    { id: 'bread', name: 'Bread', price: 110, color: '#d97706', size: [0.66, 0.34, 0.32], code: '-y' },
    { id: 'eggs', name: 'Eggs', price: 180, color: '#a3e635', size: [0.6, 0.22, 0.36], code: '-y' },
    { id: 'juice', name: 'Juice', price: 95, color: '#facc15', size: [0.28, 0.6, 0.24], code: '-z' },
    { id: 'jam', name: 'Jam', price: 140, color: '#9333ea', size: [0.3, 0.36, 0.3], code: '+y' },
    { id: 'pasta', name: 'Pasta', price: 85, color: '#2563eb', size: [0.3, 0.58, 0.18], code: '-x' },
    { id: 'soup', name: 'Soup', price: 70, color: '#be123c', size: [0.32, 0.4, 0.32], code: '+x' },
    { id: 'rice', name: 'Rice', price: 150, color: '#0d9488', size: [0.42, 0.52, 0.22], code: '-z' },
    { id: 'tea', name: 'Tea', price: 165, color: '#16a34a', size: [0.44, 0.32, 0.26], code: '-x' },
    { id: 'soap', name: 'Soap', price: 90, color: '#ec4899', size: [0.4, 0.22, 0.26], code: '-y' }
  ];
  const product = (id) => PRODUCTS.find((p) => p.id === id);

  // ---------------------------------------------------------------- 1. the till
  // quaternions are [x, y, z, w]; the person at the till looks along -z, so a face turned to them points along +z
  const qAxis = (x, y, z, a) => [x * Math.sin(a / 2), y * Math.sin(a / 2), z * Math.sin(a / 2), Math.cos(a / 2)];
  function qMul(a, b) {
    return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  }
  function qNorm(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return q.map((v) => v / l); }
  function qRot(q, v) { const p = qMul(qMul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]); return [p[0], p[1], p[2]]; }
  const FACE = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
  const TILL = {
    hold: [-0.55, 0.1], scannerStart: [0.62, -0.2], scannerBox: [[-1.3, 1.3], [-0.55, 0.85]], holdScale: 1.3,
    turnSpeed: 2.6, scanSpeed: 1.6, facing: 0.72, aim: 0.24, spacing: 0.75, beltSpeed: 0.8, reach: 0.25, penalty: 10, maxQty: 12
  };
  function makeTill(seed) {
    const r = rngFrom(seed);
    const kinds = shuffle(r, PRODUCTS.map((p) => p.id)).slice(0, 6);
    const belt = [];
    let uid = 1;
    for (const kind of kinds) for (let n = pickInt(r, 1, 3); n > 0; n--) belt.push({ uid: uid++, kind, s: 0 });
    if (belt.length < 9) belt.push({ uid: uid++, kind: kinds[0], s: 0 }, { uid: uid++, kind: kinds[1], s: 0 });
    belt.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
    belt.forEach((it, i) => { it.s = 1.6 + i * TILL.spacing; });
    return { r, belt, total: belt.length, held: null, scanner: TILL.scannerStart.slice(), lines: [], bag: {}, over: {}, missed: {}, time: 0, over_: false, beeps: 0 };
  }
  // the front of the belt is s = 0; items ride towards it and queue up behind one another
  function tillStep(t, dt, inp) {
    if (t.over_) return;
    t.time += dt;
    let stop = 0;
    for (const it of t.belt) { it.s = Math.max(stop, it.s - TILL.beltSpeed * dt); stop = it.s + TILL.spacing; }
    const R = inp?.R || { x: 0, y: 0 }, L = inp?.L || { x: 0, y: 0 }, box = TILL.scannerBox;
    t.scanner[0] = clamp(t.scanner[0] + R.x * TILL.scanSpeed * dt, box[0][0], box[0][1]);
    t.scanner[1] = clamp(t.scanner[1] - R.y * TILL.scanSpeed * dt, box[1][0], box[1][1]);
    if (t.held && (L.x || L.y)) t.held.q = qNorm(qMul(qMul(qAxis(1, 0, 0, L.y * TILL.turnSpeed * dt), qAxis(0, 1, 0, L.x * TILL.turnSpeed * dt)), t.held.q));
  }
  function barcode(held) {
    const p = product(held.kind), f = FACE[p.code], k = TILL.holdScale / 2;
    const n = qRot(held.q, f), at = qRot(held.q, [f[0] * p.size[0] * k, f[1] * p.size[1] * k, f[2] * p.size[2] * k]);
    return { facing: n[2], x: TILL.hold[0] + at[0], y: TILL.hold[1] + at[1] };
  }
  const barcodeVisible = (t) => !!t.held && barcode(t.held).facing >= TILL.facing;
  function canScan(t) {
    if (!barcodeVisible(t)) return false;
    const b = barcode(t.held);
    return dist(b.x, b.y, t.scanner[0], t.scanner[1]) <= TILL.aim;
  }
  function tillPickUp(t) {
    if (t.over_ || t.held) return 'full';
    const front = t.belt[0];
    if (!front || front.s > TILL.reach) return 'wait';
    t.belt.shift();
    let q = [0, 0, 0, 1];
    for (let i = 0; i < 20; i++) {
      q = qNorm([t.r() - 0.5, t.r() - 0.5, t.r() - 0.5, t.r() - 0.5]);
      if (qRot(q, FACE[product(front.kind).code])[2] < 0.2) break;   // never picked up already showing the code
    }
    t.held = { uid: front.uid, kind: front.kind, q, scanned: false, qty: 1 };
    return 'held';
  }
  function tillScan(t) {
    if (!t.held) return 'empty';
    if (t.held.scanned) return 'already';
    if (!canScan(t)) return 'miss';
    t.held.scanned = true; t.beeps++;
    return 'beep';
  }
  function tillQty(t, d) {
    if (!t.held || !t.held.scanned) return false;
    t.held.qty = clamp(t.held.qty + d, 1, TILL.maxQty);
    return true;
  }
  function tillBasket(t) {
    const h = t.held;
    if (!h) return null;
    const add = (o, n) => { if (n) o[h.kind] = (o[h.kind] || 0) + n; };
    let moved = 1;
    const out = { kind: h.kind, scanned: h.scanned, qty: h.qty, moved: [h.uid], over: 0 };
    if (h.scanned) {
      for (let i = 0; i < t.belt.length && moved < h.qty;) {
        if (t.belt[i].kind !== h.kind) { i++; continue; }
        out.moved.push(t.belt.splice(i, 1)[0].uid); moved++;
      }
      out.over = h.qty - moved;
      add(t.over, out.over);
      const line = t.lines.find((l) => l.kind === h.kind);
      if (line) line.qty += h.qty; else t.lines.push({ kind: h.kind, qty: h.qty });
    } else add(t.missed, 1);
    add(t.bag, moved);
    t.held = null;
    if (!t.belt.length) t.over_ = true;
    return out;
  }
  const count = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const money = (p) => '£' + (p / 100).toFixed(2);
  const tillTotal = (t) => t.lines.reduce((n, l) => n + l.qty * product(l.kind).price, 0);
  function tillResult(t) {
    const over = count(t.over), missed = count(t.missed), total = t.time + (over + missed) * TILL.penalty, par = t.total * 7;
    return {
      time: t.time, over, missed, total, items: t.total, take: tillTotal(t),
      refund: Object.entries(t.over).reduce((n, [k, q]) => n + q * product(k).price, 0),
      lost: Object.entries(t.missed).reduce((n, [k, q]) => n + q * product(k).price, 0),
      stars: stars(over + missed <= 1 && total <= par * 1.6, !over && !missed && total <= par)
    };
  }

  // ---------------------------------------------------------------- 2 and 3. shopping and returns
  const MARKET = { half: [14, 12], rows: [-9, -3, 3, 9], zs: [-5, -0.5, 4], till: [0, 9], reach: 2.3, tillReach: 2.6, penalty: 5 };
  const SHELVES = [];
  MARKET.rows.forEach((x, i) => MARKET.zs.forEach((z, j) => SHELVES.push({ id: PRODUCTS[(i * 3 + j) % 12].id, x, z })));
  function nearShelf(x, z) {
    let best = null, bd = 1e9;
    for (const s of SHELVES) {
      const dx = Math.abs(x - s.x), dz = Math.abs(z - s.z);
      if (dx <= MARKET.reach && dz <= MARKET.reach && dx + dz < bd) { bd = dx + dz; best = s; }
    }
    return best;
  }
  const nearTill = (x, z) => dist(x, z, MARKET.till[0], MARKET.till[1]) <= MARKET.tillReach;
  function makeShop(seed) {
    const r = rngFrom(seed), list = {};
    for (const p of shuffle(r, PRODUCTS.slice()).slice(0, 6)) list[p.id] = pickInt(r, 1, 3);
    return { kind: 'shop', list, trolley: {}, time: 0, extra: 0, checks: 0, over_: false };
  }
  function shopAdd(s, id) { if (s.over_ || !id || (s.trolley[id] || 0) >= 9) return false; s.trolley[id] = (s.trolley[id] || 0) + 1; return true; }
  function shopRemove(s, id) { if (s.over_ || !s.trolley[id]) return false; if (!--s.trolley[id]) delete s.trolley[id]; return true; }
  function shopCheck(s) {
    const short = {}, spare = {};
    for (const p of PRODUCTS) {
      const d = (s.list[p.id] || 0) - (s.trolley[p.id] || 0);
      if (d > 0) short[p.id] = d; else if (d < 0) spare[p.id] = -d;
    }
    const ok = !count(short) && !count(spare);
    if (ok) s.over_ = true; else { s.checks++; s.extra += MARKET.penalty; }
    return { ok, short, spare };
  }
  function shopResult(s) {
    const total = s.time + s.extra;
    return { time: s.time, total, mistakes: s.checks, items: count(s.list), stars: stars(total <= 120, !s.checks && total <= 75) };
  }
  function makeReturns(seed) {
    const r = rngFrom(seed);
    const boxes = shuffle(r, PRODUCTS.slice()).slice(0, 6).map((p) => ({ id: p.id, count: pickInt(r, 1, 5) }));
    return { kind: 'returns', boxes, total: boxes.reduce((n, b) => n + b.count, 0), left: 0, time: 0, over_: false };
  }
  const returnsLeft = (s) => s.boxes.reduce((n, b) => n + b.count, 0);
  function returnOne(s, id) {
    const b = s.boxes.find((q) => q.id === id);
    if (s.over_ || !b || !b.count) return false;
    b.count--;
    return true;
  }
  function returnsCheck(s) { if (returnsLeft(s)) return false; s.over_ = true; return true; }
  const returnsResult = (s) => ({ time: s.time, total: s.time, items: s.total, stars: stars(s.time <= 110, s.time <= 70) });

  // ---------------------------------------------------------------- 4. fish rescue
  const FISH = { half: [18, 12], start: [-16, 0], exit: [16.5, 0], exitR: 1.5, speed: 5, gap: 0.85, leadR: 0.45, fishR: 0.28, sharkR: 0.95, wakeR: 3, lunge: 3.4, awake: 2.4, strays: 16, sharks: 6 };
  const rockAt = (g, x, z, r) => {
    if (Math.abs(x) > FISH.half[0] - r || Math.abs(z) > FISH.half[1] - r) return true;
    for (const c of g.rocks) if (Math.abs(x - c[0]) < 0.5 + r && Math.abs(z - c[1]) < 0.5 + r) return true;
    return false;
  };
  function makeFish(seed) {
    const r = rngFrom(seed), g = { rocks: [], strays: [], sharks: [], chain: [], lead: { x: FISH.start[0], z: FISH.start[1], h: Math.PI / 2 }, time: 0, over_: false, eaten: false, saved: 0 };
    const taken = [[FISH.start[0], FISH.start[1], 4], [FISH.exit[0], FISH.exit[1], 4]];
    const free = (x, z, room) => taken.every((t) => dist(x, z, t[0], t[1]) >= t[2] + room);
    const spot = (room, mx, mz) => {
      for (let i = 0; i < 300; i++) { const x = pickInt(r, -FISH.half[0] + mx, FISH.half[0] - mx), z = pickInt(r, -FISH.half[1] + mz, FISH.half[1] - mz); if (free(x, z, room)) { taken.push([x, z, room]); return [x, z]; } }
      return null;
    };
    for (let i = 0; i < FISH.sharks; i++) { const p = spot(3, 4, 2); if (p) g.sharks.push({ x: p[0], z: p[1], home: p, h: r() * Math.PI * 2, awake: 0, rest: 0 }); }
    for (let i = 0; i < 16; i++) {   // reef walls: short lines of rock
      const p = spot(1.6, 3, 2); if (!p) continue;
      const along = r() < 0.5;
      for (let k = -1; k <= pickInt(r, 0, 1); k++) g.rocks.push(along ? [p[0] + k, p[1]] : [p[0], p[1] + k]);
    }
    for (let i = 0; i < FISH.strays; i++) { const p = spot(0.8, 2, 2); if (p) g.strays.push({ x: p[0], z: p[1], h: r() * Math.PI * 2, wait: 0, id: i }); }
    g.total = g.strays.length;
    return g;
  }
  function fishStep(g, dt, inp) {
    if (g.over_) return [];
    g.time += dt;
    const events = [], L = inp?.L || { x: 0, y: 0 }, lead = g.lead, m = Math.min(1, Math.hypot(L.x, L.y));
    if (m > 0.2) {
      lead.h = Math.atan2(L.x, L.y);
      const nx = lead.x + Math.sin(lead.h) * FISH.speed * m * dt, nz = lead.z + Math.cos(lead.h) * FISH.speed * m * dt;
      if (!rockAt(g, nx, lead.z, FISH.leadR)) lead.x = nx;
      if (!rockAt(g, lead.x, nz, FISH.leadR)) lead.z = nz;
    }
    // each follower is pulled towards the one in front, so tight corners drag the tail across the reef
    let px = lead.x, pz = lead.z;
    for (const f of g.chain) {
      const dx = px - f.x, dz = pz - f.z, d = Math.hypot(dx, dz);
      if (d > FISH.gap) { f.x += dx / d * (d - FISH.gap); f.z += dz / d * (d - FISH.gap); f.h = Math.atan2(dx, dz); }
      px = f.x; pz = f.z;
    }
    for (const s of g.sharks) {
      const d = dist(s.x, s.z, lead.x, lead.z);
      s.rest = Math.max(0, s.rest - dt);
      if (!s.awake && !s.rest && d < FISH.wakeR) { s.awake = FISH.awake; events.push('wake'); }
      if (s.awake) {
        s.awake = Math.max(0, s.awake - dt); s.h = Math.atan2(lead.x - s.x, lead.z - s.z);
        const nx = s.x + Math.sin(s.h) * FISH.lunge * dt, nz = s.z + Math.cos(s.h) * FISH.lunge * dt;
        if (!rockAt(g, nx, s.z, 0.5)) s.x = nx;
        if (!rockAt(g, s.x, nz, 0.5)) s.z = nz;
        if (!s.awake) s.rest = 2.5;
      } else {
        const hd = dist(s.x, s.z, s.home[0], s.home[1]);
        if (hd > 0.1) { s.h = Math.atan2(s.home[0] - s.x, s.home[1] - s.z); s.x += Math.sin(s.h) * Math.min(hd, dt); s.z += Math.cos(s.h) * Math.min(hd, dt); }
      }
      if (dist(s.x, s.z, lead.x, lead.z) < FISH.sharkR) { g.over_ = true; g.eaten = true; events.push('eaten'); return events; }
    }
    for (let i = g.chain.length - 1; i >= 0; i--) {
      const f = g.chain[i];
      const bit = g.sharks.some((s) => dist(s.x, s.z, f.x, f.z) < FISH.sharkR);
      if (bit || rockAt(g, f.x, f.z, FISH.fishR)) {
        g.chain.splice(i, 1); f.wait = 1.2; g.strays.push(f); events.push('lost');
        f.x = clamp(f.x, -FISH.half[0] + 1, FISH.half[0] - 1); f.z = clamp(f.z, -FISH.half[1] + 1, FISH.half[1] - 1);
      }
    }
    for (let i = g.strays.length - 1; i >= 0; i--) {
      const f = g.strays[i];
      f.wait = Math.max(0, f.wait - dt);
      if (!f.wait && dist(f.x, f.z, lead.x, lead.z) < 0.9) { g.strays.splice(i, 1); g.chain.push(f); events.push('join'); }
    }
    if (dist(lead.x, lead.z, FISH.exit[0], FISH.exit[1]) < FISH.exitR && g.chain.length) { g.saved = g.chain.length; g.over_ = true; events.push('escape'); }
    return events;
  }
  const fishResult = (g) => ({ saved: g.saved, total: g.total, eaten: g.eaten, time: g.time, stars: g.eaten ? 0 : stars(g.saved >= g.total * 0.4, g.saved >= g.total * 0.75) });

  // ---------------------------------------------------------------- 5. mole dig
  const MOLE = { cols: 13, rows: 9, look: 4, time: 60, stun: 2, step: 0.16, treasure: 8, rocks: 20 };
  const cellKey = (c, r) => c + ',' + r;
  function layMole(g) {
    const r = g.r, cells = [];
    for (let row = 1; row <= MOLE.rows; row++) for (let c = 0; c < MOLE.cols; c++) cells.push([c, row]);
    for (let attempt = 0; attempt < 60; attempt++) {
      shuffle(r, cells);
      const treasure = new Set(cells.filter((c) => c[1] >= 2).slice(0, MOLE.treasure).map((c) => cellKey(...c)));
      const rocks = new Set(cells.filter((c) => !treasure.has(cellKey(...c))).slice(0, MOLE.rocks).map((c) => cellKey(...c)));
      // every treasure must be reachable without going through rock
      const seen = new Set(), open = [[6, 0]];
      while (open.length) {
        const [c, row] = open.pop();
        if (c < 0 || c >= MOLE.cols || row < 0 || row > MOLE.rows || seen.has(cellKey(c, row)) || rocks.has(cellKey(c, row))) continue;
        seen.add(cellKey(c, row));
        open.push([c + 1, row], [c - 1, row], [c, row + 1], [c, row - 1]);
      }
      if ([...treasure].every((k) => seen.has(k))) return Object.assign(g, { treasure, rocks, found: new Set(), dug: new Set(), mole: [6, 0], look: MOLE.look, stun: 0, wait: 0, round: (g.round || 0) + 1 });
    }
    return layMole(g);
  }
  function makeMole(seed) { return layMole({ r: rngFrom(seed), score: 0, left: MOLE.time, time: 0, over_: false, face: [0, 1], bumps: 0 }); }
  function moleStep(g, dt) {
    if (g.over_) return;
    if (g.look > 0) { g.look = Math.max(0, g.look - dt); return; }
    g.time += dt;
    g.stun = Math.max(0, g.stun - dt); g.wait = Math.max(0, g.wait - dt);
    g.left = Math.max(0, g.left - dt);
    if (!g.left) g.over_ = true;
  }
  function moleDig(g, dx, dy) {
    if (g.over_ || g.look > 0 || g.stun > 0 || g.wait > 0 || (!dx && !dy)) return null;
    g.face = [dx, dy];
    const c = g.mole[0] + dx, row = g.mole[1] + dy;
    if (c < 0 || c >= MOLE.cols || row < 0 || row > MOLE.rows) return 'edge';
    const k = cellKey(c, row);
    if (g.rocks.has(k)) { g.stun = MOLE.stun; g.found.add(k); g.bumps++; return 'rock'; }
    const fresh = row > 0 && !g.dug.has(k);
    g.mole = [c, row]; g.wait = MOLE.step; if (row > 0) g.dug.add(k);
    if (g.treasure.has(k)) {
      g.treasure.delete(k); g.score++;
      if (!g.treasure.size) { layMole(g); return 'round'; }
      return 'treasure';
    }
    return fresh ? 'dig' : 'walk';
  }
  const moleResult = (g) => ({ score: g.score, bumps: g.bumps, rounds: g.round, stars: stars(g.score >= 8, g.score >= 14) });

  // ---------------------------------------------------------------- 6. sheep herding
  const HERD = { half: [16, 12], dog: 6.5, barkRange: 7, barkCos: 0.72, barkWait: 0.6, flee: 4.6, penZ: [-11, -6], gate: 3.6 };
  const HERD_LEVELS = [
    { id: 'easy', name: 'One flock', flocks: { white: 7 } },
    { id: 'two', name: 'Two colours', flocks: { white: 5, black: 5 } },
    { id: 'three', name: 'Three colours', flocks: { white: 4, black: 4, brown: 4 } }
  ];
  function herdLayout(colours) {
    const n = colours.length, w = n === 1 ? 10 : n === 2 ? 9 : 8, step = n === 1 ? 0 : n === 2 ? 14 : 10.5, [z0, z1] = HERD.penZ;
    const pens = colours.map((colour, i) => { const x = (i - (n - 1) / 2) * step; return { colour, x, x1: x - w / 2, x2: x + w / 2, z1: z0, z2: z1 }; });
    const fences = [];   // [x1, z1, x2, z2] straight pieces
    for (const p of pens) {
      const g = HERD.gate / 2;
      fences.push([p.x1, p.z1, p.x2, p.z1], [p.x1, p.z1, p.x1, p.z2], [p.x2, p.z1, p.x2, p.z2], [p.x1, p.z2, p.x - g, p.z2], [p.x + g, p.z2, p.x2, p.z2]);
    }
    return { pens, fences };
  }
  const inPen = (p, x, z, m = 0.35) => x > p.x1 + m && x < p.x2 - m && z > p.z1 + m && z < p.z2 - m;
  const hitsFence = (fences, x, z, rad) => fences.some((f) => x > Math.min(f[0], f[2]) - rad && x < Math.max(f[0], f[2]) + rad && z > Math.min(f[1], f[3]) - rad && z < Math.max(f[1], f[3]) + rad);
  function move(g, o, dx, dz, rad) {
    let ok = true;
    const nx = clamp(o.x + dx, -HERD.half[0] + rad, HERD.half[0] - rad), nz = clamp(o.z + dz, -HERD.half[1] + rad, HERD.half[1] - rad);
    if (!hitsFence(g.fences, nx, o.z, rad)) o.x = nx; else ok = false;
    if (!hitsFence(g.fences, o.x, nz, rad)) o.z = nz; else ok = false;
    return ok;
  }
  function makeHerd(seed, levelId) {
    const level = HERD_LEVELS.find((l) => l.id === levelId) || HERD_LEVELS[0], r = rngFrom(seed);
    const g = Object.assign({ r, level, dog: { x: 0, z: 9, h: Math.PI }, sheep: [], bark: 0, barkDir: [0, -1], cool: 0, time: 0, barks: 0, over_: false }, herdLayout(Object.keys(level.flocks)));
    for (const [colour, n] of Object.entries(level.flocks)) for (let i = 0; i < n; i++) g.sheep.push({ colour, x: (r() - 0.5) * 22, z: -2 + r() * 8, h: r() * 6.28, vx: 0, vz: 0, penned: false, idle: r() * 2, walk: 0 });
    return g;
  }
  function herdBark(g, ax, az) {
    if (g.over_ || g.cool > 0) return null;
    let dx = ax, dz = az;
    if (Math.hypot(dx || 0, dz || 0) < 0.3) { dx = Math.sin(g.dog.h); dz = Math.cos(g.dog.h); }
    const l = Math.hypot(dx, dz); dx /= l; dz /= l;
    g.dog.h = Math.atan2(dx, dz); g.barkDir = [dx, dz]; g.bark = 0.35; g.cool = HERD.barkWait; g.barks++;
    const heard = [];
    for (const s of g.sheep) {
      const ox = s.x - g.dog.x, oz = s.z - g.dog.z, d = Math.hypot(ox, oz);
      if (s.penned || d > HERD.barkRange || d < 0.01 || (ox * dx + oz * dz) / d < HERD.barkCos) continue;
      const power = HERD.flee * (1.15 - 0.35 * d / HERD.barkRange);
      s.vx = ox / d * power; s.vz = oz / d * power; heard.push(s);
    }
    return heard;
  }
  function herdStep(g, dt, inp) {
    if (g.over_) return [];
    g.time += dt; g.cool = Math.max(0, g.cool - dt); g.bark = Math.max(0, g.bark - dt);
    const events = [], L = inp?.L || { x: 0, y: 0 }, m = Math.min(1, Math.hypot(L.x, L.y)), dog = g.dog;
    if (m > 0.2) { dog.h = Math.atan2(L.x, L.y); move(g, dog, Math.sin(dog.h) * HERD.dog * m * dt, Math.cos(dog.h) * HERD.dog * m * dt, 0.45); }
    dog.speed = m > 0.2 ? HERD.dog * m : 0;
    for (const s of g.sheep) {
      // a gentle shove from a dog standing close, then drifting to a stop
      const ox = s.x - dog.x, oz = s.z - dog.z, d = Math.hypot(ox, oz) || 1;
      if (!s.penned && d < 1.8) { s.vx += ox / d * 9 * dt; s.vz += oz / d * 9 * dt; }
      for (const o of g.sheep) {
        if (o === s) continue;
        const px = s.x - o.x, pz = s.z - o.z, pd = Math.hypot(px, pz);
        if (pd < 0.9 && pd > 0.001) { s.vx += px / pd * 4 * dt; s.vz += pz / pd * 4 * dt; }
      }
      s.idle -= dt;
      if (s.idle <= 0) { s.idle = 1 + g.r() * 2.5; s.walk = g.r() < 0.35 ? 0.6 : 0; s.wh = g.r() * 6.28; }
      const vx = s.vx + (s.walk ? Math.sin(s.wh) * s.walk : 0), vz = s.vz + (s.walk ? Math.cos(s.wh) * s.walk : 0), v = Math.hypot(vx, vz);
      s.speed = v;
      if (v > 0.15) {
        s.h = Math.atan2(vx, vz);
        const before = [s.x, s.z];
        if (s.penned) {
          const p = g.pens.find((q) => q.colour === s.colour);
          s.x = clamp(s.x + vx * dt, p.x1 + 0.5, p.x2 - 0.5); s.z = clamp(s.z + vz * dt, p.z1 + 0.5, p.z2 - 0.5);
        } else if (!move(g, s, vx * dt, vz * dt, 0.4) && Math.hypot(s.x - before[0], s.z - before[1]) < v * dt * 0.3) { s.vx *= -0.4; s.vz *= -0.4; }
      }
      const drag = Math.max(0, 1 - 1.5 * dt); s.vx *= drag; s.vz *= drag;
      if (!s.penned) {
        const home = g.pens.find((p) => p.colour === s.colour);
        if (inPen(home, s.x, s.z, 0.55)) { s.penned = true; s.vx *= 0.3; s.vz *= 0.3; events.push('penned'); }
      }
    }
    if (g.sheep.every((s) => s.penned)) { g.over_ = true; events.push('done'); }
    return events;
  }
  function herdResult(g) {
    const par = g.sheep.length * 9;
    return { time: g.time, barks: g.barks, total: g.sheep.length, stars: stars(g.time <= par * 1.8, g.time <= par) };
  }

  // ---------------------------------------------------------------- 7. tree climb
  const TREE = { goal: 150, lives: 3, turn: 4, speed: 5, faster: 0.028, gap: [5.6, 7.6], first: 14, grip: 0.18, stun: 0.8, drop: 2 };
  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  function makeTree(seed) {
    const r = rngFrom(seed), branches = [];
    let a = 0;
    for (let h = TREE.first; h < TREE.goal - 5; h += TREE.gap[0] + r() * (TREE.gap[1] - TREE.gap[0])) {
      // each branch is near the last one, so it is usually in the way and there is always time to dodge it
      a += (r() - 0.5) * 2.2;
      const half = 0.45 + r() * 0.5;
      branches.push({ h, a, half, hit: false });
      if (h > 60 && r() < 0.3) branches.push({ h, a: a + Math.PI, half: 0.45, hit: false });
    }
    return { h: 0, a: Math.PI, lives: TREE.lives, stun: 0, time: 0, branches, over_: false, won: false };
  }
  const blocked = (b, a) => Math.abs(angDiff(a, b.a)) < b.half + TREE.grip;
  function treeStep(g, dt, turn) {
    if (g.over_) return [];
    g.time += dt;
    const events = [];
    g.a += clamp(turn || 0, -1, 1) * TREE.turn * dt;
    if (g.stun > 0) { g.stun = Math.max(0, g.stun - dt); return events; }
    const before = g.h;
    g.h += (TREE.speed + before * TREE.faster) * dt;
    for (const b of g.branches) {
      if (b.hit || b.h <= before || b.h > g.h) continue;
      if (!blocked(b, g.a)) continue;
      b.hit = true; g.lives--; g.stun = TREE.stun; g.h = Math.max(0, b.h - TREE.drop); events.push('hit');
      for (const q of g.branches) if (q.h === b.h) q.hit = true;
      if (!g.lives) { g.over_ = true; events.push('fell'); }
      return events;
    }
    if (g.h >= TREE.goal) { g.h = TREE.goal; g.over_ = true; g.won = true; events.push('top'); }
    return events;
  }
  const treeResult = (g) => ({ time: g.time, height: Math.floor(g.h), lives: g.lives, won: g.won, stars: !g.won ? 0 : stars(g.lives >= 2, g.lives === TREE.lives) });

  const api = {
    clamp, rngFrom, angDiff, money, count, PRODUCTS, product,
    TILL, FACE, qAxis, qMul, qRot, qNorm, makeTill, tillStep, barcode, barcodeVisible, canScan, tillPickUp, tillScan, tillQty, tillBasket, tillTotal, tillResult,
    MARKET, SHELVES, nearShelf, nearTill, makeShop, shopAdd, shopRemove, shopCheck, shopResult, makeReturns, returnsLeft, returnOne, returnsCheck, returnsResult,
    FISH, rockAt, makeFish, fishStep, fishResult,
    MOLE, cellKey, makeMole, moleStep, moleDig, moleResult,
    HERD, HERD_LEVELS, herdLayout, inPen, hitsFence, makeHerd, herdBark, herdStep, herdResult,
    TREE, makeTree, blocked, treeStep, treeResult
  };
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') module.exports = api;
  else root.MiniModel = api;
})(typeof window === 'undefined' ? globalThis : window);
