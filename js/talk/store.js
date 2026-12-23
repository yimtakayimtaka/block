/* TalkStore - the library of talk files and query snippets/keywords. Files are .json: { id, name, description, speed, script } (see data/talk/*.json).
 * Order of loading: data/talk/index.json (+ each file), else js/talk_fallback.js (tools/sync-talk-fallback.js); edits made in the editor are kept in
 * localStorage ("bf_talks_v1") on top, and can be exported / imported as .json files.
 */
(function () {
  'use strict';
  const LS = 'bf_talks_v1', Q = window.QLang;
  let D = { talks: {}, macros: {}, snippets: {} }, base = null, loaded = null;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  async function readBase() {
    const out = { talks: {}, macros: {}, snippets: {} };
    try {
      const ix = await (await fetch('data/talk/index.json', { cache: 'no-store' })).json();
      for (const id of ix.files || []) { try { const f = await (await fetch('data/talk/' + id + '.json', { cache: 'no-store' })).json(); out.talks[f.id || id] = f; } catch (e) { /* skip */ } }
      const q = await (await fetch('data/qlang.json', { cache: 'no-store' })).json(); out.macros = q.macros || {}; out.snippets = q.snippets || {};
    } catch (e) { const f = window.TALK_FALLBACK; if (f) { Object.assign(out.talks, clone(f.talks || {})); out.macros = clone(f.macros || {}); out.snippets = clone(f.snippets || {}); } }
    return out;
  }
  function applyMacros() { for (const k of Object.keys(D.macros)) { const m = D.macros[k]; if (Q) Q.registerMacro(k, m); } }
  function load() {
    if (loaded) return loaded;
    loaded = readBase().then(b => {
      base = b; D = clone(b);
      try { const o = JSON.parse(localStorage.getItem(LS) || 'null'); if (o) { Object.assign(D.talks, o.talks || {}); Object.assign(D.macros, o.macros || {}); Object.assign(D.snippets, o.snippets || {}); for (const id of o.removed || []) delete D.talks[id]; D._removed = o.removed || []; } } catch (e) { /* none */ }
      applyMacros(); return D;
    });
    return loaded;
  }
  function persist() {
    const o = { talks: {}, macros: {}, snippets: {}, removed: D._removed || [] };
    for (const k of Object.keys(D.talks)) if (!base || JSON.stringify(base.talks[k]) !== JSON.stringify(D.talks[k])) o.talks[k] = D.talks[k];
    for (const k of Object.keys(D.macros)) if (!base || JSON.stringify(base.macros[k]) !== JSON.stringify(D.macros[k])) o.macros[k] = D.macros[k];
    for (const k of Object.keys(D.snippets)) if (!base || JSON.stringify(base.snippets[k]) !== JSON.stringify(D.snippets[k])) o.snippets[k] = D.snippets[k];
    try { localStorage.setItem(LS, JSON.stringify(o)); } catch (e) { /* quota */ }
  }
  const slug = (s) => String(s || 'talk').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'talk';
  const api = {
    load, ready: () => load(), data: () => D,
    list: () => Object.keys(D.talks).sort(), get: (id) => D.talks[id] || null,
    save(f) { f.id = slug(f.id || f.name); D.talks[f.id] = f; D._removed = (D._removed || []).filter(x => x !== f.id); persist(); return f.id; },
    remove(id) { delete D.talks[id]; D._removed = (D._removed || []).concat(id); persist(); },
    newId(name) { let id = slug(name), n = 2; while (D.talks[id]) id = slug(name) + '_' + n++; return id; },
    saveMacro(name, m) { name = String(name).toLowerCase().replace(/[^a-z0-9_]/g, ''); if (!name) return null; D.macros[name] = m; if (Q) Q.registerMacro(name, m); persist(); return name; },
    removeMacro(name) { delete D.macros[name]; if (Q) Q.unregister(name); persist(); },
    saveSnippet(id, s) { D.snippets[id] = s; persist(); }, removeSnippet(id) { delete D.snippets[id]; persist(); },
    exportText: (id) => JSON.stringify(D.talks[id], null, 2),
    importText(text) { const f = JSON.parse(text); if (!f || typeof f.script !== 'string') throw new Error('Not a talk file (needs a "script" text)'); f.id = slug(f.id || f.name || 'imported'); f.name = f.name || f.id; D.talks[f.id] = f; persist(); return f.id; }
  };
  window.TalkStore = api; load();
})();
