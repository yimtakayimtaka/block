/* Code regions (update 40): invisible areas drawn on the map that run Q scripts.
 * Edit mode, Code Region tool: Square adds a corner; Square on the first corner closes the shape and opens its settings;
 * Square inside an existing region (when not drawing) edits it; Circle drops the last corner. Regions are only drawn while editing.
 * Trigger style: 'flipflop' runs "enter" once on the way in and "exit" on the way out; 'continuous' runs "enter" again and again while inside.
 * Cooldown = the least time between runs. "Block movement" turns the region into an invisible wall. Saved with the level (codeRegions). */
(function () {
  'use strict';
  const inPoly = (x, z, pts) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) c = !c;
    }
    return c;
  };
  const DEFAULTS = { name: '', on: true, style: 'flipflop', cooldown: 5, block: false, enter: '', exit: '', height: 3 };
  const contains = (r, p) => p.y >= r.y - 0.6 && p.y <= r.y + (r.height || 3) && inPoly(p.x, p.z, r.pts);
  // one step of one region for one actor. st is that pair's memory. Returns the code to run now ('' = nothing).
  function step(r, st, inside, dt) {
    st.cd = Math.max(0, (st.cd || 0) - dt);
    if (!r.on) { st.inside = false; st.entered = false; return ''; }
    const was = !!st.inside; st.inside = inside;
    if (r.style === 'continuous') {
      if (inside && st.cd <= 0) { st.cd = Number(r.cooldown) || 0; return r.enter || ''; }
      return '';
    }
    if (inside && !was) {
      if (st.cd > 0) return '';
      st.cd = Number(r.cooldown) || 0; st.entered = true; return r.enter || '';
    }
    if (!inside && was && st.entered) { st.entered = false; return r.exit || ''; }
    return '';
  }
  const pure = { inPoly, contains, step, DEFAULTS };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  let E = null, regions = [], group = null, groupScene = null, sig = '';
  const memory = new Map(), drafts = new Map(), errors = new Set();   // region id -> Map(actor -> state)
  const toast = (p, m) => E.toast(p, m);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const byName = (n) => regions.find(r => String(r.name).toLowerCase() === String(n).toLowerCase() || r.id === n);

  const snapshot = () => (regions.length ? clone(regions) : undefined);
  function load(list) { regions = Array.isArray(list) ? clone(list).filter(r => r && Array.isArray(r.pts) && r.pts.length >= 3).map(r => Object.assign({}, DEFAULTS, r)) : []; reset(); sig = ''; }
  function reset() { memory.clear(); errors.clear(); }

  function run(r, p, code) {
    if (!code || !window.QLang) return;
    const res = QLang.run(code, { p, roles: { hro: p }, region: r }, {});
    if (!res.ok && !errors.has(r.id)) { errors.add(r.id); toast(p, 'Code region "' + (r.name || r.id) + '": ' + res.error); }
  }
  function update(dt) {
    draw();
    if (E.isEdit()) {
      for (const p of E.players()) {   // Circle: take back the last corner
        if (!p) continue;
        const circ = !!E.circleHeld(p), item = E.equipped(p);
        if (circ && !p.regionCirc && !p.uiOpen && item && item.id === 'edit_code_gun' && cancel(p)) toast(p, drafts.has(p.id) ? drafts.get(p.id).pts.length + ' corners' : 'Region cancelled');
        p.regionCirc = circ;
      }
      return;
    }
    const actors = E.players().filter(p => p && p.pos && p.hp > 0 && !p.dying).concat(window.PowerClone ? PowerClone.ghosts() : []);
    for (const r of regions) {
      let m = memory.get(r.id); if (!m) memory.set(r.id, m = new Map());
      for (const p of actors) {
        let st = m.get(p); if (!st) m.set(p, st = {});
        let inside = contains(r, p.pos);
        if (r.on && r.block && inside && st.safe) { p.pos.x = st.safe.x; p.pos.z = st.safe.z; p.vel.x = 0; p.vel.z = 0; inside = true; run(r, p, step(r, st, true, dt)); st.inside = false; continue; }
        if (!inside) st.safe = { x: p.pos.x, z: p.pos.z };
        run(r, p, step(r, st, inside, dt));
      }
    }
  }
  // ---------------------------------------------------------------- script words
  if (window.QLang) {
    const Q = window.QLang, n = Q.util.toNum, reg = (name, spec) => Q.registerNamespace(name, Object.assign({ category: 'region' }, spec));
    const who = (ctx) => ctx && (ctx.p || (ctx.roles && ctx.roles.hro));
    reg('hurt', { doc: 'Damage the player.', usage: ['hurt <amount>'], examples: ['hurt 5'], command(a, op, v, ctx) { const p = who(ctx); if (p && E) E.damagePlayer(p, n(a[0]) || 1, null, 0, (ctx.region && ctx.region.name) || 'Region', -1); return 1; } });
    reg('savepoint', { doc: 'Make this spot where the player respawns.', usage: ['savepoint'], examples: ['savepoint'], command(a, op, v, ctx) { const p = who(ctx); if (p && E) { E.savepoint(p); toast(p, '💾 Save point'); } return 1; } });
    reg('switches', { doc: 'Set every switch on the level back to its first position.', usage: ['switches reset'], examples: ['switches reset'], command() { if (E) E.resetSwitches(); return 1; } });
    reg('region', { doc: 'Turn a code region on or off.', usage: ['region on|off|toggle <name>'], examples: ['region off smoke'], command(a) { const r = byName(a[1]); if (!r) throw new Q.QError('No region called ' + a[1]); const w = String(a[0]).toLowerCase(); r.on = w === 'on' ? true : w === 'off' ? false : !r.on; return r.on ? 1 : 0; } });
    reg('warp', { doc: 'Move the player: "warp x y z", or "warp level <name> x y z".', usage: ['warp <x> <y> <z>', 'warp level <name> <x> <y> <z>'], examples: ['warp 0 2 0'], command(a, op, v, ctx) { const p = who(ctx); if (!p || !E) return 0; if (String(a[0]).toLowerCase() === 'level') E.gotoLevel(p, String(a[1]), n(a[2]), n(a[3]), n(a[4])); else { p.pos.set(n(a[0]), n(a[1]), n(a[2])); p.vel.set(0, 0, 0); p.peakAirY = p.pos.y; } return 1; } });
  }

  // ---------------------------------------------------------------- editor
  function draw() {
    const show = E.isEdit(), scene = E.scene();
    const s = show ? JSON.stringify([regions.map(r => [r.pts, r.y, r.on, r.block]), Array.from(drafts.values())]) : '';
    if (s === sig && groupScene === scene) return;
    sig = s;
    if (group) { groupScene.remove(group); group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); group = null; }
    groupScene = scene;
    if (!show) return;
    group = new THREE.Group();
    const poly = (pts, y, color, closed) => {
      const v = pts.map(p => new THREE.Vector3(p.x, y, p.z)); if (closed && v.length) v.push(v[0].clone());
      if (v.length > 1) group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({ color, depthTest: false })));
      for (const p of pts) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial({ color, depthTest: false })); m.position.set(p.x, y, p.z); group.add(m); }
    };
    for (const r of regions) { const c = !r.on ? 0x64748b : r.block ? 0xef4444 : 0xa855f7; poly(r.pts, r.y + 0.1, c, true); poly(r.pts, r.y + (r.height || 3), c, true); }
    for (const d of drafts.values()) poly(d.pts, d.y + 0.1, 0xfacc15, false);
    scene.add(group);
  }
  function press(p) {
    const t = E.aimPoint(p); if (!t) { toast(p, 'Aim at the ground'); return true; }
    const pt = { x: t.x, z: t.z }, y = t.y;
    let d = drafts.get(p.id);
    if (!d) {
      const r = regions.find(q => inPoly(pt.x, pt.z, q.pts) && Math.abs(q.y - y) < 2);
      if (r) { openEditor(p, r); return true; }
      drafts.set(p.id, { pts: [pt], y }); toast(p, 'Region started - add corners, then press on the first one to close'); return true;
    }
    if (d.pts.length >= 3 && Math.hypot(d.pts[0].x - pt.x, d.pts[0].z - pt.z) < 0.8) {
      const r = Object.assign({}, DEFAULTS, { id: 'cr_' + Date.now().toString(36), name: 'region ' + (regions.length + 1), pts: d.pts, y: d.y });
      drafts.delete(p.id); regions.push(r); openEditor(p, r); return true;
    }
    if (!d.pts.some(q => Math.hypot(q.x - pt.x, q.z - pt.z) < 0.5)) d.pts.push(pt);
    toast(p, d.pts.length + ' corners');
    return true;
  }
  function cancel(p) { const d = drafts.get(p.id); if (!d) return false; d.pts.pop(); if (!d.pts.length) drafts.delete(p.id); return true; }
  const PRESETS = [['Poison smoke (every 2s)', { style: 'continuous', cooldown: 2, enter: 'hurt 5' }], ['Save point', { style: 'flipflop', cooldown: 5, enter: 'savepoint' }], ['Reset switches', { style: 'flipflop', cooldown: 1, enter: 'switches reset' }], ['Invisible wall', { block: true, enter: '' }]];
  function openEditor(p, r) {
    p.uiOpen = true;
    const el = document.createElement('div');
    el.id = 'code-region-editor';
    el.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.7);font:13px system-ui;color:#e2e8f0';
    const field = 'width:100%;box-sizing:border-box;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:6px;padding:6px;font-family:monospace';
    el.innerHTML = '<div style="background:#1e293b;border:1px solid #475569;border-radius:12px;padding:16px;width:min(520px,94vw);max-height:92vh;overflow:auto">' +
      '<div style="font-size:16px;font-weight:700;margin-bottom:8px">Code region</div>' +
      '<label>Name<input data-k="name" style="' + field + '"></label>' +
      '<div style="margin:8px 0;display:flex;gap:14px;flex-wrap:wrap"><label><input type="checkbox" data-k="on"> Enabled</label><label><input type="checkbox" data-k="block"> Blocks movement</label></div>' +
      '<label>Trigger style<select data-k="style" style="' + field + '"><option value="flipflop">Flip-flop: once on enter, once on exit</option><option value="continuous">Continuous: repeat while inside</option></select></label>' +
      '<div style="display:flex;gap:8px;margin-top:8px"><label style="flex:1">Cooldown (s)<input type="number" min="0" step="0.5" data-k="cooldown" style="' + field + '"></label><label style="flex:1">Height (tiles)<input type="number" min="1" step="1" data-k="height" style="' + field + '"></label></div>' +
      '<label style="display:block;margin-top:8px">Code on enter (or repeated)<textarea data-k="enter" rows="4" style="' + field + '"></textarea></label>' +
      '<label style="display:block;margin-top:8px">Code on exit<textarea data-k="exit" rows="3" style="' + field + '"></textarea></label>' +
      '<div data-err style="color:#fca5a5;min-height:18px;margin-top:4px"></div>' +
      '<div style="margin:4px 0">Examples: ' + PRESETS.map((x, i) => '<button data-preset="' + i + '" style="margin:2px;padding:3px 8px;border-radius:6px;background:#334155;color:#e2e8f0">' + x[0] + '</button>').join('') + '</div>' +
      '<div style="display:flex;justify-content:space-between;margin-top:10px"><button data-del style="padding:6px 14px;border-radius:8px;background:#7f1d1d">Delete region</button><button data-ok style="padding:6px 22px;border-radius:8px;background:#15803d">Done</button></div></div>';
    const inputs = Array.from(el.querySelectorAll('[data-k]'));
    const fill = () => inputs.forEach(i => { if (i.type === 'checkbox') i.checked = !!r[i.dataset.k]; else i.value = r[i.dataset.k] === undefined ? '' : r[i.dataset.k]; });
    const read = () => inputs.forEach(i => { r[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? Math.max(0, Number(i.value) || 0) : i.value; });
    const check = () => { let msg = ''; if (window.QLang) for (const k of ['enter', 'exit']) { const c = QLang.check(r[k]); if (r[k] && !c.ok) msg += k + ': ' + c.error + ' '; } el.querySelector('[data-err]').textContent = msg; };
    const close = () => { el.remove(); p.uiOpen = false; p.uiSuppressUntil = performance.now() + 350; sig = ''; reset(); };
    fill(); check();
    el.addEventListener('input', () => { read(); check(); });
    el.addEventListener('change', () => { read(); check(); });
    for (const ev of ['keydown', 'keyup']) el.addEventListener(ev, (e) => { e.stopPropagation(); if (ev === 'keydown' && e.key === 'Escape') close(); });
    el.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => { read(); Object.assign(r, PRESETS[+b.dataset.preset][1]); fill(); check(); }));
    el.querySelector('[data-ok]').addEventListener('click', () => { read(); close(); });
    el.querySelector('[data-del]').addEventListener('click', () => { regions.splice(regions.indexOf(r), 1); close(); });
    document.body.appendChild(el);
  }
  function init(env) { E = env; }
  window.CodeRegions = Object.assign({ init, update, press, cancel, reset, snapshot, load, list: () => regions }, pure);
})();
