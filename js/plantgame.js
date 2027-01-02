/* Plants - the plant pruner game screen (rules are in plantsim.js). Open it from a tile with metadata { "interact": "plantgame" } (the inventory trigger),
 * from the 🌱 button, or Plants.open(player).
 * Setup: plant, pot (size / material), soil, seed depth, watering amount, location (sun / shade / dark). Then the plant grows (speed 1x / 4x / 16x).
 * Play: left stick moves the crosshair, right stick (or arrows) turns the plant round in 3D, L2 / R2 (or + / -) zoom. Triangle (Tab) cycles the tool:
 * pruners (cut a branch at the crosshair, or snip a leaf / bud / flower / fruit), pluck (leaves, fruit), bug spray, watering can. Square (Space / Enter / X) uses it.
 * Start / Circle / Esc opens the menu: location, watering amount, speed and the gadgets (thermometer, fan, heater, heat lamp, LED light, automatic watering),
 * "Save & leave" keeps the plant for next time. Plants, pots, soils, areas and gadgets are all in data/plants.json; the setup screen has a config editor
 * (growth rate, height, harvest period and the studio voxel models for the pot, leaf, flower and fruit). Pad: L1 / R1 = slower / faster.
 */
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const LS_DATA = 'bf_plants_v1', LS_SAVE = 'bf_plantpot_v1';
  let D = null, activeFlag = false;
  const hex = (h) => { h = String(h || '#888').replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (a, b, t) => { const A = hex(a), B = hex(b); t = clamp(t, 0, 1); return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' + Math.round(A[1] + (B[1] - A[1]) * t) + ',' + Math.round(A[2] + (B[2] - A[2]) * t) + ')'; };
  async function load() {
    let d = null;
    try { const r = await fetch('data/plants.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.PLANTS_FALLBACK) d = window.PLANTS_FALLBACK;
    try { const o = JSON.parse(localStorage.getItem(LS_DATA) || 'null'); if (o && o.plants) d = o; } catch (e) { /* none */ }
    D = d; return D;
  }
  const saveData = () => { try { localStorage.setItem(LS_DATA, JSON.stringify(D)); } catch (e) { /* ignore */ } };
  const voxIds = () => (window.VoxelEngine ? VoxelEngine.list().map(m => m.id) : []);
  const voxCache = new Map();
  function voxModel(id) {
    if (!id || !window.VoxelEngine) return null; const m = VoxelEngine.get(id); if (!m || !m.voxels || !m.voxels.length) return null;
    const key = id + ':' + m.voxels.length; if (voxCache.has(key)) return voxCache.get(key);
    let vs = m.voxels; const cap = 260; if (vs.length > cap) { const st = vs.length / cap, o = []; for (let i = 0; i < cap; i++) o.push(vs[Math.floor(i * st)]); vs = o; }
    const r = { nx: m.nx, ny: m.ny, nz: m.nz, v: vs.map(v => ({ x: v[0], y: v[1], z: v[2], c: hex(v[3]) })) }; voxCache.set(key, r); return r;
  }


  // ------------------------------------------------------------------ plant pots placed on the map (tile "plant_pot", interact "plantgame")
  // Every pot block owns its own PlantSim (b.meta.pot = { sim: json }), grows while you are away from the UI and is drawn in the pot in the world.
  const POTS = new Map(), potKey = (b) => b.x + ',' + b.y + ',' + b.z;
  // pots survive a level reload / restart (timer ran out, retry...): their state is also kept in browser storage per level + position
  const LS_POTS = 'bf_pots_v1', lvlName = () => (window.StateStore && StateStore.state && StateStore.state.currentLevelName) || '';
  const potStore = () => { try { return JSON.parse(localStorage.getItem(LS_POTS) || '{}') || {}; } catch (e) { return {}; } };
  const savePotStore = (e) => { try { const o = potStore(), k = lvlName() + '|' + potKey(e.b); if (e.b.meta && e.b.meta.pot) o[k] = e.b.meta.pot; else delete o[k]; localStorage.setItem(LS_POTS, JSON.stringify(o)); } catch (er) { /* quota */ } };
  function potEntry(b) {
    const k = potKey(b); let e = POTS.get(k);
    if (!e || e.b !== b) {
      if (e) disposePot(e);
      e = { b, sim: null, group: null, sig: '', editing: false, dirty: false, saveT: 0, rebuildT: 0 }; POTS.set(k, e);
      if (!(b.meta && b.meta.pot)) { const sv = potStore()[lvlName() + '|' + potKey(b)]; if (sv) { b.meta = b.meta || {}; b.meta.pot = sv; } }
      const j = b.meta && b.meta.pot && b.meta.pot.sim;
      if (j && D && window.PlantSim) { try { e.sim = PlantSim.restore(D, j); e.sim.keepRipe = true; if (e.sim.over === 'complete') e.sim.over = null; } catch (err) { e.sim = null; } }
    }
    return e;
  }
  function persist(e) { if (!e.b.meta) e.b.meta = {}; e.b.meta.pot = e.sim ? { sim: e.sim.serialize(), plant: e.sim.plantId, daySec: (e.b.meta.pot && e.b.meta.pot.daySec) || 0 } : (e.b.meta.pot && e.b.meta.pot.daySec ? { daySec: e.b.meta.pot.daySec } : null); e.dirty = false; e.saveT = 0; savePotStore(e); }
  function clearPot(e) { e.sim = null; persist(e); e.sig = ''; }
  // delete every saved plant: the pots on the map, the plant kept by "Save & leave" (plant configs you edited are not touched)
  function forgetAll() {
    if (activeFlag && closeCurrent) closeCurrent();
    for (const e of POTS.values()) { disposePot(e); if (e.b.meta) delete e.b.meta.pot; }
    POTS.clear();
    try { localStorage.removeItem(LS_POTS); localStorage.removeItem(LS_SAVE); } catch (e) { /* blocked */ }
  }
  // a bucket emptied into a pot: water feeds the plant, anything else spoils it
  function pour(b, liquid) {
    const e = potEntry(b); if (!e || !e.sim) return liquid === 'water' ? '💧 The pot is empty, the water drains away' : 'The pot is empty';
    if (liquid === 'water') { e.sim.water(250); persist(e); savePotStore(e); return '💧 Watered the ' + e.sim.cfg.name; }
    e.sim.over = 'dead'; e.sim.cause = liquid; persist(e); savePotStore(e);
    return '🥀 The ' + e.sim.cfg.name + ' died: never water a plant with ' + liquid;
  }
  function potLabel(b) {
    const e = b && potEntry(b), nm = (b && b.meta && b.meta.props && b.meta.props.label) || 'Plant pot';
    return nm + (e && e.sim ? ' (' + e.sim.cfg.name + (e.sim.over === 'dead' ? ' - dead' : e.sim.over === 'failed' ? ' - never sprouted' : !e.sim.germinated ? ' - seed' : '') + ')' : ' (empty)');
  }
  function disposePot(e) { if (e.group) { e.group.parent && e.group.parent.remove(e.group); e.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); e.group = null; } }
  function buildPotGroup(sim) {
    const T = window.THREE, g = new T.Group(), c = sim.cfg, up = new T.Vector3(0, 1, 0), K = 0.75;
    const mat = (col) => new T.MeshLambertMaterial({ color: new T.Color(col) });
    const soil = new T.Mesh(new T.CylinderGeometry(0.27, 0.27, 0.05, 14), mat(sim.soil.color)); g.add(soil);
    // a plant label stuck in the soil (in the fruit's colour), so a planted pot never looks empty - even while it is only a seed
    const stake = new T.Mesh(new T.BoxGeometry(0.025, 0.3, 0.025), mat('#d6b37a')); stake.position.set(0.19, 0.15, 0); g.add(stake);
    const tag = new T.Mesh(new T.BoxGeometry(0.12, 0.09, 0.03), mat(c.fruitColor)); tag.position.set(0.19, 0.31, 0); g.add(tag);
    if (!sim.germinated) { const sd = new T.Mesh(new T.SphereGeometry(0.035, 6, 5), mat('#e7d9b0')); sd.position.y = 0.04; g.add(sd); return g; }
    const lerpc = (a, b, t) => new T.Color(a).lerp(new T.Color(b), Math.max(0, Math.min(1, t)));
    for (const s of sim.stems) {
      const b = sim.base(s), t = sim.tip(s), A = new T.Vector3(b[0], b[1], b[2]).multiplyScalar(K), B = new T.Vector3(t[0], t[1], t[2]).multiplyScalar(K), len = A.distanceTo(B); if (len < 0.004) continue;
      const m = new T.Mesh(new T.CylinderGeometry(0.012 + (s.order === 0 ? 0.014 : 0.004), 0.018 + (s.order === 0 ? 0.014 : 0.006), len, 5), new T.MeshLambertMaterial({ color: lerpc('#4d7c0f', '#78350f', s.dry || 0) }));
      m.position.copy(A).add(B).multiplyScalar(0.5); m.position.y += 0.025; m.quaternion.setFromUnitVectors(up, B.clone().sub(A).normalize()); g.add(m);
    }
    for (const l of sim.leaves) {
      const p = sim.leafPos(l), m = new T.Mesh(new T.BoxGeometry(l.size * K * 1.1, 0.01, l.size * K * 0.55), new T.MeshLambertMaterial({ color: l.dry >= 1 ? new T.Color('#6b4423') : lerpc(c.leafColor, '#a16207', l.dry) }));
      m.position.set(p[0] * K + Math.cos(l.ang) * l.size * K * 0.5, p[1] * K + 0.025, p[2] * K + Math.sin(l.ang) * l.size * K * 0.5); m.rotation.y = -l.ang; m.rotation.z = 0.25; g.add(m);
    }
    for (const x of sim.sites) {
      const p = sim.sitePos(x); let col, r;
      if (x.kind === 'bud') { col = lerpc(c.flowerColor, '#65a30d', 0.6); r = 0.02; } else if (x.kind === 'flower') { col = new T.Color(c.flowerColor); r = 0.045 * x.size + 0.01; }
      else { const ripe = x.kind === 'ripe' ? 1 : x.kind === 'rotten' ? 0 : Math.min(1, Math.max(0, (x.size - 0.15) / 0.85)) * 0.55; col = x.kind === 'rotten' ? new T.Color('#4b3b2a') : lerpc('#4ade80', c.fruitColor, ripe); r = Math.max(0.02, c.fruitSize * x.size * K); }
      const m = new T.Mesh(new T.SphereGeometry(r, 7, 6), new T.MeshLambertMaterial({ color: col })); m.position.set(p[0] * K, p[1] * K + 0.025 - (x.kind === 'bud' || x.kind === 'flower' ? 0 : r), p[2] * K); g.add(m);
    }
    return mergePlant(T, g);
  }
  // a grown plant is up to ~200 small meshes = ~200 draw calls per pot; join them into ONE mesh with vertex colours
  function mergePlant(T, g) {
    if (!T.BufferGeometry || !T.Float32BufferAttribute) return g;
    try {
      const pos = [], nor = [], col = [];
      for (const m of g.children) {
        m.updateMatrix(); let geo = m.geometry.clone(); geo.applyMatrix4(m.matrix);
        if (geo.index) { const flat = geo.toNonIndexed(); geo.dispose(); geo = flat; }
        const P = geo.attributes.position.array, N = geo.attributes.normal.array, c = m.material.color;
        for (let i = 0; i < P.length; i += 3) { pos.push(P[i], P[i + 1], P[i + 2]); nor.push(N[i], N[i + 1], N[i + 2]); col.push(c.r, c.g, c.b); }
        geo.dispose();
      }
      const out = new T.BufferGeometry();
      out.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); out.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      const merged = new T.Group(); merged.add(new T.Mesh(out, new T.MeshLambertMaterial({ vertexColors: true })));
      for (const m of g.children) { m.geometry.dispose(); m.material.dispose(); }
      return merged;
    } catch (e) { console.warn('plant mesh merge failed', e); return g; }
  }
  // edit mode (L3) properties of a pot: what is planted, the pot / soil it starts with, how fast it grows
  const SETUPS = new WeakMap();
  function potRowsL3(b) {
    const e = potEntry(b); if (!D) return [{ t: 'info', label: 'Plant data is still loading - try again in a moment.' }];
    let st = SETUPS.get(b); if (!st) { st = { pot: D.pots[0].id, soil: D.soils[0].id, area: D.areas[0].id }; SETUPS.set(b, st); }
    const plant = (id) => { e.sim = id ? new PlantSim(D, { plant: id, pot: st.pot, soil: st.soil, area: st.area, depth: 0.4, seed: (Math.random() * 1e9) | 0 }) : null; if (e.sim) e.sim.keepRipe = true; e.sig = ''; persist(e); };
    const pd = () => { if (!b.meta) b.meta = {}; if (!b.meta.pot) b.meta.pot = {}; return b.meta.pot; };
    return [{ t: 'header', label: 'Plant pot' },
      { t: 'choice', label: 'Planted', options: [{ v: '', l: '(empty pot)' }].concat(D.plants.map(p => ({ v: p.id, l: p.name }))), get: () => (e.sim ? e.sim.plantId : ''), set: (v) => plant(v) },
      { t: 'choice', label: '   Pot (for the next planting)', options: D.pots.map(x => ({ v: x.id, l: x.name })), get: () => st.pot, set: (v) => { st.pot = v; } },
      { t: 'choice', label: '   Soil (for the next planting)', options: D.soils.map(x => ({ v: x.id, l: x.name })), get: () => st.soil, set: (v) => { st.soil = v; } },
      { t: 'choice', label: '   Location (for the next planting)', options: D.areas.map(x => ({ v: x.id, l: x.name })), get: () => st.area, set: (v) => { st.area = v; } },
      { t: 'num', label: 'Seconds per plant day (smaller = faster)', get: () => pd().daySec || (D.settings && D.settings.potDaySeconds) || 90, set: (v) => { pd().daySec = v; }, step: 5, min: 5, max: 600, dec: 0 },
      { t: 'action', label: '🗑 Empty the pot', run: () => plant('') },
      { t: 'info', label: 'Play: Fire / Square next to the pot = plant, maintain, view, clear.' }];
  }
  // called every frame by the inventory engine with the plantgame interactables (entries: { b })
  function potTick(dt, list, parent) {
    if (!D || !window.PlantSim || !window.THREE) return;
    const seen = new Set();
    for (const it of list) {
      const e = potEntry(it.b); seen.add(potKey(it.b));
      const near = !CTX || !CTX.players || CTX.players().some(q => q && q.pos && Math.hypot(q.pos.x - e.b.x, q.pos.z - e.b.z) < 28);
      if (e.sim && !e.editing && near) { e.sim.step(dt / ((e.b.meta && e.b.meta.pot && e.b.meta.pot.daySec) || (D.settings && D.settings.potDaySeconds) || 90)); e.dirty = true; e.saveT += dt; if (e.saveT > 8) persist(e); }
      e.rebuildT -= dt;
      if (e.rebuildT <= 0 || e.editing) {
        e.rebuildT = e.editing ? 0.4 : 1.5;
        const sim = e.sim, sig = sim ? [sim.stems.length, sim.leaves.length, sim.sites.map(x => x.kind[0]).join(''), Math.round(sim.height * 40), sim.germinated, sim.potId, sim.soilId, sim.leaves.reduce((a, l) => a + (l.dry > 0.5 ? 1 : 0), 0), Math.round(sim.height * 8)].join('|') : 'empty';
        if (sig !== e.sig || (e.group && e.group.parent !== parent)) {
          e.sig = sig; disposePot(e);
          if (sim) { e.group = buildPotGroup(sim); e.group.position.set(e.b.x, e.b.y - 0.07, e.b.z); parent.add(e.group); }
        }
      }
    }
    for (const [k, e] of POTS) if (!seen.has(k)) { disposePot(e); POTS.delete(k); }
  }

  let CTX = null, curS = null, closeCurrent = null;
  async function open(p, opts) {
    if (!p && CTX && CTX.players) p = CTX.players()[0] || null;
    if (activeFlag && !document.getElementById('modal-plants')) { activeFlag = false; for (const e of POTS.values()) e.editing = false; }
    if (p && p.uiOpen && !document.querySelector('[id^="modal-"]')) p.uiOpen = false;
    if (activeFlag) return false; if (!D) await load(); if (!window.PlantSim || !D) return false;
    activeFlag = true; if (p) p.uiOpen = true; opts = opts || {};
    const PB = opts.pot && opts.pot.b ? potEntry(opts.pot.b) : null; if (PB) PB.editing = true;
    const root = document.createElement('div'); root.id = 'modal-plants'; root.style.cssText = 'position:fixed;inset:0;z-index:99995;background:#1b2a1e;display:flex;align-items:center;justify-content:center;user-select:none';
    const cv = document.createElement('canvas'); cv.width = 1000; cv.height = 640; cv.style.cssText = 'max-width:100vw;max-height:100vh;width:min(100vw,calc(100vh*1.5625))'; root.appendChild(cv); document.body.appendChild(root);
    const ctx = cv.getContext('2d'), VW = 1000, VH = 640, GY = 520;
    const keys = new Set(), prev = {}, S = { screen: 'setup', sel: 0, rows: [], title: '', sim: null, cam: { yaw: 0.6, pitch: 0.3, zoom: 1 }, cross: { x: 500, y: 300 }, tool: 0, speed: 1, ml: 200, toast: '', toastT: 0, setup: { plant: 0, pot: 4, soil: 0, depth: 0.4, area: 0 }, cfgPlant: 0, back: null, spray: 0, rep: 0 };
    const TOOLS = [{ id: 'prune', n: '✂️ Pruners' }, { id: 'pluck', n: '🤏 Pluck' }, { id: 'spray', n: '🧴 Bug spray' }, { id: 'water', n: '🚿 Watering can' }];
    const onDown = (e) => { keys.add(e.code); if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Tab' || e.code === 'Enter') e.preventDefault(); e.stopImmediatePropagation(); };
    const onUp = (e) => { keys.delete(e.code); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', onDown, true); window.addEventListener('keyup', onUp, true);
    let closed = false, raf = 0, last = performance.now(), padIdx = null; const t0 = last;
    const edge = (n, on) => { const w = prev[n]; prev[n] = on; return on && !w; };
    const say = (t) => { S.toast = t; S.toastT = 3; };
    function readInput() {
      const k = (...c) => c.some(x => keys.has(x));
      const o = { ax: (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0), ay: (k('KeyS') ? 1 : 0) - (k('KeyW') ? 1 : 0), rx: (k('ArrowRight') ? 1 : 0) - (k('ArrowLeft') ? 1 : 0), ry: (k('ArrowDown') ? 1 : 0) - (k('ArrowUp') ? 1 : 0), zoom: (k('Equal', 'NumpadAdd') ? 1 : 0) - (k('Minus', 'NumpadSubtract') ? 1 : 0), use: k('Space', 'Enter', 'KeyX'), tool: k('Tab', 'KeyT'), menu: k('Escape'), slow: k('KeyQ'), fast: k('KeyE'), back: k('KeyC'), up: k('ArrowUp', 'KeyW'), dn: k('ArrowDown', 'KeyS'), l: k('ArrowLeft', 'KeyA'), r: k('ArrowRight', 'KeyD') };
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      for (const pd of pads) {
        const b = (i) => !!(pd.buttons[i] && pd.buttons[i].pressed); const v = (i) => (Math.abs(pd.axes[i] || 0) > 0.15 ? pd.axes[i] : 0);
        if (v(0) || v(1)) { o.ax = v(0); o.ay = v(1); } if (v(2) || v(3)) { o.rx = v(2); o.ry = v(3); }
        o.use = o.use || b(2) || b(0); o.tool = o.tool || b(3); o.menu = o.menu || b(9); o.back = o.back || b(1); o.slow = o.slow || b(4); o.fast = o.fast || b(5);
        o.zoom += (pd.buttons[7] ? pd.buttons[7].value : 0) - (pd.buttons[6] ? pd.buttons[6].value : 0); o.up = o.up || b(12) || (pd.axes[1] || 0) < -0.6; o.dn = o.dn || b(13) || (pd.axes[1] || 0) > 0.6; o.l = o.l || b(14) || (pd.axes[0] || 0) < -0.6; o.r = o.r || b(15) || (pd.axes[0] || 0) > 0.6;
      }
      o.eUse = edge('use', o.use); o.eTool = edge('tool', o.tool); o.eMenu = edge('menu', o.menu); o.eBack = edge('back', o.back); o.eSlow = edge('slow', o.slow); o.eFast = edge('fast', o.fast); return o;
    }
    function finish(res) {
      if (closed) return; closed = true; if (PB) { PB.editing = false; persist(PB); } cancelAnimationFrame(raf); window.removeEventListener('keydown', onDown, true); window.removeEventListener('keyup', onUp, true); root.remove(); activeFlag = false; if (p) p.uiOpen = false;
    }
    // ------------------------------------------------------------------ rows (setup / menu / config)
    const cyc = (list, i, d) => (i + d + list.length) % list.length;
    function setupRows() {
      const st = S.setup, pl = D.plants[st.plant], po = D.pots[st.pot], so = D.soils[st.soil], ar = D.areas[st.area];
      S.title = '🌱 Plant pruner - plant a seed';
      S.rows = [
        { l: 'Seed', v: () => pl.name, a: (d) => { st.plant = cyc(D.plants, st.plant, d); setupRows(); } },
        { l: 'Pot', v: () => po.name + ' (' + po.volume + ' ml)', a: (d) => { st.pot = cyc(D.pots, st.pot, d); setupRows(); } },
        { l: 'Soil', v: () => so.name + '  (holds ' + Math.round(so.retention * 100) + '%, rich ' + Math.round(so.fertility * 100) + '%)', a: (d) => { st.soil = cyc(D.soils, st.soil, d); setupRows(); } },
        { l: 'Planting depth', v: () => Math.round(st.depth * 100) + '%', a: (d) => { st.depth = clamp(Math.round((st.depth + d * 0.05) * 100) / 100, 0, 1); } },
        { l: 'Watering amount (ml)', v: () => S.ml, a: (d) => { S.ml = clamp(S.ml + d * 25, 25, 1500); } },
        { l: 'Location', v: () => ar.name + '  (' + ar.temp + '°C, light ' + Math.round(ar.light * 100) + '%)', a: (d) => { st.area = cyc(D.areas, st.area, d); setupRows(); } },
        { l: '▶ Plant the seed', v: () => '', a: (d) => { if (d === 0) startGame(); } },
        { l: '⚙ Edit plant configs', v: () => '', a: (d) => { if (d === 0) { S.screen = 'config'; S.sel = 0; configRows(); } } },
        { l: PB ? '◀ Back to the pot' : 'Leave', v: () => '', a: (d) => { if (d === 0) { if (PB) { S.screen = 'pot'; S.sel = 0; potRows(); } else finish(); } } }
      ];
      if (S.saved && !PB) S.rows.unshift({ l: '⏩ Continue saved plant', v: () => S.saved.name, a: (d) => { if (d === 0) continueGame(); } });
    }
    function startGame() {
      const st = S.setup; S.sim = new PlantSim(D, { plant: D.plants[st.plant].id, pot: D.pots[st.pot].id, soil: D.soils[st.soil].id, area: D.areas[st.area].id, depth: st.depth, seed: (Math.random() * 1e9) | 0 });
      if (PB) { S.sim.keepRipe = true; PB.sim = S.sim; PB.dirty = true; persist(PB); S.view = false; } S.screen = 'play'; S.speed = 1; say('Planted! Keep it watered.');
    }
    function continueGame() { try { const o = JSON.parse(localStorage.getItem(LS_SAVE)); S.sim = PlantSim.restore(D, o.sim); S.speed = o.speed || 1; S.ml = o.ml || S.ml; S.screen = 'play'; say('Welcome back'); } catch (e) { say('Could not load the saved plant'); S.saved = null; setupRows(); } }
    function menuRows() {
      const sim = S.sim; S.title = 'Menu';
      const gad = D.gadgets.map(g => ({ l: g.icon + ' ' + g.name, v: () => sim.hasGadget(g.id) ? (sim.gadgetOn(g.id) ? 'ON' : 'off') + '   (◀ remove)' : 'not here - press to add', act: true, a: (d) => { if (d < 0) sim.removeGadget(g.id); else if (!sim.hasGadget(g.id)) sim.addGadget(g.id); else if (d === 0) sim.toggleGadget(g.id); } }));
      S.rows = [{ l: '▶ Resume', v: () => '', a: (d) => { if (d === 0) S.screen = 'play'; } },
        { l: 'Location', v: () => sim.area.name + '  (' + sim.area.temp + '°C)', a: (d) => { const i = D.areas.findIndex(a => a.id === sim.areaId); sim.setArea(D.areas[cyc(D.areas, i, d || 1)].id); } },
        { l: 'Watering amount (ml)', v: () => S.ml, a: (d) => { S.ml = clamp(S.ml + d * 25, 25, 1500); } },
        { l: 'Speed', v: () => ['paused', '1x', '4x', '16x'][[0, 1, 4, 16].indexOf(S.speed)], a: (d) => { const l = [0, 1, 4, 16]; S.speed = l[cyc(l, l.indexOf(S.speed), d || 1)]; } }]
        .concat(gad, [{ l: PB ? '🪴 Back to the pot' : '💾 Save & leave', v: () => '', a: (d) => { if (d === 0 && PB) { S.screen = 'pot'; S.sel = 0; potRows(); } else if (d === 0) { try { localStorage.setItem(LS_SAVE, JSON.stringify({ sim: sim.serialize(), speed: S.speed, ml: S.ml, name: sim.cfg.name + ' day ' + Math.floor(sim.t) })); } catch (e) { /* ignore */ } finish(); } } },
        { l: '🏁 End now and see the result', v: () => '', a: (d) => { if (d === 0) { sim.over = sim.over || 'ended'; S.screen = 'play'; } } }]);
    }
    function potRows() {
      const sim = PB.sim; S.title = '🪴 ' + potLabel(PB.b); S.sim = sim; const r = [];
      if (!sim) r.push({ l: '🌱 Plant a seed', act: true, v: () => 'empty pot', a: (d) => { if (d === 0) { S.screen = 'setup'; S.sel = 0; setupRows(); } } });
      else {
        const ripe = sim.sites.filter(x => x.kind === 'ripe');
        r.push({ l: '🧺 Harvest', act: true, v: () => ripe.length ? ripe.length + ' ripe ' + sim.cfg.fruitName : 'nothing ripe yet', a: (d) => { if (d !== 0) return; if (!ripe.length) return say('Nothing is ripe yet'); let n = 0; for (const x of ripe.splice(0)) { const got = sim.pluck('site', x.id); if (!got || got.removed !== 'fruit') continue; n++; if (opts.onHarvest) opts.onHarvest(got.item, 1); else if (p && window.InventoryEngine) InventoryEngine.add(p, got.item, 1); } persist(PB); PB.sig = ''; potRows(); say('🧺 Harvested ' + n + ' × ' + sim.cfg.fruitName); } });
        r.push({ l: '🔧 Maintain', act: true, v: () => sim.cfg.name + ' - ' + sim.stage, a: (d) => { if (d === 0) { S.view = false; S.sim = sim; S.screen = 'play'; S.speed = 1; } } });
        r.push({ l: '👁 View', act: true, v: () => 'look only, no tools', a: (d) => { if (d === 0) { S.view = true; S.sim = sim; S.screen = 'play'; S.speed = 1; } } });
        r.push({ l: '🗑 Clear the pot', act: true, v: () => S.confirm ? 'press again to confirm' : 'removes the plant', a: (d) => { if (d !== 0) { S.confirm = false; return; } if (S.confirm) { clearPot(PB); S.confirm = false; S.sel = 0; S.sim = null; potRows(); say('Pot emptied'); } else S.confirm = true; } });
      }
      r.push({ l: 'Leave', act: true, v: () => '', a: (d) => { if (d === 0) finish(); } }); S.rows = r;
    }
    const CFG = [['growthRate', 'Growth rate', 0.2, 3, 0.1, 1], ['maxHeight', 'Height grown (m)', 0.3, 3, 0.1, 1], ['splitBio', 'Splits at (growth day)', 1, 10, 0.5, 1], ['leafBio', 'Leaves from', 2, 15, 0.5, 1], ['budBio', 'Buds from', 5, 40, 1, 0], ['budDays', 'Bud time (d)', 1, 20, 1, 0], ['flowerDays', 'Flower time (d)', 1, 20, 1, 0], ['fruitDays', 'Fruit ripening (d)', 2, 30, 1, 0], ['harvestDays', 'Harvest window (d)', 1, 30, 1, 0], ['tempMin', 'Best temp min', 5, 30, 1, 0], ['tempMax', 'Best temp max', 15, 40, 1, 0], ['light', 'Light needed', 0.2, 2, 0.1, 1], ['thirst', 'Thirst', 0.1, 1.5, 0.1, 1], ['leafSize', 'Leaf size (m)', 0.03, 0.3, 0.01, 2], ['leafDensity', 'Leaves per branch', 0.5, 5, 0.1, 1], ['maxSites', 'Max flowers / fruit', 2, 40, 1, 0], ['maxStems', 'Max branches', 6, 60, 2, 0], ['fruitSize', 'Fruit size (m)', 0.01, 0.12, 0.005, 3], ['bugRate', 'Bug chance', 0, 1.5, 0.05, 2]];
    const SHAPES = ['star', 'cup', 'bell'], FSHAPES = ['round', 'long'], COLS = ['#facc15', '#f8fafc', '#fbcfe8', '#f97316', '#a855f7', '#dc2626', '#b91c1c', '#3730a3', '#16a34a', '#fde047', '#22c55e', '#15803d'];
    function configRows() {
      const c = D.plants[S.cfgPlant]; S.title = '⚙ Plant config';
      const mdl = (k, label) => ({ l: label, v: () => c.models[k] || '(built-in shape)', a: (d) => { const l = [''].concat(voxIds()); c.models[k] = l[cyc(l, Math.max(0, l.indexOf(c.models[k] || '')), d || 1)]; saveData(); } });
      S.rows = [{ l: 'Plant', v: () => c.name, a: (d) => { S.cfgPlant = cyc(D.plants, S.cfgPlant, d || 1); configRows(); } }]
        .concat(CFG.map(f => ({ l: f[1], v: () => Number(c[f[0]]).toFixed(f[5]), a: (d) => { c[f[0]] = Math.round(clamp(c[f[0]] + d * f[4], f[2], f[3]) * 1000) / 1000; saveData(); } })),
          [{ l: 'Flower shape', v: () => c.flowerShape, a: (d) => { c.flowerShape = SHAPES[cyc(SHAPES, Math.max(0, SHAPES.indexOf(c.flowerShape)), d || 1)]; saveData(); } },
            { l: 'Flower colour', v: () => c.flowerColor, a: (d) => { c.flowerColor = COLS[cyc(COLS, Math.max(0, COLS.indexOf(c.flowerColor)), d || 1)]; saveData(); } },
            { l: 'Fruit shape', v: () => c.fruitShape, a: (d) => { c.fruitShape = FSHAPES[cyc(FSHAPES, Math.max(0, FSHAPES.indexOf(c.fruitShape)), d || 1)]; saveData(); } },
            { l: 'Fruit colour', v: () => c.fruitColor, a: (d) => { c.fruitColor = COLS[cyc(COLS, Math.max(0, COLS.indexOf(c.fruitColor)), d || 1)]; saveData(); } },
            mdl('leaf', 'Leaf 3D object'), mdl('flower', 'Flower 3D object'), mdl('fruit', 'Fruit 3D object'),
            { l: 'Pot 3D object (current pot)', v: () => D.pots[S.setup.pot].model || '(built-in shape)', a: (d) => { const l = [''].concat(voxIds()), po = D.pots[S.setup.pot]; po.model = l[cyc(l, Math.max(0, l.indexOf(po.model || '')), d || 1)]; saveData(); } },
            { l: 'Reset all configs to defaults', v: () => '', a: (d) => { if (d === 0) { try { localStorage.removeItem(LS_DATA); } catch (e) { /* none */ } load().then(() => { S.screen = 'setup'; S.sel = 0; setupRows(); }); } } },
            { l: '◀ Back', v: () => '', a: (d) => { if (d === 0) { S.screen = 'setup'; S.sel = 0; setupRows(); } } }]);
    }
    // ------------------------------------------------------------------ 3D projection
    const camOf = (sim) => { const H = Math.max(sim ? sim.height : 0.3, 0.4), sc = clamp(360 / (H + 0.35), 110, 520) * S.cam.zoom; return { sc, cy: H * 0.45, cyaw: Math.cos(S.cam.yaw), syaw: Math.sin(S.cam.yaw), cp: Math.cos(S.cam.pitch), sp: Math.sin(S.cam.pitch) }; };
    function proj(C, x, y, z) {
      const xr = x * C.cyaw + z * C.syaw, zr = -x * C.syaw + z * C.cyaw, yy = y - C.cy, yr = yy * C.cp - zr * C.sp, zd = yy * C.sp + zr * C.cp, f = 4 / (4 + zd);
      return { x: VW / 2 + xr * C.sc * f, y: 300 - yr * C.sc * f, z: zd, f };
    }
    function drawVox(C, id, pos, width, yaw, tintTo, tint) {
      const m = voxModel(id); if (!m) return false; const cs = width / Math.max(m.nx, m.nz, m.ny), cy = Math.cos(yaw), sy = Math.sin(yaw), pts = [];
      for (const v of m.v) { const lx = (v.x + 0.5 - m.nx / 2) * cs, lz = (v.z + 0.5 - m.nz / 2) * cs, ly = v.y * cs, X = lx * cy + lz * sy, Z = -lx * sy + lz * cy, q = proj(C, pos[0] + X, pos[1] + ly, pos[2] + Z); pts.push({ q, c: v.c }); }
      pts.sort((a, b) => b.q.z - a.q.z); for (const t of pts) { const sz = Math.max(2, cs * C.sc * t.q.f * 1.15); let r = t.c[0], g = t.c[1], b = t.c[2]; if (tintTo) { const k = clamp(tint, 0, 1), T = hex(tintTo); r += (T[0] - r) * k; g += (T[1] - g) * k; b += (T[2] - b) * k; } ctx.fillStyle = 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')'; ctx.fillRect(t.q.x - sz / 2, t.q.y - sz / 2, sz, sz); }
      return true;
    }
    const bugsAt = (q, id, amount, r) => { if (!(amount > 0)) return; const n = 2 + Math.round(amount * 5); ctx.fillStyle = '#0b0b0b'; for (let i = 0; i < n; i++) { const a = (id * 7.3 + i * 2.1) % 6.28, d = r * (0.4 + ((id * 13 + i * 5) % 10) / 12); ctx.beginPath(); ctx.arc(q.x + Math.cos(a) * d, q.y + Math.sin(a) * d, 2.4, 0, 7); ctx.fill(); } };
    function drawPlant(sim) {
      const C = camOf(sim), c = sim.cfg, pot = sim.pot, soil = sim.soil, draws = [];
      // ground + pot
      ctx.fillStyle = 'rgba(0,0,0,.25)'; const g0 = proj(C, 0, -0.3, 0); ctx.beginPath(); ctx.ellipse(g0.x, g0.y + 12, 150 * C.sc / 300, 40 * C.sc / 300 + 8, 0, 0, 7); ctx.fill();
      const rt = 0.08 + 0.07 * pot.rootSpace, rb = rt * 0.72, ph = 0.1 + 0.1 * pot.rootSpace;
      if (!pot.model || !drawVox(C, pot.model, [0, -ph, 0], rt * 2.3, 0, null, 0)) {
        const quads = []; for (let i = 0; i < 28; i++) { const a0 = i / 28 * 6.283, a1 = (i + 1) / 28 * 6.283, A = proj(C, Math.cos(a0) * rt, 0, Math.sin(a0) * rt), B = proj(C, Math.cos(a1) * rt, 0, Math.sin(a1) * rt), Cc = proj(C, Math.cos(a1) * rb, -ph, Math.sin(a1) * rb), Dd = proj(C, Math.cos(a0) * rb, -ph, Math.sin(a0) * rb); quads.push({ z: (A.z + B.z) / 2, A, B, C: Cc, D: Dd, sh: 0.55 + 0.45 * Math.cos(a0 - S.cam.yaw * 0 + 0.8) }); }
        quads.sort((a, b) => b.z - a.z); for (const q of quads) { ctx.fillStyle = mix(pot.color, '#000000', 0.45 - 0.4 * q.sh); ctx.beginPath(); ctx.moveTo(q.A.x, q.A.y); ctx.lineTo(q.B.x, q.B.y); ctx.lineTo(q.C.x, q.C.y); ctx.lineTo(q.D.x, q.D.y); ctx.fill(); }
      }
      const top = proj(C, 0, 0, 0); ctx.fillStyle = soil.color; ctx.beginPath(); ctx.ellipse(top.x, top.y, rt * 0.96 * C.sc * top.f, rt * 0.96 * C.sc * top.f * C.sp + 2, 0, 0, 7); ctx.fill();
      if (!sim.germinated) { ctx.fillStyle = '#e7d9b0'; ctx.beginPath(); ctx.ellipse(top.x, top.y, 4, 3, 0, 0, 7); ctx.fill(); return C; }
      // stems
      for (const s of sim.stems) { const b = sim.base(s), t = sim.tip(s), q0 = proj(C, b[0], b[1], b[2]), q1 = proj(C, t[0], t[1], t[2]); draws.push({ z: (q0.z + q1.z) / 2, f: () => { ctx.lineCap = 'round'; ctx.strokeStyle = mix(mix('#4d7c0f', '#78350f', clamp(s.order / 3, 0, 1) * 0.0 + s.age / 25), '#a16207', s.dry); ctx.lineWidth = Math.max(2, s.thick * C.sc * q0.f * 2.4); ctx.beginPath(); ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y); ctx.stroke(); if (s.cut) { ctx.fillStyle = '#d6b37a'; ctx.beginPath(); ctx.arc(q1.x, q1.y, Math.max(2, s.thick * C.sc * q1.f * 1.3), 0, 7); ctx.fill(); } bugsAt(q0, s.id, s.bugs, 10); } }); }
      for (const l of sim.leaves) {
        const pos = sim.leafPos(l), dir = [Math.cos(l.ang), 0.3, Math.sin(l.ang)], dl = Math.hypot(...dir), a = proj(C, pos[0], pos[1], pos[2]), tp = [pos[0] + dir[0] / dl * l.size, pos[1] + dir[1] / dl * l.size, pos[2] + dir[2] / dl * l.size], b = proj(C, tp[0], tp[1], tp[2]);
        draws.push({ z: (a.z + b.z) / 2, f: () => { const col = mix(mix(c.leafColor, '#14532d', clamp(l.age / 40, 0, 0.4)), l.dry >= 1 ? '#6b4423' : '#a16207', l.dry); if (c.models && c.models.leaf && drawVox(C, c.models.leaf, pos, l.size * 1.4, l.ang, '#92400e', l.dry)) { bugsAt(a, l.id, l.bugs, 8); return; } const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, mj = Math.max(3, Math.hypot(b.x - a.x, b.y - a.y) / 2); ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(mx, my, mj, Math.max(2, mj * 0.45), Math.atan2(b.y - a.y, b.x - a.x), 0, 7); ctx.fill(); bugsAt({ x: mx, y: my }, l.id, l.bugs, mj); } });
      }
      for (const x of sim.sites) {
        const pos = sim.sitePos(x), q = proj(C, pos[0], pos[1], pos[2]);
        draws.push({ z: q.z, f: () => {
          const R = x.size * 0.04 * C.sc * q.f;
          if (x.kind === 'bud') { ctx.fillStyle = mix(c.flowerColor, '#65a30d', 0.6); ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(2.5, R * 0.45), 0, 7); ctx.fill(); }
          else if (x.kind === 'flower') { if (c.models && c.models.flower && drawVox(C, c.models.flower, pos, 0.07 * x.size, x.ang, null, 0)) return; ctx.fillStyle = c.flowerColor; const sh = c.flowerShape; if (sh === 'bell') { ctx.beginPath(); ctx.moveTo(q.x - R * 0.5, q.y - R * 0.5); ctx.lineTo(q.x + R * 0.5, q.y - R * 0.5); ctx.lineTo(q.x + R * 0.8, q.y + R); ctx.lineTo(q.x - R * 0.8, q.y + R); ctx.fill(); } else { const n = 5; for (let i = 0; i < n; i++) { const a = i / n * 6.283 + x.ang; ctx.beginPath(); if (sh === 'star') { ctx.moveTo(q.x, q.y); ctx.lineTo(q.x + Math.cos(a - 0.35) * R, q.y + Math.sin(a - 0.35) * R); ctx.lineTo(q.x + Math.cos(a) * R * 1.5, q.y + Math.sin(a) * R * 1.5); ctx.lineTo(q.x + Math.cos(a + 0.35) * R, q.y + Math.sin(a + 0.35) * R); } else ctx.arc(q.x + Math.cos(a) * R * 0.7, q.y + Math.sin(a) * R * 0.7, R * 0.55, 0, 7); ctx.fill(); } ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(1.5, R * 0.3), 0, 7); ctx.fill(); } }
          else { // fruit
            const ripe = x.kind === 'ripe' ? 1 : x.kind === 'rotten' ? 0 : clamp((x.size - 0.15) / 0.85, 0, 1) * 0.55; const fs = c.fruitSize * x.size * C.sc * q.f; const col = x.kind === 'rotten' ? '#4b3b2a' : mix('#4ade80', c.fruitColor, ripe);
            if (c.models && c.models.fruit && drawVox(C, c.models.fruit, [pos[0], pos[1] - c.fruitSize, pos[2]], c.fruitSize * 2.4 * x.size, 0, x.kind === 'rotten' ? '#3f2f1f' : null, 0.8)) return;
            ctx.fillStyle = col; ctx.beginPath(); if (c.fruitShape === 'long') ctx.ellipse(q.x, q.y + fs * 1.4, Math.max(2, fs * 0.5), Math.max(3, fs * 1.6), 0, 0, 7); else ctx.arc(q.x, q.y + fs, Math.max(3, fs), 0, 7); ctx.fill(); if (x.kind === 'ripe') { ctx.strokeStyle = '#fde047'; ctx.lineWidth = 2; ctx.stroke(); }
          } } });
      }
      draws.sort((a, b) => b.z - a.z); for (const d of draws) d.f();
      return C;
    }
    // ---- pick the part under the crosshair
    function pick(sim, C) {
      const cx = S.cross.x, cy = S.cross.y; let best = null;
      const cand = (type, id, x, y, bias, extra) => { const d = Math.hypot(x - cx, y - cy) - bias; if (d < 28 && (!best || d < best.d)) best = Object.assign({ type, id, d, x, y }, extra); };
      for (const x of sim.sites) { const pos = sim.sitePos(x), q = proj(C, pos[0], pos[1], pos[2]); cand('site', x.id, q.x, q.y + (x.kind === 'fruit' || x.kind === 'ripe' || x.kind === 'rotten' ? c0(sim).fruitSize * C.sc * q.f : 0), 12, { kind: x.kind, pos }); }
      for (const l of sim.leaves) { const pos = sim.leafPos(l), q = proj(C, pos[0], pos[1], pos[2]); cand('leaf', l.id, q.x, q.y, 6, { pos, dry: l.dry, bugs: l.bugs }); }
      for (const s of sim.stems) {
        const b = sim.base(s), t = sim.tip(s), q0 = proj(C, b[0], b[1], b[2]), q1 = proj(C, t[0], t[1], t[2]), vx = q1.x - q0.x, vy = q1.y - q0.y, L2 = vx * vx + vy * vy || 1, u = clamp(((cx - q0.x) * vx + (cy - q0.y) * vy) / L2, 0, 1), px = q0.x + vx * u, py = q0.y + vy * u, d = Math.hypot(px - cx, py - cy) - 2;
        if (d < 18 && (!best || (best.type === 'stem' && d < best.d))) best = { type: 'stem', id: s.id, d, x: px, y: py, f: u, pos: sim.along(s, u), dry: s.dry, bugs: s.bugs };
      }
      return best;
    }
    const c0 = (sim) => sim.cfg;
    function useTool(sim, C, hit) {
      const tool = TOOLS[S.tool].id; if (S.view && tool !== 'spray') { say('View only - choose Maintain to use the tools'); return; } if (S.view) { say('View only'); return; }
      if (tool === 'water') { sim.water(S.ml); say('Watered ' + S.ml + ' ml' + (sim.waterLevel >= 0.999 ? ' - the pot overflowed!' : '')); S.spray = -1; return; }
      if (tool === 'spray') { S.spray = 0.6; if (hit) { const n = sim.spray(hit.pos[0], hit.pos[1], hit.pos[2], 0.22); say(n ? 'Sprayed ' + n + ' infested part' + (n > 1 ? 's' : '') : 'Nothing to spray there'); } else say('Aim at the plant'); return; }
      if (!hit) { say('Nothing there'); return; }
      if (hit.type === 'stem') { if (tool === 'pluck') return say('Use the pruners on branches'); const r = sim.cut(hit.id, hit.f); say(r && r.removed === 'branch' ? 'Branch removed - it may sprout round the cut' : r && r.removed === 'tip' ? 'Cut! New shoots may grow round it' : 'Too close to the tip'); return; }
      if (hit.type === 'leaf') { sim.pluck('leaf', hit.id); say('Leaf removed'); return; }
      const r = sim.pluck('site', hit.id); if (!r) return;
      if (r.removed === 'fruit') { if (opts.onHarvest) opts.onHarvest(r.item, 1); else if (p && window.InventoryEngine) InventoryEngine.add(p, r.item, 1); say('🧺 Harvested a ' + sim.cfg.fruitName + ' (' + Math.round(r.quality * 100) + '%)'); } else if (r.removed === 'unripe') say('Picked it too early!'); else say('Removed ' + r.removed);
    }
    // ------------------------------------------------------------------ drawing the rest
    const text = (t, x, y, size, col, al) => { ctx.font = '700 ' + size + 'px system-ui,sans-serif'; ctx.fillStyle = col || '#fff'; ctx.textAlign = al || 'left'; ctx.fillText(t, x, y); ctx.textAlign = 'left'; };
    const bar = (x, y, w, v, col, label) => { ctx.fillStyle = '#0f172a'; ctx.fillRect(x, y, w, 12); ctx.fillStyle = col; ctx.fillRect(x, y, w * clamp(v, 0, 1), 12); text(label, x + w + 8, y + 11, 13, '#e2e8f0'); };
    function bg(sim) {
      const a = sim ? sim.area : D.areas[S.setup.area], env = sim ? sim.env : { light: a.light };
      const lit = clamp(a.id === 'dark' ? 0.1 : (sim ? sim.env.day : 0.8) * 0.5 + 0.35, 0.1, 1); ctx.fillStyle = mix('#0b1220', a.id === 'sun' ? '#7dd3fc' : a.id === 'shade' ? '#64748b' : '#1e1b2e', lit); ctx.fillRect(0, 0, VW, VH); ctx.fillStyle = a.id === 'dark' ? '#17141f' : '#7c5a3a'; ctx.fillRect(0, GY, VW, VH - GY);
      if (a.id === 'sun' && sim && sim.env.day > 0) { ctx.fillStyle = 'rgba(253,224,71,' + (0.5 * sim.env.day) + ')'; ctx.beginPath(); ctx.arc(120 + 760 * ((sim.t % 1 - 0.25) / 0.5), 80 - 40 * Math.sin(Math.PI * (sim.t % 1 - 0.25) / 0.5), 28, 0, 7); ctx.fill(); }
    }
    function drawList() {
      ctx.fillStyle = 'rgba(2,6,23,.88)'; ctx.fillRect(120, 40, 760, 560); text(S.title, 500, 90, 30, '#fff', 'center');
      const n = S.rows.length, per = 11, start = clamp(S.sel - 5, 0, Math.max(0, n - per));
      for (let i = start; i < Math.min(n, start + per); i++) { const y = 145 + (i - start) * 38, r = S.rows[i]; if (i === S.sel) { ctx.fillStyle = 'rgba(250,204,21,.18)'; ctx.fillRect(140, y - 24, 720, 34); } text(r.l, 160, y, 19, i === S.sel ? '#fde047' : '#e2e8f0'); const v = r.v(); if (v !== '') text('◀ ' + v + ' ▶', 840, y, 17, '#fff', 'right'); }
      text('Up / Down choose  -  Left / Right change  -  X / Enter select  -  Circle / Esc ' + (S.screen === 'setup' ? 'leave' : 'back'), 500, 585, 14, '#94a3b8', 'center');
    }
    function drawHud(sim, C, hit) {
      ctx.fillStyle = 'rgba(15,23,42,.8)'; ctx.fillRect(0, 0, VW, 62);
      text('🌱 ' + sim.cfg.name + '  -  ' + sim.stage + '  -  day ' + (Math.floor(sim.t) + 1) + ' ' + String(Math.floor((sim.t % 1) * 24)).padStart(2, '0') + ':00', 12, 24, 17);
      text(sim.thermometer ? '🌡 ' + sim.env.temp.toFixed(1) + '°C' : '🌡 ? (add a thermometer)', 12, 50, 15, sim.thermometer ? '#fca5a5' : '#94a3b8'); text(sim.area.name, 210, 50, 15, '#cbd5e1');
      bar(330, 12, 110, sim.waterLevel, sim.waterLevel > 0.9 ? '#60a5fa' : sim.waterLevel < 0.3 ? '#ef4444' : '#38bdf8', 'water'); bar(330, 34, 110, sim.vigor, '#4ade80', 'vigor'); bar(520, 12, 110, sim.env.light, '#fde047', 'light'); bar(520, 34, 110, sim.health, '#f87171', 'health');
      text('Harvest ' + sim.harvested + (sim.lost ? '  (lost ' + sim.lost + ')' : ''), 720, 24, 17, '#fde047'); text('Speed ' + (S.speed ? S.speed + 'x' : 'paused'), 720, 50, 15, '#cbd5e1');
      const act = D.gadgets.filter(g => sim.gadgetOn(g.id)).map(g => g.icon).join(' '); text(act, 850, 50, 18);
      ctx.fillStyle = 'rgba(15,23,42,.8)'; ctx.fillRect(0, VH - 40, VW, 40); text(TOOLS.map((t, i) => (i === S.tool ? '[' + t.n + ']' : t.n)).join('   '), 12, VH - 14, 16, '#fde047'); text('Triangle: tool  Square: use  sticks: aim / turn  L2 R2: zoom  L1 R1: speed  Start: menu', VW - 12, VH - 14, 12, '#94a3b8', 'right');
      // crosshair
      ctx.strokeStyle = hit ? '#fde047' : '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(S.cross.x, S.cross.y, 14, 0, 7); ctx.moveTo(S.cross.x - 20, S.cross.y); ctx.lineTo(S.cross.x - 8, S.cross.y); ctx.moveTo(S.cross.x + 8, S.cross.y); ctx.lineTo(S.cross.x + 20, S.cross.y); ctx.stroke();
      if (hit) { const nm = hit.type === 'stem' ? 'Branch' : hit.type === 'leaf' ? 'Leaf' : ({ bud: 'Bud', flower: 'Flower', fruit: 'Unripe ' + sim.cfg.fruitName, ripe: 'Ripe ' + sim.cfg.fruitName + '!', rotten: 'Rotten ' + sim.cfg.fruitName })[hit.kind]; text(nm + (hit.bugs > 0 ? '  🐛 bugs' : '') + (hit.dry >= 1 ? '  (dry)' : hit.dry > 0.3 ? '  (drying)' : ''), S.cross.x + 22, S.cross.y - 12, 15, '#fde047'); if (hit.type === 'stem' && TOOLS[S.tool].id === 'prune') { ctx.strokeStyle = '#ef4444'; ctx.beginPath(); ctx.arc(hit.x, hit.y, 6, 0, 7); ctx.stroke(); } }
      if (S.spray > 0) { ctx.fillStyle = 'rgba(190,242,100,' + S.spray + ')'; for (let i = 0; i < 24; i++) { const a = Math.random() * 6.283, r = Math.random() * 40; ctx.fillRect(S.cross.x + Math.cos(a) * r, S.cross.y + Math.sin(a) * r, 3, 3); } }
      if (S.toastT > 0) text(S.toast, 500, 100, 19, '#fde047', 'center');
    }
    function drawEnd(sim) {
      ctx.fillStyle = 'rgba(2,6,23,.9)'; ctx.fillRect(220, 110, 560, 380); const why = { complete: 'The plant has finished', dead: 'The plant died', failed: 'The seed never sprouted', ended: 'You ended the game' }[sim.over] || '';
      text(why, 500, 170, 34, '#fff', 'center'); text('🧺 ' + sim.harvested + ' × ' + sim.cfg.fruitName, 500, 250, 44, '#fde047', 'center'); text('Quality ' + Math.round(sim.quality * 100) + '%   -   lost ' + sim.lost + '   -   ' + Math.floor(sim.t) + ' days', 500, 305, 20, '#cbd5e1', 'center');
      const rating = sim.harvested >= 20 ? 3 : sim.harvested >= 8 ? 2 : sim.harvested > 0 ? 1 : 0; text('★'.repeat(rating) + '☆'.repeat(3 - rating), 500, 365, 38, '#fde047', 'center'); text(PB ? 'X / Enter: back to the pot   -   Esc: leave' : 'X / Enter: new plant   -   Esc: leave', 500, 450, 17, '#94a3b8', 'center');
    }
    // ------------------------------------------------------------------ main loop
    try { const o = JSON.parse(localStorage.getItem(LS_SAVE) || 'null'); if (o && o.sim) S.saved = { name: o.name || 'saved plant' }; } catch (e) { S.saved = null; }
    closeCurrent = finish; setupRows(); curS = S; if (PB) { S.saved = null; setupRows(); S.screen = 'pot'; potRows(); }
    function listInput(inp, dt) {
      S.rep -= dt; const mv = (inp.up ? -1 : 0) + (inp.dn ? 1 : 0), hz = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
      if ((mv || hz) && S.rep <= 0) { S.rep = S.held ? 0.12 : 0.35; S.held = true; if (mv) S.sel = cyc(S.rows, S.sel, mv); if (hz) S.rows[S.sel].a(hz); } if (!mv && !hz) { S.rep = 0; S.held = false; }
      if (inp.eUse) { const r = S.rows[S.sel]; r.a(r.act || /^(▶|⏩|⚙|◀|💾|🏁|🪴|Leave|Reset)/.test(r.l) ? 0 : 1); }
    }
    function frame(now) {
      if (closed) return; if (!root.isConnected) { finish(); return; } const dt = Math.min(0.05, (now - last) / 1000); last = now; const inp = readInput(); if (now - t0 < 350) { raf = requestAnimationFrame(frame); return; } S.toastT -= dt; if (S.spray > 0) S.spray -= dt * 1.5; else if (S.spray < 0) S.spray = 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (S.screen === 'setup' || S.screen === 'config' || S.screen === 'pot') { bg(null); if (S.screen === 'config') { if (inp.eBack || inp.eMenu) { S.screen = 'setup'; S.sel = 0; setupRows(); } } else if (S.screen === 'setup' && PB && (inp.eBack || inp.eMenu)) { S.screen = 'pot'; S.sel = 0; potRows(); } else if (inp.eBack || inp.eMenu) { finish(); return; } listInput(inp, dt); drawList(); }
      else {
        const sim = S.sim; bg(sim);
        if (S.screen === 'menu') { if (inp.eBack || inp.eMenu) S.screen = 'play'; const keepSel = S.sel; listInput(inp, dt); if (S.screen === 'menu') { /* rows rebuild so labels stay live */ } }
        else if (sim.over) { if (inp.eUse) { if (PB) { if (sim.over === 'ended') sim.over = null; S.screen = 'pot'; S.sel = 0; potRows(); raf = requestAnimationFrame(frame); return; } S.sim = null; S.screen = 'setup'; S.sel = 0; setupRows(); raf = requestAnimationFrame(frame); return; } if (inp.eMenu || inp.eBack) { finish(); return; } }
        else {
          if (inp.eMenu || inp.eBack) { S.screen = 'menu'; S.sel = 0; menuRows(); }
          if (inp.eSlow || inp.eFast) { const l = [0, 1, 4, 16]; S.speed = l[clamp(l.indexOf(S.speed) + (inp.eFast ? 1 : -1), 0, 3)]; }
          if (inp.eTool) S.tool = (S.tool + 1) % TOOLS.length;
          S.cross.x = clamp(S.cross.x + inp.ax * 380 * dt, 20, VW - 20); S.cross.y = clamp(S.cross.y + inp.ay * 380 * dt, 70, VH - 50);
          S.cam.yaw += inp.rx * 1.8 * dt; S.cam.pitch = clamp(S.cam.pitch + inp.ry * 1.0 * dt, -0.15, 1.0); S.cam.zoom = clamp(S.cam.zoom * (1 + inp.zoom * 0.9 * dt), 0.5, 3);
          sim.step(dt * S.speed / ((D.settings && D.settings.dayLength) || 6));
        }
        const C = drawPlant(sim); if (S.screen === 'play' || sim.over) { const hit = sim.over ? null : pick(sim, C); if (S.screen === 'play' && !sim.over && inp.eUse) useTool(sim, C, hit); drawHud(sim, C, hit); if (sim.over) drawEnd(sim); } else drawHud(sim, C, null);
        if (S.screen === 'menu') drawList();
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return true;
  }
  window.Plants = { close: () => { if (activeFlag && closeCurrent) closeCurrent(); }, forgetAll, potRowsL3, pour, potTick, potLabel, potEntry, _state: () => curS, init: (c) => { CTX = c; }, open, load, active: () => activeFlag, data: () => D };
  load();
})();
