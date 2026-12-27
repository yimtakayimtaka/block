// node tools/test-vr.js - stick response curves, head-look maths and the VR controller mapping
const assert = require('assert');
global.localStorage = { getItem: () => null, setItem: () => {} };
const S = require('../js/sticks.js'), V = require('../js/vrview.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-6) => assert(Math.abs(a - b) < e, `${a} != ${b}`);
const L = S.DEFAULTS.left, R = S.DEFAULTS.right;

t('dead zone gives nothing, full push gives the sensitivity', () => {
  assert.deepStrictEqual(S.shape(0.1, 0.05, L), { x: 0, y: 0 });
  near(S.shape(1, 0, L).x, 1); near(S.shape(1, 0, { ...L, sens: 2 }).x, 2);
});
t('curved is gentler than linear for a small push', () => {
  assert(S.shape(0.4, 0, R).x < S.shape(0.4, 0, L).x);
});
t('diagonals keep their direction; invert flips up/down', () => {
  const d = S.shape(0.5, 0.5, R); near(d.x, d.y);
  assert(S.shape(0, 0.8, { ...R, invertY: true }).y < 0);
});
t('a fast flick is stronger than a slow push, then fades', () => {
  const pad = (i, x) => ({ index: i, axes: [0, 0, x, 0] });
  S.read(pad(1, 0), 'right', 1000); const fast = S.read(pad(1, 0.9), 'right', 1016).x;
  let slow; for (let k = 0; k <= 60; k++) slow = S.read(pad(2, 0.9 * k / 60), 'right', 1000 + k * 16).x;
  assert(fast > slow * 1.3, `${fast} vs ${slow}`);
  let later; for (let k = 1; k <= 120; k++) later = S.read(pad(1, 0.9), 'right', 1016 + k * 16).x;
  near(later, slow, 0.02);
});
t('bad saved settings are clamped', () => {
  const c = S.clean({ left: { dead: 9, sens: 'x', curve: 'zig' } });
  assert.strictEqual(c.left.dead, 0.6); assert.strictEqual(c.left.sens, 1); assert.strictEqual(c.left.curve, 'linear');
});

const quat = (yaw, pitch) => { // YXZ order, as a headset looking around
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
};
t('head yaw and pitch are read back from the headset orientation', () => {
  for (const [y, p] of [[0, 0], [0.7, 0.3], [-2.5, -0.8], [3, 1.0], [1.2, 1.5], [-1.2, -1.5]]) {
    const a = V.headAngles(quat(y, p)); near(a.yaw, y); near(a.pitch, p);
  }
});
t('head adds to the stick turn instead of replacing it', () => {
  const s = { headYaw: null, stickPitch: 0, applied: 0 }, p = { yaw: 1, pitch: 0.4 };
  V.applyHead(s, p, { yaw: 0, pitch: 0 }); near(p.yaw, 1); near(p.pitch, 0);
  V.applyHead(s, p, { yaw: 0.5, pitch: 0.2 }); near(p.yaw, 1.5); near(p.pitch, 0.2);
  p.yaw -= 0.3; p.pitch += 0.1;                      // right stick
  V.applyHead(s, p, { yaw: 0.5, pitch: 0.2 }); near(p.yaw, 1.2); near(p.pitch, 0.3);
  V.applyHead(s, p, { yaw: 0.5, pitch: 0 }); near(p.pitch, 0.1);
});
const btn = (v = 0) => ({ pressed: v > 0.5, value: v });
const hand = (h, pressed = [], axes = [0, 0, 0, 0]) => ({ handedness: h, gamepad: { axes, buttons: Array.from({ length: 6 }, (_, i) => btn(pressed.includes(i) ? 1 : 0)) } });
t('Touch controllers become one normal gamepad', () => {
  const pad = V.buildPad([hand('left', [0, 3], [0, 0, 0.2, -0.9]), hand('right', [0, 4], [0, 0, 0.5, 0.1])], { useAction: { padBtn: 2 }, jump: { padBtn: 0 }, placeItem: { padBtn: 3 } });
  assert.deepStrictEqual(pad.axes, [0.2, -0.9, 0.5, 0.1]);
  assert.deepStrictEqual(pad.buttons.map((b, i) => (b.pressed ? i : null)).filter((i) => i !== null), [0, 2, 3, 10]);
});
t('rebinding, snap turn and no-stick-pitch are respected', () => {
  const pad = V.buildPad([hand('right', [4], [0, 0, 0.9, 0.9])], { jump: { padBtn: 7 } }, { snap: true, stickPitch: false });
  assert(pad.buttons[7].pressed && !pad.buttons[0].pressed);
  assert.deepStrictEqual(pad.axes, [0, 0, 0, 0]);
  assert.strictEqual(V.buildPad([], {}), null);
});
console.log(n + ' passed');
