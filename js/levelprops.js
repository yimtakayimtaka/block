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
  const DEFAULTS = { gravity: 1, breakable: true, light: 1, skyColor: '#7dd3fc', fogDensity: 0.0095, edge: 'fall', zoom: 1, playerScale: 1, polyBudget: 500000, mergeStatic: true, textures: true };
  const LIMITS = { gravity: [0.1, 3], light: [0, 1], fogDensity: [0, 0.08], zoom: [0.4, 2.5], playerScale: [0.3, 2], polyBudget: [20000, 5000000] };
  let cur = Object.assign({}, DEFAULTS);
  const listeners = new Set();

  function normalize(p) {
    const o = Object.assign({}, DEFAULTS, (p && typeof p === 'object') ? p : {});
    for (const [k, [a, b]] of Object.entries(LIMITS)) { const v = Number(o[k]); o[k] = Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : DEFAULTS[k]; }
    o.breakable = o.breakable !== false;
    o.mergeStatic = o.mergeStatic !== false;
    o.textures = o.textures !== false;
    o.edge = o.edge === 'stop' ? 'stop' : 'fall';
    o.skyColor = /^#[0-9a-f]{6}$/i.test(o.skyColor) ? o.skyColor : DEFAULTS.skyColor;
    return o;
  }
  const get = () => cur;
  const snapshot = () => Object.assign({}, cur);
  const isDefault = () => JSON.stringify(cur) === JSON.stringify(DEFAULTS);
  function set(p) { cur = normalize(Object.assign({}, cur, p || {})); apply(); listeners.forEach(f => { try { f(cur); } catch (e) { /* ignore */ } }); return cur; }
  function load(p) { cur = normalize(p); apply(); listeners.forEach(f => { try { f(cur); } catch (e) { /* ignore */ } }); return cur; }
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
  ];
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
        else input = '<select data-lp="' + k + '" class="' + cls + '"><option value="fall">players fall off / through holes</option><option value="stop">players stop (walls + floor)</option></select>';
        return '<label class="flex items-center justify-between gap-2"><span>' + label + '</span>' + input + '</label>';
      }).join('') + '</div><button type="button" data-lp-fish class="voxel-btn mt-2 mr-2 px-3 py-1 rounded bg-teal-900 hover:bg-teal-800 border border-teal-600 text-teal-100 text-xs">🎣 Level fishing…</button><button type="button" data-lp-reset class="voxel-btn mt-2 px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs">Reset to defaults</button>';
    host.addEventListener('input', onInput); host.addEventListener('change', onInput);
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
    host.querySelectorAll('[data-lp]').forEach(el => {
      const v = cur[el.dataset.lp];
      if (el.type === 'checkbox') el.checked = !!v; else if (document.activeElement !== el) el.value = v;
    });
  }
  if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => { buildPanel(); refreshPanel(); });

  return { DEFAULTS, get, snapshot, isDefault, set, load, apply, normalize, onChange, refreshPanel, buildPanel };
})();
