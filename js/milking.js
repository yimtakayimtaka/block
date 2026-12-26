/* Milking - the cow milking mini game. Walk up to a cow, the prompt says "Square: milk", Square opens it (GameplayEngine.performPriorityAction).
 * You are under the cow: two teats and an empty bucket below them. Two vertical bars, one per teat (left = L2, right = R2). Inside each bar is
 * the effective area (green) and a thin marker sweeps top -> bottom -> top. The right marker moves opposite to the left one. A bar whose marker
 * is moving DOWN is active. Hold the bar's trigger while its marker is inside the green area and the teat is pulled: milk squirts into the bucket
 * (the longer the pull the more milk). Good timing speeds the markers up, a trigger held outside the area or while the bar is not active slows them.
 * Fill the bucket as quickly as you can. Settings (data/milking.json, also editable before each game): target litres, litres per second of a pull,
 * green area size, start / max speed, cow rest time. The reward is "milk" items (1 per litre). Keys: A / Left = L2, D / Right = R2, X / Enter = start, Esc / C = leave.
 * The rules (class MilkingGame) are separate from the drawing: tools/test-milking.js.
 */
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const DEFAULTS = { target: 5, perPull: 0.6, zoneSize: 0.3, zoneCenter: 0.5, startSpeed: 0.7, maxSpeed: 3.2, minSpeed: 0.45, speedUp: 0.35, speedDown: 1.4, cooldown: 90, litresPerItem: 1 };

  class MilkingGame {
    constructor(opts) {
      this.o = Object.assign({}, DEFAULTS, opts || {}); const o = this.o;
      this.speed = o.startSpeed; this.ph = 0.0001; this.milk = 0; this.t = 0; this.status = 'run'; this.streak = 0; this.hits = 0; this.misses = 0; this.bestSpeed = o.startSpeed;
      this.pull = [false, false]; this.good = [false, false]; this.final = null;
    }
    // marker positions 0 (top) .. 1 (bottom); the left one runs with ph, the right one is its mirror
    posOf(side) { const p = this.ph % 2, a = p < 1 ? p : 2 - p; return side === 0 ? a : 1 - a; }
    activeSide() { return (this.ph % 2) < 1 ? 0 : 1; }       // the bar whose marker is moving down
    inZone(side) { const o = this.o, z = this.posOf(side); return Math.abs(z - o.zoneCenter) <= o.zoneSize / 2; }
    get parTime() { return this.o.target / this.o.perPull * 1.6; }
    get stars() { return !this.final ? 0 : this.final.time <= this.parTime ? 3 : this.final.time <= this.parTime * 1.6 ? 2 : 1; }
    step(dt, held) {   // held: [leftHeld, rightHeld]
      if (this.status !== 'run') return; const o = this.o; this.t += dt; this.ph += this.speed * dt;
      for (let s = 0; s < 2; s++) {
        const h = !!held[s]; this.pull[s] = h; this.good[s] = false; if (!h) continue;
        if (this.activeSide() === s && this.inZone(s)) {
          this.good[s] = true; this.hits += dt; this.milk = Math.min(o.target, this.milk + o.perPull * dt); this.speed = Math.min(o.maxSpeed, this.speed + o.speedUp * dt);
        } else { this.misses += dt; this.speed = Math.max(o.minSpeed, this.speed - o.speedDown * dt); }
      }
      this.bestSpeed = Math.max(this.bestSpeed, this.speed);
      if (this.milk >= o.target - 1e-9) { this.status = 'done'; this.finish(); }
    }
    finish() { this.final = { time: this.t, milk: this.milk, items: Math.floor(this.milk / this.o.litresPerItem + 1e-9), complete: this.milk >= this.o.target - 1e-9 }; this.final.stars = this.final.complete ? this.stars : 0; }
    quit() { if (this.status === 'done') return; this.status = 'done'; this.finish(); }
    get fill() { return this.o.target ? this.milk / this.o.target : 0; }
  }

  const pure = { MilkingGame, DEFAULTS };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // ------------------------------------------------------------------ settings
  let D = { settings: Object.assign({}, DEFAULTS) }, activeFlag = false, S = null;
  const LS = 'bf_milking_v1';
  async function load() {
    let d = null;
    try { const r = await fetch('data/milking.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.MILKING_FALLBACK) d = window.MILKING_FALLBACK;
    S = Object.assign({}, DEFAULTS, d && d.settings || {});
    try { const o = JSON.parse(localStorage.getItem(LS) || 'null'); if (o) Object.assign(S, o); } catch (e) { /* none */ }
    return S;
  }
  const settings = () => S || (S = Object.assign({}, DEFAULTS));
  function saveSettings() { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* ignore */ } }

  // a cow can be milked again after its rest time (real seconds)
  const ready = (cow) => !cow || !cow._milkedAt || (performance.now() - cow._milkedAt) / 1000 >= settings().cooldown;
  const readyIn = (cow) => cow && cow._milkedAt ? Math.max(0, Math.ceil(settings().cooldown - (performance.now() - cow._milkedAt) / 1000)) : 0;

  const ROWS = [
    { k: 'target', l: 'Bucket size (litres)', min: 1, max: 30, step: 1, d: 0 },
    { k: 'perPull', l: 'Milk per second of pulling (litres)', min: 0.1, max: 3, step: 0.1, d: 1 },
    { k: 'zoneSize', l: 'Green area size', min: 0.1, max: 0.8, step: 0.05, d: 2 },
    { k: 'startSpeed', l: 'Start speed', min: 0.3, max: 2, step: 0.1, d: 1 },
    { k: 'maxSpeed', l: 'Top speed', min: 1, max: 6, step: 0.2, d: 1 },
    { k: 'cooldown', l: 'Cow rest time (s)', min: 0, max: 600, step: 10, d: 0 }
  ];

  // start(player, cow, done) - done({items, milk, time, stars, complete}|{quit})
  async function start(p, cow, done) {
    if (activeFlag) return false;
    if (!S) await load();
    if (!ready(cow)) { window.UIEngine?.showPlayerToast?.(p ? p.id : 0, 'The cow needs a rest (' + readyIn(cow) + 's)'); return false; }
    activeFlag = true; if (p) p.uiOpen = true;
    const root = document.createElement('div'); root.id = 'modal-milking';
    root.style.cssText = 'position:fixed;inset:0;z-index:99995;background:#2a3a24;display:flex;align-items:center;justify-content:center;user-select:none';
    const cv = document.createElement('canvas'); cv.width = 1000; cv.height = 640; cv.style.cssText = 'max-width:100vw;max-height:100vh;width:min(100vw,calc(100vh*1.5625))'; root.appendChild(cv); document.body.appendChild(root);
    const ctx = cv.getContext('2d'), VW = 1000, VH = 640;
    let g = null, stage = 'intro', sel = 0, raf = 0, last = performance.now(), closed = false, drops = [], flash = 0;
    // cow.noSetup (party turns): everyone plays the same saved settings, and the button that opened the game must be let go first
    const fixed = !!(cow && cow.noSetup);
    const keys = new Set(), prev = fixed ? { x: true, c: true, q: true } : {}, rep = { t: 0 };
    const onDown = (e) => { keys.add(e.code); if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.code)) e.preventDefault(); e.stopImmediatePropagation(); };
    const onUp = (e) => { keys.delete(e.code); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', onDown, true); window.addEventListener('keyup', onUp, true);
    const edge = (n, on) => { const w = prev[n]; prev[n] = on; return on && !w; };
    function read() {
      let l = keys.has('KeyA') || keys.has('ArrowLeft') || keys.has('KeyQ'), r = keys.has('KeyD') || keys.has('ArrowRight') || keys.has('KeyE');
      let x = keys.has('Enter') || keys.has('KeyX'), c = keys.has('KeyC'), q = keys.has('Escape'), up = keys.has('ArrowUp') || keys.has('KeyW'), dn = keys.has('ArrowDown') || keys.has('KeyS');
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      for (const pd of pads) {
        const b = (i) => !!(pd.buttons[i] && (pd.buttons[i].pressed || pd.buttons[i].value > 0.4));
        l = l || b(6); r = r || b(7); x = x || b(0); c = c || b(1); q = q || b(9);
        const ay = pd.axes[1] || 0, ax = pd.axes[0] || 0; up = up || b(12) || ay < -0.5; dn = dn || b(13) || ay > 0.5; if (stage === 'intro') { l = l || b(14) || ax < -0.5; r = r || b(15) || ax > 0.5; }
      }
      return { l, r, x: edge('x', x), c: edge('c', c), q: edge('q', q), up, dn };
    }
    function finish(res) {
      if (closed) return; closed = true; cancelAnimationFrame(raf); window.removeEventListener('keydown', onDown, true); window.removeEventListener('keyup', onUp, true); root.remove(); activeFlag = false; if (p) p.uiOpen = false;
      if (res && !res.quit && res.milk > 0 && cow) cow._milkedAt = performance.now();
      if (done) done(res);
    }
    const text = (t, x, y, size, col, al) => { ctx.font = '700 ' + size + 'px system-ui,sans-serif'; ctx.fillStyle = col || '#fff'; ctx.textAlign = al || 'left'; ctx.fillText(t, x, y); ctx.textAlign = 'left'; };
    const rr = (x, y, w, h, r, fill, stroke) => { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); } };
    const TEAT = [{ x: 440, y: 250 }, { x: 560, y: 250 }], BK = { x: 380, y: 430, w: 240, h: 150 };
    const BAR = [{ x: 90, y: 110, w: 70, h: 420 }, { x: 840, y: 110, w: 70, h: 420 }];
    function scene(dt) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#2a3a24'; ctx.fillRect(0, 0, VW, VH); ctx.fillStyle = '#3d5230'; ctx.fillRect(0, 520, VW, 120);
      // cow belly seen from underneath
      ctx.fillStyle = '#f1f5f9'; ctx.beginPath(); ctx.ellipse(500, 90, 330, 150, 0, 0, Math.PI); ctx.fill(); ctx.fillRect(170, 0, 660, 90);
      ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.ellipse(300, 60, 70, 40, 0.3, 0, 7); ctx.ellipse(700, 80, 60, 50, -0.2, 0, 7); ctx.fill();
      ctx.fillStyle = '#f9a8d4'; ctx.beginPath(); ctx.ellipse(500, 215, 130, 58, 0, 0, 7); ctx.fill();
      for (let i = 0; i < 2; i++) { const t = TEAT[i], pl = g && g.pull[i], gd = g && g.good[i]; ctx.fillStyle = '#f472b6'; rr(t.x - 16, t.y - 10, 32, pl ? 66 : 52, 12, '#f472b6'); if (gd) { ctx.fillStyle = '#fff'; ctx.fillRect(t.x - 3, t.y + 52, 6, 4); } }
      // bucket + milk level
      const fill = g ? g.fill : 0; ctx.save(); ctx.beginPath(); ctx.moveTo(BK.x, BK.y); ctx.lineTo(BK.x + BK.w, BK.y); ctx.lineTo(BK.x + BK.w - 24, BK.y + BK.h); ctx.lineTo(BK.x + 24, BK.y + BK.h); ctx.closePath(); ctx.clip();
      ctx.fillStyle = '#334155'; ctx.fillRect(BK.x, BK.y, BK.w, BK.h); const mh = BK.h * fill; ctx.fillStyle = '#fefce8'; ctx.fillRect(BK.x, BK.y + BK.h - mh, BK.w, mh); ctx.restore();
      ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(BK.x, BK.y); ctx.lineTo(BK.x + 24, BK.y + BK.h); ctx.lineTo(BK.x + BK.w - 24, BK.y + BK.h); ctx.lineTo(BK.x + BK.w, BK.y); ctx.stroke();
      // squirts: a jet while a teat is pulled well, drops that fall into the bucket
      if (g) for (let i = 0; i < 2; i++) if (g.good[i]) { const t = TEAT[i], surf = BK.y + BK.h - BK.h * fill; ctx.strokeStyle = '#fefce8'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(t.x, t.y + 56); ctx.lineTo(t.x + (i ? -22 : 22), Math.max(t.y + 90, surf)); ctx.stroke(); for (let k = 0; k < 2; k++) drops.push({ x: t.x + (i ? -22 : 22) + (Math.random() - .5) * 20, y: surf - 2, vx: (Math.random() - .5) * 60, vy: -80 - Math.random() * 60, a: 1 }); }
      drops = drops.filter(d => d.a > 0); for (const d of drops) { d.x += d.vx * dt; d.y += d.vy * dt; d.vy += 500 * dt; d.a -= dt * 2.2; ctx.fillStyle = 'rgba(254,252,232,' + Math.max(0, d.a) + ')'; ctx.fillRect(d.x, d.y, 4, 4); }
      // bars
      for (let i = 0; i < 2; i++) {
        const b = BAR[i], act = g && g.activeSide() === i; rr(b.x, b.y, b.w, b.h, 12, act ? '#0f172a' : '#1e293b', act ? '#facc15' : '#475569');
        const o = g ? g.o : S, zh = o.zoneSize * b.h, zy = b.y + o.zoneCenter * b.h - zh / 2; rr(b.x + 8, zy, b.w - 16, zh, 8, act ? '#22c55e' : '#166534');
        if (g) { const my = b.y + g.posOf(i) * b.h; ctx.fillStyle = g.good[i] ? '#fde047' : g.pull[i] ? '#ef4444' : '#f8fafc'; ctx.fillRect(b.x - 8, my - 4, b.w + 16, 8); }
        text(i ? 'R2' : 'L2', b.x + b.w / 2, b.y + b.h + 34, 24, '#fde047', 'center');
      }
      if (g) {
        text('Milk ' + g.milk.toFixed(1) + ' / ' + g.o.target + ' L', 500, 620, 22, '#fff', 'center'); text('Speed ' + g.speed.toFixed(1) + 'x   Time ' + g.t.toFixed(1) + 's', 500, 32, 18, '#fde047', 'center');
      }
    }
    function intro(inp, dt) {
      scene(dt); ctx.fillStyle = 'rgba(2,6,23,.82)'; ctx.fillRect(120, 70, 760, 500);
      text('🐄 Milking', 500, 130, 38, '#fff', 'center'); text('Hold L2 / R2 while the marker moving DOWN is in the green area', 500, 166, 16, '#cbd5e1', 'center');
      if (!fixed) ROWS.forEach((r, i) => { const y = 225 + i * 42, v = S[r.k]; if (i === sel) rr(160, y - 26, 680, 36, 8, 'rgba(250,204,21,.18)'); text(r.l, 180, y, 20, i === sel ? '#fde047' : '#e2e8f0'); text('◀ ' + Number(v).toFixed(r.d) + ' ▶', 820, y, 20, '#fff', 'right'); });
      if (fixed) text('Fill ' + S.target + ' L as fast as you can', 500, 330, 30, '#fde047', 'center');
      text(fixed ? 'X / Enter: start  -  Circle / Esc: give up' : 'Up / Down choose  -  Left / Right change  -  X / Enter: start  -  Circle / Esc: leave', 500, 535, 15, '#94a3b8', 'center');
      rep.t -= dt; const row = ROWS[sel];
      const mv = (inp.up ? -1 : 0) + (inp.dn ? 1 : 0), hz = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
      if (!fixed && (mv || hz) && rep.t <= 0) { rep.t = rep.first ? 0.12 : 0.35; rep.first = true; if (mv) sel = (sel + mv + ROWS.length) % ROWS.length; if (hz) { const r = ROWS[sel]; S[r.k] = Math.round(clamp(S[r.k] + hz * r.step, r.min, r.max) * 1000) / 1000; saveSettings(); } }
      if (!mv && !hz) { rep.t = 0; rep.first = false; }
      if (inp.x) { g = new MilkingGame(S); stage = 'play'; }
      if (inp.c || inp.q) finish({ quit: true });
    }
    function frame(now) {
      if (closed) return; const dt = Math.min(0.05, (now - last) / 1000); last = now; const inp = read();
      if (stage === 'intro') intro(inp, dt);
      else if (stage === 'play') {
        if (inp.q || inp.c) { g.quit(); stage = 'result'; } else { g.step(dt, [inp.l, inp.r]); if (g.status === 'done') { stage = 'result'; flash = 1; } }
        scene(dt);
      } else {
        scene(dt); ctx.fillStyle = 'rgba(2,6,23,.86)'; ctx.fillRect(220, 130, 560, 360); const f = g.final;
        text(f.complete ? 'Bucket full!' : 'Milking stopped', 500, 200, 40, '#fff', 'center'); text(f.milk.toFixed(1) + ' L in ' + f.time.toFixed(1) + ' s', 500, 270, 34, '#fde047', 'center');
        text('★'.repeat(f.stars) + '☆'.repeat(3 - f.stars), 500, 330, 38, '#fde047', 'center'); text('You get ' + f.items + ' × milk   (par ' + g.parTime.toFixed(0) + ' s)', 500, 385, 20, '#cbd5e1', 'center'); text('X / Enter to continue', 500, 450, 18, '#94a3b8', 'center');
        if (inp.x) { finish(Object.assign({}, f)); return; }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return true;
  }

  // the Square action: walk up to a cow
  function findCow(p, animals, maxD) {
    let best = null, bd = maxD || 2.4; if (!p || !p.pos || !animals) return null;
    for (const a of animals) { if (!a || a.kind !== 'cow' || !(a.hp > 0) || !a.pos) continue; const d = Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z); if (d < bd) { bd = d; best = a; } }
    return best;
  }
  function interact(p, animals) {
    const cow = findCow(p, animals); if (!cow) return false;
    start(p, cow, (res) => {
      if (!res || res.quit) return;
      if (res.items > 0 && window.InventoryEngine) InventoryEngine.add(p, 'milk', res.items);
      window.UIEngine?.showPlayerToast?.(p.id, res.items > 0 ? '🥛 +' + res.items + ' milk' + (res.complete ? ' (' + '★'.repeat(res.stars) + ')' : '') : 'No milk this time');
    });
    return true;
  }
  function prompt(p, animals) {   // toast when you step up to a cow
    const cow = findCow(p, animals);
    const key = cow ? (ready(cow) ? 'r' : 'w') : '';
    if (key === p._milkPromptKey) return; p._milkPromptKey = key; if (!cow) return;
    window.UIEngine?.showPlayerToast?.(p.id, key === 'r' ? '🥛 Square: milk the cow' : 'The cow needs a rest (' + readyIn(cow) + 's)');
  }
  window.Milking = { start, load, settings, active: () => activeFlag, interact, findCow, prompt, ready };
  load();
})();
