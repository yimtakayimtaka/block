'use strict';
// vehicles/model.js - vehicle rules with no 3D or browser in them (tested by tools/test-vehicles.js).
// Seats, luggage slots, item sizes and the motion of each vehicle kind. Definitions live in data/vehicles.json.
// Heading convention (as everywhere in the game): forward = (sin yaw, cos yaw), yaw + turns LEFT, local +x = left.
(function () {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

  // ---------------------------------------------------------------- definitions and seats
  const MOTIONS = ['car', 'bike', 'board', 'ball', 'boat', 'oar', 'pedal', 'tank', 'none'];
  // seats: [{ tags:['drive','sit'|'stand'], at:[x,y,z], feet:[[..]], hands:[[..]] }]. A def without `seats`
  // may instead tag its shapes: a part tagged sit / stand / drive is a seat (on top of that part).
  function seatsOf(def) {
    let seats = def.seats;
    if (!seats) {
      seats = (def.parts || []).filter((p) => (p.tags || []).some((t) => t === 'sit' || t === 'stand' || t === 'drive'))
        .map((p) => ({ tags: p.tags.slice(), at: [p.at[0], p.at[1] + (p.s === 'ball' ? p.size[0] : p.s === 'box' ? p.size[1] / 2 : 0), p.at[2]] }));
    }
    seats = seats.map((s) => ({ tags: (s.tags || ['sit']).slice(), at: (s.at || [0, 0.7, 0]).slice(), feet: s.feet || [], hands: s.hands || [] }));
    // the drive seat is always seat 1
    const d = seats.findIndex((s) => s.tags.includes('drive'));
    if (d > 0) seats.unshift(seats.splice(d, 1)[0]);
    return seats;
  }
  const poseOf = (seat) => (seat && seat.tags.includes('stand') ? 'stand' : 'sit');
  function normalise(def) {
    const d = Object.assign({ name: def.id, icon: '🚗', motion: 'car', surface: def.motion === 'boat' || def.motion === 'oar' ? 'water' : 'land', luggage: 0, radius: 1.33, dims: { hw: 0.86, hl: 1.55 }, health: 220, parts: [], controls: '' }, def);
    if (!MOTIONS.includes(d.motion)) d.motion = 'car';
    d.seats = seatsOf(d);
    d.luggage = Math.max(0, Math.floor(d.luggage || 0));
    return d;
  }
  const freeSeat = (def, riders) => def.seats.findIndex((s, i) => riders[i] === null || riders[i] === undefined);
  const seatOf = (riders, id) => (riders || []).indexOf(id);
  // local point of a vehicle -> world
  function toWorld(pos, yaw, scale, local) {
    const s = scale || 1, c = Math.cos(yaw), n = Math.sin(yaw), x = local[0] * s, z = local[2] * s;
    return [pos.x + x * c + z * n, pos.y + local[1] * s, pos.z - x * n + z * c];
  }

  // ---------------------------------------------------------------- item sizes and luggage
  // How many slots ONE of an item takes. Order: the item's own `slots`, the table in vehicles.json, 1 (coins 0).
  function slotsOf(id, info, table) {
    if (info && info.slots !== undefined && info.slots !== null && info.slots !== '') return Math.max(0, Math.round(Number(info.slots) || 0));
    if (table && table[id] !== undefined) return table[id];
    return id === 'coin' ? 0 : 1;
  }
  const usedSlots = (items, size) => Object.keys(items || {}).reduce((a, id) => a + Math.max(0, items[id]) * size(id), 0);
  function roomFor(capacity, items, id, n, size, extraUsed) {
    const each = size(id);
    if (each <= 0) return n;
    return clamp(Math.floor((capacity - usedSlots(items, size) - (extraUsed || 0)) / each), 0, n);
  }

  // ---------------------------------------------------------------- skateboard: timed pushes
  // st = { since: seconds since the last push }. A press too soon does nothing; on the beat pushes hardest.
  function boardPush(st, speed, spec) {
    const B = spec || {}, min = B.minGap ?? 0.35, a = B.perfectFrom ?? 0.5, b = B.perfectTo ?? 0.85, max = B.maxSpeed ?? 12;
    if (st.since < min) return { kind: 'early', speed };
    const kind = st.since >= a && st.since <= b ? 'perfect' : 'push';
    const boost = (kind === 'perfect' ? (B.perfectBoost ?? 3.4) : (B.pushBoost ?? 2.0)) * clamp(1 - Math.max(0, speed) / (max * 1.15), 0.12, 1);
    st.since = 0;
    return { kind, speed: Math.min(max, Math.max(0, speed) + boost) };
  }

  // ---------------------------------------------------------------- stand-on ball
  // v = { vx, vz, charge, heading, held, launched }. input = { dx, dz (world direction, length <= 1), hold }
  function ballStep(v, input, dt, spec) {
    const B = spec || {}, roll = B.rollSpeed ?? 5.5, chargeTime = B.chargeTime ?? 1.2, launch = B.launchSpeed ?? 19;
    const len = Math.hypot(input.dx, input.dz);
    if (len > 0.1) v.heading = Math.atan2(input.dx, input.dz);
    let out = null;
    if (input.hold) {
      v.charge = clamp((v.charge || 0) + dt / chargeTime, 0, 1);
      v.held = true;
      v.vx -= v.vx * ease(3, dt); v.vz -= v.vz * ease(3, dt);
    } else if (v.held) {
      const sp = launch * Math.max(0.25, v.charge);
      v.vx = Math.sin(v.heading) * sp; v.vz = Math.cos(v.heading) * sp;
      out = { speed: sp };
      v.held = false; v.charge = 0;
    } else {
      const speed = Math.hypot(v.vx, v.vz);
      if (speed > roll + 0.5) {          // still flying after a launch: it slows slowly and can be nudged
        const k = Math.max(0, speed - (B.friction ?? 5) * dt) / speed;
        v.vx = v.vx * k + input.dx * 3 * dt; v.vz = v.vz * k + input.dz * 3 * dt;
      } else {
        const k = ease(len > 0.1 ? (B.response ?? 3) : 1.6, dt);
        v.vx += (input.dx * roll - v.vx) * k; v.vz += (input.dz * roll - v.vz) * k;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- motorbike wheelie
  // st = { angle, vel, pull }. A hard start (throttle newly opened at low speed) throws the front up;
  // holding the stick back keeps it up, letting go or braking drops it.
  function wheelieStep(st, dt, i, spec) {
    const W = spec || {};
    if (i.throttle > 0 && !st.wasOn && i.speed < (W.fromSpeed ?? 7)) st.vel += (W.kick ?? 3.6) * (1 - Math.max(0, i.speed) / 14);
    st.wasOn = i.throttle > 0;
    const lift = i.throttle > 0 ? (i.back || 0) * (W.hold ?? 7.5) : 0;
    st.vel += (lift - (W.gravity ?? 6) * Math.cos(st.angle) * (st.angle > 0 || st.vel > 0 ? 1 : 0) - (i.brake ? 14 : 0) - st.vel * 1.5) * dt;
    st.angle += st.vel * dt;
    const max = W.max ?? 0.75;
    if (st.angle > max) { st.angle = max; st.vel = Math.min(0, st.vel); }
    if (st.angle <= 0) { st.angle = 0; st.vel = Math.max(0, st.vel); }
    return st.angle;
  }

  // ---------------------------------------------------------------- tank
  // v = { speed, yaw, turretYaw (relative to the hull), reload }. i = { drive -1..1, turn -1..1 (+ left), turret -1..1 (+ left), fire }
  function tankStep(v, i, dt, spec) {
    const T = spec || {}, max = T.maxSpeed ?? 4.5;
    const target = i.drive * (i.drive >= 0 ? max : max * 0.6);
    const acc = (Math.abs(target) > Math.abs(v.speed) ? (T.acceleration ?? 3) : (T.brake ?? 7)) * dt;
    v.speed += clamp(target - v.speed, -acc, acc);
    v.yaw += i.turn * (T.turnRate ?? 1.0) * dt;
    v.turretYaw += i.turret * (T.turretRate ?? 1.3) * dt;
    v.reload = Math.max(0, v.reload - dt);
    if (i.fire && v.reload <= 0) { v.reload = T.reload ?? 3; return true; }
    return false;
  }

  // ---------------------------------------------------------------- boat
  const wave = (x, z, t) => 0.07 * Math.sin(x * 0.9 + t * 1.7) + 0.05 * Math.sin(z * 1.3 - t * 2.3) + 0.03 * Math.sin((x + z) * 2.1 + t * 3.1);
  // v = { x, z, y, vy, vx, vz, yaw, yawRate, pitch, pitchV, roll, rollV }
  // i = { throttle, reverse, steer (+ left) }. water(x, z) -> surface height or null. ground = floor height under the hull.
  function boatStep(v, i, dt, t, water, ground, load, spec) {
    const B = spec || {}, hl = B.halfLength ?? 1.8, hw = B.halfWidth ?? 0.9;
    const draft = (B.draft ?? 0.3) + 0.05 * (load || 0);
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), lx = fz, lz = -fx;
    const at = (f, l) => { const x = v.x + fx * f + lx * l, z = v.z + fz * f + lz * l, s = water(x, z); return s === null ? null : s + wave(x, z, t); };
    const c = at(0, 0), bow = at(hl, 0), stern = at(-hl, 0), left = at(0, hw), right = at(0, -hw);
    const wet = [c, bow, stern, left, right].filter((h) => h !== null);
    const level = wet.length ? wet.reduce((a, b) => a + b, 0) / wet.length : null;
    const floating = level !== null && v.y <= level + 0.35 && level - draft > ground - 0.2;
    let splash = 0;
    if (floating) {
      if (!v.floating && v.vy < -3) { splash = -v.vy; v.vy *= 0.35; }
      v.vy += ((level - draft - v.y) * (B.buoyancy ?? 24) - v.vy * (B.damping ?? 3.2)) * dt;
      v.y += v.vy * dt;
    } else {
      v.vy -= 25 * dt; v.y += v.vy * dt;
      if (v.y <= ground) { v.y = ground; v.vy = 0; }
    }
    v.floating = floating;
    let fwd = v.vx * fx + v.vz * fz, side = v.vx * lx + v.vz * lz;
    const drive = i.throttle * (B.acceleration ?? 7) - i.reverse * (B.acceleration ?? 7) * 0.5;
    if (floating) {
      fwd += (drive - fwd * (B.drag ?? 0.45) - fwd * Math.abs(fwd) * 0.02) * dt;
      side -= side * ease(2.8, dt);          // a hull slips sideways a little, then bites
    } else {
      fwd += drive * 0.3 * dt; fwd -= fwd * ease(3, dt); side -= side * ease(6, dt);   // aground: push off slowly
    }
    fwd = clamp(fwd, -(B.maxSpeed ?? 11) * 0.4, B.maxSpeed ?? 11);
    // the rudder only bites with water moving past it
    const bite = floating ? clamp(Math.abs(fwd) / 4, i.throttle || i.reverse ? 0.3 : 0, 1) * (fwd < -0.2 ? -1 : 1) : 0.15;
    v.yawRate += (i.steer * (B.turnRate ?? 1.3) * bite - v.yawRate) * ease(2.2, dt);
    v.yaw += v.yawRate * dt;
    v.vx = Math.sin(v.yaw) * fwd + Math.cos(v.yaw) * side;
    v.vz = Math.cos(v.yaw) * fwd - Math.sin(v.yaw) * side;
    const or = (h) => (h === null ? (c === null ? v.y + draft : c) : h);
    const pT = floating ? clamp(-Math.atan2(or(bow) - or(stern), 2 * hl), -0.4, 0.4) - i.throttle * 0.09 : 0;
    const rT = floating ? clamp(Math.atan2(or(left) - or(right), 2 * hw), -0.4, 0.4) + clamp(v.yawRate * fwd / 40, -0.2, 0.2) : 0;
    v.pitchV += (18 * (pT - v.pitch) - 3 * v.pitchV) * dt; v.pitch += v.pitchV * dt;
    v.rollV += (16 * (rT - v.roll) - 2.6 * v.rollV) * dt; v.roll += v.rollV * dt;
    return { floating, splash, speed: fwd };
  }

  // which of the middle, bow and stern are over water: a boat may not move to where fewer of them are
  function hullOnWater(x, z, yaw, halfLength, water) {
    const fx = Math.sin(yaw) * halfLength, fz = Math.cos(yaw) * halfLength;
    const wet = [[x, z], [x + fx, z + fz], [x - fx, z - fz]].map(([a, b]) => water(a, b) !== null);
    return { centre: wet[0], count: wet.filter(Boolean).length };
  }
  const api = { hullOnWater, MOTIONS, seatsOf, poseOf, normalise, freeSeat, seatOf, toWorld, slotsOf, usedSlots, roomFor, boardPush, ballStep, wheelieStep, tankStep, boatStep, wave, clamp };
  if (typeof window !== 'undefined') window.VehicleModel = api;
  else module.exports = api;
})();
