'use strict';

// ---------------------------------------------------------------------------------------------------
// VIEW MODES  (state.viewMode)
//   classic  - the original camera modes (3rd person / FPS / top view / mouse)
//   side     - side scroller (Mario style). Move left/right, jump, fall. Depth (Z) is locked per level.
//   shooter  - bullet shooter. Top-down, the level auto-scrolls upwards (-Z), height (Y) is locked, no jumping.
//   iso      - isometric. Fixed 35.26 degree view, Q/E (P1) turn the view in 90 degree steps.
//   beltscroll - side-on beat 'em up (Streets of Rage style): move left/right AND up/down (depth) inside a lane band,
//              the camera keeps every player in view as they walk right.
//   fighter  - close-up 2.5D fighting game: camera zooms / pans so both fighters stay on screen (see fightmode.js).
//   cgi      - pre-rendered backgrounds: the level editor saves a fixed camera + baked images (see cgimode.js); the 3D
//              characters walk in front of them while the camera pans.
//
// Every mode works with 1 player, split screen (each window has its own camera) and shared screen
// (one camera that stretches / zooms out so that every player stays in view).
// All tunables are in CONFIG below.
// ---------------------------------------------------------------------------------------------------
window.ViewModes = (() => {
  const MODES = ['classic', 'side', 'shooter', 'iso', 'beltscroll', 'fighter', 'cgi'];
  const LABELS = { classic: 'Classic', side: 'Side Scroller', shooter: 'Bullet Shooter', iso: 'Isometric', beltscroll: 'Beat em up (side)', fighter: 'Fighter', cgi: 'CGI Scene' };

  const CONFIG = {
    side: {
      fov: 38,             // narrow FOV => nearly flat 2.5D look
      minDist: 13,         // closest the camera gets to the lane
      maxDist: 46,         // furthest the shared camera stretches
      margin: 3.0,         // blocks of breathing room around the players
      lookUp: 1.6,         // camera aims this far above the players' feet
      smooth: 7            // camera follow speed
    },
    shooter: {
      fov: 50,
      baseHalfDepth: 11,   // blocks visible above/below the scroll line at the base zoom
      scrollSpeed: 1.6,    // blocks per second the level scrolls upwards
      maxStretch: 1.9,     // shared screen: how far the camera can zoom out
      margin: 2.0,
      smooth: 6
    },
    beltscroll: {
      fov: 32, pitch: 0.30, minDist: 16, maxDist: 60, margin: 3.2, lookUp: 0.8, smooth: 6,
      yawSmooth: 9, laneDepth: 4   // blocks the players can walk up / down the screen (each side of the lane centre)
    },
    fighter: {
      fov: 30, minDist: 6.5, maxDist: 26, margin: 1.1, lookUp: 0.75, smooth: 8
    },
    cgi: { tetherRadius: 14 },
    iso: {
      fov: 22,
      pitch: 0.6155,       // atan(1/sqrt2) - true isometric elevation
      baseYaw: Math.PI / 4,
      minDist: 24,
      maxDist: 90,
      margin: 3.0,
      lookUp: 0.8,
      smooth: 6,
      yawSmooth: 9
    }
  };

  const _v = new THREE.Vector3();
  const _c = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _tmp = new THREE.Vector3();
  const _worldUp = new THREE.Vector3(0, 1, 0);

  let cgiFrozen = null;           // CGI mode without a baked scene: the camera stays where it was when the mode started (no player control)
  const rooms = new Map();        // roomName -> { scrollZ, mode }
  let lastTickMs = 0;

  function S() { return window.StateStore?.state; }

  // The mode that is actually in effect (menus, the editor and MouseMode always use the classic camera).
  function active() {
    const st = S();
    if (!st || !st.viewMode || st.viewMode === 'classic') return null;
    if (st.screen === 'menu') return null;
    if (st.screen === 'edit' && !st.isPreviewingEdit) return null;
    if (st.cameraMode === 'mouse') return null;
    return st.viewMode;
  }

  function setMode(mode) {
    const st = S();
    if (!MODES.includes(mode)) mode = 'classic';
    st.viewMode = mode;
    cgiFrozen = null;
    rooms.clear();
    for (const p of window.WorldEngine?.players || []) { if (p) p.vm = null; }
    if (mode !== 'classic' && st.cameraMode !== 'third') {
      // FPS / MouseMode make no sense here; leave pointer-lock and use the 3rd person camera settings.
      st.cameraMode = 'third';
      try { if (document.pointerLockElement) document.exitPointerLock(); } catch {}
    }
    return mode;
  }

  function cycle() {
    const cur = MODES.indexOf(S().viewMode || 'classic');
    return setMode(MODES[(cur + 1) % MODES.length]);
  }

  function isShared() {
    const st = S();
    return st.playerCount > 1 && st.localLayout === 'same';
  }

  function playersInRoom(room) {
    const st = S();
    return (window.WorldEngine?.players || []).slice(0, st.playerCount).filter(p => p && (p.roomName || 'frontier') === room);
  }

  // ---- iso view rotation (90 degree steps, P1 Q/E; in shared screen P1's step is used by everybody) ----
  function isoStepFor(player) {
    const ps = window.WorldEngine?.players || [];
    const owner = isShared() ? (ps[0] || player) : player;
    return (owner?.vmIsoStep | 0);
  }
  function isoYawFor(player) {
    return CONFIG.iso.baseYaw + isoStepFor(player) * Math.PI / 2;
  }

  // ---- movement mapping: returns world-space [dirX, dirZ] for stick/keys (nf = forward, nr = right) ----
  function mapMove(player, nf, nr) {
    const m = active();
    if (!m) return null;
    if (m === 'side' || m === 'fighter') return [nr, 0];
    if (m === 'shooter' || m === 'beltscroll') return [nr, -nf];
    if (m === 'cgi') {   // camera relative, using the baked camera's heading
      const yaw = (window.CgiMode && CgiMode.ready()) ? CgiMode.heading() : (cgiFrozen ? cgiFrozen.yaw : 0);     // direction the camera looks along (x,z)
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      return [fx * nf - fz * nr, fz * nf + fx * nr];
    }
    // iso: same convention as the 3rd person camera, but with the fixed (snapped) view yaw
    const yaw = isoYawFor(player);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    return [fx * nf + rx * nr, fz * nf + rz * nr];
  }

  function blocksAllJump() { return active() === 'shooter'; }

  // ---- per-player state ----
  function ensurePlayerState(p, mode) {
    const room = p.roomName || 'frontier';
    if (p.vm && p.vm.mode === mode && p.vm.room === room) return p.vm;
    const vm = { mode, room, lockZ: Math.round(p.pos.z), layerY: p.pos.y };
    if (mode === 'side' || mode === 'fighter' || mode === 'beltscroll') {
      const mates = playersInRoom(room);
      const first = mates.find(m => m !== p && m.vm && m.vm.mode === 'side' && m.vm.room === room);
      if (first) vm.lockZ = first.vm.lockZ;     // everybody shares one lane per level
    }
    p.vm = vm;
    return vm;
  }

  function roomState(room, mode) {
    let r = rooms.get(room);
    if (!r || r.mode !== mode) {
      const mates = playersInRoom(room);
      const avgZ = mates.length ? mates.reduce((a, p) => a + p.pos.z, 0) / mates.length : 0;
      r = { mode, scrollZ: avgZ };
      rooms.set(room, r);
    }
    return r;
  }

  // Advance the auto-scroll once per frame (call before the level simulation).
  function tick(dt) {
    if (window.CgiMode) CgiMode.perFrame();
    const m = active();
    if (m !== 'shooter') return;
    const st = S();
    const seen = new Set();
    for (const p of (window.WorldEngine?.players || []).slice(0, st.playerCount)) {
      if (!p) continue;
      const room = p.roomName || 'frontier';
      if (seen.has(room)) continue;
      seen.add(room);
      const r = roomState(room, 'shooter');
      const limit = (st.mapBounds?.minZ ?? -43) + CONFIG.shooter.baseHalfDepth;
      if (r.scrollZ > limit) r.scrollZ = Math.max(limit, r.scrollZ - CONFIG.shooter.scrollSpeed * dt);
    }
  }

  function preStep(p, dt) {
    const m = active();
    if (!m || !p) return;
    ensurePlayerState(p, m);
    if (m === 'iso') isoRotateInput(p);
  }

  const _isoKeyPrev = { q: false, e: false };
  function isoRotateInput(p) {
    if (p.id !== 0) return;
    const keys = window.InputEngine?.keysDown;
    if (!keys) return;
    const q = keys.has('KeyQ'), e = keys.has('KeyE');
    if (q && !_isoKeyPrev.q) p.vmIsoStep = (p.vmIsoStep | 0) + 1;
    if (e && !_isoKeyPrev.e) p.vmIsoStep = (p.vmIsoStep | 0) - 1;
    _isoKeyPrev.q = q; _isoKeyPrev.e = e;
  }

  // Applies the depth / layer constraints after physics has run.
  function postStep(p, dt) {
    const m = active();
    if (!m || !p || p.drivingCarId) return;
    const vm = ensurePlayerState(p, m);

    if (m === 'beltscroll') {
      const lim = CONFIG.beltscroll.laneDepth;
      if (Math.abs(p.pos.z - vm.lockZ) > lim + 3) vm.lockZ = Math.round(p.pos.z);      // teleport / respawn: new lane centre
      p.pos.z = Math.max(vm.lockZ - lim, Math.min(vm.lockZ + lim, p.pos.z));
      if (p.vel.z && ((p.pos.z <= vm.lockZ - lim && p.vel.z < 0) || (p.pos.z >= vm.lockZ + lim && p.vel.z > 0))) p.vel.z = 0;
    } else if (m === 'side' || m === 'fighter') {
      if (m === 'fighter' && window.FightMode) FightMode.post(p, dt);
      if (Math.abs(p.pos.z - vm.lockZ) > 0.01) {
        const jumped = Math.abs(p.pos.z - vm.lockZ) > 1.2;
        p.pos.z = vm.lockZ;
        if (jumped) settleOnGround(p);
      }
      p.vel.z = 0;
    } else if (m === 'shooter') {
      if (Math.abs(p.pos.y - vm.layerY) > 1.5) vm.layerY = p.pos.y;   // respawn / teleport: adopt the new layer
      p.pos.y = vm.layerY;
      p.vel.y = 0;
      p.peakAirY = p.pos.y;
      p.grounded = true;
      p.jumpCount = 0;
      p.yaw = Math.PI;                                                 // always facing up the screen (-Z)
    }
    if (p.rig?.root) { p.rig.root.position.copy(p.pos); p.rig.root.rotation.y = p.yaw; }
  }

  function settleOnGround(p) {
    const gx = Math.round(p.pos.x), gz = Math.round(p.pos.z);
    const y = window.WorldEngine?.findSurfaceY?.(gx, gz);
    if (typeof y === 'number' && isFinite(y) && y > -3 && Math.abs(y - p.pos.y) < 12) p.pos.y = y;
    p.vel.set(0, 0, 0);
  }

  // After every player has been simulated: keep the group together (shared screen) and inside the scroll window.
  function constrain() {
    const m = active();
    if (!m) return;
    const st = S();
    const byRoom = new Map();
    for (const p of (window.WorldEngine?.players || []).slice(0, st.playerCount)) {
      if (!p) continue;
      const room = p.roomName || 'frontier';
      if (!byRoom.has(room)) byRoom.set(room, []);
      byRoom.get(room).push(p);
    }
    for (const [room, list] of byRoom) {
      if (m === 'shooter') {
        const r = roomState(room, 'shooter');
        const cfg = CONFIG.shooter;
        const maxScale = isShared() ? cfg.maxStretch : 1;
        const hz = cfg.baseHalfDepth * maxScale - 1.2;
        for (const p of list) {
          p.pos.z = Math.max(r.scrollZ - hz, Math.min(r.scrollZ + hz, p.pos.z));
        }
        if (isShared()) tether(list, 'x', aspectGuess() * cfg.baseHalfDepth * maxScale * 2 - 2.4);
      } else if (isShared() && list.length > 1) {
        const c = CONFIG[m];
        if (m === 'cgi') { const r = c.tetherRadius * 2; tether(list, 'x', r); tether(list, 'z', r); continue; }
        const span = (c.maxDist * Math.tan(c.fov * Math.PI / 360)) * 2 - c.margin * 2;
        if (m === 'side' || m === 'fighter') {
          tether(list, 'x', span * aspectGuess());
          tether(list, 'y', span);
        } else if (m === 'beltscroll') {
          tether(list, 'x', span * aspectGuess() * 0.9);
        } else {
          tether(list, 'x', span * aspectGuess() * 0.8);
          tether(list, 'z', span * aspectGuess() * 0.8);
        }
      }
    }
  }

  function aspectGuess() { return Math.max(1, window.innerWidth / Math.max(1, window.innerHeight)); }

  // Keeps the spread of players on one axis below `limit` by pulling outliers toward the middle.
  function tether(list, axis, limit) {
    for (let pass = 0; pass < 2; pass++) {
      let lo = Infinity, hi = -Infinity;
      for (const p of list) { lo = Math.min(lo, p.pos[axis]); hi = Math.max(hi, p.pos[axis]); }
      if (hi - lo <= limit) return;
      const mid = (lo + hi) / 2, half = limit / 2;
      for (const p of list) p.pos[axis] = Math.max(mid - half, Math.min(mid + half, p.pos[axis]));
    }
  }

  // ---------------------------------------------------------------------------------------------------
  // Cameras
  // ---------------------------------------------------------------------------------------------------
  function resetCamera(cam) {
    if (!cam.userData.vmTouched) return;
    cam.userData.vmTouched = false;
    cam.up.set(0, 1, 0);
    if (cam.near !== 0.1) { cam.near = 0.1; cam.updateProjectionMatrix(); }
    cam.userData.vmState = null;
    cgiFrozen = null;
  }

  function setLens(cam, fov, aspect, near) {
    if (Math.abs(cam.fov - fov) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001 || Math.abs(cam.near - near) > 0.001) {
      cam.fov = fov; cam.aspect = aspect; cam.near = near;
      cam.updateProjectionMatrix();
    }
  }

  // Distance needed along `dir` for all `pts` to fit in the frustum (centred on their bounding box).
  function fitDistance(pts, centre, dir, up, fovDeg, aspect, margin) {
    _right.crossVectors(dir, up).normalize();
    _up.crossVectors(_right, dir).normalize();
    let halfW = 0, halfH = 0, depth = 0;
    for (const p of pts) {
      _tmp.copy(p).sub(centre);
      halfW = Math.max(halfW, Math.abs(_tmp.dot(_right)));
      halfH = Math.max(halfH, Math.abs(_tmp.dot(_up)));
      depth = Math.max(depth, Math.abs(_tmp.dot(dir)));
    }
    halfW += margin; halfH += margin;
    const t = Math.tan(fovDeg * Math.PI / 360);
    return Math.max(halfW / (t * aspect), halfH / t) + depth;
  }

  function bbox(pts) {
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of pts) { lo.min(p); hi.max(p); }
    return { lo, hi, centre: lo.clone().add(hi).multiplyScalar(0.5) };
  }

  function followTargets(player) {
    const list = isShared()
      ? playersInRoom(player.roomName || 'frontier')
      : [player];
    return list.length ? list : [player];
  }

  // opt (optional) = { mode, cfg, targets: [{pos}], st, lockZ, layerY, scrollZ } drives the maths without a real player / game state
  // (used by the view editor's preview window).
  function updateCamera(cam, player, aspect, opt) {
    const m = opt ? opt.mode : active();
    if (!m || (!player && !opt)) { if (cam) resetCamera(cam); return false; }
    if (!opt) ensurePlayerState(player, m);
    if (!opt) cam.userData.vmTouched = true;
    const now = performance.now();
    const st = opt ? opt.st : (cam.userData.vmState || (cam.userData.vmState = { t: now, fresh: true, mode: m }));
    if (st.mode !== m) { st.mode = m; st.fresh = true; }
    const dt = opt && opt.dt !== undefined ? opt.dt : Math.max(0, Math.min(0.1, (now - st.t) / 1000));
    st.t = now;
    const damp = (rate) => st.fresh ? 1 : 1 - Math.exp(-rate * dt);
    const targets = opt ? opt.targets : followTargets(player);
    const cfg = opt ? opt.cfg : CONFIG[m];
    const lockZ = opt ? (opt.lockZ || 0) : (player.vm ? player.vm.lockZ : 0);

    if (m === 'cgi') {
      if (window.CgiMode && CgiMode.ready()) {
        const ok = CgiMode.updateCamera(cam, targets, aspect, damp(6));
        st.fresh = false;
        return !!ok;
      }
      // no baked scene in this level: the camera is fixed (only the editor moves it) - keep the pose it had when the mode started
      if (!cgiFrozen) {
        const d = new THREE.Vector3(); cam.getWorldDirection(d);
        cgiFrozen = { pos: cam.position.clone(), quat: cam.quaternion.clone(), yaw: Math.atan2(d.x, d.z), fov: cam.fov };
      }
      cam.position.copy(cgiFrozen.pos); cam.quaternion.copy(cgiFrozen.quat); cam.up.set(0, 1, 0);
      setLens(cam, cgiFrozen.fov, aspect, 0.1);
      st.fresh = false;
      return true;
    }
    if (m === 'side' || m === 'fighter') {
      const pts = targets.map(t => new THREE.Vector3(t.pos.x, t.pos.y + 0.9, lockZ));
      const bb = bbox(pts);
      _dir.set(0, 0, -1);
      const need = fitDistance(pts, bb.centre, _dir, _worldUp, cfg.fov, aspect, cfg.margin);
      const dist = Math.max(cfg.minDist, Math.min(cfg.maxDist, need));
      const k = damp(cfg.smooth);
      st.cx = st.cx === undefined ? bb.centre.x : st.cx + (bb.centre.x - st.cx) * k;
      st.cy = st.cy === undefined ? bb.centre.y : st.cy + (bb.centre.y - st.cy) * k;
      st.dist = st.dist === undefined ? dist : st.dist + (dist - st.dist) * k;
      cam.up.set(0, 1, 0);
      // Horizontal camera (no pitch) so the near plane is a clean slice in front of the lane.
      cam.position.set(st.cx, st.cy + cfg.lookUp, lockZ + st.dist);
      cam.lookAt(st.cx, st.cy + cfg.lookUp, lockZ);
      // Clip everything between the camera and the front face of the lane (foreground blocks would hide the players).
      setLens(cam, cfg.fov, aspect, Math.max(0.1, st.dist - 0.52));
    } else if (m === 'shooter') {
      const room = opt ? '' : (player.roomName || 'frontier');
      const r = opt ? { scrollZ: opt.scrollZ || 0 } : roomState(room, 'shooter');
      const layerY = opt ? (opt.layerY || 0) : player.vm.layerY;
      const base = cfg.baseHalfDepth;
      const pts = targets.map(t => new THREE.Vector3(t.pos.x, layerY, t.pos.z));
      // Always keep the scroll window itself in frame, so the camera only ever stretches, never shrinks below it.
      pts.push(new THREE.Vector3(pts[0].x, layerY, r.scrollZ - base), new THREE.Vector3(pts[0].x, layerY, r.scrollZ + base));
      const bb = bbox(pts);
      _dir.set(0, -1, 0);
      const up = new THREE.Vector3(0, 0, -1);
      const t = Math.tan(cfg.fov * Math.PI / 360);
      const baseDist = base / t;
      const need = fitDistance(pts, bb.centre, _dir, up, cfg.fov, aspect, cfg.margin);
      const maxDist = baseDist * (isShared() ? cfg.maxStretch : 1);
      const dist = Math.max(baseDist, Math.min(maxDist, need));
      const k = damp(cfg.smooth);
      const tx = bb.centre.x;
      st.cx = st.cx === undefined ? tx : st.cx + (tx - st.cx) * k;
      // the Z centre follows the scroll line (and the bounding box when players push beyond it)
      const tz = (bb.lo.z + bb.hi.z) / 2;
      st.cz = st.cz === undefined ? tz : st.cz + (tz - st.cz) * k;
      st.dist = st.dist === undefined ? dist : st.dist + (dist - st.dist) * k;
      cam.up.copy(up);
      cam.position.set(st.cx, layerY + st.dist, st.cz);
      cam.lookAt(st.cx, layerY, st.cz);
      setLens(cam, cfg.fov, aspect, 0.1);
    } else { // iso / beltscroll
      const pts = targets.map(t => new THREE.Vector3(t.pos.x, t.pos.y + 0.9, t.pos.z));
      const bb = bbox(pts);
      const targetYaw = m === 'beltscroll' ? 0 : (opt ? cfg.baseYaw : isoYawFor(player));
      if (st.yaw === undefined) st.yaw = targetYaw;
      const dYaw = Math.atan2(Math.sin(targetYaw - st.yaw), Math.cos(targetYaw - st.yaw));
      st.yaw += dYaw * damp(cfg.yawSmooth);
      const cp = Math.cos(cfg.pitch), sp = Math.sin(cfg.pitch);
      // direction the camera looks (from camera toward the targets)
      _dir.set(-Math.sin(st.yaw) * cp, -sp, -Math.cos(st.yaw) * cp).normalize();
      const need = fitDistance(pts, bb.centre, _dir, _worldUp, cfg.fov, aspect, cfg.margin);
      const dist = Math.max(cfg.minDist, Math.min(cfg.maxDist, need));
      const k = damp(cfg.smooth);
      st.cx = st.cx === undefined ? bb.centre.x : st.cx + (bb.centre.x - st.cx) * k;
      st.cy = st.cy === undefined ? bb.centre.y : st.cy + (bb.centre.y - st.cy) * k;
      st.cz = st.cz === undefined ? bb.centre.z : st.cz + (bb.centre.z - st.cz) * k;
      st.dist = st.dist === undefined ? dist : st.dist + (dist - st.dist) * k;
      cam.up.set(0, 1, 0);
      cam.position.set(st.cx - _dir.x * st.dist, st.cy + cfg.lookUp - _dir.y * st.dist, st.cz - _dir.z * st.dist);
      cam.lookAt(st.cx, st.cy + cfg.lookUp, st.cz);
      setLens(cam, cfg.fov, aspect, 0.1);
      if (player) player.orbitYaw = st.yaw;   // keeps anything that reads the 3rd person camera yaw in step
    }
    st.fresh = false;
    // safety net: a non-finite camera (NaN from a bad number anywhere above) renders nothing at all - drop the state and use the classic camera instead
    const q = cam.position;
    if (!(isFinite(q.x) && isFinite(q.y) && isFinite(q.z) && isFinite(cam.near) && isFinite(cam.fov))) {
      cam.userData.vmState = null; cam.near = 0.1; cam.fov = 62; cam.updateProjectionMatrix(); cam.up.set(0, 1, 0);
      console.warn('ViewModes: camera went non-finite in mode ' + m + ', using the classic camera for this frame');
      return false;
    }
    return true;
  }

  return {
    MODES, LABELS, CONFIG,
    active, setMode, cycle, label: () => LABELS[S()?.viewMode || 'classic'] || 'Classic',
    mapMove, blocksAllJump, tick, preStep, postStep, constrain, updateCamera, resetCamera,
    isoYawFor, DEFAULTS: JSON.parse(JSON.stringify(CONFIG)),
    getScrollZ: (room = 'frontier') => rooms.get(room)?.scrollZ ?? null
  };
})();
