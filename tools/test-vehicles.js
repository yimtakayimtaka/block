// node tools/test-vehicles.js - the vehicle rules (js/vehicles/model.js) and definitions (data/vehicles.json)
const assert = require('assert');
const M = require('../js/vehicles/model.js');
const data = require('../data/vehicles.json');
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok - ' + name); };
const defs = Object.fromEntries(data.vehicles.map((v) => [v.id, M.normalise(v)]));

test('every definition is usable: known motion, drive seat first, park spots exist', () => {
  for (const v of data.vehicles) {
    assert(M.MOTIONS.includes(v.motion), v.id);
    const d = defs[v.id];
    if (d.seats.length) assert(d.seats[0].tags.includes('drive') && d.seats[0].tags.some((t) => t === 'sit' || t === 'stand'), v.id);
    assert(d.seats.filter((s) => s.tags.includes('drive')).length <= 1, v.id);
  }
  for (const p of data.park) assert(defs[p.id], p.id);
});
test('seats fill in order and a full vehicle offers none', () => {
  const d = defs.family_car, riders = [null, null, null];
  for (let i = 0; i < 3; i++) { assert.strictEqual(M.freeSeat(d, riders), i); riders[i] = i; }
  assert.strictEqual(M.freeSeat(d, riders), -1);
  riders[0] = null; assert.strictEqual(M.freeSeat(d, riders), 0, 'the drive seat is taken again first');
  assert.strictEqual(M.freeSeat(defs.cargo_cart, []), -1);
});
test('tagged parts make seats too', () => {
  const d = M.normalise({ id: 'x', parts: [{ s: 'box', size: [1, 0.2, 1], at: [0, 1, 0], tags: ['sit'] }, { s: 'ball', size: [1], at: [0, 1, 0], tags: ['drive', 'stand'] }] });
  assert.deepStrictEqual(d.seats.map((s) => s.tags.join()), ['drive,stand', 'sit']);
  assert.strictEqual(d.seats[0].at[1], 2);
});
test('item sizes and luggage room', () => {
  const size = (id) => M.slotsOf(id, null, data.itemSlots);
  assert.strictEqual(size('knife'), 1); assert.strictEqual(size('bazooka'), 3); assert.strictEqual(size('coin'), 0);
  assert.strictEqual(M.slotsOf('bazooka', { slots: 5 }, data.itemSlots), 5);
  assert.strictEqual(M.roomFor(8, { bazooka: 2 }, 'knife', 10, size), 2);
  assert.strictEqual(M.roomFor(1, {}, 'bazooka', 1, size), 0);
  assert.strictEqual(M.roomFor(1, {}, 'coin', 50, size), 50);
});
test('skateboard: mashing does nothing, a push on the beat is strongest', () => {
  const B = defs.skateboard.board;
  assert.strictEqual(M.boardPush({ since: 0.1 }, 0, B).kind, 'early');
  const late = M.boardPush({ since: 2 }, 0, B), beat = M.boardPush({ since: 0.6 }, 0, B);
  assert.strictEqual(beat.kind, 'perfect'); assert(beat.speed > late.speed);
  let v = 0; for (let i = 0; i < 40; i++) v = M.boardPush({ since: 0.6 }, v, B).speed;
  assert(v <= B.maxSpeed);
});
test('ball: rolls with the stick, charges while held, launches on release', () => {
  const B = defs.rolling_ball.ball, v = { vx: 0, vz: 0, heading: 0, charge: 0 };
  for (let i = 0; i < 120; i++) M.ballStep(v, { dx: 1, dz: 0, hold: false }, 1 / 60, B);
  assert(v.vx > 5 && Math.abs(v.vz) < 0.01);
  for (let i = 0; i < 90; i++) M.ballStep(v, { dx: 0, dz: 1, hold: true }, 1 / 60, B);
  assert(v.charge === 1 && Math.hypot(v.vx, v.vz) < 0.2, 'winds up on the spot');
  const out = M.ballStep(v, { dx: 0, dz: 0, hold: false }, 1 / 60, B);
  assert(out && Math.abs(v.vz - B.launchSpeed) < 0.01);
});
test('motorbike: a hard start lifts the front, stick back holds it, rolling starts do not', () => {
  const st = { angle: 0, vel: 0 }; let max = 0;
  for (let i = 0; i < 40; i++) max = Math.max(max, M.wheelieStep(st, 1 / 60, { throttle: 1, speed: i / 6, back: 0 }));
  assert(max > 0.2, 'front comes up ' + max);
  for (let i = 0; i < 200; i++) M.wheelieStep(st, 1 / 60, { throttle: 1, speed: 15, back: 0 });
  assert.strictEqual(st.angle, 0);
  const held = { angle: 0, vel: 0 }; for (let i = 0; i < 120; i++) M.wheelieStep(held, 1 / 60, { throttle: 1, speed: 3, back: 1 });
  assert(held.angle > 0.5);
  const fast = { angle: 0, vel: 0 }; M.wheelieStep(fast, 1 / 60, { throttle: 1, speed: 15, back: 0 }); assert.strictEqual(fast.angle, 0);
});
test('tank: slow, turns on the spot, waits to reload', () => {
  const T = defs.tank.tank, v = { speed: 0, yaw: 0, turretYaw: 0, reload: 0 };
  let shots = 0; for (let i = 0; i < 600; i++) if (M.tankStep(v, { drive: 1, turn: 0, turret: 0, fire: true }, 1 / 60, T)) shots++;
  assert(Math.abs(v.speed - T.maxSpeed) < 0.01);
  assert.strictEqual(shots, 4, '10 s of holding fire with a 3 s reload');
  v.speed = 0; M.tankStep(v, { drive: 0, turn: 1, turret: -1, fire: false }, 0.5, T);
  assert(v.speed === 0 && v.yaw > 0 && v.turretYaw < 0);
});
test('boat: floats, settles, bobs, needs water to get going', () => {
  const spec = defs.boat.boat, v = { x: 0, z: 0, y: 2, vy: 0, vx: 0, vz: 0, yaw: 0, yawRate: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0 };
  const sea = () => 1.5, ys = [];
  for (let i = 0; i < 600; i++) { M.boatStep(v, { throttle: 0, reverse: 0, steer: 0 }, 1 / 60, i / 60, sea, -5, 1, spec); if (i > 300) ys.push(v.y); }
  const lo = Math.min(...ys), hi = Math.max(...ys);
  assert(lo > 0.8 && hi < 1.5, `rides at the waterline ${lo} ${hi}`); assert(hi - lo > 0.04, 'it bobs');
  for (let i = 0; i < 240; i++) M.boatStep(v, { throttle: 1, reverse: 0, steer: 1 }, 1 / 60, i / 60, sea, -5, 1, spec);
  assert(Math.hypot(v.vx, v.vz) > 4 && v.yaw > 0.5);
  const dry = Object.assign({}, v, { x: 0, y: 1, vx: 0, vz: 0, vy: 0, yaw: 0 });
  for (let i = 0; i < 240; i++) M.boatStep(dry, { throttle: 1, reverse: 0, steer: 0 }, 1 / 60, i / 60, () => null, 1, 1, spec);
  assert(Math.hypot(dry.vx, dry.vz) < 1.5 && dry.y === 1);
});
console.log(n + ' passed');
