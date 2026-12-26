// node tools/test-party.js - seats, saved players, teams and scoring for the multiplayer party (js/party/model.js)
const assert = require('assert');
const M = require('../js/party/model.js');
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

test('keyboard always takes seat 1, pads follow in join order', () => {
  const s = []; M.join(s, 0); M.join(s, 1); M.join(s, 'kb');
  assert.deepStrictEqual(s.map(x => x.device), ['kb', 0, 1]);
  assert.strictEqual(M.join(s, 0), null);
  assert.ok(M.leave(s, 0)); assert.deepStrictEqual(s.map(x => x.device), ['kb', 1]);
});
test('no more than ' + M.MAX + ' seats', () => {
  const s = []; for (let i = 0; i < 12; i++) M.join(s, i); assert.strictEqual(s.length, M.MAX);
});
test('strips up to four, then two rows', () => {
  assert.deepStrictEqual(M.grid(3), { cols: 3, rows: 1 }); assert.deepStrictEqual(M.grid(4), { cols: 4, rows: 1 });
  assert.deepStrictEqual(M.grid(5), { cols: 4, rows: 2 });
});
test('players are remembered and found again by controller', () => {
  const list = [], seat = { device: 2, name: 'Ann', profileId: '', cfg: { parts: {} } };
  M.upsertProfile(list, seat, 1); seat.name = 'Annie'; M.upsertProfile(list, seat, 2);
  assert.strictEqual(list.length, 1); assert.strictEqual(list[0].name, 'Annie');
  assert.strictEqual(M.lastProfile(list, 2, []).id, seat.profileId);
  assert.strictEqual(M.lastProfile(list, 2, [seat.profileId]), null);
});
test('team colour goes on the shirt without changing the saved look', () => {
  const cfg = { shirtColor: '#000000' }; assert.strictEqual(M.dress(cfg, '#ef4444').shirtColor, '#ef4444'); assert.strictEqual(cfg.shirtColor, '#000000');
});
test('teams need players on two sides', () => {
  assert.ok(!M.teamsOk([{ team: 0 }, { team: 0 }], 2)); assert.ok(M.teamsOk([{ team: 0 }, { team: 1 }], 2)); assert.ok(M.teamsOk([{ team: 0 }], 2));
});
test('ranking shares ties and gives nothing for nothing', () => {
  const seats = [{}, {}, {}];
  assert.deepStrictEqual(M.rank([5, 9, 5], seats, 0).map(r => [r.key, r.rank, r.points]), [['p1', 1, 3], ['p0', 2, 2], ['p2', 2, 2]]);
  assert.ok(M.rank([0, 0, 0], seats, 0).every(r => r.points === 0));
});
test('team scores add up and the leaderboard totals games', () => {
  const seats = [{ team: 0 }, { team: 1 }, { team: 0 }];
  const a = M.rank([2, 3, 2], seats, 2), b = M.rank([0, 4, 0], seats, 2);
  assert.strictEqual(a[0].key, 't0'); assert.strictEqual(a[0].value, 4);
  const t = M.standings([a, b]); assert.deepStrictEqual(t.map(r => r.points), [3, 3]);
});
console.log(n + ' passed');
