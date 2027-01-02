'use strict';

/*
 * WeaponEngine - everything about weapons comes from data/weapons.json (stored next to the character data in CharRig, so the
 * Character Studio can add / edit / delete weapons the same way it does for characters).
 *
 *   id / name / description / icon / color      what it is
 *   type        control type = the fixed mechanic: gun | bow | sword | bomb | tool | boomerang | shield
 *   base        id of the weapon this one inherits from; anything set here overrides the base (a "custom weapon")
 *   location    where it is drawn on the player: hand | back
 *   prims       3D model (same shape format as character parts: edit it in the part editor). Or point at a skin:
 *   gun / bullet / shield   ids of skins in the same file (kind: gunSkin | bulletSkin | shieldSkin). Players may swap the skin of
 *                           weapons listed in `customisable` (character.weaponSkins = { gun, bullet, shield }).
 *   damage range knockback radius speed life fireInterval maxLiveBullets   numbers
 *   animation { type, time }    sound { preset | noise | tone }
 *   ownership   owned = in the loadout from the start | pickup = only after the player picks one up
 *   capacitySlot  pickups share a slot class; file.slots { special: 1 } limits how many of a class can be carried (oldest is dropped)
 *   resourceModel  what is checked / spent to fire:
 *        unlimited    nothing
 *        ammo         player ammo of `ammoType` (default = the weapon id): startAmmo, capacity (max carried), ammoPerShot
 *        charge       `capacity` shots, then `reload` seconds before it works again; regains charges after rechargeDelay idle seconds
 *        sharedEnergy one pool for every such weapon (file.energy); each shot costs `cost`; empty = wait for it to refill
 *   lifetimeModel  permanent | durability (`durability` uses, then it is gone) | timed (`lifetime` seconds after pickup)
 *   maxLiveBullets  how many of its projectiles may exist at once per player (bazooka 1, gun 20 ...)
 *
 * Rules are plain objects { canFire, consume, tick, hud } in RULES; add your own with registerRule() for "custom for each".
 */
window.WeaponEngine = (() => {
  const FILE = 'weapons.json';
  const KINDS = ['weapon', 'gunSkin', 'bulletSkin', 'shieldSkin'];
  const TYPES = ['fuelcan', 'gun', 'bow', 'sword', 'melee', 'bomb', 'tool', 'boomerang', 'shield', 'ball', 'grapple', 'controlrocket', 'wand', 'flute', 'ghost', 'invis', 'thermal', 'hands', 'slap', 'kick', 'map', 'tracker', 'signal', 'mug', 'cuffs', 'torch', 'xray', 'turtle', 'tennis', 'mop', 'towel', 'vacuum', 'beachball', 'fishing', 'blueprint', 'camera', 'net', 'matches', 'bucket', 'thrower', 'remote', 'possess', 'clone', 'sonar', 'spade'];
  const DEFAULT_ENERGY = { max: 100, regenPerSec: 14, regenDelay: 1.2, resumeAt: 0.2 };
  const hooks = { liveCount: null }; // gameplay sets liveCount(player, weaponId) -> number of that player's live projectiles / bombs
  const clone = (o) => (window.CharRig ? CharRig.clone(o) : JSON.parse(JSON.stringify(o)));
  const listeners = new Set();
  let resolved = new Map();

  // ------------------------------------------------------------------ data access
  const store = () => (window.CharRig && CharRig._store && CharRig._store.files[FILE]) || null;
  const items = () => (window.CharRig ? CharRig.getItems(FILE) : []);
  const meta = () => (store() && store().meta) || {};
  const energyCfg = () => Object.assign({}, DEFAULT_ENERGY, meta().energy || {});
  const slotLimits = () => Object.assign({}, meta().slots || {});
  const raw = (id) => { const l = items(); return l.find(x => x.id === id && (x.kind || 'weapon') === 'weapon') || l.find(x => x.id === id) || null; };
  const skinList = (kind) => items().filter(x => x.kind === kind);
  const weaponList = () => items().filter(x => (x.kind || 'weapon') === 'weapon');
  const skin = (kind, id) => (id ? items().find(x => x.kind === kind && x.id === id) || null : null);
  let version = 0;
  const invalidate = () => { resolved = new Map(); version++; };
  const visualKey = (id, player) => id + '|' + version + '|' + (skinChoice(player, 'gun') || '');
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  function changed() { invalidate(); install(); listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } }); }

  // ------------------------------------------------------------------ inheritance
  // base chain flattened, child wins. `prims` and other arrays are replaced, never merged.
  function flatten(id, seen) {
    seen = seen || new Set();
    const r = raw(id); if (!r || seen.has(id)) return null;
    seen.add(id);
    const parent = r.base ? flatten(r.base, seen) : null;
    const out = Object.assign({}, parent ? parent : {}, r);
    out.id = r.id; out.name = r.name || r.id; out.description = r.description !== undefined ? r.description : (parent ? parent.description : '');
    // a child that brings its own model drops the parent's skin choice (and the other way round)
    if (parent && r.prims && !r.gun) delete out.gun;
    if (parent && r.gun && !r.prims) delete out.prims;
    out.baseChain = (parent && parent.baseChain ? parent.baseChain : []).concat(r.base ? [r.base] : []);
    return out;
  }
  const first = (...v) => v.find(x => x !== undefined && x !== null);
  function normalise(w) {
    w.type = TYPES.includes(w.type) ? w.type : 'melee';
    w.damage = Number(first(w.damage, w.dmg, 0)) || 0;
    w.range = Number(first(w.range, 0)) || 0;
    w.knockback = Number(first(w.knockback, 0)) || 0;
    w.ownership = w.ownership === 'pickup' ? 'pickup' : 'owned';
    w.resourceModel = RULES[w.resourceModel] ? w.resourceModel : 'unlimited';
    w.lifetimeModel = ['durability', 'timed'].includes(w.lifetimeModel) ? w.lifetimeModel : 'permanent';
    w.location = w.location === 'back' ? 'back' : 'hand';
    w.animation = Object.assign({ type: w.type === 'gun' || w.type === 'bow' ? 'shoot' : 'swing', time: 0.3 }, w.animation || {});
    w.fireInterval = Number(first(w.fireInterval, 0)) || 0;
    if (w.maxLiveBullets !== undefined && w.maxLiveBullets !== null) w.maxLiveBullets = Math.max(0, Math.floor(Number(w.maxLiveBullets))); // 0 / unset = no limit
    w.customisable = Array.isArray(w.customisable) ? w.customisable : [];
    return w;
  }
  function get(id) {
    if (resolved.has(id)) return resolved.get(id);
    const f = flatten(id); const w = f ? normalise(f) : null;
    if (w) resolved.set(id, w);   // never remember a miss: data may still be loading, or a base may be added later
    return w;
  }
  // the weapon as THIS player sees it: skin choices of customisable weapons applied
  function skinChoice(player, key) { const c = player && player.rig && player.rig.cfg; return (c && c.weaponSkins && c.weaponSkins[key]) || null; }
  function modelFor(w, player) {
    if (!w) return null;
    let g = w.gun, sk = null;
    if (w.customisable.includes('gun')) g = skinChoice(player, 'gun') || g;
    if (g) sk = skin('gunSkin', g);
    if (sk) return { prims: sk.prims || [], muzzle: sk.muzzle || w.muzzle || null, flash: sk.flash || w.flash || null };
    return { prims: w.prims || [], muzzle: w.muzzle || null, flash: w.flash || null };
  }
  // what the studio shows for a weapon: its model, or - for a shield, which has no model of its own - its shield skin
  function previewModelFor(w, player) {
    if (!w) return null;
    const ww = Array.isArray(w.customisable) ? w : Object.assign({}, w, { customisable: [] });
    const m = modelFor(ww, player);
    if (m && m.prims.length) return m;
    if (ww.type === 'shield' || ww.shield) {
      const sk = shieldFor(ww, player);
      if (sk && (sk.prims || []).length) return { prims: sk.prims, muzzle: null, flash: null };
    }
    return m;
  }
  function bulletFor(w, player) {
    let b = w.bullet; if (w.customisable.includes('bullet')) b = skinChoice(player, 'bullet') || b;
    return skin('bulletSkin', b);
  }
  function shieldFor(w, player) {
    let b = w.shield; if (w.customisable.includes('shield')) b = skinChoice(player, 'shield') || b;
    return skin('shieldSkin', b);
  }

  // ------------------------------------------------------------------ build things for the game
  const hasModel = (id, player) => { const w = get(id); const m = w && modelFor(w, player); return !!(m && m.prims.length); };
  function buildHeld(id, player) { // Object3D for the hand, or null (the game then uses its older built-in model)
    const w = get(id); if (!w) return null;
    const m = modelFor(w, player); if (!m || !m.prims.length) return null;
    const g = CharRig.buildPrimsGroup(m.prims, (player && player.rig && player.rig.cfg) || {});
    if (m.muzzle) {
      const f = m.flash || {};
      const mf = new THREE.Mesh(new THREE.SphereGeometry(f.size || 0.14, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(f.color || '#fef08a') }));
      mf.position.set(m.muzzle[0], m.muzzle[1], m.muzzle[2]); mf.visible = false;
      g.userData.muzzleFlash = mf; g.add(mf);
    }
    g.userData.weaponId = id;
    return g;
  }
  function buildBullet(w, player) {
    const sk = bulletFor(w, player); if (!sk || !(sk.prims || []).length) return null;
    const g = CharRig.buildPrimsGroup(sk.prims, {}); g.userData.impact = sk.impact || '#fef08a'; return g;
  }
  function buildShield(player, id) {
    const w = get(id || 'shield'); const sk = w && shieldFor(w, player); if (!sk || !(sk.prims || []).length) return null;
    return CharRig.buildPrimsGroup(sk.prims, {});
  }

  // ------------------------------------------------------------------ ITEM_DEFS (the rest of the game looks weapons up there)
  const CATEGORY = { bomb: 'explosive', tool: 'tool' };
  function install() {
    const defs = window.GameConfig && GameConfig.ITEM_DEFS; if (!defs || !items().length) return;
    const list = weaponList().map(r => get(r.id)).filter(Boolean);
    const next = {};
    const newIds = list.map(w => w.id).filter(id => !(id in defs));
    for (const [k, v] of Object.entries(defs)) {
      if (k === 'shield') for (const id of newIds) next[id] = null; // new weapons go before 'shield': the play loadout stops there
      next[k] = v;
    }
    if (!('shield' in defs)) for (const id of newIds) next[id] = null;
    for (const w of list) {
      const old = (defs[w.id] && !defs[w.id].fromWeaponData) ? defs[w.id] : (next[w.id] || {});
      const def = Object.assign({}, old, {
        id: w.id, name: w.name, icon: w.icon || old.icon || '🔫', description: w.description || '',
        category: old.category || (w.projectile && w.projectile.behaviour === 'rocket' ? 'explosive' : CATEGORY[w.type] || 'weapon'),
        damage: w.damage, range: w.range, knockback: w.knockback, animType: w.animation.type, fromWeaponData: true, weaponType: w.type,
      });
      for (const k of ['radius', 'fuse', 'triggerRadius', 'gather', 'zoom']) if (w[k] !== undefined) def[k] = w[k]; else delete def[k];
      next[w.id] = def;
    }
    for (const k of Object.keys(defs)) delete defs[k];
    for (const [k, v] of Object.entries(next)) if (v) defs[k] = v;
  }

  // ------------------------------------------------------------------ per player state
  function stateOf(player) {
    if (!player) return null;
    let s = player.weaponState;
    if (!s) s = player.weaponState = { t: 0, owned: new Set(), ammo: {}, charge: {}, durability: {}, expires: {}, cool: {}, energy: { v: energyCfg().max, idle: 0, locked: false } };
    return s;
  }
  function resetPlayer(player) { if (player) player.weaponState = null; stateOf(player); }
  const ammoTypeOf = (w) => w.ammoType || w.id;
  const ammoStart = (w) => (Number.isFinite(Number(w.startAmmo)) ? Number(w.startAmmo) : (Number(w.capacity) || 10));

  const RULES = {
    unlimited: { canFire: () => true, consume() { }, tick() { }, hud: () => '∞' },
    ammo: {
      canFire(p, w, s) { const t = ammoTypeOf(w); if (s.ammo[t] === undefined) s.ammo[t] = ammoStart(w); return s.ammo[t] >= (w.ammoPerShot || 1) ? true : 'Out of ammo'; },
      consume(p, w, s) { const t = ammoTypeOf(w); s.ammo[t] = Math.max(0, (s.ammo[t] === undefined ? ammoStart(w) : s.ammo[t]) - (w.ammoPerShot || 1)); },
      tick() { },
      hud(p, w, s) { const t = ammoTypeOf(w); return String(s.ammo[t] === undefined ? ammoStart(w) : s.ammo[t]); },
    },
    charge: {
      slot(w, s) { return s.charge[w.id] || (s.charge[w.id] = { n: Number(w.capacity) || 5, lockUntil: 0, idle: 0 }); },
      canFire(p, w, s) { const c = this.slot(w, s); if (s.t < c.lockUntil) return 'Recharging ' + Math.ceil(c.lockUntil - s.t) + 's'; return c.n >= 1 ? true : 'Recharging'; },
      consume(p, w, s) { const c = this.slot(w, s); c.n = Math.max(0, c.n - 1); c.idle = 0; if (c.n < 1) c.lockUntil = s.t + (Number(w.reload) || 2); },
      tick(p, w, s, dt) {
        const c = this.slot(w, s), cap = Number(w.capacity) || 5;
        if (c.lockUntil && s.t >= c.lockUntil) { c.lockUntil = 0; c.n = cap; } // depleted: fully back after the recovery time
        else if (!c.lockUntil && c.n < cap) { c.idle += dt; if (c.idle >= (Number(w.rechargeDelay) || 0)) c.n = Math.min(cap, c.n + (Number(w.rechargeRate) || 0) * dt); }
      },
      hud(p, w, s) { const c = this.slot(w, s); return s.t < c.lockUntil ? '⏳' : String(Math.floor(c.n + 1e-6)); },
    },
    sharedEnergy: {
      canFire(p, w, s) { const e = s.energy; if (e.locked) return 'Energy recharging'; return e.v >= (Number(w.cost) || 1) ? true : 'Not enough energy'; },
      consume(p, w, s) { const e = s.energy, cfg = energyCfg(); e.v = Math.max(0, e.v - (Number(w.cost) || 1)); e.idle = 0; if (e.v < (Number(w.cost) || 1) && e.v <= 0.0001) e.locked = true; if (e.v <= 0.0001) e.locked = true; void cfg; },
      tick() { }, // the pool is global: see tickPlayer
      hud(p, w, s) { return Math.floor(s.energy.v) + '⚡'; },
    },
  };
  function registerRule(name, rule) { RULES[name] = Object.assign({ canFire: () => true, consume() { }, tick() { }, hud: () => '' }, rule); invalidate(); }

  // can this player fire weapon `w` right now?  -> true, or a short reason string
  function canUse(player, id) {
    const w = typeof id === 'string' ? get(id) : id; if (!w) return true;
    const s = stateOf(player);
    if (w.maxLiveBullets && hooks.liveCount && hooks.liveCount(player, w.id) >= w.maxLiveBullets) return w.maxLiveBullets === 1 ? 'Wait for the last one to land' : 'Too many in flight';
    if (!player || player.isBot) return true; // bots do not run out
    if (w.fireInterval > 0 && s.cool[w.id] && s.t < s.cool[w.id]) return 'wait';
    return RULES[w.resourceModel].canFire(player, w, s);
  }
  // spend the cost of one use. Returns { broke:true } when a durability / timed weapon is used up.
  function use(player, id) {
    const w = typeof id === 'string' ? get(id) : id; if (!w) return {};
    const s = stateOf(player); const out = {};
    if (w.fireInterval > 0) s.cool[w.id] = s.t + w.fireInterval;
    if (!player || player.isBot) return out;
    RULES[w.resourceModel].consume(player, w, s);
    if (w.lifetimeModel === 'durability' && w.ownership === 'pickup') {
      s.durability[w.id] = (s.durability[w.id] === undefined ? (Number(w.durability) || 10) : s.durability[w.id]) - 1;
      if (s.durability[w.id] <= 0) { out.broke = true; drop(player, w.id); }
    }
    return out;
  }
  // global per-player recharge, called every frame
  function tickPlayer(player, dt) {
    const s = stateOf(player); if (!s) return; s.t += dt;
    const cfg = energyCfg(), e = s.energy;
    e.idle += dt;
    if (e.v < cfg.max && e.idle >= cfg.regenDelay) { e.v = Math.min(cfg.max, e.v + cfg.regenPerSec * dt); if (e.locked && e.v >= cfg.max * cfg.resumeAt) e.locked = false; }
    for (const id of (player.inventory || [])) {
      const w = get(id); if (!w) continue;
      RULES[w.resourceModel].tick(player, w, s, dt);
      if (w.lifetimeModel === 'timed' && s.expires[w.id] && s.t >= s.expires[w.id]) drop(player, w.id, 'expired');
    }
  }

  // ------------------------------------------------------------------ pickups / inventory
  const slotOf = (w) => w.capacitySlot || null;
  const available = (player, id) => { const w = get(id); return !w || w.ownership !== 'pickup' || stateOf(player).owned.has(id); };
  function pickupWeapon(player, id) { // returns a short message, or null when it is not a weapon from the data
    const w = get(id); if (!w) return null; const s = stateOf(player);
    if (!player.inventory.includes(id)) player.inventory.splice(Math.max(0, player.inventory.indexOf('shield')), 0, id);
    s.owned.add(id);
    s.durability[id] = Number(w.durability) || 10;
    if (w.lifetimeModel === 'timed') s.expires[id] = s.t + (Number(w.lifetime) || 30);
    if (w.resourceModel === 'ammo') { const t = ammoTypeOf(w); s.ammo[t] = Math.min(Number(w.capacity) || 999, (s.ammo[t] || 0) + ammoStart(w)); }
    const cls = slotOf(w), lim = cls ? slotLimits()[cls] : 0;
    if (cls && lim) {
      const mine = [...s.owned].filter(o => { const x = get(o); return x && slotOf(x) === cls && player.inventory.includes(o); });
      while (mine.length > lim) { const old = mine.shift(); if (old !== id) drop(player, old, 'replaced'); }
    }
    return 'Picked up ' + (w.icon || '') + ' ' + w.name;
  }
  function drop(player, id, why) {
    const s = stateOf(player); s.owned.delete(id);
    const i = player.inventory.indexOf(id);
    if (i >= 0) { const cur = player.inventory[player.selectedSlotIndex || 0]; player.inventory.splice(i, 1); player.selectedSlotIndex = Math.max(0, cur === id ? Math.min(i, player.inventory.length - 1) : player.inventory.indexOf(cur)); }
    hooks.onDrop && hooks.onDrop(player, id, why || 'broke');
  }
  function addAmmo(player, type, n) {
    const s = stateOf(player); let cap = 999;
    for (const w of weaponList()) { const f = get(w.id); if (f && f.resourceModel === 'ammo' && ammoTypeOf(f) === type) cap = Math.min(cap, Number(f.capacity) || 999); }
    s.ammo[type] = Math.min(cap, (s.ammo[type] || 0) + (Number(n) || 1)); return s.ammo[type];
  }
  // weapon ids a player may carry: pickups only once picked up; a character may restrict its starting weapons (cfg.weapons)
  function filterForPlayer(player, ids) {
    const cfg = player && player.rig && player.rig.cfg, only = cfg && Array.isArray(cfg.weapons) && cfg.weapons.length ? cfg.weapons : null;
    return ids.filter(id => { const w = get(id); if (!w) return true; if (!available(player, id)) return false; return !only || w.ownership === 'pickup' || only.includes(id); });
  }
  function hudText(player, id) { const w = get(id); if (!w || !player) return ''; return RULES[w.resourceModel].hud(player, w, stateOf(player)); }
  const energyPct = (player) => { const s = stateOf(player); return s ? s.energy.v / energyCfg().max : 1; };

  // ------------------------------------------------------------------ editor schema (drives the weapon editor panel)
  const num = (key, label, o) => Object.assign({ key, label, type: 'num', step: 1 }, o || {});
  const FIELDS = [
    { header: 'About' },
    { key: 'name', label: 'Name', type: 'text' }, { key: 'description', label: 'Description', type: 'text' }, { key: 'icon', label: 'Icon (emoji)', type: 'text' }, { key: 'color', label: 'Colour', type: 'color' },
    { key: 'type', label: 'Weapon type', type: 'choice', options: TYPES },
    { key: 'location', label: 'Drawn on the player at', type: 'choice', options: ['hand', 'back'] },
    { header: 'Combat' },
    num('damage', 'Damage', { min: 0, max: 500 }), num('range', 'Range', { min: 0, max: 200 }), num('knockback', 'Knockback', { min: 0, max: 50 }),
    num('radius', 'Blast radius', { min: 0, max: 20, step: 0.5, only: ['gun', 'bomb'] }),
    num('speed', 'Projectile speed', { min: 1, max: 200, only: ['gun', 'bow'] }), num('life', 'Projectile life (s)', { min: 0.2, max: 10, step: 0.1, only: ['gun', 'bow'] }),
    num('fireInterval', 'Seconds between shots', { min: 0, max: 10, step: 0.05, only: ['gun', 'bow'] }),
    num('maxLiveBullets', 'Max live bullets (0 = no limit)', { min: 0, max: 100, only: ['gun', 'bow', 'bomb', 'boomerang'] }),
    num('fuse', 'Fuse (s)', { min: 0, max: 30, step: 0.5, only: ['bomb'] }),
    { header: 'Ammo / energy' },
    { key: 'resourceModel', label: 'What it uses', type: 'choice', options: () => Object.keys(RULES) },
    { key: 'ammoType', label: 'Ammo type', type: 'text', when: (w) => w.resourceModel === 'ammo' }, num('startAmmo', 'Starting ammo', { min: 0, max: 999, when: (w) => w.resourceModel === 'ammo' }), num('ammoPerShot', 'Ammo per shot', { min: 1, max: 50, when: (w) => w.resourceModel === 'ammo' }),
    num('capacity', 'Capacity (max ammo / charges)', { min: 1, max: 999, when: (w) => w.resourceModel === 'ammo' || w.resourceModel === 'charge' }),
    num('reload', 'Reload / recovery time (s)', { min: 0, max: 60, step: 0.5, when: (w) => w.resourceModel === 'charge' }),
    num('rechargeDelay', 'Recharge starts after idle (s)', { min: 0, max: 30, step: 0.5, when: (w) => w.resourceModel === 'charge' }), num('rechargeRate', 'Charges regained per second', { min: 0, max: 20, step: 0.1, when: (w) => w.resourceModel === 'charge' }),
    num('cost', 'Energy per shot', { min: 1, max: 100, when: (w) => w.resourceModel === 'sharedEnergy' }),
    { header: 'Ball mode' },
    num('ball.maxCharge', 'Max charge', { min: 10, max: 1000, only: ['ball'] }), num('ball.chargeRate', 'Charge per second', { min: 1, max: 1000, only: ['ball'] }),
    num('ball.levels', 'Sound / vibration levels', { min: 2, max: 24, only: ['ball'] }), num('ball.minCharge', 'Min charge to launch', { min: 0, max: 100, only: ['ball'] }),
    num('ball.minDistance', 'Min travel distance', { min: 0, max: 50, step: 0.5, only: ['ball'] }), num('ball.maxDistance', 'Max travel distance', { min: 1, max: 80, step: 0.5, only: ['ball'] }),
    num('ball.speed', 'Travel speed', { min: 2, max: 80, only: ['ball'] }),
    num('ball.audio.freqMin', 'Sound lowest Hz', { min: 40, max: 4000, only: ['ball'] }), num('ball.audio.freqMax', 'Sound highest Hz', { min: 40, max: 8000, only: ['ball'] }),
    num('ball.audio.pulseMinHz', 'Beep rate low (per s)', { min: 0.5, max: 40, step: 0.5, only: ['ball'] }), num('ball.audio.pulseMaxHz', 'Beep rate high (per s)', { min: 0.5, max: 40, step: 0.5, only: ['ball'] }),
    num('ball.vibration.minHz', 'Vibration rate low (per s)', { min: 0.5, max: 40, step: 0.5, only: ['ball'] }), num('ball.vibration.maxHz', 'Vibration rate high (per s)', { min: 0.5, max: 40, step: 0.5, only: ['ball'] }),
    num('ball.vibration.minStrength', 'Vibration strength low', { min: 0, max: 1, step: 0.05, only: ['ball'] }), num('ball.vibration.maxStrength', 'Vibration strength high', { min: 0, max: 1, step: 0.05, only: ['ball'] }),
    { header: 'Grapple gun' },
    num('grapple.maxDistance', 'Max hook distance', { min: 2, max: 80, only: ['grapple'] }), num('grapple.reelSpeed', 'Reel speed', { min: 1, max: 40, step: 0.5, only: ['grapple'] }), num('grapple.stopDistance', 'Stop distance from tile', { min: 0.5, max: 5, step: 0.1, only: ['grapple'] }),
    { header: 'Control rocket' },
    num('controlRocket.fuel', 'Fuel (s)', { min: 0.5, max: 60, step: 0.5, only: ['controlrocket'] }), num('controlRocket.speed', 'Rocket speed', { min: 2, max: 60, only: ['controlrocket'] }),
    num('controlRocket.turnRate', 'Turn rate (rad/s)', { min: 0.2, max: 8, step: 0.1, only: ['controlrocket'] }),
    num('controlRocket.controlDistance', 'Max control distance', { min: 2, max: 200, only: ['controlrocket'] }), num('controlRocket.controlTime', 'Max control time (s)', { min: 0.5, max: 60, step: 0.5, only: ['controlrocket'] }),
    num('controlRocket.lifeAfterControl', 'Flight time after control (s)', { min: 0.5, max: 20, step: 0.5, only: ['controlrocket'] }),
    { header: 'Casting (wand / flute)' },
    num('caster.maxRange', 'Max target range', { min: 2, max: 80, only: ['wand', 'flute'] }),
    { header: 'Gadgets' },
    num('ghost.duration', 'Ghost: seconds active', { min: 1, max: 300, only: ['ghost'] }), num('ghost.cooldown', 'Ghost: cooldown (s)', { min: 0, max: 900, only: ['ghost'] }),
    num('invis.duration', 'Invisible: seconds active', { min: 1, max: 300, only: ['invis'] }), num('invis.cooldown', 'Invisible: cooldown (s)', { min: 0, max: 900, only: ['invis'] }),
    num('thermal.radius', 'Thermal radius (tiles)', { min: 2, max: 60, only: ['thermal'] }),
    num('xray.radius', 'X-ray radius (tiles)', { min: 2, max: 100, only: ['xray'] }), num('xray.wallOpacity', 'X-ray: wall opacity', { min: 0.05, max: 1, step: 0.05, only: ['xray'] }),
    num('turtle.maxSteps', 'Turtle: max recorded moves', { min: 2, max: 200, only: ['turtle'] }), num('turtle.maxSeconds', 'Turtle: max programme length (s)', { min: 5, max: 600, only: ['turtle'] }),
    num('tennis.minSpeed', 'Tennis ball: min throw speed', { min: 1, max: 60, only: ['tennis'] }), num('tennis.maxSpeed', 'Tennis ball: max throw speed', { min: 2, max: 80, only: ['tennis'] }),
    num('tennis.chargeTime', 'Tennis ball: seconds to full charge', { min: 0.2, max: 5, step: 0.1, only: ['tennis'] }), num('tennis.bounce', 'Tennis ball: bounciness', { min: 0.1, max: 1, step: 0.05, only: ['tennis'] }),
    num('tennis.damage', 'Tennis ball: hit damage', { min: 0, max: 100, only: ['tennis'] }), num('tennis.life', 'Tennis ball: lifetime (s)', { min: 2, max: 120, only: ['tennis'] }),
    num('clean.radius', 'Cleaning radius (tiles)', { min: 0.5, max: 8, step: 0.1, only: ['mop', 'towel'] }), num('clean.time', 'Cleaning motion time (s)', { min: 0.1, max: 5, step: 0.1, only: ['mop', 'towel'] }),
    num('vacuum.radius', 'Vacuum: suction radius (tiles)', { min: 1, max: 20, step: 0.5, only: ['vacuum'] }), num('vacuum.capacity', 'Vacuum: capacity (items)', { min: 1, max: 200, only: ['vacuum'] }),
    num('vacuum.pullSpeed', 'Vacuum: top suction speed', { min: 1, max: 40, only: ['vacuum'] }), num('vacuum.cone', 'Vacuum: how wide the nozzle is (0.1 narrow .. 1 wide)', { min: 0.1, max: 1, step: 0.05, only: ['vacuum'] }),
    num('beachball.throwSpeed', 'Beach ball: throw speed', { min: 2, max: 40, only: ['beachball'] }), num('beachball.damage', 'Beach ball: base damage', { min: 0, max: 100, only: ['beachball'] }),
    num('beachball.kickPower', 'Beach ball: power gained per kick', { min: 0, max: 2, step: 0.05, only: ['beachball'] }), num('beachball.maxPower', 'Beach ball: max power multiplier', { min: 1, max: 10, step: 0.5, only: ['beachball'] }),
    num('fishing.castDistance', 'Rod: max cast distance (tiles)', { min: 2, max: 60, only: ['fishing'] }), num('fishing.maxWeight', 'Rod: heaviest fish it can land (kg)', { min: 0.5, max: 200, step: 0.5, only: ['fishing'] }),
    num('fishing.biteMin', 'Rod: earliest bite (s)', { min: 1, max: 60, only: ['fishing'] }), num('fishing.biteMax', 'Rod: latest bite (s)', { min: 2, max: 120, only: ['fishing'] }), num('fishing.fakeDips', 'Rod: fake dips before the bite', { min: 0, max: 8, only: ['fishing'] }),
    { key: 'blueprint.object', label: 'Blueprint: saved object it builds', type: 'choice', options: () => ((window.StateStore && StateStore.state.savedObjects) || []).map(o => o.name), only: ['blueprint'] },
    { key: 'blueprint.mode', label: 'Blueprint: build mode (blank = the game setting, easy by default)', type: 'choice', options: ['', 'easy', 'hard'], only: ['blueprint'] },
    { key: 'blueprint.rewardItem', label: 'Blueprint: reward item id', type: 'text', only: ['blueprint'] },
    num('camera.zoomamount', 'Camera: max zoom (x)', { min: 1, max: 20, step: 0.5, only: ['camera'] }), num('camera.memory', 'Camera: memory (pictures it can hold)', { min: 1, max: 200, only: ['camera'] }),
    { key: 'camera.canzoom', label: 'Camera: can zoom', type: 'bool', only: ['camera'] }, { key: 'camera.colordepth', label: 'Camera: colour depth', type: 'choice', options: ['full', '16', 'bw'], only: ['camera'] },
    { key: 'camera.nightvision', label: 'Camera: night vision', type: 'choice', options: ['none', 'bw', 'green'], only: ['camera'] }, { key: 'camera.objectdetection', label: 'Camera: object detection (pictures list what is in them)', type: 'bool', only: ['camera'] },
    { key: 'camera.motiondetection', label: 'Camera: motion detection (auto-shoots moving animals)', type: 'bool', only: ['camera'] }, { key: 'camera.waterproof', label: 'Camera: waterproof (works under water)', type: 'bool', only: ['camera'] },
    num('net.length', 'Net: length (distance of the net head from you)', { min: 0.5, max: 6, step: 0.1, only: ['net'] }), num('net.netsize', 'Net: size (diameter; catches things smaller than this)', { min: 0.1, max: 4, step: 0.1, only: ['net'] }),
    num('blueprint.coinPerBlock', 'Blueprint: coins per block for building at once (0 = 50)', { min: 0, max: 10000, only: ['blueprint'] }), num('blueprint.secPerBlock', 'Blueprint: seconds per block for free building (0 = 2)', { min: 0, max: 600, only: ['blueprint'] }),
    { key: 'blueprint.needsMaterials', label: 'Blueprint: automatic building also uses up materials', type: 'choice', options: ['', 'yes'], only: ['blueprint'] },
    num('blueprint.rewardAmount', 'Blueprint: reward amount', { min: 1, max: 999, only: ['blueprint'] }), num('blueprint.rewardXp', 'Blueprint: reward experience', { min: 0, max: 99999, only: ['blueprint'] }),
    num('hands.reach', 'Hands: reach', { min: 1, max: 6, step: 0.1, only: ['hands'] }), num('hands.carryTime', 'Hands: carry time (s)', { min: 1, max: 30, only: ['hands'] }), num('hands.carryCooldown', 'Hands: pick-up cooldown (s)', { min: 0, max: 60, only: ['hands'] }),
    num('hands.pushSpeed', 'Hands: charged push speed', { min: 2, max: 60, only: ['hands'] }), num('hands.pushDamage', 'Hands: damage when a pushed thing hits', { min: 0, max: 200, only: ['hands'] }), num('hands.throwSpeed', 'Hands: throw speed', { min: 2, max: 60, only: ['hands'] }),
    num('slap.damage', 'Slap: damage', { min: 0, max: 200, only: ['slap'] }), num('slap.reach', 'Slap: reach', { min: 1, max: 6, step: 0.1, only: ['slap'] }), num('slap.launch', 'Slap: launch speed', { min: 2, max: 60, only: ['slap'] }), num('slap.hitDamage', 'Slap: damage on later collisions', { min: 0, max: 200, only: ['slap'] }), num('slap.cooldown', 'Slap: cooldown (s)', { min: 0, max: 30, step: 0.1, only: ['slap'] }),
    num('kick.damage', 'Kick: damage', { min: 0, max: 200, only: ['kick'] }), num('kick.reach', 'Kick: reach', { min: 1, max: 6, step: 0.1, only: ['kick'] }), num('kick.launch', 'Kick: forward speed', { min: 2, max: 60, only: ['kick'] }), num('kick.lift', 'Kick: lift speed', { min: 0, max: 40, only: ['kick'] }), num('kick.hitDamage', 'Kick: damage on later collisions', { min: 0, max: 200, only: ['kick'] }), num('kick.cooldown', 'Kick: cooldown (s)', { min: 0, max: 30, step: 0.1, only: ['kick'] }),
    num('tracker.range', 'Tracker: range', { min: 5, max: 200, only: ['tracker'] }), num('tracker.duration', 'Tracker: tag lasts (s, 0 = forever)', { min: 0, max: 900, only: ['tracker'] }),
    { key: 'signal.mode', label: 'Signal effect', type: 'choice', options: ['jam', 'mix', 'blind', 'glitch'], when: (w) => w.type === 'signal' },
    num('signal.range', 'Signal: range', { min: 5, max: 100, only: ['signal'] }), num('signal.max', 'Signal: meter size', { min: 1, max: 100, only: ['signal'] }), num('signal.tapTime', 'Signal: tap effect (s)', { min: 0.1, max: 10, step: 0.1, only: ['signal'] }), num('signal.tapCost', 'Signal: tap cost', { min: 0, max: 100, step: 0.5, only: ['signal'] }),
    num('signal.holdCostPerSec', 'Signal: hold cost per second', { min: 0, max: 100, step: 0.5, only: ['signal'] }), num('signal.cooldown', 'Signal: cooldown (s)', { min: 0, max: 60, step: 0.5, only: ['signal'] }), num('signal.rechargeTime', 'Signal: recharge when empty (s)', { min: 0, max: 60, step: 0.5, only: ['signal'] }), num('signal.regen', 'Signal: passive regen per second', { min: 0, max: 20, step: 0.1, only: ['signal'] }),
    num('possess.range', 'Possess: how far from your body (blocks)', { min: 3, max: 300, only: ['possess'] }),
    num('mug.reach', 'Mug: reach', { min: 1, max: 6, step: 0.1, only: ['mug'] }), num('mug.cooldown', 'Mug: cooldown (s)', { min: 0, max: 60, only: ['mug'] }),
    num('cuffs.reach', 'Handcuffs: reach', { min: 1, max: 6, step: 0.1, only: ['cuffs'] }), num('cuffs.cooldown', 'Handcuffs: cooldown (s)', { min: 0, max: 60, only: ['cuffs'] }), num('cuffs.rounds', 'Handcuffs: correct rounds to break free', { min: 1, max: 12, only: ['cuffs'] }),
    num('torch.damage', 'Torch: melee damage', { min: 0, max: 200, only: ['torch'] }), num('torch.range', 'Torch: light range', { min: 3, max: 60, only: ['torch'] }), num('torch.intensity', 'Torch: brightness', { min: 0.2, max: 8, step: 0.1, only: ['torch'] }),
    { header: 'Particles' },
    { key: 'muzzleParticle', label: 'Muzzle particles', type: 'choice', options: () => ['default', 'none'].concat(window.ParticleEngine ? ParticleEngine.list().map(p => p.id) : []), only: ['gun', 'bow', 'controlrocket'] },
    { key: 'trailParticle', label: 'Projectile trail particles', type: 'choice', options: () => ['default', 'none'].concat(window.ParticleEngine ? ParticleEngine.list().map(p => p.id) : []), only: ['gun', 'bow'] },
    { header: 'Getting it' },
    { key: 'ownership', label: 'Ownership', type: 'choice', options: ['owned', 'pickup'] }, { key: 'capacitySlot', label: 'Carry slot class (e.g. special)', type: 'text', when: (w) => w.ownership === 'pickup' },
    { key: 'lifetimeModel', label: 'Lifetime', type: 'choice', options: ['permanent', 'durability', 'timed'] },
    num('durability', 'Durability (uses)', { min: 1, max: 999, when: (w) => w.lifetimeModel === 'durability' }), num('lifetime', 'Lifetime (s)', { min: 1, max: 600, when: (w) => w.lifetimeModel === 'timed' }),
    { header: 'Animation & sound' },
    { key: 'animation.type', label: 'Use animation', type: 'choice', options: ['shoot', 'swing', 'chop', 'punch'] }, num('animation.time', 'Animation time (s)', { min: 0.05, max: 2, step: 0.05 }),
    { key: 'sound.preset', label: 'Sound', type: 'choice', options: ['gun', 'sniper', 'bow', 'boom', 'zap', 'swing', 'none'] },
  ];
  const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const setPath = (o, p, v) => { const ks = p.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]] = a[ks[i]] || {}; a[ks[ks.length - 1]] = v; };

  function playSound(w) {
    const sp = w && w.sound; if (!sp || sp.preset === 'none') return false;
    if (window.SoundEngine && SoundEngine.playWeaponSound) { SoundEngine.playWeaponSound(sp); return true; }
    return false;
  }

  return {
    FILE, TYPES, KINDS, RULES, FIELDS, hooks, DEFAULT_ENERGY,
    raw, get, items, weaponList, skinList, skin, modelFor, bulletFor, shieldFor, energyCfg, slotLimits, meta,
    visualKey, install, invalidate, changed, onChange, registerRule,
    hasModel, previewModelFor, buildHeld, buildBullet, buildShield,
    stateOf, resetPlayer, canUse, use, tickPlayer, available, pickupWeapon, drop, addAmmo, filterForPlayer, hudText, energyPct,
    getPath, setPath, playSound,
  };
})();
