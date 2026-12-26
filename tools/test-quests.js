// node tools/test-quests.js  - global quest engine (no browser)
const assert = require('assert'), fs = require('fs'), path = require('path');
global.QLangInstall = require('../js/qlang/builtins.js');
const Q = require('../js/qlang/core.js'); global.QLangInstall(Q);
const G = require('../js/quests.js');
const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'quests.json'), 'utf8'));

function world(defs, settings) {
  const inv = {}, st = {}, notes = [], p = { id: 0, level: 1, xp: 0 };
  const env = { defs: () => defs.map(G.normalize), settings: () => settings || {}, state: () => st, save: () => {}, pid: (q) => String(q.id), first: () => p, level: (q) => q.level, xp: (q) => q.xp,
    count: (q, id) => inv[id.replace(/ /g, '_')] || 0, itemId: (n) => n.replace(/ /g, '_'), give: (q, id, n) => { inv[id] = (inv[id] || 0) + n; }, addXp: (q, n) => { q.xp += n; }, itemName: (i) => i, notify: (q, t) => notes.push(t) };
  return { e: G.create(env), inv, st, notes, p, setBlueprint: (b) => { env.blueprint = b; } };
}
const q = (id, reqs, more) => Object.assign({ id, name: id, requirements: reqs }, more || {});
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('shipped quests have no script errors and valid follow-ons', () => {
  const ids = shipped.quests.map(x => x.id);
  for (const d of shipped.quests.map(G.normalize)) { world(shipped.quests); assert.deepStrictEqual(G.problems(d), [], d.id); d.next.forEach(x => assert(ids.includes(x), x)); }
});
t('item pick up adds a quest, collect reward, follow-on appears', () => {
  const w = world(shipped.quests);
  w.e.step(w.p); assert.strictEqual(w.e.status(w.p, 'apples_5'), 'none');
  w.inv.apple = 1; w.e.step(w.p); assert.strictEqual(w.e.status(w.p, 'apples_5'), 'active');
  assert.deepStrictEqual(w.e.progress(w.p, 'apples_5').map(r => [r.cur, r.need]), [[1, 5]]);
  w.inv.apple = 5; w.e.step(w.p); assert.strictEqual(w.e.status(w.p, 'apples_5'), 'completed');
  assert.strictEqual(w.e.status(w.p, 'apples_10'), 'none', 'not before the reward is collected');
  assert(w.e.collect(w.p, 'apples_5')); assert.strictEqual(w.inv.coin, 15); assert.strictEqual(w.p.xp, 30);
  assert.strictEqual(w.e.status(w.p, 'apples_5'), 'closed'); assert.strictEqual(w.e.status(w.p, 'apples_10'), 'active');
  assert(!w.e.collect(w.p, 'apples_5'), 'no second reward'); assert(!w.e.add(w.p, 'apples_5'));
});
t('counters are measured from the moment the quest starts; auto reward', () => {
  const w = world([q('a', ['jumped 6', 'walked 1000', 'defeated worm 3'], { rewardMode: 'auto', reward: { items: { coin: 1 } } })]);
  w.e.event(w.p, 'jump', null, 50); w.e.event(w.p, 'defeat', 'worm', 9); w.e.add(w.p, 'a'); w.e.step(w.p);
  assert.strictEqual(w.e.status(w.p, 'a'), 'active');
  w.e.event(w.p, 'jump', null, 6); w.e.event(w.p, 'steps', null, 1000.5); w.e.event(w.p, 'defeat', 'worm', 2); w.e.step(w.p);
  assert.deepStrictEqual(w.e.progress(w.p, 'a').map(r => r.cur), [6, 1000, 2]);
  w.e.event(w.p, 'defeat', 'worm'); w.e.step(w.p); assert.strictEqual(w.e.status(w.p, 'a'), 'closed'); assert.strictEqual(w.inv.coin, 1);
});
t('time limit: fails, stays closed for good; met on the last tick still counts', () => {
  const w = world([q('a', ['hasinventory apple 1'], { timeLimit: 10 }), q('b', ['hasinventory pear 1'], { timeLimit: 10 })]);
  w.e.add(w.p, 'a'); w.e.add(w.p, 'b'); w.e.timers(w.p, 9); w.inv.pear = 1; w.e.timers(w.p, 2);
  assert.strictEqual(w.e.status(w.p, 'a'), 'failed'); assert.strictEqual(w.e.status(w.p, 'b'), 'completed');
  assert(!w.e.add(w.p, 'a')); assert(!w.e.activate(w.p, 'a').ok); w.inv.apple = 1; w.e.step(w.p); assert.strictEqual(w.e.status(w.p, 'a'), 'failed');
});
t('active limit, level and manual start', () => {
  const w = world([q('a', ['jumped 1']), q('b', ['jumped 1']), q('c', ['jumped 1'], { level: 3 }), q('d', ['jumped 1'], { autoStart: false })], { maxActive: 1 });
  ['a', 'b', 'c', 'd'].forEach(i => w.e.add(w.p, i)); assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(i => w.e.status(w.p, i)), ['active', 'waiting', 'waiting', 'waiting']);
  assert(/already/.test(w.e.activate(w.p, 'd').error)); assert(/level 3/.test(w.e.activate(w.p, 'c').error));
  w.e.event(w.p, 'jump'); w.e.check(w.p); w.e.fill(w.p); assert.strictEqual(w.e.status(w.p, 'b'), 'active');
});
t('giver: talking hands in and hands out; script words drive quests', () => {
  const w = world([q('a', ['hasinventory wooden axe 1'], { giver: 'Old Bram', addOnTalk: true, rewardMode: 'giver', reward: { xp: 5 } })]);
  w.e.visit(w.p, ['someone', 'Nobody']); assert.strictEqual(w.e.status(w.p, 'a'), 'none');
  w.e.visit(w.p, ['old bram']); assert.strictEqual(w.e.status(w.p, 'a'), 'active');
  w.inv.wooden_axe = 1; w.e.visit(w.p, ['Old Bram']); assert.strictEqual(w.e.status(w.p, 'a'), 'closed'); assert.strictEqual(w.p.xp, 5);
  const ctx = { p: w.p }; assert.strictEqual(Q.run('quest a = "closed"', ctx, { expr: true }).value, 1); assert.strictEqual(Q.run('questdone a', ctx, { expr: true }).value, 1);
  Q.run('quest reset a', ctx); Q.run('quest add a', ctx); assert.strictEqual(Q.run('? quest a', ctx).value, 'active');
  Q.run('quest start plain_flag', ctx); assert.strictEqual(Q.run('? quest plain_flag', ctx).value, 'active', 'old simple flags still work');
});
t('players keep their own quests', () => {
  const w = world([q('a', ['jumped 1'])]), p2 = { id: 1, level: 1, xp: 0 }; w.e.add(w.p, 'a'); w.e.add(p2, 'a'); w.e.event(p2, 'jump'); w.e.check(w.p); w.e.check(p2);
  assert.deepStrictEqual([w.e.status(w.p, 'a'), w.e.status(p2, 'a')], ['active', 'completed']);
});
t('export / import: add as new, overwrite by name, chains kept', () => {
  const cur = shipped.quests.map(G.normalize), txt = G.exportText(cur.filter(d => d.id.startsWith('apples')));
  const a = G.importText(txt, 'new', cur); assert.strictEqual(a.added, 2); assert.strictEqual(a.defs.length, cur.length + 2);
  const five = a.defs.find(d => d.name === 'Collect 5 apples (2)'); assert(five); assert.deepStrictEqual(five.next, ['apples_10_2']);
  const changed = JSON.parse(txt); changed.quests[0].description = 'changed'; changed.quests[0].id = 'other_id';
  const b = G.importText(JSON.stringify(changed), 'overwrite', cur); assert.deepStrictEqual([b.added, b.replaced, b.defs.length], [0, 2, cur.length]);
  assert.strictEqual(b.defs.find(d => d.id === 'apples_5').description, 'changed');
  assert(!G.importText('nope', 'new', cur).ok); assert(!G.importText('{"a":1}', 'new', cur).ok);
  assert.deepStrictEqual(G.parseItems('apple 3, wooden axe, coin 10'), { apple: 3, wooden_axe: 1, coin: 10 });
});
t('blueprint quest: placed when active, kept when built, removed with the reward', () => {
  const sites = new Map(); let built = 0;
  const w = world([q('h', [], { blueprint: { object: 'hut', x: 1, y: 1, z: 2 } })]);
  const env = { placeAt: (o, x, y, z, key) => (sites.has(key) ? 'exists' : (sites.set(key, o), 'placed')), removeQuest: (k) => sites.delete(k), builtAt: () => ({ done: built, total: 4, pct: built * 25 }), existsAt: () => true };
  w.setBlueprint(env);
  w.e.add(w.p, 'h'); w.e.step(w.p); assert(sites.has('0:h')); assert.deepStrictEqual(w.e.progress(w.p, 'h').map(r => [r.cur, r.need]), [[0, 4]]);
  built = 4; w.e.step(w.p); assert.strictEqual(w.e.status(w.p, 'h'), 'completed'); assert(sites.has('0:h'), 'still there before the reward');
  w.e.collect(w.p, 'h'); assert(!sites.has('0:h'));
});
console.log(n + ' quest tests passed');
