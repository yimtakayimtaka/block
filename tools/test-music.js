// Music model tests: node tools/test-music.js
const assert = require('assert'), fs = require('fs'), path = require('path');
const M = require('../js/music/model.js');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
t('a new song has drums, bass and piano and survives save / load', () => {
  const s = M.blank('Test', 'a description');
  M.addNote(s.patterns[0].notes[s.tracks[0].id] = [], { s: 0, l: 4, n: 60, v: 0.5 });
  const r = M.parseFile(M.exportText([s]));
  assert(r.ok); assert.deepStrictEqual(r.songs[0], s); assert.strictEqual(r.songs[0].desc, 'a description');
});
t('patterns repeat and clips overlap', () => {
  const s = M.normalize({ name: 'r', bpm: 120, tracks: [{ id: 'a', inst: 'piano' }], patterns: [{ id: 'p', bars: 1, notes: { a: [{ s: 0, l: 2, n: 60 }] } }, { id: 'q', bars: 2, notes: { a: [{ s: 4, l: 2, n: 64 }] } }], clips: [{ pattern: 'p', bar: 0, times: 4 }, { pattern: 'q', bar: 1, times: 1 }] });
  const c = M.compile(s);
  assert.strictEqual(M.songBars(s), 4); assert.strictEqual(c.length, 8);
  assert.deepStrictEqual(c.events.map(e => [e.t, e.n]), [[0, 60], [2, 60], [2.5, 64], [4, 60], [6, 60]]);
  assert.strictEqual(M.compile(s, { pattern: 'q' }).length, 4);
  const part = M.compile(s, { from: 1, to: 3 }); assert.strictEqual(part.length, 4); assert.deepStrictEqual(part.events.map(e => e.t), [0, 0.5, 2]);
  assert.strictEqual(M.compile(s, { pattern: 'q', fromStep: 4, toStep: 8 }).events[0].t, 0);
});
t('mute, solo and swing', () => {
  const s = M.normalize({ name: 'm', bpm: 120, swing: 0.5, tracks: [{ id: 'a' }, { id: 'b', solo: true }], patterns: [{ id: 'p', notes: { a: [{ s: 0, n: 60 }], b: [{ s: 1, n: 62 }] } }] });
  const e = M.compile(s).events; assert.strictEqual(e.length, 1); assert.strictEqual(e[0].n, 62); assert(Math.abs(e[0].t - 0.1875) < 1e-9);
});
t('adding a note trims what it overlaps on the same pitch', () => {
  const l = []; M.addNote(l, { s: 0, l: 8, n: 60 }); M.addNote(l, { s: 4, l: 2, n: 60 }); M.addNote(l, { s: 4, l: 2, n: 61 });
  assert.deepStrictEqual(l.map(x => [x.s, x.l, x.n]), [[0, 4, 60], [4, 2, 60], [4, 2, 61]]);
});
t('bad values are made safe, custom instruments keep their settings', () => {
  const s = M.normalize({ name: 'x', bpm: 9999, tracks: [{}], patterns: [{ bars: -3 }], clips: [{ pattern: 'nope' }], instruments: [{ id: 'mine', kind: 'synth', attack: -5, wave: 'evil', cutoff: 500 }] });
  assert.strictEqual(s.bpm, 300); assert.strictEqual(s.patterns[0].bars, 1); assert.strictEqual(s.clips.length, 0);
  assert.strictEqual(s.instruments[0].attack, 0.001); assert.strictEqual(s.instruments[0].cutoff, 500); assert.strictEqual(s.instruments[0].wave, 'triangle');
  assert(!M.parseFile('{oops').ok); assert(!M.parseFile('{"a":1}').ok); assert(M.parseFile(JSON.stringify(s.instruments[0])).ok);
});
t('beats fill every bar', () => { const b = M.beatNotes('floor', 2, 16); assert.strictEqual(b.filter(x => x.n === 36).length, 8); assert(b.every(x => x.s < 32)); });
t('the shipped songs load and the fallback matches data/music.json', () => {
  const root = path.join(__dirname, '..'), txt = fs.readFileSync(path.join(root, 'data/music.json'), 'utf8'), r = M.parseFile(txt);
  assert(r.ok && r.songs.length >= 3); for (const s of r.songs) assert(M.compile(s).events.length > 0, s.name);
  const window = {}; new Function('window', fs.readFileSync(path.join(root, 'js/music/fallback.js'), 'utf8'))(window);
  assert.deepStrictEqual(window.MUSIC_FALLBACK, JSON.parse(txt));
});
console.log('music: ' + n + ' passed');
