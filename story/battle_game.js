/* Turn-based (side against side, wait meters) and tactics (move on the grid, then act) battles, plus the results screen.
 * Enemies still think with their behaviour scripts; players pick from a menu (keyboard arrows + Enter / Esc, or D-pad + ✕ / ○). */
(function () {
  'use strict';
  const S = () => window.StoryGame, B = window.BattleLogic, E = window.Effects, P = window.Patterns, EG = () => window.EnemyGame, L = window.EnemyLogic;
  let G = null, battle = null, ui = null, results = null;
  const kills = []; let calm = 0;
  const rnd = (a) => a[Math.floor(Math.random() * a.length)];
  const cap = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
  const itemName = (id) => { try { return InventoryEngine.info(id).name; } catch (e) { return cap(id); } };
  const levelOf = (p) => (window.CharMenu15 && CharMenu15.level ? CharMenu15.level(p) : 1);
  const abOf = (p) => (window.Extras15 && Extras15.ab ? Extras15.ab(p) : {});
  const maxHpOf = (p) => 100 + (abOf(p).maxHp || 0);
  const mpMax = () => (window.SpellEngine ? SpellEngine.cfg().mp.max : 100);

  // ------------------------------------------------------------------ units
  function heroUnit(p, i) {
    if (p.mp === undefined) p.mp = mpMax();
    const u = {
      id: 'p' + p.id, side: 'hero', kind: 'player', e: p, name: p.name || 'P' + (p.id + 1), ko: false, auto: false, spd: 8 + Math.floor(levelOf(p) / 2), move: 4,
      get hp() { return u.ko ? 0 : p.hp; }, set hp(v) { u.ko = v <= 0; p.hp = u.ko ? 1 : Math.min(maxHpOf(p), Math.round(v)); },   // knocked out, not dead: nobody respawns mid-battle
      get maxHp() { return maxHpOf(p); }, get mp() { return Math.floor(p.mp); }, set mp(v) { p.mp = v; }, get maxMp() { return mpMax(); },
      get def() { return 2 + Math.floor(levelOf(p) / 2); }, evasion: 5, statuses: p.statuses || (p.statuses = []),
      get str() { const it = G.equipped(p); return Math.max(10, Math.min(40, Number(it && it.damage) || 10)) + levelOf(p) * 2; },
      get reach() { const it = G.equipped(p), w = it && window.WeaponEngine && WeaponEngine.get(it.id); return w && /gun|bow|wand|flute|thrower|boomerang/.test(w.type) ? 6 : 1.5; }
    };
    u.home = p.pos.clone(); return u;
  }
  function foeUnit(a, side) {
    const s = a.enemy, d = s.def;
    s.statuses = s.statuses || [];
    const u = {
      id: 'e' + Math.random().toString(36).slice(2, 7), side: side || 'foe', kind: 'enemy', e: a, name: d.name, spd: d.stats.speed, move: d.move || 4, def: d.stats.defence, str: d.stats.attack, evasion: d.stats.evasion, statuses: s.statuses,
      get hp() { return s.dead ? 0 : a.hp; }, set hp(v) { s.pure = true; a.hp = v; s.pure = false; }, get maxHp() { return a.maxHp; }, get mp() { return s.mp; }, set mp(v) { s.mp = v; }, get maxMp() { return d.stats.mp; },
      items: s.items, level: d.level
    };
    u.home = a.pos.clone(); s.inBattle = true; s.noReward = true; s.mode = 'idle'; s.move = null; return u;
  }
  // the face effect code sees during a battle
  const target = (u) => ({
    name: u.name, get statuses() { return u.statuses; }, get hp() { return u.hp; }, get maxHp() { return u.maxHp; }, get mp() { return u.mp; }, set mp(v) { u.mp = v; }, get maxMp() { return u.maxMp; },
    damage(n, element) { const f = u.kind === 'enemy' ? L.elementFactor(u.e.enemy.def, element) : 1, d = Math.max(0, Math.round(n * f)); u.hp -= d; return d; },
    heal(n) { u.hp = Math.min(u.maxHp, u.hp + Math.round(n)); }, note(s, c) { note(u, s, c); }
  });
  const note = (u, s, color) => { S().text(u.e, s, color); if (battle) { battle.log.push(u.name + ': ' + s); if (battle.log.length > 40) battle.log.shift(); } };
  const living = (side) => battle.units.filter(u => u.side === side && u.hp > 0);
  const other = (side) => (side === 'hero' ? 'foe' : 'hero');
  const pos = (u) => u.e.pos;
  const dist = (a, b) => Math.hypot(pos(a).x - pos(b).x, pos(a).z - pos(b).z);
  function place(u, x, y, z) { u.e.pos.set(x, y, z); if (u.e.vel) u.e.vel.set(0, 0, 0); u.e.peakAirY = y; if (u.kind === 'enemy') u.e.mesh.position.copy(u.e.pos); }
  function face(u, x, z) { const yaw = Math.atan2(x - pos(u).x, z - pos(u).z); if (u.kind === 'player') u.e.yaw = yaw; else u.e.mesh.rotation.y = yaw; }

  // ------------------------------------------------------------------ start
  function allies() {
    return (S().progress().party || []).map((id, i) => { const p = G.players()[0]; const a = EG().spawn(id, [{ x: p.pos.x + 1.5 + i, z: p.pos.z + 1.5 }], { spawned: true, source: 'ally' }); return a && foeUnit(a, 'hero'); }).filter(Boolean);
  }
  function start(foes, mode) {
    if (battle || !G || G.isEdit()) return false;
    foes = (foes || []).filter(a => a && a.enemy && !a.enemy.dead);
    if (!foes.length) return false;
    mode = mode === 'tactics' ? 'tactics' : 'turns';
    const heroes = G.players().filter(p => p && p.pos && p.hp > 0).map(heroUnit); if (!heroes.length) return false;
    for (const u of heroes) S().stopWalk(u.e);
    const units = heroes.concat(allies(), foes.map(a => foeUnit(a)));
    const b = B.create(units); Object.assign(b, { mode, phase: 'run', log: [], wait: 0.4, act: null, gone: [], exp0: heroes.map(u => ({ u, level: levelOf(u.e), hp: u.e.hp, mp: u.e.mp })) });
    battle = b;
    const all = units.map(pos), c = { x: Math.round(all.reduce((s, p) => s + p.x, 0) / all.length), z: Math.round(all.reduce((s, p) => s + p.z, 0) / all.length), y: all[0].y };
    b.center = c;
    if (mode === 'turns') {   // two lines facing each other
      for (const side of ['hero', 'foe']) { const l = units.filter(u => u.side === side); l.forEach((u, i) => { const x = c.x + (side === 'hero' ? 3 : -3), z = c.z + Math.round((i - (l.length - 1) / 2) * 2); place(u, x, S().floorOf(x, z, c.y), z); }); }
      for (const u of units) face(u, pos(u).x + (u.side === 'hero' ? -1 : 1), pos(u).z);
      b.cam = { look: [c.x, c.y, c.z], pos: [c.x + 1, c.y + 6, c.z + 10] };
    } else {
      const taken = new Set();
      for (const u of units) { let x = Math.round(pos(u).x), z = Math.round(pos(u).z); while (taken.has(x + ',' + z)) x++; taken.add(x + ',' + z); place(u, x, S().floorOf(x, z, pos(u).y), z); }
      b.cam = { look: [c.x, c.y, c.z], pos: [c.x, c.y + 12, c.z + 9] };
    }
    S().freeze(true); buildUI();
    for (const p of G.players()) G.toast(p, '⚔️ ' + (mode === 'tactics' ? 'Tactics battle!' : 'Battle!'));
    return true;
  }

  // ------------------------------------------------------------------ what a hero can do
  function spellsOf(p) {
    const learnt = S().bag('learnt'), have = (w) => { const id = w === 'wand' ? 'magic_wand' : w; return (p.inventory || []).includes(id) || (window.InventoryEngine && InventoryEngine.count(p, id) > 0); };
    return (window.SpellEngine ? SpellEngine.list() : []).filter(s => learnt[s.id] || have(s.weapon)).map(S().leveled);
  }
  const itemsOf = (p) => (window.InventoryEngine && window.CharMenu15 ? InventoryEngine.list(p).filter(i => CharMenu15.isConsumable(i.id)) : []);
  const spellAction = (s) => ({ name: s.name, kind: 'spell', mp: Number(s.mp) || 0, spell: s, element: s.element, power: (Number(s.damage) || 0) + (Number(s.elementalDamage) || 0), friendly: Number(s.damage) < 0 || s.target === 'ally', all: s.target === 'all', area: s.area || 'single', range: Math.min(8, Number(s.range) || 6) });
  const attackAction = (u) => ({ name: 'Attack', kind: 'attack', mp: 0, power: u.str, friendly: false, all: false, area: 'single', range: u.reach });
  const itemAction = (i) => ({ name: itemName(i.id), kind: 'item', mp: 0, item: i.id, fx: CharMenu15.effectsOf(i.id), friendly: true, all: false, area: 'single', range: 1.5 });
  const moveAction = (u, m) => { const sp = m.spell && window.SpellEngine && SpellEngine.get(m.spell); return { name: m.name, kind: m.kind === 'melee' ? 'attack' : m.kind, mp: m.mpCost, move: m, spell: sp || null, element: m.element || (sp && sp.element) || '', power: m.kind === 'melee' ? m.power + u.str : m.power || (sp ? Number(sp.damage) || 10 : 10), friendly: m.kind === 'heal', all: m.target === 'all', area: m.area || 'single', range: m.kind === 'heal' ? 0 : m.range }; };

  // who an action hits when aimed at a tile
  function hits(u, act, cell) {
    if (act.kind === 'heal') return [u];
    const side = act.friendly ? u.side : other(u.side);
    if (act.all) return living(side);
    const dir = [cell.x - pos(u).x, cell.z - pos(u).z], cells = P.cells(act.area, cell.x, cell.z, dir[0], dir[1]);
    return battle.units.filter(v => v.side === side && v.hp > 0 && P.contains(cells, pos(v).x, pos(v).z));
  }

  // ------------------------------------------------------------------ doing it: animate, then apply, then show the numbers
  function perform(u, act, cell, targets) {
    const b = battle; b.phase = 'anim';
    if (act.mp) u.mp = Math.max(0, u.mp - act.mp);
    if (cell) face(u, cell.x, cell.z);
    const c = cell ? new THREE.Vector3(cell.x, pos(u).y, cell.z) : pos(u).clone();
    const steps = act.move ? act.move.steps : [{ anim: act.kind === 'attack' ? 'lunge' : act.kind === 'item' ? 'nod' : 'shake', times: 1 }];
    let dur = Math.max(0.5, steps.reduce((n, s) => n + (s.times || 1) * 0.6, 0));
    if (act.spell && window.SpellEngine) {
      dur = Math.max(dur, ...(act.spell.effects || []).map(e => (Number(e.delay) || 0) + (Number(e.duration) || 0)));
      const at = targets.length ? targets : [u];
      at.forEach(v => SpellEngine.cast(act.spell, { scene: G.scene(), centre: pos(v).clone(), targets: [] }));
      const snd = act.spell.sound || {}; if (snd.tone) window.SoundEngine?.playTone?.({ freq: snd.tone[0], endFreq: snd.tone[1], duration: 0.5, type: 'triangle', gain: 0.1 });
    }
    note(u, act.name, '#c4b5fd');
    S().showTiles('battle-hit', targets.map(v => ({ x: Math.round(pos(v).x), z: Math.round(pos(v).z), y: Math.round(pos(v).y) })), act.friendly ? 0x22c55e : 0xef4444);
    b.act = { u, act, targets, t: 0, dur, steps, from: pos(u).clone(), to: c };
  }
  function apply(a) {
    const { u, act, targets } = a;
    if (!targets.length) note(u, 'No effect', '#cbd5e1');
    for (const v of targets) {
      if (act.kind === 'item') {
        const fx = act.fx; if (fx.hp) { target(v).heal(fx.hp); note(v, '+' + fx.hp, '#4ade80'); } if (fx.mp) { v.mp = Math.min(v.maxMp, v.mp + fx.mp); note(v, '+' + fx.mp + ' MP', '#93c5fd'); }
        if (fx.remstatus) E.remove(target(v), fx.remstatus); if (fx.curePoison) E.remove(target(v), 'poison'); for (const id of E.ids(fx.statuses)) E.add(target(v), id); if (fx.code) E.run(fx.code, target(v));
        continue;
      }
      if (act.kind === 'heal' || (act.friendly && act.power)) { const n = Math.abs(act.power); target(v).heal(n); note(v, '+' + n, '#4ade80'); }
      else if (act.power > 0) {
        const str = E.stat(u.statuses, 'str', act.power), r = B.damage(u, v, act.kind === 'spell' ? act.power : str);
        if (r.miss && act.kind !== 'spell') { note(v, 'Miss', '#cbd5e1'); continue; }
        if (r.miss) r.amount = Math.max(1, act.power - v.def);
        const f = v.kind === 'enemy' ? L.elementFactor(v.e.enemy.def, act.element) : 1, n = Math.max(1, Math.round(r.amount * f));
        v.hp -= n; note(v, (f > 1 ? 'Weak! ' : f < 1 ? 'Resist ' : '') + '-' + n, f > 1 ? '#fde047' : '#f87171');
      }
      const s = act.spell, m = act.move;
      for (const src of [s, m]) if (src && v.hp > 0) { if (src.remstatus) E.remove(target(v), src.remstatus); for (const id of E.ids(src.statuses)) E.add(target(v), id, { turns: src.turns || undefined }); if (src.code) E.run(src.code, target(v), { element: act.element }); }
    }
    if (act.kind === 'item') { InventoryEngine.remove(u.e, act.item, 1); window.UIEngine?.renderHotbar?.(); }
    window.UIEngine?.updateHudStats?.();
  }
  function tickAct(dt) {
    const a = battle.act; a.t += dt;
    let t = a.t, step = a.steps[0]; for (const s of a.steps) { step = s; const len = (s.times || 1) * 0.6; if (t <= len) break; t -= len; }
    if (a.u.kind === 'enemy') EG().anim(a.u.e, step.anim, t % 0.6);
    else { const k = Math.sin(Math.min(1, a.t / a.dur) * Math.PI) * (a.act.kind === 'attack' ? 0.35 : 0); place(a.u, a.from.x + (a.to.x - a.from.x) * k, a.from.y + (a.act.kind === 'attack' ? 0 : k), a.from.z + (a.to.z - a.from.z) * k); }
    if (a.t >= a.dur) { if (a.u.kind === 'enemy') EG().anim(a.u.e, '', 0); else place(a.u, a.from.x, a.from.y, a.from.z); apply(a); S().hideTiles('battle-hit'); finishTurn(a.u, 0.7); }
  }

  // ------------------------------------------------------------------ movement on the tactics grid
  const occupied = (u) => (s) => battle.units.some(v => v !== u && v.hp > 0 && Math.round(pos(v).x) === s.x && Math.round(pos(v).z) === s.z);
  const reachOf = (u) => PathFind.reachable(S().gridBlock, S().spot(u.e), E.skips(u.statuses) ? 0 : Math.max(0, Math.round(E.stat(u.statuses, 'spd', u.move))), { caps: S().capsOf(u.e), blocked: occupied(u) });
  function walkTo(u, node, then) {
    battle.phase = 'walk';
    if (!node || node.path.length < 2) { battle.phase = 'run'; then(); return; }
    S().walk(u.e, node, { path: node.path, speed: 5, done: () => { then(); } });
  }

  // ------------------------------------------------------------------ the computer's turn
  function think(u) {
    const foes = living(other(u.side)), mates = living(u.side);
    if (!foes.length) return null;
    const nearest = () => foes.slice().sort((a, b) => dist(u, a) - dist(u, b))[0];
    const pick = E.confused(u.statuses) ? rnd(battle.units.filter(v => v.hp > 0 && v !== u)) : null;
    const tactics = battle.mode === 'tactics', reach = (act) => !tactics || act.all || dist(u, plan.target || nearest()) <= act.range + u.move;
    const plan = { type: 'wait', target: pick || nearest() };
    if (pick) return Object.assign(plan, { type: 'act', act: attackFor(u), target: pick, anyone: true });
    if (u.kind === 'player') {   // auto: patch yourself up when low, else hit the weakest
      const it = u.hp < u.maxHp * 0.3 && itemsOf(u.e).find(i => CharMenu15.effectsOf(i.id).hp > 0);
      if (it) return { type: 'act', act: itemAction(it), target: u };
      return { type: 'act', act: attackAction(u), target: tactics ? nearest() : foes.slice().sort((a, b) => a.hp - b.hp)[0] };
    }
    const d = u.e.enemy.def, movesOf = (k) => d.moves.map(EG().moveDef).filter(m => m && m.kind === k), hurt = u.hp < u.maxHp;
    const set = (act, tgt) => { plan.type = 'act'; plan.act = act; if (tgt) plan.target = tgt; return true; };
    const heal = () => { const m = movesOf('heal').find(x => u.mp >= x.mpCost); return !!(m && hurt) && set(moveAction(u, m), u); };
    const eat = (id) => { const it = u.items.find(i => i.count > 0 && i.hp > 0 && (!id || i.item === id)); if (!it || !hurt) return false; it.count--; return set({ name: cap(it.item), kind: 'heal', mp: 0, power: it.hp, friendly: true, area: 'single', range: 0 }, u); };
    const spells = () => movesOf('spell').map(m => moveAction(u, m)).filter(a => u.mp >= a.mp && reach(a));
    const host = {
      behaviour: EG().behaviour,
      find: (how) => { plan.target = how === 'weakest' ? foes.slice().sort((a, b) => a.hp - b.hp)[0] : nearest(); return true; },
      say: (s) => note(u, s, '#ffffff'),
      action(verb, args) {
        const a0 = String(args[0] || '').toLowerCase();
        if (verb === 'cure') return a0 === 'spell' ? heal() : a0 === 'item' ? eat() : heal() || eat();
        if (verb === 'useitem') return eat(a0);
        if (verb === 'flee') { plan.type = 'flee'; return true; }
        if (verb === 'wait') return true;
        if (verb === 'approach' || verb === 'wander') { plan.type = 'approach'; return true; }
        if (verb === 'attack') { const m = (a0 && a0 !== 'now' && EG().moveDef(a0)) || movesOf('melee')[0] || L.STRIKE, act = moveAction(u, m); if (a0 === 'now' && !reach(act)) return false; return set(act); }
        if (verb === 'cast' || verb === 'move') {
          if (verb === 'cast' && (!a0 || a0 === 'random')) { const c = spells(); return c.length ? set(rnd(c)) : false; }
          const m = EG().moveDef(L.slug(a0)); if (!m || u.mp < m.mpCost) return false; const act = moveAction(u, m); if (m.kind === 'heal') return hurt && set(act, u); return reach(act) && set(act);
        }
        return false;
      },
      ctx: { p: living('hero')[0] && G.players()[0], enemy: {
        self: (k) => ({ hp: Math.round(u.hp), hppct: Math.round(100 * u.hp / u.maxHp), mp: u.mp, mppct: u.maxMp ? Math.round(100 * u.mp / u.maxMp) : 0, level: d.level, name: d.name, type: d.type, element: d.element, speed: u.spd, attack: u.str, defence: u.def, evasion: u.evasion, turns: u.turns })[k[0]] ??
          (k[0] === 'has' ? (k[1] === 'cure' ? !!(movesOf('heal').some(m => u.mp >= m.mpCost) || u.items.some(i => i.count > 0)) : u.items.some(i => i.count > 0 && i.item === k[2])) : k[0] === 'can' ? (k[1] === 'cast' ? spells().length > 0 : k[1] === 'attack' ? reach(attackFor(u)) : hurt) : 0),
        hero: (k) => about(nearest(), k[0]), target: (k) => about(plan.target, k[0]) } }
    };
    const about = (v, w) => (!v ? 0 : w === 'found' ? 1 : w === 'level' ? (v.kind === 'player' ? levelOf(v.e) : v.level) : w === 'hp' ? v.hp : w === 'hppct' ? Math.round(100 * v.hp / v.maxHp) : w === 'distance' ? Math.round(dist(u, v) * 10) / 10 : 0);
    L.takeTurn(u.e.enemy.behaviours, host);
    return plan;
  }
  const attackFor = (u) => (u.kind === 'player' ? attackAction(u) : moveAction(u, L.STRIKE));
  function computerTurn(u) {
    const plan = think(u); if (!plan) return finishTurn(u, 0.2);
    const act = plan.act, tgt = plan.target;
    const go = () => {
      battle.phase = 'run';
      if (plan.type === 'flee') { if (battle.mode === 'turns') { note(u, 'ran away!', '#fde047'); leave(u); } return finishTurn(u, 0.5); }
      if (plan.type !== 'act') return finishTurn(u, 0.4);
      const cell = { x: Math.round(pos(tgt).x), z: Math.round(pos(tgt).z) };
      if (battle.mode === 'tactics' && act.range && !act.all && dist(u, tgt) > act.range + 0.2) { note(u, 'closes in', '#cbd5e1'); return finishTurn(u, 0.4); }
      perform(u, act, cell, plan.anyone ? [tgt] : hits(u, act, cell));
    };
    if (battle.mode !== 'tactics' || plan.type === 'wait') return go();
    const spots = reachOf(u), from = (n) => Math.hypot(n.x - pos(tgt).x, n.z - pos(tgt).z);
    let best;
    if (plan.type === 'flee') best = spots.slice().sort((a, b) => from(b) - from(a))[0];
    else if (tgt === u) best = null;
    else {
      const range = act ? act.range : 1.5, good = spots.filter(n => from(n) <= range + 0.2 && from(n) > 0.5);
      best = good.length ? good.sort((a, b) => (range > 2 ? from(b) - from(a) : a.cost - b.cost))[0] : spots.filter(n => from(n) > 0.5).sort((a, b) => from(a) - from(b) || a.cost - b.cost)[0];
    }
    walkTo(u, best, go);
  }
  function leave(u) { u.fled = true; battle.units.splice(battle.units.indexOf(u), 1); battle.queue = battle.queue.filter(v => v !== u); if (u.kind === 'enemy') EG().remove(u.e); }

  // ------------------------------------------------------------------ turns
  function beginTurn(u) {
    u.turns = (u.turns || 0) + 1; u.moved = false;
    const skip = E.skips(u.statuses);
    for (const s of u.statuses.slice()) { const d = E.get(s.id); if (d) S().visual(d, u.e); }
    E.turnAll(target(u));
    if (!(u.hp > 0)) return finishTurn(u, 0.6);
    if (skip || E.skips(u.statuses)) { note(u, 'cannot act', '#d8b4fe'); return finishTurn(u, 0.6); }
    if (u.kind === 'player' && !u.auto && !E.confused(u.statuses)) { battle.phase = 'command'; menuMain(u); return; }
    computerTurn(u);
  }
  function finishTurn(u, pause) { B.done(battle, u); battle.act = null; battle.menu = null; battle.phase = 'run'; battle.wait = pause || 0.3; S().hideTiles('battle-move'); S().hideTiles('battle-aim'); drawUI(); }

  // ------------------------------------------------------------------ the player's menu: a list, or a cursor on the map
  function list(title, options, onBack) { battle.menu = { type: 'list', title, options, i: 0, back: onBack }; drawUI(); }
  function menuMain(u) {
    battle.phase = 'command'; S().hideTiles('battle-move'); S().hideTiles('battle-aim');
    const spells = spellsOf(u.e), items = itemsOf(u.e), opts = [];
    if (battle.mode === 'tactics' && !u.moved) opts.push({ label: '👣 Move', run: () => menuMove(u) });
    opts.push({ label: '⚔️ Attack', run: () => menuTarget(u, attackAction(u)) });
    opts.push({ label: '✨ Magic', off: !spells.length, run: () => list('Magic (' + u.mp + ' MP)', spells.map(s => ({ label: s.name + '  ' + (s.mp || 0) + ' MP', off: u.mp < (s.mp || 0), run: () => menuTarget(u, spellAction(s)) })), () => menuMain(u)) });
    opts.push({ label: '🧪 Item', off: !items.length, run: () => list('Item', items.map(i => ({ label: itemName(i.id) + ' ×' + i.n, run: () => menuTarget(u, itemAction(i)) })), () => menuMain(u)) });
    opts.push({ label: '🛡️ Defend', run: () => { u.defending = true; note(u, 'Defend', '#93c5fd'); finishTurn(u, 0.3); } });
    opts.push({ label: '🤖 Auto', run: () => { u.auto = true; battle.phase = 'run'; battle.menu = null; computerTurn(u); } });
    opts.push({ label: '🏃 Flee', run: () => { const f = living('foe'), chance = 0.55 + (u.spd - f.reduce((n, v) => n + v.spd, 0) / f.length) * 0.04; if (Math.random() < chance) end('fled'); else { note(u, "can't get away!", '#f87171'); finishTurn(u, 0.5); } } });
    list(u.name + "'s turn", opts, null);
  }
  function cursor(title, start, cells, onMove, onOk, onBack) { battle.menu = { type: 'cursor', title, at: { x: Math.round(start.x), z: Math.round(start.z) }, cells, onMove, ok: onOk, back: onBack }; onMove(battle.menu.at); drawUI(); }
  function menuMove(u) {
    const spots = reachOf(u);
    S().showTiles('battle-move', spots.map(n => ({ x: n.x, y: n.y, z: n.z })), 0x3b82f6);
    cursor('Move where? (arrows, then confirm)', pos(u), spots, (at) => S().showTiles('battle-aim', [{ x: at.x, z: at.z }], 0xfacc15, pos(u).y),
      (at) => { const n = spots.find(s => s.x === at.x && s.z === at.z); if (!n) return; u.moved = true; battle.menu = null; S().hideTiles('battle-move'); S().hideTiles('battle-aim'); walkTo(u, n, () => { menuMain(u); }); drawUI(); },
      () => menuMain(u));
  }
  function menuTarget(u, act) {
    const color = act.friendly ? 0x22c55e : 0x3b82f6;
    const show = (cell) => {
      const cells = act.all ? living(act.friendly ? u.side : other(u.side)).map(v => ({ x: Math.round(pos(v).x), z: Math.round(pos(v).z) })) : P.cells(act.area, cell.x, cell.z, cell.x - pos(u).x, cell.z - pos(u).z);
      S().showTiles('battle-aim', cells, color, pos(u).y);
    };
    const inRange = (c) => battle.mode !== 'tactics' || act.all || Math.hypot(c.x - pos(u).x, c.z - pos(u).z) <= act.range + 0.2;
    const fire = (cell) => { if (!inRange(cell)) { note(u, 'Out of range', '#f87171'); return; } battle.menu = null; S().hideTiles('battle-aim'); S().hideTiles('battle-move'); perform(u, act, cell, hits(u, act, cell)); drawUI(); };
    const pool = (act.friendly ? living(u.side) : living(other(u.side)));
    const first = pool.slice().sort((a, b) => dist(u, a) - dist(u, b))[0] || u;
    if (battle.mode === 'tactics') {
      const cells = []; if (!act.all) for (let dx = -9; dx <= 9; dx++) for (let dz = -9; dz <= 9; dz++) { const c = { x: Math.round(pos(u).x) + dx, z: Math.round(pos(u).z) + dz }; if (inRange(c)) cells.push(c); }
      if (!act.all) S().showTiles('battle-move', cells, 0x1e3a8a, pos(u).y);
      cursor(act.name + ': pick a tile', pos(first), act.all ? null : cells, show, fire, () => menuMain(u));
    } else {
      const order = pool.length ? pool : [u];
      const cellOf = (v) => ({ x: Math.round(pos(v).x), z: Math.round(pos(v).z) });
      show(cellOf(first));
      battle.menu = { type: 'targets', title: act.name + ': pick a target', list: order, i: Math.max(0, order.indexOf(first)), show: (v) => show(cellOf(v)), ok: (v) => fire(cellOf(v)), back: () => menuMain(u) };
      drawUI();
    }
  }
  function onInput(a) {
    const m = battle && battle.menu; if (!m) return;
    if (a === 'back') { if (m.back) m.back(); return; }
    if (m.type === 'list') {
      const n = m.options.length; if (a === 'up' || a === 'left') m.i = (m.i + n - 1) % n; else if (a === 'down' || a === 'right') m.i = (m.i + 1) % n;
      else if (a === 'ok') { const o = m.options[m.i]; if (o && !o.off) return o.run(); }
    } else if (m.type === 'targets') {
      const n = m.list.length; if (a === 'ok') return m.ok(m.list[m.i]); m.i = (m.i + (a === 'up' || a === 'left' ? n - 1 : 1)) % n; m.show(m.list[m.i]);
    } else {
      if (a === 'ok') return m.ok(m.at);
      const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[a]; if (!d) return;
      let x = m.at.x + d[0], z = m.at.z + d[1];
      if (m.cells) for (let k = 0; k < 6 && !m.cells.some(c => c.x === x && c.z === z); k++) { x += d[0]; z += d[1]; }
      if (!m.cells || m.cells.some(c => c.x === x && c.z === z)) { m.at = { x, z }; m.onMove(m.at); }
    }
    drawUI();
  }

  // ------------------------------------------------------------------ screen
  const el = (tag, style, text) => { const e = document.createElement(tag); if (style) e.style.cssText = style; if (text !== undefined) e.textContent = text; return e; };
  const PANEL = 'background:rgba(15,23,42,.93);border:2px solid #475569;border-radius:12px;padding:10px 12px;pointer-events:auto';
  function buildUI() {
    ui = el('div', 'position:fixed;left:0;right:0;bottom:0;z-index:9990;display:flex;gap:10px;align-items:flex-end;justify-content:space-between;padding:10px;font:13px system-ui;color:#e2e8f0;pointer-events:none');
    ui.id = 'battle-ui'; document.body.appendChild(ui);
    ui.off = S().input.push(onInput); drawUI();
  }
  const bar = (v, max, color, w) => { const o = el('div', 'height:6px;width:' + (w || 110) + 'px;background:#1e293b;border-radius:4px;overflow:hidden'); o.appendChild(el('div', 'height:100%;width:' + Math.max(0, Math.min(100, 100 * v / (max || 1))) + '%;background:' + color)); return o; };
  function drawUI() {
    if (!ui || !battle) return; ui.textContent = '';
    const m = battle.menu, left = el('div', PANEL + ';min-width:220px' + (m ? '' : ';visibility:hidden'));
    if (m) {
      left.appendChild(el('div', 'font-weight:700;color:#fbbf24;margin-bottom:6px', m.title));
      if (m.type === 'list') m.options.forEach((o, i) => { const b = el('div', 'padding:4px 8px;border-radius:6px;cursor:pointer;' + (i === m.i ? 'background:#2563eb;' : '') + (o.off ? 'opacity:.4' : ''), o.label); b.dataset.battle = o.label; b.onclick = () => { m.i = i; onInput('ok'); }; left.appendChild(b); });
      else if (m.type === 'targets') m.list.forEach((v, i) => { const b = el('div', 'padding:4px 8px;border-radius:6px;cursor:pointer;' + (i === m.i ? 'background:#2563eb' : ''), v.name + '  ' + Math.round(v.hp) + ' HP'); b.onclick = () => { m.i = i; onInput('ok'); }; left.appendChild(b); });
      else { const pad = el('div', 'display:grid;grid-template-columns:repeat(3,44px);gap:4px'); for (const [t, a] of [['', ''], ['▲', 'up'], ['', ''], ['◀', 'left'], ['OK', 'ok'], ['▶', 'right'], ['✕', 'back'], ['▼', 'down'], ['', '']]) { const b = el('button', 'height:34px;border-radius:6px;border:1px solid #64748b;background:#1e293b;color:#e2e8f0;' + (a ? 'cursor:pointer' : 'visibility:hidden'), t); b.onclick = () => onInput(a); pad.appendChild(b); } left.appendChild(pad); }
    }
    const right = el('div', PANEL);
    for (const side of ['foe', 'hero']) for (const u of battle.units.filter(v => v.side === side)) {
      const row = el('div', 'display:flex;gap:10px;align-items:center;margin:2px 0;' + (battle.acting === u ? 'color:#fde047' : side === 'foe' ? 'color:#fca5a5' : ''));
      row.appendChild(el('div', 'width:130px;white-space:nowrap;overflow:hidden', (u.hp > 0 ? '' : '✖ ') + u.name + ' ' + u.statuses.map(s => (E.get(s.id) || {}).icon || '').join('')));
      const hp = el('div'); hp.appendChild(el('div', 'font-size:11px', 'HP ' + Math.max(0, Math.round(u.hp)) + '/' + u.maxHp + (side === 'hero' ? '  MP ' + u.mp : ''))); hp.appendChild(bar(u.hp, u.maxHp, side === 'foe' ? '#ef4444' : '#22c55e')); row.appendChild(hp);
      const w = bar(u.meter, 100, '#38bdf8', 60); w.className = 'atb'; w.unit = u; row.appendChild(w);
      right.appendChild(row);
    }
    ui.appendChild(left); ui.appendChild(right);
  }
  const drawMeters = () => ui && ui.querySelectorAll('.atb').forEach(w => { w.firstChild.style.width = Math.min(100, w.unit.meter) + '%'; });

  // ------------------------------------------------------------------ the end
  function end(how) {
    const b = battle; if (!b) return;
    const lines = [], won = how === 'win', heroes = b.exp0;
    const beaten = b.units.filter(u => u.side === 'foe' && u.hp <= 0);
    if (won) {
      const exp = beaten.reduce((n, u) => n + u.e.enemy.def.exp, 0), loot = {};
      for (const u of beaten) for (const l of L.rollLoot(u.e.enemy.def)) loot[l.item] = (loot[l.item] || 0) + l.count;
      const first = heroes[0].u.e;
      for (const [id, n] of Object.entries(loot)) { window.InventoryEngine?.add(first, id, n); lines.push('🎁 ' + n + ' × ' + itemName(id)); }
      if (!Object.keys(loot).length) lines.push('No items this time');
      lines.push('⭐ ' + exp + ' EXP each');
      for (const h of heroes) if (window.CharMenu15 && CharMenu15.S) CharMenu15.S(h.u.e).exp += exp;
      for (const u of beaten) window.GlobalQuests?.event(first, 'defeat', u.e.enemy.id);
    }
    for (const h of heroes) {
      const p = h.u.e, now = levelOf(p);
      if (how === 'lose') p.hp = Math.round(maxHpOf(p) / 2); else if (h.u.ko) p.hp = 1;
      const parts = [h.u.name + ':'];
      if (now > h.level) parts.push('LEVEL UP ' + h.level + ' → ' + now);
      parts.push('HP ' + h.hp + ' → ' + Math.round(p.hp), 'MP ' + Math.floor(h.mp) + ' → ' + Math.floor(p.mp));
      if (h.u.statuses.length) parts.push(h.u.statuses.map(s => (E.get(s.id) || {}).name).join(', '));
      lines.push(parts.join('   '));
    }
    for (const u of b.units) {
      if (u.kind === 'enemy') {
        const s = u.e.enemy; s.inBattle = false; s.anim = 0; EG().anim(u.e, '', 0);
        if (s.source === 'ally') { EG().remove(u.e); continue; }
        if (u.hp > 0) { s.noReward = false; place(u, u.home.x, u.home.y, u.home.z); s.cool = 2; s.calm = 8; if (how === 'lose') { u.hp = u.maxHp; u.statuses.length = 0; } }
      } else place(u, u.home.x, u.home.y, u.home.z);
      S().stopWalk(u.e);
    }
    battle = null; if (ui) { ui.off(); ui.remove(); ui = null; }
    for (const id of ['battle-hit', 'battle-move', 'battle-aim']) S().hideTiles(id);
    showResults(won ? '🏆 Victory!' : how === 'lose' ? '💀 Defeated' : '🏃 Escaped', lines, true);
    window.UIEngine?.updateHudStats?.(); S().persist();
  }
  function showResults(title, lines, blocking) {
    closeResults();
    const box = el('div', 'position:fixed;z-index:9991;color:#e2e8f0;font:14px system-ui;' + PANEL + ';' + (blocking ? 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(520px,92vw)' : 'right:12px;top:70px;max-width:320px')); box.id = 'battle-results';
    box.appendChild(el('div', 'font-size:19px;font-weight:800;color:#fbbf24;margin-bottom:8px', title));
    lines.forEach(t => box.appendChild(el('div', 'margin:3px 0', t)));
    document.body.appendChild(box); results = box;
    if (blocking) {
      const b = el('button', 'margin-top:10px;width:100%;padding:8px;border-radius:8px;border:0;background:#2563eb;color:#fff;font-weight:700;cursor:pointer', 'Continue'); box.appendChild(b);
      let off = S().input.push((a) => { if (a === 'ok' || a === 'back') close(); });
      const close = () => { if (!off) return; off(); off = null; closeResults(); S().freeze(false); }; b.onclick = close; box.close = close;
    } else box.timer = setTimeout(closeResults, 5000);
  }
  function closeResults() { if (results) { clearTimeout(results.timer); results.remove(); results = null; } }

  // ------------------------------------------------------------------ real time: a short summary once the fighting stops
  function noteKill(def, loot, exp) { kills.push({ name: def.name, loot, exp }); calm = 2; }
  function summary(dt) {
    if (!kills.length) return;
    if (EG().enemies().some(a => a.enemy.aggro > 0 && !a.enemy.dead)) { calm = 2; return; }
    calm -= dt; if (calm > 0) return;
    const loot = {}; let exp = 0; for (const k of kills) { exp += k.exp; for (const l of k.loot) loot[l.item] = (loot[l.item] || 0) + l.count; }
    showResults('⚔️ Battle over', ['Defeated: ' + kills.map(k => k.name).join(', '), '⭐ ' + exp + ' EXP'].concat(Object.entries(loot).map(([id, n]) => '🎁 ' + n + ' × ' + itemName(id))), false);
    kills.length = 0;
  }

  // ------------------------------------------------------------------ per frame
  function tick(dt, playing) {
    if (!G) return;
    if (!playing) { if (battle) { end('fled'); closeResults(); S().freeze(false); } return; }
    summary(dt);
    const b = battle; if (!b) return;
    for (const p of G.players()) p.uiOpen = true;
    const out = B.outcome(b);
    if (out && b.phase !== 'anim') { if (b.wait > 0) { b.wait -= dt; return; } return end(out); }
    if (b.phase === 'anim') return tickAct(dt);
    if (b.phase !== 'run') return;
    if (b.wait > 0) { b.wait -= dt; return; }
    B.fill(b, dt); drawMeters();
    const u = B.next(b); if (u) { drawUI(); beginTurn(u); }
  }

  // ------------------------------------------------------------------ an enemy that fights in turns calls everyone near it
  function engage(a) {
    const mode = a.enemy.def.battle; if (battle || !mode || a.enemy.calm > 0) return false;
    return start(EG().enemies().filter(o => o.enemy.def.battle && Math.hypot(o.pos.x - a.pos.x, o.pos.z - a.pos.z) <= 7), mode);
  }
  if (window.QLang) QLang.registerNamespace('battle', {
    category: 'story', doc: 'Battles: "battle start <enemy> [<enemy> ...] [turns|tactics]", "battle ally <enemy>" (joins your side), "battle dismiss <enemy>", "battle active".',
    usage: ['battle start <id> ... [turns|tactics]', 'battle ally <id>', 'battle dismiss <id>', 'battle active'], examples: ['battle start grumpy_ram ember_cow turns', 'battle ally pond_sprite'], queryWords: ['active'],
    query: () => (battle ? 1 : 0),
    command(a, op, v, ctx) {
      const w = String(a[0]).toLowerCase(), rest = a.slice(1).map(x => String(x).toLowerCase());
      if (w === 'ally' || w === 'dismiss') { const l = S().bag('party', []); const i = l.indexOf(rest[0]); if (w === 'ally' && i < 0 && EG().def(rest[0])) l.push(rest[0]); if (w === 'dismiss' && i >= 0) l.splice(i, 1); S().persist(); return 1; }
      if (w !== 'start') return 0;
      const mode = rest.find(x => x === 'turns' || x === 'tactics'), ids = rest.filter(x => x !== 'turns' && x !== 'tactics'), p = (ctx && ctx.p) || G.players()[0];
      const foes = ids.map((id, i) => EG().spawn(id, [{ x: p.pos.x + Math.sin(p.yaw || 0) * 5 + i * 1.5, z: p.pos.z + Math.cos(p.yaw || 0) * 5 }], { spawned: true })).filter(Boolean);
      return start(foes, mode || (foes[0] && foes[0].enemy.def.battle) || 'turns') ? 1 : 0;
    }
  });

  window.BattleGame = {
    init(env) { G = env; }, start, engage, tick, noteKill, active: () => !!battle, state: () => battle, camera: () => battle && battle.cam, choose: onInput, spellsOf, end
  };
})();
