'use strict';
// =====================================================================================================
// Character menu (stats, inventory tabs, bag <-> hold slots, accessories / abilities, upgrades), consumables
// ("Press Square to consume" with the effect shown) and the Graphics menu. Open the character menu with I (player 1)
// or Select / Back on a pad. Graphics: main menu button, or the Graphics tab here.
// =====================================================================================================
window.CharMenu15 = (() => {
  let C = null;
  const IE = () => window.InventoryEngine;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const infoOf = (id) => (IE() && IE().info ? IE().info(id) : { id, name: id, icon: '📦' });
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ------------------------------------------------------------------ per player stats
  function S(p) {
    if (!p.pstats) p.pstats = { time: 0, steps: 0, kills: 0, fish: 0, rubbish: 0, cleaned: 0, exp: 0, _x: p.pos ? p.pos.x : 0, _z: p.pos ? p.pos.z : 0 };
    return p.pstats;
  }
  function stat(p, k, n) { if (!p) return; const s = S(p); s[k] = (s[k] || 0) + (n || 1); }
  const level = (p) => 1 + Math.floor(Math.sqrt(Math.max(0, S(p).exp) / 40));
  const expForLevel = (l) => (l - 1) * (l - 1) * 40;
  let lastPlayers = [];
  function openFirst() { const p = lastPlayers.find(q => q && q.pos && q.hp > 0); if (p) open(p); }
  function tick(dt, players) {
    lastPlayers = players;
    for (const p of players) {
      if (!p || !p.pos || p.hp <= 0) continue;
      const s = S(p);
      s.time += dt;
      const d = Math.hypot(p.pos.x - s._x, p.pos.z - s._z);
      if (d < 3 && p.grounded) s.steps += d / 0.75;   // teleports / respawns (big jumps) are not steps
      s._x = p.pos.x; s._z = p.pos.z;
      if (p.kills !== undefined && p._kills15 !== p.kills) { if (p._kills15 !== undefined) s.kills += p.kills - p._kills15; p._kills15 = p.kills; }
      if (p.points !== undefined && p._pts15 !== p.points) { if (p._pts15 !== undefined && p.points > p._pts15) s.exp += p.points - p._pts15; p._pts15 = p.points; }
    }
    if (window.GfxMenu15) GfxMenu15.tick(dt);
  }
  const caps = (p) => ({ bag: p.bagCap || 40, hold: p.holdCap || 9, acc: p.accSlots || 3 });

  // ------------------------------------------------------------------ bag / hold model
  // hold = hotbar (p.inventory, the L1/R1 slots); bag = p.stash (weapons) + p.bag (everything else, counted per unique item)
  const SPECIAL_HOLD = new Set(['punch', 'shield', 'empty_hand']);
  const holdIds = (p) => (p.inventory || []).filter(id => { const d = GameConfig.ITEM_DEFS[id]; return d && !d.editOnly && !SPECIAL_HOLD.has(id); });
  function bagIds(p) {
    const ids = new Set();
    for (const [id, n] of Object.entries(p.bag || {})) if (n > 0 && !isHeldFood(p, id)) ids.add(id);
    for (const id of (p.stash || [])) ids.add(id);
    for (const [id, d] of Object.entries(GameConfig.ITEM_DEFS)) if (d.treat && !(p.inventory || []).includes(id) && IE().count(p, id) > 0) ids.add(id);   // materials an animal cares about can be held
    return [...ids];
  }
  const isFood = (id) => !!(GameConfig.ITEM_DEFS[id] && GameConfig.ITEM_DEFS[id].category === 'consumable');
  const isHeldFood = (p, id) => isFood(id) && (p.inventory || []).includes(id);
  const bagUnique = (p) => { const ids = new Set(Object.keys(p.bag || {}).filter(k => p.bag[k] > 0)); for (const id of (p.stash || [])) ids.add(id); return ids; };
  // big items take more than one bag slot (data/vehicles.json itemSlots, or the item's own `slots`)
  const sizeOf = (id) => (window.Vehicles ? Vehicles.itemSize(id) : 1);
  const bagUsed = (p) => [...bagUnique(p)].reduce((a, id) => a + sizeOf(id), 0);
  function canAdd(p, id) {
    if (!p) return true;
    const info = infoOf(id); if (info && info.shared) return true;   // coins / materials live in the pool
    const d = GameConfig.ITEM_DEFS[id]; if (d && d.category !== 'consumable') return true;   // weapons go to a hold slot
    const u = bagUnique(p);
    return u.has(id) || (p.inventory || []).includes(id) || bagUsed(p) + sizeOf(id) <= caps(p).bag;
  }
  // anything you carry can go in a hold slot (to hold, throw or give), not just food and weapons
  function ensureDef(id) {
    const defs = window.GameConfig && GameConfig.ITEM_DEFS; if (!defs || defs[id] || /^edit_/.test(id) || id === 'coin') return;
    if (window.WeaponEngine && WeaponEngine.get(id)) return;
    const i = infoOf(id) || {};
    defs[id] = { id, name: i.name || id, icon: i.icon || '📦', description: i.description || '', category: 'consumable', pickupOnly: true, fromFoodData: true };
  }
  function moveToHold(p, id) {
    ensureDef(id);
    if (holdIds(p).length >= caps(p).hold) return 'Hold slots are full - swap with one instead';
    if (isFood(id)) { if (!(IE().count(p, id) > 0)) return 'None left'; if (!p.inventory.includes(id)) insertBeforeShield(p, id); }
    else { if (!p.stash || !p.stash.has(id)) return 'Not in the bag'; p.stash.delete(id); insertBeforeShield(p, id); }
    window.UIEngine?.renderHotbar?.(); return null;
  }
  function moveToBag(p, id) {
    if (isFood(id)) { const i = p.inventory.indexOf(id); if (i >= 0) p.inventory.splice(i, 1); }
    else {
      if (!canAdd(p, id) && !(p.inventory || []).includes(id)) return 'Bag is full';
      const cur = p.inventory[p.selectedSlotIndex || 0], i = p.inventory.indexOf(id); if (i < 0) return 'Not in a hold slot';
      p.inventory.splice(i, 1); (p.stash || (p.stash = new Set())).add(id); p.selectedSlotIndex = Math.max(0, p.inventory.indexOf(cur));
    }
    window.UIEngine?.renderHotbar?.(); return null;
  }
  function insertBeforeShield(p, id) { const si = p.inventory.indexOf('shield'); p.inventory.splice(si >= 0 ? si : p.inventory.length, 0, id); }
  function swap(p, holdId, bagId) {
    const hi = p.inventory.indexOf(holdId); if (hi < 0) return 'Pick a hold item';
    const err = moveToBag(p, holdId); if (err) return err;
    const e2 = moveToHold(p, bagId);
    if (e2) { moveToHold(p, holdId); return e2; }
    return null;
  }

  // ------------------------------------------------------------------ consumables
  function effectsOf(id) {
    const i = infoOf(id), e = Object.assign({}, i.effects || {});
    if (i.hp) e.hp = (e.hp || 0) + i.hp;
    return e;
  }
  const effectText = (id) => {
    const e = effectsOf(id), t = [];
    if (e.hp) t.push('HP ' + (e.hp > 0 ? '+' : '') + e.hp);
    if (e.mp) t.push('MP +' + e.mp);
    if (e.curePoison) t.push('cures poison');
    if (e.speed) t.push('speed x' + e.speed + ' ' + (e.duration || 15) + 's');
    if (e.remstatus) t.push('cures ' + e.remstatus);
    if (e.statuses) t.push('gives ' + e.statuses);
    return t.join(', ') || 'no effect';
  };
  const isConsumable = (id) => { const i = infoOf(id); return !!(i && (i.kind === 'food' || i.consumable) && (effectsOf(id).hp || Object.keys(effectsOf(id)).length)); };
  function consume(p, id) {
    if (!isConsumable(id)) return false;
    const e = effectsOf(id);
    if (!(IE().count(p, id) > 0)) return false;
    const maxHp = 100 + (window.Extras15 ? Extras15.ab(p).maxHp : 0);
    if (e.hp > 0 && !e.mp && !e.curePoison && !e.speed && !e.remstatus && !e.statuses && !e.code && p.hp >= maxHp) { C.toast(p, 'Already at full health'); return true; }
    IE().remove(p, id, 1);
    if (e.hp) p.hp = clamp((p.hp || 0) + e.hp, 0, maxHp);
    if (e.mp) p.mp = Math.min(window.SpellEngine ? SpellEngine.cfg().mp.max : 100, (p.mp === undefined ? 0 : p.mp) + e.mp);
    if (e.curePoison) { p.poisoned = 0; p.poison = 0; if (p.status) delete p.status.poison; window.StoryGame?.remStatus(p, 'poison'); }
    window.StoryGame?.itemUsed(p, e);
    if (e.speed) { p.speedBoost = { m: e.speed, t: e.duration || 15 }; }
    window.UIEngine?.updateHudStats?.(); window.SoundEngine?.playCollectApple?.();
    C.toast(p, '😋 ' + infoOf(id).name + ': ' + effectText(id));
    if (isFood(id) && IE().count(p, id) <= 0) { const i = p.inventory.indexOf(id); if (i >= 0) { p.inventory.splice(i, 1); p.selectedSlotIndex = Math.max(0, Math.min(p.selectedSlotIndex || 0, p.inventory.length - 1)); window.UIEngine?.renderHotbar?.(); } }
    return true;
  }
  // Square while a consumable is the equipped hold item
  function useEquipped(p) {
    const id = !p.selectedEmpty && p.inventory && p.inventory[p.selectedSlotIndex || 0];
    if (!id || !isFood(id) || !isConsumable(id)) return false;
    consume(p, id); return true;
  }
  function equippedPrompt(p) {
    const id = !p.selectedEmpty && p.inventory && p.inventory[p.selectedSlotIndex || 0];
    if (!id || !isFood(id)) return '';
    if (!isConsumable(id)) return '<div style="color:#86efac">Holding ' + esc(infoOf(id).name) + ' x' + IE().count(p, id) + ' (animals may notice)</div>';
    return '<div>Press Square to consume</div><div style="color:#86efac">' + esc(infoOf(id).name) + ' x' + IE().count(p, id) + ': ' + esc(effectText(id)) + '</div>';
  }
  // consumables need an ITEM_DEFS entry to appear in the hotbar; they go before 'shield' like weapons do
  function registerFoods() {
    const defs = window.GameConfig && GameConfig.ITEM_DEFS; if (!defs || !IE()) return;
    const foods = (IE().data.foods || []).filter(f => !(f.id in defs));
    // things animals like or dislike must be holdable too (apples, grass fibre, worms...)
    const known = new Set([...Object.keys(defs), ...foods.map(f => f.id)]);
    if (window.AnimalFood && window.AnimalEngine) for (const id of AnimalFood.treats(AnimalEngine.list())) if (!known.has(id)) { const i = infoOf(id) || {}; foods.push({ id, name: i.name || id, icon: i.icon, description: i.description, treat: true }); known.add(id); }
    if (!foods.length) return;
    const next = {};
    for (const [k, v] of Object.entries(defs)) { if (k === 'shield') for (const f of foods) next[f.id] = { id: f.id, name: f.name, icon: f.icon || '🍎', description: f.description || '', category: 'consumable', pickupOnly: true, fromFoodData: true, treat: !!f.treat }; next[k] = v; }
    for (const f of foods) if (!(f.id in next)) next[f.id] = { id: f.id, name: f.name, icon: f.icon || '🍎', description: f.description || '', category: 'consumable', pickupOnly: true, fromFoodData: true, treat: !!f.treat };
    for (const k of Object.keys(defs)) delete defs[k];
    Object.assign(defs, next);
  }

  // ------------------------------------------------------------------ menu UI
  const TABS = ['Stats', 'Inventory', 'Bag & Hold', 'Accessories', 'Graphics', 'Pictures', 'Quests'];
  let M = null;   // { p, root, tab, sel, pick }
  function css() {
    if (document.getElementById('cm15-css')) return;
    const s = document.createElement('style'); s.id = 'cm15-css';
    s.textContent = `#cm15{position:fixed;inset:0;z-index:70;background:rgba(2,6,23,.72);display:flex;align-items:center;justify-content:center;font-family:ui-monospace,monospace;color:#e2e8f0}
#cm15 .box{width:min(820px,96vw);height:min(640px,92vh);background:#0f172a;border:1px solid #475569;border-radius:14px;display:flex;flex-direction:column;overflow:hidden}
#cm15 .tabs{display:flex;gap:4px;padding:8px;background:#111c33;overflow:auto;flex:0 0 auto}
#cm15 .tab{padding:6px 12px;border-radius:8px;background:#1e293b;border:1px solid #334155;cursor:pointer;white-space:nowrap;font-size:12px}
#cm15 .tab.on{background:#0ea5e9;color:#022;border-color:#38bdf8}
#cm15 .body{padding:12px 14px;overflow:auto;font-size:12px;flex:1 1 auto;min-height:0}
#cm15 .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px}
#cm15 .it{padding:6px 8px;border-radius:8px;background:#1e293b;border:1px solid #334155;cursor:pointer}
#cm15 .it.sel{border-color:#facc15;background:#2b2a12}
#cm15 .it.f{outline:2px solid #38bdf8}
#cm15 .row{display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid #1e293b}
#cm15 h4{margin:10px 0 6px;color:#7dd3fc;font-size:12px;letter-spacing:.08em}
#cm15 button.b{padding:5px 10px;border-radius:8px;background:#334155;border:1px solid #475569;color:#e2e8f0;cursor:pointer;font:inherit}
#cm15 button.b:hover{background:#475569}
#cm15 .foot{flex:0 0 auto;padding:6px 12px;font-size:10px;opacity:.7;border-top:1px solid #1e293b}
#cm15 .msg{color:#fde047;min-height:16px}
#cm15 .bar{height:7px;background:#1e293b;border-radius:4px;overflow:hidden}#cm15 .bar b{display:block;height:100%}`;
    document.head.appendChild(s);
  }
  function open(p, tab) {
    if (M) return close();
    if (!p || p.hp <= 0 || p.uiOpen) return;
    css();
    const root = document.createElement('div'); root.id = 'cm15'; document.body.appendChild(root);
    M = { p, root, tab: tab || 0, sel: 0, pick: null, msg: '', items: [], prev: {} };
    const held = C.pad(p); if (held) held.buttons.forEach((b, i) => { M.prev[i] = !!(b && b.pressed); });   // the press that opened it does not act in it
    p.uiOpen = true;
    document.activeElement?.blur?.();
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    window.addEventListener('keydown', onKey, true);
    M.raf = requestAnimationFrame(pollPad);
    render();
  }
  function close() {
    if (!M) return;
    window.removeEventListener('keydown', onKey, true); cancelAnimationFrame(M.raf);
    M.root.remove(); M.p.uiOpen = false; M.p.uiSuppressUntil = performance.now() + 250; M = null;
    document.activeElement?.blur?.();
  }
  const isOpen = () => !!M;
  function stepsText(n) { return Math.floor(n).toLocaleString(); }
  function timeText(t) { const m = Math.floor(t / 60); return Math.floor(m / 60) + 'h ' + (m % 60) + 'm ' + Math.floor(t % 60) + 's'; }
  const row = (k, v) => '<div class="row"><span>' + k + '</span><b>' + v + '</b></div>';
  function render() {
    if (!M) return;
    const p = M.p, s = S(p), ab = window.Extras15 ? Extras15.ab(p) : {};
    const maxHp = 100 + (ab.maxHp || 0), cp = caps(p);
    let h = '<div class="box"><div class="tabs">' + TABS.map((t, i) => '<div class="tab' + (i === M.tab ? ' on' : '') + '" data-t="' + i + '">' + t + '</div>').join('') + '<div style="flex:1"></div><div class="tab" data-x="1">✕</div></div><div class="body">';
    M.items = [];
    const bar = (v, mx, col) => '<div class="bar"><b style="width:' + clamp(v / mx * 100, 0, 100) + '%;background:' + col + '"></b></div>';
    if (M.tab === 0) {
      const lv = level(p), nx = expForLevel(lv + 1), cur = expForLevel(lv);
      h += '<h4>CHARACTER</h4>' + row('Level', lv) + row('Experience', Math.floor(s.exp) + ' / ' + nx) + bar(s.exp - cur, nx - cur, '#a78bfa');
      h += row('Health', Math.ceil(p.hp) + ' / ' + maxHp) + bar(p.hp, maxHp, '#ef4444');
      const mpMax = window.SpellEngine ? SpellEngine.cfg().mp.max : 100, mp = p.mp === undefined ? mpMax : p.mp;
      h += row('Magic (MP)', Math.floor(mp) + ' / ' + mpMax) + bar(mp, mpMax, '#38bdf8');
      h += row('Speed', (6.6 * (ab.runSpeed || 1)).toFixed(1) + (ab.runSpeed !== 1 ? ' (x' + (ab.runSpeed || 1).toFixed(2) + ')' : '')) + row('Jump height', 'x' + (ab.jumpHeight || 1).toFixed(2)) + row('Luck', (ab.luck || 0) + 5) +
        row('Can climb', ab.climb === false ? 'no' : 'yes') + row('Can swim', ab.swim === false ? 'no' : 'yes');
      h += '<h4>PLAY STATS</h4>' + row('Time played', timeText(s.time)) + row('Steps taken', stepsText(s.steps)) + row('Coins', Math.floor((window.StateStore && StateStore.matsOf(p).coin) || 0)) +
        row('Defeated', s.kills || p.kills || 0) + row('Points', Math.floor(p.points || 0)) + row('Fish caught', s.fish || 0) + row('Rubbish collected', s.rubbish || 0) + row('Stains cleaned', s.cleaned || 0);
    } else if (M.tab === 1) {
      const list = IE().list(p), groups = { weapons: [], food: [], materials: [], accessories: [], items: [] };
      for (const e of list) { const i = infoOf(e.id); (i.kind === 'weapon' ? groups.weapons : i.kind === 'food' ? groups.food : i.kind === 'material' ? groups.materials : i.kind === 'accessory' ? groups.accessories : groups.items).push(e); }
      for (const [g, arr] of Object.entries(groups)) {
        if (!arr.length) continue;
        h += '<h4>' + g.toUpperCase() + ' (' + arr.length + ')</h4><div class="grid">';
        for (const e of arr) { const i = infoOf(e.id), idx = M.items.length; M.items.push({ id: e.id, act: 'inv' }); h += '<div class="it' + (idx === M.sel ? ' sel' : '') + '" data-i="' + idx + '">' + (i.icon || '📦') + ' ' + esc(i.name) + ' <b>x' + e.n + '</b>' + (isConsumable(e.id) ? '<div style="font-size:10px;color:#86efac">Square: ' + esc(effectText(e.id)) + '</div>' : '') + '</div>'; }
        h += '</div>';
      }
      if (!list.length) h += 'Nothing yet.';
    } else if (M.tab === 2) {
      const hold = holdIds(p), bag = bagIds(p);
      h += '<h4>HOLD SLOTS ' + hold.length + '/' + cp.hold + ' (the bar at the bottom - L1 / R1)</h4><div class="grid">';
      for (const id of hold) { const i = infoOf(id), idx = M.items.length; M.items.push({ id, act: 'hold' }); h += '<div class="it' + (idx === M.sel ? ' sel' : '') + (M.pick === id ? ' f' : '') + '" data-i="' + idx + '">' + (i.icon || '📦') + ' ' + esc(i.name) + (isFood(id) ? ' x' + IE().count(p, id) : '') + '</div>'; }
      h += '</div><h4>BAG ' + bagUsed(p) + '/' + cp.bag + ' slots (big items take more than one)</h4><div class="grid">';
      for (const id of bag) { const i = infoOf(id), idx = M.items.length; M.items.push({ id, act: 'bag' }); h += '<div class="it' + (idx === M.sel ? ' sel' : '') + '" data-i="' + idx + '">' + (i.icon || '📦') + ' ' + esc(i.name) + ' x' + IE().count(p, id) + '</div>'; }
      h += '</div><div class="foot" style="border:0;padding:8px 0">Cross / click: pick a hold item, then a bag item to swap • on a bag item alone: move to hold • on a hold item: move to bag • Square on food: eat</div>';
      const coin = Math.floor((window.StateStore && StateStore.matsOf(p).coin) || 0);
      h += '<h4>UPGRADES</h4><button class="b" data-up="bag">Bag +10 slots (150 coins)</button> <button class="b" data-up="hold">Hold +2 slots (200 coins)</button> <button class="b" data-up="acc">Accessory slot +1 (250 coins)</button> <span style="opacity:.7">you have ' + coin + '</span>';
    } else if (M.tab === 3) {
      const eq = p.accessories || [];
      h += '<h4>EQUIPPED ' + eq.length + '/' + cp.acc + '</h4><div class="grid">';
      for (const id of eq) { const i = infoOf(id), idx = M.items.length; M.items.push({ id, act: 'unequip' }); h += '<div class="it' + (idx === M.sel ? ' sel' : '') + '" data-i="' + idx + '">' + (i.icon || '') + ' ' + esc(i.name) + '<div style="font-size:10px;opacity:.7">' + abilityText(i.abilities) + '</div></div>'; }
      h += '</div><h4>MOVES</h4><div class="grid">';
      { const idx = M.items.length, pre = window.Moves && MoveModel.PRESETS[Moves.cfg(p).preset]; M.items.push({ id: 'moves', act: 'moves' }); h += '<div class="it' + (idx === M.sel ? ' sel' : '') + '" data-i="' + idx + '">' + (pre ? pre.icon + ' ' + esc(pre.label) : 'Moves') + '<div style="font-size:10px;opacity:.7">animal preset, jumps, ground pound, dodge…</div></div>'; }
      h += '</div><h4>AVAILABLE</h4><div class="grid">';
      const have = IE().list(p).filter(e => infoOf(e.id).kind === 'accessory' && !eq.includes(e.id));
      for (const e of have) { const i = infoOf(e.id), idx = M.items.length; M.items.push({ id: e.id, act: 'equip' }); h += '<div class="it' + (idx === M.sel ? ' sel' : '') + '" data-i="' + idx + '">' + (i.icon || '') + ' ' + esc(i.name) + '<div style="font-size:10px;opacity:.7">' + abilityText(i.abilities) + '</div></div>'; }
      if (!have.length) h += '<div style="opacity:.7">No accessories in your bag. The blacksmith sells some.</div>';
      h += '</div><h4>ABILITIES</h4>' + row('Climb walls', ab.climb === false ? '❌' : '✅') + row('Swim', ab.swim === false ? '❌' : '✅') + row('Run speed', 'x' + (ab.runSpeed || 1).toFixed(2)) + row('Jump height', 'x' + (ab.jumpHeight || 1).toFixed(2)) + row('Luck bonus', '+' + (ab.luck || 0)) + row('Max health bonus', '+' + (ab.maxHp || 0));
      const req = !!(C && C.state().requireAbilityGear);
      h += '<div style="margin-top:8px"><button class="b" data-req="1">' + (req ? '☑' : '☐') + ' Climbing and swimming need accessories (game rule)</button></div>';
    } else if (M.tab === 5) {
      h += window.Camera15 ? Camera15.menuHtml(p, M) : 'Camera module not loaded';
    } else if (M.tab === 6) {
      h += window.QuestUI ? QuestUI.tabHtml(p, M) : 'Quest module not loaded';
    } else {
      h += window.GfxMenu15 ? GfxMenu15.html() : 'Graphics menu not loaded';
    }
    h += '</div><div class="foot"><span class="msg">' + esc(M.msg || '') + '</span> • ↑↓←→ move • Cross / Enter: select • L1/R1 or Q/E: tab • Circle / △ / Esc / I: close</div></div>';
    const scroll = M.tab === 6 && M.root.querySelector('.body') ? M.root.querySelector('.body').scrollTop : 0;
    M.root.innerHTML = h;
    if (M.tab === 6) { M.root.querySelector('.body').scrollTop = scroll; if (M.follow) { M.follow = false; M.root.querySelector('.it.sel')?.scrollIntoView({ block: 'nearest' }); } }
    M.render = render; if (M.tab === 5 && window.Camera15) Camera15.afterRender(M.root, p, M);
    M.root.onclick = (e) => {
      const t = e.target.closest('[data-t]'), it = e.target.closest('[data-i]'), x = e.target.closest('[data-x]'), up = e.target.closest('[data-up]'), rq = e.target.closest('[data-req]'), g = e.target.closest('[data-g]');
      const cc = e.target.closest('[data-c]'); if (cc && window.Camera15) { Camera15.click(cc.dataset.c, M, p); return render(); }
      if (x) return close();
      if (t) { M.tab = +t.dataset.t; M.sel = 0; M.pick = null; M.msg = ''; return render(); }
      if (it) { M.sel = +it.dataset.i; return activate(false); }
      if (up) return upgrade(up.dataset.up);
      if (rq) { C.state().requireAbilityGear = !C.state().requireAbilityGear; p.accVersion = (p.accVersion || 0) + 1; return render(); }
      if (g && window.GfxMenu15) { GfxMenu15.click(g.dataset.g, g.dataset.v); return render(); }
    };
  }
  function abilityText(a) {
    if (!a) return '';
    return Object.keys(a).map(k => typeof a[k] === 'boolean' ? (a[k] ? '+' : '-') + k : k + ' ' + (k === 'runSpeed' || k === 'jumpHeight' ? 'x' + a[k] : '+' + a[k])).join(', ');
  }
  function upgrade(what) {
    const p = M.p, cost = { bag: 150, hold: 200, acc: 250 }[what], mats = StateStore.matsOf(p);
    if ((mats.coin || 0) < cost) { M.msg = 'Not enough coins'; return render(); }
    mats.coin -= cost; window.UIEngine?.updateMaterialsHUD?.();
    if (what === 'bag') p.bagCap = caps(p).bag + 10; else if (what === 'hold') p.holdCap = caps(p).hold + 2; else p.accSlots = caps(p).acc + 1;
    M.msg = 'Upgraded!'; render();
  }
  function activate(square) {
    if (M.tab === 5 && window.Camera15) { if (square) Camera15.del(M, M.p); else Camera15.enter(M); return render(); }
    const it = M.items[M.sel]; if (!it) return;
    const p = M.p;
    if (it.act === 'moves') { if (!square) { close(); window.Moves?.openSettings(p); } return; }
    if (M.tab === 6) { if (!square) { QuestUI.tabAction(p, it, M); if (M) render(); } return; }
    let err = null;
    if (square) {
      if (isConsumable(it.id)) { consume(p, it.id); M.msg = 'Consumed ' + infoOf(it.id).name + ': ' + effectText(it.id); return render(); }
      return;
    }
    if (it.act === 'inv') {
      ensureDef(it.id);
      const note = isConsumable(it.id) ? 'Square to consume: ' + effectText(it.id) : infoOf(it.id).description || '';
      if (isFood(it.id) && !p.inventory.includes(it.id)) { err = moveToHold(p, it.id); M.msg = err || infoOf(it.id).name + ' is now in a hold slot (R2 holds it in your hands). ' + note; } else M.msg = note;
    }
    else if (it.act === 'hold') { if (M.pick === it.id) { err = moveToBag(p, it.id); M.pick = null; M.msg = err || 'Moved to the bag'; } else { M.pick = it.id; M.msg = 'Now choose a bag item to swap with (or press again to move it to the bag)'; } }
    else if (it.act === 'bag') { if (M.pick) { err = swap(p, M.pick, it.id); M.pick = null; M.msg = err || 'Swapped'; } else { err = moveToHold(p, it.id); M.msg = err || 'Moved to a hold slot'; } }
    else if (it.act === 'equip') {
      p.accessories = p.accessories || [];
      if (p.accessories.length >= caps(p).acc) M.msg = 'No free accessory slot'; else { p.accessories.push(it.id); p.accVersion = (p.accVersion || 0) + 1; M.msg = 'Equipped ' + infoOf(it.id).name; M.sel = 0; }
    } else if (it.act === 'unequip') { p.accessories = p.accessories.filter(x => x !== it.id); p.accVersion = (p.accVersion || 0) + 1; M.msg = 'Removed'; M.sel = 0; }
    render();
  }
  function move(dx, dy) {
    if (M.tab === 5 && window.Camera15) { Camera15.nav(dx, dy, M, M.p); return render(); }
    if (M.tab === 4 && window.GfxMenu15) { GfxMenu15.nav(dx, dy); return render(); }
    const n = M.items.length; if (!n) return;
    M.sel = clamp(M.sel + dx + dy * (M.tab === 6 ? 1 : 3), 0, n - 1); M.follow = true; render();
  }
  function onKey(e) {
    if (!M) return;
    const k = e.code, hit = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape' || k === 'KeyI') { hit(); return close(); }
    if (k === 'KeyQ') { hit(); M.tab = (M.tab + TABS.length - 1) % TABS.length; M.sel = 0; return render(); }
    if (k === 'KeyE') { hit(); M.tab = (M.tab + 1) % TABS.length; M.sel = 0; return render(); }
    if (k === 'ArrowUp') { hit(); return move(0, -1); } if (k === 'ArrowDown') { hit(); return move(0, 1); }
    if (k === 'ArrowLeft') { hit(); return move(-1, 0); } if (k === 'ArrowRight') { hit(); return move(1, 0); }
    if (k === 'Enter' || k === 'Space') { hit(); return M.tab === 4 && window.GfxMenu15 ? (GfxMenu15.enter(), render()) : activate(false); }
    if (k === 'KeyF') { hit(); return activate(true); }
  }
  function pollPad() {
    if (!M) return;
    const g = C.pad(M.p);
    const now = performance.now(), dt = Math.min(0.05, (now - (M.last || now)) / 1000); M.last = now;
    if (g) {
      if (M.tab === 5 && window.Camera15) Camera15.analog(M.p, M, g, dt);
      const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed), edge = (i) => { const n = b(i), o = M.prev[i]; M.prev[i] = n; return n && !o; };
      if (edge(1) || edge(8) || edge(3)) return close();
      if (edge(4)) { M.tab = (M.tab + TABS.length - 1) % TABS.length; M.sel = 0; render(); }
      if (edge(5)) { M.tab = (M.tab + 1) % TABS.length; M.sel = 0; render(); }
      if (edge(12)) move(0, -1); if (edge(13)) move(0, 1); if (edge(14)) move(-1, 0); if (edge(15)) move(1, 0);
      if (edge(0)) { if (M.tab === 4 && window.GfxMenu15) { GfxMenu15.enter(); render(); } else activate(false); }
      if (edge(2)) activate(true);
    }
    M.raf = requestAnimationFrame(pollPad);
  }
  function onGlobalKey(e) {
    if (e.code !== 'KeyI' || e.repeat || M) return;
    if (/INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '')) return;
    const st = C && C.state(); if (!st || st.screen === 'menu' || st.screen === 'edit') return;
    const p = C.players()[0]; if (p) { e.preventDefault(); open(p); }
  }

  function init(ctx) {
    C = ctx;
    for (const p of C.players()) p.pad15 = true;
    window.addEventListener('keydown', onGlobalKey);
    registerFoods();
    if (window.InventoryEngine && InventoryEngine.onChange) InventoryEngine.onChange(() => registerFoods());
    window.AnimalEngine?.onChange?.(() => registerFoods());
  }
  function attach(p) { if (p) p.pad15 = true; }

  return { openFirst, init, attach, tick, stat, level, canAdd, caps, effectsOf, consume, useEquipped, equippedPrompt, isConsumable, effectText, registerFoods, open, close, isOpen, moveToHold, moveToBag, swap, holdIds, bagIds, S };
})();

// =====================================================================================================
// Graphics menu: switch effects off to run faster. Saved in localStorage, applied at start and on change.
// =====================================================================================================
window.GfxMenu15 = (() => {
  const KEY = 'bf_gfx_v1';
  const DEF = { shadows: true, shadowRes: 512, drawDist: 220, resScale: 1, particles: true, textures: true, fog: true, animalsFar: true, lowPhysics: false };
  let G = Object.assign({}, DEF);
  try { G = Object.assign(G, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* ignore */ }
  let sel = 0, appliedTexT = 0;
  const ROWS = [
    { k: 'shadows', l: 'Shadows', t: 'bool' },
    { k: 'shadowRes', l: 'Shadow quality', t: 'opt', o: [256, 512, 1024, 2048], f: (v) => ({ 256: 'low', 512: 'medium', 1024: 'high', 2048: 'ultra' }[v]) },
    { k: 'drawDist', l: 'Draw distance', t: 'opt', o: [40, 70, 110, 160, 220], f: (v) => v + ' tiles' },
    { k: 'resScale', l: 'Resolution scale', t: 'opt', o: [0.5, 0.65, 0.75, 1, 1.25], f: (v) => Math.round(v * 100) + '%' },
    { k: 'particles', l: 'Particle effects', t: 'bool' },
    { k: 'textures', l: 'Textures', t: 'bool' },
    { k: 'fog', l: 'Fog', t: 'bool' },
  ];
  const get = () => G;
  function set(k, v) { G[k] = v; try { localStorage.setItem(KEY, JSON.stringify(G)); } catch (e) { /* ignore */ } apply(); }
  function apply() {
    const W = window.WorldEngine; if (!W) return;
    try {
      const r = W.renderer, scene = W.scene;
      if (r) {
        r.shadowMap.enabled = !!G.shadows; r.shadowMap.needsUpdate = true;
        const multi = window.StateStore && StateStore.state.playerCount > 1;
        r.setPixelRatio(Math.min(window.devicePixelRatio || 1, (multi ? 1.0 : 1.25)) * G.resScale);
      }
      scene.traverse(o => {
        if (o.isDirectionalLight) {
          o.castShadow = !!G.shadows;
          if (o.shadow && o.shadow.mapSize.width !== G.shadowRes) { o.shadow.mapSize.set(G.shadowRes, G.shadowRes); if (o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; } }
        }
      });
      for (const c of W.playerCameras) { c.far = G.drawDist; c.updateProjectionMatrix(); }
      if (scene.fog) { scene.fog.density = G.fog ? (scene.fog.__d || (scene.fog.__d = scene.fog.density)) : 0; }
      if (window.ParticleEngine && ParticleEngine.setEnabled) ParticleEngine.setEnabled(!!G.particles);
      window.GFX = G;
      applyTextures();
    } catch (e) { console.warn('graphics apply failed', e); }
  }
  // textures off: remember each material's map and show the plain colour instead
  function applyTextures() {
    const W = window.WorldEngine; if (!W || !W.levelScene) return;
    W.levelScene.traverse(o => {
      if (!o.isMesh || !o.material) return;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!G.textures && m.map) { m.userData.__map = m.map; m.map = null; m.needsUpdate = true; }
        else if (G.textures && !m.map && m.userData.__map) { m.map = m.userData.__map; m.needsUpdate = true; }
      }
    });
  }
  function tick(dt) { appliedTexT += dt; if (appliedTexT > 2) { appliedTexT = 0; if (!G.textures) applyTextures(); if (G.fog === false && WorldEngine.scene.fog && WorldEngine.scene.fog.density) { WorldEngine.scene.fog.__d = WorldEngine.scene.fog.density; WorldEngine.scene.fog.density = 0; } } }
  function html() {
    let h = '<h4>GRAPHICS (saved on this device)</h4>';
    ROWS.forEach((r, i) => {
      const v = G[r.k];
      const val = r.t === 'bool' ? (v ? 'ON' : 'OFF') : r.f(v);
      h += '<div class="row it' + (i === sel ? ' sel' : '') + '" data-g="' + r.k + '" data-v="toggle" style="cursor:pointer"><span>' + r.l + '</span><b>' + val + '</b></div>';
    });
    h += '<div style="margin-top:8px"><button class="b" data-g="preset" data-v="low">Low (fastest)</button> <button class="b" data-g="preset" data-v="med">Medium</button> <button class="b" data-g="preset" data-v="high">High</button></div>';
    h += '<div style="margin-top:8px;opacity:.7">Tip: with 4 split-screen players use Low or Medium. Turning shadows, particles and the draw distance down gives the biggest gains.</div>';
    return h;
  }
  function click(k, v) {
    if (k === 'preset') {
      const P = { low: { shadows: false, shadowRes: 256, drawDist: 70, resScale: 0.75, particles: false, textures: true, fog: true }, med: { shadows: true, shadowRes: 512, drawDist: 110, resScale: 1, particles: true, textures: true, fog: true }, high: { shadows: true, shadowRes: 1024, drawDist: 220, resScale: 1, particles: true, textures: true, fog: true } }[v];
      Object.assign(G, P); set('shadows', P.shadows); return;
    }
    const r = ROWS.find(x => x.k === k); if (!r) return; sel = ROWS.indexOf(r);
    if (r.t === 'bool') set(k, !G[k]); else set(k, r.o[(r.o.indexOf(G[k]) + 1) % r.o.length]);
  }
  function nav(dx, dy) { sel = Math.max(0, Math.min(ROWS.length - 1, sel + dy)); if (dx) { const r = ROWS[sel]; if (r.t === 'opt') { const i = r.o.indexOf(G[r.k]); set(r.k, r.o[Math.max(0, Math.min(r.o.length - 1, i + dx))]); } else set(r.k, dx > 0); } }
  function enter() { click(ROWS[sel].k); }
  // standalone window from the main menu
  function openStandalone() {
    if (document.getElementById('gfx15')) return;
    const root = document.createElement('div'); root.id = 'gfx15';
    root.style.cssText = 'position:fixed;inset:0;z-index:90;background:rgba(2,6,23,.75);display:flex;align-items:center;justify-content:center;font-family:ui-monospace,monospace;color:#e2e8f0';
    const draw = () => { root.innerHTML = '<div style="background:#0f172a;border:1px solid #475569;border-radius:14px;padding:16px;width:min(460px,94vw)"><div id="cm15x" style="font-size:12px">' + html() + '</div><div style="text-align:right;margin-top:10px"><button class="b" data-close style="padding:6px 14px;border-radius:8px;background:#334155;color:#fff;border:1px solid #475569;cursor:pointer">Close</button></div></div>'; };
    if (!document.getElementById('cm15-css')) { const s = document.createElement('style'); s.id = 'cm15-css'; s.textContent = '#gfx15 .row{display:flex;justify-content:space-between;padding:6px 8px;border-bottom:1px solid #1e293b}#gfx15 .sel{background:#1e293b}#gfx15 .b{padding:5px 10px;border-radius:8px;background:#334155;border:1px solid #475569;color:#e2e8f0;cursor:pointer}#gfx15 h4{margin:0 0 8px;color:#7dd3fc}'; document.head.appendChild(s); }
    else { const s = document.createElement('style'); s.textContent = '#gfx15 .row{display:flex;justify-content:space-between;padding:6px 8px;border-bottom:1px solid #1e293b}#gfx15 .b{padding:5px 10px;border-radius:8px;background:#334155;border:1px solid #475569;color:#e2e8f0;cursor:pointer}#gfx15 h4{margin:0 0 8px;color:#7dd3fc}'; document.head.appendChild(s); }
    draw(); document.body.appendChild(root);
    root.onclick = (e) => { if (e.target.closest('[data-close]') || e.target === root) return root.remove(); const g = e.target.closest('[data-g]'); if (g) { click(g.dataset.g, g.dataset.v); draw(); } };
  }
  document.addEventListener('DOMContentLoaded', () => { document.getElementById('menu-btn-gfx')?.addEventListener('click', openStandalone); setTimeout(apply, 800); });
  return { get, set, apply, html, click, nav, enter, tick, openStandalone };
})();
