/* LifeGame (update 41) - life cycles and pets in the running game. Rules: lifecycle.js and pets.js.
 * Pets follow their owner. Face a pet (or a Grow Plot) and press Square for its menu.
 * Everything that grows is saved in the player profile (SaveGame progress.life) and runs on the game clock. */
(function () {
  'use strict';
  const L = window.LifeCycle, P = window.PetRules, OV = 'bf3d_lifecycles_v1', MAX_PETS = 5;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  let E = null, cycles = clone((window.LIFECYCLE_FALLBACK || { cycles: [] }).cycles);
  const petViews = new Map(), plotViews = new Map(), offers = [];
  let acc = 0, alerts = new Set();

  // ------------------------------------------------------------------ definitions
  async function load() {
    let list = null;
    try { const j = JSON.parse(localStorage.getItem(OV) || 'null'); if (j && Array.isArray(j.cycles)) list = j.cycles; } catch (e) { /* ignore */ }
    if (!list) { try { const r = await fetch('data/lifecycles.json', { cache: 'no-store' }); if (r.ok) list = (await r.json()).cycles; } catch (e) { /* file:// */ } }
    if (list) cycles = list;
  }
  async function save() {
    const body = JSON.stringify({ version: 1, cycles }, null, 1);
    try { const r = await fetch('data/lifecycles.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }); if (r.ok) { try { localStorage.removeItem(OV); } catch (e) { /* ignore */ } return 'file'; } } catch (e) { /* no dev server */ }
    try { localStorage.setItem(OV, body); } catch (e) { /* storage full */ }
    return 'local';
  }
  function exportFile() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, cycles }, null, 1)], { type: 'application/json' })); a.download = 'lifecycles.json'; document.body.appendChild(a); a.click(); a.remove(); }
  const cycleOf = (id) => cycles.find(c => c.id === id) || null;

  // ------------------------------------------------------------------ saved things
  const now = () => (window.SaveGame ? SaveGame.get().clock.t : performance.now() / 1000);
  function store() {
    const pr = window.SaveGame ? SaveGame.get().progress : (store.mem || (store.mem = {}));
    const s = pr.life || (pr.life = {}); s.pets = s.pets || []; s.plots = s.plots || {}; s.seq = s.seq || 1;
    return s;
  }
  const persist = () => window.SaveGame && SaveGame.save && SaveGame.save();
  const toast = (ownerId, m) => { const p = E && E.players().find(q => q && q.id === ownerId); if (p) E.toast(p, m); };
  const itemName = (id) => { const i = window.InventoryEngine && InventoryEngine.info(id); return (i && i.name) || String(id).replace(/_/g, ' '); };
  const stageFor = (thing) => { const c = thing.life && cycleOf(thing.life.cycle); return c ? { c, s: L.stageOf(c, thing.life.stage) } : { c: null, s: null }; };

  // ------------------------------------------------------------------ models
  function shape(name) {
    const g = new THREE.Group();
    const add = (geo, color, x, y, z, sx, sy, sz) => { const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color })); m.position.set(x, y, z); if (sx) m.scale.set(sx, sy, sz); g.add(m); return m; };
    const ball = (r) => new THREE.SphereGeometry(r, 10, 8), stick = (r, h) => new THREE.CylinderGeometry(r, r * 1.2, h, 6);
    if (name === 'egg') add(ball(0.16), 0xfef3c7, 0, 0.2, 0, 1, 1.35, 1);
    else if (name === 'caterpillar') for (let i = 0; i < 5; i++) add(ball(i === 4 ? 0.14 : 0.11), i === 4 ? 0x166534 : 0x22c55e, 0, 0.12 + (i % 2) * 0.03, -0.3 + i * 0.16);
    else if (name === 'cocoon') { add(stick(0.02, 0.2), 0x78350f, 0, 0.62, 0); add(ball(0.15), 0xa16207, 0, 0.32, 0, 1, 1.8, 1); }
    else if (name === 'seed') add(ball(0.08), 0x854d0e, 0, 0.05, 0, 1.2, 0.8, 1);
    else if (name === 'sprout') { add(stick(0.025, 0.24), 0x65a30d, 0, 0.12, 0); for (const s of [-1, 1]) add(ball(0.08), 0x84cc16, s * 0.08, 0.25, 0, 1.3, 0.35, 0.8); }
    else if (name === 'bush' || name === 'fruit' || name === 'flower') {
      add(stick(0.04, 0.5), 0x4d7c0f, 0, 0.25, 0);
      for (const [x, y, z] of [[0, 0.6, 0], [0.18, 0.44, 0.08], [-0.18, 0.46, -0.06], [0.02, 0.4, -0.18]]) add(ball(0.17), 0x22c55e, x, y, z);
      if (name === 'fruit') for (const [x, y, z] of [[0.22, 0.56, 0.16], [-0.24, 0.5, 0.08], [0.02, 0.62, 0.2], [0.12, 0.38, -0.3]]) add(ball(0.08), 0xdc2626, x, y, z);
      if (name === 'flower') add(ball(0.14), 0xf472b6, 0, 0.82, 0, 1.3, 0.6, 1.3);
    } else if (name === 'tree') { add(stick(0.09, 0.9), 0x92400e, 0, 0.45, 0); add(ball(0.45), 0x16a34a, 0, 1.15, 0); }
    else add(new THREE.BoxGeometry(0.3, 0.3, 0.3), 0xfacc15, 0, 0.2, 0);
    return g;
  }
  const SHAPES = ['egg', 'caterpillar', 'cocoon', 'seed', 'sprout', 'bush', 'flower', 'fruit', 'tree'];
  // model reference: 'shape:egg', 'tile:short_grass', an animal kind, or a studio character name
  function buildModel(ref, scale) {
    let group = null, actor = null;
    const r = String(ref || '');
    if (r.startsWith('shape:')) group = shape(r.slice(6));
    else if (r.startsWith('tile:')) { const m = E && E.itemModel(r.slice(5), 0.9); if (m) { group = new THREE.Group(); m.position.y += 0.45; group.add(m); } }
    else { const b = window.AnimalEngine && AnimalEngine.build(r); if (b) { group = b.group; actor = b.actor; } }
    if (!group) group = shape('');
    group.scale.multiplyScalar(Number(scale) || 1);
    return { group, actor };
  }
  const modelChoices = () => SHAPES.map(s => ({ v: 'shape:' + s, l: 'Shape: ' + s })).concat((window.AnimalEngine ? AnimalEngine.modelChoices() : []).map(c => ({ v: c.ref, l: c.label })));
  function view(map, key, ref, scale) {
    let v = map.get(key); const sig = ref + '|' + scale, scene = E.scene();
    if (v && (v.sig !== sig || v.scene !== scene)) { v.scene.remove(v.group); map.delete(key); v = null; }
    if (!v) { v = Object.assign(buildModel(ref, scale), { sig, scene, pos: null }); scene.add(v.group); map.set(key, v); }
    return v;
  }
  function drop(map, key) { const v = map.get(key); if (v) { v.scene.remove(v.group); map.delete(key); } }
  const dropAll = () => { for (const k of Array.from(petViews.keys())) drop(petViews, k); for (const k of Array.from(plotViews.keys())) drop(plotViews, k); };

  // ------------------------------------------------------------------ pets
  const petsOf = (ownerId) => store().pets.filter(x => x.owner === ownerId);
  function adopt(p, kind, name) {
    if (petsOf(p.id).length >= MAX_PETS) { toast(p.id, 'You already look after ' + MAX_PETS + ' pets'); return null; }
    const s = store(), found = L.findStart(cycles, kind, 'animal'), t = now();
    const pet = { id: 'pet' + s.seq++, name: name || kind.replace(/_/g, ' '), kind, owner: p.id, tastes: {}, life: found ? L.newState(found.cycle, found.stage.id, t) : null };
    s.pets.push(pet); persist();
    toast(p.id, '🐾 ' + pet.name + ' is your pet' + (found ? ' (' + found.cycle.name + ': ' + found.stage.name + ')' : ''));
    return pet;
  }
  function release(pet) { const s = store(); s.pets = s.pets.filter(x => x !== pet && x.id !== pet.id); drop(petViews, pet.id); persist(); }
  // after curing or catching: ask. onTaken runs only if the player says yes and names it.
  function offer(p, kind, onTaken) { if (p && !p.isClone && !p.isBot) offers.push({ pid: p.id, kind, onTaken }); }
  const offerFirst = (kind) => { const p = E && E.players()[0]; if (p) offer(p, kind); };   // ward patients: the first player
  function nextOffer() {
    if (!offers.length || !window.InventoryEngine || (window.NameEntry && NameEntry.active())) return;
    const o = offers[0], p = E.players().find(q => q && q.id === o.pid);
    if (!p) { offers.shift(); return; }
    if (p.uiOpen || p.dying || (p.uiSuppressUntil && performance.now() < p.uiSuppressUntil)) return;
    const label = o.kind.replace(/_/g, ' ');
    const opened = InventoryEngine.openProps(p, { title: '🐾 A new friend?', rows: () => [
      { t: 'info', label: 'Would you like to keep the ' + label + ' as a pet?' },
      { t: 'action', label: '✔ Yes - give it a name', run: () => { InventoryEngine.close(); askName(p, label, (name) => { if (adopt(p, o.kind, name) && o.onTaken) o.onTaken(); }); } },
      { t: 'action', label: '✖ No thanks', run: () => InventoryEngine.close() }] });
    if (opened) offers.shift();
  }
  function askName(p, value, done) {
    const v = value.replace(/\b\w/g, c => c.toUpperCase()).slice(0, 16);
    if (window.NameEntry) NameEntry.open({ title: 'Name your pet', value: v, player: p, onDone: done }); else done(v);
  }
  function give(pet, p, item) {
    if (!window.InventoryEngine || InventoryEngine.count(p, item) < 1) return 'You do not have that';
    const r = P.gift(pet, item, now());
    if (r.result === 'wait') return pet.name + ' has only just had one - try again later';
    InventoryEngine.remove(p, item, 1);
    if (pet.life && r.score) pet.life.bonus = Math.max(-10, Math.min(10, pet.life.bonus + P.bonusOf(r.score)));
    persist();
    const n = itemName(item);
    return { unsure: pet.name + ' sniffs the ' + n + ' and is not sure yet', newlike: '💚 ' + pet.name + ' has decided it likes ' + n + '!', newdislike: '💔 ' + pet.name + ' has decided it dislikes ' + n, like: '💚 ' + pet.name + ' loves getting ' + n + ' more and more', dislike: '💔 ' + pet.name + ' dislikes ' + n + ' even more' }[r.result];
  }
  function feedThing(thing, p) {
    const { s } = stageFor(thing);
    if (!s || !L.needsFood(s)) return 'It does not need food right now';
    const want = s.amount - thing.life.got;
    if (want <= 0) return 'Not hungry until the next meal';
    const have = window.InventoryEngine ? InventoryEngine.count(p, s.food) : 0;
    if (have < 1) return 'You need ' + itemName(s.food);
    const n = L.feed(thing.life, s, s.food, Math.min(want, have));
    InventoryEngine.remove(p, s.food, n); persist();
    return '🍽 Fed ' + n + ' ' + itemName(s.food);
  }

  // ------------------------------------------------------------------ menus
  function needRows(thing, s) {
    const rows = [], st = thing.life, left = Math.max(0, L.windowEnd(s, st) - now()), every = L.fmt(L.intervalOf(s));
    if (L.needsFood(s)) rows.push({ t: 'info', label: 'Food: ' + itemName(s.food) + '  ' + st.got + ' / ' + s.amount + ' (every ' + every + ')' });
    if (s.water > 0) rows.push({ t: 'info', label: 'Water: ' + Math.round(st.watered * 10) / 10 + ' / ' + s.water + ' (every ' + every + ')' });
    if (s.temp) rows.push({ t: 'info', label: 'Likes ' + s.temp.min + ' to ' + s.temp.max + ' °C' });
    if (rows.length) rows.push({ t: 'info', label: 'This round ends in ' + L.fmt(left) });
    return rows;
  }
  function stageRows(thing) {
    const { c, s } = stageFor(thing);
    if (!s) return [{ t: 'info', label: 'It has no life cycle: it stays as it is.' }];
    const st = thing.life, r = L.ratingOf(st), d = L.durationOf(s), last = st.history[st.history.length - 1];
    const rows = [{ t: 'header', label: c.name + ': ' + s.name }, { t: 'info', label: s.desc || '' },
      { t: 'info', label: isFinite(d) ? 'Stage ends in ' + L.fmt(Math.max(0, st.start + d - now())) : 'This is its last form: it lives forever' },
      { t: 'info', label: 'Care rating so far: ' + (r === null ? '-' : r + ' / 100') + (last ? '   (last stage ' + last.rating + ')' : '') }];
    const branches = (s.next || []).map(b => ({ b, to: L.stageOf(c, b.to) })).filter(x => x.to);
    if (branches.length) rows.push({ t: 'info', label: 'Next: ' + branches.map(x => x.to.name + ' (' + (x.b.need || 0) + '+)').join(', ') });
    return rows.concat(needRows(thing, s));
  }
  function petMenu(p, pet) {
    let msg = '', gift = '', sure = false;
    const bag = () => (window.InventoryEngine ? InventoryEngine.list(p).filter(x => !(window.WeaponEngine && WeaponEngine.get(x.id))) : []);
    const rows = () => {
      if (!store().pets.some(x => x.id === pet.id)) return [{ t: 'info', label: msg || pet.name + ' is gone.' }];
      const items = bag(); if (!items.some(x => x.id === gift)) gift = items.length ? items[0].id : '';
      const out = stageRows(pet);
      const { s } = stageFor(pet);
      if (s && L.needsFood(s)) out.push({ t: 'action', label: '🍽 Feed ' + itemName(s.food), run: () => { msg = feedThing(pet, p); } });
      out.push({ t: 'header', label: 'Gifts' });
      if (gift) out.push({ t: 'choice', label: 'Item from your bag', options: () => bag().map(x => ({ v: x.id, l: itemName(x.id) + ' ×' + x.n })), get: () => gift, set: (v) => { gift = v; } },
        { t: 'action', label: '🎁 Give it', run: () => { msg = give(pet, p, gift); } });
      else out.push({ t: 'info', label: 'Your bag is empty.' });
      for (const t of P.tastesList(pet)) out.push({ t: 'info', label: itemName(t.item) + ': ' + t.word + (t.score === null ? '' : ' (' + Math.abs(t.score) + ' / 100)') });
      out.push({ t: 'header', label: pet.name },
        { t: 'action', label: '✎ Rename', run: () => { InventoryEngine.close(); askName(p, pet.name, (n) => { pet.name = n; persist(); }); } },
        { t: 'action', label: sure ? '⚠ Press again to let ' + pet.name + ' go' : 'Release into the wild', run: () => { if (!sure) { sure = true; return; } msg = pet.name + ' went back to the wild.'; release(pet); } });
      if (msg) out.unshift({ t: 'info', label: msg });
      return out;
    };
    return InventoryEngine.openProps(p, { title: '🐾 ' + pet.name, rows });
  }

  // ------------------------------------------------------------------ grow plots
  const plotKey = (b) => E.ctxName() + ':' + b.x + ',' + b.y + ',' + b.z;
  const isPlot = (b) => { if (!b) return false; const t = window.TilesetEngine && TilesetEngine.lookup && TilesetEngine.lookup(b.type); return !!(t && t.data && t.data.metadata && t.data.metadata.lifeplot); };
  function sow(p, b, cycleId) {
    const c = cycleOf(cycleId); if (!c || !c.stages.length) return null;
    const plot = { owner: p.id, life: L.newState(c, c.start, now()) };
    store().plots[plotKey(b)] = plot; persist();
    return plot;
  }
  function water(plot, n) { const { s } = stageFor(plot); return s ? L.water(plot.life, s, n) : 0; }
  // water thrown anywhere (bucket, balloon, water arrow) waters the plots it lands on
  function splash(pos, radius) {
    if (!E) return;
    for (const b of E.blocks().values()) {
      if (!isPlot(b) || Math.hypot(b.x - pos.x, b.z - pos.z) > (radius || 1) + 0.6 || Math.abs(b.y - pos.y) > 1.6) continue;
      const plot = store().plots[plotKey(b)];
      if (plot && water(plot, 1) > 0) { toast(plot.owner, '💧 Watered'); persist(); }
    }
  }
  // fuel poured on a plot kills what grows there
  function poison(pos, radius) {
    if (!E) return;
    for (const b of E.blocks().values()) {
      if (!isPlot(b) || Math.hypot(b.x - pos.x, b.z - pos.z) > (radius || 1) + 0.6 || Math.abs(b.y - pos.y) > 1.6) continue;
      const key = plotKey(b), plot = store().plots[key]; if (!plot) continue;
      delete store().plots[key]; drop(plotViews, key); persist(); toast(plot.owner, '🥀 The fuel killed the plant');
    }
  }
  function harvest(p, key) {
    const plot = store().plots[key]; if (!plot) return '';
    const { s } = stageFor(plot); if (!s || !s.harvest) return 'Nothing to harvest yet';
    const all = plot.life.history.map(h => h.rating), cur = L.ratingOf(plot.life); if (cur !== null) all.push(cur);
    const rating = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 100;
    const n = Math.max(1, Math.round(s.harvest.count * rating / 100));
    InventoryEngine.add(p, s.harvest.item, n);
    delete store().plots[key]; drop(plotViews, key); persist();
    return '🧺 Harvested ' + n + ' ' + itemName(s.harvest.item);
  }
  function plotMenu(p, b) {
    const key = plotKey(b); let msg = '', pick = '';
    const rows = () => {
      const plot = store().plots[key], out = msg ? [{ t: 'info', label: msg }] : [];
      if (!plot) {
        const plants = cycles.filter(c => c.type === 'plant' && c.stages.length);
        if (!plants.length) return out.concat({ t: 'info', label: 'No plant life cycles yet: make one in the Studio > Life cycles.' });
        if (!plants.some(c => c.id === pick)) pick = plants[0].id;
        return out.concat({ t: 'choice', label: 'Plant', options: plants.map(c => ({ v: c.id, l: c.name })), get: () => pick, set: (v) => { pick = v; } },
          { t: 'action', label: '🌱 Sow it', run: () => { sow(p, b, pick); msg = 'Sown. Keep it watered (bucket, water balloon or water arrow).'; } });
      }
      out.push(...stageRows(plot));
      const { s } = stageFor(plot);
      if (s && L.needsFood(s)) out.push({ t: 'action', label: '🍽 Add ' + itemName(s.food), run: () => { msg = feedThing(plot, p); } });
      if (s && s.harvest) out.push({ t: 'action', label: '🧺 Harvest', run: () => { msg = harvest(p, key); } });
      out.push({ t: 'action', label: '✖ Dig it up', run: () => { delete store().plots[key]; drop(plotViews, key); persist(); msg = 'Dug up.'; } });
      return out;
    };
    return InventoryEngine.openProps(p, { title: '🌱 Grow plot', rows });
  }

  // ------------------------------------------------------------------ what Square does right now
  const facing = (p, x, z, reach) => { const dx = x - p.pos.x, dz = z - p.pos.z, d = Math.hypot(dx, dz); return d <= reach && (d < 0.35 || (dx * Math.sin(p.yaw || 0) + dz * Math.cos(p.yaw || 0)) / d > 0.7); };
  function context(p) {
    if (!E || E.isEdit() || !window.InventoryEngine || p.isClone || p.possessing) return null;
    for (const pet of petsOf(p.id)) {
      const v = petViews.get(pet.id);
      if (v && v.pos && Math.abs(v.pos.y - p.pos.y) < 1.5 && facing(p, v.pos.x, v.pos.z, 1.7)) return { tier: 2, key: 'pet' + pet.id, label: '🐾 Square: look after ' + pet.name, run: () => petMenu(p, pet) };
    }
    const held = E.equipped(p), wd = held && window.WeaponEngine && WeaponEngine.get(held.id);
    if (wd && (wd.type === 'bucket' || wd.type === 'thrower' || wd.type === 'bow')) return null;   // those water the plot
    for (const d of [0.8, 1.4]) for (const dy of [0, -1]) {
      const b = E.getBlock(Math.round(p.pos.x + Math.sin(p.yaw || 0) * d), Math.round(p.pos.y) + dy, Math.round(p.pos.z + Math.cos(p.yaw || 0) * d));
      if (isPlot(b)) { const plot = store().plots[plotKey(b)], st = plot && stageFor(plot).s; return { tier: 2, key: 'plot' + plotKey(b), label: st ? '🌱 Square: tend the ' + st.name : '🌱 Square: sow something here', run: () => plotMenu(p, b) }; }
    }
    return null;
  }

  // ------------------------------------------------------------------ frame
  function temperature(x, y, z) {
    let base = 18;
    if (window.SaveGame) { const n = SaveGame.now(); base = { spring: 17, summer: 25, autumn: 13, winter: 5 }[n.season] + 5 * Math.sin((n.minuteOfDay / 1440 - 0.375) * Math.PI * 2); }
    if (x !== undefined) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) { const b = E.getBlock(x + dx, y, z + dz); if (b && (b.burn || b.type === 'fire')) return base + 10; }
    return base;
  }
  const nextToWater = (b) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => E.isLiquidAt(b.x + dx, b.y, b.z + dz) || E.isLiquidAt(b.x + dx, b.y - 1, b.z + dz));
  function report(owner, name, c, events) {
    for (const ev of events) {
      if (ev.type === 'stage') toast(owner, '✨ ' + name + ' scored ' + ev.rating + '/100 and is now: ' + L.stageOf(c, ev.stage).name);
      else if (ev.type === 'repeat') toast(owner, name + ' scored ' + ev.rating + '/100 - not enough to move on, so this stage starts again');
      else if (ev.type === 'death') toast(owner, '🕯 ' + name + ' reached the end of its life (rated ' + ev.rating + '/100)');
    }
  }
  // move every saved life cycle on to now
  function grow() {
    const s = store(), t = now(), here = E.players().map(p => p && p.id);
    let changed = false;
    for (const pet of s.pets.slice()) {
      const { c } = stageFor(pet); if (!c) continue;
      if (!here.includes(pet.owner)) { L.freeze(pet.life, t); continue; }
      const ev = L.advance(pet.life, c, t, { temp: () => temperature() });
      if (ev.length) { changed = true; report(pet.owner, pet.name, c, ev); }
      if (pet.life.dead) { release(pet); continue; }
      const st = L.stageOf(c, pet.life.stage), hungry = st && L.needsFood(st) && pet.life.got < st.amount && L.windowEnd(st, pet.life) - t < L.intervalOf(st) * 0.4;
      const tag = pet.id + ':' + pet.life.stage + ':' + pet.life.win;
      if (hungry && !alerts.has(tag)) { alerts.add(tag); toast(pet.owner, '🍽 ' + pet.name + ' is hungry: ' + itemName(st.food)); }
    }
    for (const key of Object.keys(s.plots)) {
      const plot = s.plots[key], { c } = stageFor(plot); if (!c) { delete s.plots[key]; drop(plotViews, key); continue; }
      const [level, cell] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)], [x, y, z] = cell.split(',').map(Number);
      let env = { temp: () => temperature(), autoWater: plot.auto };
      if (level === E.ctxName()) {
        const b = E.getBlock(x, y, z);
        if (!isPlot(b)) { delete s.plots[key]; drop(plotViews, key); continue; }   // the plot was removed from the map
        plot.auto = nextToWater(b);
        env = { temp: () => temperature(x, y, z), autoWater: plot.auto };
      }
      const ev = L.advance(plot.life, c, t, env);
      if (ev.length) { changed = true; report(plot.owner, c.name, c, ev); }
      if (plot.life.dead) { delete s.plots[key]; drop(plotViews, key); }
    }
    if (changed) persist();
  }
  function show(dt) {
    const s = store(), players = E.players(), seen = new Set(), counts = {};
    for (const pet of s.pets) {
      const p = players.find(q => q && q.id === pet.owner); if (!p || !p.pos) continue;
      const { s: st } = stageFor(pet), v = view(petViews, pet.id, st ? st.model : pet.kind, st ? st.scale : 1), i = counts[pet.owner] = (counts[pet.owner] || 0) + 1;
      seen.add(pet.id);
      const yaw = p.yaw || 0, side = (i % 2 ? 1 : -1) * Math.ceil((i - 1) / 2) * 0.9;
      const tx = p.pos.x - Math.sin(yaw) * 1.7 + Math.cos(yaw) * side, tz = p.pos.z - Math.cos(yaw) * 1.7 - Math.sin(yaw) * side;
      if (!v.pos || Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z) > 14) v.pos = new THREE.Vector3(tx, p.pos.y, tz);
      const still = String(st ? st.model : '').match(/^(shape:(egg|cocoon)|tile:)/);   // eggs and cocoons are carried along only when left far behind
      let speed = 0;
      const away = Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z);
      if (away > (still ? 5 : 2.4)) {
        const dx = tx - v.pos.x, dz = tz - v.pos.z, d = Math.hypot(dx, dz) || 1, step = Math.min(d, 4.6 * dt);
        v.pos.x += dx / d * step; v.pos.z += dz / d * step; speed = step / Math.max(dt, 1e-3);
        v.group.rotation.y = Math.atan2(dx, dz);
      }
      v.pos.y += (p.pos.y - v.pos.y) * Math.min(1, 8 * dt);
      v.group.position.copy(v.pos);
      if (v.actor && v.actor.update) v.actor.update(dt, speed > 0.3 ? speed : 0);
    }
    for (const id of Array.from(petViews.keys())) if (!seen.has(id)) drop(petViews, id);
    const plots = new Set();
    for (const b of E.blocks().values()) {
      if (!isPlot(b)) continue;
      const key = plotKey(b), plot = s.plots[key]; if (!plot) continue;
      const st = stageFor(plot).s; if (!st) continue;
      const v = view(plotViews, key, st.model, st.scale); plots.add(key);
      v.group.position.set(b.x, b.y - 0.38, b.z);
    }
    for (const k of Array.from(plotViews.keys())) if (!plots.has(k)) drop(plotViews, k);
  }
  function tick(dt) {
    if (!E) return;
    if (E.isEdit()) { if (petViews.size || plotViews.size) dropAll(); return; }
    acc += dt; if (acc >= 0.5) { acc = 0; grow(); }
    show(dt); nextOffer();
  }
  function init(env) { E = env; load(); }
  window.LifeGame = {
    init, tick, context, offer, offerFirst, adopt, release, give, feed: feedThing, sow, water, splash, poison, harvest, petMenu, plotMenu, grow, store, petsOf, temperature,
    buildModel, modelChoices, save, load, exportFile, cycles: () => cycles, cycleOf, setCycles: (l) => { cycles = l; }, petPos: (id) => (petViews.get(id) || {}).pos || null, offers: () => offers.length
  };
})();
