'use strict';

/* RingGame - the universal timing ring (in the style of the Shadow Hearts judgment ring), used by the fishing fight and by the
 * fish editor's practice mode.  Pure logic + an SVG renderer, no game state.
 *
 *   A needle turns clockwise round a circle.  Shaded ZONES lie on the track; press the button while the needle is inside one.
 *   Each zone is split along the angle in 3: early | PERFECT | late.  A zone is also split from the centre outwards into
 *   `inner` BANDS (power levels): the left stick's tilt amount picks the band, the zone shows which band it wants.
 *   The track is not one circle cut up many times: zones have a minimum size (default 20 degrees) and are laid one after the
 *   other along an unrolled track (the needle's total angle just keeps counting up, e.g. 0 .. 1000 degrees = nearly 3 circles).
 *   The upcoming zones ahead of the needle are generated as it goes round.
 *
 *   Difficulty = { minOuter,maxOuter  minInner,maxInner  minSpeed,maxSpeed  change }
 *     outer  how many zones per ~1000 degrees of track (more = denser)     inner  power bands per zone (1..5)
 *     speed  needle degrees / second                                          change how far (0..1) the three numbers move from min
 *            towards max for every full needle rotation
 *   Result of a press: { grade: 'perfect'|'early'|'late'|'miss', band, wantBand, power, damage }
 *     damage factor = timing (perfect 1, early / late 0.5, miss 0) x power match (right band 1, one off 0.6, more 0.3) */
/*   Interaction level (per fish, params.interaction): 1 = just press fire while the needle is in a zone
 *                                                     2 = ... and tilt the stick far enough to land on the lit power band (stick angle does not matter)
 *                                                     3 = ... and point the stick at the zone's angle on the ring too (angle + tilt = a spot on the ring)
 *   The left stick is mapped neutral..max to 0..stickMax (90): RingGame.stick(x, y) -> { mag 0..1, value 0..90, ang degrees clockwise from up }.
 *   `reverse` (params.reverse) runs the needle the other way round; future zones are then drawn in the other direction (not used by the game yet).
 *   Only ~270 degrees of future zones exist at a time, so they never wrap round and overlap the needle. */
window.RingGame = (() => {
  const DEF = { minSize: 20, maxSize: 36, minGap: 14, maxGap: 100, ahead: 270, stickMax: 90, stickDead: 0.12, stickSat: 0.95, angTol: 12, trackPer: 1080, timing: { perfect: 1, early: 0.5, late: 0.5, miss: 0 }, powerOff: [1, 0.6, 0.3] };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const norm = (p, cfg) => {
    p = Object.assign({ minOuter: 2, maxOuter: 4, minInner: 1, maxInner: 1, minSpeed: 140, maxSpeed: 200, minWidth: 40, maxWidth: 28, change: 0.15, interaction: 2, reverse: false, regain: 0.6 }, p || {});
    const o = {}; cfg = cfg || DEF;
    o.minOuter = clamp(Math.round(+p.minOuter || 1), 1, 40); o.maxOuter = clamp(Math.round(+p.maxOuter || o.minOuter), o.minOuter, 40);
    o.minInner = clamp(Math.round(+p.minInner || 1), 1, 5); o.maxInner = clamp(Math.round(+p.maxInner || o.minInner), o.minInner, 5);
    o.minSpeed = clamp(+p.minSpeed || 100, 30, 720); o.maxSpeed = clamp(+p.maxSpeed || o.minSpeed, o.minSpeed, 720);
    o.minWidth = clamp(+p.minWidth || 40, cfg && cfg.minSize || 20, 180); o.maxWidth = clamp(+p.maxWidth || o.minWidth, cfg && cfg.minSize || 20, 180);   // zone width in degrees at the start / at full difficulty (may shrink)
    o.interaction = clamp(Math.round(+p.interaction || 2), 1, 3); o.reverse = !!p.reverse; o.regain = clamp(isNaN(+p.regain) ? 0.6 : +p.regain, 0, 3);
    o.change = clamp(+p.change || 0, 0, 1);
    return o;
  };
  function rngOf(seed) { let a = (seed >>> 0) || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function create(params, opt) {
    const cfg = Object.assign({}, DEF, (opt && opt.cfg) || {});
    const s = { p: norm(params, cfg), cfg, dir: params && params.reverse ? -1 : 1, rnd: (opt && opt.rng) || rngOf((opt && opt.seed) || (Math.random() * 1e9)), theta: -30, zones: [], nextStart: 40, flash: [], stats: { perfect: 0, early: 0, late: 0, miss: 0, presses: 0 }, last: null, lastPress: -9 };
    fill(s);
    return s;
  }
  // how far the difficulty has moved from min to max: rotations completed x change
  const level = (s) => clamp(Math.max(0, Math.floor(s.theta / 360)) * s.p.change, 0, 1);
  const widthNow = (s) => lerp(s.p.minWidth, s.p.maxWidth, level(s));
  const outerNow = (s) => Math.round(lerp(s.p.minOuter, s.p.maxOuter, level(s)));
  const innerNow = (s) => Math.round(lerp(s.p.minInner, s.p.maxInner, level(s)));
  const speedNow = (s) => lerp(s.p.minSpeed, s.p.maxSpeed, level(s));

  // generate zones only as far ahead as cfg.ahead (270 degrees) so the future never wraps round to meet the needle
  function fill(s) {
    let guard = 0;
    while (guard++ < 40) {
      const c = s.cfg, outer = outerNow(s), inner = s.p.interaction >= 2 ? innerNow(s) : 1;
      // width: the fish's zone width (narrower = harder) +-10%, never under the minimum size.  Gap to the next zone: never more than maxGap (100 deg);
      // a higher "outer" value only shortens it a little - difficulty is mostly needle speed, power bands and zone width
      if (s.pendW == null) s.pendW = Math.max(c.minSize, lerp(s.p.minWidth, s.p.maxWidth, level(s)) * (0.9 + s.rnd() * 0.2));
      const w = s.pendW;
      if (s.nextStart + w > s.theta + c.ahead) break;
      s.pendW = null;
      const gapHi = lerp(c.maxGap, 55, clamp((outer - 1) / 20, 0, 1));
      const gap = clamp(lerp(c.minGap + 6, gapHi, s.rnd()), c.minGap, c.maxGap);
      const a0 = s.nextStart, a1 = a0 + w;
      s.zones.push({ a0, a1, w, bands: inner, want: inner > 1 ? Math.floor(s.rnd() * inner) : 0, res: null });
      s.nextStart = a1 + gap;
    }
    // forget zones far behind the needle
    while (s.zones.length && s.zones[0].a1 < s.theta - 120) s.zones.shift();
  }
  const zoneAt = (s, th) => s.zones.find(z => th >= z.a0 && th <= z.a1) || null;
  const bandOf = (mag, bands) => (bands <= 1 ? 0 : clamp(Math.floor(clamp(mag, 0, 0.999) * bands), 0, bands - 1));

  // advance the needle; returns events [{ type: 'passed', zone }] for zones the needle left without a press
  function update(s, dt) {
    const ev = [];
    s.theta += speedNow(s) * dt;
    for (const z of s.zones) if (!z.res && s.theta > z.a1) { z.res = 'miss'; s.stats.miss++; s.last = { grade: 'miss', passed: true }; z.t = performance.now ? performance.now() : 0; ev.push({ type: 'passed', zone: z }); }
    fill(s);
    return ev;
  }
  // raw stick (x right, y down, -1..1) -> { mag 0..1 (dead zone and saturation removed), value 0..stickMax, ang degrees clockwise from up | null when still }
  function stick(x, y, cfg) {
    cfg = cfg || DEF; const m = Math.hypot(x || 0, y || 0);
    const n = clamp((m - cfg.stickDead) / (cfg.stickSat - cfg.stickDead), 0, 1);
    return { mag: n, value: n * cfg.stickMax, ang: n > 0 ? (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 : null };
  }
  const angDist = (a, b) => { let d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };
  // the button was pressed with the stick tilted by `mag` (0..1) pointing `ang` degrees (level 3 only; null when the stick is still)
  function press(s, mag, ang) {
    s.stats.presses++;
    const z = zoneAt(s, s.theta), lv = s.p.interaction;
    if (!z || z.res) { s.stats.miss++; s.last = { grade: 'miss', stray: true, damage: 0 }; return s.last; }
    const third = z.w / 3, off = s.theta - z.a0;
    let grade = off < third ? 'early' : (off < third * 2 ? 'perfect' : 'late');
    const band = lv >= 2 ? bandOf(mag, z.bands) : 0, diff = lv >= 2 ? Math.min(2, Math.abs(band - z.want)) : 0;
    // level 3: the stick must also point at the zone (its place on the ring) - wrong place = the section is lost
    if (lv >= 3) {
      const centre = ((s.dir * (z.a0 + z.a1) / 2) % 360 + 360) % 360;
      if (ang == null || angDist(ang, centre) > z.w / 2 + s.cfg.angTol) {
        z.res = 'miss'; z.band = band; s.stats.miss++;
        s.last = { grade: 'miss', wrongAngle: true, missedZone: true, band, wantBand: z.want, damage: 0 }; return s.last;
      }
    }
    const damage = s.cfg.timing[grade] * s.cfg.powerOff[diff];
    z.res = grade; z.band = band; s.stats[grade]++;
    s.last = { grade, band, wantBand: z.want, power: diff === 0 ? 'right' : (diff === 1 ? 'near' : 'off'), damage };
    return s.last;
  }

  // ------------------------------------------------------------------ drawing (SVG string)
  const polar = (cx, cy, r, deg) => { const a = deg * Math.PI / 180; return [cx + Math.sin(a) * r, cy - Math.cos(a) * r]; };
  function sector(cx, cy, r0, r1, d0, d1) {
    const [x0, y0] = polar(cx, cy, r1, d0), [x1, y1] = polar(cx, cy, r1, d1), [x2, y2] = polar(cx, cy, r0, d1), [x3, y3] = polar(cx, cy, r0, d0);
    const large = (d1 - d0) > 180 ? 1 : 0;
    return 'M' + x0.toFixed(1) + ' ' + y0.toFixed(1) + 'A' + r1 + ' ' + r1 + ' 0 ' + large + ' 1 ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + 'L' + x2.toFixed(1) + ' ' + y2.toFixed(1) + 'A' + r0 + ' ' + r0 + ' 0 ' + large + ' 0 ' + x3.toFixed(1) + ' ' + y3.toFixed(1) + 'Z';
  }
  const COL = { early: '#f59e0b', perfect: '#22c55e', late: '#f59e0b', miss: '#ef4444' };
  // size = pixel size; aim = { mag, ang } stick state (a number = just mag).  Bands run from the centre (still stick) to the rim (full tilt).
  function svg(s, size, aim) {
    size = size || 170; const k = size / 170, cx = 85, cy = 85, R = 76, dir = s.dir || 1, lv = s.p.interaction;
    if (typeof aim === 'number') aim = { mag: aim, ang: null }; aim = aim || null;
    let o = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 170 170" style="display:block;margin:0 auto;background:rgba(2,6,23,.6);border-radius:50%">';
    o += '<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="none" stroke="#334155" stroke-width="2"/>';
    const th = s.theta, win0 = th - 25, win1 = th + s.cfg.ahead + 40;
    for (const z of s.zones) {
      if (z.a1 < win0 || z.a0 > win1) continue;
      const bands = z.bands, bw = R / bands, dim = z.res ? 0.35 : 1;
      const parts = [['early', z.a0, z.a0 + z.w / 3], ['perfect', z.a0 + z.w / 3, z.a0 + z.w * 2 / 3], ['late', z.a0 + z.w * 2 / 3, z.a1]];
      for (let b = 0; b < bands; b++) {
        const r0 = Math.max(5, b * bw), r1 = (b + 1) * bw - (bands > 1 ? 1 : 0), target = b === z.want;
        for (const [g, d0, d1] of parts) {
          const base = z.res === 'miss' ? '#7f1d1d' : COL[g];
          const v0 = dir > 0 ? d0 : -d1, v1 = dir > 0 ? d1 : -d0;
          o += '<path d="' + sector(cx, cy, r0, r1, v0, v1) + '" fill="' + base + '" fill-opacity="' + (dim * (bands === 1 || target ? (g === 'perfect' ? 0.95 : 0.6) : 0.16)) + '"' + (bands > 1 && target && !z.res ? ' stroke="#fff" stroke-width="1"' : '') + '/>';
        }
      }
    }
    const na = dir * th, [nx, ny] = polar(cx, cy, R + 3, na), [bx, by] = polar(cx, cy, 4, na);
    o += '<line x1="' + bx.toFixed(1) + '" y1="' + by.toFixed(1) + '" x2="' + nx.toFixed(1) + '" y2="' + ny.toFixed(1) + '" stroke="#f8fafc" stroke-width="3" stroke-linecap="round"/>';
    if (aim && lv >= 2) {
      // the stick: centre when still, rim when fully tilted, at the angle it points (level 2: only the length matters, so it rides the needle)
      const a = lv >= 3 && aim.ang != null ? aim.ang : na, rr = (aim.mag || 0) * R, [mx, my] = polar(cx, cy, rr, a);
      if (lv >= 3 && aim.ang != null) o += '<line x1="' + cx + '" y1="' + cy + '" x2="' + mx.toFixed(1) + '" y2="' + my.toFixed(1) + '" stroke="#38bdf8" stroke-opacity=".5" stroke-width="1.5"/>';
      o += '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="4.5" fill="#38bdf8" stroke="#fff" stroke-width="1.5"/>';
    }
    o += '<circle cx="' + cx + '" cy="' + cy + '" r="3" fill="#f8fafc"/></svg>';
    return o;
  }

  return { DEF, stick, angDist, norm, create, update, press, svg, zoneAt, bandOf, level, outerNow, innerNow, speedNow, widthNow, rngOf };
})();
