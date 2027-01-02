// jobs/game.js - plays a job in the 3D world. The rules are in jobs/model.js, the games in data/jobs.json.
//   Jobs.open()           the job list
//   Jobs.start('waiter')  build the job's level and begin (your own world is kept and restored on leaving)
//   Jobs.stop()
(function () {
  'use strict';
  const M = window.JobModel, A = window.JobArt;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const W = () => window.WorldEngine;
  const state = () => window.StateStore.state;

  let data = null, J = null;

  async function load() {
    let d = null;
    try { const r = await fetch('data/jobs.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    d = d || window.JOBS_FALLBACK;
    if (d && Array.isArray(d.jobs)) data = d;
    return data;
  }
  const find = (id) => data && data.jobs.find((j) => j.id === id || j.name.toLowerCase() === String(id).toLowerCase());
  const me = () => W().players[0];
  const xz = (p) => [p.pos.x, p.pos.z];
  const carOf = (p) => (p.drivingCarId ? J.ctx.driveableCars.find((c) => c.id === p.drivingCarId) : null);
  const toast = (m) => window.UIEngine?.showPlayerToast?.(0, m);
  const sound = (name) => { try { window.SoundEngine?.[name]?.(); } catch (e) { /* no sound */ } };

  // ---------------------------------------------------------------- building the level
  function build(job) {
    const L = job.level, [hw, hd] = L.size;
    for (let x = -hw; x <= hw; x++) for (let z = -hd; z <= hd; z++) W().setBlock(x, 0, z, L.floor, false);
    for (const r of L.rects || []) {
      for (let x = Math.min(r.x1, r.x2); x <= Math.max(r.x1, r.x2); x++) for (let z = Math.min(r.z1, r.z2); z <= Math.max(r.z1, r.z2); z++) W().setBlock(x, r.y == null ? 1 : r.y, z, r.t, false);
    }
    W().rebuildDirtyBatches();
  }
  function parkCar(x, z, yaw, i, kind) {
    if (kind && kind !== 'car') {
      const v = window.GameplayEngine.createVehicle(kind, x, J.floor, z, yaw, { scene: W().levelScene });
      if (v) { v.id = 9000 + i; v._loadedTransformLock = true; J.ctx.driveableCars.push(v); }
      return;
    }
    const built = window.GameplayEngine.createCarMesh(i ? 0xf59e0b : 0xe11d48, i ? 0xa78bfa : 0x38bdf8);
    const y = J.floor;
    built.group.position.set(x, y, z); built.group.rotation.y = yaw;
    W().levelScene.add(built.group);
    J.ctx.driveableCars.push({
      id: 9000 + i, slot: i, variant: i ? 'amber' : 'red', isCustomPlaced: true, _loadedTransformLock: true,
      spawnPos: new THREE.Vector3(x, y, z), pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(), steerAngle: 0, yaw, scale: 1, meta: null,
      speed: 0, maxSpeed: 19.5, accel: 14, brakeDecel: 26, coastDecel: 5.5, driverId: null, hitCooldowns: new Map(),
      group: built.group, mesh: built.group, wheels: built.wheels, promptSprite: built.promptSprite
    });
  }
  function place(entry, seed) {
    const g = A.model(entry.model, entry.color, seed);
    const tag = A.label(entry.name, entry.color);
    const tall = { person: 2.5, owner: 2.5, diner: 1.9, sign: 3.1, doorstep: 2.3, shelf: 2, mop: 1.8 }[entry.model] || 1.4;
    tag.position.y = tall;
    g.add(tag);
    window.CharRig?.ground?.(g);
    W().levelScene.add(g);
    g.userData.label = tag;
    return g;
  }
  // things sitting on a table or counter go on top of it
  const restY = (pos) => (W().getBlock(Math.round(pos[0]), 1, Math.round(pos[1])) ? J.floor + 1 : J.floor);

  function start(id) {
    const job = find(id);
    if (!job) { toast('No job called ' + id); return false; }
    if (J) stop();
    window.Minis?.stop?.();
    closeMenu();
    window.ModeEngine?.clear?.();
    const players = W().players.filter(Boolean);
    for (const p of players) if (p.drivingCarId) window.GameplayEngine.exitCarForPlayer(p, 'job');
    const back = players.map((p) => ({ p, ctx: W().getPlayerContext(p).name, pos: [p.pos.x, p.pos.y, p.pos.z], yaw: p.yaw }));
    const name = 'job_' + job.id;
    if (W().hasContext(name)) W().disposeContext(name);
    const ctx = W().createLevelContext(name);
    W().activateContext(ctx);
    const run = M.createRun(job);
    J = { job, run, ctx, name, back, meshes: new Map(), floor: 0.5, held: 0, hold: 0, keys: new Set(), prev: {}, msg: job.how, msgT: 7, ended: null };
    build(job);
    J.floor = W().findSurfaceY(job.level.spawn[0], job.level.spawn[1]);
    (job.level.cars || []).forEach((c, i) => parkCar(c[0], c[1], c[2] || 0, i, c[3]));
    players.forEach((p, i) => {
      W().movePlayerToContext(p, ctx);
      p.pos.set(job.level.spawn[0] + i * 1.2, J.floor, job.level.spawn[1]);
      p.vel.set(0, 0, 0); p.yaw = Math.PI;
    });
    let seed = 1;
    for (const t of run.targets) J.meshes.set(t, place(t, seed++));
    for (const s of run.sources) J.meshes.set(s, place(s, seed++));
    window.UIEngine?.setScreenMode?.('play');
    window.GameplayEngine.resetMatchStatsAndTimer();
    hud();
    sync(0);
    return true;
  }

  function stop() {
    if (!J) return;
    const j = J;
    for (const p of W().players.filter(Boolean)) if (p.drivingCarId) window.GameplayEngine.exitCarForPlayer(p, 'job');
    J = null;
    for (const g of j.meshes.values()) g.parent?.remove(g);
    for (const c of j.ctx.driveableCars) c.group.parent?.remove(c.group);
    j.ctx.driveableCars.length = 0;
    for (const b of j.back) {
      if (!W().players.includes(b.p)) continue;
      const ctx = W().hasContext(b.ctx) ? b.ctx : 'frontier';
      W().movePlayerToContext(b.p, ctx);
      b.p.pos.set(b.pos[0], b.pos[1], b.pos[2]); b.p.vel.set(0, 0, 0); b.p.yaw = b.yaw;
    }
    window.LevelEngine?.activatePrimaryLevel?.();
    W().disposeContext(j.ctx);
    document.getElementById('job-hud')?.remove();
  }

  // ---------------------------------------------------------------- actions
  function say(m, t = 2.5) { J.msg = m; J.msgT = t; }
  function press() {
    const p = me(), run = J.run;
    if (J.ended) { start(J.job.id); return; }
    // at the wheel: let a passenger out, or hand over something from the luggage
    if (p.drivingCarId) {
      if (run.carried.length && M.byId(run, run.carried[0]).ride) { letOut(); return; }
      if (M.plan(run, xz(p), p.drivingCarId).kind !== 'deposit') return;
    }
    const a = M.press(run, xz(p), p.drivingCarId);
    if (a.kind === 'pickup') { say('Picked up: ' + a.source.name); sound('playJump'); }
    else if (a.kind === 'deposit') { say((a.pay ? '+' + a.pay + '  ' : '') + a.source.name + ' → ' + a.target.name); sound('playCollectCoin'); }
    else if (a.kind === 'wrong') { say('No good! ' + a.source.name + ' does not belong to ' + a.target.name + (a.pay ? '  (' + a.pay + ')' : '')); window.SoundEngine?.playTone?.({ freq: 160, endFreq: 90, duration: 0.18, type: 'square', gain: 0.08 }); }
    else if (a.kind === 'needvia') { say('Scan ' + a.source.name + ' first'); window.SoundEngine?.playTone?.({ freq: 160, endFreq: 90, duration: 0.18, type: 'square', gain: 0.08 }); }
    else if (a.kind === 'full') say('Your hands are full (L2 or K puts one down)');
  }
  function drop() {
    const p = me();
    if (J.ended) { stop(); return; }
    if (p.drivingCarId) return;
    const s = M.drop(J.run, [p.pos.x + Math.sin(p.yaw) * 0.8, p.pos.z + Math.cos(p.yaw) * 0.8]);
    if (s) say('Put down: ' + s.name);
  }
  function letOut() {
    const car = carOf(me());
    if (!car || !J.run.carried.length || !M.byId(J.run, J.run.carried[0]).ride) return;
    if (Math.hypot(car.vx || 0, car.vz || 0) > 1.5) { say('Stop the car first'); return; }
    const r = M.letOut(J.run, [car.pos.x, car.pos.z]);
    if (!r) return;
    if (r.ok) { say('"Lovely, thank you!"  +' + r.pay); sound('playCollectCoin'); }
    else { say('"This is NOT ' + r.source.tags[0] + '!"  ' + r.pay); window.SoundEngine?.playTone?.({ freq: 160, endFreq: 90, duration: 0.18, type: 'square', gain: 0.08 }); }
  }
  // ---- luggage: Triangle beside a vehicle loads what you hold, or takes something back out
  const vehicleNear = (p) => window.Vehicles?.nearest(p, (d) => d.luggage > 0);
  const slotsIn = (car) => M.loadedSlots(J.run, car.id);
  function luggage() {
    const p = me(), car = vehicleNear(p);
    if (!car) return;
    const def = window.Vehicles.defOf(car), r = M.stow(J.run, car.id, def.luggage);
    if (r.ok) say('Loaded ' + r.source.name + ' (' + slotsIn(car) + '/' + def.luggage + ' slots)');
    else if (r.reason === 'big') say(r.source.name + ' needs ' + r.need + ' slots, the ' + def.name + ' has ' + r.free + ' free');
    else { const s = M.unstow(J.run, car.id); if (s) say('Took out ' + s.name); }
  }
  // getting in: everything in your hands has to go in the luggage
  function loadForRide(p) {
    const car = window.GameplayEngine.findNearbyCarForPlayer?.(p, 3.2);
    if (!car || !window.Vehicles) return true;
    const def = window.Vehicles.defOf(car);
    const things = J.run.carried.map((id) => M.byId(J.run, id)).filter((s) => !s.ride);
    const need = things.reduce((n, s) => n + M.sizeOf(s), 0), free = def.luggage - slotsIn(car);
    if (need > free) { say('Too big for the ' + def.name + ': needs ' + need + ' slots, ' + free + ' free', 3); return false; }
    while (M.stow(J.run, car.id, def.luggage).ok);
    return true;
  }

  // Called by the game's own action functions so that nothing else (building, hitting) happens during a job.
  function swallow(player, kind) {
    if (!J) return false;
    if (player !== me()) return true;
    if (player.drivingCarId) return true;   // at the wheel only R2 / R act, read in tick()
    // Square / F with nothing to pick up or hand over beside a parked car gets in, as usual
    if (kind === 'use' && !J.ended && ['none', 'full'].includes(M.plan(J.run, xz(player)).kind) && window.GameplayEngine.findNearbyCarForPlayer(player, 3.2)) return !loadForRide(player);
    if (kind === 'place') { if (!J.ended) luggage(); return true; }
    if (kind === 'use' || kind === 'pick') press();
    else if (kind === 'drop') drop();
    return true;
  }

  // ---------------------------------------------------------------- every frame
  function pads() { return window.InputEngine?.currentPads?.() || []; }
  function runAway(s, dt) {
    const p = me(), dx = s.pos[0] - p.pos.x, dz = s.pos[1] - p.pos.z, d = Math.hypot(dx, dz) || 1;
    const [hw, hd] = J.job.level.size;
    s.turn = (s.turn || 0) - dt;
    let speed = 0;
    if (d < 6 && d > 0.3) { speed = 2.6; s.heading = Math.atan2(dx, dz); }
    else { if (s.turn <= 0) { s.turn = 1 + Math.random() * 2; s.heading = Math.random() * Math.PI * 2; s.resting = Math.random() < 0.4; } speed = s.resting ? 0 : 1; }
    s.moving = speed;
    if (!speed) return;
    for (const bend of [0, 1.1, -1.1, 2.2, -2.2]) {
      const h = s.heading + bend, x = s.pos[0] + Math.sin(h) * speed * dt, z = s.pos[1] + Math.cos(h) * speed * dt;
      if (Math.abs(x) < hw - 0.6 && Math.abs(z) < hd - 0.6 && !W().getBlock(Math.round(x), 1, Math.round(z))) { s.pos[0] = x; s.pos[1] = z; s.face = h; return; }
    }
  }
  function sync(dt) {
    const run = J.run, p = me(), car = carOf(p), t = run.time;
    for (const target of run.targets) {
      const g = J.meshes.get(target);
      const show = M.isHere(run, target);
      g.visible = show;
      g.position.set(target.pos[0], target.model === 'spill' || target.model === 'crumbs' || target.model === 'diner' ? restY(target.pos) : J.floor, target.pos[1]);
      if (target.got >= target.need) {
        if (target.model === 'spill' || target.model === 'crumbs') g.visible = false;
        else g.userData.label.visible = false;
      }
      if (target.model === 'owner' || target.model === 'diner') g.userData.actor?.update?.(dt, 0);
    }
    let n = 0;
    for (const s of run.sources) {
      const g = J.meshes.get(s), slot = run.carried.indexOf(s.id);
      g.visible = M.isHere(run, s);
      if (s.state === 'stowed') g.visible = false;
      else if (s.state === 'carried') {
        g.userData.label.visible = false;
        if (s.ride) g.visible = false;
        else if (car) g.position.set(car.pos.x, car.pos.y + 1.9 + n++ * 0.45, car.pos.z);
        else g.position.set(p.pos.x + Math.sin(p.yaw) * 0.65, p.pos.y + 0.75 + slot * 0.42, p.pos.z + Math.cos(p.yaw) * 0.65);
        g.rotation.y = p.yaw;
      } else if (s.state === 'done') {
        const target = run.targets.find((q) => q.id === s.target);
        g.userData.label.visible = false;
        if (s.ride) { g.position.set(s.pos[0] + 1.6, J.floor, s.pos[1] + 0.6); }
        else if (s.flee) g.position.set(target.pos[0] + 0.9, J.floor, target.pos[1] + 0.3);
        else if (target.model === 'diner') g.position.set(target.pos[0], restY(target.pos) + 0.02, target.pos[1]);
        else if (target.model === 'bin' || target.model === 'doorstep') g.visible = false;
        else g.position.set(target.pos[0] + ((target.got % 3) - 1) * 0.25, J.floor + 0.55, target.pos[1]);
      } else {
        g.userData.label.visible = true;
        if (s.flee) { if (dt) runAway(s, dt); g.rotation.y = s.face || 0; g.position.set(s.pos[0], J.floor + (s.moving ? Math.abs(Math.sin(t * 11)) * 0.12 : 0), s.pos[1]); }
        else g.position.set(s.pos[0], restY(s.pos), s.pos[1]);
        if (s.ride) g.userData.actor?.update?.(dt, 0);
      }
    }
  }
  function tick(dt) {
    if (!J) return;
    const p = me();
    // the player went to the menu, loaded a level or the game was rebuilt: give the job up
    if (state().screen !== 'play' || !p || !W().hasContext(J.name) || W().getPlayerContext(p).name !== J.name) { stop(); return; }
    const run = J.run;
    const busy = window.InputEngine?.isAnyModalOpen?.();
    const pad = pads()[0];
    const r2 = !!pad?.buttons?.[7]?.pressed || !!pad?.buttons?.[7] && pad.buttons[7].value > 0.5, l2 = !!pad?.buttons?.[6]?.pressed;
    if (!busy) {
      // on foot R2 and L2 arrive through swallow(); at the wheel and on the results card they are read here
      const at = p.drivingCarId || J.ended;
      if (at && r2 && !J.prev.r2) { press(); if (!J) return; }
      if (J.ended && l2 && !J.prev.l2) { stop(); return; }
      J.hold = l2 && !run.carried.length && !p.drivingCarId ? J.hold + dt : 0;
      if (J.hold > 1.5) { stop(); return; }
    }
    J.prev = { r2, l2 };
    if (!busy && !J.ended) M.tick(run, dt);
    J.msgT = Math.max(0, J.msgT - dt);
    for (const s of M.passStations(run, xz(p))) { say('Beep! ' + s.name + ' scanned'); sound('playCountdownTick'); }
    const car = carOf(p);
    if (car && Math.hypot(car.vx || 0, car.vz || 0) < 1.5) { const s = M.board(run, [car.pos.x, car.pos.z]); if (s) { say(s.name, 4); sound('playCollectCoin'); } }
    sync(busy ? 0 : dt);
    if (run.over && !J.ended) finish();
    drawHud();
  }
  function finish() {
    const r = M.result(J.run);
    J.ended = r; r.coins = 0;
    const p = me();
    if (r.cash && window.InventoryEngine?.add) { try { window.InventoryEngine.add(p, 'coin', r.cash); r.coins = r.cash; } catch (e) { console.warn('job pay', e); } }
    try {
      const best = bests();
      if (!best[J.job.id] || r.stars > best[J.job.id].stars || (r.stars === best[J.job.id].stars && r.cash > best[J.job.id].cash)) { best[J.job.id] = { stars: r.stars, cash: r.cash }; localStorage.setItem('bf_jobs_best', JSON.stringify(best)); }
    } catch (e) { /* not saved */ }
    sound(r.won ? 'playCollectApple' : 'playCollectMaterial');
  }
  const bests = () => { try { return JSON.parse(localStorage.getItem('bf_jobs_best') || '{}'); } catch (e) { return {}; } };

  // ---------------------------------------------------------------- the panel on screen
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PANEL = 'background:rgba(2,6,23,.85);border:1px solid #334155;border-radius:14px;color:#f8fafc;padding:10px 14px;font:600 13px system-ui,sans-serif';
  const BTN = 'pointer-events:auto;cursor:pointer;border:1px solid #64748b;border-radius:10px;padding:6px 14px;color:#fff;font:800 13px system-ui,sans-serif';
  function hud() {
    let el = document.getElementById('job-hud');
    if (!el) {
      el = document.createElement('div'); el.id = 'job-hud';
      el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:60';
      el.innerHTML = `<div id="job-card" style="position:absolute;left:50%;top:64px;transform:translateX(-50%);min-width:320px;text-align:center;${PANEL}"></div>
        <div id="job-msg" style="position:absolute;left:50%;bottom:120px;transform:translateX(-50%);max-width:80vw;text-align:center;${PANEL}"></div>
        <button id="job-leave" type="button" style="position:absolute;right:16px;top:64px;background:#7f1d1d;${BTN}">Leave job</button>
        <div id="job-end" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;text-align:center;min-width:320px;${PANEL}"></div>`;
      document.body.appendChild(el);
      el.querySelector('#job-leave').onclick = (e) => { e.currentTarget.blur(); stop(); };
    }
    J.drawn = {};
    el.querySelector('#job-end').style.display = 'none';
  }
  function set(id, html) { if (J.drawn[id] === html) return; J.drawn[id] = html; const el = document.getElementById(id); if (el) { el.innerHTML = html; if (id === 'job-msg') el.style.display = html ? 'block' : 'none'; } }
  function prompt() {
    const run = J.run, p = me(), car = carOf(p);
    if (car) {
      if (run.carried.length && M.byId(run, run.carried[0]).ride) return 'R2 / R: let your passenger out';
      const drop = M.plan(run, xz(p), p.drivingCarId);
      if (drop.kind === 'deposit') return 'R2 / R: give ' + drop.source.name + ' to ' + drop.target.name;
      return J.job.things.some((t) => t.ride) ? 'Stop beside a waiting passenger' : 'Circle / X: get out';
    }
    const a = M.plan(run, xz(p));
    const v = vehicleNear(p);
    if (v && (a.kind === 'none' || a.kind === 'full')) {
      const def = window.Vehicles.defOf(v), used = slotsIn(v) + '/' + def.luggage;
      if (run.carried.length) return 'Triangle: load into the ' + def.name + ' (' + used + ' slots)';
      if ((run.stowed[v.id] || []).length) return 'Triangle: take out • Square: get on (' + used + ' slots)';
    }
    if (a.kind === 'pickup') return 'R2 / Square (F): pick up ' + a.source.name;
    if (a.kind === 'deposit') return 'R2 / Square (F): give ' + a.source.name + ' to ' + a.target.name;
    if (a.kind === 'needvia') return 'Take ' + a.source.name + ' over the scanner first';
    return '';
  }
  function stowedLine() {
    const out = Object.values(J.run.stowed).flat().map((id) => M.byId(J.run, id).name);
    return out.length ? '<div style="color:#fcd34d">Loaded: ' + esc(out.join(', ')) + '</div>' : '';
  }
  function drawHud() {
    const run = J.run, job = J.job;
    const left = job.time ? Math.max(0, job.time - run.time) : run.time;
    const carried = run.carried.map((id) => M.byId(run, id).name);
    let extra = '';
    if (job.showList) extra = '<div style="margin-top:4px">' + run.sources.filter((s) => s.required !== false).map((s) => `<span style="margin:0 5px;${s.state === 'done' ? 'color:#4ade80;text-decoration:line-through' : 'color:#fde68a'}">${esc(s.name)}</span>`).join('') + '</div>';
    set('job-card', `<div style="font-size:16px;font-weight:900;color:#7dd3fc">${esc(job.name)}</div>
      <div>&#9201; ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} &nbsp; &#10003; ${M.progress(run)} / ${M.goal(run)} &nbsp; &#129689; ${run.cash} &nbsp; &#10007; ${run.wrong}</div>
      <div style="color:#cbd5e1">Carrying: ${carried.length ? esc(carried.join(', ')) : 'nothing'}</div>${stowedLine()}${extra}`);
    set('job-msg', J.ended ? '' : esc(J.msgT > 0 ? J.msg : prompt()));
    const end = document.getElementById('job-end');
    if (J.ended && end && end.style.display === 'none') {
      const r = J.ended;
      end.style.display = 'block';
      end.innerHTML = `<div style="font-size:20px;font-weight:900">${r.won ? 'Job done!' : "Time's up"}</div>
        <div style="font-size:40px;color:#facc15">${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}</div>
        <div>${r.done} of ${r.total} delivered, ${r.wrong} mistakes, paid ${r.coins || r.cash} coins</div>
        <div style="margin-top:10px;display:flex;gap:10px;justify-content:center"><button type="button" id="job-again" style="background:#15803d;${BTN}">Again (R2 / R)</button><button type="button" id="job-done" style="background:#1d4ed8;${BTN}">Finish (L2 / K)</button></div>`;
      end.querySelector('#job-again').onclick = () => start(J.job.id);
      end.querySelector('#job-done').onclick = () => stop();
    }
  }

  // ---------------------------------------------------------------- job list
  function menuEl() {
    let el = document.getElementById('modal-jobs');
    if (el) return el;
    el = document.createElement('div'); el.id = 'modal-jobs'; el.className = 'hidden';
    el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(2,6,23,.92);align-items:flex-start;justify-content:center;overflow:auto';
    document.body.appendChild(el);
    const style = document.createElement('style');
    style.textContent = '#modal-jobs.hidden{display:none!important}#modal-jobs.flex{display:flex}#modal-jobs button.joypad-focus,#modal-jobs button:focus{outline:3px solid #facc15}';
    document.head.appendChild(style);
    return el;
  }
  async function open() {
    if (!data) await load();
    if (!data) return false;
    const el = menuEl(), best = bests();
    const card = (act, name, how, note) => `<button type="button" data-act="${esc(act)}" style="display:block;width:100%;text-align:left;margin:6px 0;cursor:pointer;background:#1e293b;border:1px solid #475569;border-radius:12px;padding:9px 12px;color:#f8fafc;font:600 12px system-ui,sans-serif"><b style="font-size:15px">${esc(name)}</b> <span style="color:#facc15">${note || ''}</span><br><span style="color:#cbd5e1">${esc(how)}</span></button>`;
    el.innerHTML = `<div style="width:min(1000px,94vw);margin:28px 0;color:#fff;font-family:system-ui,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="font:900 26px system-ui;color:#7dd3fc">Jobs</h2><button type="button" data-act="close" style="background:#7f1d1d;${BTN}">Close</button></div>
      <p style="font-size:13px;color:#cbd5e1">R2 or Square (F) picks up and hands over. L2 (K) puts down; hold it with empty hands to leave.</p>
      <div style="display:flex;gap:14px;flex-wrap:wrap">${data.venues.map((v) => `<div style="flex:1;min-width:260px"><h3 style="font:900 16px system-ui;color:#fde68a">${esc(v.name)}</h3>
        ${data.jobs.filter((j) => j.venue === v.id).map((j) => card('job:' + j.id, j.name, j.how, best[j.id] ? '★'.repeat(best[j.id].stars) : '')).join('')}
        ${(v.extra || []).map((x) => card('open:' + x.open, x.name, x.how)).join('')}</div>`).join('')}</div></div>`;
    el.onclick = (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      closeMenu();
      if (act.startsWith('job:')) start(act.slice(4));
      else if (act.startsWith('open:')) window[act.slice(5)]?.open?.();
    };
    if (window.UIEngine?.openModal) window.UIEngine.openModal('modal-jobs'); else el.classList.replace('hidden', 'flex');
    return true;
  }
  function closeMenu() {
    const el = document.getElementById('modal-jobs');
    if (!el || el.classList.contains('hidden')) return;
    if (window.UIEngine?.closeModal) window.UIEngine.closeModal('modal-jobs');
    el.classList.add('hidden'); el.classList.remove('flex');
  }

  window.Jobs = { open, close: closeMenu, start, stop, swallow, tick, load, active: () => !!J, session: () => J, data: () => data };
  load();
})();
