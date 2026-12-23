'use strict';

/*
 * ParticleEngine - one reusable particle system for everything (hits, mud / water splashes, spells, block breaks, rocket
 * trails, muzzle flashes ...). Presets live in data/particles.json (edited in Studio > Particles, saved with a name and a
 * description) and any preset can be re-used with different colours / texture / shape:
 *
 *   ParticleEngine.spawn('floor_splash', { pos, dir, scene, color:['#7c4a1e','#3b2410'], texture:'circle', scale:1.2 })  -> handle
 *   ParticleEngine.burst('hit_spark', pos, opts)        one-shot shortcut
 *   ParticleEngine.trail('rocket_trail', key, pos, dt)  call every frame while something flies (emits by emitRate)
 *   ParticleEngine.update(dt) / beforeRender(camera)    (gameplay + ui call these; beforeRender turns billboards to the camera)
 *
 * A preset = { id, name, description, emitRate, burst, duration, loop, maxParticles, life:[a,b], speed:[a,b], spread (deg),
 *   direction:[x,y,z], gravity, drag, rotation:[a,b], spin:[a,b] (deg/s), size:[a,b], sizeEnd (x), color:[c0,c1], opacity:[a,b],
 *   blend:'normal'|'add', emitter:{ shape:'point'|'sphere'|'box'|'disc', radius, size:[x,y,z] }, worldSpace,
 *   particle:{ kind:'plane'|'part', texture:'soft'|'circle'|'square'|'star'|'ring'|'spark'|'drop'|'leaf', tex:{lib|png},
 *              width, height, doubleSided, billboard, ref:{src,id} } }
 */
window.ParticleEngine = (() => {
  const FILE = 'particles.json';
  const DEFAULT_PRESET = {
    id: 'new_particles', name: 'New particles', description: '',
    emitRate: 30, burst: 0, duration: 0, loop: true, maxParticles: 150,
    life: [0.6, 1.2], speed: [1.5, 3], spread: 25, direction: [0, 1, 0], gravity: 6, drag: 0.2,
    rotation: [0, 360], spin: [-90, 90], size: [0.15, 0.3], sizeEnd: 0.3, color: ['#ffffff', '#93c5fd'], opacity: [1, 0], blend: 'normal',
    emitter: { shape: 'point', radius: 0.2, size: [0.4, 0.1, 0.4] }, worldSpace: true,
    particle: { kind: 'plane', texture: 'soft', width: 1, height: 1, doubleSided: true, billboard: true },
  };
  let data = { version: 1, presets: [] };
  const listeners = new Set();
  const emitters = [];
  const trails = new Map();
  let defaultScene = null;
  const texCache = new Map();

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pair = (v, d) => (Array.isArray(v) ? [Number(v[0]), Number(v[1] === undefined ? v[0] : v[1])] : (typeof v === 'number' ? [v, v] : d));
  const norm = (p) => {
    const o = Object.assign(clone(DEFAULT_PRESET), clone(p || {}));
    o.emitter = Object.assign({}, DEFAULT_PRESET.emitter, o.emitter || {});
    o.particle = Object.assign({}, DEFAULT_PRESET.particle, o.particle || {});
    return o;
  };

  // ------------------------------------------------------------------ data
  function set(json) {
    data = { version: 1, presets: Array.isArray(json && json.presets) ? json.presets : [] };
    listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } });
  }
  async function load() {
    const ov = window.InventoryEngine && InventoryEngine.overlay && InventoryEngine.overlay(FILE);
    try { const r = await fetch('data/' + FILE, { cache: 'no-cache' }); if (r.ok) { set(ov || await r.json()); return data; } } catch (e) { /* file:// */ }
    set(ov || window.PARTICLES_FALLBACK || data);
    return data;
  }
  set(window.PARTICLES_FALLBACK || data);
  const cfg = () => data;
  const list = () => data.presets;
  const get = (id) => data.presets.find(p => p.id === id) || null;
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  async function save() {
    set(data);
    return window.InventoryEngine ? InventoryEngine.save(FILE, data) : null;
  }
  function upsert(preset) {
    const i = data.presets.findIndex(p => p.id === preset.id);
    if (i >= 0) data.presets[i] = clone(preset); else data.presets.push(clone(preset));
    return save();
  }
  function remove(id) { data.presets = data.presets.filter(p => p.id !== id); return save(); }
  const setScene = (s) => { defaultScene = s; };

  // ------------------------------------------------------------------ textures
  function builtinTexture(name) {
    if (texCache.has(name)) return texCache.get(name);
    let tex = null;
    try {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const x = c.getContext('2d'); if (!x) return null;
      const g = (stops, r) => { const gr = x.createRadialGradient(32, 32, 0, 32, 32, r || 32); stops.forEach(([o, col]) => gr.addColorStop(o, col)); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); };
      x.clearRect(0, 0, 64, 64);
      switch (name) {
        case 'circle': x.fillStyle = '#fff'; x.beginPath(); x.arc(32, 32, 28, 0, 7); x.fill(); break;
        case 'square': x.fillStyle = '#fff'; x.fillRect(8, 8, 48, 48); break;
        case 'ring': x.strokeStyle = '#fff'; x.lineWidth = 7; x.beginPath(); x.arc(32, 32, 24, 0, 7); x.stroke(); break;
        case 'star': x.fillStyle = '#fff'; x.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 11 : 29, a = i * Math.PI / 5 - Math.PI / 2; x.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); } x.closePath(); x.fill(); break;
        case 'spark': x.fillStyle = '#fff'; x.beginPath(); x.moveTo(32, 2); x.lineTo(38, 32); x.lineTo(32, 62); x.lineTo(26, 32); x.closePath(); x.fill(); x.beginPath(); x.moveTo(2, 32); x.lineTo(32, 26); x.lineTo(62, 32); x.lineTo(32, 38); x.closePath(); x.fill(); break;
        case 'drop': x.fillStyle = '#fff'; x.beginPath(); x.moveTo(32, 4); x.bezierCurveTo(54, 30, 52, 58, 32, 58); x.bezierCurveTo(12, 58, 10, 30, 32, 4); x.fill(); break;
        case 'leaf': x.fillStyle = '#fff'; x.beginPath(); x.moveTo(8, 56); x.bezierCurveTo(8, 10, 40, 6, 58, 6); x.bezierCurveTo(58, 30, 50, 56, 8, 56); x.fill(); break;
        case 'smoke': g([[0, 'rgba(255,255,255,0.55)'], [0.6, 'rgba(255,255,255,0.25)'], [1, 'rgba(255,255,255,0)']]); break;
        default: g([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.7)'], [1, 'rgba(255,255,255,0)']]);   // soft
      }
      tex = new THREE.CanvasTexture(c);
    } catch (e) { tex = null; }
    texCache.set(name, tex);
    return tex;
  }
  const TEXTURES = ['soft', 'circle', 'square', 'ring', 'star', 'spark', 'drop', 'leaf', 'smoke'];

  // template = one object per emitter, cloned for every particle
  function makeTemplate(pp, blend) {
    const additive = blend === 'add';
    const side = pp.doubleSided === false ? THREE.FrontSide : THREE.DoubleSide;
    const w = Number(pp.width) || 1, h = Number(pp.height) || 1;
    if (pp.kind === 'part' && pp.ref && window.CharRig) {
      const prims = CharRig.resolvePartPrims(pp.ref);
      if (prims && prims.length) { const g = CharRig.buildPrimsGroup(prims, {}, []); g.userData.isPart = true; return g; }
    }
    let map = null;
    if (pp.tex && (pp.tex.lib || pp.tex.png) && window.CharRig) {
      try {
        const grp = CharRig.buildPrimsGroup([{ id: 'p', type: 'plane', pos: [0, 0, 0], size: [1, 1, 1], color: '#ffffff', tex: pp.tex, decal: true }], {}, []);
        grp.traverse(o => { if (!map && o.material && o.material.map) map = o.material.map; });
      } catch (e) { map = null; }
    }
    if (!map) map = builtinTexture(pp.texture || 'soft');
    const mat = new THREE.MeshBasicMaterial({ map: map || null, color: new THREE.Color(0xffffff), transparent: true, depthWrite: false, side, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.userData.isPlane = true;
    return mesh;
  }
  function cloneParticle(tmpl) {
    const o = tmpl.clone();
    o.traverse(c => { if (c.material) c.material = Array.isArray(c.material) ? c.material.map(m => m.clone()) : c.material.clone(); });
    return o;
  }
  function setLook(o, color, opacity) {
    o.traverse(c => {
      if (!c.material) return;
      for (const m of (Array.isArray(c.material) ? c.material : [c.material])) {
        if (m.color && color) m.color.copy(color);
        m.transparent = true; m.opacity = opacity;
      }
    });
  }

  // ------------------------------------------------------------------ emitters
  let enabled = true;
  function setEnabled(v) { enabled = !!v; if (!enabled) clear(); }
  function spawn(idOrCfg, opts) {
    if (!enabled) return null;
    opts = opts || {};
    const src = typeof idOrCfg === 'string' ? get(idOrCfg) : idOrCfg;
    if (!src) return null;
    const p = norm(src);
    if (opts.color !== undefined) p.color = Array.isArray(opts.color) ? opts.color : [opts.color, opts.color];
    if (opts.texture) { p.particle.texture = opts.texture; p.particle.kind = 'plane'; delete p.particle.tex; }
    if (opts.tex) { p.particle.tex = opts.tex; p.particle.kind = 'plane'; }
    if (opts.ref) { p.particle.kind = 'part'; p.particle.ref = opts.ref; }
    if (opts.blend) p.blend = opts.blend;
    if (opts.countScale) { p.emitRate *= opts.countScale; p.burst = Math.round(p.burst * opts.countScale); }
    if (opts.speedScale) p.speed = pair(p.speed, [1, 2]).map(v => v * opts.speedScale);
    const scene = opts.scene || defaultScene;
    if (!scene) return null;
    const root = new THREE.Group();
    const pos = opts.pos || { x: 0, y: 0, z: 0 };
    root.position.set(pos.x, pos.y, pos.z);
    scene.add(root);
    const dir = opts.dir ? new THREE.Vector3(opts.dir.x, opts.dir.y, opts.dir.z).normalize() : null;
    const e = { p, scale: Number(opts.scale) || 1, scene, root, follow: opts.follow || null, dir, tmpl: makeTemplate(p.particle, p.blend), parts: [], acc: 0, age: 0, stopped: false, dead: false, burstDone: false, once: !!opts.once };
    if (dir) { const up = new THREE.Vector3(0, 1, 0); root.quaternion.setFromUnitVectors(up, dir); }
    emitters.push(e);
    return {
      stop() { e.stopped = true; },
      kill() { e.killed = true; },
      setPos(v) { root.position.set(v.x, v.y, v.z); },
      get dead() { return e.dead; },
    };
  }
  const burst = (id, pos, opts) => spawn(id, Object.assign({ once: true, pos }, opts || {}));
  // call every frame while something moves (rocket trail ...): emits by the preset's emitRate along the path
  function trail(id, key, pos, dt, opts) {
    let t = trails.get(key);
    if (!t || t.dead) { const h = spawn(id, Object.assign({ pos }, opts || {})); if (!h) return null; t = { h, last: 0 }; trails.set(key, t); }
    t.h.setPos(pos); t.seen = performance.now();
    return t.h;
  }
  function endTrail(key) { const t = trails.get(key); if (t) { t.h.stop(); trails.delete(key); } }

  function emitOne(e, now) {
    const p = e.p, em = p.emitter, S = e.scale;
    const o = cloneParticle(e.tmpl);
    // spawn offset inside the emitter shape (emitter local space; root orients it)
    let ox = 0, oy = 0, oz = 0;
    if (em.shape === 'sphere') { const v = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(Math.random() * (em.radius || 0.2)); ox = v.x; oy = v.y; oz = v.z; }
    else if (em.shape === 'disc') { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * (em.radius || 0.2); ox = Math.cos(a) * r; oz = Math.sin(a) * r; }
    else if (em.shape === 'box') { const s = em.size || [0.4, 0.1, 0.4]; ox = rnd(-s[0] / 2, s[0] / 2); oy = rnd(-s[1] / 2, s[1] / 2); oz = rnd(-s[2] / 2, s[2] / 2); }
    // direction inside the spread cone around p.direction
    const d0 = new THREE.Vector3(...(p.direction || [0, 1, 0])).normalize();
    const spread = (Number(p.spread) || 0) * Math.PI / 180;
    const th = Math.acos(1 - Math.random() * (1 - Math.cos(spread))), ph = Math.random() * 6.283;
    const ref = Math.abs(d0.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const a1 = new THREE.Vector3().crossVectors(d0, ref).normalize(), a2 = new THREE.Vector3().crossVectors(d0, a1);
    const dir = d0.clone().multiplyScalar(Math.cos(th)).addScaledVector(a1, Math.sin(th) * Math.cos(ph)).addScaledVector(a2, Math.sin(th) * Math.sin(ph));
    const sp = pair(p.speed, [1, 2]), sz = pair(p.size, [0.2, 0.3]), life = pair(p.life, [0.5, 1]), rot = pair(p.rotation, [0, 0]), spin = pair(p.spin, [0, 0]);
    const local = new THREE.Vector3(ox * S, oy * S, oz * S);
    const vel = dir.multiplyScalar(rnd(sp[0], sp[1]) * S);
    let wp = null;
    if (p.worldSpace !== false) {
      e.root.updateMatrixWorld(true);
      local.applyMatrix4(e.root.matrixWorld);
      vel.applyQuaternion(e.root.getWorldQuaternion(new THREE.Quaternion()));
      (e.scene).add(o);
    } else e.root.add(o);
    o.position.copy(local);
    const col = pair(p.color, ['#ffffff', '#ffffff']);
    e.parts.push({ o, vel, age: 0, life: Math.max(0.05, rnd(life[0], life[1])), size: rnd(sz[0], sz[1]) * S, rot: rnd(rot[0], rot[1]) * Math.PI / 180, spin: rnd(spin[0], spin[1]) * Math.PI / 180, c0: new THREE.Color(col[0]), c1: new THREE.Color(col[1]), local: p.worldSpace === false });
  }

  function update(dt) {
    dt = Math.min(dt, 0.1);
    for (let i = emitters.length - 1; i >= 0; i--) {
      const e = emitters[i], p = e.p;
      if (e.killed) { cleanup(e); emitters.splice(i, 1); continue; }
      if (e.follow && e.follow.parent) { const w = new THREE.Vector3(); e.follow.getWorldPosition(w); e.root.position.copy(w); }
      e.age += dt;
      const active = !e.stopped && !e.once && (p.loop || (p.duration > 0 && e.age < p.duration));   // loop = emit until stopped; otherwise for `duration` seconds (0 = just the burst)
      if (!e.burstDone) { e.burstDone = true; for (let k = 0; k < (p.burst | 0); k++) if (e.parts.length < p.maxParticles) emitOne(e); }
      if (active && !e.once && p.emitRate > 0) {
        e.acc += dt * p.emitRate;
        while (e.acc >= 1) { e.acc -= 1; if (e.parts.length < p.maxParticles) emitOne(e); }
      }
      const g = Number(p.gravity) || 0, drag = Math.max(0, Number(p.drag) || 0);
      const op = pair(p.opacity, [1, 0]), endS = typeof p.sizeEnd === 'number' ? p.sizeEnd : 1;
      for (let k = e.parts.length - 1; k >= 0; k--) {
        const q = e.parts[k];
        q.age += dt;
        if (q.age >= q.life) { (q.o.parent || e.scene).remove(q.o); q.o.traverse(c => { if (c.material) { for (const m of (Array.isArray(c.material) ? c.material : [c.material])) m.dispose && m.dispose(); } }); e.parts.splice(k, 1); continue; }
        const t = q.age / q.life;
        q.vel.y -= g * dt;
        q.vel.multiplyScalar(Math.max(0, 1 - drag * dt));
        q.o.position.addScaledVector(q.vel, dt);
        q.rot += q.spin * dt;
        const s = q.size * (1 + (endS - 1) * t);
        q.o.scale.setScalar(Math.max(0.001, s * (q.o.userData.isPart ? 1 : 1)));
        q.o.userData.rot = q.rot;
        if (!q.o.userData.isPart) {
          const fadeIn = Math.min(1, t / 0.08);
          setLook(q.o, q.c0.clone().lerp(q.c1, t), (op[0] + (op[1] - op[0]) * t) * fadeIn);
        } else q.o.rotation.y = q.rot;
      }
      const done = !active && e.burstDone && e.parts.length === 0;
      if (done) { cleanup(e); emitters.splice(i, 1); }
    }
    const now = performance.now();
    for (const [k, t] of trails) if (now - (t.seen || 0) > 250) { t.h.stop(); trails.delete(k); }
  }
  function cleanup(e) {
    for (const q of e.parts) (q.o.parent || e.scene).remove(q.o);
    e.parts.length = 0; e.scene.remove(e.root); e.dead = true;
  }
  const _q = new THREE.Quaternion();
  // billboards face the camera that is about to render
  function beforeRender(cam) {
    if (!cam || !emitters.length) return;
    cam.updateMatrixWorld && cam.updateMatrixWorld(true);
    cam.getWorldQuaternion(_q);
    for (const e of emitters) {
      if (e.p.particle.billboard === false || e.p.particle.kind === 'part') continue;
      for (const q of e.parts) {
        const parent = q.o.parent;
        if (parent && parent !== e.scene && parent.getWorldQuaternion) { const pq = parent.getWorldQuaternion(new THREE.Quaternion()).invert(); q.o.quaternion.copy(pq.multiply(_q)); }
        else q.o.quaternion.copy(_q);
        q.o.rotateZ(q.rot);
      }
    }
  }
  function clear() { for (const e of emitters) cleanup(e); emitters.length = 0; trails.clear(); }
  const count = () => emitters.reduce((n, e) => n + e.parts.length, 0);

  return { FILE, TEXTURES, DEFAULT_PRESET, load, set, cfg, list, get, onChange, save, upsert, remove, norm, setScene, spawn, burst, trail, endTrail, update, beforeRender, clear, count, setEnabled };
})();
