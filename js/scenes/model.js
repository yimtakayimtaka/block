/* Scene model (timeline cut scenes). Pure data: no THREE, no DOM, so tools/test-cutscenes.js runs it in Node.
 *
 * scene = { id, name, desc, duration, level:'' (play in another level), anchor:'world'|'player', origin:[x,y,z], control:'none'|'move'|'full',
 *           once, skippable, keepChanges, pauseWorld, letterbox, tracks:[], assets:{id:{name,data}},
 *           levels:{name:levelDefinition}  (small levels carried inside the scene) }
 * track = { id, type, name, if:'query', muted, settings:{}, keys:[{ t, tween, if, ...properties }] }
 *
 * PROPERTY tracks (camera, actor, text, env) are sampled: every property is looked up on its own, so a key only needs the values it changes.
 *   The value between two keys is blended using the EARLIER key's tween: smooth | linear | ease | in | out | hold.
 * EVENT tracks (talk, transition, world, spell, sound, music, code, control, shots) happen when the clock reaches the key.
 */
(function () {
  'use strict';
  const TWEENS = [['ease', 'Ease in and out'], ['linear', 'Steady'], ['smooth', 'Smooth curve (path)'], ['in', 'Speed up'], ['out', 'Slow down'], ['hold', 'Jump (no tween)']];
  const TYPES = {
    shots: { label: 'Shots (which camera)', icon: '🎞', single: true },
    camera: { label: 'Camera', icon: '🎥', props: true },
    actor: { label: 'Character', icon: '🧍', props: true },
    talk: { label: 'Dialogue', icon: '💬' },
    text: { label: 'Text overlay', icon: '🔤', props: true },
    transition: { label: 'Screen effect', icon: '🌓' },
    env: { label: 'Lighting / sky', icon: '💡', props: true, single: true },
    world: { label: 'World (doors, blocks, levels)', icon: '🧱' },
    spell: { label: 'Spells', icon: '✨' },
    sound: { label: 'Sound effects', icon: '🔊' },
    music: { label: 'Music', icon: '🎵' },
    control: { label: 'Player control', icon: '🎮', single: true },
    code: { label: 'Script / query', icon: '⌨' }
  };
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const slug = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'scene';
  let seq = 0;
  const uid = (p) => (p || 'k') + (Date.now() % 1e7).toString(36) + (seq++).toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const round = (t) => Math.round(t * 100) / 100;

  function normalizeTrack(tr) {
    const type = TYPES[tr && tr.type] ? tr.type : 'code';
    const out = { id: String((tr && tr.id) || uid('tr')), type, name: String((tr && tr.name) || TYPES[type].label), if: String((tr && tr.if) || ''), muted: !!(tr && tr.muted), settings: clone((tr && tr.settings) || {}), keys: [] };
    out.keys = ((tr && tr.keys) || []).filter(k => k && typeof k === 'object').map(k => Object.assign(clone(k), { id: k.id || uid('k'), t: round(Math.max(0, num(k.t, 0))) }));
    sortKeys(out);
    return out;
  }
  function normalize(s) {
    s = s || {};
    const out = {
      id: slug(s.id || s.name || 'scene'), name: String(s.name || s.id || 'New scene'), desc: String(s.desc || ''), version: 1,
      duration: Math.max(1, Math.min(3600, num(s.duration, 10))), level: String(s.level || ''), anchor: s.anchor === 'player' ? 'player' : 'world',
      origin: vec(s.origin, [0, 0, 0]), control: ['none', 'move', 'full'].includes(s.control) ? s.control : 'none', once: !!s.once, skippable: s.skippable !== false,
      keepChanges: !!s.keepChanges, pauseWorld: s.pauseWorld !== false, letterbox: s.letterbox !== false, tracks: (s.tracks || []).map(normalizeTrack), assets: clone(s.assets || {}), levels: clone(s.levels || {})
    };
    return out;
  }
  const vec = (v, d) => (Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : d.slice());
  function sortKeys(tr) { tr.keys.sort((a, b) => a.t - b.t); return tr; }

  // ------------------------------------------------------------------ tweening
  const ease = (name, u) => (name === 'linear' || name === 'smooth' ? u : name === 'in' ? u * u : name === 'out' ? 1 - (1 - u) * (1 - u) : name === 'hold' ? 0 : u * u * (3 - 2 * u));
  const lerp = (a, b, u) => a + (b - a) * u;
  const lerpAngle = (a, b, u) => { let d = ((b - a) % 360 + 540) % 360 - 180; return a + d * u; };
  const isVec = (v) => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number');
  const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  function lerpHex(a, b, u) { let out = '#'; for (let i = 1; i < 7; i += 2) { const x = parseInt(a.substr(i, 2), 16), y = parseInt(b.substr(i, 2), 16); out += Math.round(lerp(x, y, Math.max(0, Math.min(1, u)))).toString(16).padStart(2, '0'); } return out; }
  // centripetal-free Catmull-Rom through p1..p2 (p0, p3 are the neighbours)
  function catmull(p0, p1, p2, p3, u) {
    const u2 = u * u, u3 = u2 * u;
    return [0, 1, 2].map(i => 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * u + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * u2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * u3));
  }
  const ANGLES = new Set(['yaw', 'pitch', 'roll']);   // take the short way round ('angle' and 'rot' are literal, so 0 -> 360 is a full turn)

  // value of one property at time t.  keys must be sorted.  undefined when no key defines it.
  function sampleProp(keys, prop, t) {
    let a = -1; const list = [];
    for (const k of keys) if (k[prop] !== undefined && k[prop] !== null) list.push(k);
    if (!list.length) return undefined;
    for (let i = 0; i < list.length; i++) { if (list[i].t <= t + 1e-9) a = i; else break; }
    if (a < 0) return list[0][prop];
    const A = list[a], B = list[a + 1];
    if (!B) return A[prop];
    // the tween belongs to the earlier key
    const mode = A.tween || 'ease'; if (mode === 'hold') return A[prop];
    const span = B.t - A.t; if (span <= 0) return B[prop];
    const u = ease(mode, Math.max(0, Math.min(1, (t - A.t) / span))), va = A[prop], vb = B[prop];
    if (isVec(va) && isVec(vb)) {
      if (mode === 'smooth') { const p0 = list[a - 1] && isVec(list[a - 1][prop]) ? list[a - 1][prop] : va, p3 = list[a + 2] && isVec(list[a + 2][prop]) ? list[a + 2][prop] : vb; return catmull(p0, va, vb, p3, u); }
      return [lerp(va[0], vb[0], u), lerp(va[1], vb[1], u), lerp(va[2], vb[2], u)];
    }
    if (typeof va === 'number' && typeof vb === 'number') return ANGLES.has(prop) ? lerpAngle(va, vb, u) : lerp(va, vb, u);
    if (isHex(va) && isHex(vb)) return lerpHex(va, vb, u);
    return va;
  }
  function sample(keys, t, defaults) {
    const out = Object.assign({}, defaults || {}), names = new Set();
    for (const k of keys) for (const p in k) if (p !== 't' && p !== 'id' && p !== 'tween' && p !== 'if') names.add(p);
    for (const p of names) { const v = sampleProp(keys, p, t); if (v !== undefined) out[p] = v; }
    return out;
  }
  // time of the key that set the current value of a property (used to start an animation at its key)
  function since(keys, prop, t) { let s = 0, v; for (const k of keys) { if (k.t > t + 1e-9) break; if (k[prop] !== undefined && k[prop] !== v) { v = k[prop]; s = k.t; } } return s; }
  // last key at or before t
  function lastKey(keys, t) { let r = null; for (const k of keys) { if (k.t <= t + 1e-9) r = k; else break; } return r; }
  // a point a fraction u (0..1) along a list of points, by distance.  smooth = curve through the points
  function pathPoint(points, u, smooth) {
    if (!points || !points.length) return [0, 0, 0];
    if (points.length === 1) return points[0].slice();
    const pts = [], N = 16;
    for (let i = 0; i < points.length - 1; i++) {
      const p1 = points[i], p2 = points[i + 1], p0 = points[i - 1] || p1, p3 = points[i + 2] || p2;
      for (let j = 0; j < N; j++) pts.push(smooth ? catmull(p0, p1, p2, p3, j / N) : [lerp(p1[0], p2[0], j / N), lerp(p1[1], p2[1], j / N), lerp(p1[2], p2[2], j / N)]);
    }
    pts.push(points[points.length - 1]);
    const len = [0]; for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const d = Math.max(0, Math.min(1, u)) * len[len.length - 1];
    let i = 1; while (i < len.length - 1 && len[i] < d) i++;
    const s = len[i] - len[i - 1], f = s > 0 ? (d - len[i - 1]) / s : 0;
    return [0, 1, 2].map(k => lerp(pts[i - 1][k], pts[i][k], f));
  }

  // ------------------------------------------------------------------ editing helpers
  // the key at time t (within tol), or a new one
  function keyAt(tr, t, tol) { let k = tr.keys.find(x => Math.abs(x.t - t) <= (tol == null ? 0.049 : tol)); if (!k) { k = { id: uid('k'), t: round(t) }; const prev = lastKey(tr.keys, t); if (prev && prev.tween) k.tween = prev.tween; tr.keys.push(k); sortKeys(tr); } return k; }
  // insert (d>0) or remove (d<0) time at t, moving everything after it
  function shiftTime(scene, t, d) {
    for (const tr of scene.tracks) {
      if (d < 0) tr.keys = tr.keys.filter(k => k.t < t - 1e-9 || k.t >= t - d - 1e-9);
      for (const k of tr.keys) if (k.t >= t - 1e-9) k.t = round(Math.max(0, k.t + d));
      sortKeys(tr);
    }
    scene.duration = Math.max(1, round(scene.duration + d));
    return scene;
  }
  const lastTime = (scene) => scene.tracks.reduce((m, tr) => tr.keys.reduce((n, k) => Math.max(n, k.t + (Number(k.dur) || 0)), m), 0);

  // ------------------------------------------------------------------ files
  const exportText = (scenes) => JSON.stringify({ blockforgeScenes: 1, scenes: scenes.map(normalize) }, null, 1);
  // mode 'new' renames on a clash, 'overwrite' replaces scenes with the same id
  function importText(txt, current, mode) {
    let j; try { j = JSON.parse(txt); } catch (e) { return { ok: false, error: 'Not a JSON file' }; }
    const raw = j && Array.isArray(j.scenes) ? j.scenes : j && Array.isArray(j.tracks) ? [j] : Array.isArray(j) ? j : null;
    if (!raw || !raw.length || raw.some(s => !s || !Array.isArray(s.tracks))) return { ok: false, error: 'No timeline scenes found in this file' };
    const ids = new Set((current || []).map(s => s.id)), out = raw.map(normalize);
    for (const s of out) { if (mode !== 'overwrite') { const base = s.id; let i = 2; while (ids.has(s.id)) s.id = base + '_' + i++; if (s.id !== base) s.name += ' (' + (i - 1) + ')'; } ids.add(s.id); }
    return { ok: true, scenes: out };
  }

  const api = { TWEENS, TYPES, normalize, normalizeTrack, sortKeys, sample, sampleProp, since, lastKey, pathPoint, catmull, ease, lerp, lerpAngle, lerpHex, keyAt, shiftTime, lastTime, exportText, importText, uid, slug, clone, round, vec };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.SceneModel = api;
})();
