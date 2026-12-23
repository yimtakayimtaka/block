/* TalkEditor - the "Talk & Query" editor (💬 button). Two modes:
 *   Talk files  - write talk scripts, see problems as you type (lint), test them in the real talk window, save / load / export .json
 *   Query code  - write query code, run it, see the result and the variables, save snippets as .json, add your own keywords (macros)
 * The right-hand reference lists every word and tag (from QLang.docs() and Talk.docs()), so new words appear here by themselves; click one to insert it.
 */
(function () {
  'use strict';
  const Q = window.QLang, T = window.Talk; if (!Q || !T) return;
  let root = null, S = null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const css = 'position:fixed;inset:0;z-index:99990;background:rgba(2,6,23,.96);color:#e2e8f0;font:13px system-ui,sans-serif;display:flex;flex-direction:column';
  const btn = (id, label, extra) => '<button data-a="' + id + '" style="padding:5px 10px;margin:2px;border-radius:7px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;cursor:pointer;' + (extra || '') + '">' + label + '</button>';
  const inp = 'background:#0f172a;color:#e2e8f0;border:1px solid #475569;border-radius:6px;padding:4px 6px;';
  function fresh(mode) {
    return { mode: mode || 'talk', id: null, name: '', description: '', speed: 40, text: '', dirty: false, out: '', mlist: false, snipId: null, sel: null };
  }
  async function open(mode) {
    if (root) return; await TalkStore.ready(); S = S || fresh(mode); if (mode) S.mode = mode;
    root = document.createElement('div'); root.id = 'modal-talkedit'; root.style.cssText = css; document.body.appendChild(root);
    root.addEventListener('click', onClick); root.addEventListener('input', onInput); render(); if (window.PadNav) PadNav.attach(root, { block: true, onBack: close }); if (!S.id && S.mode === 'talk' && TalkStore.list().length) load(TalkStore.list()[0]);
  }
  function close() { if (!root) return; root.remove(); root = null; }
  function load(id) { const f = TalkStore.get(id); if (!f) return; Object.assign(S, { id, name: f.name || id, description: f.description || '', speed: f.speed || 40, text: f.script || '', dirty: false, out: '' }); render(); }
  function loadSnip(id) { const f = TalkStore.data().snippets[id]; if (!f) return; Object.assign(S, { snipId: id, name: f.name || id, description: f.description || '', text: f.code || '', dirty: false, out: '' }); render(); }
  function lintHtml() {
    if (S.mode === 'talk') {
      const p = T.parseScript(S.text); const w = p.warnings;
      return '<div style="color:' + (w.some(x => x.row) ? '#fca5a5' : '#86efac') + '">' + (p.lines.length + ' lines' + (w.length ? ', ' + w.length + ' note(s)' : ', no problems')) + '</div>' + w.map(x => '<div data-row="' + x.row + '" style="cursor:pointer;color:#fcd34d">' + (x.row ? 'line ' + x.row + ': ' : '') + esc(x.msg) + '</div>').join('');
    }
    const c = Q.check(S.text); if (c.ok) return '<div style="color:#86efac">Syntax OK</div>'; const lc = Q.lineCol(S.text, c.pos);
    return '<div style="color:#fca5a5">' + (lc ? 'line ' + lc.line + ', col ' + lc.col + ': ' : '') + esc(c.error) + '</div>';
  }
  function refHtml() {
    let h = '<div style="font-weight:700;margin-bottom:4px">Query words <span style="opacity:.6;font-weight:400">(click = insert)</span></div>', cat = '';
    for (const d of Q.docs()) {
      if (d.category !== cat) { cat = d.category; h += '<div style="margin-top:6px;color:#7dd3fc;text-transform:uppercase;font-size:11px">' + esc(cat) + '</div>'; }
      h += '<div data-ins="' + esc((d.usage[0] || d.name).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()) + '" style="cursor:pointer;padding:3px 0;border-bottom:1px solid #1e293b"><b>' + esc(d.name) + '</b> <span style="opacity:.75">' + esc(d.doc) + '</span>' + (d.usage.length ? '<div style="font-family:monospace;color:#a5f3fc">' + d.usage.map(esc).join('<br>') + '</div>' : '') + (d.examples.length ? '<div style="font-family:monospace;color:#86efac">e.g. ' + d.examples.map(esc).join('  |  ') + '</div>' : '') + '</div>';
    }
    if (S.mode === 'talk') { h += '<div style="margin-top:10px;font-weight:700">Talk tags</div>'; for (const d of T.docs()) h += '<div data-ins="' + esc('<' + d.tag.split(/[ \\]/)[0] + '>') + '" style="cursor:pointer;padding:3px 0;border-bottom:1px solid #1e293b"><span style="font-family:monospace;color:#a5f3fc">&lt;' + esc(d.tag) + '&gt;</span> <span style="opacity:.75">' + esc(d.doc) + '</span></div>'; }
    return h;
  }
  function render() {
    if (!root) return; const talk = S.mode === 'talk', D = TalkStore.data();
    const ta = root.querySelector('#te-text'), pos = ta ? ta.selectionStart : 0, scroll = ta ? ta.scrollTop : 0;
    const list = talk ? TalkStore.list().map(id => '<div data-load="' + esc(id) + '" style="padding:4px 6px;cursor:pointer;border-radius:6px;' + (S.id === id ? 'background:#0369a1' : '') + '">💬 ' + esc((D.talks[id] || {}).name || id) + '</div>').join('')
      : Object.keys(D.snippets).map(id => '<div data-snip="' + esc(id) + '" style="padding:4px 6px;cursor:pointer;border-radius:6px;' + (S.snipId === id ? 'background:#0369a1' : '') + '">❓ ' + esc(D.snippets[id].name || id) + '</div>').join('');
    const macros = Object.keys(D.macros).map(k => '<div style="padding:2px 6px"><b>' + esc(k) + '</b> ' + esc((D.macros[k].params || []).join(' ')) + ' <span style="opacity:.6">= ' + esc(D.macros[k].code) + '</span> <a data-delmacro="' + esc(k) + '" style="cursor:pointer;color:#fca5a5">✕</a></div>').join('');
    root.innerHTML = '<div style="display:flex;align-items:center;padding:8px 12px;border-bottom:1px solid #334155"><b style="font-size:16px">💬 Talk &amp; Query editor</b><span style="width:16px"></span>' + btn('mode-talk', 'Talk files', talk ? 'background:#0ea5e9;color:#022' : '') + btn('mode-query', 'Query code', !talk ? 'background:#0ea5e9;color:#022' : '') + '<span style="flex:1"></span>' + btn('close', '✕ Close') + '</div>'
      + '<div style="flex:1;display:flex;min-height:0"><div style="width:210px;border-right:1px solid #334155;padding:8px;overflow:auto"><div>' + btn(talk ? 'new' : 'newsnip', '＋ New') + btn('import', '⬆ Import .json') + '</div>' + list + (talk ? '' : '<div style="margin-top:12px;font-weight:700">My keywords</div>' + (macros || '<div style="opacity:.6">none</div>') + '<div style="margin-top:6px;font-size:11px">Add a keyword:<br><input id="mk-name" placeholder="name" style="' + inp + 'width:90px"> <input id="mk-params" placeholder="params" style="' + inp + 'width:70px"><br><input id="mk-code" placeholder="code, e.g. stat hp += $1" style="' + inp + 'width:190px;margin-top:3px"><br><input id="mk-desc" placeholder="description" style="' + inp + 'width:190px;margin-top:3px">' + btn('addmacro', 'Add keyword') + '</div>') + '</div>'
      + '<div style="flex:1;display:flex;flex-direction:column;padding:8px;min-width:0"><div><input id="te-name" value="' + esc(S.name) + '" placeholder="name" style="' + inp + 'width:220px"> <input id="te-desc" value="' + esc(S.description) + '" placeholder="description" style="' + inp + 'width:40%">' + (talk ? ' speed <input id="te-speed" type="number" min="5" max="400" value="' + S.speed + '" style="' + inp + 'width:60px"> letters/s' : '') + '</div>'
      + '<textarea id="te-text" spellcheck="false" style="' + inp + 'flex:1;margin-top:6px;font:13px/1.45 ui-monospace,monospace;resize:none;white-space:pre;min-height:200px">' + esc(S.text) + '</textarea>'
      + '<div id="te-lint" style="max-height:110px;overflow:auto;margin-top:4px;font-size:12px">' + lintHtml() + '</div>'
      + '<div style="margin-top:4px">' + (talk ? btn('test', '▶ Test the talk') + btn('resetpos', '↺ Forget saved position') : btn('run', '▶ Run')) + btn('resetvars', '🗑 Clear variables') + btn('save', '💾 Save' + (S.dirty ? ' •' : '')) + btn('export', '⬇ Download .json') + btn('delete', '🗑 Delete') + '</div>'
      + '<div id="te-out" style="margin-top:4px;font-family:monospace;font-size:12px;white-space:pre-wrap;max-height:130px;overflow:auto;background:#0b1220;border-radius:6px;padding:6px">' + esc(S.out || 'Variables: ' + (JSON.stringify(Q.store.vars) || '{}')) + '</div></div>'
      + '<div style="width:340px;border-left:1px solid #334155;padding:8px;overflow:auto">' + refHtml() + '</div></div><input id="te-file" type="file" accept=".json,application/json" style="display:none">';
    const t2 = root.querySelector('#te-text'); if (t2) { t2.setSelectionRange(pos, pos); t2.scrollTop = scroll; }
  }
  function onInput(e) {
    const id = e.target.id; if (id === 'te-text') { S.text = e.target.value; S.dirty = true; root.querySelector('#te-lint').innerHTML = lintHtml(); }
    else if (id === 'te-name') { S.name = e.target.value; S.dirty = true; } else if (id === 'te-desc') { S.description = e.target.value; S.dirty = true; } else if (id === 'te-speed') { S.speed = +e.target.value || 40; S.dirty = true; }
  }
  const val = (id) => (root.querySelector('#' + id) || {}).value || '';
  function insert(text) { const ta = root.querySelector('#te-text'); const a = ta.selectionStart, b = ta.selectionEnd; S.text = ta.value.slice(0, a) + text + ta.value.slice(b); S.dirty = true; render(); const t = root.querySelector('#te-text'); t.focus(); t.setSelectionRange(a + text.length, a + text.length); }
  function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  function saveCur() {
    if (S.mode === 'talk') { const id = TalkStore.save({ id: S.id || TalkStore.newId(S.name || 'talk'), name: S.name || 'Untitled talk', description: S.description, speed: S.speed, script: S.text }); S.id = id; }
    else { const id = S.snipId || (S.name || 'snippet').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'snippet'; TalkStore.saveSnippet(id, { name: S.name || id, description: S.description, code: S.text }); S.snipId = id; }
    S.dirty = false; S.out = 'Saved.'; render();
  }
  function onClick(e) {
    const t = e.target.closest('[data-a],[data-load],[data-snip],[data-ins],[data-row],[data-delmacro]'); if (!t) return; const d = t.dataset;
    if (d.load) return load(d.load); if (d.snip) return loadSnip(d.snip);
    if (d.ins) return insert(d.ins);
    if (d.row) { const ta = root.querySelector('#te-text'), lines = S.text.split('\n'); let off = 0; const row = Math.max(1, +d.row); for (let i = 0; i < row - 1 && i < lines.length; i++) off += lines[i].length + 1; ta.focus(); ta.setSelectionRange(off, off + (lines[row - 1] || '').length); return; }
    if (d.delmacro) { TalkStore.removeMacro(d.delmacro); return render(); }
    switch (d.a) {
      case 'close': return close();
      case 'mode-talk': S = Object.assign(fresh('talk')); render(); return TalkStore.list().length && load(TalkStore.list()[0]);
      case 'mode-query': S = fresh('query'); render(); { const ids = Object.keys(TalkStore.data().snippets); if (ids.length) loadSnip(ids[0]); } return;
      case 'new': S = fresh('talk'); S.name = 'New talk'; S.text = '<talk n\\Hello <hro>!\\<t>\n<talk p\\Hi!\\<t>\n<E>\n'; S.dirty = true; return render();
      case 'newsnip': S = fresh('query'); S.name = 'New snippet'; S.text = 'IF inventory contains apple 3'; S.dirty = true; return render();
      case 'save': return saveCur();
      case 'export': { const id = (S.id || S.snipId || 'file'); const data = S.mode === 'talk' ? { id, name: S.name, description: S.description, speed: S.speed, script: S.text } : { id, name: S.name, description: S.description, code: S.text }; return download(id + '.json', JSON.stringify(data, null, 2)); }
      case 'import': { const f = root.querySelector('#te-file'); f.onchange = () => { const r = new FileReader(); r.onload = () => { try { const o = JSON.parse(r.result); if (typeof o.script === 'string') { const id = TalkStore.importText(r.result); S = fresh('talk'); load(id); } else if (typeof o.code === 'string') { const id = (o.id || o.name || 'snippet').toString().toLowerCase().replace(/[^a-z0-9]+/g, '_'); TalkStore.saveSnippet(id, { name: o.name || id, description: o.description || '', code: o.code }); S = fresh('query'); loadSnip(id); } else throw new Error('Not a talk or query file'); } catch (err) { S.out = 'Import failed: ' + err.message; render(); } }; r.readAsText(f.files[0]); f.value = ''; }; return f.click(); }
      case 'delete': if (S.mode === 'talk' && S.id && confirm('Delete this talk file?')) { TalkStore.remove(S.id); S = fresh('talk'); render(); if (TalkStore.list().length) load(TalkStore.list()[0]); } else if (S.mode === 'query' && S.snipId && confirm('Delete this snippet?')) { TalkStore.removeSnippet(S.snipId); S = fresh('query'); render(); } return;
      case 'run': { const logs = [], p = window.QGame ? QGame.players()[0] : null, r = Q.run(S.text, { p, log: (m) => logs.push(m) }); const lc = r.ok ? null : Q.lineCol(S.text, r.pos); S.out = (r.ok ? 'Result: ' + JSON.stringify(r.value) : 'ERROR' + (lc ? ' (line ' + lc.line + ', col ' + lc.col + ')' : '') + ': ' + r.error) + (logs.length ? '\n' + logs.join('\n') : '') + '\nVariables: ' + JSON.stringify(Q.store.vars); return render(); }
      case 'resetvars': Q.store.vars = {}; Q.store.quests = {}; if (window.QGame) QGame.save(); S.out = 'Variables cleared.'; return render();
      case 'resetpos': for (const k of Object.keys(Q.store.talk)) if (k.startsWith((S.id || '') + '|')) delete Q.store.talk[k]; if (window.QGame) QGame.save(); S.out = 'Saved talk positions for this file forgotten.'; return render();
      case 'test': { const p = window.QGame ? QGame.players()[0] : null; T.open(p, { file: { id: (S.id || 'draft') + '', speed: S.speed, script: S.text }, nme: S.name || 'Test NPC', keySuffix: '' }).then(ok => { if (!ok) { S.out = 'Could not start the talk (is a level running?)'; render(); } }); return; }
      case 'addmacro': { const n = TalkStore.saveMacro(val('mk-name'), { params: val('mk-params').split(/[\s,]+/).filter(Boolean), code: val('mk-code'), description: val('mk-desc') }); S.out = n ? 'Keyword "' + n + '" added - it now works in all query code and talk files.' : 'Give the keyword a name.'; return render(); }
    }
  }
  window.TalkEditor = { open, close, active: () => !!root };
})();
