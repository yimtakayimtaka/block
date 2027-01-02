/* Possession (update 40). Square with the Possess tool: a red ring appears, the left stick moves it, it turns green over a creature that can be
 * possessed, Square takes it over. The body stays behind with a yellow ring and can be hurt. You move as the creature: only its abilities work.
 * Abilities: AnimalEngine def .possess, else BY_KIND below; a placed animal can override them (L3 on one of its path points). */
(function () {
  'use strict';
  const ABILITIES = ['walk', 'jump', 'climb', 'swim', 'shoot', 'push', 'switch', 'door', 'items'];
  const BASE = { can: ['walk', 'jump'], speed: 1, jump: 1, jumps: 1, strength: 1, waterOnly: false, possessable: true, shot: 'arrow' };
  const BY_KIND = {
    cow: { can: ['walk', 'jump', 'push', 'switch'], speed: 0.8, strength: 2 },
    sheep: { can: ['walk', 'jump', 'switch'], speed: 0.95 },
    chicken: { can: ['walk', 'jump'], speed: 0.9, jumps: 4, jump: 0.8 },
    frog: { can: ['walk', 'jump', 'swim', 'shoot'], speed: 0.8, jump: 2.2, shot: 'fire' },
    fish: { can: ['swim', 'switch'], speed: 1.3, waterOnly: true },
    monkey: { can: ['walk', 'jump', 'climb', 'switch', 'door', 'items'], speed: 1.35, jump: 1.4, jumps: 2 },
    elephant: { can: ['walk', 'push', 'switch', 'door'], speed: 0.6, strength: 3 },
    spider: { can: ['walk', 'climb'], speed: 1.1 }
  };
  function profileOf(a) {
    const def = (window.AnimalEngine && AnimalEngine.get(a.kind)) || {};
    const own = (a.waypoints && a.waypoints[0] && a.waypoints[0].possess) || null;
    return Object.assign({}, BASE, BY_KIND[a.kind] || {}, def.possess || {}, own || {});
  }
  const RADIUS = 7;
  let E = null;
  const sessions = new Map(), aim = new Map();   // player id -> ...

  const session = (p) => (p ? sessions.get(p.id) : null);
  const DEFAULT_RANGE = 30;   // blocks you may wander from your body (Possess weapon: possess.range)
  const rangeOf = () => { const w = window.WeaponEngine && WeaponEngine.get('possess_tool'); return Math.max(3, Number(w && w.possess && w.possess.range) || DEFAULT_RANGE); };
  const distanceOf = (p) => { const s = session(p); return s ? p.pos.distanceTo(s.body.pos) : 0; };

  // ---- the soul flying between body and creature: a glowing orb with a trail of rings, and a purple flash
  const fx = [];
  function flash() {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9970;background:radial-gradient(circle,rgba(167,139,250,.15) 20%,rgba(91,33,182,.85) 100%);opacity:1;transition:opacity .7s ease-out';
    document.body.appendChild(d); void d.offsetWidth; d.style.opacity = '0'; setTimeout(() => d.remove(), 800);
  }
  function transition(from, to) {
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshBasicMaterial({ color: 0xc4b5fd, transparent: true, opacity: 0.95, depthTest: false }));
    orb.position.copy(from); E.scene().add(orb);
    fx.push({ kind: 'orb', mesh: orb, scene: E.scene(), from: from.clone(), to: to.clone(), t: 0, life: 0.55, next: 0 });
    pulse(from); flash();
  }
  function pulse(at, small) {
    const m = ring(0xa78bfa, small ? 0.35 : 0.6); m.position.set(at.x, at.y + 0.1, at.z); E.scene().add(m);
    fx.push({ kind: 'ring', mesh: m, scene: E.scene(), t: 0, life: small ? 0.35 : 0.7, grow: small ? 1 : 3 });
  }
  function updateFx(dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i]; f.t += dt; const k = Math.min(1, f.t / f.life);
      if (f.kind === 'orb') {
        const e = k * k * (3 - 2 * k);
        f.mesh.position.set(f.from.x + (f.to.x - f.from.x) * e, f.from.y + (f.to.y - f.from.y) * e + 0.4 + Math.sin(e * Math.PI) * 1.4, f.from.z + (f.to.z - f.from.z) * e);
        f.next -= dt; if (f.next <= 0) { f.next = 0.06; pulse(f.mesh.position, true); }
      } else { f.mesh.scale.setScalar(1 + k * f.grow); f.mesh.material.opacity = 1 - k; }
      if (k >= 1) { f.scene.remove(f.mesh); fx.splice(i, 1); if (f.kind === 'orb') pulse(f.to); }
    }
  }
  // distance from your body, shown while you are away from it
  function meter(s, pid) {
    if (!s.hud) { s.hud = document.createElement('div'); s.hud.className = 'possess-distance'; s.hud.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:9960;pointer-events:none;padding:4px 12px;border-radius:999px;font:700 13px system-ui,sans-serif;background:rgba(15,23,42,.85);border:2px solid #a78bfa;color:#fff;white-space:nowrap'; s.hud.style.top = (70 + pid * 34) + 'px'; document.body.appendChild(s.hud); }
    const d = distanceOf(s.p), max = rangeOf(), near = d > max * 0.8;
    const text = '👻 ' + (E.players().length > 1 ? 'P' + (pid + 1) + ' ' : '') + Math.round(d) + ' / ' + max + ' blocks from your body' + (near ? ' - turn back!' : '');
    if (s.hud.textContent !== text) { s.hud.textContent = text; s.hud.style.borderColor = near ? '#ef4444' : '#a78bfa'; }
  }
  const can = (p, what) => { const s = session(p); if (!s || p.isClone) return true; return s.profile.can.includes(what); };
  const mult = (p, key) => { const s = session(p); if (!s || p.isClone) return 1; return key === 'runSpeed' ? s.profile.speed : key === 'jumpHeight' ? s.profile.jump : 1; };
  const aiming = (p) => !!(p && aim.has(p.id));
  const toast = (p, m) => E.toast(p, m);

  function ring(color, r) {
    const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.14, r, 28), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false }));
    m.rotation.x = -Math.PI / 2; return m;
  }
  function endAim(p) { const t = aim.get(p.id); if (t) { t.scene.remove(t.mesh); aim.delete(p.id); } }
  function press(p) {
    if (session(p)) { release(p, 'left'); return; }
    const t = aim.get(p.id);
    if (!t) {
      const mesh = ring(0xef4444, 0.75); E.scene().add(mesh);
      aim.set(p.id, { mesh, scene: E.scene(), x: p.pos.x, z: p.pos.z, target: null, prevCircle: true });
      toast(p, 'Possess: move the ring with the left stick - green means press Square. Circle cancels');
      return;
    }
    if (!t.target) { toast(p, 'Nothing to possess under the ring'); return; }
    const a = t.target; endAim(p); take(p, a);
  }
  function take(p, a) {
    const animals = E.animals(), i = animals.indexOf(a);
    if (i < 0) return false;
    const profile = profileOf(a);
    const bodyMesh = p.rig.root.clone(true);
    bodyMesh.position.copy(p.pos); bodyMesh.visible = true;
    const mark = ring(0xfacc15, 0.7); mark.position.set(p.pos.x, p.pos.y + 0.06, p.pos.z);
    E.scene().add(bodyMesh, mark);
    const body = { isBody: true, kind: 'body', ownerPid: p.id, hp: p.hp, maxHp: 100, pos: p.pos.clone(), vel: new THREE.Vector3(), waypoints: [], wpIndex: 0, mesh: bodyMesh, hitFlash: 0, speed: 0 };
    animals.splice(i, 1, body);
    const s = { p, a, profile, body, mark, scene: E.scene(), level: E.ctxName(), maxJumps: p.maxJumps, yaw: p.yaw, water: null };
    sessions.set(p.id, s);
    transition(p.pos, a.pos);
    a.possessedBy = p.id;
    p.possessing = true;
    p.pos.copy(a.pos); p.vel.set(0, 0, 0); p.hp = Math.max(1, Math.round(a.hp)); p.maxJumps = profile.jumps; p.peakAirY = p.pos.y;
    p.isClimbing = false; p.crouching = false;
    if (profile.waterOnly) s.water = p.pos.clone();
    E.burst('smoke', a.pos); E.sound('possess');
    toast(p, 'You are the ' + a.kind + ': ' + profile.can.join(', ') + ' - Triangle returns to your body');
    return true;
  }
  // reason: 'left' (by choice), 'creature' (creature destroyed), 'body' (your body destroyed), 'reset'
  function release(p, reason) {
    const s = session(p); if (!s) return;
    sessions.delete(p.id);
    if (s.hud) { s.hud.remove(); s.hud = null; }
    if (reason !== 'reset' && s.level === E.ctxName()) transition(p.pos, s.body.pos);
    p.possessing = false;
    const animals = E.animalsOf(s.level), i = animals.indexOf(s.body);
    if (i >= 0) animals.splice(i, 1);
    s.scene.remove(s.body.mesh, s.mark);
    const a = s.a; delete a.possessedBy;
    if (reason !== 'creature') { a.hp = Math.max(1, Math.min(a.maxHp || 100, p.hp)); a.pos.copy(p.pos); if (a.mesh) a.mesh.position.copy(a.pos); animals.push(a); }
    else { E.burst('smoke', a.pos); s.scene.remove(a.mesh); }
    p.maxJumps = s.maxJumps; p.pos.copy(s.body.pos); p.vel.set(0, 0, 0); p.yaw = s.yaw; p.peakAirY = p.pos.y; p.isClimbing = false;
    p.hp = Math.max(0, s.body.hp);
    if (reason === 'body') { p.hp = 0; E.killPlayer(p, 'Body destroyed while possessing'); toast(p, 'Your body was destroyed!'); }
    else if (reason === 'creature') toast(p, 'The ' + a.kind + ' was destroyed - back in your body');
    else if (reason === 'far') toast(p, 'Too far from your body - pulled back');
    else if (reason !== 'reset') toast(p, 'Back in your body');
  }
  // damage aimed at a possessing player lands on the creature. Returns true when handled here.
  function damage(p, amount) {
    const s = session(p); if (!s || p.isClone) return false;
    p.hp = Math.max(0, p.hp - amount); p.hitFlash = 0.25;
    if (p.hp <= 0) release(p, 'creature');
    return true;
  }
  // Square while possessing (when not using a weapon the creature may hold)
  function action(p) {
    const s = session(p); if (!s) return false;
    const eq = E.equipped(p);
    if (eq && eq.id !== 'possess_tool' && s.profile.can.includes('items')) return false;   // carry on with the normal weapon
    const fx = Math.sin(p.yaw || 0), fz = Math.cos(p.yaw || 0);
    if (s.profile.can.includes('door') && E.useDoor(p)) return true;
    if (s.profile.can.includes('switch')) for (const d of [0.8, 1.3]) for (const dy of [0, 1]) if (E.hitNear({ x: p.pos.x + fx * d, y: p.pos.y + dy, z: p.pos.z + fz * d }, p)) return true;
    if (s.profile.can.includes('shoot')) {
      if ((s.shotAt || 0) > performance.now() - 500) return true;
      s.shotAt = performance.now();
      E.creatureShot(p, s.profile.shot);
    } else toast(p, 'The ' + s.a.kind + ' can not do that');
    return true;
  }
  function update(dt) {
    updateFx(dt);
    for (const [pid, t] of aim) {
      const p = E.players().find(q => q.id === pid);
      if (!p) continue;
      const eq = E.equipped(p), circ = E.circleHeld(p);
      if (!eq || eq.id !== 'possess_tool' || !(p.hp > 0) || (circ && !t.prevCircle)) { endAim(p); p.hangCooldown = 0.2; continue; }
      t.prevCircle = circ;
      const st = E.stick(p), f = (E.walkForward || E.cameraForward)(p), r = { x: -f.z, z: f.x };
      t.x += (f.x * st.y + r.x * st.x) * 7 * dt; t.z += (f.z * st.y + r.z * st.x) * 7 * dt;
      const dx = t.x - p.pos.x, dz = t.z - p.pos.z, d = Math.hypot(dx, dz);
      if (d > RADIUS) { t.x = p.pos.x + dx * RADIUS / d; t.z = p.pos.z + dz * RADIUS / d; }
      let best = null, bd = 1.2;
      for (const a of E.animals()) {
        if (!a || a.isBody || !(a.hp > 0) || !a.pos || Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) > RADIUS + 0.5) continue;
        const k = Math.hypot(a.pos.x - t.x, a.pos.z - t.z);
        if (k < bd && !a.enemy && profileOf(a).possessable) { bd = k; best = a; }
      }
      t.target = best;
      const gx = best ? best.pos.x : t.x, gz = best ? best.pos.z : t.z;
      t.mesh.position.set(gx, (best ? best.pos.y : E.floorY(t.x, t.z, p.pos.y)) + 0.08, gz);
      t.mesh.material.color.setHex(best ? 0x22c55e : 0xef4444);
    }
    for (const [pid, s] of sessions) {
      if (s.level !== E.ctxName()) continue;
      const p = s.p;
      if (!E.players().includes(p)) { release(p, 'reset'); continue; }
      if (!E.animals().includes(s.body) || s.body.hp <= 0) { release(p, 'body'); continue; }
      if (p.dying || !(p.hp > 0) || p.pos.y < -5) { release(p, 'creature'); continue; }
      if (distanceOf(p) > rangeOf()) { release(p, 'far'); continue; }
      meter(s, pid);
      if (s.profile.waterOnly) {
        const inW = (v) => E.isLiquidAt(Math.round(v.x), Math.round(v.y), Math.round(v.z)) || E.isLiquidAt(Math.round(v.x), Math.round(v.y + 0.6), Math.round(v.z));
        if (inW(p.pos)) s.water.copy(p.pos); else { p.pos.copy(s.water); p.vel.set(0, 0, 0); }
      }
      const a = s.a, sp = Math.hypot(p.vel.x, p.vel.z);
      a.pos.copy(p.pos);
      if (a.mesh) { a.mesh.position.copy(p.pos); a.mesh.rotation.y = p.yaw; }
      if (a.actor) a.actor.update(dt, sp > 0.3 ? sp : 0);
    }
  }
  function reset() { for (const s of Array.from(sessions.values())) release(s.p, 'reset'); for (const id of Array.from(aim.keys())) endAim({ id }); for (const f of fx.splice(0)) f.scene.remove(f.mesh); }
  function init(env) { E = env; }
  window.PowerPossess = { init, press, update, reset, release, take, damage, action, can, mult, aiming, session, profileOf, distanceOf, rangeOf, ABILITIES };
})();
