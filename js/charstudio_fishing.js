'use strict';

/* Character Studio - Fishing tab: create / edit fish and baits (data/fishing.json).  Rods are weapons of type "fishing" (Weapons tab).
 * Fish: hit points, timing-ring difficulty (outer/inner sections, needle speed, change), bob pattern, weight, which baits attract it,
 *       and the food item it becomes when caught (so it can be cooked, crafted with, sold or eaten).
 * Baits: attract radius.  A bait also needs an item of the same id (created automatically). */
(() => {
  const A = CharStudio.api, F = window.Fishing15, IE = window.InventoryEngine, clone = CharRig.clone;
  if (!F || !A.editorScreen) return;
  const where = (r) => (r === 'file' ? ' → data/fishing.json' : ' (browser storage - run tools/devserver.py to write the file)');
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'new';
  async function saveAll() { const r = await F.save(); try { await IE.save('foods.json'); await IE.save('items.json'); } catch (e) { /* ignore */ } return r; }

  A.registerTab('fishing', {
    label: 'Fishing',
    cards() {
      const d = F.data(), cards = [];
      d.fish.forEach(f => cards.push({ kind: 'card', id: 'f:' + f.id, label: (f.icon || '🐟') + ' ' + f.name, sub: 'fish • ~' + Math.round(F.reelTimeOf(f)) + ' s reel • ' + (f.weight || 1) + ' kg', icon: f.icon || '🐟', data: f, what: 'fish' }));
      d.baits.forEach(b => cards.push({ kind: 'card', id: 'b:' + b.id, label: (b.icon || '🪱') + ' ' + b.name, sub: 'bait • radius ' + b.radius, icon: b.icon || '🪱', data: b, what: 'bait' }));
      cards.push({ kind: 'card', id: 'newfish', label: '+ New fish', sub: 'hp, timing ring, bobs, baits', icon: '➕', isNew: true, what: 'fish' });
      cards.push({ kind: 'card', id: 'newbait', label: '+ New bait', sub: 'attract radius', icon: '➕', isNew: true, what: 'bait' });
      return cards;
    },
    focus(card, scr, info) { if (card.what === 'fish' && !card.isNew && card.data.rig) previewFish(card.data.rig); else A.clearPreview(); info.textContent = card.isNew ? 'Create a new ' + card.what : (card.what === 'fish' ? 'Fish: ' : 'Bait: ') + card.label + '. Rods are weapons of type "fishing" (Weapons tab).'; },
    choose(card, scr) { if (card.isNew) return create(card.what, scr); A.go('fishedit', { what: card.what, id: card.data.id }); },
    edit(card) { if (!card.isNew) A.go('fishedit', { what: card.what, id: card.data.id }); },
    copy(card, scr) {
      if (card.isNew) return;
      const c = clone(card.data); c.id = c.id + '_copy'; c.name += ' copy';
      (card.what === 'fish' ? F.data().fish : F.data().baits).push(c);
      F.save().then(() => { A.toast('Copied'); scr.refresh(); });
    },
    del(card, scr) {
      if (card.isNew) return;
      A.confirmModal('Delete "' + card.label + '"?', async () => { const l = card.what === 'fish' ? F.data().fish : F.data().baits; const i = l.indexOf(card.data); if (i >= 0) l.splice(i, 1); await F.save(); scr.refresh(); });
    },
  });
  function create(what, scr) {
    A.prompt('New ' + what + ' name', what === 'fish' ? 'Big Bass' : 'Cheese', async (n) => {
      if (!n) return; const id = slug(n), d = F.data();
      if (what === 'fish') {
        const itemId = 'fish_' + id;
        if (!IE.data.foods.find(x => x.id === itemId)) IE.data.foods.push({ id: itemId, name: n, description: 'A freshly caught fish.', icon: '🐟', hp: 15, value: 10, fish: true });
        d.fish.push({ id, name: n, icon: '🐟', item: itemId, reelTime: 8, weight: 2, ring: { minOuter: 3, maxOuter: 6, minInner: 1, maxInner: 2, minSpeed: 150, maxSpeed: 210, minWidth: 44, maxWidth: 32, change: 0.2, interaction: 2, regain: 0.6 }, rig: { skeleton: 'basic', length: 0.5, height: 0.15, width: 0.1, colors: { body: '#8aa0b4', belly: '#e5edf3', fin: '#6f8397' } }, bobs: 2, bobPattern: 'sl', maxMisses: 9, baits: d.baits.map(b => b.id) });
      } else {
        if (!IE.data.items.find(x => x.id === id)) IE.data.items.push({ id, name: n + ' (bait)', description: 'Fishing bait.', icon: '🪱', value: 3, kind: 'item', bait: true });
        d.baits.push({ id, name: n, icon: '🪱', radius: 6 });
      }
      await saveAll(); scr.refresh(); A.go('fishedit', { what, id });
    });
  }

  // ---- practice mode: play the timing ring with this fish's settings (nothing is saved, no rod or water needed)
  function practice(f) {
    const R = window.RingGame; if (!R) { A.toast('ringgame.js missing'); return; }
    const cfg = F.data().ringCfg, lv = F.ringOf(f).interaction;
    const mk = () => { const s = R.create(F.ringOf(f), { cfg }); return { s, hp: 100, unit: 100 / F.plan(f).hits, misses: 0, last: '', lastT: 0, aim: { mag: 0, value: 0, ang: null }, done: '', regain: 0 }; };
    let g = mk(), raf = 0, prev = performance.now(), held = {}, kb = 0;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(8,12,20,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#e2e8f0;font:14px system-ui,sans-serif;user-select:none';
    document.body.appendChild(box);
    const maxMiss = F.maxMissesOf(f);
    function lose(r) { g.misses++; if (r.missedZone) { g.hp = Math.min(100, g.hp + g.unit * (g.s.p.regain == null ? 0.6 : g.s.p.regain)); g.regain = 0.8; } }
    function press() {
      if (g.done) { g = mk(); return; }
      const r = R.press(g.s, g.aim.mag, g.aim.ang); F.buzz(null, r.grade === 'perfect' ? 'perfect' : r.grade === 'miss' ? 'miss' : 'good');
      g.last = r.grade + (r.grade === 'miss' ? (r.wrongAngle ? ' (wrong spot on the ring - fish recovers)' : '') : ' / ' + r.power + ' power'); g.lastT = 1;
      if (r.grade === 'miss') lose(r); else g.hp -= g.unit * r.damage;
      if (g.hp <= 0) { g.done = '🎣 Caught!'; F.buzz(null, 'caught'); } else if (g.misses > maxMiss) g.done = '💨 It got away';
    }
    function close() { cancelAnimationFrame(raf); window.removeEventListener('keydown', kd, true); window.removeEventListener('keyup', ku, true); box.remove(); }
    function kd(e) {
      if (e.key === 'Escape' || e.key === 'x' || e.key === 'X') { close(); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === ' ' || e.key === 'Enter') { if (!e.repeat) press(); e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'r' || e.key === 'R') { g = mk(); return; }
      held[e.key.toLowerCase()] = true; if (e.key.startsWith('Arrow')) e.preventDefault();
    }
    function ku(e) { delete held[e.key.toLowerCase()]; }
    window.addEventListener('keydown', kd, true); window.addEventListener('keyup', ku, true);
    let padPrev = false;
    function loop(now) {
      const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
      let x = (held.d || held.arrowright ? 1 : 0) - (held.a || held.arrowleft ? 1 : 0), y = (held.s || held.arrowdown ? 1 : 0) - (held.w || held.arrowup ? 1 : 0);
      const km = Math.hypot(x, y); if (km > 0) { kb = Math.min(1, (kb || 0.25) + 0.9 * dt); x = x / km * kb; y = y / km * kb; } else kb = 0;
      try { const gp = (navigator.getGamepads && [].find.call(navigator.getGamepads(), q => q)); if (gp) { const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0; if (Math.hypot(ax, ay) > 0.05) { x = ax; y = ay; } const b = gp.buttons[0] && gp.buttons[0].pressed || gp.buttons[2] && gp.buttons[2].pressed; if (b && !padPrev) press(); padPrev = !!b; if (gp.buttons[1] && gp.buttons[1].pressed) { close(); return; } } } catch (e) { /* no pad */ }
      g.aim = R.stick(x, y, g.s.cfg);
      if (!g.done) {
        for (const ev of R.update(g.s, dt)) if (ev.type === 'passed') { lose({ missedZone: true }); g.last = 'miss (section passed - fish recovers)'; g.lastT = 1; if (g.misses > maxMiss) g.done = '💨 It got away'; }
      }
      g.lastT = Math.max(0, g.lastT - dt); g.regain = Math.max(0, g.regain - dt);
      const st = g.s.stats, pct = Math.max(0, Math.round(g.hp)), lvTxt = ['', 'press fire in the zone', 'press fire + tilt stick to the lit band', 'press fire + point the stick at the zone + tilt to the lit band'][lv];
      box.innerHTML = '<div style="font-size:18px;margin-bottom:6px">' + (f.icon || '🐟') + ' Practice: ' + f.name + ' <span style="opacity:.6;font-size:12px">(level ' + lv + (g.s.dir < 0 ? ', reversed' : '') + ')</span></div>'
        + R.svg(g.s, 340, { mag: g.aim.mag, ang: g.aim.ang })
        + '<div style="width:340px;display:flex;justify-content:space-between;margin-top:8px"><span>🐟 Fish power</span><b style="color:' + (g.regain > 0 ? '#f87171' : '#e2e8f0') + '">' + pct + '%' + (g.regain > 0 ? ' ▲' : '') + '</b></div>'
        + '<div style="width:340px;height:12px;background:#334155;border-radius:6px;margin:2px 0 8px;overflow:hidden"><div style="width:' + pct + '%;height:100%;background:hsl(' + Math.round(1.2 * (100 - pct)) + ',80%,48%)"></div></div>'
        + '<div>misses ' + g.misses + '/' + maxMiss + ' &nbsp; perfect ' + st.perfect + ' early ' + st.early + ' late ' + st.late + (lv >= 2 ? ' &nbsp; stick ' + Math.round(g.aim.value) + '/' + g.s.cfg.stickMax : '') + '</div>'
        + '<div style="height:22px;font-size:17px;color:' + (g.last.startsWith('perfect') ? '#4ade80' : g.last.startsWith('miss') ? '#f87171' : '#fbbf24') + ';opacity:' + (0.35 + g.lastT * 0.65) + '">' + (g.last || '&nbsp;') + '</div>'
        + '<div style="font-size:20px;margin:4px">' + (g.done || '') + '</div>'
        + '<div style="opacity:.8;margin-top:6px">Level ' + lv + ': ' + lvTxt + '</div>'
        + '<div style="opacity:.7;margin-top:4px">Space / Enter / pad ✕ = fire &nbsp; WASD / arrows / left stick = stick &nbsp; R = restart &nbsp; Esc / X / pad ○ = close</div>'
        + '<div style="opacity:.6">Zones ' + R.outerNow(g.s) + ' &nbsp; bands ' + R.innerNow(g.s) + ' &nbsp; needle ' + Math.round(R.speedNow(g.s)) + '°/s &nbsp; width ' + Math.round(R.widthNow(g.s)) + '° &nbsp; (rotation ' + Math.max(0, Math.floor(g.s.theta / 360)) + ')</div>';
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
  }
  A.registerScreen('fishedit', (params) => {
    const isFish = params.what === 'fish', list = () => (isFish ? F.data().fish : F.data().baits);
    const src = list().find(x => x.id === params.id); const draft = clone(src); let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    const prev = () => { if (isFish && draft.rig) previewFish(draft.rig); };
    async function save() { const i = list().findIndex(x => x.id === draft.id); if (i >= 0) list()[i] = clone(draft); const r = await saveAll(); saved = JSON.stringify(draft); A.toast('Saved' + where(r), 3600); scr.refill(true); }
    const num = (label, key, min, max, step, dec) => ({ kind: 'num', label, get: () => Number(draft[key]) || 0, set: (v) => { draft[key] = v; }, min, max, step, dec });
    function items() {
      const it = [{ kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
        { kind: 'text', label: 'Icon (emoji)', get: () => draft.icon || '', set: (v) => { draft.icon = String(v); } }];
      if (isFish) {
        if (!draft.ring) draft.ring = F.ringOf(draft);
        const rn = (label, key, min, max, step, dec) => ({ kind: 'num', label, get: () => Number(draft.ring[key]) || 0, set: (v) => { draft.ring[key] = v; if (!/Width$/.test(key) && key.startsWith('min') && draft.ring['max' + key.slice(3)] < v) draft.ring['max' + key.slice(3)] = v; if (!/Width$/.test(key) && key.startsWith('max') && draft.ring['min' + key.slice(3)] > v) draft.ring['min' + key.slice(3)] = v; }, min, max, step, dec });
        it.push({ kind: 'num', label: 'Time to reel in, perfect play (seconds)', get: () => F.reelTimeOf(draft), set: (v) => { draft.reelTime = v; }, min: 2, max: 60, step: 1, dec: 0 },
          { kind: 'info', label: 'Perfect hits that takes (worked out from the ring settings; zones keep coming until caught)', get: () => F.plan(draft).hits }, num('Weight (kg)', 'weight', 0.1, 500, 0.5, 1), num('Misses before it escapes', 'maxMisses', 1, 60, 1, 0));
        it.push({ kind: 'header', label: 'Timing ring difficulty - mainly needle speed, power bands and zone width (start values move to the end values each rotation by Change)' },
          rn('Zone width - start (deg, min 20)', 'minWidth', 20, 180, 1, 0), rn('Zone width - at full difficulty (deg)', 'maxWidth', 20, 180, 1, 0),
          rn('Inner sections (power bands) - min', 'minInner', 1, 5, 1, 0), rn('Inner sections (power bands) - max', 'maxInner', 1, 5, 1, 0),
          rn('Needle speed - min (deg/s)', 'minSpeed', 30, 720, 5, 0), rn('Needle speed - max (deg/s)', 'maxSpeed', 30, 720, 5, 0),
          rn('Zone spacing tightness - min (gap never over 100 deg)', 'minOuter', 1, 40, 1, 0), rn('Zone spacing tightness - max', 'maxOuter', 1, 40, 1, 0),
          rn('Change per rotation (0-1)', 'change', 0, 1, 0.05, 2));
        it.push({ kind: 'header', label: 'Interaction' },
          { kind: 'choice', label: 'Interaction level', get: () => draft.ring.interaction || 2, options: [{ v: 1, l: '1 - press fire in the zone' }, { v: 2, l: '2 - + tilt stick to the lit band' }, { v: 3, l: '3 - + point stick at the zone and tilt' }], set: (v) => { draft.ring.interaction = Number(v); scr.refill(true); } },
          rn('Power the fish regains per missed section (x one perfect hit)', 'regain', 0, 3, 0.1, 1),
          { kind: 'toggle', label: 'Reverse needle (counter-clockwise; not used by the game yet)', get: () => !!draft.ring.reverse, set: (v) => { draft.ring.reverse = !!v; } });
        it.push({ kind: 'header', label: 'Float bobbing before the real bite' },
          num('Fake pulls (bobs)', 'bobs', 0, 12, 1, 0),
          { kind: 'text', label: 'Bob pattern (s = short, l = long)', get: () => draft.bobPattern || '', set: (v) => { draft.bobPattern = String(v).toLowerCase().replace(/[^sl]/g, ''); } });
        if (!draft.rig) draft.rig = { skeleton: 'basic', length: 0.5, height: 0.15, width: 0.1, colors: {} }; draft.rig.colors = draft.rig.colors || {};
        const rg = (label, key, min, max, step, dec) => ({ kind: 'num', label, get: () => Number(draft.rig[key]) || 0, set: (v) => { draft.rig[key] = v; prev(); }, min, max, step, dec });
        const rc = (label, key) => ({ kind: 'text', label, get: () => draft.rig.colors[key] || '', set: (v) => { const c = String(v).trim(); if (/^#[0-9a-f]{6}$/i.test(c)) { draft.rig.colors[key] = c; prev(); } } });
        it.push({ kind: 'header', label: 'Skeleton model (js/fishrig.js, data/fishrig.json) - shown while fighting and when caught' },
          { kind: 'choice', label: 'Skeleton', get: () => draft.rig.skeleton || 'basic', options: () => Object.keys(window.FishRig ? FishRig.skeletons() : { basic: 1 }).map(k => ({ v: k, l: k })), set: (v) => { draft.rig.skeleton = v; prev(); } },
          rg('Length (world units)', 'length', 0.1, 4, 0.05, 2), rg('Body height', 'height', 0.02, 1.5, 0.01, 2), rg('Body width', 'width', 0.02, 1.5, 0.01, 2),
          rc('Body colour (#rrggbb)', 'body'), rc('Belly colour', 'belly'), rc('Fin colour', 'fin'), rc('Lip colour', 'lip'));
        it.push({ kind: 'action', label: '🎯 Practice / try this fish', onSelect: () => practice(draft) });
        it.push({ kind: 'choice', label: 'Item when caught', options: IE.data.foods.map(f => ({ v: f.id, l: f.name })), get: () => draft.item, set: (v) => { draft.item = v; } });
        it.push({ kind: 'header', label: 'Baits it responds to' });
        for (const b of F.data().baits) it.push({ kind: 'toggle', label: b.icon + ' ' + b.name, get: () => (draft.baits || []).includes(b.id), set: (v) => { draft.baits = (draft.baits || []).filter(x => x !== b.id); if (v) draft.baits.push(b.id); } });
        it.push({ kind: 'info', label: 'The fish model is the "prims" of its food item - edit it in the Foods tab (Edit as voxels). It is shown when the fish is caught.' });
        it.push({ kind: 'info', label: 'Edit the caught-fish food (HP restored, cooking, selling price) in the Foods tab.' });
      } else {
        it.push(num('Attract radius (tiles)', 'radius', 1, 60, 1, 0));
        it.push({ kind: 'info', label: 'A bigger radius makes bites come sooner. Fish choose which baits they like in the fish editor.' });
      }
      it.push({ kind: 'header', label: 'Actions' }, { kind: 'action', label: '💾 Save', onSelect: save });
      return it;
    }
    scr = A.editorScreen(isFish ? 'Fish editor' : 'Bait editor', { items, dirty, save, enter: prev });
    return scr;
  });

  // ================================================================== fish models: preview, Fish tab, fish skeleton editor
  const FR = window.FishRig;
  function previewFish(spec, draftSkel) {
    if (!FR) { A.clearPreview(); return null; }
    let r, tbl = FR.skeletons(), old;
    if (draftSkel) { old = tbl[draftSkel.id]; tbl[draftSkel.id] = draftSkel.sk; }
    try { r = FR.build(Object.assign({}, spec, draftSkel ? { skeleton: draftSkel.id } : {})); } catch (e) { r = null; }
    if (draftSkel) { if (old) tbl[draftSkel.id] = old; else delete tbl[draftSkel.id]; }
    if (!r) { A.clearPreview(); return null; }
    const holder = new THREE.Group(); holder.add(r.group); FR.fit(r.group, 1.6);
    A.setPreviewGroup(holder, (dt) => FR.animate(r, dt, { swim: 0.8, gape: 0.2 + 0.2 * Math.sin(r.t * 2), flap: 1 }));
    return holder;
  }
  A.fishPreview = previewFish;
  const skelIdOf = (n) => { let id = slug(n), k = 2; const t = FR.skeletons(); while (t[id]) id = slug(n) + '_' + k++; return id; };
  A.fishSkelCopy = (id, done) => { const t = FR.skeletons(), c = clone(t[id]), nid = skelIdOf(id + '_copy'); c.name = (c.name || id) + ' copy'; t[nid] = c; FR.save().then(() => { A.toast('Copied'); done && done(); }); };
  A.fishSkelDelete = (id, done) => {
    if (id === 'basic') return A.toast('The basic fish skeleton is required by the game');
    const use = F.data().fish.filter(f => f.rig && f.rig.skeleton === id); if (use.length) return A.toast('Used by fish: ' + use.map(f => f.name).join(', '));
    A.confirmModal('Delete fish skeleton "' + id + '"?', async () => { delete FR.skeletons()[id]; await FR.save(); done && done(); });
  };

  A.registerTab('fish', {
    label: 'Fish',
    cards() {
      const cards = F.data().fish.map(f => ({ kind: 'card', id: f.id, label: (f.icon || '🐟') + ' ' + f.name, sub: 'skeleton ' + ((f.rig && f.rig.skeleton) || 'basic') + ' • ' + ((f.rig && f.rig.length) || 0.5) + ' long', icon: f.icon || '🐟', data: f }));
      cards.push({ kind: 'card', id: 'new', label: '+ New fish', sub: 'model, colours, skeleton (behaviour: Fishing tab)', icon: '➕', isNew: true });
      return cards;
    },
    focus(card, scr, info) { if (card.isNew) { A.clearPreview(); info.textContent = 'Create a fish with its own model'; return; } previewFish(card.data.rig || {}); info.textContent = card.label + ' - ' + ((card.data.rig && card.data.rig.skeleton) || 'basic') + ' skeleton'; },
    choose(card, scr) { if (card.isNew) return create('fish', scr); A.go('fishmodel', { id: card.data.id }); },
    edit(card) { if (!card.isNew) A.go('fishmodel', { id: card.data.id }); },
    copy(card, scr) { if (card.isNew) return; const c = clone(card.data); c.id = c.id + '_copy'; c.name += ' copy'; F.data().fish.push(c); F.save().then(() => { A.toast('Copied'); scr.refresh(); }); },
    del(card, scr) { if (card.isNew) return; A.confirmModal('Delete fish "' + card.label + '"?', async () => { const l = F.data().fish, i = l.indexOf(card.data); if (i >= 0) l.splice(i, 1); await F.save(); scr.refresh(); }); },
  });
  A.registerScreen('fishmodel', (params) => {
    const l = () => F.data().fish, src = l().find(x => x.id === params.id), draft = clone(src); let saved = JSON.stringify(draft), scr;
    if (!draft.rig) draft.rig = { skeleton: 'basic', length: 0.5, height: 0.15, width: 0.1, colors: {} }; draft.rig.colors = draft.rig.colors || {};
    const dirty = () => JSON.stringify(draft) !== saved, prev = () => previewFish(draft.rig);
    async function save() { const i = l().findIndex(x => x.id === draft.id); if (i >= 0) l()[i] = clone(draft); const r = await saveAll(); saved = JSON.stringify(draft); A.toast('Saved' + where(r), 3600); scr.refill(true); }
    const rg = (label, key, min, max, step) => ({ kind: 'num', label, get: () => Number(draft.rig[key]) || 0, set: (v) => { draft.rig[key] = v; prev(); }, min, max, step, dec: 2 });
    const rc = (label, key) => ({ kind: 'text', label: label + ' (#rrggbb)', get: () => draft.rig.colors[key] || FR.DEFAULT_COLORS[key] || '', set: (v) => { const c = String(v).trim(); if (/^#[0-9a-f]{6}$/i.test(c)) { draft.rig.colors[key] = c; prev(); } } });
    const items = () => [
      { kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') + '  (' + draft.id + ')' },
      { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v); } },
      { kind: 'choice', label: 'Skeleton', get: () => draft.rig.skeleton || 'basic', options: () => Object.keys(FR.skeletons()).map(k => ({ v: k, l: (FR.skeletons()[k].name || k) })), set: (v) => { draft.rig.skeleton = v; prev(); } },
      rg('Length (world units)', 'length', 0.1, 4, 0.05), rg('Body height', 'height', 0.02, 1.5, 0.01), rg('Body width', 'width', 0.02, 1.5, 0.01),
      rc('Body', 'body'), rc('Belly', 'belly'), rc('Fin', 'fin'), rc('Lip', 'lip'), rc('Eye', 'eye'), rc('Pupil', 'pupil'),
      { kind: 'header', label: 'Actions' },
      { kind: 'action', label: '🦴 Edit this skeleton (bones / shapes)', onSelect: () => A.go('fishskeledit', { id: draft.rig.skeleton || 'basic' }) },
      { kind: 'action', label: '🎣 Edit fishing behaviour (timing ring, baits)', onSelect: () => A.go('fishedit', { what: 'fish', id: draft.id }) },
      { kind: 'action', label: '💾 Save fish', onSelect: save },
      { kind: 'action', label: '⬇ Export fish skeletons', onSelect: () => FR.exportFile() }];
    scr = A.editorScreen('Fish model', { items, dirty, save, enter: prev });
    return scr;
  });

  A.registerScreen('fishskeledit', (params) => {
    const id = params.id, draft = clone(FR.skeletons()[id]); let saved = JSON.stringify(draft), scr;
    draft.swim = draft.swim || { order: [], weights: {}, wave: 0.95, amp: 0.4, rate: 7 };
    const dirty = () => JSON.stringify(draft) !== saved, prev = () => previewFish({ length: 0.5, height: 0.15, width: 0.1, colors: {} }, { id, sk: draft });
    async function save() { FR.skeletons()[id] = clone(draft); const r = await FR.save(); saved = JSON.stringify(draft); A.toast('Saved fish skeleton' + (r === 'file' ? ' → data/fishrig.json' : ' (browser storage)'), 3600); scr.refill(true); }
    const n3 = (obj, key, label, i, min, max, step) => ({ kind: 'num', label, get: () => Number(obj[key][i]) || 0, set: (v) => { obj[key][i] = v; prev(); }, min, max, step, dec: 3 });
    const COLS = ['body', 'belly', 'fin', 'lip', 'eye', 'pupil'];
    function items() {
      const it = [{ kind: 'header', label: (draft.name || id) + (dirty() ? '  •  unsaved' : '') + '  (' + id + ')' },
        { kind: 'text', label: 'Name', get: () => draft.name || id, set: (v) => { draft.name = String(v); } },
        { kind: 'num', label: 'Span (length units the bone offsets are measured in)', get: () => draft.span || 1.2, set: (v) => { draft.span = v; prev(); }, min: 0.2, max: 4, step: 0.05, dec: 2 },
        { kind: 'num', label: 'Swim - tail beat rate', get: () => draft.swim.rate || 7, set: (v) => { draft.swim.rate = v; }, min: 1, max: 20, step: 0.5, dec: 1 },
        { kind: 'num', label: 'Swim - bend amount', get: () => draft.swim.amp || 0.4, set: (v) => { draft.swim.amp = v; }, min: 0, max: 1.5, step: 0.02, dec: 2 },
        { kind: 'num', label: 'Swim - wave length along the body', get: () => draft.swim.wave || 0.95, set: (v) => { draft.swim.wave = v; }, min: 0.1, max: 3, step: 0.05, dec: 2 },
        { kind: 'header', label: 'Bones - offset from the parent bone (fractions of length / height / width)' }];
      for (const b of draft.bones) {
        if (!b.parent) continue;
        it.push({ kind: 'info', label: '🦴 ' + b.id, get: () => 'parent ' + b.parent }, n3(b, 'at', '   forward', 0, -1.5, 1.5, 0.01), n3(b, 'at', '   up', 1, -1.5, 1.5, 0.01), n3(b, 'at', '   sideways', 2, -1.5, 1.5, 0.01));
      }
      it.push({ kind: 'header', label: 'Shapes - what is attached to the bones' });
      draft.shapes.forEach((sh, i) => {
        it.push({ kind: 'info', label: '🔷 #' + (i + 1) + ' on ' + sh.bone, get: () => sh.kind + (sh.fin ? ' (' + sh.fin + ')' : '') },
          { kind: 'choice', label: '   colour', get: () => sh.color || 'body', options: COLS.map(c => ({ v: c, l: c })), set: (v) => { sh.color = v; prev(); } },
          n3(sh, 'pos', '   position forward', 0, -1.5, 1.5, 0.01), n3(sh, 'pos', '   position up', 1, -1.5, 1.5, 0.01), n3(sh, 'pos', '   position sideways', 2, -1.5, 1.5, 0.01),
          n3(sh, 'size', '   size length', 0, 0.005, 3, 0.01), n3(sh, 'size', '   size height', 1, 0.005, 3, 0.01), n3(sh, 'size', '   size width', 2, 0.005, 3, 0.01),
          { kind: 'action', label: '   🗑 Remove shape #' + (i + 1), onSelect: () => { draft.shapes.splice(i, 1); prev(); scr.refill(true); } });
      });
      it.push({ kind: 'header', label: 'Actions' },
        { kind: 'choice', label: 'Add a ball shape to bone', get: () => '', options: [{ v: '', l: '(choose a bone)' }].concat(draft.bones.map(b => ({ v: b.id, l: b.id }))), set: (v) => { if (!v) return; draft.shapes.push({ bone: v, kind: 'ellipsoid', pos: [0, 0, 0], size: [0.2, 0.2, 0.2], unit: 'L', color: 'body' }); prev(); scr.refill(true); } },
        { kind: 'action', label: '💾 Save skeleton', onSelect: save });
      return it;
    }
    scr = A.editorScreen('Fish skeleton', { items, dirty, save, enter: prev });
    return scr;
  });
})();
