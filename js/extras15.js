'use strict';
// =====================================================================================================
// Update 15 gameplay systems: X-ray goggles, Turtle (recorded moves), tennis + beach balls, hit switches,
// locked doors, mop / towel / vacuum / rubbish, abilities from accessories.
// gameplay.js calls init() with a context object and then forwards press / update / render hooks here.
// (Fishing lives in fishing15.js, the character menu / bag / consumables in charmenu15.js.)
// =====================================================================================================
window.Extras15 = (() => {
  let C = null;                       // context from gameplay.js
  const ud = (p) => p.u15 || (p.u15 = {});
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cfg = (wd, k, d) => Object.assign({}, d, (wd && wd[k]) || {});
  const tileMd = (type) => (window.TilesetEngine && TilesetEngine.lookup && TilesetEngine.lookup(type)?.data?.metadata) || {};
  const toast = (p, m) => { if (C) C.toast(p, m); };
  const eqDef = (p) => { const eq = C.equipped(p); return eq && window.WeaponEngine ? WeaponEngine.get(eq.id) : null; };
  const fireHeld = (p, pad) => C.fireHeld(p, pad);
  const circleHeld = (p, pad) => C.circleHeld(p, pad);

  function init(ctx) { C = ctx; }
  const ready = () => !!C;

  // ---------------------------------------------------------------------------------------------- shared geometry
  const geo = {};
  const sphereGeo = (r) => { const k = 's' + r; return geo[k] || (geo[k] = new THREE.SphereGeometry(r, 14, 10)); };

  // ================================================================================================ HIT SWITCHES
  // Any projectile / bomb / spell / ball / weapon that touches a switch tile (metadata.hitSwitch) toggles it. They cannot be destroyed.
  function hitCell(x, y, z, byPlayer) {
    if (!C) return false;
    const b = C.getBlock(Math.round(x), Math.round(y), Math.round(z));
    if (!b || !b.type) return false;
    const md = tileMd(b.type);
    if (md.hitSwitch !== true) return false;
    const now = performance.now();
    if (b._hitAt && now - b._hitAt < 450) return true;     // debounce: one flip per hit, not one per frame
    b._hitAt = now;
    C.flipSwitch(byPlayer || C.players()[0], b);
    return true;
  }
  // probe the 6 neighbours too (a ball / bullet stops one cell short of the switch's solid face)
  function hitNear(pos, byPlayer) {
    if (rub.length) nudgeAt(pos, 0.9, 5);
    const x = Math.round(pos.x), y = Math.round(pos.y), z = Math.round(pos.z);
    if (hitCell(x, y, z, byPlayer)) return true;
    return hitCell(x + 1, y, z, byPlayer) || hitCell(x - 1, y, z, byPlayer) || hitCell(x, y, z + 1, byPlayer) || hitCell(x, y, z - 1, byPlayer) || hitCell(x, y + 1, z, byPlayer) || hitCell(x, y - 1, z, byPlayer);
  }
  function hitRadius(center, radius, byPlayer) {
    const r = Math.ceil(radius);
    for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
      if (x * x + y * y + z * z > radius * radius) continue;
      hitCell(center.x + x, center.y + y, center.z + z, byPlayer);
    }
  }
  // a melee swing (sword, tool, torch, punch ...) hits the tile in front of the player
  function meleeSwing(p) {
    if (!C) return;
    const sel = C.selectedTile(p, 3);
    if (sel) { hitCell(sel.x, sel.y, sel.z, p); return; }
    const f = new THREE.Vector3(Math.sin(p.yaw || 0), 0, Math.cos(p.yaw || 0));
    for (const d of [1.0, 1.7]) hitNear(new THREE.Vector3(p.pos.x + f.x * d, Math.max(1, p.pos.y), p.pos.z + f.z * d), p);
  }

  // ================================================================================================ BALLS (tennis + beach)
  const balls = [];
  const MAX_BALLS = 24;
  function aimDir(p) {
    const eye = C.eye(p);
    if (C.cameraMode() !== 'fps') {
      const sel = C.selectedTile(p, 40);
      if (sel) { const d = new THREE.Vector3(sel.x, sel.y + 0.8, sel.z).sub(eye); if (d.lengthSq() > 0.01) return d.normalize(); }
    }
    return C.look(p);
  }
  // thrown things leave from the hand and head for the crosshair / selected tile
  function launch(p) {
    if (!C.muzzle) { const d = aimDir(p); return { pos: C.eye(p).clone().addScaledVector(d, 0.8), dir: d }; }
    if (C.cameraMode() === 'fps') return C.muzzleShot(p, false);
    const pos = C.muzzle(p), sel = C.selectedTile(p, 40);
    if (sel) { const d = new THREE.Vector3(sel.x, sel.y + 0.8, sel.z).sub(pos); if (d.lengthSq() > 0.01) return { pos, dir: d.normalize() }; }
    return C.muzzleShot(p, false);
  }
  function spawnBall(kind, p, pos, vel, o) {
    while (balls.length >= MAX_BALLS) removeBall(0);
    const mesh = new THREE.Mesh(sphereGeo(o.r), new THREE.MeshLambertMaterial({ color: o.color }));
    if (kind === 'beach') {   // yellow band so the spin is visible
      const band = new THREE.Mesh(new THREE.TorusGeometry(o.r * 0.98, o.r * 0.14, 6, 18), new THREE.MeshLambertMaterial({ color: 0xfde047 }));
      mesh.add(band);
      const band2 = new THREE.Mesh(new THREE.TorusGeometry(o.r * 0.98, o.r * 0.14, 6, 18), new THREE.MeshLambertMaterial({ color: 0x38bdf8 })); band2.rotation.y = Math.PI / 2; mesh.add(band2);
    }
    mesh.position.copy(pos); C.scene().add(mesh);
    const b = Object.assign({ kind, owner: p ? p.id : -1, pos: mesh.position, vel, mesh, age: 0, kicks: 0, power: 1, hitCd: new Map(), kickCd: 0 }, o);
    balls.push(b); return b;
  }
  // a shot beach ball bursts: the energy stored by all those kicks goes off as an explosion
  function shootBall(pos, ownerId) {
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i]; if (b.kind !== 'beach') continue;
      if (pos.distanceTo(b.pos) > b.r + 0.25) continue;
      const power = b.power || 1, radius = 2.4 + 0.9 * power, dmg = 8 + 9 * power;
      const at = b.pos.clone(); removeBall(i);
      if (C.detonate) C.detonate(at, radius, dmg, ownerId, 'Beach ball burst');
      else window.ParticleEngine?.burst?.('explosion_burst', at, { scene: C.scene() });
      return true;
    }
    return false;
  }
  function removeBall(i) {
    const b = balls[i]; if (!b) return;
    if (b.mesh) { C.scene().remove(b.mesh); b.mesh.traverse(o => { if (o.isMesh && o.material) o.material.dispose(); }); }
    balls.splice(i, 1);
  }
  const solidAt = (x, y, z) => C.isSolidAt(Math.round(x), Math.round(y), Math.round(z));
  // axis-by-axis movement with reflection: the velocity component along each blocked axis flips (angle of incidence = angle of reflection)
  function ballMove(b, h) {
    const r = b.r, p = b.pos, v = b.vel;
    let hit = false;
    const nx = p.x + v.x * h;
    if (solidAt(nx + Math.sign(v.x) * r, p.y, p.z)) { hitNear({ x: nx + Math.sign(v.x) * r, y: p.y, z: p.z }, C.player(b.owner)); v.x = -v.x * b.bounce; v.y *= b.fric; v.z *= b.fric; hit = true; } else p.x = nx;
    const nz = p.z + v.z * h;
    if (solidAt(p.x, p.y, nz + Math.sign(v.z) * r)) { hitNear({ x: p.x, y: p.y, z: nz + Math.sign(v.z) * r }, C.player(b.owner)); v.z = -v.z * b.bounce; v.x *= b.fric; v.y *= b.fric; hit = true; } else p.z = nz;
    const ny = p.y + v.y * h;
    if (solidAt(p.x, ny + (v.y < 0 ? -r : r), p.z)) {   // floor / ceiling
      hitNear({ x: p.x, y: ny + (v.y < 0 ? -r : r), z: p.z }, C.player(b.owner));
      v.y = -v.y * b.bounce; v.x *= b.fric; v.z *= b.fric; hit = true;
      if (Math.abs(v.y) < 1.2) v.y = 0;
    } else p.y = ny;
    return hit;
  }
  function ballStep(b, dt, players) {
    b.age += dt;
    b.vel.y -= b.gravity * dt;
    // water: balls float, bobbing about half submerged, and drift slowly
    if (C.isLiquidAt) {
      const cx = Math.round(b.pos.x), cy = Math.round(b.pos.y), cz = Math.round(b.pos.z);
      if (C.isLiquidAt(cx, cy, cz)) {
        const surf = C.isLiquidAt(cx, cy + 1, cz) ? cy + 1.5 : cy + 0.5;           // top of the water column
        const depth = (surf - b.pos.y) / b.r;                                       // 0 = floating on the surface, 1 = fully under
        b.vel.y += (b.gravity + 34 * clamp(depth, -0.3, 3)) * dt;
        const damp = Math.pow(0.12, dt); b.vel.y *= damp; b.vel.x *= Math.pow(0.4, dt); b.vel.z *= Math.pow(0.4, dt);
        b.inWater = true;
        if (!b._wasWater && Math.abs(b.vel.y) > 2) window.ParticleEngine?.burst?.('floor_splash', { x: b.pos.x, y: surf, z: b.pos.z }, { scene: C.scene(), scale: 0.6 });
      } else b.inWater = false;
      b._wasWater = b.inWater;
    }
    const sp = b.vel.length();
    const steps = clamp(Math.ceil(sp * dt / 0.22), 1, 8), h = dt / steps;
    let hit = false;
    for (let i = 0; i < steps; i++) hit = ballMove(b, h) || hit;
    // resting on the floor: rolling friction brings it to a stop
    const below = solidAt(b.pos.x, b.pos.y - b.r - 0.06, b.pos.z);
    if (below && Math.abs(b.vel.y) < 0.8) { const k = Math.max(0, 1 - b.roll * dt); b.vel.x *= k; b.vel.z *= k; if (Math.hypot(b.vel.x, b.vel.z) < 0.15) { b.vel.x = b.vel.z = 0; } }
    // void: remove
    if (b.pos.y < -12) b.dead = true;
    // spin visual: roll along the travel direction
    const hs = Math.hypot(b.vel.x, b.vel.z);
    if (hs > 0.05) { b.mesh.rotation.x += b.vel.z * dt / b.r; b.mesh.rotation.z -= b.vel.x * dt / b.r; }
    if (hit && sp > 3) window.SoundEngine?.playTone?.({ freq: 300 + Math.random() * 120, duration: 0.05, type: 'triangle', gain: 0.05 });
    // characters / animals
    for (const t of players) {
      if (!t || !t.pos || t.hp <= 0 || t.dying) continue;
      const dx = t.pos.x - b.pos.x, dz = t.pos.z - b.pos.z, dy = (t.pos.y + 0.2) - b.pos.y;
      if (dx * dx + dz * dz > (b.r + 0.45) * (b.r + 0.45) || Math.abs(dy) > 1.4) continue;
      const speed = b.vel.length();
      if (b.kind === 'beach') {
        // kick: a character walking into the ball (anyone, including the thrower) boots it and the ball gains power
        const ts = Math.hypot(t.vel ? t.vel.x : 0, t.vel ? t.vel.z : 0);
        if (b.kickCd <= 0 && (ts > 1.5 || speed < 2)) {
          const dir = new THREE.Vector3(-dx, 0, -dz); if (dir.lengthSq() < 1e-4) dir.set(Math.sin(t.yaw || 0), 0, Math.cos(t.yaw || 0)); dir.normalize();
          b.kicks++; b.power = Math.min(b.maxPower, 1 + b.kicks * b.kickPower); b.owner = t.id; b.kickCd = 0.4;
          const kick = (5 + ts * 1.1) * (1 + 0.12 * b.kicks);
          b.vel.x = dir.x * kick; b.vel.z = dir.z * kick; b.vel.y = 3.5 + Math.min(4, b.kicks * 0.3);
          window.SoundEngine?.playTone?.({ freq: 170, duration: 0.09, type: 'square', gain: 0.08 });
          toast(t, '🏐 Kick x' + b.kicks + '  (power x' + b.power.toFixed(1) + ')');
          continue;
        }
      }
      if (speed > 4 && (b.hitCd.get(t) || 0) <= 0 && !(b.owner === t.id && b.age < 0.6)) {
        b.hitCd.set(t, 0.8);
        const dmg = Math.round(b.damage * b.power * clamp(speed / 10, 0.4, 3));
        if (dmg > 0 && b.owner !== t.id) C.damagePlayer(t, dmg, new THREE.Vector3(b.vel.x, 0, b.vel.z).normalize(), 5, b.kind === 'beach' ? 'Beach Ball' : 'Tennis Ball', b.owner);
        const n = new THREE.Vector3(-dx, 0, -dz).normalize(); const vn = b.vel.dot(n);
        if (vn < 0) { b.vel.addScaledVector(n, -(1 + b.bounce) * vn); }
      }
    }
    if (b.hitCd.size) for (const [k, v] of b.hitCd) { if (v <= dt) b.hitCd.delete(k); else b.hitCd.set(k, v - dt); }
    if (b.kickCd > 0) b.kickCd -= dt;
    const an = C.animals();
    for (let i = an.length - 1; i >= 0; i--) {
      const a = an[i]; if (!a || !a.pos || !(a.hp > 0)) continue;
      if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > b.r + 0.45 || Math.abs(a.pos.y - b.pos.y) > 1.2) continue;
      const speed = b.vel.length();
      if (speed > 4 && (b.hitCd.get(a) || 0) <= 0) {
        b.hitCd.set(a, 0.8);
        C.hurtAnimal(a, Math.round(b.damage * b.power * clamp(speed / 10, 0.4, 3)), C.player(b.owner), b.vel.clone().normalize(), 4);
        const n = new THREE.Vector3(b.pos.x - a.pos.x, 0, b.pos.z - a.pos.z).normalize(); const vn = b.vel.dot(n);
        if (vn < 0) b.vel.addScaledVector(n, -(1 + b.bounce) * vn);
      }
    }
    if (b.age > b.life) b.dead = true;
  }
  function tickBalls(dt) {
    if (!balls.length) return;
    const pl = C.players();
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      ballStep(b, dt, pl);
      if (b.dead) removeBall(i);
    }
  }
  function throwTennis(p, wd, charge01) {
    const c = cfg(wd, 'tennis', { minSpeed: 8, maxSpeed: 30, bounce: 0.85, damage: 4, life: 14, gravity: 16 });
    const speed = c.minSpeed + (c.maxSpeed - c.minSpeed) * clamp(charge01, 0, 1);
    const { pos, dir: d } = launch(p);
    spawnBall('tennis', p, pos, d.clone().multiplyScalar(speed), { r: 0.14, color: 0xd9f99d, bounce: c.bounce, fric: 0.95, gravity: c.gravity, damage: c.damage, life: c.life, roll: 1.4, maxPower: 1, kickPower: 0 });
    C.anim(p, 'swing', 0.25); window.SoundEngine?.playUseWeapon?.();
  }
  function showThrow(p, wd, charge01) {
    if (!window.Powers?.ready()) return;
    const c = cfg(wd, 'tennis', { minSpeed: 8, maxSpeed: 30, gravity: 16 });
    const { pos: o, dir: d } = launch(p), speed = c.minSpeed + (c.maxSpeed - c.minSpeed) * clamp(charge01, 0, 1);
    const sim = Ballistics.path(o, { x: d.x * speed, y: d.y * speed, z: d.z * speed }, c.gravity, solidAt, { time: 2.5 });
    Powers.showAim('tennis' + p.id, sim.pts, sim.hit, '#d9f99d');   // marks the first bounce
  }
  function throwBeach(p, wd) {
    const c = cfg(wd, 'beachball', { throwSpeed: 11, damage: 6, kickPower: 0.35, maxPower: 3, radius: 0.6, life: 60 });
    const d = aimDir(p).clone(); d.y = Math.max(d.y, 0) + 0.25; d.normalize();
    spawnBall('beach', p, C.muzzle ? C.muzzle(p) : C.eye(p).clone().addScaledVector(d, 0.9), d.multiplyScalar(c.throwSpeed), { r: c.radius, color: 0xf472b6, bounce: 0.62, fric: 0.9, gravity: 9, damage: c.damage, life: c.life, roll: 0.55, maxPower: c.maxPower, kickPower: c.kickPower });
    C.anim(p, 'swing', 0.3); window.SoundEngine?.playUseWeapon?.();
  }

  // ================================================================================================ TURTLE
  // Record: hold a direction (direction + how long), press jump. Run: the same moves play back by themselves.
  const DIRS = 8;
  function orbitYawOf(p) { const m = C.cameraMode(); return (m === 'fps' || m === 'overhead' || C.viewModeActive()) ? null : (p.orbitYaw || 0); }
  function turtleCancel(p, why) { const u = ud(p); if (u.turtle) { u.turtle = null; if (why) toast(p, why); } }
  function turtlePress(p, wd) {
    const u = ud(p), t = u.turtle;
    const c = cfg(wd, 'turtle', { maxSteps: 80, maxSeconds: 90 });
    if (!t) {
      u.turtle = { mode: 'rec', steps: [], cur: { k: -1, d: 0 }, total: 0, c, lockYaw: p.yaw, camRef: orbitYawOf(p), wasJump: false };
      toast(p, '🐢 Recording: hold directions, press Jump to record a jump. Square = run, Circle = cancel');
    } else if (t.mode === 'rec') {
      turtleFlush(t);
      while (t.steps.length && t.steps[t.steps.length - 1].k === -1 && !t.steps[t.steps.length - 1].jump) t.steps.pop();   // trailing pauses are pointless
      if (!t.steps.length) { toast(p, '🐢 Nothing recorded yet'); return; }
      t.mode = 'run'; t.idx = 0; t.t = 0; t.camRun = orbitYawOf(p);
      toast(p, '🐢 Running ' + t.steps.length + ' moves (' + t.steps.reduce((a, s) => a + s.d, 0).toFixed(1) + 's)');
    }
    // while running, Square does nothing: the programme cannot be interrupted
  }
  function turtleFlush(t) {
    const s = t.cur; t.cur = { k: -1, d: 0 };
    if (!s || (s.d < 0.05 && !s.jump)) return;
    if (s.k === -1 && !t.steps.length) return;          // idle before the first move is not stored
    if (t.steps.length < t.c.maxSteps) t.steps.push(s);
  }
  // Called from the movement code with this frame's raw inputs; returns what the character actually receives.
  function moveInput(p, dt, f, r, jump) {
    const u = p.u15, t = u && u.turtle;
    if (!t) return null;
    if (t.lockYaw != null && C.cameraMode() === 'fps') p.yaw = t.lockYaw;
    if (t.mode === 'rec') {
      const mag = Math.hypot(f, r);
      let k = -1, wf = 0, wr = 0;
      if (mag > 0.35) {
        k = ((Math.round(Math.atan2(r, f) / (Math.PI / 4)) % DIRS) + DIRS) % DIRS;
        wf = Math.cos(k * Math.PI / 4); wr = Math.sin(k * Math.PI / 4);
      }
      const jh = !!jump;
      // a new segment starts whenever the held direction or the held jump changes (so "up, then jump while still holding up" is up / up+jump / up)
      if (k !== t.cur.k || jh !== !!t.cur.jump) { turtleFlush(t); t.cur = { k, d: 0, f: wf, r: wr, cam: t.camRef, jump: jh }; }
      t.cur.d += dt; t.total += dt;
      t.wasJump = jump;
      if (t.total >= t.c.maxSeconds || t.steps.length >= t.c.maxSteps) { toast(p, '🐢 Programme full - press Square to run'); }
      return { f: 0, r: 0, j: false };
    }
    // run
    const s = t.steps[t.idx];
    if (!s) { u.turtle = null; toast(p, '🐢 Finished - you have control again'); return null; }
    t.t += dt;
    let rf = 0, rr = 0, rj = false;
    if (s.jump) rj = s.d < 0.25 ? t.t < 0.12 : true;      // a quick tap jumps once, a held jump stays held
    if (s.k >= 0) {
      rf = s.f; rr = s.r;
      const cam = orbitYawOf(p);
      if (cam != null && s.cam != null && Math.abs(cam - s.cam) > 1e-3) {   // the camera was turned since recording: keep the same world direction
        const c0 = s.cam, c1 = cam;
        const wx = -Math.sin(c0) * rf + Math.cos(c0) * rr, wz = -Math.cos(c0) * rf - Math.sin(c0) * rr;
        rf = -Math.sin(c1) * wx - Math.cos(c1) * wz; rr = Math.cos(c1) * wx - Math.sin(c1) * wz;
      }
    }
    if (t.t >= s.d) { t.idx++; t.t = 0; }
    return { f: rf, r: rr, j: rj };
  }
  // Move list, e.g.  L5 U3 U2J1 J1  = left 5s, up 3s, up 2s then jump held 1s while still holding up, release, jump 1s.
  // No space = the previous key is still held; a space = everything was released in between. A quick jump tap is just J.
  const DIRN = ['U', 'UR', 'R', 'DR', 'D', 'DL', 'L', 'UL'];
  const secTxt = (d) => { const v = d >= 10 ? Math.round(d) : Math.round(d * 10) / 10; return String(v); };
  function turtleTokens(t, withCur) {
    const segs = t.steps.slice();
    if (withCur && t.mode === 'rec' && t.cur && (t.cur.k >= 0 || t.cur.jump) && (t.cur.d > 0.05 || t.cur.jump)) segs.push(t.cur);
    const out = []; let prev = null, gap = false;
    segs.forEach((sg, i) => {
      if (sg.k < 0 && !sg.jump) { gap = true; prev = sg; return; }                       // nothing held: a gap
      let txt;
      if (!sg.jump) txt = DIRN[sg.k] + secTxt(sg.d);
      else {
        const js = 'J' + (sg.d >= 0.35 ? secTxt(sg.d) : '');
        txt = sg.k >= 0 && !(prev && prev.k === sg.k && !gap) ? DIRN[sg.k] + js : js;
      }
      const joined = !!prev && !gap && out.length && ((prev.k === sg.k && prev.k >= 0) || (!!prev.jump !== !!sg.jump && prev.k === sg.k));
      out.push({ txt, joined, seg: i });
      prev = sg; gap = false;
    });
    return out;
  }
  function turtleHud(p) {
    const t = p.u15 && p.u15.turtle; if (!t) return '';
    const toks = turtleTokens(t, true);
    let curIdx = -1; if (t.mode === 'run') curIdx = Math.min(t.idx, t.steps.length - 1);
    const html = toks.map((k, n) => (n && !k.joined ? ' ' : '') + (k.seg === curIdx ? '<b style="color:#facc15">' + k.txt + '</b>' : k.txt)).join('');
    const head = t.mode === 'rec' ? '🐢 recording - ' + t.total.toFixed(1) + 's' : '🐢 running ' + Math.min(t.idx + 1, t.steps.length) + '/' + t.steps.length;
    return '<div>' + head + '</div><div style="font-size:13px;letter-spacing:.5px;max-width:260px;word-break:break-word">' + (html || '<i style="opacity:.6">hold a direction or press Jump</i>') + '</div>' + (t.mode === 'rec' ? '<div style="font-size:10px;opacity:.75">Square run • Circle cancel</div>' : '');
  }

  // ================================================================================================ X-RAY
  const xr = { shapes: [], used: 0, group: null, mats: null, matT: 0, applied: false, saved: new Map() };
  function xrayShape() {
    if (!xr.group) { xr.group = new THREE.Group(); C.scene().add(xr.group); }
    let h = xr.shapes[xr.used];
    if (!h) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, depthTest: false });
      h = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.95, 0.38), mat); body.position.y = 0.62;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), mat); head.position.y = 1.3;
      const legs = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.3), mat); legs.position.y = 0.1;
      h.add(body, head, legs); h.traverse(o => { o.renderOrder = 998; });
      xr.group.add(h); xr.shapes.push(h);
    }
    xr.used++; h.visible = true; return h;
  }
  function collectWallMats() {
    const now = performance.now();
    if (xr.mats && now - xr.matT < 1500) return xr.mats;
    xr.matT = now;
    const set = new Set(), root = C.levelScene();
    if (root) root.traverse(o => {
      if (!o.isMesh || !o.material) return;
      if (o.userData && (o.userData.noXray || o.userData.isRig)) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) set.add(m);
    });
    xr.mats = [...set];
    return xr.mats;
  }
  function beforeRender(viewer) {
    const u = viewer && viewer.u15;
    if (!u || !u.xray) return;
    const wd = eqDef(viewer);
    if (!wd || wd.type !== 'xray') return;
    const c = cfg(wd, 'xray', { radius: 40, wallOpacity: 0.22 });
    xr.used = 0;
    const targets = C.targets(viewer);
    for (const t of targets) {
      const d = Math.hypot(t.pos.x - viewer.pos.x, t.pos.z - viewer.pos.z);
      if (d > c.radius) continue;
      const h = xrayShape();
      h.position.set(t.pos.x, t.pos.y, t.pos.z);
      h.rotation.y = t.yaw || 0;
      h.scale.setScalar(t.animal ? 0.6 : 1);
    }
    // walls fade so what is behind them can be seen
    xr.saved.clear();
    for (const m of collectWallMats()) {
      xr.saved.set(m, { t: m.transparent, o: m.opacity, w: m.depthWrite });
      m.transparent = true; m.opacity = Math.min(m.opacity, c.wallOpacity); m.depthWrite = false;
    }
    xr.applied = true;
  }
  function afterRender() {
    for (let i = 0; i < xr.shapes.length; i++) xr.shapes[i].visible = false;
    xr.used = 0;
    if (xr.applied) {
      for (const [m, s] of xr.saved) { m.transparent = s.t; m.opacity = s.o; m.depthWrite = s.w; }
      xr.saved.clear(); xr.applied = false;
    }
  }

  // ================================================================================================ STAINS (mop / towel)
  function stainCandidates(p, surface, radius) {
    const out = [];
    const px = Math.round(p.pos.x), py = Math.round(p.pos.y), pz = Math.round(p.pos.z), R = Math.ceil(radius);
    for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) for (let y = -3; y <= 3; y++) {
      if (x * x + z * z > radius * radius) continue;
      const b = C.getBlock(px + x, py + y, pz + z);
      if (!b || !b.type) continue;
      const md = tileMd(b.type);
      if (md.stain === surface) out.push(b);
    }
    return out;
  }
  function cleanPress(p, wd) {
    const u = ud(p);
    if (u.clean) return;
    const c = cfg(wd, 'clean', { radius: 2.2, time: 0.7, surface: wd.type === 'towel' ? 'wall' : 'floor' });
    const surface = c.surface || (wd.type === 'towel' ? 'wall' : 'floor');
    let target = null;
    const sel = C.selectedTile(p, c.radius + 1.5);
    if (sel) { const b = C.getBlock(sel.x, sel.y, sel.z); if (b && tileMd(b.type).stain === surface && Math.hypot(b.x - p.pos.x, b.z - p.pos.z) <= c.radius) target = b; }
    if (!target) {
      let best = 1e9;
      for (const b of stainCandidates(p, surface, c.radius)) { const d = Math.hypot(b.x - p.pos.x, b.y - p.pos.y, b.z - p.pos.z); if (d < best) { best = d; target = b; } }
    }
    C.anim(p, 'swing', Math.max(0.3, c.time));
    if (!target) { toast(p, (surface === 'wall' ? 'No wall stain' : 'No floor stain') + ' within reach'); return; }
    u.clean = { t: 0, dur: c.time, block: target, wd };
    toast(p, wd.type === 'towel' ? '🧻 Wiping...' : '🧹 Mopping...');
  }
  function cleanUpdate(p, dt) {
    const u = p.u15, cl = u && u.clean; if (!cl) return;
    cl.t += dt;
    if (Math.floor(cl.t * 6) !== Math.floor((cl.t - dt) * 6)) C.anim(p, 'swing', 0.2);
    if (cl.t >= cl.dur) {
      const b = cl.block; u.clean = null;
      if (C.getBlock(b.x, b.y, b.z) === b) {
        C.removeBlock(b.x, b.y, b.z, true);
        toast(p, '✨ Clean!'); window.SoundEngine?.playCollectApple?.();
        if (window.CharMenu15) CharMenu15.stat(p, 'cleaned', 1);
      }
    }
  }

  // ================================================================================================ RUBBISH + VACUUM
  const rub = [];                       // loose rubbish: {item, mesh, pos, vel, grounded, sucked}
  const rubTypeCache = new Map();
  const rubbishType = (type) => { if (rubTypeCache.has(type)) return rubTypeCache.get(type); const m = tileMd(type); const r = m.rubbish ? (m.rubbishItem || 'bottle') : null; rubTypeCache.set(type, r); return r; };
  const isRubbishItem = (id) => { const it = window.InventoryEngine && InventoryEngine.item ? InventoryEngine.item(id) : null; return !!(it && it.rubbish); };
  // loose rubbish looks like its tile (bottle / can / box), never a plain cube
  const RUB_SHAPES = { bottle: { half: 0.17 }, can: { half: 0.14 }, empty_box: { half: 0.12 } };
  function rubMesh(item) {
    const g = new THREE.Group(), mat = (c) => new THREE.MeshLambertMaterial({ color: c });
    if (item === 'bottle') {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.34, 10), mat(0x38bdf8));
      const n = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.14, 8), mat(0x38bdf8)); n.position.y = 0.22;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 8), mat(0xe2e8f0)); c.position.y = 0.3;
      g.add(b, n, c);
    } else if (item === 'can') {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.26, 12), mat(0x9ca3af));
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 12), mat(0xd1d5db)); t.position.y = 0.13;
      g.add(b, t);
    } else if (item === 'empty_box') {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.24, 0.3), mat(0xb08968));
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.03, 0.12), mat(0xd6b394)); f.position.y = 0.13;
      g.add(b, f);
    } else {
      let m = null;
      try { m = window.InventoryEngine && InventoryEngine.model ? InventoryEngine.model(item) : null; } catch (e) { m = null; }
      g.add(m || new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.22), mat(0xb08968)));
    }
    g.userData.half = (RUB_SHAPES[item] || { half: 0.15 }).half;
    return g;
  }
  function dropRubbish(item, pos, vel) {
    const mesh = rubMesh(item); mesh.position.copy(pos); C.scene().add(mesh);
    rub.push({ item, mesh, pos: mesh.position, vel: vel || new THREE.Vector3(), grounded: false, sucked: false });
    if (rub.length > 160) { const r = rub.shift(); C.scene().remove(r.mesh); }
  }
  // rubbish tiles in range (cached: scanning every block each frame would be far too slow)
  const rubTiles = { list: [], t: 0 };
  function rubbishTiles() {
    const now = performance.now();
    if (now - rubTiles.t < 500) return rubTiles.list;
    rubTiles.t = now; rubTiles.list.length = 0;
    for (const b of C.blocksMap().values()) { if (b && b.type && rubbishType(b.type)) rubTiles.list.push(b); }
    return rubTiles.list;
  }
  function convertTile(b) {   // a rubbish tile becomes a loose object the vacuum can pull
    const item = rubbishType(b.type);
    C.removeBlock(b.x, b.y, b.z, true);
    rubTiles.t = 0;
    dropRubbish(item, new THREE.Vector3(b.x, b.y - 0.3, b.z), new THREE.Vector3());
    return rub[rub.length - 1];
  }
  function nearestRubbish(p, reach) {
    let best = null, bd = reach;
    for (const r of rub) { const d = Math.hypot(r.pos.x - p.pos.x, r.pos.z - p.pos.z); if (d < bd && Math.abs(r.pos.y - p.pos.y) < 2) { bd = d; best = { e: r }; } }
    for (const b of rubbishTiles()) { const d = Math.hypot(b.x - p.pos.x, b.z - p.pos.z); if (d < bd && Math.abs(b.y - p.pos.y) < 2.5) { bd = d; best = { b }; } }
    return best;
  }
  // Hands: pick rubbish up from a short radius
  function handsPickup(p, wd) {
    const reach = (wd && wd.hands && Number(wd.hands.rubbishReach)) || 1.7;
    const n = nearestRubbish(p, reach); if (!n) return false;
    let item;
    if (n.e) { item = n.e.item; C.scene().remove(n.e.mesh); rub.splice(rub.indexOf(n.e), 1); }
    else { item = rubbishType(n.b.type); C.removeBlock(n.b.x, n.b.y, n.b.z, true); rubTiles.t = 0; }
    if (window.CharMenu15 && !CharMenu15.canAdd(p, item)) { toast(p, '🎒 Bag is full'); dropRubbish(item, new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), new THREE.Vector3()); return true; }
    C.addItem(p, item, 1);
    (ud(p).handRub || (ud(p).handRub = [])).push(item);
    toast(p, '✋ (Circle drops it) Picked up ' + item.replace(/_/g, ' '));
    C.anim(p, 'swing', 0.25);
    return true;
  }
  function handsDrop(p) {
    const u = ud(p); const item = u.handRub && u.handRub.pop(); if (!item) return false;
    if (window.InventoryEngine && InventoryEngine.count(p, item) > 0) InventoryEngine.remove(p, item, 1);
    const f = new THREE.Vector3(Math.sin(p.yaw || 0), 0, Math.cos(p.yaw || 0));
    dropRubbish(item, new THREE.Vector3(p.pos.x + f.x * 0.7, p.pos.y + 0.6, p.pos.z + f.z * 0.7), f.multiplyScalar(2.5));
    toast(p, '✋ Dropped ' + item.replace(/_/g, ' '));
    return true;
  }
  function vacState(p) { const u = ud(p); return u.vac || (u.vac = { items: [], on: false, hold: 0, emptyHeld: false }); }
  function vacNozzle(p) {
    const eye = C.eye(p), d = C.look(p).clone();
    if (C.cameraMode() !== 'fps') { d.y = -0.05; d.normalize(); }
    return { pos: eye.clone().addScaledVector(d, 0.9).add(new THREE.Vector3(0, -0.25, 0)), dir: d };
  }
  function vacuumUpdate(p, dt, wd, pad) {
    const c = cfg(wd, 'vacuum', { radius: 5, capacity: 12, pullSpeed: 9, cone: 0.5 });
    const v = vacState(p), held = fireHeld(p, pad);
    const full = v.items.length >= c.capacity;
    // Circle empties the bag of rubbish where you stand
    const circ = circleHeld(p, pad);
    if (circ && !v.emptyHeld && v.items.length) {
      const n = v.items.length;
      v.items.splice(0).forEach((it, i) => dropRubbish(it, new THREE.Vector3(p.pos.x + Math.sin(p.yaw) * 0.8 + (Math.random() - 0.5) * 0.4, p.pos.y + 0.3 + i * 0.05, p.pos.z + Math.cos(p.yaw) * 0.8 + (Math.random() - 0.5) * 0.4), new THREE.Vector3((Math.random() - 0.5) * 2, 2 + Math.random() * 2, (Math.random() - 0.5) * 2)));
      toast(p, '🧽 Emptied ' + n + ' items here');
    }
    v.emptyHeld = circ;
    if (held && full) { v.on = false; if (!v.fullToast || v.fullToast <= 0) { toast(p, '🧽 Vacuum is full - press Circle to empty it'); v.fullToast = 2; } }
    if (v.fullToast > 0) v.fullToast -= dt;
    v.on = held && !full;
    v.hold = v.on ? v.hold + dt : 0;
    if (!v.on) return;
    const noz = vacNozzle(p), ramp = clamp(v.hold / 1.2, 0.15, 1);
    const cosMin = 1 - clamp(c.cone, 0.1, 1);
    // tiles first: any rubbish tile inside the cone becomes a loose object
    for (const b of rubbishTiles()) {
      const to = new THREE.Vector3(b.x, b.y - 0.2, b.z).sub(noz.pos), d = to.length();
      if (d > c.radius || d < 0.01) continue;
      if (to.clone().normalize().dot(noz.dir) < cosMin) continue;
      convertTile(b);
    }
    for (let i = rub.length - 1; i >= 0; i--) {
      const r = rub[i];
      const to = noz.pos.clone().sub(r.pos), d = to.length();
      if (d > c.radius) { r.sucked = false; continue; }
      if (to.clone().normalize().multiplyScalar(-1).dot(noz.dir) < cosMin && !r.sucked) continue;
      r.sucked = true; r.grounded = false;
      if (d < 0.55) {
        if (v.items.length < c.capacity) { v.items.push(r.item); C.scene().remove(r.mesh); rub.splice(i, 1); window.SoundEngine?.playTone?.({ freq: 520 + v.items.length * 20, duration: 0.04, type: 'sine', gain: 0.04 }); if (window.CharMenu15) CharMenu15.stat(p, 'rubbish', 1); }
        continue;
      }
      // slow far away, fast near the nozzle (inverse-distance suction)
      const speed = c.pullSpeed * ramp * Math.pow(1 - d / c.radius, 1.6) + 0.4;
      to.normalize().multiplyScalar(Math.min(speed, d / dt));
      r.pos.addScaledVector(to, dt); r.vel.set(0, 0, 0);
      r.mesh.rotation.x += dt * 6; r.mesh.rotation.y += dt * 4;
    }
    if (Math.random() < dt * 14) window.ParticleEngine?.burst?.('dust_puff', { x: noz.pos.x + noz.dir.x * 1.5, y: noz.pos.y + noz.dir.y * 1.5, z: noz.pos.z + noz.dir.z * 1.5 }, { scene: C.scene() });
  }
  // ---- physics for loose rubbish: pushed by anyone walking into it, thrown by explosions / spells, rolls to a stop
  const lastPos = new WeakMap();
  function actorVel(a, dt) {
    const v = a.vel; if (v && (Math.abs(v.x) > 0.01 || Math.abs(v.z) > 0.01)) return { x: v.x, z: v.z };
    const l = lastPos.get(a); lastPos.set(a, { x: a.pos.x, z: a.pos.z });
    return l && dt > 0 ? { x: (a.pos.x - l.x) / dt, z: (a.pos.z - l.z) / dt } : { x: 0, z: 0 };
  }
  let convT = 0;
  function autoConvert(dt) {   // when playing, every rubbish tile becomes a loose object (kept as tiles while editing so the level is not changed)
    const st = C.state(); if (!st || st.screen === 'edit' || st.screen === 'menu') return;
    convT -= dt; if (convT > 0) return; convT = 0.6;
    const list = rubbishTiles().slice(0, 30);
    for (const b of list) convertTile(b);
  }
  function nudgeAt(pos, radius, force, dir) {
    for (const r of rub) {
      const dx = r.pos.x - pos.x, dy = r.pos.y - pos.y, dz = r.pos.z - pos.z, d = Math.hypot(dx, dy, dz);
      if (d > radius) continue;
      const k = force * (1 - d / (radius * 1.3));
      if (dir) { r.vel.x += dir.x * k; r.vel.z += dir.z * k; } else if (d > 0.01) { r.vel.x += dx / d * k; r.vel.z += dz / d * k; }
      r.vel.y += 2 + k * 0.3; r.grounded = false; r.sucked = false;
    }
  }
  function explodeAt(center, radius, power) {
    for (const r of rub) {
      const dx = r.pos.x - center.x, dy = r.pos.y - center.y, dz = r.pos.z - center.z, d = Math.hypot(dx, dy, dz);
      if (d > radius) continue;
      const k = (power || 12) * (1 - d / radius) + 3, inv = d > 0.01 ? 1 / d : 0;
      r.vel.x += (inv ? dx * inv : Math.random() - 0.5) * k; r.vel.z += (inv ? dz * inv : Math.random() - 0.5) * k; r.vel.y += 4 + k * 0.4;
      r.grounded = false; r.sucked = false;
    }
  }
  function tickRubbish(dt) {
    autoConvert(dt);
    if (!rub.length) return;
    const actors = [];
    for (const a of C.players()) if (a && a.pos && a.hp > 0) actors.push(a);
    for (const a of C.animals()) if (a && a.pos && a.hp > 0) actors.push(a);
    const av = actors.map(a => actorVel(a, dt));
    for (const r of rub) {
      if (r.sucked) continue;
      for (let i = 0; i < actors.length; i++) {
        const a = actors[i], dx = r.pos.x - a.pos.x, dz = r.pos.z - a.pos.z, d = Math.hypot(dx, dz);
        if (d > 0.6 || Math.abs(r.pos.y - a.pos.y - 0.25) > 1.3) continue;
        const sp = Math.hypot(av[i].x, av[i].z);
        if (sp < 0.5 && d > 0.3) continue;
        const nx = d > 0.02 ? dx / d : (sp > 0.1 ? av[i].x / sp : 1), nz = d > 0.02 ? dz / d : (sp > 0.1 ? av[i].z / sp : 0);
        const push = clamp(sp * 0.8 + 1.2, 1.2, 9);
        r.vel.x += nx * push * 0.5 + av[i].x * 0.35; r.vel.z += nz * push * 0.5 + av[i].z * 0.35;
        if (r.grounded) r.vel.y = 1.5 + sp * 0.2;
        r.grounded = false;
      }
      if (r.grounded) continue;
      const half = r.mesh.userData.half || 0.15;
      r.vel.y -= 18 * dt;
      // horizontal move with wall bounce
      let nx = r.pos.x + r.vel.x * dt, nz = r.pos.z + r.vel.z * dt;
      if (C.isSolidAt(Math.round(nx), Math.round(r.pos.y), Math.round(r.pos.z))) { r.vel.x *= -0.4; nx = r.pos.x; }
      if (C.isSolidAt(Math.round(r.pos.x), Math.round(r.pos.y), Math.round(nz))) { r.vel.z *= -0.4; nz = r.pos.z; }
      r.pos.x = nx; r.pos.z = nz; r.pos.y += r.vel.y * dt;
      const fy = C.floorY(r.pos.x, r.pos.z, r.pos.y + 1) - 0.5 + half;
      if (r.pos.y <= fy) {
        r.pos.y = fy;
        if (r.vel.y < -3) r.vel.y *= -0.3; else r.vel.y = 0;
        const k = Math.pow(0.04, dt); r.vel.x *= k; r.vel.z *= k;   // rolling / sliding friction on the ground
        if (Math.hypot(r.vel.x, r.vel.z) < 0.15 && Math.abs(r.vel.y) < 0.3) { r.vel.set(0, 0, 0); r.grounded = true; }
      }
      const hs = Math.hypot(r.vel.x, r.vel.z);
      if (hs > 0.2) { r.mesh.rotation.z -= r.vel.x * dt * 3; r.mesh.rotation.x += r.vel.z * dt * 3; }
      if (r.pos.y < -15) r.dead = true;
    }
    for (let i = rub.length - 1; i >= 0; i--) if (rub[i].dead) { C.scene().remove(rub[i].mesh); rub.splice(i, 1); }
  }
  function vacHud(p) {
    const v = p.u15 && p.u15.vac; const wd = eqDef(p);
    if (!v || !wd || wd.type !== 'vacuum') return '';
    const cap = (wd.vacuum && wd.vacuum.capacity) || 12;
    return '<div>🧽 ' + v.items.length + '/' + cap + (v.on ? ' - sucking' : '') + '</div><div class="gx-bar"><b style="width:' + (v.items.length / cap * 100) + '%;background:#a78bfa"></b></div>' + (v.items.length ? '<div style="font-size:10px;opacity:.75">Circle: empty</div>' : '');
  }

  // ================================================================================================ LOCKED DOORS
  // meta.locked (default true), meta.props.lockMode = 'toggle' (connected switch) | 'password' | 'keyitem'
  function lockOf(d) {
    d.meta = d.meta || {}; const pr = (d.meta.props = d.meta.props || {});
    if (d.meta.locked === undefined) d.meta.locked = d.type === 'locked_door';   // only the locked door starts locked
    return { mode: pr.lockMode || 'keyitem', explicit: d.type === 'locked_door' || !!pr.lockMode, pass: String(pr.password || ''), keyItem: pr.keyItem || 'magic_key', pr };
  }
  function switchedLockedDoor(d, active) {
    const L = lockOf(d);
    if (L.pr.lockMode !== 'toggle') return false;      // only doors set to "unlocked by a connected switch"
    d.meta.locked = !active;
    if (d.meta.locked && d.meta.isOpen) { d.meta.isOpen = false; WorldEngine.setDoorOpenVisual?.(d, false); }
    window.SoundEngine?.playTone?.({ freq: active ? 620 : 300, duration: 0.1, type: 'square', gain: 0.07 });
    return true;
  }
  function hasKey(p, id) { return !!(window.InventoryEngine && InventoryEngine.count(p, id) > 0); }
  function doorMayOpen(p, d) {
    const L = lockOf(d);
    if (!d.meta.locked) {
      if (L.explicit && L.mode === 'keyitem' && !d.meta.isOpen && p && p.crouching && hasKey(p, L.keyItem)) { d.meta.locked = true; toast(p, '🔒 Locked with the key'); return false; }
      return true;
    }
    if (L.mode === 'toggle') { toast(p, '🔒 Locked - a switch somewhere controls this door'); return false; }
    if (L.mode === 'keyitem') {
      if (hasKey(p, L.keyItem)) { d.meta.locked = false; toast(p, '🔓 Unlocked with ' + L.keyItem.replace(/_/g, ' ')); window.SoundEngine?.playTone?.({ freq: 700, duration: 0.12, type: 'square', gain: 0.07 }); return false; }
      toast(p, '🔒 Locked - you need the ' + L.keyItem.replace(/_/g, ' ')); return false;
    }
    if (L.mode === 'password') {
      if (!L.pass) { d.meta.locked = false; return true; }
      codeDial(p, L.pass.length, 'Enter the password', (code) => {
        if (code.toUpperCase() === L.pass.toUpperCase()) { d.meta.locked = false; toast(p, '🔓 Correct'); window.SoundEngine?.playTone?.({ freq: 780, duration: 0.15, type: 'square', gain: 0.07 }); }
        else toast(p, '❌ Wrong password');
      });
      return false;
    }
    return true;
  }

  // A small dial for entering / setting a password with keyboard, mouse or pad (up/down = change, left/right = slot, Cross = OK, Circle = cancel)
  const DIAL_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let dial = null;
  function codeDial(p, len, title, done, initial) {
    closeDial();
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.6);font-family:ui-monospace,monospace;color:#e2e8f0';
    root.innerHTML = '<div style="background:#0f172a;border:1px solid #475569;border-radius:14px;padding:18px 22px;text-align:center"><div style="margin-bottom:10px;font-size:14px"></div><div class="slots" style="display:flex;gap:8px;justify-content:center"></div><div style="margin-top:10px;font-size:11px;opacity:.7">↑↓ change • ←→ slot • Enter / Cross OK • Esc / Circle cancel</div></div>';
    root.firstChild.firstChild.textContent = title;
    document.body.appendChild(root);
    const vals = Array.from({ length: len }, (_, i) => DIAL_CHARS.indexOf(String((initial || '')[i] || '0').toUpperCase()) >= 0 ? DIAL_CHARS.indexOf(String(initial[i]).toUpperCase()) : 0);
    dial = { root, vals, sel: 0, p, done, prev: {}, raf: 0 };
    p.uiOpen = true;
    const draw = () => {
      const s = root.querySelector('.slots'); s.innerHTML = '';
      vals.forEach((v, i) => { const e = document.createElement('div'); e.textContent = DIAL_CHARS[v]; e.style.cssText = 'width:38px;height:48px;line-height:48px;font-size:26px;border-radius:8px;border:2px solid ' + (i === dial.sel ? '#38bdf8' : '#475569') + ';background:#1e293b'; e.onclick = () => { dial.sel = i; draw(); }; e.onwheel = (ev) => { ev.preventDefault(); vals[i] = (vals[i] + (ev.deltaY > 0 ? 1 : -1) + DIAL_CHARS.length) % DIAL_CHARS.length; draw(); }; s.appendChild(e); });
    };
    dial.draw = draw; draw();
    dial.key = (e) => {
      const k = e.code;
      if (k === 'ArrowUp') vals[dial.sel] = (vals[dial.sel] + 1) % DIAL_CHARS.length;
      else if (k === 'ArrowDown') vals[dial.sel] = (vals[dial.sel] + DIAL_CHARS.length - 1) % DIAL_CHARS.length;
      else if (k === 'ArrowLeft') dial.sel = (dial.sel + len - 1) % len;
      else if (k === 'ArrowRight') dial.sel = (dial.sel + 1) % len;
      else if (k === 'Enter') return finishDial(true);
      else if (k === 'Escape') return finishDial(false);
      else if (/^(Digit|Key)/.test(k)) { const ch = e.key.toUpperCase(); const i = DIAL_CHARS.indexOf(ch); if (i >= 0) { vals[dial.sel] = i; dial.sel = Math.min(len - 1, dial.sel + 1); } }
      else return;
      e.preventDefault(); e.stopPropagation(); draw();
    };
    window.addEventListener('keydown', dial.key, true);
    const poll = () => {
      if (!dial) return;
      const g = C.pad(p);
      if (g) {
        const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed), edge = (i) => { const n = b(i), o = dial.prev[i]; dial.prev[i] = n; return n && !o; };
        if (edge(12)) { vals[dial.sel] = (vals[dial.sel] + 1) % DIAL_CHARS.length; draw(); }
        if (edge(13)) { vals[dial.sel] = (vals[dial.sel] + DIAL_CHARS.length - 1) % DIAL_CHARS.length; draw(); }
        if (edge(14)) { dial.sel = (dial.sel + len - 1) % len; draw(); }
        if (edge(15)) { dial.sel = (dial.sel + 1) % len; draw(); }
        if (edge(0)) return finishDial(true);
        if (edge(1)) return finishDial(false);
      }
      dial.raf = requestAnimationFrame(poll);
    };
    // ignore the button that opened the dial
    setTimeout(() => { if (dial) dial.raf = requestAnimationFrame(poll); }, 200);
  }
  function finishDial(ok) {
    if (!dial) return;
    const d = dial; const code = d.vals.map(v => DIAL_CHARS[v]).join('');
    closeDial();
    if (ok) d.done(code);
  }
  function closeDial() {
    if (!dial) return;
    window.removeEventListener('keydown', dial.key, true); cancelAnimationFrame(dial.raf);
    dial.root.remove(); if (dial.p) dial.p.uiOpen = false; dial = null;
  }

  // ================================================================================================ ABILITIES (accessories)
  // base abilities keep the game exactly as before; equipped accessories multiply / grant / remove them.
  // state.requireAbilityGear (Character menu > Abilities) makes climbing and swimming depend on accessories.
  function abilities(p) {
    const st = C ? C.state() : {};
    const a = { climb: !st.requireAbilityGear, swim: !st.requireAbilityGear, runSpeed: 1, jumpHeight: 1, luck: 0, maxHp: 0, jump: true, doublejump: true, autoclimb: false, groundpound: true, dive: true, dodge: true };
    if (window.Moves && p) Object.assign(a, Moves.presetFlags(p));   // the animal the player is set to
    const eq = p && p.accessories;
    if (eq && eq.length && window.InventoryEngine && InventoryEngine.item) {
      for (const id of eq) {
        const it = InventoryEngine.item(id); const ab = it && it.abilities; if (!ab) continue;
        for (const k of Object.keys(ab)) {
          if (typeof ab[k] === 'boolean') a[k] = ab[k];
          else if (k === 'runSpeed' || k === 'jumpHeight') a[k] *= Number(ab[k]) || 1;
          else a[k] = (Number(a[k]) || 0) + (Number(ab[k]) || 0);
        }
      }
    }
    return a;
  }
  const abCache = new WeakMap();
  function ab(p) {   // cached per 0.25s: movement code asks every frame
    const now = performance.now(); let c = abCache.get(p);
    if (!c || now - c.t > 250 || c.v !== (p.accVersion || 0)) { c = { t: now, v: p.accVersion || 0, a: abilities(p) }; abCache.set(p, c); }
    return c.a;
  }
  const can = (p, k) => !window.Moves?.sealed(k) && ab(p)[k] !== false;
  const mult = (p, k) => ab(p)[k] || 1;

  // ================================================================================================ per-frame entry points
  function press(p, wd) {
    if (!wd) return;
    const u = ud(p);
    switch (wd.type) {
      case 'xray': u.xray = !u.xray; toast(p, u.xray ? '🩻 X-ray ON' : 'X-ray OFF'); break;
      case 'turtle': turtlePress(p, wd); break;
      case 'tennis': if (!u.tennisCh) u.tennisCh = { t: 0, wd }; break;
      case 'mop': case 'towel': cleanPress(p, wd); break;
      case 'beachball': throwBeach(p, wd); break;
      case 'fishing': if (window.Fishing15) Fishing15.press(p, wd); break;
      case 'blueprint': if (window.Blueprint15) Blueprint15.press(p, wd); break;
      case 'camera': if (window.Camera15) Camera15.press(p, wd); break;
      case 'net': if (window.Net15) Net15.press(p, wd); break;
      case 'vacuum': break;   // held, handled in update
    }
  }
  function update(p, dt, wd, pad) {
    const u = ud(p);
    if (u.xray && !(wd && wd.type === 'xray')) u.xray = false;
    if (u.turtle) {
      if (p.hp <= 0 || p.dying) turtleCancel(p, '🐢 Programme stopped');
      else if (u.turtle.mode === 'rec') {
        if (!wd || wd.type !== 'turtle') turtleCancel(p, '🐢 Recording cancelled');
        else if (circleHeld(p, pad)) { if (!u.turtleCirc) { turtleCancel(p, '🐢 Recording cancelled - you have control'); u.turtleCirc = true; } }
      }
    }
    if (!circleHeld(p, pad)) u.turtleCirc = false;
    if (u.tennisCh) {
      if (!wd || wd.type !== 'tennis') u.tennisCh = null;
      else {
        const c = cfg(wd, 'tennis', { chargeTime: 1.2 });
        if (fireHeld(p, pad)) { u.tennisCh.t += dt; showThrow(p, wd, u.tennisCh.t / c.chargeTime); }
        else { throwTennis(p, wd, u.tennisCh.t / c.chargeTime); u.tennisCh = null; }
      }
    }
    if (u.clean) cleanUpdate(p, dt);
    if (wd && wd.type === 'hands') {   // Circle: put down the last rubbish picked up by hand
      const c = circleHeld(p, pad);
      if (c && !u.handDropHeld && (u.handRub && u.handRub.length)) handsDrop(p);
      u.handDropHeld = c;
    }
    if (wd && wd.type === 'vacuum') vacuumUpdate(p, dt, wd, pad);
    else if (u.vac && u.vac.on) u.vac.on = false;
    if (window.Fishing15) Fishing15.update(p, dt, wd, pad);
    if (window.Blueprint15) Blueprint15.update(p, dt, wd, pad);
    if (window.Camera15) Camera15.update(p, dt, wd, pad);
    if (window.Net15) Net15.update(p, dt, wd, pad);
  }
  function tick(dt) {
    tickBalls(dt);
    tickRubbish(dt);
    if (window.Fishing15) Fishing15.tick(dt);
    if (window.Blueprint15) Blueprint15.tick(dt);
    if (window.Camera15) Camera15.tick(dt);
  }
  // ================================================================================================ OXYGEN
  // 100 points. Under water (head submerged) it drains at 50/s for non swimmers and 10/s for swimmers; it refills in the air. At 0 you drown.
  function oxygen(p, dt, headUnder, canSwim) {
    const u = ud(p); if (u.o2 === undefined) u.o2 = 100;
    if (p.hp <= 0 || p.dying) { u.o2 = 100; return; }
    if (headUnder) {
      u.o2 = Math.max(0, u.o2 - (canSwim ? 10 : 50) * dt);
      if (u.o2 <= 0) { u.drownT = (u.drownT || 0) + dt; if (u.drownT >= 1) { u.drownT = 0; C.damagePlayer(p, 10, null, 0, 'Drowning', -1); } }
    } else { u.o2 = Math.min(100, u.o2 + 60 * dt); u.drownT = 0; }
  }
  function hud(p, wd) {
    let h = '';
    const u = p.u15;
    if (!u) return h;
    if (u.tennisCh && wd && wd.type === 'tennis') { const c = cfg(wd, 'tennis', { chargeTime: 1.2 }); h += '<div>🎾 charge</div><div class="gx-bar"><b style="width:' + clamp(u.tennisCh.t / c.chargeTime * 100, 0, 100) + '%;background:#d9f99d"></b></div>'; }
    // the oxygen meter is shown the whole time you are swimming (and until it has refilled after surfacing)
    if (u.o2 !== undefined && (p.inWater || u.o2 < 99.5)) h += '<div>🫧 oxygen ' + Math.ceil(u.o2) + (u.o2 < 30 ? ' - surface!' : '') + '</div><div class="gx-bar"><b style="width:' + u.o2 + '%;background:' + (u.o2 < 30 ? '#ef4444' : '#38bdf8') + '"></b></div>';
    if (u.turtle) h += turtleHud(p);
    h += vacHud(p);
    if (window.Fishing15) h += Fishing15.hud(p, wd);
    if (window.Blueprint15) h += Blueprint15.hud(p, wd);
    if (window.Camera15) h += Camera15.hud(p, wd);
    if (window.Net15) h += Net15.hud(p, wd);
    return h;
  }
  function wantsOverlay(p) {
    if (window.Camera15 && Camera15.wantsOverlay(p)) return true;
    const u = p.u15; return !!(u && ((u.o2 !== undefined && (p.inWater || u.o2 < 99.5)) || u.xray || u.turtle || u.tennisCh || (u.vac && (u.vac.items.length || u.vac.on)) || (u.fish && u.fish.state) || u.bpSite || u.bpPrev));
  }
  function xrayOn(p) { return !!(p.u15 && p.u15.xray); }
  function clearAll() {
    while (balls.length) removeBall(0);
    for (const r of rub) C.scene().remove(r.mesh); rub.length = 0; rubTiles.list.length = 0; rubTiles.t = 0;
    xr.mats = null;
    if (window.Fishing15) Fishing15.clear();
    if (window.Blueprint15) Blueprint15.clear();
    if (window.Camera15) Camera15.clear();
  }

  return { init, ready, press, update, tick, hud, wantsOverlay, xrayOn, beforeRender, afterRender, moveInput, hitCell, hitNear, hitRadius, meleeSwing,
    oxygen, shootBall, turtleTokens, handsPickup, explodeAt, nudgeAt, handsDrop, doorMayOpen, switchedLockedDoor, codeDial, can, mult, ab, abilities, clearAll, dropRubbish, isRubbishItem, balls, rub };
})();
