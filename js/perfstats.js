'use strict';

/* PerfStats - per-frame cost measurement shared by the F3 performance panel and the Benchmark.
 * "work" time = how long one frame of game update + rendering took (not how long the browser waited for the next vsync), so
 * 1000 / work = the POTENTIAL fps: how many frames of this kind would fit in one second.  While the panel or a benchmark is
 * running `gpuSync` is on and a gl.finish() ends every frame, so the time includes the GPU, not only command submission. */
(() => {
  const N = 240;
  const work = new Float64Array(N), raf = new Float64Array(N);
  let lastInfo = { calls: 0, triangles: 0, geometries: 0, textures: 0 }, idx = 0, count = 0, t0 = 0, lastNow = 0, gpuSync = false, gl = null, listeners = [], bests = { minMs: Infinity };

  function begin() { t0 = performance.now(); try { const r = window.WorldEngine && WorldEngine.renderer; if (r && r.info) { r.info.autoReset = false; r.info.reset(); } } catch (e) { /* no renderer yet */ } }
  function end(now) {
    if (gpuSync) {
      try {
        if (!gl) { const r = window.WorldEngine && WorldEngine.renderer; gl = r && r.getContext && r.getContext(); }
        if (gl && gl.finish) gl.finish();
      } catch (e) { gl = null; }
    }
    try { const r = window.WorldEngine && WorldEngine.renderer; if (r && r.info) lastInfo = { calls: r.info.render.calls, triangles: r.info.render.triangles, geometries: r.info.memory.geometries, textures: r.info.memory.textures }; } catch (e) { /* ignore */ }
    const w = performance.now() - t0;
    const interval = lastNow ? (now - lastNow) : w; lastNow = now;
    push(w, interval);
    for (const fn of listeners) { try { fn(w, interval); } catch (e) { console.warn(e); } }
  }
  function push(w, interval) {
    work[idx] = w; raf[idx] = interval; idx = (idx + 1) % N; if (count < N) count++;
    if (w > 0 && w < bests.minMs) bests.minMs = w;
  }
  const pct = (arr, n, p) => { const a = Array.from(arr.slice(0, n)).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0; };
  // statistics over the last `frames` frames (default: all kept)
  function stats(frames) {
    const n = Math.min(count, frames || N); if (!n) return { frames: 0, avgMs: 0, minMs: 0, maxMs: 0, p95Ms: 0, potentialFps: 0, fps: 0 };
    const w = [], r = [];
    for (let i = 1; i <= n; i++) { const k = (idx - i + N) % N; w.push(work[k]); r.push(raf[k]); }
    return summarize(w, r);
  }
  function summarize(w, r) {
    const n = w.length; if (!n) return { frames: 0, avgMs: 0, minMs: 0, maxMs: 0, p95Ms: 0, potentialFps: 0, fps: 0 };
    const avg = w.reduce((a, b) => a + b, 0) / n, ravg = r.reduce((a, b) => a + b, 0) / n;
    const sorted = w.slice().sort((a, b) => a - b);
    return { frames: n, avgMs: avg, minMs: sorted[0], maxMs: sorted[n - 1], p95Ms: sorted[Math.min(n - 1, Math.floor(n * 0.95))], potentialFps: avg > 0 ? 1000 / avg : 0, fps: ravg > 0 ? 1000 / ravg : 0 };
  }
  const setGpuSync = (v) => { gpuSync = !!v; };
  const onFrame = (fn) => { listeners.push(fn); return () => { listeners = listeners.filter(f => f !== fn); }; };
  const reset = () => { idx = 0; count = 0; lastNow = 0; };
  const api = { info: () => lastInfo, begin, end, push, stats, summarize, setGpuSync, isGpuSync: () => gpuSync, onFrame, reset };
  if (typeof window !== 'undefined') window.PerfStats = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
