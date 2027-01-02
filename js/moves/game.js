/* Movement abilities in the game: jump count, auto climb, dive, ground pound, dodge, boss displacement, lock-on.
 * Numbers and rules are in js/moves/model.js.  Settings: Character menu > Abilities > Moves, or query code "moves preset ant".
 * window.Moves */
(function () {
  'use strict';
  const M = window.MoveModel, OV = 'bf_moves_v1';
  let E = null, saved = {};
  try { saved = JSON.parse(localStorage.getItem(OV) || '{}') || {}; } catch (e) { saved = {}; }
  const fx = [];
  let marks = new Map();

  // ------------------------------------------------------------------ settings
  const cfg = (p) => M.norm(saved[(p && p.id) || 0]);
  function set(p, patch, replace) {
    const id = (p && p.id) || 0;
    saved[id] = replace ? patch : Object.assign({}, saved[id], patch);
    try { localStorage.setItem(OV, JSON.stringify(saved)); } catch (e) { /* ignore */ }
    if (p) p.accVersion = (p.accVersion || 0) + 1;   // ability cache
  }
  const flags = (p) => M.flagsOf(saved[(p && p.id) || 0], false);
  const presetFlags = (p) => cfg(p).flags;

  // ------------------------------------------------------------------ what a boss has blocked
  const sealed = (k) => !!(window.BossGame && BossGame.sealed && BossGame.sealed(k));
  function can(p, k) {
    if (sealed(k)) return false;
    const a = window.Extras15 && Extras15.ready() ? Extras15.ab(p) : flags(p);
    return a[k] !== false;
  }
  function jumps(p) {
    const a = window.Extras15 && Extras15.ready() ? Extras15.ab(p) : flags(p);
    return M.jumpsFor(saved[p.id], { jump: a.jump !== false && !sealed('jump'), doublejump: a.doublejump !== false && !sealed('doublejump') });
  }

  // ------------------------------------------------------------------ direction the player is pushing, in world terms
  function worldDir(p, f, r) {
    if (Math.hypot(f, r) < 0.25) return null;
    let x, z;
    if (window.ViewModes?.active()) [x, z] = ViewModes.mapMove(p, f, r);
    else {
      const mode = E && E.cameraMode();
      if (mode === 'overhead') { x = r; z = -f; }
      else if (mode === 'fps') { const s = Math.sin(p.yaw), c = Math.cos(p.yaw); x = s * f - c * r; z = c * f + s * r; }
      else { const o = typeof p.orbitYaw === 'number' ? p.orbitYaw : 0, s = Math.sin(o), c = Math.cos(o); x = -s * f + c * r; z = -c * f - s * r; }
    }
    const l = Math.hypot(x, z); return l > 0.01 ? { x: x / l, z: z / l } : null;
  }

  // ------------------------------------------------------------------ battle and lock-on
  const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  function targets(p) {
    if (!E) return [];
    return E.animals().filter(a => a && a.pos && a.hp > 0 && (a.boss || (a.enemy && flat(a.pos, p.pos) < 14))).sort((a, b) => flat(a.pos, p.pos) - flat(b.pos, p.pos));
  }
  const inBattle = (p) => targets(p).length > 0;
  function unlock(p, say) { if (!p._lock) return; p._lock = null; if (say) E.toast(p, 'Free movement'); }
  function toggleLock(p) {   // R2 in a battle.  false = not in a battle, R2 does its usual job
    if (!p) return false;
    if (p._lock) { unlock(p, true); return true; }
    const list = targets(p);
    if (!list.length) return false;
    if (!can(p, 'lockon')) { E.toast(p, '🔒 Lock-on is blocked'); return true; }
    p._lock = list[0]; E.toast(p, '🎯 Lock-on: move to circle it, R2 for free movement (flick right stick to change target)');
    return true;
  }
  function cycleTarget(p, dir) {
    const list = targets(p); if (list.length < 2) return;
    const at = (a) => Math.atan2(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
    const cur = at(p._lock), rel = (a) => { let d = at(a) - cur; d = Math.atan2(Math.sin(d), Math.cos(d)); return d; };
    const others = list.filter(a => a !== p._lock).sort((a, b) => rel(a) - rel(b));
    const right = others.filter(a => rel(a) < 0), left = others.filter(a => rel(a) > 0);
    p._lock = dir > 0 ? (right[right.length - 1] || others[others.length - 1]) : (left[0] || others[0]);
  }

  // ------------------------------------------------------------------ dodge
  function dodge(p) {   // Circle while moving.  false = not a dodge, Circle does its usual job
    if (!p || !E || E.isEdit() || p.dying || p.hp <= 0 || p.possessing) return false;
    if (p.isClimbing || p.nearClimbSurface || p.drivingCarId || p.ropeState || p.poleState || p.sw) return false;
    if (window.FightMode && FightMode.on()) return false;
    const d = p._intent; if (!d) return false;
    if (!can(p, 'dodge')) { if (sealed('dodge')) { E.toast(p, '🔒 Dodging is blocked'); return true; } return false; }
    if (!p.grounded && !p.inWater) return true;
    const now = performance.now() / 1000; if (p._dodge || now < (p._dodgeReady || 0)) return true;
    const c = cfg(p).dodge;
    p._dodge = Object.assign({ t: 0, dur: M.dodgeTime(c), dx: d.x, dz: d.z }, c);
    p._dodgeReady = now + p._dodge.dur + c.cooldown;
    if (c.style === 'jump' && !p.inWater) { p.vel.y = 7.5; p.grounded = false; p.jumpCount = 1; p.peakAirY = p.pos.y; }
    p.yaw = Math.atan2(d.x, d.z);
    window.SoundEngine?.playTone?.({ freq: 420, endFreq: 160, duration: 0.18, type: 'triangle', gain: 0.06 });
    return true;
  }
  const evades = (p, kind) => !!(p && p._dodge && M.evades(p._dodge, p._dodge.t, kind));

  // ------------------------------------------------------------------ crouch button: dive in water, ground pound in the air
  function crouchPressed(p) {
    if (!p || !E || p.possessing) return false;
    if (p.inWater) {
      if (!can(p, 'swim') || !can(p, 'dive')) { E.toast(p, sealed('dive') || sealed('swim') ? '🔒 Diving is blocked' : 'You cannot dive'); return true; }
      p.diving = !p.diving; E.toast(p, p.diving ? '🤿 Diving (crouch or jump to come up)' : 'Surfacing'); return true;
    }
    if (!p.grounded && !p.isClimbing && !p.drivingCarId && !p.ropeState && !p.poleState && p.pos.y - E.floorY(p.pos.x, p.pos.z) > 0.6 && can(p, 'groundpound')) {
      if (p._pound) return true;
      const c = cfg(p).pound;
      p._pound = { t: 0, strength: c.strength, radius: c.radius };
      p._dodge = null; p.jetpackActive = false; p.gliderOpen = false;
      return true;
    }
    return false;
  }
  function land(p) {
    const k = p._pound; p._pound = null;
    const dmg = M.poundDamage(k.strength), at = p.pos;
    ringFx(at, k.radius, 0xfbbf24);
    E.rumble?.(p, k.strength / 10);
    window.SoundEngine?.playTone?.({ freq: 110, endFreq: 30, duration: 0.3 + k.strength * 0.02, type: 'sawtooth', gain: 0.12 });
    for (const a of E.animals().slice()) {
      if (!a || !a.pos || !(a.hp > 0)) continue;
      const reach = k.radius + (a.boss ? a.boss.radius : 0.3), d = flat(a.pos, at);
      if (d > reach || Math.abs(a.pos.y - at.y) > 2.5) continue;
      if (a.boss) a.hitStomp = d < a.boss.radius + 1.2;   // coming down on top of it
      else if (d > 0.1) { const push = k.strength * 0.18 * (1 - d / (reach + 0.5)); a.pos.x += (a.pos.x - at.x) / d * push; a.pos.z += (a.pos.z - at.z) / d * push; }
      E.hurtAnimal(a, dmg, p);
      if (a.boss) a.hitStomp = false;
    }
    if (k.strength >= 6) {   // a heavy landing smashes breakable things standing round it
      const R = Math.ceil(k.radius), y = Math.round(at.y);
      for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
        const x = Math.round(at.x) + dx, z = Math.round(at.z) + dz, b = Math.hypot(dx, dz) <= k.radius && E.getBlock(x, y, z);
        if (b && E.breakable(b)) E.removeBlock(x, y, z);
      }
    }
  }
  function ringFx(at, radius, color) {
    if (!E) return;
    const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(at.x, at.y + 0.08, at.z); E.scene().add(m); fx.push({ mesh: m, t: 0, dur: 0.45, radius });
  }

  // ------------------------------------------------------------------ pushed somewhere by a boss
  function push(p, x, z, speed) {
    const d = Math.hypot(x - p.pos.x, z - p.pos.z); if (d < 0.3) return;
    unlockClimb(p); p._dodge = null; p._pound = null;
    p._push = { x, z, speed, t: 0, max: d / speed + 0.25 };
    p.vel.y = Math.max(p.vel.y, 4.5); p.grounded = false; p.peakAirY = p.pos.y;
  }
  function unlockClimb(p) { if (p.isClimbing) E.toggleClimb(p); }

  // ------------------------------------------------------------------ every frame, from the movement code
  // after the input is read
  function input(p, f, r) {
    p._input = { f, r };
    p._intent = p._lock ? lockDir(p, f, r) : worldDir(p, f, r);
    if (!p.possessing) p.maxJumps = jumps(p);
  }
  function lockDir(p, f, r) {
    if (Math.hypot(f, r) < 0.25) return null;
    const a = p._lock.pos, d = flat(a, p.pos) || 1, tx = (a.x - p.pos.x) / d, tz = (a.z - p.pos.z) / d;
    const x = tx * f - tz * r, z = tz * f + tx * r, l = Math.hypot(x, z) || 1;
    return { x: x / l, z: z / l };
  }
  // once the velocity for this frame is known, just before it is applied
  function physics(p, dt, pad) {
    if (p._lock) {
      const a = p._lock;
      if (p.hp <= 0 || p.dying || !E.animals().includes(a) || flat(a.pos, p.pos) > 30 || !can(p, 'lockon')) unlock(p, true);
      else {
        const stick = pad && pad.axes ? pad.axes[2] || 0 : 0;
        if (Math.abs(stick) > 0.8 && !p._flick) { p._flick = true; cycleTarget(p, stick > 0 ? 1 : -1); }
        else if (Math.abs(stick) < 0.4) p._flick = false;
        const t = p._lock.pos, dx = t.x - p.pos.x, dz = t.z - p.pos.z;
        if (Math.hypot(dx, dz) > 0.2) { p.yaw = Math.atan2(dx, dz); p.orbitYaw = Math.atan2(-dx, -dz); }
        if (p._intent && !window.ViewModes?.active()) { const s = Math.hypot(p.vel.x, p.vel.z); p.vel.x = p._intent.x * s; p.vel.z = p._intent.z * s; }
      }
    }
    if (p.isClimbing && sealed('climb')) unlockClimb(p);
    if (p._dodge) {
      const k = p._dodge; k.t += dt;
      p.vel.x = k.dx * k.speed; p.vel.z = k.dz * k.speed;
      if (p.inWater) p.vel.y *= 0.2;
      p.yaw = p._lock ? p.yaw : Math.atan2(k.dx, k.dz);
      if (k.t >= k.dur) { p._dodge = null; p.vel.x *= 0.3; p.vel.z *= 0.3; }
    }
    if (p._pound) {
      const k = p._pound; k.t += dt;
      if (p.inWater) p._pound = null;
      else if (k.t < 0.12) { p.vel.x = 0; p.vel.z = 0; p.vel.y = 0; }   // hang for a moment
      else { p.vel.x = 0; p.vel.z = 0; p.vel.y = -M.poundSpeed(k.strength); p.peakAirY = p.pos.y; }
    }
    if (p._push) {
      const k = p._push; k.t += dt;
      const dx = k.x - p.pos.x, dz = k.z - p.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.35 || k.t > k.max) { p._push = null; p.vel.x = 0; p.vel.z = 0; }
      else { const s = Math.min(k.speed, d / Math.max(dt, 0.001)); p.vel.x = dx / d * s; p.vel.z = dz / d * s; p.peakAirY = p.pos.y; }
    }
  }
  // after the player has moved: landing, auto climb
  function after(p, dt) {
    if (p._pound && (p.grounded || p.isClimbing)) { if (p.grounded) land(p); else p._pound = null; }
    if (p._wasClimbing && !p.isClimbing) p._noClimbT = 0.8;   // just let go: do not grab straight back on
    p._wasClimbing = !!p.isClimbing;
    if (p._noClimbT > 0) p._noClimbT -= dt;
    else if (!p.isClimbing && !p._dodge && !p._push && !p._pound && p._intent && p.nearClimbSurface && !p.possessing && can(p, 'autoclimb') && can(p, 'climb') &&
      (p._intent.x * p.nearClimbSurface.normalX + p._intent.z * p.nearClimbSurface.normalZ) > 0.6) E.toggleClimb(p);   // (the normal points into the wall)
  }

  // ------------------------------------------------------------------ drawing that is not tied to one player's physics
  function tick(dt) {
    if (!E) return;
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i]; f.t += dt; const k = f.t / f.dur;
      f.mesh.scale.set(0.2 + f.radius * Math.min(1, k), 0.2 + f.radius * Math.min(1, k), 1); f.mesh.material.opacity = Math.max(0, 0.9 * (1 - k));
      if (k >= 1) { E.scene().remove(f.mesh); f.mesh.geometry.dispose?.(); f.mesh.material.dispose?.(); fx.splice(i, 1); }
    }
    const seen = new Set();
    for (const p of E.players()) {
      if (!p) continue;
      const root = p.rig && p.rig.root;
      if (root) {
        const k = p._dodge;
        if (k) {
          const u = Math.min(1, k.t / k.dur);
          root.rotation.order = 'YXZ';
          if (k.style === 'roll') root.rotation.x = u * Math.PI * 2;
          else if (k.style === 'dash') root.rotation.x = 1.1;
          else if (k.style === 'duck') root.scale.y = 0.45;
          p._posed = true;
        } else if (p._posed) { root.rotation.x = 0; root.scale.y = 1; p._posed = false; }
      }
      if (p._lock && p._lock.pos) {
        seen.add(p.id);
        let m = marks.get(p.id);
        if (!m) { m = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.5, 4), new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false, transparent: true })); m.renderOrder = 999; m.rotation.x = Math.PI; E.scene().add(m); marks.set(p.id, m); }
        const a = p._lock; m.position.set(a.pos.x, a.pos.y + (a.boss ? a.boss.height : 1.4) + 0.5, a.pos.z); m.rotation.y += dt * 4;
      }
    }
    for (const [id, m] of marks) if (!seen.has(id)) { E.scene().remove(m); marks.delete(id); }
  }
  // a new level: nothing carries over
  function reset(p) { p._lock = null; p._dodge = null; p._pound = null; p._push = null; }

  // ------------------------------------------------------------------ settings screen (pad friendly)
  function openSettings(p) {
    if (!window.InventoryEngine) return false;
    const cur = () => cfg(p);
    const patch = (k, v) => set(p, { [k]: v });
    const num = (label, get, setv, key) => ({ t: 'num', label, get, set: setv, step: M.RANGE[key][0], min: M.RANGE[key][2], max: M.RANGE[key][3], dec: M.RANGE[key][0] < 1 ? (M.RANGE[key][0] < 0.1 ? 2 : 1) : 0 });
    return InventoryEngine.openProps(p, { title: 'Moves', rows: () => {
      const c = cur(), f = flags(p);
      const rows = [{ t: 'header', label: 'Animal' },
        { t: 'choice', label: 'Preset', options: Object.entries(M.PRESETS).map(([v, P]) => ({ v, l: P.icon + ' ' + P.label })), get: () => cur().preset, set: (v) => set(p, { preset: v }, true) },
        { t: 'header', label: 'Jump' }, num('Jumps in a row', () => cur().jumps, (v) => patch('jumps', v), 'jumps')];
      for (const [k, l] of Object.entries(M.FLAGS).concat(Object.entries(M.EXTRA_FLAGS)))
        rows.push({ t: 'toggle', label: l, get: () => flags(p)[k] !== false, set: (v) => set(p, { flags: Object.assign({}, (saved[p.id] || {}).flags, { [k]: v }) }) });
      rows.push({ t: 'header', label: 'Ground pound' },
        num('Strength (6 and up smashes crates)', () => cur().pound.strength, (v) => patch('pound', Object.assign({}, cur().pound, { strength: v })), 'strength'),
        num('Radius (tiles)', () => cur().pound.radius, (v) => patch('pound', Object.assign({}, cur().pound, { radius: v })), 'radius'),
        { t: 'header', label: 'Dodge' },
        { t: 'choice', label: 'Style', options: Object.entries(M.STYLES).map(([v, S]) => ({ v, l: S.label })), get: () => cur().dodge.style, set: (v) => patch('dodge', Object.assign({}, cur().dodge, { style: v })) });
      for (const k of ['speed', 'distance', 'cooldown']) rows.push(num({ speed: 'Speed', distance: 'Distance (tiles)', cooldown: 'Wait between (s)' }[k], () => cur().dodge[k], (v) => patch('dodge', Object.assign({}, cur().dodge, { [k]: v })), k));
      if (c.preset && f) rows.push({ t: 'info', label: 'Accessories can still add or remove abilities.' });
      return rows;
    } });
  }

  if (window.QLang) QLang.registerNamespace('moves', {
    category: 'moves', doc: 'Movement abilities: "moves preset ant", "moves jumps 3".', usage: ['moves preset <' + Object.keys(M.PRESETS).join('|') + '>', 'moves jumps <n>'], examples: ['moves preset spider', 'moves jumps 3'], queryWords: ['preset'],
    query(a) { const p = E && E.players()[0]; return p ? cfg(p).preset : ''; },
    command(a, op, v, ctx) {
      const p = (ctx && ctx.p) || (E && E.players()[0]), w = String(a[0] || '').toLowerCase(); if (!p) return 0;
      if (w === 'preset' && M.PRESETS[a[1]]) { set(p, { preset: a[1] }, true); return 1; }
      if (w === 'jumps') { set(p, { jumps: Number(a[1]) }); return 1; }
      return 0;
    }
  });

  window.Moves = { init(env) { E = env; }, cfg, set, flags, presetFlags, can, sealed, jumps, input, physics, after, tick, reset, dodge, evades, crouchPressed, toggleLock, unlock, inBattle, targets, push, openSettings };
})();
