'use strict';

/* Character Studio - Weapons, Skins and Tiles libraries + their editors.
 * Weapons / skins live in data/weapons.json (through CharRig's store); tiles in data/tiles.json (through TileStore).
 * The 3D model of a weapon, skin or tile is edited with the ordinary part editor (hidden one-bone "weapon" skeleton). */
(() => {
  const A = CharStudio.api, { S, h, Panel } = A;
  const W = window.WeaponEngine, clone = CharRig.clone, FILE = 'weapons.json';
  const SK = { gunSkin: 'Gun skin', bulletSkin: 'Bullet skin', shieldSkin: 'Shield skin', ballSkin: 'Ball form', hookSkin: 'Grapple hook' };
  const skelId = 'weapon';

  const saveWeapon = async (item) => { const r = await CharRig.saveItem(FILE, item); W.changed(); return r; };
  const where = (r) => (r === 'file' ? ' → data/' + FILE : ' (browser storage — run tools/devserver.py to write the file, or ⬇ Export)');

  // show some prims in the preview viewport (weapon skeleton)
  function previewPrims(prims, label) {
    try {
      const cfg = A.newCharacter(skelId); cfg.parts.weapon = '__pv'; A.viewFor(skelId);
      A.setPreview(cfg, { partOverrides: { weapon: { id: '__pv', name: label || '', prims: prims || [] } } });
    } catch (e) { console.warn(e); A.clearPreview(); }
  }
  function openModel(part, title, onSaved, saveFn) {
    A.go('partedit', { skel: skelId, slot: 'weapon', part, title, saveFn, onSaved, base: A.newCharacter(skelId) });
  }
  A.openModel = openModel; A.previewPrims = previewPrims;
  // everything a weapon draws: the held model plus its ball form / hook / bullet, laid out side by side so each is visible
  function allModelPrims(w) {
    if (!w) return [];
    const out = modelPrims(w).slice();
    const add = (prims, id, dx, sc) => { if (prims && prims.length) out.push({ id, type: 'part', ref: null, _inline: prims, pos: [dx, 0, 0], size: [sc, sc, sc] }); };
    const ex = (key, kind) => { const sk = w[key] && W.skin(kind, w[key]); return sk ? sk.prims : null; };
    add(ex('ballSkin', 'ballSkin'), 'x_ball', 0.55, 0.3);
    add(ex('hookSkin', 'hookSkin'), 'x_hook', -0.55, 1);
    const bs = w.bullet && W.skin('bulletSkin', w.bullet); add(bs && bs.prims, 'x_bullet', 0.55, 1);
    return out;
  }
  const modelPrims = (w) => { const m = w && W.previewModelFor(w); return m ? m.prims : []; };

  // ================================================================== tabs
  A.registerTab('weapons', {
    label: 'Weapons',
    cards() {
      const cards = W.weaponList().map(r => { const w = W.get(r.id) || Object.assign({ name: r.name || r.id, type: r.type || '?', resourceModel: '', icon: '⚠' }, r); return { kind: 'card', id: r.id, label: w.name, sub: w.type + ' • ' + w.resourceModel + (w.base ? ' ← ' + w.base : ''), badge: w.ownership === 'pickup' ? 'PICKUP' : null, icon: w.icon || '🔫', data: r }; });
      cards.forEach(c => { if (c.id !== 'new' && !allModelPrims(W.get(c.id)).length) c.badge2 = 'NO MODEL'; });
      cards.push({ kind: 'card', id: 'new', label: '+ New weapon', sub: 'copy of a base weapon', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) {
      if (card.isNew) { A.clearPreview(); info.textContent = 'Create a new weapon that inherits from a base weapon'; return; }
      const w = W.get(card.id); if (!w) { A.clearPreview(); info.textContent = card.label + ' — this weapon cannot be resolved (broken or circular "base"); open it to fix'; return; } previewPrims(allModelPrims(w), w.name);
      info.textContent = w.name + ' — ' + (w.description || '') + '  [dmg ' + w.damage + ', ' + w.resourceModel + (w.maxLiveBullets ? ', max live ' + w.maxLiveBullets : '') + ']';
    },
    choose(card, scr) { if (card.isNew) return newWeapon(scr); A.go('weaponedit', { id: card.id }); },
    edit(card) { A.go('weaponedit', { id: card.id }); },
    copy(card, scr) { copyWeapon(card.id).then(() => scr.refresh()); },
    del(card, scr) {
      const kids = W.weaponList().filter(x => x.base === card.id);
      if (kids.length) return A.toast('Weapons inherit from it: ' + kids.map(k => k.id).join(', '));
      const item = clone(card.data);
      CharRig.removeItem(FILE, card.id).then(() => { W.changed(); S.undo = { kind: 'item', file: FILE, item }; A.toast('Deleted "' + item.name + '"  —  press Select / Z to undo', 4000); scr.refresh(); });
    },
  });
  A.registerTab('skins', {
    label: 'Skins',
    cards() {
      const cards = [];
      for (const k of Object.keys(SK)) for (const s of W.skinList(k)) cards.push({ kind: 'card', id: s.id, label: s.name || s.id, sub: SK[k], icon: k === 'gunSkin' ? '🔫' : k === 'bulletSkin' ? '•' : k === 'ballSkin' ? '⚽' : k === 'hookSkin' ? '🪝' : '🛡', data: s });
      cards.push({ kind: 'card', id: 'new', label: '+ New skin', sub: 'gun, bullet or shield', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) { if (card.isNew) { A.clearPreview(); info.textContent = 'Skins are 3D models weapons can use'; return; } previewPrims(card.data.prims, card.label); info.textContent = card.label + ' — ' + SK[card.data.kind]; },
    choose(card, scr) { if (card.isNew) return newSkin(scr); editSkin(card.data, scr); },
    edit(card, scr) { editSkin(card.data, scr); },
    copy(card, scr) { const c = clone(card.data); c.id = CharRig.uniqueId(FILE, c.id + '_copy'); c.name = (c.name || c.id) + ' copy'; saveWeapon(c).then(() => { A.toast('Copied skin'); scr.refresh(); }); },
    del(card, scr) {
      const used = W.weaponList().filter(x => x.gun === card.id || x.bullet === card.id || x.shield === card.id);
      if (used.length) return A.toast('Used by: ' + used.map(u => u.id).join(', '));
      const item = clone(card.data);
      CharRig.removeItem(FILE, card.id).then(() => { W.changed(); S.undo = { kind: 'item', file: FILE, item }; A.toast('Deleted skin — Select / Z to undo', 4000); scr.refresh(); });
    },
  });
  let tileGroup = '';
  A.registerTab('tiles', {
    label: 'Tiles',
    hints: [['cross', 'Edit'], ['square', 'Group filter'], ['triangle', 'Menu: copy / edit / delete']],
    cards() {
      const cards = TileStore.all().filter(t => !tileGroup || t.group === tileGroup).map(t => ({ kind: 'card', id: t.name, label: t.data.label || t.name, sub: t.group + ' • ' + t.name, icon: '🧱', data: t }));
      cards.push({ kind: 'card', id: 'new', label: '+ New tile', sub: 'copy of the tile in focus', icon: '➕', isNew: true });
      return cards;
    },
    square(scr) { const g = [''].concat(TileStore.groups()); tileGroup = g[(g.indexOf(tileGroup) + 1) % g.length]; A.toast('Showing: ' + (tileGroup || 'all groups')); scr.refresh(); },
    focus(card, scr, info) {
      if (card.isNew) { A.clearPreview(); info.textContent = 'Group filter: ' + (tileGroup || 'all'); return; }
      previewPrims(TileStore.toPrims(card.data).prims, card.label); info.textContent = card.label + '  (' + card.id + ')  •  ' + card.data.group;
    },
    choose(card, scr) { if (card.isNew) { const src = scr.panel.items.find(i => i.data); return newTile(src && src.data, scr); } A.go('tileedit', { name: card.id }); },
    edit(card) { A.go('tileedit', { name: card.id }); },
    copy(card, scr) { newTile(card.data, scr); },
    del(card, scr) { A.confirmModal('Delete tile "' + card.id + '"? Levels using it will show nothing there.', () => TileStore.remove(card.id).then(() => { A.toast('Deleted tile'); scr.refresh(); })); },
  });

  function newWeapon(scr) {
    const cur = scr.panel.items.find((x, k) => k === scr.panel.index && x.data && x.data.kind !== 'x');
    const baseId = cur && cur.id !== 'new' ? (W.get(cur.id).base ? W.get(cur.id).base : cur.id) : 'gun';
    A.prompt('New weapon name (inherits from "' + baseId + '", change the base inside the editor)', 'My Weapon', (n) => { if (n) makeFrom(baseId, n, scr); });
  }
  async function makeFrom(baseId, name, scr) {
    const id = CharRig.uniqueId(FILE, name);
    await saveWeapon({ id, kind: 'weapon', name, base: baseId });
    scr.refresh(); A.go('weaponedit', { id });
  }
  async function copyWeapon(id) {
    const r = clone(W.raw(id)); r.id = CharRig.uniqueId(FILE, id + '_copy'); r.name = (r.name || id) + ' copy'; await saveWeapon(r); A.toast('Copied → ' + r.id); return r.id;
  }
  function newSkin(scr) {
    A.prompt('New skin name', 'My Skin', (n) => {
      if (!n) return;
      A.pickOption('Skin for…', Object.keys(SK).map(k => ({ v: k, l: SK[k], icon: { gunSkin: '🔫', bulletSkin: '•', shieldSkin: '🛡', ballSkin: '⚽', hookSkin: '🪝' }[k] })), 'gunSkin', (k) => mk(k, n, scr));
    });
  }
  function mk(kind, n, scr) {
    const id = CharRig.uniqueId(FILE, n);
    const prim = kind === 'ballSkin' ? CharRig.newPrim('sphere', { id: 'shape1', pos: [0, 0, 0], size: [1, 1, 1] }) : kind === 'hookSkin' ? CharRig.newPrim('cone', { id: 'shape1', pos: [0, 0, 0], size: [0.16, 0.2, 0.16] }) : kind === 'bulletSkin' ? CharRig.newPrim('sphere', { id: 'shape1', pos: [0, 0.5, 0], size: [0.12, 0.12, 0.12] }) : CharRig.newPrim('box', { id: 'shape1', pos: [0, 0.5, 0], size: [0.3, 0.3, 0.3] });
    editSkin({ id, kind, name: n, prims: [prim] }, scr, true);
  }
  function editSkin(skin, scr, isNew) { openModel(clone(skin), SK[skin.kind] + '  (' + FILE + ')', () => { W.changed(); scr.refresh(); }, async (part) => { part.kind = skin.kind; return saveWeapon(part); }); }
  function newTile(src, scr) {
    src = src || TileStore.get('block_stone') || TileStore.all()[0];
    A.prompt('New tile name', (src.data.label || 'My Tile') + ' 2', (n) => {
      if (!n) return;
      const t = clone(src); t.name = TileStore.uniqueName(n); t.data.label = n;
      TileStore.save(t).then((r) => { A.toast('Created tile ' + t.name); scr.refresh(); A.go('tileedit', { name: t.name }); });
    });
  }

  // ================================================================== editor plumbing (draft + Panel + dirty prompt)
  function editorScreen(title, o) {
    const scr = { title };
    let panel;
    scr.enter = () => {
      S.ui.leftCol.style.display = 'none'; S.ui.rightTitle.textContent = title;
      panel = new Panel(S.ui.right); scr.panel = panel; o.fill(false); if (o.enter) o.enter();
      A.setHints([['cross', 'Edit / pick'], ['↑↓', 'Row'], ['←→', 'Change value'], ['square', 'Step size'], ['circle', 'Back']]);
    };
    scr.exit = () => { if (o.exit) o.exit(); };
    scr.refill = (keep) => panel.set(o.items(), keep);
    o.fill = (keep) => panel.set(o.items(), keep);
    scr.onAction = (a) => {
      if (a === 'up' || a === 'down') return panel.move(a) || true;
      if (a === 'left' || a === 'right') return panel.adjust(a) || true;
      if (a === 'cross') { panel.activate(); return true; }
      if (a === 'square') { S.step = A.STEPS[(A.STEPS.indexOf(S.step) + 1) % A.STEPS.length]; A.toast('Step size ' + S.step); return true; }
      if (a === 'l2') { A.zoom(1.12); return true; } if (a === 'r2') { A.zoom(0.89); return true; }
      if (a === 'circle') {
        if (!o.dirty()) { A.back(); return true; }
        A.menuModal('Unsaved changes', [{ key: 'cross', label: 'Save & leave', run: async () => { await o.save(); A.back(); } }, { key: 'square', label: 'Discard', danger: true, run: () => A.back() }, { key: 'circle', label: 'Keep editing' }]);
        return true;
      }
      return false;
    };
    return scr;
  }

  A.editorScreen = editorScreen;

  // ================================================================== WEAPON EDITOR
  A.registerScreen('weaponedit', (params) => {
    const draft = clone(W.raw(params.id));
    let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    const base = () => (draft.base ? W.get(draft.base) : null);
    const eff = () => Object.assign({}, base() || {}, draft, { animation: Object.assign({}, (base() || {}).animation, draft.animation), sound: Object.assign({}, (base() || {}).sound, draft.sound) });
    const live = () => { const t = W.get(draft.base) ? null : null; void t; };
    const set = (path, v) => {
      const ks = path.split('.');
      if (ks.length > 1) draft[ks[0]] = Object.assign({}, eff()[ks[0]], draft[ks[0]]);
      W.setPath(draft, path, v); scr.refill(true); refreshPreview();
    };
    const val = (path) => W.getPath(eff(), path);
    function refreshPreview() {
      const tmp = Object.assign({}, draft); const w = tmp.base || tmp.prims || tmp.gun ? effWeapon() : tmp;
      previewPrims(modelPrims(w), draft.name);
    }
    function effWeapon() { // resolve skins / model for the draft without saving it
      const b = base(); const o = Object.assign({}, b || {}, draft); o.customisable = o.customisable || []; if (b && draft.prims && !draft.gun) delete o.gun; if (b && draft.gun && !draft.prims) delete o.prims; return o;
    }
    const field = (f) => {
      if (f.header) return { kind: 'header', label: f.header };
      const e = eff(); if (f.when && !f.when(e)) return null; if (f.only && !f.only.includes(e.type)) return null;
      const own = W.getPath(draft, f.key) !== undefined; const lbl = f.label + (draft.base && own ? '  ✎' : '');
      if (f.type === 'num') return { kind: 'num', label: lbl, get: () => Number(val(f.key)) || 0, set: (v) => set(f.key, v), step: f.step, min: f.min, max: f.max, dec: f.step && f.step < 1 ? 2 : 0 };
      if (f.type === 'bool') return { kind: 'toggle', label: lbl, get: () => !!val(f.key), set: (v) => set(f.key, !!v) };
      if (f.type === 'color') return { kind: 'color', label: lbl, get: () => val(f.key) || '#888888', set: (v) => set(f.key, v) };
      if (f.type === 'choice') { const o = () => (typeof f.options === 'function' ? f.options() : f.options).map(x => ({ v: x, l: x })); return { kind: 'choice', label: lbl, get: () => val(f.key) || o()[0].v, options: o, set: (v) => set(f.key, v) }; }
      return { kind: 'text', label: lbl, get: () => val(f.key) || '', set: (v) => set(f.key, String(v)) };
    };
    const skinRow = (key, kind, label) => ({ kind: 'choice', label, get: () => val(key) || '', options: () => [{ v: '', l: '— none —' }].concat(W.skinList(kind).map(s => ({ v: s.id, l: s.name || s.id, prims: s.prims, key: 'sk' + s.id }))), set: (v) => { if (v) { draft[key] = v; if (key === 'gun') delete draft.prims; } else delete draft[key]; scr.refill(true); refreshPreview(); } });
    const custRow = (what, label) => ({ kind: 'toggle', label, get: () => (val('customisable') || []).includes(what), set: (v) => { const c = new Set(val('customisable') || []); v ? c.add(what) : c.delete(what); draft.customisable = [...c]; } });
    async function save() { const r = await saveWeapon(draft); saved = JSON.stringify(draft); A.toast('Saved "' + (draft.name || draft.id) + '"' + where(r), 3800); scr.refill(true); }
    function items() {
      const e = eff(); const it = [{ kind: 'header', label: (draft.name || draft.id) + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' }];
      it.push({ kind: 'choice', label: 'Base weapon (inherits all values)', get: () => draft.base || '', options: () => [{ v: '', l: '— none (stand-alone) —' }].concat(W.weaponList().filter(x => x.id !== draft.id).map(x => ({ v: x.id, l: x.name || x.id, prims: modelPrims(W.get(x.id)), key: 'w' + x.id }))), set: (v) => { if (v) draft.base = v; else delete draft.base; scr.refill(true); refreshPreview(); } });
      if (draft.base) it.push({ kind: 'action', label: '↺ Clear my overrides (use base values)', onSelect: () => A.confirmModal('Reset every value to the base weapon (name, skins and model kept)?', () => { const k = { id: draft.id, kind: draft.kind, name: draft.name, base: draft.base, gun: draft.gun, bullet: draft.bullet, shield: draft.shield, prims: draft.prims }; for (const x of Object.keys(draft)) delete draft[x]; for (const [x, y] of Object.entries(k)) if (y !== undefined) draft[x] = y; scr.refill(true); }) });
      for (const f of W.FIELDS) { if (f.key === 'resourceModel') { it.push({ kind: 'header', label: 'Skins & model' }); this_skins(it, e); } it.push(field(f)); }
      it.push({ kind: 'header', label: 'Actions' });
      it.push({ kind: 'action', label: '💾 Save weapon', onSelect: save });
      it.push({ kind: 'action', label: '🧱 Make a pickup tile for this weapon', onSelect: makePickupTile });
      if (e.resourceModel === 'ammo') it.push({ kind: 'action', label: '🧱 Make an ammo pickup tile', onSelect: makeAmmoTile });
      it.push({ kind: 'action', label: '⬇ Export ' + FILE, onSelect: () => CharRig.exportFile(FILE) });
      return it.filter(Boolean);
    }
    function this_skins(it, e) { // gun / bullet / shield pickers and the 3D model
      if (e.type === 'gun' || e.type === 'bow') { it.push(skinRow('gun', 'gunSkin', 'Gun skin'), skinRow('bullet', 'bulletSkin', 'Bullet skin'), custRow('gun', 'Player may pick the gun skin'), custRow('bullet', 'Player may pick the bullet skin')); }
      if (e.type === 'shield') it.push(skinRow('shield', 'shieldSkin', 'Shield skin'), custRow('shield', 'Player may pick the shield design'));
      if (e.type === 'ball') it.push(skinRow('ballSkin', 'ballSkin', 'Ball form (1 unit across)'), { kind: 'action', label: '🎨 Edit the ball form model…', onSelect: () => editLinkedSkin('ballSkin', 'ball_form') });
      if (e.type === 'grapple') it.push(skinRow('hookSkin', 'hookSkin', 'Hook (+Z faces the player)'), { kind: 'action', label: '🎨 Edit the hook model…', onSelect: () => editLinkedSkin('hookSkin', 'hook') });
      const hasOwn = !!(draft.prims && draft.prims.length);
      it.push({ kind: 'action', label: '🎨 Edit 3D model' + (e.type === 'shield' ? '  (edits the shield skin)' : '') + (hasOwn ? '' : (e.gun ? '  (makes a private copy of skin "' + e.gun + '")' : '')), onSelect: editModel });
    }
    // extra models a weapon type uses besides the one in the hand: the ball you curl into, the grapple hook
    function editLinkedSkin(key, base) {
      const cur = val(key) && W.skin(key, val(key));
      if (cur) return editSkin(cur, scr);
      const id = CharRig.uniqueId(FILE, draft.id + '_' + base);
      editSkin({ id, kind: key, name: (draft.name || draft.id) + ' ' + base.replace('_', ' '), prims: clone((eff()[key === 'ballSkin' ? 'ballPrims' : 'hookPrims']) || [CharRig.newPrim(key === 'ballSkin' ? 'sphere' : 'cone', { id: 'shape1', pos: [0, 0, 0], size: key === 'ballSkin' ? [1, 1, 1] : [0.16, 0.2, 0.16] })]) }, scr, true);
      draft[key] = id;
    }
    function editExtraModel(key, title) {
      const cur = (draft[key] && draft[key].length) ? draft[key] : (eff()[key] || []);
      openModel({ id: draft.id + '_' + key, name: title, prims: clone(cur) }, title + ' — ' + (draft.name || draft.id), null, async (p) => { draft[key] = clone(p.prims); await save(); });
    }
    function editModel() {
      const w = effWeapon();
      if (w.type === 'shield') { const sk = W.shieldFor(w); if (sk) return editSkin(sk, scr); }   // a shield's model IS its shield skin
      const prims = (draft.prims && draft.prims.length) ? draft.prims : clone(modelPrims(w));
      const part = { id: draft.id, name: draft.name, prims: clone(prims) };
      openModel(part, 'Weapon model — ' + (draft.name || draft.id), null, async (p) => { draft.prims = clone(p.prims); if (draft.gun) delete draft.gun; await save(); });
    }
    async function makePickupTile() {
      const src = TileStore.get('collect_weapon_heavy_bazooka') || TileStore.get('collect_apple'); const t = clone(src);
      t.name = TileStore.uniqueName('collect_weapon_' + draft.id); t.data.label = (draft.name || draft.id) + ' (pickup)';
      t.data.metadata = Object.assign({}, t.data.metadata, { kind: 'collectible', collectType: 'weapon', weaponId: draft.id }); delete t.data.metadata.effects;
      const r = await TileStore.save(t); A.toast('Tile "' + t.name + '" added to group ' + t.group + where(r), 4000);
    }
    async function makeAmmoTile() {
      const src = TileStore.get('collect_ammo_arrow') || TileStore.get('collect_apple'); const t = clone(src); const at = draft.ammoType || draft.id;
      t.name = TileStore.uniqueName('collect_ammo_' + at); t.data.label = at + ' ammo';
      t.data.metadata = Object.assign({}, t.data.metadata, { kind: 'collectible', collectType: 'ammo', ammoType: at, amount: Math.max(1, Math.round((Number(val('capacity')) || 10) / 2)) }); delete t.data.metadata.effects;
      const r = await TileStore.save(t); A.toast('Tile "' + t.name + '" added' + where(r), 4000);
    }
    scr = editorScreen('Weapon editor', { items, dirty, save, enter: refreshPreview });
    return scr;
  });

  // ================================================================== TILE EDITOR
  A.registerScreen('tileedit', (params) => {
    const draft = clone(TileStore.get(params.name));
    let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    const D = draft.data, meta = () => (D.metadata = D.metadata || {});
    const proj = () => ((meta().effects = meta().effects || {}).projectile);
    const col = (c) => TileStore.hex(c);
    const refreshPreview = () => previewPrims(TileStore.toPrims(draft).prims, D.label);
    const rows = [];
    async function save() { const r = await TileStore.save(draft); saved = JSON.stringify(draft); A.toast('Saved tile "' + draft.name + '"' + (r === 'file' ? ' → data/tiles.json' : ' (browser storage — run tools/devserver.py or ⬇ Export tiles.json)'), 3800); scr.refill(true); }
    // plain blocks are drawn from the tile colour on the map: keep it in step with the first part's colour
    function syncTileColour() { const q = (D.parts || [])[0]; if (q && typeof q.color === 'number') { D.color = q.color; D.hex = col(q.color); } }
    function strip(op, done) {
      const n = window.PerfTools.onTile(draft, window.PerfTools[op]);
      if (!n) return A.toast('Nothing to change on this tile'); A.toast(n + ' ' + done + ' - press Save tile to keep it'); refreshPreview(); scr.refill(true);
    }
    function editShape() {
      const { prims, keep } = TileStore.toPrims(draft);
      openModel({ id: draft.name, name: D.label || draft.name, prims }, 'Tile shape — ' + draft.name, null, async (p) => { D.parts = TileStore.fromPrims(p.prims, keep); syncTileColour(); await save(); refreshPreview(); });
    }
    const flag = (k, label) => ({ kind: 'toggle', label, get: () => !!D[k], set: (v) => { D[k] = v; } });
    const dim = (k) => ({ kind: 'num', label: 'Size ' + k.toUpperCase(), get: () => D.dimensions3d[k], set: (v) => { D.dimensions3d[k] = v; }, step: 0.05, min: 0.05, max: 8 });
    function items() {
      const it = [{ kind: 'header', label: (D.label || draft.name) + (dirty() ? '  •  unsaved' : '') + '  (' + draft.name + ')' },
        { kind: 'text', label: 'Label', get: () => D.label || '', set: (v) => { D.label = String(v); } },
        { kind: 'choice', label: 'Group (picker tab)', get: () => draft.group, options: () => TileStore.groups().map(g => ({ v: g, l: g })), set: (v) => { draft.group = v; } },
        { kind: 'color', label: 'Colour', get: () => col(D.color), set: (v) => { const was = D.color, nc = TileStore.num(v); (D.parts || []).forEach(q => { if (q && (q.color === was || (D.parts.length === 1))) q.color = nc; }); D.color = nc; D.hex = v; } },
        dim('x'), dim('y'), dim('z'),
        flag('solid', 'Solid'), flag('climbable', 'Climbable'), flag('liquid', 'Liquid'), flag('glass', 'Glass'), flag('scenery', 'Scenery only'), flag('door', 'Door'),
        { kind: 'action', label: '🎨 Edit 3D shape (' + (D.parts || []).length + ' parts)', onSelect: editShape },
        { kind: 'action', label: '🧽 Remove all textures (faster)', onSelect: () => strip('removeTextures', 'textures removed') },
        { kind: 'action', label: '⬛ Turn edited meshes into plain boxes', onSelect: () => strip('simplifyMeshes', 'meshes turned into boxes') }];
      const m = meta(), p = proj();
      it.push({ kind: 'header', label: 'Projectile emitter (traps / guns)' });
      it.push({ kind: 'toggle', label: 'Emits projectiles', get: () => !!p, set: (v) => { const ef = (m.effects = m.effects || {}); if (v) ef.projectile = ef.projectile || { damage: 20, emitRate: 2.6, speed: 19, lifeOfProjectile: 1.8, maxProjectilesAllowed: 1, label: D.label || draft.name }; else delete ef.projectile; scr.refill(true); } });
      if (p) {
        const pn = (k, label, o) => Object.assign({ kind: 'num', label, get: () => Number(p[k]) || 0, set: (v) => { p[k] = v; }, step: 1 }, o || {});
        it.push(pn('damage', 'Damage', { min: 0, max: 500, dec: 0 }), pn('emitRate', 'Emit rate (seconds between shots)', { min: 0.1, max: 60, step: 0.1, dec: 1 }), pn('speed', 'Projectile speed', { min: 1, max: 100, dec: 0 }),
          pn('lifeOfProjectile', 'Life of projectile (s, then removed)', { min: 0.2, max: 30, step: 0.1, dec: 1 }), pn('maxProjectilesAllowed', 'Max projectiles alive (default 1)', { min: 1, max: 50, dec: 0 }));
        if (!m.trap) it.push({ kind: 'info', label: 'Tip', get: () => 'Traps use metadata.trap = arrow_trap to fire' });
      }
      if (window.InventoryEngine) {
        const ID = InventoryEngine.data, ks = (o) => [{ v: '', l: '— choose —' }].concat(Object.keys(o).map(k => ({ v: k, l: (o[k].name || k) + ' (' + k + ')' })));
        it.push({ kind: 'header', label: 'Interaction (Fire next to it on the map)' });
        it.push({ kind: 'choice', label: 'Opens', get: () => m.interact || '', options: [{ v: '', l: 'nothing' }, { v: 'chest', l: 'a chest' }, { v: 'shop', l: 'a shop (shopkeeper)' }, { v: 'craft', l: 'a craft machine' }, { v: 'quest', l: 'a quest giver' }, { v: 'switch', l: 'a switch (players flip it)' }],
          set: (v) => { if (v) { m.interact = v; m.kind = 'interactable'; } else { delete m.interact; delete m.shop; delete m.craft; delete m.giver; if (m.kind === 'interactable') m.kind = 'block'; } scr.refill(true); } });
        if (m.interact === 'shop') it.push({ kind: 'choice', label: 'Shop', get: () => m.shop || '', options: () => ks(ID.shops), set: (v) => { m.shop = v; const t = new Set(m.tags || []); t.add('shopkeeper'); m.tags = [...t]; } });
        if (m.interact === 'craft') it.push({ kind: 'choice', label: 'Machine', get: () => m.craft || '', options: () => ks(ID.crafts), set: (v) => { m.craft = v; } });
        if (m.interact === 'quest') it.push({ kind: 'choice', label: 'Quest giver', get: () => m.giver || '', options: () => ks(ID.quests), set: (v) => { m.giver = v; const t = new Set(m.tags || []); t.add('questgiver'); m.tags = [...t]; } });
      }
      it.push({ kind: 'header', label: 'Spells & damage' });
      it.push({ kind: 'toggle', label: 'Breakable (any damaging spell destroys it)', get: () => !!m.breakable, set: (v) => { if (v) m.breakable = true; else delete m.breakable; } });
      it.push({ kind: 'toggle', label: 'Burnable (fire spells destroy it)', get: () => !!m.burnable, set: (v) => { if (v) m.burnable = true; else delete m.burnable; } });
      it.push({ kind: 'toggle', label: 'Switch (spells toggle it, opening doors / gates)', get: () => !!m.switch, set: (v) => { if (v) m.switch = true; else delete m.switch; } });
      it.push({ kind: 'header', label: 'Pickup' });
      it.push({ kind: 'choice', label: 'Collect gives', get: () => (m.collectType === 'weapon' || m.collectType === 'ammo' ? m.collectType : 'other'), options: [{ v: 'other', l: 'normal / none' }, { v: 'weapon', l: 'a weapon' }, { v: 'ammo', l: 'ammo' }], set: (v) => { if (v === 'other') { if (m.collectType === 'weapon' || m.collectType === 'ammo') delete m.collectType; } else { m.collectType = v; m.kind = 'collectible'; D.isCollectible = true; } scr.refill(true); } });
      if (m.collectType === 'weapon') it.push({ kind: 'choice', label: 'Weapon', get: () => m.weaponId || '', options: () => W.weaponList().map(x => ({ v: x.id, l: x.name || x.id, prims: modelPrims(W.get(x.id)), key: 'w' + x.id })), set: (v) => { m.weaponId = v; } });
      if (m.collectType === 'ammo') it.push({ kind: 'text', label: 'Ammo type', get: () => m.ammoType || '', set: (v) => { m.ammoType = String(v); } }, { kind: 'num', label: 'Amount', get: () => Number(m.amount) || 1, set: (v) => { m.amount = v; }, min: 1, max: 999, step: 1, dec: 0 });
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save tile', onSelect: save }, { kind: 'action', label: '⬇ Export tiles.json', onSelect: () => TileStore.exportFile() });
      return it;
    }
    void rows;
    scr = editorScreen('Tile editor', { items, dirty, save, enter: refreshPreview });
    return scr;
  });
})();
