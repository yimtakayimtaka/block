'use strict';

/* BenchUI - the Benchmark screen opened from the main menu (scene list, run options, saved results, export) and the on-screen run HUD. */
(() => {
  const BE = window.BenchmarkEngine; if (!BE) return;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString();
  let sel = { scene: null, screen: 'default', result: 0 }, hud = null, unsub = null;
  const btn = 'voxel-btn px-3 py-1.5 rounded-lg font-bold ';
  const summaryLine = (r) => { const s = r.summary || {}; return '⚡ max ' + Math.round(s.maxFps || 0) + ' fps • 30 fps: ' + num(s.maxObjects30) + ' objects / ' + num(s.maxPolygons30) + ' polys • 60 fps: ' + num(s.maxObjects60) + ' objects / ' + num(s.maxPolygons60) + ' polys'; };

  function render() {
    const body = document.getElementById('bench-body'); if (!body) return;
    const scenes = BE.listScenes(); if (!sel.scene && scenes.length) sel.scene = scenes[0].id;
    const sc = scenes.find(s => s.id === sel.scene);
    const results = BE.loadResults();
    body.innerHTML = '';
    const sect = (html) => { const d = document.createElement('div'); d.className = 'p-3 rounded-xl bg-slate-900/80 border border-slate-700'; d.innerHTML = html; body.appendChild(d); return d; };
    const run = sect(
      '<div class="font-extrabold text-fuchsia-300 mb-2">Run a benchmark</div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">' +
      '<div class="sm:col-span-2"><label class="block text-[10px] uppercase text-slate-400 mb-1">Scene (data/bench_*.json)</label><select id="bench-scene" class="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600 text-white">' + scenes.map(s => '<option value="' + esc(s.id) + '"' + (s.id === sel.scene ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></div>' +
      '<div><label class="block text-[10px] uppercase text-slate-400 mb-1">Screen</label><select id="bench-screen" class="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600 text-white">' +
      [['default', 'As in the scene'], ['single', 'Single screen'], ['split2', 'Split screen - 2 players'], ['split4', 'Split screen - 4 players'], ['split8', 'Split screen - 8 players']].map(o => '<option value="' + o[0] + '"' + (o[0] === sel.screen ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div></div>' +
      '<div class="mt-2 text-slate-300">' + esc(sc ? sc.description : 'No benchmark scenes found.') + '</div>' +
      (sc ? '<div class="mt-1 text-slate-400 font-mono-code">level ' + esc(sc.level) + ' • ' + sc.ramp.start + ' → ' + sc.ramp.max + ' objects, +' + sc.ramp.step + ' every ' + sc.ramp.every + 's • stops below ' + sc.ramp.stopBelowFps + ' fps • ' + sc.spawners.map(s => s.kind + '×' + s.weight).join(', ') + '</div>' : '') +
      '<div class="mt-3 flex flex-wrap gap-2"><button id="bench-start" class="' + btn + 'bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950">▶ Start benchmark</button>' +
      '<label class="' + btn + 'bg-slate-800 hover:bg-slate-700 border border-slate-600 cursor-pointer">📂 Load scene .json<input id="bench-file" type="file" accept=".json,application/json" class="hidden"></label></div>' +
      '<div class="mt-2 text-[11px] text-slate-400">Press Esc during a run to stop it. The run raises the object count step by step and records the cost of a frame each step; results are saved in this browser and can be exported.</div>');
    const rs = sect('<div class="flex items-center justify-between mb-2"><div class="font-extrabold text-fuchsia-300">Saved results (' + results.length + ')</div><button id="bench-export-all" class="' + btn + 'bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px]">⬇ Export all (.json)</button></div>' +
      (results.length ? '<div class="space-y-1.5">' + results.map((r, i) => '<div class="flex flex-wrap items-center gap-2 p-2 rounded-lg ' + (i === sel.result ? 'bg-slate-800 border border-fuchsia-500/50' : 'bg-slate-900 border border-slate-700') + '"><div class="flex-1 min-w-[16rem]"><div class="font-bold text-white">' + esc(r.sceneName) + ' <span class="text-slate-400 font-normal">• ' + esc(r.screen) + (r.players > 1 ? ' ×' + r.players : '') + ' • ' + esc(new Date(r.date).toLocaleString()) + '</span></div><div class="text-slate-300 font-mono-code">' + esc(summaryLine(r)) + '</div></div>' +
        '<button data-act="view" data-i="' + i + '" class="' + btn + 'bg-slate-700 hover:bg-slate-600">View</button><button data-act="export" data-i="' + i + '" class="' + btn + 'bg-slate-700 hover:bg-slate-600">⬇ Export</button><button data-act="del" data-i="' + i + '" class="' + btn + 'bg-rose-900 hover:bg-rose-800">🗑</button></div>').join('') + '</div>' : '<div class="text-slate-400">No results yet - run a benchmark.</div>'));
    const r = results[sel.result];
    if (r) {
      const s = r.summary, hw = r.hardware || {};
      sect('<div class="font-extrabold text-fuchsia-300 mb-1">' + esc(r.sceneName) + ' — result</div>' +
        '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">' + [['Max FPS', Math.round(s.maxFps)], ['Objects @30fps', num(s.maxObjects30)], ['Objects @60fps', num(s.maxObjects60)], ['Peak draw calls', num(s.peakDrawCalls)], ['Polygons @30fps', num(s.maxPolygons30)], ['Polygons @60fps', num(s.maxPolygons60)], ['Peak polygons', num(s.peakPolygons)], ['Ended because', esc(r.endedBecause)]].map(c => '<div class="p-2 rounded-lg bg-slate-800"><div class="text-[10px] uppercase text-slate-400">' + c[0] + '</div><div class="text-base font-black text-white">' + c[1] + '</div></div>').join('') + '</div>' +
        '<div class="text-slate-400 mb-2 font-mono-code">GPU: ' + esc(hw.gpu || '?') + ' • ' + (hw.cores || '?') + ' cores • ' + esc(hw.screen || '') + ' @' + (hw.pixelRatio || 1) + 'x • level ' + esc(r.level) + (r.skippedObjects ? ' • ' + r.skippedObjects + ' objects could not be created' : '') + '</div>' +
        '<div class="overflow-x-auto"><table class="w-full text-right font-mono-code"><thead class="text-slate-400"><tr><th class="text-left">Objects</th><th>Frame ms</th><th>p95 ms</th><th>Potential FPS</th><th>Shown FPS</th><th>Draw calls</th><th>Polygons</th><th>Scene objects</th></tr></thead><tbody>' +
        r.steps.map(x => '<tr class="' + (x.p95Ms <= 1000 / 60 ? 'text-emerald-300' : x.p95Ms <= 1000 / 30 ? 'text-amber-300' : 'text-rose-300') + '"><td class="text-left">' + num(x.count) + '</td><td>' + x.avgMs.toFixed(2) + '</td><td>' + x.p95Ms.toFixed(2) + '</td><td>' + Math.round(x.potentialFps) + '</td><td>' + Math.round(x.fps) + '</td><td>' + num(x.calls) + '</td><td>' + num(x.tris) + '</td><td>' + num(x.sceneObjects) + '</td></tr>').join('') + '</tbody></table></div>');
    }
    body.querySelector('#bench-scene').addEventListener('change', (e) => { sel.scene = e.target.value; render(); });
    body.querySelector('#bench-screen').addEventListener('change', (e) => { sel.screen = e.target.value; });
    body.querySelector('#bench-start').addEventListener('click', start);
    body.querySelector('#bench-file').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      try { const s = BE.addScene(JSON.parse(await f.text())); sel.scene = s.id; UIEngine.showToast('Loaded benchmark scene "' + s.name + '"'); } catch (err) { UIEngine.showToast('Not a valid benchmark scene .json'); }
      render();
    });
    body.querySelector('#bench-export-all').addEventListener('click', () => BE.exportResults());
    body.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
      const i = Number(b.dataset.i), a = b.dataset.act;
      if (a === 'view') { sel.result = i; render(); } else if (a === 'export') BE.exportResults([BE.loadResults()[i]]); else if (a === 'del') { BE.deleteResult(i); sel.result = 0; render(); }
    }));
  }
  function start() {
    const o = {};
    if (sel.screen === 'single') { o.screen = 'single'; o.players = 1; }
    else if (/^split/.test(sel.screen)) { o.screen = 'split'; o.players = Number(sel.screen.slice(5)); }
    UIEngine.closeModal('modal-bench');
    buildHud();
    BE.start(sel.scene, o).then(ok => { if (!ok) { removeHud(); UIEngine.showToast('Could not start the benchmark'); } });
  }
  function buildHud() {
    removeHud();
    hud = document.createElement('div'); hud.id = 'bench-hud';
    hud.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:60;background:rgba(15,23,42,.85);border:1px solid #d946ef;border-radius:12px;padding:8px 14px;font:600 12px ui-monospace,monospace;color:#f5d0fe;text-align:center';
    hud.innerHTML = '<div id="bench-hud-text">Loading benchmark…</div><button id="bench-hud-stop" style="margin-top:4px;padding:2px 10px;border-radius:8px;background:#f43f5e;color:white;font-weight:800">⏹ Stop (Esc)</button>';
    document.body.appendChild(hud); hud.querySelector('#bench-hud-stop').addEventListener('click', () => BE.cancel());
    if (unsub) unsub();
    unsub = BE.onEvent((ev, arg) => {
      const run = BE.current;
      if (ev === 'result') { removeHud(); sel.result = 0; UIEngine.openModal('modal-bench'); return; }
      if (!hud || !run) return;
      const last = run.steps[run.steps.length - 1], t = hud.querySelector('#bench-hud-text');
      t.textContent = (run.sc.name) + ' — step ' + (run.step + 1) + ': ' + num(run.count || 0) + ' objects' + (last ? ' • last: ' + last.avgMs.toFixed(1) + ' ms (' + Math.round(last.potentialFps) + ' fps) • ' + num(last.tris) + ' polys' : '');
    });
  }
  function removeHud() { if (hud) { hud.remove(); hud = null; } }
  document.addEventListener('DOMContentLoaded', () => document.getElementById('menu-btn-bench')?.addEventListener('click', () => UIEngine.openModal('modal-bench')));
  window.BenchUI = { render, summaryLine };
})();
