/* Enemies in the game: data (data/enemies.json), spawning, paths, turns, moves, damage, loot and XP.
 * An enemy is an entry in the animals list with a.enemy set, so every weapon, spell, turret and the path gun already work on it.
 * The rules (behaviour scripts, wait times, damage maths) are in enemy_logic.js.
 */
(function () {
  'use strict';
  const L = window.EnemyLogic, OV = 'bf_enemies_v1';
  let data = L.normData(window.ENEMY_DATA_FALLBACK), E = null, hitElement = '', placeId = '';
  const deaths = [], corpses = [], respawns = [];

  // ------------------------------------------------------------------ data
  async function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(OV) || 'null'); } catch (e) { /* ignore */ }
    if (!d) { try { const r = await fetch('data/enemies.json', { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ } }
    if (d && d.enemies) data = L.normData(d);
  }
  const body = () => JSON.stringify({ version: 1, enemies: data.enemies, moves: data.moves, behaviours: data.behaviours }, null, 1);
  async function save() {
    try { const r = await fetch('data/enemies.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: body() }); if (r.ok) { try { localStorage.removeItem(OV); } catch (e) { /* ignore */ } return 'file'; } } catch (e) { /* no dev server */ }
    try { localStorage.setItem(OV, body()); } catch (e) { /* storage full */ }
    return 'local';
  }
  function exportFile() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body()], { type: 'application/json' })); a.download = 'enemies.json'; document.body.appendChild(a); a.click(); a.remove(); }
  const def = (id) => data.enemies.find(e => e.id === id) || null;
  const moveDef = (id) => data.moves.find(m => m.id === id) || (id === 'strike' ? L.STRIKE : null);
  const behaviour = (id) => data.behaviours.find(b => b.id === id) || null;

  // ------------------------------------------------------------------ building
  function buildModel(d) {
    let inner = null, actor = null;
    try {
      if (d.model.startsWith('tile:')) inner = E.tileModel(d.model.slice(5), 1);
      else { const b = window.AnimalEngine && AnimalEngine.build(d.model); if (b) { inner = b.group; actor = b.actor; } }
    } catch (e) { inner = null; }
    if (!inner) inner = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), new THREE.MeshLambertMaterial({ color: 0x7c3aed }));
    const pivot = new THREE.Group(), group = new THREE.Group();
    // tiles and plain boxes are centred on their middle: lift them so they stand on the floor
    if (!actor) { const holder = new THREE.Group(); inner.position.y += 0.5; holder.add(inner); pivot.add(holder); } else pivot.add(inner);
    pivot.scale.setScalar(d.scale); group.add(pivot);
    return { group, pivot, actor };
  }

  const squarePath = (x, z) => [{ x, z }, { x: x + 3, z }, { x: x + 3, z: z + 3 }, { x, z: z + 3 }];
  // waypoints: [{x,z}] - or one point, then the enemy's own path (offsets from that point) is used when it has one
  function spawn(id, waypoints, opts) {
    const d = def(id); if (!d || !E) return null; opts = opts || {};
    let wps = (waypoints || []).map(w => JSON.parse(JSON.stringify(w)));
    if (!wps.length) wps = [{ x: 0, z: 0 }];
    if (wps.length === 1) { const o = wps[0]; if (d.path.length > 1) wps = d.path.map(p => ({ x: o.x + p.x, z: o.z + p.z })); else if (opts.square) wps = squarePath(o.x, o.z); }
    const built = buildModel(d), start = wps[0];
    const a = {
      kind: d.id, maxHp: d.stats.hp, speed: L.walkSpeed(d.stats.speed), speedMul: 1, waypoints: wps, wpIndex: 1 % wps.length,
      pos: new THREE.Vector3(start.x, E.ground(start.x, start.z), start.z), hover: 0, size: 0, bob: Math.random() * 6.28, vel: new THREE.Vector3(),
      mesh: built.group, actor: built.actor, model: null, act: null, actQueue: [], hitFlash: 0
    };
    a.enemy = {
      id: d.id, def: d, pivot: built.pivot, spawned: !!opts.spawned, source: opts.source || '', mp: d.stats.mp, items: d.items.map(i => ({ ...i })), behaviours: d.behaviours.slice(),
      mode: 'idle', t: 0, cool: L.waitTime(d.stats.speed) * 0.5, target: null, aggro: 0, turns: 0, move: null, pending: null, hurtT: 0, dead: false, trace: []
    };
    let hp = d.stats.hp;
    Object.defineProperty(a, 'hp', { enumerable: true, configurable: true, get: () => hp, set: (v) => {
      v = Number(v); if (!isFinite(v) || a.enemy.dead) return;
      if (v >= hp) { hp = Math.min(a.maxHp, v); return; }
      // defence, evasion and element weakness (battles and statuses have already worked theirs out)
      const F = window.StoryGame, stats = F ? { defence: F.statOf(a, 'def', d.stats.defence), evasion: F.statOf(a, 'eva', d.stats.evasion) } : d.stats;
      const m = a.enemy.pure ? { amount: Math.round(hp - v), factor: 1 } : L.mitigate({ ...d, stats }, hp - v, hitElement);
      a.enemy.aggro = 8;
      if (m.miss) { text(a, 'Miss', '#cbd5e1'); return; }
      hp = Math.max(0, hp - m.amount); a.enemy.hurtT = 0.3;
      if (!a.enemy.pure) text(a, (m.factor > 1 ? 'Weak! ' : m.factor < 1 ? 'Resist ' : '') + '-' + m.amount, m.factor > 1 ? '#fde047' : '#fca5a5');
      if (hp <= 0) { a.enemy.dead = true; deaths.push(a); }
    } });
    a.mesh.position.copy(a.pos); E.scene().add(a.mesh); E.animals().push(a);
    return a;
  }
  const waitFor = (a) => L.waitTime(window.StoryGame ? StoryGame.statOf(a, 'spd', a.enemy.def.stats.speed) : a.enemy.def.stats.speed);
  const strOf = (a, n) => (window.StoryGame ? StoryGame.statOf(a, 'str', n) : n);
  const text = (a, s, color) => E && E.hitText && E.hitText({ x: a.pos.x, y: a.pos.y + 1.2 * a.enemy.def.scale, z: a.pos.z }, s, color);
  const enemies = () => (E ? E.animals().filter(a => a.enemy) : []);

  // ------------------------------------------------------------------ heroes
  const alive = (p) => p && p.pos && p.hp > 0 && !p.dying && !p.isClone;
  const dist = (a, p) => Math.hypot(p.pos.x - a.pos.x, p.pos.z - a.pos.z);
  const heroLevel = (p) => (p && window.CharMenu15 && CharMenu15.level ? CharMenu15.level(p) : 1);
  const heroHpPct = (p) => { const ab = window.Extras15 && Extras15.ab ? Extras15.ab(p) : {}; return Math.round(100 * p.hp / (100 + (ab.maxHp || 0))); };
  function nearestHero(a, range, how) {
    let best = null, bv = Infinity;
    for (const p of E.players()) { if (!alive(p)) continue; const d = dist(a, p); if (d > range || Math.abs(p.pos.y - a.pos.y) > 6) continue; const v = how === 'weakest' ? p.hp : d; if (v < bv) { bv = v; best = p; } }
    return best;
  }
  const range = (a) => a.enemy.def.sight * (a.enemy.aggro > 0 ? 2.5 : 1);
  const target = (a) => { const s = a.enemy; if (!alive(s.target) || dist(a, s.target) > range(a)) s.target = nearestHero(a, range(a)); return s.target; };

  // ------------------------------------------------------------------ what an enemy can do
  const spellOf = (m) => (m.spell && window.SpellEngine && SpellEngine.get ? SpellEngine.get(m.spell) : null) || (m.spell && window.SpellEngine ? (SpellEngine.cfg().spells || []).find(s => s.id === m.spell) : null) || null;
  const movesOf = (a, kind) => a.enemy.def.moves.map(moveDef).filter(m => m && m.kind === kind);
  const meleeMove = (a) => movesOf(a, 'melee')[0] || L.STRIKE;
  const healMove = (a) => movesOf(a, 'heal').find(m => a.enemy.mp >= m.mpCost) || null;
  const cureItem = (a, id) => a.enemy.items.find(i => i.count > 0 && i.hp > 0 && (!id || i.item === id)) || null;
  const castable = (a, p) => movesOf(a, 'spell').filter(m => a.enemy.mp >= m.mpCost && p && dist(a, p) <= m.range);

  function startMove(a, m, p, item) {
    const s = a.enemy;
    if (item) item.count--; else s.mp = Math.max(0, s.mp - m.mpCost);
    s.mode = 'move'; s.move = { def: m, i: -1, t: 0, dur: 0, fired: false, act: null, target: p };
    text(a, m.name, '#c4b5fd'); nextStep(a);
  }
  const itemMove = (it) => L.normMove({ id: 'item', name: it.item.replace(/_/g, ' '), kind: 'heal', steps: [{ anim: 'nod', times: 1 }], power: it.hp, mpCost: 0 });

  function doAction(a, verb, args) {
    const s = a.enemy, hurt = a.hp < a.maxHp, p = target(a), a0 = String(args[0] || '').toLowerCase();
    const heal = () => { const m = healMove(a); if (!hurt || !m) return false; startMove(a, m, null); return true; };
    const eat = (id) => { const it = cureItem(a, id); if (!hurt || !it) return false; startMove(a, itemMove(it), null, it); return true; };
    const approach = (m) => { s.mode = 'approach'; s.t = 0; s.pending = m; return true; };
    if (verb === 'cure') return a0 === 'spell' ? heal() : a0 === 'item' ? eat() : heal() || eat();
    if (verb === 'useitem') return eat(a0);
    if (verb === 'wait') { s.mode = 'wait'; s.t = Math.max(0.1, Number(a0) || 1); return true; }
    if (verb === 'wander') { if (a.waypoints.length < 2) return false; s.mode = 'wander'; s.t = 2; return true; }
    if (!p) return false;
    if (verb === 'flee') { s.mode = 'flee'; s.t = 2.5; return true; }
    if (verb === 'approach') return dist(a, p) > 1.8 ? approach(null) : false;
    if (verb === 'attack') {
      const now = a0 === 'now', id = L.slug(args[now ? 1 : 0] || ''), m = (args[now ? 1 : 0] && moveDef(id)) || meleeMove(a);
      if (dist(a, p) <= m.range) { startMove(a, m, p); return true; }
      return now ? false : approach(m);
    }
    if (verb === 'cast' || verb === 'move') {
      if (verb === 'cast' && (!a0 || a0 === 'random')) { const c = castable(a, p); if (!c.length) return false; startMove(a, c[Math.floor(Math.random() * c.length)], p); return true; }
      const m = moveDef(L.slug(a0)); if (!m || s.mp < m.mpCost) return false;
      if (m.kind === 'heal') { if (!hurt) return false; startMove(a, m, null); return true; }
      if (dist(a, p) > m.range) return false;
      startMove(a, m, p); return true;
    }
    return false;
  }

  function hostFor(a) {
    const s = a.enemy;
    const self = (k) => {
      const w = k[0];
      if (w === 'hp') return Math.round(a.hp);
      if (w === 'hppct') return Math.round(100 * a.hp / a.maxHp);
      if (w === 'mp') return Math.round(s.mp);
      if (w === 'mppct') return s.def.stats.mp ? Math.round(100 * s.mp / s.def.stats.mp) : 0;
      if (w === 'level' || w === 'name' || w === 'type' || w === 'element') return s.def[w];
      if (w === 'speed' || w === 'attack' || w === 'defence' || w === 'evasion') return s.def.stats[w];
      if (w === 'turns') return s.turns;
      const p = target(a);
      if (w === 'has') return k[1] === 'cure' ? !!(healMove(a) || cureItem(a)) : k[1] === 'item' ? !!cureItem(a, k[2]) : false;
      if (w === 'can') return k[1] === 'attack' ? !!(p && dist(a, p) <= meleeMove(a).range) : k[1] === 'cast' ? castable(a, p).length > 0 : k[1] === 'cure' ? a.hp < a.maxHp && !!(healMove(a) || cureItem(a)) : false;
      return 0;
    };
    const about = (p, w) => (!p ? (w === 'distance' ? 999 : 0) : w === 'found' ? 1 : w === 'level' ? heroLevel(p) : w === 'hp' ? p.hp : w === 'hppct' ? heroHpPct(p) : w === 'distance' ? Math.round(dist(a, p) * 10) / 10 : 0);
    return {
      behaviour,
      action: (verb, args) => doAction(a, verb, args),
      find: (how) => { s.target = nearestHero(a, range(a), how); return !!s.target; },
      say: (t) => text(a, t, '#ffffff'),
      ctx: { p: target(a) || E.players()[0], enemy: { self, hero: (k) => about(nearestHero(a, 60), k[0]), target: (k) => about(s.target, k[0]) } }
    };
  }
  function takeTurn(a) {
    const s = a.enemy; s.turns++;
    const r = L.takeTurn(s.behaviours, hostFor(a)); s.trace = r.trace;
    if (s.mode === 'idle') s.cool = waitFor(a);
    return r;
  }

  // ------------------------------------------------------------------ animation
  const rigAnim = (a, name) => (name && a.actor && window.CharRig ? CharRig.getAnimation(name) : null);
  const animLen = (a, name) => { const an = rigAnim(a, name); return an ? Math.max(0.2, CharRig.animDuration(an) || 0.8) : name === 'sink' ? 1.2 : name === 'flash' ? 0.35 : 0.6; };
  function resetPivot(a) { const p = a.enemy.pivot; p.position.set(0, 0, 0); p.rotation.set(0, 0, 0); p.scale.setScalar(a.enemy.def.scale); }
  // t = seconds into the current play of the animation
  function playAnim(a, name, t) {
    const p = a.enemy.pivot, an = rigAnim(a, name);
    resetPivot(a);
    if (an) { CharRig.resetBones(a.actor.rig); CharRig.applyPose(a.actor.rig, CharRig.sampleAnim(an, t * (an.fps || 24))); return; }
    const f = Math.min(1, t / animLen(a, name)), arc = Math.sin(f * Math.PI);
    if (name === 'turn') p.rotation.y = f * Math.PI * 2;
    else if (name === 'spin') p.rotation.y = f * Math.PI * 4;
    else if (name === 'shake') p.position.x = Math.sin(t * 45) * 0.12;
    else if (name === 'hop') p.position.y = arc * 0.7;
    else if (name === 'lunge') p.position.z = arc * 0.8;
    else if (name === 'nod') p.rotation.x = Math.sin(f * Math.PI * 2) * 0.3;
    else if (name === 'flash') p.scale.setScalar(a.enemy.def.scale * (1 + 0.18 * arc));
    else if (name === 'sink') { p.rotation.z = f * 1.5; p.position.y = -0.3 * f; }
  }
  function locomotion(a, dt, speed) {
    const s = a.enemy, name = speed > 0 ? s.def.anims.walk : s.def.anims.idle;
    s.loco = (s.loco || 0) + dt;
    if (name && (rigAnim(a, name) || L.PROC_ANIMS.includes(name))) playAnim(a, name, s.loco % animLen(a, name));
    else { resetPivot(a); if (a.actor) a.actor.update(dt, speed); }
    if (s.hurtT > 0) { s.hurtT -= dt; const h = s.def.anims.hurt; if (h && h !== 'none') playAnim(a, h, Math.max(0, 0.3 - s.hurtT)); }
  }

  // ------------------------------------------------------------------ a move: its animations in order, then the action
  function actionFor(a) {
    const s = a.enemy, mv = s.move, m = mv.def, p = mv.target, sc = () => E.scene();
    if (m.kind === 'heal') return { dur: 0.25, done: () => { const n = Math.min(a.maxHp - a.hp, m.power); a.hp += m.power; text(a, '+' + Math.round(n), '#4ade80'); window.SoundEngine?.playTone?.({ freq: 500, endFreq: 900, duration: 0.3, type: 'sine', gain: 0.08 }); } };
    const hit = (q, amount) => E.damagePlayer(q, Math.max(1, Math.round(amount)), new THREE.Vector3(q.pos.x - a.pos.x, 0.1, q.pos.z - a.pos.z).normalize(), m.kind === 'melee' ? 6 : 4, s.def.name + ' - ' + m.name, -1);
    const shown = (q, amount) => E.hitText && E.hitText({ x: q.pos.x, y: q.pos.y + 1.5, z: q.pos.z }, '-' + Math.round(amount), '#f87171');
    if (m.kind === 'melee') return { dur: 0.1, done: () => { if (!alive(p) || dist(a, p) > m.range + 0.8) { text(a, 'Missed', '#cbd5e1'); return; } const n = strOf(a, m.power + s.def.stats.attack); hit(p, n); shown(p, n); window.StoryGame?.spellHit(m, p, a); } };
    const spell = spellOf(m), centre = alive(p) ? p.pos.clone() : a.pos.clone();
    let dur = 0.8;
    // the tiles the move covers, shown while it plays so it can be dodged
    const cells = m.area && m.area !== 'single' && window.Patterns ? Patterns.cells(m.area, centre.x, centre.z, centre.x - a.pos.x, centre.z - a.pos.z) : null;
    const warn = 'warn' + a.id + a.kind;
    if (cells) window.StoryGame?.showTiles(warn, cells, 0xef4444, centre.y);
    if (spell) {
      dur = Math.max((Number(spell.cast && spell.cast.hitDelay) || 0.3) + 0.2, ...(spell.effects || []).map(e => (Number(e.delay) || 0) + (Number(e.duration) || 0)));
      SpellEngine.cast(spell, { scene: sc(), centre, targets: [] });
      const snd = spell.sound || {}; if (snd.tone) window.SoundEngine?.playTone?.({ freq: snd.tone[0], endFreq: snd.tone[1], duration: 0.5, type: 'triangle', gain: 0.1 });
    }
    return { dur, done: () => {
      window.StoryGame?.hideTiles(warn);
      const n = m.power || (spell ? (Number(spell.damage) || 0) + (Number(spell.elementalDamage) || 0) : 10);
      for (const q of E.players()) if (alive(q) && (cells ? Patterns.contains(cells, q.pos.x, q.pos.z) : spell && window.SpellEngine ? SpellEngine.inArea(spell, centre, q.pos) : Math.hypot(q.pos.x - centre.x, q.pos.z - centre.z) < 1.5)) {
        hit(q, strOf(a, n)); shown(q, strOf(a, n)); window.StoryGame?.spellHit(m, q, a); if (spell && window.StoryGame) StoryGame.spellHit(spell, q, a);
      }
    } };
  }
  function fire(a) { const mv = a.enemy.move; mv.fired = true; mv.act = actionFor(a); mv.actT = 0; }
  function nextStep(a) {
    const mv = a.enemy.move; mv.i++; mv.t = 0;
    const step = mv.def.steps[mv.i];
    if (!step) { if (!mv.fired) fire(a); return; }
    mv.len = animLen(a, step.anim); mv.dur = step.times * mv.len;
    if (step.times === 0 && !mv.fired) fire(a);   // loops while the action plays out
  }
  function updateMove(a, dt) {
    const s = a.enemy, mv = s.move, step = mv.def.steps[mv.i];
    mv.t += dt; if (mv.fired) mv.actT += dt;
    if (step) {
      playAnim(a, step.anim, mv.t % mv.len);
      if (step.times === 0 ? mv.actT >= mv.act.dur : mv.t >= mv.dur) nextStep(a);
      return;
    }
    resetPivot(a);
    if (mv.actT >= mv.act.dur) { mv.act.done(); s.move = null; s.mode = 'idle'; s.cool = waitFor(a); }
  }

  // ------------------------------------------------------------------ moving about
  function walk(a, tx, tz, dt, speed) {
    const dx = tx - a.pos.x, dz = tz - a.pos.z, d = Math.hypot(dx, dz); if (d < 0.05) return false;
    const x = a.pos.x + dx / d * Math.min(d, speed * dt), z = a.pos.z + dz / d * Math.min(d, speed * dt), y = E.ground(x, z);
    a.mesh.rotation.y = Math.atan2(dx, dz);
    if (y - a.pos.y > 1.1) return false;   // a wall
    a.pos.set(x, y, z); return true;
  }
  function patrol(a, dt) {
    const w = a.waypoints[a.wpIndex];
    if (a.waypoints.length < 2 || !w) { locomotion(a, dt, 0); return; }
    const spd = a.speed * 0.6;
    if (Math.hypot(w.x - a.pos.x, w.z - a.pos.z) < 0.35 || !walk(a, w.x, w.z, dt, spd)) a.wpIndex = (a.wpIndex + 1) % a.waypoints.length;
    locomotion(a, dt, spd);
  }
  const face = (a, p) => { a.mesh.rotation.y = Math.atan2(p.pos.x - a.pos.x, p.pos.z - a.pos.z); };

  function update(a, dt, fighting) {
    const s = a.enemy, gf = a.gxFx;
    if (s.inBattle) return;
    if (gf && (gf.held || gf.fling || gf.jam > 0)) { locomotion(a, dt, 0); return; }
    if (window.StoryGame && (StoryGame.walking(a) || StoryGame.sceneRunning())) return;
    if (window.StoryGame && StoryGame.skips(a)) { resetPivot(a); a.mesh.position.copy(a.pos); return; }   // asleep, frozen ...
    if (!fighting) { s.mode = 'idle'; s.move = null; patrol(a, dt); a.mesh.position.copy(a.pos); return; }
    s.aggro = Math.max(0, s.aggro - dt); s.calm = Math.max(0, (s.calm || 0) - dt);
    if (s.def.battle && window.BattleGame && !s.calm && (nearestHero(a, Math.min(3.5, s.def.sight)) || s.aggro > 0) && BattleGame.engage(a)) return;
    if (s.def.battle && window.BattleGame) { patrol(a, dt); a.mesh.position.copy(a.pos); return; }   // it only fights in a battle
    if (s.mode === 'move') updateMove(a, dt);
    else if (s.mode === 'approach') {
      const p = target(a); s.t += dt;
      const reach = s.pending ? s.pending.range : 1.6;
      if (p && dist(a, p) <= reach) { face(a, p); if (s.pending) startMove(a, s.pending, p); else { s.mode = 'idle'; s.cool = waitFor(a); } }
      else if (!p || s.t > 4) { s.mode = 'idle'; s.cool = waitFor(a) * 0.5; }
      else {
        // straight there; if something is in the way, take a path round (or over) it
        if (!walk(a, p.pos.x, p.pos.z, dt, a.speed) && window.StoryGame) { const path = StoryGame.pathTo(a, p.pos); if (path && path.length > 2) { StoryGame.walk(a, null, { path: path.slice(0, Math.min(path.length - 1, 5)), speed: a.speed }); s.t = 0; } }
        locomotion(a, dt, a.speed);
      }
    } else if (s.mode === 'flee' || s.mode === 'wander' || s.mode === 'wait') {
      s.t -= dt;
      const p = s.mode === 'flee' ? target(a) : null;
      if (p) { const ok = walk(a, a.pos.x * 2 - p.pos.x, a.pos.z * 2 - p.pos.z, dt, a.speed * 1.2); if (!ok) walk(a, a.pos.x + (p.pos.z - a.pos.z), a.pos.z - (p.pos.x - a.pos.x), dt, a.speed); locomotion(a, dt, a.speed); }
      else if (s.mode === 'wander') patrol(a, dt); else locomotion(a, dt, 0);
      if (s.t <= 0) { s.mode = 'idle'; s.cool = waitFor(a); }
    } else {
      s.cool -= dt;
      const threat = nearestHero(a, range(a));
      if (s.cool <= 0 && (threat || a.hp < a.maxHp)) takeTurn(a);
      if (s.mode === 'idle') { if (threat) { face(a, threat); locomotion(a, dt, 0); } else patrol(a, dt); }
    }
    a.mesh.position.copy(a.pos);
  }

  // ------------------------------------------------------------------ death, loot, XP
  function noteKill(playerId, kind) { for (const a of deaths) if (a.kind === kind && a.enemy.killer === undefined) { a.enemy.killer = playerId; return; } }
  function die(a) {
    const s = a.enemy, d = s.def, list = E.animals(), i = list.indexOf(a); if (i >= 0) list.splice(i, 1);
    window.StoryGame?.stopWalk(a);
    const p = E.players().find(q => q && q.id === s.killer) || nearestHero(a, 40);
    const loot = s.noReward ? [] : L.rollLoot(d);   // a battle hands its rewards out itself
    if (!s.noReward) window.BattleGame?.noteKill(d, loot, d.exp);
    loot.forEach((l, n) => E.drop(l.item, a.pos.x + (n % 3) * 0.3 - 0.3, a.pos.y, a.pos.z + Math.floor(n / 3) * 0.3, l.count));
    if (p && d.exp && !s.noReward) { if (window.CharMenu15 && CharMenu15.S) CharMenu15.S(p).exp += d.exp; E.toast(p, '⭐ ' + d.name + ' defeated: +' + d.exp + ' XP'); }
    E.scene().add(a.mesh); a.mesh.position.copy(a.pos);
    corpses.push({ a, t: 0, len: animLen(a, d.anims.die || 'sink') + 0.4 });
    if (d.respawn > 0) respawns.push({ t: d.respawn, id: d.id, wps: a.waypoints, opts: { spawned: s.spawned, source: s.source } });
  }
  function tick(dt, fighting) {
    if (!E) return;
    for (const a of deaths.splice(0)) die(a);
    for (let i = corpses.length - 1; i >= 0; i--) {
      const c = corpses[i]; c.t += dt; playAnim(c.a, c.a.enemy.def.anims.die || 'sink', Math.min(c.t, c.len - 0.41));
      if (c.t >= c.len) { E.scene().remove(c.a.mesh); corpses.splice(i, 1); }
    }
    if (fighting) for (let i = respawns.length - 1; i >= 0; i--) { const r = respawns[i]; r.t -= dt; if (r.t <= 0) { respawns.splice(i, 1); spawn(r.id, r.wps, r.opts); } }
    for (const a of enemies()) if (!a.enemy.dead && !a.isBody) update(a, dt, fighting);
  }
  function clear() { if (E) for (const c of corpses) E.scene().remove(c.a.mesh); corpses.length = 0; deaths.length = 0; respawns.length = 0; }
  function remove(a) { const list = E.animals(), i = list.indexOf(a); if (i >= 0) list.splice(i, 1); E.scene().remove(a.mesh); }

  // ------------------------------------------------------------------ triggers
  // a switch with "Spawns enemy" set: loads that enemy from enemies.json when turned on
  function onSwitch(sw, p) {
    const pr = (sw.meta && sw.meta.props) || {}; if (!pr.spawnEnemy) return 0;
    const src = 'sw:' + sw.x + ',' + sw.y + ',' + sw.z;
    if (pr.spawnOnce !== false && sw._enemyDone) return 0;
    if (enemies().some(a => a.enemy.source === src)) return 0;   // the last lot is still about
    const n = Math.max(1, Math.round(Number(pr.spawnCount) || 1)); let made = 0;
    for (let i = 0; i < n; i++) if (spawn(pr.spawnEnemy, [{ x: sw.x + (Number(pr.spawnDx) || 0) + i * 1.2, z: sw.z + (pr.spawnDz === undefined ? 3 : Number(pr.spawnDz)) }], { spawned: true, source: src })) made++;
    if (made) { sw._enemyDone = true; if (p) E.toast(p, '👾 ' + def(pr.spawnEnemy).name + ' appears!'); }
    return made;
  }
  function switchRows(b) {
    const own = () => { b.meta = b.meta || {}; b.meta.props = b.meta.props || {}; return b.meta.props; }, P = () => (b.meta && b.meta.props) || {};
    const rows = [{ t: 'header', label: 'Enemies' }, { t: 'choice', label: 'Spawns enemy', options: () => [{ v: '', l: 'None' }].concat(data.enemies.map(e => ({ v: e.id, l: e.name }))), get: () => P().spawnEnemy || '', set: (v) => { own().spawnEnemy = v; b._enemyDone = false; } }];
    if (P().spawnEnemy) {
      const num = (label, k, d, min, max) => ({ t: 'num', label, get: () => (P()[k] === undefined ? d : Number(P()[k])), set: (v) => { own()[k] = v; }, step: 1, min, max, dec: 0 });
      rows.push(num('How many', 'spawnCount', 1, 1, 8), num('Appears: X offset', 'spawnDx', 0, -20, 20), num('Appears: Z offset', 'spawnDz', 3, -20, 20),
        { t: 'toggle', label: 'Only once', get: () => P().spawnOnce !== false, set: (v) => { own().spawnOnce = v; b._enemyDone = false; } });
    }
    return rows;
  }
  // rows for the L3 menu of an enemy's path point
  function pointRows(a) {
    return [{ t: 'header', label: 'Enemy' }, { t: 'choice', label: 'Which enemy', options: () => data.enemies.map(e => ({ v: e.id, l: e.name })), get: () => a.enemy.id, set: (v) => {
      if (v === a.enemy.id) return; placeId = v;
      const wps = a.waypoints, nb = spawn(v, wps.length > 1 ? wps : [wps[0]], {}); if (!nb) return;
      // keep the same object so the open menu and the path gun stay on it
      E.scene().remove(nb.mesh); E.animals().splice(E.animals().indexOf(nb), 1); E.scene().remove(a.mesh);
      Object.defineProperties(a, Object.getOwnPropertyDescriptors(nb)); a.waypoints = wps; E.scene().add(a.mesh);
    } }];
  }

  // ------------------------------------------------------------------ query word
  if (window.QLang) QLang.registerNamespace('enemy', {
    category: 'enemy', doc: 'Enemies from enemies.json: "enemy spawn <id> <x> <z>" brings one in, "enemy clear" removes them all, "enemy count [id]" counts them.',
    usage: ['enemy spawn <id> <x> <z>', 'enemy clear', 'enemy count [id]'], examples: ['enemy spawn grumpy_ram 4 6', 'enemy count = 0'], queryWords: ['count'],
    query(a) { return String(a[0]).toLowerCase() === 'count' ? enemies().filter(e => !a[1] || e.kind === String(a[1]).toLowerCase()).length : 0; },
    command(a, op, v, ctx) {
      const w = String(a[0] || '').toLowerCase();
      if (w === 'clear') { enemies().forEach(remove); return 1; }
      if (w === 'spawn') { const p = (ctx && ctx.p) || (E && E.players()[0]); const x = a[2] !== undefined ? Number(a[2]) : p.pos.x, z = a[3] !== undefined ? Number(a[3]) : p.pos.z + 3; return spawn(String(a[1]).toLowerCase(), [{ x, z }], { spawned: true }) ? 1 : 0; }
      return 0;
    }
  });

  window.EnemyGame = {
    init(env) { E = env; }, load, save, exportFile, data: () => data, setData: (d) => { data = L.normData(d); }, def, moveDef, behaviour,
    spawn, tick, clear, remove, enemies, takeTurn, anim: (a, name, t) => (name ? playAnim(a, name, t) : resetPivot(a)), onSwitch, switchRows, pointRows, noteKill,
    placeId: () => (def(placeId) ? placeId : (data.enemies[0] || {}).id), setPlaceId: (id) => { placeId = id; },
    withElement(el, fn) { const was = hitElement; hitElement = el || ''; try { return fn(); } finally { hitElement = was; } }
  };
  load();
})();
