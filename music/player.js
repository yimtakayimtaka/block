/* MusicEngine - plays songs (look-ahead scheduler) and keeps the current level's music going.
 *   MusicEngine.create(songOrName, { vol, fade, loop, offset, pattern, from, to }) -> { stop(fade), pause(on), setVolume(v), update(song), position(), done }
 * Level music: a level names a song (LevelProps music / musicQuery); it plays while that level is being played, and steps aside for
 * scenes that have their own music, the scene editor and the composer. Scripts can override it (js/music/query.js). */
(function () {
  'use strict';
  const M = window.MusicModel, Store = window.MusicStore, Synth = window.MusicSynth;
  let ac = null, bus = null, timer = 0;
  const live = new Set();

  function context() {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
    if (!ac) { ac = new A(); bus = ac.createDynamicsCompressor(); bus.threshold.value = -10; bus.ratio.value = 6; bus.connect(ac.destination); }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  }
  const unlock = () => { if (ac && ac.state === 'suspended') ac.resume().catch(() => {}); };
  window.addEventListener('pointerdown', unlock, true); window.addEventListener('keydown', unlock, true);

  class Handle {
    constructor(song, o) {
      this.o = Object.assign({}, o); this.done = false; this.paused = false;
      this.vol = o.vol == null ? 0.8 : Math.max(0, Math.min(1.5, +o.vol)); this.loop = o.loop === undefined ? song.loop : !!o.loop;
      this.out = ac.createGain(); this.out.connect(bus);
      const fade = +o.fade || 0;
      this.out.gain.setValueAtTime(fade > 0 ? 0.0001 : this.vol, ac.currentTime);
      if (fade > 0) this.out.gain.linearRampToValueAtTime(this.vol, ac.currentTime + fade);
      this.strips = new Map(); this.voices = new Set();
      this.setSong(song);
      this.seek(+o.offset || 0);
    }
    setSong(song) {
      this.song = song; this.seq = M.compile(song, this.o);
      for (const s of this.strips.values()) { try { s.in.disconnect(); s.pan.disconnect(); } catch (e) { /* gone */ } }
      this.strips.clear();
      for (const t of song.tracks) {
        const g = ac.createGain(), p = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
        g.gain.value = t.vol * song.volume; if (p.pan) p.pan.value = t.pan; g.connect(p); p.connect(this.out);
        const ins = Store.instrument(song, t.inst); if (ins.kind === 'sample') Synth.loadSample(ac, ins);
        this.strips.set(t.id, { in: g, pan: p, ins });
      }
    }
    seek(sec) {
      const len = this.seq.length;
      let at = this.loop && len > 0 ? sec % len : sec;
      this.t0 = ac.currentTime + 0.05 - at; this.pass = 0;
      this.i = 0; while (this.i < this.seq.events.length && this.seq.events[this.i].t < at - 1e-6) this.i++;
    }
    pump(ahead) {
      if (this.done || this.paused) return;
      const { events, length } = this.seq, until = ac.currentTime + ahead;
      for (let guard = 0; guard < 4000; guard++) {
        if (this.i >= events.length) {
          if (this.t0 + (this.pass + 1) * length > until) break;
          if (!this.loop) { this.finishAt = this.t0 + length + 1.5; break; }
          this.pass++; this.i = 0; continue;
        }
        const e = events[this.i], when = this.t0 + this.pass * length + e.t;
        if (when > until) break;
        this.i++;
        if (when < ac.currentTime - 0.05) continue;           // the tab was asleep: skip, do not pile up
        const s = this.strips.get(e.track); if (!s) continue;
        for (const v of Synth.play(ac, s.in, s.ins, e.n, Math.max(when, ac.currentTime), e.d, e.v)) { this.voices.add(v); v.addEventListener('ended', () => this.voices.delete(v)); }
      }
      if (this.finishAt && ac.currentTime > this.finishAt) this.stop(0);
    }
    // seconds into the song / pattern
    position() {
      if (this.paused) return this.pausedAt;
      const len = this.seq.length, t = Math.max(0, ac.currentTime - this.t0);
      return this.loop && len > 0 ? t % len : Math.min(t, len);
    }
    // the song was edited while playing: carry on from the same place
    update(song, o) { const at = this.position(); if (o) this.o = Object.assign({}, o); this.hush(); this.setSong(song); this.seek(at); this.pump(0.3); }
    hush() { for (const v of this.voices) { try { v.stop(); } catch (e) { /* done */ } } this.voices.clear(); }
    setVolume(v) { this.vol = v; this.out.gain.setTargetAtTime(v, ac.currentTime, 0.05); }
    pause(on) {
      if (this.done || !!on === this.paused) return;
      if (on) { this.pausedAt = this.position(); this.paused = true; this.hush(); }
      else { this.paused = false; this.seek(this.pausedAt); }
    }
    stop(fade) {
      if (this.done) return; this.done = true; live.delete(this);
      const f = Math.max(0.03, fade == null ? 0.3 : +fade), g = this.out.gain, now = ac.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0.0001, now + f);
      setTimeout(() => { this.hush(); try { this.out.disconnect(); } catch (e) { /* gone */ } }, f * 1000 + 60);
      if (!live.size && timer) { clearInterval(timer); timer = 0; }
    }
  }

  function pump() { const ahead = document.hidden ? 1.6 : 0.25; for (const h of [...live]) h.pump(ahead); }
  function create(ref, o) {
    const song = typeof ref === 'string' ? Store.find(ref) : ref;
    if (!song || !context()) return null;
    const h = new Handle(song, o || {}); live.add(h); h.pump(0.3);
    if (!timer) timer = setInterval(pump, 60);
    return h;
  }
  // one note, to hear what you are clicking
  function audition(song, instId, midi, dur, vel) {
    if (!context()) return;
    const ins = Store.instrument(song, instId), go = () => Synth.play(ac, bus, ins, midi, ac.currentTime + 0.01, dur || 0.35, vel == null ? 0.8 : vel);
    if (ins.kind === 'sample') Synth.loadSample(ac, ins).then(go); else go();
  }

  // ---------------------------------------------------------------- level music
  const LM = { handle: null, key: '', override: null, level: null, missing: '', query: { at: 0, src: '', value: '' } };
  const playerOne = () => (window.WorldEngine && WorldEngine.players && WorldEngine.players[0]) || null;
  function levelSettings() {
    const p = playerOne(), W = window.WorldEngine;
    const ctx = W && (p && W.getPlayerContext ? W.getPlayerContext(p) : W.getActiveContext && W.getActiveContext());
    return { ctx, props: (ctx && ctx.music) || null };
  }
  function queryName(code) {
    const now = performance.now(), c = LM.query;
    if (c.src === code && now - c.at < 1000) return c.value;
    let value = '';
    if (window.QLang) { const r = QLang.run(code, { p: playerOne() }, { expr: true }); if (r.ok) value = r.value; else if (c.src !== code) console.warn('Level music query: ' + r.error); }
    Object.assign(c, { at: now, src: code, value: value === 0 || value === '0' ? '' : String(value || '') });
    return c.value;
  }
  // what the level wants to hear right now ('' = silence)
  function levelName(props) {
    if (LM.override !== null) return LM.override;
    if (!props) return '';
    return (props.musicQuery && queryName(props.musicQuery)) || props.music || '';
  }
  function inPlay() {
    const st = window.StateStore && StateStore.state; if (!st) return false;
    if (st.screen !== 'play' && !st.isPreviewingEdit) return false;
    if (window.MusicEditor && MusicEditor.isOpen()) return false;
    if (window.SceneEditor && SceneEditor.isOpen()) return false;
    const sc = window.CutScenes && CutScenes.current;
    if (sc && sc.scene && sc.scene.tracks.some(t => t.type === 'music' && !t.muted)) return false;
    return true;
  }
  function stopLevel(fade) { if (LM.handle) LM.handle.stop(fade); LM.handle = null; LM.key = ''; }
  function tick() {
    const { ctx, props } = levelSettings();
    if (ctx !== LM.level) { LM.level = ctx; LM.override = null; }     // a script's choice lasts until the player changes level
    if (!inPlay()) { if (LM.handle) stopLevel(0.4); const st = window.StateStore && StateStore.state; if (st && st.screen === 'menu') LM.override = null; return; }
    const name = levelName(props), fade = props && props.musicFade != null ? props.musicFade : 1.5;
    if (!name) { if (LM.handle) stopLevel(fade); LM.missing = ''; return; }
    const song = Store.find(name), preset = !song && window.SceneAudio && SceneAudio.MUSIC[name.toLowerCase()];
    if (!song && !preset) {
      if (LM.missing !== name) { LM.missing = name; window.UIEngine?.showToast?.('No music called "' + name + '"'); }
      if (LM.handle) stopLevel(fade); return;
    }
    const vol = props && props.musicVolume != null ? props.musicVolume : 0.8, loop = !props || props.musicLoop !== false;
    const key = (song ? song.id + '@' + Store.rev : 'preset:' + name.toLowerCase()) + '|' + loop;
    if (LM.key !== key) {
      stopLevel(fade);
      LM.handle = song ? create(song, { vol, fade, loop }) : SceneAudio.presetHandle(name.toLowerCase(), { vol, fade });
      LM.key = LM.handle ? key : '';
    } else if (LM.handle && LM.handle.vol !== vol && LM.handle.setVolume) LM.handle.setVolume(vol);
  }
  setInterval(() => { try { tick(); } catch (e) { console.warn('level music', e); } }, 250);

  window.MusicEngine = {
    create, audition, context,
    level: {
      play(name) { LM.override = String(name || ''); tick(); }, stop() { LM.override = ''; tick(); }, reset() { LM.override = null; tick(); },
      current: () => (LM.handle && LM.handle.song ? LM.handle.song.name : LM.override || levelName(levelSettings().props) || ''),
      playing: () => !!LM.handle
    }
  };
})();
