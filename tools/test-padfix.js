const assert = require('assert');
const P = require('../js/padfix.js');
const b = (on) => ({ pressed: !!on, value: on ? 1 : 0 });
const pad = (axes, buttons = []) => ({ id: 'usb', index: 0, mapping: '', axes, buttons: Array.from({ length: 17 }, (_, i) => b(buttons.includes(i))) });
const rest = { axes: [0, 0, 0, 0, 0, 0], buttons: [] };
// a pad whose left and up show on other axes
const map = { left: P.detect(pad([0, 0, 0, 0, 1, 0]), rest), right: P.detect(pad([1, 0, 0, 0, 0, 0]), rest), up: P.detect(pad([0, 0, 0, 0, 0, 0], [12]), rest), down: P.detect(pad([0, 1, 0, 0, 0, 0]), rest) };
assert.strictEqual(P.apply(pad([0, 0, 0, 0, 1, 0]), map).axes[0], -1);
assert.strictEqual(P.apply(pad([1, 0, 0, 0, 0, 0]), map).axes[0], 1);
const up = P.apply(pad([0, 0, 0, 0, 0, 0], [12]), map);
assert.strictEqual(up.axes[1], -1); assert.strictEqual(up.buttons[12].pressed, false);
assert.strictEqual(P.apply(pad([0, 1, 0, 0, 0, 0]), map).axes[1], 1);
// an axis that rests at -1 (a trigger style axis) still reads 0..1
const r2 = { axes: [-1], buttons: [] }, t = P.detect(pad([1]), r2);
assert.ok(P.apply(pad([-1]), { left: t }).axes[0] === 0);
console.log('ok - stick setup puts every direction back where the game expects it');
