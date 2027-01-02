// vrview.js - VR view (WebXR, built for Meta Quest 3S).
// It is the FPS view with the headset on top: the player stays in 'fps' camera mode, the left stick walks,
// the right stick turns, and whatever the head does is added to where the player looks and aims.
(function () {
  'use strict';

  const KEY = 'bf3d_vr_v1';
  const DEFAULTS = { turn: 'smooth', snapDeg: 30, stickPitch: true, sharpness: 1, showHud: true };
  const PITCH_LIMIT = 1.38;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  function loadCfg() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* first run */ }
    return Object.assign({}, DEFAULTS, raw || {});
  }
  let cfg = loadCfg();
  function saveCfg() { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* storage unavailable */ } }

  // ---------------------------------------------------------------- maths (no browser needed)
  // Head orientation quaternion -> yaw (turn left is positive) and pitch (up is positive).
  function headAngles(q, prevYaw = 0) {
    const { x, y, z, w } = q;
    const fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y));
    let yaw;
    if (Math.hypot(fx, fz) > 0.35) yaw = Math.atan2(-fx, -fz);
    else {
      // looking nearly straight up or down: take the heading from the top of the head instead
      const ux = 2 * (x * y - w * z), uz = 2 * (y * z + w * x), s = fy > 0 ? -1 : 1;
      yaw = Math.hypot(ux, uz) > 1e-4 ? Math.atan2(-ux * s, -uz * s) : prevYaw;
    }
    return { yaw, pitch: Math.asin(clamp(fy, -1, 1)) };
  }

  // Adds head movement on top of whatever the sticks did to player.yaw / player.pitch since last frame.
  // `s` remembers { headYaw, stickPitch, applied } between frames.
  function applyHead(s, player, head, stickPitchOn = true) {
    if (s.headYaw === null) {
      s.headYaw = head.yaw; s.stickPitch = 0; s.applied = player.pitch = clamp(head.pitch, -PITCH_LIMIT, PITCH_LIMIT);
      return;
    }
    player.yaw += wrap(head.yaw - s.headYaw);
    s.headYaw = head.yaw;
    const moved = (player.pitch || 0) - s.applied;
    if (!stickPitchOn || Math.abs(moved) > 0.5) s.stickPitch = 0;   // a big jump is the game resetting the view
    else s.stickPitch = clamp(s.stickPitch + moved, -PITCH_LIMIT, PITCH_LIMIT);
    s.applied = player.pitch = clamp(s.stickPitch + head.pitch, -PITCH_LIMIT, PITCH_LIMIT);
  }

  // Touch controllers -> one "standard" gamepad, so every part of the game that reads a pad keeps working.
  function buildPad(sources, controls, opts = {}) {
    const hands = {};
    for (const src of sources || []) if (src.gamepad && (src.handedness === 'left' || src.handedness === 'right')) hands[src.handedness] = src.gamepad;
    if (!hands.left && !hands.right) return null;
    const off = () => ({ pressed: false, touched: false, value: 0 });
    const buttons = Array.from({ length: 17 }, off);
    const put = (index, hand, xrButton) => {
      const b = hands[hand]?.buttons?.[xrButton];
      if (typeof index !== 'number' || !buttons[index] || !b) return;
      if (b.pressed || b.value > buttons[index].value) buttons[index] = { pressed: !!b.pressed || buttons[index].pressed, touched: true, value: b.value || (b.pressed ? 1 : 0) };
    };
    const bind = (name, fallback) => (typeof controls?.[name]?.padBtn === 'number' ? controls[name].padBtn : fallback);
    put(bind('useAction', 2), 'right', 0);   // right trigger: use / attack
    put(bind('jump', 0), 'right', 4);        // A: jump
    put(bind('climb', 1), 'right', 5);       // B: climb / back
    put(bind('placeItem', 3), 'left', 0);    // left trigger: place
    put(bind('prevItem', 4), 'left', 1);     // left grip
    put(bind('nextItem', 5), 'right', 1);    // right grip
    put(bind('kickBlock', 6), 'left', 4);    // X
    put(bind('pickupDrop', 7), 'left', 5);   // Y
    put(10, 'left', 3);                      // left stick click (crouch)
    put(11, 'right', 3);                     // right stick click
    const axis = (hand, i) => { const a = hands[hand]?.axes; return (a && a[a.length >= 4 ? i : i - 2]) || 0; };   // some report only the two stick axes
    const axes = [axis('left', 2), axis('left', 3), axis('right', 2), axis('right', 3)];
    if (opts.snap) axes[2] = 0;
    if (opts.stickPitch === false) axes[3] = 0;
    const acts = [hands.left, hands.right].map((h) => h?.hapticActuators?.[0]).filter((a) => a && a.pulse);
    const pulse = (strength, ms) => { acts.forEach((a) => { try { a.pulse(clamp(strength, 0, 1), ms); } catch (e) { /* no rumble */ } }); return Promise.resolve(true); };
    return {
      index: 0, id: 'VR Touch controllers', mapping: 'standard', connected: true, timestamp: opts.now || 0, axes, buttons,
      vibrationActuator: { playEffect: (type, p = {}) => pulse(Math.max(p.strongMagnitude || 0, p.weakMagnitude || 0), p.duration || 100) },
      hapticActuators: [{ pulse }]
    };
  }

  // whichever stick is pushed further wins, and a button counts from either pad
  function joinPads(vr, usb) {
    const axes = vr.axes.map((v, i) => (Math.abs(usb.axes[i] || 0) > Math.abs(v) ? usb.axes[i] : v));
    const buttons = vr.buttons.map((b, i) => (usb.buttons[i] && (usb.buttons[i].pressed || usb.buttons[i].value > b.value) ? usb.buttons[i] : b));
    return Object.assign({}, vr, { axes, buttons });
  }

  // ---------------------------------------------------------------- session
  let session = null, starting = false, rig = null;
  let restore = [];
  const head = { headYaw: null, stickPitch: 0, applied: 0 };
  let pose = { yaw: 0, pitch: 0, pos: { x: 0, y: 0, z: 0 } };
  let centre = null;              // headset position that counts as the player's eyes
  let cineBase = 0, wasPlayerView = false;
  let drew = false, snapHeld = false, holdExit = 0, holdCentre = 0, lastT = 0;
  let message = { text: '', until: 0 };

  const state = () => window.StateStore.state;
  const player = () => window.WorldEngine.players[0];
  const toastNow = (t) => window.UIEngine?.showToast?.(t);

  function toast(text, ms = 3500) { if (session) message = { text: String(text || ''), until: performance.now() + ms }; }

  async function supported() {
    try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-vr')); } catch (e) { return false; }
  }

  async function enter() {
    if (session || starting) return false;
    if (!navigator.xr) {
      toastNow(window.isSecureContext === false ? 'VR needs https:// or localhost - see the README' : 'This browser has no VR support. Open the game in the headset browser.');
      return false;
    }
    starting = true;
    let s;
    try {
      s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    } catch (e) {
      starting = false;
      toastNow('Could not start VR: ' + (e && e.message ? e.message : 'no headset found'));
      return false;
    }
    try { await begin(s); }
    catch (e) {
      console.warn('VR start failed', e);
      try { await s.end(); } catch (err) { /* already ended */ }
      finish();
      toastNow('Could not start VR: ' + e.message);
      return false;
    } finally { starting = false; }
    return true;
  }

  async function begin(s) {
    const W = window.WorldEngine, renderer = W.renderer, st = state();
    session = s; restore = []; centre = null; wasPlayerView = false; message = { text: '', until: 0 };
    head.headYaw = null; snapHeld = false; holdExit = holdCentre = 0; lastT = 0;
    s.addEventListener('end', finish);

    if (st.screen === 'menu') document.getElementById('menu-btn-play')?.click();
    if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { /* not locked */ } }
    for (const id of ['modal-controls', 'modal-world']) window.UIEngine?.closeModal?.(id);
    const cameraBefore = st.cameraMode;
    st.cameraMode = 'fps';
    window.UIEngine?.syncCameraModeLabel?.();
    restore.push(() => { state().cameraMode = cameraBefore; window.UIEngine?.syncCameraModeLabel?.(); window.UIEngine?.updatePointerLockHint?.(); });

    buildRig();
    // the first person arm and tool hang off the game camera; hang them off the headset camera for now
    const carried = [...W.camera.children];
    carried.forEach((c) => rig.camera.add(c));
    restore.push(() => carried.forEach((c) => W.camera.add(c)));

    // controllers
    const realPads = navigator.getGamepads;
    const hadOwn = Object.prototype.hasOwnProperty.call(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true, writable: true,
      value: () => {
        const p = session && buildPad(session.inputSources, state().controls, { snap: cfg.turn === 'snap', stickPitch: cfg.stickPitch, now: performance.now() });
        // an ordinary pad plugged into the headset works alongside the controllers
        const extra = Array.from(realPads.call(navigator) || []).find((g) => g && g.id !== 'VR Touch controllers' && g.mapping !== 'xr-standard');
        if (p && extra) return [joinPads(p, extra)];
        return p ? [p] : extra ? [extra] : [];
      }
    });
    restore.push(() => { if (hadOwn) navigator.getGamepads = realPads; else delete navigator.getGamepads; });

    // whichever camera the game draws the world with (player, menu, cut scene ...) is shown through the headset
    const draw = renderer.render;
    renderer.render = function (scene, cam) {
      if (scene === W.scene && !renderer.getRenderTarget?.()) {
        drew = true;
        return draw.call(renderer, scene, place(cam));
      }
      const was = renderer.xr.enabled;
      renderer.xr.enabled = false;
      try { return draw.call(renderer, scene, cam); } finally { renderer.xr.enabled = was; }
    };
    restore.push(() => { renderer.render = draw; });

    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    renderer.xr.setFramebufferScaleFactor?.(cfg.sharpness);
    await renderer.xr.setSession(s);
    renderer.setAnimationLoop(frame);
    toast('Hold both thumbsticks in to leave VR. Hold the right stick in to re-centre.', 8000);
  }

  function finish() {
    if (!session) return;
    session = null;
    const renderer = window.WorldEngine.renderer;
    try { renderer.setAnimationLoop(null); } catch (e) { /* older renderer */ }
    renderer.xr.enabled = false;
    while (restore.length) { try { restore.pop()(); } catch (e) { console.warn('VR restore', e); } }
    if (rig) window.WorldEngine.scene.remove(rig.yaw);
    try { renderer.setSize(window.innerWidth, window.innerHeight); window.WorldEngine.updateRendererPixelRatio?.(); } catch (e) { /* keep size */ }
  }

  function exit() { if (session) session.end().catch(finish); }

  // ---------------------------------------------------------------- camera rig
  function buildRig() {
    if (!rig) {
      const yaw = new THREE.Group(), tilt = new THREE.Group(), offset = new THREE.Group();
      const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 220);
      yaw.add(tilt); tilt.add(offset); offset.add(camera);
      rig = { yaw, tilt, offset, camera, hud: null };
      buildHud();
    }
    window.WorldEngine.scene.add(rig.yaw);
  }

  // Put the rig where the flat camera `cam` is. In play the direction comes from the player (sticks + head);
  // for any other camera (menu orbit, cut scene) it starts facing that camera's way and the head is free.
  function place(cam) {
    if (!rig || cam === rig.camera) return cam;
    const st = state(), p = player();
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    const camYaw = Math.atan2(dir.x, dir.z);
    const playerView = !!(p && st.screen !== 'menu' && st.cameraMode === 'fps' && !window.CutScenes?.current && Math.abs(wrap(camYaw - p.yaw)) < 0.6);
    let turn, tip;
    if (playerView) {
      turn = p.yaw + Math.PI - pose.yaw;
      tip = head.stickPitch + ((p.pitch || 0) - head.applied);
    } else {
      if (wasPlayerView || !drew) cineBase = pose.yaw;
      turn = camYaw + Math.PI - cineBase;
      tip = 0;
    }
    wasPlayerView = playerView;
    cam.getWorldPosition(rig.yaw.position);
    rig.yaw.rotation.set(0, turn, 0);
    rig.tilt.rotation.set(clamp(tip, -PITCH_LIMIT, PITCH_LIMIT), 0, 0);
    if (centre) rig.offset.position.set(-centre.x, -centre.y, -centre.z);
    rig.yaw.updateMatrixWorld(true);
    if (rig.hud) rig.hud.cross.visible = playerView;
    return rig.camera;
  }

  // ---------------------------------------------------------------- in-headset text (HTML cannot be seen in VR)
  function buildHud() {
    const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 256;
    const g = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    const flat = (opts) => new THREE.MeshBasicMaterial(Object.assign({ transparent: true, depthTest: false, depthWrite: false, fog: false }, opts));
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.225), flat({ map: tex }));
    panel.position.set(0, -0.36, -1.15); panel.renderOrder = 999;
    const cross = new THREE.Mesh(new THREE.RingGeometry(0.010, 0.015, 24), flat({ color: 0xffffff, opacity: 0.85 }));
    cross.position.set(0, 0, -1.6); cross.renderOrder = 999;
    rig.camera.add(panel); rig.camera.add(cross);
    rig.hud = { canvas, g, tex, panel, cross, last: '', next: 0 };
  }

  function hudLines() {
    const st = state(), p = player(), now = performance.now();
    const lines = [];
    if (p && st.screen !== 'menu') {
      let item = '';
      try { const it = window.GameplayEngine?.getEquippedItemForPlayer?.(p); if (it) item = `${it.icon || ''} ${it.name}`; } catch (e) { /* none */ }
      lines.push(`HP ${Math.round(p.hp)}    ${item}    Points ${p.points || 0}`);
    }
    const blocked = window.InputEngine?.isAnyModalOpen?.() || p?.uiOpen || window.LevelPaint?.isOpen?.() || window.MusicEditor?.isOpen?.() || window.SceneEditor?.isOpen?.() || window.Cooking?.active?.() || window.Washing?.active?.();
    if (blocked) lines.push('A menu is open on the flat screen. Press B, or hold both sticks to leave VR.');
    if (message.text && now < message.until) lines.push(message.text);
    return lines;
  }

  function drawHud(now) {
    const h = rig.hud; if (!h) return;
    h.panel.visible = cfg.showHud;
    if (now < h.next) return;
    h.next = now + 200;
    const lines = hudLines(), key = lines.join('\n');
    if (key === h.last) return;
    h.last = key;
    const g = h.g; if (!g) return;
    g.clearRect(0, 0, 1024, 256);
    g.textAlign = 'center'; g.font = '700 34px system-ui, sans-serif';
    let y = 44;
    for (const line of lines) {
      const words = line.split(' '); let row = '';
      const flush = () => {
        if (!row) return;
        const w = Math.min(1010, g.measureText(row).width + 28);
        g.fillStyle = 'rgba(2,6,23,0.72)'; g.fillRect(512 - w / 2, y - 34, w, 46);
        g.fillStyle = '#f8fafc'; g.fillText(row, 512, y); y += 50; row = '';
      };
      for (const word of words) {
        if (row && g.measureText(row + ' ' + word).width > 960) flush();
        row = row ? row + ' ' + word : word;
      }
      flush();
    }
    h.tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- every headset frame
  function frame(time, xrFrame) {
    if (!session || !xrFrame) return;
    const renderer = window.WorldEngine.renderer;
    const space = renderer.xr.getReferenceSpace();
    const viewer = space && xrFrame.getViewerPose(space);
    const dt = lastT ? Math.min(0.1, (time - lastT) / 1000) : 0;
    lastT = time;
    const st = state(), p = player();
    if (st.cameraMode !== 'fps') { st.cameraMode = 'fps'; window.UIEngine?.syncCameraModeLabel?.(); }

    if (viewer) {
      const a = headAngles(viewer.transform.orientation, pose.yaw), o = viewer.transform.position;
      pose = { yaw: a.yaw, pitch: a.pitch, pos: { x: o.x, y: o.y, z: o.z } };
      if (!centre) centre = { x: o.x, y: o.y, z: o.z };
      if (p && st.screen !== 'menu' && !window.CutScenes?.current) applyHead(head, p, a, cfg.stickPitch);
      else head.headYaw = null;
    }
    gestures(dt, p);

    drew = false;
    window.GameLoop.step(time);
    // screens such as the Level Painter skip the 3D draw; keep the headset showing the world rather than freezing
    if (session && !drew) renderer.render(window.WorldEngine.scene, window.WorldEngine.camera);
    if (session && rig) drawHud(time);
  }

  function gestures(dt, p) {
    const hands = {};
    for (const src of session.inputSources) if (src.gamepad) hands[src.handedness] = src.gamepad;
    const down = (hand, i) => !!hands[hand]?.buttons?.[i]?.pressed;

    holdExit = down('left', 3) && down('right', 3) ? holdExit + dt : 0;
    holdCentre = down('right', 3) && !down('left', 3) ? holdCentre + dt : 0;
    if (holdExit > 1) { holdExit = 0; exit(); return; }
    if (holdCentre > 0.8) { holdCentre = -1e9; centre = { ...pose.pos }; toast('View re-centred', 1500); }

    const x = hands.right?.axes?.[2] || 0;
    if (cfg.turn === 'snap' && p && state().screen !== 'menu') {
      if (!snapHeld && Math.abs(x) > 0.7) { snapHeld = true; p.yaw -= Math.sign(x) * cfg.snapDeg * Math.PI / 180; }
      else if (Math.abs(x) < 0.4) snapHeld = false;
    }
  }

  // ---------------------------------------------------------------- settings (Controls window)
  function renderPanel(host) {
    if (!host) return;
    const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;
    const sel = 'class="px-2 py-1 rounded bg-slate-800 border border-slate-600 text-xs text-white"';
    host.innerHTML = `<h3 class="mt-4 text-sm font-black text-orange-300">VR headset (Meta Quest 3S)</h3>
      <div class="mt-2 rounded-xl bg-slate-900/80 border border-slate-700/70 p-3 text-xs text-slate-300 space-y-2">
        <div class="flex flex-wrap gap-x-5 gap-y-2 items-center">
          <label>Right stick turning <select ${sel} data-vr="turn">${opt('smooth', cfg.turn, 'Smooth')}${opt('snap', cfg.turn, 'Snap (steps)')}</select></label>
          <label>Snap step <select ${sel} data-vr="snapDeg">${[15, 30, 45, 90].map((d) => opt(d, cfg.snapDeg, d + '°')).join('')}</select></label>
          <label>Picture <select ${sel} data-vr="sharpness">${opt(0.8, cfg.sharpness, 'Faster (softer)')}${opt(1, cfg.sharpness, 'Normal')}${opt(1.2, cfg.sharpness, 'Sharper')}</select></label>
          <label><input type="checkbox" data-vr="stickPitch" ${cfg.stickPitch ? 'checked' : ''}> Right stick also looks up / down</label>
          <label><input type="checkbox" data-vr="showHud" ${cfg.showHud ? 'checked' : ''}> Show HP and messages in the headset</label>
        </div>
        <p class="text-[11px] text-slate-400">Left stick walk &bull; right stick turn &bull; head look and aim &bull; right trigger use / attack &bull; left trigger place &bull; A jump &bull; B climb / back &bull; grips previous / next item &bull; X kick &bull; Y pick up &bull; left stick click crouch &bull; hold right stick click to re-centre &bull; hold both stick clicks to leave VR.</p>
        <p data-vr-status class="text-[11px] font-mono-code text-slate-400">Checking for a headset...</p>
      </div>`;
    host.querySelectorAll('[data-vr]').forEach((el) => el.addEventListener('change', () => {
      const k = el.dataset.vr;
      cfg[k] = el.type === 'checkbox' ? el.checked : (k === 'turn' ? el.value : Number(el.value));
      saveCfg();
    }));
    supported().then((ok) => {
      const out = host.querySelector('[data-vr-status]');
      if (out) out.textContent = ok ? 'Headset ready: press the VR button.' : (window.isSecureContext === false ? 'VR is blocked here: the page must be opened by https:// or localhost.' : 'No VR headset found in this browser.');
    });
  }

  const api = { enter, exit, supported, toast, renderPanel, presenting: () => !!session, settings: () => cfg, headAngles, applyHead, buildPad, joinPads };
  if (typeof window !== 'undefined') window.VRView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
