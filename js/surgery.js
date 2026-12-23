/* Surgery - an operating-table mini game on an injured animal.
 *   Stages (in this order, a difficulty uses some or all of them):
 *   scan -> shave -> gel -> scalpel -> inject -> extract -> syringe -> suture -> bandage
 *   Pad: left stick moves the tool, Square (SQ) starts / stops a tool, R2 is "hold to work", X places / stitches, Circle puts the tool down, Start quits.
 *   Keyboard: WASD / arrows, Space = SQ, Shift or R = R2, Enter or X = X, C = Circle, Esc = quit.
 * Wound sites are rectangles (the site area) around a few circles; a circle can hide a foreign object, poison, or both.
 * Difficulty (data/surgery.json): which stages, helpers that show you where to work, number of sites / circles, poison amount, how deep objects are
 * embedded, hair, and timers (ideal time = good score, a bit more = poor, much more = the patient is lost).
 * Pure game rules (class SurgeryGame) are separate from the drawing, so tools/test-surgery.js can play a whole operation in Node.
 * Data: data/surgery.json (+ js/surgery_fallback.js for file://; changes made in the menu are kept in browser storage via InventoryEngine).
 */
(function () {
  'use strict';
  const W = 1000, H = 640, CELL = 8, GW = W / CELL, GH = H / CELL;
  const BODY = { cx: 500, cy: 335, rx: 390, ry: 250 };
  const STAGES = ['scan', 'shave', 'gel', 'scalpel', 'inject', 'extract', 'syringe', 'suture', 'bandage'];
  const STAGE_INFO = {
    scan: ['🔍', 'Scan', 'SQ: scanner on / off. Sweep the fur - wounds show as circles.'],
    shave: ['🪒', 'Shave', 'SQ: razor on / off. Hold R2 and move to shave the site area.'],
    gel: ['🧴', 'Gel', 'SQ: gel on / off. Move the stick to spread it - greener = more gel.'],
    scalpel: ['🔪', 'Scalpel', 'SQ at one side of the site, move across, SQ again to cut. Cut from side to side.'],
    inject: ['💉', 'Inject', 'SQ: put the needle into a circle. Hold R2 to inject, release to stop.'],
    extract: ['🧲', 'Extract', 'Hold R2 on an object and pull the stick the way it is stuck. Slowly!'],
    syringe: ['🩸', 'Syringe', 'SQ: needle into a circle. Hold R2 to suck out the poison.'],
    suture: ['🧵', 'Suture', 'SQ on one side, then X to stitch across, alternating sides, along the wound.'],
    bandage: ['🩹', 'Bandage', 'SQ: take a bandage. Move it over the wound and press X to place it.'],
  };
  const DEFAULT_DIFF = {
    id: 'easy', name: 'Easy', stages: ['shave', 'gel', 'scalpel'], helpers: { sites: true, shave: true, gel: true, cut: true, targets: true },
    sites: [1, 1], circles: [2, 3], objectChance: 0.5, poisonChance: 0.5, poisonAmount: 1, embed: 1, hair: 1,
    timed: false, idealTime: 40, failMult: 3, maxPain: 100, bandage: 1.4, reward: { item: '', amount: 1, xp: 50 },
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function rng(seed) { let a = (seed >>> 0) || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const inBody = (x, y, m) => { const dx = (x - BODY.cx) / (BODY.rx - (m || 0)), dy = (y - BODY.cy) / (BODY.ry - (m || 0)); return dx * dx + dy * dy <= 1; };

  // clip a segment to a rect; returns [t0,t1] along the segment or null
  function clipSeg(x0, y0, x1, y1, r) {
    let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0;
    for (const [p, q] of [[-dx, x0 - r.x0], [dx, r.x1 - x0], [-dy, y0 - r.y0], [dy, r.y1 - y0]]) {
      if (p === 0) { if (q < 0) return null; } else { const t = q / p; if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; } }
    }
    return [t0, t1];
  }

  class SurgeryGame {
    constructor(patient, diff, seed) {
      this.patient = patient || {}; this.d = Object.assign({}, DEFAULT_DIFF, diff || {});
      this.d.helpers = Object.assign({}, DEFAULT_DIFF.helpers, (diff && diff.helpers) || {});
      this.d.stages = (this.d.stages || []).filter(s => STAGES.includes(s)); this.d.stages.sort((a, b) => STAGES.indexOf(a) - STAGES.indexOf(b));
      if (!this.d.stages.length) this.d.stages = ['shave'];
      this.rand = rng(seed || 1234);
      this.hairOn = !!((patient && patient.hair) ? patient.hair.enabled !== false : true) && (this.d.hair || 0) > 0;
      this.density = clamp(((patient && patient.hair && patient.hair.density) || 1) * (this.d.hair === undefined ? 1 : this.d.hair), 0, 3);
      this.makeCase(); this.initState();
    }
    // ---- generation
    makeCase() {
      const R = this.rand, d = this.d, ri = (a, b) => Math.floor(a + R() * (Math.max(a, b) - a + 1));
      this.sites = []; const nSites = ri(d.sites[0], d.sites[1]); let guard = 0;
      while (this.sites.length < nSites && guard++ < 400) {
        const cx = BODY.cx + (R() * 2 - 1) * (BODY.rx - 150), cy = BODY.cy + (R() * 2 - 1) * (BODY.ry - 130);
        if (!inBody(cx, cy, 90) || this.sites.some(s => Math.hypot(s.cx - cx, s.cy - cy) < 230)) continue;
        const n = ri(d.circles[0], d.circles[1]), circles = []; let g2 = 0;
        while (circles.length < n && g2++ < 80) {
          const a = R() * 6.283, rr = 20 + R() * 26, dist = circles.length ? 55 + R() * 55 : 0, x = cx + Math.cos(a) * dist, y = cy + Math.sin(a) * dist * 0.75;
          if (!inBody(x, y, 40) || circles.some(c => Math.hypot(c.x - x, c.y - y) < c.r + rr + 12)) continue;
          let obj = R() < d.objectChance, poison = R() < d.poisonChance; if (!obj && !poison) { if (R() < 0.5) obj = true; else poison = true; }
          circles.push({ x, y, r: rr, hasObject: obj, objAng: Math.floor(R() * 8) * Math.PI / 4, embed: Math.max(0.2, d.embed) * (0.85 + R() * 0.3), poison: poison ? Math.max(0.1, d.poisonAmount) * (0.85 + R() * 0.3) : 0, found: false, dosed: 0, pulled: 0, sucked: 0, woundMark: false });
        }
        if (!circles.length) continue;
        const x0 = Math.min(...circles.map(c => c.x - c.r)) - 16, x1 = Math.max(...circles.map(c => c.x + c.r)) + 16, y0 = Math.min(...circles.map(c => c.y - c.r)) - 16, y1 = Math.max(...circles.map(c => c.y + c.r)) + 16;
        const rect = { x0, y0, x1, y1 }, cells = [];
        for (let gy = Math.floor(y0 / CELL); gy < Math.ceil(y1 / CELL); gy++) for (let gx = Math.floor(x0 / CELL); gx < Math.ceil(x1 / CELL); gx++) cells.push(gy * GW + gx);
        this.sites.push({ cx, cy, circles, rect, cells, cutDone: 0, stitchCov: new Uint8Array(cells.length), bandCov: new Uint8Array(cells.length), cutAxis: (x1 - x0) >= (y1 - y0) ? 'x' : 'y', stitches: [], lastSide: 0, lastPt: null });
      }
      this.circles = this.sites.flatMap(s => s.circles); for (const s of this.sites) for (const c of s.circles) c.site = s;
    }
    initState() {
      this.hair = new Uint8Array(GW * GH); this.gel = new Float32Array(GW * GH);
      for (let i = 0; i < GW * GH; i++) { const x = (i % GW) * CELL + CELL / 2, y = Math.floor(i / GW) * CELL + CELL / 2; if (this.hairOn && inBody(x, y)) this.hair[i] = 1; }
      this.cur = { x: BODY.cx, y: BODY.cy }; this.t = 0; this.si = 0; this.pain = 0; this.health = 100; this.bleed = 0; this.status = 'run';   // run | done | failed
      this.results = []; this.cuts = []; this.bandages = []; this.msg = ''; this.msgT = 0; this.events = [];
      this.enterStage();
      if (this.d.helpers.sites) for (const c of this.circles) c.found = true;
    }
    get stage() { return this.d.stages[this.si]; }
    say(m, t) { this.msg = m; this.msgT = t || 2.2; }
    enterStage() {
      this.st = { active: false, started: false, elapsed: 0, pct: 0, ended: false, wait: 0, needle: null, grip: null, start: null, lastCur: { x: this.cur.x, y: this.cur.y } };
      this.autoDone = false; this.pct = this.measure();
      if (this.pct >= 100) { this.st.ended = true; this.st.wait = 0.9; this.autoDone = true; }
    }
    // ---- progress of the current stage (0..100)
    frac(cells, test) { let n = 0; for (const i of cells) if (test(i)) n++; return cells.length ? n / cells.length : 1; }
    measure() {
      const sites = this.sites, tol = 0.97; let v = 1;
      switch (this.stage) {
        case 'scan': v = this.circles.length ? this.circles.filter(c => c.found).length / this.circles.length : 1; break;
        case 'shave': v = !this.hairOn ? 1 : sites.reduce((a, s) => a + Math.min(1, this.frac(s.cells, i => !this.hair[i]) / tol), 0) / Math.max(1, sites.length); break;
        case 'gel': v = sites.reduce((a, s) => a + Math.min(1, this.frac(s.cells, i => this.gel[i] >= 0.5) / tol), 0) / Math.max(1, sites.length); break;
        case 'scalpel': v = sites.reduce((a, s) => a + s.cutDone, 0) / Math.max(1, sites.length); break;
        case 'inject': v = this.circles.reduce((a, c) => a + Math.min(1, c.dosed / this.need(c)), 0) / Math.max(1, this.circles.length); break;
        case 'extract': { const o = this.circles.filter(c => c.hasObject); v = o.length ? o.reduce((a, c) => a + Math.min(1, c.pulled / c.embed), 0) / o.length : 1; break; }
        case 'syringe': { const o = this.circles.filter(c => c.poison > 0); v = o.length ? o.reduce((a, c) => a + Math.min(1, c.sucked / c.poison), 0) / o.length : 1; break; }
        case 'suture': v = sites.reduce((a, s) => a + Math.min(1, this.frac(s.cells.map((_, k) => k), k => s.stitchCov[k]) / 0.8), 0) / Math.max(1, sites.length); break;
        case 'bandage': v = sites.reduce((a, s) => a + Math.min(1, this.frac(s.cells.map((_, k) => k), k => s.bandCov[k]) / tol), 0) / Math.max(1, sites.length); break;
      }
      return v >= 0.995 ? 100 : Math.floor(v * 100);
    }
    // a foreign object can be seen once the site is cut open (or at once when there is no scalpel stage)
    objVisible(c) { return c.found && c.hasObject && (!this.d.stages.includes('scalpel') || c.site.cutDone >= 1); }
    need(c) { return 0.8; }   // anaesthetic each circle takes
    // ---- the clock of a stage: starts with the first action, rated against the ideal time
    idealOf() { return (this.d.idealTime || 40) * ({ scan: 0.6, shave: 1, gel: 1, scalpel: 0.6, inject: 0.8, extract: 1.4, syringe: 1.1, suture: 1.4, bandage: 0.8 }[this.stage] || 1); }
    hurt(pain, bleed, why) { this.pain += pain; this.bleed = Math.min(8, this.bleed + (bleed || 0)); if (why) this.say(why, 1.6); this.events.push('pain'); }

    // ---- one frame. inp: { mx, my (-1..1), sq, x, circle (edge pressed), r2 (0..1 held) }
    step(dt, inp) {
      if (this.status !== 'run') return;
      this.t += dt; if (this.msgT > 0) this.msgT -= dt;
      const st = this.st;
      this.health -= this.bleed * dt; this.bleed = Math.max(0, this.bleed - 0.25 * dt);
      if (this.pain >= this.d.maxPain) return this.fail('The animal could not take any more pain');
      if (this.health <= 0) return this.fail('The patient lost too much blood');
      if (st.ended) { st.wait -= dt; if (st.wait <= 0) this.nextStage(); return; }
      if (st.started) {
        st.elapsed += dt;
        if (this.d.timed && st.elapsed > this.idealOf() * this.d.failMult) return this.fail('The ' + STAGE_INFO[this.stage][1].toLowerCase() + ' took far too long');
      }
      const sg = this.stage, locked = st.needle || st.grip, sp = (sg === 'gel' ? 190 : sg === 'scalpel' || sg === 'suture' ? 230 : 280) * dt;
      const mx = inp.mx || 0, my = inp.my || 0;
      if (!locked) { this.cur.x = clamp(this.cur.x + mx * sp, 20, W - 20); this.cur.y = clamp(this.cur.y + my * sp, 20, H - 20); }
      const moved = Math.hypot(this.cur.x - st.lastCur.x, this.cur.y - st.lastCur.y); st.lastCur = { x: this.cur.x, y: this.cur.y };
      if (inp.circle) { st.active = false; st.needle = null; st.grip = null; st.start = null; }
      const F = this['do_' + sg]; if (F) F.call(this, dt, inp, moved);
      st.pct = this.pct = this.measure();
      if (this.pct >= 100 && !st.ended) { st.ended = true; st.wait = 1.1; this.settle(); }
    }
    begin() { this.st.started = true; }
    do_scan(dt, inp) {
      if (inp.sq) { this.st.active = !this.st.active; this.begin(); }
      if (!this.st.active) return;
      for (const c of this.circles) if (!c.found && Math.hypot(c.x - this.cur.x, c.y - this.cur.y) < 52) { c.found = true; this.say('Found something!', 1.2); this.events.push('found'); }
    }
    stamp(grid, x, y, r, fn) { for (let gy = Math.max(0, Math.floor((y - r) / CELL)); gy <= Math.min(GH - 1, Math.floor((y + r) / CELL)); gy++) for (let gx = Math.max(0, Math.floor((x - r) / CELL)); gx <= Math.min(GW - 1, Math.floor((x + r) / CELL)); gx++) { const dx = gx * CELL + CELL / 2 - x, dy = gy * CELL + CELL / 2 - y; if (dx * dx + dy * dy <= r * r) fn(gy * GW + gx); } }
    do_shave(dt, inp) {
      if (inp.sq) { this.st.active = !this.st.active; this.begin(); }
      if (this.st.active && (inp.r2 || 0) > 0.3) this.stamp(this.hair, this.cur.x, this.cur.y, 26, i => { this.hair[i] = 0; });
    }
    do_gel(dt, inp, moved) {
      if (inp.sq) { this.st.active = !this.st.active; this.begin(); }
      if (this.st.active && moved > 0.5) this.stamp(this.gel, this.cur.x, this.cur.y, 26, i => { this.gel[i] = Math.min(1.2, this.gel[i] + 0.45 * dt * 4); });
    }
    siteAtCur() { return this.sites.find(s => this.cur.x >= s.rect.x0 && this.cur.x <= s.rect.x1 && this.cur.y >= s.rect.y0 && this.cur.y <= s.rect.y1) || null; }
    do_scalpel(dt, inp) {
      const st = this.st;
      if (!inp.sq) return;
      if (!st.start) { st.start = { x: this.cur.x, y: this.cur.y }; st.active = true; this.begin(); this.say('Now move across the site and press SQ to cut', 1.6); return; }
      const a = st.start, b = { x: this.cur.x, y: this.cur.y }; st.start = null; st.active = false;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 20) { this.hurt(2, 0, 'Too short'); return; }
      this.cuts.push({ a, b }); let any = false;
      for (const s of this.sites) {
        const c = clipSeg(a.x, a.y, b.x, b.y, s.rect); if (!c) continue;
        const len = (c[1] - c[0]) * Math.hypot(b.x - a.x, b.y - a.y), full = s.cutAxis === 'x' ? s.rect.x1 - s.rect.x0 : s.rect.y1 - s.rect.y0;
        const along = Math.abs(s.cutAxis === 'x' ? b.x - a.x : b.y - a.y) / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));   // straight along the long side
        const cov = Math.min(1, len / full * (along > 0.8 ? 1 : along * 0.8));
        if (cov > 0.2) any = true; if (cov > s.cutDone) s.cutDone = cov >= 0.94 ? 1 : cov;
        if (cov >= 0.94) { for (const ci of s.circles) { if (ci.hasObject) ci.found = true; } this.say('Cut open - foreign objects revealed', 1.6); }
      }
      if (!any) this.hurt(4, 0.4, 'You cut the healthy skin!'); else this.events.push('cut');
    }
    circleAt(pred) { let best = null, bd = 1e9; for (const c of this.circles) { const d = Math.hypot(c.x - this.cur.x, c.y - this.cur.y); if (d <= c.r && d < bd && pred(c)) { bd = d; best = c; } } return best; }
    needleStage(dt, inp, test, work) {
      const st = this.st;
      if (inp.sq) {
        this.begin();
        if (st.needle) { st.needle = null; st.active = false; }
        else { const c = this.circleAt(test); if (c) { st.needle = { x: this.cur.x, y: this.cur.y, c }; st.active = true; this.events.push('needle'); } else this.hurt(5, 0.6, 'No target there - needle pulled out'); }
      }
      if (st.needle && (inp.r2 || 0) > 0.05) { work(st.needle.c, dt * inp.r2); if (test(st.needle.c) === false) { st.needle = null; st.active = false; this.say('Done here', 1); } }
      if (st.needle && !test(st.needle.c)) { st.needle = null; st.active = false; }
    }
    do_inject(dt, inp) { this.needleStage(dt, inp, c => c.found && c.dosed < this.need(c) - 1e-6, (c, d) => { c.dosed = Math.min(this.need(c), c.dosed + 0.35 * d); }); }
    do_syringe(dt, inp) { this.needleStage(dt, inp, c => c.found && c.poison > 0 && c.sucked < c.poison - 1e-6, (c, d) => { c.sucked = Math.min(c.poison, c.sucked + 0.35 * d); }); }
    // pull: hold R2 over an object and move the stick the way it is stuck. Slow and straight is safe; fast hurts and bleeds; the wrong way hurts and bleeds.
    do_extract(dt, inp) {
      const st = this.st, v = Math.hypot(inp.mx || 0, inp.my || 0);
      if (!(inp.r2 > 0.3)) { st.grip = null; return; }
      if (!st.grip) { const c = this.circleAt(c0 => this.objVisible(c0) && c0.pulled < c0.embed); if (!c) return; st.grip = { c }; this.begin(); }
      const c = st.grip.c; if (c.pulled >= c.embed) { st.grip = null; return; }
      if (v < 0.08) return;   // not moving: nothing happens
      const dot = ((inp.mx || 0) * Math.cos(c.objAng) + (inp.my || 0) * Math.sin(c.objAng)) / v;
      if (dot > 0.85) {
        const safe = 0.6; c.pulled = Math.min(c.embed, c.pulled + dt * Math.min(v, safe) * 0.6);
        if (v > safe) { this.hurt(dt * 14 * (v - safe) / (1 - safe), 0, null); this.bleed = Math.min(8, this.bleed + dt * 1.5); this.say('Too fast!', 0.6); }
        if (c.pulled >= c.embed) { c.hasObject = false; c.woundMark = true; st.grip = null; this.say('Object out', 1.2); this.events.push('out'); }
      } else if (dot < 0.4) { this.hurt(dt * 10, 0, null); this.bleed = Math.min(8, this.bleed + dt * 1.2); this.say('Wrong direction!', 0.6); }
    }
    do_suture(dt, inp) {
      const st = this.st;
      if (inp.sq) { const s = this.siteAtCur(); if (s) { st.start = { x: this.cur.x, y: this.cur.y, s }; st.active = true; this.begin(); s.lastPt = { x: this.cur.x, y: this.cur.y }; s.lastSide = this.sideOf(s, this.cur.x, this.cur.y); this.say('Threaded - X to stitch across', 1.2); } else this.hurt(1, 0, 'Start inside the wound area'); }
      if (!inp.x || !st.start) return;
      const s = st.start.s, side = this.sideOf(s, this.cur.x, this.cur.y);
      if (side === s.lastSide) { this.hurt(2, 0, 'Cross the wound - alternate sides'); return; }
      const a = s.lastPt, b = { x: this.cur.x, y: this.cur.y }; s.stitches.push({ a, b }); s.lastPt = b; s.lastSide = side; this.events.push('stitch');
      const len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(len / 4));
      for (let k = 0; k <= n; k++) { const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n; this.stamp(null, x, y, 9, i => { const idx = this.cellIndexIn(s, i); if (idx >= 0) s.stitchCov[idx] = 1; }); }
    }
    sideOf(s, x, y) { return (s.cutAxis === 'x' ? y - (s.rect.y0 + s.rect.y1) / 2 : x - (s.rect.x0 + s.rect.x1) / 2) >= 0 ? 1 : -1; }
    cellIndexIn(s, cell) { if (!s._ix) { s._ix = new Map(s.cells.map((c, k) => [c, k])); } const k = s._ix.get(cell); return k === undefined ? -1 : k; }
    do_bandage(dt, inp) {
      const st = this.st, bw = 150 * this.d.bandage, bh = 95 * this.d.bandage;
      if (inp.sq) { st.active = !st.active; this.begin(); }
      if (!st.active || !inp.x) return;
      const r = { x0: this.cur.x - bw / 2, y0: this.cur.y - bh / 2, x1: this.cur.x + bw / 2, y1: this.cur.y + bh / 2 }; this.bandages.push(r); this.events.push('band');
      for (const s of this.sites) s.cells.forEach((c, k) => { const x = (c % GW) * CELL + CELL / 2, y = Math.floor(c / GW) * CELL + CELL / 2; if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) s.bandCov[k] = 1; });
    }
    // 100% is shown from 99.5%: finish off the last crumbs so the picture agrees (object out, circle emptied)
    settle() {
      for (const c of this.circles) {
        if (this.stage === 'extract' && c.hasObject && c.pulled >= c.embed * 0.99) { c.pulled = c.embed; c.hasObject = false; c.woundMark = true; }
        if (this.stage === 'syringe' && c.poison > 0) c.sucked = Math.max(c.sucked, c.poison * (c.sucked >= c.poison * 0.99 ? 1 : 0));
        if (this.stage === 'inject' && c.dosed >= this.need(c) * 0.99) c.dosed = this.need(c);
      }
      this.st.needle = null; this.st.grip = null; this.st.active = false;
    }
    // ---- stage end / scoring
    rate() {
      if (!this.d.timed) return { name: 'done', score: 100 };
      const e = this.st.elapsed, i = this.idealOf();
      return e <= i ? { name: 'good', score: 100 } : e <= i * (1 + (this.d.failMult - 1) * 0.4) ? { name: 'ok', score: 70 } : { name: 'poor', score: 40 };
    }
    nextStage() {
      const r = this.rate(); this.results.push({ stage: this.stage, time: this.st.elapsed, rating: r.name, score: this.autoDone ? 100 : r.score });
      if (this.si + 1 >= this.d.stages.length) { this.status = 'done'; this.final = this.summary(); return; }
      this.si++; this.enterStage();
    }
    summary() {
      const avg = this.results.reduce((a, r) => a + r.score, 0) / Math.max(1, this.results.length), pen = Math.min(60, this.pain * 0.5) + (100 - this.health) * 0.3;
      const score = Math.max(0, Math.round(avg - pen)), stars = score >= 85 ? 3 : score >= 60 ? 2 : 1;
      return { score, stars, pain: Math.round(this.pain), health: Math.round(this.health), time: this.t };
    }
    fail(why) { this.status = 'failed'; this.final = { why, score: 0, stars: 0 }; this.say(why, 5); }
  }

  const pure = { SurgeryGame, STAGES, DEFAULT_DIFF, GW, GH, CELL, W, H, BODY, clipSeg, rng };
  if (typeof window === 'undefined') { module.exports = pure; return; }
  window.SurgeryCore = pure;
})();
