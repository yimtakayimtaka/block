/* Music model: songs, instruments, patterns and the arrangement. Pure data (no DOM, no audio), so tools/test-music.js runs it in Node.
 *
 * song    = { id, name, desc, bpm, swing (0..0.6), beats (per bar), volume, loop, aliases:[], tracks:[], patterns:[], clips:[], instruments:[] }
 * track   = { id, name, inst: instrument id, vol, pan (-1..1), mute, solo }
 * pattern = { id, name, bars, notes: { trackId: [ { s: start step, l: length in steps, n: midi note, v: 0..1 } ] } }
 * clip    = { id, pattern, bar, times }   the pattern plays from that bar, repeated "times" times.  Clips may overlap (e.g. drums under a melody).
 * A step is a sixteenth note: 4 steps = 1 beat.
 */
(function () {
  'use strict';
  const STEPS = 4, LOW = 24, HIGH = 96;
  const num = (v, d, a, b) => { let n = Number(v); if (v === '' || v === null || !Number.isFinite(n)) n = d; if (a !== undefined) n = Math.max(a, n); if (b !== undefined) n = Math.min(b, n); return n; };
  const int = (v, d, a, b) => Math.round(num(v, d, a, b));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const slug = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'music';
  let seq = 0;
  const uid = (p) => (p || 'm') + (Date.now() % 1e7).toString(36) + (seq++).toString(36) + Math.floor(Math.random() * 1296).toString(36);

  // ------------------------------------------------------------------ drums (General MIDI numbers, top row first)
  const DRUMS = [[49, 'Crash'], [51, 'Ride'], [46, 'Open hat'], [42, 'Closed hat'], [50, 'High tom'], [47, 'Mid tom'], [45, 'Low tom'], [56, 'Cowbell'], [39, 'Clap'], [37, 'Rim'], [38, 'Snare'], [36, 'Kick']];
  const DRUM_NAMES = Object.fromEntries(DRUMS);

  // ------------------------------------------------------------------ instruments
  const SYNTH = { kind: 'synth', wave: 'triangle', harmonics: [1, 0.5, 0.25, 0.12, 0, 0, 0, 0], wave2: 'off', semi: 12, detune: 0, mix: 0.3, noise: 0,
    attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.2, cutoff: 8000, q: 0.7, filterEnv: 0, filterDecay: 0.3, vibRate: 5, vibDepth: 0, bend: 0, bendTime: 0.08, octave: 0, gain: 0.8 };
  const RANGES = { semi: [-36, 36], detune: [-100, 100], mix: [0, 1], noise: [0, 1], attack: [0.001, 3], decay: [0.01, 5], sustain: [0, 1], release: [0.01, 5], cutoff: [60, 16000], q: [0.1, 18], filterEnv: [-4, 5], filterDecay: [0.01, 4], vibRate: [0, 14], vibDepth: [0, 100], bend: [-24, 24], bendTime: [0.005, 1], octave: [-3, 3], gain: [0, 1.5] };
  const WAVES = ['sine', 'triangle', 'square', 'sawtooth', 'harmonics'];
  const b = (id, name, o) => Object.assign({}, SYNTH, { id, name, desc: '', builtin: true }, o);
  const BUILTINS = [
    b('piano', 'Piano', { wave: 'harmonics', harmonics: [1, 0.55, 0.3, 0.2, 0.12, 0.08, 0.05, 0.03], attack: 0.003, decay: 1.6, sustain: 0, release: 0.25, cutoff: 2600, filterEnv: 1.6, filterDecay: 0.5 }),
    b('epiano', 'Electric piano', { wave: 'sine', wave2: 'sine', semi: 24, mix: 0.18, attack: 0.004, decay: 1.4, sustain: 0.15, release: 0.3, vibRate: 4.5, vibDepth: 6 }),
    b('organ', 'Organ', { wave: 'harmonics', harmonics: [1, 0.8, 0.6, 0.5, 0, 0.3, 0, 0.25], attack: 0.02, decay: 0.1, sustain: 1, release: 0.08, vibRate: 6, vibDepth: 7, gain: 0.55 }),
    b('guitar', 'Guitar', { wave: 'sawtooth', wave2: 'square', semi: 0, detune: 6, mix: 0.25, attack: 0.002, decay: 0.9, sustain: 0, release: 0.15, cutoff: 900, filterEnv: 2.5, filterDecay: 0.18, q: 1.5 }),
    b('bass', 'Bass', { wave: 'triangle', wave2: 'square', semi: 0, mix: 0.2, attack: 0.006, decay: 0.5, sustain: 0.45, release: 0.1, cutoff: 700, filterEnv: 1.4, filterDecay: 0.2, gain: 1 }),
    b('synthbass', 'Synth bass', { wave: 'sawtooth', wave2: 'square', semi: -12, mix: 0.5, attack: 0.004, decay: 0.25, sustain: 0.5, release: 0.1, cutoff: 320, q: 6, filterEnv: 2.6, filterDecay: 0.16 }),
    b('strings', 'Strings', { wave: 'sawtooth', wave2: 'sawtooth', semi: 0, detune: 14, mix: 0.6, attack: 0.28, decay: 0.3, sustain: 0.85, release: 0.6, cutoff: 2600, vibRate: 5, vibDepth: 9, gain: 0.5 }),
    b('trumpet', 'Trumpet', { wave: 'sawtooth', wave2: 'square', semi: 0, detune: 4, mix: 0.18, attack: 0.045, decay: 0.15, sustain: 0.8, release: 0.12, cutoff: 1100, q: 1.6, filterEnv: 1.7, filterDecay: 0.35, vibRate: 5.5, vibDepth: 14, bend: -1, bendTime: 0.05, gain: 0.65 }),
    b('sax', 'Saxophone', { wave: 'square', wave2: 'sawtooth', semi: 0, mix: 0.5, noise: 0.04, attack: 0.05, decay: 0.2, sustain: 0.75, release: 0.15, cutoff: 1300, q: 3, filterEnv: 0.8, vibRate: 5, vibDepth: 18, gain: 0.55 }),
    b('flute', 'Flute', { wave: 'sine', wave2: 'triangle', semi: 12, mix: 0.12, noise: 0.05, attack: 0.08, decay: 0.2, sustain: 0.85, release: 0.18, cutoff: 6000, vibRate: 5, vibDepth: 14 }),
    b('lead', 'Synth lead', { wave: 'square', wave2: 'sawtooth', semi: 0, detune: 11, mix: 0.5, attack: 0.008, decay: 0.2, sustain: 0.7, release: 0.15, cutoff: 3500, q: 2, gain: 0.5 }),
    b('chip', '8-bit', { wave: 'square', attack: 0.001, decay: 0.08, sustain: 0.6, release: 0.03, cutoff: 12000, gain: 0.45 }),
    b('pad', 'Soft pad', { wave: 'triangle', wave2: 'sawtooth', semi: 7, mix: 0.2, detune: 8, attack: 0.6, decay: 0.8, sustain: 0.7, release: 1.2, cutoff: 1500, gain: 0.6 }),
    b('bell', 'Bells', { wave: 'sine', wave2: 'sine', semi: 31, mix: 0.35, attack: 0.001, decay: 2.2, sustain: 0, release: 1.2, gain: 0.6 }),
    b('marimba', 'Marimba', { wave: 'sine', wave2: 'sine', semi: 24, mix: 0.22, attack: 0.002, decay: 0.45, sustain: 0, release: 0.12 }),
    { id: 'drums', name: 'Drum kit', desc: '', builtin: true, kind: 'drums', gain: 0.9, pieces: {} }
  ];
  const builtin = (id) => BUILTINS.find(i => i.id === id) || null;

  function normalizeInstrument(src) {
    src = src || {};
    const kind = ['synth', 'drums', 'sample'].includes(src.kind) ? src.kind : 'synth';
    const out = { id: String(src.id || uid('in')), name: String(src.name || 'My instrument').slice(0, 60), desc: String(src.desc || '').slice(0, 300), kind, gain: num(src.gain, kind === 'drums' ? 0.9 : 0.8, 0, 1.5) };
    if (kind === 'drums') {
      out.pieces = {};
      for (const [n] of DRUMS) { const p = src.pieces && src.pieces[n]; if (p) out.pieces[n] = { tune: num(p.tune, 1, 0.25, 4), decay: num(p.decay, 1, 0.2, 4), level: num(p.level, 1, 0, 2) }; }
    } else if (kind === 'sample') {
      Object.assign(out, { data: String(src.data || ''), file: String(src.file || ''), root: int(src.root, 60, 0, 127), attack: num(src.attack, 0.005, 0.001, 3), release: num(src.release, 0.2, 0.01, 5), loop: !!src.loop });
    } else {
      for (const k of Object.keys(RANGES)) out[k] = num(src[k], SYNTH[k], RANGES[k][0], RANGES[k][1]);
      out.wave = WAVES.includes(src.wave) ? src.wave : SYNTH.wave;
      out.wave2 = src.wave2 === 'off' || WAVES.includes(src.wave2) ? src.wave2 : 'off';
      out.harmonics = Array.from({ length: 8 }, (_, i) => num(src.harmonics && src.harmonics[i], src.harmonics ? 0 : SYNTH.harmonics[i], 0, 1));
    }
    return out;
  }

  // ------------------------------------------------------------------ songs
  const beatsOf = (song) => int(song && song.beats, 4, 2, 7);
  const barSteps = (song) => beatsOf(song) * STEPS;
  const stepSeconds = (song) => 60 / num(song.bpm, 100, 30, 300) / STEPS;

  function normalizeNote(n) { return { s: int(n.s, 0, 0, 4095), l: int(n.l, 1, 1, 512), n: int(n.n, 60, 0, 127), v: Math.round(num(n.v, 0.8, 0.05, 1) * 100) / 100 }; }
  function normalizePattern(p, i) {
    p = p || {};
    const out = { id: String(p.id || uid('pt')), name: String(p.name || 'Pattern ' + ((i || 0) + 1)).slice(0, 60), bars: int(p.bars, 1, 1, 32), notes: {} };
    for (const t of Object.keys(p.notes || {})) out.notes[t] = (p.notes[t] || []).filter(n => n && typeof n === 'object').map(normalizeNote).sort((a, c) => a.s - c.s || a.n - c.n);
    return out;
  }
  function normalizeTrack(t, i) {
    t = t || {};
    return { id: String(t.id || uid('tr')), name: String(t.name || 'Track ' + ((i || 0) + 1)).slice(0, 40), inst: String(t.inst || 'piano'), vol: num(t.vol, 0.8, 0, 1), pan: num(t.pan, 0, -1, 1), mute: !!t.mute, solo: !!t.solo };
  }
  function normalize(s) {
    s = s || {};
    const out = { id: slug(s.id || s.name || 'music'), name: String(s.name || s.id || 'New music').trim().slice(0, 80) || 'New music', desc: String(s.desc || s.description || '').slice(0, 500),
      bpm: int(s.bpm, 100, 30, 300), swing: num(s.swing, 0, 0, 0.6), beats: beatsOf(s), volume: num(s.volume, 0.8, 0, 1), loop: s.loop !== false,
      aliases: (Array.isArray(s.aliases) ? s.aliases : []).map(String).slice(-12) };
    out.tracks = (Array.isArray(s.tracks) ? s.tracks : []).map(normalizeTrack);
    out.patterns = (Array.isArray(s.patterns) ? s.patterns : []).map(normalizePattern);
    if (!out.patterns.length) out.patterns.push(normalizePattern({ name: 'Pattern 1' }));
    const ids = new Set(out.patterns.map(p => p.id));
    out.clips = (Array.isArray(s.clips) ? s.clips : []).filter(c => c && ids.has(c.pattern)).map(c => ({ id: String(c.id || uid('cl')), pattern: c.pattern, bar: int(c.bar, 0, 0, 999), times: int(c.times, 1, 1, 256) }));
    out.instruments = (Array.isArray(s.instruments) ? s.instruments : []).map(normalizeInstrument);
    return out;
  }

  // a new, empty song: drums + bass + piano, one two-bar pattern
  function blank(name, desc) {
    const t = (n, inst, vol) => ({ id: uid('tr'), name: n, inst, vol });
    const tracks = [t('Piano', 'piano', 0.8), t('Bass', 'bass', 0.8), t('Drums', 'drums', 0.8)], p = { id: uid('pt'), name: 'Pattern 1', bars: 2 };
    return normalize({ name: name || 'New music', desc, bpm: 100, tracks, patterns: [p], clips: [{ pattern: p.id, bar: 0, times: 2 }] });
  }

  const patternById = (song, id) => song.patterns.find(p => p.id === id) || null;
  const clipBars = (song, c) => { const p = patternById(song, c.pattern); return p ? p.bars * c.times : 0; };
  const songBars = (song) => song.clips.reduce((m, c) => Math.max(m, c.bar + clipBars(song, c)), 0) || (song.patterns[0] ? song.patterns[0].bars : 1);
  const audible = (song) => { const solo = song.tracks.some(t => t.solo); return song.tracks.filter(t => !t.mute && (!solo || t.solo)); };

  // Everything to be played, in seconds.  o.pattern = only that pattern.  o.from / o.to = a range of bars (o.fromStep / o.toStep = a range of steps).
  function compile(song, o) {
    o = o || {};
    const bs = barSteps(song), sd = stepSeconds(song), tracks = audible(song), events = [];
    const one = o.pattern ? patternById(song, o.pattern) : null;
    const clips = one ? [{ pattern: one.id, bar: 0, times: 1 }] : song.clips.length ? song.clips : [{ pattern: song.patterns[0].id, bar: 0, times: 1 }];
    const bars = one ? one.bars : songBars(song);
    const from = one || o.from == null ? 0 : Math.max(0, Math.min(bars - 1, o.from)), to = one || o.to == null ? bars : Math.max(from + 1, Math.min(bars, o.to));
    let a = from * bs, z = to * bs;
    if (o.fromStep != null && o.toStep > o.fromStep) { a = Math.max(0, Math.min(bars * bs - 1, o.fromStep)); z = Math.min(bars * bs, o.toStep); }
    for (const c of clips) {
      const p = patternById(song, c.pattern); if (!p) continue;
      const len = p.bars * bs;
      for (let r = 0; r < c.times; r++) {
        const base = c.bar * bs + r * len;
        if (base >= z || base + len <= a) continue;
        for (const t of tracks) for (const n of p.notes[t.id] || []) {
          if (n.s >= len) continue;                       // cut off by a shortened pattern
          const s = base + n.s; if (s < a || s >= z) continue;
          const late = (s % 2 === 1) ? song.swing * sd : 0;
          events.push({ t: (s - a) * sd + late, d: Math.min(n.l, len - n.s) * sd, track: t.id, n: n.n, v: n.v });
        }
      }
    }
    events.sort((x, y) => x.t - y.t);
    return { events, length: (z - a) * sd, offsetSteps: a, stepSeconds: sd };
  }

  // ------------------------------------------------------------------ editing helpers
  // adds a note, trimming whatever on the same pitch it would overlap
  function addNote(list, note) {
    const x = normalizeNote(note);
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]; if (m.n !== x.n || m === note) continue;
      if (m.s >= x.s && m.s < x.s + x.l) list.splice(i, 1);
      else if (m.s < x.s && m.s + m.l > x.s) m.l = x.s - m.s;
    }
    list.push(x); list.sort((a, c) => a.s - c.s || a.n - c.n);
    return x;
  }
  function uniqueName(name, taken) {
    const have = new Set(taken.map(n => n.toLowerCase())); let out = name, i = 2;
    while (have.has(out.toLowerCase())) out = name + ' (' + i++ + ')';
    return out;
  }
  // beat presets: one bar of 16 steps each, repeated over the pattern
  const BEATS = {
    rock: ['Rock', { 36: [0, 8, 10], 38: [4, 12], 42: [0, 2, 4, 6, 8, 10, 12, 14] }],
    floor: ['Four on the floor', { 36: [0, 4, 8, 12], 39: [4, 12], 42: [0, 4, 8, 12], 46: [2, 6, 10, 14] }],
    hiphop: ['Hip hop', { 36: [0, 7, 10], 38: [4, 12], 42: [0, 2, 4, 6, 8, 10, 12, 13, 14] }],
    break: ['Breakbeat', { 36: [0, 2, 10, 11], 38: [4, 7, 9, 12, 15], 42: [0, 2, 4, 6, 8, 10, 12, 14] }],
    march: ['March', { 36: [0, 8], 38: [4, 6, 7, 12, 14, 15] }],
    tribal: ['Tribal toms', { 45: [0, 3, 8, 11], 47: [6, 14], 50: [12, 13], 36: [0, 8] }]
  };
  function beatNotes(key, bars, stepsPerBar) {
    const def = BEATS[key]; if (!def) return [];
    const out = [];
    for (let bar = 0; bar < bars; bar++) for (const [n, steps] of Object.entries(def[1])) for (const s of steps) if (s < stepsPerBar) out.push({ s: bar * stepsPerBar + s, l: 1, n: +n, v: Number(n) === 42 ? 0.5 : 0.85 });
    return out.sort((a, c) => a.s - c.s || a.n - c.n);
  }

  // ------------------------------------------------------------------ files
  const exportText = (songs, instruments) => JSON.stringify({ blockforgeMusic: 1, songs: (songs || []).map(normalize), instruments: (instruments || []).map(normalizeInstrument) }, null, 1);
  // accepts a library file, a single song, or a single instrument
  function parseFile(txt) {
    let j; try { j = JSON.parse(txt); } catch (e) { return { ok: false, error: 'Not a JSON file' }; }
    const isSong = (s) => s && typeof s === 'object' && Array.isArray(s.tracks) && Array.isArray(s.patterns);
    let songs = [], instruments = [];
    if (j && j.blockforgeMusic) { songs = j.songs || []; instruments = j.instruments || []; }
    else if (isSong(j)) songs = [j];
    else if (j && ['synth', 'drums', 'sample'].includes(j.kind)) instruments = [j];
    else return { ok: false, error: 'No music found in this file' };
    if (!songs.every(isSong) || (!songs.length && !instruments.length)) return { ok: false, error: 'No music found in this file' };
    return { ok: true, songs: songs.map(normalize), instruments: instruments.map(normalizeInstrument) };
  }

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

  const api = { STEPS, LOW, HIGH, DRUMS, DRUM_NAMES, BUILTINS, SYNTH, RANGES, WAVES, BEATS, builtin, normalize, normalizeInstrument, normalizePattern, normalizeTrack, normalizeNote, blank, patternById, clipBars, songBars, barSteps, stepSeconds, audible, compile, addNote, uniqueName, beatNotes, exportText, parseFile, noteName, slug, uid, clone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.MusicModel = api;
})();
