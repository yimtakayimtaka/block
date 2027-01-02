'use strict';

/* Character Studio - a Vehicles tab, and one tab for every tile group in the tile set (surface, furniture, action ...).
 * Vehicle changes are saved with Vehicles.saveDef (data/vehicles.json); tile changes with TileStore. */
(() => {
  const A = window.CharStudio && CharStudio.api;
  if (!A) return;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const meta = (t) => (t && t.data && t.data.metadata) || {};
  let spin = 0;

  function show(group, fit) {
    if (!group) { A.clearPreview(); return; }
    const holder = new THREE.Group(); holder.add(group); holder.scale.set(fit, fit, fit);
    A.setPreviewGroup(holder, (dt) => { spin += dt * 0.6; holder.rotation.y = spin; });
  }
  const box = (color) => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color }));
  function placeInWorld(id, what) {
    const p = window.WorldEngine?.players?.[0];
    if (!p || window.StateStore?.state?.screen === 'menu') { A.toast('Start a game or the editor first, then place it from here', 3200); return; }
    CharStudio.close();
    const pos = { x: p.pos.x + Math.sin(p.yaw || 0) * 3.5, y: p.pos.y, z: p.pos.z + Math.cos(p.yaw || 0) * 3.5 };
    const ok = what === 'vehicle' ? GameplayEngine.spawnVehicleAt(id, pos, p.yaw || 0) : !!WorldEngine.setBlock(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z), id);
    window.UIEngine?.showPlayerToast?.(p.id, ok ? 'Placed in front of you' : 'There is no room for it there', 2600);
  }

  // ------------------------------------------------------------------ vehicles
  if (window.Vehicles) {
    const vehicleMesh = (d) => (d.builtIn ? window.GameplayEngine?.createCarMesh?.() : Vehicles.build(d.id));
    const describe = (d) => `${d.seats.length} seat${d.seats.length === 1 ? '' : 's'} • ${d.luggage} storage • ${d.fuel && d.fuel.enabled ? d.fuel.capacity + ' L tank' : 'no fuel limit'}`;
    const edit = (id) => A.go('vehicledef', { id });
    A.registerTab('vehicles', {
      label: 'Vehicles',
      cards() { return Vehicles.list().map((d) => ({ kind: 'card', id: d.id, label: d.icon + ' ' + d.name, sub: describe(d), icon: d.icon, data: d })); },
      focus(card, scr, info) { const d = card.data; try { const g = vehicleMesh(d); show(g && (g.group || g.root || g), 0.4); } catch (e) { A.clearPreview(); } info.textContent = card.label + '  —  ' + describe(d); },
      choose(card) { edit(card.id); },
      edit(card) { edit(card.id); },
      menu(card) { return [{ key: 'square', label: 'Edit properties', run: () => edit(card.id) }, { key: 'triangle', label: 'Place one in the world', run: () => placeInWorld(card.id, 'vehicle') }]; },
    });
    A.registerScreen('vehicledef', (params) => {
      const src = Vehicles.get(params.id);
      const draft = { name: src.name, health: src.health || 100, luggage: src.luggage || 0, hasLights: src.hasLights !== false, hasHorn: src.hasHorn !== false, fuel: Object.assign({ enabled: false, capacity: 40, mpg: 40 }, src.fuel || {}) };
      let saved = JSON.stringify(draft), scr;
      const dirty = () => JSON.stringify(draft) !== saved;
      async function save() { const r = await Vehicles.saveDef(params.id, clone(draft)); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '"' + (r === 'file' ? ' → data/vehicles.json' : ' (browser storage)'), 3200); scr.refill(true); }
      const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set: (v) => { set(v); scr.refill(true); }, dec: 0 }, o);
      const toggle = (label, get, set) => ({ kind: 'toggle', label, get, set: (v) => { set(!!v); scr.refill(true); } });
      const items = () => [
        { kind: 'header', label: src.icon + ' ' + draft.name + (dirty() ? '  •  unsaved' : '') },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = String(v) || src.name; scr.refill(true); } },
        num('Health', () => draft.health, (v) => { draft.health = Math.round(v); }, { step: 10, min: 10, max: 2000 }),
        num('Storage slots', () => draft.luggage, (v) => { draft.luggage = Math.round(v); }, { step: 1, min: 0, max: 40 }),
        toggle('Has usable lights', () => draft.hasLights, (v) => { draft.hasLights = v; }),
        toggle('Has a horn', () => draft.hasHorn, (v) => { draft.hasHorn = v; }),
        { kind: 'header', label: 'Fuel' },
        toggle('Limited fuel (off = unlimited)', () => draft.fuel.enabled, (v) => { draft.fuel.enabled = v; }),
        num('Fuel tank (litres)', () => draft.fuel.capacity, (v) => { draft.fuel.capacity = v; }, { step: 5, min: 5, max: 400 }),
        num('Fuel economy (mpg)', () => draft.fuel.mpg, (v) => { draft.fuel.mpg = v; }, { step: 1, min: 1, max: 200 }),
        { kind: 'header', label: 'Actions' },
        { kind: 'action', label: '💾 Save', onSelect: save },
        { kind: 'action', label: '📍 Place one in the world', onSelect: () => placeInWorld(params.id, 'vehicle') },
        { kind: 'action', label: '⬇ Export vehicles.json', onSelect: () => Vehicles.exportFile() },
      ];
      scr = A.editorScreen('Vehicle', { items, dirty, save, enter: () => { try { const g = vehicleMesh(src); show(g && (g.group || g.root || g), 0.4); } catch (e) { A.clearPreview(); } } });
      return scr;
    });
  }

  // ------------------------------------------------------------------ one tab per tile group
  if (!window.TileStore || !window.TilesetEngine) return;
  const hexOf = (t) => { const c = t.data && t.data.color; return typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : (t.data && t.data.hex) || '#94a3b8'; };
  function tileMesh(t) {
    try { const prims = TileStore.toPrims(t).prims; if (prims.length) return CharRig.buildPrimsGroup(prims, {}, null); } catch (e) { /* fall through to a plain cube */ }
    return box(parseInt(hexOf(t).slice(1), 16));
  }
  const listOf = (group) => TileStore.all().filter((t) => t && t.group === group);
  function copyTile(t, scr) {
    A.prompt('Name of the new tile', t.name + '_copy', async (n) => {
      if (!n) return;
      const c = clone(t); c.name = TileStore.uniqueName(String(n).toLowerCase().replace(/[^a-z0-9_]+/g, '_'));
      c.data.label = String(n); await TileStore.save(c); A.toast('Made "' + c.name + '"'); if (scr.refresh) scr.refresh(); else scr.refill(true);
    });
  }
  const openTile = (name) => A.go('tiledef', { name });
  for (const tab of TilesetEngine.TABS.slice()) {
    if (!listOf(tab.id).length) continue;
    A.registerTab('tile_' + tab.id, {
      label: 'Tiles: ' + tab.label,
      cards() { return listOf(tab.id).map((t) => ({ kind: 'card', id: t.name, label: t.data.label || t.name, sub: t.name, icon: '🧱', data: t })); },
      focus(card, scr, info) { show(tileMesh(card.data), 1); info.textContent = card.label + '  [' + card.id + ']'; },
      choose(card) { openTile(card.id); },
      edit(card) { openTile(card.id); },
      copy(card, scr) { copyTile(card.data, scr); },
      menu(card, scr) { return [{ key: 'square', label: 'Edit tile', run: () => openTile(card.id) }, { key: 'r1', label: 'Clone', run: () => copyTile(card.data, scr) }, { key: 'triangle', label: 'Place one in the world', run: () => placeInWorld(card.id, 'tile') }]; },
    });
  }
  A.registerScreen('tiledef', (params) => {
    const draft = clone(TileStore.get(params.name));
    let saved = JSON.stringify(draft), scr;
    const dirty = () => JSON.stringify(draft) !== saved;
    const d = draft.data;
    async function save() { await TileStore.save(draft); saved = JSON.stringify(draft); A.toast('Saved "' + draft.name + '". Tiles already placed change when the map reloads.', 3600); scr.refill(true); }
    const redraw = () => show(tileMesh(draft), 1);
    const toggle = (label, key) => ({ kind: 'toggle', label, get: () => !!d[key], set: (v) => { d[key] = !!v; scr.refill(true); } });
    function recolour(hex) {
      const was = typeof d.color === 'number' ? d.color : null, now = parseInt(String(hex).slice(1), 16);
      for (const p of d.parts || []) if (p.color === was) p.color = now;
      d.color = now; if (d.hex) d.hex = hex; redraw(); scr.refill(true);
    }
    const items = () => [
      { kind: 'header', label: (d.label || draft.name) + (dirty() ? '  •  unsaved' : '') },
      { kind: 'text', label: 'Label', get: () => d.label || draft.name, set: (v) => { d.label = String(v); scr.refill(true); } },
      { kind: 'color', label: 'Colour', get: () => hexOf(draft), set: recolour },
      toggle('Solid (blocks movement)', 'solid'), toggle('Climbable', 'climbable'), toggle('Liquid', 'liquid'), toggle('Scenery (walk through)', 'scenery'), toggle('Collectable', 'isCollectible'), toggle('Door', 'door'), toggle('See-through glass', 'glass'),
      { kind: 'info', label: 'Group', get: () => draft.group },
      { kind: 'info', label: 'Behaviour', get: () => meta(draft).interact || meta(draft).kind || 'plain block' },
      { kind: 'header', label: 'Actions' },
      { kind: 'action', label: '💾 Save', onSelect: save },
      { kind: 'action', label: '➕ Clone this tile…', onSelect: () => copyTile(draft, scr) },
      { kind: 'action', label: '📍 Place one in the world', onSelect: () => placeInWorld(draft.name, 'tile') },
      { kind: 'action', label: '⬇ Export tiles.json', onSelect: () => TileStore.exportFile() },
    ];
    scr = A.editorScreen('Tile', { items, dirty, save, enter: redraw });
    return scr;
  });
})();
