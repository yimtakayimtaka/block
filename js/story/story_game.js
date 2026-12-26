/* Story progression in the game (update 43): statuses, spell and item code, blue target tiles, walking by pathfinding, scenes,
 * saved world changes, tool and spell levels. The rules are in patterns.js, path.js and effects.js. */
(function () {
  'use strict';
  const E = window.Effects, P = window.Patterns, F = window.PathFind, Q = window.QLang;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  let G = null, scenes = [], run = null, camera = null, syncT = 0;
  const overlays = new Map(), walkers = new Map(), debris = [], removed = new Map(), inputs = [];
  E.setDefs((window.STATUS_DATA_FALLBACK || {}).statuses);
  scenes = clone((window.SCENE_DATA_FALLBACK || {}).scenes || []);

  // ------------------------------------------------------------------ data files
  const FILES = { statuses: { key: 'bf_statuses_v1', get: () => E.all(), set: (l) => E.setDefs(l) }, scenes: { key: 'bf_scenes_v1', get: () => scenes, set: (l) => { scenes = l; } } };
  async function load() {
    for (const [name, f] of Object.entries(FILES)) {
      let d = null; try { d = JSON.parse(localStorage.getItem(f.key) || 'null'); } catch (e) { /* ignore */ }
      if (!d) { try { const r = await fetch('data/' + name + '.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ } }
      if (d && d[name]) f.set(d[name]);
    }
  }
  const body = (name) => JSON.stringify({ version: 1, [name]: FILES[name].get() }, null, 1);
  async function save(name) {
    try { const r = await fetch('data/' + name + '.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: body(name) }); if (r.ok) { try { localStorage.removeItem(FILES[name].key); } catch (e) { /* ignore */ } return 'file'; } } catch (e) { /* no dev server */ }
    try { localStorage.setItem(FILES[name].key, body(name)); } catch (e) { /* full */ }
    return 'local';
  }
  function exportFile(name) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body(name)], { type: 'application/json' })); a.download = name + '.json'; document.body.appendChild(a); a.click(); a.remove(); }

  // ------------------------------------------------------------------ saved progress
  const progress = () => { const d = window.SaveGame && SaveGame.get(); if (!d) return (progress.tmp = progress.tmp || {}); return d.progress; };
  const bag = (k, empty) => { const p = progress(); return p[k] || (p[k] = empty || {}); };
  const persist = () => { try { window.SaveGame && SaveGame.save(); } catch (e) { /* ignore */ } };
  const toolLevel = (id) => bag('toolLevels')[id] || 1;
  function upgrade(id, level) { const L = bag('toolLevels'); L[id] = Math.max(1, Math.round(level || toolLevel(id) + 1)); persist(); return L[id]; }
  // a spell with "levels" of patterns grows its target area as it is upgraded
  const leveled = (spell) => (spell && Array.isArray(spell.levels) && spell.levels.length ? Object.assign({}, spell, { area: P.forLevel(spell.levels, toolLevel(spell.id)) }) : spell);

  // ------------------------------------------------------------------ input for dialogs and battle menus (keyboard + joypad)
  const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', Space: 'ok', KeyX: 'ok', Escape: 'back', Backspace: 'back', KeyZ: 'back' };
  const emit = (a) => { const h = inputs[inputs.length - 1]; if (h) h(a); };
  window.addEventListener('keydown', (e) => { if (!inputs.length) return; const a = KEYS[e.code]; if (!a) return; e.preventDefault(); e.stopPropagation(); if (!e.repeat || a !== 'ok') emit(a); }, true);
  let padPrev = {};
  function pollPads() {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [], st = {};
    for (const g of pads) { const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed), x = g.axes[0] || 0, y = g.axes[1] || 0;
      st.up = st.up || b(12) || y < -0.6; st.down = st.down || b(13) || y > 0.6; st.left = st.left || b(14) || x < -0.6; st.right = st.right || b(15) || x > 0.6; st.ok = st.ok || b(0) || b(2); st.back = st.back || b(1); }
    if (inputs.length) for (const k of Object.keys(st)) if (st[k] && !padPrev[k]) emit(k);
    padPrev = st;
  }
  const input = {
    push(h) { inputs.push(h); padPrev = { ok: true, back: true }; return () => { const i = inputs.indexOf(h); if (i >= 0) inputs.splice(i, 1); }; },
    emit
  };
  const freeze = (on) => { for (const p of G.players()) { p.uiOpen = on; if (!on) p.uiSuppressUntil = performance.now() + 350; if (on && p.vel) p.vel.set(0, 0, 0); } };

  // ------------------------------------------------------------------ blue shadow tiles
  const floorOf = (x, z, near) => { for (let y = Math.round(near || 1) + 3; y >= Math.round(near || 1) - 6; y--) { const b = G.getBlock(x, y - 1, z), a = G.getBlock(x, y, z); if (b && solid(b) && !(a && solid(a))) return y; } return Math.round(near || 1); };
  function showTiles(id, cells, color, near) {
    const sig = cells.map(c => c.x + ',' + c.z).join(';') + color;
    const old = overlays.get(id); if (old && old.sig === sig && old.group.parent === G.scene()) return;
    hideTiles(id); if (!cells.length) return;
    const group = new THREE.Group();
    for (const c of cells) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.9), new THREE.MeshBasicMaterial({ color: color || 0x3b82f6, transparent: true, opacity: 0.45, depthWrite: false }));
      const y = c.y !== undefined ? c.y : floorOf(c.x, c.z, near); m.position.set(c.x, y - 0.47, c.z); group.add(m);
    }
    G.scene().add(group); overlays.set(id, { group, sig });
  }
  function hideTiles(id) { const o = overlays.get(id); if (!o) return; o.group.parent && o.group.parent.remove(o.group); o.group.traverse(m => { if (m.geometry) m.geometry.dispose(); if (m.material) m.material.dispose(); }); overlays.delete(id); }

  // ------------------------------------------------------------------ the grid for pathfinding
  const defOf = (b) => (b && window.GameConfig && GameConfig.BLOCK_DEFS[b.type]) || {};
  const doorOpen = (b) => !!(b.meta && b.meta.isOpen);
  const solid = (b) => { const d = defOf(b); if (d.door || /door|gate/.test(b.type)) return !doorOpen(b); return !!d.solid; };
  const gridBlock = (x, y, z) => { if (Math.abs(x) > 44 || Math.abs(z) > 44) return { solid: true }; const b = G.getBlock(x, y, z); if (!b) return null; const d = defOf(b); return { solid: solid(b), liquid: !!d.liquid || b.type === 'water', climbable: !!d.climbable }; };
  const capsOf = (e) => {
    if (e.enemy) { const d = e.enemy.def; return { jump: d.jump === undefined ? 1 : d.jump, swim: !!d.swim, climb: !!d.climb, fly: !!d.fly }; }
    const ab = window.Extras15 && Extras15.ab && e.inventory ? Extras15.ab(e) : {};
    return e.inventory ? { jump: ab.jump > 1.2 ? 2 : 1, swim: true, climb: true } : { jump: 1, swim: e.kind === 'frog' || e.kind === 'fish', climb: e.kind === 'monkey' };
  };
  const spot = (e) => ({ x: Math.round(e.pos.x), y: Math.round(e.pos.y), z: Math.round(e.pos.z) });
  const pathTo = (e, to, caps) => F.find(gridBlock, spot(e), to, { caps: caps || capsOf(e) });
  // send a character along a path to a tile. Returns false when there is no way.
  function walk(e, to, opts) {
    const o = opts || {}, path = o.path || pathTo(e, to, o.caps); if (!path) return false;
    walkers.set(e, { path, d: 0, speed: o.speed || 4, done: o.done }); e.walking = true; return true;
  }
  function stopWalk(e) { const w = walkers.get(e); walkers.delete(e); e.walking = false; return w; }
  function tickWalkers(dt) {
    for (const [e, w] of walkers) {
      w.d += dt * w.speed * (w.path[Math.floor(w.d) + 1] && w.path[Math.floor(w.d) + 1].how === 'climb' ? 0.4 : 1);
      const s = F.along(w.path, w.d); e.pos.set(s.x, s.y, s.z); if (e.vel) e.vel.set(0, 0, 0); e.peakAirY = s.y;
      if (s.dx || s.dz) { const yaw = Math.atan2(s.dx, s.dz); if (e.inventory) e.yaw = yaw; else if (e.mesh) e.mesh.rotation.y = yaw; }
      if (e.mesh && !e.inventory) e.mesh.position.copy(e.pos);
      if (e.actor) e.actor.update(dt, s.done ? 0 : w.speed);
      if (s.done) { stopWalk(e); if (w.done) w.done(); }
    }
  }

  // ------------------------------------------------------------------ statuses on players, enemies and animals
  const stOf = (e) => (e.enemy ? e.enemy.statuses || (e.enemy.statuses = []) : e.statuses || (e.statuses = []));
  const maxHpOf = (e) => e.maxHp || (100 + (window.Extras15 && Extras15.ab && e.inventory ? Extras15.ab(e).maxHp || 0 : 0));
  const mpMax = (e) => (e.enemy ? e.enemy.def.stats.mp : window.SpellEngine ? SpellEngine.cfg().mp.max : 100);
  function text(e, s, color) { if (G.hitText && e && e.pos) G.hitText({ x: e.pos.x, y: e.pos.y + 1.6 + Math.random() * 0.3, z: e.pos.z }, s, color); }
  // one face on anything that can take damage, so effect code does not care what it is
  function unitOf(e) {
    return {
      entity: e, name: e.enemy ? e.enemy.def.name : e.name || e.kind || 'Hero', get statuses() { return stOf(e); },
      get hp() { return e.hp; }, get maxHp() { return maxHpOf(e); }, get maxMp() { return mpMax(e); },
      get mp() { return e.enemy ? e.enemy.mp : (e.mp === undefined ? mpMax(e) : e.mp); }, set mp(v) { if (e.enemy) e.enemy.mp = v; else e.mp = v; },
      damage(n, element) {
        n = Math.max(0, Math.round(n)); const before = e.hp;
        if (e.enemy) { const el = element || 'status', f = window.EnemyLogic.elementFactor(e.enemy.def, el); e.enemy.pure = true; e.hp -= n * f; e.enemy.pure = false; }
        else if (e.inventory) { e.hp = Math.max(0, e.hp - n); e.hitFlash = 0.25; window.UIEngine?.updateHudStats?.(); }
        else if (G.hurtAnimal) G.hurtAnimal(e, n);
        return Math.round(before - e.hp);
      },
      heal(n) { e.hp = Math.min(maxHpOf(e), e.hp + Math.round(n)); window.UIEngine?.updateHudStats?.(); },
      note(s, color) { text(e, s, color); }
    };
  }
  const addStatus = (e, id, turns) => E.add(unitOf(e), id, { turns });
  const remStatus = (e, list) => E.remove(unitOf(e), list);
  const runOn = (e, code, opts) => E.run(code, unitOf(e), Object.assign({ ctx: { p: e.inventory ? e : G.players()[0] } }, opts));
  const statOf = (e, key, base) => E.stat(e.enemy ? e.enemy.statuses : e.statuses, key, base);
  const mult = (e, key) => (e ? statOf(e, key, 1) : 1);
  const skips = (e) => E.skips(e.enemy ? e.enemy.statuses : e.statuses);
  // how a player moves: asleep = not at all, confused = backwards
  const speedMul = (p) => (skips(p) ? 0 : mult(p, 'spd') * (E.confused(p.statuses) ? -1 : 1));
  const incoming = (p, amount) => Math.max(amount > 0 ? 1 : 0, Math.round(amount * 10 / Math.max(1, statOf(p, 'def', 10))));
  function visual(d, e) { const s = d.visual && window.SpellEngine && SpellEngine.get(d.visual); if (s) SpellEngine.cast(s, { scene: G.scene(), centre: e.pos.clone(), targets: [] }); }
  function tickStatuses(dt) {
    for (const e of G.players().concat(G.animals())) {
      if (!e || !e.pos || e.inBattle || (e.enemy && (e.enemy.inBattle || e.enemy.dead))) continue;
      const list = e.enemy ? e.enemy.statuses : e.statuses; if (!list || !list.length) continue;
      if (!(e.hp > 0)) { list.length = 0; continue; }
      E.tick(unitOf(e), dt, (d) => visual(d, e));
    }
  }
  // what a spell does beyond its damage, once its animation has reached the target
  function spellHit(spell, target, caster) {
    if (!target || !target.pos || !spell) return;
    if (spell.remstatus) remStatus(target, spell.remstatus);
    for (const id of E.ids(spell.statuses)) addStatus(target, id, spell.turns || undefined);
    if (spell.code) runOn(target, spell.code, { element: spell.element, ctx: { p: caster } });
  }
  const spellDoes = (spell) => !!(spell && (spell.remstatus || spell.statuses || spell.code));
  function itemUsed(p, fx) { if (fx.remstatus) remStatus(p, fx.remstatus); for (const id of E.ids(fx.statuses)) addStatus(p, id); if (fx.code) runOn(p, fx.code); }

  // ------------------------------------------------------------------ changes to the world that are remembered in the save
  const changes = (level) => { const w = bag('world'); return w[level || G.levelName()] || (w[level || G.levelName()] = []); };
  const at = (c) => c.x + ',' + c.y + ',' + c.z;
  function record(op, x, y, z) { const l = changes(); const c = { op, x: Math.round(x), y: Math.round(y), z: Math.round(z) }; if (!l.some(o => o.op === op && at(o) === at(c))) l.push(c); persist(); return c; }
  function forget(x, y, z) { const l = changes(); for (let i = l.length - 1; i >= 0; i--) if (at(l[i]) === x + ',' + y + ',' + z) l.splice(i, 1); persist(); }
  function openDoor(b) { b.meta = b.meta || {}; b.meta.locked = false; b.meta.isOpen = true; G.doorVisual(b, true); }
  // play: what the story has changed is applied to the map. Edit: the map is shown as built.
  function syncWorld() {
    const level = G.levelName(), play = !G.isEdit(), list = play ? changes(level) : [];
    const want = new Set(list.filter(c => c.op === 'remove').map(at));
    for (const [k, r] of removed) {
      if (r.level !== level) { removed.delete(k); continue; }
      const xyz = k.slice(level.length + 1);
      if (!want.has(xyz)) { if (!G.getBlock(r.x, r.y, r.z)) G.setBlock(r.x, r.y, r.z, r.type, r.meta); removed.delete(k); }
    }
    for (const c of list) {
      const b = G.getBlock(c.x, c.y, c.z); if (!b) continue;
      if (c.op === 'remove') { removed.set(level + ':' + at(c), { level, x: c.x, y: c.y, z: c.z, type: b.type, meta: b.meta ? clone(b.meta) : null }); G.removeBlock(c.x, c.y, c.z); }
      else if (c.op === 'open' && !doorOpen(b)) openDoor(b);
    }
  }
  const groupOf = (b) => (b.meta && b.meta.props && b.meta.props.group) || (b.type === 'story_rock' ? 'rocks' : '');
  const groupBlocks = (g) => Array.from(G.blocks().values()).filter(b => b && groupOf(b).toLowerCase() === String(g).toLowerCase());
  function burst(x, y, z, color) {
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), new THREE.MeshLambertMaterial({ color }));
      m.position.set(x + Math.random() - 0.5, y + Math.random() - 0.5, z + Math.random() - 0.5); G.scene().add(m);
      debris.push({ m, t: 0, v: [(Math.random() - 0.5) * 6, 2 + Math.random() * 5, (Math.random() - 0.5) * 6] });
    }
  }
  function destroy(blocks, fx) {
    for (const b of blocks.slice()) { const x = b.x, y = b.y, z = b.z; record('remove', x, y, z); if (fx) burst(x, y, z, defOf(b).color || 0x78716c); }
    if (fx && blocks.length) window.SoundEngine?.playNoise?.({ duration: 0.6, filterFreq: 500, gain: 0.2 });
    syncWorld(); return blocks.length;
  }
  function tickDebris(dt) {
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i]; d.t += dt; d.v[1] -= 14 * dt; d.m.position.x += d.v[0] * dt; d.m.position.y += d.v[1] * dt; d.m.position.z += d.v[2] * dt; d.m.rotation.x += 7 * dt; d.m.scale.setScalar(Math.max(0.05, 1 - d.t / 1.2));
      if (d.t > 1.2) { G.scene().remove(d.m); d.m.geometry.dispose(); d.m.material.dispose(); debris.splice(i, 1); }
    }
  }

  // ------------------------------------------------------------------ scenes
  const scene_ = (id) => scenes.find(s => s.id === String(id).toLowerCase()) || null;
  const done = (id) => !!bag('scenesDone')[id];
  const words = (s) => (String(s).match(/"[^"]*"|\S+/g) || []).map(w => w.replace(/^"|"$/g, ''));
  function play(id, p, force) {
    if (window.CutScenes && CutScenes.has(id)) return CutScenes.play(String(id).toLowerCase(), { player: p, force });
    const s = scene_(id); if (!s || !G) return false;
    if (s.once !== false && done(s.id) && !force) return false;
    if (run) { if (run.id !== s.id && !run.queue.includes(s.id)) run.queue.push(s.id); return true; }
    const lines = [], labels = {};
    for (const raw of String(s.script).split('\n')) { const t = raw.trim(); if (!t || t.startsWith('//')) continue; const m = /^:(\S+)$/.exec(t); if (m) labels[m[1].toLowerCase()] = lines.length; else lines.push(t); }
    run = { id: s.id, lines, labels, i: 0, wait: 0.05, waiting: null, p: p || G.players()[0], queue: [], steps: 0 };
    freeze(true); return true;
  }
  function dialog(name, say, onDone) {
    const el = document.createElement('div'); el.id = 'story-dialog';
    el.style.cssText = 'position:fixed;left:50%;bottom:7%;transform:translateX(-50%);z-index:9998;width:min(640px,92vw);background:rgba(15,23,42,.95);border:2px solid #64748b;border-radius:14px;padding:14px 18px;color:#f1f5f9;font:15px system-ui;cursor:pointer';
    el.innerHTML = '<div style="color:#fbbf24;font-weight:700"></div><div style="margin:6px 0"></div><div style="font-size:11px;opacity:.6;text-align:right">Enter / ✕ to go on</div>';
    el.children[0].textContent = name; el.children[1].textContent = say; document.body.appendChild(el);
    let off = null; const close = () => { if (!el.isConnected) return; off(); el.remove(); onDone(); };
    off = input.push((a) => { if (a === 'ok' || a === 'back') close(); }); el.onclick = close;
  }
  // one scene line. Returns true when the scene has to wait before the next one
  function sceneLine(line) {
    const m = /^if\s+(.*?)\s+then\s+(.*?)(?:\s+else\s+(.*))?$/i.exec(line);
    if (m) { const r = Q.run(m[1], { p: run.p }, { expr: true }); const nx = r.ok && Q.util.truthy(r.value) ? m[2] : m[3]; return nx ? sceneLine(nx.trim()) : false; }
    const w = words(line), v = w[0].toLowerCase();
    if (v === 'jump' && w.length === 2) { const t = run.labels[w[1].toLowerCase()]; if (t !== undefined) run.i = t; return false; }
    if (v === 'exit' || v === 'end') { run.i = run.lines.length; return false; }
    if (v === 'wait') { run.wait = Number(w[1]) || 1; return true; }
    if (v === 'say') { const r = run; r.waiting = 'say'; dialog(w.length > 2 ? w[1] : '', w.length > 2 ? w.slice(2).join(' ') : w.slice(1).join(' '), () => { r.waiting = null; }); return true; }
    if (v === 'camera') {
      if (w[1] === 'reset') { camera = null; return false; }
      let c = null;
      if (w[1] === 'group') { const l = groupBlocks(w[2]); if (l.length) c = l.reduce((s, b) => [s[0] + b.x / l.length, s[1] + b.y / l.length, s[2] + b.z / l.length], [0, 0, 0]); }
      else if (w.length >= 4) c = [+w[1], +w[2], +w[3]];
      if (c) camera = { look: c, pos: [c[0] + 5, c[1] + 7, c[2] + 9] };
      return false;
    }
    if (v === 'explode' || v === 'remove') {
      let list = [];
      if (w[1] === 'group') list = groupBlocks(w[2]);
      else { const a = w.slice(1).map(Number), b = a.length >= 6 ? a.slice(3, 6) : a.slice(0, 3);
        for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let z = Math.min(a[2], b[2]); z <= Math.max(a[2], b[2]); z++) { const k = G.getBlock(x, y, z); if (k) list.push(k); } }
      destroy(list, v === 'explode'); return false;
    }
    if (v === 'open' && w.length >= 4) { record('open', +w[1], +w[2], +w[3]); syncWorld(); return false; }
    if (v === 'place' && w.length >= 5) { forget(+w[2], +w[3], +w[4]); G.setBlock(+w[2], +w[3], +w[4], w[1], null); return false; }
    if (v === 'walk' && w.length >= 4) {
      const who = w[1].toLowerCase() === 'player' ? run.p : G.animals().find(a => a.kind === w[1].toLowerCase()), r = run;
      if (who && walk(who, { x: +w[2], z: +w[3] }, { done: () => { r.waiting = null; } })) { r.waiting = 'walk'; return true; }
      return false;
    }
    const r = Q.run(line, { p: run.p, toast: (t) => G.toast(run.p, t) }); if (!r.ok) G.toast(run.p, 'Scene: ' + r.error);
    return false;
  }
  function tickScene(dt) {
    if (!run) return;
    if (window.BattleGame && BattleGame.active()) { run.held = true; return; }   // a battle comes first
    if (run.held) { run.held = false; freeze(true); }
    if (run.wait > 0) { run.wait -= dt; return; }
    if (run.waiting) return;
    while (run && run.i < run.lines.length) {
      if (++run.steps > 500) { run.i = run.lines.length; break; }
      if (sceneLine(run.lines[run.i++])) return;
      if (run.waiting) return;
    }
    const r = run; run = null; camera = null; freeze(false); bag('scenesDone')[r.id] = true; persist();
    if (r.queue.length) { const [first, ...rest] = r.queue; if (play(first, r.p) && run) run.queue = rest; }
  }

  // ------------------------------------------------------------------ the watering can (level 1: one tile, 2: two more ahead, 3: all around)
  function toolCells(p, id) {
    const dx = Math.sin(p.yaw || 0), dz = Math.cos(p.yaw || 0), t = { x: Math.round(p.pos.x + dx), z: Math.round(p.pos.z + dz) };
    const y = Math.round(p.pos.y); return P.cells(P.forLevel(P.TOOLS[id], toolLevel(id)), t.x, t.z, dx, dz).map(c => ({ x: c.x, z: c.z, y: floorOf(c.x, c.z, y) }));
  }
  function pressTool(p, item) {
    if (!item || item.id !== 'watering_can' || G.isEdit()) return false;
    const now = performance.now(); if (now - (p._watered || 0) < 450) return true; p._watered = now;
    const cells = toolCells(p, item.id);
    for (const c of cells) window.Powers?.splashAt({ x: c.x, y: c.y, z: c.z }, 0.45, 'floor_splash');
    G.swing(p); G.toast(p, '💧 Watered ' + cells.length + ' tile' + (cells.length > 1 ? 's' : '') + ' (can level ' + toolLevel(item.id) + ')');
    return true;
  }

  // ------------------------------------------------------------------ per frame
  function tick(dt, playing) {
    if (!G) return;
    pollPads(); tickDebris(dt);
    syncT -= dt; if (syncT <= 0) { syncT = 0.4; syncWorld(); }
    for (const p of G.players()) { const it = playing && !p.uiOpen && G.equipped(p); if (it && P.TOOLS[it.id]) showTiles('tool' + p.id, toolCells(p, it.id), 0x3b82f6, p.pos.y); else hideTiles('tool' + p.id); }
    if (!playing) { if (run) { run = null; camera = null; freeze(false); document.getElementById('story-dialog')?.remove(); inputs.length = 0; } return; }
    tickWalkers(dt); tickStatuses(dt); tickScene(dt);
  }
  function applyCamera(cam) { const c = window.BattleGame && BattleGame.camera() || camera; if (!c || !cam) return; cam.position.set(c.pos[0], c.pos[1], c.pos[2]); cam.lookAt(c.look[0], c.look[1], c.look[2]); }

  // ------------------------------------------------------------------ query words
  if (Q) {
    const who = (ctx) => (ctx && ctx.p) || (G && G.players()[0]);
    Q.registerNamespace('scene', { category: 'story', doc: 'Story scenes (scenes.json).', usage: ['scene play <id>', 'scene done <id>', 'scene reset <id>'], examples: ['scene play open_the_pass', 'scene done open_the_pass'], queryWords: ['done'],
      query(a) { return String(a[0]).toLowerCase() === 'done' ? (done(String(a[1]).toLowerCase()) ? 1 : 0) : 0; },
      command(a, op, v, ctx) { const w = String(a[0]).toLowerCase(), id = String(a[1] || '').toLowerCase(); if (w === 'play') return play(id, ctx && ctx.p) ? 1 : 0; if (w === 'reset') { delete bag('scenesDone')[id]; persist(); return 1; } return 0; } });
    Q.registerNamespace('status', { category: 'story', doc: 'Statuses on the player.', usage: ['status add <id> [turns]', 'status remove <id> ...', 'status <id>'], examples: ['status add poison', 'if status poison then 1 else 0'], queryWords: ['has'],
      query(a, ctx) { const p = who(ctx), id = a[0] === 'has' ? a[1] : a[0]; return p && E.has({ statuses: stOf(p) }, id) ? 1 : 0; },
      command(a, op, v, ctx) { const p = who(ctx), w = String(a[0]).toLowerCase(); if (!p) return 0; if (w === 'add') return addStatus(p, a[1], a[2]) ? 1 : 0; if (w === 'remove' || w === 'clear') return remStatus(p, a.slice(1).join(',') || 'all'); return E.has({ statuses: stOf(p) }, w) ? 1 : 0; } });
    Q.registerNamespace('upgrade', { category: 'story', doc: 'Level up a tool or spell (bigger target area).', usage: ['upgrade <id> [level]'], examples: ['upgrade watering_can', 'upgrade fire 2'], command(a) { return upgrade(String(a[0]), a[1]); } });
    Q.registerNamespace('toollevel', { category: 'story', doc: 'The level of a tool or spell.', usage: ['toollevel <id>'], examples: ['toollevel watering_can >= 2'], query: (a) => toolLevel(String(a[0])) });
    Q.registerNamespace('learn', { category: 'story', doc: 'The player learns a spell for battles.', usage: ['learn <spell>'], examples: ['learn fire'], command(a) { bag('learnt')[String(a[0]).toLowerCase()] = true; persist(); return 1; } });
    Q.registerNamespace('path', { category: 'world', doc: 'Is there a way from the player to a tile?', usage: ['path <x> <z>'], examples: ['path 4 6'], query(a, ctx) { const p = who(ctx); return p && G && pathTo(p, { x: +a[0], z: +a[1] }) ? 1 : 0; } });
  }

  window.StoryGame = {
    init(env) { G = env; load(); }, load, save, exportFile, scenes: () => scenes, setScenes: (l) => { scenes = l; }, scene: scene_, play, sceneRunning: () => !!run, done,
    tick, applyCamera, input, freeze, showTiles, hideTiles, floorOf, gridBlock, capsOf, spot, pathTo, walk, stopWalk, walking: (e) => walkers.has(e), tickWalkers,
    unitOf, addStatus, remStatus, runOn, statOf, mult, skips, speedMul, incoming, visual, spellHit, spellDoes, itemUsed, leveled, toolLevel, upgrade, toolCells, pressTool,
    syncWorld, record, destroy, groupBlocks, progress, bag, persist, text,
    switchRows(b) { const keys = () => [{ v: '', l: 'Not locked' }].concat((((window.InventoryEngine && InventoryEngine.data) || {}).items || []).map(i => ({ v: i.id, l: i.name }))); return [{ t: 'header', label: 'Story' }, { t: 'choice', label: 'Locked: needs this item', options: keys, get: () => (b.meta && b.meta.props && b.meta.props.needKey) || '', set: (v) => { b.meta = b.meta || {}; b.meta.props = b.meta.props || {}; b.meta.props.needKey = v; delete b.meta.unlocked; } }, { t: 'choice', label: 'Plays scene', options: () => [{ v: '', l: 'None' }].concat(((window.SceneStore && SceneStore.list()) || []).map(s => ({ v: s.id, l: '🎬 ' + s.name })), scenes.map(s => ({ v: s.id, l: s.name }))), get: () => (b.meta && b.meta.props && b.meta.props.scene) || '', set: (v) => { b.meta = b.meta || {}; b.meta.props = b.meta.props || {}; b.meta.props.scene = v; } }]; },
    groupRows(b) { return [{ t: 'header', label: 'Story group' }, { t: 'choice', label: 'Belongs to (scenes can remove a whole group)', options: () => [{ v: '', l: 'None' }].concat(['rocks', 'bridge', 'gate', 'wall', 'group_1', 'group_2', 'group_3'].map(v => ({ v, l: v }))), get: () => groupOf(b), set: (v) => { b.meta = b.meta || {}; b.meta.props = b.meta.props || {}; b.meta.props.group = v; } }]; }
  };
})();
