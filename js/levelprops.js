'use strict';

/*
 * LevelProps - settings that belong to one level and are saved with it (in the level snapshot / levels.json as "levelProps").
 *   gravity       1 = normal (multiplies the player's gravity and falling items)
 *   breakable     false = no tile can be destroyed in play (tools, explosions, spells)
 *   light         1 = full daylight ... 0 = pitch dark (torches then light up the level)
 *   skyColor      sky / fog colour (darkened by the light level)
 *   fogDensity    how quickly the distance fades into the sky colour
 *   edge          'fall' = players can fall off the edge and through holes (they respawn)
 *                 'stop' = invisible walls on the map edge and an invisible floor under holes
 *   zoom          camera distance multiplier (below 1 = closer, tiles look bigger)
 *   playerScale   size of the player models (below 1 = smaller players next to the tiles; hit-boxes are unchanged)
 * The editor lives in the World menu (Level Properties panel).
 */
window.LevelProps = (() => {
  const DEFAULTS = { gravity: 1, breakable: true, light: 1, skyColor: '#7dd3fc', fogDensity: 0.0095, edge: 'fall', zoom: 1, playerScale: 1, polyBudget: 500000, mergeStatic: true, textures: true, music: '', musicQuery: '', musicVolume: 0.8, musicFade: 1.5, musicLoop: true };
  const MUSIC_KEYS = ['music', 'musicQuery', 'musicVolume', 'musicFade', 'musicLoop'];
  const LIMITS = { gravity: [0.1, 3], light: [0, 1], fogDensity: [0, 0.08], zoom: [0.4, 2.5], playerScale: [0.3, 2], polyBudget: [20000, 5000000], musicVolume: [0, 1], musicFade: [0, 10] };
  let cur = Object.assign({}, DEFAULTS);
  const listeners = new Set();

  function normalize(p) {
    const o = Object.assign({}, DEFAULTS, (p && typeof p === 'object') ? p : {});
    for (const [k, [a, b]] of Object.entries(LIMITS)) { const v = Number(o[k]); o[k] = Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : DEFAULTS[k]; }
    o.breakable = o.breakable !== false;
    o.music = String(o.music || ''); o.musicQuery = String(o.musicQuery || ''); o.musicLoop = o.musicLoop !== false;
    o.mergeStatic = o.mergeStatic !== false;
    o.textures = o.textures !== false;
    o.edge = o.edge === 'stop' ? 'stop' : 'fall';
    o.skyColor = /^#[0-9a-f]{6}$/i.test(o.skyColor) ? o.skyColor : DEFAULTS.skyColor;
    return o;
  }
  const get = () => cur;
  // music belongs to the level it was loaded with (players can be in different levels), so it is also kept on the level's context
  const context = () => (window.WorldEngine && WorldEngine.getActiveContext ? WorldEngine.getActiveContext() : null);
  const musicOf = (o) => Object.fromEntries(MUSIC_KEYS.map(k => [k, o[k]]));
  const snapshot = () => { const c = context(); return Object.assign({}, cur, c ? c.music || musicOf(DEFAULTS) : null); };
  const isDefault = () => JSON.stringify(snapshot()) === JSON.stringify(DEFAULTS);
  function set(p) {
    cur = normalize(Object.assign({}, cur, p || {}));
    const c = context(), mine = MUSIC_KEYS.filter(k => p && k in p);
    if (c && mine.length) { const next = Object.assign(musicOf(DEFAULTS), c.music); for (const k of mine) next[k] = cur[k]; c.music = next; }
    apply(); listeners.forEach(f => { try { f(cur); } catch (e) { /* ignore */ } }); return cur; }
  function load(p) { cur = normalize(p); const c = context(); if (c) c.music = musicOf(cur); apply(); listeners.forEach(f => { try { f(cur); } catch (e) { /* ignore */ } }); return cur; }
  const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };
  let texShown = true;
  function apply() {
    if (window.WorldEngine && WorldEngine.applyAtmosphere) WorldEngine.applyAtmosphere(cur);
    if (texShown !== cur.textures && window.WorldEngine && WorldEngine.refreshTilesetOverride) { texShown = cur.textures; WorldEngine.refreshTilesetOverride(); }
  }

  // ------------------------------------------------------------------ small panel inside the World menu
  const FIELDS = [
    ['gravity', 'Gravity strength', 'num', 0.1, 3, 0.1],
    ['breakable', 'Tiles can be destroyed', 'bool'],
    ['mergeStatic', 'Merge terrain into big surfaces while playing (faster)', 'bool'],
    ['textures', 'Show textures on tiles (off = faster)', 'bool'],
    ['light', 'Light level (0 dark - 1 day)', 'num', 0, 1, 0.05],
    ['skyColor', 'Sky colour', 'color'],
    ['fogDensity', 'Distance fog', 'num', 0, 0.08, 0.002],
    ['edge', 'At the map edge / holes', 'edge'],
    ['zoom', 'Camera zoom (distance x)', 'num', 0.4, 2.5, 0.1],
    ['playerScale', 'Player size (x)', 'num', 0.3, 2, 0.1],
    ['polyBudget', 'Triangle budget for 60fps (one view)', 'num', 20000, 5000000, 10000],
    ['music', '🎵 Level music', 'music'],
    ['musicQuery', 'Or pick by query', 'text'],
    ['musicVolume', 'Music volume', 'num', 0, 1, 0.05],
    ['musicFade', 'Music fade (s)', 'num', 0, 10, 0.5],
    ['musicLoop', 'Loop the music', 'bool'],
  ];
  // songs from the composer first, then the built-in loops
  function musicOptions(value) {
    const list = [['', '(no music)']];
    for (const s of window.MusicStore ? MusicStore.list() : []) list.push([s.name, s.name]);
    for (const [id, m] of Object.entries((window.SceneAudio && SceneAudio.MUSIC) || {})) list.push([id, 'Built-in: ' + m.label]);
    if (value && !list.some(o => o[0] === value)) { const hit = window.MusicStore && MusicStore.find(value); list.push([value, hit ? hit.name : value + ' (not found)']); }
    return list;
  }
  function fillMusic(el, value) {
    el.textContent = '';
    for (const [v, l] of musicOptions(value)) { const o = document.createElement('option'); o.value = v; o.textContent = l; el.appendChild(o); }
    el.value = value || '';
  }
  function buildPanel(hostEl) {
    const host = hostEl || document.getElementById('level-props-panel');
    if (!host || host.dataset.built) return;
    host.dataset.built = '1';
    const cls = 'px-2 py-1 rounded bg-slate-900 border border-slate-600 text-white font-mono-code text-center';
    host.innerHTML = '<div class="font-bold text-sky-300 text-xs mb-1">Level Properties <span class="text-slate-400 font-normal">(saved with this level)</span></div>' +
      '<div class="grid grid-cols-1 gap-1 text-xs text-slate-200">' + FIELDS.map(([k, label, kind, a, b, st]) => {
        let input;
        if (kind === 'num') input = '<input data-lp="' + k + '" type="number" min="' + a + '" max="' + b + '" step="' + st + '" class="w-20 ' + cls + '">';
        else if (kind === 'bool') input = '<input data-lp="' + k + '" type="checkbox" class="w-5 h-5">';
        else if (kind === 'color') input = '<input data-lp="' + k + '" type="color" class="w-14 h-7 bg-slate-900 border border-slate-600 rounded">';
        else if (kind === 'music') input = '<select data-lp="' + k + '" data-lp-music class="' + cls + '" style="max-width:15rem"></select>';
        else if (kind === 'text') input = '<input data-lp="' + k + '" type="text" placeholder="e.g. if time night then &quot;Night&quot; else &quot;Day&quot;" title="A query that gives a music name. Leave empty to use the choice above." class="' + cls + '" style="width:15rem;text-align:left">';
        else input = '<select data-lp="' + k + '" class="' + cls + '"><option value="fall">players fall off / through holes</option><option value="stop">players stop (walls + floor)</option></select>';
        return '<label class="flex items-center justify-between gap-2"><span>' + label + '</span>' + input + '</label>';
      }).join('') + '</div><button type="button" data-lp-compose class="voxel-btn mt-2 mr-2 px-3 py-1 rounded bg-fuchsia-900 hover:bg-fuchsia-800 border border-fuchsia-600 text-fuchsia-100 text-xs">🎼 Compose / edit level music…</button><button type="button" data-lp-fish class="voxel-btn mt-2 mr-2 px-3 py-1 rounded bg-teal-900 hover:bg-teal-800 border border-teal-600 text-teal-100 text-xs">🎣 Level fishing…</button><button type="button" data-lp-reset class="voxel-btn mt-2 px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs">Reset to defaults</button>';
    host.addEventListener('input', onInput); host.addEventListener('change', onInput);
    host.querySelector('[data-lp-compose]').addEventListener('click', () => window.MusicEditor && MusicEditor.open({ name: snapshot().music, returnLabel: 'Use for this level', onUse: (name) => { set({ music: name, musicQuery: '' }); refreshPanel(host); } , onClose: () => refreshPanel(host) }));
    host.querySelector('[data-lp-fish]').addEventListener('click', () => window.FishRegions && FishRegions.openLevelEditor());
    host.querySelector('[data-lp-reset]').addEventListener('click', () => { set(DEFAULTS); refreshPanel(); });
  }
  function onInput(e) {
    const el = e.target.closest && e.target.closest('[data-lp]'); if (!el) return;
    const k = el.dataset.lp;
    if (el.type === 'checkbox') set({ [k]: el.checked });
    else if (el.type === 'number') { if (el.value === '') return; set({ [k]: Number(el.value) }); }
    else set({ [k]: el.value });
  }
  function refreshPanel(hostEl) {
    buildPanel(hostEl);
    const host = hostEl || document.getElementById('level-props-panel'); if (!host) return;
    const now = snapshot();
    host.querySelectorAll('[data-lp]').forEach(el => {
      const v = now[el.dataset.lp];
      if (el.dataset.lpMusic !== undefined) fillMusic(el, v);
      else if (el.type === 'checkbox') el.checked = !!v; else if (document.activeElement !== el) el.value = v;
    });
  }
  if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => { buildPanel(); refreshPanel(); });

  return { DEFAULTS, get, snapshot, isDefault, set, load, apply, normalize, onChange, refreshPanel, buildPanel };
})();
