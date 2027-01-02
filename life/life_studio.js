/* Character Studio > Life cycles (update 41): make cycles, their stages, needs and branches. Data: data/lifecycles.json. */
(() => {
  const A = window.CharStudio && CharStudio.api, G = window.LifeGame, L = window.LifeCycle;
  if (!A || !A.editorScreen || !G) return;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const where = (r) => (r === 'file' ? ' → data/' : ' (browser storage — run tools/devserver.py to write the files, or ⬇ Export)');
  const UNIT_OPTS = Object.keys(L.UNITS).map(v => ({ v, l: v }));
  const uid = (list, base) => { const b = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item'; let id = b, i = 2; while (list.some(x => x.id === id)) id = b + '_' + i++; return id; };
  const blankStage = (list, name) => ({ id: uid(list, name), name, desc: '', model: 'shape:egg', scale: 1, duration: { n: 1, unit: 'days' }, every: { n: 8, unit: 'hours' }, food: '', amount: 0, water: 0, temp: null, pass: 50, next: [], harvest: null });
  const items = () => { const d = (window.InventoryEngine && InventoryEngine.data) || { items: [], foods: [] }; return [{ v: '', l: '(none)' }].concat([...(d.foods || []), ...(d.items || [])].filter(i => i.id !== 'coin').map(i => ({ v: i.id, l: (i.icon || '') + ' ' + i.name }))); };
  const preview = (model) => { const r = String(model || ''); if (!r.startsWith('shape:') && !r.startsWith('tile:') && window.AnimalEngine) { const cfg = AnimalEngine.resolve(r).cfg; if (cfg) return A.setPreview(clone(cfg)); } A.clearPreview(); };
  const modelOpts = () => G.modelChoices().concat((window.TileStore ? TileStore.all() : []).map(t => ({ v: 'tile:' + t.name, l: 'Tile: ' + ((t.data && t.data.label) || t.name) })));
  const persist = async (say) => { const r = await G.save(); if (say) A.toast(say + where(r), 3600); };

  A.registerTab('lifecycles', {
    label: 'Life cycles',
    cards() {
      const cards = G.cycles().map(c => ({ kind: 'card', id: c.id, label: c.name, sub: c.type + ' • ' + c.stages.length + ' stages', icon: c.type === 'plant' ? '🌱' : '🦋', data: c }));
      cards.push({ kind: 'card', id: 'new', label: '+ New life cycle', sub: 'animal or plant, with stages and branches', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) { A.clearPreview(); info.textContent = card.isNew ? 'Name it, then add stages' : (card.data.desc || card.label); },
    choose(card, scr) {
      if (!card.isNew) return A.go('cycleedit', { id: card.id });
      A.prompt('New life cycle name', 'Butterfly', async (n) => {
        if (!n) return;
        const c = { id: uid(G.cycles(), n), name: n, desc: '', type: 'animal', start: '', stages: [] };
        const s = blankStage(c.stages, 'Egg'); s.duration = null; c.stages.push(s); c.start = s.id;
        G.cycles().push(c); await persist(); scr.refresh(); A.go('cycleedit', { id: c.id });
      });
    },
    edit(card) { if (!card.isNew) A.go('cycleedit', { id: card.id }); },
    copy(card, scr) { if (card.isNew) return; const c = clone(card.data); c.id = uid(G.cycles(), c.id + '_copy'); c.name += ' copy'; G.cycles().push(c); persist('Copied').then(() => scr.refresh()); },
    del(card, scr) { if (card.isNew) return; A.confirmModal('Delete life cycle "' + card.label + '"? Pets and plants using it stop growing.', async () => { G.setCycles(G.cycles().filter(c => c.id !== card.id)); await persist('Deleted'); scr.refresh(); }); },
  });

  A.registerScreen('cycleedit', (params) => {
    let scr;
    const c = () => G.cycleOf(params.id);
    let saved = JSON.stringify(c());
    const dirty = () => JSON.stringify(c()) !== saved;
    const save = async () => { await persist('Saved "' + c().name + '"'); saved = JSON.stringify(c()); scr.refill(true); };
    const rows = () => {
      const d = c(), stageOpts = () => d.stages.map(s => ({ v: s.id, l: s.name }));
      const it = [{ kind: 'header', label: d.name + (dirty() ? '  •  unsaved' : '') },
        { kind: 'text', label: 'Name', get: () => d.name, set: (v) => { d.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => d.desc || '', set: (v) => { d.desc = String(v); } },
        { kind: 'choice', label: 'It is a', options: [{ v: 'animal', l: 'Animal (pets)' }, { v: 'plant', l: 'Plant (grow plots)' }], get: () => d.type || 'animal', set: (v) => { d.type = v; scr.refill(true); } },
        { kind: 'choice', label: 'Starts at', options: stageOpts, get: () => d.start, set: (v) => { d.start = v; } },
        { kind: 'header', label: 'Stages (' + d.stages.length + ')' }];
      d.stages.forEach((s, i) => it.push({ kind: 'action', label: (i + 1) + '. ' + s.name + (s.next.length ? '  →  ' + s.next.map(b => ((L.stageOf(d, b.to) || {}).name || '?') + ' ' + (b.need || 0) + '+').join(', ') : '  (last)'), onSelect: async () => { await save(); A.go('stageedit', { id: d.id, stage: s.id }); } }));
      it.push({ kind: 'action', label: '➕ Add a stage', onSelect: () => { A.prompt('Stage name', 'Caterpillar', async (n) => { if (!n) return; const s = blankStage(d.stages, n); s.duration = null; d.stages.push(s); await save(); A.go('stageedit', { id: d.id, stage: s.id }); }); } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save }, { kind: 'action', label: '⬇ Export lifecycles.json', onSelect: () => G.exportFile() });
      return it;
    };
    scr = A.editorScreen('Life cycle editor', { items: rows, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  A.registerScreen('stageedit', (params) => {
    let scr;
    const c = () => G.cycleOf(params.id), s = () => L.stageOf(c(), params.stage) || c().stages[0];
    let saved = JSON.stringify(c());
    const dirty = () => JSON.stringify(c()) !== saved;
    const save = async () => { await persist('Saved'); saved = JSON.stringify(c()); scr.refill(true); };
    const refill = () => scr.refill(true);
    const num = (label, get, set, min, max, step) => ({ kind: 'num', label, get, set, min, max, step, dec: step < 1 ? 1 : 0 });
    const rows = () => {
      const d = c(), t = s(), plant = d.type === 'plant', others = () => d.stages.filter(x => x.id !== t.id).map(x => ({ v: x.id, l: x.name }));
      const time = (key, label) => [num(label, () => (t[key] ? t[key].n : 0), (v) => { t[key] = v > 0 ? { n: v, unit: (t[key] && t[key].unit) || 'hours' } : null; }, 0, 999, 1),
        { kind: 'choice', label: '   unit', options: UNIT_OPTS, get: () => (t[key] && t[key].unit) || 'hours', set: (v) => { t[key] = { n: (t[key] && t[key].n) || 1, unit: v }; } }];
      const it = [{ kind: 'header', label: d.name + ': ' + t.name + (dirty() ? '  •  unsaved' : '') },
        { kind: 'text', label: 'Name', get: () => t.name, set: (v) => { t.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => t.desc || '', set: (v) => { t.desc = String(v); } },
        { kind: 'choice', label: '3D model', options: modelOpts, get: () => t.model, set: (v) => { t.model = v; preview(v); } },
        num('Size (×)', () => t.scale || 1, (v) => { t.scale = v; }, 0.1, 6, 0.1),
        { kind: 'header', label: 'How long it lasts (0 = see below)' }, ...time('duration', 'Duration'),
        { kind: 'info', label: 'Last stage', get: () => '0 = lives forever; otherwise it dies when the time is up' },
        { kind: 'header', label: 'What it needs' }, ...time('every', 'Every'),
        { kind: 'choice', label: 'Food', options: items, get: () => t.food || '', set: (v) => { t.food = v; if (v && !t.amount) t.amount = 1; } },
        num('Food amount', () => t.amount || 0, (v) => { t.amount = Math.round(v); }, 0, 99, 1),
        num('Water amount', () => t.water || 0, (v) => { t.water = Math.round(v); }, 0, 99, 1)];
      if (plant) {
        it.push({ kind: 'choice', label: 'Temperature matters', options: [{ v: '', l: 'No' }, { v: 'y', l: 'Yes' }], get: () => (t.temp ? 'y' : ''), set: (v) => { t.temp = v ? { min: 10, max: 30 } : null; refill(); } });
        if (t.temp) it.push(num('   min °C', () => t.temp.min, (v) => { t.temp.min = v; }, -20, 60, 1), num('   max °C', () => t.temp.max, (v) => { t.temp.max = v; }, -20, 60, 1));
        it.push({ kind: 'choice', label: 'Harvest item', options: items, get: () => (t.harvest && t.harvest.item) || '', set: (v) => { t.harvest = v ? { item: v, count: (t.harvest && t.harvest.count) || 3 } : null; refill(); } });
        if (t.harvest) it.push(num('   amount at rating 100', () => t.harvest.count, (v) => { t.harvest.count = Math.max(1, Math.round(v)); }, 1, 99, 1));
      }
      it.push({ kind: 'header', label: 'Next stages (branches)' }, num('Rating needed to move on at all', () => (t.pass === undefined ? 50 : t.pass), (v) => { t.pass = Math.round(v); }, 0, 100, 5));
      t.next.forEach((b, i) => it.push({ kind: 'choice', label: 'Branch ' + (i + 1) + ' goes to', options: others, get: () => b.to, set: (v) => { b.to = v; } },
        num('   rating required', () => b.need || 0, (v) => { b.need = Math.round(v); }, 0, 100, 5),
        { kind: 'action', label: '   ✖ remove branch', onSelect: () => { t.next.splice(i, 1); refill(); } }));
      it.push({ kind: 'action', label: '➕ Add a branch', onSelect: () => { const free = others().find(o => !t.next.some(b => b.to === o.v)); if (!free) return A.toast('Add another stage first'); t.next.push({ to: free.v, need: 0 }); if (!t.duration) t.duration = { n: 1, unit: 'days' }; refill(); } });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '🗑 Delete this stage', onSelect: () => { if (d.stages.length < 2) return A.toast('A cycle needs one stage'); A.confirmModal('Delete stage "' + t.name + '"?', async () => { d.stages = d.stages.filter(x => x.id !== t.id); d.stages.forEach(x => { x.next = x.next.filter(b => b.to !== t.id); }); if (d.start === t.id) d.start = d.stages[0].id; await persist('Deleted'); A.back(); }); } });
      return it;
    };
    scr = A.editorScreen('Stage editor', { items: rows, dirty, save, enter: () => preview(s().model) });
    return scr;
  });
})();
