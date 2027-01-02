// Node tests for the pack rules (js/pack/model.js) and the files added in update 54.   node tools/test-pack.js
const fs = require('fs'), path = require('path');
const P = require('../js/pack/model.js');
const root = path.join(__dirname, '..');
const json = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const empty = { get: () => null, ids: () => [] };

const parsed = P.parse(fs.readFileSync(path.join(root, 'docs/example-pack.blockforge.json'), 'utf8'));
ok(parsed.ok, 'the example pack in docs/ is valid ' + (parsed.errors || []).join('; '));
const plan = P.plan(parsed.pack, empty);
ok(plan.fresh.length === parsed.pack.entries.length && !plan.differs.length, 'everything in it is new to an empty system');
const have = { get: (t, i) => (parsed.pack.entries.find(e => e.type === t && e.id === i) || {}).data || null, ids: () => [] };
ok(P.plan(parsed.pack, have).same.length === parsed.pack.entries.length, 'a second import finds it all identical');
ok(!P.parse('not json').ok && !P.parse('{"a":1}').ok, 'junk is refused');
ok(!P.parse(JSON.stringify({ blockforgePack: 1, entries: [{ type: 'tile', id: 'x', data: { name: 'y' } }] })).ok, 'a tile whose name does not match is refused');

const sk = json('data/char_skeletons.json').skeletons.find(s => s.id === 'bird');
const hen = json('data/characters.json').animals.find(a => a.kind === 'chicken').character;
ok(sk && hen.skeleton === 'bird', 'the chicken uses the bird skeleton');
const bones = new Set(sk.bones.map(b => b.id));
ok(sk.slots.filter(s => !s.accessory).every(s => {
  const part = json('data/' + s.file).parts.find(p => p.id === hen.parts[s.id]);
  return part && part.prims.every(q => !q.bone || bones.has(q.bone));
}), 'every chicken part exists and hangs on real bones');
const anims = json('data/char_animations.json').animations.filter(a => a.skeleton === 'bird');
ok(['idle', 'walk'].every(c => anims.some(a => a.category === c)) && anims.every(a => a.frames.every(f => Object.keys(f.bones).every(b => bones.has(b)))), 'bird animations only move bird bones');
console.log('fails ' + fails); process.exit(fails ? 1 : 0);
