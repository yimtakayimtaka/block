// node tools/test-qgame.js - the game words (inventory, stat, tile, entity, quest, time) against a fake game
const assert = require('assert'); const bag = { wood: 5, apple: 0, coin: 2 };
const blocks = new Map([['1,1,1', { x: 1, y: 1, z: 1, type: 'grass' }], ['2,1,1', { x: 2, y: 1, z: 1, type: 'grass' }], ['9,9,9', { x: 9, y: 9, z: 9, type: 'stone' }]]);
const P = { id: 0, name: 'Ann', hp: 50, pos: { x: 1, y: 1, z: 1 } };
global.localStorage = { getItem() { return null; }, setItem() { } };
global.window = { InventoryEngine: { allIds: () => ['wood', 'apple', 'coin', 'blue_sword'], count: (p, id) => bag[id] || 0, add: (p, id, n) => { bag[id] = (bag[id] || 0) + n; }, remove: (p, id, n) => { bag[id] = (bag[id] || 0) - n; return true; } },
  SaveGame: { now: () => ({ hour: 21, minute: 5, day: 3, year: 1, season: 'Winter', dayIndex: 4 }) } };
const Q = global.window.QLang = require('../js/qlang/core.js'); require('../js/qlang/builtins.js')(Q); require('../js/qlang/game.js');
window.QGame.init({ players: () => [P], blocks: () => blocks, animals: () => [{ kind: 'blue_butterfly', hp: 1, pos: { x: 1, y: 1, z: 1 } }, { kind: 'blue_butterfly', hp: 1, pos: { x: 50, y: 1, z: 1 } }] });
Q.registerMacro('hasitem', { params: ['i', 'n'], code: 'inventory contains $1 $2' }); Q.registerMacro('heal', { params: ['n'], code: 'stat hp += $1' });
const v = (c) => { const r = Q.run(c, { p: P }); assert(r.ok, c + ' -> ' + r.error); return r.value; };
assert.strictEqual(v('IF inventory contains iWood 5 and coin 2'), 1); assert.strictEqual(v('IF inventory contains wood 6'), 0); assert.strictEqual(v('? inventory Blue_Sword'), 0);
v('inventory apple 3'); assert.strictEqual(bag.apple, 3); v('inventory remove apple 1'); assert.strictEqual(bag.apple, 2); v('inventory iWood -2'); assert.strictEqual(bag.wood, 3);
v('stat hp += 10'); assert.strictEqual(P.hp, 60); assert.strictEqual(v('stat hp > 55'), 1); v('stat coins = 10'); assert.strictEqual(bag.coin, 10);
assert.strictEqual(v('time hour'), 21); assert.strictEqual(v('time night'), 1); assert.strictEqual(v('season = "winter"'), 1); assert.strictEqual(v('time clock'), '21:05');
assert.strictEqual(v('tile at 1 1 1'), 'grass'); assert.strictEqual(v('tile at 5 5 5'), 'air'); assert.strictEqual(v('tile count grass'), 2); assert.strictEqual(v('tile count grass 0 0 0 1 1 1'), 1); assert.strictEqual(v('tile near stone 3'), 0);
assert.strictEqual(v('entity count blue_butterfly'), 2); assert.strictEqual(v('entity near blue_butterfly 5'), 1); assert.strictEqual(v('entity count blue_butterfly >= 3'), 0);
assert.strictEqual(v('quest bridge'), 'none'); v('quest start bridge'); assert.strictEqual(v('? quest bridge = "active"'), 1); v('quest done bridge'); assert.strictEqual(v('? quest bridge'), 'done');
assert.strictEqual(v('player name'), 'Ann'); assert.strictEqual(v('if hasitem apple 2 then "yes" else "no"'), 'yes'); v('heal 5'); assert.strictEqual(P.hp, 65);
console.log('qgame tests passed');
