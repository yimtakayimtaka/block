'use strict';
const assert = require('assert');
const L = require('../js/enemies/enemy_logic.js');
const data = L.normData(require('../data/enemies.json'));
let n = 0; const t = (name, fn) => { fn(); n++; };
const beh = (id) => data.behaviours.find(b => b.id === id);
// a fake enemy: what it can do is listed in `can`
function host(v, can, log) {
  return {
    behaviour: (id) => (v.scripts && v.scripts[id] ? { script: v.scripts[id] } : beh(id)),
    action: (verb, args) => { const key = [verb].concat(args).join(' '); log.push(key); return can.some(c => key === c || verb === c); },
    find: () => log.push('find'), say: (s) => log.push('say ' + s),
    ctx: { enemy: { self: (a) => a[0] === 'has' ? !!v.has : v[a[0]] || 0, hero: (a) => v.hero[a[0]], target: () => 1 } }
  };
}
const me = (o) => Object.assign({ hppct: 100, level: 3, hero: { level: 3 } }, o);
t('shipped data is valid', () => {
  for (const b of data.behaviours) assert.deepStrictEqual(L.lint(b.script, data.behaviours.map(x => x.id)), [], b.id);
  for (const e of data.enemies) { for (const m of e.moves) assert(data.moves.some(x => x.id === m), e.id + ' ' + m); for (const b of e.behaviours) assert(beh(b), b); }
});
t('behaviours run in order until an action works', () => {
  const log = []; const r = L.takeTurn(['survive', 'caster', 'basic'], host(me(), ['attack'], log));
  assert.strictEqual(r.action, 'attack'); assert.deepStrictEqual(log, ['find', 'cast random', 'find', 'attack']);
});
t('low hp cures and stops; cannot cure -> flee', () => {
  let log = []; assert.strictEqual(L.takeTurn(['survive', 'basic'], host(me({ hppct: 20 }), ['cure', 'flee'], log)).action, 'cure'); assert.deepStrictEqual(log, ['cure']);
  log = []; assert.strictEqual(L.takeTurn(['survive', 'basic'], host(me({ hppct: 20 }), ['flee'], log)).action, 'flee'); assert.deepStrictEqual(log, ['cure', 'flee']);
});
t('level difference', () => { const log = []; assert.strictEqual(L.takeTurn(['coward'], host(me({ level: 1, hero: { level: 20 } }), ['flee'], log)).action, 'flee'); });
t('all in one script: item, jump, become', () => {
  let log = []; assert.strictEqual(L.takeTurn(['smart'], host(me({ hppct: 40, has: true }), ['useitem'], log)).action, 'useitem'); assert.deepStrictEqual(log, ['useitem potion']);
  log = []; const ids = ['smart']; const r = L.takeTurn(ids, host(me({ hppct: 10 }), ['flee'], log));
  assert.strictEqual(r.action, 'flee'); assert.strictEqual(ids[0], 'panic'); assert(log.includes('say Aargh!'));
});
t('next, exit, skip, else, variables, loops', () => {
  const log = [];
  const s = { a: 'var k = 1\nk += 1\nif k = 2 then skip 1\nattack\nif k > 5 then flee else next\nattack', b: 'exit\nattack', loop: ':x\njump x', ping: 'use pong', pong: 'use ping' };
  assert.strictEqual(L.takeTurn(['a', 'b'], host(me({ scripts: s }), ['attack', 'flee'], log)).action, 'exit'); assert.deepStrictEqual(log, []);
  assert.strictEqual(L.takeTurn(['loop'], host(me({ scripts: s }), [], log)).done, false);
  assert.strictEqual(L.takeTurn(['ping'], host(me({ scripts: s }), [], log)).done, false);
});
t('lint finds mistakes', () => { assert.strictEqual(L.lint('jump nowhere\nif self hp < then attack\nif self hp attack\nuse nothing', ['basic']).length, 4); });
t('speed sets the wait', () => { assert(L.waitTime(4) > L.waitTime(10)); assert.strictEqual(L.waitTime(10), 2); });
t('damage: defence, evasion, elements', () => {
  const g = data.enemies.find(e => e.id === 'rock_golem');
  assert.strictEqual(L.mitigate(g, 20, '', () => 0.99).amount, 14);
  assert.strictEqual(L.mitigate(g, 20, 'water').amount, 24);
  assert.strictEqual(L.mitigate(g, 20, 'fire').amount, 4);
  assert.strictEqual(L.mitigate(data.enemies.find(e => e.id === 'pond_sprite'), 20, '', () => 0.1).miss, true);
});
t('loot chance', () => { const e = data.enemies[0]; assert.strictEqual(L.rollLoot(e, () => 0.99).length, 1); assert.strictEqual(L.rollLoot(e, () => 0).length, 2); });
console.log('enemies: ' + n + ' passed');
