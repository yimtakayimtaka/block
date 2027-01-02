/* farm/game.js - farming in the world: the four tools and their areas, crops that grow at midnight, the farm vehicles and the Farm panel.
 * Rules are in farm/model.js; everything saved lives in the profile (SaveGame progress.farm). */
(function () {
  'use strict';
  const M = window.FarmModel, A = window.FarmArt, FILE = 'data/farmplants.json';
  let E = null, plants = [], byId = {}, loaded = false;
  const visuals = new Map(), overlays = new Map(), applied = new Set();
  let ctxSeen = null, blocksSeen = null, storeSeen = null, syncT = 0, saveT = 0, tip = null, rain = null, tmp = null;

  // ------------------------------------------------------------------ plants
  function setPlants(list) { plants = (list || []).filter((p) => p && p.id).map((p) => M.normalise(p)); byId = Object.fromEntries(plants.map((p) => [p.id, p])); clearVisuals(); }
  const raws = () => rawList;
  let rawList = [];
  function setRaw(list) { rawList = JSON.parse(JSON.stringify(list || [])); setPlants(rawList); }
  function load() {
    if (loaded) return; loaded = true;
    setRaw((window.FARM_FALLBACK || {}).plants);
    fetch(FILE, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && Array.isArray(j.plants)) setRaw(j.plants); }).catch(() => { /* opened from a file */ });
  }
  const plantOf = (id) => byId[id] || null;
  async function saveFile() {
    const body = JSON.stringify({ version: 1, plants: rawList }, null, 1);
    try { const r = await fetch(FILE, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }); if (r.ok) return 'saved'; } catch (e) { /* no dev server */ }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' })); a.download = 'farmplants.json'; document.body.appendChild(a); a.click(); a.remove();
    return 'downloaded';
  }

  // ------------------------------------------------------------------ the saved farm
  function store() {
    const d = window.SaveGame && SaveGame.get(), host = d ? (d.progress || (d.progress = {})) : (tmp || (tmp = {}));
    const s = host.farm || (host.farm = {});
    s.tiles = s.tiles || {}; s.sel = s.sel || {}; s.owned = s.owned || {}; s.luggage = s.luggage || {};
    return s;
  }
  const save = () => { saveT = saveT > 0 ? saveT : 1; };
  const flush = () => { saveT = 0; try { window.SaveGame && SaveGame.save(); } catch (e) { /* storage blocked */ } };
  const today = () => (window.SaveGame ? SaveGame.now().dayIndex : 0);
  const keyOf = (x, y, z) => E.ctxName() + '|' + x + ',' + y + ',' + z;
  const xyz = (k) => k.slice(k.lastIndexOf('|') + 1).split(',').map(Number);
  const toolLevel = (id) => (window.StoryGame ? StoryGame.toolLevel(id) : 1);
  const patternOf = (tool) => M.pattern(toolLevel(tool), store().sel[tool]);

  // ------------------------------------------------------------------ the world
  const defOf = (b) => (b && window.GameConfig && GameConfig.BLOCK_DEFS[b.type]) || null;
  const DECOR = ['short_grass', 'tall_grass'];
  // the ground tile of a column near the height of someone standing at refY
  function ground(x, z, refY) {
    for (let y = Math.round(refY); y >= Math.round(refY) - 3; y--) {
      const b = E.getBlock(x, y, z);
      if (!b || DECOR.includes(b.type)) continue;
      const d = defOf(b);
      if (M.isSoil(b.type) || M.TILLABLE.includes(b.type) || !d || d.solid) return { x, y, z, type: b.type };
    }
    return null;
  }
  function covered(k) {
    if (!k.startsWith(E.ctxName() + '|')) return false;
    const [x, y, z] = xyz(k);
    for (let h = y + 1; h <= y + 8; h++) { const d = defOf(E.getBlock(x, h, z)); if (d && d.solid) return true; }
    return false;
  }
  const soilType = (rec) => (rec.watered === today() ? M.WET : M.SOIL);
  function setSoil(x, y, z, type) { const b = E.getBlock(x, y, z); if (!b || b.type !== type) E.setBlock(x, y, z, type); }

  // apply one rules result to the tile
  function apply(at, res) {
    const s = store(), k = keyOf(at.x, at.y, at.z);
    s.tiles[k] = res.rec;
    if (res.op === 'till') for (let h = 1; h <= 2; h++) { const b = E.getBlock(at.x, at.y + h, at.z); if (b && DECOR.includes(b.type)) E.removeBlock(at.x, at.y + h, at.z); }
    setSoil(at.x, at.y, at.z, soilType(res.rec)); applied.add(k);
    refresh(k); save();
  }
  function recordOf(at) { const s = store(); return s.tiles[keyOf(at.x, at.y, at.z)] || null; }

  // ------------------------------------------------------------------ what is in your hand
  function toolOf(p) {
    if (p.selectedEmpty) return 'hand';
    const it = E.equipped(p), id = it && it.id;
    if (!id || id === 'punch') return 'hand';
    return M.TOOLS[id] ? id : null;
  }
  const usable = (p) => E && !E.isEdit() && E.isPlaying() && !p.uiOpen && !p.drivingCarId && !p.possessing;
  function cellsOf(p, tool) {
    const pat = tool === 'hand' ? 'single' : patternOf(tool).id;
    return M.cellsFor(pat, p.pos.x, p.pos.z, p.yaw || 0).map((c) => ground(c.x, c.z, p.pos.y - 0.5) || { x: c.x, z: c.z, y: Math.round(p.pos.y) - 1, type: null });
  }
  const seedCount = (p, plant) => (plant && window.InventoryEngine ? InventoryEngine.count(p, plant.seed) : 0);
  function seedFor(p) {
    const s = store();
    let pl = plantOf(s.seed);
    if (!pl || !seedCount(p, pl)) pl = plants.find((q) => seedCount(p, q) > 0) || pl || plants[0];
    return pl;
  }
  function plan(p, tool) {
    const seed = tool === 'seed_bag' ? seedFor(p) : null, ctx = { day: today() };
    return cellsOf(p, tool).map((at) => {
      const rec = at.type ? recordOf(at) : null;
      const res = at.type ? M.act(tool, at.type, rec, rec && rec.plant && tool !== 'seed_bag' ? plantOf(rec.plant) : seed, ctx) : null;
      return { at, rec, res };
    });
  }
  const give = (p, gives) => gives.map((g) => { window.InventoryEngine && InventoryEngine.add(p, g.item, g.qty); const i = window.InventoryEngine && InventoryEngine.info(g.item); return g.qty + ' ' + ((i && i.name) || g.item); }).join(', ');

  // Square. Returns true when farming dealt with the press.
  function use(p) {
    if (!E || !p || !usable(p)) return false;
    const tool = toolOf(p); if (!tool) return false;
    // facing a vehicle you can get into: □ gets in, whatever is in your hand
    const car = E.nearCar(p);
    if (car && (car.pos.x - p.pos.x) * Math.sin(p.yaw || 0) + (car.pos.z - p.pos.z) * Math.cos(p.yaw || 0) > 0) return false;
    const list = plan(p, tool), hits = list.filter((c) => c.res && c.res.op), no = list.find((c) => c.res && c.res.refuse);
    // the scythe still cuts grass and fights, and empty hands still punch, when there is no crop to deal with
    if ((tool === 'hand' || tool === 'scythe') && !hits.length && !no) return false;
    const now = performance.now(); if (now - (p._farmed || 0) < 350) return true; p._farmed = now;
    if (!hits.length) {
      if (no) E.toast(p, no.res.refuse);
      else if (tool === 'seed_bag') { const pl = seedFor(p); E.toast(p, !seedCount(p, pl) ? 'No seeds: get some in the 🌾 Farm panel' : 'Seeds go on empty tilled soil (use the hoe first)'); }
      else { E.swing(p); E.toast(p, tool === 'hoe' ? 'Nothing to hoe there' : 'Nothing there needs water'); }
      return true;
    }
    E.swing(p);
    let done = 0; const got = {}; let note = '';
    for (const c of hits) {
      if (c.res.op === 'plant') { const pl = plantOf(c.res.rec.plant); if (!window.InventoryEngine || !InventoryEngine.remove(p, pl.seed, 1)) break; }
      apply(c.at, c.res); done++;
      for (const g of c.res.gives || []) got[g.item] = (got[g.item] || 0) + g.qty;
      if (c.res.note) note = c.res.note;
      if (c.res.op === 'water') E.burst('floor_splash', { x: c.at.x, y: c.at.y + 0.6, z: c.at.z });
      else if (c.res.op !== 'plant') E.burst('block_break', { x: c.at.x, y: c.at.y + 0.6, z: c.at.z });
    }
    const gives = Object.keys(got).map((item) => ({ item, qty: got[item] }));
    const word = { till: 'Tilled', untill: 'Pulled up', plant: 'Planted', water: 'Watered', cut: 'Cut down', clear: 'Cleared', harvest: 'Harvested' }[hits[0].res.op];
    if (done) E.toast(p, gives.length ? '🧺 ' + give(p, gives) + (note ? ' · ' + note : '') : word + ' ' + done + ' tile' + (done > 1 ? 's' : '') + (hits[0].res.op === 'plant' ? ' with ' + plantOf(hits[0].res.rec.plant).name : ''));
    return true;
  }
  // Triangle: next unlocked area; for the seed bag, after the last area comes the next kind of seed you carry
  function cycle(p) {
    if (!E || !p || !usable(p)) return false;
    const tool = toolOf(p); if (!tool || tool === 'hand') return false;
    const now = performance.now(); if (now - (p._farmCycle || 0) < 220) return true; p._farmCycle = now;
    const s = store(), list = M.unlocked(toolLevel(tool)), i = list.findIndex((l) => l.id === patternOf(tool).id);
    const next = list[(i + 1) % list.length];
    s.sel[tool] = next.id;
    let extra = '';
    if (tool === 'seed_bag' && i === list.length - 1) {
      const have = plants.filter((q) => seedCount(p, q) > 0);
      if (have.length) { const cur = seedFor(p), pl = have[(have.indexOf(cur) + 1) % have.length]; s.seed = pl.id; extra = ' · ' + pl.icon + ' ' + pl.name + ' seeds'; }
    }
    save();
    E.toast(p, M.TOOLS[tool] + ': ' + next.name + extra + (list.length === 1 && !extra ? ' (upgrade it in the 🌾 Farm panel for bigger areas)' : ''));
    return true;
  }
  // fuel poured on crops kills them
  function poison(pos, radius) {
    if (!E) return;
    const r = Math.max(0.45, radius || 0.45);
    for (let x = Math.round(pos.x - r); x <= Math.round(pos.x + r); x++) for (let z = Math.round(pos.z - r); z <= Math.round(pos.z + r); z++) {
      const at = ground(x, z, pos.y), rec = at && recordOf(at); if (!rec || !rec.plant || rec.dead) continue;
      rec.dead = true; rec.ripe = false; rec.why = 'fuel on it'; refresh(keyOf(at.x, at.y, at.z)); save();
    }
  }
  // water from a bucket, a balloon or a water arrow
  function splash(pos, radius) {
    if (!E) return;
    const r = Math.max(0.45, radius || 0.45), ctx = { day: today() };
    for (let x = Math.round(pos.x - r); x <= Math.round(pos.x + r); x++) for (let z = Math.round(pos.z - r); z <= Math.round(pos.z + r); z++) {
      if (Math.hypot(x - pos.x, z - pos.z) > r + 0.3) continue;
      const at = ground(x, z, pos.y); if (!at) continue;
      const rec = recordOf(at); if (!rec || !rec.plant) continue;
      const res = M.act('watering_can', at.type, rec, plantOf(rec.plant), ctx); if (res && res.op) apply(at, res);
    }
  }

  // ------------------------------------------------------------------ plants on screen
  function refresh(k) {
    const rec = store().tiles[k], here = k.startsWith(E.ctxName() + '|');
    const p = rec && rec.plant && plantOf(rec.plant);
    const sig = p && here ? p.id + '|' + (rec.ripe ? 'r' : rec.stage) + (rec.dead ? 'd' : '') : '';
    let v = visuals.get(k);
    if (v && v.sig === sig && v.g.parent === E.scene()) return;
    if (v) { A.dispose(v.g); visuals.delete(k); }
    if (!sig || !E.getBlock(...xyz(k))) return;
    const [x, y, z] = xyz(k), g = A.build(rec, p);
    g.position.set(x, y + 0.5, z); g.rotation.y = ((x * 7 + z * 13) % 8) * Math.PI / 4;
    E.scene().add(g); visuals.set(k, { g, sig });
  }
  function clearVisuals() { for (const v of visuals.values()) A.dispose(v.g); visuals.clear(); }
  // keep the level and the saved farm in step (level loaded, profile changed, block replaced by something else)
  function sync() {
    const s = store(), name = E.ctxName(), blocks = E.blocks(), day = today();
    if (name !== ctxSeen || blocks !== blocksSeen || s !== storeSeen) { ctxSeen = name; blocksSeen = blocks; storeSeen = s; applied.clear(); clearVisuals(); }
    for (const k in s.tiles) {
      if (!k.startsWith(name + '|')) continue;
      const rec = s.tiles[k], [x, y, z] = xyz(k), b = E.getBlock(x, y, z);
      if (!b) continue;
      if (!M.isSoil(b.type) && !(M.TILLABLE.includes(b.type) && !applied.has(k))) { delete s.tiles[k]; save(); refresh(k); continue; }
      const want = rec.watered === day ? M.WET : M.SOIL;
      if (b.type !== want) E.setBlock(x, y, z, want);
      applied.add(k); refresh(k);
    }
    for (const [k, v] of [...visuals]) if (!s.tiles[k]) { A.dispose(v.g); visuals.delete(k); }
  }
  // once a day at midnight: every plant is looked at, on every level
  function midnight(p0) {
    const s = store(), day = today();
    if (s.day === day) return;
    if (s.day === undefined || day < s.day) { s.day = day; save(); return; }
    const before = Object.values(s.tiles).map((r) => ({ r, stage: r.stage, ripe: r.ripe, dead: r.dead }));
    M.advance(s, day, plantOf, covered);
    let grew = 0, ripe = 0, died = 0, poorly = 0;
    for (const b of before) { const r = b.r; if (!r.plant) continue; if (r.dead && !b.dead) died++; else if (r.ripe && !b.ripe) ripe++; else if (r.stage !== b.stage) grew++; if (!r.dead && r.bad) poorly++; }
    const bits = [grew && grew + ' grew', ripe && ripe + ' ready to harvest', poorly && poorly + ' struggling', died && died + ' dried out'].filter(Boolean);
    if (before.some((b) => b.r.plant) && p0) E.toast(p0, '🌅 A new day' + (M.weather(day).rain ? ', raining' : '') + (bits.length ? ': ' + bits.join(', ') : ''));
    sync(); flush();
  }

  // ------------------------------------------------------------------ outlines of the tiles a tool will touch
  function frame(cells) {
    const g = new THREE.Group(), mats = [new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95, depthWrite: false }), new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.45, depthWrite: false })];
    for (const c of cells) {
      const m = mats[c.on ? 0 : 1];
      for (const [dx, dz, w, d] of [[0, 0.45, 0.96, 0.06], [0, -0.45, 0.96, 0.06], [0.45, 0, 0.06, 0.84], [-0.45, 0, 0.06, 0.84]]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), m); bar.position.set(c.x + dx, c.y + 0.56, c.z + dz); g.add(bar);
      }
    }
    g.userData.mats = mats;
    return g;
  }
  function hideFrame(id) { const o = overlays.get(id); if (!o) return; o.g.parent && o.g.parent.remove(o.g); o.g.traverse((m) => m.geometry && m.geometry.dispose()); o.g.userData.mats.forEach((m) => m.dispose()); overlays.delete(id); }
  function outlines() {
    const lines = [];
    for (const p of E.players()) {
      const tool = usable(p) ? toolOf(p) : null;
      if (tool && tool !== 'hand') {
        const list = plan(p, tool).map((c) => ({ x: c.at.x, y: c.at.y, z: c.at.z, on: !!(c.res && c.res.op) }));
        const sig = list.map((c) => c.x + ',' + c.y + ',' + c.z + (c.on ? '+' : '')).join(';'), o = overlays.get(p.id);
        if (!o || o.sig !== sig || o.g.parent !== E.scene()) { hideFrame(p.id); const g = frame(list); E.scene().add(g); overlays.set(p.id, { g, sig }); }
      } else hideFrame(p.id);
      if (tool) {
        const front = M.cellsFor('single', p.pos.x, p.pos.z, p.yaw || 0)[0], at = ground(front.x, front.z, p.pos.y - 0.5), rec = at && recordOf(at);
        let text = rec && rec.plant ? M.describe(rec, plantOf(rec.plant), today()) : '';
        if (tool === 'seed_bag') { const pl = seedFor(p); text = pl.icon + ' ' + pl.name + ' seeds × ' + seedCount(p, pl) + (text ? ' — ' + text : ''); }
        if (tool !== 'hand') text = M.TOOLS[tool] + ' · ' + patternOf(tool).name + (text ? ' — ' + text : '');
        if (text) lines.push((E.players().length > 1 ? 'P' + (p.id + 1) + ' ' : '') + text);
      }
    }
    label(lines.join('<br>'));
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function label(html) {
    if (!tip) {
      if (!html) return;
      tip = document.createElement('div'); tip.id = 'farm-tip';
      tip.style.cssText = 'position:fixed;left:50%;top:44px;transform:translateX(-50%);z-index:34;max-width:90vw;width:max-content;text-align:center;padding:4px 12px;border-radius:10px;background:rgba(2,6,23,.72);color:#ecfccb;font:600 12px system-ui,sans-serif;pointer-events:none';
      document.body.appendChild(tip);
    }
    if (tip._h !== html) { tip._h = html; tip.innerHTML = html.split('<br>').map(esc).join('<br>'); tip.style.display = html ? 'block' : 'none'; }
  }

  // ------------------------------------------------------------------ rain
  function weatherShow(dt, on) {
    const wet = on && M.weather(today()).rain && [...applied].length > 0, p = E.players()[0];
    if (!wet || !p) { if (rain && rain.parent) rain.parent.remove(rain); return; }
    if (!rain) {
      rain = new THREE.Group();
      const geo = new THREE.BoxGeometry(0.02, 0.45, 0.02), mat = new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.55, depthWrite: false });
      for (let i = 0; i < 220; i++) { const d = new THREE.Mesh(geo, mat); d.position.set(Math.random() * 24 - 12, Math.random() * 10, Math.random() * 24 - 12); rain.add(d); }
    }
    if (rain.parent !== E.scene()) E.scene().add(rain);
    rain.position.set(p.pos.x, p.pos.y - 1, p.pos.z);
    for (const d of rain.children) { d.position.y -= dt * 11; if (d.position.y < 0) d.position.y += 10; }
  }

  // ------------------------------------------------------------------ farm vehicles work the strip behind them
  const VEHICLES = [{ id: 'farm_tractor', price: 50, what: 'tills the strip behind it' }, { id: 'farm_sprayer', price: 75, what: 'waters the strip behind it' }, { id: 'farm_harvester', price: 100, what: 'harvests ripe crops behind it into its storage' }];
  function behind(car, def) {
    const s = car.scale || 1, fx = Math.sin(car.yaw), fz = Math.cos(car.yaw), half = Math.floor((def.farmWidth || 3) / 2), out = new Map();
    for (const back of [(def.dims.hl + 0.4) * s, (def.dims.hl + 1.1) * s]) for (let i = -half; i <= half; i += 0.5) {
      const x = Math.round(car.pos.x - fx * back + fz * i), z = Math.round(car.pos.z - fz * back - fx * i);
      out.set(x + ',' + z, { x, z });
    }
    return [...out.values()];
  }
  const room = (car, def) => def.luggage - Object.entries(car.luggage || {}).reduce((a, [id, n]) => a + (id === 'coin' ? 0 : n), 0);
  function vehicleWork(dt) {
    const s = store(), ctx = { day: today() };
    for (const car of E.cars()) {
      const def = window.Vehicles && Vehicles.get(car.kind); if (!def || !def.farm) continue;
      car.luggage = car.luggage || {};
      if (car._farmMine) s.luggage[car.kind] = car.luggage;
      if ((car.driverId === null || car.driverId === undefined) || Math.abs(car.speed || 0) < 0.4) continue;
      const driver = E.players().find((p) => p.id === car.driverId);
      for (const c of behind(car, def)) {
        const at = ground(c.x, c.z, car.pos.y); if (!at) continue;
        const rec = recordOf(at), res = M.vehicleAct(def.farm, at.type, rec, rec && rec.plant ? plantOf(rec.plant) : null, ctx);
        if (!res || !res.op) continue;
        if (res.op === 'harvest') {
          const n = res.gives.reduce((a, g) => a + g.qty, 0);
          if (room(car, def) < n) { if (driver && performance.now() - (car._fullAt || 0) > 4000) { car._fullAt = performance.now(); E.toast(driver, def.name + ' is full: get out and press △ to unload'); } continue; }
          for (const g of res.gives) car.luggage[g.item] = (car.luggage[g.item] || 0) + g.qty;
        }
        apply(at, res);
      }
    }
  }
  // bring the vehicle in front of the player (there is one of each)
  function call(p, id) {
    const s = store(), def = window.Vehicles && Vehicles.get(id); if (!def || !s.owned[id]) return false;
    const yaw = p.yaw || 0, pos = { x: p.pos.x + Math.sin(yaw) * 2.9, y: p.pos.y, z: p.pos.z + Math.cos(yaw) * 2.9 };
    let car = E.cars().find((c) => c.kind === id);
    if (car) {
      if (car.driverId !== null && car.driverId !== undefined) { E.toast(p, def.name + ' is being driven'); return false; }
      E.moveCar(car, pos, yaw);
    } else {
      car = E.spawnVehicle(id, pos, yaw);
      if (!car) return false;
      car.luggage = Object.assign({}, s.luggage[id] || {});
    }
    car._farmMine = true; s.luggage[id] = car.luggage; save();
    E.toast(p, def.icon + ' ' + def.name + ' is in front of you: □ to get in');
    return true;
  }

  // ------------------------------------------------------------------ the Farm panel (actions, so they can be tested without the DOM)
  const TOOL_IDS = Object.keys(M.TOOLS);
  const coins = (p) => (window.InventoryEngine ? InventoryEngine.count(p, 'coin') : 0);
  const pay = (p, n) => n <= 0 || (window.InventoryEngine && InventoryEngine.remove(p, 'coin', n));
  function produce() { const ids = new Set(); for (const pl of plants) for (const g of pl.harvest.gives) if (!plants.some((q) => q.seed === g.item)) ids.add(g.item); return [...ids]; }
  function panelAction(p, what, id) {
    const s = store(), IE = window.InventoryEngine; if (!IE) return '';
    if (what === 'kit') {
      const missing = TOOL_IDS.filter((t) => !IE.count(p, t)); missing.forEach((t) => IE.add(p, t, 1));
      let seeds = '';
      if (!s.starter) { s.starter = true; for (const [pl, n] of [['wheat', 6], ['carrot', 4], ['tomato', 3]]) if (plantOf(pl)) IE.add(p, plantOf(pl).seed, n); seeds = ' and some starter seeds'; }
      flush(); return missing.length || seeds ? 'You have the farm tools' + seeds : 'You already have all the farm tools';
    }
    if (what === 'upgrade') {
      const n = toolLevel(id), next = M.LEVELS[n]; if (!next) return 'Already at the top level';
      if (!pay(p, next.cost)) return 'Not enough coins';
      window.StoryGame && StoryGame.upgrade(id, n + 1); s.sel[id] = next.id; flush();
      return M.TOOLS[id] + ' upgraded: ' + next.name;
    }
    if (what === 'seed') { s.seed = id; flush(); return plantOf(id).name + ' seeds chosen'; }
    if (what === 'buy') { const pl = plantOf(id); if (!pay(p, pl.price * 5)) return 'Not enough coins'; IE.add(p, pl.seed, 5); s.seed = id; flush(); return 'Bought 5 ' + pl.name + ' seeds'; }
    if (what === 'sell') {
      let total = 0;
      for (const item of produce()) { const n = IE.count(p, item), i = IE.info(item); if (n && i && IE.remove(p, item, n)) total += n * (i.value || 1); }
      if (total) IE.add(p, 'coin', total);
      flush(); return total ? 'Sold your crops for ' + total + ' coins' : 'You have no crops to sell';
    }
    if (what === 'vehicle') {
      if (!s.owned[id]) { const v = VEHICLES.find((q) => q.id === id); if (!pay(p, v.price)) return 'Not enough coins'; s.owned[id] = true; flush(); }
      return call(p, id) ? 'close' : '';
    }
    if (what === 'sleep') {
      if (!window.SaveGame) return '';
      const t = (today() + 1) * 86400 + 6 * 3600, q = SaveGame.parts ? SaveGame.parts(t) : null;
      if (q) SaveGame.setTime(q.season, q.day, q.hour, 0, q.year); else SaveGame.get().clock.t = t;
      midnight(null); flush();
      return 'Good morning' + (M.weather(today()).rain ? ': it is raining today' : '');
    }
    return '';
  }
  const BTN = 'cursor:pointer;border:1px solid #64748b;border-radius:10px;padding:6px 12px;color:#fff;font:800 13px system-ui,sans-serif;background:#15803d';
  function panelEl() {
    let el = document.getElementById('modal-farm');
    if (el) return el;
    const css = document.createElement('style');
    css.textContent = '#modal-farm.hidden{display:none!important}#modal-farm.flex{display:flex}#modal-farm button:focus,#modal-farm button.joypad-focus{outline:3px solid #facc15}';
    document.head.appendChild(css);
    el = document.createElement('div'); el.id = 'modal-farm'; el.className = 'hidden';
    el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(2,6,23,.93);align-items:flex-start;justify-content:center;overflow:auto';
    document.body.appendChild(el);
    return el;
  }
  let note = '';
  function render() {
    const el = panelEl(), p = E.players()[0], s = store(), w = M.weather(today());
    const b = (act, id, text, bg) => '<button type="button" data-act="' + act + '" data-id="' + esc(id || '') + '" style="' + BTN + (bg ? ';background:' + bg : '') + '">' + text + '</button>';
    const card = (title, body) => '<div style="background:#1e293b;border:1px solid #475569;border-radius:12px;padding:10px 12px;margin-top:10px"><b style="font:900 15px system-ui;color:#bef264">' + title + '</b>' + body + '</div>';
    const row = (left, right) => '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap"><span style="font-size:12px;color:#e2e8f0">' + left + '</span><span style="display:flex;gap:6px">' + right + '</span></div>';
    const tools = TOOL_IDS.map((t) => { const n = Math.min(M.LEVELS.length, toolLevel(t)), next = M.LEVELS[n]; return row('<b>' + M.TOOLS[t] + '</b> level ' + n + ' of ' + M.LEVELS.length + ' · ' + M.LEVELS[n - 1].name, next ? b('upgrade', t, 'Upgrade: ' + next.name + ' (' + next.cost + ' 🪙)', '#1d4ed8') : '<span style="font-size:12px">Top level</span>'); }).join('');
    const seeds = plants.map((pl) => row('<b>' + pl.icon + ' ' + esc(pl.name) + '</b> · you have ' + seedCount(p, pl) + ' · ' + esc(pl.seasons.join(', ')) + ' · ' + M.growDays(pl) + ' days · ' + (pl.harvest.tool === 'hand' ? 'picked' : 'scythe') + (pl.seasons.includes(w.season) ? '' : ' · <span style="color:#fca5a5">wrong season now</span>'),
      b('seed', pl.id, seedFor(p) === pl ? '✓ In the bag' : 'Use', '#334155') + b('buy', pl.id, 'Buy 5 (' + pl.price * 5 + ' 🪙)'))).join('');
    const veh = VEHICLES.map((v) => { const d = window.Vehicles && Vehicles.get(v.id); return d ? row('<b>' + d.icon + ' ' + esc(d.name) + '</b> · ' + v.what, b('vehicle', v.id, s.owned[v.id] ? 'Bring it here' : 'Buy (' + v.price + ' 🪙)', s.owned[v.id] ? '#15803d' : '#1d4ed8')) : ''; }).join('');
    const mine = Object.entries(s.tiles).filter(([k]) => k.startsWith(E.ctxName() + '|')).map(([, r]) => r);
    el.innerHTML = '<div style="width:min(760px,94vw);margin:26px 0;color:#fff;font-family:system-ui,sans-serif">' +
      '<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="font:900 26px system-ui;color:#bef264">🌾 Farm</h2>' + b('close', '', 'Close', '#7f1d1d') + '</div>' +
      '<div style="font-size:13px;color:#cbd5e1">' + w.season + ' · ' + (w.rain ? '🌧 rain' : '☀ dry') + ' · ' + w.temp + '°C · 🪙 ' + coins(p) + ' · here: ' + mine.length + ' tilled, ' + mine.filter((r) => r.plant && !r.dead).length + ' growing, ' + mine.filter((r) => r.ripe).length + ' ready</div>' +
      (note ? '<div style="margin-top:6px;font-weight:800;color:#facc15">' + esc(note) + '</div>' : '') +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' + b('kit', '', 'Get farm tools') + b('sleep', '', '😴 Sleep till morning', '#4338ca') + b('sell', '', 'Sell all crops', '#b45309') + '</div>' +
      '<div style="font-size:12px;color:#94a3b8;margin-top:6px">Hoe grass into soil, sow with the seed bag, water every day. Plants grow at midnight. □ uses the tool on the outlined tiles, △ changes the area. Pick ripe crops with empty hands.</div>' +
      card('Tool upgrades', tools) + card('Seeds', seeds) + card('Farm vehicles (they need room to drive)', veh) + '</div>';
    el.onclick = (e) => {
      const t = e.target.closest('[data-act]'); if (!t) return;
      const act = t.dataset.act, id = t.dataset.id;
      if (act === 'close') { close(); return; }
      const msg = panelAction(E.players()[0], act, id);
      if (msg === 'close') { close(); return; }
      note = msg; render();
      const again = el.querySelector('[data-act="' + act + '"][data-id="' + id + '"]'); again && again.focus();
    };
  }
  function open() {
    if (!E) return false;
    if (!E.isPlaying() || E.isEdit()) { E.toast(E.players()[0], 'Start playing a level to farm'); return false; }
    load(); note = ''; const el = panelEl(); render();
    if (window.UIEngine?.openModal) window.UIEngine.openModal('modal-farm'); else el.classList.replace('hidden', 'flex');
    return true;
  }
  function close() {
    const el = document.getElementById('modal-farm');
    if (!el || el.classList.contains('hidden')) return;
    if (window.UIEngine?.closeModal) window.UIEngine.closeModal('modal-farm');
    el.classList.add('hidden'); el.classList.remove('flex');
  }

  // ------------------------------------------------------------------ per frame
  function tick(dt, playing) {
    if (!E) return;
    const on = playing && !E.isEdit() && !(window.Jobs && Jobs.active && Jobs.active()) && !(window.Minis && Minis.active && Minis.active());
    if (!on) { for (const id of [...overlays.keys()]) hideFrame(id); label(''); clearVisuals(); ctxSeen = null; weatherShow(dt, false); return; }
    midnight(E.players()[0]);
    syncT -= dt; if (syncT <= 0 || E.ctxName() !== ctxSeen) { syncT = 0.5; sync(); }
    vehicleWork(dt); outlines(); weatherShow(dt, true);
    if (saveT > 0) { saveT -= dt; if (saveT <= 0) flush(); }
  }

  window.Farm = {
    init(env) { E = env; load(); }, tick, use, cycle, splash, poison, open, close, store, panelAction, call,
    plants: () => plants, plant: plantOf, raws, setRaw, saveFile
  };
})();
