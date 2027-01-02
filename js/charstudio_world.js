'use strict';

/* Character Studio - content libraries for the world: Items, Foods, Shops, Quest givers, Crafts (machines + recipes) and Spells.
 * Data: data/items.json  foods.json  shops.json  quests.json  crafts.json  craft_<name>.json  spells.json
 * Written through InventoryEngine.save() - straight into data/ when tools/devserver.py runs, otherwise browser storage (+ Export).
 * Anything made here is usable on the map: shops / quest givers / crafts get a tile ("Make a ... tile") that triggers them. */
(() => {
  const A = CharStudio.api, W = window.WeaponEngine, IE = window.InventoryEngine, clone = CharRig.clone;
  if (!IE || !A.editorScreen) return;
  const D = IE.data;
  const where = (r) => (r === 'file' ? ' → data/' : ' (browser storage — run tools/devserver.py to write the files, or ⬇ Export)');
  const spellCfg = () => window.SpellEngine.cfg();

  // ---------------------------------------------------------------- shared pieces
  function itemOptions() {
    const seen = new Set(), out = [];
    const add = (id, label, prims) => { if (!seen.has(id)) { seen.add(id); out.push({ v: id, l: label, prims: prims && prims.length ? prims : null, icon: prims && prims.length ? '' : '📦', key: 'io' + id }); } };
    D.items.forEach(x => add(x.id, x.name, IE.primsOf(x.id, x.prims)));
    D.foods.forEach(x => add(x.id, x.name + ' (food)', IE.primsOf(x.id, x.prims)));
    (IE.allIds ? IE.allIds() : []).forEach(id => { if (!seen.has(id) && IE.fishOf && IE.fishOf(id)) add(id, IE.info(id).name + ' (fish)', null); });
    if (W) W.weaponList().forEach(w => { const m = W.previewModelFor(W.get(w.id)); add(w.id, (w.name || w.id) + ' (weapon)', m && m.prims); });
    return out;
  }
  const firstItem = () => (itemOptions()[0] || { v: 'wood' }).v;
  const thumbFor = (id) => { try { return IE.preview(id); } catch (e) { return null; } };
  function showItemModel(prims, label) { if (prims && prims.length) A.previewPrims(prims, label); else A.clearPreview(); }

  function ingredientRows(ing, refill) {
    const rows = [];
    Object.keys(ing).forEach(k => {
      rows.push({ kind: 'choice', label: 'Ingredient', get: () => k, options: itemOptions, set: (v) => { if (v === k) return; const n = ing[k]; delete ing[k]; ing[v] = (ing[v] || 0) + n; refill(); } });
      rows.push({ kind: 'num', label: '   amount', get: () => ing[k], set: (v) => { ing[k] = Math.max(1, Math.round(v)); }, min: 1, max: 99, step: 1, dec: 0 });
      rows.push({ kind: 'action', label: '   ✖ remove this ingredient', onSelect: () => { delete ing[k]; refill(); } });
    });
    rows.push({ kind: 'action', label: '➕ Add ingredient', onSelect: () => { const used = new Set(Object.keys(ing)); const f = itemOptions().find(o => !used.has(o.v)); if (f) { ing[f.v] = 1; refill(); } } });
    return rows;
  }

  async function makeTile(srcName, nameBase, label, meta) {
    const src = TileStore.get(srcName) || TileStore.all()[0];
    const t = clone(src);
    t.name = TileStore.uniqueName(nameBase); t.data.label = label;
    t.data.metadata = Object.assign({}, t.data.metadata, meta, { kind: 'interactable' });
    const r = await TileStore.save(t);
    A.toast('Tile "' + t.name + '" added to group ' + t.group + ' — place it in the map editor' + (r === 'file' ? '' : ' (browser storage)'), 4500);
  }

  const idList = (obj) => Object.keys(obj);
  const uniqueKey = (obj, base) => IE.uniqueId(idList(obj), base);

  // generic "tab of cards" for the id -> object stores (shops, quest givers, crafts)
  function dictTab(tab, label, o) {
    A.registerTab(tab, {
      label,
      cards() {
        const cards = idList(o.dict()).map(id => { const x = o.dict()[id]; return { kind: 'card', id, label: x.name || id, sub: o.sub(x, id), icon: o.icon, data: x }; });
        cards.push({ kind: 'card', id: 'new', label: '+ New ' + o.noun, sub: o.newSub, icon: '➕', isNew: true });
        return cards;
      },
      focus(card, scr, info) { A.clearPreview(); info.textContent = card.isNew ? o.newSub : (card.data.description || card.label); },
      choose(card, scr) { if (card.isNew) return create(card, scr); A.go(o.screen, { id: card.id }); },
      edit(card) { if (!card.isNew) A.go(o.screen, { id: card.id }); },
      copy(card, scr) { if (!card.isNew) o.copy(card.id).then(() => scr.refresh()); },
      del(card, scr) {
        if (card.isNew) return;
        A.confirmModal('Delete ' + o.noun + ' "' + card.label + '"? Tiles that use it will do nothing.', async () => { await o.remove(card.id); A.toast('Deleted ' + o.noun); scr.refresh(); });
      },
    });
    function create(card, scr) { A.prompt('New ' + o.noun + ' name', 'My ' + o.noun, async (n) => { if (!n) return; const id = await o.create(n); scr.refresh(); A.go(o.screen, { id }); }); }
  }

  // ================================================================== ITEMS + FOODS (same editor, foods add "HP restored")
  function listTabFor(tab, label, kind) {
    const list = () => (kind === 'food' ? D.foods : D.items);
    const file = kind === 'food' ? 'foods.json' : 'items.json';
    A.registerTab(tab, {
      label,
      cards() {
        const cards = list().map(it => ({ kind: 'card', id: it.id, label: it.name, sub: (kind === 'food' ? '+' + (it.hp || 0) + ' HP • ' : (it.shared ? 'material • ' : '')) + it.id, icon: it.icon || '📦', thumb: thumbFor(it.id) || undefined, data: it }));
        cards.push({ kind: 'card', id: 'new', label: '+ New ' + (kind === 'food' ? 'food' : 'item'), sub: 'name, description, 3D model', icon: '➕', isNew: true });
        return cards;
      },
      focus(card, scr, info) { if (card.isNew) { A.clearPreview(); info.textContent = 'Create something new'; return; } showItemModel(IE.primsOf(card.id, card.data.prims), card.label); info.textContent = card.label + ' — ' + (card.data.description || ''); },
      choose(card, scr) { if (card.isNew) return create(scr); A.go('invitemedit', { id: card.id, kind }); },
      edit(card) { if (!card.isNew) A.go('invitemedit', { id: card.id, kind }); },
      copy(card, scr) {
        if (card.isNew) return;
        const c = clone(card.data); c.id = IE.uniqueId(IE.allIds(), c.id + '_copy'); c.name = c.name + ' copy'; delete c.shared; list().push(c);
        IE.save(file).then(() => { A.toast('Copied → ' + c.id); scr.refresh(); });
      },
      del(card, scr) {
        if (card.isNew) return;
        A.confirmModal('Delete "' + card.label + '"? Recipes and shops that use it will show a plain placeholder.', async () => { const i = list().findIndex(x => x.id === card.id); if (i >= 0) list().splice(i, 1); await IE.save(file); A.toast('Deleted'); scr.refresh(); });
      },
    });
    function create(scr) {
      A.prompt('New ' + (kind === 'food' ? 'food' : 'item') + ' name', kind === 'food' ? 'Tasty Dish' : 'Shiny Thing', async (n) => {
        if (!n) return;
        const id = IE.uniqueId(IE.allIds(), n);
        list().push(kind === 'food' ? { id, name: n, description: '', icon: '🍲', hp: 20, value: 8 } : { id, name: n, description: '', icon: '📦', value: 5, kind: 'item' });
        await IE.save(file); scr.refresh(); A.go('invitemedit', { id, kind });
      });
    }
  }
  listTabFor('items', 'Items', 'item');
  listTabFor('foods', 'Foods', 'food');

  A.registerScreen('invitemedit', (params) => {
    const kind = params.kind, file = kind === 'food' ? 'foods.json' : 'items.json';
    const src = (kind === 'food' ? D.foods : D.items).find(x => x.id === params.id);
    const draft = clone(src); let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    async function save() {
      const arr = kind === 'food' ? D.foods : D.items; const i = arr.findIndex(x => x.id === draft.id); if (i >= 0) arr[i] = clone(draft);
      const r = await IE.save(file); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true);
    }
    function editModel() {
      openModel();
    }
    function openModel() {
      A.openModel({ id: draft.id, name: draft.name, prims: clone(draft.prims && draft.prims.length ? draft.prims : [CharRig.newPrim('box', { id: 'shape1', pos: [0, 0.2, 0], size: [0.3, 0.3, 0.3] })]) }, 'Item model — ' + draft.name, null,
        async (p) => { draft.prims = clone(p.prims); await save(); });
    }
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'text', label: 'Icon (emoji)', get: () => draft.icon || '', set: (v) => { draft.icon = String(v); } },
        { kind: 'num', label: 'Value (coins)', get: () => Number(draft.value) || 0, set: (v) => { draft.value = Math.max(0, Math.round(v)); }, min: 0, max: 99999, step: 1, dec: 0 },
        { kind: 'num', label: 'Slots it takes (bag and vehicle luggage)', get: () => Number(draft.slots) || 1, set: (v) => { draft.slots = Math.max(1, Math.min(24, Math.round(v))); }, min: 1, max: 24, step: 1, dec: 0 }];
      if (kind === 'food') it.push({ kind: 'num', label: 'Health restored', get: () => Number(draft.hp) || 0, set: (v) => { draft.hp = Math.round(v); }, min: -100, max: 100, step: 5, dec: 0 });
      else if (draft.shared) it.push({ kind: 'info', label: 'Material', get: () => 'counted in the material pool (HUD)' });
      if (kind === 'food') {
        const ef = () => (draft.effects = draft.effects || {});
        it.push({ kind: 'num', label: 'Magic (MP) restored', get: () => Number(ef().mp) || 0, set: (v) => { ef().mp = Math.round(v); if (!ef().mp) delete ef().mp; }, min: 0, max: 100, step: 5, dec: 0 },
          { kind: 'toggle', label: 'Cures poison', get: () => !!ef().curePoison, set: (v) => { if (v) ef().curePoison = true; else delete ef().curePoison; } },
          { kind: 'num', label: 'Speed boost (x, 0 = none)', get: () => Number(ef().speed) || 0, set: (v) => { if (v > 0) ef().speed = Math.round(Math.max(1.1, v) * 100) / 100; else delete ef().speed; }, min: 0, max: 3, step: 0.1, dec: 1 },
          { kind: 'num', label: 'Speed boost lasts (s)', get: () => Number(ef().duration) || 15, set: (v) => { ef().duration = v; }, min: 1, max: 300, step: 5, dec: 0 });
      } else if (!draft.shared) {
        it.push({ kind: 'toggle', label: '🗑 Rubbish (vacuum and hands pick it up)', get: () => !!draft.rubbish, set: (v) => { if (v) draft.rubbish = true; else delete draft.rubbish; } });
        it.push({ kind: 'toggle', label: '💍 Accessory (equip in the character menu)', get: () => draft.kind === 'accessory', set: (v) => { draft.kind = v ? 'accessory' : 'item'; if (v && !draft.abilities) draft.abilities = {}; scr.refill(true); } });
        if (draft.kind === 'accessory') {
          const ab = () => (draft.abilities = draft.abilities || {});
          const tri = (k, label) => ({ kind: 'choice', label, options: [{ v: 'none', l: 'no change' }, { v: 'on', l: 'enable' }, { v: 'off', l: 'disable' }], get: () => (ab()[k] === true ? 'on' : ab()[k] === false ? 'off' : 'none'), set: (v) => { if (v === 'none') delete ab()[k]; else ab()[k] = v === 'on'; } });
          it.push(tri('climb', 'Climb walls'), tri('swim', 'Swim'), ...Object.entries(window.MoveModel?.FLAGS || {}).map(([k, l]) => tri(k, l)),
            { kind: 'num', label: 'Run speed x', get: () => Number(ab().runSpeed) || 1, set: (v) => { if (v === 1) delete ab().runSpeed; else ab().runSpeed = v; }, min: 0.3, max: 3, step: 0.05, dec: 2 },
            { kind: 'num', label: 'Jump height x', get: () => Number(ab().jumpHeight) || 1, set: (v) => { if (v === 1) delete ab().jumpHeight; else ab().jumpHeight = v; }, min: 0.3, max: 3, step: 0.05, dec: 2 },
            { kind: 'num', label: 'Luck +', get: () => Number(ab().luck) || 0, set: (v) => { if (!v) delete ab().luck; else ab().luck = Math.round(v); }, min: -20, max: 50, step: 1, dec: 0 },
            { kind: 'num', label: 'Max health +', get: () => Number(ab().maxHp) || 0, set: (v) => { if (!v) delete ab().maxHp; else ab().maxHp = Math.round(v); }, min: -50, max: 200, step: 5, dec: 0 });
        }
      }
      it.push({ kind: 'action', label: '🎨 Edit 3D model' + (draft.prims && draft.prims.length ? ' (' + draft.prims.length + ' shapes)' : ' (none yet — shown as ' + (draft.icon || '📦') + ')'), onSelect: editModel });
      if (draft.prims && draft.prims.length) it.push({ kind: 'action', label: '🗑 Remove 3D model', onSelect: () => { delete draft.prims; scr.refill(true); A.clearPreview(); } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save }, { kind: 'action', label: '⬇ Export ' + file, onSelect: () => IE.exportFile(file) });
      return it;
    }
    scr = A.editorScreen(kind === 'food' ? 'Food editor' : 'Item editor', { items, dirty, save, enter: () => showItemModel(IE.primsOf(draft.id, draft.prims), draft.name) });
    return scr;
  });

  // ================================================================== SHOPS
  dictTab('shops', 'Shops', {
    noun: 'shop', icon: '🏪', screen: 'shopedit', newSub: 'what a shopkeeper sells and buys',
    dict: () => D.shops,
    sub: (x) => (x.items || []).length + ' items • buys at ' + Math.round((x.sellRatio || 0) * 100) + '%',
    async create(n) { const id = uniqueKey(D.shops, n); D.shops[id] = { name: n, description: '', sellRatio: 0.5, maxItems: 40, items: [] }; await IE.save('shops.json'); return id; },
    async copy(id) { const nid = uniqueKey(D.shops, id + '_copy'); D.shops[nid] = clone(D.shops[id]); D.shops[nid].name += ' copy'; await IE.save('shops.json'); },
    async remove(id) { delete D.shops[id]; await IE.save('shops.json'); },
  });
  A.registerScreen('shopedit', (params) => {
    const id = params.id; const draft = clone(D.shops[id]); let saved = JSON.stringify(draft), scr;
    draft.items = draft.items || [];
    const dirty = () => JSON.stringify(draft) !== saved;
    async function save() { D.shops[id] = clone(draft); const r = await IE.save('shops.json'); saved = JSON.stringify(draft); A.toast('Saved shop "' + draft.name + '"' + where(r), 3600); scr.refill(true); }
    const refill = () => scr.refill(true);
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + id + ')' },
        { kind: 'text', label: 'Shop name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'num', label: 'Buys your items at (× sell price)', get: () => Number(draft.sellRatio) || 0, set: (v) => { draft.sellRatio = Math.max(0, Math.min(1, v)); }, min: 0, max: 1, step: 0.05, dec: 2 },
        { kind: 'num', label: 'Max items on the shelves', get: () => Number(draft.maxItems) || 0, set: (v) => { draft.maxItems = Math.max(1, Math.round(v)); }, min: 1, max: 9999, step: 5, dec: 0 },
        { kind: 'header', label: 'For sale (' + draft.items.length + ')' }];
      draft.items.forEach((e, i) => {
        it.push({ kind: 'choice', label: (i + 1) + '. Item', get: () => e.id, options: itemOptions, set: (v) => { e.id = v; if (!(e.price > 0)) e.price = IE.info(v).value; refill(); } });
        it.push({ kind: 'num', label: '   price (coins)', get: () => Number(e.price) || 0, set: (v) => { e.price = Math.max(0, Math.round(v)); }, min: 0, max: 99999, step: 1, dec: 0 });
        it.push({ kind: 'num', label: '   stock (-1 = unlimited)', get: () => (e.stock === undefined ? -1 : e.stock), set: (v) => { if (v < 0) delete e.stock; else e.stock = Math.round(v); }, min: -1, max: 999, step: 1, dec: 0 });
        it.push({ kind: 'action', label: '   ✖ remove', onSelect: () => { draft.items.splice(i, 1); refill(); } });
      });
      it.push({ kind: 'action', label: '➕ Add an item to sell', onSelect: () => { const used = new Set(draft.items.map(x => x.id)); const f = itemOptions().find(o => !used.has(o.v)) || { v: firstItem() }; draft.items.push({ id: f.v, price: IE.info(f.v).value, stock: 5 }); refill(); } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save shop', onSelect: save },
        { kind: 'action', label: '🧱 Make a shopkeeper tile for this shop', onSelect: () => makeTile('shopkeeper', 'shopkeeper_' + id, draft.name + ' (shopkeeper)', { interact: 'shop', shop: id, tags: ['shopkeeper'] }) },
        { kind: 'action', label: '⬇ Export shops.json', onSelect: () => IE.exportFile('shops.json') });
      return it;
    }
    scr = A.editorScreen('Shop editor', { items, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  // ================================================================== QUEST GIVERS
  dictTab('quests', 'Quest givers', {
    noun: 'quest giver', icon: '❗', screen: 'questedit', newSub: 'talks, then asks for items in exchange for a reward',
    dict: () => D.quests,
    sub: (x) => (x.recipes || []).length + ' quests',
    async create(n) { const id = uniqueKey(D.quests, n); D.quests[id] = { name: n, description: '', say: ['Hello! Can you help me?'], slots: 3, recipes: [] }; await IE.save('quests.json'); return id; },
    async copy(id) { const nid = uniqueKey(D.quests, id + '_copy'); D.quests[nid] = clone(D.quests[id]); D.quests[nid].name += ' copy'; await IE.save('quests.json'); },
    async remove(id) { delete D.quests[id]; await IE.save('quests.json'); },
  });
  A.registerScreen('questedit', (params) => {
    const id = params.id; const draft = clone(D.quests[id]); let saved = JSON.stringify(draft), scr;
    draft.say = draft.say || []; draft.recipes = draft.recipes || [];
    const dirty = () => JSON.stringify(draft) !== saved;
    async function save() { D.quests[id] = clone(draft); const r = await IE.save('quests.json'); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true); }
    const refill = () => scr.refill(true);
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'num', label: 'Boxes to fill', get: () => Number(draft.slots) || 3, set: (v) => { draft.slots = Math.max(1, Math.min(8, Math.round(v))); }, min: 1, max: 8, step: 1, dec: 0 },
        { kind: 'header', label: 'What they say first (' + draft.say.length + ' lines)' }];
      draft.say.forEach((line, i) => { it.push({ kind: 'text', label: 'Line ' + (i + 1), get: () => line, set: (v) => { draft.say[i] = String(v); } }); it.push({ kind: 'action', label: '   ✖ remove line', onSelect: () => { draft.say.splice(i, 1); refill(); } }); });
      it.push({ kind: 'action', label: '➕ Add a line', onSelect: () => { draft.say.push('...'); refill(); } });
      it.push({ kind: 'header', label: 'Quests (' + draft.recipes.length + ')' });
      draft.recipes.forEach((r, i) => it.push({ kind: 'action', label: '📜 ' + (r.name || 'Quest ' + (i + 1)) + '  →  ' + ((r.output && r.output.count) || 1) + '× ' + IE.info((r.output || {}).id).name, onSelect: async () => { await save(); A.go('recipeedit', { kind: 'quest', owner: id, index: i }); } }));
      it.push({ kind: 'action', label: '➕ New quest', onSelect: async () => { draft.recipes.push({ id: IE.uniqueId(draft.recipes.map(x => x.id), 'quest'), name: 'New quest', description: '', ingredients: { [firstItem()]: 1 }, output: { id: 'coin', count: 10 } }); await save(); A.go('recipeedit', { kind: 'quest', owner: id, index: draft.recipes.length - 1 }); } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '🧱 Make a quest giver tile', onSelect: () => makeTile('quest_giver', 'quest_giver_' + id, draft.name + ' (quest giver)', { interact: 'quest', giver: id, tags: ['questgiver'] }) },
        { kind: 'action', label: '⬇ Export quests.json', onSelect: () => IE.exportFile('quests.json') });
      return it;
    }
    scr = A.editorScreen('Quest giver editor', { items, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  // ================================================================== CRAFTS (machines) + RECIPES
  dictTab('crafts', 'Crafts', {
    noun: 'craft machine', icon: '⚒️', screen: 'craftedit', newSub: 'oven, blender, workbench ... each has its own recipe file',
    dict: () => D.crafts,
    sub: (x) => x.ui + ' • ' + ((D.recipes[x.recipes] || {}).recipes || []).length + ' recipes',
    async create(n) {
      const id = uniqueKey(D.crafts, n), file = 'craft_' + id + '.json';
      D.crafts[id] = { name: n, description: '', ui: 'boxes', slots: 3, mode: 'manual', verb: 'Make', recipes: file };
      await IE.save(file, { craft: id, recipes: [] }); await IE.save('crafts.json'); return id;
    },
    async copy(id) {
      const nid = uniqueKey(D.crafts, id + '_copy'), file = 'craft_' + nid + '.json';
      const c = clone(D.crafts[id]); c.name += ' copy'; c.recipes = file; D.crafts[nid] = c;
      await IE.save(file, { craft: nid, recipes: clone((D.recipes[D.crafts[id].recipes] || {}).recipes || []) }); await IE.save('crafts.json');
    },
    async remove(id) { delete D.crafts[id]; await IE.save('crafts.json'); },
  });
  const parseNums = (t) => String(t).split(/[ ,;]+/).map(Number).filter(n => isFinite(n) && String(n) !== '');
  A.registerScreen('craftedit', (params) => {
    const id = params.id; const draft = clone(D.crafts[id]); let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    const recs = () => (D.recipes[draft.recipes] || { recipes: [] }).recipes;
    async function save() { D.crafts[id] = clone(draft); const r = await IE.save('crafts.json'); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true); }
    const refill = () => scr.refill(true);
    const UIS = [{ v: 'boxes', l: 'Boxes + Make button (workbench)' }, { v: 'animated', l: 'Animation, then recipe (blender, sewing)' }, { v: 'timed', l: 'Temperature + time (oven, stove)' }];
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'choice', label: 'How it works', get: () => draft.ui, options: UIS, set: (v) => { draft.ui = v; if (v === 'timed') { draft.temps = draft.temps || [50, 100, 150, 200]; draft.times = draft.times || [10, 30, 60, 90]; draft.timeStep = draft.timeStep || 10; draft.gameMinutesPerSecond = draft.gameMinutesPerSecond || 10; } if (v === 'animated') draft.animSeconds = draft.animSeconds || 2.5; refill(); } },
        { kind: 'num', label: 'Input boxes', get: () => Number(draft.slots) || 3, set: (v) => { draft.slots = Math.max(1, Math.min(8, Math.round(v))); }, min: 1, max: 8, step: 1, dec: 0 },
        { kind: 'text', label: 'Button text', get: () => draft.verb || 'Make', set: (v) => { draft.verb = String(v); } }];
      if (draft.ui === 'animated') it.push({ kind: 'choice', label: 'Mini game', get: () => draft.minigame || 'none', options: [{ v: 'none', l: 'None (plain animation)' }, { v: 'sewing', l: 'Sewing game' }], set: (v) => { if (v === 'none') { delete draft.minigame; } else { draft.minigame = v; draft.minigameMode = draft.minigameMode || 'choose'; if (draft.passScore == null) draft.passScore = 50; } } });
      if (draft.ui === 'animated' && draft.minigame) it.push({ kind: 'choice', label: 'Sewing mode', get: () => draft.minigameMode || 'choose', options: [{ v: 'choose', l: 'Player chooses' }, { v: 'manual', l: 'Manual' }, { v: 'auto', l: 'Automatic' }], set: (v) => { draft.minigameMode = v; } }, { kind: 'num', label: 'Pass score (%)', get: () => draft.passScore == null ? 50 : draft.passScore, set: (v) => { draft.passScore = v; }, min: 0, max: 100, step: 5, dec: 0 });
      if (draft.ui === 'animated') it.push({ kind: 'num', label: 'Animation length (s)', get: () => Number(draft.animSeconds) || 2.5, set: (v) => { draft.animSeconds = v; }, min: 0.5, max: 30, step: 0.5, dec: 1 });
      if (draft.ui === 'timed') {
        it.push({ kind: 'choice', label: 'Turning off', get: () => draft.mode || 'manual', options: [{ v: 'manual', l: 'Manual (player turns it off)' }, { v: 'auto', l: 'Automatic (player sets the time)' }], set: (v) => { draft.mode = v; } },
          { kind: 'text', label: 'Temperatures (comma list)', get: () => (draft.temps || []).join(', '), set: (v) => { const n = parseNums(v); if (n.length) draft.temps = n; } },
          { kind: 'text', label: 'Auto times, minutes (comma list)', get: () => (draft.times || []).join(', '), set: (v) => { const n = parseNums(v); if (n.length) draft.times = n; } },
          { kind: 'num', label: 'Time rounded down to (min)', get: () => Number(draft.timeStep) || 10, set: (v) => { draft.timeStep = Math.max(1, Math.round(v)); }, min: 1, max: 60, step: 1, dec: 0 },
          { kind: 'num', label: 'Game minutes per second', get: () => Number(draft.gameMinutesPerSecond) || 10, set: (v) => { draft.gameMinutesPerSecond = v; }, min: 1, max: 600, step: 1, dec: 0 },
          { kind: 'toggle', label: 'Quality mini-game (left/right taps)', get: () => !!draft.quality, set: (v) => { draft.quality = v; } });
      }
      it.push({ kind: 'header', label: 'Recipes in ' + draft.recipes + ' (' + recs().length + ')' });
      recs().forEach((r, i) => it.push({ kind: 'action', label: '📖 ' + (r.name || r.id) + '  →  ' + ((r.output && r.output.count) || 1) + '× ' + IE.info((r.output || {}).id).name, onSelect: async () => { await save(); A.go('recipeedit', { kind: 'craft', owner: id, index: i }); } }));
      it.push({ kind: 'action', label: '➕ New recipe', onSelect: async () => {
        await save();
        const rf = D.recipes[draft.recipes] || (D.recipes[draft.recipes] = IE.raw(draft.recipes) || { craft: id, recipes: [] });
        rf.recipes.push({ id: IE.uniqueId(rf.recipes.map(x => x.id), 'recipe'), name: 'New recipe', description: '', ingredients: { [firstItem()]: 1 }, output: { id: firstItem(), count: 1 } });
        await IE.save(draft.recipes, rf); A.go('recipeedit', { kind: 'craft', owner: id, index: rf.recipes.length - 1 });
      } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save machine', onSelect: save },
        { kind: 'action', label: '🧱 Make a machine tile', onSelect: () => makeTile('workbench', 'craft_' + id, draft.name, { interact: 'craft', craft: id }) },
        { kind: 'action', label: '⬇ Export crafts.json', onSelect: () => IE.exportFile('crafts.json') },
        { kind: 'action', label: '⬇ Export ' + draft.recipes, onSelect: () => IE.exportFile(draft.recipes) });
      return it;
    }
    scr = A.editorScreen('Craft machine editor', { items, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  // one recipe: a machine recipe (craft_*.json) or a quest (quests.json); ingredients + output (+ the machine's extras)
  A.registerScreen('recipeedit', (params) => {
    const isQuest = params.kind === 'quest';
    const craft = isQuest ? null : D.crafts[params.owner];
    const holder = () => (isQuest ? D.quests[params.owner].recipes : (D.recipes[craft.recipes] || { recipes: [] }).recipes);
    const draft = clone(holder()[params.index]); let saved = JSON.stringify(draft), scr;
    draft.ingredients = draft.ingredients || {}; draft.output = draft.output || { id: firstItem(), count: 1 };
    const ex = () => (draft.extras = draft.extras || {});
    const dirty = () => JSON.stringify(draft) !== saved;
    const file = isQuest ? 'quests.json' : craft.recipes;
    async function save() {
      for (const k of Object.keys(draft.extras || {})) if (draft.extras[k] === undefined) delete draft.extras[k];
      if (draft.extras && !Object.keys(draft.extras).length) delete draft.extras;
      holder()[params.index] = clone(draft);
      const r = await IE.save(file); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true);
    }
    const refill = () => scr.refill(true);
    const timed = craft && craft.ui === 'timed';
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') },
        { kind: 'text', label: 'Name', get: () => draft.name || '', set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'header', label: isQuest ? 'The quest giver wants' : 'Ingredients (all must match exactly)' }];
      it.push(...ingredientRows(draft.ingredients, refill));
      it.push({ kind: 'header', label: isQuest ? 'And gives you' : 'Makes' },
        { kind: 'choice', label: 'Output', get: () => draft.output.id, options: itemOptions, set: (v) => { draft.output.id = v; } },
        { kind: 'num', label: '   amount', get: () => Number(draft.output.count) || 1, set: (v) => { draft.output.count = Math.max(1, Math.round(v)); }, min: 1, max: 999, step: 1, dec: 0 });
      if (timed) {
        const t = ex().time;
        it.push({ kind: 'header', label: 'Machine settings it needs' },
          { kind: 'num', label: 'Temperature (0 = any)', get: () => Number(ex().temp) || 0, set: (v) => { if (v > 0) ex().temp = Math.round(v); else delete ex().temp; }, min: 0, max: 1000, step: 10, dec: 0 },
          { kind: 'num', label: 'Time from (game minutes)', get: () => (t && typeof t === 'object' ? t.min : Number(ex().time)) || 0, set: (v) => { const cur = ex().time; const mx = cur && typeof cur === 'object' ? cur.max : (Number(cur) || v); ex().time = { min: Math.round(v), max: Math.max(Math.round(v), mx) }; }, min: 0, max: 600, step: 10, dec: 0 },
          { kind: 'num', label: 'Time to (game minutes)', get: () => (t && typeof t === 'object' ? t.max : Number(ex().time)) || 0, set: (v) => { const cur = ex().time; const mn = cur && typeof cur === 'object' ? cur.min : (Number(cur) || 0); ex().time = { min: Math.min(mn, Math.round(v)), max: Math.round(v) }; }, min: 0, max: 600, step: 10, dec: 0 },
          { kind: 'action', label: '   ✖ any time', onSelect: () => { delete ex().time; refill(); } });
      }
      if (craft && craft.quality) it.push({ kind: 'choice', label: 'Quality needed', get: () => ex().quality || '', options: [{ v: '', l: 'any' }, { v: 'low', l: 'low' }, { v: 'mid', l: 'mid' }, { v: 'high', l: 'high' }], set: (v) => { if (v) ex().quality = v; else delete ex().quality; } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '🗑 Delete this ' + (isQuest ? 'quest' : 'recipe'), danger: true, onSelect: () => A.confirmModal('Delete it?', async () => { holder().splice(params.index, 1); await IE.save(file); A.toast('Deleted'); A.back(); }) });
      return it;
    }
    scr = A.editorScreen(isQuest ? 'Quest editor' : 'Recipe editor', { items, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  // ================================================================== SPELLS
  const SHAPES = ['sphere', 'box', 'cylinder', 'cone', 'torus', 'ring', 'plane'].map(v => ({ v, l: v }));
  const ANCHORS = ['ground', 'under', 'over', 'center', 'target'].map(v => ({ v, l: v }));
  A.registerTab('spells', {
    label: 'Spells',
    cards() {
      const cards = spellCfg().spells.map(s => ({ kind: 'card', id: s.id, label: s.name || s.id, sub: s.weapon + ' • ' + s.element + ' • ' + s.pattern, icon: s.weapon === 'flute' ? '🎶' : '🪄', data: s }));
      cards.push({ kind: 'card', id: 'new', label: '+ New spell', sub: 'wand or flute pattern + visual effects', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) { if (card.isNew) A.clearPreview(); else A.previewPrims(CharRig.spellPrims(card.data), card.label); info.textContent = card.isNew ? 'Create a spell' : (card.data.description || card.label) + '  [' + SpellEngine.glyphs(card.data.pattern) + ']'; },
    choose(card, scr) { if (card.isNew) return create(scr); A.go('spelledit', { id: card.id }); },
    edit(card) { if (!card.isNew) A.go('spelledit', { id: card.id }); },
    copy(card, scr) { if (card.isNew) return; const c = clone(card.data); c.id = IE.uniqueId(spellCfg().spells.map(s => s.id), c.id + '_copy'); c.name += ' copy'; c.pattern = ''; spellCfg().spells.push(c); persistSpells().then(() => { A.toast('Copied — give it its own pattern'); scr.refresh(); }); },
    del(card, scr) { if (card.isNew) return; A.confirmModal('Delete spell "' + card.label + '"?', async () => { const l = spellCfg().spells; l.splice(l.findIndex(s => s.id === card.id), 1); await persistSpells(); A.toast('Deleted'); scr.refresh(); }); },
  });
  async function persistSpells() { SpellEngine.set(spellCfg()); return IE.save('spells.json', spellCfg()); }
  function create(scr) {
    A.prompt('New spell name', 'My Spell', async (n) => {
      if (!n) return;
      const id = IE.uniqueId(spellCfg().spells.map(s => s.id), n);
      spellCfg().spells.push({ id, name: n, weapon: 'wand', pattern: '', description: '', x: 3, y: 2, z: 3, damage: 20, range: 20, mp: 15, element: 'fire', knockback: 4, hitsCaster: false,
        cast: { scope: 'character', multi: 'simultaneous', delay: 0, hitDelay: 0.4 }, sound: { tone: [440, 200], noise: 0.2 },
        effects: [{ model: { prims: [{ id: 'shape1', type: 'ring', pos: [0, 0, 0], size: [1, 1, 1], color: '#f97316', glow: true }], motion: [] }, size: [3, 3, 1], opacity: 0.8, anchor: 'ground', offset: [0, 0.06, 0], delay: 0, duration: 1, anim: { opacity: [0.9, 0], scale: [0.3, 1], easing: 'out' } }] });
      await persistSpells(); scr.refresh(); A.go('spelledit', { id });
    });
  }
  // an effect's look is an ordinary part model: same shapes, same part editor, same motion list as tiles / weapons / animals
  const SHAPE2PRIM = { sphere: 'sphere', box: 'box', cylinder: 'cylinder', cone: 'cone', torus: 'torus', ring: 'ring', plane: 'disc' };
  function ensureFxModel(e) {
    if (e.model && Array.isArray(e.model.prims)) return e.model;
    e.model = { prims: [{ id: 'shape1', type: SHAPE2PRIM[e.shape] || (e.type === 'decal' ? 'ring' : 'sphere'), pos: [0, 0, 0], rot: [0, 0, 0], size: [1, 1, 1], color: e.color || '#ffffff', glow: true }], motion: [] };
    delete e.shape; delete e.color; delete e.type;
    return e.model;
  }
  function editFxModel(e) {
    const m = ensureFxModel(e);
    A.openModel({ id: 'effect', name: 'Spell effect', prims: clone(m.prims), motion: clone(m.motion || []) }, 'Spell effect model  (1 unit = the effect size)', null,
      async (part) => { e.model = { prims: part.prims, motion: part.motion || [] }; return 'draft'; });
  }

  // ---- looping animated preview of a spell (or of a single effect): uses the real SpellEngine so opacity, glow and motion look like in the game
  function spellLoop(getSpell) {
    let t = 0, running = false;
    const total = () => { const sp = getSpell(); return Math.max(0.6, ...(sp.effects || []).map(e => (Number(e.delay) || 0) + (Number(e.duration) || 1))) + 0.6; };
    function castOnce() {
      const vp = A.ensureViewport && A.ensureViewport(); if (!vp || !window.SpellEngine) return;
      SpellEngine.clear(); if (window.ParticleEngine) { ParticleEngine.clear(); ParticleEngine.setScene(vp.scene); }
      const sp = getSpell();
      SpellEngine.cast(sp, { scene: vp.scene, centre: new THREE.Vector3(0, 0, 0), targets: [{ pos: new THREE.Vector3(0, 0, 0), ref: {} }], onHit() { }, floorY: 0 });
    }
    return {
      start() {
        const vp = A.ensureViewport && A.ensureViewport(); if (!vp) return;
        A.clearPreview(); running = true; t = 0; castOnce();
        A.S.fxTick = (dt) => { SpellEngine.update(dt); if (window.ParticleEngine) { ParticleEngine.update(dt); ParticleEngine.beforeRender(vp.camera); } t += dt; if (t > total()) { t = 0; castOnce(); } };
      },
      restart() { if (running) { t = 0; castOnce(); } },
      stop() { running = false; A.S.fxTick = null; if (window.SpellEngine) SpellEngine.clear(); if (window.ParticleEngine) ParticleEngine.clear(); },
    };
  }
  A.spellLoop = spellLoop;

  A.registerScreen('spelledit', (params) => {
    const src = spellCfg().spells.find(s => s.id === params.id);
    const draft = clone(src); let saved = JSON.stringify(draft), scr, fx = 0;
    draft.effects = draft.effects || []; draft.cast = draft.cast || {}; draft.sound = draft.sound || {};
    const dirty = () => JSON.stringify(draft) !== saved;
    async function save() {
      const l = spellCfg().spells; const i = l.findIndex(s => s.id === draft.id); if (i >= 0) l[i] = clone(draft);
      const r = await persistSpells(); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true);
    }
    const refill = () => scr.refill(true);
    const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set, step: 1, dec: 0 }, o || {});
    const arr3 = (e, key, def) => { if (!Array.isArray(e[key])) e[key] = def.slice(); return e[key]; };
    function effectRows() {
      const rows = [];
      if (!draft.effects.length) return rows;
      fx = Math.max(0, Math.min(fx, draft.effects.length - 1));
      const e = draft.effects[fx]; const an = () => (e.anim = e.anim || {});
      const pair = (k, def) => { const v = an()[k]; return Array.isArray(v) ? v : (v === undefined ? def : [v, v]); };
      const sc = (i) => { const v = an().scale; return Array.isArray(v) ? (typeof v[i] === 'number' ? v[i] : 1) : (typeof v === 'number' ? v : 1); };
      rows.push({ kind: 'choice', label: 'Effect', get: () => fx, options: draft.effects.map((_, i) => ({ v: i, l: (i + 1) + ' of ' + draft.effects.length + ' — ' + draft.effects[i].type + ' ' + (draft.effects[i].shape || '') })), set: (v) => { fx = v; refill(); } },
        { kind: 'info', label: '   Model', get: () => e.model ? (e.model.prims.length + ' shape(s)' + ((e.model.motion || []).length ? ', ' + e.model.motion.length + ' motion(s)' : '')) : 'basic ' + (e.shape || 'sphere') + ' (old style)' },
        { kind: 'action', label: '   🎨 Edit model (shapes, parts, motion…)', onSelect: () => editFxModel(e) },
        { kind: 'action', label: '   🧩 Replace with a part from a library…', onSelect: () => A.pickOption('Load a part from…', CharRig.listPartSources().map(x => ({ v: x.src, l: x.label })), null, (src) => { const opts = CharRig.listPartChoices(src); if (!opts.length) return A.toast('Nothing in that library'); A.pickOption('Choose a model', opts.map(o => Object.assign({ key: src + ':' + o.v }, o)), null, (id) => { e.model = { prims: [{ id: 'part1', type: 'part', ref: { src, id }, pos: [0, 0, 0], size: [1, 1, 1] }], motion: [] }; refill(); }); }) },
        { kind: 'choice', label: '   ✨ Particle system', get: () => (e.particles && e.particles.id) || '', options: () => [{ v: '', l: '(none)' }].concat((window.ParticleEngine ? ParticleEngine.list() : []).map(p => ({ v: p.id, l: p.name || p.id }))), set: (v) => { if (v) e.particles = Object.assign({ id: v }, e.particles || {}, { id: v }); else delete e.particles; refill(); } },
        num('   scale X', () => arr3(e, 'size', [1, 1, 1])[0], (v) => { arr3(e, 'size', [1, 1, 1])[0] = v; }, { step: 0.1, dec: 1, min: 0.05, max: 30 }),
        num('   scale Y', () => arr3(e, 'size', [1, 1, 1])[1], (v) => { arr3(e, 'size', [1, 1, 1])[1] = v; }, { step: 0.1, dec: 1, min: 0.05, max: 30 }),
        num('   scale Z', () => arr3(e, 'size', [1, 1, 1])[2], (v) => { arr3(e, 'size', [1, 1, 1])[2] = v; }, { step: 0.1, dec: 1, min: 0.05, max: 30 }),
        num('   opacity', () => (e.opacity === undefined ? 1 : e.opacity), (v) => { e.opacity = v; }, { step: 0.05, dec: 2, min: 0, max: 1 }),
        { kind: 'choice', label: '   placed', get: () => e.anchor || 'ground', options: ANCHORS, set: (v) => { e.anchor = v; } },
        num('   offset X', () => arr3(e, 'offset', [0, 0, 0])[0], (v) => { arr3(e, 'offset', [0, 0, 0])[0] = v; }, { step: 0.1, dec: 1, min: -20, max: 20 }),
        num('   offset height', () => arr3(e, 'offset', [0, 0, 0])[1], (v) => { arr3(e, 'offset', [0, 0, 0])[1] = v; }, { step: 0.1, dec: 1, min: -20, max: 20 }),
        num('   offset Z', () => arr3(e, 'offset', [0, 0, 0])[2], (v) => { arr3(e, 'offset', [0, 0, 0])[2] = v; }, { step: 0.1, dec: 1, min: -20, max: 20 }),
        num('   starts after (s)', () => Number(e.delay) || 0, (v) => { e.delay = v; }, { step: 0.05, dec: 2, min: 0, max: 20 }),
        num('   lasts (s)', () => Number(e.duration) || 1, (v) => { e.duration = v; }, { step: 0.05, dec: 2, min: 0.05, max: 20 }),
        num('   copies', () => Number(e.count) || 1, (v) => { e.count = Math.max(1, Math.round(v)); }, { min: 1, max: 60 }),
        num('   spread', () => Number(e.spread) || 0, (v) => { e.spread = v; }, { step: 0.1, dec: 1, min: 0, max: 20 }),
        { kind: 'toggle', label: '   glowing (additive)', get: () => e.blend === 'add', set: (v) => { if (v) e.blend = 'add'; else delete e.blend; } },
        { kind: 'header', label: '   Animation' },
        num('   opacity start', () => pair('opacity', [1, 1])[0], (v) => { const p = pair('opacity', [1, 1]).slice(); p[0] = v; an().opacity = p; }, { step: 0.05, dec: 2, min: 0, max: 1 }),
        num('   opacity end', () => pair('opacity', [1, 1])[1], (v) => { const p = pair('opacity', [1, 1]).slice(); p[1] = v; an().opacity = p; }, { step: 0.05, dec: 2, min: 0, max: 1 }),
        num('   scale start (×)', () => sc(0), (v) => { const a = an().scale; const end = Array.isArray(a) ? a[1] : (typeof a === 'number' ? a : 1); an().scale = [v, end]; }, { step: 0.05, dec: 2, min: 0.01, max: 30 }),
        num('   scale end (×)', () => { const a = an().scale; return Array.isArray(a) ? (typeof a[1] === 'number' ? a[1] : 1) : (typeof a === 'number' ? a : 1); }, (v) => { an().scale = [sc(0), v]; }, { step: 0.05, dec: 2, min: 0.01, max: 30 }),
        { kind: 'toggle', label: '   change colour over time', get: () => Array.isArray(an().tint), set: (v) => { if (v) an().tint = [e.color || '#ffffff', e.color || '#ffffff']; else delete an().tint; refill(); } });
      if (Array.isArray(an().tint)) rows.push({ kind: 'color', label: '   colour at start', get: () => an().tint[0], set: (v) => { an().tint[0] = v; } }, { kind: 'color', label: '   colour at end', get: () => an().tint[1], set: (v) => { an().tint[1] = v; } });
      const mv = () => (Array.isArray(an().move) ? an().move : (an().move = [0, 0, 0]));
      rows.push(num('   move X', () => mv()[0], (v) => { mv()[0] = v; }, { step: 0.1, dec: 1, min: -30, max: 30 }), num('   move up / down', () => mv()[1], (v) => { mv()[1] = v; }, { step: 0.1, dec: 1, min: -30, max: 30 }), num('   move Z', () => mv()[2], (v) => { mv()[2] = v; }, { step: 0.1, dec: 1, min: -30, max: 30 }));
      const sp = () => (Array.isArray(an().spin) ? an().spin : (an().spin = [0, 0, 0]));
      rows.push(num('   spin around up (°/s)', () => sp()[1], (v) => { sp()[1] = v; }, { step: 10, dec: 0, min: -1440, max: 1440 }),
        { kind: 'choice', label: '   easing', get: () => an().easing || 'linear', options: ['linear', 'in', 'out'].map(v => ({ v, l: v })), set: (v) => { an().easing = v; } },
        { kind: 'action', label: '   🎞 Animation frames (timeline)…  ' + (Array.isArray(e.frames) && e.frames.length ? e.frames.length + ' frames' : 'none — uses the simple start/end animation above'), onSelect: () => A.go('spellframes', { effect: e, name: draft.name + ' — effect ' + (fx + 1) }) },
        { kind: 'action', label: '   ✖ remove this effect', onSelect: () => { draft.effects.splice(fx, 1); refill(); } });
      return rows;
    }
    function items() {
      const c = draft.cast, snd = draft.sound; snd.tone = Array.isArray(snd.tone) ? snd.tone : [440, 200];
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'choice', label: 'Cast with', get: () => draft.weapon, options: [{ v: 'wand', l: '🪄 Magic wand' }, { v: 'flute', l: '🎶 Flute' }], set: (v) => { draft.weapon = v; } },
        { kind: 'text', label: 'Pattern (wand: 1-9 A-C, flute: notes)', get: () => String(draft.pattern || ''), set: (v) => { draft.pattern = String(v).trim(); } },
        { kind: 'info', label: 'Pattern reads as', get: () => SpellEngine.glyphs(draft.pattern) || '—' },
        { kind: 'choice', label: 'Element', get: () => draft.element || 'fire', options: ['fire', 'water', 'wind', 'earth', 'none'].map(v => ({ v, l: v })), set: (v) => { draft.element = v; } },
        { kind: 'header', label: 'Area (tiles, centred on the target)' },
        num('Width X', () => draft.x || 1, (v) => { draft.x = Math.max(1, Math.round(v)); }, { min: 1, max: 30 }),
        num('Height Y', () => draft.y || 1, (v) => { draft.y = Math.max(1, Math.round(v)); }, { min: 1, max: 30 }),
        num('Depth Z', () => draft.z || 1, (v) => { draft.z = Math.max(1, Math.round(v)); }, { min: 1, max: 30 }),
        { kind: 'header', label: 'Effect on players' },
        num('Damage (negative heals)', () => draft.damage || 0, (v) => { draft.damage = Math.round(v); }, { min: -200, max: 500 }),
        num('Extra elemental damage', () => draft.elementalDamage || 0, (v) => { draft.elementalDamage = Math.round(v); }, { min: 0, max: 200 }),
        num('Range', () => draft.range || 0, (v) => { draft.range = Math.round(v); }, { min: 1, max: 100 }),
        num('Time allowed (s) — perfect / good / poor', () => Number(draft.maxTime) || 0, (v) => { draft.maxTime = v; }, { step: 0.5, dec: 1, min: 0, max: 60 }),
        num('Magic cost (MP)', () => draft.mp || 0, (v) => { draft.mp = Math.round(v); }, { min: 0, max: 100 }),
        num('Knockback', () => draft.knockback || 0, (v) => { draft.knockback = v; }, { min: -30, max: 60 }),
        { kind: 'toggle', label: 'Also hits the caster', get: () => !!draft.hitsCaster, set: (v) => { draft.hitsCaster = v; } },
        { kind: 'header', label: 'Story and battle (target area, statuses, code)' },
        { kind: 'choice', label: 'Area pattern', get: () => draft.area || '', options: [{ v: '', l: 'the width / depth box above' }].concat(Object.keys(window.Patterns ? Patterns.PATTERNS : {}).map(v => ({ v, l: v }))), set: (v) => { if (v) draft.area = v; else delete draft.area; } },
        { kind: 'text', label: 'Area by level (e.g. single,line3,square1)', get: () => (draft.levels || []).join(','), set: (v) => { const l = String(v).split(',').map(x => x.trim()).filter(x => window.Patterns && Patterns.PATTERNS[x]); if (l.length) draft.levels = l; else delete draft.levels; } },
        { kind: 'choice', label: 'Targets', get: () => draft.target || '', options: [{ v: '', l: 'everyone in the area' }, { v: 'single', l: 'the nearest one only' }, { v: 'ally', l: 'a friend (battles)' }], set: (v) => { draft.target = v; } },
        { kind: 'text', label: 'Gives statuses (e.g. poison,sleep)', get: () => draft.statuses || '', set: (v) => { draft.statuses = String(v).trim(); } },
        { kind: 'text', label: 'Removes statuses (or all)', get: () => draft.remstatus || '', set: (v) => { draft.remstatus = String(v).trim(); } },
        num('Status turns (0 = the status\'s own)', () => draft.turns || 0, (v) => { draft.turns = Math.round(v); }, { min: 0, max: 99 }),
        { kind: 'text', label: 'Code on each target (lines split by ;)', get: () => draft.code || '', set: (v) => { draft.code = String(v); } },
        { kind: 'header', label: 'Casting' },
        { kind: 'choice', label: 'Plays', get: () => c.scope || 'character', options: [{ v: 'area', l: 'once at the target point' }, { v: 'group', l: 'once over all targets' }, { v: 'character', l: 'for each target' }], set: (v) => { c.scope = v; } },
        { kind: 'choice', label: 'Several targets', get: () => c.multi || 'simultaneous', options: [{ v: 'simultaneous', l: 'all at the same time' }, { v: 'sequential', l: 'one after another' }, { v: 'once', l: 'once' }], set: (v) => { c.multi = v; } },
        num('Hit lands after (s)', () => Number(c.hitDelay) || 0, (v) => { c.hitDelay = v; }, { step: 0.05, dec: 2, min: 0, max: 10 }),
        num('Sound pitch start (Hz)', () => snd.tone[0], (v) => { snd.tone[0] = Math.round(v); }, { step: 10, min: 40, max: 4000 }),
        num('Sound pitch end (Hz)', () => snd.tone[1], (v) => { snd.tone[1] = Math.round(v); }, { step: 10, min: 40, max: 4000 }),
        num('Noise', () => Number(snd.noise) || 0, (v) => { snd.noise = v; }, { step: 0.05, dec: 2, min: 0, max: 1 }),
        { kind: 'header', label: 'Visual effects (' + draft.effects.length + ')' }];
      it.push(...effectRows());
      it.push({ kind: 'action', label: '➕ Add an effect', onSelect: () => { draft.effects.push({ model: { prims: [{ id: 'shape1', type: 'sphere', pos: [0, 0, 0], size: [1, 1, 1], color: '#a855f7', glow: true }], motion: [] }, size: [1, 1, 1], opacity: 0.8, anchor: 'over', offset: [0, 2, 0], delay: 0, duration: 0.8, anim: { opacity: [0.9, 0], scale: [0.5, 1.4], easing: 'out' } }); fx = draft.effects.length - 1; refill(); } },
        { kind: 'header', label: 'Actions' }, { kind: 'action', label: '▶ Play the cast (preview)', onSelect: () => playCast() }, { kind: 'action', label: '💾 Save spell', onSelect: save }, { kind: 'action', label: '⬇ Export spells.json', onSelect: () => IE.exportFile('spells.json') });
      return it;
    }
    const loop = spellLoop(() => draft);
    const showDraft = () => { CharRig.spellDraft = draft; loop.start(); };
    function playCast() { loop.restart(); }
    scr = A.editorScreen('Spell editor', { items, dirty, save, enter: showDraft, exit: () => { loop.stop(); CharRig.spellDraft = null; } });
    return scr;
  });


  // ================================================================== spell effect key frames (timeline like the emote editor)
  A.registerScreen('spellframes', (params) => {
    const e = params.effect; let idx = 0, scr;
    const fr = () => { if (!Array.isArray(e.frames)) e.frames = []; return e.frames; };
    const sorted = () => { const f = fr(); const cur = f[idx]; f.sort((a, b) => (a.t || 0) - (b.t || 0)); idx = Math.max(0, cur ? f.indexOf(cur) : 0); };
    const cur = () => fr()[idx] || null;
    const refill = () => scr.refill(true);
    const v3 = (f, k, d) => (Array.isArray(f[k]) ? f[k] : (f[k] = d.slice()));
    const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set, step: 0.1, dec: 2 }, o || {});
    function addFrame(copy) {
      const f = fr(), c = cur();
      if (!f.length) { f.push({ t: 0, pos: [0, 0, 0], scale: [1, 1, 1], rot: [0, 0, 0], opacity: typeof e.opacity === 'number' ? e.opacity : 1 }, { t: 1, pos: [0, 0, 0], scale: [1, 1, 1], rot: [0, 0, 0], opacity: 0 }); idx = 0; return; }
      const nxt = f[idx + 1], t = c ? (nxt ? (c.t + nxt.t) / 2 : Math.min(1, c.t + 0.25)) : 0.5;
      const n = c && copy ? clone(c) : { t, pos: [0, 0, 0], scale: [1, 1, 1], rot: [0, 0, 0] }; n.t = +t.toFixed(3);
      f.push(n); sorted(); idx = f.indexOf(n);
    }
    function fromSimple() {   // turn the simple start/end animation into two key frames to start from
      const a = e.anim || {}, mv = Array.isArray(a.move) ? a.move : [0, 0, 0], sc = Array.isArray(a.scale) ? a.scale : [1, 1], op = Array.isArray(a.opacity) ? a.opacity : [e.opacity === undefined ? 1 : e.opacity, e.opacity === undefined ? 1 : e.opacity];
      const k = (x) => (Array.isArray(x) ? x : [x, x, x]);
      e.frames = [{ t: 0, pos: [0, 0, 0], scale: k(sc[0]), rot: [0, 0, 0], opacity: op[0], tint: a.tint ? a.tint[0] : undefined }, { t: 1, pos: mv.slice(), scale: k(sc[1] !== undefined ? sc[1] : sc[0]), rot: [0, 0, 0], opacity: op[1], tint: a.tint ? a.tint[1] : undefined }];
      idx = 0;
    }
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const strip = () => fr().map((f, i) => (i === idx ? '[' + Math.round((f.t || 0) * 100) + '%]' : Math.round((f.t || 0) * 100) + '%')).join('  ›  ') || '(no frames)';
    function items() {
      const f = cur();
      const it = [{ kind: 'header', label: '🎞 ' + params.name + '  —  ' + fr().length + ' frames' }, { kind: 'info', label: 'Timeline', get: strip }];
      if (!fr().length) it.push({ kind: 'action', label: '➕ Start a timeline (first + last frame)', onSelect: () => { addFrame(false); refill(); } }, { kind: 'action', label: '↳ Start from the simple start/end animation', onSelect: () => { fromSimple(); refill(); } });
      else {
        it.push({ kind: 'choice', label: 'Frame  (L1 / R1)', get: () => idx, options: fr().map((x, i) => ({ v: i, l: 'frame ' + (i + 1) + '  @ ' + Math.round((x.t || 0) * 100) + '%' })), set: (v) => { idx = v; refill(); } },
          num('Time (% of the effect)', () => Math.round((f.t || 0) * 100), (v) => { f.t = Math.max(0, Math.min(100, v)) / 100; }, { step: 5, dec: 0, min: 0, max: 100 }),
          { kind: 'header', label: 'Object at this frame (relative to its anchor)' },
          num('Move X', () => v3(f, 'pos', [0, 0, 0])[0], (v) => { v3(f, 'pos', [0, 0, 0])[0] = v; }, { min: -30, max: 30 }),
          num('Move up / down', () => v3(f, 'pos', [0, 0, 0])[1], (v) => { v3(f, 'pos', [0, 0, 0])[1] = v; }, { min: -30, max: 30 }),
          num('Move Z', () => v3(f, 'pos', [0, 0, 0])[2], (v) => { v3(f, 'pos', [0, 0, 0])[2] = v; }, { min: -30, max: 30 }),
          num('Size ×', () => v3(f, 'scale', [1, 1, 1])[0], (v) => { f.scale = [v, v, v]; }, { step: 0.05, min: 0.01, max: 30 }),
          num('Size X ×', () => v3(f, 'scale', [1, 1, 1])[0], (v) => { v3(f, 'scale', [1, 1, 1])[0] = v; }, { step: 0.05, min: 0.01, max: 30 }),
          num('Size Y ×', () => v3(f, 'scale', [1, 1, 1])[1], (v) => { v3(f, 'scale', [1, 1, 1])[1] = v; }, { step: 0.05, min: 0.01, max: 30 }),
          num('Size Z ×', () => v3(f, 'scale', [1, 1, 1])[2], (v) => { v3(f, 'scale', [1, 1, 1])[2] = v; }, { step: 0.05, min: 0.01, max: 30 }),
          num('Rotate X (°)', () => v3(f, 'rot', [0, 0, 0])[0], (v) => { v3(f, 'rot', [0, 0, 0])[0] = v; }, { step: 15, dec: 0, min: -3600, max: 3600 }),
          num('Rotate Y (°)', () => v3(f, 'rot', [0, 0, 0])[1], (v) => { v3(f, 'rot', [0, 0, 0])[1] = v; }, { step: 15, dec: 0, min: -3600, max: 3600 }),
          num('Rotate Z (°)', () => v3(f, 'rot', [0, 0, 0])[2], (v) => { v3(f, 'rot', [0, 0, 0])[2] = v; }, { step: 15, dec: 0, min: -3600, max: 3600 }),
          num('Opacity (1 solid, 0 invisible)', () => (typeof f.opacity === 'number' ? f.opacity : 1), (v) => { f.opacity = Math.max(0, Math.min(1, v)); }, { step: 0.05, min: 0, max: 1 }),
          { kind: 'toggle', label: 'Colour at this frame', get: () => !!f.tint, set: (v) => { if (v) f.tint = f.tint || '#ffffff'; else delete f.tint; refill(); } });
        if (f.tint) it.push({ kind: 'color', label: '   colour', get: () => f.tint, set: (v) => { f.tint = v; } });
        it.push({ kind: 'header', label: 'Frames' },
          { kind: 'action', label: '➕ New frame after this one (between the next)', onSelect: () => { addFrame(true); refill(); } },
          { kind: 'action', label: '⧉ Duplicate this frame', onSelect: () => { const n = clone(f); n.t = Math.min(1, +(f.t + 0.05).toFixed(3)); fr().push(n); sorted(); idx = fr().indexOf(n); refill(); } },
          { kind: 'action', label: '🗑 Delete this frame', onSelect: () => { fr().splice(idx, 1); idx = Math.max(0, idx - 1); if (!fr().length) delete e.frames; refill(); } },
          { kind: 'action', label: '✖ Remove the timeline (use the simple animation)', onSelect: () => { delete e.frames; idx = 0; refill(); } });
      }
      it.push({ kind: 'header', label: 'Preview' }, { kind: 'action', label: '▶ Play again', onSelect: () => loop.restart() });
      return it;
    }
    const loop = spellLoop(() => ({ effects: [e], cast: { scope: 'area', hitDelay: 0.1 } }));
    scr = A.editorScreen('Spell animation frames', { items, dirty: () => false, save: () => { }, enter: () => loop.start(), exit: () => { sorted(); loop.stop(); } });
    const base = scr.onAction;
    scr.onAction = (a) => {
      if ((a === 'l1' || a === 'r1') && fr().length) { sorted(); idx = (idx + (a === 'r1' ? 1 : -1) + fr().length) % fr().length; refill(); return true; }
      return base ? base(a) : false;
    };
    return scr;
  });

  // ================================================================== ANIMALS (data/characters.json → "animals")
  const AE = window.AnimalEngine;
  if (AE) {
    const MATS = ['leather', 'meat', 'egg', 'fiber', 'wood', 'stone', 'scrap', 'coin', 'apple'].map(v => ({ v, l: v }));
    const creatureOpts = () => [{ v: '', l: '(its own built-in design)' }].concat(AE.modelChoices().filter(c => !AE.get(c.ref)).map(c => ({ v: c.ref, l: c.label, cfg: AE.resolve(c.ref).cfg, key: 'an' + c.ref })));
    const insect = (d) => !!(window.Insects && Insects.isInsect(d));
    const bird = (d) => d.character?.skeleton === 'bird';
    const creatureTab = (tabId, label, mine, icon, newLabel, newSub, template) => A.registerTab(tabId, {
      label,
      cards() {
        const cards = AE.list().filter(mine).map(d => ({ kind: 'card', id: d.kind, label: d.name || d.kind, sub: 'hp ' + d.hp + ' • speed ' + d.speed + ' • ' + d.kind, icon, data: d }));
        cards.push({ kind: 'card', id: 'new', label: newLabel, sub: newSub, icon: '➕', isNew: true });
        return cards;
      },
      focus(card, scr, info) {
        if (card.isNew) { A.clearPreview(); info.textContent = 'Create a creature; use it with the path gun model option'; return; }
        const r = AE.resolve(card.id); if (r.cfg) A.setPreview(clone(r.cfg)); else A.clearPreview();
        info.textContent = card.label + ' — hp ' + card.data.hp + ', speed ' + card.data.speed + ', drops ' + (card.data.drops || []).join(', ');
      },
      choose(card, scr) { if (card.isNew) return create(scr, template); A.go('animaledit', { id: card.id }); },
      edit(card) { if (!card.isNew) A.go('animaledit', { id: card.id }); },
      copy(card, scr) { if (card.isNew) return; const c = clone(card.data); c.kind = IE.uniqueId(AE.list().map(x => x.kind), c.kind + '_copy'); c.name += ' copy'; if (c.character) c.character.name = c.name; AE.list().push(c); AE.save(AE.list()).then(() => { A.toast('Copied'); scr.refresh(); }); },
      del(card, scr) { if (card.isNew) return; A.confirmModal('Delete animal "' + card.label + '"? Levels that use it fall back to a plain box.', async () => { const l = AE.list().filter(x => x.kind !== card.id); await AE.save(l); A.toast('Deleted'); scr.refresh(); }); },
    });
    creatureTab('animals', 'Animals', (d) => !insect(d) && !bird(d), '🐄', '+ New animal', 'appears on the map, any creature or character as model', () => AE.BUILTIN()[0]);
    creatureTab('insects', 'Insects', insect, '🦋', '+ New insect', 'starts as a butterfly; pick parts in the Parts tab (skeleton: Insect)', () => AE.BUILTIN().find(d => d.kind === 'blue_butterfly') || AE.BUILTIN()[0]);
    creatureTab('birds', 'Birds', bird, '🐔', '+ New bird', 'starts as a hen; pick parts in the Parts tab (skeleton: Bird)', () => AE.BUILTIN().find(d => d.kind === 'chicken'));
    function create(scr, template) {
      A.prompt('New animal name', 'My Animal', async (n) => {
        if (!n) return;
        const kind = IE.uniqueId(AE.list().map(x => x.kind), n), base = template();
        base.kind = kind; base.name = n; base.character.name = n;
        AE.list().push(base); await AE.save(AE.list()); scr.refresh(); A.go('animaledit', { id: kind });
      });
    }
    const foodOpts = () => { const d = (window.InventoryEngine && InventoryEngine.data) || { items: [], foods: [] }; return [{ v: '', l: '(nothing)' }].concat([...(d.items || []).filter(i => i.id !== 'coin' && i.kind !== 'accessory'), ...(d.foods || [])].map(i => ({ v: i.id, l: (i.icon || '') + ' ' + i.name }))); };
    const tasteRows = (draft) => {
      if (!window.AnimalFood) return [];
      const t = () => AnimalFood.tastes(draft, draft.kind);
      const row = (key, n, label) => ({ kind: 'choice', label, options: foodOpts(), get: () => t()[key][n] || '', set: (v) => { const l = t()[key].slice(); if (v) l[n] = v; else l.splice(n, 1); draft.likes = key === 'likes' ? l.filter(Boolean) : t().likes; draft.dislikes = key === 'dislikes' ? l.filter(Boolean) : t().dislikes; } });
      return [{ kind: 'header', label: 'Food' }, row('likes', 0, 'Likes (1st)'), row('likes', 1, 'Likes (2nd)'), row('likes', 2, 'Likes (3rd)'), row('dislikes', 0, 'Dislikes (1st)'), row('dislikes', 1, 'Dislikes (2nd)'),
        { kind: 'choice', label: 'Near disliked food it', options: AnimalFood.ACTIONS, get: () => t().action, set: (v) => { draft.dislikeAction = v; } }];
    };
    A.registerScreen('animaledit', (params) => {
      const src = AE.get(params.id);
      const draft = clone(src); let saved = JSON.stringify(draft), scr;
      const dirty = () => JSON.stringify(draft) !== saved;
      async function save() { const l = AE.list(); const i = l.findIndex(x => x.kind === draft.kind); if (i >= 0) l[i] = clone(draft); const r = await AE.save(l); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true); }
      const preview = () => { const cfg = draft.characterName ? AE.resolve(draft.characterName).cfg : draft.character; if (cfg) A.setPreview(clone(cfg)); };
      const items = () => [
        { kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.kind + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'choice', label: 'Model', get: () => draft.characterName || '', options: creatureOpts(), set: (v) => { if (v) { draft.characterName = v; } else delete draft.characterName; preview(); } },
        { kind: 'info', label: 'Tip', get: () => 'Edit the built-in design in the Creatures tab, then pick it here.' },
        { kind: 'num', label: 'Health', get: () => draft.hp, set: (v) => { draft.hp = Math.max(1, Math.round(v)); }, step: 5, dec: 0, min: 1, max: 1000 },
        { kind: 'num', label: 'Walk speed', get: () => draft.speed, set: (v) => { draft.speed = v; }, step: 0.1, dec: 1, min: 0.2, max: 12 },
        { kind: 'num', label: 'Size (×)', get: () => draft.scale || 1, set: (v) => { draft.scale = v; }, step: 0.05, dec: 2, min: 0.2, max: 6 },
        { kind: 'choice', label: 'Drops (1st)', get: () => (draft.drops || [])[0] || 'meat', options: MATS, set: (v) => { draft.drops = draft.drops || []; draft.drops[0] = v; } },
        { kind: 'choice', label: 'Drops (2nd)', get: () => (draft.drops || [])[1] || '', options: [{ v: '', l: '(none)' }].concat(MATS), set: (v) => { draft.drops = draft.drops || []; if (v) draft.drops[1] = v; else draft.drops.length = Math.min(draft.drops.length, 1); } },
        ...tasteRows(draft),
        { kind: 'header', label: 'Actions' },
        { kind: 'action', label: '💾 Save animal', onSelect: save },
        { kind: 'action', label: '⬇ Export animals', onSelect: () => AE.exportFile() }];
      scr = A.editorScreen('Animal editor', { items, dirty, save, enter: preview });
      return scr;
    });
  }
})();
