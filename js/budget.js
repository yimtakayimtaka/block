'use strict';

/* PolyBudget - live triangle / draw-call meter for edit mode.
 * The level is built once; every split-screen view renders it again, so the cost of N players is roughly N x (visible triangles).
 * The budget (Level properties > "Triangle budget for 60fps (one view)", default 500 000) is what ONE view can draw at 60fps on the
 * target machine.  The meter shows how much of it the level uses and whether 1 / 2 / 3 / 4 players still fit: N views draw the level
 * N times, so N players fit while N x triangles <= budget.
 * count() walks the level group: indexed / non-indexed geometry, InstancedMesh counts every instance. */
(() => {
  function count(root) {
    let tris = 0, calls = 0, meshes = 0;
    if (!root || !root.traverse) return { tris, calls, meshes };
    root.traverse((o) => {
      if (!o.isMesh || !o.visible || !o.geometry) return;
      const g = o.geometry, n = g.index ? g.index.count / 3 : (g.attributes && g.attributes.position ? g.attributes.position.count / 3 : 0);
      tris += n * (o.isInstancedMesh ? (o.count || 0) : 1); calls++; meshes++;
    });
    return { tris: Math.round(tris), calls, meshes };
  }
  // how many players still fit: with N views the level is drawn N times, so each view may use budget / N
  function fits(tris, budget) { const r = {}; for (let n = 1; n <= 4; n++) r[n] = tris * n <= budget; return r; }
  const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n));
  const pure = { count, fits, fmt };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // static terrain is merged into big surfaces while playing (levelprops "mergeStatic"); editing keeps one cube per tile
  let lastMode = null;
  function syncMerge() {
    const st = window.StateStore && StateStore.state, WE = window.WorldEngine; if (!st || !WE || !WE.setMergeMode) return;
    const on = st.screen === 'play' && !st.isPreviewingEdit && !(window.LevelProps && LevelProps.get().mergeStatic === false);
    if (on !== lastMode) { lastMode = on; WE.setMergeMode(on); try { WE.rebuildDirtyBatches(); } catch (e) { /* ignore */ } }
  }
  let el = null, timer = 0, est = null, estT = 0;
  function ensure() {
    if (el) return el; el = document.createElement('div'); el.id = 'poly-budget-hud';
    el.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:9000;background:rgba(15,23,42,.88);color:#e2e8f0;border:1px solid #475569;border-radius:8px;padding:6px 10px;font:12px/1.35 monospace;pointer-events:none;display:none;min-width:210px';
    document.body.appendChild(el); return el;
  }
  let lastDraw = 0;
  function tick() {
    syncMerge();
    if (Date.now() - lastDraw < 1000) return; lastDraw = Date.now();
    const st = window.StateStore && StateStore.state, e = ensure();
    if (!st || st.screen !== 'edit' || !window.WorldEngine || !WorldEngine.levelScene) { e.style.display = 'none'; return; }
    let c0 = count(WorldEngine.levelScene);
    if (WorldEngine.mergedEstimate && Date.now() - estT > 4000) { estT = Date.now(); est = WorldEngine.mergedEstimate(); }
    const budget = (window.LevelProps && LevelProps.get().polyBudget) || 500000, c = Object.assign({}, c0, { tris: Math.max(0, c0.tris - (est ? est.instanced - est.merged : 0)) }), f = fits(c.tris, budget), pct = Math.round(c.tris / budget * 100);
    const ok = (n) => '<span style="color:' + (f[n] ? '#4ade80' : '#f87171') + '">' + n + 'P ' + (f[n] ? '✔' : '✖') + '</span>';
    e.innerHTML = '<b>Polygon budget</b> ' + fmt(c.tris) + ' / ' + fmt(budget) + ' (' + pct + '%)<div style="height:6px;background:#334155;border-radius:3px;margin:3px 0"><div style="height:100%;width:' + Math.min(100, pct) + '%;background:' + (pct > 100 ? '#f87171' : pct > 50 ? '#fbbf24' : '#4ade80') + ';border-radius:3px"></div></div>'
      + ok(1) + ' &nbsp; ' + ok(2) + ' &nbsp; ' + ok(3) + ' &nbsp; ' + ok(4) + '<div style="opacity:.7">' + (est ? 'play (merged terrain): ' + fmt(c.tris) + ' tris, edit view: ' + fmt(c0.tris) + ' • ' : '') + c.calls + ' draw calls • 60fps at N players needs N × triangles ≤ budget</div>';
    e.style.display = 'block';
  }
  function start() { if (!timer) timer = setInterval(() => { try { tick(); } catch (er) { /* ignore */ } }, 250); }
  window.PolyBudget = Object.assign({ tick, start }, pure); start();
})();
