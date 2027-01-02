// AnimalEngine: animal definitions live in data/characters.json under "animals".
// Each entry: { kind, name, character:{...quadruped config...} | characterName, hp, speed, scale, drops:[material...] }
// Any non-playable creature (or any character) from the studio can also be used as a model by NAME.
(function () {
  'use strict';
  const OV_KEY = 'bf3d_animals_v1';
  let defs = [];
  let loaded = false;
  const listeners = [];

  const BUILTIN = [
    { kind: 'cow', name: 'Cow', hp: 50, speed: 2.1, scale: 1.25, drops: ['leather', 'meat'], character: { name: 'Cow', skeleton: 'quadruped', parts: { body: 'cow_body', head: 'pig_head', legs: 'short_legs', tail: 'short_tail', back: null }, skinColor: '#f8fafc', shirtColor: '#f8fafc', pantsColor: '#1e293b', accentColor: '#1e293b', shoeColor: '#1e293b', anims: {} } },
    { kind: 'sheep', name: 'Sheep', hp: 35, speed: 2.5, scale: 1.05, drops: ['leather', 'meat'], character: { name: 'Sheep', skeleton: 'quadruped', parts: { body: 'pig_body', head: 'dog_head', legs: 'short_legs', tail: 'curly_tail', back: null }, skinColor: '#f1f5f9', shirtColor: '#f1f5f9', pantsColor: '#475569', accentColor: '#cbd5e1', shoeColor: '#475569', anims: {} } },
    {"kind": "chicken", "name": "Chicken", "hp": 20, "speed": 2.4, "scale": 0.75, "drops": ["egg", "fiber"], "character": {"name": "Chicken", "skeleton": "bird", "parts": {"body": "hen_body", "head": "hen_head", "wings": "hen_wings", "legs": "hen_legs", "tail": "hen_tail", "back": null}, "skinColor": "#f8fafc", "shirtColor": "#d6d3d1", "pantsColor": "#f8fafc", "accentColor": "#dc2626", "shoeColor": "#f59e0b", "anims": {}}}
  ];

  const clone = (o) => JSON.parse(JSON.stringify(o));
  if (window.Insects) for (const d of Insects.DEFS) if (!BUILTIN.some(b => b.kind === d.kind)) BUILTIN.push(clone(d));
  const loadOv = () => { try { return JSON.parse(localStorage.getItem(OV_KEY) || 'null'); } catch (e) { return null; } };
  function set(list) {
    defs = (Array.isArray(list) ? list : []).filter(d => d && d.kind);
    if (!defs.length) defs = clone(BUILTIN);
    if (window.Insects) defs = Insects.upgrade(defs);
    // update 54: the old chicken was built from pig and cat parts - swap an untouched copy of it for the real bird
    const hen = BUILTIN.find(b => b.kind === 'chicken');
    for (const d of defs) if (d.kind === 'chicken' && d.character?.skeleton === 'quadruped' && d.character?.parts?.head === 'cat_q_head') { d.character = clone(hen.character); d.scale = hen.scale; }
    listeners.forEach(f => { try { f(); } catch (e) { } });
  }
  async function load() {
    let list = null;
    const ov = loadOv();
    if (ov && Array.isArray(ov) && ov.length) list = ov;
    if (!list) {
      try { const r = await fetch('data/characters.json', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (Array.isArray(j.animals) && j.animals.length) list = j.animals; } } catch (e) { }
    }
    if (!list) { const fb = window.CHAR_DATA_FALLBACK && window.CHAR_DATA_FALLBACK['characters.json']; if (fb && Array.isArray(fb.animals) && fb.animals.length) list = fb.animals; }
    set(list || clone(BUILTIN));
    loaded = true;
  }
  if (!defs.length) defs = clone(BUILTIN);

  const list = () => defs;
  const get = (kind) => defs.find(d => d.kind === kind) || null;
  // saves into data/characters.json when the dev server runs, otherwise into browser storage (the studio Export button can download it)
  async function save(newList) {
    if (newList) set(newList);
    try {
      let cur = {};
      try { const r = await fetch('data/characters.json', { cache: 'no-store' }); if (r.ok) cur = await r.json(); } catch (e) { }
      cur.animals = defs;
      const r = await fetch('data/characters.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cur, null, 1) });
      if (r.ok) { try { localStorage.removeItem(OV_KEY); } catch (e) { } return 'file'; }
    } catch (e) { }
    try { localStorage.setItem(OV_KEY, JSON.stringify(defs)); } catch (e) { }
    return 'local';
  }
  function exportFile() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ animals: defs }, null, 1)], { type: 'application/json' }));
    a.download = 'animals_for_characters.json'; document.body.appendChild(a); a.click(); a.remove();
  }
  // every model that can be picked for an animal / its path: animal defs first, then every studio character (by name)
  function modelChoices() {
    const out = defs.map(d => ({ ref: d.kind, label: d.name || d.kind }));
    try {
      for (const c of savedChars()) if (c && c.name && !out.some(o => o.ref === c.name)) out.push({ ref: c.name, label: c.name + (window.CharRig && c.skeleton && c.skeleton !== 'humanoid' ? ' (creature)' : ' (character)') });
    } catch (e) { }
    return out;
  }
  function savedChars() {
    try { const st = window.StateStore && window.StateStore.state; return (st && st.savedCharacters) || (window.GameConfig && window.GameConfig.CHARACTER_PRESETS) || []; } catch (e) { return []; }
  }
  // resolve a model reference (animal kind or character name) to a character config + sizing
  function resolve(ref) {
    const d = get(ref);
    if (d) {
      let cfg = d.characterName ? (savedChars().find(c => c && c.name === d.characterName) || null) : null;
      if (!cfg) cfg = d.character || null;
      return { def: d, cfg, scale: Number(d.scale) || 1 };
    }
    const c = savedChars().find(x => x && x.name === ref);
    if (c) return { def: null, cfg: c, scale: (c.skeleton && c.skeleton !== 'humanoid') ? 1.2 : 1 };
    return { def: null, cfg: null, scale: 1 };
  }
  // builds an actor for a model reference: returns { group, actor } or null when no model exists (caller falls back to boxes)
  function build(ref) {
    const r = resolve(ref);
    if (!r.cfg || !window.CharRig) return null;
    try {
      const cfg = JSON.parse(JSON.stringify(r.cfg));
      const actor = window.CharRig.createActor(cfg, {});
      const group = new THREE.Group();
      actor.root.scale.setScalar(r.scale);
      group.add(actor.root);
      return { group, actor, def: r.def };
    } catch (e) { console.warn('AnimalEngine.build failed for', ref, e); return null; }
  }
  const onChange = (f) => listeners.push(f);
  window.AnimalEngine = { load, list, get, save, set, exportFile, modelChoices, resolve, build, onChange, BUILTIN: () => clone(BUILTIN), isLoaded: () => loaded };
})();
