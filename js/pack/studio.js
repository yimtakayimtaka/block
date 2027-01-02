/* Packs in the Character Studio: the "Export" and "Import" entries of the △ menu. */
(function () {
  'use strict';
  if (!window.CharStudio || !window.PackGame) return;
  const A = window.CharStudio.api, G = window.PackGame, M = window.PackModel, h = A.h;

  // which record a card stands for
  const BY_TAB = {
    chars: (c) => c.data && ['character', c.data.name], creatures: (c) => c.data && ['character', c.data.name],
    weapons: (c) => ['weapon', c.id], skins: (c) => ['weapon', c.id], tiles: (c) => ['tile', c.id], items: (c) => ['item', c.id], foods: (c) => ['food', c.id],
    shops: (c) => ['shop', c.id], quests: (c) => ['giver', c.id], crafts: (c) => ['craft', c.id], spells: (c) => ['spell', c.id], animals: (c) => ['animal', c.id],
    insects: (c) => ['animal', c.id], birds: (c) => ['animal', c.id], fish: (c) => ['fish', c.id], fishing: (c) => c.data && [c.what, c.data.id], modes: (c) => ['mode', c.id],
    particles: (c) => ['particle', c.id], views: (c) => ['view', c.id], voxels: (c) => ['voxel', c.id], enemies: (c) => ['enemy', c.id],
    behaviours: (c) => ['enemyBehaviour', c.id], enemymoves: (c) => ['enemyMove', c.id], lifecycles: (c) => ['lifecycle', c.id], statuses: (c) => ['status', c.id],
    scenes: (c) => ['scene', c.id],
  };
  function rootOf(card, scr) {
    if (!card || card.isNew || card.skelCard || card.run) return null;
    if (card.fishSkel) return { type: 'fishskel', id: card.fishSkel };
    if (scr.tab === 'skels') return { type: 'skeleton', id: card.id };
    if (scr.tab === 'anims') return { type: 'animation', id: card.id };
    if (scr.tab === 'parts') {
      if (!scr.slot) return null;
      const sl = CharRig.getSlot(CharRig.getSkeleton(scr.skel), scr.slot);
      return sl.kind === 'face' ? { type: 'face', id: card.id } : { type: 'part', id: M.partId(sl.file, card.id) };
    }
    const f = BY_TAB[scr.tab], r = f && f(card);
    return r && r[1] ? { type: r[0], id: r[1] } : null;
  }
  // every record the cards of this tab stand for
  function rootsOfTab(scr) {
    const items = (scr.panel && scr.panel.items) || [];
    if (scr.tab === 'parts' && !scr.slot) {
      const sk = CharRig.getSkeleton(scr.skel);
      return [{ type: 'skeleton', id: sk.id }];
    }
    return items.map(c => rootOf(c, scr)).filter(Boolean);
  }
  const everything = () => M.ORDER.flatMap(t => G.src.ids(t).map(id => ({ type: t, id })));

  // ------------------------------------------------------------------ export
  async function run(roots, opts) {
    try {
      const r = await G.exportPack(roots, opts);
      const n = r.pack.entries.length;
      if (r.missing.length) report('Exported, with gaps', ['Saved ' + r.file + ' with ' + n + ' records.', 'These are referred to but do not exist here, so they are not in the file:'].concat(r.missing.slice(0, 12).map(m => '• ' + M.TYPES[m.type] + ' "' + m.id + '" (used by ' + m.by + ')')));
      else A.toast('Saved ' + r.file + ' — ' + n + ' records', 4000);
    } catch (e) { console.warn(e); A.toast('Export failed: ' + e.message, 5000); }
  }
  function exportRoots(roots, name) {
    if (!roots.length) return A.toast('Nothing to export here');
    if (!roots.some(r => M.SKELETAL.includes(r.type))) return run(roots, { name });
    const pick = (mode) => () => run(roots, { name, mode });
    A.menuModal('Export "' + name + '" — what goes in the file?', [
      { key: 'cross', label: M.EXPORT_MODES.animations, run: pick('animations') },
      { key: 'square', label: M.EXPORT_MODES.skeleton, run: pick('skeleton') },
      { key: 'triangle', label: M.EXPORT_MODES.model, run: pick('model') },
      { key: 'circle', label: 'Cancel' },
    ]);
  }
  function exportMenu(card, scr) {
    const root = rootOf(card, scr);
    const tabName = (document.querySelector('.cs-tab.on') || {}).textContent || scr.tab;
    const b = [];
    if (root) b.push({ key: 'cross', label: 'This one: ' + card.label, run: () => exportRoots([root], M.splitPart(root.id)[1]) });
    b.push({ key: 'square', label: 'Everything on this tab (' + tabName + ')', run: () => exportRoots(rootsOfTab(scr), tabName) });
    b.push({ key: 'triangle', label: 'All my data (every library and saved level)', run: async () => { await G.ready(); run(everything(), { name: 'blockforge_all' }); } });
    b.push({ key: 'circle', label: 'Cancel' });
    A.menuModal('Export (.json)', b);
  }

  // ------------------------------------------------------------------ import
  function report(title, lines) {
    A.menuModal(title, [{ key: 'cross', label: 'OK' }], { note: '' , build(box) {
      box.appendChild(h('h2', null, title));
      lines.forEach(l => box.appendChild(h('div', { class: 'cs-sub', style: 'margin-bottom:3px' }, l)));
      box.appendChild(h('div', { class: 'cs-mbtns' }, h('div', { class: 'cs-mbtn', onclick: () => A.closeModal() }, h('b', null, '✕'), 'OK')));
    } });
  }
  const label = (e) => M.TYPES[e.type] + ' "' + M.splitPart(e.id)[1] + '"';
  function chooseFile(scr) {
    // browsers only open the file window for a click, tap or key press - never for a gamepad button
    const input = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
    input.addEventListener('change', async () => { const f = input.files && input.files[0]; input.remove(); if (f) importText(await f.text(), scr); });
    A.menuModal('Import (.json)', [
      { key: 'cross', label: 'Choose a file…', run: () => { document.body.appendChild(input); input.click(); } },
      { key: 'circle', label: 'Cancel' },
    ], { note: 'With a gamepad: click or tap "Choose a file" (or drop the file onto this screen) — browsers do not let a pad button open the file window.' });
  }
  async function importText(text, scr) {
    let r;
    try { r = await G.read(text); } catch (e) { console.warn(e); return A.toast('Import failed: ' + e.message, 5000); }
    if (!r.ok) return report('Cannot import this file', r.errors.slice(0, 14));
    const { pack, plan } = r;
    const go = async (overwrite) => {
      const res = await G.apply(pack, plan, overwrite);
      const lines = ['Added ' + res.added + ', replaced ' + res.replaced + ', kept yours ' + res.kept + ', already identical ' + res.same + '.'];
      if (plan.needs.length) lines.push('Referred to but not in the file or your game:', ...plan.needs.slice(0, 10).map(n => '• ' + M.TYPES[n.type] + ' "' + n.id + '" (used by ' + n.by + ')'));
      if (res.failed.length) lines.push('Could not be written: ' + res.failed.slice(0, 8).join(', '));
      CharRig.clearThumbs(); if (scr && scr.refresh) scr.refresh();
      report('Import finished', lines);
    };
    const summary = plan.fresh.length + ' new, ' + plan.differs.length + ' different from yours, ' + plan.same.length + ' identical.';
    if (!plan.differs.length) {
      if (!plan.fresh.length) return report('Nothing to import', ['Everything in "' + pack.name + '" is already here (' + plan.same.length + ' records).']);
      return A.menuModal('Import "' + pack.name + '"', [{ key: 'cross', label: 'Add ' + plan.fresh.length + ' new records', run: () => go(() => false) }, { key: 'circle', label: 'Cancel' }], { note: summary });
    }
    const oneByOne = () => {
      const choice = new Map(); let i = 0;
      const next = (rest) => {
        if (rest !== undefined) for (; i < plan.differs.length; i++) choice.set(plan.differs[i], rest);
        if (i >= plan.differs.length) return go((e) => !!choice.get(e));
        const e = plan.differs[i];
        const answer = (v) => () => { choice.set(e, v); i++; next(); };
        A.menuModal((i + 1) + ' of ' + plan.differs.length + ': ' + label(e) + ' already exists', [
          { key: 'cross', label: 'Keep mine', run: answer(false) },
          { key: 'square', label: 'Overwrite with the file\'s', run: answer(true) },
          { key: 'l1', label: 'Keep mine for all the rest', run: () => next(false) },
          { key: 'r1', label: 'Overwrite all the rest', run: () => next(true) },
          { key: 'circle', label: 'Cancel the whole import' },
        ]);
      };
      next();
    };
    A.menuModal('Import "' + pack.name + '"', [
      { key: 'cross', label: 'Keep mine — only add the new ones', run: () => go(() => false) },
      { key: 'square', label: 'Overwrite mine with the file\'s', run: () => go(() => true) },
      { key: 'triangle', label: 'Ask me one by one', run: oneByOne },
      { key: 'circle', label: 'Cancel' },
    ], { note: summary + ' Different: ' + plan.differs.slice(0, 6).map(label).join(', ') + (plan.differs.length > 6 ? ' …' : '') });
  }

  const menuButtons = (card, scr) => [
    { key: 'l2', label: 'Export (.json)…', run: () => exportMenu(card, scr) },
    { key: 'r2', label: 'Import (.json)…', run: () => chooseFile(scr) },
  ];
  // drop a pack file anywhere on the studio
  function wireDrop(root, getScreen) {
    root.addEventListener('dragover', (e) => e.preventDefault());
    root.addEventListener('drop', async (e) => { const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f || !/\.json$/i.test(f.name)) return; e.preventDefault(); const s = getScreen(); if (s && s.tab) importText(await f.text(), s); });
  }
  window.PackStudio = { rootOf, rootsOfTab, menuButtons, importText, exportRoots, wireDrop, everything };
})();
