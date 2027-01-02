/* PackModel - the BlockForge "pack" file: any creation plus everything it refers to, in one .json.
 * Pure rules (no DOM, no game): which record refers to which, what goes into an export, and what an import would change.
 * The game side (js/pack/game.js) supplies `src`: { get(type, id) -> data | null, ids(type) -> [id] }.
 * The file format is described for people (and for an AI writing files) in docs/SPECIFICATION.md. */
(function () {
  'use strict';
  const FORMAT = 1;

  // type -> label. The order is also the order an import writes them in (things that are referred to come first).
  const TYPES = {
    skeleton: 'Skeleton', texture: 'Texture (skin pattern)', face: 'Face', part: 'Body part', animation: 'Animation', voxel: 'Voxel model',
    particle: 'Particle effect', instrument: 'Instrument', song: 'Music', weapon: 'Weapon or weapon skin', item: 'Item', food: 'Food',
    fishskel: 'Fish skeleton', bait: 'Bait', fish: 'Fish', spell: 'Spell', status: 'Status effect', tile: 'Tile', shop: 'Shop',
    giver: 'Quest giver', craft: 'Craft machine', macro: 'Query macro', snippet: 'Query snippet', talk: 'Talk', scene: 'Story scene',
    cutscene: 'Cutscene', quest: 'Quest', character: 'Character', animal: 'Animal', enemyMove: 'Enemy move', enemyBehaviour: 'Enemy behaviour',
    enemy: 'Enemy', boss: 'Boss', lifecycle: 'Life cycle', view: 'Camera view', object: 'Saved object', level: 'Level', mode: 'Game mode',
  };
  const ORDER = Object.keys(TYPES);
  const SKELETAL = ['character', 'animal', 'part', 'skeleton', 'animation'];
  const EXPORT_MODES = {
    model: 'Model only (parts, faces, textures)',
    skeleton: 'Model with skeleton',
    animations: 'Model, skeleton and animations',
  };
  const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
  const PART_FILE = /^char_[a-z0-9_]+\.json$/;

  const partId = (file, id) => file + '::' + id;
  const splitPart = (id) => { const i = String(id).indexOf('::'); return i < 0 ? [null, String(id)] : [String(id).slice(0, i), String(id).slice(i + 2)]; };
  const keyOf = (type, id) => type + '\u0001' + id;

  // ------------------------------------------------------------------ comparing records
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).filter(k => k[0] !== '_' && v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  const same = (a, b) => stable(a) === stable(b);

  // ------------------------------------------------------------------ references
  // Fields that name another record wherever they appear (tile metadata, block metadata, settings ...).
  const FIELD_REFS = {
    shop: ['shop'], craft: ['craft'], giver: ['giver'], questGiver: ['giver'], talk: ['talk'], talkId: ['talk'], itemId: ['any'], rubbishItem: ['any'],
    dropType: ['any'], lockItem: ['any'], keyItem: ['any'], weaponId: ['weapon'], ammoType: ['any'], species: ['animal'], quest: ['quest'],
    scene: ['scene', 'cutscene'], cutscene: ['cutscene'], introScene: ['cutscene', 'scene'], winScene: ['cutscene', 'scene'], loseScene: ['cutscene', 'scene'],
    music: ['song'], song: ['song'], particle: ['particle'], particles: ['particle'], fx: ['particle'], voxel: ['voxel'], spell: ['spell'], status: ['status'],
    enemy: ['enemy'], boss: ['boss'], macro: ['macro'], view: ['view'],
  };
  const SCRIPT_KEY = /(script|code|check|startWhen|command|cmd|onEnter|onExit|onHit|onUse|onTouch|condition)$/i;
  const SCRIPT_TYPES = ['talk', 'quest', 'scene', 'cutscene', 'item', 'food', 'any', 'particle', 'animal', 'enemy', 'spell', 'song', 'macro', 'status'];

  // words and "quoted names" of a script line that could name a record
  function words(text) {
    const out = new Set(), t = String(text);
    (t.match(/"[^"\n]{1,80}"/g) || []).forEach(q => out.add(q.slice(1, -1)));
    t.replace(/"[^"\n]*"/g, ' ').split(/[^A-Za-z0-9_]+/).forEach(w => { if (w.length > 1) out.add(w); });
    return out;
  }

  /* refs(type, id, data, src) -> [{ type, id, soft }]
   * soft = a guess (a name seen in a script or a free field): included when it exists, never reported as missing.
   * type 'any' = an inventory id: item, food, weapon or fish. */
  function refs(type, id, data, src) {
    const out = [], seen = new Set();
    const add = (t, v, soft) => {
      if (typeof v !== 'string' || !v || v === 'none') return;
      const k = keyOf(t, v); if (seen.has(k)) return; seen.add(k); out.push({ type: t, id: v, soft: !!soft });
    };
    const d = data || {};

    // anything, anywhere: shapes (part references, textures), named fields and scripts
    const walk = (v, key, depth) => {
      if (depth > 12 || v == null) return;
      if (typeof v === 'string') {
        if (key && FIELD_REFS[key]) FIELD_REFS[key].forEach(t => add(t, v, true));
        if (key && SCRIPT_KEY.test(key)) for (const w of words(v)) SCRIPT_TYPES.forEach(t => add(t, w, true));
        return;
      }
      if (Array.isArray(v)) { v.forEach(x => walk(x, key, depth + 1)); return; }
      if (typeof v !== 'object') return;
      if (v.ref && typeof v.ref === 'object' && v.ref.src && v.ref.id && (v.type === 'part' || v.shape === 'part')) partRef(v.ref, add);
      if (v.tex && typeof v.tex === 'object' && v.tex.lib) add('texture', v.tex.lib);
      if (key === 'chest' && v.items) Object.keys(v.items).forEach(i => add('any', i, true));
      if (key === 'shopItems' && v.id) add('any', v.id, true);
      if (v.craftId) add('craft', v.craftId, true);
      for (const k of Object.keys(v)) if (k !== 'ref' || !(v.type === 'part' || v.shape === 'part')) walk(v[k], k, depth + 1);
    };
    walk(d, null, 0);

    const list = (v) => (Array.isArray(v) ? v : []);
    const skelParts = (skelId, parts) => {
      const sk = skelId && src.get('skeleton', skelId);
      if (!sk) return;
      for (const [slot, pid] of Object.entries(parts || {})) {
        if (!pid) continue;
        const sl = list(sk.slots).find(s => s.id === slot); if (!sl) continue;
        if (sl.kind === 'face') add('face', pid); else if (sl.file) add('part', partId(sl.file, pid));
      }
    };
    const character = (c) => {
      if (!c) return;
      const sk = c.skeleton || 'humanoid';
      add('skeleton', sk);
      skelParts(sk, c.parts);
      Object.values(c.anims || {}).forEach(a => add('animation', a));
      list(c.weapons).forEach(w => add('weapon', w));
      Object.values(c.weaponSkins || {}).forEach(w => add('weapon', w));
    };
    const stacks = (o) => Object.keys(o || {}).forEach(k => add('any', k));
    const recipe = (r) => { stacks(r && r.ingredients); if (r && r.output) add('any', r.output.id); list(r && r.extras).forEach(x => add('any', x && x.id)); };
    const modelRef = (m) => {
      if (typeof m !== 'string' || !m) return;
      if (m.startsWith('tile:')) add('tile', m.slice(5));
      else if (!m.startsWith('shape:')) { if (src.get('animal', m)) add('animal', m); else add('character', m); }
    };

    switch (type) {
      case 'character': character(d); break;
      case 'animal':
        if (d.characterName) add('character', d.characterName); else character(d.character);
        list(d.drops).forEach(x => add('any', x));
        list(d.likes).concat(list(d.dislikes)).forEach(x => add('any', x, true));
        break;
      case 'skeleton': add('skeleton', d.base, true); break;
      case 'animation': add('skeleton', d.skeleton); break;
      case 'weapon':
        add('weapon', d.base);
        ['gun', 'bullet', 'shield', 'ballSkin', 'hookSkin', 'projectile'].forEach(k => add('weapon', d[k], k === 'projectile'));
        break;
      case 'item': case 'food': add('voxel', id, true); add('fish', d.fish, true); break;
      case 'fish':
        add('item', d.item, true); add('food', d.item, true);
        list(d.baits).forEach(b => add('bait', b));
        if (d.rig) add('fishskel', d.rig.skeleton);
        break;
      case 'bait': add('any', id, true); break;
      case 'shop': list(d.items).forEach(x => add('any', x && x.id)); break;
      case 'giver': list(d.recipes).forEach(recipe); break;
      case 'craft': list(d.recipeList).forEach(recipe); break;
      case 'quest':
        list(d.next).forEach(q => add('quest', q));
        if (d.giver) { add('giver', d.giver, true); add('character', d.giver, true); }
        if (d.reward) stacks(d.reward.items);
        if (d.blueprint && d.blueprint.object) add('object', d.blueprint.object);
        break;
      case 'enemy':
        modelRef(d.model);
        list(d.moves).forEach(m => add('enemyMove', m));
        list(d.behaviours).forEach(m => add('enemyBehaviour', m));
        list(d.loot).forEach(x => add('any', x && (x.id || x.item || x), true));
        list(d.items).forEach(x => add('any', x && (x.id || x.item || x), true));
        break;
      case 'enemyMove': add('spell', d.spell); break;
      case 'boss':
        modelRef(d.model);
        add('level', d.arena, true);
        break;
      case 'lifecycle': list(d.stages).forEach(s => s && modelRef(s.model)); break;
      case 'tile': {
        const m = d.data && d.data.metadata;
        if (m && m.burn && m.burn.into) add('tile', m.burn.into);
        break;
      }
      case 'object': list(d.blocks).forEach(b => b && add('tile', b.type, true)); break;
      case 'level':
        list(d.blocks).forEach(b => b && add('tile', b.type, true));
        list(d.ranges).concat(d.range ? [d.range] : []).forEach(r => r && add('tile', r.type, true));
        list(d.animals).forEach(a => { if (!a) return; add('animal', a.kind, true); if (a.enemy) add('enemy', typeof a.enemy === 'string' ? a.enemy : a.enemy.id); modelRef(a.model); });
        break;
      case 'mode': add('level', d.level, true); break;
      default: break;
    }
    return out.filter(r => !(r.type === type && r.id === id));
  }
  function partRef(ref, add) {
    const rid = String(ref.id);
    if (ref.src === 'charpart') add('part', rid);
    else if (ref.src === 'weapon' || ref.src === 'skin') add('weapon', rid);
    else if (ref.src === 'item') add('any', rid);
    else if (ref.src === 'tile') add('tile', rid);
    else if (ref.src === 'spell') add('spell', rid);
    else if (ref.src === 'spellfx') add('spell', rid.split(':')[0]);
    else if (ref.src === 'voxel') add('voxel', rid);
  }

  // ------------------------------------------------------------------ export
  // roots: [{type, id}]   opts.mode: 'model' | 'skeleton' | 'animations'
  function collect(roots, src, opts) {
    const mode = (opts && opts.mode) || 'animations';
    const skip = mode === 'model' ? ['skeleton', 'animation'] : mode === 'skeleton' ? ['animation'] : [];
    const rootKeys = new Set(roots.map(r => keyOf(r.type, r.id)));
    const done = new Set(), entries = [], missing = [], queue = roots.slice();
    const skelDone = new Set();
    while (queue.length) {
      const { type, id, soft, by } = queue.shift();
      if (type === 'any') {
        const found = ['item', 'food', 'weapon'].filter(t => src.get(t, id));
        src.ids('fish').forEach(f => { const d = src.get('fish', f); if (d && d.item === id) queue.push({ type: 'fish', id: f, by }); });
        if (found.length) found.forEach(t => queue.push({ type: t, id, by }));
        else if (!soft) missing.push({ type: 'item', id, by, soft: true });
        continue;
      }
      const k = keyOf(type, id);
      if (done.has(k)) continue;
      if (skip.includes(type) && !rootKeys.has(k)) continue;
      const data = src.get(type, id);
      if (data == null) { if (!soft) missing.push({ type, id, by }); continue; }
      done.add(k);
      entries.push({ type, id, data: JSON.parse(JSON.stringify(data, (key, v) => (key[0] === '_' ? undefined : v))) });
      for (const r of refs(type, id, data, src)) queue.push(Object.assign({ by: type + ' ' + id }, r));
      // things that hang off a skeleton
      const skel = type === 'skeleton' ? id : null;
      if (skel && !skelDone.has(skel)) {
        skelDone.add(skel);
        if (mode === 'animations') for (const a of src.ids('animation')) { const d = src.get('animation', a); if (d && d.skeleton === skel) queue.push({ type: 'animation', id: a }); }
        if (rootKeys.has(k)) for (const sl of (data.slots || [])) {   // exporting a skeleton itself brings every part made for its slots
          if (sl.kind === 'face') src.ids('face').forEach(f => queue.push({ type: 'face', id: f }));
          else if (sl.file) src.ids('part').forEach(p => { if (splitPart(p)[0] === sl.file) queue.push({ type: 'part', id: p }); });
        }
      }
    }
    entries.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
    // the same name can be referred to by many records; report each once
    const seen = new Set();
    return { entries, missing: missing.filter(m => !m.soft && !seen.has(keyOf(m.type, m.id)) && seen.add(keyOf(m.type, m.id))) };
  }

  function makePack(roots, src, opts) {
    const r = collect(roots, src, opts);
    const pack = { blockforgePack: FORMAT, name: (opts && opts.name) || (roots[0] && roots[0].id) || 'pack', mode: (opts && opts.mode) || 'animations', roots: roots.map(x => ({ type: x.type, id: x.id })), entries: r.entries };
    return { pack, missing: r.missing };
  }

  // ------------------------------------------------------------------ import
  function parse(text) {
    let j;
    try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return { ok: false, errors: ['Not a JSON file: ' + e.message] }; }
    if (!j || typeof j !== 'object' || !j.blockforgePack) return { ok: false, errors: ['This is not a BlockForge pack (it has no "blockforgePack" field).'] };
    if (Number(j.blockforgePack) > FORMAT) return { ok: false, errors: ['This pack was made by a newer version of the game.'] };
    if (!Array.isArray(j.entries) || !j.entries.length) return { ok: false, errors: ['The pack has no "entries".'] };
    const errors = [], entries = [], seen = new Set();
    j.entries.forEach((e, i) => {
      const at = 'Entry ' + (i + 1);
      if (!e || typeof e !== 'object') return errors.push(at + ': not an object');
      if (!Object.prototype.hasOwnProperty.call(TYPES, e.type)) return errors.push(at + ': unknown type "' + e.type + '"');
      if (typeof e.id !== 'string' || !e.id || BAD_KEYS.includes(e.id)) return errors.push(at + ' (' + e.type + '): needs an "id" text');
      if (!e.data || typeof e.data !== 'object' || Array.isArray(e.data)) return errors.push(at + ' (' + e.type + ' ' + e.id + '): needs a "data" object');
      const bad = problem(e.type, e.id, e.data);
      if (bad) return errors.push(at + ' (' + e.type + ' ' + e.id + '): ' + bad);
      const k = keyOf(e.type, e.id);
      if (seen.has(k)) return errors.push(at + ': ' + e.type + ' "' + e.id + '" is in the file twice');
      seen.add(k); entries.push(e);
    });
    if (errors.length) return { ok: false, errors };
    entries.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
    return { ok: true, errors: [], pack: { blockforgePack: FORMAT, name: String(j.name || 'pack'), mode: j.mode, roots: Array.isArray(j.roots) ? j.roots : [], entries } };
  }
  // the things that would break the game if they were wrong
  function problem(type, id, d) {
    const idIs = (field) => (d[field] !== id ? '"data.' + field + '" must be "' + id + '"' : null);
    const arr = (field) => (Array.isArray(d[field]) ? null : '"data.' + field + '" must be a list');
    switch (type) {
      case 'skeleton': return idIs('id') || arr('bones') || arr('slots') || (d.slots.some(s => s && s.file && s.kind !== 'face' && !PART_FILE.test(s.file)) ? 'slot files must be named char_something.json' : null);
      case 'part': { const [file, pid] = splitPart(id); if (!file || !PART_FILE.test(file)) return 'the id must be "char_something.json::part_id"'; return (d.id !== pid ? '"data.id" must be "' + pid + '"' : null) || arr('prims'); }
      case 'animation': return idIs('id') || arr('frames') || (typeof d.skeleton !== 'string' ? '"data.skeleton" is missing' : null);
      case 'character': return idIs('name') || (d.parts && typeof d.parts === 'object' ? null : '"data.parts" is missing');
      case 'animal': return idIs('kind');
      case 'tile': return idIs('name') || (d.data && Array.isArray(d.data.parts) ? null : '"data.data.parts" must be a list');
      case 'talk': return idIs('id') || (typeof d.script === 'string' ? null : '"data.script" must be text');
      case 'quest': return idIs('id') || arr('requirements');
      case 'level': return Array.isArray(d.blocks) || Array.isArray(d.ranges) ? null : '"data.blocks" or "data.ranges" must be a list';
      case 'object': return idIs('name') || arr('blocks');
      case 'face': case 'texture': return idIs('id') || arr('ops');
      case 'craft': return d.recipeList && !Array.isArray(d.recipeList) ? '"data.recipeList" must be a list' : null;
      case 'shop': return arr('items');
      case 'macro': case 'snippet': case 'fishskel': case 'giver': return null;
      default: return idIs('id');
    }
  }

  // what an import would do: fresh (new), same (identical, nothing to do), differs (yours is different)
  function plan(pack, src) {
    const out = { fresh: [], same: [], differs: [], needs: [] };
    const inPack = new Set(pack.entries.map(e => keyOf(e.type, e.id)));
    const needs = new Set();
    const both = {
      get: (t, i) => { const e = pack.entries.find(x => x.type === t && x.id === i); return e ? e.data : src.get(t, i); },
      ids: (t) => [...new Set(src.ids(t).concat(pack.entries.filter(x => x.type === t).map(x => x.id)))],
    };
    for (const e of pack.entries) {
      const mine = src.get(e.type, e.id);
      (mine == null ? out.fresh : same(mine, e.data) ? out.same : out.differs).push(e);
      for (const r of refs(e.type, e.id, e.data, both)) {
        if (r.soft || r.type === 'any') continue;
        const k = keyOf(r.type, r.id);
        if (!inPack.has(k) && src.get(r.type, r.id) == null && !needs.has(k)) { needs.add(k); out.needs.push({ type: r.type, id: r.id, by: e.type + ' ' + e.id }); }
      }
    }
    return out;
  }

  const api = { FORMAT, TYPES, ORDER, SKELETAL, EXPORT_MODES, partId, splitPart, stable, same, words, refs, collect, makePack, parse, plan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.PackModel = api;
})();
