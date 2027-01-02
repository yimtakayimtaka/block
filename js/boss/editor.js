/* Boss Editor: build bosses out of moves, patterns and stages, then test-fight them with live difficulty sliders. */
(function () {
  'use strict';
  const M = window.BossModel, G = () => window.BossGame;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let root = null, draft = null, cur = '', tab = 'patterns', dirty = false, note = '', panel = null, panelTimer = 0;
  const startAt = { stage: '0' };
  const tune = { speed: 1, warn: 1, damage: 1, hp: 1, tired: 1 }, testOpts = { invincible: false, talk: false };

  const boss = () => draft.bosses.find(b => b.id === cur) || draft.bosses[0] || null;
  function touched(redraw) { dirty = true; note = ''; if (redraw !== false) render(); }
  const uniqueId = (base, list) => { let id = M.slug(base) || 'item', n = 2; while (list.some(x => x.id === id)) id = M.slug(base) + '_' + n++; return id; };

  // ------------------------------------------------------------------ lists for the drop-downs
  const models = () => (window.AnimalEngine ? AnimalEngine.modelChoices().map(c => ({ v: c.ref, l: c.label })) : []).concat((window.TileStore ? TileStore.all() : []).map(t => ({ v: 'tile:' + t.name, l: 'Block: ' + ((t.data && t.data.label) || t.name) })));
  const scenes = () => [{ v: '', l: '(none)' }].concat(window.SceneStore ? SceneStore.list().map(s => ({ v: s.id, l: s.name })) : []);
  const levels = () => [{ v: '', l: 'Current level' }].concat(['boss_arena'].concat(window.ModeEngine ? ModeEngine.levelNames().filter(l => l !== 'boss_arena') : ['arena', 'frontier']).map(l => ({ v: l, l })));
  const hurtOpts = Object.entries(M.HURT).map(([v, l]) => ({ v, l }));

  // ------------------------------------------------------------------ fields.  path = how to find the object again after a redraw
  const refs = [];
  const ref = (fn) => { refs.push(fn); return refs.length - 1; };
  const wrap = (label, inner, wide) => '<label class="bx-f' + (wide ? ' wide' : '') + '"><span>' + esc(label) + '</span>' + inner + '</label>';
  const numF = (label, obj, k, min, max, step) => wrap(label, '<input type="number" data-r="' + ref((v) => { obj[k] = Math.max(min, Math.min(max, Number(v) || 0)); }) + '" value="' + obj[k] + '" min="' + min + '" max="' + max + '" step="' + step + '">');
  const txtF = (label, obj, k, wide) => wrap(label, '<input type="text" data-r="' + ref((v) => { obj[k] = v; }) + '" value="' + esc(obj[k] || '') + '">', wide);
  const areaF = (label, obj, k, hint) => wrap(label, '<textarea rows="4" placeholder="' + esc(hint || '') + '" data-r="' + ref((v) => { obj[k] = v; }) + '">' + esc(obj[k] || '') + '</textarea>', true);
  function selF(label, obj, k, options, redraw) {
    const list = options.some(o => o.v === obj[k]) ? options : options.concat([{ v: obj[k], l: obj[k] + ' (missing)' }]);
    return wrap(label, '<select data-r="' + ref((v) => { obj[k] = v; }) + '"' + (redraw ? ' data-redraw="1"' : '') + '>' + list.map(o => '<option value="' + esc(o.v) + '"' + (o.v === obj[k] ? ' selected' : '') + '>' + esc(o.l) + '</option>').join('') + '</select>');
  }
  const btn = (label, fn, cls) => '<button class="bx-b ' + (cls || '') + '" data-b="' + ref(fn) + '">' + label + '</button>';
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
  const order = (arr, i) => btn('↑', () => { move(arr, i, -1); touched(); }) + btn('↓', () => { move(arr, i, 1); touched(); }) + btn('✕', () => { arr.splice(i, 1); touched(); }, 'red');

  // ------------------------------------------------------------------ the pattern strip: yellow = warning, red = attack, grey = recover, green outline = can be hurt
  function strip(b, id) {
    const list = M.expand(b, id); if (!list.length) return '<div class="bx-strip empty">no moves yet</div>';
    const seg = (w, cls, hurt, title) => (w > 0 ? '<i class="' + cls + (hurt !== 'none' ? ' hurt' : '') + '" style="flex:' + w.toFixed(2) + '" title="' + esc(title + (hurt !== 'none' ? ' - can be hurt: ' + M.HURT[hurt] : '')) + '"></i>' : '');
    const total = list.reduce((s, m) => s + m.warn + M.actTime(m) + m.recover, 0);
    return '<div class="bx-strip">' + list.map(m => {
      const T = M.MOVES[m.type];
      return '<div style="flex:' + (m.warn + M.actTime(m) + m.recover).toFixed(2) + '"><b>' + T.icon + '</b><span>' + seg(m.warn, 'w', m.hurtWarn, T.label + ' warning ' + m.warn + 's') + seg(M.actTime(m), 'a', m.hurtAct, T.label) + seg(m.recover, 'r', m.hurtRecover, T.label + ' recover') + '</span></div>';
    }).join('') + '</div><small>' + total.toFixed(1) + ' s at stage speed 1 · yellow = warning, red = attack, grey = recovering, green edge = can be damaged</small>';
  }

  function moveCard(b, p, m, i) {
    const head = '<div class="bx-mh">' + (m.type === 'pattern' ? '<b>🔁 Run pattern</b>' : '<b>' + M.MOVES[m.type].icon + ' ' + (i + 1) + '.</b>') ;
    const typeSel = '<select data-r="' + ref((v) => { p.steps[i] = v === 'pattern' ? M.normMove({ type: 'pattern', id: (b.patterns.find(x => x !== p) || p).id }) : M.normMove({ type: v }); }) + '" data-redraw="1">' +
      Object.entries(M.MOVES).map(([v, T]) => '<option value="' + v + '"' + (v === m.type ? ' selected' : '') + '>' + T.icon + ' ' + esc(T.label) + '</option>').join('') + '<option value="pattern"' + (m.type === 'pattern' ? ' selected' : '') + '>🔁 Another pattern</option></select>';
    const tools = '<span class="bx-sp"></span>' + order(p.steps, i) + '</div>';
    if (m.type === 'pattern') return '<div class="bx-move">' + head + typeSel + tools + '<div class="bx-grid">' + selF('Pattern', m, 'id', b.patterns.filter(x => x !== p).map(x => ({ v: x.id, l: x.name }))) + numF('Times', m, 'times', 1, 50, 1) + '</div></div>';
    const T = M.MOVES[m.type];
    let f = numF('Repeat', m, 'times', 1, 50, 1);
    for (const k in T.fields) { const d = T.fields[k]; f += numF(d[0], m, k, d[2], d[3], d[4]); }
    for (const k in T.text || {}) f += k === 'spell' ? selF(T.text[k][0], m, k, (window.SpellEngine ? SpellEngine.list() : []).map(s => ({ v: s.id, l: s.name || s.id }))) : txtF(T.text[k][0], m, k);
    for (const k in T.choices || {}) f += selF(T.choices[k][0], m, k, Object.entries(T.choices[k][2]).map(([v, l]) => ({ v, l })));
    f += numF('Warning (s)', m, 'warn', 0, 30, 0.1) + selF('Warning animation', m, 'warnAnim', M.WARN_ANIMS.map(a => ({ v: a, l: a }))) + numF('Recover (s)', m, 'recover', 0, 30, 0.1);
    f += selF('Hurt during warning', m, 'hurtWarn', hurtOpts) + selF('Hurt during attack', m, 'hurtAct', hurtOpts) + selF('Hurt while recovering', m, 'hurtRecover', hurtOpts) + txtF('Boss says', m, 'say');
    return '<div class="bx-move">' + head + typeSel + (T.dodge ? '<em>dodge: ' + esc(T.dodge.toLowerCase()) + '</em>' : '') + tools + '<div class="bx-grid">' + f + '</div></div>';
  }

  function patternsTab(b) {
    return b.patterns.map((p, pi) => '<section><div class="bx-mh">' + txtF('Pattern name', p, 'name') + '<span class="bx-sp"></span>' +
      btn('Copy', () => { const c = M.clone(p); c.name += ' (hard)'; c.id = uniqueId(c.name, b.patterns); b.patterns.push(c); touched(); }) +
      btn('Delete pattern', () => { b.patterns.splice(pi, 1); for (const s of b.stages) s.patterns = s.patterns.filter(r => r.id !== p.id); touched(); }, 'red') + '</div>' +
      strip(b, p.id) + p.steps.map((m, i) => moveCard(b, p, m, i)).join('') +
      '<div class="bx-add">' + Object.entries(M.MOVES).map(([v, T]) => btn('+ ' + T.icon + ' ' + T.label, () => { p.steps.push(M.normMove({ type: v })); touched(); })).join('') + '</div></section>').join('') +
      btn('+ New pattern', () => { const id = uniqueId('pattern', b.patterns); b.patterns.push({ id, name: 'Pattern ' + (b.patterns.length + 1), steps: [] }); touched(); }, 'green');
  }

  function stagesTab(b) {
    return b.stages.map((s, i) => '<section><div class="bx-mh"><b>Stage ' + (i + 1) + '</b><span class="bx-sp"></span>' + order(b.stages, i) + '</div><div class="bx-grid">' +
      txtF('Name', s, 'name') + numF('Speed x', s, 'speed', 0.25, 4, 0.05) + numF('Damage x', s, 'power', 0, 10, 0.1) + selF('Order', s, 'order', [{ v: 'sequence', l: 'In order' }, { v: 'random', l: 'Shuffled' }]) + txtF('Boss says on entering', s, 'say', true) +
      selF('Change model to', s, 'model', [{ v: '', l: '(keep)' }].concat(models())) + numF('New size (0 = keep)', s, 'scale', 0, 8, 0.1) + selF('Play scene', s, 'scene', scenes()) + '</div>' +
      '<h4>Patterns in this stage (repeat until the stage ends)</h4>' + s.patterns.map((r, j) => '<div class="bx-mh">' + selF('Pattern', r, 'id', b.patterns.map(p => ({ v: p.id, l: p.name })), true) + numF('Times', r, 'times', 1, 50, 1) + order(s.patterns, j) + '</div>').join('') +
      btn('+ Add pattern', () => { if (b.patterns[0]) { s.patterns.push({ id: b.patterns[0].id, times: 1 }); touched(); } }, 'green') +
      '<h4>Move on when (0 = not used)</h4><div class="bx-grid">' + numF('Health at or below %', s.until, 'hpBelow', 0, 100, 1) + numF('Seconds in this stage', s.until, 'time', 0, 3600, 5) + numF('Patterns run this many times', s.until, 'loops', 0, 100, 1) + '</div>' +
      (i === b.stages.length - 1 ? '<small>On the last stage, meeting a condition ends the battle. With none set it goes on until the boss (or you) is defeated.</small>' : '') + '</section>').join('') +
      btn('+ New stage', () => { b.stages.push(M.normStage({ patterns: b.patterns[0] ? [{ id: b.patterns[0].id }] : [] }, b.stages.length)); touched(); }, 'green');
  }

  function bossTab(b) {
    return '<section><h4>The boss</h4><div class="bx-grid">' + txtF('Name', b, 'name') + selF('Model', b, 'model', models()) + numF('Size', b, 'scale', 0.3, 8, 0.1) + numF('Health', b, 'hp', 1, 100000, 10) +
      numF('Damage from being jumped on', b, 'stompDamage', 0, 1000, 5) + numF('Damage for touching it', b, 'contact', 0, 200, 1) + numF('XP reward', b, 'exp', 0, 99999, 10) + selF('Arena for test fights', b, 'arena', levels()) + '</div>' +
      '<h4>Moving and abilities</h4><div class="bx-grid">' + wrap('Stays on its spot', btn(b.stationary ? '☑ Yes' : '☐ No', () => { b.stationary = !b.stationary; touched(); })) +
      txtF('Player abilities blocked during the fight (' + (window.MoveModel ? MoveModel.SEALABLE.join(' ') : '') + ')', b, 'blocks', true) + '</div>' +
      '<h4>Parts (other bosses that fight beside this one)</h4>' + (b.parts = b.parts || []).map((p, i) => '<div class="bx-mh">' + selF('Boss', p, 'id', draft.bosses.filter(x => x.id !== b.id).map(x => ({ v: x.id, l: x.name }))) + numF('X from the main boss', p, 'x', -40, 40, 1) + numF('Z', p, 'z', -40, 40, 1) + btn('✕', () => { b.parts.splice(i, 1); touched(); }, 'red') + '</div>').join('') +
      btn('+ Add part', () => { const o = draft.bosses.find(x => x.id !== b.id); if (o) { b.parts.push(M.normPart({ id: o.id, x: 5 })); touched(); } }, 'green') +
      '<h4>Reactions</h4>' + (b.reactions = b.reactions || []).map((r, i) => '<div class="bx-grid">' + selF('When', r, 'on', Object.entries(M.REACT_ON).map(([v, l]) => ({ v, l }))) + numF('This many times', r, 'count', 1, 50, 1) + numF('Within (s)', r, 'within', 0.5, 120, 0.5) +
        numF('Faint for (s, 0 = no)', r, 'faint', 0, 60, 0.5) + selF('Or run its pattern', r, 'run', [{ v: '', l: '(none)' }].concat(b.patterns.map(p => ({ v: p.id, l: p.name })))) + txtF('Parts: faint, hide, show or a pattern id', r, 'parts') + numF('Not again for (s)', r, 'cooldown', 0, 120, 1) + txtF('Says', r, 'say') + btn('✕ Remove reaction', () => { b.reactions.splice(i, 1); touched(); }, 'red') + '</div>').join('<hr>') +
      btn('+ Add reaction', () => { b.reactions.push(M.normReaction({})); touched(); }, 'green') +
      '<h4>How the battle ends (0 = not used)</h4><div class="bx-grid">' + numF('Player deaths before losing', b, 'lives', 0, 99, 1) + numF('Ends at boss health %', b.end, 'hpPct', 0, 99, 1) + numF('Ends after seconds', b.end, 'time', 0, 3600, 10) + '</div>' +
      '<h4>Story</h4><div class="bx-grid">' + selF('Scene before the fight', b, 'introScene', scenes()) + selF('Scene on victory', b, 'winScene', scenes()) + selF('Scene on defeat', b, 'loseScene', scenes()) +
      areaF('Talk before the fight (talk file lines)', b, 'talk', '<talk n\\So you want to fight?\\<t>') + areaF('Code to run on victory', b, 'winCode', 'one query command per line') + areaF('Code to run on defeat', b, 'loseCode', '') + '</div>' +
      '<small>Start this fight from a switch (L3 &gt; Starts boss), or with the query code <code>boss start ' + esc(b.id) + '</code> in a talk, quest or scene.</small></section>';
  }

  // ------------------------------------------------------------------ drawing
  function render() {
    if (!root) return;
    const main = root.querySelector('.bx-main'), top = main ? main.scrollTop : 0;
    refs.length = 0;
    const b = boss();
    if (b) cur = b.id;
    const side = '<aside><h2>🐲 Bosses</h2>' + draft.bosses.map(x => btn(esc(x.name), () => { cur = x.id; render(); }, 'item' + (b && x.id === b.id ? ' on' : ''))).join('') +
      '<div class="bx-add">' + btn('+ New', () => { const id = uniqueId('boss', draft.bosses); draft.bosses.push(M.normBoss({ id, name: 'New Boss', patterns: [{ id: 'attack', name: 'Attack', steps: [{ type: 'charge' }, { type: 'tired' }] }], stages: [{ patterns: ['attack'] }] })); cur = id; touched(); }, 'green') +
      btn('Duplicate', () => { if (!b) return; const c = M.clone(b); c.name += ' copy'; c.id = uniqueId(c.name, draft.bosses); draft.bosses.push(c); cur = c.id; touched(); }) +
      btn('Delete', () => { if (!b || !confirm('Delete ' + b.name + '?')) return; draft.bosses.splice(draft.bosses.indexOf(b), 1); cur = ''; touched(); }, 'red') + '</div>' +
      '<div class="bx-add">' + btn('💾 Save' + (dirty ? ' •' : ''), save, 'green') + btn('⬆ Import', importFile) + btn('⬇ Export', () => exportFile(b)) + btn('✕ Close', close) + '</div><small>' + esc(note) + '</small></aside>';
    let body = '<p>No bosses yet. Press + New.</p>';
    if (b) {
      const probs = M.problems(M.normBoss(b)).concat(M.partProblems(M.normBoss(b), draft.bosses));
      body = '<div class="bx-tabs">' + [['patterns', '1. Patterns'], ['stages', '2. Stages'], ['boss', '3. Boss and story']].map(([k, l]) => btn(l, () => { tab = k; render(); }, tab === k ? 'on' : '')).join('') +
        '<span class="bx-sp"></span>' + selF('Start at', startAt, 'stage', b.stages.map((s, i) => ({ v: String(i), l: s.name }))) + btn('▶ Test fight', test, 'go') + '</div>' +
        (probs.length ? '<div class="bx-warn">⚠ ' + probs.map(esc).join('<br>⚠ ') + '</div>' : '') +
        (tab === 'boss' ? bossTab(b) : tab === 'stages' ? stagesTab(b) : patternsTab(b));
    }
    root.innerHTML = side + '<div class="bx-main">' + body + '</div>';
    root.querySelector('.bx-main').scrollTop = top;
  }
  function onClick(e) { const t = e.target.closest('[data-b]'); if (t) { e.preventDefault(); refs[+t.dataset.b](); } }
  function onChange(e) {
    const t = e.target.closest('[data-r]'); if (!t) return;
    const before = JSON.stringify(draft);
    refs[+t.dataset.r](t.value); if (JSON.stringify(draft) !== before) dirty = true;
    // redraw after the pointer has finished, so clicking straight from a box onto a button still works
    setTimeout(() => { if (root && !root.contains(document.activeElement?.closest?.('textarea,input[type=text]'))) render(); }, t.dataset.redraw ? 0 : 160);
  }

  // ------------------------------------------------------------------ files
  async function save() {
    const data = M.normData(draft); G().setData(data);
    const where = await G().save(); dirty = false;
    note = where === 'file' ? 'Saved to data/bosses.json' : where === 'local' ? 'Saved in this browser (run tools/devserver.py to write the file)' : 'Could not save - use Export';
    render();
  }
  function exportFile(b) {
    if (!b) return;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([G().body([M.normBoss(b)])], { type: 'application/json' })); a.download = 'boss_' + b.id + '.json'; document.body.appendChild(a); a.click(); a.remove();
  }
  function importText(text) {
    let d; try { d = JSON.parse(text); } catch (e) { note = 'Not a JSON file'; render(); return false; }
    const list = d && Array.isArray(d.bosses) ? d.bosses : d && d.patterns ? [d] : null;
    if (!list) { note = 'No bosses in that file'; render(); return false; }
    for (const raw of list) { const b = M.normBoss(raw); b.id = uniqueId(b.id, draft.bosses); draft.bosses.push(b); cur = b.id; }
    note = 'Imported ' + list.length; dirty = true; render(); return true;
  }
  function importFile() {
    const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json';
    i.onchange = () => { const f = i.files[0]; if (f) f.text().then(importText); };
    i.click();
  }

  // ------------------------------------------------------------------ test fight
  async function test() {
    const b = M.normBoss(boss()); if (!b) return;
    G().setData(M.normData(draft));   // so that parts being edited are the ones that turn up
    testOpts.stage = Math.min(b.stages.length - 1, Number(startAt.stage) || 0);
    hide();
    document.getElementById('start-menu')?.classList.add('hidden');
    const st = StateStore.state;
    window.ModeEngine?.active && ModeEngine.clear();
    if (b.arena) { const r = await LevelEngine.loadLevelByName(b.arena); if (r && r.ok) st.currentLevelName = r.name;
      else if (b.arena === 'boss_arena' && window.BOSS_ARENA_FALLBACK) LevelEngine.loadWorldSnapshot(JSON.parse(JSON.stringify(window.BOSS_ARENA_FALLBACK)));   // file://
      WorldEngine.rebuildDirtyBatches(); }
    UIEngine.setScreenMode('play');
    GameplayEngine.resetPlayers();
    GameplayEngine.resetMatchStatsAndTimer(5999);
    fight(b);
    buildPanel(b);
  }
  function fight(b) {
    const p = WorldEngine.players[0];
    G().start(b, { test: true, tune: Object.assign({}, tune), invincible: testOpts.invincible, noTalk: !testOpts.talk, stage: testOpts.stage, player: p,
      onEnd: (r) => { note = (r.result === 'win' ? 'You won' : r.result === 'lose' ? 'You lost' : 'Battle ended') + ' after ' + r.time.toFixed(0) + ' s, hit ' + r.hits + ' times'; } });
  }
  function buildPanel(b) {
    panel?.remove(); note = '';
    panel = document.createElement('div'); panel.id = 'boss-test';
    const sl = (k, l, min, max) => '<label>' + l + ' <b data-v="' + k + '">' + tune[k].toFixed(2) + 'x</b><input type="range" data-k="' + k + '" min="' + min + '" max="' + max + '" step="0.05" value="' + tune[k] + '"></label>';
    panel.innerHTML = '<b>Test fight</b> <button data-a="min">–</button><div class="bt-body">' + sl('speed', 'Boss speed', 0.3, 3) + sl('warn', 'Warning time', 0.2, 3) + sl('tired', 'Tired time', 0.2, 3) + sl('damage', 'Boss damage', 0, 3) + sl('hp', 'Boss health', 0.1, 3) +
      '<label><input type="checkbox" data-k="invincible"' + (testOpts.invincible ? ' checked' : '') + '> I cannot be hurt</label><label><input type="checkbox" data-k="talk"' + (testOpts.talk ? ' checked' : '') + '> Play the talk first</label>' +
      '<div>' + b.stages.map((s, i) => '<button data-stage="' + i + '">' + esc(s.name) + '</button>').join('') + '</div><div><button data-a="restart">↻ Restart</button><button data-a="back">◀ Editor</button></div><small class="bt-info"></small></div>';
    document.body.appendChild(panel);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'wheel', 'click']) panel.addEventListener(t, e => e.stopPropagation());
    panel.addEventListener('input', (e) => {
      const k = e.target.dataset.k; if (!k) return;
      if (e.target.type === 'checkbox') { testOpts[k] = e.target.checked; const f = G().state(); if (f && k === 'invincible') f.opts.invincible = e.target.checked; return; }
      tune[k] = Number(e.target.value); panel.querySelector('[data-v="' + k + '"]').textContent = tune[k].toFixed(2) + 'x'; G().tune(k, tune[k]);
    });
    panel.addEventListener('click', (e) => {
      const t = e.target.closest('button'); if (!t) return; t.blur();
      if (t.dataset.stage !== undefined) { if (G().active()) G().skipTo(+t.dataset.stage); else { testOpts.stage = +t.dataset.stage; GameplayEngine.resetPlayers(); fight(b); } return; }
      if (t.dataset.a === 'min') { const el = panel.querySelector('.bt-body'); el.hidden = !el.hidden; }
      if (t.dataset.a === 'restart') test();
      if (t.dataset.a === 'back') stopTest();
    });
    clearInterval(panelTimer);
    panelTimer = setInterval(() => {
      if (!panel) return;
      if (StateStore.state.screen === 'menu') { stopTest(true); return; }   // left with the game's Menu button
      const f = G().state(), m = f && f.brain.move;
      panel.querySelector('.bt-info').textContent = f ? Math.floor(f.brain.time) + ' s · ' + (m ? M.MOVES[m.type].label + ' (' + f.brain.phase + ')' : '…') + ' · you were hit ' + f.hitsOnHeroes + 'x · dealt ' + Math.round(f.damaged) : note;
    }, 200);
  }
  function stopTest(toMenu) {
    clearInterval(panelTimer); panel?.remove(); panel = null;
    G().stop();
    UIEngine.setScreenMode('menu');
    if (!toMenu) { show(); render(); }
  }

  // ------------------------------------------------------------------ open / close
  const CSS = `#boss-editor{position:fixed;inset:0;z-index:99970;display:flex;background:#0b1020;color:#e2e8f0;font:13px Inter,system-ui,sans-serif}
  #boss-editor aside{width:210px;flex:none;padding:10px;background:#111827;overflow:auto;display:flex;flex-direction:column;gap:6px} #boss-editor h2{font-size:18px;font-weight:900} #boss-editor h4{font-weight:800;color:#a5b4fc;margin:10px 0 4px}
  .bx-main{flex:1;min-width:0;overflow:auto;padding:0 14px 60px} .bx-tabs{position:sticky;top:0;background:#0b1020;display:flex;gap:6px;align-items:flex-end;padding:10px 0;z-index:2;flex-wrap:wrap} .bx-sp{flex:1}
  .bx-b{background:#334155;border:0;border-radius:7px;color:#f8fafc;padding:5px 10px;font-weight:700;cursor:pointer} .bx-b.on{background:#0ea5e9} .bx-b.green{background:#15803d} .bx-b.red{background:#7f1d1d} .bx-b.go{background:#f59e0b;color:#111;font-size:15px;padding:8px 18px} .bx-b.item{text-align:left}
  #boss-editor section{background:#111827;border:1px solid #334155;border-radius:10px;padding:10px;margin:10px 0} .bx-move{background:#1e293b;border-radius:8px;padding:8px;margin:8px 0} .bx-mh{display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap} .bx-mh em{color:#94a3b8;font-style:normal;align-self:center}
  .bx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px 10px;margin-top:6px} .bx-f{display:flex;flex-direction:column;gap:2px} .bx-f.wide{grid-column:1/-1} .bx-f span{color:#94a3b8;font-size:11px}
  #boss-editor input,#boss-editor select,#boss-editor textarea{background:#0f172a;color:#f8fafc;border:1px solid #475569;border-radius:6px;padding:4px 6px;min-width:0} #boss-editor textarea{font-family:ui-monospace,monospace}
  .bx-add{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px} .bx-add .bx-b{font-size:11px;padding:4px 7px} .bx-warn{background:#713f12;border-radius:8px;padding:8px;margin-top:6px}
  .bx-strip{display:flex;gap:3px;margin:8px 0 2px;min-height:34px} .bx-strip>div{display:flex;flex-direction:column;align-items:center;min-width:22px} .bx-strip span{display:flex;width:100%;height:12px} .bx-strip i{min-width:2px} .bx-strip i.w{background:#eab308} .bx-strip i.a{background:#dc2626} .bx-strip i.r{background:#64748b} .bx-strip i.hurt{border:3px solid #22c55e} .bx-strip.empty{color:#64748b}
  #boss-test{position:fixed;right:8px;top:8px;z-index:99940;background:#020617e6;border:1px solid #475569;border-radius:10px;padding:8px 10px;width:220px;color:#f1f5f9;font:12px Inter,system-ui,sans-serif;max-height:calc(100vh - 16px);overflow:auto}
  #boss-test label{display:block;margin:3px 0} #boss-test input[type=range]{width:100%} #boss-test button{background:#334155;color:#fff;border:0;border-radius:6px;padding:3px 8px;margin:2px;cursor:pointer;font-weight:700}`;
  function show() { root.style.display = 'flex'; }
  function hide() { root.style.display = 'none'; }
  async function open() {
    await G().load();
    if (!root) {
      const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
      root = document.createElement('div'); root.id = 'boss-editor'; document.body.appendChild(root);
      root.addEventListener('click', onClick); root.addEventListener('change', onChange);
      for (const t of ['keydown', 'keyup', 'mousedown', 'mouseup', 'pointerdown', 'wheel']) root.addEventListener(t, e => e.stopPropagation());
    }
    if (!draft || !dirty) draft = M.clone(G().data());
    show(); render();
  }
  function close() { if (dirty && !confirm('Close without saving? (Your changes stay until the page is reloaded.)')) return; hide(); }

  // keys typed into the editor's boxes must not reach the game's key handlers
  for (const t of ['keydown', 'keyup']) window.addEventListener(t, (e) => { if (root && root.style.display !== 'none' && root.contains(e.target)) e.stopImmediatePropagation(); }, true);
  document.getElementById('menu-btn-boss')?.addEventListener('click', (e) => { e.currentTarget.blur(); open(); });

  window.BossEditor = { open, close, test, stopTest, importText, isOpen: () => !!root && root.style.display !== 'none', draft: () => draft, tune };
})();
