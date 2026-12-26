/* Global quest screens: the active list (top right), the notices ("achievements"), the Quests tab of the character menu and the quest editor.
 * Logic is in js/quests.js. */
(function () {
  'use strict';
  const GQ = window.GlobalQuests; if (!GQ) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = (id, css) => { let e = document.getElementById(id); if (!e) { e = document.createElement('div'); e.id = id; e.style.cssText = css; document.body.appendChild(e); } return e; };
  const user = () => (window.SaveGame ? SaveGame.get().user : {});
  const showing = () => user().showAchievements !== false;
  function setShowing(v) { if (window.SaveGame) { user().showAchievements = !!v; SaveGame.save(); } if (!v) clearNotices(); }

  // ------------------------------------------------------------------ notices: a queue, at most N on screen, each for S seconds
  const queue = []; let shown = 0, feeding = null;
  const box = () => el('quest-notices', 'position:fixed;right:12px;bottom:140px;z-index:100001;display:flex;flex-direction:column;align-items:flex-end;pointer-events:none;font:600 13px system-ui,sans-serif');
  function clearNotices() { queue.length = 0; shown = 0; const b = document.getElementById('quest-notices'); if (b) b.innerHTML = ''; }
  function pump() {
    feeding = null; const cfg = GQ.settings();
    if (!queue.length || shown >= Math.max(1, cfg.maxNotices)) return;
    const n = queue.shift(), d = document.createElement('div'), mine = box();
    d.style.cssText = 'margin-top:6px;max-width:min(340px,70vw);padding:7px 12px;border-radius:10px;background:rgba(15,23,42,.92);border:1px solid #38bdf8;color:#f1f5f9;opacity:0;transform:translateX(30px);overflow:hidden;max-height:80px;transition:opacity .2s,transform .2s,max-height .25s,margin .25s,padding .25s';
    d.textContent = n.icon + '  ' + n.text; mine.insertBefore(d, mine.firstChild); shown++;   // newest on top, so the rest move down as the oldest fades
    requestAnimationFrame(() => { d.style.opacity = '1'; d.style.transform = 'none'; });
    setTimeout(() => {
      if (!d.isConnected) return;
      d.style.opacity = '0'; d.style.maxHeight = '0'; d.style.marginTop = '0'; d.style.paddingTop = d.style.paddingBottom = '0';
      setTimeout(() => { if (!d.isConnected) return; d.remove(); shown = Math.max(0, shown - 1); feed(); }, 260);
    }, Math.max(0.2, cfg.noticeSeconds) * 1000);
    feed();
  }
  function feed() { if (!feeding && queue.length) feeding = setTimeout(pump, 120); }
  function takeNotices(players) {
    if (!GQ.notices.length) return;
    const list = GQ.notices.splice(0); if (!showing()) return;
    for (const n of list) queue.push({ icon: n.icon || '🔔', text: (players.length > 1 && n.p ? 'P' + ((n.p.id || 0) + 1) + ' ' : '') + n.text });
    if (queue.length > 60) queue.splice(0, queue.length - 60);
    feed();
  }

  // ------------------------------------------------------------------ active quests, top right
  const reqLine = (r) => (r.done ? '✔ ' : '• ') + esc(r.label) + (r.need != null ? ' <b>' + r.cur + '/' + r.need + '</b>' : '');
  const rewardWhere = (d) => (d.rewardMode === 'giver' && d.giver ? 'return to ' + d.giver : 'collect in the quest log');
  let lastFrame = 0, lastPlaying = false, lastPlayers = [], lastHtml = '';
  function hud() {
    const h = el('quest-hud', 'position:fixed;right:12px;z-index:25;width:min(250px,42vw);max-height:45vh;overflow:hidden;font:12px system-ui,sans-serif;color:#e2e8f0;cursor:pointer;display:none');
    if (!h.dataset.bound) { h.dataset.bound = '1'; h.addEventListener('click', () => { const p = lastPlayers[0]; if (p) openLog(p); }); }
    let html = '';
    if (lastPlaying && performance.now() - lastFrame < 1000) {
      for (const p of lastPlayers) {
        const mine = Object.entries(GQ.ps(p).q).filter(([id, r]) => (r.status === 'active' || r.status === 'completed') && GQ.def(id)).sort((a, b) => a[1].n - b[1].n);
        for (const [id, r] of mine) {
          const d = GQ.def(id), who = lastPlayers.length > 1 ? 'P' + ((p.id || 0) + 1) + ' ' : '';
          html += '<div style="margin-bottom:6px;padding:6px 9px;border-radius:10px;background:rgba(2,6,23,.68);border-left:3px solid ' + (r.status === 'completed' ? '#4ade80' : '#fde047') + '"><div style="font-weight:800">' + who + esc(d.name) +
            (r.left !== undefined ? ' <span style="float:right;color:' + (r.left < 30 ? '#fca5a5' : '#7dd3fc') + '">⏱ ' + GQ.fmtTime(r.left) + '</span>' : '') + '</div>' +
            (r.status === 'completed' ? '<div style="color:#86efac">Done - ' + esc(rewardWhere(d)) + '</div>' : GQ.progress(p, id).map(q => '<div style="opacity:.9">' + reqLine(q) + '</div>').join('')) + '</div>';
        }
      }
    }
    if (html !== lastHtml) { h.innerHTML = lastHtml = html; }
    h.style.display = html ? 'block' : 'none';
    if (html) {
      const bar = document.getElementById('hud-top'), perf = document.getElementById('perf-metrics-panel'); let top = 56;
      for (const e of [bar, perf]) if (e) { const r = e.getBoundingClientRect(); if (r.height > 0) top = Math.max(top, r.bottom + 8); }
      h.style.top = Math.min(top, window.innerHeight * 0.4) + 'px';
    }
  }
  setInterval(() => { try { hud(); } catch (e) { console.warn('quest hud', e); } }, 400);
  function frame(dt, playing, players) { lastFrame = performance.now(); lastPlaying = playing; lastPlayers = players; takeNotices(players); }

  // ------------------------------------------------------------------ the Quests tab of the character menu (Select / I)
  const TAB = 6, ORDER = [['completed', 'READY TO COLLECT'], ['active', 'ACTIVE'], ['waiting', 'WAITING'], ['closed', 'CLOSED']];
  function tabHtml(p, M) {
    GQ.step(p);
    const cfg = GQ.settings(), all = Object.entries(GQ.ps(p).q).filter(([id]) => GQ.def(id)).sort((a, b) => a[1].n - b[1].n);
    let h = '<div style="opacity:.7;margin-bottom:6px">Active ' + GQ.activeCount(p) + ' / ' + cfg.maxActive + ' • Cross / Enter: start a waiting quest or collect a reward</div>';
    const item = (act, id, inner) => { const i = M.items.length; M.items.push({ act, id }); return '<div class="it' + (i === M.sel ? ' sel' : '') + '" data-i="' + i + '" style="margin-bottom:6px">' + inner + '</div>'; };
    for (const [st, title] of ORDER) {
      const group = all.filter(([, r]) => r.status === st); if (!group.length) continue;
      h += '<h4>' + title + ' (' + group.length + ')</h4>';
      for (const [id, r] of group) {
        const d = GQ.def(id), rw = [GQ.itemsText(d.reward.items), d.reward.xp ? d.reward.xp + ' XP' : ''].filter(Boolean).join(', ');
        let state = '';
        if (st === 'completed') state = '<div style="color:#86efac">🎁 ' + (d.rewardMode === 'giver' && d.giver ? 'Return to ' + esc(d.giver) + ' for your reward' : 'Press to collect your reward') + '</div>';
        else if (st === 'waiting') state = '<div style="color:#7dd3fc">' + (GQ.env.level(p) < d.level ? '🔒 Needs level ' + d.level : 'Press to start') + '</div>';
        else if (st === 'closed') state = '<div style="color:' + (r.failed ? '#fca5a5' : '#94a3b8') + '">' + (r.failed ? '❌ Failed (' + esc(r.why) + ')' : '✔ Reward collected') + '</div>';
        h += item('quest', id, '<b>' + esc(d.name) + '</b> <span style="opacity:.6">Lv ' + d.level + (d.giver ? ' • from ' + esc(d.giver) : '') + '</span>' + (r.left !== undefined ? ' <span style="color:#7dd3fc">⏱ ' + GQ.fmtTime(r.left) + '</span>' : d.timeLimit && st === 'waiting' ? ' <span style="color:#7dd3fc">⏱ limit ' + GQ.fmtTime(d.timeLimit) + '</span>' : '') +
          '<div style="opacity:.85">' + esc(d.description) + '</div>' + (st === 'closed' ? '' : GQ.progress(p, id).map(q => '<div>' + reqLine(q) + '</div>').join('')) + (rw ? '<div style="opacity:.6">Reward: ' + esc(rw) + '</div>' : '') + state);
      }
    }
    if (!all.length) h += '<div style="opacity:.7;margin-bottom:8px">No quests yet. Talk to people and pick things up.</div>';
    h += '<h4>OPTIONS</h4>' + item('qshow', '', (showing() ? '☑' : '☐') + ' Show achievements (notices on the right of the screen)') + item('qedit', '', '✎ Quest editor');
    return h;
  }
  function tabAction(p, it, M) {
    if (it.act === 'qshow') { setShowing(!showing()); return; }
    if (it.act === 'qedit') { window.CharMenu15.close(); openEditor(p); return; }
    const d = GQ.def(it.id), r = GQ.rec(p, it.id); if (!d || !r) return;
    if (r.status === 'waiting') { const res = GQ.activate(p, it.id); M.msg = res.ok ? 'Started' : res.error; }
    else if (r.status === 'completed') { if (d.rewardMode === 'giver' && d.giver) M.msg = 'Talk to ' + d.giver + ' to get the reward'; else { GQ.collect(p, it.id); M.msg = 'Reward collected'; } }
    takeNotices(lastPlayers);
  }
  const openLog = (p) => { if (window.CharMenu15 && !CharMenu15.isOpen()) CharMenu15.open(p, TAB); };

  // ------------------------------------------------------------------ quest editor
  let ed = null;
  const BTN = 'padding:6px 10px;border-radius:8px;background:#334155;border:1px solid #475569;color:#e2e8f0;cursor:pointer;font:inherit';
  const INP = 'width:100%;box-sizing:border-box;padding:5px 8px;border-radius:8px;background:#020617;border:1px solid #475569;color:#fff;font:inherit';
  const reqText = (q) => q.requirements.map(r => r.check + (r.text ? ' :: ' + r.text : '')).join('\n');
  const parseReqs = (t) => String(t).split('\n').map(l => { const i = l.indexOf('::'); return i < 0 ? { check: l.trim(), text: '' } : { check: l.slice(0, i).trim(), text: l.slice(i + 2).trim() }; }).filter(r => r.check);
  function openEditor(p) {
    if (ed) return;
    const root = document.createElement('div'); root.id = 'modal-quests';
    root.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(2,6,23,.85);display:flex;align-items:center;justify-content:center;font:13px system-ui,sans-serif;color:#e2e8f0';
    document.body.appendChild(root);
    const cfg = GQ.settings();
    ed = { root, p: p || GQ.players()[0] || null, defs: GQ.defs().map(GQ.normalize), cfg, sel: 0, ticked: new Set(), dirty: false, msg: '', fresh: new Set(), mode: 'new' };
    root.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeEditor(); });
    root.addEventListener('keyup', (e) => e.stopPropagation());
    root.addEventListener('click', onClick); root.addEventListener('change', onChange);
    render(); if (window.PadNav) ed.nav = PadNav.attach(root, { block: true, onBack: closeEditor });
  }
  function closeEditor() {
    if (!ed) return;
    if (ed.dirty && !ed.leaving) { ed.leaving = true; ed.msg = 'Unsaved changes. Press Close again to throw them away, or Save.'; return render(); }
    if (ed.nav) ed.nav.stop(); ed.root.remove(); ed = null;
  }
  const bpNames = (d) => { const l = ((window.StateStore && StateStore.state.savedObjects) || []).map(o => o.name); if (d.blueprint && !l.includes(d.blueprint.object)) l.push(d.blueprint.object); return l; };
  function field(label, html, hint) { return '<label style="display:block;margin-bottom:7px"><div style="font-weight:700">' + label + (hint ? ' <span style="opacity:.55;font-weight:400">' + hint + '</span>' : '') + '</div>' + html + '</label>'; }
  function render() {
    const d = ed.defs[ed.sel], keep = ed.root.querySelector('#qe-form'), keepL = ed.root.querySelector('#qe-list'), sf = keep ? keep.scrollTop : 0, sl = keepL ? keepL.scrollTop : 0;
    const inp = (k, v, type, extra) => '<input data-f="' + k + '" type="' + (type || 'text') + '" value="' + esc(v) + '" style="' + INP + '" ' + (extra || '') + '>';
    const area = (k, v, rows) => '<textarea data-f="' + k + '" rows="' + rows + '" spellcheck="false" style="' + INP + ';font-family:ui-monospace,monospace">' + esc(v) + '</textarea>';
    const bad = d ? GQ.problems(d) : [];
    const listHtml = ed.defs.map((q, i) => '<div style="display:flex;gap:4px;margin-bottom:3px;align-items:center"><input type="checkbox" data-tick="' + esc(q.id) + '"' + (ed.ticked.has(q.id) ? ' checked' : '') + '><button type="button" data-a="pick" data-i="' + i + '" style="' + BTN + ';flex:1;text-align:left' + (i === ed.sel ? ';background:#0ea5e9;color:#022' : '') + '">' + (GQ.problems(q).length ? '⚠ ' : '') + esc(q.name) + '</button></div>').join('');
    let form = '<div style="opacity:.7">No quests. Press New quest.</div>';
    if (d) form =
      field('Name', inp('name', d.name)) +
      field('Id', inp('id', d.id, 'text', ed.fresh.has(d) ? '' : 'readonly'), 'used in scripts: quest add ' + esc(d.id)) +
      field('Description', area('description', d.description, 2)) +
      '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">' + field('Level needed', inp('level', d.level, 'number', 'min="1"')) + field('Time limit (seconds)', inp('timeLimit', d.timeLimit, 'number', 'min="0" step="30"'), '0 = none') + field('Who gave it', inp('giver', d.giver), 'name or talk id') + '</div>' +
      '<div style="margin-bottom:7px"><label style="margin-right:14px"><input type="checkbox" data-f="autoStart"' + (d.autoStart ? ' checked' : '') + '> Starts by itself when there is room</label><label><input type="checkbox" data-f="addOnTalk"' + (d.addOnTalk ? ' checked' : '') + '> Given by talking to the giver</label></div>' +
      field('Add to the quest list when', inp('startWhen', d.startWhen), 'script; empty = only by talk or "quest add"; 1 = straight away') +
      field('Blueprint to build', '<select data-f="bpObject" style="' + INP + '"><option value="">none</option>' + bpNames(d).map(n => '<option value="' + esc(n) + '"' + (d.blueprint && d.blueprint.object === n ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>', 'a saved object; placed when the quest is active, removed when the reward is collected') +
      (d.blueprint ? '<div style="display:grid;grid-template-columns:1fr 1fr 1fr 2fr auto;gap:6px;align-items:end">' + field('x', inp('bpx', d.blueprint.x, 'number')) + field('y', inp('bpy', d.blueprint.y, 'number')) + field('z', inp('bpz', d.blueprint.z, 'number')) + field('Level', inp('bplevel', d.blueprint.level), 'empty = any') + '<button type="button" data-a="here" style="' + BTN + ';margin-bottom:7px">📍 Where I stand</button></div>' : '') +
      field('Requirements', area('requirements', reqText(d), 4), 'one per line, all needed. Add  :: text  to show friendly words') +
      field('Reward is given', '<select data-f="rewardMode" style="' + INP + '">' + [['auto', 'automatically on completion'], ['log', 'collect it from the quest log'], ['giver', 'go back to the quest giver']].map(o => '<option value="' + o[0] + '"' + (d.rewardMode === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>') +
      '<div style="display:grid;grid-template-columns:2fr 1fr;gap:6px">' + field('Reward items', inp('items', GQ.itemsText(d.reward.items)), 'apple 3, coin 10') + field('Reward XP', inp('xp', d.reward.xp, 'number', 'min="0" step="10"')) + '</div>' +
      field('Reward script', area('script', d.reward.script, 2), 'optional, e.g. inventory remove apple 5') +
      field('Next quest(s) after the reward', inp('next', d.next.join(', ')), 'ids, comma separated') +
      '<select data-f="addNext" style="' + INP + '"><option value="">＋ add a follow-on quest…</option>' + ed.defs.filter(q => q !== d).map(q => '<option value="' + esc(q.id) + '">' + esc(q.name) + '</option>').join('') + '</select>' +
      '<div id="qe-bad" style="color:#fca5a5;margin-top:6px">' + bad.map(esc).join('<br>') + '</div>' +
      '<details style="margin-top:8px"><summary>Script words you can use</summary><div style="opacity:.85;line-height:1.6">' + window.QLang.docs().filter(w => ['quests', 'player', 'world', 'variables'].includes(w.category)).map(w => '<div><code style="color:#7dd3fc">' + esc((w.usage || [])[0] || w.name) + '</code> ' + esc(w.doc) + '</div>').join('') + '</div></details>';
    const num = (k, label, min, step) => '<label>' + label + ' <input data-s="' + k + '" type="number" min="' + min + '" step="' + step + '" value="' + ed.cfg[k] + '" style="' + INP + ';width:70px"></label>';
    const b = (a, label) => '<button type="button" data-a="' + a + '" style="' + BTN + '">' + label + '</button>';
    ed.root.innerHTML = '<div style="width:min(960px,97vw);height:min(92vh,760px);background:#0f172a;border:2px solid #64748b;border-radius:14px;display:flex;flex-direction:column;overflow:hidden">' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;padding:10px;background:#111c33;align-items:center"><b style="font-size:15px;margin-right:6px">📜 Quest editor</b>' + b('new', '＋ New quest') + b('del', ed.armed ? 'Press again to delete' : '🗑 Delete') + b('save', '💾 Save' + (ed.dirty ? ' *' : '')) + b('give', '▶ Add to my quests') + '<span style="flex:1"></span><button type="button" data-a="close" data-close="1" style="' + BTN + '">✕ Close</button></div>' +
      '<div style="display:flex;flex:1;min-height:0"><div id="qe-list" style="width:34%;overflow:auto;padding:8px;border-right:1px solid #334155">' + listHtml + '</div><div id="qe-form" style="flex:1;overflow:auto;padding:10px">' + form + '</div></div>' +
      '<div style="padding:8px 10px;border-top:1px solid #334155;display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + b('exp1', '⬇ Export this') + b('expsel', '⬇ Export ticked (' + ed.ticked.size + ')') + b('expall', '⬇ Export all') + b('imp', '⬆ Import') +
      '<select data-s="mode" style="' + INP + ';width:auto"><option value="new"' + (ed.mode === 'new' ? ' selected' : '') + '>Import as new quests</option><option value="overwrite"' + (ed.mode === 'overwrite' ? ' selected' : '') + '>Overwrite quests with the same name</option></select><input type="file" data-s="file" multiple accept=".json,application/json" style="display:none"></div>' +
      '<div style="padding:0 10px 8px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">' + num('maxActive', 'Max active', 1, 1) + num('checkSeconds', 'Check every (s)', 0.5, 0.5) + num('noticeSeconds', 'Notice time (s)', 0.2, 0.2) + num('maxNotices', 'Max notices', 1, 1) + '</div>' +
      '<div style="padding:0 10px 8px;color:#fde047;min-height:18px">' + esc(ed.msg) + '</div></div>';
    ed.root.querySelector('#qe-form').scrollTop = sf; ed.root.querySelector('#qe-list').scrollTop = sl;
  }
  function download(list, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([GQ.exportText(list)], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  // new quests take their final (unique) id when saved
  async function save() {
    for (const q of ed.fresh) { const others = ed.defs.filter(x => x !== q).map(x => x.id); let id = GQ.slug(q.id || q.name), n = 2; while (others.includes(id)) id = GQ.slug(q.id || q.name) + '_' + n++; q.id = id; }
    ed.fresh.clear(); const where = await GQ.saveDefs(ed.defs, ed.cfg); if (!ed) return;
    ed.dirty = false; ed.leaving = false; ed.msg = where === 'file' ? 'Saved to data/quests.json' : 'Saved in this browser. Export to keep a copy (or run tools/devserver.py to write the file).'; render();
  }
  function onClick(e) {
    const btn = e.target.closest('[data-a]'); if (!btn || !ed) return; const a = btn.dataset.a, d = ed.defs[ed.sel];
    if (a !== 'del') ed.armed = false;
    if (a === 'close') return closeEditor();
    ed.leaving = false; ed.msg = '';
    if (a === 'pick') ed.sel = +btn.dataset.i;
    else if (a === 'new') { let n = 1; while (ed.defs.some(q => q.name === 'New quest ' + n)) n++; const q = GQ.normalize({ name: 'New quest ' + n, requirements: ['hasinventory apple 1'] }); ed.defs.push(q); ed.fresh.add(q); ed.sel = ed.defs.length - 1; ed.dirty = true; }
    else if (a === 'del' && d) { if (!ed.armed) ed.armed = true; else { ed.armed = false; ed.defs.splice(ed.sel, 1); ed.ticked.delete(d.id); ed.fresh.delete(d); ed.sel = Math.max(0, ed.sel - 1); ed.dirty = true; } }
    else if (a === 'save') return void save();
    else if (a === 'give' && d) { if (ed.dirty) ed.msg = 'Save first.'; else if (!ed.p) ed.msg = 'Start a level first.'; else ed.msg = GQ.add(ed.p, d.id) ? 'Added to your quests.' : 'You already have it (status: ' + GQ.status(ed.p, d.id) + ').'; }
    else if (a === 'exp1' && d) download([d], 'quest ' + d.id + '.json');
    else if (a === 'expsel') { const l = ed.defs.filter(q => ed.ticked.has(q.id)); if (l.length) download(l, 'quests selected.json'); else ed.msg = 'Tick the quests to export first.'; }
    else if (a === 'expall') download(ed.defs, 'quests all.json');
    else if (a === 'here' && d && d.blueprint) { if (!ed.p || !ed.p.pos) ed.msg = 'Start a level first.'; else { Object.assign(d.blueprint, { x: Math.round(ed.p.pos.x), y: Math.floor(ed.p.pos.y + 0.6), z: Math.round(ed.p.pos.z), level: ed.p.roomName || 'frontier' }); ed.dirty = true; } }
    else if (a === 'imp') { ed.root.querySelector('[data-s=file]').click(); return; }
    render();
  }
  function onChange(e) {
    const t = e.target; if (!ed) return; ed.leaving = false;
    if (t.dataset.tick !== undefined) { if (t.checked) ed.ticked.add(t.dataset.tick); else ed.ticked.delete(t.dataset.tick); return render(); }
    if (t.dataset.s === 'mode') { ed.mode = t.value; return; }
    if (t.dataset.s === 'file') return void importFiles(t.files);
    if (t.dataset.s) { const v = +t.value; if (v > 0) { ed.cfg[t.dataset.s] = v; ed.dirty = true; } return render(); }
    const d = ed.defs[ed.sel], k = t.dataset.f; if (!d || !k) return;
    if (k === 'autoStart' || k === 'addOnTalk') d[k] = t.checked;
    else if (k === 'bpObject') d.blueprint = t.value ? Object.assign({ x: 0, y: 1, z: 0, level: '' }, d.blueprint || {}, { object: t.value }) : null;
    else if (k === 'bpx' || k === 'bpy' || k === 'bpz') d.blueprint[k[2]] = Math.round(+t.value || 0);
    else if (k === 'bplevel') d.blueprint.level = t.value.trim();
    else if (k === 'level') d.level = Math.max(1, Math.floor(+t.value || 1));
    else if (k === 'timeLimit') d.timeLimit = Math.max(0, Math.floor(+t.value || 0));
    else if (k === 'xp') d.reward.xp = Math.max(0, Math.floor(+t.value || 0));
    else if (k === 'items') d.reward.items = GQ.parseItems(t.value);
    else if (k === 'script') d.reward.script = t.value.trim();
    else if (k === 'requirements') d.requirements = parseReqs(t.value);
    else if (k === 'next') d.next = t.value.split(',').map(x => x.trim()).filter(Boolean).map(GQ.slug);
    else if (k === 'addNext') { if (t.value && !d.next.includes(t.value)) d.next.push(t.value); }
    else if (k === 'id') { if (ed.fresh.has(d)) d.id = GQ.slug(t.value); }
    else if (k === 'name') { d.name = t.value.trim() || d.name; if (ed.fresh.has(d)) d.id = GQ.slug(d.name); }
    else d[k] = t.value.trim();
    ed.dirty = true;
    if (['autoStart', 'addOnTalk', 'rewardMode', 'addNext', 'bpObject'].includes(k)) return render();
    // typing: update in place (redrawing here would swallow the click that left the field)
    const q = ed.root.querySelector('[data-a=pick][data-i="' + ed.sel + '"]'); if (q) q.textContent = (GQ.problems(d).length ? '⚠ ' : '') + d.name;
    const s = ed.root.querySelector('[data-a=save]'); if (s) s.textContent = '💾 Save *';
    const id = ed.root.querySelector('[data-f=id]'); if (id) id.value = d.id;
    const nx = ed.root.querySelector('[data-f=next]'); if (nx) nx.value = d.next.join(', ');
    const bad = ed.root.querySelector('#qe-bad'); if (bad) bad.innerHTML = GQ.problems(d).map(esc).join('<br>');
  }
  async function importFiles(files) {
    let added = 0, replaced = 0; const errors = [];
    for (const f of Array.from(files || [])) {
      const res = GQ.importText(await f.text(), ed.mode, ed.defs);
      if (!res.ok) { errors.push(f.name + ': ' + res.error); continue; }
      ed.defs = res.defs; added += res.added; replaced += res.replaced;
    }
    if (!ed) return;
    ed.fresh.clear(); if (added || replaced) ed.dirty = true;
    ed.msg = errors.concat('Imported: ' + added + ' new, ' + replaced + ' overwritten.' + (added || replaced ? ' Press Save to keep them.' : '')).join('  '); render();
  }

  window.QuestUI = { frame, tabHtml, tabAction, openLog, openEditor, closeEditor, showing, setShowing, TAB };
})();
