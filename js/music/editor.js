/* Music composer. Open with MusicEditor.open({ name, isNew, newName, newDesc, returnLabel, onUse(name), onClose() }).
 *   piano roll / drum grid for one track of one pattern  ·  patterns  ·  song order (which pattern plays where, repeated how often)
 *   instrument designer  ·  save / load .json  ·  changes are saved by themselves */
(function () {
  'use strict';
  const M = window.MusicModel, Store = window.MusicStore, Engine = window.MusicEngine;
  if (!M || !Store || !Engine) return;
  const KEYW = 76, RULER = 22, VELH = 62;
  const COLORS = ['#38bdf8', '#f472b6', '#facc15', '#4ade80', '#c084fc', '#fb923c', '#2dd4bf', '#f87171'];
  const LENGTHS = [[1, '1/16'], [2, '1/8'], [3, '3/16'], [4, '1/4'], [6, '3/8'], [8, '1/2'], [16, '1 (whole)']];
  let E = null;

  const CSS = `
  #modal-musicedit{position:fixed;inset:0;z-index:99996;background:#0b1222;color:#e2e8f0;font:12px Inter,system-ui,sans-serif;display:flex;flex-direction:column;user-select:none}
  #modal-musicedit *{box-sizing:border-box}
  #modal-musicedit button{background:#1e293b;border:1px solid #475569;color:#e2e8f0;border-radius:6px;padding:4px 9px;cursor:pointer;font:600 12px Inter,system-ui;white-space:nowrap}
  #modal-musicedit button:hover{background:#334155}
  #modal-musicedit button.on{background:#0ea5e9;border-color:#7dd3fc;color:#04202e}
  #modal-musicedit button.go{background:#059669;border-color:#34d399;color:#fff}
  #modal-musicedit button.warn{background:#7f1d1d;border-color:#b91c1c}
  #modal-musicedit button:disabled{opacity:.35;cursor:default}
  #modal-musicedit input,#modal-musicedit select{background:#020617;border:1px solid #475569;color:#f1f5f9;border-radius:5px;padding:3px 5px;font:12px Inter,system-ui;min-width:0;user-select:text}
  #modal-musicedit input[type=number]{width:58px}
  #modal-musicedit input[type=range]{padding:0;border:0;background:transparent}
  .me-bar{display:flex;gap:5px;align-items:center;padding:5px 8px;border-bottom:1px solid #334155;background:#0f172a;flex-wrap:wrap;flex:none}
  .me-bar label{color:#94a3b8;display:flex;gap:4px;align-items:center}
  .me-sep{width:1px;align-self:stretch;background:#334155;margin:0 3px}
  .me-main{flex:1;display:flex;min-height:0;position:relative}
  .me-tracks{width:232px;flex:none;border-right:1px solid #334155;overflow-y:auto;padding:6px;background:#0f172a}
  .me-track{border:1px solid #334155;border-left:4px solid;border-radius:7px;padding:5px;margin-bottom:5px;cursor:pointer;background:#111c33}
  .me-track.sel{background:#1e3a8a;border-color:#60a5fa}
  .me-track .r{display:flex;gap:4px;align-items:center;margin-top:3px}
  .me-track .r>select,.me-track .r>input[type=range],.me-track .r>input[type=text]{flex:1;width:100%}
  .me-center{flex:1;display:flex;flex-direction:column;min-width:0}
  .me-wrap{flex:1;position:relative;min-height:120px}
  .me-scroll{position:absolute;inset:0;overflow:scroll}
  .me-wrap canvas{position:absolute;left:0;top:0;touch-action:none}
  .me-vel{height:${VELH}px;flex:none;border-top:1px solid #334155;position:relative}
  .me-vel canvas{position:absolute;left:0;top:0;touch-action:none;cursor:ns-resize}
  .me-song{flex:none;border-top:2px solid #334155;display:flex;flex-direction:column;background:#0b1222}
  .me-grip{height:7px;margin-top:-4px;cursor:ns-resize;flex:none}
  .me-arr{flex:1;overflow:auto;position:relative}
  .me-line{display:flex;height:24px;border-bottom:1px solid #1e293b;width:max-content}
  .me-lname{width:150px;flex:none;position:sticky;left:0;z-index:3;background:#111c33;border-right:1px solid #334155;padding:4px 6px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;cursor:pointer}
  .me-line.sel .me-lname{background:#1d4ed8}
  .me-lane{position:relative;flex:none;cursor:copy;touch-action:none}
  .me-ruler{position:sticky;top:0;z-index:4;background:#111c33}
  .me-ruler .me-lane{cursor:ew-resize}
  .me-tick{position:absolute;top:0;bottom:0;border-left:1px solid #475569;padding-left:3px;font:10px 'JetBrains Mono',monospace;color:#94a3b8;pointer-events:none}
  .me-clip{position:absolute;top:2px;bottom:2px;border-radius:4px;border:1px solid #0b1222;cursor:grab;overflow:hidden;white-space:nowrap;color:#04121f;font:700 10px Inter;padding:3px 14px 0 4px}
  .me-clip i{position:absolute;right:0;top:0;bottom:0;width:10px;background:#0006;cursor:ew-resize}
  .me-head{position:absolute;top:0;bottom:0;width:0;border-left:2px solid #ef4444;z-index:2;pointer-events:none}
  .me-range{position:absolute;top:0;bottom:0;background:#facc1533;border:1px solid #facc15;pointer-events:none}
  .me-inst{position:absolute;right:0;top:0;bottom:0;width:min(370px,100%);background:#0f172a;border-left:2px solid #c084fc;overflow-y:auto;padding:10px;z-index:8;box-shadow:-10px 0 30px #000a}
  .me-row{display:flex;gap:6px;align-items:center;margin:5px 0}
  .me-row>label{width:108px;flex:none;color:#94a3b8}
  .me-row>input[type=range],.me-row>select,.me-row>input[type=text]{flex:1;width:100%}
  .me-row>output{width:46px;text-align:right;font:11px 'JetBrains Mono',monospace}
  .me-h{font-weight:800;color:#d8b4fe;margin:12px 0 4px;border-bottom:1px solid #1e293b;padding-bottom:3px}
  .me-help{color:#94a3b8;font-size:11px;line-height:1.45;margin:4px 0}
  @media (max-width:760px){.me-tracks{width:150px}.me-lname{width:100px}}
  `;

  // ---------------------------------------------------------------- small helpers
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function btn(label, fn, title, cls) { const b = el('button', cls, label); b.type = 'button'; if (title) b.title = title; b.onclick = (ev) => { b.blur(); fn(ev, b); }; return b; }
  function input(type, value, set, attrs) {
    const i = el('input'); i.type = type; Object.assign(i, attrs || {});
    if (type === 'checkbox') i.checked = !!value; else i.value = value == null ? '' : value;
    const read = () => (type === 'checkbox' ? i.checked : type === 'number' || type === 'range' ? +i.value : i.value);
    if (type === 'range') { i.oninput = () => set(read(), true); i.onchange = () => { set(read()); i.blur(); }; } else i.onchange = () => set(read());
    return i;
  }
  function choose(options, value, set, title) {
    const s = el('select'); if (title) s.title = title; for (const [v, l] of options) { const o = el('option', '', l); o.value = v; s.appendChild(o); }
    s.value = value; s.onchange = () => { s.blur(); set(s.value); }; return s;
  }
  const labelled = (text, control) => { const l = el('label', '', text); l.append(control); return l; };
  const sep = () => el('span', 'me-sep');
  function drag(e, onMove, onUp) {
    e.preventDefault();
    const mv = (ev) => onMove(ev), up = (ev) => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); onUp && onUp(ev); };
    window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
  }
  function status(msg) { if (E) { E.statusEl.textContent = msg || ''; clearTimeout(E.statusT); E.statusT = setTimeout(() => { if (E) E.statusEl.textContent = ''; }, 6000); } }

  // ---------------------------------------------------------------- current things
  const pattern = () => M.patternById(E.song, E.patternId) || E.song.patterns[0];
  const track = () => E.song.tracks.find(t => t.id === E.trackId) || E.song.tracks[0] || null;
  const inst = (t) => Store.instrument(E.song, t ? t.inst : 'piano');
  const isDrums = () => !!track() && inst(track()).kind === 'drums';
  const notes = () => { const p = pattern(), t = track(); return t ? (p.notes[t.id] || (p.notes[t.id] = [])) : []; };
  const total = () => pattern().bars * M.barSteps(E.song);
  const rows = () => (isDrums() ? M.DRUMS.map(d => d[0]) : Array.from({ length: M.HIGH - M.LOW + 1 }, (_, i) => M.HIGH - i));
  const rowH = () => (isDrums() ? Math.max(22, E.zy) : E.zy);
  const color = (id) => COLORS[Math.max(0, E.song.tracks.findIndex(t => t.id === id)) % COLORS.length];
  const patColor = (id) => COLORS[(Math.max(0, E.song.patterns.findIndex(p => p.id === id)) + 4) % COLORS.length];

  // ---------------------------------------------------------------- changing the song: undo, save, live playback
  const snapshot = () => JSON.stringify(E.song);
  function pushUndo(before) { E.undo.push(before); if (E.undo.length > 150) E.undo.shift(); E.redo.length = 0; }
  function changed() {
    E.dirty = true; clearTimeout(E.saveT); E.saveT = setTimeout(flush, 1200);
    if (E.handle && !E.handle.done) E.handle.update(E.song, playOptions());
  }
  function edit(fn, tag) {
    const before = snapshot(); fn();
    if (snapshot() === before) return refresh();
    if (!tag || tag !== E.mergeTag || performance.now() - E.mergeAt > 900) pushUndo(before);
    E.mergeTag = tag || null; E.mergeAt = performance.now();
    changed(); refresh();
  }
  function history(from, to) {
    if (!from.length) return;
    to.push(snapshot()); const keep = E.song.id;
    E.song = JSON.parse(from.pop()); E.song.id = keep; E.sel.clear(); E.mergeTag = null;
    fixIds(); changed(); refresh();
  }
  function fixIds() {
    if (!M.patternById(E.song, E.patternId)) E.patternId = E.song.patterns[0].id;
    if (!E.song.tracks.some(t => t.id === E.trackId)) E.trackId = E.song.tracks[0] ? E.song.tracks[0].id : null;
  }
  // put the working copy into the library and write it out
  async function flush(force) {
    if (!E) return null; clearTimeout(E.saveT); E.saveT = 0;
    if (!E.dirty && !(force && E.isNew)) return E.song;
    E.dirty = false; E.isNew = false;
    const wanted = E.song.name;
    const saved = Store.put(Store.embed(M.clone(E.song)));
    E.song.name = saved.name; E.song.instruments = M.clone(saved.instruments);
    if (saved.name !== wanted) { drawBars(); status('There is already music called "' + wanted + '", so this one is "' + saved.name + '"'); }
    const where = await Store.save();
    if (E) { if (where === 'failed') status('⚠ Could not save here - use ⬇ Download .json'); else if (force) status(where === 'file' ? 'Saved to data/music.json' : 'Saved in this browser'); drawSongSelect(); }
    return saved;
  }
  function loadSong(song, isNew) {
    stop(); E.song = M.clone(song); E.isNew = !!isNew; E.dirty = false; E.undo = []; E.redo = []; E.sel.clear(); E.range = null; E.barRange = null; E.mergeTag = null;
    E.patternId = E.song.patterns[0].id; E.trackId = E.song.tracks[0] ? E.song.tracks[0].id : null; E.instOpen = false;
    refresh(); scrollToNotes();
  }
  async function switchSong(song, isNew) { await flush(); if (E) loadSong(song, isNew); }
  function newSong(name, desc) {
    const s = M.blank(M.uniqueName(name || 'New music', Store.list().map(x => x.name)), desc);
    s.id = Store.freeId(s.name); return s;
  }
  function rename(name) {
    name = String(name).trim(); if (!name || name === E.song.name) return drawBars();
    const old = E.song.name, clash = Store.list().find(s => s.id !== E.song.id && s.name.toLowerCase() === name.toLowerCase());
    if (clash) { drawBars(); return status('There is already music called "' + clash.name + '" - pick another name'); }
    edit(() => { if (!E.isNew && !E.song.aliases.includes(old)) E.song.aliases.push(old); E.song.name = name; });
    if (!E.isNew) status('Renamed. Scenes and levels that ask for "' + old + '" still find it.');
  }

  // ---------------------------------------------------------------- playing
  function playOptions() {
    const o = {};
    if (E.playMode === 'pattern') { o.pattern = E.patternId; if (E.range) { o.fromStep = E.range[0]; o.toStep = E.range[1]; } }
    else if (E.barRange) { o.from = E.barRange[0]; o.to = E.barRange[1]; }
    return o;
  }
  function play() {
    stop();
    E.handle = Engine.create(E.song, Object.assign({ vol: 1, loop: E.loop }, playOptions()));
    if (!E.handle) return status('This browser has no Web Audio');
    drawBars();
  }
  function stop() { if (E && E.handle) { E.handle.stop(0.08); E.handle = null; drawBars(); movePlayhead(); } }
  const toggle = () => (E.handle ? stop() : play());
  // playhead in steps from the start of the pattern / song, or null
  function headStep() { return E.handle ? E.handle.seq.offsetSteps + E.handle.position() / E.handle.seq.stepSeconds : null; }
  function patternStep() {
    const s = headStep(); if (s == null) return null;
    if (E.playMode === 'pattern') return E.handle.o.pattern === E.patternId ? s : null;
    const bs = M.barSteps(E.song);
    for (const c of E.song.clips) if (c.pattern === E.patternId) { const a = c.bar * bs, len = M.clipBars(E.song, c) * bs; if (s >= a && s < a + len) return (s - a) % (pattern().bars * bs); }
    return null;
  }
  function frame() {
    if (!E) return;
    E.raf = requestAnimationFrame(frame);
    if (E.handle) {
      if (E.handle.done) { E.handle = null; drawBars(); drawRoll(); movePlayhead(); return; }
      drawRoll(); movePlayhead();
      const s = headStep(), bs = M.barSteps(E.song);
      E.posEl.textContent = 'bar ' + (Math.floor(s / bs) + 1) + ' · beat ' + (Math.floor((s % bs) / M.STEPS) + 1);
    }
  }
  const hear = (midi, vel) => { const t = track(); if (t) Engine.audition(E.song, t.inst, midi, 0.3, vel); };

  // ---------------------------------------------------------------- open / close
  async function open(opts) {
    if (E) return; opts = opts || {};
    await Store.load(); if (E) return;
    const players = (window.WorldEngine && WorldEngine.players) || [];
    E = { opts, sel: new Set(), undo: [], redo: [], clipboard: [], tool: 'draw', len: 2, zx: 18, zy: 14, barW: 46, songH: Math.max(110, Math.round(window.innerHeight * 0.2)), playMode: 'song', loop: true, handle: null, range: null, barRange: null, players, wasUi: players.map(p => p && p.uiOpen) };
    for (const p of players) if (p) p.uiOpen = true;
    if (document.pointerLockElement) document.exitPointerLock();
    window.SceneAudio?.stopAll?.(0.1);
    build();
    const found = opts.name && !opts.isNew ? Store.find(opts.name) : null;
    if (found) loadSong(found);
    else if (opts.isNew || opts.name || !Store.list().length) loadSong(newSong(opts.newName || (opts.name && !window.SceneAudio?.MUSIC?.[opts.name] ? opts.name : 'New music'), opts.newDesc), true);
    else loadSong((E.lastId = lastId) && Store.get(lastId) ? Store.get(lastId) : Store.list()[0]);
    window.addEventListener('keydown', onKey, true); window.addEventListener('resize', onResize);
    if (window.PadNav && navigator.getGamepads && Array.from(navigator.getGamepads()).some(Boolean)) E.pad = PadNav.attach(E.root, { onBack: close });
    E.raf = requestAnimationFrame(frame);
  }
  let lastId = null;
  async function close(used) {
    if (!E) return;
    const me = E;
    const saved = await flush(used === true);
    if (E !== me) return;
    stop(); lastId = E.isNew ? lastId : E.song.id;
    cancelAnimationFrame(E.raf); clearTimeout(E.statusT); E.pad && E.pad.stop(); E.ro && E.ro.disconnect();
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onResize);
    E.players.forEach((p, i) => { if (p) { p.uiOpen = E.wasUi[i]; p.uiSuppressUntil = performance.now() + 350; } });
    E.root.remove(); E.style.remove();
    const o = E.opts; E = null;
    if (used === true && saved && o.onUse) o.onUse(saved.name);
    else if (o.onClose) o.onClose();
  }

  // ---------------------------------------------------------------- layout
  function build() {
    E.style = el('style'); E.style.textContent = CSS; document.head.appendChild(E.style);
    const root = E.root = el('div'); root.id = 'modal-musicedit';
    E.top = el('div', 'me-bar'); E.meta = el('div', 'me-bar'); E.transport = el('div', 'me-bar');
    const main = E.main = el('div', 'me-main'); E.tracks = el('div', 'me-tracks');
    const center = el('div', 'me-center'); E.patBar = el('div', 'me-bar'); E.toolBar = el('div', 'me-bar');
    E.wrap = el('div', 'me-wrap'); E.scroll = el('div', 'me-scroll'); E.sizer = el('div'); E.scroll.appendChild(E.sizer); E.canvas = el('canvas'); E.wrap.append(E.scroll, E.canvas);
    const vel = E.velBox = el('div', 'me-vel'); E.vel = el('canvas'); vel.appendChild(E.vel);
    center.append(E.patBar, E.toolBar, E.wrap, vel);
    E.instPanel = el('div', 'me-inst');
    main.append(E.tracks, center, E.instPanel);
    const song = E.songBox = el('div', 'me-song'), grip = el('div', 'me-grip'); E.arrBar = el('div', 'me-bar'); E.arr = el('div', 'me-arr'); song.append(grip, E.arrBar, E.arr);
    root.append(E.top, E.meta, E.transport, main, song); document.body.appendChild(root);
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel', 'contextmenu', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) root.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    root.addEventListener('contextmenu', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
    grip.addEventListener('pointerdown', (e) => drag(e, (ev) => { E.songH = Math.max(70, Math.min(window.innerHeight * 0.5, window.innerHeight - ev.clientY)); layout(); drawRoll(); }));
    E.scroll.addEventListener('scroll', drawRoll);
    E.canvas.addEventListener('wheel', onWheel, { passive: false }); E.vel.addEventListener('wheel', onWheel, { passive: false });
    E.canvas.addEventListener('pointerdown', onRollDown); E.canvas.addEventListener('pointermove', onRollHover);
    E.vel.addEventListener('pointerdown', onVelDown);
    if (window.ResizeObserver) { E.ro = new ResizeObserver(() => drawRoll()); E.ro.observe(E.wrap); }
    layout();
  }
  function layout() { E.songBox.style.height = E.songH + 'px'; }
  function onResize() { if (E) { layout(); drawRoll(); } }
  function refresh() {
    if (!E || !E.song) return;
    fixIds();
    const ids = new Set(notes()); for (const n of [...E.sel]) if (!ids.has(n)) E.sel.delete(n);
    drawBars(); drawTracks(); drawPatterns(); drawTools(); drawRoll(); drawSong(); drawInstrument();
  }
  function drawSongSelect() {
    if (!E.songSel) return; const s = E.songSel, list = Store.list();
    s.textContent = '';
    if (E.isNew) { const o = el('option', '', E.song.name + ' (new)'); o.value = E.song.id; s.appendChild(o); }
    for (const x of list) { const o = el('option', '', x.name); o.value = x.id; if (x.desc) o.title = x.desc; s.appendChild(o); }
    s.value = E.song.id;
  }
  function drawBars() {
    const s = E.song, top = E.top; top.textContent = '';
    E.songSel = el('select'); E.songSel.title = 'Music library'; E.songSel.style.maxWidth = '210px';
    E.songSel.onchange = () => { E.songSel.blur(); const x = Store.get(E.songSel.value); if (x) switchSong(x); };
    drawSongSelect();
    const u = btn('↶ Undo', () => history(E.undo, E.redo), 'Ctrl+Z'), r = btn('↷', () => history(E.redo, E.undo), 'Ctrl+Y'); u.disabled = !E.undo.length; r.disabled = !E.redo.length;
    E.statusEl = E.statusEl || el('span', 'me-help');
    const close_ = btn('✕ Close', () => close(), E.opts.onUse ? 'Go back without choosing' : '', ''); close_.dataset.close = '1';
    top.append(el('b', '', '🎼 Composer'), E.songSel,
      btn('＋ New', () => switchSong(newSong(), true)),
      btn('⧉ Copy', async () => { await flush(); const c = M.clone(E.song); c.name = M.uniqueName(c.name + ' copy', Store.list().map(x => x.name)); c.id = Store.freeId(c.name); c.aliases = []; loadSong(c, true); E.dirty = true; flush(true); }),
      btn(E.armed ? 'Click again to delete' : '🗑', deleteSong, 'Delete this music', E.armed ? 'warn' : ''), sep(), u, r, sep(),
      btn('💾 Save', () => { E.dirty = true; flush(true); }, 'Ctrl+S (changes are also saved by themselves)'),
      btn('⬇ .json', () => Store.download([Store.embed(M.clone(E.song))], E.song.name), 'Download this music as a .json file'),
      btn('⬇ All', async () => { await flush(); Store.download(Store.list(), 'music_library', Store.instruments()); }, 'Download the whole library'),
      btn('⬆ Load .json', loadFile), sep());
    if (E.opts.onUse) top.append(btn('✔ ' + (E.opts.returnLabel || 'Use this music'), () => close(true), 'Save and go back with this music chosen', 'go'));
    top.append(close_, E.statusEl);

    const meta = E.meta; meta.textContent = '';
    const name = input('text', s.name, rename, { maxLength: 80 }); name.style.width = '190px'; name.id = 'me-name';
    const desc = input('text', s.desc, (v) => edit(() => { E.song.desc = v; }), { maxLength: 500, placeholder: 'what is it for? e.g. calm village theme' }); desc.style.cssText = 'flex:1;min-width:160px'; desc.id = 'me-desc';
    const dl = labelled('Description', desc); dl.style.flex = '1';
    meta.append(labelled('Name', name), dl,
      labelled('BPM', input('number', s.bpm, (v) => edit(() => { E.song.bpm = Math.max(30, Math.min(300, Math.round(v) || 100)); }), { min: 30, max: 300 })),
      labelled('Swing', choose([[0, 'none'], [0.17, 'light'], [0.33, 'medium'], [0.5, 'heavy']], s.swing, (v) => edit(() => { E.song.swing = +v; }))),
      labelled('Beats/bar', choose([2, 3, 4, 5, 6, 7].map(n => [n, String(n)]), s.beats, (v) => edit(() => { E.song.beats = +v; E.range = null; }))),
      labelled('Volume', input('range', s.volume, (v) => edit(() => { E.song.volume = v; }, 'vol'), { min: 0, max: 1, step: 0.05 })));

    const t = E.transport; t.textContent = '';
    const loop = input('checkbox', E.loop, (v) => { E.loop = v; if (E.handle) play(); });
    E.posEl = E.posEl || el('span', 'me-help');
    if (!E.handle) E.posEl.textContent = '';
    t.append(btn(E.handle ? '■ Stop' : '▶ Play', toggle, 'Space', E.handle ? 'warn' : 'go'),
      btn('Whole song', () => { E.playMode = 'song'; if (E.handle) play(); else drawBars(); }, 'Play the song order below', E.playMode === 'song' ? 'on' : ''),
      btn('This pattern', () => { E.playMode = 'pattern'; if (E.handle) play(); else drawBars(); }, 'Repeat only the pattern you are editing', E.playMode === 'pattern' ? 'on' : ''),
      labelled('Repeat', loop), E.posEl,
      el('span', 'me-help', s.clips.length ? 'Song: ' + M.songBars(s) + ' bars, ' + (M.songBars(s) * M.barSteps(s) * M.stepSeconds(s)).toFixed(1) + ' s' : 'Song order is empty: Pattern 1 plays'));
  }
  async function deleteSong() {
    if (!E.armed) { E.armed = true; drawBars(); setTimeout(() => { if (E && E.armed) { E.armed = false; drawBars(); } }, 2500); return; }
    E.armed = false; stop(); clearTimeout(E.saveT); E.dirty = false;
    const name = E.song.name; Store.remove(E.song.id); await Store.save();
    const n = Store.list()[0]; loadSong(n || newSong(), !n); status('Deleted "' + name + '"');
  }
  function loadFile() {
    const f = el('input'); f.type = 'file'; f.accept = '.json,application/json';
    f.onchange = async () => { const file = f.files[0]; if (!file || !E) return; loadText(await file.text()); };
    f.click();
  }
  async function loadText(text) {
    await flush();
    const r = Store.importText(text); if (!r.ok) return status(r.error);
    await Store.save();
    if (r.songs.length) loadSong(r.songs[0]); else refresh();
    status('Loaded ' + [r.songs.length ? r.songs.length + ' music' : '', r.instruments.length ? r.instruments.length + ' instrument(s)' : ''].filter(Boolean).join(' and ') + (r.songs.length ? ': ' + r.songs.map(s => s.name).join(', ') : ''));
  }

  // ---------------------------------------------------------------- tracks
  const instOptions = (t) => {
    const list = M.BUILTINS.map(i => [i.id, i.name]), seen = new Set(list.map(o => o[0]));
    for (const i of E.song.instruments.concat(Store.instruments())) if (!seen.has(i.id)) { seen.add(i.id); list.push([i.id, '★ ' + i.name]); }
    if (!seen.has(t.inst)) list.push([t.inst, '(missing: piano)']);
    return list;
  };
  function drawTracks() {
    const box = E.tracks, keep = box.scrollTop; box.textContent = '';
    for (const t of E.song.tracks) {
      const card = el('div', 'me-track' + (t.id === E.trackId ? ' sel' : '')); card.style.borderLeftColor = color(t.id); card.dataset.track = t.id;
      card.addEventListener('pointerdown', (e) => { if (e.target.closest('input,select,button')) return; if (E.trackId !== t.id) selectTrack(t.id); });
      const pick = (fn) => (v, live) => edit(() => fn(E.song.tracks.find(x => x.id === t.id), v), live ? t.id : null);
      const r1 = el('div', 'r'); const nm = input('text', t.name, pick((x, v) => { x.name = v.trim() || x.name; })); r1.append(nm);
      const r2 = el('div', 'r'); r2.append(choose(instOptions(t), t.inst, (v) => { E.trackId = t.id; E.sel.clear(); edit(() => { const x = E.song.tracks.find(y => y.id === t.id); x.inst = v; Store.embed(E.song); }); scrollToNotes(); hear(isDrums() ? 36 : 60); }, 'Instrument'));
      const r3 = el('div', 'r');
      r3.append(btn('M', () => edit(() => { const x = E.song.tracks.find(y => y.id === t.id); x.mute = !x.mute; }), 'Mute', t.mute ? 'warn' : ''),
        btn('S', () => edit(() => { const x = E.song.tracks.find(y => y.id === t.id); x.solo = !x.solo; }), 'Solo: hear only this', t.solo ? 'on' : ''),
        input('range', t.vol, (v) => { const x = E.song.tracks.find(y => y.id === t.id); if (x.vol !== v) edit(() => { E.song.tracks.find(y => y.id === t.id).vol = v; }, t.id + 'v'); }, { min: 0, max: 1, step: 0.05, title: 'Volume' }),
        btn('✕', () => edit(() => { E.song.tracks = E.song.tracks.filter(y => y.id !== t.id); for (const p of E.song.patterns) delete p.notes[t.id]; E.sel.clear(); }), 'Remove this track (Undo brings it back)'));
      const r4 = el('div', 'r'); const pan = input('range', t.pan, (v) => { const x = E.song.tracks.find(y => y.id === t.id); if (x.pan !== v) edit(() => { E.song.tracks.find(y => y.id === t.id).pan = v; }, t.id + 'p'); }, { min: -1, max: 1, step: 0.1, title: 'Left / right' });
      r4.append(el('span', 'me-help', 'L'), pan, el('span', 'me-help', 'R'));
      card.append(r1, r2, r3, r4); box.appendChild(card);
    }
    const add = choose([['', '＋ Add track…']].concat(M.BUILTINS.map(i => [i.id, i.name]), Store.instruments().map(i => [i.id, '★ ' + i.name])), '', (v) => {
      if (!v) return; const i = Store.instrument(E.song, v), t = M.normalizeTrack({ name: M.uniqueName(i.name, E.song.tracks.map(x => x.name)), inst: v });
      E.trackId = t.id; E.sel.clear(); edit(() => { E.song.tracks.push(t); Store.embed(E.song); }); scrollToNotes();
    });
    add.id = 'me-addtrack'; add.style.width = '100%';
    const design = btn('🎛 Instrument designer…', () => { E.instOpen = !E.instOpen; drawInstrument(); }, 'Change the sound of the selected track, or make your own instrument'); design.style.cssText = 'width:100%;margin-top:5px';
    box.append(add, design); box.scrollTop = keep;
  }
  function selectTrack(id) { E.trackId = id; E.sel.clear(); refresh(); scrollToNotes(); }

  // ---------------------------------------------------------------- patterns
  function drawPatterns() {
    const bar = E.patBar; bar.textContent = ''; const p = pattern();
    bar.append(el('b', '', 'Pattern'));
    for (const x of E.song.patterns) { const b = btn(x.name, () => selectPattern(x.id), x.bars + ' bar(s)', x.id === p.id ? 'on' : ''); b.style.borderBottom = '3px solid ' + patColor(x.id); b.dataset.pattern = x.id; bar.append(b); }
    bar.append(btn('＋', () => addPattern(false), 'New empty pattern'), btn('⧉', () => addPattern(true), 'Copy this pattern (to make a variation)'), sep());
    const name = input('text', p.name, (v) => edit(() => { pattern().name = v.trim() || pattern().name; }), { title: 'Pattern name' }); name.style.width = '110px';
    bar.append(name, labelled('Bars', input('number', p.bars, (v) => edit(() => { pattern().bars = Math.max(1, Math.min(32, Math.round(v) || 1)); E.range = null; }), { min: 1, max: 32 })));
    const del = btn('🗑', () => edit(() => { const id = E.patternId; E.song.patterns = E.song.patterns.filter(x => x.id !== id); E.song.clips = E.song.clips.filter(c => c.pattern !== id); E.patternId = E.song.patterns[0].id; E.sel.clear(); }), 'Delete this pattern (Undo brings it back)'); del.disabled = E.song.patterns.length < 2;
    bar.append(del);
  }
  function selectPattern(id) { E.patternId = id; E.sel.clear(); E.range = null; if (E.handle && E.playMode === 'pattern') play(); refresh(); }
  function addPattern(copy) {
    const src = pattern(), x = M.normalizePattern(copy ? M.clone(src) : { bars: src.bars }, E.song.patterns.length);
    x.id = M.uid('pt'); x.name = M.uniqueName(copy ? src.name + ' copy' : 'Pattern ' + (E.song.patterns.length + 1), E.song.patterns.map(p => p.name));
    E.patternId = x.id; E.sel.clear(); E.range = null; edit(() => E.song.patterns.push(x));
    status('Click a space in its row under Song order to put it in the song');
  }

  // ---------------------------------------------------------------- tool bar
  function drawTools() {
    const bar = E.toolBar; bar.textContent = ''; const drums = isDrums();
    const tool = (id, label, title) => btn(label, () => { E.tool = id; drawTools(); }, title, E.tool === id ? 'on' : '');
    bar.append(tool('draw', '✏ Draw', 'Click to add, drag to make longer / move. Right-click deletes. (1)'), tool('select', '⬚ Select', 'Drag a box, then move, copy or delete (2)'), tool('erase', '⌫ Erase', '(3)'), tool('pan', '✋ Pan', 'Drag the view, for touch screens (4)'));
    if (!drums) bar.append(labelled('Note', choose(LENGTHS, E.len, (v) => { E.len = +v; for (const n of E.sel) n.l = +v; if (E.sel.size) edit(() => {}); changed(); }, 'Length of new notes')));
    else bar.append(labelled('Beat', choose([['', 'add a ready-made beat…']].concat(Object.entries(M.BEATS).map(([k, v]) => [k, v[0]])), '', (v) => {
      if (!v) return; edit(() => { const t = track(); pattern().notes[t.id] = M.beatNotes(v, pattern().bars, M.barSteps(E.song)); E.sel.clear(); }); status('Beat added - click squares to change it');
    }, 'Replaces the drum notes in this pattern')));
    bar.append(sep(), btn('－', () => zoom(1 / 1.3), 'Zoom out (-, Ctrl+wheel)'), btn('＋', () => zoom(1.3), 'Zoom in (+, Ctrl+wheel)'), btn('Fit', fit, 'Show the whole pattern'));
    const z = btn('🔍 Zoom to section', zoomRange, 'Drag along the numbers above the grid to mark a section first'); z.disabled = !E.range; bar.append(z);
    if (E.range) bar.append(btn('✕ section', () => { E.range = null; if (E.handle) play(); drawTools(); drawRoll(); }, 'Forget the marked section'));
    if (!drums) bar.append(btn('↕－', () => { E.zy = Math.max(9, E.zy - 2); drawRoll(); }, 'Shorter rows'), btn('↕＋', () => { E.zy = Math.min(30, E.zy + 2); drawRoll(); }, 'Taller rows'));
    bar.append(sep(), btn('Clear', () => edit(() => { const t = track(); if (t) pattern().notes[t.id] = []; E.sel.clear(); }), 'Remove this track\'s notes from this pattern'));
    if (E.sel.size) bar.append(el('span', 'me-help', E.sel.size + ' selected'), btn('Copy', copy, 'Ctrl+C'), btn('Delete', removeSelected, 'Del'));
    if (E.clipboard.length) bar.append(btn('Paste', paste, 'Ctrl+V: at the marked section, else at the start'));
  }

  // ---------------------------------------------------------------- zoom
  function zoom(f, atX) {
    const sc = E.scroll, x = atX == null ? sc.clientWidth / 2 : atX, step = (sc.scrollLeft + x - KEYW) / E.zx;
    E.zx = Math.max(3, Math.min(90, E.zx * f));
    drawRoll(); sc.scrollLeft = step * E.zx - x + KEYW; drawRoll();
  }
  function fit() { E.zx = Math.max(3, Math.min(90, (E.scroll.clientWidth - KEYW - 4) / total())); E.scroll.scrollLeft = 0; drawRoll(); }
  function zoomRange() {
    if (!E.range) return; const [a, z] = E.range;
    E.zx = Math.max(3, Math.min(90, (E.scroll.clientWidth - KEYW - 4) / (z - a))); drawRoll(); E.scroll.scrollLeft = a * E.zx; drawRoll();
  }
  function onWheel(e) {
    e.preventDefault(); e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.offsetX);
    if (e.altKey) { if (!isDrums()) { E.zy = Math.max(9, Math.min(30, E.zy + (e.deltaY < 0 ? 1 : -1))); drawRoll(); } return; }
    const k = e.deltaMode === 1 ? 16 : 1;
    E.scroll.scrollLeft += (e.shiftKey ? e.deltaY : e.deltaX) * k; E.scroll.scrollTop += (e.shiftKey ? 0 : e.deltaY) * k;
  }
  function scrollToNotes() {
    if (!E) return; drawRoll();
    if (isDrums()) { E.scroll.scrollTop = 0; return drawRoll(); }
    let list = notes(); if (!list.length) list = [{ n: track() && /bass/.test(track().inst) ? 40 : 64 }];
    const mid = list.reduce((s, n) => s + n.n, 0) / list.length;
    E.scroll.scrollTop = (M.HIGH - mid) * E.zy - E.scroll.clientHeight / 2 + RULER; drawRoll();
  }

  // ---------------------------------------------------------------- the grid
  function size(cv, w, h) {
    const d = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); return g;
  }
  const xOf = (step) => KEYW + step * E.zx - E.scroll.scrollLeft;
  const yOf = (i) => RULER + i * rowH() - E.scroll.scrollTop;
  function drawRoll() {
    if (!E || !E.song) return;
    const sc = E.scroll, R = rows(), h = rowH(), steps = total(), bs = M.barSteps(E.song), drums = isDrums(), t = track();
    E.sizer.style.width = (KEYW + steps * E.zx + 40) + 'px'; E.sizer.style.height = (RULER + R.length * h) + 'px';
    const W = sc.clientWidth, H = sc.clientHeight; if (!W || !H) return;
    const g = size(E.canvas, W, H);
    g.fillStyle = '#0b1222'; g.fillRect(0, 0, W, H);
    const first = Math.max(0, Math.floor((sc.scrollTop) / h)), last = Math.min(R.length, first + Math.ceil(H / h) + 2);
    const s0 = Math.max(0, Math.floor(sc.scrollLeft / E.zx)), s1 = Math.min(steps, s0 + Math.ceil(W / E.zx) + 2), right = Math.min(W, xOf(steps));
    for (let i = first; i < last; i++) {
      const m = R[i], black = !drums && [1, 3, 6, 8, 10].includes(m % 12);
      g.fillStyle = drums ? (i % 2 ? '#111c33' : '#15213b') : black ? '#0f1a30' : '#16233f'; g.fillRect(KEYW, yOf(i), right - KEYW, h - 1);
      if (!drums && m % 12 === 0) { g.fillStyle = '#475569'; g.fillRect(KEYW, yOf(i) + h - 1, right - KEYW, 1); }
    }
    for (let s = s0; s <= s1; s++) {
      const bar = s % bs === 0, beat = s % M.STEPS === 0; if (!beat && E.zx < 7) continue;
      g.fillStyle = bar ? '#94a3b8' : beat ? '#3b4a6b' : '#1f2d4a'; g.fillRect(Math.round(xOf(s)), RULER, 1, H - RULER);
    }
    if (E.range) { g.fillStyle = 'rgba(250,204,21,.10)'; g.fillRect(xOf(E.range[0]), RULER, (E.range[1] - E.range[0]) * E.zx, H); }
    // other tracks, faint, so parts can be lined up
    if (!drums) for (const o of E.song.tracks) if (o !== t && inst(o).kind !== 'drums') { g.fillStyle = color(o.id); g.globalAlpha = 0.18; for (const n of pattern().notes[o.id] || []) { if (n.s < steps) g.fillRect(xOf(n.s), yOf(M.HIGH - n.n) + 2, Math.min(n.l, steps - n.s) * E.zx - 1, h - 4); } g.globalAlpha = 1; }
    const head = patternStep();
    if (t) for (const n of notes()) {
      if (n.s >= steps) continue;
      const i = R.indexOf(n.n); if (i < first - 1 || i > last || i < 0) continue;
      const x = xOf(n.s), w = Math.max(3, Math.min(n.l, steps - n.s) * E.zx - 1), y = yOf(i), sel = E.sel.has(n), sounding = head != null && head >= n.s && head < n.s + n.l;
      g.fillStyle = sel ? '#ffffff' : sounding ? '#fef08a' : color(t.id); g.globalAlpha = sel || sounding ? 1 : 0.45 + n.v * 0.55; g.fillRect(x + 0.5, y + 1, w, h - 3); g.globalAlpha = 1;
      g.strokeStyle = sel ? '#f59e0b' : '#04121f'; g.lineWidth = sel ? 2 : 1; g.strokeRect(x + 0.5, y + 1, w, h - 3);
    }
    if (E.box) { g.strokeStyle = '#facc15'; g.setLineDash([4, 3]); g.strokeRect(E.box.x, E.box.y, E.box.w, E.box.h); g.setLineDash([]); }
    if (head != null) { g.fillStyle = '#ef4444'; g.fillRect(xOf(head), RULER, 2, H - RULER); }
    // ruler
    g.fillStyle = '#111c33'; g.fillRect(0, 0, W, RULER); g.font = "10px 'JetBrains Mono',monospace"; g.textBaseline = 'middle';
    for (let s = s0; s <= s1; s += 1) if (s % M.STEPS === 0 && s < steps) { const bar = s % bs === 0; if (!bar && E.zx * M.STEPS < 24) continue; g.fillStyle = bar ? '#e2e8f0' : '#64748b'; g.fillRect(xOf(s), bar ? 3 : 12, 1, bar ? RULER - 3 : 10); g.fillText(bar ? String(s / bs + 1) : (Math.floor(s / bs) + 1) + '.' + ((s % bs) / M.STEPS + 1), xOf(s) + 3, 11); }
    if (E.range) { g.fillStyle = '#facc15'; g.fillRect(xOf(E.range[0]), RULER - 4, (E.range[1] - E.range[0]) * E.zx, 4); }
    // keys / drum names
    for (let i = first; i < last; i++) {
      const m = R[i], y = yOf(i), black = !drums && [1, 3, 6, 8, 10].includes(m % 12);
      g.fillStyle = drums ? '#1e293b' : black ? '#334155' : '#e2e8f0'; g.fillRect(0, y, KEYW - 2, h - 1);
      if (drums || m % 12 === 0 || h >= 15) { g.fillStyle = drums || black ? '#e2e8f0' : '#0f172a'; g.fillText(drums ? M.DRUM_NAMES[m] : M.noteName(m), 5, y + h / 2); }
    }
    g.fillStyle = '#111c33'; g.fillRect(0, 0, KEYW, RULER); g.fillStyle = '#94a3b8'; g.fillText(t ? t.name.slice(0, 11) : 'no track', 4, 11);
    if (!t) { g.fillStyle = '#e2e8f0'; g.font = '13px Inter'; g.fillText('Add a track on the left to start', KEYW + 20, RULER + 30); }
    drawVel();
  }
  function drawVel() {
    const W = E.scroll.clientWidth; if (!W) return; const g = size(E.vel, W, VELH);
    g.fillStyle = '#0f172a'; g.fillRect(0, 0, W, VELH); g.fillStyle = '#94a3b8'; g.font = '10px Inter'; g.textBaseline = 'top'; g.fillText('Loudness', 6, 6); g.fillText('drag bars', 6, 20);
    if (!track()) return;
    for (const n of notes()) { if (n.s >= total()) continue; const x = xOf(n.s); if (x < KEYW - 4 || x > W) continue; const h = n.v * (VELH - 8); g.fillStyle = E.sel.has(n) ? '#ffffff' : color(track().id); g.fillRect(x + 1, VELH - h, Math.max(2, Math.min(8, E.zx - 2)), h); }
  }

  // ---------------------------------------------------------------- mouse / touch on the grid
  function pointAt(e) {
    const r = E.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const step = (x - KEYW + E.scroll.scrollLeft) / E.zx, row = Math.floor((y - RULER + E.scroll.scrollTop) / rowH());
    return { x, y, step, row, midi: rows()[row] };
  }
  function hitNote(p) {
    if (p.midi === undefined) return null;
    return notes().slice().reverse().find(n => n.n === p.midi && p.step >= n.s && p.step < n.s + n.l && n.s < total()) || null;
  }
  const nearEnd = (p, n) => (n.s + n.l - p.step) * E.zx < Math.min(8, n.l * E.zx * 0.4);
  function onRollHover(e) {
    if (e.buttons) return;
    const p = pointAt(e), n = p.x > KEYW && p.y > RULER ? hitNote(p) : null;
    E.canvas.style.cursor = E.tool === 'pan' ? 'grab' : p.y < RULER ? 'ew-resize' : p.x < KEYW ? 'pointer' : E.tool === 'erase' ? 'not-allowed' : n ? (nearEnd(p, n) && !isDrums() ? 'ew-resize' : 'move') : 'crosshair';
  }
  function onRollDown(e) {
    if (!track()) return;
    e.preventDefault(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const p = pointAt(e), steps = total();
    if (e.button === 1 || (E.tool === 'pan' && e.button === 0)) { const x = e.clientX, y = e.clientY, l = E.scroll.scrollLeft, t = E.scroll.scrollTop; return drag(e, (ev) => { E.scroll.scrollLeft = l - (ev.clientX - x); E.scroll.scrollTop = t - (ev.clientY - y); drawRoll(); }); }
    if (p.y < RULER) {   // mark a section
      if (p.x < KEYW) return;
      const a = Math.max(0, Math.min(steps - 1, Math.floor(p.step / M.STEPS) * M.STEPS));
      E.range = [a, Math.min(steps, a + M.STEPS)]; drawRoll();
      return drag(e, (ev) => { const b = Math.max(0, Math.min(steps, pointAt(ev).step)); E.range = b >= a ? [a, Math.min(steps, Math.max(a + M.STEPS, Math.ceil(b / M.STEPS) * M.STEPS))] : [Math.floor(b / M.STEPS) * M.STEPS, a + M.STEPS]; drawRoll(); },
        () => { if (E.handle && E.playMode === 'pattern') play(); drawTools(); });
    }
    if (p.midi === undefined) return;
    if (p.x < KEYW) return hear(p.midi);
    const n = hitNote(p);
    if (e.button === 2 || E.tool === 'erase') return eraseDrag(e);
    if (p.step < 0 || p.step >= steps) return;
    if (E.tool === 'select' || e.shiftKey) {
      if (n) { if (e.shiftKey) { if (E.sel.has(n)) E.sel.delete(n); else E.sel.add(n); drawTools(); return drawRoll(); } if (!E.sel.has(n)) { E.sel.clear(); E.sel.add(n); } return moveDrag(e, p, n); }
      return boxDrag(e, p);
    }
    if (isDrums()) {   // click toggles a hit; dragging paints more of them
      if (n) return eraseDrag(e);
      const before = snapshot(), row = p.midi; let added = false;
      const paint = (q) => { const s = Math.floor(q.step); if (s < 0 || s >= total()) return; if (notes().some(x => x.n === row && x.s === s)) return; M.addNote(notes(), { s, l: 1, n: row, v: s % M.STEPS === 0 ? 0.9 : 0.7 }); added = true; drawRoll(); };
      paint(p); hear(row);
      return drag(e, (ev) => paint(pointAt(ev)), () => { if (added) { pushUndo(before); E.mergeTag = null; changed(); refresh(); } });
    }
    if (n) { if (!E.sel.has(n)) { E.sel.clear(); E.sel.add(n); } return nearEnd(p, n) ? resizeDrag(e, n, snapshot()) : moveDrag(e, p, n); }
    // new note: drag to the right to make it longer
    const before = snapshot(), grid = Math.min(E.len, 2), s = Math.floor(p.step / grid) * grid;
    const note = M.addNote(notes(), { s, l: Math.min(E.len, steps - s), n: p.midi, v: 0.8 });
    E.sel.clear(); hear(p.midi); drawRoll();
    resizeDrag(e, note, before, true);
  }
  function resizeDrag(e, note, before, isNew) {
    const start = e.clientX, was = note.l; let moved = false;
    drag(e, (ev) => {
      if (!moved && Math.abs(ev.clientX - start) < 4) return; moved = true;
      note.l = Math.max(1, Math.min(total() - note.s, Math.ceil(pointAt(ev).step - note.s))); drawRoll();
    }, () => {
      const list = notes(); list.splice(list.indexOf(note), 1); const kept = M.addNote(list, note);
      if (!isNew) { E.sel.clear(); E.sel.add(kept); if (moved) E.len = kept.l; }
      if (isNew || kept.l !== was) { pushUndo(before); E.mergeTag = null; changed(); }
      refresh();
    });
  }
  function moveDrag(e, from, grabbed) {
    const before = snapshot(), moving = [...E.sel].map(n => ({ n, s: n.s, m: n.n })), R = rows(); let ds = 0, dr = 0;
    const g0 = R.indexOf(grabbed.n);
    hear(grabbed.n, grabbed.v);
    drag(e, (ev) => {
      const p = pointAt(ev), nds = Math.max(-Math.min(...moving.map(x => x.s)), Math.min(total() - 1 - Math.max(...moving.map(x => x.s)), Math.round(p.step - from.step)));
      let ndr = p.row - from.row; const idx = moving.map(x => R.indexOf(x.m)); ndr = Math.max(-Math.min(...idx), Math.min(R.length - 1 - Math.max(...idx), ndr));
      if (nds === ds && ndr === dr) return;
      if (ndr !== dr) hear(R[Math.max(0, Math.min(R.length - 1, g0 + ndr))]);
      ds = nds; dr = ndr; for (const x of moving) { x.n.s = x.s + ds; x.n.n = R[R.indexOf(x.m) + dr]; } drawRoll();
    }, () => {
      if (ds || dr) { settle(moving.map(x => x.n)); pushUndo(before); E.mergeTag = null; changed(); }
      refresh();
    });
  }
  // notes that were moved push aside whatever they now sit on
  function settle(moved) {
    const list = notes(), set = new Set(moved);
    for (let i = list.length - 1; i >= 0; i--) if (set.has(list[i])) list.splice(i, 1);
    E.sel.clear(); for (const n of moved.slice().sort((a, b) => a.s - b.s)) E.sel.add(M.addNote(list, n));
  }
  function eraseDrag(e) {
    const before = snapshot(); let any = false;
    const rub = (ev) => { const n = hitNote(pointAt(ev)); if (n) { const l = notes(); l.splice(l.indexOf(n), 1); E.sel.delete(n); any = true; drawRoll(); } };
    rub(e);
    drag(e, rub, () => { if (any) { pushUndo(before); E.mergeTag = null; changed(); } refresh(); });
  }
  function boxDrag(e, from) {
    E.sel.clear();
    drag(e, (ev) => {
      const p = pointAt(ev), R = rows();
      E.box = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
      const a = Math.min(from.step, p.step), b = Math.max(from.step, p.step), r0 = Math.min(from.row, p.row), r1 = Math.max(from.row, p.row);
      E.sel.clear(); for (const n of notes()) { const i = R.indexOf(n.n); if (i >= r0 && i <= r1 && n.s + n.l > a && n.s < b) E.sel.add(n); }
      drawRoll();
    }, () => { E.box = null; refresh(); });
  }
  function onVelDown(e) {
    if (!track()) return; const before = snapshot(); let any = false;
    const set = (ev) => {
      const r = E.vel.getBoundingClientRect(), step = (ev.clientX - r.left - KEYW + E.scroll.scrollLeft) / E.zx, v = Math.max(0.05, Math.min(1, (r.bottom - ev.clientY) / (VELH - 8)));
      let hit = notes().filter(n => Math.floor(step) === n.s); if (E.sel.size && hit.some(n => E.sel.has(n))) hit = [...E.sel];
      for (const n of hit) { n.v = Math.round(v * 100) / 100; any = true; }
      drawRoll();
    };
    set(e); drag(e, set, () => { if (any) { pushUndo(before); E.mergeTag = null; changed(); } refresh(); });
  }

  // ---------------------------------------------------------------- selection actions
  function copy() { if (!E.sel.size) return; const min = Math.min(...[...E.sel].map(n => n.s)); E.clipboard = [...E.sel].map(n => Object.assign({}, n, { s: n.s - min })); status(E.clipboard.length + ' note(s) copied'); drawTools(); }
  function paste(at) {
    if (!E.clipboard.length || !track()) return;
    const base = typeof at === 'number' ? at : E.range ? E.range[0] : 0, R = rows();
    edit(() => { E.sel.clear(); for (const n of E.clipboard) if (base + n.s < total() && R.includes(n.n)) E.sel.add(M.addNote(notes(), Object.assign({}, n, { s: base + n.s }))); });
  }
  function duplicate() {
    if (!E.sel.size) return; const a = Math.min(...[...E.sel].map(n => n.s)), b = Math.max(...[...E.sel].map(n => n.s + n.l));
    const grid = M.STEPS, at = a + Math.ceil((b - a) / grid) * grid; copy();
    if (at >= total()) return status('No room after the selection - add bars to the pattern');
    paste(at);
  }
  function removeSelected() { if (!E.sel.size) return; edit(() => { const l = notes(); for (let i = l.length - 1; i >= 0; i--) if (E.sel.has(l[i])) l.splice(i, 1); E.sel.clear(); }); }
  function nudge(ds, dm) {
    if (!E.sel.size) return false; const R = rows(), list = [...E.sel];
    if (list.some(n => n.s + ds < 0 || n.s + ds >= total() || (dm && R[R.indexOf(n.n) - dm] === undefined))) return true;
    edit(() => { for (const n of list) { n.s += ds; if (dm) n.n = R[R.indexOf(n.n) - dm]; } settle(list); }, 'nudge');
    if (dm) hear([...E.sel][0].n);
    return true;
  }
  function onKey(e) {
    if (!E) return;
    e.stopImmediatePropagation();
    const a = document.activeElement, typing = a && E.root.contains(a) && ((a.tagName === 'INPUT' && !['range', 'checkbox'].includes(a.type)) || a.tagName === 'SELECT');
    if (typing) { if (e.code === 'Escape' || (e.code === 'Enter' && a.tagName === 'INPUT')) a.blur(); return; }
    const c = e.ctrlKey || e.metaKey, k = e.code, done = () => e.preventDefault();
    if (c && k === 'KeyZ') { done(); return history(e.shiftKey ? E.redo : E.undo, e.shiftKey ? E.undo : E.redo); }
    if (c && k === 'KeyY') { done(); return history(E.redo, E.undo); }
    if (c && k === 'KeyS') { done(); E.dirty = true; return flush(true); }
    if (c && k === 'KeyC') { done(); return copy(); }
    if (c && k === 'KeyV') { done(); return paste(); }
    if (c && k === 'KeyD') { done(); return duplicate(); }
    if (c && k === 'KeyA') { done(); E.sel = new Set(notes()); drawTools(); return drawRoll(); }
    if (c) return;
    if (k === 'Space') { done(); return toggle(); }
    if (k === 'Delete' || k === 'Backspace') { done(); return removeSelected(); }
    if (k === 'Escape') { done(); if (E.instOpen) { E.instOpen = false; return drawInstrument(); } if (E.sel.size || E.range) { E.sel.clear(); E.range = null; return refresh(); } return close(); }
    if (k === 'ArrowLeft' || k === 'ArrowRight') { if (nudge(k === 'ArrowLeft' ? -1 : 1, 0)) done(); return; }
    if (k === 'ArrowUp' || k === 'ArrowDown') { const d = (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey && !isDrums() ? 12 : 1); if (nudge(0, d)) done(); return; }
    if (k === 'Equal' || k === 'NumpadAdd') return zoom(1.3);
    if (k === 'Minus' || k === 'NumpadSubtract') return zoom(1 / 1.3);
    const tools = { Digit1: 'draw', Digit2: 'select', Digit3: 'erase', Digit4: 'pan' }; if (tools[k]) { E.tool = tools[k]; drawTools(); }
  }

  // ---------------------------------------------------------------- song order (which pattern plays when)
  function songView() { return Math.max(M.songBars(E.song) + 8, 16); }
  function drawSong() {
    const bar = E.arrBar; bar.textContent = '';
    bar.append(el('b', '', 'Song order'), el('span', 'me-help', 'click a space = add · drag = move · drag the dark edge = repeat · right-click = remove'), sep(),
      btn('－', () => { E.barW = Math.max(12, E.barW / 1.35); drawSong(); }, 'Zoom out'), btn('＋', () => { E.barW = Math.min(160, E.barW * 1.35); drawSong(); }, 'Zoom in'),
      btn('Fit', () => { E.barW = Math.max(12, Math.min(160, (E.arr.clientWidth - 170) / M.songBars(E.song))); drawSong(); E.arr.scrollLeft = 0; }, 'Show the whole song'));
    if (E.barRange) bar.append(btn('🔍 Zoom to bars ' + (E.barRange[0] + 1) + '-' + E.barRange[1], () => { E.barW = Math.max(12, Math.min(160, (E.arr.clientWidth - 170) / (E.barRange[1] - E.barRange[0]))); drawSong(); E.arr.scrollLeft = E.barRange[0] * E.barW; }), btn('✕ section', () => { E.barRange = null; if (E.handle) play(); drawSong(); }));
    const arr = E.arr, keepX = arr.scrollLeft, keepY = arr.scrollTop; arr.textContent = '';
    const n = songView(), W = E.barW, bs = M.barSteps(E.song);
    const ruler = el('div', 'me-line me-ruler'), rl = el('div', 'me-lane'); rl.style.width = n * W + 'px';
    for (let i = 0; i < n; i++) { if (W < 24 && i % 4) continue; const t = el('div', 'me-tick', String(i + 1)); t.style.left = i * W + 'px'; rl.appendChild(t); }
    const barAt = (ev, lane) => Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - lane.getBoundingClientRect().left) / W)));
    rl.addEventListener('pointerdown', (e) => {
      const a = barAt(e, rl), mark = el('div', 'me-range'); rl.appendChild(mark);
      const show = (b) => { E.barRange = [Math.min(a, b), Math.max(a, b) + 1]; mark.style.left = E.barRange[0] * W + 'px'; mark.style.width = (E.barRange[1] - E.barRange[0]) * W + 'px'; };
      show(a); drag(e, (ev) => show(barAt(ev, E.arr.querySelector('.me-ruler .me-lane'))), () => { if (E.handle && E.playMode === 'song') play(); drawSong(); });
    });
    if (E.barRange) { const mark = el('div', 'me-range'); mark.style.left = E.barRange[0] * W + 'px'; mark.style.width = (E.barRange[1] - E.barRange[0]) * W + 'px'; rl.appendChild(mark); }
    ruler.append(el('div', 'me-lname', 'bar'), rl); arr.appendChild(ruler);
    for (const p of E.song.patterns) {
      const line = el('div', 'me-line' + (p.id === E.patternId ? ' sel' : '')), name = el('div', 'me-lname', p.name + ' (' + p.bars + ')'), lane = el('div', 'me-lane');
      name.onclick = () => selectPattern(p.id); lane.style.width = n * W + 'px'; lane.dataset.row = p.id;
      lane.style.background = 'repeating-linear-gradient(90deg,#33415577 0 1px,transparent 1px ' + W + 'px)';
      lane.addEventListener('pointerdown', (e) => {
        if (e.target !== lane || e.button !== 0) return;
        const at = barAt(e, lane);
        edit(() => E.song.clips.push({ id: M.uid('cl'), pattern: p.id, bar: at, times: 1 }));
      });
      for (const c of E.song.clips) if (c.pattern === p.id) {
        const box = el('div', 'me-clip', c.times > 1 ? p.name + ' ×' + c.times : p.name), edge = el('i');
        box.dataset.clip = c.id; box.style.left = c.bar * W + 'px'; box.style.width = Math.max(8, p.bars * c.times * W - 1) + 'px'; box.style.background = patColor(p.id);
        for (let r = 1; r < c.times; r++) { const m = el('div'); m.style.cssText = 'position:absolute;top:0;bottom:0;border-left:2px dashed #04121f88;left:' + r * p.bars * W + 'px'; box.appendChild(m); }
        box.appendChild(edge);
        box.addEventListener('pointerdown', (e) => clipDrag(e, c, box, edge, p));
        lane.appendChild(box);
      }
      line.append(name, lane); arr.appendChild(line);
    }
    const head = el('div', 'me-head'); head.style.display = 'none'; arr.appendChild(head); E.head = head;
    head.style.height = (24 * (E.song.patterns.length + 1)) + 'px'; head.style.bottom = 'auto';
    arr.scrollLeft = keepX; arr.scrollTop = keepY; movePlayhead(); void bs;
  }
  function clipDrag(e, c, box, edge, p) {
    e.stopPropagation();
    const id = c.id, find = () => E.song.clips.find(x => x.id === id), remove = () => edit(() => { E.song.clips = E.song.clips.filter(x => x.id !== id); });
    if (e.button === 2 || E.tool === 'erase') { e.preventDefault(); return remove(); }
    const before = snapshot(), x0 = e.clientX, was = { bar: c.bar, times: c.times }, resize = e.target === edge, W = E.barW; let moved = false;
    drag(e, (ev) => {
      const d = (ev.clientX - x0) / W; if (Math.abs(ev.clientX - x0) > 3) moved = true;
      const clip = find();
      if (resize) clip.times = Math.max(1, Math.min(256, was.times + Math.round(d / p.bars))); else clip.bar = Math.max(0, was.bar + Math.round(d));
      box.style.left = clip.bar * W + 'px'; box.style.width = Math.max(8, p.bars * clip.times * W - 1) + 'px'; box.firstChild.textContent = clip.times > 1 ? p.name + ' ×' + clip.times : p.name;
    }, () => {
      const clip = find();
      if (clip.bar !== was.bar || clip.times !== was.times) { pushUndo(before); E.mergeTag = null; changed(); refresh(); }
      else if (!moved) selectPattern(p.id);
    });
  }
  function movePlayhead() {
    if (!E || !E.head) return;
    const s = headStep();
    if (s == null || E.playMode !== 'song') { E.head.style.display = 'none'; return; }
    E.head.style.display = ''; E.head.style.left = (E.arr.querySelector('.me-lane').offsetLeft + (s / M.barSteps(E.song)) * E.barW) + 'px';
  }

  // ---------------------------------------------------------------- instrument designer
  const SLIDERS = [
    ['Shape of each note', [['attack', 'Attack (s)', 0.001, 2, 0.001], ['decay', 'Decay (s)', 0.01, 4, 0.01], ['sustain', 'Sustain level', 0, 1, 0.01], ['release', 'Release (s)', 0.01, 4, 0.01]]],
    ['Second oscillator', [['semi', 'Pitch (semitones)', -24, 36, 1], ['detune', 'Detune (cents)', -50, 50, 1], ['mix', 'Amount', 0, 1, 0.02]]],
    ['Tone', [['cutoff', 'Brightness (Hz)', 100, 14000, 50], ['q', 'Resonance', 0.1, 15, 0.1], ['filterEnv', 'Bright attack', -3, 4, 0.1], ['filterDecay', '…fades in (s)', 0.01, 3, 0.01], ['noise', 'Breath / noise', 0, 0.6, 0.01]]],
    ['Movement', [['vibRate', 'Vibrato speed', 0, 12, 0.1], ['vibDepth', 'Vibrato depth', 0, 80, 1], ['bend', 'Start off pitch', -12, 12, 0.5], ['bendTime', '…settles in (s)', 0.005, 0.5, 0.005]]],
    ['Level', [['octave', 'Octave', -2, 2, 1], ['gain', 'Loudness', 0, 1.5, 0.05]]]
  ];
  // apply a change to the custom instrument: the library copy and this song's copy
  function setInst(id, fn, live) {
    const cur = inst(track()); if (cur.id !== id) return;
    const next = M.clone(cur); fn(next); const n = M.normalizeInstrument(next);
    const before = snapshot();
    const i = E.song.instruments.findIndex(x => x.id === id); if (i < 0) E.song.instruments.push(n); else E.song.instruments[i] = n;
    Store.putInstrument(n);
    if (E.mergeTag !== 'inst' + id || performance.now() - E.mergeAt > 900) pushUndo(before);
    E.mergeTag = 'inst' + id; E.mergeAt = performance.now();
    changed();
    if (!live) drawInstrument();
  }
  function makeInstrument(from, kind) {
    const src = kind === 'sample' ? { kind: 'sample', name: 'My sample' } : Object.assign(M.clone(from), { name: M.uniqueName('My ' + from.name.replace(/^My /, ''), Store.instruments().map(i => i.name)) });
    delete src.builtin; src.id = M.uid('in');
    const n = M.normalizeInstrument(src); Store.putInstrument(n);
    edit(() => { E.song.instruments.push(M.clone(n)); const t = track(); t.inst = n.id; });
    E.instOpen = true; drawInstrument();
    status('Made "' + n.name + '" - change it with the sliders');
  }
  function drawInstrument() {
    const box = E.instPanel, keep = box.scrollTop; box.textContent = ''; const t = track();
    box.style.display = E.instOpen && t ? '' : 'none'; if (!E.instOpen || !t) return;
    const ins = inst(t), own = !M.builtin(ins.id);
    const row = (label, control, out) => { const r = el('div', 'me-row'); r.append(el('label', '', label), control); if (out) r.append(out); box.appendChild(r); return r; };
    const head = (x) => box.appendChild(el('div', 'me-h', x)), help = (x) => box.appendChild(el('div', 'me-help', x));
    const slider = (label, value, min, max, step, set) => { const out = el('output', '', String(value)); const i = input('range', value, (v, live) => { out.textContent = v; set(v, live); if (!live) hear(ins.kind === 'drums' ? 38 : 60); }, { min, max, step }); i.value = value; row(label, i, out); };
    const top = el('div', 'me-row'); top.append(el('b', '', '🎛 ' + ins.name), el('span', '', ''), btn('✕', () => { E.instOpen = false; drawInstrument(); })); top.children[1].style.flex = '1'; box.appendChild(top);
    const make = el('div', 'me-row'); make.style.flexWrap = 'wrap';
    make.append(btn(own ? '⧉ Copy as a new one' : '＋ Make my own from this', () => makeInstrument(ins), '', own ? '' : 'go'), btn('＋ From a sound file', () => makeInstrument(ins, 'sample'), 'Use a short recording as the instrument'));
    box.appendChild(make);
    const keys = el('div', 'me-row'); keys.style.flexWrap = 'wrap';
    for (const m of ins.kind === 'drums' ? [36, 38, 42, 46, 39, 49] : [48, 52, 55, 60, 64, 67, 72]) { const b = btn(ins.kind === 'drums' ? M.DRUM_NAMES[m] : M.noteName(m), () => hear(m), 'Hear it'); keys.appendChild(b); }
    box.appendChild(keys);
    if (!own) { help('This is a built-in instrument. Make your own copy to change its sound.'); box.scrollTop = keep; return; }
    const name = input('text', ins.name, (v) => { setInst(ins.id, (x) => { x.name = v.trim() || x.name; }); drawTracks(); }); row('Name', name);
    row('Description', input('text', ins.desc, (v) => setInst(ins.id, (x) => { x.desc = v; })));
    if (ins.kind === 'synth') {
      head('Waveform');
      const waves = M.WAVES.map(w => [w, w === 'harmonics' ? 'draw my own (harmonics)' : w]);
      row('Main', choose(waves, ins.wave, (v) => { setInst(ins.id, (x) => { x.wave = v; }); hear(60); }));
      row('Second', choose([['off', 'off']].concat(waves), ins.wave2, (v) => { setInst(ins.id, (x) => { x.wave2 = v; }); hear(60); }));
      if (ins.wave === 'harmonics' || ins.wave2 === 'harmonics') for (let i = 0; i < 8; i++) slider('Harmonic ' + (i + 1), ins.harmonics[i], 0, 1, 0.01, (v, live) => setInst(ins.id, (x) => { x.harmonics[i] = v; }, live));
      for (const [title, list] of SLIDERS) { head(title); for (const [k, label, min, max, step] of list) slider(label, ins[k], min, max, step, (v, live) => setInst(ins.id, (x) => { x[k] = v; }, live)); }
    } else if (ins.kind === 'drums') {
      slider('Kit loudness', ins.gain, 0, 1.5, 0.05, (v, live) => setInst(ins.id, (x) => { x.gain = v; }, live));
      E.piece = E.piece || 36;
      row('Drum', choose(M.DRUMS.map(d => [d[0], d[1]]), E.piece, (v) => { E.piece = +v; hear(E.piece); drawInstrument(); }));
      const pc = ins.pieces[E.piece] || { tune: 1, decay: 1, level: 1 };
      for (const [k, label, min, max] of [['tune', 'Tune', 0.25, 3], ['decay', 'Length', 0.2, 4], ['level', 'Loudness', 0, 2]]) slider(label, pc[k], min, max, 0.05, (v, live) => setInst(ins.id, (x) => { x.pieces[E.piece] = Object.assign({ tune: 1, decay: 1, level: 1 }, x.pieces[E.piece], { [k]: v }); }, live));
    } else {
      head('Sound file');
      help(ins.file ? ins.file : 'No file yet. Short recordings (under 2 MB) work best; it is stored inside the .json.');
      const r = el('div', 'me-row'); r.append(btn('⬆ Choose sound file', () => {
        const f = el('input'); f.type = 'file'; f.accept = 'audio/*';
        f.onchange = () => { const file = f.files[0]; if (!file || !E) return; if (file.size > 2e6) return status('That file is over 2 MB - use a shorter one'); const rd = new FileReader(); rd.onload = () => { if (!E) return; setInst(ins.id, (x) => { x.data = rd.result; x.file = file.name; }); window.MusicSynth.loadSample(Engine.context(), inst(track())).then((b) => { status(b ? 'Sound loaded' : '⚠ This browser cannot read that file'); if (b) hear(60); }); }; rd.readAsDataURL(file); };
        f.click();
      }, '', 'go')); box.appendChild(r);
      row('Recorded note', choose(Array.from({ length: 61 }, (_, i) => [36 + i, M.noteName(36 + i)]), ins.root, (v) => { setInst(ins.id, (x) => { x.root = +v; }); hear(60); }));
      slider('Attack (s)', ins.attack, 0.001, 2, 0.001, (v, live) => setInst(ins.id, (x) => { x.attack = v; }, live));
      slider('Release (s)', ins.release, 0.01, 4, 0.01, (v, live) => setInst(ins.id, (x) => { x.release = v; }, live));
      slider('Loudness', ins.gain, 0, 1.5, 0.05, (v, live) => setInst(ins.id, (x) => { x.gain = v; }, live));
      const lp = input('checkbox', ins.loop, (v) => setInst(ins.id, (x) => { x.loop = v; })); row('Loop while held', lp);
    }
    const end = el('div', 'me-row'); end.style.flexWrap = 'wrap';
    end.append(btn('⬇ Instrument .json', () => Store.download([], ins.name, [ins])), btn('🗑 Remove from my instruments', () => { Store.removeInstrument(ins.id); Store.save(); status('Removed from the list. Music already using it keeps its own copy.'); refresh(); }, '', 'warn'));
    box.appendChild(end);
    box.scrollTop = keep;
  }

  window.MusicEditor = { open, close, isOpen: () => !!E, loadText: (t) => (E ? loadText(t) : null), get state() { return E; } };
})();
