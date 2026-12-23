'use strict';

/* BenchmarkEngine - runs a predetermined scene inside the real game (real level, real renderer, real players) and slowly increases
 * the number of animated objects (bouncing balls, racing cars, animated characters and animals, every tile type, every particle
 * system ...) until the frame cost is too high.  For each step it records the cost of one frame, the potential fps (1000 / ms),
 * draw calls and triangles; the summary gives max fps and the number of objects / polygons that still hold a steady 30 and 60 fps
 * ("steady" = the 95th percentile frame fits the budget).  Scene data lives in data/bench_*.json (listed in data/benchmarks.json),
 * results are kept in browser storage and can be exported as .json. Every run is deterministic (seeded). */
(() => {
  const RESULTS_KEY = 'bf3d_bench_results_v1';
  const FILES_INDEX = 'benchmarks.json';
  let scenes = [];
  let run = null;
  const listeners = new Set();

  // ------------------------------------------------------------------ pure helpers (unit tested)
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const rampCount = (ramp, k) => Math.min(ramp.max, Math.max(1, Math.round(ramp.start + k * ramp.step)));
  // order in which kinds are created: smooth weighted round-robin, so any prefix has the right mix
  function kindSequence(spawners, n) {
    const list = (spawners || []).filter(s => s && s.kind && (Number(s.weight) || 0) > 0);
    if (!list.length) return [];
    const total = list.reduce((a, s) => a + Number(s.weight), 0), cur = list.map(() => 0), out = [];
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let j = 0; j < list.length; j++) { cur[j] += Number(list[j].weight); if (cur[j] > cur[best]) best = j; }
      cur[best] -= total; out.push(best);
    }
    return out;
  }
  function summarizeRun(steps) {
    const maxAt = (target) => { const lim = 1000 / target; let best = null; for (const s of steps) { if (s.p95Ms <= lim) best = s; else break; } return best; };
    const s30 = maxAt(30), s60 = maxAt(60);
    return {
      maxFps: steps.length ? Math.max(...steps.map(s => s.potentialFps)) : 0,
      minFps: steps.length ? Math.min(...steps.map(s => s.potentialFps)) : 0,
      maxObjects30: s30 ? s30.count : 0, maxObjects60: s60 ? s60.count : 0,
      maxPolygons30: s30 ? s30.tris : 0, maxPolygons60: s60 ? s60.tris : 0,
      peakPolygons: steps.length ? Math.max(...steps.map(s => s.tris)) : 0,
      peakDrawCalls: steps.length ? Math.max(...steps.map(s => s.calls)) : 0,
      peakObjects: steps.length ? Math.max(...steps.map(s => s.count)) : 0,
      steps: steps.length,
    };
  }
  function normScene(s) {
    const o = JSON.parse(JSON.stringify(s || {}));
    o.id = String(o.id || 'scene'); o.name = String(o.name || o.id); o.description = String(o.description || '');
    o.level = o.level || 'arena'; o.screen = o.screen === 'split' ? 'split' : 'single'; o.players = Math.max(1, Math.min(8, Math.round(Number(o.players) || (o.screen === 'split' ? 4 : 1))));
    if (o.screen === 'single') o.players = 1;
    o.camera = o.camera || 'third';
    o.ramp = Object.assign({ start: 10, step: 10, every: 3, max: 600, settle: 1, stopBelowFps: 20 }, o.ramp || {});
    o.spawners = Array.isArray(o.spawners) && o.spawners.length ? o.spawners : [{ kind: 'ball', weight: 1 }];
    o.seed = Number(o.seed) || 1234;
    return o;
  }

  // ------------------------------------------------------------------ data
  async function load() {
    const out = [];
    try {
      const idx = await (await fetch('data/' + FILES_INDEX, { cache: 'no-cache' })).json();
      for (const f of (idx.scenes || [])) { try { const r = await fetch('data/' + f, { cache: 'no-cache' }); if (r.ok) out.push(normScene(await r.json())); } catch (e) { /* skip */ } }
    } catch (e) { /* file:// */ }
    if (!out.length) for (const s of ((window.BENCH_FALLBACK && window.BENCH_FALLBACK.scenes) || [])) out.push(normScene(s));
    scenes = out;
    return scenes;
  }
  const listScenes = () => scenes;
  const addScene = (json) => { const s = normScene(json); const i = scenes.findIndex(x => x.id === s.id); if (i >= 0) scenes[i] = s; else scenes.push(s); return s; };
  const loadResults = () => { try { const a = JSON.parse(localStorage.getItem(RESULTS_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  const saveResult = (r) => { const a = loadResults(); a.unshift(r); try { localStorage.setItem(RESULTS_KEY, JSON.stringify(a.slice(0, 40))); } catch (e) { /* storage full */ } return a; };
  const deleteResult = (i) => { const a = loadResults(); a.splice(i, 1); try { localStorage.setItem(RESULTS_KEY, JSON.stringify(a)); } catch (e) { } };
  function exportResults(results) {
    const blob = new Blob([JSON.stringify({ version: 1, exported: new Date().toISOString(), results: results || loadResults() }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'blockforge-benchmark.json'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function hardware() {
    const hw = { userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency || 0, memoryGB: navigator.deviceMemory || 0, pixelRatio: window.devicePixelRatio || 1, screen: window.innerWidth + 'x' + window.innerHeight, gpu: '' };
    try { const gl = WorldEngine.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); hw.gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch (e) { /* unknown */ }
    return hw;
  }

  // ------------------------------------------------------------------ the things that get spawned
  const COLORS = [0xe53935, 0xfb8c00, 0xfdd835, 0x43a047, 0x00acc1, 0x1e88e5, 0x8e24aa, 0xec407a];
  function makeBuilders(ctx) {
    const rnd = ctx.rnd, R = ctx.radius, y0 = ctx.y0;
    const between = (a, b) => a + (b - a) * rnd();
    const matCache = new Map();
    const mat = (c) => { let m = matCache.get(c); if (!m) { m = new THREE.MeshLambertMaterial({ color: c }); matCache.set(c, m); } return m; };
    const ballGeo = new THREE.SphereGeometry(1, 12, 10);
    const chars = () => { const st = StateStore.state; const l = (st.savedCharacters && st.savedCharacters.length ? st.savedCharacters : [st.character]).filter(Boolean); return l.length ? l : [st.character]; };
    const clone = (o) => JSON.parse(JSON.stringify(o));
    return {
      ball(i, sp) {
        const r = between(...(sp.size || [0.2, 0.5])), m = new THREE.Mesh(ballGeo, mat(COLORS[i % COLORS.length]));
        m.scale.setScalar(r); m.position.set(between(-R, R), y0 + between(1, 6), between(-R, R));
        const v = { x: between(-3, 3), y: 0, z: between(-3, 3) };
        return { obj: m, update(dt) { v.y -= 18 * dt; m.position.x += v.x * dt; m.position.y += v.y * dt; m.position.z += v.z * dt; if (m.position.y < y0 + r) { m.position.y = y0 + r; v.y = Math.abs(v.y) * 0.85 + 2; } if (Math.abs(m.position.x) > R) v.x = -v.x; if (Math.abs(m.position.z) > R) v.z = -v.z; } };
      },
      car(i) {
        const built = window.GameplayEngine && GameplayEngine.createCarMesh ? GameplayEngine.createCarMesh(COLORS[i % COLORS.length], COLORS[(i + 3) % COLORS.length]) : null;
        const g = built && built.group ? built.group : new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.7, 3), mat(COLORS[i % COLORS.length]));
        const rad = between(R * 0.3, R * 0.95), spd = between(0.25, 0.6), a0 = between(0, Math.PI * 2); let a = a0;
        return { obj: g, update(dt) { a += spd * dt; g.position.set(Math.cos(a) * rad, y0, Math.sin(a) * rad); g.rotation.y = -a; } };
      },
      character(i, sp) {
        const cfg = clone(chars()[i % chars().length]); const actor = CharRig.createActor(cfg, {});
        const anims = CharRig.listAnimations(actor.rig.skeleton.id); let t = between(0, 3), k = i;
        actor.root.position.set(between(-R, R), y0, between(-R, R));
        return { obj: actor.root, update(dt) {
          t += dt; const a = anims.length ? anims[k % anims.length] : null;
          if (a) { CharRig.resetBones(actor.rig); CharRig.applyPose(actor.rig, CharRig.sampleAnim(a, t * (a.fps || 24))); if (CharRig.jointBend) CharRig.jointBend(actor.rig); }
          if (CharRig.updateMotion) CharRig.updateMotion(actor.rig, t, i);
          if (t > (a ? CharRig.animDuration(a) + 0.4 : 2)) { t = 0; k++; }
        } };
      },
      animal(i) {
        const AE = window.AnimalEngine; const kinds = AE ? AE.list() : []; const def = kinds.length ? kinds[i % kinds.length] : null;
        const built = def && AE.build(def.kind); if (!built) return null;
        const g = built.group; g.position.set(between(-R, R), y0, between(-R, R)); let a = between(0, 6.28), t = 0;
        return { obj: g, update(dt) { t += dt; a += 0.4 * dt; g.position.x += Math.sin(a) * 1.5 * dt; g.position.z += Math.cos(a) * 1.5 * dt; g.rotation.y = a; built.actor.update(dt, 2); } };
      },
      tile(i, sp) {
        const tiles = window.TileStore ? TileStore.all() : []; if (!tiles.length) return null;
        const tile = tiles[i % tiles.length], parts = TileStore.toPrims(tile).prims;
        let g;
        if (parts.length) g = CharRig.buildPrimsGroup(parts, {}, null);
        else g = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(Number(tile.data && tile.data.color) || 0x88aa66));
        const cols = Math.max(4, Math.ceil(Math.sqrt(ctx.total || 100))), gx = i % cols, gz = Math.floor(i / cols);
        g.position.set((gx - cols / 2) * 1.6, y0 + 0.5, -R - 3 - gz * 1.6);
        return { obj: g, update() { } };
      },
      particle(i, sp) {
        const PE = window.ParticleEngine; const presets = PE ? PE.list() : []; if (!presets.length) return null;
        const p = presets[i % presets.length], holder = new THREE.Group(); holder.position.set(between(-R, R), y0 + 0.5, between(-R, R));
        let h = null, wait = between(0, 1);
        return { obj: holder, update(dt) {
          wait -= dt;
          if (wait <= 0 && (!h || h.dead)) {
            const life = Array.isArray(p.life) ? p.life[1] : 1;
            h = PE.spawn(p.id, { scene: ctx.group, pos: holder.position, once: !p.loop });
            wait = p.loop ? 1e9 : (Math.max(0.5, (p.duration || 0) + life) + between(0, 0.8));
          }
        } };
      },
    };
  }

  // ------------------------------------------------------------------ running
  const isRunning = () => !!run;
  function emit(ev) { for (const fn of listeners) { try { fn(ev, run); } catch (e) { console.warn(e); } } }
  const onEvent = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  async function start(sceneId, opts) {
    if (run) return false;
    const def = scenes.find(s => s.id === sceneId); if (!def) return false;
    const sc = normScene(Object.assign({}, def, opts || {}));
    const st = StateStore.state;
    run = { sc, prev: { screen: st.screen, playerCount: st.playerCount, localLayout: st.localLayout, cameraMode: st.cameraMode, humans: st.modeHumans, level: st.currentLevelName }, phase: 'loading', steps: [], step: -1, objects: [], samples: [], t0: 0, stepStart: 0, rnd: mulberry32(sc.seed), cancel: false, hardware: hardware() };
    emit('loading');
    try {
      if (sc.level) { const r = await LevelEngine.loadLevelByName(sc.level); if (r && r.ok) { st.currentLevelName = r.name; try { WorldEngine.rebuildDirtyBatches(); } catch (e) { } } }
      st.playerCount = sc.players; st.localLayout = sc.screen === 'split' ? 'split' : 'same'; st.cameraMode = sc.camera; st.modeHumans = sc.players;
      window.ModeEngine && ModeEngine.clear && ModeEngine.clear();
      GameplayEngine.resetPlayers(); UIEngine.setScreenMode('play'); GameplayEngine.resetMatchStatsAndTimer(5999);
      const sceneRoot = WorldEngine.scene; run.group = new THREE.Group(); run.group.name = 'benchmark'; sceneRoot.add(run.group);
      const b = st.mapBounds || { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
      run.ctx = { rnd: run.rnd, radius: Math.max(6, Math.min(18, Math.min(b.maxX - b.minX, b.maxZ - b.minZ) / 2 - 3)), y0: 1, group: run.group, total: sc.ramp.max };
      run.builders = makeBuilders(run.ctx); run.order = kindSequence(sc.spawners, sc.ramp.max);
      window.ParticleEngine && ParticleEngine.setScene(sceneRoot);
      window.PerfStats && (PerfStats.setGpuSync(true), PerfStats.reset());
      run.unsub = PerfStats.onFrame((w, r) => { if (run && run.phase === 'measure') run.samples.push([w, r]); });
    } catch (e) { console.error(e); const m = e && e.message; await finish('error: ' + m); return false; }
    run.phase = 'step'; run.step = -1; run.escHandler = (e) => { if (e.key === 'Escape') cancel(); }; window.addEventListener('keydown', run.escHandler);
    return true;
  }
  const cancel = () => { if (run) run.cancel = true; };

  function addUpTo(count) {
    const sc = run.sc;
    while (run.objects.length < count) {
      const i = run.objects.length, sp = sc.spawners[run.order[i]] || sc.spawners[0];
      let o = null; try { o = run.builders[sp.kind] ? run.builders[sp.kind](i, sp) : null; } catch (e) { console.warn('bench spawn failed', sp.kind, e); }
      if (!o) { run.skipped = (run.skipped || 0) + 1; o = { obj: null, update() { } }; }
      if (o.obj) run.group.add(o.obj);
      run.objects.push(o);
    }
  }
  function countScene() { let meshes = 0, objs = 0; try { WorldEngine.scene.traverse(o => { objs++; if (o.isMesh || o.isInstancedMesh) meshes++; }); } catch (e) { } return { objs, meshes }; }

  // called every frame by main.js (inside the timed part of the frame)
  function update(dt, now) {
    if (!run || run.phase === 'loading') return;
    const sc = run.sc, ramp = sc.ramp;
    // keep the players still and orbit the camera slowly so every run renders the same thing
    for (const p of (WorldEngine.players || [])) { if (p) p.orbitYaw = (p.orbitYaw || 0) + dt * 0.25; }
    for (const o of run.objects) { try { o.update(dt); } catch (e) { o.update = () => { }; } }
    if (run.cancel) { finish('cancelled'); return; }
    if (run.phase === 'step') {
      run.step++;
      const target = rampCount(ramp, run.step);
      addUpTo(target); run.count = target; run.stepStart = now; run.samples = []; run.phase = 'settle';
      emit('step'); return;
    }
    const el = (now - run.stepStart) / 1000;
    if (run.phase === 'settle' && el >= ramp.settle) { run.phase = 'measure'; run.samples = []; }
    if (el >= ramp.every && run.phase === 'measure' && run.samples.length >= 5) {
      const s = PerfStats.summarize(run.samples.map(x => x[0]), run.samples.map(x => x[1]));
      const info = PerfStats.info(), sc2 = countScene();
      const rec = { count: run.count, frames: s.frames, avgMs: +s.avgMs.toFixed(3), p95Ms: +s.p95Ms.toFixed(3), maxMs: +s.maxMs.toFixed(3), potentialFps: +s.potentialFps.toFixed(1), fps: +s.fps.toFixed(1), calls: info.calls, tris: info.triangles, sceneObjects: sc2.objs, meshes: sc2.meshes };
      run.steps.push(rec); run.phase = 'step'; emit('record');
      if (s.p95Ms > 1000 / ramp.stopBelowFps) { finish('frame cost too high'); return; }
      if (run.count >= ramp.max) { finish('reached the maximum object count'); return; }
    }
    if (now - (run.t0 || (run.t0 = now)) > 20 * 60 * 1000) finish('time limit');
  }

  async function finish(reason) {
    if (!run) return null;
    const r = run; run = null;
    try { window.removeEventListener('keydown', r.escHandler); } catch (e) { }
    if (r.unsub) r.unsub();
    window.PerfStats && PerfStats.setGpuSync(!!StateStore.state.showPerfMetrics);
    try { if (r.group && r.group.parent) r.group.parent.remove(r.group); window.ParticleEngine && ParticleEngine.clear(); } catch (e) { }
    const st = StateStore.state, p = r.prev;
    st.playerCount = p.playerCount; st.localLayout = p.localLayout; st.cameraMode = p.cameraMode; st.modeHumans = p.humans;
    try { GameplayEngine.resetPlayers(); UIEngine.setScreenMode('menu'); } catch (e) { console.warn(e); }
    const result = { id: 'bench_' + Date.now().toString(36), date: new Date().toISOString(), scene: r.sc.id, sceneName: r.sc.name, screen: r.sc.screen, players: r.sc.players, level: r.sc.level, endedBecause: reason, skippedObjects: r.skipped || 0, hardware: r.hardware, summary: summarizeRun(r.steps), steps: r.steps };
    if (r.steps.length) saveResult(result);
    emit('done'); for (const fn of listeners) { try { fn('result', result); } catch (e) { console.warn(e); } }
    return result;
  }

  const api = { load, listScenes, addScene, start, cancel, update, isRunning, onEvent, loadResults, saveResult, deleteResult, exportResults, hardware, normScene, rampCount, kindSequence, summarizeRun, mulberry32, get running() { return !!run; }, get current() { return run; } };
  if (typeof window !== 'undefined') window.BenchmarkEngine = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
