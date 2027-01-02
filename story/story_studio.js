/* Character Studio > Statuses and Scenes (update 43). Data: data/statuses.json, data/scenes.json. */
(() => {
  const A = window.CharStudio && CharStudio.api, S = window.StoryGame, E = window.Effects;
  if (!A || !A.editorScreen || !S) return;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item';
  const uid = (list, base) => { const b = slug(base); let id = b, i = 2; while (list.some(x => x.id === id)) id = b + '_' + i++; return id; };
  const head = (label) => ({ kind: 'header', label });
  const act = (label, onSelect) => ({ kind: 'action', label, onSelect });
  const info = (label) => ({ kind: 'info', label });
  const txt = (label, o, k) => ({ kind: 'text', label, get: () => o[k] || '', set: (v) => { o[k] = String(v); } });
  const spellOpts = () => [{ v: '', l: '(none)' }].concat((window.SpellEngine ? SpellEngine.list() : []).map(s => ({ v: s.id, l: s.name || s.id })));

  const KIND = {
    statuses: { label: 'Statuses', icon: '☠️', list: () => E.all(), one: 'Status', make: (name, id) => ({ id, name, desc: '', icon: '✨', turns: 3, every: 2, visual: '', code: 'hp -5' }), lines: 'code', sub: (x) => x.turns ? x.turns + ' turns' : 'until removed' },
    scenes: { label: 'Scenes', icon: '🎬', list: () => S.scenes(), one: 'Scene', make: (name, id) => ({ id, name, once: true, script: 'say "Elder" "Something has changed..."' }), lines: 'script', sub: (x) => (x.once === false ? 'can repeat' : 'plays once') },
  };
  const saved = {};   // taken at the first look, after the data files have loaded
  const dirty = (k) => { const now = JSON.stringify(KIND[k].list()); if (saved[k] === undefined) saved[k] = now; return now !== saved[k]; };
  const save = async (k) => { const r = await S.save(k); saved[k] = JSON.stringify(KIND[k].list()); A.toast('Saved' + (r === 'file' ? ' → data/' + k + '.json' : ' (browser storage: run tools/devserver.py to write the file, or ⬇ Export)'), 3600); };

  // the lines of a status or scene, one row each
  const linesOf = (x, f) => (x[f] === '' ? [] : String(x[f]).split('\n'));
  const HELP = {
    code: ['hp -10, hp +20, mp -5, damage 12 fire, heal 15  (every turn)', 'modstr -50%, modspd +25%, moddef -3, modeva +10  (while it lasts)', 'skipturn, confuse, addstatus <id>, remstatus <id,id>, say "text"', 'if <query> then <line> else <line>, or any query code'],
    script: ['say "Name" "Words"   wait 1', 'camera group rocks   camera <x> <y> <z>   camera reset', 'explode group rocks   remove <x> <y> <z> [x2 y2 z2]', 'open <x> <y> <z>   place <tile> <x> <y> <z>   walk player <x> <z>', ':label, jump label, exit, if <query> then <line>, or any query code'],
  };

  for (const [k, K] of Object.entries(KIND)) {
    const screen = k + 'edit';
    A.registerTab(k, {
      label: K.label,
      cards() { return K.list().map(x => ({ kind: 'card', id: x.id, label: x.name, sub: K.sub(x), icon: x.icon || K.icon, data: x })).concat([{ kind: 'card', id: 'new', label: '+ New', sub: K.one.toLowerCase(), icon: '➕', isNew: true }]); },
      focus(card, scr, el) { A.clearPreview(); el.textContent = card.data ? card.data.desc || card.label : 'Create a ' + K.one.toLowerCase(); },
      choose(card) { if (!card.isNew) return A.go(screen, { id: card.id }); A.prompt(K.one + ' name', '', (n) => { if (!n) return; const x = K.make(n, uid(K.list(), n)); K.list().push(x); save(k).then(() => A.go(screen, { id: x.id })); }); },
      edit(card) { if (card.data) A.go(screen, { id: card.id }); },
      copy(card, scr) { if (!card.data) return; const c = clone(card.data); c.id = uid(K.list(), c.id + '_copy'); c.name += ' copy'; K.list().push(c); save(k).then(() => scr.refresh()); },
      del(card, scr) { if (!card.data) return; A.confirmModal('Delete "' + card.label + '"?', () => { const l = K.list(); l.splice(l.findIndex(x => x.id === card.id), 1); save(k).then(() => scr.refresh()); }); },
    });
    A.registerScreen(screen, (params) => {
      let scr;
      const refill = () => scr.refill(true);
      function rows() {
        const x = K.list().find(o => o.id === params.id); if (!x) return [head('Deleted')];
        const f = K.lines, ls = linesOf(x, f), put = (l) => { x[f] = l.join('\n'); };
        const it = [head(x.name + (dirty(k) ? '  •  unsaved' : '')), info('Id (used in code): ' + x.id), txt('Name', x, 'name')];
        if (k === 'statuses') it.push(txt('Description', x, 'desc'), txt('Icon', x, 'icon'),
          { kind: 'num', label: 'Turns (0 = until removed)', get: () => x.turns, set: (v) => { x.turns = v; }, min: 0, max: 99, step: 1 },
          { kind: 'num', label: 'Seconds per turn in real time', get: () => x.every, set: (v) => { x.every = v; }, min: 0.5, max: 60, step: 0.5, dec: 1 },
          { kind: 'choice', label: 'Visual (a spell from the studio)', options: spellOpts, get: () => x.visual, set: (v) => { x.visual = v; } });
        else it.push({ kind: 'toggle', label: 'Only plays once', get: () => x.once !== false, set: (v) => { x.once = v; } });
        it.push(head(k === 'statuses' ? 'Code, run every turn' : 'Script, top to bottom'));
        ls.forEach((line, i) => it.push({ kind: 'text', label: (i + 1) + '.', get: () => linesOf(x, f)[i] || '', set: (v) => { const l = linesOf(x, f); if (String(v).trim()) l[i] = String(v); else l.splice(i, 1); put(l); refill(); } }));
        it.push(act('➕ Add a line', () => A.prompt('New line', '', (v) => { if (!v) return; put(linesOf(x, f).concat(v)); refill(); })));
        if (ls.length) it.push(act('✖ Remove the last line', () => { put(ls.slice(0, -1)); refill(); }));
        if (k === 'statuses') { const bad = E.lint(x.code); it.push(head(bad.length ? 'Problems' : 'No problems found')); bad.forEach(p => it.push(info('Line ' + p.row + ': ' + p.msg))); }
        it.push(head('Words you can use (clear a line to delete it)'), ...HELP[f].map(info));
        if (k === 'scenes') it.push(head('How to start it'), info('Quest reward script: scene play ' + x.id), info('Or pick it on a switch ("Plays scene" in the L3 menu)'));
        it.push(head('Actions'), act('💾 Save', () => save(k)), act('⬇ Export ' + k + '.json', () => S.exportFile(k)));
        return it;
      }
      scr = A.editorScreen(K.one + ' editor', { items: rows, dirty: () => dirty(k), save: () => save(k), enter: () => A.clearPreview() });
      return scr;
    });
  }
})();
