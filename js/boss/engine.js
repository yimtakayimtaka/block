/* Boss fights in the game. The boss is an entry in the animals list (a.boss), so weapons, spells and turrets already hit it;
 * its hp setter decides whether a hit counts. The order of moves, stages and damage rules are in js/boss/model.js.
 * window.BossGame.start('stone_warden')  /  query code: boss start <id> [x z] */
(function () {
  'use strict';
  const M = window.BossModel, OV = 'bf_bosses_v1';
  let data = M.normData(window.BOSS_DATA_FALLBACK), E = null, F = null, loading = null;

  // ------------------------------------------------------------------ data
  function load() {
    return loading || (loading = (async () => {
      let d = null;
      try { d = JSON.parse(localStorage.getItem(OV) || 'null'); } catch (e) { /* ignore */ }
      if (!d) { try { const r = await fetch('data/bosses.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ } }
      if (d && d.bosses) data = M.normData(d);
    })());
  }
  const body = (list) => JSON.stringify({ version: 1, bosses: list || data.bosses }, null, 1);
  async function save() {
    try { const r = await fetch('data/bosses.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: body() }); if (r.ok) { try { localStorage.removeItem(OV); } catch (e) { /* ignore */ } return 'file'; } } catch (e) { /* no dev server */ }
    try { localStorage.setItem(OV, body()); return 'local'; } catch (e) { return 'failed'; }
  }
  const get = (id) => data.bosses.find(b => b.id === id) || null;

  // ------------------------------------------------------------------ model
  function buildModel(model, scale) {
    let inner = null, actor = null;
    try {
      if (model.startsWith('tile:')) inner = E.tileModel(model.slice(5), 1);
      else { const b = window.AnimalEngine && AnimalEngine.build(model); if (b) { inner = b.group; actor = b.actor; } }
    } catch (e) { inner = null; }
    if (!inner) inner = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), new THREE.MeshLambertMaterial({ color: model.startsWith('tile:') ? 0x78716c : 0x7c3aed }));
    const group = new THREE.Group(), pivot = new THREE.Group(), holder = new THREE.Group();
    holder.add(inner); pivot.add(holder); group.add(pivot); pivot.scale.setScalar(scale);
    // stand it on the floor whatever its origin is (blocks are drawn centred, so the floor is half a tile under pos.y)
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group), size = new THREE.Vector3();
    let height = scale, radius = scale * 0.45;
    if (isFinite(box.min.y)) { box.getSize(size); holder.position.y = (-0.5 - box.min.y) / scale; height = Math.max(0.6, size.y); radius = Math.max(0.45, Math.min(3, (size.x + size.z) / 4)); }
    return { group, pivot, actor, height, radius, scale };
  }
  function setModel(model, scale) {
    const a = F.a, built = buildModel(model, scale);
    if (a.mesh) { built.group.rotation.y = a.mesh.rotation.y; E.scene().remove(a.mesh); }
    a.mesh = built.group; a.actor = built.actor; F.pivot = built.pivot; F.scale = built.scale; F.height = built.height; F.radius = built.radius; F.modelName = model;
    a.mesh.position.copy(a.pos); E.scene().add(a.mesh);
  }
  function animate(name, t) {
    const p = F.pivot, a = F.a, s = F.scale;
    p.position.set(0, 0, 0); p.rotation.set(0, 0, 0); p.scale.setScalar(s);
    const rig = a.actor && window.CharRig && name && CharRig.getAnimation ? CharRig.getAnimation(name) : null;
    if (rig) { const len = Math.max(0.2, CharRig.animDuration(rig) || 0.8); CharRig.resetBones(a.actor.rig); CharRig.applyPose(a.actor.rig, CharRig.sampleAnim(rig, (t % len) * (rig.fps || 24))); return; }
    const w = t * 6;
    if (name === 'shake') p.position.x = Math.sin(t * 45) * 0.12;
    else if (name === 'flash') p.scale.setScalar(s * (1 + 0.12 * Math.abs(Math.sin(w * 1.6))));
    else if (name === 'hop') p.position.y = Math.abs(Math.sin(w)) * 0.5;
    else if (name === 'spin') p.rotation.y = t * 14;
    else if (name === 'turn') p.rotation.y = t * 4;
    else if (name === 'nod') p.rotation.x = Math.sin(w) * 0.25;
    else if (name === 'lunge') p.position.z = Math.max(0, Math.sin(w)) * 0.5;
    else if (name === 'run') { p.position.y = Math.abs(Math.sin(w * 2)) * 0.18; p.rotation.x = 0.16; }
    else if (name === 'tired') { p.rotation.x = 0.22 + Math.sin(t * 3) * 0.04; p.scale.set(s * 1.04, s * (0.82 + Math.sin(t * 3) * 0.03), s * 1.04); }
    else if (name === 'stuck') { p.rotation.z = 0.35 + Math.sin(t * 18) * 0.03; p.position.y = -F.height * 0.35; }
    else if (name === 'sink') { p.rotation.z = Math.min(1.5, t * 1.6); p.position.y = -Math.min(F.height * 0.5, t * 0.6); }
    if (a.actor && name === 'run') a.actor.update(F.dt || 0.016, 6); else if (a.actor && name === 'idle') a.actor.update(F.dt || 0.016, 0);
  }

  // ------------------------------------------------------------------ little helpers
  const alive = (p) => p && p.pos && p.hp > 0 && !p.dying && !p.isClone && !p.isBot;
  const heroes = () => E.players().filter(alive);
  const flat = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
  const nearest = (pos) => heroes().sort((a, b) => flat(a.pos, pos) - flat(b.pos, pos))[0] || null;
  const floor = (x, z) => E.ground(x, z) - 0.47;
  const clampMap = (v) => Math.max(-43, Math.min(43, v));
  const heading = () => ({ x: Math.sin(F.a.mesh.rotation.y), z: Math.cos(F.a.mesh.rotation.y) });
  const faceTo = (pos) => { if (flat(pos, F.a.pos) > 0.05) F.a.mesh.rotation.y = Math.atan2(pos.x - F.a.pos.x, pos.z - F.a.pos.z); };
  const text = (s, color, up) => E.hitText && E.hitText({ x: F.a.pos.x, y: F.a.pos.y + F.height + (up || 0), z: F.a.pos.z }, s, color);
  const sound = (freq, endFreq, duration, type) => window.SoundEngine?.playTone?.({ freq, endFreq, duration, type: type || 'sawtooth', gain: 0.08 });
  const power = () => (F.brain.stage ? F.brain.stage.power : 1) * F.tune.damage;
  const stepTo = (x, z) => {   // false when a wall (or the edge of the map) is in the way
    const a = F.a; x = clampMap(x); z = clampMap(z);
    const y = E.ground(x, z); if (y - a.pos.y > 1.1 || (x === a.pos.x && z === a.pos.z)) return false;
    a.pos.set(x, y, z); return true;
  };

  // ------------------------------------------------------------------ marks on the floor
  function addMesh(mesh, life) { E.scene().add(mesh); F.fx.push({ mesh, life: life === undefined ? Infinity : life, t: 0 }); return mesh; }
  function killMesh(mesh) { E.scene().remove(mesh); mesh.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); const i = F.fx.findIndex(f => f.mesh === mesh); if (i >= 0) F.fx.splice(i, 1); }
  const mat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  function disc(x, z, r, color, life) {
    const g = new THREE.Group(); g.position.set(x, floor(x, z), z);
    const fill = new THREE.Mesh(new THREE.CircleGeometry(r, 32), mat(color, 0.28)), edge = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.05, r - 0.14), r, 32), mat(color, 0.95));
    fill.rotation.x = edge.rotation.x = -Math.PI / 2; edge.position.y = 0.01; g.add(fill, edge); g.userData.warn = true;
    return addMesh(g, life);
  }
  function lane(from, dir, length, width, color) {
    const g = new THREE.Group(); g.position.set(from.x, floor(from.x, from.z), from.z); g.rotation.y = Math.atan2(dir.x, dir.z);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(width, length), mat(color, 0.35)); m.rotation.x = -Math.PI / 2; m.position.z = length / 2; g.add(m); g.userData.warn = true;
    return addMesh(g);
  }
  const clearWarnings = () => { for (const f of F.warns.splice(0)) killMesh(f); };
  const warn = (m) => (F.warns.push(m), m);
  const boom = (pos, r) => { if (E.explosion) E.explosion(pos, r); };

  // ------------------------------------------------------------------ hurting heroes
  function hurt(p, amount, from, key, again) {
    const k = key + ':' + p.id, now = F.clock;
    if (F.hitAt[k] !== undefined && now - F.hitAt[k] < (again || 99)) return false;
    F.hitAt[k] = now; F.hitsOnHeroes++;
    const n = Math.round(amount * power());
    if (n <= 0) return false;
    if (F.opts.invincible) { E.hitText && E.hitText({ x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z }, 'hit ' + n, '#fb923c'); return true; }
    const dir = new THREE.Vector3(p.pos.x - from.x, 0, p.pos.z - from.z); if (dir.lengthSq() < 0.01) dir.set(1, 0, 0); dir.normalize();
    E.damagePlayer(p, n, dir, 6, F.def.name, -1);
    E.hitText && E.hitText({ x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z }, '-' + n, '#f87171');
    return true;
  }
  const hurtCircle = (c, r, amount, key) => { for (const p of heroes()) if (flat(p.pos, c) <= r && Math.abs(p.pos.y - c.y) < 3) hurt(p, amount, c, key); };
  const height = (p) => p.pos.y - E.ground(p.pos.x, p.pos.z);   // how far off the floor (jumping)

  // ------------------------------------------------------------------ blocks in the level
  const tileMeta = (type) => window.TilesetEngine?.lookup?.(type)?.data?.metadata || {};
  function findBlock(reach, want) {
    const a = F.a.pos, r = Math.ceil(reach), y0 = Math.round(a.y);
    let best = null, bd = Infinity;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      const d = Math.hypot(dx, dz); if (d > reach || d >= bd) continue;
      for (let y = Math.max(1, y0); y <= y0 + 2; y++) {
        const b = E.getBlock(Math.round(a.x) + dx, y, Math.round(a.z) + dz);
        if (b && b.type && want(b)) { best = { x: Math.round(a.x) + dx, y, z: Math.round(a.z) + dz, type: b.type }; bd = d; break; }
      }
    }
    return best;
  }
  const breakable = (b) => !!tileMeta(b.type).breakable;
  const burnable = (b) => !!tileMeta(b.type).burnable;
  function removeAround(at, size, want) {
    let n = 0;
    for (let dx = -size; dx <= size; dx++) for (let dy = -size; dy <= size; dy++) for (let dz = -size; dz <= size; dz++) {
      const x = at.x + dx, y = at.y + dy, z = at.z + dz, b = y > 0 && E.getBlock(x, y, z);
      if (b && want(b)) { E.removeBlock(x, y, z); n++; }
    }
    return n;
  }

  // ------------------------------------------------------------------ things flying through the air
  function itemMesh(name) {
    let m = null; try { m = E.tileModel(name, 0.7); } catch (e) { m = null; }
    return m || new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), new THREE.MeshLambertMaterial({ color: 0xa8a29e }));
  }
  function shoot(p) { const m = itemMesh(p.item); p.mesh = m; p.t = 0; m.position.copy(p.from); E.scene().add(m); F.shots.push(p); }
  function lobAt(from, target, m, item, key) {
    const to = new THREE.Vector3(clampMap(target.x), E.ground(target.x, target.z), clampMap(target.z));
    shoot({ kind: 'lob', item, from: from.clone(), to, flight: m.flight, radius: m.radius, damage: m.damage, key, mark: disc(to.x, to.z, m.radius, 0xef4444) });
    sound(300, 700, 0.25, 'triangle');
  }
  function updateShots(dt) {
    for (let i = F.shots.length - 1; i >= 0; i--) {
      const s = F.shots[i]; s.t += dt; s.mesh.rotation.x += dt * 6; s.mesh.rotation.z += dt * 4;
      let gone = false;
      if (s.kind === 'lob') {
        const f = Math.min(1, s.t / s.flight);
        s.mesh.position.lerpVectors(s.from, s.to, f); s.mesh.position.y += Math.sin(f * Math.PI) * 5;
        if (f >= 1) { hurtCircle(s.to, s.radius, s.damage, s.key); boom(s.to, s.radius); killMesh(s.mark); gone = true; }
      } else {
        s.mesh.position.addScaledVector(s.dir, s.speed * dt);
        const q = s.mesh.position;
        for (const p of heroes()) if (flat(p.pos, q) < 0.75 && height(p) < 0.7 && Math.abs(p.pos.y - (q.y - 0.1)) < 2) { if (hurt(p, s.damage, s.from, s.key)) gone = true; }
        if (s.t * s.speed > 28 || E.ground(q.x, q.z) > q.y + 0.6) gone = true;
      }
      if (gone) { E.scene().remove(s.mesh); F.shots.splice(i, 1); }
    }
  }

  // ------------------------------------------------------------------ the moves
  // prepare(): at the start of the warning.  Returns false when there is nothing to do (the move is skipped)
  function prepare(m) {
    const a = F.a, st = F.st = { key: 'm' + (++F.serial) };
    st.target = heroes()[Math.floor(Math.random() * heroes().length)] || null;
    if (m.type === 'smash') st.block = findBlock(m.radius, m.tile ? (b) => b.type === m.tile : breakable);
    if (m.type === 'grab') st.block = findBlock(m.reach, (b) => b.type === m.tile);
    if (m.type === 'burn') st.block = findBlock(m.reach, burnable);
    if ((m.type === 'smash' || m.type === 'grab' || m.type === 'burn') && !st.block) return false;
    if (st.block) { faceTo(st.block); warn(disc(st.block.x, st.block.z, m.type === 'burn' ? m.radius : m.type === 'smash' ? m.size + 0.7 : 0.9, 0xf59e0b)); }
    else if (st.target && m.type !== 'fall' && m.type !== 'tired') faceTo(st.target.pos);
    if (m.type === 'blast' || m.type === 'spin') warn(disc(a.pos.x, a.pos.z, m.radius, 0xef4444));
    if (m.type === 'ripple') warn(disc(a.pos.x, a.pos.z, 1.6, 0x38bdf8));
    if (m.type === 'zone') {
      st.points = [];
      const hs = heroes();
      for (let i = 0; i < m.areas; i++) {
        let x = a.pos.x, z = a.pos.z;
        if (m.aim === 'player' && hs.length) { const p = hs[i % hs.length], spread = i < hs.length ? 0 : m.radius * 1.8, ang = i * 2.4; x = p.pos.x + Math.cos(ang) * spread; z = p.pos.z + Math.sin(ang) * spread; }
        else if (m.aim === 'random') { const c = hs.length ? hs[i % hs.length].pos : a.pos, ang = Math.random() * 6.28, d = 1 + Math.random() * 6; x = c.x + Math.cos(ang) * d; z = c.z + Math.sin(ang) * d; }
        else if (m.aim === 'ring') { const ang = i / m.areas * 6.28, d = m.radius + F.radius + 0.6; x = a.pos.x + Math.cos(ang) * d; z = a.pos.z + Math.sin(ang) * d; }
        const pt = new THREE.Vector3(clampMap(x), E.ground(x, z), clampMap(z)); st.points.push(pt);
        warn(disc(pt.x, pt.z, m.radius, 0xa855f7));
      }
    }
    sound(220, 440, Math.min(0.5, m.warn || 0.2));
    if (m.say) toastAll(F.def.name + ': ' + m.say);
    return true;
  }
  function begin(m) {
    const a = F.a, st = F.st;
    if (m.type !== 'ripple') clearWarnings();
    if (m.type === 'charge') { st.dir = heading(); st.left = m.distance; st.speed = m.speed * F.brain.speed(); sound(120, 60, 0.6); }
    if (m.type === 'blast') { hurtCircle(a.pos, m.radius, m.damage, st.key); boom(a.pos, m.radius); sound(90, 40, 0.5); }
    if (m.type === 'ripple') {
      clearWarnings(); st.r = F.radius; st.origin = a.pos.clone(); st.speed = m.speed * F.brain.speed();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.16, 8, 56), mat(0x7dd3fc, 0.95)); ring.rotation.x = Math.PI / 2; ring.position.set(a.pos.x, floor(a.pos.x, a.pos.z) + 0.15, a.pos.z); ring.scale.set(st.r, st.r, 1);
      st.ring = warn(addMesh(ring)); boom(a.pos, 1.2); sound(160, 50, 0.7);
    }
    if (m.type === 'throw' || m.type === 'lob') { st.sent = 0; st.next = 0; }
    if (m.type === 'zone') {
      const spell = window.SpellEngine && SpellEngine.get && SpellEngine.get(m.spell);
      for (const pt of st.points) {
        if (spell) { try { SpellEngine.cast(spell, { scene: E.scene(), centre: pt, targets: [] }); } catch (e) { console.warn('boss spell', e); } }
        hurtCircle(pt, m.radius, m.damage, st.key); boom(pt, m.radius);
      }
      sound(500, 100, 0.5);
    }
    if (m.type === 'fall') { const h = heading(); st.dir = { x: -h.x, z: -h.z }; st.left = m.retreat; }
    if (m.type === 'smash' && st.block) {
      removeAround(st.block, m.size, m.tile ? (b) => b.type === m.tile || breakable(b) : breakable);
      hurtCircle(new THREE.Vector3(st.block.x, st.block.y, st.block.z), m.size + 1, m.damage, st.key); boom(st.block, m.size + 1); sound(110, 40, 0.4);
    }
    if (m.type === 'grab' && st.block) {
      const still = E.getBlock(st.block.x, st.block.y, st.block.z);
      if (still && still.type === st.block.type) {
        E.removeBlock(st.block.x, st.block.y, st.block.z);
        const p = nearest(a.pos); if (p) { faceTo(p.pos); lobAt(new THREE.Vector3(a.pos.x, a.pos.y + F.height, a.pos.z), p.pos, m, st.block.type, st.key); }
      }
    }
    if (m.type === 'burn' && st.block) {
      const c = new THREE.Vector3(st.block.x, st.block.y, st.block.z), spell = window.SpellEngine && SpellEngine.get && SpellEngine.get(m.spell);
      if (spell) { try { SpellEngine.cast(spell, { scene: E.scene(), centre: c, targets: [] }); } catch (e) { console.warn('boss spell', e); } }
      removeAround(st.block, Math.floor(m.radius), burnable); hurtCircle(c, m.radius, m.damage, st.key); boom(c, m.radius);
    }
  }
  // every frame of the attack
  function during(m, dt) {
    const a = F.a, st = F.st, br = F.brain;
    if (m.type === 'charge') {
      const d = Math.min(st.left, st.speed * dt); st.left -= d;
      if (d > 0 && !stepTo(a.pos.x + st.dir.x * d, a.pos.z + st.dir.z * d)) { st.left = 0; boom(a.pos, 1.2); text('Crash!', '#fde047'); br.finishPhase(); }
      for (const p of heroes()) if (flat(p.pos, a.pos) < Math.max(m.width / 2, F.radius) + 0.3 && Math.abs(p.pos.y - a.pos.y) < F.height) hurt(p, m.damage, a.pos, st.key);
    } else if (m.type === 'spin') {
      for (const p of heroes()) if (!p.crouching && flat(p.pos, a.pos) <= m.radius + 0.3 && p.pos.y - a.pos.y < Math.max(1.4, F.height)) hurt(p, m.damage, a.pos, st.key, 0.8);
      if (!st.disc) st.disc = warn(disc(a.pos.x, a.pos.z, m.radius, 0xf97316));
      st.disc.rotation.y += dt * 9;
    } else if (m.type === 'ripple') {
      const before = st.r; st.r = Math.min(m.radius, st.r + st.speed * dt);
      st.ring.scale.set(st.r, st.r, 1);
      for (const p of heroes()) { const d = flat(p.pos, st.origin); if (d >= before - 0.45 && d <= st.r + 0.45 && height(p) < 0.55) hurt(p, m.damage, st.origin, st.key); }
    } else if (m.type === 'chase') {
      const p = nearest(a.pos);
      if (p) {
        faceTo(p.pos);
        const d = flat(p.pos, a.pos), reach = F.radius + 0.45, go = Math.min(Math.max(0, d - reach * 0.6), m.speed * br.speed() * dt);
        if (go > 0 && !stepTo(a.pos.x + (p.pos.x - a.pos.x) / d * go, a.pos.z + (p.pos.z - a.pos.z) / d * go)) stepTo(a.pos.x + (p.pos.z - a.pos.z) / d * go, a.pos.z - (p.pos.x - a.pos.x) / d * go);
        for (const q of heroes()) if (flat(q.pos, a.pos) < reach && Math.abs(q.pos.y - a.pos.y) < F.height) hurt(q, m.damage, a.pos, st.key, 1.2);
      }
    } else if (m.type === 'throw' || m.type === 'lob') {
      if (st.sent < m.count && br.t >= st.next) {
        const hs = heroes(), p = hs[st.sent % Math.max(1, hs.length)];
        st.sent++; st.next += m.gap / br.speed();
        if (p) {
          faceTo(p.pos);
          const from = new THREE.Vector3(a.pos.x, a.pos.y + 0.35, a.pos.z);
          if (m.type === 'lob') { from.y = a.pos.y + F.height; lobAt(from, p.pos, m, m.item, st.key + '_' + st.sent); }
          else {
            const dir = new THREE.Vector3(p.pos.x - from.x, p.pos.y + 0.35 - from.y, p.pos.z - from.z).normalize();
            from.addScaledVector(dir, F.radius);
            shoot({ kind: 'straight', item: m.item, from, dir, speed: m.speed * br.speed(), damage: m.damage, key: st.key + '_' + st.sent }); sound(500, 200, 0.2, 'square');
          }
        }
      }
    } else if (m.type === 'fall') {
      if (st.left > 0) { const d = Math.min(st.left, 8 * dt); st.left -= d; if (!stepTo(a.pos.x + st.dir.x * d, a.pos.z + st.dir.z * d)) st.left = 0; }
    } else if (m.type === 'guard') {
      const p = nearest(a.pos);
      if (p) {
        let diff = Math.atan2(p.pos.x - a.pos.x, p.pos.z - a.pos.z) - a.mesh.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        a.mesh.rotation.y += Math.sign(diff) * Math.min(Math.abs(diff), m.turn * dt);
      }
    }
  }
  const ACT_ANIM = { charge: 'run', chase: 'run', spin: 'spin', tired: 'tired', fall: 'stuck', guard: 'idle', wait: 'nod', throw: 'lunge', lob: 'lunge', zone: 'flash', burn: 'flash', smash: 'lunge', grab: 'lunge', blast: 'flash', ripple: 'hop' };

  // ------------------------------------------------------------------ being hit
  function onHit(amount, how) {
    const rule = F.brain.hurtRule(), a = F.a;
    const who = how && how.stomp ? how.stomp : a.lastHitBy || nearest(a.pos); a.lastHitBy = null;
    let ctx = { stomp: !!(how && how.stomp), dot: 0, above: false };
    if (who) { const h = heading(), d = flat(who.pos, a.pos) || 1; ctx.dot = ((who.pos.x - a.pos.x) * h.x + (who.pos.z - a.pos.z) * h.z) / d; ctx.above = who.pos.y > a.pos.y + F.height * 0.6; }
    if (F.paused || F.ending || !M.canHurt(rule, ctx)) {
      if (F.clock - F.blockedAt > 0.5) { F.blockedAt = F.clock; text(rule === 'none' ? 'Blocked!' : M.HURT[rule], '#94a3b8'); sound(900, 700, 0.06, 'square'); }
      return false;
    }
    let n = Math.max(1, Math.round(amount));
    const before = F.hp;
    F.hp = Math.max(F.floorHp(), F.hp - n);
    if (F.hp === before) { text('Blocked!', '#94a3b8'); return false; }
    F.damaged += before - F.hp; a.hitFlash = 0.2; F.flinch = 0.18;
    text('-' + Math.round(before - F.hp), '#fca5a5'); sound(260, 120, 0.12, 'square');
    return true;
  }
  function stomps() {
    const a = F.a;
    for (const p of heroes()) {
      const d = flat(p.pos, a.pos), top = a.pos.y - 0.5 + F.height;
      if (d < F.radius + 0.35 && p.vel && p.vel.y < -1.5 && p.pos.y > a.pos.y + F.height * 0.35 && p.pos.y < top + 0.9) {
        if (F.clock - (F.stompAt[p.id] || -9) < 0.5) continue;
        F.stompAt[p.id] = F.clock;
        onHit(F.def.stompDamage, { stomp: p });
        p.vel.y = 9; p.peakAirY = p.pos.y;   // bounce off
        if (d > 0.05) { p.vel.x += (p.pos.x - a.pos.x) / d * 4; p.vel.z += (p.pos.z - a.pos.z) / d * 4; }
      } else if (d < F.radius + 0.3 && p.pos.y < a.pos.y + F.height * 0.5 && p.pos.y > a.pos.y - 1 && F.brain.move?.type !== 'charge') {
        // the boss is solid
        const nx = d > 0.05 ? (p.pos.x - a.pos.x) / d : 1, nz = d > 0.05 ? (p.pos.z - a.pos.z) / d : 0, out = F.radius + 0.3;
        p.pos.x = a.pos.x + nx * out; p.pos.z = a.pos.z + nz * out;
        if (F.def.contact > 0) hurt(p, F.def.contact, a.pos, 'touch', 1);
      }
    }
  }

  // ------------------------------------------------------------------ screen: health bar and hints
  function toastAll(t) { for (const p of E.players()) if (p && !p.isBot) E.toast(p, t); }
  function hud() {
    if (!F.hud) {
      F.hud = document.createElement('div'); F.hud.id = 'boss-hud';
      F.hud.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:54px;width:min(520px,92vw);z-index:45;pointer-events:none;text-align:center;font:700 14px Inter,system-ui,sans-serif;color:#fff;text-shadow:0 1px 3px #000';
      F.hud.innerHTML = '<div class="bh-name"></div><div style="position:relative;height:14px;background:#450a0acc;border:2px solid #000;border-radius:8px;overflow:hidden"><i style="display:block;height:100%;background:linear-gradient(#f87171,#dc2626);transition:width .2s"></i><span class="bh-marks"></span></div><div class="bh-hint" style="font-size:16px;min-height:22px;margin-top:2px"></div>';
      document.body.appendChild(F.hud);
    }
    const m = F.brain.move, rule = F.brain.hurtRule(), st = F.brain.stage;
    let hint = '', col = '#fff';
    if (F.ending) { hint = F.ending === 'lose' ? 'You were defeated' : F.ending === 'win' ? F.def.name + ' is defeated!' : 'The battle is over'; col = F.ending === 'lose' ? '#f87171' : '#4ade80'; }
    else if (rule !== 'none') { hint = '⚔ Attack now! ' + (rule === 'any' ? '' : '(' + M.HURT[rule].replace('Only ', '') + ')'); col = '#4ade80'; }
    else if (m && M.MOVES[m.type].dodge) { hint = '⚠ ' + M.MOVES[m.type].label + ': ' + M.MOVES[m.type].dodge; col = F.brain.phase === 'warn' ? '#fde047' : '#fdba74'; }
    else if (m && m.type === 'guard') { hint = '🛡 It is guarding'; col = '#cbd5e1'; }
    const sig = [F.def.name, Math.round(F.hp), st && st.name, hint].join('|');
    if (sig === F.hudSig) return; F.hudSig = sig;
    F.hud.querySelector('.bh-name').textContent = F.def.name + (st && F.def.stages.length > 1 ? '  •  ' + st.name : '');
    F.hud.querySelector('i').style.width = (100 * F.hp / F.maxHp) + '%';
    const h = F.hud.querySelector('.bh-hint'); h.textContent = hint; h.style.color = col;
    F.hud.querySelector('.bh-marks').innerHTML = F.def.stages.slice(0, -1).map(s => (s.until.hpBelow ? '<b style="position:absolute;top:0;bottom:0;width:2px;background:#fff;left:' + s.until.hpBelow + '%"></b>' : '')).join('');
  }

  // ------------------------------------------------------------------ scenes and talk
  function playScene(id) {
    if (!id || !window.CutScenes) return false;
    try { return !!CutScenes.play(id, { force: true, player: E.players()[0] }); } catch (e) { console.warn('boss scene', e); return false; }
  }
  const busy = () => !!(window.Talk && Talk.active && Talk.active()) || !!(window.CutScenes && CutScenes.current);
  const runCode = (code) => { if (code && window.QLang) { try { for (const line of String(code).split('\n')) if (line.trim()) QLang.run(window.Talk ? Talk.translate(line) : line, { p: E.players()[0] }); } catch (e) { console.warn('boss code', e); } } };

  // ------------------------------------------------------------------ start, stages, end
  const stageHp = (i) => i > 0 ? F.maxHp * (F.def.stages[i - 1].until.hpBelow || 100) / 100 : F.maxHp;   // health on reaching stage i
  function floorHp() {   // a big hit cannot jump over a whole stage
    const s = F.brain.stage;
    return s && s.until.hpBelow > 0 && F.brain.stageIndex < F.def.stages.length - 1 ? F.maxHp * s.until.hpBelow / 100 : 0;
  }
  // opts: { x, z, player, tune: {speed, warn, damage, hp, tired}, invincible, noTalk, stage, onEnd }
  function start(ref, opts) {
    if (!E) return false;
    const def = typeof ref === 'string' ? get(ref) : ref ? M.normBoss(ref) : null;
    if (!def) return false;
    stop();
    opts = opts || {};
    const tune = Object.assign({ speed: 1, warn: 1, damage: 1, hp: 1, tired: 1 }, opts.tune);
    const p = opts.player || E.players()[0];
    let x = opts.x, z = opts.z;
    if (x === undefined || z === undefined) { x = p ? p.pos.x : 0; z = p ? p.pos.z - 8 : 0; }
    x = clampMap(x); z = clampMap(z);
    const maxHp = Math.max(1, Math.round(def.hp * tune.hp));
    F = { def, tune, opts, maxHp, hp: maxHp, brain: new M.Brain(def, tune), fx: [], warns: [], shots: [], hitAt: {}, stompAt: {}, st: {}, serial: 0, clock: 0, blockedAt: -9, flinch: 0, damaged: 0, hitsOnHeroes: 0, deaths: 0, wasDying: {}, ending: '', endT: 0, paused: false, animT: 0, log: [] };
    F.floorHp = floorHp;
    const a = F.a = { kind: 'boss:' + def.id, maxHp, speed: 0, speedMul: 1, waypoints: [{ x, z }], wpIndex: 0, pos: new THREE.Vector3(x, E.ground(x, z), z), hover: 0, size: def.scale, bob: 0, vel: new THREE.Vector3(), mesh: null, actor: null, model: null, act: null, actQueue: [], hitFlash: 0, boss: F };
    // every weapon and spell does "a.hp -= n": here is where it is decided whether that counts.  Never reads 0, so only the fight removes it.
    Object.defineProperty(a, 'hp', { enumerable: true, configurable: true, get: () => Math.max(1, Math.ceil(a.boss.hp)), set: (v) => { const now = a.hp; v = Number(v); if (isFinite(v) && v < now && F === a.boss) onHit(now - v); } });
    setModel(def.model, def.scale);
    if (p) faceTo(p.pos);
    E.animals().push(a);
    if (opts.stage > 0) { F.hp = stageHp(Math.min(opts.stage, def.stages.length - 1)); handle(F.brain.skipTo(opts.stage)); }
    hud();
    const intro = () => { if (def.introScene) playScene(def.introScene); };
    if (def.talk && !opts.noTalk && window.Talk && Talk.open) {   // the fight waits until the talk box is closed
      F.talking = true; const me = F, done = () => { if (F === me && F.talking) { F.talking = false; F.introNext = intro; } };
      Promise.resolve(Talk.open(p, { file: { id: 'boss_' + def.id, script: def.talk }, nme: def.name, onEnd: done })).then((ok) => { if (F !== me) { if (ok) Talk.close(); } else if (!ok) done(); });
    } else intro();
    sound(70, 200, 0.9);
    return true;
  }
  function stageStart(ev) {
    const s = ev.stage;
    F.log.push('stage ' + (ev.index + 1));
    let model = F.def.model, scale = F.def.scale;   // a change lasts until a later stage changes it again
    for (const x of F.def.stages.slice(0, ev.index + 1)) { model = x.model || model; scale = x.scale || scale; }
    if (model !== F.modelName || scale !== F.scale) { setModel(model, scale); boom(F.a.pos, 2.5); }
    if (ev.index > 0) { toastAll(F.def.name + ': ' + (s.say || s.name + '!')); sound(60, 400, 1); }
    else if (s.say) toastAll(F.def.name + ': ' + s.say);
    if (s.scene) playScene(s.scene);
  }
  function handle(events) {
    for (const ev of events) {
      if (!F || F.ending) return;
      if (ev.e === 'stage') { clearWarnings(); stageStart(ev); }
      else if (ev.e === 'move') { F.pendingMove = ev.move; F.skip = false; }
      else if (ev.e === 'phase') {
        if (F.skip) continue;
        const m = ev.move;
        if (ev.phase === 'done') { clearWarnings(); continue; }
        if (F.pendingMove === m) {
          F.pendingMove = null; F.animT = 0; F.log.push(m.type);
          if (!prepare(m)) { F.brain.move = null; F.skip = true; continue; }
        }
        F.animT = 0;
        if (ev.phase === 'act') begin(m);
        if (ev.phase === 'recover') clearWarnings();
      } else if (ev.e === 'end') finish(ev.result);
    }
  }
  function finish(result) {
    if (!F || F.ending) return;
    F.ending = result; F.endT = 0; F.animT = 0; clearWarnings(); F.brain.done = true; F.brain.move = null;
    for (const s of F.shots.splice(0)) { E.scene().remove(s.mesh); if (s.mark) killMesh(s.mark); }
    if (result === 'win') { sound(400, 60, 1.4); if (!F.opts.test) for (const p of heroes()) if (window.CharMenu15 && CharMenu15.S) CharMenu15.S(p).exp += F.def.exp; }
    else if (result === 'condition') sound(300, 600, 0.8, 'triangle');
    else sound(200, 50, 1.2);
    F.hud && (F.hudSig = '');
    hud();
  }
  function afterEnd() {
    const f = F, result = f.ending, def = f.def;
    stop();
    if (!f.opts.test) {
      playScene(result === 'lose' ? def.loseScene : def.winScene);
      runCode(result === 'lose' ? def.loseCode : def.winCode);
      if (result !== 'lose') { won.add(def.id); window.GlobalQuests?.event?.(E.players()[0], 'defeat', def.id); }
    }
    f.opts.onEnd && f.opts.onEnd({ result, time: f.brain.time, damaged: f.damaged, hits: f.hitsOnHeroes, deaths: f.deaths });
  }
  const won = new Set();
  function stop() {
    if (!F) return;
    if (F.talking) { F.talking = false; window.Talk?.close?.(); }
    for (const f of F.fx.slice()) killMesh(f.mesh);
    for (const s of F.shots) E.scene().remove(s.mesh);
    const list = E.animals(), i = list.indexOf(F.a); if (i >= 0) list.splice(i, 1);
    E.scene().remove(F.a.mesh); F.hud?.remove(); F = null;
  }

  // ------------------------------------------------------------------ every frame
  function tick(dt, fighting) {
    if (!E || !F) return;
    const a = F.a;
    if (!E.animals().includes(a)) { if (F.levelName === E.levelName()) stop(); else if (F.hud) F.hud.style.display = 'none'; return; }   // level reloaded, or this is another level
    F.levelName = E.levelName();
    if (!fighting) { stop(); return; }
    if (F.hud) F.hud.style.display = '';
    F.dt = dt;
    F.paused = F.talking || busy();
    if (F.paused) { if (F.hud) F.hud.style.display = 'none'; return; }
    if (F.introNext) { const f = F.introNext; F.introNext = null; f(); return; }
    F.clock += dt; F.animT += dt; a.pos.y = E.ground(a.pos.x, a.pos.z);
    // deaths
    for (const p of E.players()) { if (!p || p.isBot) continue; const d = !!p.dying || p.hp <= 0; if (d && !F.wasDying[p.id]) F.deaths++; F.wasDying[p.id] = d; }
    if (!F.ending && F.def.lives > 0 && F.deaths >= F.def.lives) finish('lose');
    if (!F.ending && F.hp <= 0) finish('win');
    if (F.ending) {
      F.endT += dt;
      if (F.ending === 'win') animate('sink', F.endT); else animate('nod', F.endT);
      a.mesh.position.copy(a.pos); hud();
      if (F.endT > 2.4) afterEnd();
      return;
    }
    handle(F.brain.tick(dt, 100 * F.hp / F.maxHp));
    if (!F || F.ending) return;
    const m = F.brain.move, phase = F.brain.phase;
    if (m && phase === 'act') during(m, dt);
    if (m && phase === 'warn' && m.type === 'charge') {   // follow the target, then lock the lane so it can be side-stepped
      const t = F.st.target;
      if (t && F.brain.t < F.brain.len * 0.6) faceTo(t.pos);
      if (F.st.lane) { killMesh(F.st.lane); F.warns.splice(F.warns.indexOf(F.st.lane), 1); }
      F.st.lane = warn(lane(a.pos, heading(), m.distance, Math.max(m.width, F.radius * 2), F.brain.t < F.brain.len * 0.6 ? 0xfbbf24 : 0xef4444));
    }
    updateShots(dt);
    stomps();
    // pose
    let anim = 'idle';
    if (m) anim = phase === 'warn' ? (m.warnAnim === 'none' ? 'idle' : m.warnAnim) : phase === 'act' ? ACT_ANIM[m.type] || 'idle' : 'idle';
    animate(anim, F.animT);
    if (F.flinch > 0) { F.flinch -= dt; F.pivot.position.x += Math.sin(F.clock * 60) * 0.1; }
    for (const f of F.fx.slice()) { f.t += dt; if (f.t >= f.life) killMesh(f.mesh); else if (f.mesh.userData.warn) { const o = 0.75 + 0.25 * Math.sin(F.clock * 12); f.mesh.children.forEach((c) => { if (c.material) { c.userData.o = c.userData.o || c.material.opacity; c.material.opacity = c.userData.o * o; } }); } }
    a.mesh.position.copy(a.pos);
    hud();
  }

  // ------------------------------------------------------------------ switches and query code
  function onSwitch(sw, p) {
    const pr = (sw.meta && sw.meta.props) || {}; if (!pr.startBoss || F || sw._bossDone) return;
    if (start(pr.startBoss, { player: p, x: sw.x + (Number(pr.bossDx) || 0), z: sw.z + (pr.bossDz === undefined ? 6 : Number(pr.bossDz)) })) sw._bossDone = true;
  }
  function switchRows(b) {
    const own = () => { b.meta = b.meta || {}; b.meta.props = b.meta.props || {}; return b.meta.props; }, P = () => (b.meta && b.meta.props) || {};
    const rows = [{ t: 'header', label: 'Boss battle' }, { t: 'choice', label: 'Starts boss', options: () => [{ v: '', l: 'None' }].concat(data.bosses.map(x => ({ v: x.id, l: x.name }))), get: () => P().startBoss || '', set: (v) => { own().startBoss = v; b._bossDone = false; } }];
    if (P().startBoss) for (const [label, k, d] of [['Boss: X offset', 'bossDx', 0], ['Boss: Z offset', 'bossDz', 6]]) rows.push({ t: 'num', label, get: () => (P()[k] === undefined ? d : Number(P()[k])), set: (v) => { own()[k] = v; }, step: 1, min: -20, max: 20, dec: 0 });
    return rows;
  }
  if (window.QLang) QLang.registerNamespace('boss', {
    category: 'boss', doc: 'Boss battles (Boss Editor): "boss start <id> [x z]", "boss stop", "boss won <id>" and "boss active".',
    usage: ['boss start <id> [x z]', 'boss stop', 'boss won <id>', 'boss active'], examples: ['boss start stone_warden', 'boss won stone_warden'], queryWords: ['won', 'active'],
    query(a) { const w = String(a[0] || '').toLowerCase(); return w === 'won' ? (won.has(M.slug(a[1])) ? 1 : 0) : w === 'active' ? (F ? 1 : 0) : 0; },
    command(a, op, v, ctx) {
      const w = String(a[0] || '').toLowerCase();
      if (w === 'stop') { stop(); return 1; }
      if (w === 'start') { const o = { player: ctx && ctx.p }; if (a[2] !== undefined && a[3] !== undefined) { o.x = Number(a[2]); o.z = Number(a[3]); } return start(M.slug(a[1]), o) ? 1 : 0; }
      return 0;
    }
  });

  window.BossGame = {
    init(env) { E = env; }, load, save, data: () => data, setData: (d) => { data = M.normData(d); }, get, body,
    start, stop, tick, onSwitch, switchRows, state: () => F, active: () => !!F,
    cleared() { if (F && E.animals().includes(F.a)) stop(); },   // the level's creatures are being wiped
    tune(k, v) {   // live, from the editor's test panel
      if (!F) return; F.tune[k] = F.brain.tune[k] = v;
      if (k === 'hp') { const left = F.hp / F.maxHp; F.maxHp = F.a.maxHp = Math.max(1, Math.round(F.def.hp * v)); F.hp = F.maxHp * left; }
    },
    skipTo(i) { if (F && !F.ending) { F.hp = stageHp(Math.max(0, Math.min(i, F.def.stages.length - 1))); clearWarnings(); F.pendingMove = null; handle(F.brain.skipTo(i)); } }
  };
  load();
})();
