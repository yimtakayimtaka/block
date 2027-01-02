/* Packs - export / import of creations in the running game (the rules are in js/pack/model.js).
 * One adapter per record type: ids(), get(id), put(id, data) and, where a whole file is written at once, a flush. */
(function () {
  'use strict';
  const M = window.PackModel;
  const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o, (k, v) => (k[0] === '_' ? undefined : v))));
  const IE = () => window.InventoryEngine, R = () => window.CharRig, ST = () => window.StateStore && window.StateStore.state;
  let dirty = new Map();   // name -> async write, run once after an import
  const later = (name, fn) => dirty.set(name, fn);

  function upsertList(list, key, id, data) { const i = list.findIndex(x => x && x[key] === id); if (i >= 0) list[i] = data; else list.push(data); }
  // a plain list of records that lives in some engine
  const listType = (getList, flush, name, key = 'id') => ({
    ids: () => (getList() || []).map(x => x && x[key]).filter(Boolean),
    get: (id) => (getList() || []).find(x => x && x[key] === id) || null,
    put: (id, d) => { upsertList(getList(), key, id, d); if (flush) later(name, flush); },
  });
  // CharRig data files (they save themselves record by record)
  const rigFile = (file) => ({ ids: () => R().getItems(file).map(x => x.id), get: (id) => R().getItem(file, id), put: (id, d) => R().saveItem(file, d) });
  // inventory data files: RAW[file] is edited and written once
  function raw(file, key, empty) {
    let r = IE().raw(file);
    if (!r) { r = {}; IE().save(file, r); }
    if (!r[key]) r[key] = empty;
    return r[key];
  }
  const invList = (file, key) => listType(() => raw(file, key, []), () => IE().save(file), file);
  const invDict = (file, key) => ({
    ids: () => Object.keys(raw(file, key, {})),
    get: (id) => raw(file, key, {})[id] || null,
    put: (id, d) => { raw(file, key, {})[id] = d; later(file, () => IE().save(file)); },
  });
  const characters = () => (ST() ? ST().savedCharacters : []);
  const normChar = (c) => (c ? R().normalizeChar(clone(c)) : null);
  const engineList = (engine, getList) => ({
    ids: () => (engine() ? getList().map(x => x.id) : []),
    get: (id) => (engine() ? getList().find(x => x.id === id) || null : null),
    put: async (id, d) => { await engine().upsert(d); },
  });
  const spellsCfg = () => window.SpellEngine.cfg();
  const fishing = () => window.Fishing15.data();
  const enemyList = (key) => listType(() => window.EnemyGame.data()[key], () => { window.EnemyGame.setData(window.EnemyGame.data()); return window.EnemyGame.save(); }, 'enemies.json');
  const namedStore = (arr) => ({
    ids: () => (ST() ? (ST()[arr] || []).map(x => x.name).filter(Boolean) : []),
    get: (id) => { const e = ST() && (ST()[arr] || []).find(x => x && x.name === id); return e || null; },
  });

  const A = {
    // the hidden one-bone "weapon" skeleton belongs to the studio itself: weapon models travel as weapons
    skeleton: Object.assign(rigFile('char_skeletons.json'), { ids: () => R().getItems('char_skeletons.json').map(x => x.id).filter(id => id !== 'weapon'), get: (id) => (id === 'weapon' ? null : R().getItem('char_skeletons.json', id)) }),
    texture: rigFile('char_textures.json'),
    face: rigFile('char_faces.json'),
    animation: rigFile('char_animations.json'),
    part: {
      ids() {
        const files = new Set();
        for (const s of R().listSkeletons()) for (const sl of (s.slots || [])) if (sl.file && sl.kind !== 'face' && /^char_[a-z0-9_]+\.json$/.test(sl.file)) files.add(sl.file);
        const out = [];
        files.forEach(f => R().getItems(f).forEach(p => out.push(M.partId(f, p.id))));
        return out;
      },
      get(id) { const [f, p] = M.splitPart(id); return f ? R().getItem(f, p) : null; },
      put(id, d) { const [f] = M.splitPart(id); return R().saveItem(f, d); },
    },
    weapon: Object.assign(rigFile('weapons.json'), { put: async (id, d) => { await R().saveItem('weapons.json', d); later('weapons', () => window.WeaponEngine && window.WeaponEngine.changed()); } }),
    character: {
      ids: () => characters().map(c => c.name),
      get: (id) => normChar(characters().find(c => c.name === id)),
      put(id, d) {
        upsertList(characters(), 'name', id, d);
        later('characters', () => { window.StateStore.saveAllSettings(); return R().saveCharacterPresets(clone(characters())); });
      },
    },
    animal: {
      ids: () => window.AnimalEngine.list().map(d => d.kind),
      get: (id) => window.AnimalEngine.get(id),
      put(id, d) { upsertList(window.AnimalEngine.list(), 'kind', id, d); later('animals', () => window.AnimalEngine.save(window.AnimalEngine.list())); },
    },
    item: invList('items.json', 'items'),
    food: invList('foods.json', 'foods'),
    shop: invDict('shops.json', 'shops'),
    giver: invDict('quests.json', 'givers'),
    craft: {
      ids: () => Object.keys(raw('crafts.json', 'crafts', {})),
      get(id) {
        const c = raw('crafts.json', 'crafts', {})[id]; if (!c) return null;
        const f = c.recipes && IE().raw(c.recipes);
        return Object.assign(clone(c), { recipeList: clone((f && f.recipes) || []) });
      },
      put(id, d) {
        const c = clone(d), list = c.recipeList || []; delete c.recipeList;
        if (!/^craft_[a-z0-9_]+\.json$/.test(c.recipes || '')) c.recipes = 'craft_' + String(id).toLowerCase().replace(/[^a-z0-9_]/g, '_') + '.json';
        raw('crafts.json', 'crafts', {})[id] = c;
        later(c.recipes, () => IE().save(c.recipes, { craft: id, recipes: list }));
        later('crafts.json', () => IE().save('crafts.json'));
      },
    },
    spell: listType(() => spellsCfg().spells, async () => { window.SpellEngine.set(spellsCfg()); await IE().save('spells.json', spellsCfg()); }, 'spells.json'),
    particle: engineList(() => window.ParticleEngine, () => window.ParticleEngine.list()),
    voxel: engineList(() => window.VoxelEngine, () => window.VoxelEngine.list()),
    view: engineList(() => window.ViewEngine, () => window.ViewEngine.list()),
    mode: engineList(() => window.ModeEngine, () => window.ModeEngine.list()),
    tile: {
      ids: () => window.TileStore.all().map(t => t.name),
      get: (id) => window.TileStore.get(id),
      put: (id, d) => window.TileStore.save(d),
    },
    fish: listType(() => fishing().fish, () => window.Fishing15.save(), 'fishing.json'),
    bait: listType(() => fishing().baits, () => window.Fishing15.save(), 'fishing.json'),
    fishskel: {
      ids: () => Object.keys(window.FishRig.skeletons()),
      get: (id) => window.FishRig.skeletons()[id] || null,
      put(id, d) { window.FishRig.skeletons()[id] = d; later('fishrig.json', () => window.FishRig.save()); },
    },
    song: {
      ids: () => (window.MusicStore ? window.MusicStore.list().map(s => s.id) : []),
      get: (id) => window.MusicStore && (window.MusicStore.get(id) || window.MusicStore.find(id)),
      put(id, d) { window.MusicStore.put(d); later('music.json', () => window.MusicStore.save()); },
    },
    instrument: {
      ids: () => (window.MusicStore ? window.MusicStore.instruments().map(s => s.id) : []),
      get: (id) => window.MusicStore && window.MusicStore.instruments().find(x => x.id === id),
      put(id, d) { window.MusicStore.putInstrument(d); later('music.json', () => window.MusicStore.save()); },
    },
    cutscene: {
      ids: () => (window.SceneStore ? window.SceneStore.list().map(s => s.id) : []),
      get: (id) => window.SceneStore && window.SceneStore.get(id),
      put(id, d) { window.SceneStore.put(d); later('cutscenes.json', () => window.SceneStore.save()); },
    },
    talk: {
      ids: () => (window.TalkStore ? window.TalkStore.list() : []),
      get: (id) => window.TalkStore && window.TalkStore.get(id),
      put: (id, d) => { window.TalkStore.save(d); },
    },
    macro: {
      ids: () => Object.keys((window.TalkStore && window.TalkStore.data().macros) || {}),
      get: (id) => window.TalkStore && window.TalkStore.data().macros[id],
      put: (id, d) => { window.TalkStore.saveMacro(id, d); },
    },
    snippet: {
      ids: () => Object.keys((window.TalkStore && window.TalkStore.data().snippets) || {}),
      get: (id) => window.TalkStore && window.TalkStore.data().snippets[id],
      put: (id, d) => { window.TalkStore.saveSnippet(id, d); },
    },
    quest: {
      ids: () => (window.GlobalQuests ? window.GlobalQuests.defs().map(q => q.id) : []),
      get: (id) => window.GlobalQuests && window.GlobalQuests.defs().find(q => q.id === id),
      async put(id, d) { const l = window.GlobalQuests.defs().slice(); upsertList(l, 'id', id, d); await window.GlobalQuests.saveDefs(l); },
    },
    scene: listType(() => window.StoryGame.scenes(), () => window.StoryGame.save('scenes'), 'scenes.json'),
    status: {
      ids: () => (window.Effects ? window.Effects.all().map(s => s.id) : []),
      get: (id) => window.Effects && window.Effects.all().find(s => s.id === id),
      put(id, d) { const l = window.Effects.all().slice(); upsertList(l, 'id', id, d); window.Effects.setDefs(l); later('statuses.json', () => window.StoryGame.save('statuses')); },
    },
    lifecycle: listType(() => window.LifeGame.cycles(), () => window.LifeGame.save(), 'lifecycles.json'),
    enemy: enemyList('enemies'), enemyMove: enemyList('moves'), enemyBehaviour: enemyList('behaviours'),
    boss: listType(() => window.BossGame.data().bosses, () => window.BossGame.save(), 'bosses.json'),
    object: Object.assign(namedStore('savedObjects'), {
      put(id, d) { const s = ST(); s.savedObjects = s.savedObjects || []; upsertList(s.savedObjects, 'name', id, d); later('objects', () => window.StateStore.saveAllSettings()); },
    }),
    level: {
      ids: namedStore('savedLevels').ids,
      get: (id) => { const e = namedStore('savedLevels').get(id); return e ? e.data : null; },
      put(id, d) { const s = ST(); upsertList(s.savedLevels, 'name', id, { name: id, data: d }); later('levels', () => window.StateStore.saveAllSettings()); },
    },
  };

  const safe = (fn, fallback) => { try { const v = fn(); return v == null ? fallback : v; } catch (e) { console.warn('pack', e); return fallback; } };
  let extra = null;   // a record that is not stored anywhere yet (the level being edited)
  const src = {
    get(type, id) {
      if (extra && extra.type === type && extra.id === id) return extra.data;
      const v = safe(() => A[type].get(id), null);
      return v == null ? null : clone(v);
    },
    ids(type) {
      const out = safe(() => A[type].ids(), []);
      return extra && extra.type === type && !out.includes(extra.id) ? out.concat(extra.id) : out;
    },
  };

  const fileName = (s) => String(s || 'pack').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim().replace(/\s+/g, '_').slice(0, 60) || 'pack';
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }
  async function ready() {
    for (const e of [window.TalkStore, window.MusicStore, window.SceneStore, window.EnemyGame, window.BossGame]) { try { if (e && e.load) await e.load(); } catch (err) { console.warn(err); } }
  }
  function build(roots, opts) { return M.makePack(roots, src, opts); }
  async function exportPack(roots, opts) {
    await ready();
    const r = build(roots, opts);
    const label = (opts && opts.name) || (roots.length === 1 ? M.splitPart(roots[0].id)[1] : 'selection');
    r.pack.name = label;
    r.file = fileName(label) + '.blockforge.json';
    download(r.file, JSON.stringify(r.pack, null, 1));
    return r;
  }
  // the level currently loaded, with every tile, creature, shop, talk ... it uses
  async function exportLevel(name, snapshot) {
    extra = { type: 'level', id: name, data: snapshot };
    try { return await exportPack([{ type: 'level', id: name }], { name }); }
    finally { extra = null; }
  }

  async function read(text) {
    await ready();
    const p = M.parse(text);
    if (!p.ok) return p;
    return { ok: true, pack: p.pack, plan: M.plan(p.pack, src) };
  }
  // overwrite(entry) says whether to replace a record that differs from the one already here
  async function apply(pack, plan, overwrite) {
    const result = { added: 0, replaced: 0, kept: 0, same: plan.same.length, failed: [] };
    const fresh = new Set(plan.fresh), differs = new Set(plan.differs);
    dirty = new Map();
    for (const e of pack.entries) {
      const isNew = fresh.has(e);
      if (!isNew && !differs.has(e)) continue;
      if (!isNew && !overwrite(e)) { result.kept++; continue; }
      try { await A[e.type].put(e.id, clone(e.data)); if (isNew) result.added++; else result.replaced++; }
      catch (err) { console.warn('import', e.type, e.id, err); result.failed.push(e.type + ' ' + e.id); }
    }
    for (const [name, fn] of dirty) { try { await fn(); } catch (err) { console.warn('saving', name, err); result.failed.push('saving ' + name); } }
    dirty = new Map();
    safe(() => R().clearThumbs(), null);
    safe(() => window.TileStore && window.ChunkMesh && window.ChunkMesh.invalidateAll && window.ChunkMesh.invalidateAll(), null);
    return result;
  }

  window.PackGame = { src, build, exportPack, exportLevel, read, apply, ready, adapters: A, download };
})();
