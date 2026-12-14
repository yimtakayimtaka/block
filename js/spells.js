'use strict';

/*
 * SpellEngine - data/spells.json (see its "notation" entry) plus the animated effects a cast plays.
 *
 *   SpellEngine.list('wand')                      spells for a weapon
 *   SpellEngine.match('wand', '1221')             -> spell | null
 *   SpellEngine.areaTiles(spell, centre)          -> [{x,y,z}] tiles the spell covers
 *   SpellEngine.cast(spell, { scene, centre, targets:[{pos:Vector3, ref}], onHit(target, spell) })
 *        plays the effects (area / group / per character, simultaneous / sequential) and calls onHit for every
 *        target when its hit time comes.
 *   SpellEngine.update(dt)                        advance every running effect (called by gameplay each frame)
 *
 * Effects are plain data: { type: object|decal, shape, size, color, opacity, anchor, offset, delay, duration,
 * count, spread, anim:{ opacity[a,b], scale[a,b], tint[c0,c1], move[dx,dy,dz], spin[dx,dy,dz], easing } }.
 */
window.SpellEngine = (() => {
  let data = null;
  const listeners = new Set();
  const running = [];   // active visual instances
  const queued = [];    // things that happen later: { t, fn }
  let clock = 0;

  const DEFAULT = { version: 1, input: { threshold: 0.6, neutral: 0.3, twirlDegrees: 300 }, mp: { max: 100, regen: 4, regenDelay: 1.5 },
    difficulty: { helpDamageScale: 0.7, noHelpDamageScale: 1.3, ratings: { perfect: 0.6, good: 1.0, perfectDamage: 1.25, goodDamage: 1.0, poorDamage: 0.6 } }, motions: {}, glyphs: {}, spells: [] };

  function set(json) {
    data = Object.assign({}, DEFAULT, json || {});
    data.input = Object.assign({}, DEFAULT.input, data.input || {});
    data.mp = Object.assign({}, DEFAULT.mp, data.mp || {});
    data.difficulty = Object.assign({}, DEFAULT.difficulty, data.difficulty || {});
    data.difficulty.ratings = Object.assign({}, DEFAULT.difficulty.ratings, data.difficulty.ratings || {});
    data.spells = Array.isArray(data.spells) ? data.spells : [];
    listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } });
  }

  async function load() {
    try {
      const r = await fetch('data/spells.json', { cache: 'no-cache' });
      if (r.ok) { const j = await r.json(); set(window.InventoryEngine?.overlay?.('spells.json') || j); return data; }
    } catch (e) { /* file:// or offline: use the embedded copy */ }
    set(window.InventoryEngine?.overlay?.('spells.json') || window.SPELLS_FALLBACK || DEFAULT);
    return data;
  }
  set(window.SPELLS_FALLBACK || DEFAULT);   // usable immediately; load() replaces it with the file when it can

  const cfg = () => data;
  const list = (weapon) => data.spells.filter(s => !weapon || s.weapon === weapon);
  const get = (id) => data.spells.find(s => s.id === id) || null;
  const match = (weapon, pattern) => data.spells.find(s => s.weapon === weapon && String(s.pattern) === String(pattern)) || null;
  const glyph = (ch) => (data.glyphs && data.glyphs[ch]) || ch;
  const glyphs = (pattern) => String(pattern || '').split('').map(glyph).join(' ');
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  // ---------------------------------------------------------------- area
  function areaTiles(spell, c) {
    const cx = Math.round(c.x), cy = Math.round(c.y), cz = Math.round(c.z);
    const out = [];
    if (Array.isArray(spell.tiles) && spell.tiles.length) {
      for (const t of spell.tiles) out.push({ x: cx + (t[0] | 0), y: cy + (t[1] | 0), z: cz + (t[2] | 0) });
      return out;
    }
    const X = Math.max(1, spell.x | 0 || 1), Y = Math.max(1, spell.y | 0 || 1), Z = Math.max(1, spell.z | 0 || 1);
    const x0 = -Math.floor((X - 1) / 2), z0 = -Math.floor((Z - 1) / 2);
    for (let dx = 0; dx < X; dx++) for (let dy = 0; dy < Y; dy++) for (let dz = 0; dz < Z; dz++) out.push({ x: cx + x0 + dx, y: cy + dy, z: cz + z0 + dz });
    return out;
  }
  // is a world point inside the spell's area (tiles are unit cubes centred on integer coordinates)
  function inArea(spell, c, p, pad) {
    const e = pad === undefined ? 0.3 : pad;
    for (const t of areaTiles(spell, c)) {
      if (Math.abs(p.x - t.x) <= 0.5 + e && Math.abs(p.z - t.z) <= 0.5 + e && p.y >= t.y - 1.0 - e && p.y <= t.y + 0.5 + e) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- visuals
  const GEO = {};
  function geometry(shape) {
    if (GEO[shape]) return GEO[shape];
    let g;
    switch (shape) {
      case 'box': g = new THREE.BoxGeometry(1, 1, 1); break;
      case 'cylinder': g = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1, true); break;
      case 'cone': g = new THREE.ConeGeometry(0.5, 1, 20, 1, true); break;
      case 'torus': g = new THREE.TorusGeometry(0.5, 0.08, 8, 28); break;
      case 'ring': g = new THREE.RingGeometry(0.36, 0.5, 40); g.rotateX(-Math.PI / 2); break;
      case 'plane': g = new THREE.CircleGeometry(0.5, 32); g.rotateX(-Math.PI / 2); break;
      default: g = new THREE.SphereGeometry(0.5, 16, 12);
    }
    GEO[shape] = g; return g;
  }
  const ease = (t, kind) => (kind === 'in' ? t * t : kind === 'out' ? 1 - (1 - t) * (1 - t) : t);
  const lerp = (a, b, t) => a + (b - a) * t;
  const vec3 = (v, d) => (Array.isArray(v) ? [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0] : (typeof v === 'number' ? [v, v, v] : (d || [1, 1, 1])));

  function spawnFx(scene, e, at, t0) {
    const n = Math.max(1, e.count | 0 || 1);
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(e.color || '#ffffff'), transparent: true, opacity: e.opacity === undefined ? 1 : e.opacity, depthWrite: false, side: THREE.DoubleSide,
        blending: e.blend === 'add' ? THREE.AdditiveBlending : THREE.NormalBlending });
      const m = new THREE.Mesh(geometry(e.shape || (e.type === 'decal' ? 'ring' : 'sphere')), mat);
      const s = vec3(e.size);
      const sp = Number(e.spread) || 0;
      const ang = Math.random() * Math.PI * 2, rr = sp * Math.sqrt(Math.random());
      const off = vec3(e.offset, [0, 0, 0]);
      const base = new THREE.Vector3(at.x + off[0] + (n > 1 || sp ? Math.cos(ang) * rr : 0), at.y + off[1], at.z + off[2] + (n > 1 || sp ? Math.sin(ang) * rr : 0));
      m.position.copy(base);
      m.renderOrder = 5;
      scene.add(m);
      const a = e.anim || {};
      running.push({
        mesh: m, mat, scene, base, size: s, t0: t0 + (Number(e.delay) || 0) + (n > 1 ? i * 0.02 : 0), dur: Math.max(0.05, Number(e.duration) || 1), a,
        c0: a.tint ? new THREE.Color(a.tint[0]) : null, c1: a.tint ? new THREE.Color(a.tint[1] !== undefined ? a.tint[1] : a.tint[0]) : null,
        op: a.opacity || [e.opacity === undefined ? 1 : e.opacity, e.opacity === undefined ? 1 : e.opacity],
        started: false,
      });
      m.visible = false;
    }
  }

  function updateFx(dt) {
    for (let i = running.length - 1; i >= 0; i--) {
      const f = running[i];
      const t = clock - f.t0;
      if (t < 0) continue;
      if (!f.started) { f.started = true; f.mesh.visible = true; }
      const k = Math.min(1, t / f.dur);
      const q = ease(k, f.a.easing);
      const sc = f.a.scale;
      let s = f.size;
      if (sc) {
        const s0 = vec3(sc[0]), s1 = vec3(sc[1] !== undefined ? sc[1] : sc[0]);
        s = [f.size[0] * lerp(s0[0], s1[0], q), f.size[1] * lerp(s0[1], s1[1], q), f.size[2] * lerp(s0[2], s1[2], q)];
      }
      f.mesh.scale.set(Math.max(0.001, s[0]), Math.max(0.001, s[1]), Math.max(0.001, s[2]));
      const mv = f.a.move ? vec3(f.a.move, [0, 0, 0]) : null;
      f.mesh.position.set(f.base.x + (mv ? mv[0] * q : 0), f.base.y + (mv ? mv[1] * q : 0), f.base.z + (mv ? mv[2] * q : 0));
      if (f.a.spin) { const sp = vec3(f.a.spin, [0, 0, 0]); const R = Math.PI / 180; f.mesh.rotation.set(sp[0] * R * t, sp[1] * R * t, sp[2] * R * t); }
      f.mat.opacity = Math.max(0, lerp(f.op[0], f.op[1], q));
      if (f.c0) f.mat.color.copy(f.c0).lerp(f.c1, q);
      if (k >= 1) {
        f.scene.remove(f.mesh); f.mat.dispose();
        running.splice(i, 1);
      }
    }
  }

  function later(delay, fn) { queued.push({ t: clock + Math.max(0, delay), fn }); }

  function update(dt) {
    clock += dt;
    for (let i = queued.length - 1; i >= 0; i--) {
      if (clock >= queued[i].t) { const q = queued.splice(i, 1)[0]; try { q.fn(); } catch (e) { console.warn(e); } }
    }
    updateFx(dt);
  }

  function clear() {
    for (const f of running) { f.scene.remove(f.mesh); f.mat.dispose(); }
    running.length = 0; queued.length = 0;
  }

  // anchor point of an effect for a given subject position
  function anchorPoint(anchor, pos, centre) {
    switch (anchor) {
      case 'under': return new THREE.Vector3(pos.x, pos.y + 0.02, pos.z);
      case 'over': return new THREE.Vector3(pos.x, pos.y + 1.8, pos.z);
      case 'center': return new THREE.Vector3(pos.x, pos.y + 0.9, pos.z);
      case 'target': return new THREE.Vector3(centre.x, centre.y, centre.z);
      default: return new THREE.Vector3(centre.x, centre.y, centre.z);   // ground: on the floor at the target
    }
  }

  /*
   * ctx = { scene, centre: Vector3 (target point, standing height), targets: [{pos, ref}], onHit(target, spell), floorY }
   * Effects are drawn:
   *   scope 'area'      once at the target point (anchors under/over/center act on the target point)
   *   scope 'group'     once, at the middle of all targets (or at the target point when nobody is hit)
   *   scope 'character' for each target: multi 'simultaneous' = all together, 'sequential' = one after another (cast.delay apart)
   * Every target gets onHit() after cast.hitDelay (+ its turn when sequential).
   */
  function cast(spell, ctx) {
    const c = spell.cast || {};
    const scope = c.scope || 'area';
    const hitDelay = Number(c.hitDelay) || 0.3;
    const gap = Number(c.delay) || 0;
    const centre = ctx.centre;
    const targets = ctx.targets || [];
    const effects = Array.isArray(spell.effects) ? spell.effects : [];
    const now = clock;
    // `under` / `over` / `center` use the subject; ground / target use the spell centre unless drawing per character
    const drawFor = (subject, extraDelay) => {
      for (const e of effects) {
        const anchor = e.anchor || 'ground';
        const base = (scope === 'character' && (anchor === 'ground' || anchor === 'target')) ? new THREE.Vector3(subject.x, subject.y, subject.z) : null;
        const pt = base || anchorPoint(anchor, subject, centre);
        spawnFx(ctx.scene, e, pt, now + extraDelay);
      }
    };
    if (scope === 'character' && targets.length) {
      targets.forEach((t, i) => {
        const d = c.multi === 'sequential' ? i * gap : 0;
        drawFor(t.pos, d);
        later(hitDelay + d, () => ctx.onHit && ctx.onHit(t, spell));
      });
    } else {
      let subject = centre;
      if (scope === 'group' && targets.length) {
        subject = new THREE.Vector3();
        for (const t of targets) subject.add(t.pos);
        subject.multiplyScalar(1 / targets.length);
      }
      drawFor(subject, 0);
      for (const t of targets) later(hitDelay, () => ctx.onHit && ctx.onHit(t, spell));
    }
    return true;
  }

  return { load, set, cfg, list, get, match, schedule: later, glyph, glyphs, areaTiles, inArea, cast, update, clear, onChange, get data() { return data; } };
})();
