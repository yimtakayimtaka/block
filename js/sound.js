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

  // data driven weapon sound: { preset } picks a built-in, { noise:{..}, tone:{..} } is played as given (see data/weapons.json)
  function playWeaponSound(spec) {
    spec = spec || {};
    const p = spec.preset || 'gun';
    if (spec.noise || spec.tone) { if (spec.noise) playNoise(spec.noise); if (spec.tone) playTone(spec.tone); return; }
    if (p === 'none') return;
    if (p === 'boom') { playExplosion(); return; }
    if (p === 'swing') { playUseWeapon(); return; }
    if (p === 'zap') { playTone({ freq: 880, endFreq: 220, duration: 0.14, type: 'square', gain: 0.07 }); playTone({ freq: 440, endFreq: 110, duration: 0.18, type: 'sine', gain: 0.08 }); return; }
    playShoot(p === 'sniper' ? 'sniper' : p === 'bow' ? 'bow' : 'gun');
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


  // ---------------------------------------------------------------------------------------------
  // Vehicle audio. Every vehicle tile carries its own `metadata.vehicle.sound` block in tiles.json
  // (engine waveform, idle/max pitch, gear count, volumes, horn notes ...). One voice is created per
  // driven vehicle. A voice that is not updated for ~0.3s (car removed, game paused, driver left)
  // fades itself out and stops, so nothing can get stuck playing.
  // ---------------------------------------------------------------------------------------------
  let sharedNoiseBuffer = null;
  function getLoopNoiseBuffer(audioCtx) {
    if (sharedNoiseBuffer && sharedNoiseBuffer.sampleRate === audioCtx.sampleRate) return sharedNoiseBuffer;
    const len = Math.floor(audioCtx.sampleRate * 1.5);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    sharedNoiseBuffer = buf;
    return buf;
  }

  function createVehicleVoice(spec = {}) {
    const audioCtx = ensureContext();
    if (!audioCtx) return null;
    const wave = ['sine', 'square', 'sawtooth', 'triangle'].includes(spec.engineWave) ? spec.engineWave : 'sawtooth';
    const idleHz = Math.max(20, Number(spec.idleHz) || 50);
    const maxHz = Math.max(idleHz + 10, Number(spec.maxHz) || 200);
    const gears = Math.max(1, Math.round(Number(spec.gears) || 5));
    const engineVol = Math.max(0, Number(spec.engineVolume) || 0.05);
    const skidVol = Math.max(0, Number(spec.skidVolume) || 0.05);
    const hornHz = Array.isArray(spec.hornHz) && spec.hornHz.length ? spec.hornHz : [392, 494];
    const hornVol = Math.max(0, Number(spec.hornVolume) || 0.06);
    const hornWave = ['sine', 'square', 'sawtooth', 'triangle'].includes(spec.hornWave) ? spec.hornWave : 'square';

    const master = audioCtx.createGain();
    master.gain.value = 0.0001;
    master.connect(audioCtx.destination);

    const engineFilter = audioCtx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = Math.max(200, Number(spec.lowpassHz) || 900);
    engineFilter.Q.value = 0.8;
    const engineGain = audioCtx.createGain();
    engineGain.gain.value = 0.0001;
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    const osc1 = audioCtx.createOscillator();
    osc1.type = wave;
    osc1.frequency.value = idleHz;
    const osc2 = audioCtx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.value = idleHz * 0.5;
    const sub = audioCtx.createGain();
    sub.gain.value = 0.45;
    osc1.connect(engineFilter);
    osc2.connect(sub);
    sub.connect(engineFilter);
    osc1.start();
    osc2.start();

    const skidSrc = audioCtx.createBufferSource();
    skidSrc.buffer = getLoopNoiseBuffer(audioCtx);
    skidSrc.loop = true;
    const skidFilter = audioCtx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 1900;
    skidFilter.Q.value = 2.2;
    const skidGain = audioCtx.createGain();
    skidGain.gain.value = 0.0001;
    skidSrc.connect(skidFilter);
    skidFilter.connect(skidGain);
    skidGain.connect(master);
    skidSrc.start();

    let hornNodes = null;
    let stopped = false;
    let lastTouch = performance.now();
    let lastGear = 0;
    let shiftDip = 0;

    master.gain.setTargetAtTime(1, audioCtx.currentTime, 0.08);

    function setHorn(on) {
      if (stopped) return;
      if (on && !hornNodes) {
        const hg = audioCtx.createGain();
        hg.gain.value = 0.0001;
        hg.connect(master);
        const oscs = hornHz.slice(0, 2).map(hz => {
          const o = audioCtx.createOscillator();
          o.type = hornWave;
          o.frequency.value = Math.max(80, Number(hz) || 400);
          o.connect(hg);
          o.start();
          return o;
        });
        hg.gain.setTargetAtTime(hornVol, audioCtx.currentTime, 0.01);
        hornNodes = { hg, oscs };
      } else if (!on && hornNodes) {
        const { hg, oscs } = hornNodes;
        hornNodes = null;
        hg.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.03);
        setTimeout(() => { oscs.forEach(o => { try { o.stop(); o.disconnect(); } catch (_) {} }); try { hg.disconnect(); } catch (_) {} }, 200);
      }
    }

    function update({ speed01 = 0, throttle = 0, brake = 0, skid = 0, horn = false } = {}) {
      if (stopped) return;
      lastTouch = performance.now();
      const now = audioCtx.currentTime;
      const s = Math.max(0, Math.min(1, speed01));
      const gearPos = s * gears;
      const gear = Math.min(gears - 1, Math.floor(gearPos));
      if (gear !== lastGear) {
        if (gear > lastGear) shiftDip = 1;   // brief power dip + rev drop on up-shifts
        lastGear = gear;
      }
      shiftDip = Math.max(0, shiftDip - 0.08);
      const within = gearPos - gear;
      const rpm = Math.max(0, Math.min(1, 0.16 + within * 0.7 + throttle * 0.14 - shiftDip * 0.18));
      const hz = idleHz + (maxHz - idleHz) * rpm;
      osc1.frequency.setTargetAtTime(hz, now, 0.045);
      osc2.frequency.setTargetAtTime(hz * 0.5, now, 0.045);
      const load = 0.38 + 0.62 * Math.max(throttle, s * 0.3);
      engineGain.gain.setTargetAtTime(engineVol * load * (1 - shiftDip * 0.35), now, 0.05);
      engineFilter.frequency.setTargetAtTime((Number(spec.lowpassHz) || 900) * (0.7 + 0.8 * rpm), now, 0.08);
      const skidAmt = Math.max(0, Math.min(1, skid)) + Math.max(0, Math.min(1, brake)) * s * 0.35;
      skidGain.gain.setTargetAtTime(skidVol * Math.min(1, skidAmt), now, 0.04);
      skidFilter.frequency.setTargetAtTime(1500 + 900 * s, now, 0.1);
      setHorn(!!horn);
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(watchdog);
      setHorn(false);
      const now = audioCtx.currentTime;
      master.gain.setTargetAtTime(0.0001, now, 0.06);
      setTimeout(() => {
        try { osc1.stop(); osc2.stop(); skidSrc.stop(); } catch (_) {}
        try { master.disconnect(); } catch (_) {}
      }, 350);
    }

    const watchdog = setInterval(() => {
      if (performance.now() - lastTouch > 300) stop();
    }, 200);

    return { update, stop, setHorn, isStopped: () => stopped };
  }

  function playVehicleImpact(intensity = 1, volume = 0.12) {
    const k = Math.max(0.2, Math.min(2, intensity));
    playNoise({ duration: 0.16, filterFreq: 420, filterType: 'lowpass', q: 0.8, gain: volume * k });
    playTone({ freq: 110, endFreq: 55, duration: 0.14, type: 'square', gain: volume * 0.6 * k });
  }

  function playVehicleToggle(on = true) {
    playTone({ freq: on ? 880 : 520, duration: 0.05, type: 'square', gain: 0.05 });
  }

  return {
    unlock,
    playTone,
    playNoise,
    createVehicleVoice,
    playVehicleImpact,
    playVehicleToggle,
    playWalk,
    playJump,
    playInWater,
    playMud,
    playGrass,
    playMoveStep,
    playFall,
    playDamaged,
    playUseWeapon,
    playWeaponSound,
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
