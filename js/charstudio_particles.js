'use strict';

/* Character Studio - Particles tab: browse / edit / save the presets in data/particles.json.
 * A preset keeps its name + description, and can be re-used elsewhere with different colour / texture / shape
 * (ParticleEngine.spawn(id, { color, texture, ref ... })). */
(() => {
  const A = CharStudio.api, PE = window.ParticleEngine, IE = window.InventoryEngine, clone = CharRig.clone;
  if (!PE || !A.editorScreen) return;
  const where = (r) => (r === 'file' ? ' → data/particles.json' : ' (browser storage — run tools/devserver.py to write the file, or ⬇ Export)');
  const persist = () => PE.save();
  let preview = null;   // { t, preset }

  // ------------------------------------------------------------------ live preview inside the studio viewport
  function startPreview(preset) {
    const vp = A.ensureViewport && A.ensureViewport();
    if (!vp) return;
    PE.clear();
    PE.setScene(vp.scene);
    const p = PE.norm(preset);
    const spawn = () => PE.spawn(p, { scene: vp.scene, pos: { x: 0, y: 0.25, z: 0 } });
    let h = spawn(), t = 0;
    const cycle = p.loop ? 0 : Math.max(1.2, (p.duration || 0) + (Array.isArray(p.life) ? p.life[1] : 1) + 0.6);
    A.S.fxTick = (dt) => {
      PE.update(dt); PE.beforeRender(vp.camera);
      t += dt;
      if (cycle && t > cycle) { t = 0; h = spawn(); }
    };
    preview = { stop() { if (h) h.stop(); } };
  }
  function stopPreview() { A.S.fxTick = null; PE.clear(); preview = null; }

  // ------------------------------------------------------------------ the tab
  A.registerTab('particles', {
    label: 'Particles',
    cards() {
      const cards = PE.list().map(p => ({ kind: 'card', id: p.id, label: p.name || p.id, sub: (p.description || '').slice(0, 44) || ((p.burst ? p.burst + ' burst' : p.emitRate + '/s')), icon: '✨', data: p }));
      cards.push({ kind: 'card', id: 'new', label: '+ New particle system', sub: 'emit planes or any part', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) {
      if (card.isNew) { stopPreview(); A.clearPreview(); info.textContent = 'Create a particle system'; return; }
      A.clearPreview(); startPreview(card.data);
      info.textContent = (card.data.description || card.label) + '  [' + card.id + ']';
    },
    choose(card, scr) { if (card.isNew) return create(scr); A.go('particleedit', { id: card.id }); },
    edit(card) { if (!card.isNew) A.go('particleedit', { id: card.id }); },
    copy(card, scr) { if (card.isNew) return; const c = clone(card.data); c.id = IE.uniqueId(PE.list().map(p => p.id), c.id + '_copy'); c.name += ' copy'; PE.upsert(c).then(() => { A.toast('Copied'); scr.refresh(); }); },
    del(card, scr) { if (card.isNew) return; A.confirmModal('Delete particle system "' + card.label + '"?', async () => { await PE.remove(card.id); stopPreview(); A.toast('Deleted'); scr.refresh(); }); },
  });
  function create(scr) {
    A.prompt('New particle system name', 'My Particles', async (n) => {
      if (!n) return;
      const p = clone(PE.DEFAULT_PRESET); p.id = IE.uniqueId(PE.list().map(x => x.id), n); p.name = n;
      await PE.upsert(p); scr.refresh(); A.go('particleedit', { id: p.id });
    });
  }

  // ------------------------------------------------------------------ editor
  A.registerScreen('particleedit', (params) => {
    const src = PE.get(params.id);
    const draft = PE.norm(src || { id: params.id });
    let saved = JSON.stringify(draft), scr, restartPending = false;
    const dirty = () => JSON.stringify(draft) !== saved;
    const restart = () => { if (restartPending) return; restartPending = true; setTimeout(() => { restartPending = false; startPreview(draft); }, 60); };
    const refill = () => { scr.refill(true); restart(); };
    async function save() {
      const r = await PE.upsert(draft); saved = JSON.stringify(draft);
      A.toast('Saved "' + draft.name + '"' + where(r), 3600); scr.refill(true);
    }
    function saveAsNew() {
      A.prompt('Name for the new preset', draft.name + ' 2', (n) => {
        if (!n) return;
        A.prompt('Description (what is it for?)', draft.description || '', async (d) => {
          const c = clone(draft); c.id = IE.uniqueId(PE.list().map(x => x.id), n); c.name = n; c.description = d || '';
          const r = await PE.upsert(c); A.toast('Saved as "' + n + '"' + where(r), 3600); A.go('particleedit', { id: c.id });
        });
      });
    }
    const R = (fn) => (v) => { fn(v); restart(); };
    const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set: R(set), step: 0.1, dec: 2 }, o || {});
    const rng = (key, def) => { if (!Array.isArray(draft[key])) draft[key] = def.slice(); return draft[key]; };
    const rangeRows = (label, key, def, o) => [
      num(label + ' (min)', () => rng(key, def)[0], (v) => { rng(key, def)[0] = v; }, o),
      num(label + ' (max)', () => rng(key, def)[1], (v) => { rng(key, def)[1] = v; }, o)];
    const dirv = (i) => num('Direction ' + 'XYZ'[i], () => rng('direction', [0, 1, 0])[i], (v) => { rng('direction', [0, 1, 0])[i] = v; }, { step: 0.1, dec: 1, min: -1, max: 1 });
    const pp = () => draft.particle;
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Description', get: () => draft.description || '', set: (v) => { draft.description = String(v); } },
        { kind: 'header', label: 'Emission' },
        num('Emit rate (per second)', () => draft.emitRate, (v) => { draft.emitRate = v; }, { step: 1, dec: 0, min: 0, max: 400 }),
        num('Burst (all at once)', () => draft.burst, (v) => { draft.burst = Math.round(v); }, { step: 1, dec: 0, min: 0, max: 300 }),
        { kind: 'toggle', label: 'Keeps emitting until stopped', get: () => !!draft.loop, set: (v) => { draft.loop = v; refill(); } }];
      if (!draft.loop) it.push(num('Emits for (s, 0 = burst only)', () => draft.duration || 0, (v) => { draft.duration = v; }, { step: 0.1, dec: 1, min: 0, max: 30 }));
      it.push(num('Max particles', () => draft.maxParticles, (v) => { draft.maxParticles = Math.round(v); }, { step: 10, dec: 0, min: 1, max: 600 }),
        { kind: 'choice', label: 'Emitter shape', get: () => draft.emitter.shape, options: ['point', 'sphere', 'disc', 'box'].map(v => ({ v, l: v })), set: (v) => { draft.emitter.shape = v; refill(); } });
      if (draft.emitter.shape === 'sphere' || draft.emitter.shape === 'disc') it.push(num('Emitter radius', () => draft.emitter.radius, (v) => { draft.emitter.radius = v; }, { step: 0.05, dec: 2, min: 0, max: 10 }));
      if (draft.emitter.shape === 'box') for (let i = 0; i < 3; i++) it.push(num('Emitter size ' + 'XYZ'[i], () => (draft.emitter.size || [0.4, 0.1, 0.4])[i], (v) => { draft.emitter.size = draft.emitter.size || [0.4, 0.1, 0.4]; draft.emitter.size[i] = v; }, { step: 0.1, dec: 1, min: 0, max: 20 }));
      it.push({ kind: 'toggle', label: 'Particles stay in the world (not on the emitter)', get: () => draft.worldSpace !== false, set: (v) => { draft.worldSpace = v; restart(); } },
        { kind: 'header', label: 'Motion' },
        ...rangeRows('Life (s)', 'life', [0.6, 1.2], { step: 0.05, dec: 2, min: 0.05, max: 20 }),
        ...rangeRows('Speed', 'speed', [1.5, 3], { step: 0.1, dec: 1, min: -30, max: 60 }),
        num('Spread angle (°)', () => draft.spread, (v) => { draft.spread = v; }, { step: 5, dec: 0, min: 0, max: 180 }),
        dirv(0), dirv(1), dirv(2),
        num('Gravity (negative = floats up)', () => draft.gravity, (v) => { draft.gravity = v; }, { step: 0.5, dec: 1, min: -30, max: 60 }),
        num('Drag', () => draft.drag, (v) => { draft.drag = v; }, { step: 0.1, dec: 1, min: 0, max: 10 }),
        ...rangeRows('Start rotation (°)', 'rotation', [0, 360], { step: 15, dec: 0, min: -720, max: 720 }),
        ...rangeRows('Spin (°/s)', 'spin', [-90, 90], { step: 15, dec: 0, min: -1440, max: 1440 }),
        { kind: 'header', label: 'Look' },
        ...rangeRows('Size', 'size', [0.15, 0.3], { step: 0.05, dec: 2, min: 0.01, max: 10 }),
        num('Size at end of life (×)', () => draft.sizeEnd, (v) => { draft.sizeEnd = v; }, { step: 0.1, dec: 1, min: 0, max: 10 }),
        { kind: 'color', label: 'Colour at start', get: () => rng('color', ['#ffffff', '#ffffff'])[0], set: (v) => { rng('color', ['#ffffff', '#ffffff'])[0] = v; restart(); } },
        { kind: 'color', label: 'Colour at end', get: () => rng('color', ['#ffffff', '#ffffff'])[1], set: (v) => { rng('color', ['#ffffff', '#ffffff'])[1] = v; restart(); } },
        num('Opacity at start', () => rng('opacity', [1, 0])[0], (v) => { rng('opacity', [1, 0])[0] = v; }, { step: 0.05, dec: 2, min: 0, max: 1 }),
        num('Opacity at end', () => rng('opacity', [1, 0])[1], (v) => { rng('opacity', [1, 0])[1] = v; }, { step: 0.05, dec: 2, min: 0, max: 1 }),
        { kind: 'choice', label: 'Blending', get: () => draft.blend || 'normal', options: [{ v: 'normal', l: 'normal' }, { v: 'add', l: 'glowing (additive - fades out on bright backgrounds)' }], set: (v) => { draft.blend = v; restart(); } },
        { kind: 'header', label: 'What is emitted' },
        { kind: 'choice', label: 'Particle is', get: () => pp().kind || 'plane', options: [{ v: 'plane', l: 'a flat plane (size / texture)' }, { v: 'part', l: 'an object / part from a library' }], set: (v) => { pp().kind = v; if (v === 'part' && !pp().ref) pickPart(); else refill(); } });
      if (pp().kind === 'part') {
        it.push({ kind: 'info', label: 'Part', get: () => (pp().ref ? pp().ref.src + ': ' + pp().ref.id : 'none chosen') },
          { kind: 'action', label: '🧩 Choose the part…', onSelect: pickPart });
      } else {
        it.push({ kind: 'choice', label: 'Texture', get: () => (pp().tex ? 'custom' : (pp().texture || 'soft')), options: PE.TEXTURES.map(v => ({ v, l: v })).concat(pp().tex ? [{ v: 'custom', l: 'custom (painted)' }] : []), set: (v) => { if (v !== 'custom') { pp().texture = v; delete pp().tex; } restart(); } },
          num('Plane width', () => pp().width || 1, (v) => { pp().width = v; }, { step: 0.1, dec: 1, min: 0.1, max: 10 }),
          num('Plane height', () => pp().height || 1, (v) => { pp().height = v; }, { step: 0.1, dec: 1, min: 0.1, max: 10 }),
          { kind: 'toggle', label: 'Visible from both sides', get: () => pp().doubleSided !== false, set: (v) => { pp().doubleSided = v; restart(); } },
          { kind: 'toggle', label: 'Always faces the camera', get: () => pp().billboard !== false, set: (v) => { pp().billboard = v; restart(); } });
      }
      it.push({ kind: 'header', label: 'Actions' },
        { kind: 'action', label: '▶ Replay preview', onSelect: () => startPreview(draft) },
        { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '➕ Save as a new preset (name + description)…', onSelect: saveAsNew },
        { kind: 'action', label: '⬇ Export particles.json', onSelect: () => IE.exportFile('particles.json') });
      return it;
    }
    function pickPart() {
      A.pickOption('Load a part from…', CharRig.listPartSources().map(x => ({ v: x.src, l: x.label })), null, (srcId) => {
        const opts = CharRig.listPartChoices(srcId); if (!opts.length) return A.toast('Nothing in that library');
        A.pickOption('Choose a model', opts.map(o => Object.assign({ key: srcId + ':' + o.v }, o)), null, (id) => { pp().kind = 'part'; pp().ref = { src: srcId, id }; refill(); });
      });
    }
    scr = A.editorScreen('Particle editor', { items, dirty, save, enter: () => startPreview(draft), exit: () => { stopPreview(); } });
    return scr;
  });
})();
