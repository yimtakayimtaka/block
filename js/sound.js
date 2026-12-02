'use strict';

window.SoundEngine = (() => {
  let ctx = null;
  let lastStepAt = 0;
  let lastCountdownSec = null;

  function ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    ensureContext();
  }

  function playTone({ freq = 440, endFreq = null, duration = 0.12, type = 'sine', gain = 0.12, delay = 0 }) {
    const audioCtx = ensureContext();
    if (!audioCtx) return;
    const start = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
    }
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + Math.min(0.015, duration * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(g);
    g.connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  function playNoise({ duration = 0.12, filterFreq = 900, filterType = 'bandpass', q = 1.2, gain = 0.12, delay = 0 }) {
    const audioCtx = ensureContext();
    if (!audioCtx) return;
    const sampleCount = Math.max(1, Math.floor(audioCtx.sampleRate * duration));
    const buffer = audioCtx.createBuffer(1, sampleCount, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, audioCtx.currentTime + delay);
    filter.Q.setValueAtTime(q, audioCtx.currentTime + delay);

    const g = audioCtx.createGain();
    const start = audioCtx.currentTime + delay;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(audioCtx.destination);
    src.start(start);
    src.stop(start + duration + 0.02);
  }

  function playWalk() {
    playTone({ freq: 150, endFreq: 90, duration: 0.065, type: 'triangle', gain: 0.07 });
  }

  function playJump(isDouble = false) {
    playTone({
      freq: isDouble ? 280 : 190,
      endFreq: isDouble ? 560 : 390,
      duration: 0.14,
      type: 'sine',
      gain: 0.11
    });
  }

  function playInWater() {
    playNoise({ duration: 0.11, filterFreq: 520, filterType: 'bandpass', q: 2.5, gain: 0.09 });
    playTone({ freq: 240, endFreq: 380, duration: 0.08, type: 'sine', gain: 0.05, delay: 0.02 });
  }

  function playMud() {
    playNoise({ duration: 0.12, filterFreq: 240, filterType: 'lowpass', q: 1.5, gain: 0.13 });
    playTone({ freq: 115, endFreq: 62, duration: 0.11, type: 'sine', gain: 0.09 });
  }

  function playGrass() {
    playNoise({ duration: 0.08, filterFreq: 1850, filterType: 'bandpass', q: 1.4, gain: 0.075 });
    playTone({ freq: 165, endFreq: 110, duration: 0.05, type: 'triangle', gain: 0.05 });
  }

  function playMoveStep(surface = 'normal', inWater = false) {
    const now = performance.now();
    const interval = inWater ? 340 : (surface === 'mud' ? 360 : 270);
    if (now - lastStepAt < interval) return;
    lastStepAt = now;

    if (inWater) {
      playInWater();
      return;
    }
    if (surface === 'mud') {
      playMud();
      return;
    }
    if (surface === 'grass' || surface === 'normal') {
      playGrass();
      return;
    }
    playWalk();
  }

  function playFall(heavy = false) {
    playTone({
      freq: heavy ? 210 : 160,
      endFreq: heavy ? 45 : 65,
      duration: heavy ? 0.22 : 0.13,
      type: 'triangle',
      gain: heavy ? 0.14 : 0.09
    });
    if (heavy) {
      playNoise({ duration: 0.16, filterFreq: 320, filterType: 'lowpass', q: 1.0, gain: 0.12 });
    }
  }

  function playDamaged() {
    playTone({ freq: 230, endFreq: 95, duration: 0.14, type: 'sawtooth', gain: 0.11 });
  }

  function playUseWeapon() {
    playNoise({ duration: 0.09, filterFreq: 1100, filterType: 'bandpass', q: 1.6, gain: 0.09 });
    playTone({ freq: 260, endFreq: 130, duration: 0.08, type: 'triangle', gain: 0.08 });
  }

  function playShoot(weaponId = 'gun') {
    const isSniper = weaponId === 'sniper';
    const isBow = weaponId === 'bow';
    if (isBow) {
      playTone({ freq: 520, endFreq: 180, duration: 0.11, type: 'triangle', gain: 0.1 });
      return;
    }
    playNoise({
      duration: isSniper ? 0.18 : 0.11,
      filterFreq: isSniper ? 1400 : 2100,
      filterType: 'bandpass',
      q: 1.1,
      gain: isSniper ? 0.16 : 0.13
    });
    playTone({
      freq: isSniper ? 220 : 320,
      endFreq: 55,
      duration: isSniper ? 0.16 : 0.09,
      type: 'sawtooth',
      gain: 0.1
    });
  }

  function playExplosion() {
    playNoise({ duration: 0.45, filterFreq: 380, filterType: 'lowpass', q: 0.8, gain: 0.22 });
    playTone({ freq: 110, endFreq: 28, duration: 0.42, type: 'sine', gain: 0.2 });
  }

  function playCollectCoin() {
    playTone({ freq: 880, endFreq: 880, duration: 0.07, type: 'sine', gain: 0.11, delay: 0 });
    playTone({ freq: 1318.5, endFreq: 1318.5, duration: 0.12, type: 'sine', gain: 0.11, delay: 0.065 });
  }

  function playCollectApple() {
    playTone({ freq: 523.25, endFreq: 659.25, duration: 0.08, type: 'triangle', gain: 0.12, delay: 0 });
    playTone({ freq: 659.25, endFreq: 880, duration: 0.12, type: 'sine', gain: 0.12, delay: 0.07 });
  }

  function playCollectMaterial() {
    playNoise({ duration: 0.06, filterFreq: 1400, filterType: 'bandpass', q: 1.5, gain: 0.08, delay: 0 });
    playTone({ freq: 440, endFreq: 587.33, duration: 0.09, type: 'triangle', gain: 0.09, delay: 0.02 });
  }

  function playClone() {
    playTone({ freq: 420, endFreq: 840, duration: 0.11, type: 'sine', gain: 0.12, delay: 0 });
    playTone({ freq: 840, endFreq: 1120, duration: 0.12, type: 'triangle', gain: 0.10, delay: 0.08 });
  }

  function playDisguiseToggle(active = true) {
    if (active) {
      playTone({ freq: 300, endFreq: 620, duration: 0.12, type: 'sine', gain: 0.11, delay: 0 });
      playNoise({ duration: 0.08, filterFreq: 1600, filterType: 'bandpass', q: 1.4, gain: 0.07, delay: 0.02 });
    } else {
      playTone({ freq: 620, endFreq: 280, duration: 0.12, type: 'sine', gain: 0.11, delay: 0 });
    }
  }

  function playRespawn() {
    playTone({ freq: 330, endFreq: 440, duration: 0.09, type: 'triangle', gain: 0.1, delay: 0 });
    playTone({ freq: 440, endFreq: 660, duration: 0.14, type: 'triangle', gain: 0.1, delay: 0.08 });
  }

  function playDie() {
    playTone({ freq: 320, endFreq: 90, duration: 0.28, type: 'sawtooth', gain: 0.12 });
  }

  function playGameOver() {
    playTone({ freq: 392, endFreq: 392, duration: 0.14, type: 'triangle', gain: 0.12, delay: 0 });
    playTone({ freq: 349.2, endFreq: 349.2, duration: 0.14, type: 'triangle', gain: 0.12, delay: 0.15 });
    playTone({ freq: 329.6, endFreq: 329.6, duration: 0.14, type: 'triangle', gain: 0.12, delay: 0.30 });
    playTone({ freq: 261.6, endFreq: 196, duration: 0.35, type: 'sawtooth', gain: 0.11, delay: 0.45 });
  }

  function playCountdownTick(secLeft) {
    const ceilSec = Math.ceil(secLeft);
    if (ceilSec < 1 || ceilSec > 10 || ceilSec === lastCountdownSec) return;
    lastCountdownSec = ceilSec;
    playTone({
      freq: ceilSec === 1 ? 1046.5 : 784,
      endFreq: ceilSec === 1 ? 1046.5 : 784,
      duration: 0.08,
      type: 'sine',
      gain: 0.11
    });
  }

  function resetCountdownTracker() {
    lastCountdownSec = null;
  }

  return {
    unlock,
    playWalk,
    playJump,
    playInWater,
    playMud,
    playGrass,
    playMoveStep,
    playFall,
    playDamaged,
    playUseWeapon,
    playShoot,
    playExplosion,
    playCollectCoin,
    playCollectApple,
    playCollectMaterial,
    playClone,
    playDisguiseToggle,
    playRespawn,
    playDie,
    playGameOver,
    playCountdownTick,
    resetCountdownTracker
  };
})();
