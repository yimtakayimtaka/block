/* Powers - update 40 runtime: fire / water tools, charged throws with a landing preview, bouncing balls, turrets, smooth push and pull.
 * Possession, clone and code regions plug in from possess.js, clone.js and coderegions.js. The game reaches all of it through
 * Powers.init(env); env is built in gameplay.js. */
(function () {
  'use strict';
  let E = null, els = null, elsCtx = null;
  const elements = new Map();          // level name -> Elements world
  const changed = new Map();           // level name -> Map(cell -> original block data), put back when editing resumes
  const thrown = [], balls = [], slides = [], flames = new Map(), dots = [], turretState = new WeakMap();
  const charges = new Map();           // player id -> charge / aim state
  let wasEdit = false;

  const toast = (p, m) => E && E.toast(p, m);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // ------------------------------------------------------------------ elements per level
  function tileMeta(type) { const t = window.TilesetEngine && TilesetEngine.lookup && TilesetEngine.lookup(type); return (t && t.data && t.data.metadata) || null; }
  function remember(name, b) {
    let m = changed.get(name); if (!m) changed.set(name, m = new Map());
    const k = b.x + ',' + b.y + ',' + b.z;
    if (!m.has(k)) m.set(k, { x: b.x, y: b.y, z: b.z, type: b.type, facing: b.facingDir, meta: b.meta ? JSON.parse(JSON.stringify(b.meta)) : null, rot: b.rotationDeg, scale: b.tileScale });
  }
  function world() {
    const name = E.ctxName();
    if (name === elsCtx && els) return els;
    els = elements.get(name); elsCtx = name;
    if (!els) {
      els = Elements.create({
        get: (x, y, z) => E.getBlock(x, y, z),
        remove: (b) => { E.removeBlock(b.x, b.y, b.z); E.burst('smoke', b); },
        place: (x, y, z, type) => E.setBlock(x, y, z, type),
        info: tileMeta,
        liquid: (x, y, z) => E.isLiquidAt(x, y, z),
        onChange: (b) => remember(name, b),
        onStart: (b) => flameAdd(b),
        onStop: (b) => flameRemove(b)
      });
      elements.set(name, els);
    }
    return els;
  }
  function flameAdd(b) {
    const g = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 6), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xfacc15 : 0xf97316, transparent: true, opacity: 0.85, depthWrite: false }));
      m.position.set((i - 2) * 0.2, 0.55, ((i * 7) % 5 - 2) * 0.18); g.add(m);
    }
    g.position.set(b.x, b.y, b.z); E.scene().add(g);
    flames.set(b, { g, scene: E.scene(), smoke: 0 });
  }
  function flameRemove(b) { const f = flames.get(b); if (f) { f.scene.remove(f.g); flames.delete(b); } }
  function animateFlames(dt) {
    const t = performance.now() / 1000;
    for (const [b, f] of flames) {
      if (f.scene !== E.scene()) continue;
      f.g.children.forEach((c, i) => { const k = 0.75 + 0.45 * Math.abs(Math.sin(t * (7 + i) + i * 2)); c.scale.set(1, k, 1); c.position.y = 0.4 + k * 0.25; });
      f.smoke -= dt;
      if (f.smoke <= 0) { f.smoke = 0.35; E.burst('smoke', { x: b.x, y: b.y + 0.9, z: b.z }); }
    }
  }
  const isDamp = (e) => !!(e && e.dampT > 0);
  function wetEntities(pos, radius) {
    for (const e of E.players().concat(E.animals())) if (e && e.pos && Math.hypot(e.pos.x - pos.x, e.pos.y - pos.y, e.pos.z - pos.z) <= radius + 0.8) e.dampT = Elements.CFG.dampTime;
  }
  function splashAt(pos, radius, fx) {
    const n = world().splash(pos.x, pos.y, pos.z, radius);
    wetEntities(pos, radius);
    window.LifeGame?.splash(pos, radius);
    E.burst(fx || 'floor_splash', pos);
    return n;
  }
  function burnDamage(dt) {
    const w = world();
    const hurt = (e, apply) => {
      if (e.dampT > 0) { e.dampT -= dt; return; }
      e.burnCd = (e.burnCd || 0) - dt;
      if (e.burnCd > 0) return;
      const x = Math.round(e.pos.x), y = Math.round(e.pos.y), z = Math.round(e.pos.z);
      for (const [dx, dy, dz] of [[0, 0, 0], [0, -1, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
        const b = E.getBlock(x + dx, y + dy, z + dz);
        if (!b || !b.burn) continue;
        if (Math.hypot(e.pos.x - b.x, e.pos.z - b.z) > 1.05) continue;
        e.burnCd = Elements.CFG.contactEvery; apply(Elements.CFG.contactDamage); return;
      }
    };
    if (w.burning.size === 0) { for (const e of E.players().concat(E.animals())) if (e && e.dampT > 0) e.dampT -= dt; return; }
    for (const p of E.players()) if (p && p.pos && p.hp > 0) hurt(p, (d) => E.damagePlayer(p, d, null, 0, 'Fire', -1));
    for (const a of E.animals()) if (a && a.pos && a.hp > 0) hurt(a, (d) => E.hurtAnimal(a, d, null));
  }

  // ------------------------------------------------------------------ aiming helpers
  function throwVelocity(yaw, pitch, speed) { const cp = Math.cos(pitch); return V(Math.sin(yaw) * cp * speed, Math.sin(pitch) * speed, Math.cos(yaw) * cp * speed); }
  const originOf = (p, dir) => V(p.pos.x + dir.x * 0.95, p.pos.y + 1.15 + dir.y * 0.4, p.pos.z + dir.z * 0.95);
  function preview(st, pts, hit) {
    if (!st.vis) {
      const g = new THREE.Group(), geo = new THREE.SphereGeometry(0.07, 6, 6), mat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
      st.dots = []; for (let i = 0; i < 28; i++) { const d = new THREE.Mesh(geo, mat); g.add(d); st.dots.push(d); }
      st.mark = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.44, 24), new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide, depthTest: false }));
      st.mark.rotation.x = -Math.PI / 2; g.add(st.mark); E.scene().add(g); st.vis = g; st.scene = E.scene();
    }
    const step = Math.max(1, Math.floor(pts.length / st.dots.length));
    st.dots.forEach((d, i) => { const q = pts[(i + 1) * step]; d.visible = !!q; if (q) d.position.set(q.x, q.y, q.z); });
    const end = hit || pts[pts.length - 1]; st.mark.position.set(end.x, end.y + 0.05, end.z);
    st.landing = { x: end.x, y: end.y, z: end.z };
  }
  // landing preview for tools that run their own charge (fishing, tennis ball, ball mode). Call every frame while charging;
  // it disappears on its own as soon as the calls stop.
  const aims = new Map();
  function showAim(key, pts, end, color) {
    let st = aims.get(key);
    if (st && st.scene !== E.scene()) { st.scene.remove(st.vis); st = null; }
    if (!st) aims.set(key, st = {});
    preview(st, pts, end);
    st.mark.material.color.set(color || '#f97316');
    st.seen = performance.now();
  }
  function updateAims(all) {
    for (const [key, st] of aims) if (all || performance.now() - st.seen > 120) { st.scene.remove(st.vis); aims.delete(key); }
  }
  const aimOf = (key) => { const st = aims.get(key); return st ? st.landing : null; };
  function endCharge(p) { const st = charges.get(p.id); if (st && st.vis) st.scene.remove(st.vis); charges.delete(p.id); }

  // hold to charge, release to fire. kind 'bow' (aim as usual) or 'throw' (aim mode: left stick aims, the character stands still)
  function beginCharge(p, wd, kind, item) {
    if (charges.has(p.id)) return;
    const st = { p, wd, kind, item, t: 0, power: 0, phase: kind === 'bow' ? 'charge' : 'aim', prev: true, yaw: p.yaw || 0, pitch: 0.45 };
    charges.set(p.id, st);
    if (kind === 'throw') toast(p, 'Aim with the left stick, hold Fire to charge, release to throw - Circle cancels');
  }
  function chargeSpec(st) {
    const c = st.kind === 'bow' ? (st.wd.charge || {}) : (st.wd.throw || {});
    const time = Number(c.time) || 1.1;
    const k = Math.min(1, st.t / time);
    if (st.kind === 'bow') {
      const speed = (Number(st.wd.speed) || 24) * ((c.minMul || 0.45) + ((c.maxMul || 1.25) - (c.minMul || 0.45)) * k);
      return { k, speed, gravity: Number(st.wd.projectile && st.wd.projectile.gravity) || 6.5 };
    }
    return { k, speed: (c.minSpeed || 6) + ((c.maxSpeed || 18) - (c.minSpeed || 6)) * k, gravity: c.gravity || 14 };
  }
  function updateCharge(p, dt) {
    const st = charges.get(p.id); if (!st) return;
    const eq = E.equipped(p);
    if (!eq || eq.id !== st.wd.id || !(p.hp > 0)) { endCharge(p); return; }
    if (E.circleHeld(p)) { endCharge(p); p.hangCooldown = 0.2; toast(p, 'Cancelled'); return; }
    const held = E.fireHeld(p);
    if (st.kind === 'throw') {
      const s = E.stick(p);
      st.yaw -= s.x * 2.2 * dt; st.pitch = Math.max(-0.5, Math.min(1.35, st.pitch + s.y * 1.3 * dt));
      p.yaw = st.yaw;
      if (st.phase === 'aim' && held && !st.prev) st.phase = 'charge';
    }
    if (st.phase === 'charge') st.t += dt;
    const spec = chargeSpec(st);
    let dir = st.kind === 'throw' ? throwVelocity(st.yaw, st.pitch, 1) : E.aimDir(p, true).clone().normalize();
    const o = originOf(p, dir);
    const sim = Ballistics.path(o, { x: dir.x * spec.speed, y: dir.y * spec.speed, z: dir.z * spec.speed }, spec.gravity, E.isSolidAt, { time: 2.5 });
    preview(st, sim.pts, sim.hit);
    if (st.phase === 'charge' && !held) {
      const data = { dir: dir.clone(), speed: spec.speed, yaw: st.yaw, pitch: st.pitch };
      endCharge(p);
      release(p, st.wd, st.kind, st.item, data);
      window.PowerClone && PowerClone.note(p, { type: 'charged', weapon: st.wd.id, kind: st.kind, speed: data.speed, dx: data.dir.x, dy: data.dir.y, dz: data.dir.z });
      return;
    }
    st.prev = held;
  }
  function release(p, wd, kind, item, data) {
    if (kind === 'bow') { E.fireData(p, item || E.itemDef(wd.id), wd, { speed: data.speed, dir: data.dir }); return; }
    const c = wd.throw || {};
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(c.size || 0.22, 10, 8), new THREE.MeshLambertMaterial({ color: new THREE.Color(c.color || '#38bdf8') }));
    mesh.position.copy(originOf(p, data.dir)); E.scene().add(mesh);
    thrown.push({ level: E.ctxName(), scene: E.scene(), mesh, vel: data.dir.clone().multiplyScalar(data.speed), gravity: c.gravity || 14, owner: p.id, c, label: wd.name, life: 5 });
    E.animate(p, 'swing', 0.25);
  }
  function updateThrown(dt) {
    for (let i = thrown.length - 1; i >= 0; i--) {
      const s = thrown[i];
      if (s.level !== E.ctxName()) continue;
      s.life -= dt; s.vel.y -= s.gravity * dt; s.mesh.position.addScaledVector(s.vel, dt);
      const q = s.mesh.position;
      let done = s.life <= 0 || q.y < -6, victim = null;
      if (!done) victim = E.players().concat(E.animals()).find(e => e && e.pos && e.id !== s.owner && e.hp > 0 && Math.hypot(e.pos.x - q.x, e.pos.y + 0.8 - q.y, e.pos.z - q.z) < 0.8);
      const solid = E.isSolidAt(Math.round(q.x), Math.round(q.y), Math.round(q.z));
      const flame = world().flameAt(q.x, q.y, q.z);
      if (done || victim || solid || flame) {
        if (victim && s.c.damage) { if (victim.inventory) E.damagePlayer(victim, s.c.damage, null, 0, s.label, s.owner); else E.hurtAnimal(victim, s.c.damage, E.playerById(s.owner)); }
        if (s.c.element === 'water') splashAt(q, s.c.splash || 1, s.c.fx);
        E.hitNear(q, E.playerById(s.owner));
        s.scene.remove(s.mesh); thrown.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------------------ bouncing balls (Ball Gun)
  function spawnBall(p, wd, dir, pos) {
    const c = wd.ricochet || {};
    const mine = balls.filter(b => b.owner === p.id);
    if (mine.length >= (c.max || 6)) removeBall(balls.indexOf(mine[0]));
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(c.radius || 0.14, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(wd.color || '#f472b6') }));
    mesh.position.copy(pos); E.scene().add(mesh);
    const v = dir.clone().normalize().multiplyScalar(Number(wd.speed) || 16);
    balls.push({ level: E.ctxName(), scene: E.scene(), mesh, vel: { x: v.x, y: v.y, z: v.z }, owner: p.id, c, damage: Number(wd.damage) || 6, label: wd.name, life: c.life || 6, hitCd: 0 });
  }
  function removeBall(i) { if (i >= 0) { balls[i].scene.remove(balls[i].mesh); balls.splice(i, 1); } }
  const solidBlock = (x, y, z) => { const b = E.getBlock(x, y, z); return b && E.isSolidAt(x, y, z) ? b : null; };
  function updateBalls(dt) {
    for (let i = balls.length - 1; i >= 0; i--) {
      const s = balls[i];
      if (s.level !== E.ctxName()) continue;
      s.life -= dt; s.hitCd -= dt;
      const r = Ballistics.stepBall(s.mesh.position, s.vel, dt, solidBlock, s.c.radius || 0.14, s.c.bounce || 1);
      s.mesh.position.set(r.pos.x, r.pos.y, r.pos.z); s.vel = r.vel;
      if (r.hit) { E.hitNear(r.hit, E.playerById(s.owner)); E.sound('tick'); }
      if (s.hitCd <= 0) {
        const q = s.mesh.position;
        const v = E.players().concat(E.animals()).find(e => e && e.pos && e.id !== s.owner && e.hp > 0 && Math.hypot(e.pos.x - q.x, e.pos.y + 0.8 - q.y, e.pos.z - q.z) < 0.7);
        if (v) { s.hitCd = 0.5; if (v.inventory) E.damagePlayer(v, s.damage, null, 0, s.label, s.owner); else E.hurtAnimal(v, s.damage, E.playerById(s.owner)); }
      }
      if (s.life <= 0 || s.mesh.position.y < -6) removeBall(i);
    }
  }

  // ------------------------------------------------------------------ elements on game projectiles (arrows / bullets)
  // returns true when the projectile is used up in mid air
  function projectile(proj, prev) {
    const w = world(), q = proj.mesh.position;
    const flammable = proj.flammable !== undefined ? proj.flammable : (proj.kind === 'bow' || proj.kind === 'trap_arrow');
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - prev.x, q.y - prev.y, q.z - prev.z) / 0.4));
    for (let i = 1; i <= n; i++) {
      const x = prev.x + (q.x - prev.x) * i / n, y = prev.y + (q.y - prev.y) * i / n, z = prev.z + (q.z - prev.z) * i / n;
      if (proj.element === 'water') { if (w.flameAt(x, y, z)) { splashAt({ x, y, z }, 0.4); return true; } }
      else if (proj.element === 'fire') { const b = E.getBlock(Math.round(x), Math.round(y), Math.round(z)); if (b) w.ignite(b); }
      else if (flammable && w.flameAt(x, y, z)) { E.burst('smoke', { x, y, z }); return true; }
    }
    return false;
  }
  function impact(proj, pos) {   // hit a solid block
    if (proj.element === 'water') splashAt(pos, 0.6);
    else if (proj.element === 'fire') world().igniteAt(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z));
    turretHit(E.getBlock(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)), proj);
  }

  // ------------------------------------------------------------------ simple tools
  function frontCells(p, reach) {
    const out = [], fx = Math.sin(p.yaw || 0), fz = Math.cos(p.yaw || 0);
    for (const d of [0.8, 1.4, reach || 1.9]) for (const dy of [0, 1, -1]) out.push([Math.round(p.pos.x + fx * d), Math.round(p.pos.y + dy), Math.round(p.pos.z + fz * d)]);
    return out;
  }
  function matches(p) {
    for (const [x, y, z] of frontCells(p)) if (world().igniteAt(x, y, z)) { E.animate(p, 'swing', 0.25); toast(p, '🔥 Lit'); return; }
    toast(p, 'Nothing flammable in reach (or it is still wet)');
  }
  function bucket(p, wd) {
    const full = p.bucketFull;
    const cells = frontCells(p, 2.4);
    if (!full) {
      if (cells.some(([x, y, z]) => E.isLiquidAt(x, y, z)) || E.isLiquidAt(Math.round(p.pos.x), Math.round(p.pos.y), Math.round(p.pos.z))) { p.bucketFull = true; toast(p, '🪣 Bucket filled'); }
      else toast(p, '🪣 Empty - use it at water to fill it');
      return;
    }
    const hot = cells.find(([x, y, z]) => world().flameAt(x, y, z)) || cells[3];
    splashAt({ x: hot[0], y: hot[1], z: hot[2] }, (wd.bucket && wd.bucket.splash) || 1.2);
    p.bucketFull = false; E.animate(p, 'swing', 0.3); toast(p, '💦 Water thrown - bucket empty');
  }

  // Square with one of the new tools
  function press(p, wd) {
    switch (wd.type) {
      case 'matches': matches(p); break;
      case 'bucket': bucket(p, wd); break;
      case 'thrower': beginCharge(p, wd, 'throw'); break;
      case 'remote': fireManualTurrets(p); break;
      case 'possess': window.PowerPossess && PowerPossess.press(p, wd); break;
      case 'clone': window.PowerClone && PowerClone.press(p, wd); break;
      default: break;
    }
  }

  // ------------------------------------------------------------------ turrets: any block with meta.props.turret.on
  const turretCfg = (b) => (b && b.meta && b.meta.props && b.meta.props.turret && b.meta.props.turret.on) ? Object.assign({}, Turret.DEFAULTS, b.meta.props.turret) : null;
  function turretData(b, c) { let s = turretState.get(b); if (!s) { s = { hp: c.energy, cool: 0, seen: new Map() }; turretState.set(b, s); } return s; }
  function turrets() { const out = []; for (const b of E.blocks().values()) { const c = turretCfg(b); if (c) out.push([b, c]); } return out; }
  const kindOf = (e) => (e.inventory ? 'player' : e.kind);
  function turretTargets() { return E.players().concat(E.animals()).filter(e => e && e.pos && e.hp > 0 && !e.dying); }
  function turretYaw(b) { const f = b.facingDir || { x: 0, z: 1 }; return Math.atan2(f.x, f.z) + (b.rotationDeg || 0) * Math.PI / 180; }
  function turretShoot(b, c, s, target) {
    s.cool = c.cooldown;
    const yaw = target ? Math.atan2(target.pos.x - b.x, target.pos.z - b.z) : turretYaw(b) + Turret.midAngle(c) * Math.PI / 180;
    const from = V(b.x + Math.sin(yaw) * 0.75, b.y + 0.35, b.z + Math.cos(yaw) * 0.75);
    const dir = target ? V(target.pos.x - from.x, target.pos.y + (target.inventory ? 0.7 : 0.5) - from.y, target.pos.z - from.z).normalize() : V(Math.sin(yaw), 0, Math.cos(yaw));
    let mesh = null;
    const sk = c.bullet && window.WeaponEngine && WeaponEngine.skin('bulletSkin', c.bullet);
    if (sk && (sk.prims || []).length) mesh = CharRig.buildPrimsGroup(sk.prims, {});
    if (!mesh) mesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.4), new THREE.MeshBasicMaterial({ color: 0xf43f5e }));
    mesh.position.copy(from); mesh.lookAt(from.clone().add(dir)); E.scene().add(mesh);
    const mult = target ? Turret.multiplier(c, kindOf(target)) : 1;
    E.projectiles().push({ kind: 'gun', ownerId: -98, turret: b, hitsAnimals: true, vel: dir.multiplyScalar(c.speed), damage: Math.max(1, Math.round(c.power * mult)), life: Math.max(0.3, (c.radius + 1) / c.speed), mesh, label: 'Turret', flammable: /arrow|wood/.test(c.bullet || ''), element: c.element || '' });
    E.sound('turret');
  }
  function turretHit(b, proj) {
    const c = turretCfg(b); if (!c || !proj || proj.turret === b) return;
    const s = turretData(b, c);
    s.hp -= Turret.damageTaken(proj.damage, c.defence);
    if (s.hp <= 0 && !s.dead) { s.dead = true; E.burst('smoke', b); }
  }
  function updateTurrets(dt) {
    const list = turrets(); if (!list.length) return;
    const targets = turretTargets();
    for (const [b, c] of list) {
      const s = turretData(b, c);
      s.cool = Math.max(0, s.cool - dt);
      const moving = new Set();
      for (const e of targets) {
        const last = s.seen.get(e);
        if (last && Math.hypot(e.pos.x - last.x, e.pos.y - last.y, e.pos.z - last.z) > 0.02) last.until = 0.6;
        const rec = { x: e.pos.x, y: e.pos.y, z: e.pos.z, until: last ? Math.max(0, (last.until || 0) - dt) : 0 };
        s.seen.set(e, rec);
        if (rec.until > 0) moving.add(e);
      }
      if (s.dead || c.mode !== 'auto' || s.cool > 0) continue;
      const t = Turret.pick(b, c, targets.filter(e => moving.has(e)), turretYaw(b) * 180 / Math.PI);
      if (t) turretShoot(b, c, s, t);
    }
  }
  function fireManualTurrets(p) {
    let n = 0, waiting = 0;
    for (const [b, c] of turrets()) {
      if (c.mode !== 'manual') continue;
      const s = turretData(b, c);
      if (s.dead) continue;
      if (s.cool > 0) { waiting++; continue; }
      turretShoot(b, c, s, Turret.pick(b, c, turretTargets().filter(e => e !== p), turretYaw(b) * 180 / Math.PI)); n++;
    }
    toast(p, n ? '📡 Fired ' + n + ' turret' + (n > 1 ? 's' : '') : waiting ? 'Turrets are cooling down' : 'No manual turret in this level');
  }
  // rows for the L3 / V block menu
  function propRows(b) {
    const P = b.meta && b.meta.props ? b.meta.props : {};
    const own = () => { b.meta = b.meta || {}; b.meta.props = b.meta.props || {}; return b.meta.props; };
    const T = () => { const o = own(); o.turret = o.turret || {}; return o.turret; };
    const get = (k) => (P.turret && P.turret[k] !== undefined ? P.turret[k] : (b.meta && b.meta.props && b.meta.props.turret && b.meta.props.turret[k] !== undefined ? b.meta.props.turret[k] : Turret.DEFAULTS[k]));
    const num = (label, k, min, max, step, dec) => ({ t: 'num', label, get: () => Number(get(k)), set: (v) => { T()[k] = v; }, min, max, step, dec: dec || 0 });
    const f = () => Elements.flagsOf(b, tileMeta);
    const rows = [{ t: 'header', label: 'Fire' },
      { t: 'toggle', label: 'Burnable', get: () => f().flammable, set: (v) => { own().burnable = v; } }];
    if (f().flammable) rows.push({ t: 'num', label: 'Burns for (s)', get: () => f().time, set: (v) => { own().burnTime = v; }, min: 0.5, max: 60, step: 0.5, dec: 1 },
      { t: 'choice', label: 'Leaves behind', options: [{ v: '', l: 'Nothing (opens a path)' }, { v: 'ash', l: 'Ash' }], get: () => f().into, set: (v) => { own().burnsInto = v; } });
    rows.push({ t: 'header', label: 'Turret' }, { t: 'toggle', label: 'This block is a turret', get: () => !!get('on'), set: (v) => { T().on = v; turretState.delete(b); } });
    if (!get('on')) return rows;
    const kinds = () => [{ v: '', l: 'None' }, { v: 'player', l: 'Players' }].concat((window.AnimalEngine ? AnimalEngine.list() : []).map(a => ({ v: a.kind, l: a.name || a.kind }))).concat((window.EnemyGame ? EnemyGame.data().enemies : []).map(e => ({ v: e.id, l: '👾 ' + e.name })));
    const group = (label, k) => kinds().slice(1).map(o => ({ t: 'toggle', label: label + ': ' + o.l, get: () => (get(k) || []).includes(o.v), set: (v) => { const s = new Set(get(k) || []); if (v) s.add(o.v); else s.delete(o.v); T()[k] = Array.from(s); } }));
    rows.push({ t: 'choice', label: 'Activated', options: [{ v: 'auto', l: 'Auto: something moves in range' }, { v: 'manual', l: 'Manual: the Turret Remote' }], get: () => get('mode'), set: (v) => { T().mode = v; } },
      num('Bullet speed', 'speed', 1, 60, 1), num('Cooldown (s)', 'cooldown', 0.1, 30, 0.1, 1), num('Range (tiles)', 'radius', 1, 30, 1),
      num('Angle from (°)', 'angleFrom', -180, 360, 15), num('Angle to (°)', 'angleTo', -180, 360, 15),
      num('Power (damage)', 'power', 1, 200, 1), num('Defence', 'defence', 0, 100, 1), num('Energy (its health)', 'energy', 1, 999, 5),
      { t: 'choice', label: 'Bullet (from the studio)', options: () => [{ v: '', l: 'Default' }].concat(((window.WeaponEngine && WeaponEngine.skinList('bulletSkin')) || []).map(x => ({ v: x.id, l: x.name || x.id }))), get: () => get('bullet'), set: (v) => { T().bullet = v; } });
    return rows.concat(group('Strong against (x2)', 'strong'), group('Weak against (x0.5)', 'weak'));
  }

  // ------------------------------------------------------------------ smooth push / pull
  // the block is already in its new cell (collision); its picture travels there over `time`
  function slide(b, dx, dz, time) {
    if (!b) return;
    if (b.isBatched) { b.tileScale = 1.0015; E.applyTransform(b); b.tileScale = 1; }
    if (!b.mesh) return;
    b.sliding = true;
    b.mesh.position.set(b.x - dx, b.y, b.z - dz);
    slides.push({ b, dx, dz, t: 0, time: time || 0.45 });
  }
  function updateSlides(dt) {
    for (let i = slides.length - 1; i >= 0; i--) {
      const s = slides[i]; s.t += dt;
      const k = Math.min(1, s.t / s.time);
      if (s.b.mesh) s.b.mesh.position.set(s.b.x - s.dx * (1 - k), s.b.y, s.b.z - s.dz * (1 - k));
      if (s.pull && s.p.hp > 0) { s.p.pos.x = s.px + s.dx * k; s.p.pos.z = s.pz + s.dz * k; s.p.vel.set(0, 0, 0); if (s.p.rig && s.p.rig.root) s.p.rig.root.position.copy(s.p.pos); }
      if (k >= 1) { s.b.sliding = false; slides.splice(i, 1); }
    }
  }
  // crouch and walk away from a pushable block to drag it with you
  function tryPull(p, dirX, dirZ) {
    if (!p.crouching || slides.some(s => s.p === p)) return false;
    const sx = Math.abs(dirX) >= Math.abs(dirZ) ? Math.sign(dirX) : 0, sz = sx ? 0 : Math.sign(dirZ);
    if (!sx && !sz) return false;
    const gx = Math.round(p.pos.x), gy = Math.round(p.pos.y), gz = Math.round(p.pos.z);
    const b = E.getBlock(gx - sx, gy, gz - sz);
    if (!b || b.sliding || !E.isPushable(b.type)) return false;
    if (E.getBlock(gx + sx, gy, gz + sz) || E.getBlock(gx + sx, gy + 1, gz + sz) || E.getBlock(gx, gy, gz)) return false;   // nowhere to step back to
    if (!E.isSolidAt(gx + sx, gy - 1, gz + sz)) return false;
    const moved = E.pushBlock(b, sx, sz);
    if (!moved) return false;
    const rec = slides[slides.length - 1];
    if (rec && rec.dx === sx && rec.dz === sz) Object.assign(rec, { pull: true, p, px: p.pos.x, pz: p.pos.z, time: 0.55 });
    return true;
  }
  const isPulling = (p) => slides.some(s => s.pull && s.p === p);

  // ------------------------------------------------------------------ frame
  function restore() {
    for (const [name, m] of changed) {
      if (name !== E.ctxName()) continue;
      for (const d of m.values()) {
        const b = E.setBlock(d.x, d.y, d.z, d.type, d.facing, d.meta);
        if (b) { b.rotationDeg = d.rot; b.tileScale = d.scale; if (d.rot || d.scale !== 1) E.applyTransform(b); }
      }
      changed.delete(name);
    }
  }
  function reset() {
    if (els) els.clear();
    for (const w of elements.values()) w.clear();
    for (const s of thrown) s.scene.remove(s.mesh); thrown.length = 0;
    for (const s of balls) s.scene.remove(s.mesh); balls.length = 0;
    for (const id of Array.from(charges.keys())) endCharge({ id });
    for (const s of slides) s.b.sliding = false; slides.length = 0;
    updateAims(true);
    for (const b of E.blocks().values()) { turretState.delete(b); b.wetUntil = 0; }
    for (const p of E.players()) { p.bucketFull = false; p.dampT = 0; }
  }
  // once per frame for each level that has players
  function tick(dt) {
    if (!E) return;
    updateAims();
    if (E.isEdit()) {
      if (!wasEdit) { wasEdit = true; reset(); window.PowerPossess && PowerPossess.reset(); window.PowerClone && PowerClone.reset(); window.CodeRegions && CodeRegions.reset(); }
      if (changed.size) restore();
      updateSlides(dt);
      window.CodeRegions && CodeRegions.update(dt);
      return;
    }
    wasEdit = false;
    const w = world();
    w.tick(dt); animateFlames(dt); burnDamage(dt);
    for (const p of E.players()) if (p && p.pos) updateCharge(p, dt);
    updateThrown(dt); updateBalls(dt); updateTurrets(dt); updateSlides(dt);
    window.PowerPossess && PowerPossess.update(dt);
    window.PowerClone && PowerClone.update(dt);
    window.CodeRegions && CodeRegions.update(dt);
  }
  // true while a player's left stick is aiming something, so the character must not walk
  const locksMovement = (p) => { const c = charges.get(p.id); return !!((c && c.kind === 'throw') || (window.PowerPossess && PowerPossess.aiming(p)) || isPulling(p)); };

  function init(env) {
    E = env; els = null; elsCtx = null;
    window.PowerPossess && PowerPossess.init(env);
    window.PowerClone && PowerClone.init(env);
    window.CodeRegions && CodeRegions.init(env);
  }
  window.Powers = { init, tick, press, showAim, aimOf, beginCharge, release, spawnBall, projectile, impact, propRows, slide, tryPull, locksMovement, isDamp, splashAt, turretHit, world: () => world(), charging: (p) => charges.has(p.id), ready: () => !!E };
})();
