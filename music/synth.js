/* MusicSynth - turns one note into Web Audio nodes. Everything is synthesised (no sound files), and works in an OfflineAudioContext too. */
(function () {
  'use strict';
  const M = window.MusicModel;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const noiseCache = new WeakMap(), waveCache = new WeakMap(), sampleCache = new Map();

  function noiseBuffer(ac) {
    let b = noiseCache.get(ac);
    if (!b) { b = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = b.getChannelData(0); let s = 12345; for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; d[i] = s / 1073741823.5 - 1; } noiseCache.set(ac, b); }
    return b;
  }
  function setWave(ac, osc, wave, harmonics) {
    if (wave !== 'harmonics') { osc.type = wave; return; }
    let m = waveCache.get(ac); if (!m) waveCache.set(ac, m = new Map());
    const key = harmonics.join(','); let w = m.get(key);
    if (!w) { const re = new Float32Array(harmonics.length + 1), im = new Float32Array(harmonics.length + 1); harmonics.forEach((a, i) => { im[i + 1] = a; }); if (!harmonics.some(a => a > 0)) im[1] = 1; w = ac.createPeriodicWave(re, im); m.set(key, w); }
    osc.setPeriodicWave(w);
  }
  // attack - decay - sustain - release on a gain param; returns the time the sound is over
  function envelope(param, at, len, peak, a, d, s, r) {
    const top = at + a, off = Math.max(at + len, at + 0.02);
    param.setValueAtTime(0.0001, at);
    param.linearRampToValueAtTime(peak, Math.min(top, off));
    if (off > top) {
      const floor = Math.max(0.0001, peak * s), end = top + d;
      if (off >= end) { param.exponentialRampToValueAtTime(floor, end); param.setValueAtTime(floor, off); }
      else param.exponentialRampToValueAtTime(Math.max(0.0001, peak * Math.pow(floor / peak, (off - top) / d)), off);
    }
    param.exponentialRampToValueAtTime(0.0001, off + r);
    return off + r + 0.02;
  }
  function cleanup(src, nodes) { src.onended = () => { for (const n of nodes) { try { n.disconnect(); } catch (e) { /* gone */ } } }; }

  function synthNote(ac, out, ins, midi, at, len, vel) {
    const f = hz(midi + ins.octave * 12), env = ac.createGain(), filt = ac.createBiquadFilter(), nodes = [env, filt], sources = [];
    filt.type = 'lowpass'; filt.Q.value = ins.q;
    const cut = Math.min(ac.sampleRate * 0.45, ins.cutoff);
    if (ins.filterEnv) { filt.frequency.setValueAtTime(Math.max(40, Math.min(ac.sampleRate * 0.45, cut * Math.pow(2, ins.filterEnv))), at); filt.frequency.exponentialRampToValueAtTime(Math.max(40, cut), at + ins.filterDecay); }
    else filt.frequency.value = cut;
    filt.connect(env); env.connect(out);
    const peak = Math.max(0.0002, 0.22 * ins.gain * vel);
    const stop = envelope(env.gain, at, len, peak, ins.attack, ins.decay, ins.sustain, ins.release);
    let lfo = null, depth = null;
    if (ins.vibDepth > 0 && ins.vibRate > 0) { lfo = ac.createOscillator(); depth = ac.createGain(); lfo.frequency.value = ins.vibRate; depth.gain.setValueAtTime(0, at); depth.gain.linearRampToValueAtTime(ins.vibDepth, at + 0.25); lfo.connect(depth); sources.push(lfo); nodes.push(lfo, depth); }
    const osc = (wave, freq, detune, level) => {
      const o = ac.createOscillator(), g = ac.createGain(); setWave(ac, o, wave, ins.harmonics);
      if (ins.bend) { o.frequency.setValueAtTime(freq * Math.pow(2, ins.bend / 12), at); o.frequency.exponentialRampToValueAtTime(freq, at + ins.bendTime); } else o.frequency.value = freq;
      o.detune.value = detune; if (depth) depth.connect(o.detune);
      g.gain.value = level; o.connect(g); g.connect(filt); sources.push(o); nodes.push(o, g);
    };
    const second = ins.wave2 !== 'off';
    osc(ins.wave, f, 0, second ? 1 - ins.mix * 0.5 : 1);
    if (second) { const f2 = f * Math.pow(2, ins.semi / 12); if (f2 < ac.sampleRate * 0.45) osc(ins.wave2, f2, ins.detune, ins.mix); }
    if (ins.noise > 0) { const n = ac.createBufferSource(), g = ac.createGain(); n.buffer = noiseBuffer(ac); n.loop = true; g.gain.value = ins.noise; n.connect(g); g.connect(filt); sources.push(n); nodes.push(n, g); }
    for (const s of sources) { s.start(at); s.stop(stop); }
    cleanup(sources[sources.length - 1], nodes);
    return sources;
  }

  // ---- drums: [type, ...] pieces built from a pitched thump and filtered noise
  const KIT = {
    36: { tone: [150, 45, 0.32, 'sine', 1.3], noise: null },
    38: { tone: [220, 160, 0.12, 'triangle', 0.5], noise: ['highpass', 1400, 0.7, 0.18, 0.6] },
    37: { tone: [480, 420, 0.04, 'square', 0.25], noise: ['bandpass', 1800, 4, 0.03, 0.5] },
    39: { tone: null, noise: ['bandpass', 1300, 1.4, 0.16, 1.0], claps: 3 },
    42: { tone: null, noise: ['highpass', 7500, 0.8, 0.05, 0.45] },
    46: { tone: null, noise: ['highpass', 6800, 0.8, 0.35, 0.4] },
    45: { tone: [130, 85, 0.3, 'sine', 0.9], noise: null },
    47: { tone: [185, 125, 0.26, 'sine', 0.85], noise: null },
    50: { tone: [260, 180, 0.22, 'sine', 0.8], noise: null },
    49: { tone: null, noise: ['highpass', 4200, 0.5, 1.3, 0.45] },
    51: { tone: [780, 770, 0.5, 'square', 0.07], noise: ['bandpass', 8000, 1.2, 0.6, 0.25] },
    56: { tone: [560, 540, 0.22, 'square', 0.3], tone2: [845, 820, 0.2, 'square', 0.22], noise: null }
  };
  function drumNote(ac, out, ins, midi, at, vel) {
    const def = KIT[midi] || KIT[38], p = (ins.pieces && ins.pieces[midi]) || { tune: 1, decay: 1, level: 1 };
    const amp = 0.4 * ins.gain * vel * p.level; if (amp <= 0) return [];
    const sources = [];
    const hit = (src, gain, when, dur, level, extra) => {
      gain.gain.setValueAtTime(0.0001, when); gain.gain.linearRampToValueAtTime(Math.max(0.0002, level), when + 0.002); gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      gain.connect(out); src.start(when); src.stop(when + dur + 0.02); cleanup(src, [src, gain].concat(extra || [])); sources.push(src);
    };
    for (const t of [def.tone, def.tone2]) if (t) {
      const [f0, f1, dur, type, lvl] = t, o = ac.createOscillator(), g = ac.createGain(); o.type = type;
      o.frequency.setValueAtTime(f0 * p.tune, at); o.frequency.exponentialRampToValueAtTime(f1 * p.tune, at + dur * p.decay * 0.7); o.connect(g); hit(o, g, at, dur * p.decay, amp * lvl);
    }
    if (def.noise) {
      const [type, freq, q, dur, lvl] = def.noise;
      for (let i = 0; i < (def.claps || 1); i++) {
        const n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); n.buffer = noiseBuffer(ac); n.loop = true;
        f.type = type; f.frequency.value = Math.min(ac.sampleRate * 0.45, freq * p.tune); f.Q.value = q; n.connect(f); f.connect(g);
        const last = i === (def.claps || 1) - 1;
        hit(n, g, at + i * 0.012, (last ? dur : 0.012) * p.decay, amp * lvl, [f]);
      }
    }
    return sources;
  }

  // ---- imported samples (stored inside the instrument as a data: URL)
  function loadSample(ac, ins) {
    if (!ins.data) return Promise.resolve(null);
    let e = sampleCache.get(ins.data);
    if (!e) {
      e = { buffer: null };
      e.promise = fetch(ins.data).then(r => r.arrayBuffer()).then(a => ac.decodeAudioData(a)).then(buf => (e.buffer = buf)).catch(() => null);
      sampleCache.set(ins.data, e);
    }
    return e.promise;
  }
  function sampleNote(ac, out, ins, midi, at, len, vel) {
    const e = sampleCache.get(ins.data); if (!e || !e.buffer) { loadSample(ac, ins); return []; }
    const src = ac.createBufferSource(), g = ac.createGain(); src.buffer = e.buffer; src.loop = ins.loop;
    src.playbackRate.value = Math.pow(2, (midi - ins.root) / 12);
    const stop = envelope(g.gain, at, len, Math.max(0.0002, 0.7 * ins.gain * vel), ins.attack, 0.01, 1, ins.release);
    src.connect(g); g.connect(out); src.start(at); src.stop(stop); cleanup(src, [src, g]);
    return [src];
  }

  function play(ac, out, ins, midi, at, len, vel) {
    if (ins.kind === 'drums') return drumNote(ac, out, ins, midi, at, vel);
    if (ins.kind === 'sample') return sampleNote(ac, out, ins, midi, at, len, vel);
    return synthNote(ac, out, ins, midi, at, len, vel);
  }
  window.MusicSynth = { play, loadSample, hz };
  if (!M) console.warn('MusicModel must load before MusicSynth');
})();
