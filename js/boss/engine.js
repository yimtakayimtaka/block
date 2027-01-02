/* Boss fights in the game. The boss is an entry in the animals list (a.boss), so weapons, spells and turrets already hit it;
 * its hp setter decides whether a hit counts. The order of moves, stages and damage rules are in js/boss/model.js.
 * window.BossGame.start('stone_warden')  /  query code: boss start <id> [x z] */
(function () {
  'use strict';
  const M = window.BossModel, OV = 'bf_bosses_v1';
  let data = M.normData(window.BOSS_DATA_FALLBACK), E = null, F = null, G = null, loading = null;
  // G is the whole fight: the main boss and its parts, one member each.  F is the member being worked on (the main one between frames).
  const as = (f, fn) => { const prev = F; F = f; try { return fn(); } finally { F = prev; } };
  const main = () => G && G.members[0];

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
    if (F.def.stationary) return false;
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
  // kind decides which dodges get past it: body, high, low, blast, wall
  function hurt(p, amount, from, key, again, kind) {
    const k = key + ':' + p.id, now = F.clock;
    if (F.hitAt[k] !== undefined && now - F.hitAt[k] < (again || 99)) return false;
    F.hitAt[k] = now;
    if (window.Moves && Moves.evades(p, kind || 'blast')) { E.hitText && E.hitText({ x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z }, 'dodged', '#67e8f9'); return false; }
    main().hitsOnHeroes++;
    const n = Math.round(amount * power());
    if (n <= 0) return false;
    if (F.opts.invincible) { E.hitText && E.hitText({ x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z }, 'hit ' + n, '#fb923c'); return true; }
    const dir = new THREE.Vector3(p.pos.x - from.x, 0, p.pos.z - from.z); if (dir.lengthSq() < 0.01) dir.set(1, 0, 0); dir.normalize();
    E.damagePlayer(p, n, dir, 6, F.def.name, -1);
    E.hitText && E.hitText({ x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z }, '-' + n, '#f87171');
    return true;
  }
  const hurtCircle = (c, r, amount, key) => { for (const p of heroes()) if (flat(p.pos, c) <= r && Math.abs(p.pos.y - c.y) < 3) hurt(p, amount, c, key, 0, 'blast'); };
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
        for (const p of heroes()) if (flat(p.pos, q) < 0.75 && height(p) < 0.7 && Math.abs(p.pos.y - (q.y - 0.1)) < 2) { if (hurt(p, s.damage, s.from, s.key, 0, 'high')) gone = true; }
        if (s.t * s.speed > 28 || E.ground(q.x, q.z) > q.y + 0.6) gone = true;
      }
      if (gone) { E.scene().remove(s.mesh); F.shots.splice(i, 1); }
    }
  }

  // ------------------------------------------------------------------ speech bubble (stays up by itself, nothing to press)
  function say(line) {
    if (!line) return;
    dropBubble(F);
    try {
      const words = String(line).split(/\s+/), rows = [''];
      for (const w of words) { const t = rows[rows.length - 1]; if (t && (t + ' ' + w).length > 26) rows.push(w); else rows[rows.length - 1] = t ? t + ' ' + w : w; }
      const cv = document.createElement('canvas'), W = 512, lh = 44, H = rows.length * lh + 56; cv.width = W; cv.height = H;
      const g = cv.getContext('2d'), r = 26, b = H - 22;
      g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 6;
      g.beginPath(); g.moveTo(r + 4, 4); g.arcTo(W - 4, 4, W - 4, b, r); g.arcTo(W - 4, b, 4, b, r); g.lineTo(W / 2 + 22, b); g.lineTo(W / 2, H - 3); g.lineTo(W / 2 - 22, b); g.arcTo(4, b, 4, 4, r); g.arcTo(4, 4, W - 4, 4, r); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#111'; g.font = '700 32px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      rows.forEach((t, i) => g.fillText(t, W / 2, 24 + lh * i + lh / 2 - 4));
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
      spr.renderOrder = 1001; spr.scale.set(3.4, 3.4 * H / W, 1); E.scene().add(spr);
      F.bubble = { spr, text: String(line), t: 0, life: Math.min(8, 2.2 + String(line).length * 0.06), h: 3.4 * H / W };
      moveBubble(F, 0);
    } catch (e) { console.warn('bubble', e); }
  }
  function dropBubble(f) { if (!f.bubble) return; E.scene().remove(f.bubble.spr); f.bubble.spr.material.map?.dispose?.(); f.bubble.spr.material.dispose?.(); f.bubble = null; }
  function moveBubble(f, dt) {
    const b = f.bubble; if (!b) return;
    b.t += dt; if (b.t >= b.life) return dropBubble(f);
    b.spr.position.set(f.a.pos.x, f.a.pos.y + f.height + 0.3 + b.h / 2, f.a.pos.z);
  }

  // ------------------------------------------------------------------ hiding, fainting, orders between parts
  function hide() {
    if (F.hidden || F.ending) return;
    F.hidden = true; F.hideT = 0; clearWarnings(); F.brain.move = null; F.pendingMove = null; F.faintT = 0; dropBubble(F);
    const list = E.animals(), i = list.indexOf(F.a); if (i >= 0) list.splice(i, 1);   // nothing can hit what is not there
  }
  function show() {
    if (!F.hidden || F.ending) return;
    F.hidden = false; F.a.mesh.visible = true; E.animals().push(F.a); boom(F.a.pos, 0.8);
  }
  function faint(secs) {
    if (F.ending || !(secs > 0)) return;
    show(); F.faintT = Math.max(F.faintT, secs); F.animT = 0; clearWarnings(); F.brain.move = null; F.pendingMove = null;
    text('💫 Fainted!', '#fde047', 0.6); sound(500, 120, 0.6, 'triangle');
  }
  function order(f, what, pattern, secs) {
    as(f, () => {
      if (F.ending) return;
      if (what === 'hide') hide();
      else if (what === 'show') show();
      else if (what === 'faint') faint(secs || 3);
      else if (!(F.faintT > 0)) { show(); clearWarnings(); F.pendingMove = null; F.brain.interrupt(pattern); }
    });
  }
  const others = (id) => G.members.filter((o) => o !== F && !o.ending && (!id || o.def.id === id));
  // something happened to this member: does it react?  Reactions run at the start of its next frame.
  function react(on) {
    F.def.reactions.forEach((r, i) => {
      if (r.on !== on || F.clock < (F.reactReady[i] || 0)) return;
      const t = (F.reactTimes[i] || []).filter((x) => F.clock - x <= r.within); t.push(F.clock); F.reactTimes[i] = t;
      if (t.length < r.count) return;
      F.reactTimes[i] = []; F.reactReady[i] = F.clock + r.cooldown + r.faint; F.todo.push(r);
    });
  }
  function reactNow(r) {
    if (r.say) say(r.say);
    if (r.faint > 0) faint(r.faint);
    else if (r.run) { clearWarnings(); F.pendingMove = null; F.brain.interrupt(r.run); }
    if (r.parts) for (const o of others('')) order(o, ['hide', 'show', 'faint'].includes(r.parts) ? r.parts : 'run', r.parts, r.faint || 3);
  }

  // a ring wall with a gap: a tall open cylinder, the gap being the part left out
  function wall(origin, r, open, h, color, opacity) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, h, 64, 1, true, open.size / 2, Math.PI * 2 - open.size), mat(color, opacity));
    m.position.set(origin.x, floor(origin.x, origin.z) + h / 2, origin.z); m.scale.set(r, 1, r); m.rotation.y = open.at;
    return addMesh(m);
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
    else if (st.target && !['fall', 'tired', 'home', 'signal'].includes(m.type)) faceTo(st.target.pos);
    if (m.type === 'blowback') warn(disc(a.pos.x, a.pos.z, m.radius, 0x67e8f9));
    if (m.type === 'rings') {
      const base = m.from === 'world' ? 0 : m.from === 'boss' || !st.target ? a.mesh.rotation.y : Math.atan2(st.target.pos.x - a.pos.x, st.target.pos.z - a.pos.z);
      st.open = M.ringOpenings(m, base); st.origin = a.pos.clone();
      st.open.forEach((o, i) => warn(wall(st.origin, F.radius + 0.7 + i * 0.7, o, 0.25, i ? 0xc084fc : 0xf472b6, 0.85)));   // where the gaps will be, first ring inside
    }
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
    say(m.say);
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
    if (m.type === 'rings') { st.spawned = 0; st.rings = []; st.speed = m.speed * F.brain.speed(); }
    if (m.type === 'blowback') {
      const home = F.home;
      for (const p of heroes()) {
        const d = flat(p.pos, a.pos); if (d > m.radius) continue;
        const nx = d > 0.1 ? (p.pos.x - a.pos.x) / d : heading().x, nz = d > 0.1 ? (p.pos.z - a.pos.z) / d : heading().z;
        let x = p.pos.x + nx * m.distance, z = p.pos.z + nz * m.distance;
        if (m.mode === 'toward') { const go = Math.min(m.distance, Math.max(0, d - F.radius - 0.8)); x = p.pos.x - nx * go; z = p.pos.z - nz * go; }
        else if (m.mode === 'spot') { x = home.x + m.x; z = home.z + m.z; }
        window.Moves?.push(p, clampMap(x), clampMap(z), m.speed);
      }
      st.gusts = [0, 1, 2].map((i) => warn(wall(a.pos, F.radius + i * 0.5, { at: i * 2.1, size: 2.4 }, 0.5 + i * 0.3, 0xa5f3fc, 0.5)));
      sound(150, 900, 0.7, 'triangle');
    }
    if (m.type === 'seal') {
      const list = window.MoveModel ? MoveModel.parseList(m.abilities, MoveModel.SEALABLE) : [];
      for (const k of list) G.seals[k] = G.clock + m.lasts;
      if (list.length) { toastAll('🔒 ' + F.def.name + ' blocked: ' + list.join(', ')); sound(800, 100, 0.5, 'square'); }
    }
    if (m.type === 'signal') for (const o of others(m.part)) order(o, m.order, M.slug(m.pattern), 3);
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
      for (const p of heroes()) if (flat(p.pos, a.pos) < Math.max(m.width / 2, F.radius) + 0.3 && Math.abs(p.pos.y - a.pos.y) < F.height) hurt(p, m.damage, a.pos, st.key, 0, 'body');
    } else if (m.type === 'spin') {
      for (const p of heroes()) if (!p.crouching && flat(p.pos, a.pos) <= m.radius + 0.3 && p.pos.y - a.pos.y < Math.max(1.4, F.height)) hurt(p, m.damage, a.pos, st.key, 0.8, 'high');
      if (!st.disc) st.disc = warn(disc(a.pos.x, a.pos.z, m.radius, 0xf97316));
      st.disc.rotation.y += dt * 9;
    } else if (m.type === 'ripple') {
      const before = st.r; st.r = Math.min(m.radius, st.r + st.speed * dt);
      st.ring.scale.set(st.r, st.r, 1);
      for (const p of heroes()) { const d = flat(p.pos, st.origin); if (d >= before - 0.45 && d <= st.r + 0.45 && height(p) < 0.55) hurt(p, m.damage, st.origin, st.key, 0, 'low'); }
    } else if (m.type === 'rings') {
      while (st.spawned < m.count && br.t >= st.spawned * m.gap / br.speed()) {
        const o = st.open[st.spawned], i = st.spawned++, r = F.radius + 0.3;
        st.rings.push({ i, r, at: o.at, size: o.size, side: {}, mesh: warn(wall(st.origin, r, o, 2.4, i % 2 ? 0xc084fc : 0xf472b6, 0.6)) });
        sound(300, 120, 0.3);
      }
      for (let n = st.rings.length - 1; n >= 0; n--) {
        const g = st.rings[n];
        g.r += st.speed * dt; g.at += m.spin * Math.PI / 180 * dt;
        g.mesh.scale.set(g.r, 1, g.r); g.mesh.rotation.y = g.at;
        for (const p of heroes()) {   // hit on touching or crossing the wall anywhere but the gap, however high the jump
          const d = flat(p.pos, st.origin), side = d - g.r, was = g.side[p.id]; g.side[p.id] = side;
          if ((Math.abs(side) < 0.3 || (was !== undefined && was * side < 0)) && !M.inOpening(Math.atan2(p.pos.x - st.origin.x, p.pos.z - st.origin.z), g.at, g.size, 0.3 / Math.max(0.8, d))) hurt(p, m.damage, st.origin, st.key + '_' + g.i, 0, 'wall');
        }
        if (g.r >= m.radius) { killMesh(g.mesh); F.warns.splice(F.warns.indexOf(g.mesh), 1); st.rings.splice(n, 1); }
      }
    } else if (m.type === 'blowback') {
      for (const g of st.gusts) { g.rotation.y += dt * 14; const s = g.scale.x + dt * m.radius * 1.4; g.scale.set(s, 1, s); }
    } else if (m.type === 'home') {
      const d = flat(F.home, a.pos), go = Math.min(d, m.speed * br.speed() * dt);
      if (d < 0.15 || !stepTo(a.pos.x + (F.home.x - a.pos.x) / d * go, a.pos.z + (F.home.z - a.pos.z) / d * go)) br.finishPhase();
    } else if (m.type === 'chase') {
      const p = nearest(a.pos);
      if (p) {
        faceTo(p.pos);
        const d = flat(p.pos, a.pos), reach = F.radius + 0.45, go = Math.min(Math.max(0, d - reach * 0.6), m.speed * br.speed() * dt);
        if (go > 0 && !stepTo(a.pos.x + (p.pos.x - a.pos.x) / d * go, a.pos.z + (p.pos.z - a.pos.z) / d * go)) stepTo(a.pos.x + (p.pos.z - a.pos.z) / d * go, a.pos.z - (p.pos.x - a.pos.x) / d * go);
        for (const q of heroes()) if (flat(q.pos, a.pos) < reach && Math.abs(q.pos.y - a.pos.y) < F.height) hurt(q, m.damage, a.pos, st.key, 1.2, 'body');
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
  const ACT_ANIM = { charge: 'run', chase: 'run', spin: 'spin', tired: 'tired', fall: 'stuck', guard: 'idle', wait: 'nod', throw: 'lunge', lob: 'lunge', zone: 'flash', burn: 'flash', smash: 'lunge', grab: 'lunge', blast: 'flash', ripple: 'hop', rings: 'flash', blowback: 'spin', home: 'run', seal: 'flash', signal: 'nod' };

  // ------------------------------------------------------------------ being hit
  function onHit(amount, how) {
    const a = F.a, rule = F.faintT > 0 ? 'any' : F.brain.hurtRule(), element = a.hitElement, pounded = a.hitStomp;
    a.hitElement = '';
    if (F.hidden) return false;
    if (element && !F.paused && !F.ending) react(element);   // e.g. fire makes it faint, whether or not the hit itself counts
    const who = how && how.stomp ? how.stomp : a.lastHitBy || nearest(a.pos); a.lastHitBy = null;
    let ctx = { stomp: !!(how && how.stomp) || !!pounded, dot: 0, above: false };
    if (who) { const h = heading(), d = flat(who.pos, a.pos) || 1; ctx.dot = ((who.pos.x - a.pos.x) * h.x + (who.pos.z - a.pos.z) * h.z) / d; ctx.above = who.pos.y > a.pos.y + F.height * 0.6; }
    if (F.paused || F.ending || !M.canHurt(rule, ctx)) {
      if (F.clock - F.blockedAt > 0.5) { F.blockedAt = F.clock; text(rule === 'none' ? 'Blocked!' : M.HURT[rule], '#94a3b8'); sound(900, 700, 0.06, 'square'); }
      return false;
    }
    let n = Math.max(1, Math.round(amount));
    const before = F.hp;
    F.hp = Math.max(F.floorHp(), F.hp - n);
    if (F.hp === before) { text('Blocked!', '#94a3b8'); return false; }
    main().damaged += before - F.hp; a.hitFlash = 0.2; F.flinch = 0.18;
    react('hit'); if (pounded) react('pound');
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
      } else if (d < F.radius + 0.3 && p.pos.y < a.pos.y + F.height * 0.5 && p.pos.y > a.pos.y - 1 && F.brain.move?.type !== 'charge' && !(window.Moves && Moves.evades(p, 'body'))) {
        // the boss is solid
        const nx = d > 0.05 ? (p.pos.x - a.pos.x) / d : 1, nz = d > 0.05 ? (p.pos.z - a.pos.z) / d : 0, out = F.radius + 0.3;
        p.pos.x = a.pos.x + nx * out; p.pos.z = a.pos.z + nz * out;
        if (F.def.contact > 0) hurt(p, F.def.contact, a.pos, 'touch', 1, 'body');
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
    F.hud.style.top = (54 + G.members.indexOf(F) * 58) + 'px';
    const m = F.brain.move, rule = F.faintT > 0 ? 'any' : F.brain.hurtRule(), st = F.brain.stage;
    let hint = '', col = '#fff';
    if (F.ending) { hint = F.ending === 'lose' ? 'You were defeated' : F.ending === 'win' ? F.def.name + ' is defeated!' : 'The battle is over'; col = F.ending === 'lose' ? '#f87171' : '#4ade80'; }
    else if (F.hidden) { hint = 'Hiding'; col = '#94a3b8'; }
    else if (F.faintT > 0) { hint = '💫 Fainted: attack now!'; col = '#4ade80'; }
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
  // one member of the fight (the boss itself, or one of its parts)
  function spawn(def, x, z, tune, opts, p) {
    const maxHp = Math.max(1, Math.round(def.hp * tune.hp));
    F = { def, tune, opts, maxHp, hp: maxHp, brain: new M.Brain(def, tune), fx: [], warns: [], shots: [], hitAt: {}, stompAt: {}, st: {}, serial: 0, clock: 0, blockedAt: -9, flinch: 0, damaged: 0, hitsOnHeroes: 0, deaths: 0, wasDying: {}, ending: '', endT: 0, paused: false, animT: 0, log: [], faintT: 0, hidden: false, reactReady: [], reactTimes: [], todo: [], home: { x, z } };
    F.floorHp = floorHp;
    const a = F.a = { kind: 'boss:' + def.id, maxHp, speed: 0, speedMul: 1, waypoints: [{ x, z }], wpIndex: 0, pos: new THREE.Vector3(x, E.ground(x, z), z), hover: 0, size: def.scale, bob: 0, vel: new THREE.Vector3(), mesh: null, actor: null, model: null, act: null, actQueue: [], hitFlash: 0, boss: F };
    // every weapon and spell does "a.hp -= n": here is where it is decided whether that counts.  Never reads 0, so only the fight removes it.
    Object.defineProperty(a, 'hp', { enumerable: true, configurable: true, get: () => Math.max(1, Math.ceil(a.boss.hp)), set: (v) => { const now = a.hp; v = Number(v); if (isFinite(v) && v < now && G && G.members.includes(a.boss)) as(a.boss, () => onHit(now - v)); } });
    setModel(def.model, def.scale);
    if (p) faceTo(p.pos);
    E.animals().push(a);
    G.members.push(F);
    return F;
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
    G = { members: [], seals: {}, clock: 0 };
    const top = spawn(def, x, z, tune, opts, p);
    for (const part of def.parts) { const d = get(part.id); if (d && d.id !== def.id) spawn(d, clampMap(x + part.x), clampMap(z + part.z), tune, opts, p).isPart = true; }
    F = top;
    if (opts.stage > 0) { F.hp = stageHp(Math.min(opts.stage, def.stages.length - 1)); handle(F.brain.skipTo(opts.stage)); }
    for (const f of G.members) as(f, hud);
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
    if (ev.index > 0) { say(s.say || s.name + '!'); sound(60, 400, 1); }
    else say(s.say);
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
      } else if (ev.e === 'end' && !F.isPart) finish(ev.result);
    }
  }
  function finish(result) {
    if (!F || F.ending) return;
    F.ending = result; F.endT = 0; F.animT = 0;
    for (const f of G.members) as(f, () => { F.ending = result; F.endT = 0; F.animT = 0; F.faintT = 0; clearWarnings(); F.brain.done = true; F.brain.move = null; dropBubble(F); for (const s of F.shots.splice(0)) { E.scene().remove(s.mesh); if (s.mark) killMesh(s.mark); } });
    G.seals = {};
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
  function remove(f) {
    as(f, () => {
      for (const x of F.fx.slice()) killMesh(x.mesh);
      for (const x of F.shots) E.scene().remove(x.mesh);
      dropBubble(F);
      const list = E.animals(), i = list.indexOf(F.a); if (i >= 0) list.splice(i, 1);
      E.scene().remove(F.a.mesh); F.hud?.remove(); F.hud = null;
    });
  }
  function stop() {
    if (!G) return;
    const top = main();
    if (top.talking) { top.talking = false; window.Talk?.close?.(); }
    for (const f of G.members) remove(f);
    G = null; F = null;
  }

  // ------------------------------------------------------------------ every frame
  function tick(dt, fighting) {
    if (!E || !G) return;
    F = main();
    if (!E.animals().includes(F.a) && !F.hidden) { if (F.levelName === E.levelName()) stop(); else for (const f of G.members) if (f.hud) f.hud.style.display = 'none'; return; }   // level reloaded, or this is another level
    F.levelName = E.levelName();
    if (!fighting) { stop(); return; }
    F.paused = F.talking || busy();
    for (const f of G.members) if (f.hud) f.hud.style.display = F.paused ? 'none' : '';
    if (F.paused) return;
    if (F.introNext) { const f = F.introNext; F.introNext = null; f(); return; }
    G.clock += dt;
    // deaths
    for (const p of E.players()) { if (!p || p.isBot) continue; const d = !!p.dying || p.hp <= 0; if (d && !F.wasDying[p.id]) F.deaths++; F.wasDying[p.id] = d; }
    if (!F.ending && F.def.lives > 0 && F.deaths >= F.def.lives) finish('lose');
    if (!F.ending && F.hp <= 0) finish('win');
    if (F.ending) {
      const top = F;
      for (const f of G.members) as(f, () => { F.endT += dt; if (top.ending === 'win') animate('sink', F.endT); else animate('nod', F.endT); F.a.mesh.position.copy(F.a.pos); hud(); });
      if (top.endT > 2.4) afterEnd();
      return;
    }
    for (const f of G.members.slice()) {
      if (!G || main().ending) break;
      F = f;
      step(dt);
    }
    if (G) F = main();
  }
  // one member's frame
  function step(dt) {
    const a = F.a;
    F.clock += dt; F.animT += dt; a.pos.y = E.ground(a.pos.x, a.pos.z);
    moveBubble(F, dt);
    if (F.isPart && F.hp <= 0) {   // a part that has been beaten sinks away; the fight goes on
      if (F.ending !== 'dead') { F.ending = 'dead'; F.endT = 0; clearWarnings(); F.brain.done = true; F.brain.move = null; sound(300, 60, 0.8); }
      F.endT += dt; if (F.endT < 1.4) { animate('sink', F.endT); a.mesh.position.copy(a.pos); hud(); } else { const gone = F; remove(gone); G.members.splice(G.members.indexOf(gone), 1); }
      return;
    }
    if (F.hidden) {
      F.hideT += dt;
      if (F.hideT < 0.4) animate('sink', F.hideT * 2); else a.mesh.visible = false;
      a.mesh.position.copy(a.pos); hud(); return;
    }
    for (const r of F.todo.splice(0)) reactNow(r);
    if (F.faintT > 0) { F.faintT -= dt; animate('tired', F.animT); }
    else {
      handle(F.brain.tick(dt, 100 * F.hp / F.maxHp));
      if (!G || F.ending || main().ending) return;
      const m = F.brain.move, phase = F.brain.phase;
      if (m && phase === 'act') during(m, dt);
      if (m && phase === 'warn' && m.type === 'charge') {   // follow the target, then lock the lane so it can be side-stepped
        const t = F.st.target;
        if (t && F.brain.t < F.brain.len * 0.6) faceTo(t.pos);
        if (F.st.lane) { killMesh(F.st.lane); F.warns.splice(F.warns.indexOf(F.st.lane), 1); }
        F.st.lane = warn(lane(a.pos, heading(), m.distance, Math.max(m.width, F.radius * 2), F.brain.t < F.brain.len * 0.6 ? 0xfbbf24 : 0xef4444));
      }
      if (F.hidden) return;
      // pose
      let anim = 'idle';
      if (m) anim = phase === 'warn' ? (m.warnAnim === 'none' ? 'idle' : m.warnAnim) : phase === 'act' ? ACT_ANIM[m.type] || 'idle' : 'idle';
      animate(anim, F.animT);
    }
    updateShots(dt);
    stomps();
    if (F.flinch > 0) { F.flinch -= dt; F.pivot.position.x += Math.sin(F.clock * 60) * 0.1; }
    for (const f of F.fx.slice()) { f.t += dt; if (f.t >= f.life) killMesh(f.mesh); else if (f.mesh.userData.warn) { const o = 0.75 + 0.25 * Math.sin(F.clock * 12); f.mesh.children.forEach((c) => { if (c.material) { c.userData.o = c.userData.o || c.material.opacity; c.material.opacity = c.userData.o * o; } }); } }
    a.mesh.position.copy(a.pos);
    hud();
  }
  const sealed = (k) => {
    const top = main(); if (!top || top.ending) return false;
    if ((G.seals[k] || 0) > G.clock) return true;
    return G.members.some((f) => !f.hidden && !f.ending && f.def.blocks && window.MoveModel && MoveModel.parseList(f.def.blocks, MoveModel.SEALABLE).includes(k));
  };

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
    start, stop, tick, onSwitch, switchRows, state: () => main(), members: () => (G ? G.members : []), active: () => !!G, sealed,
    cleared() { const f = main(); if (f && (E.animals().includes(f.a) || f.hidden)) stop(); },   // the level's creatures are being wiped
    tune(k, v) {   // live, from the editor's test panel
      if (!G) return;
      for (const f of G.members) { f.tune[k] = f.brain.tune[k] = v; if (k === 'hp') { const left = f.hp / f.maxHp; f.maxHp = f.a.maxHp = Math.max(1, Math.round(f.def.hp * v)); f.hp = f.maxHp * left; } }
    },
    skipTo(i) { if (F && !F.ending) { F.hp = stageHp(Math.max(0, Math.min(i, F.def.stages.length - 1))); clearWarnings(); F.pendingMove = null; handle(F.brain.skipTo(i)); } }
  };
  load();
})();
