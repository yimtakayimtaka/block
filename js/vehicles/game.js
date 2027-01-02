'use strict';

/* Vehicles - builds and runs the vehicles of data/vehicles.json: seats and passengers, the ball, skateboard,
 * boat and tank motion, the motorbike wheelie, luggage, tank shells and the small on-screen vehicle HUD.
 * The rules are in model.js. Every vehicle is an entry of GameplayEngine's car list (car.kind says which), so
 * damage, collisions, the level editor and saving work for all of them.                                    */
window.Vehicles = (() => {
  const M = window.VehicleModel;
  const LIFT = -0.5;          // the world stands things half a block above where blocks are drawn (see CharRig.FOOT_DROP)
  let data = null, defs = new Map(), E = null;
  const shells = [];

  const OV_KEY = 'bf_vehicle_defs';
  const overrides = () => { try { return JSON.parse(localStorage.getItem(OV_KEY) || '{}') || {}; } catch (e) { return {}; } };
  function use(d) {
    if (!d || !d.vehicles) return;
    const ov = overrides(); data = d; for (const v of d.vehicles) Object.assign(v, ov[v.id]);
    defs = new Map(d.vehicles.map((v) => [v.id, M.normalise(v)]));
  }
  // changes made in the studio: kept in the browser, and written to data/vehicles.json when tools/devserver.py is running
  async function saveDef(id, patch) {
    const entry = data && data.vehicles.find((v) => v.id === id); if (!entry) return '';
    const ov = overrides(); ov[id] = Object.assign({}, ov[id], patch);
    try { localStorage.setItem(OV_KEY, JSON.stringify(ov)); } catch (e) { /* storage full or blocked */ }
    Object.assign(entry, patch); defs.set(id, M.normalise(entry));
    for (const c of (E ? E.cars() : [])) if ((c.kind || 'car') === id) c.vehicle = null;
    try { const r = await fetch('data/vehicles.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data, null, 2) }); if (r.ok) return 'file'; } catch (e) { /* no dev server */ }
    return 'browser';
  }
  function exportFile() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = 'vehicles.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  use(window.VEHICLES_FALLBACK);
  async function load() {
    try { const r = await fetch('data/vehicles.json', { cache: 'no-store' }); if (r.ok) use(await r.json()); } catch (e) { /* file:// uses the fallback */ }
    return data;
  }
  load();
  const get = (kind) => defs.get(kind) || defs.get('car');
  const list = () => [...defs.values()];
  const defOf = (car) => get((car && car.kind) || 'car');
  const init = (env) => { E = env; register(); };
  const ownMotion = (def) => def.motion !== 'car' && def.motion !== 'bike';
  const itemSize = (id) => M.slotsOf(id, window.InventoryEngine?.info?.(id), data && data.itemSlots);

  // ---------------------------------------------------------------- seats
  function state(car) {
    const def = defOf(car);
    if (!car.riders || car.riders.length !== def.seats.length) car.riders = def.seats.map((s, i) => (car.riders && car.riders[i] != null ? car.riders[i] : null));
    if (!car.luggage) car.luggage = {};
    if (def.seats.length && car.driverId != null && car.riders[0] == null) car.riders[0] = car.driverId;
    return car;
  }
  const rides = (car, id) => car.driverId === id || (car.riders || []).indexOf(id) >= 0;
  const freeSeat = (car) => M.freeSeat(defOf(car), state(car).riders);
  const riderIds = (car) => (state(car).riders.filter((x) => x != null));
  function board(car, id) {
    const i = freeSeat(car); if (i < 0) return -1;
    car.riders[i] = id; if (i === 0) car.driverId = id;
    return i;
  }
  function leave(car, id) {
    state(car);
    const i = car.riders.indexOf(id);
    if (i >= 0) car.riders[i] = null;
    if (i === 0 || car.driverId === id) car.driverId = null;
    return i;
  }
  function seatWorld(car, i) {
    const def = defOf(car), seat = def.seats[i] || def.seats[0];
    const w = M.toWorld(car.pos, car.yaw, car.scale, seat ? seat.at : [0, 0.7, 0]);
    w[1] += def.builtIn ? 0 : LIFT;
    return w;
  }

  // ---------------------------------------------------------------- 3D
  function makePrompt() {
    const c = document.createElement('canvas'); c.width = c.height = 96;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = 'rgba(15,23,42,.88)'; g.beginPath(); g.arc(48, 48, 38, 0, Math.PI * 2); g.fill();
      g.lineWidth = 5; g.strokeStyle = '#38bdf8'; g.stroke();
      g.fillStyle = '#f8fafc'; g.font = 'bold 46px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('X', 48, 51);
    }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
    s.scale.set(0.85, 0.85, 1); s.visible = false;
    return s;
  }
  function geometry(p) {
    if (p.s === 'cyl') return new THREE.CylinderGeometry(p.size[0], p.size[0], p.size[1], 16);
    if (p.s === 'ball') return new THREE.SphereGeometry(p.size[0], 24, 18);
    if (p.s === 'cone') return new THREE.ConeGeometry(p.size[0], p.size[1], 14);
    return new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
  }
  function build(kind) {
    const def = get(kind);
    const group = new THREE.Group(); group.rotation.order = 'YXZ';
    const body = new THREE.Group(); body.position.y = LIFT; group.add(body);
    const wheels = [], lamps = { head: [], beams: [], tail: [], reverse: [] };
    let turret = null, ball = null, top = 1.6;
    for (const p of def.parts) {
      const lamp = p.group === 'head' || p.group === 'tail';
      const Mat = lamp ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
      const mesh = new THREE.Mesh(geometry(p), new Mat({ color: parseInt(String(p.color || '#888888').slice(1), 16) }));
      mesh.castShadow = !lamp;
      mesh.position.set(p.at[0], p.at[1], p.at[2]);
      if (p.rot) mesh.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
      if (p.tags && p.tags.length) mesh.userData.tag = p.tags[0];
      top = Math.max(top, p.at[1] + (p.s === 'ball' ? p.size[0] : 0.4));
      if (p.group === 'turret') {
        if (!turret) { turret = new THREE.Group(); body.add(turret); }
        turret.add(mesh);
      } else if (p.group === 'ball') {
        if (!ball) { ball = new THREE.Group(); ball.position.set(0, p.at[1], 0); body.add(ball); }
        mesh.position.set(p.at[0], 0, p.at[2]); ball.add(mesh);
      } else if (p.group === 'wheel') {
        // a pivot steers, the wheel inside it spins
        const pivot = new THREE.Group(); pivot.position.set(p.at[0], p.at[1], p.at[2]); pivot.rotation.order = 'YXZ'; pivot.userData.front = !!p.front;
        mesh.position.set(0, 0, 0); pivot.add(mesh); body.add(pivot); wheels.push(pivot);
      } else body.add(mesh);
      if (p.group === 'head') {
        lamps.head.push(mesh);
        // the beam you see when the lights are on (every vehicle with a head lamp)
        const geo = new THREE.ConeGeometry(0.9, 5, 14, 1, true); geo.translate(0, -2.5, 0); geo.rotateX(-Math.PI / 2);
        const beam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xfff6c8, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
        beam.position.set(p.at[0], p.at[1], p.at[2] + 0.06); beam.visible = false; body.add(beam); lamps.beams.push(beam);
      }
      if (p.group === 'tail') lamps.tail.push(mesh);
    }
    group.userData.lamps = lamps;
    const promptSprite = makePrompt(); promptSprite.position.set(0, top + 0.6, 0); group.add(promptSprite);
    return { group, wheels, promptSprite, lamps, turret, ball };
  }

  // ---------------------------------------------------------------- controls of the vehicles with their own motion
  function read(car, driver, pad) {
    const ctrl = E.controls(), keys = E.keys();
    const btn = (i) => typeof i === 'number' && !!pad?.buttons?.[i]?.pressed;
    const slot = driver.id === 0 ? 'p1Key' : (driver.id === 1 ? 'p2Key' : null);
    const down = (k) => !!k && keys.has(k);
    const key = (a) => down(slot && ctrl?.[a]?.[slot]);
    const ls = window.Sticks && pad ? Sticks.read(pad, 'left') : { x: Math.abs(pad?.axes?.[0] || 0) > 0.16 ? pad.axes[0] : 0, y: Math.abs(pad?.axes?.[1] || 0) > 0.16 ? pad.axes[1] : 0 };
    const c = M.clamp;
    const nr = c(ls.x + (key('right') ? 1 : 0) - (key('left') ? 1 : 0) + (btn(15) ? 1 : 0) - (btn(14) ? 1 : 0), -1, 1);
    const nf = c(-ls.y + (key('forward') ? 1 : 0) - (key('backward') ? 1 : 0) + (btn(12) ? 1 : 0) - (btn(13) ? 1 : 0), -1, 1);
    let square = btn(2) || btn(ctrl?.useAction?.padBtn) || key('useAction');
    if (car.throttleLock) { if (!square) car.throttleLock = false; else square = false; }   // the press that got us in
    const rx = window.Sticks && pad ? Sticks.read(pad, 'right').x : 0;
    const extra = (a, b) => down(driver.id === 0 ? a : (driver.id === 1 ? b : null));
    return {
      nf, nr, rx, square,
      triangle: btn(3) || btn(ctrl?.placeItem?.padBtn) || key('placeItem'),
      cross: btn(ctrl?.jump?.padBtn ?? 0) || key('jump'),
      circle: btn(1) || key('climb'),
      l1: btn(4) || extra('KeyN', 'Numpad4'), r1: btn(5) || extra('KeyM', 'Numpad6'),
      horn: btn(4) || extra('KeyB', 'Numpad1'), lights: btn(5) || extra('KeyL', 'Numpad2')
    };
  }

  // ---------------------------------------------------------------- motion
  // Move a land vehicle by its velocity (walls stop or bounce it) and keep it on the floor.
  function moveLand(car, dt, bounce) {
    const steps = Math.max(1, Math.ceil(Math.hypot(car.vx, car.vz) * dt / 0.3));
    const h = dt / steps;
    let hit = 0;
    for (let i = 0; i < steps; i++) {
      const dx = car.vx * h, dz = car.vz * h;
      if (dx) { if (E.poseClear(car, car.pos.x + dx, car.pos.z, car.pos.y, car.yaw, dx, 0)) car.pos.x += dx; else { hit = Math.max(hit, Math.abs(car.vx)); car.vx *= -bounce; } }
      if (dz) { if (E.poseClear(car, car.pos.x, car.pos.z + dz, car.pos.y, car.yaw, 0, dz)) car.pos.z += dz; else { hit = Math.max(hit, Math.abs(car.vz)); car.vz *= -bounce; } }
    }
    const floor = E.ground(car);
    if (car.pos.y < floor) { car.pos.y = Math.min(floor, car.pos.y + 7 * dt); car.vy = 0; }
    else if (car.pos.y > floor + 0.001 || car.vy > 0) {
      car.vy -= 24 * dt; car.pos.y += car.vy * dt;
      if (car.pos.y <= floor) { car.pos.y = floor; car.vy = 0; }
    } else car.vy = 0;
    car.airborne = car.pos.y > floor + 0.08;
    if (hit > 4) window.SoundEngine?.playVehicleImpact?.(hit / 14, 0.12);
  }
  function waterAt(x, z, near) {
    const gx = Math.round(x), gz = Math.round(z), from = Math.round(near);
    for (let y = from + 3; y >= from - 4; y--) {
      if (!E.isLiquidAt(gx, y, gz)) continue;
      let top = y; while (top < y + 12 && E.isLiquidAt(gx, top + 1, gz)) top++;
      return top + 0.5;
    }
    return null;
  }
  const still = { nf: 0, nr: 0, rx: 0 };

  function step(car, dt, input, driver) {
    const def = defOf(car), i = input || still;
    if (!(dt > 0)) return;
    const prev = car._prev || {};
    const edge = (k) => !!i[k] && !prev[k];
    car._prev = { square: i.square, cross: i.cross, lights: i.lights };
    if (def.motion === 'board') stepBoard(car, def, dt, i, edge, driver);
    else if (def.motion === 'ball') stepBall(car, def, dt, i, driver);
    else if (def.motion === 'boat' || def.motion === 'oar') stepBoat(car, def, dt, i, edge, driver);
    else if (def.motion === 'pedal') stepPedal(car, def, dt, i, edge, driver);
    else if (def.motion === 'tank') stepTank(car, def, dt, i, driver);
    else { const k = Math.exp(-1.8 * dt); car.vx *= k; car.vz *= k; moveLand(car, dt, 0.3); car.speed = Math.hypot(car.vx, car.vz); }
  }

  function stepBoard(car, def, dt, i, edge, driver) {
    const B = def.board || {}, st = car._board || (car._board = { since: 9, kick: 0 });
    st.since += dt; st.kick = Math.max(0, st.kick - dt);
    let speed = car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
    if (driver && edge('square') && !car.airborne) {
      const r = M.boardPush(st, speed, B);
      st.last = r.kind;
      if (r.kind !== 'early') { speed = r.speed; st.kick = 0.32; window.SoundEngine?.playTone?.({ freq: r.kind === 'perfect' ? 520 : 300, endFreq: 140, duration: 0.09, type: 'triangle', gain: 0.07 }); }
    }
    if (driver && edge('cross') && !car.airborne) { car.vy = 7.5; window.SoundEngine?.playJump?.(false); }
    const drag = (B.friction ?? 0.7) + (i.triangle ? 9 : 0) + (driver ? 0 : 4);
    if (!car.airborne) speed = Math.sign(speed) * Math.max(0, Math.abs(speed) - drag * dt);
    car.yawRate = -(i.nr || 0) * (B.turnRate ?? 2.2) * M.clamp(Math.abs(speed) / 3, 0.35, 1) * (car.airborne ? 0.4 : 1);
    car.yaw += car.yawRate * dt;
    car.vx = Math.sin(car.yaw) * speed; car.vz = Math.cos(car.yaw) * speed;
    car.steer = -(i.nr || 0) * 0.3;
    moveLand(car, dt, 0.25);
    car.speed = car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
    car.roll = (i.nr || 0) * 0.12;
  }

  // pedal bike: every well timed press of Square is a push on the pedals; steers like the motorbike and can wheelie
  function stepPedal(car, def, dt, i, edge, driver) {
    const B = def.board || {}, st = car._board || (car._board = { since: 9, kick: 0, crank: 0 });
    st.since += dt; st.kick = Math.max(0, st.kick - dt);
    let speed = car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
    if (driver && edge('lights')) { car.lightsOn = !car.lightsOn; window.SoundEngine?.playVehicleToggle?.(car.lightsOn); }
    if (driver && edge('square')) {
      const r = M.boardPush(st, speed, B);
      if (r.kind !== 'early') { speed = r.speed; st.kick = 0.34; window.SoundEngine?.playTone?.({ freq: r.kind === 'perfect' ? 620 : 360, endFreq: 240, duration: 0.07, type: 'triangle', gain: 0.06 }); }
    }
    const drag = (B.friction ?? 0.6) + (i.triangle ? 9 : 0) + (driver ? 0 : 4);
    speed = Math.sign(speed) * Math.max(0, Math.abs(speed) - drag * dt);
    const w = car._wheelie || (car._wheelie = { angle: 0, vel: 0, wasOn: false });
    car.wheelie = M.wheelieStep(w, dt, { throttle: driver && st.kick > 0 ? 1 : 0, brake: !!i.triangle, back: Math.max(0, -(i.nf || 0)), speed }, def.wheelie);
    car.yawRate = -(i.nr || 0) * (B.turnRate ?? 2.2) * M.clamp(Math.abs(speed) / 3, 0.3, 1) * (car.wheelie > 0.25 ? 0.3 : 1);
    car.yaw += car.yawRate * dt;
    car.vx = Math.sin(car.yaw) * speed; car.vz = Math.cos(car.yaw) * speed;
    car.steer = -(i.nr || 0) * 0.45;
    moveLand(car, dt, 0.25);
    car.speed = car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
    st.crank += car.speed * dt * 1.8;
    car.roll = (i.nr || 0) * M.clamp(Math.abs(car.speed) / 10, 0, 1) * 0.22;
  }

  // ---------------------------------------------------------------- spray thrown up behind a motor boat
  const drops = [];
  function spray(car, dt) {
    const sc = E.scene(); if (!sc) return;
    const sp = Math.abs(car.speed), n = Math.min(6, Math.floor(sp / 3)), s = Math.sin(car.yaw), c = Math.cos(car.yaw), hl = (defOf(car).boat?.halfLength || 1.8) * (car.scale || 1);
    for (let k = 0; k < n && drops.length < 220; k++) {
      const side = (Math.random() - 0.5) * 2;
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.13), new THREE.MeshBasicMaterial({ color: Math.random() < 0.5 ? 0xf8fafc : 0xbae6fd, transparent: true, opacity: 0.9 }));
      m.position.set(car.pos.x - s * (hl + 0.2) + c * side * 0.6, car.pos.y + LIFT + 0.25, car.pos.z - c * (hl + 0.2) - s * side * 0.6);
      sc.add(m);
      drops.push({ m, vx: -s * sp * 0.18 + c * side * 1.8, vy: 2 + Math.random() * sp * 0.22, vz: -c * sp * 0.18 - s * side * 1.8, life: 0.7 });
    }
  }
  function tickSpray(dt) {
    for (let n = drops.length - 1; n >= 0; n--) {
      const d = drops[n]; d.life -= dt; d.vy -= 11 * dt;
      d.m.position.x += d.vx * dt; d.m.position.y += d.vy * dt; d.m.position.z += d.vz * dt; d.m.material.opacity = Math.max(0, d.life / 0.7);
      if (d.life <= 0) { d.m.parent?.remove(d.m); d.m.geometry.dispose?.(); d.m.material.dispose?.(); drops.splice(n, 1); }
    }
  }

  function stepBall(car, def, dt, i, driver) {
    const st = car._ball || (car._ball = { charge: 0, held: false, heading: car.yaw, walk: 0 });
    st.vx = car.vx; st.vz = car.vz;
    let dx = 0, dz = 0;
    if (driver) {
      [dx, dz] = E.moveDir(driver, i.nf, i.nr);
      const n = Math.hypot(dx, dz); if (n > 1) { dx /= n; dz /= n; }
      // walking code does not run up here, so turn the camera from the right stick
      if (i.rx) { if (E.cameraMode() === 'fps') driver.yaw -= i.rx * 2.6 * dt; else driver.orbitYaw -= i.rx * 2.6 * dt; }
    }
    const launched = M.ballStep(st, { dx, dz, hold: !!(driver && i.square) }, dt, def.ball);
    if (launched) window.SoundEngine?.playTone?.({ freq: 140, endFreq: 420, duration: 0.25, type: 'sawtooth', gain: 0.1 });
    car.vx = st.vx; car.vz = st.vz;
    moveLand(car, dt, 0.5);
    const sp = Math.hypot(car.vx, car.vz);
    car.yaw = st.heading; car.speed = sp;
    st.walk += sp * dt * 2.6;
    if (car.ball && sp > 0.05) car.ball.rotateOnWorldAxis?.(new THREE.Vector3(car.vz / sp, 0, -car.vx / sp), sp * dt / def.radius);
    if (sp > 1) shove(car, def, sp, driver);
  }
  // A rolling ball pushes people, animals and loose things out of its way. (Vehicles are pushed by the car-to-car code.)
  function shove(car, def, sp, driver) {
    const r = def.radius + 0.6, ux = car.vx / sp, uz = car.vz / sp;
    const near = (o) => o && o.pos && Math.hypot(o.pos.x - car.pos.x, o.pos.z - car.pos.z) <= r && Math.abs(o.pos.y - car.pos.y) <= 2.2;
    const move = (o) => {
      const dx = o.pos.x - car.pos.x, dz = o.pos.z - car.pos.z, d = Math.hypot(dx, dz) || 1, push = r - d + 0.15;
      o.pos.x = M.clamp(o.pos.x + (dx / d) * push + ux * 0.4, -43, 43); o.pos.z = M.clamp(o.pos.z + (dz / d) * push + uz * 0.4, -43, 43);
      if (o.mesh && o.mesh.position) { o.mesh.position.x = o.pos.x; o.mesh.position.z = o.pos.z; }
    };
    for (const a of E.animals().slice()) if (near(a)) { move(a); if (sp > 9) E.hurtAnimal(a, Math.round(sp * 1.5), driver); }
    for (const p of E.players()) if (p && p.pos && !p.drivingCarId && near(p)) { move(p); if (sp > 9) E.damagePlayer(p, Math.round(sp), new THREE.Vector3(ux, 0.3, uz), 9, 'Rolling Ball', driver ? driver.id : -1); }
    for (const o of E.loose()) if (near(o)) move(o);
    window.Extras15?.explodeAt?.(car.pos, r, Math.min(12, sp * 0.6));
  }

  function stepBoat(car, def, dt, i, edge, driver) {
    const b = car._boat || (car._boat = { vy: 0, yawRate: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0, floating: false });
    Object.assign(b, { x: car.pos.x, z: car.pos.z, y: car.pos.y + LIFT, vx: car.vx, vz: car.vz, yaw: car.yaw });
    if (driver && edge('lights')) { car.lightsOn = !car.lightsOn; window.SoundEngine?.playVehicleToggle?.(car.lightsOn); }
    car._clock = (car._clock || 0) + dt;
    const rowing = def.motion === 'oar';
    if (rowing) {   // no engine: each well timed press is one stroke of the oars
      const st = car._board || (car._board = { since: 9, kick: 0 });
      st.since += dt; st.kick = Math.max(0, st.kick - dt);
      if (driver && edge('square')) {
        const was = b.vx * Math.sin(b.yaw) + b.vz * Math.cos(b.yaw), r = M.boardPush(st, was, def.oar);
        if (r.kind !== 'early') { b.vx += Math.sin(b.yaw) * (r.speed - was); b.vz += Math.cos(b.yaw) * (r.speed - was); st.kick = 0.45; window.SoundEngine?.playTone?.({ freq: r.kind === 'perfect' ? 260 : 190, endFreq: 70, duration: 0.18, type: 'triangle', gain: 0.08 }); }
      }
    }
    const water = (x, z) => waterAt(x, z, car.pos.y + LIFT);
    const steps = Math.max(1, Math.ceil(dt / 0.02));
    let out = null;
    for (let n = 0; n < steps; n++) {
      out = M.boatStep(b, { throttle: driver && i.square && !rowing ? 1 : 0, reverse: driver && i.triangle ? 1 : 0, steer: driver ? -(i.nr || 0) : 0 }, dt / steps, car._clock + n * dt / steps,
        water, E.ground(car) + LIFT, riderIds(car).length, def.boat);
      if (out.splash > 4) { window.SoundEngine?.playTone?.({ freq: 220, endFreq: 60, duration: 0.3, type: 'triangle', gain: 0.1 }); E.splash(car.pos); }
    }
    const h = dt, dx = b.vx * h, dz = b.vz * h;
    const afloat = (x, z) => M.hullOnWater(x, z, b.yaw, (def.boat && def.boat.halfLength || 1.8) * (car.scale || 1), water);
    const now = afloat(car.pos.x, car.pos.z), stays = (x, z) => { const w = afloat(x, z); return w.centre && w.count >= now.count; };
    if (dx) { if (stays(car.pos.x + dx, car.pos.z) && E.poseClear(car, car.pos.x + dx, car.pos.z, b.y - LIFT, b.yaw, dx, 0)) car.pos.x += dx; else b.vx *= -0.3; }
    if (dz) { if (stays(car.pos.x, car.pos.z + dz) && E.poseClear(car, car.pos.x, car.pos.z + dz, b.y - LIFT, b.yaw, 0, dz)) car.pos.z += dz; else b.vz *= -0.3; }
    car.pos.y = b.y - LIFT; car.vx = b.vx; car.vz = b.vz; car.vy = 0; car.yaw = b.yaw; car.yawRate = b.yawRate;
    car.pitch = b.pitch; car.roll = b.roll; car.speed = out.speed; car.floating = out.floating; car.airborne = false;
    car.steer = -(i.nr || 0) * 0.4;
    if (!rowing && out.floating && Math.abs(out.speed) > 4) spray(car, dt);
    if (out.floating && Math.abs(out.speed) > (rowing ? 2 : 4) && (car._wake = (car._wake || 0) - dt) <= 0) { car._wake = 0.12; E.splash({ x: car.pos.x - Math.sin(car.yaw) * 2, y: car.pos.y, z: car.pos.z - Math.cos(car.yaw) * 2 }); }
  }

  function stepTank(car, def, dt, i, driver) {
    const T = def.tank || {}, st = car._tank || (car._tank = { speed: 0, yaw: car.yaw, turretYaw: 0, reload: 0 });
    st.yaw = car.yaw;
    // a wall or another vehicle may have changed the velocity since last frame
    st.speed = car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
    const was = st.reload;
    const fired = M.tankStep(st, { drive: driver ? i.nf : 0, turn: driver ? -(i.nr || 0) : 0, turret: driver ? (i.l1 ? 1 : 0) - (i.r1 ? 1 : 0) : 0, fire: !!(driver && i.square) }, dt, T);
    car.yawRate = (st.yaw - car.yaw) / dt;
    if (E.poseClear(car, car.pos.x, car.pos.z, car.pos.y, st.yaw, 0, 0)) car.yaw = st.yaw;
    car.turretYaw = st.turretYaw;
    car.vx = Math.sin(car.yaw) * st.speed; car.vz = Math.cos(car.yaw) * st.speed;
    moveLand(car, dt, 0);
    car.speed = st.speed;
    if (fired) fire(car, def, driver);
    else if (driver && was > 0 && st.reload === 0) window.SoundEngine?.playTone?.({ freq: 700, endFreq: 900, duration: 0.08, type: 'square', gain: 0.05 });
  }

  // ---------------------------------------------------------------- tank shells
  function fire(car, def, driver) {
    const T = def.tank || {}, a = car.yaw + (car.turretYaw || 0), sp = T.shellSpeed ?? 30;
    const p = { x: car.pos.x + Math.sin(a) * 2.6, y: car.pos.y + LIFT + 1.42, z: car.pos.z + Math.cos(a) * 2.6 };
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));
    mesh.position.set(p.x, p.y, p.z);
    E.scene().add(mesh);
    shells.push({ p, v: { x: Math.sin(a) * sp, y: 1.2, z: Math.cos(a) * sp }, mesh, car, owner: driver ? driver.id : -1, life: 3, T });
    car.shakeTimer = 0.2; car.shakeMag = 0.08;
    car.vx -= Math.sin(a) * 1.2; car.vz -= Math.cos(a) * 1.2;      // recoil
    E.puff(p);
    window.SoundEngine?.playExplosion?.();
    if (driver) window.InputEngine?.rumble?.(driver, 0.9, 200);
  }
  function shellHit(s) {
    const p = s.p;
    if (Math.abs(p.x) > 44 || Math.abs(p.z) > 44) return true;
    if (E.isSolidAt(Math.round(p.x), Math.round(p.y), Math.round(p.z))) return true;
    const near = (o, r) => o && o.pos && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) <= r && p.y >= o.pos.y - 0.7 && p.y <= o.pos.y + 1.4;
    if (E.players().some((q) => q && q.id !== s.owner && !q.drivingCarId && near(q, 0.6))) return true;
    if (E.animals().some((a) => near(a, 0.8))) return true;
    return E.cars().some((c) => c !== s.car && Math.hypot(c.pos.x - p.x, c.pos.z - p.z) <= defOf(c).radius && p.y >= c.pos.y - 0.7 && p.y <= c.pos.y + 1.8);
  }
  function tickShells(dt) {
    tickSpray(dt);
    for (let n = shells.length - 1; n >= 0; n--) {
      const s = shells[n];
      s.life -= dt;
      const steps = Math.max(1, Math.ceil(Math.hypot(s.v.x, s.v.z) * dt / 0.3)), h = dt / steps;
      let boom = false;
      for (let i = 0; i < steps && !boom; i++) {
        s.v.y -= (s.T.gravity ?? 7) * h;
        s.p.x += s.v.x * h; s.p.y += s.v.y * h; s.p.z += s.v.z * h;
        boom = shellHit(s);
      }
      s.mesh.position.set(s.p.x, s.p.y, s.p.z);
      if (boom || s.life <= 0) {
        s.mesh.parent?.remove(s.mesh);
        shells.splice(n, 1);
        if (boom) E.detonate(new THREE.Vector3(s.p.x, s.p.y + 0.25, s.p.z), s.T.blast ?? 3, s.T.damage ?? 70, s.owner, 12, 'Tank Shell');
      }
    }
  }

  // ---------------------------------------------------------------- motorbike
  function wheelie(car, dt, input) {
    const st = car._wheelie || (car._wheelie = { angle: 0, vel: 0, wasOn: false });
    const pad = car.driverId != null ? E.pads()[car.driverId] : null;
    const back = Math.max(0, pad && window.Sticks ? Sticks.read(pad, 'left').y : 0);
    const keyBack = car.driverId === 0 && E.keys().has('ArrowDown') ? 1 : 0;
    car.wheelie = M.wheelieStep(st, dt, { throttle: input.throttle > 0 ? 1 : 0, brake: input.brake > 0, back: Math.max(back, keyBack), speed: car.speed }, defOf(car).wheelie);
    if (car.wheelie > 0.25) input.steer *= 0.3;
  }

  function dressOars(car, obj) {
    if (!car._oars) {
      car._oars = [1, -1].map((side) => {
        const pivot = new THREE.Group(); pivot.position.set(side * 0.8, 0.66 + LIFT, 0.15); pivot.rotation.order = 'YZX';
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.07, 0.07), new THREE.MeshLambertMaterial({ color: 0xd6b48a })); shaft.position.x = side * 0.6;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.22), new THREE.MeshLambertMaterial({ color: 0x92400e })); blade.position.x = side * 1.72;
        pivot.add(shaft, blade); obj.add(pivot); return { pivot, side };
      });
    }
    const k = car._board ? car._board.kick / 0.45 : 0, sweep = k > 0 ? Math.cos((1 - k) * Math.PI) * 0.6 : 0.15, dip = k > 0 ? Math.sin((1 - k) * Math.PI) * 0.22 : 0;
    for (const o of car._oars) { o.pivot.rotation.y = -o.side * sweep; o.pivot.rotation.z = -o.side * (0.18 + dip); }
  }

  // ---------------------------------------------------------------- what is drawn after the car code has placed the group
  function dress(car, obj) {
    const def = defOf(car);
    if (car.turret) car.turret.rotation.y = car.turretYaw || 0;
    if (def.motion === 'oar' && obj) dressOars(car, obj);
    if ((def.motion === 'bike' || def.motion === 'pedal') && car.wheelie > 0 && obj) {      // tip up around the rear wheel
      const a = car.wheelie, back = 0.8 * (car.scale || 1);
      obj.rotation.set((car.pitch || 0) - a, car.yaw, car.roll || 0);
      obj.position.y += Math.sin(a) * back + (Math.cos(a) - 1) * 0.14;
    }
  }

  // ---------------------------------------------------------------- the rider's body
  function pose(player, car) {
    if (!player.rig || !player.rig.bones || !car) return false;
    const def = defOf(car), i = Math.max(0, state(car).riders.indexOf(player.id)), seat = def.seats[i];
    if (!seat || (def.builtIn && i === 0)) return false;      // the built-in car reads the tags on its own model
    const w = (p) => { const q = M.toWorld(car.pos, car.yaw, car.scale, p); q[1] += def.builtIn ? 0 : LIFT; return q; };
    if (M.poseOf(seat) === 'sit') {
      const ph = car._board ? car._board.crank || 0 : 0;
      const feet = def.motion === 'pedal' && i === 0 ? seat.feet.map((f, n) => [f[0], f[1] + Math.sin(ph + n * Math.PI) * 0.13, f[2] + Math.cos(ph + n * Math.PI) * 0.13]) : seat.feet;
      return !!window.BodyParts?.poseSeated(player.rig, { pelvis: [w(seat.at)], foot: feet.map(w), hand: seat.hands.map(w) }, car.yaw);
    }
    const q = w(seat.at), B = player.rig.bones;
    player.rig.root.position.set(q[0], q[1], q[2]);
    player.rig.root.rotation.y = def.motion === 'ball' ? player.yaw : car.yaw;
    const set = (id, v) => { if (B[id]) B[id].rotation.x = v; };
    for (const id of ['legL', 'legR', 'kneeL', 'kneeR', 'armL', 'armR']) set(id, 0);
    if (def.motion === 'ball') {
      const sp = Math.hypot(car.vx, car.vz), ph = car._ball ? car._ball.walk : 0, amp = Math.min(1, sp / 4) * 0.7;
      set('legL', Math.sin(ph) * amp); set('legR', -Math.sin(ph) * amp);
      set('kneeL', Math.max(0, -Math.sin(ph)) * amp); set('kneeR', Math.max(0, Math.sin(ph)) * amp);
      set('armL', -Math.sin(ph) * amp); set('armR', Math.sin(ph) * amp);
    } else if (def.motion === 'board') {
      const k = car._board ? car._board.kick / 0.32 : 0, swing = Math.sin(k * Math.PI);
      set('legR', swing * 0.8); set('kneeL', swing * 0.5); set('legL', -swing * 0.4);
      set('armL', swing * 0.5); set('armR', -swing * 0.5);
    }
    return true;
  }

  // ---------------------------------------------------------------- luggage
  const reachOf = (car) => defOf(car).radius + 2;
  function nearest(player, test) {
    let best = null, bd = Infinity;
    for (const c of E.cars()) {
      const d = Math.hypot(player.pos.x - c.pos.x, player.pos.z - c.pos.z);
      if (d <= reachOf(c) && d < bd && Math.abs(player.pos.y - c.pos.y) <= 2.4 && test(defOf(c), c)) { best = c; bd = d; }
    }
    return best;
  }
  function storageBlock(car) {
    const def = defOf(car); state(car);
    if (!car._lug) car._lug = { type: 'vehicle_luggage', x: 0, y: 0, z: 0, meta: { chest: { color: '#475569', locked: false, breakable: false, editable: false, keyItem: 'magic_key' } } };
    Object.assign(car._lug.meta.chest, { items: car.luggage, capacity: luggageOf(car), label: def.icon + ' ' + def.name + ' luggage' });
    return car._lug;
  }
  function openLuggage(player) {
    if (!player || player.drivingCarId || !player.pos) return false;
    const car = nearest(player, (d, c) => luggageOf(c) > 0);
    if (!car) return false;
    return !!window.InventoryEngine?.openStorage?.(player, storageBlock(car));
  }
  const slotsUsed = (car) => M.usedSlots(state(car).luggage, itemSize);
  const luggageOf = (car) => car.vehicle?.luggage ?? car.meta?.vehicleOv?.luggage ?? defOf(car).luggage;
  function promptFor(player) {
    if (!E || !player || player.drivingCarId || !player.pos) return '';
    const car = nearest(player, (d, c) => d.seats.length || luggageOf(c));
    if (!car) return '';
    const def = defOf(car), parts = [];
    if (def.seats.length) parts.push(freeSeat(car) >= 0 ? 'Square get ' + (def.motion === 'car' || def.motion === 'boat' || def.motion === 'oar' || def.motion === 'tank' ? 'in' : 'on') + (def.seats.length > 1 ? ' (seat ' + (freeSeat(car) + 1) + ' of ' + def.seats.length + ')' : '') : 'full');
    if (luggageOf(car)) parts.push('Triangle luggage (' + slotsUsed(car) + '/' + luggageOf(car) + ')');
    return 'P' + (player.id + 1) + ' ' + def.name + ': ' + parts.join(' · ');
  }

  // ---------------------------------------------------------------- free vehicles waiting on the open map
  function findWater() {
    const blocks = E.blocks();
    let tries = 0;
    for (const b of blocks.values()) {
      if (!E.isLiquidAt(b.x, b.y, b.z) || E.isLiquidAt(b.x, b.y + 1, b.z)) continue;
      if (++tries > 4000) break;
      let all = true;
      for (let dx = -1; dx <= 1 && all; dx++) for (let dz = -2; dz <= 2 && all; dz++) all = E.isLiquidAt(b.x + dx, b.y, b.z + dz);
      if (all) return b;
    }
    return null;
  }
  function park(add) {
    const cars = E.cars();
    (data?.park || []).forEach((s, n) => {
      const tag = s.id + ':' + n;
      if (cars.some((c) => c.parkId === tag)) return;
      let { x, z } = s, y = null;
      if (s.water) {
        const ctx = E.ctx(); if (ctx._noWater) return;
        const w = findWater(); if (!w) { ctx._noWater = true; return; }
        x = w.x; z = w.z; y = w.y + 1;
      }
      if (s.dx && s.water && E.isLiquidAt(Math.round(x + s.dx), y - 1, Math.round(z))) x += s.dx;
      const car = add(s.id, x, y, z, s.yaw || 0);
      if (car) car.parkId = tag;
    });
  }

  // ---------------------------------------------------------------- HUD: what you are in, reload, charge, push timing
  function hud() {
    if (typeof document === 'undefined' || !E) return;
    const rows = [];
    for (const p of E.players()) {
      if (!p || !p.drivingCarId) continue;
      const car = E.cars().find((c) => c.id === p.drivingCarId); if (!car) continue;
      const def = defOf(car), seat = state(car).riders.indexOf(p.id);
      let text = 'P' + (p.id + 1) + ' ' + def.icon + ' ' + def.name + (def.seats.length > 1 ? ' · seat ' + (seat + 1) : ''), bar = null, colour = '#38bdf8';
      if (seat > 0) text += ' · passenger (○ to get out)';
      else if (def.motion === 'tank') { const r = car._tank ? car._tank.reload : 0; bar = 1 - r / (def.tank?.reload ?? 3); colour = r > 0 ? '#f59e0b' : '#22c55e'; text += r > 0 ? ' · reloading' : ' · loaded'; }
      else if (def.motion === 'ball' && car._ball?.held) { bar = car._ball.charge; colour = '#ef4444'; text += ' · charging'; }
      else if ((def.motion === 'board' || def.motion === 'pedal' || def.motion === 'oar') && car._board) {
        const B = def.board || def.oar || {}, t = car._board.since, good = t >= (B.perfectFrom ?? 0.5) && t <= (B.perfectTo ?? 0.85);
        bar = Math.min(1, t / (B.perfectTo ?? 0.85)); colour = good ? '#22c55e' : '#64748b'; text += good ? (def.motion === 'oar' ? ' · row now!' : def.motion === 'pedal' ? ' · pedal now!' : ' · push now!') : '';
      }
      const fuel = window.Fuel?.hudLine(car) || '';
      rows.push(`<div style="margin-top:4px">${text}${bar === null ? '' : `<div style="height:6px;width:180px;margin:3px auto 0;background:#334155;border-radius:3px"><div style="height:6px;width:${Math.round(M.clamp(bar, 0, 1) * 100)}%;background:${colour};border-radius:3px"></div></div>`}</div>${fuel}`);
    }
    let el = document.getElementById('veh-hud');
    if (!rows.length) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'veh-hud';
      el.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:45;pointer-events:none;text-align:center;font:700 13px ui-sans-serif,system-ui,sans-serif;color:#f1f5f9;background:rgba(15,23,42,.78);border-radius:10px;padding:4px 12px 8px';
      document.body.appendChild(el);
    }
    const html = rows.join('');
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
  }

  // query logic: "vehicle <id>" places one in front of the player, "vehicle list" names them
  function register() { if (window.QLang) window.QLang.registerNamespace('vehicle', {
    category: 'vehicle', doc: 'Vehicles: "vehicle <id>" places one in front of you, "vehicle list".', usage: ['vehicle <id>', 'vehicle list'], examples: ['vehicle tank', 'vehicle boat'],
    query() { return E ? E.cars().length : 0; },
    command(a, op, v, ctx) {
      const id = String(a[0] || '').toLowerCase(), p = (ctx && ctx.p) || (E && E.players()[0]);
      if (id === 'list') { if (p) window.UIEngine?.showPlayerToast?.(p.id, list().map((d) => d.id).join(', '), 6000); return defs.size; }
      if (!p || !defs.has(id)) return 0;
      return window.GameplayEngine.spawnVehicleAt(id, { x: p.pos.x + Math.sin(p.yaw) * 3.5, y: p.pos.y, z: p.pos.z + Math.cos(p.yaw) * 3.5 }, p.yaw) ? 1 : 0;
    }
  }); }

  return { saveDef, exportFile, init, load, get, list, defOf, ownMotion, state, rides, riderIds, freeSeat, board, leave, seatWorld, build, read, step, wheelie, dress, pose,
    openLuggage, storageBlock, slotsUsed, itemSize, promptFor, nearest, park, tickShells, hud, shells, data: () => data };
})();
