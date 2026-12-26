/* Surgery - the ward (patient list + difficulty) and the operating table screen. Rules are in js/surgery.js (SurgeryCore). */
(function () {
  'use strict';
  const Core = window.SurgeryCore; if (!Core) return;
  const { SurgeryGame, W, H, BODY, CELL, GW } = Core;
  const FILE = 'surgery.json', INFO = { scan: ['🔍', 'Scan'], shave: ['🪒', 'Shave'], gel: ['🧴', 'Gel'], scalpel: ['🔪', 'Scalpel'], inject: ['💉', 'Inject'], extract: ['🧲', 'Extract'], syringe: ['🩸', 'Syringe'], suture: ['🧵', 'Suture'], bandage: ['🩹', 'Bandage'] };
  const HINT = { scan: 'SQ: scanner on / off - sweep the fur', shave: 'SQ: razor on / off - hold R2 and move to shave', gel: 'SQ: gel on / off - move to spread it', scalpel: 'SQ: start at one side - move across - SQ: cut', inject: 'SQ: needle into a circle - hold R2 to inject', extract: 'Hold R2 on the object, pull the stick the way it is stuck - slowly', syringe: 'SQ: needle into a circle - hold R2 to suck out the poison', suture: 'SQ: start - move to the other side - X: stitch - alternate sides', bandage: 'SQ: take a bandage - move - X: place it over the wound' };
  let D = null;

  // ------------------------------------------------------------------ data
  async function load() {
    let d = null;
    try { const r = await fetch('data/' + FILE, { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.SURGERY_FALLBACK) d = window.SURGERY_FALLBACK;
    try { const ov = window.InventoryEngine && InventoryEngine.overlay && InventoryEngine.overlay(FILE); if (ov) d = ov; } catch (e) { /* ignore */ }
    D = d && d.difficulties ? d : { difficulties: [Core.DEFAULT_DIFF], patients: [] };
    return D;
  }
  const save = () => (window.InventoryEngine && InventoryEngine.save ? InventoryEngine.save(FILE, D) : null);
  const data = () => D;

  // ------------------------------------------------------------------ the table
  function play(patient, diff, done) {
    const g = new SurgeryGame(patient, diff, Math.floor(Math.random() * 1e9));
    const root = document.createElement('div'); root.id = 'modal-surgery';
    root.style.cssText = 'position:fixed;inset:0;z-index:99990;background:#0b1220;display:flex;align-items:center;justify-content:center;user-select:none';
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.style.cssText = 'max-width:100vw;max-height:100vh;width:min(100vw,calc(100vh*' + (W / H) + '));background:#0f3d3e';
    root.appendChild(cv); document.body.appendChild(root); const ctx = cv.getContext('2d');
    const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    const hairCv = mk(), tmp = mk(), gelCv = mk(), hc = hairCv.getContext('2d'), gc = gelCv.getContext('2d'), tc = tmp.getContext('2d');
    // fur: short strokes over every hair cell
    const hairCol = (patient.hair && patient.hair.color) || patient.color || '#7c4a21';
    if (g.hairOn) {
      hc.lineWidth = 2; hc.lineCap = 'round'; const per = Math.max(1, Math.round(g.density * 3));
      for (let i = 0; i < g.hair.length; i++) { if (!g.hair[i]) continue; const x0 = (i % GW) * CELL, y0 = Math.floor(i / GW) * CELL; for (let k = 0; k < per; k++) { const x = x0 + Math.random() * CELL, y = y0 + Math.random() * CELL, a = -0.9 + Math.random() * 0.5; hc.strokeStyle = shade(hairCol, (Math.random() - 0.5) * 36); hc.beginPath(); hc.moveTo(x, y); hc.lineTo(x + Math.cos(a) * 10, y + Math.sin(a) * 10 + 4); hc.stroke(); } }
    }
    function shade(hex, d) { const n = parseInt(hex.replace('#', ''), 16) || 0x7c4a21, c = (v) => Math.max(0, Math.min(255, v + d)); return 'rgb(' + c(n >> 16) + ',' + c((n >> 8) & 255) + ',' + c(n & 255) + ')'; }
    const keys = new Set(), prevK = {}, prevB = {}; let raf = 0, last = performance.now(), closed = false, shown = false;
    const onDown = (e) => { keys.add(e.code); if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.code)) e.preventDefault(); e.stopPropagation(); };
    const onUp = (e) => { keys.delete(e.code); e.stopPropagation(); };
    window.addEventListener('keydown', onDown, true); window.addEventListener('keyup', onUp, true);
    function edge(name, on) { const was = prevK[name]; prevK[name] = on; return on && !was; }
    function readInput() {
      let mx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0), my = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
      let sq = keys.has('Space'), x = keys.has('Enter') || keys.has('KeyX'), ci = keys.has('KeyC'), r2 = keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyR') ? 1 : 0, quit = keys.has('Escape');
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      for (const pd of pads) {
        const ax = pd.axes[0] || 0, ay = pd.axes[1] || 0, m = Math.hypot(ax, ay);
        if (m > 0.15) { mx = ax; my = ay; }
        const b = (i) => !!(pd.buttons[i] && pd.buttons[i].pressed);
        sq = sq || b(2); x = x || b(0); ci = ci || b(1); quit = quit || b(9); r2 = Math.max(r2, pd.buttons[7] ? pd.buttons[7].value || (pd.buttons[7].pressed ? 1 : 0) : 0);
      }
      const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
      return { mx, my, sq: edge('sq', sq), x: edge('x', x), circle: edge('c', ci), r2, quit: edge('q', quit) };
    }
    function finish(res) { if (closed) return; closed = true; cancelAnimationFrame(raf); window.removeEventListener('keydown', onDown, true); window.removeEventListener('keyup', onUp, true); root.remove(); if (done) done(res); }

    // ---- drawing
    function body() {
      const fur = patient.color || '#8b5a2b', a = patient.animal || 'bear';
      ctx.fillStyle = fur;
      [[BODY.cx - BODY.rx + 40, BODY.cy - BODY.ry + 20], [BODY.cx - BODY.rx + 40, BODY.cy + BODY.ry - 20], [BODY.cx + BODY.rx - 40, BODY.cy - BODY.ry + 20], [BODY.cx + BODY.rx - 40, BODY.cy + BODY.ry - 20]].forEach(([x, y]) => { ctx.beginPath(); ctx.ellipse(x, y, 70, 46, 0, 0, 7); ctx.fill(); });
      ctx.beginPath(); ctx.arc(BODY.cx - BODY.rx - 25, BODY.cy, a === 'pig' ? 78 : 92, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(BODY.cx - BODY.rx - 55, BODY.cy - 78, a === 'rabbit' ? 14 : 30, 0, 7); ctx.arc(BODY.cx - BODY.rx - 55, BODY.cy + 78, a === 'rabbit' ? 14 : 30, 0, 7); ctx.fill();
      ctx.fillStyle = '#2b2118'; ctx.beginPath(); ctx.arc(BODY.cx - BODY.rx - 100, BODY.cy, 12, 0, 7); ctx.fill();
      ctx.fillStyle = '#f2b8a8'; ctx.beginPath(); ctx.ellipse(BODY.cx, BODY.cy, BODY.rx, BODY.ry, 0, 0, 7); ctx.fill();   // the skin under the fur
    }
    function circles() {
      for (const c of g.circles) {
        const scan = g.stage === 'scan' && g.st.active && Math.hypot(c.x - g.cur.x, c.y - g.cur.y) < 70;
        if (!c.found && !scan) continue;
        const ringOn = g.stage === 'inject' ? c.dosed < g.need(c) - 1e-6 : g.stage === 'syringe' ? (c.poison > 0 && c.sucked < c.poison) : g.stage === 'extract' ? c.hasObject : true;
        const fade = g.stage === 'inject' ? 1 - c.dosed / g.need(c) : 1;
        if (c.poison > 0 && c.sucked < c.poison) { ctx.fillStyle = 'rgba(132,204,22,' + (0.15 + 0.45 * (1 - c.sucked / c.poison)) + ')'; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, 7); ctx.fill(); }
        if (c.woundMark) { ctx.fillStyle = 'rgba(190,30,45,.65)'; ctx.beginPath(); ctx.arc(c.x, c.y, c.r * 0.7, 0, 7); ctx.fill(); }
        if (g.objVisible(c)) { ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.objAng); const pull = c.pulled / c.embed; ctx.translate(pull * 22, 0); ctx.fillStyle = '#475569'; ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 2; ctx.beginPath(); ctx.rect(-c.r * 0.7, -5, c.r * 1.4, 10); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(c.r * 0.7, -9); ctx.lineTo(c.r * 0.7 + 12, 0); ctx.lineTo(c.r * 0.7, 9); ctx.fill(); ctx.restore(); }
        if (ringOn) { ctx.strokeStyle = scan && !c.found ? 'rgba(255,255,255,.5)' : '#fde68a'; ctx.lineWidth = 3; ctx.globalAlpha = Math.max(0.35, fade); ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; }
      }
    }
    function sitesBox() {
      const sg = g.stage, hp = g.d.helpers;
      g.sites.forEach(s => {
        const known = s.circles.every(c => c.found); if (!known) return;
        ctx.setLineDash([8, 6]); ctx.strokeStyle = '#fde047'; ctx.lineWidth = 2; ctx.strokeRect(s.rect.x0, s.rect.y0, s.rect.x1 - s.rect.x0, s.rect.y1 - s.rect.y0); ctx.setLineDash([]);
        if ((sg === 'shave' && hp.shave) || (sg === 'gel' && hp.gel) || (sg === 'bandage' && hp.targets)) { ctx.fillStyle = 'rgba(56,189,248,.14)'; ctx.fillRect(s.rect.x0, s.rect.y0, s.rect.x1 - s.rect.x0, s.rect.y1 - s.rect.y0); }
        if (sg === 'scalpel' && hp.cut) { ctx.strokeStyle = 'rgba(248,113,113,.7)'; ctx.setLineDash([4, 6]); ctx.beginPath(); if (s.cutAxis === 'x') { const y = (s.rect.y0 + s.rect.y1) / 2; ctx.moveTo(s.rect.x0, y); ctx.lineTo(s.rect.x1, y); } else { const x = (s.rect.x0 + s.rect.x1) / 2; ctx.moveTo(x, s.rect.y0); ctx.lineTo(x, s.rect.y1); } ctx.stroke(); ctx.setLineDash([]); }
        if (sg === 'suture') { ctx.strokeStyle = 'rgba(248,113,113,.55)'; ctx.lineWidth = 3; ctx.beginPath(); if (s.cutAxis === 'x') { const y = (s.rect.y0 + s.rect.y1) / 2; ctx.moveTo(s.rect.x0, y); ctx.lineTo(s.rect.x1, y); } else { const x = (s.rect.x0 + s.rect.x1) / 2; ctx.moveTo(x, s.rect.y0); ctx.lineTo(x, s.rect.y1); } ctx.stroke(); }
      });
    }
    function gelLayer() {
      const gi = g.d.stages.indexOf('gel'); if (gi >= 0 && g.si >= gi) {
        if (g.stage === 'gel' && g.st.active) { const r = 34; gc.clearRect(g.cur.x - r, g.cur.y - r, 2 * r, 2 * r); g.stamp(null, g.cur.x, g.cur.y, r, i => { const v = Math.min(1, g.gel[i] / 0.9); if (v > 0.02) { gc.fillStyle = 'rgba(' + Math.round(110 - 80 * v) + ',' + Math.round(220 - 90 * v) + ',' + Math.round(110 - 60 * v) + ',' + (0.18 + 0.6 * v) + ')'; gc.fillRect((i % GW) * CELL, Math.floor(i / GW) * CELL, CELL, CELL); } }); }
        ctx.drawImage(gelCv, 0, 0);
      }
    }
    function tool() {
      const c = g.cur, sg = g.stage, st = g.st; ctx.lineWidth = 3; ctx.strokeStyle = '#fff';
      if (sg === 'scan') { ctx.strokeStyle = st.active ? '#67e8f9' : '#fff'; ctx.beginPath(); ctx.arc(c.x, c.y, 52, 0, 7); ctx.stroke(); }
      else if (sg === 'shave' || sg === 'gel') { ctx.strokeStyle = st.active ? (sg === 'gel' ? '#4ade80' : '#93c5fd') : '#fff'; ctx.beginPath(); ctx.arc(c.x, c.y, 26, 0, 7); ctx.stroke(); }
      else if (sg === 'scalpel') { if (st.start) { ctx.strokeStyle = '#f87171'; ctx.beginPath(); ctx.moveTo(st.start.x, st.start.y); ctx.lineTo(c.x, c.y); ctx.stroke(); } ctx.beginPath(); ctx.arc(c.x, c.y, 8, 0, 7); ctx.stroke(); }
      else if (sg === 'inject' || sg === 'syringe') { ctx.strokeStyle = st.needle ? '#fde047' : '#fff'; ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + 70, c.y - 70); ctx.stroke(); ctx.beginPath(); ctx.arc(c.x, c.y, 6, 0, 7); ctx.stroke(); }
      else if (sg === 'extract') { ctx.strokeStyle = st.grip ? '#fde047' : '#fff'; ctx.beginPath(); ctx.arc(c.x, c.y, 14, 0, 7); ctx.stroke(); }
      else if (sg === 'suture') { ctx.beginPath(); ctx.arc(c.x, c.y, 7, 0, 7); ctx.stroke(); }
      else if (sg === 'bandage' && st.active) { const bw = 150 * g.d.bandage, bh = 95 * g.d.bandage; ctx.fillStyle = 'rgba(245,222,179,.55)'; ctx.fillRect(c.x - bw / 2, c.y - bh / 2, bw, bh); ctx.strokeRect(c.x - bw / 2, c.y - bh / 2, bw, bh); }
      else { ctx.beginPath(); ctx.arc(c.x, c.y, 8, 0, 7); ctx.stroke(); }
    }
    function marks() {
      ctx.strokeStyle = '#b91c1c'; ctx.lineWidth = 4; for (const k of g.cuts) { ctx.beginPath(); ctx.moveTo(k.a.x, k.a.y); ctx.lineTo(k.b.x, k.b.y); ctx.stroke(); }
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 5; ctx.lineCap = 'round'; for (const s of g.sites) for (const t of s.stitches) { ctx.beginPath(); ctx.moveTo(t.a.x, t.a.y); ctx.lineTo(t.b.x, t.b.y); ctx.stroke(); }
      for (const b of g.bandages) { ctx.fillStyle = 'rgba(236,212,170,.92)'; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.strokeStyle = '#a16207'; ctx.lineWidth = 2; ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); }
    }
    function hud() {
      ctx.font = '600 15px system-ui,sans-serif'; ctx.textBaseline = 'middle';
      let x = 12; g.d.stages.forEach((s, i) => {
        const cur = i === g.si, doneS = i < g.si, label = INFO[s][0] + ' ' + INFO[s][1] + (cur ? ' ' + g.pct + '%' : doneS ? ' ✔' : '');
        const w = ctx.measureText(label).width + 16; ctx.fillStyle = cur ? 'rgba(14,165,233,.9)' : doneS ? 'rgba(22,163,74,.8)' : 'rgba(15,23,42,.75)'; ctx.fillRect(x, 8, w, 26); ctx.fillStyle = '#fff'; ctx.fillText(label, x + 8, 21); x += w + 6;
      });
      const bar = (lx, ly, v, col, label) => { ctx.fillStyle = 'rgba(15,23,42,.8)'; ctx.fillRect(lx, ly, 180, 16); ctx.fillStyle = col; ctx.fillRect(lx, ly, 180 * Math.max(0, Math.min(1, v)), 16); ctx.fillStyle = '#fff'; ctx.font = '600 12px system-ui,sans-serif'; ctx.fillText(label, lx + 6, ly + 8); };
      bar(W - 192, 44, g.health / 100, '#22c55e', 'health ' + Math.round(g.health) + (g.bleed > 0.05 ? '  🩸 bleeding' : ''));
      bar(W - 192, 66, g.pain / g.d.maxPain, '#f97316', 'pain ' + Math.round(g.pain));
      if (g.d.timed) { const ideal = g.idealOf(), e = g.st.elapsed; bar(W - 192, 88, Math.min(1, e / (ideal * g.d.failMult)), e <= ideal ? '#38bdf8' : '#ef4444', 'time ' + e.toFixed(0) + 's / ideal ' + ideal.toFixed(0) + 's'); }
      ctx.font = '600 16px system-ui,sans-serif'; ctx.fillStyle = 'rgba(15,23,42,.8)'; ctx.fillRect(0, H - 34, W, 34); ctx.fillStyle = '#e2e8f0'; ctx.fillText((patient.name || 'Patient') + ' - ' + (INFO[g.stage] || ['', ''])[1] + ': ' + (HINT[g.stage] || ''), 12, H - 17);
      if (g.msgT > 0) { ctx.textAlign = 'center'; ctx.font = '700 22px system-ui,sans-serif'; ctx.fillStyle = '#fde047'; ctx.fillText(g.msg, W / 2, 70); ctx.textAlign = 'left'; }
      if (g.st.ended && g.status === 'run') { ctx.textAlign = 'center'; ctx.font = '800 36px system-ui,sans-serif'; ctx.fillStyle = '#4ade80'; ctx.fillText('✔ ' + INFO[g.stage][1] + ' 100%', W / 2, H / 2); ctx.textAlign = 'left'; }
    }
    function endScreen() {
      ctx.fillStyle = 'rgba(2,6,23,.86)'; ctx.fillRect(0, 0, W, H); ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
      const ok = g.status === 'done'; ctx.font = '800 40px system-ui,sans-serif'; ctx.fillText(ok ? (patient.name || 'The patient') + ' is going to be fine!' : 'The operation failed', W / 2, 120);
      ctx.font = '600 22px system-ui,sans-serif';
      if (ok) {
        ctx.fillStyle = '#fde047'; ctx.fillText('★'.repeat(g.final.stars) + '☆'.repeat(3 - g.final.stars) + '   score ' + g.final.score, W / 2, 175);
        ctx.fillStyle = '#e2e8f0'; g.results.forEach((r, i) => ctx.fillText(INFO[r.stage][0] + ' ' + INFO[r.stage][1] + '  ' + r.time.toFixed(0) + 's  ' + r.rating, W / 2, 230 + i * 34));
        ctx.fillText('pain ' + g.final.pain + ' - health ' + g.final.health + '%', W / 2, 250 + g.results.length * 34);
        if (g.rewardText) { ctx.fillStyle = '#86efac'; ctx.fillText(g.rewardText, W / 2, 290 + g.results.length * 34); }
      } else { ctx.fillStyle = '#fca5a5'; ctx.fillText(g.final.why || '', W / 2, 190); }
      ctx.fillStyle = '#94a3b8'; ctx.font = '18px system-ui,sans-serif'; ctx.fillText('X / Enter to leave', W / 2, H - 50); ctx.textAlign = 'left';
    }
    g.stageIndexOf = (s) => g.d.stages.indexOf(s);

    function frame(now) {
      if (closed) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const inp = readInput();
      if (g.status === 'run') {
        if (inp.quit) { finish({ quit: true }); return; }
        g.step(dt, inp);
        if (g.status === 'done' && !shown) { shown = true; g.rewardText = reward(g); }
      } else if (inp.x || inp.sq || inp.quit) { finish({ status: g.status, final: g.final }); return; }
      ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#0f3d3e'; ctx.fillRect(0, 0, W, H);
      body(); gelLayer(); sitesBox();
      // fur: the scanner looks through it
      tc.clearRect(0, 0, W, H); tc.globalCompositeOperation = 'source-over'; tc.drawImage(hairCv, 0, 0);
      if (g.stage === 'scan' && g.st.active) { tc.globalCompositeOperation = 'destination-out'; tc.beginPath(); tc.arc(g.cur.x, g.cur.y, 70, 0, 7); tc.fillStyle = '#000'; tc.fill(); tc.globalCompositeOperation = 'source-over'; }
      if (g.stage === 'shave' && g.st.active && g.cur && (inp.r2 || 0) > 0.3) { hc.globalCompositeOperation = 'destination-out'; hc.beginPath(); hc.arc(g.cur.x, g.cur.y, 26, 0, 7); hc.fill(); hc.globalCompositeOperation = 'source-over'; }
      ctx.drawImage(tmp, 0, 0);
      circles(); marks(); if (g.status === 'run') tool(); hud();
      if (g.status !== 'run') endScreen();
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
  }
  function reward(g) {
    const r = g.d.reward || {}, lines = [];
    try {
      const p = window.GameplayEngine && GameplayEngine.getPlayerById && GameplayEngine.getPlayerById(0);
      if (p && r.item && window.InventoryEngine) { InventoryEngine.add(p, r.item, r.amount || 1); lines.push((r.amount || 1) + ' x ' + r.item.replace(/_/g, ' ')); }
      if (p && r.xp) { p.xp = (p.xp || 0) + r.xp * g.final.stars / 3; lines.push('+' + Math.round(r.xp * g.final.stars / 3) + ' XP'); }
      if (window.SaveGame) SaveGame.stat('surgeries', 1);
    } catch (e) { /* ignore */ }
    return lines.length ? 'Reward: ' + lines.join(', ') : '';
  }

  // ------------------------------------------------------------------ the ward
  const FIELDS = [['sites', 'Wound sites (min,max)', 'pair'], ['circles', 'Circles per site (min,max)', 'pair'], ['objectChance', 'Chance a circle has a foreign object', 'num', 0, 1, 0.05], ['poisonChance', 'Chance a circle has poison', 'num', 0, 1, 0.05],
    ['poisonAmount', 'Poison per circle (x)', 'num', 0.2, 5, 0.1], ['embed', 'How deep objects are embedded (x)', 'num', 0.2, 5, 0.1], ['hair', 'Hair amount (0 = none)', 'num', 0, 3, 0.25], ['timed', 'Timed stages', 'bool'], ['idealTime', 'Ideal time of a stage (s)', 'num', 5, 300, 5],
    ['failMult', 'Fail after (x ideal)', 'num', 1.5, 10, 0.5], ['maxPain', 'Pain the animal can take', 'num', 20, 500, 10], ['bandage', 'Bandage size (x)', 'num', 0.5, 3, 0.1]];
  const HELPERS = [['sites', 'Show the wound sites (no scanning needed)'], ['shave', 'Highlight the shave area'], ['gel', 'Highlight the gel area'], ['cut', 'Show the cut line'], ['targets', 'Highlight bandage area']];
  function ward() {
    const old = document.getElementById('modal-surgery-ward'); if (old) old.remove();
    const root = document.createElement('div'); root.id = 'modal-surgery-ward';
    root.style.cssText = 'position:fixed;inset:0;z-index:99980;background:rgba(2,6,23,.85);display:flex;align-items:center;justify-content:center;font:13px system-ui,sans-serif;color:#e2e8f0';
    const box = document.createElement('div'); box.style.cssText = 'background:#0f172a;border:1px solid #334155;border-radius:14px;padding:16px;width:min(760px,95vw);max-height:92vh;overflow:auto'; root.appendChild(box); document.body.appendChild(root);
    let pi = 0, di = 0; const inp = 'background:#1e293b;border:1px solid #475569;border-radius:6px;color:#fff;padding:3px 6px;', btn = inp + 'cursor:pointer;padding:5px 12px;';
    function render() {
      const P = D.patients, df = D.difficulties, p = P[pi] || {}, d = df[di] || df[0];
      box.innerHTML = '<div style="display:flex;justify-content:space-between"><b style="font-size:18px;color:#5eead4">🩺 Animal ward</b><button data-close style="' + btn + '">✕ Close</button></div>' +
        '<div style="margin:8px 0 4px;opacity:.7">Injured animals waiting for surgery</div><div style="display:flex;gap:6px;flex-wrap:wrap">' + P.map((x, i) => '<button data-p="' + i + '" style="' + btn + (i === pi ? 'background:#0d9488;' : '') + '">' + (x.icon || '🐾') + ' ' + x.name + '</button>').join('') + '</div>' +
        '<div style="margin:6px 0;opacity:.85">' + (p.story || '') + ' <span style="opacity:.6">(' + (p.animal || 'animal') + ', ' + (p.hair && p.hair.enabled === false ? 'no fur' : 'fur density ' + ((p.hair && p.hair.density) || 1)) + ')</span></div>' +
        '<div style="margin-top:8px"><b>Difficulty</b> ' + df.map((x, i) => '<button data-d="' + i + '" style="' + btn + (i === di ? 'background:#7c3aed;' : '') + '">' + x.name + '</button>').join('') + ' <button data-newd style="' + btn + '">＋ copy</button></div>' +
        '<div style="margin-top:8px"><b>Stages</b> (the fewer, the easier)<br>' + Core.STAGES.map(s => '<label style="margin-right:10px;white-space:nowrap"><input type="checkbox" data-st="' + s + '"' + (d.stages.includes(s) ? ' checked' : '') + '> ' + INFO[s][0] + ' ' + INFO[s][1] + '</label>').join('') + '</div>' +
        '<div style="margin-top:8px"><b>Helpers</b><br>' + HELPERS.map(([k, l]) => '<label style="margin-right:10px;white-space:nowrap"><input type="checkbox" data-h="' + k + '"' + (d.helpers && d.helpers[k] ? ' checked' : '') + '> ' + l + '</label>').join('') + '</div>' +
        '<div style="margin-top:8px;display:grid;grid-template-columns:1fr 130px;gap:4px;align-items:center">' + FIELDS.map(([k, l, kind, a, b, st]) => '<span>' + l + '</span>' + (kind === 'bool' ? '<input type="checkbox" data-f="' + k + '"' + (d[k] ? ' checked' : '') + '>' : kind === 'pair' ? '<span><input type="number" min="0" max="12" data-pair="' + k + '0" value="' + d[k][0] + '" style="' + inp + 'width:55px"> <input type="number" min="0" max="12" data-pair="' + k + '1" value="' + d[k][1] + '" style="' + inp + 'width:55px"></span>' : '<input type="number" min="' + a + '" max="' + b + '" step="' + st + '" data-f="' + k + '" value="' + d[k] + '" style="' + inp + '">')).join('') + '</div>' +
        '<div style="margin-top:8px"><b>Reward</b> item id <input data-r="item" value="' + ((d.reward && d.reward.item) || '') + '" style="' + inp + 'width:110px"> x <input type="number" data-r="amount" value="' + ((d.reward && d.reward.amount) || 1) + '" style="' + inp + 'width:50px"> XP <input type="number" data-r="xp" value="' + ((d.reward && d.reward.xp) || 0) + '" style="' + inp + 'width:60px"></div>' +
        '<div style="display:flex;gap:8px;margin-top:14px;justify-content:flex-end"><button data-save style="' + btn + '">💾 Save difficulty</button><button data-go style="background:#0d9488;border:0;border-radius:6px;color:#fff;font-weight:700;cursor:pointer;padding:6px 18px">Start surgery</button></div>';
    }
    box.addEventListener('click', (e) => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.close !== undefined) root.remove();
      else if (t.dataset.p !== undefined) { pi = +t.dataset.p; render(); }
      else if (t.dataset.d !== undefined) { di = +t.dataset.d; render(); }
      else if (t.dataset.newd !== undefined) { const c = JSON.parse(JSON.stringify(D.difficulties[di])); c.id = 'custom_' + Date.now().toString(36); c.name = c.name + ' copy'; D.difficulties.push(c); di = D.difficulties.length - 1; save(); render(); }
      else if (t.dataset.save !== undefined) { save(); t.textContent = '✔ Saved'; }
      else if (t.dataset.go !== undefined) { root.remove(); const pat = D.patients[pi] || {}; play(pat, D.difficulties[di], (res) => { if (res && res.status === 'done' && pat.animal) window.LifeGame?.offerFirst(pat.animal); }); }
    });
    box.addEventListener('change', (e) => {
      const el = e.target, d = D.difficulties[di];
      if (el.dataset.st) { const s = el.dataset.st; d.stages = el.checked ? d.stages.concat(s) : d.stages.filter(x => x !== s); if (!d.stages.length) d.stages = [s]; }
      else if (el.dataset.h) { d.helpers = d.helpers || {}; d.helpers[el.dataset.h] = el.checked; }
      else if (el.dataset.pair) { const k = el.dataset.pair.slice(0, -1), i = +el.dataset.pair.slice(-1); d[k][i] = Math.max(0, Math.round(+el.value || 0)); if (d[k][0] > d[k][1]) d[k][1 - i] = d[k][i]; }
      else if (el.dataset.f) d[el.dataset.f] = el.type === 'checkbox' ? el.checked : +el.value;
      else if (el.dataset.r) { d.reward = d.reward || {}; d.reward[el.dataset.r] = el.dataset.r === 'item' ? el.value : +el.value; }
      render();
    });
    root.addEventListener('keydown', (e) => e.stopPropagation()); root.addEventListener('keyup', (e) => e.stopPropagation());
    render();
    if (window.PadNav) PadNav.attach(root, { block: true });
  }
  async function open() { if (!D) await load(); ward(); }
  window.Surgery = { load, data, save, open, play, FILE };
  load();
})();
