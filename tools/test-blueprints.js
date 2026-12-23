const B = require('../js/blueprint15.js');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const obj = { name: 'Room', blocks: [
  ...Array.from({ length: 34 }, (_, i) => ({ dx: i % 6, dy: 0, dz: Math.floor(i / 6), type: 'dirt' })),
  { dx: 1, dy: 1, dz: 1, type: 'table' }, { dx: 2, dy: 1, dz: 0, type: 'door' }, { dx: 3, dy: 1, dz: 0, type: '' } ] };
const cells = B.plan(obj, 10, 5, -3);
ok(cells.length === 36, 'empty type skipped'); ok(cells[0].x === 10 && cells[0].y === 5 && cells[0].z === -3, 'origin offset');
const c = B.counts(cells); ok(c.dirt === 34 && c.table === 1 && c.door === 1, 'counts'); ok(B.fmt(c) === '34 dirt, 1 table, 1 door', 'fmt ' + B.fmt(c));
const world = new Map(); const key = (x, y, z) => x + ',' + y + ',' + z; const typeAt = (x, y, z) => world.get(key(x, y, z)) || '';
let p = B.progress(cells, typeAt); ok(p.pct === 0 && p.missing.length === 36, 'empty = 0%');
ok(B.canPlace(cells, typeAt, () => true).ok, 'free is green');
world.set(key(10, 5, -3), 'stone'); ok(!B.canPlace(cells, typeAt, () => true).ok, 'blocking tile is red'); world.delete(key(10, 5, -3));
ok(!B.canPlace(cells, typeAt, (x) => x < 12).ok, 'out of bounds is red');
for (let i = 0; i < 18; i++) world.set(key(cells[i].x, cells[i].y, cells[i].z), 'dirt');
p = B.progress(cells, typeAt); ok(p.pct === Math.floor(18 * 100 / 36) && p.done === 18, 'half done ' + p.pct);
world.set(key(cells[20].x, cells[20].y, cells[20].z), 'wood'); p = B.progress(cells, typeAt); ok(p.wrong.length === 1 && p.done === 18, 'wrong tile counted as wrong');
ok(B.remaining(p).wood === undefined && B.remaining(p).dirt === 16, 'remaining counts wrong cells by expected type: ' + JSON.stringify(B.remaining(p)));
ok(B.canPlace(cells, typeAt, () => true).ok === false, 'a wrong tile blocks a new shadow');
ok(JSON.stringify(B.shortfall({ dirt: 5, table: 1 }, (t) => ({ dirt: 5, table: 0 })[t])) === '{"table":1}', 'shortfall');
ok(B.shortfall({ dirt: 1 }, () => 9) === null, 'no shortfall');
for (const b of cells) world.set(key(b.x, b.y, b.z), b.type); p = B.progress(cells, typeAt); ok(p.pct === 100 && !p.wrong.length, '100% complete');
ok(B.inside(cells, 11, 5, -2, 0) && !B.inside(cells, 40, 5, 40, 0), 'inside bounds');

// build animation schedule
for (const n of [1, 2, 10, 20, 21, 100, 800]) {
  const t = B.schedule(n, 5, 0.25);
  ok(t.length === n && t[0] === 0, 'schedule length ' + n);
  let maxGap = 0, accel = true; for (let i = 1; i < n; i++) { const g = t[i] - t[i - 1]; maxGap = Math.max(maxGap, g); if (i > 1 && g > t[i - 1] - t[i - 2] + 1e-9) accel = false; }
  ok(maxGap <= 0.25 + 1e-9, 'max gap ' + n + ' ' + maxGap); ok(t[n - 1] <= 5 + 1e-9, 'total <= 5s for ' + n + ': ' + t[n - 1]); ok(accel, 'gaps only shrink ' + n);
}
ok(B.schedule(800, 5, 0.25)[799] > 4.5, 'many blocks use nearly the whole 5 s'); ok(B.schedule(10, 5, 0.25)[9] < 2.5, 'few blocks finish early');
const ord = B.buildOrder([{ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }]); ok(ord[0].y === 0 && ord[2].y === 2, 'bottom to top');
const rw = B.rows({ dirt: 34, table: 1 }, (t) => ({ dirt: 10, table: 3 })[t]); ok(rw[0].type === 'dirt' && rw[0].have === 10 && !rw[0].ok && rw[1].ok, 'requirement rows show how many you have');
// materials = what destroying the tile drops (tree: leaves are fibre)
const tree = [{ x: 0, y: 0, z: 0, type: 'wood' }, { x: 0, y: 1, z: 0, type: 'wood' }, { x: 0, y: 2, z: 0, type: 'leaves' }, { x: 1, y: 2, z: 0, type: 'leaves' }, { x: 0, y: 3, z: 0, type: 'spawn' }];
const drop = { wood: 'wood', leaves: 'fiber', spawn: '' };
const tm = B.counts(tree, (t) => drop[t]); ok(tm.wood === 2 && tm.fiber === 2 && tm.leaves === undefined && Object.keys(tm).length === 2, 'tree costs wood + fibre, not leaves: ' + JSON.stringify(tm));
ok(B.remaining({ missing: tree.slice(2), wrong: [] }, (t) => drop[t]).fiber === 2, 'remaining uses materials');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
