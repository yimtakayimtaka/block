/* Scene sound: built-in effects, built-in looping music (synthesised, so no files are needed) and imported audio files (stored inside the scene). */
(function () {
  'use strict';
  const S = () => window.SoundEngine;
  const tone = (o) => S() && S().playTone(o), noise = (o) => S() && S().playNoise(o);
  const SFX = {
    door: ['Door', () => { noise({ duration: 0.18, filterFreq: 260, gain: 0.25 }); tone({ freq: 140, endFreq: 70, duration: 0.22, type: 'triangle', gain: 0.14 }); }],
    explosion: ['Explosion', () => S() && S().playExplosion()],
    thunder: ['Thunder', () => { noise({ duration: 1.6, filterFreq: 120, filterType: 'lowpass', gain: 0.45 }); noise({ duration: 0.3, filterFreq: 1800, gain: 0.18 }); }],
    whoosh: ['Whoosh', () => noise({ duration: 0.45, filterFreq: 900, q: 0.6, gain: 0.2 })],
    chime: ['Chime', () => [880, 1108, 1318].forEach((f, i) => tone({ freq: f, duration: 0.6, delay: i * 0.12, gain: 0.09 }))],
    magic: ['Magic', () => [520, 660, 780, 1040, 1320].forEach((f, i) => tone({ freq: f, endFreq: f * 1.4, duration: 0.25, delay: i * 0.06, type: 'triangle', gain: 0.07 }))],
    heartbeat: ['Heartbeat', () => [0, 0.22].forEach(d => tone({ freq: 70, endFreq: 40, duration: 0.18, delay: d, gain: 0.35 }))],
    drum: ['Drum hit', () => { tone({ freq: 110, endFreq: 45, duration: 0.4, gain: 0.35 }); noise({ duration: 0.1, filterFreq: 600, gain: 0.15 }); }],
    alarm: ['Alarm', () => [0, 0.3, 0.6].forEach(d => tone({ freq: 760, endFreq: 520, duration: 0.25, delay: d, type: 'square', gain: 0.06 }))],
    footstep: ['Footstep', () => S() && S().playWalk()],
    jump: ['Jump', () => S() && S().playJump()],
    coin: ['Coin', () => S() && S().playCollectCoin()],
    fall: ['Heavy landing', () => S() && S().playFall(true)],
    hurt: ['Hurt', () => S() && S().playDamaged()]
  };
  // each loop: beats per minute, chords (MIDI notes) and how the arpeggio walks over them
  const MUSIC = {
    calm: { label: 'Calm', bpm: 76, wave: 'sine', chords: [[60, 64, 67], [57, 60, 64], [65, 69, 72], [55, 59, 62]], pat: [0, 1, 2, 1], gain: 0.07 },
    mystery: { label: 'Mystery', bpm: 66, wave: 'triangle', chords: [[57, 60, 64], [56, 59, 64], [53, 57, 60], [52, 56, 59]], pat: [0, 2, 1, -1], gain: 0.08 },
    tense: { label: 'Tense', bpm: 132, wave: 'sawtooth', chords: [[45, 48, 51], [45, 48, 52], [44, 47, 51], [45, 48, 51]], pat: [0, 0, 1, 0, 0, 2, 0, 1], gain: 0.035 },
    heroic: { label: 'Heroic', bpm: 112, wave: 'square', chords: [[60, 64, 67], [67, 71, 74], [69, 72, 76], [65, 69, 72]], pat: [0, 1, 2, 2], gain: 0.035 },
    sad: { label: 'Sad', bpm: 60, wave: 'sine', chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], pat: [2, 1, 0, 1], gain: 0.08 }
  };
  let ac = null, master = null, cur = null, timer = 0;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function ctx() { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; if (!ac) ac = new A(); if (ac.state === 'suspended') ac.resume().catch(() => {}); return ac; }
  function note(freq, at, len, wave, gain) { const o = ac.createOscillator(), g = ac.createGain(); o.type = wave; o.frequency.value = freq; g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(gain, at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, at + len); o.connect(g); g.connect(master); o.start(at); o.stop(at + len + 0.05); }
  function schedule() { playPreset(cur); }
  function playPreset(cur) {
    if (!cur || !cur.preset || cur.paused || !ac) return;
    const m = cur.preset, beat = 60 / m.bpm / 2; master = cur.gain;
    while (cur.next < ac.currentTime + 0.4) {
      const bar = m.chords[Math.floor(cur.step / 8) % m.chords.length], p = m.pat[cur.step % m.pat.length];
      if (p >= 0) note(hz(bar[p] + 12), cur.next, beat * 1.8, m.wave, m.gain);
      if (cur.step % 8 === 0) { note(hz(bar[0] - 12), cur.next, beat * 7.5, 'triangle', m.gain * 1.4); }
      cur.next += beat; cur.step++;
    }
  }
  function stopMusic(fade) {
    const c = cur; if (!c) return; cur = null; const f = Math.max(0.05, fade == null ? 0.5 : fade);
    if (c.gain && ac) { const g = c.gain.gain; g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(g.value, ac.currentTime); g.linearRampToValueAtTime(0, ac.currentTime + f); setTimeout(() => { try { c.gain.disconnect(); } catch (e) { /* gone */ } }, f * 1000 + 600); }
    if (c.song) c.song.stop(f);
    if (c.el) { const v0 = c.el.volume, t0 = performance.now(), iv = setInterval(() => { const k = (performance.now() - t0) / (f * 1000); if (k >= 1) { clearInterval(iv); c.el.pause(); } else c.el.volume = v0 * (1 - k); }, 40); }
    if (!cur) { clearInterval(timer); timer = 0; }
  }
  // name: preset id, 'asset:<id>' or '' (stop).  offset: seconds already gone by (imported files only)
  function music(name, o) {
    o = o || {}; stopMusic(o.fade); if (!name) return;
    const vol = o.vol == null ? 0.8 : o.vol, fade = o.fade || 0;
    if (name.startsWith('song:')) {   // a song made in the composer, looked up by name
      const h = window.MusicEngine && MusicEngine.create(name.slice(5), { vol, fade, loop: o.loop !== false, offset: o.offset });
      if (h) cur = { name, song: h }; else if (window.MusicStore && !MusicStore.find(name.slice(5))) window.UIEngine?.showToast?.('No music called "' + name.slice(5) + '"');
    } else if (MUSIC[name]) {
      if (!ctx()) return; const gain = ac.createGain(); gain.gain.setValueAtTime(fade ? 0.0001 : vol, ac.currentTime); if (fade) gain.gain.linearRampToValueAtTime(vol, ac.currentTime + fade); gain.connect(ac.destination);
      master = gain; cur = { name, preset: MUSIC[name], gain, next: ac.currentTime + 0.05, step: 0 }; schedule(); if (!timer) timer = setInterval(schedule, 100);
    } else if (o.asset && o.asset.data) {
      const el = new Audio(o.asset.data); el.loop = o.loop !== false; el.volume = fade ? 0 : Math.min(1, vol); cur = { name, el };
      if (o.offset > 0) el.addEventListener('loadedmetadata', () => { if (el.duration) el.currentTime = o.offset % el.duration; }, { once: true });
      el.play().catch(() => {});
      if (fade) { const t0 = performance.now(), iv = setInterval(() => { if (!cur || cur.el !== el) return clearInterval(iv); const k = Math.min(1, (performance.now() - t0) / (fade * 1000)); el.volume = Math.min(1, vol) * k; if (k >= 1) clearInterval(iv); }, 40); }
    }
  }
  const effects = new Set();
  function sfx(name, o) {
    o = o || {};
    if (SFX[name]) return SFX[name][1]();
    if (o.asset && o.asset.data) { const el = new Audio(o.asset.data); el.volume = Math.min(1, o.vol == null ? 1 : o.vol); effects.add(el); el.onended = () => effects.delete(el); el.play().catch(() => {}); }
  }
  function pause(on) {
    if (cur) { cur.paused = on; if (cur.song) cur.song.pause(on); if (cur.el) { if (on) cur.el.pause(); else cur.el.play().catch(() => {}); } if (cur.gain && ac) { cur.gain.gain.value = on ? 0 : (cur.vol == null ? cur.gain.gain.value || 0.8 : cur.vol); if (!on) cur.next = ac.currentTime + 0.05; } }
    for (const e of effects) if (on) e.pause(); else e.play().catch(() => {});
  }
  function stopAll(fade) { stopMusic(fade == null ? 0.4 : fade); for (const e of effects) e.pause(); effects.clear(); }
  // a built-in loop with its own handle, so a level can use one without touching the scene's music
  function presetHandle(name, o) {
    if (!MUSIC[name] || !ctx()) return null; o = o || {};
    const vol = o.vol == null ? 0.8 : o.vol, gain = ac.createGain(), fade = o.fade || 0;
    gain.gain.setValueAtTime(fade ? 0.0001 : vol, ac.currentTime); if (fade) gain.gain.linearRampToValueAtTime(vol, ac.currentTime + fade); gain.connect(ac.destination);
    const c = { preset: MUSIC[name], gain, next: ac.currentTime + 0.05, step: 0 }, iv = setInterval(() => playPreset(c), 100); playPreset(c);
    return {
      vol,
      setVolume(v) { this.vol = v; gain.gain.setTargetAtTime(v, ac.currentTime, 0.05); },
      stop(f) { clearInterval(iv); const s = Math.max(0.05, f == null ? 0.4 : f), g = gain.gain; g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(g.value, ac.currentTime); g.linearRampToValueAtTime(0, ac.currentTime + s); setTimeout(() => { try { gain.disconnect(); } catch (e) { /* gone */ } }, s * 1000 + 600); }
    };
  }
  window.SceneAudio = { presetHandle, SFX, MUSIC, sfx, music, stopMusic, stopAll, pause, current: () => (cur ? cur.name : '') };
})();
