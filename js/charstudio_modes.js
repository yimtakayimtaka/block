'use strict';

/* Character Studio - Modes tab: the mode editor.  Cards show every mode in data/modes.json (icons + description at the bottom).
 *   X = edit the mode, Triangle = sub menu: Square rename, Triangle delete, Circle edit, R1 clone, L1 test.
 *   "+ New mode" creates one.  In the editor every part of a mode can be changed; Test plays it and "Exit test" returns here. */
(() => {
  const A = CharStudio.api, VE = window.ViewEngine, ME = window.ModeEngine, IE = window.InventoryEngine, clone = CharRig.clone;
  if (!ME || !A.editorScreen) return;
  const where = (r) => (r === 'file' ? ' → data/modes.json' : ' (browser storage — run tools/devserver.py to write the file, or ⬇ Export)');
  const icons = (m) => ME.describe(m).slice(0, 5).map(d => d.i + ' ' + d.t).join('  ');

  A.registerTab('modes', {
    label: 'Modes',
    cards() {
      const cards = ME.list().map(m => ({ kind: 'card', id: m.id, label: m.icon + ' ' + m.name, sub: m.maxPlayers + 'P • ' + ME.fmtTime(m.timeLimit) + ' • ' + m.camera, icon: m.icon, data: m }));
      cards.push({ kind: 'card', id: 'new', label: '+ New mode', sub: 'create a play mode', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) {
      A.clearPreview();
      if (card.isNew) { info.textContent = 'Create a new play mode'; return; }
      const m = card.data;
      info.textContent = icons(m) + '  —  ' + (m.description || 'No description') + (m.rules.length ? '   Rules: ' + m.rules.map(ME.ruleText).join(', ') : '');
    },
    choose(card, scr) { if (card.isNew) return create(scr); A.go('modeedit', { id: card.id }); },
    edit(card) { if (!card.isNew) A.go('modeedit', { id: card.id }); },
    copy(card, scr) { if (!card.isNew) cloneMode(card.data, scr); },
    del(card, scr) { if (!card.isNew) deleteMode(card.data, scr); },
    menu(card, scr) {
      const m = card.data;
      return [
        { key: 'square', label: 'Rename', run: () => rename(m, scr) },
        { key: 'triangle', label: 'Delete', danger: true, run: () => deleteMode(m, scr) },
        { key: 'circle', label: 'Edit this mode', run: () => A.go('modeedit', { id: m.id }) },
        { key: 'r1', label: 'Clone', run: () => cloneMode(m, scr) },
        { key: 'l1', label: 'Test (play it)', run: () => testMode(m) },
      ];
    },
  });
  function create(scr) {
    A.prompt('New mode name', 'My Mode', async (n) => {
      if (!n) return;
      const m = ME.norm(Object.assign(clone(ME.DEFAULT), { id: IE.uniqueId(ME.list().map(x => x.id), n), name: n, level: ME.levelNames()[0] || '' }));
      await ME.upsert(m); scr.refresh(); A.go('modeedit', { id: m.id });
    });
  }
  function rename(m, scr) { A.prompt('Rename mode', m.name, async (n) => { if (!n) return; const c = clone(m); c.name = n; await ME.upsert(c); A.toast('Renamed'); scr.refresh(); }); }
  async function cloneMode(m, scr) { const c = clone(m); c.id = IE.uniqueId(ME.list().map(x => x.id), m.id + '_copy'); c.name = m.name + ' copy'; await ME.upsert(c); A.toast('Cloned as "' + c.name + '"'); scr.refresh(); }
  function deleteMode(m, scr) { A.confirmModal('Delete mode "' + m.name + '"?', async () => { await ME.remove(m.id); A.toast('Deleted'); scr.refresh(); }); }
  function testMode(m) { window.CharStudio.close(); setTimeout(() => ME.play(m.id, { test: true }), 50); }

  // ------------------------------------------------------------------ editor
  A.registerScreen('modeedit', (params) => {
    const src = ME.get(params.id);
    const draft = clone(src || ME.norm({ id: params.id }));
    let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    const refill = () => scr.refill(true);
    async function save() { Object.assign(draft, ME.norm(draft)); const r = await ME.upsert(draft); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + where(r), 3600); refill(); }
    async function test() { await save(); testMode(draft); }
    const charNames = () => [{ v: '', l: 'default look' }].concat(((StateStore.state.savedCharacters) || []).filter(c => c && c.name).map(c => ({ v: c.name, l: c.name })));
    const weaponIds = () => Object.keys(GameConfig.ITEM_DEFS || {}).filter(id => !GameConfig.ITEM_DEFS[id].editOnly);
    function items() {
      const it = [{ kind: 'header', label: draft.icon + ' ' + draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'info', label: 'Summary', get: () => icons(draft) },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Icon (emoji)', get: () => draft.icon, set: (v) => { draft.icon = String(v).slice(0, 4) || '🎮'; refill(); } },
        { kind: 'text', label: 'Description', get: () => draft.description, set: (v) => { draft.description = String(v); } },
        { kind: 'header', label: 'Level, time and view' },
        { kind: 'choice', label: 'Level', get: () => draft.level, options: [{ v: '', l: '(current level)' }].concat(ME.levelNames().map(v => ({ v, l: v }))), set: (v) => { draft.level = v; } },
        { kind: 'num', label: 'Time limit (seconds, 0 = none)', get: () => draft.timeLimit, set: (v) => { draft.timeLimit = Math.round(v); refill(); }, step: 15, dec: 0, min: 0, max: 5999 },
        window.ViewEngine
          ? { kind: 'choice', label: 'View (from views.json)', get: () => draft.view || (VE.viewForCamera(draft.camera) || {}).id || '', options: VE.list().map(v => ({ v: v.id, l: (VE.baseOf(v.base).i || '') + ' ' + v.name + (v.builtin ? '' : '  (custom)') })), set: (v) => { draft.view = v; const vw = VE.get(v); if (vw) draft.camera = vw.base; refill(); } }
          : { kind: 'choice', label: 'Camera', get: () => draft.camera, options: ME.CAMERAS.map(c => ({ v: c.v, l: c.i + ' ' + c.l })), set: (v) => { draft.camera = v; } },
        { kind: 'choice', label: 'Screen', get: () => draft.screen, options: [{ v: 'single', l: '▭ Single / same screen' }, { v: 'split', l: '◫ Split screen' }], set: (v) => { draft.screen = v; } },
        { kind: 'num', label: 'Block size (1 = normal)', get: () => draft.blockSize, set: (v) => { draft.blockSize = v; }, step: 0.25, dec: 2, min: 0.25, max: 4 },
        { kind: 'header', label: 'Players and teams' },
        { kind: 'num', label: 'Min players (human)', get: () => draft.minPlayers || 1, set: (v) => { draft.minPlayers = Math.max(1, Math.min(draft.maxPlayers, Math.round(v))); }, step: 1, dec: 0, min: 1, max: 8 },
        { kind: 'num', label: 'Max players (human)', get: () => draft.maxPlayers, set: (v) => { draft.maxPlayers = Math.round(v); if (draft.maxPlayers + draft.bots.length > 8) draft.bots = draft.bots.slice(0, 8 - draft.maxPlayers); refill(); }, step: 1, dec: 0, min: 1, max: 8 },
        { kind: 'num', label: 'Teams (0 = free for all)', get: () => draft.teams, set: (v) => { draft.teams = Math.round(v) === 1 ? 0 : Math.round(v); }, step: 1, dec: 0, min: 0, max: 4 },
        { kind: 'header', label: 'Bots' },
        { kind: 'num', label: 'Number of bots', get: () => draft.bots.length, set: (v) => { const n = Math.max(0, Math.min(8 - draft.maxPlayers, Math.round(v))); while (draft.bots.length < n) draft.bots.push({ name: 'Bot ' + (draft.bots.length + 1), character: '' }); draft.bots.length = n; refill(); }, step: 1, dec: 0, min: 0, max: 7 }];
      draft.bots.forEach((b, i) => it.push({ kind: 'choice', label: '🤖 ' + b.name + ' looks like', get: () => b.character, options: charNames(), set: (v) => { b.character = v; } }));
      it.push({ kind: 'header', label: 'Rules (the first one reached ends the match)' });
      draft.rules.forEach((r, i) => {
        it.push({ kind: 'choice', label: 'Rule ' + (i + 1), get: () => r.type, options: ME.RULES.map(x => ({ v: x.v, l: x.i + ' ' + x.l })), set: (v) => { r.type = v; } },
          { kind: 'num', label: '   target (0 = as many as you can)', get: () => r.target, set: (v) => { r.target = Math.round(v); }, step: 1, dec: 0, min: 0, max: 100000 },
          { kind: 'action', label: '   ✕ remove rule ' + (i + 1), onSelect: () => { draft.rules.splice(i, 1); refill(); } });
      });
      it.push({ kind: 'action', label: '➕ Add a rule', onSelect: () => { draft.rules.push({ type: 'coins', target: 10 }); refill(); } },
        { kind: 'header', label: 'Weapons' },
        { kind: 'toggle', label: 'Only some weapons are available', get: () => draft.weapons.length > 0, set: (v) => { draft.weapons = v ? ['punch', 'sword', 'simple_gun'].filter(id => GameConfig.ITEM_DEFS[id]) : []; refill(); } });
      if (draft.weapons.length) weaponIds().forEach(id => it.push({ kind: 'toggle', label: '   ' + (GameConfig.ITEM_DEFS[id].icon || '') + ' ' + (GameConfig.ITEM_DEFS[id].name || id), get: () => draft.weapons.includes(id), set: (v) => { const s = new Set(draft.weapons); if (v) s.add(id); else s.delete(id); draft.weapons = [...s]; } }));
      it.push({ kind: 'header', label: 'Actions' },
        { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '▶ Save and test (play this mode)', onSelect: test },
        { kind: 'action', label: '⬇ Export modes.json', onSelect: () => IE.exportFile('modes.json') });
      return it;
    }
    scr = A.editorScreen('Mode editor', { items, dirty, save, enter: () => A.clearPreview(), exit: () => { } });
    return scr;
  });
})();
