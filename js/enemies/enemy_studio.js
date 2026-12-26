/* Character Studio > Enemies, Behaviours, Moves (update 42). Data: data/enemies.json. */
(() => {
  const A = window.CharStudio && CharStudio.api, G = window.EnemyGame, L = window.EnemyLogic;
  if (!A || !A.editorScreen || !G) return;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const D = () => G.data();
  const uid = (list, base) => { const b = L.slug(base); let id = b, i = 2; while (list.some(x => x.id === id)) id = b + '_' + i++; return id; };
  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  let saved = JSON.stringify(D());
  const dirty = () => JSON.stringify(D()) !== saved;
  const save = async () => { const r = await G.save(); saved = JSON.stringify(D()); A.toast('Saved' + (r === 'file' ? ' → data/enemies.json' : ' (browser storage — run tools/devserver.py to write the file, or ⬇ Export)'), 3600); };
  const footer = (extra) => [{ kind: 'header', label: 'Actions' }, ...(extra || []), { kind: 'action', label: '💾 Save', onSelect: () => save() }, { kind: 'action', label: '⬇ Export enemies.json', onSelect: () => G.exportFile() }];

  // ---- choices
  const itemOpts = () => { const d = (window.InventoryEngine && InventoryEngine.data) || { items: [], foods: [] }; return [{ v: '', l: '(none)' }].concat([...(d.items || []), ...(d.foods || [])].map(i => ({ v: i.id, l: (i.icon || '') + ' ' + i.name }))); };
  const modelOpts = () => (window.AnimalEngine ? AnimalEngine.modelChoices() : []).concat((window.TileStore ? TileStore.all() : []).map(t => ({ v: 'tile:' + t.name, l: 'Tile: ' + ((t.data && t.data.label) || t.name) })));
  const elementOpts = L.ELEMENTS.map(v => ({ v, l: v ? cap(v) : '(none)' }));
  const spellOpts = () => [{ v: '', l: '(none)' }].concat((window.SpellEngine ? SpellEngine.list() : []).map(s => ({ v: s.id, l: s.name || s.id })));
  const rigOf = (model) => { const c = !String(model || '').startsWith('tile:') && window.AnimalEngine ? AnimalEngine.resolve(model).cfg : null; return c ? c.skeleton || 'humanoid' : ''; };
  // procedural animations work on everything; rig animations need a matching skeleton
  const animOpts = (skeleton) => [{ v: '', l: '(default)' }].concat(L.PROC_ANIMS.map(v => ({ v, l: cap(v) })), (window.CharRig && skeleton !== '' ? CharRig.listAnimations(skeleton || undefined) : []).map(a => ({ v: a.id, l: (a.name || a.id) + ' (' + a.skeleton + ')' })));
  const preview = (model) => { if (!String(model).startsWith('tile:') && window.AnimalEngine) { const cfg = AnimalEngine.resolve(model).cfg; if (cfg) return A.setPreview(clone(cfg)); } A.clearPreview(); };

  // ---- small row builders
  const num = (label, o, k, min, max, step) => ({ kind: 'num', label, get: () => Number(o[k]) || 0, set: (v) => { o[k] = v; }, min, max, step: step || 1, dec: step && step < 1 ? 1 : 0 });
  const txt = (label, o, k) => ({ kind: 'text', label, get: () => o[k] || '', set: (v) => { o[k] = String(v); } });
  const choice = (label, options, get, set) => ({ kind: 'choice', label, options, get, set });
  const act = (label, onSelect, more) => Object.assign({ kind: 'action', label, onSelect }, more || {});
  const head = (label) => ({ kind: 'header', label });
  const move = (list, i, d) => { const j = i + d; if (j < 0 || j >= list.length) return false; [list[i], list[j]] = [list[j], list[i]]; return true; };

  // ------------------------------------------------------------------ tabs
  function tab(key, label, list, icon, sub, screen, make, remove, extraCards) {
    A.registerTab(key, {
      label,
      cards() { return list().map(x => ({ kind: 'card', id: x.id, label: x.name, sub: sub(x), icon, data: x })).concat([{ kind: 'card', id: 'new', label: '+ New', sub: label.toLowerCase(), icon: '➕', isNew: true }], extraCards || []); },
      focus(card, scr, info) { if (card.data && card.data.model) preview(card.data.model); else A.clearPreview(); info.textContent = card.data ? card.data.desc || card.label : card.sub || ''; },
      choose(card, scr) {
        if (card.run) return card.run();
        if (!card.isNew) return A.go(screen, { id: card.id });
        A.prompt('Name', '', (n) => { if (!n) return; const x = make(n, uid(list(), n)); list().push(x); save().then(() => A.go(screen, { id: x.id })); });
      },
      edit(card) { if (card.data) A.go(screen, { id: card.id }); },
      copy(card, scr) { if (!card.data) return; const c = clone(card.data); c.id = uid(list(), c.id + '_copy'); c.name += ' copy'; list().push(c); save().then(() => scr.refresh()); },
      del(card, scr) { if (!card.data) return; A.confirmModal('Delete "' + card.label + '"?', () => { remove(card.id); save().then(() => scr.refresh()); }); },
    });
  }
  const drop = (list, id) => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); };
  tab('enemies', 'Enemies', () => D().enemies, '👾', (e) => 'Lv ' + e.level + ' ' + e.type + ' • ' + e.stats.hp + ' HP', 'enemyedit',
    (name, id) => L.normEnemy({ id, name, model: 'sheep', moves: ['strike'], behaviours: ['basic'] }), (id) => drop(D().enemies, id));
  tab('behaviours', 'Behaviours', () => D().behaviours, '🧠', (b) => 'used by ' + D().enemies.filter(e => e.behaviours.includes(b.id)).length, 'behaviouredit',
    (name, id) => L.normBehaviour({ id, name, script: 'find nearest\nattack' }), (id) => { drop(D().behaviours, id); D().enemies.forEach(e => { e.behaviours = e.behaviours.filter(x => x !== id); }); });
  tab('enemymoves', 'Enemy moves', () => D().moves, '💥', (m) => m.kind + ' • ' + m.mpCost + ' MP', 'moveedit',
    (name, id) => L.normMove({ id, name }), (id) => { drop(D().moves, id); D().enemies.forEach(e => { e.moves = e.moves.filter(x => x !== id); }); });

  // ------------------------------------------------------------------ enemy
  A.registerScreen('enemyedit', (params) => {
    let scr;
    const e = () => G.def(params.id);
    const refill = () => scr.refill(true);
    function rows() {
      const d = e(); if (!d) return [head('Deleted')];
      const it = [head(d.name + (dirty() ? '  •  unsaved' : '')), txt('Name', d, 'name'), txt('Description', d, 'desc'), txt('Type', d, 'type'),
        num('Level', d, 'level', 1, 99), num('Experience given', d, 'exp', 0, 9999, 5),
        choice('Model', modelOpts, () => d.model, (v) => { d.model = v; preview(v); }), num('Size', d, 'scale', 0.2, 6, 0.1),
        choice('Element', elementOpts, () => d.element, (v) => { d.element = v; }),
        head('Stats'), num('HP', d.stats, 'hp', 1, 9999, 5), num('MP', d.stats, 'mp', 0, 999, 5), num('Speed (shorter wait)', d.stats, 'speed', 1, 40), num('Attack', d.stats, 'attack', 0, 999),
        num('Defence', d.stats, 'defence', 0, 999), num('Evasion %', d.stats, 'evasion', 0, 90),
        { kind: 'info', label: 'Waits between moves', get: () => L.waitTime(d.stats.speed) + ' s' },
        num('Sight (tiles)', d, 'sight', 1, 60), num('Respawns after (s, 0 = never)', d, 'respawn', 0, 600, 5)];
      for (const [key, label] of [['weak', 'Weak to (x1.5)'], ['resist', 'Resists (x0.5)']]) {
        it.push(head(label));
        for (const el of L.ELEMENTS.slice(1)) it.push({ kind: 'toggle', label: cap(el), get: () => d[key].includes(el), set: (v) => { d[key] = d[key].filter(x => x !== el); if (v) d[key].push(el); } });
      }
      it.push(head('Battles and movement'),
        choice('Fights', [{ v: '', l: 'in real time' }, { v: 'turns', l: 'turn based (two sides)' }, { v: 'tactics', l: 'tactics (on the tiles)' }], () => d.battle || '', (v) => { d.battle = v; }),
        num('Tiles it moves in a tactics turn', d, 'move', 1, 12), num('Jumps up (tiles)', d, 'jump', 0, 4),
        ...[['swim', 'Can swim'], ['climb', 'Can climb'], ['fly', 'Can fly']].map(([k, l]) => ({ kind: 'toggle', label: l, get: () => !!d[k], set: (v) => { d[k] = v; } })));
      it.push(head('Behaviours (tried from the top)'));
      d.behaviours.forEach((id, i) => it.push(choice((i + 1) + '.', D().behaviours.map(b => ({ v: b.id, l: b.name })), () => d.behaviours[i], (v) => { d.behaviours[i] = v; }),
        act('   ▲ move up', () => { move(d.behaviours, i, -1); refill(); }), act('   ✎ open', () => A.go('behaviouredit', { id })), act('   ✖ remove', () => { d.behaviours.splice(i, 1); refill(); })));
      it.push(act('➕ Add a behaviour', () => { const b = D().behaviours[0]; if (b) { d.behaviours.push(b.id); refill(); } }));
      it.push(head('Moves'));
      for (const m of D().moves) it.push({ kind: 'toggle', label: m.name + ' (' + m.kind + ', ' + m.mpCost + ' MP)', get: () => d.moves.includes(m.id), set: (v) => { d.moves = d.moves.filter(x => x !== m.id); if (v) d.moves.push(m.id); } });
      it.push(head('Loot'));
      d.loot.forEach((l, i) => it.push(choice('Item', itemOpts, () => l.item, (v) => { l.item = v; }), num('   how many', l, 'count', 1, 99), num('   chance %', l, 'chance', 0, 100, 5), act('   ✖ remove', () => { d.loot.splice(i, 1); refill(); })));
      it.push(act('➕ Add loot', () => { d.loot.push({ item: (itemOpts()[1] || {}).v || 'apple', count: 1, chance: 100 }); refill(); }));
      it.push(head('Cure items it carries'));
      d.items.forEach((l, i) => it.push(choice('Item', itemOpts, () => l.item, (v) => { l.item = v; }), num('   how many', l, 'count', 1, 99), num('   restores HP', l, 'hp', 1, 999, 5), act('   ✖ remove', () => { d.items.splice(i, 1); refill(); })));
      it.push(act('➕ Add a cure item', () => { d.items.push({ item: (itemOpts()[1] || {}).v || 'apple', count: 1, hp: 30 }); refill(); }));
      it.push(head('Animations'));
      for (const [k, l] of [['idle', 'Standing'], ['walk', 'Moving'], ['hurt', 'Hurt'], ['die', 'Dying']]) it.push(choice(l, () => animOpts(rigOf(d.model)), () => d.anims[k], (v) => { d.anims[k] = v; }));
      it.push(head('Path (tiles from where it appears; empty = set it on the map)'));
      d.path.forEach((p, i) => it.push(num('Point ' + (i + 1) + '  X', p, 'x', -40, 40), num('             Z', p, 'z', -40, 40), act('   ✖ remove', () => { d.path.splice(i, 1); refill(); })));
      it.push(act('➕ Add a path point', () => { const last = d.path[d.path.length - 1]; d.path.push(last ? { x: last.x + 3, z: last.z } : { x: 0, z: 0 }); refill(); }));
      return it.concat(footer([act('👾 Use this one when placing the Enemy tile', () => { G.setPlaceId(d.id); A.toast('Edit mode: the 👾 Enemy tile now places ' + d.name, 3600); })]));
    }
    scr = A.editorScreen('Enemy editor', { items: rows, dirty, save, enter: () => e() && preview(e().model) });
    return scr;
  });

  // ------------------------------------------------------------------ move
  A.registerScreen('moveedit', (params) => {
    let scr;
    const refill = () => scr.refill(true);
    function rows() {
      const m = D().moves.find(x => x.id === params.id); if (!m) return [head('Deleted')];
      const it = [head(m.name + (dirty() ? '  •  unsaved' : '')), txt('Name', m, 'name'), txt('Description', m, 'desc'),
        choice('Kind', [{ v: 'melee', l: 'Close attack' }, { v: 'spell', l: 'Spell' }, { v: 'heal', l: 'Heal itself' }], () => m.kind, (v) => { m.kind = v; if (v === 'spell' && m.range < 3) m.range = 8; refill(); }),
        num('MP cost', m, 'mpCost', 0, 999), num(m.kind === 'heal' ? 'HP restored' : m.kind === 'spell' ? 'Damage (0 = the spell\'s own)' : 'Damage (added to Attack)', m, 'power', 0, 999)];
      if (m.kind !== 'heal') it.push(num('Range (tiles)', m, 'range', 1, 30, 0.5));
      if (m.kind === 'spell') it.push(choice('Spell', spellOpts, () => m.spell, (v) => { m.spell = v; }), choice('Element', elementOpts, () => m.element, (v) => { m.element = v; }));
      it.push(head('Area and statuses'),
        choice('Area pattern', Object.keys(window.Patterns ? Patterns.PATTERNS : { single: 1 }).map(v => ({ v, l: v })), () => m.area || 'single', (v) => { m.area = v; }),
        choice('Targets', [{ v: 'single', l: 'one' }, { v: 'all', l: 'all heroes (battles)' }], () => m.target || 'single', (v) => { m.target = v; }),
        { kind: 'text', label: 'Gives statuses (e.g. poison,sleep)', get: () => [].concat(m.statuses || []).join(','), set: (v) => { m.statuses = String(v).split(',').map(x => x.trim()).filter(Boolean); } },
        { kind: 'text', label: 'Removes statuses', get: () => [].concat(m.remstatus || []).join(','), set: (v) => { m.remstatus = String(v).split(',').map(x => x.trim()).filter(Boolean); } },
        num('Status turns (0 = the status\'s own)', m, 'turns', 0, 99),
        { kind: 'text', label: 'Code on the target (lines split by ;)', get: () => m.code || '', set: (v) => { m.code = String(v); } });
      it.push(head('Animations, in order (times 0 = repeat until the action has finished)'));
      m.steps.forEach((s, i) => it.push(choice((i + 1) + '. Animation', () => animOpts(undefined).slice(1), () => s.anim, (v) => { s.anim = v; }), num('   times', s, 'times', 0, 20),
        act('   ▲ move up', () => { move(m.steps, i, -1); refill(); }), act('   ✖ remove', () => { if (m.steps.length > 1) m.steps.splice(i, 1); refill(); })));
      it.push(act('➕ Add an animation', () => { m.steps.push({ anim: 'shake', times: 1 }); refill(); }));
      return it.concat(footer());
    }
    scr = A.editorScreen('Move editor', { items: rows, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  // ------------------------------------------------------------------ behaviour
  const linesOf = (b) => (b.script === '' ? [] : b.script.split('\n'));
  const setLines = (b, ls) => { b.script = ls.join('\n'); };
  const labelsOf = (b) => Object.keys(L.parse(b.script).labels);
  A.registerScreen('behaviouredit', (params) => {
    let scr, id = params.id;
    const b = () => G.behaviour(id);
    const refill = () => scr.refill(true);
    // a new name gives a new id; every enemy and "use / become" line that pointed here is relinked
    function rename(v) {
      const x = b(); x.name = String(v) || x.name;
      const nid = uid(D().behaviours.filter(o => o !== x), x.name), old = x.id; if (nid === old) return;
      x.id = nid; id = nid; params.id = nid;
      D().enemies.forEach(e => { e.behaviours = e.behaviours.map(k => (k === old ? nid : k)); });
      D().behaviours.forEach(o => { o.script = o.script.replace(new RegExp('\\b(use|load|become)([ \\t]+)' + old + '(?![\\w])', 'g'), (m, w, sp) => w + sp + nid); });
    }
    function rows() {
      const x = b(); if (!x) return [head('Deleted')];
      const issues = L.lint(x.script, D().behaviours.map(o => o.id));
      const it = [head(x.name + (dirty() ? '  •  unsaved' : '')), { kind: 'text', label: 'Name', get: () => x.name, set: (v) => { rename(v); refill(); } }, txt('Description', x, 'desc'),
        head('Lines (read top to bottom; the first action that works ends the turn)')];
      linesOf(x).forEach((line, i) => it.push(act((i + 1) + '.  ' + (line || '(empty)'), () => A.go('behline', { id, line: i }))));
      it.push(act('➕ Add a line', () => { const ls = linesOf(x); ls.push('attack'); setLines(x, ls); A.go('behline', { id, line: ls.length - 1 }); }));
      it.push(head(issues.length ? 'Problems' : 'No problems found'));
      issues.forEach(p => it.push({ kind: 'info', label: 'Line ' + p.row + ': ' + p.msg }));
      it.push(head('Used by'));
      it.push({ kind: 'info', label: D().enemies.filter(e => e.behaviours.includes(x.id)).map(e => e.name).join(', ') || 'no enemy yet (add it in the enemy editor)' });
      return it.concat(footer());
    }
    scr = A.editorScreen('Behaviour editor', { items: rows, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });

  const CONDS = ['', 'self hppct < 50', 'self hppct < 25', 'self mp >= 10', 'self has cure', 'self can cast', 'self can attack', 'self turns > 3', 'target distance <= 3', 'target hppct < 40',
    'hero level - self level > 10', 'self level - hero level > 10', 'rand 100 < 30'];
  const ACTS = ['attack', 'attack now', 'cast random', 'cure', 'cure spell', 'cure item', 'flee', 'approach', 'wander', 'wait 2', 'find nearest', 'find weakest', 'say "Grr!"', 'next', 'exit', 'skip 1'];
  A.registerScreen('behline', (params) => {
    let scr, at = params.line;
    const b = () => G.behaviour(params.id);
    const text = () => linesOf(b())[at] || '';
    const put = (v) => { const ls = linesOf(b()); ls[at] = String(v); setLines(b(), ls); };
    const split = () => { const m = /^\s*if\s+(.*?)\s+then\s+(.*)$/i.exec(text()); return m ? { cond: m[1], act: m[2] } : { cond: '', act: text().trim() }; };
    const join = (c, a) => put(c ? 'if ' + c + ' then ' + a : a);
    const opts = (list, cur, none) => (list.includes(cur) ? list : list.concat([cur])).map(v => ({ v, l: v || none }));
    function rows() {
      const x = b(); if (!x || at >= linesOf(x).length) return [head('Deleted'), act('Back', () => A.back())];
      const labels = labelsOf(x), others = D().behaviours;
      const actions = () => ACTS.concat(labels.map(l => 'jump ' + l), others.flatMap(o => ['use ' + o.id, 'become ' + o.id]));
      const it = [head(x.name + ': line ' + (at + 1) + ' of ' + linesOf(x).length),
        { kind: 'text', label: 'Line', get: text, set: (v) => { put(v); scr.refill(true); } },
        choice('Only if', () => opts(CONDS, split().cond, '(always)'), () => split().cond, (v) => { join(v, split().act || 'attack'); scr.refill(true); }),
        choice('Then', () => opts(actions(), split().act, '(nothing)'), () => split().act, (v) => { join(split().cond, v); scr.refill(true); }),
        act('🏷 Make this a label (a place to jump to)', () => A.prompt('Label name', 'panic', (n) => { if (n) { put(':' + L.slug(n)); scr.refill(true); } })),
        head('Arrange'),
        act('▲ Move up', () => { const ls = linesOf(x); if (move(ls, at, -1)) { at--; setLines(x, ls); params.line = at; } scr.refill(true); }),
        act('▼ Move down', () => { const ls = linesOf(x); if (move(ls, at, 1)) { at++; setLines(x, ls); params.line = at; } scr.refill(true); }),
        act('➕ Insert a line above', () => { const ls = linesOf(x); ls.splice(at, 0, 'attack'); setLines(x, ls); scr.refill(true); }),
        act('✖ Delete this line', () => { const ls = linesOf(x); ls.splice(at, 1); setLines(x, ls); A.back(); }),
        head('Words you can use'),
        { kind: 'info', label: 'self hp / hppct / mp / level / turns, self has cure, self has item <id>, self can attack / cast / cure' },
        { kind: 'info', label: 'hero level / hppct / distance, target found / distance / hppct / level' },
        { kind: 'info', label: 'if … then … else …, :label, jump label, skip 2, use / become <behaviour>, next, exit' }];
      L.lint(x.script, others.map(o => o.id)).filter(p => p.row === at + 1).forEach(p => it.push({ kind: 'info', label: '⚠ ' + p.msg }));
      return it;
    }
    scr = A.editorScreen('Behaviour line', { items: rows, dirty, save, enter: () => A.clearPreview() });
    return scr;
  });
})();
