'use strict';

/*
 * InventoryEngine - items, chests, shops, crafting machines and quest givers.
 *
 * Data (all in data/): items.json  foods.json  shops.json  crafts.json  craft_<name>.json  quests.json
 *   An item id is looked up in this order: items.json, foods.json, weapons.json (WeaponEngine), the game's item list, tiles.json.
 *   Anything with a 3D model (weapon prims, tile parts, or `prims` on an item / food) gets a rendered preview.
 *
 * Tiles trigger things through tiles.json metadata:
 *   { interact: 'chest' }                        chest (contents / colour / label live in the placed tile's meta)
 *   { interact: 'shop',  shop: 'general' }       shop id from shops.json   (tags: ['shopkeeper'])
 *   { interact: 'craft', craft: 'oven' }         craft id from crafts.json (recipes come from craft_<id>.json)
 *   { interact: 'quest', giver: 'farmer' }       giver id from quests.json (tags: ['questgiver'])
 * Anything else (a character, a switch ...) can call InventoryEngine.trigger(player, { interact: 'shop', shop: 'smith' }).
 *
 * A player's inventory = shared material pool (state.materials, incl. coins) + the weapons they own + a personal bag
 * (player.bag) for everything else.
 */
window.InventoryEngine = (() => {
  const D = { items: [], foods: [], shops: {}, crafts: {}, quests: {}, recipes: {} };
  const FILES = ['items.json', 'foods.json', 'shops.json', 'crafts.json', 'quests.json'];
  const infoCache = new Map();
  const previewCache = new Map();
  const shopRt = {};          // runtime stock per shop id
  const labelSprites = new Map();
  let ui = null;              // the open screen, if any
  let scanT = 0, scanSize = -1, scanMap = null, scanList = [];

  const TABS = [{ id: 'all', label: 'All' }, { id: 'weapons', label: 'Weapons' }, { id: 'food', label: 'Food' }, { id: 'fish', label: 'Fish' }, { id: 'blueprints', label: 'Blueprints' }, { id: 'key', label: 'Key items' }, { id: 'materials', label: 'Materials' }];
  const tabOf = (id) => { const k = info(id).kind; if (k === 'weapon' && window.WeaponEngine && (WeaponEngine.get(id) || {}).type === 'blueprint') return 'blueprints'; return (k === 'fish' || fishOf(id)) ? 'fish' : k === 'weapon' ? 'weapons' : k === 'food' ? 'food' : k === 'material' ? 'materials' : 'key'; };
  const cap = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const stateOf = () => (window.StateStore && StateStore.state) || {};
  const matsOf = (p) => (window.StateStore && StateStore.matsOf ? StateStore.matsOf(p) : (stateOf().materials || {}));
  const ctx = () => WorldEngine.getActiveContext();
  const toast = (p, msg) => { if (p && window.UIEngine?.showPlayerToast) UIEngine.showPlayerToast(p.id, msg); else window.UIEngine?.showToast?.(msg); };
  const tone = (f, d, t, g) => window.SoundEngine?.playTone?.({ freq: f, duration: d || 0.06, type: t || 'square', gain: g || 0.05 });

  // ------------------------------------------------------------------ data
  // Every data file lives in RAW[file]; D is the same content in the shape the game reads. The Character Studio edits RAW and calls save().
  const RAW = {};
  const OV_KEY = 'bf3d_invdata_overlay_v1';
  const listeners = new Set();
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const loadOv = () => { try { return JSON.parse(localStorage.getItem(OV_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const saveOv = (o) => { try { if (Object.keys(o).length) localStorage.setItem(OV_KEY, JSON.stringify(o)); else localStorage.removeItem(OV_KEY); } catch (e) { /* storage full / blocked */ } };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const EMPTY = { 'items.json': () => ({ version: 1, items: [] }), 'foods.json': () => ({ foods: [] }), 'shops.json': () => ({ shops: {} }), 'crafts.json': () => ({ crafts: {} }), 'quests.json': () => ({ givers: {} }) };

  function rebuild() {
    const g = (f) => RAW[f] || (EMPTY[f] ? EMPTY[f]() : { recipes: [] });
    D.items = g('items.json').items || []; D.foods = g('foods.json').foods || [];
    D.shops = g('shops.json').shops || {}; D.crafts = g('crafts.json').crafts || {}; D.quests = g('quests.json').givers || {};
    D.recipes = {};
    for (const c of Object.values(D.crafts)) { if (c.recipes) { if (!RAW[c.recipes]) RAW[c.recipes] = { recipes: [] }; if (!Array.isArray(RAW[c.recipes].recipes)) RAW[c.recipes].recipes = []; D.recipes[c.recipes] = RAW[c.recipes]; } }
    infoCache.clear(); previewCache.clear();
  }
  function changed() { rebuild(); Object.keys(shopRt).forEach(k => delete shopRt[k]); listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } }); }

  async function load() {
    const fb = window.INV_FALLBACK || {};
    const get = async (f) => {
      try { const r = await fetch('data/' + f, { cache: 'no-cache' }); if (r.ok) return await r.json(); } catch (e) { /* file:// */ }
      return fb[f] ? clone(fb[f]) : null;
    };
    for (const f of FILES) RAW[f] = (await get(f)) || RAW[f] || (EMPTY[f] ? EMPTY[f]() : {});
    const crafts = (RAW['crafts.json'] || {}).crafts || {};
    for (const c of Object.values(crafts)) if (c.recipes && !RAW[c.recipes]) RAW[c.recipes] = (await get(c.recipes)) || { recipes: [] };
    const ov = loadOv();
    for (const [f, j] of Object.entries(ov)) if (f !== 'spells.json') RAW[f] = j;       // changes made in the studio without the dev server
    rebuild();
    return D;
  }
  function useFallback() {
    const fb = window.INV_FALLBACK; if (!fb) return;
    for (const f of Object.keys(fb)) RAW[f] = clone(fb[f]);
    rebuild();
  }
  useFallback();   // usable at once; load() replaces it with the files

  let devServer = null;
  async function detectServer() {
    if (devServer !== null) return devServer;
    try { const r = await fetch('__bf/ping', { cache: 'no-store' }); devServer = !!(r.ok && (await r.json()).bf === true); } catch (e) { devServer = false; }
    return devServer;
  }
  // write a data file: straight into data/ when tools/devserver.py runs, otherwise into browser storage (Export downloads it)
  async function save(file, json) {
    if (json) RAW[file] = json;
    const j = RAW[file];
    if (file !== 'spells.json') changed();
    if (await detectServer()) {
      try { const r = await fetch('data/' + file, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(j, null, 1) }); if (r.ok) { const ov = loadOv(); delete ov[file]; saveOv(ov); return 'file'; } } catch (e) { console.warn(e); }
    }
    const ov = loadOv(); ov[file] = j; saveOv(ov); return 'local';
  }
  const overlay = (file) => loadOv()[file] || null;
  function exportFile(file) {
    const j = file === 'spells.json' && window.SpellEngine ? SpellEngine.cfg() : RAW[file];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(j, null, 1)], { type: 'application/json' })); a.download = file; document.body.appendChild(a); a.click(); a.remove();
  }
  const uniqueId = (list, base) => { base = String(base || 'item').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'item'; let n = base, i = 2; while (list.includes(n)) n = base + '_' + (i++); return n; };
  const fishList = () => { try { return (window.Fishing15 && Fishing15.data() && Fishing15.data().fish) || []; } catch (e) { return []; } };
  const fishOf = (id) => fishList().find(f => f.item === id) || null;
  const allIds = () => { const out = [].concat(D.items.map(x => x.id), D.foods.map(x => x.id)); for (const f of fishList()) if (f.item && !out.includes(f.item)) out.push(f.item); if (window.WeaponEngine) for (const w of WeaponEngine.weaponList()) { const wd = WeaponEngine.get(w.id); if (wd && wd.type === 'blueprint' && !out.includes(w.id)) out.push(w.id); } return out; };

  // ------------------------------------------------------------------ items
  const HIDDEN = new Set(['empty_hand', 'punch', 'shield', 'clone', 'hat', 'tail', 'place_coin', 'place_apple']);
  function weaponValue(w) { return Number(w.value) || Math.round(10 + (Number(w.damage) || 0) * 1.2 + (Number(w.range) || 0) * 0.5); }
  function info(id) {
    if (infoCache.has(id)) return infoCache.get(id);
    let r = null;
    const it = D.items.find(x => x.id === id);
    const fd = D.foods.find(x => x.id === id);
    const w = window.WeaponEngine && WeaponEngine.get(id);
    const def = window.GameConfig && GameConfig.ITEM_DEFS && GameConfig.ITEM_DEFS[id];
    const tile = window.TilesetEngine && TilesetEngine.lookup && TilesetEngine.lookup(id);
    if (it) r = Object.assign({ kind: it.shared ? 'material' : 'item' }, it);
    else if (fd) r = Object.assign({ kind: 'food' }, fd);
    else if (w) r = { id, name: w.name, description: w.description, icon: w.icon, kind: 'weapon', value: weaponValue(w), slots: w.slots };
    else if (def) r = { id, name: def.name || cap(id), description: def.description || '', icon: def.icon || '📦', kind: def.category === 'collectible' ? 'item' : 'weapon', value: 12 };
    else if (fishOf(id)) { const f = fishOf(id); r = { id, name: f.name || cap(id), description: 'A fresh ' + (f.name || 'fish').toLowerCase() + '.', icon: f.icon || '🐟', kind: 'fish', value: Math.max(3, Math.round((Number(f.weight) || 0.5) * 12)), hp: Number(f.hp) ? Math.round(Number(f.hp) / 3) : 0 }; }
    else if (tile && tile.data) r = { id, name: tile.data.label || cap(id), description: 'A placeable tile.', icon: '🧱', kind: 'tile', value: 4 };
    else r = { id, name: cap(id), description: '', icon: '📦', kind: 'item', value: 1 };
    infoCache.set(id, r);
    return r;
  }
  // a voxel model made in the studio with the same id as the item is that item's 3D model (otherwise the item's own prims)
  function primsOf(id, own) {
    try { const v = window.VoxelEngine && VoxelEngine.get(id); if (v) { const pr = v.prims && v.prims.length ? v.prims : (VoxelEngine.toPrims ? VoxelEngine.toPrims(v) : []); if (pr && pr.length) return pr; } } catch (e) { /* none */ }
    return Array.isArray(own) ? own : [];
  }
  function model(id) {
    const r = info(id);
    try {
      const pr = primsOf(id, r.prims);
      if (pr.length && window.CharRig) return CharRig.buildPrimsGroup(pr, {});
      if (fishOf(id) && window.Fishing15) { const fo = Fishing15.fishModel(fishOf(id)); if (fo && fo.g) { if (fo.rig && window.FishRig && FishRig.fit) FishRig.fit(fo.g, 1.3); return fo.g; } }
      if (r.kind === 'weapon' && window.WeaponEngine) { const g = WeaponEngine.buildHeld(id, null); if (g) return g; }
      if (window.TilesetEngine && TilesetEngine.lookup(id) && TilesetEngine.lookup(id).data) return TilesetEngine.createObjectFromTileData(id);
    } catch (e) { /* no preview */ }
    return null;
  }
  function preview(id) {
    if (previewCache.has(id)) return previewCache.get(id);
    let url = null;
    const m = model(id);
    if (m && window.CharRig && CharRig.renderObject) url = CharRig.renderObject(m, { cacheKey: 'inv:' + id });
    previewCache.set(id, url);
    return url;
  }
  const isCoin = (id) => id === 'coin';

  // ------------------------------------------------------------------ player inventory
  const isShared = (id) => { const it = D.items.find(x => x.id === id); return !!(it && it.shared); };
  const bagOf = (p) => p.bag || (p.bag = {});
  const owns = (p, id) => Array.isArray(p.inventory) && p.inventory.includes(id);
  const isWeaponItem = (id) => {
    if (HIDDEN.has(id) || isShared(id)) return false;
    const def = window.GameConfig && GameConfig.ITEM_DEFS && GameConfig.ITEM_DEFS[id];
    if (!def || def.editOnly || def.fromFoodData || /^edit_/.test(id)) return false;   // food is counted in the bag, a hotbar slot only shows it
    return def.category !== 'collectible' && def.category !== 'wearable';
  };
  function count(p, id) {
    if (isShared(id)) return Math.floor(matsOf(p)[id] || 0);
    if (isWeaponItem(id)) return (owns(p, id) ? 1 : 0) + (bagOf(p)[id] || 0);
    return bagOf(p)[id] || 0;
  }
  function add(p, id, n) {
    n = Math.max(0, Math.floor(n)); if (!n) return;
    if (!isShared(id) && window.CharMenu15 && !CharMenu15.canAdd(p, id)) { toast(p, '🎒 Your bag is full'); return; }
    if (isShared(id)) { const m = matsOf(p); m[id] = (m[id] || 0) + n; window.UIEngine?.updateMaterialsHUD?.(); return; }
    if (isWeaponItem(id)) {
      if (!owns(p, id)) {
        const full = window.CharMenu15 && CharMenu15.holdIds(p).length >= CharMenu15.caps(p).hold;   // first free hold slot, otherwise the bag
        if (full) { if (!(p.stash && p.stash.has(id))) { (p.stash || (p.stash = new Set())).add(id); toast(p, '🎒 ' + info(id).name + ' went into your bag (hold slots are full)'); n -= 1; } }
        else {
          p.stash && p.stash.delete(id);
          const si = p.inventory.indexOf('shield');
          p.inventory.splice(si >= 0 ? si : p.inventory.length, 0, id);
          n -= 1;
        }
        window.UIEngine?.renderHotbar?.();
      }
      if (n > 0) bagOf(p)[id] = (bagOf(p)[id] || 0) + n;
      return;
    }
    bagOf(p)[id] = (bagOf(p)[id] || 0) + n;
    if (window.CharMenu15 && window.GameConfig && GameConfig.ITEM_DEFS[id] && GameConfig.ITEM_DEFS[id].category === 'consumable' && !p.inventory.includes(id)) { CharMenu15.moveToHold(p, id); }   // food goes to a free hold slot first
  }
  function remove(p, id, n) {
    n = Math.max(0, Math.floor(n)); if (!n || count(p, id) < n) return false;
    if (isShared(id)) { matsOf(p)[id] -= n; window.UIEngine?.updateMaterialsHUD?.(); return true; }
    if (isWeaponItem(id)) {
      const extra = bagOf(p)[id] || 0;
      const fromBag = Math.min(extra, n);
      if (fromBag) bagOf(p)[id] = extra - fromBag;
      if (n - fromBag > 0 && owns(p, id)) {
        const cur = p.inventory[p.selectedSlotIndex || 0];
        p.inventory.splice(p.inventory.indexOf(id), 1);
        (p.stash || (p.stash = new Set())).add(id);   // stops the loadout sync from handing it straight back
        p.selectedSlotIndex = Math.max(0, p.inventory.indexOf(cur));
        window.UIEngine?.renderHotbar?.();
      }
      return true;
    }
    bagOf(p)[id] -= n; if (bagOf(p)[id] <= 0) delete bagOf(p)[id];
    return true;
  }
  function list(p) {
    const out = [];
    const seen = new Set();
    const push = (id) => { if (seen.has(id)) return; seen.add(id); const c = count(p, id); if (c > 0) out.push({ id, n: c }); };
    for (const it of D.items) if (it.shared) push(it.id);
    for (const id of (p.inventory || [])) if (isWeaponItem(id)) push(id);
    for (const id of Object.keys(bagOf(p))) push(id);
    return out;
  }
  // what moved between chests and players this round, so that Rematch can put the chests back as they started
  let roundMoves = [];
  function roundStart() { roundMoves = []; }
  function restoreRound() {
    const moves = roundMoves.reverse(); roundMoves = [];
    for (const m of moves) {
      const ca = chestAcc(m.b);
      if (m.took) { const have = Math.min(m.n, count(m.p, m.id)); if (have) remove(m.p, m.id, have); ca.add(m.id, m.n); }
      else { const got = Math.min(m.n, ca.count(m.id)); if (got) { ca.remove(m.id, got); add(m.p, m.id, got); } }
    }
    return moves.length;
  }

  const playerAcc = (p) => ({ p, list: () => list(p), count: (id) => count(p, id), add: (id, n) => add(p, id, n), remove: (id, n) => remove(p, id, n),
    canAdd: (id) => isShared(id) || !window.CharMenu15 || CharMenu15.canAdd(p, id) });

  // ------------------------------------------------------------------ chest / shop / craft data

  // the starter chests at the edge of the map: one per inventory tab, holding every item of that kind (filled the first time they are looked at)
  function starterItems(kind) {
    const out = {}, ids = allIds(), put = (id, n) => { if (id && !HIDDEN.has(id)) out[id] = n; };
    const defs = (window.GameConfig && GameConfig.ITEM_DEFS) || {};
    const bp = (id) => !!(window.WeaponEngine && (WeaponEngine.get(id) || {}).type === 'blueprint');
    if (kind === 'materials') D.items.filter(i => i.shared).forEach(i => put(i.id, i.id === 'coin' ? 200 : 30));
    else if (kind === 'food') D.foods.filter(f => !fishOf(f.id)).forEach(f => put(f.id, 10));
    else if (kind === 'fish') fishList().forEach(f => put(f.item, 5));
    else if (kind === 'blueprints') ids.filter(bp).forEach(id => put(id, 1));
    else if (kind === 'accessories') D.items.filter(i => i.kind === 'accessory').forEach(i => put(i.id, 1));
    else if (kind === 'keys') D.items.filter(i => !i.shared && i.kind !== 'accessory').forEach(i => put(i.id, 3));
    else if (kind === 'misc') {   // anything that fits no other chest
      const other = new Set(); ['materials', 'food', 'fish', 'blueprints', 'accessories', 'keys', 'weapons'].forEach(k => Object.keys(starterItems(k)).forEach(i => other.add(i)));
      ids.forEach(id => { if (!other.has(id) && !/^edit_/.test(id) && !['punch', 'shield', 'empty_hand'].includes(id) && !(defs[id] && defs[id].editOnly)) put(id, 1); });
    }
    else if (kind === 'weapons') {
      const seen = new Set();
      const add = (id) => { if (seen.has(id) || bp(id) || /^edit_/.test(id) || HIDDEN.has(id) || !isWeaponItem(id)) return; const d = defs[id]; if (d && (d.category === 'consumable' || d.hidden)) return; seen.add(id); put(id, 1); };
      Object.keys(defs).forEach(add); if (window.WeaponEngine) WeaponEngine.weaponList().forEach(w => add(w.id));
    }
    return out;
  }
  const chestOf = (b) => { b.meta = b.meta || {}; const c = b.meta.chest || (b.meta.chest = { items: {}, color: '#b45309', label: '' }); c.items = c.items || {}; if (c.locked === undefined) { c.locked = false; c.breakable = false; c.editable = true; c.keyItem = 'magic_key'; } if (c.starter && !c.filled) { c.filled = true; c.items = starterItems(c.starter); } return c; };
  const sizeOf = (id) => (window.VehicleModel ? (window.Vehicles ? Vehicles.itemSize(id) : VehicleModel.slotsOf(id, info(id))) : 1);
  // vehicle luggage has a capacity in slots (a knife takes 1, a bazooka 3); ordinary chests have none
  const roomIn = (c, id, n) => (c.capacity === undefined ? n : VehicleModel.roomFor(c.capacity, c.items, id, n, sizeOf));
  const chestAcc = (b) => { const c = chestOf(b); return {
    b, room: (id, n) => roomIn(c, id, n),
    list: () => Object.keys(c.items).filter(k => c.items[k] > 0).map(id => ({ id, n: c.items[id] })),
    count: (id) => c.items[id] || 0,
    add: (id, n) => { c.items[id] = (c.items[id] || 0) + n; },
    remove: (id, n) => { if ((c.items[id] || 0) < n) return false; c.items[id] -= n; if (c.items[id] <= 0) delete c.items[id]; return true; },
    canAdd: (id) => roomIn(c, id, 1) > 0 }; };

  const blockShops = new WeakMap();
  function shopOf(id, b) {
    const ov = b && b.meta && b.meta.props && Array.isArray(b.meta.props.shopItems) ? b.meta.props.shopItems : null;
    if (ov) {   // this shop block sells its own list (set with the edit-mode properties menu)
      const sig = JSON.stringify(ov);
      let r = blockShops.get(b);
      if (!r || r.sig !== sig) {
        const def = D.shops[id] || { name: 'Shop', description: '', sellRatio: 0.5 };
        const items = {};
        for (const s of ov) if (s && s.id) items[s.id] = { price: Number(s.price) || info(s.id).value, stock: s.stock === undefined || s.stock === null || s.stock === '' ? Infinity : Number(s.stock), max: s.stock === undefined || s.stock === null || s.stock === '' ? Infinity : Number(s.stock) };
        r = { def, items, sig }; blockShops.set(b, r);
      }
      return r;
    }
    if (shopRt[id]) return shopRt[id];
    const def = D.shops[id]; if (!def) return null;
    const items = {};
    for (const s of (def.items || [])) items[s.id] = { price: Number(s.price) || info(s.id).value, stock: s.stock === undefined ? Infinity : Number(s.stock), max: s.stock === undefined ? Infinity : Number(s.stock) };
    return (shopRt[id] = { def, items });
  }
  const shopTotal = (sh) => Object.values(sh.items).reduce((a, x) => a + (isFinite(x.stock) ? x.stock : 0), 0);
  const sellPrice = (sh, id) => Math.max(1, Math.floor((sh.items[id] ? sh.items[id].price : info(id).value) * (Number(sh.def.sellRatio) || 0.5)));

  const machineOf = (b, craft) => {
    b.meta = b.meta || {};
    const m = b.meta.machine || (b.meta.machine = { slots: [], temp: (craft.temps || [100])[Math.min(1, (craft.temps || [100]).length - 1)], time: 0, autoTime: (craft.times || [30])[2] || 30, running: false, quality: 0, progress: 0, output: null, last: '' });
    while (m.slots.length < (craft.slots || 3)) m.slots.push(null);
    return m;
  };
  // a placed machine can have its own settings (edit mode, L3): which machine it is, and overrides of that machine's values
  const craftIdOf = (b, base) => { const id = b && b.meta && b.meta.props && b.meta.props.craftId; return id && D.crafts[id] ? id : base; };
  function craftFor(id, b) {
    const c = D.crafts[id]; if (!c) return null;
    const ov = b && b.meta && b.meta.props && b.meta.props.craftOv;
    const out = ov && Object.keys(ov).length ? Object.assign({}, c, ov) : c;
    return out.ui === 'timed' && out.mode === 'auto' && !Array.isArray(out.times) ? Object.assign({}, out, { times: [10, 20, 30, 40, 50, 60, 70, 80, 90, 120] }) : out;
  }
  const recipeList = (craftId) => { const c = D.crafts[craftId]; return (c && D.recipes[c.recipes] && D.recipes[c.recipes].recipes) || []; };

  function qualityBucket(q) { return q < 34 ? 'low' : q < 67 ? 'mid' : 'high'; }
  function extrasOf(craft, m) {
    const e = {};
    if (craft.ui === 'timed') { e.temp = m.temp; e.time = Math.floor(m.time / (craft.timeStep || 10)) * (craft.timeStep || 10); }
    if (craft.quality) e.quality = qualityBucket(m.quality);
    return e;
  }
  function tally(slots) { const t = {}; for (const s of slots) if (s && s.n > 0) t[s.id] = (t[s.id] || 0) + s.n; return t; }
  function matchRecipe(recipes, slots, extras) {
    const t = tally(slots), keys = Object.keys(t);
    let best = null, bestScore = -1;
    for (const r of recipes) {
      const rk = Object.keys(r.ingredients || {});
      if (rk.length !== keys.length || !rk.every(k => t[k] === r.ingredients[k])) continue;
      let ok = true, score = 0;
      for (const [k, v] of Object.entries(r.extras || {})) {
        const val = extras[k];
        if (v && typeof v === 'object') ok = ok && val !== undefined && val >= (v.min ?? -Infinity) && val <= (v.max ?? Infinity);
        else ok = ok && val === v;
        score++;
      }
      if (ok && score > bestScore) { best = r; bestScore = score; }
    }
    return best;
  }

  function giveOutput(m, out) {
    if (!m.output) m.output = { id: out.id, n: out.count || 1 };
    else if (m.output.id === out.id) m.output.n += out.count || 1;
    else return false;
    return true;
  }
  // crafts with "minigame":"sewing" run the sewing game instead of the plain timer; "minigameMode": manual | auto | choose, "passScore": 0-100
  function startMinigame(c, m) {
    if (!m.slots.some(Boolean)) return say('Put something in first.');
    const key = ui.craftId, b = ui.b || { meta: {} };
    if (!matchRecipe(recipeList(key), m.slots, extrasOf(c, m))) { say('Nothing useful can be made from that.'); tone(180, 0.2, 'sawtooth', 0.06); return; }
    const pass = c.passScore == null ? 50 : c.passScore;
    Sewing.start({ mode: c.minigameMode || 'choose', pattern: c.pattern || undefined, stitchLength: c.stitchLength || undefined }, (res) => {
      if (!ui) return;
      if (!res || res.quit) { say('Sewing cancelled.'); render(); return; }
      if (res.score >= pass) { finishMachine(b, c, key); if (ui) { ui.msg = (machineOf(b, c).last || '') + ' (stitching ' + res.score + '%)'; render(); } }
      else { say('Too messy (' + res.score + '%) - you need ' + pass + '%. Nothing was used, try again.'); tone(180, 0.2, 'sawtooth', 0.06); render(); }
    });
  }
  function finishMachine(b, craft, craftId) {
    const m = machineOf(b, craft);
    m.running = false; m.progress = 0;
    const r = matchRecipe(recipeList(craftId), m.slots, extrasOf(craft, m));
    if (r && giveOutput(m, r.output)) {
      m.slots = m.slots.map(() => null);
      m.last = `Made ${info(r.output.id).name}${(r.output.count || 1) > 1 ? ' x' + r.output.count : ''}!`;
      tone(660, 0.12, 'triangle', 0.08); tone(880, 0.18, 'triangle', 0.08);
    } else {
      m.last = r ? 'Take the output first.' : 'Nothing useful came out.';
      tone(180, 0.2, 'sawtooth', 0.06);
    }
    if (ui && ui.b === b) { ui.msg = m.last; render(); }
  }

  function tickMachines(dt) {
    for (const e of scanList) {
      if (e.kind !== 'craft') continue;
      const craftId = craftIdOf(e.b, e.def.craft), craft = craftFor(craftId, e.b); if (!craft) continue;
      const m = e.b.meta && e.b.meta.machine; if (!m || !m.running) continue;
      if (craft.ui === 'timed') {
        m.time += dt * (craft.gameMinutesPerSecond || 10);
        if (craft.quality) m.quality = Math.max(0, m.quality - 4 * dt);
        if (craft.mode === 'auto' && m.time >= m.autoTime) finishMachine(e.b, craft, craftId);
      } else if (craft.ui === 'animated') {
        m.progress += dt / (craft.animSeconds || 2.5);
        if (m.progress >= 1) finishMachine(e.b, craft, craftId);
      }
    }
  }

  // ------------------------------------------------------------------ interactables in the world
  function metaOf(b) { return window.TilesetEngine?.lookup?.(b.type)?.data?.metadata || null; }
  function scan(dt) {
    const map = ctx().blocksMap;
    scanT -= dt;
    if (scanT > 0 && scanMap === map && scanSize === map.size) return;
    scanT = 0.5; scanMap = map; scanSize = map.size; scanList = [];
    for (const b of map.values()) {
      if (!b) continue;
      const md = metaOf(b);
      if (md && md.interact) scanList.push({ b, kind: md.interact, def: md });
    }
    for (const [k, s] of labelSprites) if (!scanList.some(e => e.b === s.b)) { s.sprite.parent && s.sprite.parent.remove(s.sprite); s.sprite.material.map?.dispose(); s.sprite.material.dispose(); labelSprites.delete(k); }
  }

  function syncChest(e) {
    const c = chestOf(e.b);
    const key = `${e.b.x},${e.b.y},${e.b.z}`;
    // tint the chest body and lid
    if (e.b.mesh && e._tint !== c.color) {
      e._tint = c.color;
      let i = 0;
      e.b.mesh.traverse(o => { if (o.isMesh && o.material && o.material.color && i < 2) { o.material.color.set(c.color); if (i === 1) o.material.color.multiplyScalar(0.8); i++; } });
    }
    let s = labelSprites.get(key);
    if (!c.label) { if (s) { s.sprite.parent && s.sprite.parent.remove(s.sprite); labelSprites.delete(key); } return; }
    if (s && s.text === c.label) return;
    if (s) { s.sprite.parent && s.sprite.parent.remove(s.sprite); s.sprite.material.map?.dispose(); s.sprite.material.dispose(); }
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = 'rgba(15,23,42,0.75)'; g.fillRect(0, 8, 256, 48);
    g.font = 'bold 30px sans-serif'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(c.label.slice(0, 16), 128, 33);
    const tex = new THREE.CanvasTexture(cv);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sprite.scale.set(1.6, 0.4, 1); sprite.position.set(e.b.x, e.b.y + 0.95, e.b.z); sprite.renderOrder = 8;
    (WorldEngine.worldGroup || WorldEngine.scene).add(sprite);
    labelSprites.set(key, { sprite, text: c.label, b: e.b });
  }

  function promptFor(p) {
    const e = p.activeInteract; if (!e) return '';
    const nm = ((e.b.meta && e.b.meta.props && e.b.meta.props.label) || e.def.label || cap(e.b.type));
    switch (e.kind) {
      case 'chest': { const c = chestOf(e.b); return `P${p.id + 1} ${c.label || nm}${c.locked ? ' 🔒' : ''}: Fire to ${c.locked ? 'unlock' : 'open'}${c.editable === false ? '' : ' • Triangle to edit'}`; }
      case 'shop': return `P${p.id + 1} ${D.shops[e.def.shop]?.name || nm}: Fire to trade`;
      case 'craft': return `P${p.id + 1} ${D.crafts[e.def.craft]?.name || nm}: Fire to use`;
      case 'quest': return `P${p.id + 1} ${D.quests[e.def.giver]?.name || nm}: Fire to talk`;
      case 'talk': return `P${p.id + 1} ${nm}: Fire to talk`;
      case 'plantgame': return `P${p.id + 1} ${window.Plants ? Plants.potLabel(e.b) : 'Plant pot'}: Fire to plant / maintain / clear / view`;
      case 'fuelpump': return `P${p.id + 1} Fuel pump: Square to ${p.nozzle ? 'hang up the nozzle' : 'pick up the hose'}`;
      case 'switch': return `P${p.id + 1} ${e.def.label || nm}: Fire to flip`;
      default: return `P${p.id + 1} ${nm}: Fire`;
    }
  }

  function update(dt, players) {
    const S = stateOf();
    if (ui && (S.matchEnded || S.screen === 'menu' || (S.screen === 'edit' && !S.isPreviewingEdit && ui.kind !== 'props' && ui.kind !== 'edit'))) close();   // the match ended / left the game: never trap the player in a screen
    scan(dt);
    tickMachines(dt);
    if (window.Plants && Plants.potTick) Plants.potTick(dt, scanList.filter(e => e.kind === 'plantgame'), WorldEngine.worldGroup || WorldEngine.scene);
    const editing = S.screen === 'edit' && !S.isPreviewingEdit;
    for (const e of scanList) if (e.kind === 'chest') syncChest(e);
    for (const p of players) {
      if (!p || !p.pos) continue;
      p.activeInteract = null;
      if (editing && (p.dying || p.drivingCarId)) continue;
      if (p.uiOpen || !(p.hp > 0) || p.drivingCarId || p.ropeState || p.poleState || p.zipState || p.sw?.ball) continue;
      let best = null, bd = 2.3;
      for (const e of scanList) {
        if (editing && e.kind !== 'plantgame') continue;   // while building only plant pots take the Fire button (it beats the destroy gun)
        const d = Math.hypot(e.b.x - p.pos.x, e.b.z - p.pos.z);
        if (d < bd && p.pos.y > e.b.y - 2.5 && p.pos.y < e.b.y + 2.5) { bd = d; best = e; }
      }
      p.activeInteract = best;
    }
  }

  // ------------------------------------------------------------------ opening things
  function trigger(p, spec) {
    if (!p || p.uiOpen) return false;
    switch (spec.interact) {
      case 'chest': {
        if (!spec.b) return false; const c = chestOf(spec.b);
        if (c.locked) {   // a locked chest opens with its key item (the key stays with you)
          if (count(p, c.keyItem || 'magic_key') > 0) { c.locked = false; toast(p, '🔓 Unlocked with the ' + info(c.keyItem || 'magic_key').name); tone(660, 0.12, 'triangle', 0.07); return true; }
          toast(p, '🔒 Locked - needs ' + info(c.keyItem || 'magic_key').name + (c.breakable ? ' (or break it open)' : '')); tone(180, 0.15, 'sawtooth', 0.06); return true;
        }
        return !!open(p, { kind: 'chest', b: spec.b });
      }
      case 'shop': return open(p, { kind: 'shop', shopId: spec.shop, b: spec.b || null });
      case 'craft': return open(p, { kind: 'craft', craftId: spec.craft, b: spec.b || null, mem: spec.b ? null : {} });
      case 'quest': window.GlobalQuests?.visit(p, [spec.giver, D.quests[spec.giver]?.name]); return open(p, { kind: 'quest', giverId: spec.giver, b: spec.b || null });
      case 'talk': return !!(window.Talk && Talk.open && (Talk.open(p, { id: spec.talk, b: spec.b }), true));
      case 'plantgame': return !!(window.Plants && (Plants.open(p, spec.b ? { pot: { b: spec.b } } : null), true));
      case 'switch': return !!(window.GameplayEngine?.flipSwitchBlock && spec.b && window.GameplayEngine.flipSwitchBlock(p, spec.b));
      default: return false;
    }
  }
  function tryInteract(p) {
    const e = p.activeInteract; if (!e || p.uiOpen) return false;
    const md = e.def;
    return trigger(p, { interact: md.interact, shop: md.shop, craft: md.craft, giver: md.giver, talk: (e.b.meta && e.b.meta.props && e.b.meta.props.talk) || md.talk, b: e.b });
  }
  // generic properties screen: openProps(player, { title, rows: () => [{t:'num'|'choice'|'toggle'|'action'|'header'|'info', label, get, set, ...}], onClose })
  function openProps(p, spec) {
    if (ui || !p) return false;
    return open(p, { kind: 'props', title: spec.title, rows: spec.rows, onClose: spec.onClose });
  }
  // ---- edit-mode L3 properties of a chest (changes apply to the map as you make them)
  const SWATCHES = [['#b45309', 'Wood'], ['#dc2626', 'Red'], ['#16a34a', 'Green'], ['#2563eb', 'Blue'], ['#7c3aed', 'Purple'], ['#0891b2', 'Teal'], ['#f59e0b', 'Gold'], ['#475569', 'Iron']];
  function chestRows(p, b) {
    const c = chestOf(b), opts = () => allIds().map(id => ({ v: id, l: info(id).name }));
    const rows = [{ t: 'header', label: 'Chest' },
      { t: 'info', label: 'Label: ' + (c.label || '(none)') },
      { t: 'action', label: '✎ Change the label…', run: () => { close(); open(p, { kind: 'edit', b }); } },
      { t: 'choice', label: 'Colour', options: SWATCHES.map(s => ({ v: s[0], l: s[1] })), get: () => c.color, set: (v) => { c.color = v; } },
      { t: 'toggle', label: 'Locked', get: () => !!c.locked, set: (v) => { c.locked = v; } },
      { t: 'choice', label: '   Key item that unlocks it', options: opts, get: () => c.keyItem || 'magic_key', set: (v) => { c.keyItem = v; } },
      { t: 'toggle', label: 'Breakable (spells / explosions; drops its contents)', get: () => !!c.breakable, set: (v) => { c.breakable = v; } },
      { t: 'toggle', label: 'Players can edit its label / colour in play', get: () => c.editable !== false, set: (v) => { c.editable = v; } },
      { t: 'header', label: 'Contents' }];
    const ids = Object.keys(c.items).filter(k => c.items[k] > 0);
    if (!ids.length) rows.push({ t: 'info', label: 'Empty.' });
    ids.forEach((k) => {
      rows.push({ t: 'choice', label: '   Item', options: opts, get: () => k, set: (v) => { if (v === k) return; c.items[v] = (c.items[v] || 0) + c.items[k]; delete c.items[k]; } });
      rows.push({ t: 'num', label: '      how many', get: () => c.items[k] || 1, set: (v) => { if (c.items[k] !== undefined) c.items[k] = Math.max(1, Math.round(v)); }, step: 1, min: 1, max: 999, dec: 0 });
      rows.push({ t: 'action', label: '      ✖ Remove', run: () => { delete c.items[k]; } });
    });
    rows.push({ t: 'action', label: '➕ Add an item', run: () => { const f = allIds().find(id => !(c.items[id] > 0)); if (f) c.items[f] = 1; } });
    return rows;
  }
  // a chest that is destroyed in play spills everything in it
  function onChestBroken(b) {
    const c = b && b.meta && b.meta.chest; if (!c) return; const GE = window.GameplayEngine; if (!GE || !GE.spawnDroppedMaterial) return;
    let i = 0; for (const id of Object.keys(c.items || {})) { const k = c.items[id]; if (k > 0) { GE.spawnDroppedMaterial(id, b.x + ((i % 3) - 1) * 0.3, b.y, b.z + (Math.floor(i / 3) % 3 - 1) * 0.3, k); i++; } }
    c.items = {};
  }
  const chestBreakable = (b) => !!(b && b.meta && b.meta.chest && b.meta.chest.breakable);

  function tryEdit(p) {
    const e = p.activeInteract;
    if (e && e.kind !== 'chest' && !p.uiOpen) { const P = (e.b.meta = e.b.meta || {}, e.b.meta.props = e.b.meta.props || {}); if (P.labelEditable === false) return false; return open(p, { kind: 'edit', b: e.b, plain: true }); }   // any other object: Triangle renames it
    if (!e || e.kind !== 'chest' || p.uiOpen) return false;
    if (chestOf(e.b).editable === false) { toast(p, 'This chest cannot be edited'); return true; }
    return open(p, { kind: 'edit', b: e.b });
  }

  // ================================================================== UI
  let styleDone = false;
  function injectStyle() {
    if (styleDone) return; styleDone = true;
    const st = document.createElement('style');
    st.textContent = `
#inv-modal{position:fixed;inset:0;z-index:80;background:rgba(2,6,23,.72);display:flex;align-items:center;justify-content:center;font-family:ui-sans-serif,system-ui,sans-serif;color:#e2e8f0}
#inv-modal .inv-win{width:min(960px,96vw);max-height:94vh;display:flex;flex-direction:column;gap:8px;background:#0f172a;border:1px solid #475569;border-radius:14px;padding:12px;box-shadow:0 20px 60px rgba(0,0,0,.6)}
#inv-modal .inv-head{display:flex;align-items:center;gap:12px}
#inv-modal .inv-title{font-weight:800;font-size:16px;color:#fff}
#inv-modal .inv-coins{margin-left:auto;font-weight:700;color:#fde047}
#inv-modal .inv-hint{font-size:10px;color:#94a3b8;font-family:ui-monospace,monospace}
#inv-modal .inv-body{display:grid;grid-template-columns:1fr 1fr;gap:10px;min-height:0}
#inv-modal .inv-pane{background:#111c33;border:1px solid #334155;border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;min-height:0}
#inv-modal .inv-pt{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8;font-weight:700}
#inv-modal .inv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:6px;overflow:auto;max-height:36vh;padding:2px}
#inv-modal .inv-f{cursor:pointer;background:#1e293b;border:2px solid #334155;border-radius:8px;color:#e2e8f0;padding:5px 6px;text-align:left;font-size:12px;line-height:1.25}
#inv-modal .inv-f:hover{border-color:#64748b}
#inv-modal .inv-f.inv-focus{border-color:#fbbf24;background:#2a3550;box-shadow:0 0 0 2px rgba(251,191,36,.35)}
#inv-modal .inv-f.inv-off{opacity:.38;filter:grayscale(1)}
#inv-modal .inv-f.inv-sel{border-color:#22d3ee}
#inv-modal .inv-ic{font-size:20px;margin-right:4px}
#inv-modal .inv-n{float:right;color:#fde047;font-weight:700}
#inv-modal .inv-sub{display:block;font-size:10px;color:#94a3b8}
#inv-modal .inv-act{display:flex;gap:6px;flex-wrap:wrap}
#inv-modal .inv-act .inv-f{text-align:center;font-weight:700;background:#334155}
#inv-modal .inv-detail{display:flex;gap:10px;align-items:center;background:#111c33;border:1px solid #334155;border-radius:10px;padding:8px;min-height:104px}
#inv-modal .inv-prev{width:96px;height:96px;flex:0 0 96px;display:flex;align-items:center;justify-content:center;background:#0b1220;border-radius:8px;font-size:48px}
#inv-modal .inv-prev img{width:96px;height:96px}
#inv-modal .inv-dn{font-weight:800;color:#fff}
#inv-modal .inv-dd{font-size:12px;color:#cbd5e1}
#inv-modal .inv-dm{font-size:11px;color:#7dd3fc}
#inv-modal .inv-qty{margin-left:auto;display:flex;align-items:center;gap:6px;font-weight:700}
#inv-modal .inv-qty .inv-f{padding:3px 10px}
#inv-modal .inv-plbl{min-width:210px;color:#cbd5e1}
#inv-modal .inv-pval{min-width:150px;text-align:center;color:#fff}
#inv-modal .inv-msg{font-size:12px;color:#fde68a;min-height:16px}
#inv-modal .inv-bar{height:8px;background:#1e293b;border-radius:4px;overflow:hidden}
#inv-modal .inv-bar>div{height:100%;background:#f97316}
#inv-modal .inv-say{background:#1e1b4b;border:1px solid #6366f1;border-radius:8px;padding:8px;font-size:13px;color:#e0e7ff}
#inv-modal .inv-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px}
#inv-modal .inv-tabs{display:flex;gap:4px;flex-wrap:wrap}
#inv-modal .inv-tab{padding:3px 9px;font-weight:700;font-size:11px}
#inv-modal .inv-sw{width:34px;height:26px;padding:0;border-radius:6px}
#inv-modal .inv-book{font-size:11px;color:#cbd5e1;max-height:20vh;overflow:auto;background:#0b1220;border-radius:6px;padding:6px}
#inv-modal input[type=text]{background:#0b1220;border:1px solid #475569;border-radius:6px;color:#fff;padding:4px 8px;width:160px}
@media(max-width:700px){#inv-modal .inv-body{grid-template-columns:1fr}}`;
    document.head.appendChild(st);
  }

  const openStorage = (p, b) => !!open(p, { kind: 'chest', b });
  function open(p, spec) {
    if (ui) return false;
    injectStyle();
    const S = stateOf();
    ui = Object.assign({ p, pid: p.id, tab: 'all', shopMode: null, focusKey: null, qty: 1, detail: null, msg: '', book: false, opened: performance.now(), prev: {}, lastDir: 0, say: 0 }, spec);
    if (spec.kind === 'shop') { ui.shop = shopOf(spec.shopId, spec.b); if (!ui.shop) { ui = null; toast(p, 'This shop is closed.'); return false; } }
    if (spec.kind === 'craft') {
      ui.craftId = craftIdOf(spec.b, spec.craftId);
      ui.craft = craftFor(ui.craftId, spec.b);
      if (!ui.craft) { ui = null; toast(p, 'Unknown craft: ' + spec.craftId); return false; }
      ui.m = spec.b ? machineOf(spec.b, ui.craft) : (spec.mem.m = spec.mem.m || machineOf({ meta: {} }, ui.craft));
    }
    if (spec.kind === 'quest') {
      ui.giver = D.quests[spec.giverId];
      if (!ui.giver) { ui = null; toast(p, 'Nobody here.'); return false; }
      const qo = spec.b && spec.b.meta && spec.b.meta.props && spec.b.meta.props.quests;   // this quest giver's own quests (edit-mode properties menu)
      if (Array.isArray(qo) && qo.length) ui.giver = Object.assign({}, ui.giver, { recipes: qo });
      ui.slots = new Array(ui.giver.slots || 3).fill(null); ui.sel = 0; ui.qsel = 0; ui.say = 0;
    }
    if (spec.kind === 'edit') { ui.plain = !!spec.plain; ui.draft = spec.plain ? { label: (spec.b.meta.props && spec.b.meta.props.label) || '' } : Object.assign({}, chestOf(spec.b)); }
    p.uiOpen = true;
    p.vel && (p.vel.x = 0, p.vel.z = 0);
    const root = document.createElement('div'); root.id = 'inv-modal';
    root.innerHTML = `<div class="inv-win"><div class="inv-head"><span class="inv-title"></span><span class="inv-hint"></span><span class="inv-coins"></span></div>
      <div class="inv-body"><div class="inv-pane inv-left"></div><div class="inv-pane inv-right"></div></div>
      <div class="inv-msg"></div><div class="inv-detail"></div></div>`;
    document.body.appendChild(root);
    ui.root = root;
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    ui.kd = (e) => onKey(e);
    window.addEventListener('keydown', ui.kd, true);
    ui.raf = requestAnimationFrame(loop);
    const pad = padFor(p.id); ui.prev = pad ? padSnapshot(pad) : {};
    tone(520, 0.08, 'triangle', 0.07);
    render();
    return true;
  }

  // Circle / Esc: step back inside a shop, otherwise close
  function closeOrBack() { if (ui && ui.kind === 'quest' && ui.picking) { ui.picking = false; ui.focusKey = 'slot:' + ui.sel; render(); return; } if (ui && ui.kind === 'shop' && ui.shopMode) { ui.shopMode = null; ui.focusKey = null; ui.focusIdx = 0; render(); return; } close(); }

  function close() {
    if (!ui) return;
    const p = ui.p;
    const onClose = ui.onClose;
    if (ui.kind === 'quest') { for (const s of ui.slots) if (s) add(p, s.id, s.n); }
    cancelAnimationFrame(ui.raf);
    window.removeEventListener('keydown', ui.kd, true);
    ui.root.remove();
    p.uiOpen = false;
    p.uiSuppressUntil = performance.now() + 250;   // the button that closed the menu must not also fire a weapon / the block gun
    p.hangCooldown = 0.2;
    ui = null;
    if (onClose) { try { onClose(); } catch (e) { console.warn(e); } }
    tone(380, 0.08, 'triangle', 0.06);
    window.UIEngine?.renderHotbar?.();
    window.UIEngine?.updateHudStats?.();
  }

  // ---- rendering
  const itemBtn = (side, id, n, sub, off, key) => {
    const i = info(id);
    return `<button class="inv-f inv-item${off ? ' inv-off' : ''}" data-side="${side}" data-id="${id}" data-key="${key || side + ':' + id}"><span class="inv-ic">${i.icon || '📦'}</span>${i.name}<span class="inv-n">${n === undefined ? '' : '×' + n}</span>${sub ? `<span class="inv-sub">${sub}</span>` : ''}</button>`;
  };
  const actBtn = (act, label, key) => `<button class="inv-f" data-act="${act}" data-key="${key || 'act:' + act}">${label}</button>`;

  function render() {
    if (!ui) return;
    const p = ui.p, root = ui.root;
    const S = stateOf();
    const L = root.querySelector('.inv-left'), R = root.querySelector('.inv-right');
    const focusKey = ui.focusKey;
    root.querySelector('.inv-coins').textContent = '🪙 ' + count(p, 'coin');
    root.querySelector('.inv-hint').textContent = 'Fire/Enter: move • Square/Shift+Enter: all • L1/R1 or Q/E: amount • L2/R2 or [ ]: tab • Triangle/U: use • Circle/Esc: back';
    const mine = list(p).filter(e => tabOf(e.id) === ui.tab || ui.tab === 'all');
    const tabsHtml = `<div class="inv-tabs">${TABS.map(t => `<button class="inv-f inv-tab${ui.tab === t.id ? ' inv-sel' : ''}" data-act="tab" data-val="${t.id}" data-key="tab:${t.id}">${t.label}</button>`).join('')}</div>`;
    const myGrid = (sellMode) => mine.map(e => {
      const sub = sellMode ? (isCoin(e.id) ? 'not for sale' : `sells for ${sellPrice(ui.shop, e.id)}🪙`) : '';
      return itemBtn('r', e.id, e.n, sub, sellMode && isCoin(e.id));
    }).join('') || '<div class="inv-sub">Nothing here.</div>';
    let title = '', left = '', rt = `<div class="inv-pt">Your inventory</div>${tabsHtml}<div class="inv-grid">${myGrid(ui.kind === 'shop')}</div>`;
    L.style.display = ''; R.style.display = '';
    if (ui.kind === 'chest') {
      const c = chestOf(ui.b); title = c.label || 'Chest';
      const cl = chestAcc(ui.b).list();
      const slots = c.capacity === undefined ? '' : `<div class="inv-sub">${VehicleModel.usedSlots(c.items, sizeOf)} of ${c.capacity} slots used</div>`;
      left = `<div class="inv-pt">${title}</div>${slots}<div class="inv-grid">${cl.map(e => itemBtn('l', e.id, e.n)).join('') || '<div class="inv-sub">Empty.</div>'}</div><div class="inv-act">${actBtn('takeall', 'Take all')}</div>`;
      rt += `<div class="inv-act">${actBtn('storeall', 'Store all')}</div>`;
    } else if (ui.kind === 'shop') {
      const sh = ui.shop; title = sh.def.name;
      const head = `<div class="inv-pt">${sh.def.name}</div><div class="inv-sub">${sh.def.description || ''}</div>`;
      if (!ui.shopMode) {
        // first choice: buy or sell
        left = head + `<div class="inv-sub">Buys your items at ${Math.round((sh.def.sellRatio || 0.5) * 100)}% of their value.</div><div class="inv-act">${actBtn('shopbuy', '🛒 Buy', 'sm:buy')}${actBtn('shopsell', '💰 Sell', 'sm:sell')}${actBtn('closeui', 'Leave', 'sm:leave')}</div>`;
        R.style.display = 'none';
      } else if (ui.shopMode === 'buy') {
        const ids = Object.keys(sh.items);
        left = head + `<div class="inv-pt">For sale</div><div class="inv-grid">${ids.map(id => {
          const it = sh.items[id]; const out = it.stock <= 0;
          return itemBtn('l', id, isFinite(it.stock) ? it.stock : '∞', out ? 'SOLD OUT' : `${it.price}🪙 • you have ${count(p, id)}`, out);
        }).join('')}</div><div class="inv-act">${actBtn('shopback', '◀ Back')}</div>`;
        R.style.display = 'none';
      } else {
        L.style.display = 'none';
        rt = `<div class="inv-pt">Sell to ${sh.def.name}</div>${tabsHtml}<div class="inv-grid">${myGrid(true)}</div><div class="inv-act">${actBtn('shopback', '◀ Back')}</div>`;
      }
    } else if (ui.kind === 'craft' || ui.kind === 'quest') {
      left = renderCraftLeft();
      title = ui.kind === 'quest' ? ui.giver.name : ui.craft.name;
      if (ui.kind === 'quest' && !ui.picking) R.style.display = 'none';   // your inventory only opens once you click a box to fill
    } else if (ui.kind === 'props') {
      // generic "object properties" screen used by the edit-mode L3 menu: rows are closures supplied by the caller
      title = ui.title || 'Properties';
      const rows = ui.rows();
      left = rows.map((r, i) => {
        const k = (a) => `data-act="${a}" data-val="${i}" data-key="${a}:${i}"`;
        const esc = (v) => String(v).replace(/</g, '&lt;');
        if (r.t === 'header') return `<div class="inv-pt">${esc(r.label)}</div>`;
        if (r.t === 'info') return `<div class="inv-sub">${esc(r.label)}</div>`;
        if (r.t === 'toggle') return `<div class="inv-row"><span class="inv-plbl">${esc(r.label)}</span><button class="inv-f" ${k('pt')}>${r.get() ? '✔ ON' : '✖ OFF'}</button></div>`;
        if (r.t === 'action') return `<div class="inv-act"><button class="inv-f" ${k('pa')}>${esc(r.label)}</button></div>`;
        let val = '';
        if (r.t === 'num') val = Number(r.get()).toFixed(r.dec === undefined ? 1 : r.dec) + (r.unit || '');
        else { const o = ((typeof r.options === 'function' ? r.options() : r.options) || []).find(x => x.v === r.get()); val = o ? o.l : String(r.get()); }
        return `<div class="inv-row"><span class="inv-plbl">${esc(r.label)}</span><button class="inv-f" ${k('pm')}>◀</button><b class="inv-pval">${esc(val)}</b><button class="inv-f" ${k('pp')}>▶</button></div>`;
      }).join('');
      R.style.display = 'none';
      root.querySelector('.inv-detail').style.display = 'none';
      root.querySelector('.inv-hint').textContent = 'D-pad / arrows: move • Fire/Enter: change or press • Circle/Esc: close';
    } else if (ui.kind === 'edit') {
      title = ui.plain ? 'Rename' : 'Edit chest';
      const swatches = ['#b45309', '#dc2626', '#16a34a', '#2563eb', '#7c3aed', '#0891b2', '#f59e0b', '#475569'];
      const presets = ['Loot', 'Food', 'Tools', 'Weapons', 'Treasure', 'Spare', 'Gems', 'Materials'];
      left = (ui.plain ? '' : `<div class="inv-pt">Colour</div><div class="inv-row">${swatches.map(c => `<button class="inv-f inv-sw${ui.draft.color === c ? ' inv-sel' : ''}" style="background:${c}" data-act="color" data-val="${c}" data-key="sw:${c}"></button>`).join('')}</div>
        `) + `<div class="inv-pt">Label${ui.plain ? '' : ' (shown in front of the chest)'}</div><div class="inv-row"><input type="text" maxlength="16" value="${(ui.draft.label || '').replace(/"/g, '&quot;')}" id="inv-label"></div>
        <div class="inv-row">${presets.map(t => `<button class="inv-f" data-act="label" data-val="${t}" data-key="pl:${t}">${t}</button>`).join('')}</div>
        <div class="inv-act">${actBtn('saveedit', 'Save')}${actBtn('closeui', 'Cancel')}</div>`;
      rt = '<div class="inv-pt">Preview</div><div class="inv-sub">The chest will be tinted this colour and show the label above it.</div>';
    }
    root.querySelector('.inv-title').textContent = title;
    L.innerHTML = left; R.innerHTML = rt;
    root.querySelector('.inv-msg').textContent = ui.msg || '';
    // restore focus
    const fs = focusables();
    let target = fs.find(x => x.dataset.key === focusKey) || fs[Math.min(ui.focusIdx || 0, fs.length - 1)] || fs[0];
    for (const f of fs) {
      f.addEventListener('mouseenter', () => setFocus(f));
      f.addEventListener('click', (e) => { setFocus(f); activate(e.shiftKey); });
    }
    if (target) setFocus(target, true);
    const lab = root.querySelector('#inv-label');
    if (lab) lab.addEventListener('input', () => { ui.draft.label = lab.value; });
    showDetail();
  }

  function renderCraftLeft() {
    const p = ui.p;
    if (ui.kind === 'quest') {
      const g = ui.giver, say = g.say || [];
      let h = `<div class="inv-pt">${g.name}</div><div class="inv-say">${say[Math.min(ui.say, say.length - 1)] || ''}</div>`;
      if (ui.say < say.length - 1) return h + `<div class="inv-act">${actBtn('next', 'Next ▶')}</div>`;
      const rs = g.recipes || [];
      h += `<div class="inv-pt">What I need</div><div class="inv-grid">${rs.map((r, i) => `<button class="inv-f${ui.qsel === i ? ' inv-sel' : ''}" data-act="qpick" data-val="${i}" data-key="q:${i}"><b>${r.name}</b><span class="inv-sub">${r.description || ''}</span><span class="inv-sub">Give: ${Object.entries(r.ingredients).map(([k, v]) => v + ' ' + info(k).name).join(', ')} → ${r.output.count || 1} ${info(r.output.id).name}</span></button>`).join('')}</div>`;
      h += `<div class="inv-pt">Put the items here</div><div class="inv-grid">${slotBtns(ui.slots)}</div><div class="inv-act">${actBtn('take', 'Take this')}</div>`;
      return h;
    }
    const c = ui.craft, m = ui.m;
    let h = `<div class="inv-pt">${c.name}</div><div class="inv-sub">${c.description || ''}</div><div class="inv-grid">${slotBtns(m.slots)}</div>`;
    const busy = m.running;
    if (c.ui === 'boxes') h += `<div class="inv-act">${actBtn('make', 'Make')}</div>`;
    else if (c.ui === 'animated') {
      h += `<div class="inv-bar"><div style="width:${Math.round(m.progress * 100)}%"></div></div><div class="inv-act">${actBtn('make', busy ? c.verb + 'ing…' : c.verb || 'Start')}</div>`;
    } else if (c.ui === 'timed') {
      h += `<div class="inv-row">Temp ${actBtn('tdn', '−')}<b>${m.temp}°</b>${actBtn('tup', '+')}`;
      if (c.mode === 'auto') h += ` &nbsp; Time ${actBtn('adn', '−')}<b>${m.autoTime} min</b>${actBtn('aup', '+')}`;
      h += `</div><div class="inv-row">Heat time: <b>${Math.floor(m.time)} game min</b>${c.quality ? ` • Quality: <b>${qualityBucket(m.quality)}</b>` : ''}</div>`;
      if (c.quality && busy) h += `<div class="inv-bar"><div style="width:${Math.round(m.quality)}%;background:#22c55e"></div></div><div class="inv-sub">Tap left / right alternately to keep the flame lively!</div>`;
      h += `<div class="inv-act">${actBtn('power', busy ? 'Turn OFF' : 'Turn ON')}</div>`;
    }
    h += `<div class="inv-pt">Output</div><div class="inv-grid">${m.output ? itemBtn('o', m.output.id, m.output.n, 'Take it', false, 'out') : '<div class="inv-sub">Nothing yet.</div>'}</div>`;
    h += `<div class="inv-act">${actBtn('book', ui.book ? 'Hide recipes' : 'Recipes')}</div>`;
    if (ui.book) h += `<div class="inv-book">${recipeList(ui.craftId).map(r => `<div><b>${r.name}</b>: ${Object.entries(r.ingredients).map(([k, v]) => v + ' ' + info(k).name).join(' + ')}${r.extras ? ' (' + Object.entries(r.extras).map(([k, v]) => k + ' ' + (typeof v === 'object' ? v.min + '–' + v.max : v)).join(', ') + ')' : ''}</div>`).join('')}</div>`;
    return h;
  }
  function slotBtns(slots) {
    return slots.map((s, i) => `<button class="inv-f inv-slot${(ui.sel === i || (ui.kind === 'craft' && ui.selSlot === i)) ? ' inv-sel' : ''}" data-side="s" data-slot="${i}" data-id="${s ? s.id : ''}" data-key="slot:${i}">${s ? `<span class="inv-ic">${info(s.id).icon}</span>${info(s.id).name}<span class="inv-n">×${s.n}</span>` : `<span class="inv-sub">Box ${i + 1} — empty</span>`}</button>`).join('');
  }

  const focusables = () => Array.from(ui.root.querySelectorAll('.inv-f')).filter(x => !x.disabled);
  function setFocus(el, silent) {
    const fs = focusables();
    fs.forEach(f => f.classList.toggle('inv-focus', f === el));
    const key = el.dataset.key;
    if (ui.focusKey !== key) ui.qty = 1;
    ui.focusKey = key; ui.focusIdx = fs.indexOf(el);
    el.scrollIntoView && el.scrollIntoView({ block: 'nearest' });
    if (!silent) tone(700, 0.025, 'square', 0.03);
    showDetail();
  }
  const focused = () => (ui ? ui.root.querySelector('.inv-focus') : null);

  function selectedItem() {
    const el = focused(); if (!el) return null;
    const id = el.dataset.id; if (!id) return null;
    return { id, side: el.dataset.side, el };
  }
  function maxQty(sel) {
    if (!sel) return 1;
    const side = sel.side;
    if (side === 'r') return Math.max(1, count(ui.p, sel.id));
    if (side === 'l') {
      if (ui.kind === 'chest') return Math.max(1, chestAcc(ui.b).count(sel.id));
      if (ui.kind === 'shop') { const it = ui.shop.items[sel.id]; return isFinite(it.stock) ? Math.max(1, it.stock) : 99; }
    }
    if (side === 's') { const s = (ui.kind === 'quest' ? ui.slots : ui.m.slots)[Number(sel.el.dataset.slot)]; return s ? s.n : 1; }
    if (side === 'o') return ui.m.output ? ui.m.output.n : 1;
    return 1;
  }
  function showDetail() {
    if (!ui) return;
    const box = ui.root.querySelector('.inv-detail');
    const sel = selectedItem();
    if (!sel) { box.innerHTML = '<div class="inv-dd">Move over an item to see what it is.</div>'; return; }
    const i = info(sel.id), url = preview(sel.id);
    ui.qty = Math.max(1, Math.min(ui.qty, maxQty(sel)));
    let meta = `${i.kind}${i.hp ? ' • restores ' + i.hp + ' HP' : ''} • value ${i.value}🪙`;
    if (ui.kind === 'shop' && sel.side === 'l') { const it = ui.shop.items[sel.id]; meta += ` • cost ${it.price}🪙 each (${it.price * ui.qty}🪙 for ${ui.qty}) • you already have ${count(ui.p, sel.id)}`; }
    if (ui.kind === 'shop' && sel.side === 'r' && !isCoin(sel.id)) meta += ` • sells for ${sellPrice(ui.shop, sel.id)}🪙 each`;
    box.innerHTML = `<div class="inv-prev">${url ? `<img src="${url}" alt="">` : (i.icon || '📦')}</div><div><div class="inv-dn">${i.name}</div><div class="inv-dd">${i.description || ''}</div><div class="inv-dm">${meta}</div></div><div class="inv-qty">Amount <button class="inv-f" data-act="qdn" data-key="qdn">−</button><span>${ui.qty}</span><button class="inv-f" data-act="qup" data-key="qup">+</button></div>`;
    box.querySelectorAll('.inv-f').forEach(f => { f.addEventListener('click', (e) => { e.stopPropagation(); doAct(f.dataset.act); }); });
  }

  // ---- actions
  function say(msg) { ui.msg = msg; if (ui) ui.root.querySelector('.inv-msg').textContent = msg; }

  function transfer(fromAcc, toAcc, id, n) {
    n = Math.min(n, fromAcc.count(id));
    if (n <= 0) return 0;
    // never take more than the other side can hold (nothing is lost when it is full)
    if (toAcc.room) n = toAcc.room(id, n);
    else if (toAcc.canAdd && !toAcc.canAdd(id)) n = 0;
    if (n <= 0) { say('No room for ' + info(id).name + '.'); return 0; }
    if (!fromAcc.remove(id, n)) return 0;
    toAcc.add(id, n);
    if (fromAcc.b && toAcc.p) roundMoves.push({ b: fromAcc.b, p: toAcc.p, id, n, took: true });
    else if (fromAcc.p && toAcc.b) roundMoves.push({ b: toAcc.b, p: fromAcc.p, id, n, took: false });
    return n;
  }

  function activate(all) {
    const sel = selectedItem();
    const el = focused();
    if (!el) return;
    if (el.dataset.act) { doAct(el.dataset.act, el.dataset.val); return; }
    if (!sel) return;
    const p = ui.p;
    const n = all ? maxQty(sel) : ui.qty;
    if (ui.kind === 'chest') {
      const ca = chestAcc(ui.b), pa = playerAcc(p);
      const moved = sel.side === 'l' ? transfer(ca, pa, sel.id, n) : transfer(pa, ca, sel.id, n);
      if (moved) { tone(sel.side === 'l' ? 600 : 460, 0.05, 'triangle', 0.06); say(''); }
    } else if (ui.kind === 'shop') {
      const sh = ui.shop;
      if (sel.side === 'l') {
        const it = sh.items[sel.id];
        if (it.stock <= 0) return say('Sold out.');
        const q = Math.min(n, isFinite(it.stock) ? it.stock : n);
        const cost = it.price * q;
        if (count(p, 'coin') < cost) return say(`You need ${cost}🪙 for that.`);
        remove(p, 'coin', cost); add(p, sel.id, q);
        if (isFinite(it.stock)) it.stock -= q;
        window.SoundEngine?.playCollectCoin?.(); say(`Bought ${q} ${info(sel.id).name} for ${cost}🪙.`);
      } else if (sel.side === 'r') {
        if (isCoin(sel.id)) return say('Coins are not for sale.');
        const q = Math.min(n, count(p, sel.id));
        const room = (Number(sh.def.maxItems) || Infinity) - shopTotal(sh);
        if (room < q) return say(room <= 0 ? 'The shelves are full.' : `I only have room for ${room} more.`);
        const pay = sellPrice(sh, sel.id) * q;
        remove(p, sel.id, q); add(p, 'coin', pay);
        const it = sh.items[sel.id] || (sh.items[sel.id] = { price: info(sel.id).value, stock: 0, max: Infinity });
        it.stock = (isFinite(it.stock) ? it.stock : 0) + q;
        window.SoundEngine?.playCollectCoin?.(); say(`Sold ${q} ${info(sel.id).name} for ${pay}🪙.`);
      }
    } else if (ui.kind === 'craft' || ui.kind === 'quest') {
      const slots = ui.kind === 'quest' ? ui.slots : ui.m.slots;
      if (ui.kind === 'craft' && ui.m.running && ui.craft.ui !== 'boxes') return say('Turn it off first.');
      if (sel.side === 'r') {
        let idx = ui.kind === 'quest' ? ui.sel : ui.selSlot;
        const ok = (i) => i !== undefined && i !== null && (!slots[i] || slots[i].id === sel.id);
        if (!ok(idx)) idx = slots.findIndex(s => s && s.id === sel.id);
        if (idx < 0) idx = slots.findIndex(s => !s);
        if (idx < 0) return say('All the boxes are full.');
        const q = Math.min(n, count(p, sel.id));
        if (!q || !remove(p, sel.id, q)) return;
        slots[idx] = { id: sel.id, n: (slots[idx] ? slots[idx].n : 0) + q };
        tone(500, 0.04, 'triangle', 0.05);
        if (ui.kind === 'quest') { ui.picking = false; ui.focusKey = 'slot:' + idx; }
      } else if (sel.side === 's') {
        const i = Number(el.dataset.slot);
        if (!slots[i]) { if (ui.kind === 'quest') { ui.sel = i; ui.picking = true; const first = list(p)[0]; ui.focusKey = first ? 'r:' + first.id : null; ui.focusIdx = 0; } else ui.selSlot = i; tone(420, 0.03); }
        else {
          if (ui.kind === 'craft' && ui.m.running && ui.craft.ui !== 'boxes') return say('Turn it off first.');
          const q = Math.min(n, slots[i].n);
          add(p, slots[i].id, q); slots[i].n -= q; if (slots[i].n <= 0) slots[i] = null;
        }
      } else if (sel.side === 'o') {
        const o = ui.m.output; if (!o) return;
        const q = Math.min(n, o.n);
        add(p, o.id, q); o.n -= q; if (o.n <= 0) ui.m.output = null;
        window.SoundEngine?.playCollectMaterial?.(); say(`Took ${q} ${info(o.id).name}.`);
      }
    }
    render();
  }

  function doAct(act, val) {
    if (!ui) return;
    const p = ui.p;
    switch (act) {
      case 'qdn': ui.qty = Math.max(1, ui.qty - 1); showDetail(); return;
      case 'qup': ui.qty = Math.min(maxQty(selectedItem()), ui.qty + 1); showDetail(); return;
      case 'closeui': close(); return;
      case 'tab': ui.tab = val; ui.focusKey = 'tab:' + val; break;
      case 'shopbuy': ui.shopMode = 'buy'; ui.focusKey = null; ui.focusIdx = 0; break;
      case 'shopsell': ui.shopMode = 'sell'; ui.focusKey = null; ui.focusIdx = 0; break;
      case 'shopback': ui.shopMode = null; ui.focusKey = null; ui.focusIdx = 0; break;
      case 'takeall': { const ca = chestAcc(ui.b), pa = playerAcc(p); for (const e of ca.list()) transfer(ca, pa, e.id, e.n); say('Took everything.'); break; }
      case 'storeall': { const ca = chestAcc(ui.b), pa = playerAcc(p); let left = 0; for (const e of pa.list()) if (transfer(pa, ca, e.id, e.n) < e.n) left++; say(left ? 'Stored what fits.' : 'Stored everything.'); break; }
      case 'pm': case 'pp': case 'pt': case 'pa': {
        const r = ui.rows()[Number(val)]; if (!r) return;
        const d = act === 'pm' ? -1 : 1;
        if (act === 'pt') r.set(!r.get());
        else if (act === 'pa') r.run && r.run();
        else if (r.t === 'num') { let v = (Number(r.get()) || 0) + d * (r.step || 1); if (r.min !== undefined) v = Math.max(r.min, v); if (r.max !== undefined) v = Math.min(r.max, v); r.set(Math.round(v * 1000) / 1000); }
        else { const o = (typeof r.options === 'function' ? r.options() : r.options) || []; if (o.length) { const i = Math.max(0, o.findIndex(x => x.v === r.get())); r.set(o[(i + d + o.length) % o.length].v); } }
        if (!ui) return;
        tone(600, 0.03, 'square', 0.03);
        break;
      }
      case 'next': ui.say++; break;
      case 'qpick': ui.qsel = Number(val); break;
      case 'take': {
        const r = (ui.giver.recipes || [])[ui.qsel];
        const hit = r && matchRecipe([r], ui.slots, {});
        if (!hit) { say(r ? 'That is not what I asked for.' : 'Pick a request first.'); tone(180, 0.15, 'sawtooth', 0.06); break; }
        ui.slots = ui.slots.map(() => null);
        add(p, r.output.id, r.output.count || 1);
        window.SoundEngine?.playCollectCoin?.();
        say(`Thank you! You received ${r.output.count || 1} ${info(r.output.id).name}.`);
        break;
      }
      case 'make': {
        const c = ui.craft, m = ui.m;
        if (c.minigame && window.Sewing && c.ui === 'animated') { if (!m.running) startMinigame(c, m); break; }
        if (c.ui === 'animated') { if (!m.running) { if (!m.slots.some(Boolean)) return say('Put something in first.'); m.running = true; m.progress = 0; tone(300, 0.1, 'sawtooth', 0.05); } }
        else { const key = Object.keys(D.crafts).find(k => D.crafts[k] === c); finishMachine(ui.b || { meta: {} }, c, key); }
        break;
      }
      case 'power': {
        const c = ui.craft, m = ui.m;
        if (!m.running) { if (!m.slots.some(Boolean)) return say('Put something in first.'); m.running = true; m.time = 0; m.quality = c.quality ? 35 : 0; tone(280, 0.12, 'sawtooth', 0.05); }
        else { const key = Object.keys(D.crafts).find(k => D.crafts[k] === c); finishMachine(ui.b || { meta: {} }, c, key); }
        break;
      }
      case 'tdn': case 'tup': { const t = ui.craft.temps, i = Math.max(0, t.indexOf(ui.m.temp)); ui.m.temp = t[Math.max(0, Math.min(t.length - 1, i + (act === 'tup' ? 1 : -1)))]; break; }
      case 'adn': case 'aup': { const t = ui.craft.times, i = Math.max(0, t.indexOf(ui.m.autoTime)); ui.m.autoTime = t[Math.max(0, Math.min(t.length - 1, i + (act === 'aup' ? 1 : -1)))]; break; }
      case 'book': ui.book = !ui.book; break;
      case 'color': ui.draft.color = val; break;
      case 'label': ui.draft.label = val; break;
      case 'saveedit': { if (ui.plain) { const P = ui.b.meta.props = ui.b.meta.props || {}; P.label = (ui.draft.label || '').slice(0, 24); say(''); close(); return; } const c = chestOf(ui.b); c.color = ui.draft.color; c.label = (ui.draft.label || '').slice(0, 16); say(''); tone(660, 0.1, 'triangle', 0.07); close(); return; }
      default: break;
    }
    render();
  }

  function useSelected() {
    const sel = selectedItem(); if (!sel || sel.side !== 'r') return;
    const i = info(sel.id);
    const p = ui.p;
    if (window.CharMenu15 && CharMenu15.isConsumable(sel.id)) { if (CharMenu15.consume(p, sel.id)) { say('Consumed ' + i.name + ': ' + CharMenu15.effectText(sel.id)); render(); } }
    else if (i.kind === 'food' && i.hp) {
      if (p.hp >= 100) return say('Already at full health.');
      if (remove(p, sel.id, 1)) { p.hp = Math.min(100, p.hp + i.hp); window.UIEngine?.updateHudStats?.(); window.SoundEngine?.playCollectApple?.(); say(`Ate ${i.name}: +${i.hp} HP`); render(); }
    } else if (sel.id === 'apple') {
      if (p.hp >= 100) return say('Already at full health.');
      if (remove(p, 'apple', 1)) { p.hp = Math.min(100, p.hp + 25); window.UIEngine?.updateHudStats?.(); say('Ate an apple: +25 HP'); render(); }
    } else say('You cannot use that here.');
  }

  // ---- navigation (keyboard + pad)
  function moveFocus(dx, dy) {
    const cur = focused(); const fs = focusables();
    if (!cur) { if (fs[0]) setFocus(fs[0]); return; }
    if (ui && ui.kind === 'props') {   // properties menu: Up / Down walk the rows in the order they are listed, Left / Right stay in the row
      const rowOf = (el) => Number(el.dataset.val);
      const row = rowOf(cur);
      if (dy) {
        const rows = Array.from(new Set(fs.map(rowOf))).sort((x, y) => x - y);
        const i = rows.indexOf(row), nr = rows[i + (dy > 0 ? 1 : -1)];
        if (nr === undefined) return;
        const inRow = fs.filter(f => rowOf(f) === nr);
        setFocus(inRow.find(f => f.dataset.act === cur.dataset.act) || inRow[inRow.length > 1 ? 1 : 0]);
      } else if (dx) {
        const inRow = fs.filter(f => rowOf(f) === row), j = inRow.indexOf(cur), n = inRow[j + (dx > 0 ? 1 : -1)];
        if (n) setFocus(n);
      }
      return;
    }
    const a = cur.getBoundingClientRect(), ac = { x: a.left + a.width / 2, y: a.top + a.height / 2 };
    let best = null, bs = Infinity;
    for (const f of fs) {
      if (f === cur) continue;
      const r = f.getBoundingClientRect(), c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      const vx = c.x - ac.x, vy = c.y - ac.y;
      const along = vx * dx + vy * dy; if (along <= 2) continue;
      const perp = Math.abs(vx * dy) + Math.abs(vy * dx);
      const score = along + perp * 2.2;
      if (score < bs) { bs = score; best = f; }
    }
    if (best) setFocus(best);
  }
  function cycleTab(d) {
    if (!ui || (ui.kind === 'shop' && ui.shopMode === 'buy') || ui.kind === 'edit') return;
    const i = TABS.findIndex(t => t.id === ui.tab);
    ui.tab = TABS[(i + d + TABS.length) % TABS.length].id; ui.focusKey = null; ui.focusIdx = 0; render();
  }
  function stoveTap(dir) {
    const m = ui.m;
    if (ui.kind === 'craft' && ui.craft.quality && m.running) {
      if (dir !== ui.lastDir) { m.quality = Math.min(100, m.quality + 7); tone(300 + m.quality * 4, 0.04, 'square', 0.04); }
      ui.lastDir = dir; render(); return true;
    }
    return false;
  }
  function onKey(e) {
    if (!ui) return;
    if (window.Sewing && Sewing.active()) return;
    if (performance.now() - ui.opened < 180) { e.stopPropagation(); return; }
    const inText = e.target && e.target.tagName === 'INPUT';
    if (e.code === 'Escape' || (!inText && (e.code === 'KeyX' || e.code === 'Slash'))) { e.preventDefault(); e.stopPropagation(); if (inText) { e.target.blur(); return; } closeOrBack(); return; }
    if (inText) return;
    const dirs = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
    if (dirs[e.code]) {
      e.preventDefault(); e.stopPropagation();
      if (dirs[e.code][0] && stoveTap(dirs[e.code][0])) return;
      moveFocus(...dirs[e.code]); return;
    }
    if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyF') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) activate(e.shiftKey); return; }
    if (e.code === 'BracketLeft') { cycleTab(-1); e.stopPropagation(); return; }
    if (e.code === 'BracketRight') { cycleTab(1); e.stopPropagation(); return; }
    if (e.code === 'KeyQ') { doAct('qdn'); e.stopPropagation(); return; }
    if (e.code === 'KeyE') { doAct('qup'); e.stopPropagation(); return; }
    if (e.code === 'KeyU') { useSelected(); e.stopPropagation(); return; }
    if (e.code === 'KeyG' && ui.kind === 'chest') { e.stopPropagation(); return; }
    e.stopPropagation();
  }
  function padFor(id) {
    try { const raw = navigator.getGamepads ? navigator.getGamepads() : []; const pads = []; for (let i = 0; i < raw.length; i++) if (raw[i]) pads.push(raw[i]); return pads[id] || null; } catch (e) { return null; }
  }
  const padSnapshot = (pad) => { const o = {}; pad.buttons.forEach((b, i) => { o[i] = !!b.pressed; }); o.sx = 0; o.sy = 0; return o; };
  function loop() {
    if (!ui) return;
    ui.raf = requestAnimationFrame(loop);
    if (window.Sewing && Sewing.active()) { if (ui.prev) { const pd = padFor(ui.pid); if (pd) ui.prev = padSnapshot(pd); } return; }
    const pad = padFor(ui.pid);
    if (pad) {
      const was = ui.prev, now = padSnapshot(pad);
      const edge = (i) => now[i] && !was[i];
      const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
      const sx = Math.abs(ax) > 0.6 ? Math.sign(ax) : 0, sy = Math.abs(ay) > 0.6 ? Math.sign(ay) : 0;
      let dx = 0, dy = 0;
      if (edge(14) || (sx < 0 && was.sx >= 0)) dx = -1;
      if (edge(15) || (sx > 0 && was.sx <= 0)) dx = 1;
      if (edge(12) || (sy < 0 && was.sy >= 0)) dy = -1;
      if (edge(13) || (sy > 0 && was.sy <= 0)) dy = 1;
      now.sx = sx; now.sy = sy;
      if (dx && stoveTap(dx)) { /* handled */ } else if (dx || dy) moveFocus(dx, dy);
      if (edge(0)) activate(false);
      else if (edge(2)) activate(true);
      if (!ui) return;   // the action closed the screen
      if (edge(1)) { ui.prev = now; closeOrBack(); return; }
      if (edge(6)) cycleTab(-1);
      if (edge(7)) cycleTab(1);
      if (edge(4)) doAct('qdn');
      if (edge(5)) doAct('qup');
      if (edge(3)) useSelected();
      ui.prev = now;
    }
    const m = ui.m;
    if (m && m.running && (performance.now() - (ui.lastRender || 0)) > 180) { ui.lastRender = performance.now(); render(); }
  }

  return { roundStart, restoreRound, craftFor, craftIdOf, load, info, item: info, preview, model, primsOf, fishOf, openStorage, chestRows, onChestBroken, chestBreakable, list, count, add, remove, update, promptFor, tryInteract, tryEdit, openProps, trigger, close, isOpen: () => !!ui, data: D, raw: (f) => RAW[f], save, exportFile, overlay, onChange, changed, uniqueId, allIds, recipeList, matchRecipe };
})();
