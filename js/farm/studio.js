/* Character Studio > Farm plants: make and change crops - needs, growth stages, models, fruit and harvest. Data: data/farmplants.json. */
(() => {
  'use strict';
  const A = window.CharStudio && CharStudio.api, F = window.Farm, M = window.FarmModel, Art = window.FarmArt;
  if (!A || !A.editorScreen || !F) return;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const list = () => F.raws();
  const rawOf = (id) => list().find((p) => p.id === id);
  const uid = (base) => { const b = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'plant'; let id = b, i = 2; while (list().some((x) => x.id === id)) id = b + '_' + i++; return id; };
  const itemOpts = () => ((window.InventoryEngine && InventoryEngine.data && InventoryEngine.data.items) || []).filter((i) => i.id !== 'coin').map((i) => ({ v: i.id, l: (i.icon || '') + ' ' + i.name }));
  const commit = () => F.setRaw(list());
  const persist = async (say) => { commit(); const r = await F.saveFile(); if (say) A.toast(say + (r === 'saved' ? ' → data/farmplants.json' : ' (downloaded farmplants.json: put it in data/)'), 3600); };
  // a seed item for a new plant, so the shop and the seed bag can use it (kept with the item data)
  async function ensureItem(id, name, icon, value) {
    const IE = window.InventoryEngine; if (!IE || IE.info(id)) return;
    const raw = IE.raw('items.json'); if (!raw) return;
    (raw.items || (raw.items = [])).push({ id, name, description: 'Farm item.', icon, value, kind: 'material', shared: true });
    try { await IE.save('items.json'); } catch (e) { /* kept for this session */ }
  }
  const stage = (name, days, model, color) => ({ name, days, model: 'farm:' + model, color, scale: 1 });
  const blank = (name) => {
    const id = uid(name);
    return { id, name, icon: '🌱', seed: id + '_seeds', price: 5, seasons: ['spring', 'summer'], temp: { min: 8, max: 32 }, waterEvery: 1, light: 4, hardiness: 2,
      stages: [stage('Seed', 1, 'sprout', '#4ade80'), stage('Growing', 2, 'leafy', '#22c55e'), stage('Ripe', 1, 'bush', '#16a34a')], fruit: { model: 'farm:round', color: '#ef4444', count: 3 },
      harvest: { tool: 'hand', gives: [{ item: id, qty: 2 }], removes: true, regrowDays: 2, max: 0 } };
  };
  // the plant at one stage, turning slowly in the studio's 3D view
  function preview(raw, i) {
    if (!raw || !A.setPreviewGroup) return;
    try {
      const p = M.normalise(clone(raw)), last = p.stages.length - 1, at = i === undefined ? last : i;
      const g = new THREE.Group(), plant = Art.build({ stage: at, ripe: at === last }, p), soil = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 1), new THREE.MeshLambertMaterial({ color: 0x7c4a1e }));
      soil.position.y = -0.15; g.add(soil); g.add(plant);
      A.setPreviewGroup(g, (dt) => { g.rotation.y += dt * 0.6; });
    } catch (e) { console.warn('plant preview', e); }
  }

  A.registerTab('farmplants', {
    label: 'Farm plants',
    cards() {
      const cards = F.plants().map((p) => ({ kind: 'card', id: p.id, label: p.name, sub: p.stages.length + ' stages • ' + M.growDays(p) + ' days • ' + p.seasons.join(', '), icon: p.icon, data: p }));
      cards.push({ kind: 'card', id: 'new', label: '+ New plant', sub: 'needs, growth stages, models and harvest', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) { A.clearPreview(); if (card.isNew) { info.textContent = 'Name it, then set what it needs'; return; } info.textContent = card.label; preview(rawOf(card.id)); },
    choose(card, scr) {
      if (!card.isNew) return A.go('farmplantedit', { id: card.id });
      A.prompt('New plant name', 'Strawberry', async (n) => {
        if (!n) return;
        const p = blank(n); list().push(p);
        await ensureItem(p.id, n, '🍓', 5); await ensureItem(p.seed, n + ' Seeds', '🫘', 2);
        await persist(); scr.refresh(); A.go('farmplantedit', { id: p.id });
      });
    },
    edit(card) { if (!card.isNew) A.go('farmplantedit', { id: card.id }); },
    copy(card, scr) {
      if (card.isNew) return;
      const c = clone(rawOf(card.id)); c.id = uid(c.id + '_copy'); c.name += ' copy'; c.seed = c.id + '_seeds'; list().push(c);
      ensureItem(c.seed, c.name + ' Seeds', '🫘', 2).then(() => persist('Copied')).then(() => scr.refresh());
    },
    del(card, scr) { if (card.isNew) return; A.confirmModal('Delete the plant "' + card.label + '"? Those already sown stop growing.', async () => { F.setRaw(list().filter((p) => p.id !== card.id)); await persist('Deleted'); scr.refresh(); }); }
  });

  A.registerScreen('farmplantedit', (params) => {
    let scr, shown;
    const d = () => rawOf(params.id);
    let saved = JSON.stringify(d());
    const dirty = () => JSON.stringify(d()) !== saved;
    const save = async () => { await persist('Saved "' + d().name + '"'); saved = JSON.stringify(d()); scr.refill(true); };
    const refill = () => scr.refill(true);
    const show = (i) => { shown = i; commit(); preview(d(), i); };
    const num = (label, get, set, min, max) => ({ kind: 'num', label, get, set: (v) => { set(Math.round(v)); commit(); }, min, max, step: 1, dec: 0 });
    const text = (label, get, set) => ({ kind: 'text', label, get, set: (v) => { set(String(v)); commit(); } });
    const choice = (label, options, get, set) => ({ kind: 'choice', label, options, get, set });
    const rows = () => {
      const p = d(), t = p.temp || (p.temp = { min: 5, max: 35 }), h = p.harvest || (p.harvest = { gives: [] }), fr = p.fruit || (p.fruit = { model: 'farm:round', color: '#ef4444', count: 3 });
      h.gives = h.gives || [];
      const it = [{ kind: 'header', label: p.name + (dirty() ? '  •  unsaved' : '') },
        text('Name', () => p.name, (v) => { p.name = v; }), text('Icon (emoji)', () => p.icon || '🌱', (v) => { p.icon = v; }),
        choice('Seed item', itemOpts, () => p.seed, (v) => { p.seed = v; commit(); }), num('Seed price (coins)', () => p.price || 0, (v) => { p.price = v; }, 0, 999),
        { kind: 'header', label: 'What it needs (checked at midnight)' }];
      for (const s of M.SEASONS) it.push({ kind: 'toggle', label: 'Grows in ' + s, get: () => (p.seasons || []).includes(s), set: (v) => { p.seasons = M.SEASONS.filter((q) => (q === s ? v : (p.seasons || []).includes(q))); commit(); } });
      it.push(num('Coldest °C', () => t.min, (v) => { t.min = v; }, -30, 60), num('Warmest °C', () => t.max, (v) => { t.max = v; }, -30, 60),
        num('Water every N days (0 = never)', () => (p.waterEvery === undefined ? 1 : p.waterEvery), (v) => { p.waterEvery = v; }, 0, 30),
        num('Light needed (0-10; shade gives 2)', () => (p.light === undefined ? 4 : p.light), (v) => { p.light = v; }, 0, 10),
        num('Bad days before it dries out', () => p.hardiness || 2, (v) => { p.hardiness = v; }, 1, 30),
        { kind: 'header', label: 'Growth stages (the last one is the harvest)' });
      p.stages.forEach((s, i) => {
        const last = i === p.stages.length - 1;
        it.push({ kind: 'action', label: '👁 Stage ' + (i + 1) + ' of ' + p.stages.length + (shown === i ? ' (showing)' : ''), onSelect: () => { show(i); refill(); } },
          text('   name', () => s.name, (v) => { s.name = v; }));
        if (!last) it.push(num('   days in this stage', () => s.days || 1, (v) => { s.days = v; }, 1, 60));
        it.push(choice('   3D model', () => Art.choices(false), () => s.model, (v) => { s.model = v; show(i); }),
          { kind: 'color', label: '   colour (built-in models)', get: () => s.color || '#22c55e', set: (v) => { s.color = v; show(i); } },
          { kind: 'num', label: '   size (×)', get: () => s.scale || 1, set: (v) => { s.scale = Math.round(v * 10) / 10; show(i); }, min: 0.1, max: 4, step: 0.1, dec: 1 });
        if (p.stages.length > 2) it.push({ kind: 'action', label: '   ✖ remove this stage', onSelect: () => { p.stages.splice(i, 1); commit(); refill(); } });
      });
      it.push({ kind: 'action', label: '➕ Add a stage before the harvest', onSelect: () => { const at = p.stages.length - 1; p.stages.splice(at, 0, clone(p.stages[at - 1] || p.stages[0])); p.stages[at].name = 'Stage ' + (at + 1); commit(); refill(); } },
        { kind: 'header', label: 'Fruit shown when ripe' },
        choice('Fruit model', () => Art.choices(true), () => fr.model, (v) => { fr.model = v; show(); }),
        { kind: 'color', label: 'Fruit colour', get: () => fr.color, set: (v) => { fr.color = v; show(); } },
        num('How many are shown', () => (fr.count === undefined ? 3 : fr.count), (v) => { fr.count = v; show(); }, 0, 12),
        { kind: 'header', label: 'Harvest' },
        choice('Harvested by', [{ v: 'hand', l: 'Picking by hand' }, { v: 'scythe', l: 'Scythe' }], () => h.tool || 'hand', (v) => { h.tool = v; commit(); }),
        { kind: 'toggle', label: 'Harvest removes the plant', get: () => !!h.removes, set: (v) => { h.removes = v; commit(); refill(); } });
      if (!h.removes) it.push(num('Days until the next crop', () => h.regrowDays || 2, (v) => { h.regrowDays = v; }, 1, 60), num('Crops before it dies (0 = no limit)', () => h.max || 0, (v) => { h.max = v; }, 0, 999));
      h.gives.forEach((g, i) => {
        it.push(choice('Gives ' + (i + 1), itemOpts, () => g.item, (v) => { g.item = v; commit(); }), num('   amount', () => g.qty || 1, (v) => { g.qty = v; }, 1, 99));
        if (h.gives.length > 1) it.push({ kind: 'action', label: '   ✖ remove', onSelect: () => { h.gives.splice(i, 1); commit(); refill(); } });
      });
      it.push({ kind: 'action', label: '➕ Gives another item', onSelect: () => { h.gives.push({ item: p.seed, qty: 1 }); commit(); refill(); } },
        { kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save });
      return it;
    };
    scr = A.editorScreen('Plant editor', { items: rows, dirty, save, enter: () => preview(d(), shown) });
    return scr;
  });
})();
