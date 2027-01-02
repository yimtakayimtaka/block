/* Boss rules with no drawing: move types, data clean-up, the order moves happen in, stages, damage windows and end conditions.
 * The game side is js/boss/engine.js, the editor js/boss/editor.js, tests tools/test-boss.js. */
(function () {
  'use strict';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const num = (v, d, min, max) => { v = Number(v); if (v === null || !isFinite(v)) v = d; return Math.max(min === undefined ? -1e9 : min, Math.min(max === undefined ? 1e9 : max, v)); };
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

  // when can the boss be hurt
  const HURT = { none: 'Never', any: 'From anywhere', back: 'Only from behind', front: 'Only from the front', top: 'Only from above (or jumping on)', backtop: 'From behind or above', stomp: 'Only by jumping on' };

  // field: [label, default, min, max, step]
  const dmg = (d) => ['Damage', d, 0, 200, 1];
  const MOVES = {
    charge: { label: 'Charge forward', icon: '🐂', dodge: 'Strafe out of the line', warn: 1.2, warnAnim: 'shake', recover: 0.6,
      fields: { distance: ['Tiles', 6, 1, 30, 1], speed: ['Speed', 12, 2, 30, 1], width: ['Width', 1.6, 0.6, 6, 0.2], damage: dmg(25) } },
    spin: { label: 'Spin attack', icon: '🌀', dodge: 'Duck (crouch)', warn: 0.8, warnAnim: 'shake', recover: 0.5,
      fields: { radius: ['Reach', 2.5, 1, 10, 0.5], duration: ['Lasts (s)', 1.2, 0.3, 10, 0.1], damage: dmg(20) } },
    blast: { label: 'Blast around', icon: '💥', dodge: 'Get out of the circle', warn: 1.3, warnAnim: 'flash', recover: 0.6,
      fields: { radius: ['Radius', 3.5, 1, 14, 0.5], damage: dmg(30) } },
    ripple: { label: 'Ground ripple', icon: '〰️', dodge: 'Jump over it', warn: 1.0, warnAnim: 'hop', recover: 0.6,
      fields: { radius: ['Reaches (tiles)', 9, 2, 30, 1], speed: ['Ripple speed', 6, 1, 20, 0.5], damage: dmg(20) } },
    chase: { label: 'Chase', icon: '🏃', dodge: 'Outrun or side-step it', warn: 0.8, warnAnim: 'hop', recover: 0.8,
      fields: { duration: ['Lasts (s)', 4, 1, 30, 0.5], speed: ['Speed', 3.6, 0.5, 12, 0.2], damage: dmg(20) } },
    throw: { label: 'Throw straight', icon: '🪨', dodge: 'Jump or side-step', warn: 0.8, warnAnim: 'nod', recover: 0.5,
      fields: { count: ['How many', 1, 1, 12, 1], gap: ['Time between (s)', 0.7, 0.2, 5, 0.1], speed: ['Speed', 9, 2, 30, 1], damage: dmg(20) }, text: { item: ['Object (tile or item id)', 'stone'] } },
    lob: { label: 'Lob (lands and explodes)', icon: '☄️', dodge: 'Leave the red circle', warn: 0.8, warnAnim: 'nod', recover: 0.6,
      fields: { count: ['How many', 1, 1, 12, 1], gap: ['Time between (s)', 0.6, 0.1, 5, 0.1], flight: ['Time in the air (s)', 1.3, 0.4, 5, 0.1], radius: ['Blast radius', 2.2, 0.5, 10, 0.5], damage: dmg(25) }, text: { item: ['Object (tile or item id)', 'stone'] } },
    zone: { label: 'Marked spell', icon: '🎯', dodge: 'Leave the marked floor', warn: 1.5, warnAnim: 'flash', recover: 0.6,
      fields: { areas: ['Areas at once', 1, 1, 12, 1], radius: ['Radius', 2, 0.5, 10, 0.5], damage: dmg(25) }, text: { spell: ['Spell', 'fire'] }, choices: { aim: ['Aimed at', 'player', { player: 'The players', random: 'Random places near', self: 'The boss', ring: 'A ring round the boss' }] } },
    fall: { label: 'Fall back and get stuck', icon: '⤵️', warn: 0.3, warnAnim: 'hop', recover: 0.6, actHurt: 'stomp',
      fields: { retreat: ['Tiles back', 2, 0, 10, 1], duration: ['Stuck for (s)', 4, 0.5, 30, 0.5] } },
    tired: { label: 'Tired', icon: '😮‍💨', warn: 0, warnAnim: 'nod', recover: 0.3, actHurt: 'any',
      fields: { duration: ['Lasts (s)', 3, 0.5, 60, 0.5] } },
    guard: { label: 'Guard and watch', icon: '🛡️', warn: 0, warnAnim: 'shake', recover: 0,
      fields: { duration: ['Lasts (s)', 2, 0.5, 30, 0.5], turn: ['Turn speed', 4, 0.5, 20, 0.5] } },
    wait: { label: 'Wait / taunt', icon: '⏳', warn: 0, warnAnim: 'nod', recover: 0,
      fields: { duration: ['Lasts (s)', 1, 0.1, 60, 0.1] } },
    smash: { label: 'Smash a block nearby', icon: '🔨', warn: 0.8, warnAnim: 'lunge', recover: 0.5,
      fields: { radius: ['Looks within', 6, 1, 30, 1], size: ['Smashes radius', 1, 0, 4, 1], damage: dmg(15) }, text: { tile: ['Tile name (empty = anything breakable)', ''] } },
    grab: { label: 'Pick up and throw a block', icon: '📦', dodge: 'Leave the red circle', warn: 1.0, warnAnim: 'lunge', recover: 0.6,
      fields: { reach: ['Looks within', 10, 1, 30, 1], flight: ['Time in the air (s)', 1.2, 0.4, 5, 0.1], radius: ['Blast radius', 2, 0.5, 8, 0.5], damage: dmg(30) }, text: { tile: ['Tile name', 'crate'] } },
    rings: { label: 'Wall rings (find the gap)', icon: '⭕', dodge: 'Go through the gap (no jumping or ducking)', warn: 1.4, warnAnim: 'flash', recover: 0.8, actHurt: 'any',
      fields: { count: ['How many rings', 3, 1, 8, 1], gap: ['Time between rings (s)', 1.4, 0.3, 6, 0.1], radius: ['Reaches (tiles)', 13, 3, 30, 1], speed: ['Ring speed', 3.5, 1, 14, 0.5], opening: ['Opening size (degrees)', 70, 12, 180, 2], turn: ['Next opening is turned by (degrees)', 130, -180, 180, 5], spin: ['Openings rotate (degrees / s)', 0, -90, 90, 5], start: ['First opening (degrees)', 90, -180, 180, 5], damage: dmg(20) },
      text: { angles: ['Or list each opening (degrees, e.g. 0, 140, -100)', ''], sizes: ['Each opening size (optional, e.g. 80, 60, 40)', ''] }, choices: { from: ['0 degrees is', 'player', { player: 'towards the player', boss: 'the way the boss faces', world: 'fixed on the map' }] } },
    blowback: { label: 'Blow the player away (no damage)', icon: '🌪️', warn: 0.6, warnAnim: 'spin', recover: 0.4,
      fields: { radius: ['Catches within', 8, 1, 30, 1], distance: ['Moves them (tiles)', 7, 1, 25, 1], speed: ['Push speed', 14, 4, 30, 1], x: ['Spot X from the boss start', 0, -30, 30, 1], z: ['Spot Z from the boss start', 8, -30, 30, 1] }, choices: { mode: ['Move them', 'away', { away: 'Away from the boss', toward: 'Towards the boss', spot: 'To a set spot' }] } },
    home: { label: 'Go back to its spot', icon: '↩️', warn: 0, warnAnim: 'nod', recover: 0.2,
      fields: { speed: ['Speed', 7, 1, 30, 1], duration: ['At most (s)', 3, 0.3, 20, 0.5] } },
    seal: { label: 'Block the player\'s abilities', icon: '🔒', warn: 0.6, warnAnim: 'flash', recover: 0.3,
      fields: { lasts: ['Blocked for (s)', 8, 1, 120, 1] }, text: { abilities: ['Abilities (jump doublejump dodge groundpound dive sprint climb swim lockon)', 'doublejump'] } },
    signal: { label: 'Command the other parts', icon: '📣', warn: 0, warnAnim: 'nod', recover: 0.2,
      fields: { duration: ['Lasts (s)', 0.5, 0.1, 30, 0.1] }, text: { part: ['Which part (boss id, empty = all)', ''], pattern: ['Pattern for them to run (with "run")', ''] }, choices: { order: ['Order', 'run', { run: 'Run a pattern', hide: 'Hide (cannot be hit)', show: 'Come out again', faint: 'Faint' }] } },
    burn: { label: 'Set something alight', icon: '🔥', dodge: 'Keep away from it', warn: 1.2, warnAnim: 'flash', recover: 0.5,
      fields: { reach: ['Looks within', 12, 1, 30, 1], radius: ['Fire radius', 2, 0.5, 8, 0.5], damage: dmg(20) }, text: { spell: ['Spell', 'fire'] } }
  };
  const ELEMENTS = ['fire', 'water', 'ice', 'wind', 'earth'];
  // what sets a reaction off
  const REACT_ON = { hit: 'Damaged', fire: 'Hit by fire', water: 'Hit by water', ice: 'Hit by ice', wind: 'Hit by wind', earth: 'Hit by earth', pound: 'Ground pounded' };
  function normReaction(r) {
    r = r || {};
    return { on: REACT_ON[r.on] ? r.on : 'hit', count: Math.round(num(r.count, 1, 1, 50)), within: num(r.within, 8, 0.5, 120), faint: num(r.faint, 0, 0, 60), run: slug(r.run), parts: String(r.parts || ''), cooldown: num(r.cooldown, 3, 0, 120), say: String(r.say || '') };
  }
  const normPart = (p) => ({ id: slug(p && p.id), x: num(p && p.x, 0, -40, 40), z: num(p && p.z, 0, -40, 40) });
  // ring openings, as bearings in radians (0 = +z). base = where 0 degrees points
  function ringOpenings(m, base) {
    const list = (s) => String(s || '').split(/[\s,;]+/).map(Number).filter((v) => isFinite(v)), angles = String(m.angles || '').trim() ? list(m.angles) : [], sizes = String(m.sizes || '').trim() ? list(m.sizes) : [];
    const out = [];
    for (let i = 0; i < m.count; i++) out.push({ at: base + (angles.length ? angles[i % angles.length] : m.start + m.turn * i) * Math.PI / 180, size: Math.max(12, Math.min(180, sizes.length ? sizes[i % sizes.length] : m.opening)) * Math.PI / 180 });
    return out;
  }
  // is bearing a inside the opening?  margin (radians) allows for the player's own width
  function inOpening(a, at, size, margin) { const d = a - at; return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) <= Math.max(0, size / 2 - (margin || 0)); }

  const WARN_ANIMS = ['shake', 'flash', 'hop', 'spin', 'nod', 'lunge', 'turn', 'none'];

  function normMove(m) {
    m = m || {};
    if (m.type === 'pattern') return { type: 'pattern', id: slug(m.id), times: Math.round(num(m.times, 1, 1, 50)) };
    const type = MOVES[m.type] ? m.type : 'wait', T = MOVES[type], out = { type };
    out.times = Math.round(num(m.times, 1, 1, 50));
    out.warn = num(m.warn, T.warn, 0, 30); out.recover = num(m.recover, T.recover, 0, 30);
    out.warnAnim = m.warnAnim || T.warnAnim;
    out.hurtWarn = HURT[m.hurtWarn] ? m.hurtWarn : 'none';
    out.hurtAct = HURT[m.hurtAct] ? m.hurtAct : T.actHurt || 'none';
    out.hurtRecover = HURT[m.hurtRecover] ? m.hurtRecover : 'none';
    out.say = String(m.say || '');
    for (const k in T.fields) { const f = T.fields[k]; out[k] = num(m[k], f[1], f[2], f[3]); }
    for (const k in T.text || {}) out[k] = m[k] === undefined ? T.text[k][1] : String(m[k]);
    for (const k in T.choices || {}) out[k] = T.choices[k][2][m[k]] ? m[k] : T.choices[k][1];
    return out;
  }
  const normPattern = (p, i) => ({ id: slug(p && p.id) || 'pattern_' + (i + 1), name: (p && p.name) || 'Pattern ' + (i + 1), steps: ((p && p.steps) || []).map(normMove) });
  function normStage(s, i) {
    s = s || {}; const u = s.until || {};
    return {
      name: s.name || 'Stage ' + (i + 1), order: s.order === 'random' ? 'random' : 'sequence',
      patterns: (s.patterns || []).map(x => (typeof x === 'string' ? { id: slug(x), times: 1 } : { id: slug(x.id), times: Math.round(num(x.times, 1, 1, 50)) })),
      until: { hpBelow: num(u.hpBelow, 0, 0, 100), time: num(u.time, 0, 0, 3600), loops: Math.round(num(u.loops, 0, 0, 100)) },
      speed: num(s.speed, 1, 0.25, 4), power: num(s.power, 1, 0, 10),
      model: s.model || '', scale: num(s.scale, 0, 0, 8), scene: s.scene || '', say: s.say || ''
    };
  }
  function normBoss(b) {
    b = b || {}; const e = b.end || {};
    const patterns = (b.patterns || []).map(normPattern);
    const stages = (b.stages && b.stages.length ? b.stages : [{}]).map(normStage);
    return {
      id: slug(b.id) || 'boss', name: b.name || 'Boss', model: b.model || 'sheep', scale: num(b.scale, 2, 0.3, 8), hp: num(b.hp, 200, 1, 100000),
      stompDamage: num(b.stompDamage, 20, 0, 1000), contact: num(b.contact, 0, 0, 200), arena: b.arena === undefined ? 'boss_arena' : String(b.arena),
      talk: b.talk || '', introScene: b.introScene || '', winScene: b.winScene || '', loseScene: b.loseScene || '', winCode: b.winCode || '', loseCode: b.loseCode || '',
      stationary: !!b.stationary, blocks: String(b.blocks || ''), reactions: (b.reactions || []).map(normReaction), parts: (b.parts || []).map(normPart).filter((p) => p.id),
      lives: Math.round(num(b.lives, 0, 0, 99)), end: { hpPct: num(e.hpPct, 0, 0, 99), time: num(e.time, 0, 0, 3600) },
      exp: Math.round(num(b.exp, 100, 0, 99999)), patterns, stages
    };
  }
  const normData = (d) => ({ version: 1, bosses: ((d && d.bosses) || []).map(normBoss) });

  // things that would stop a fight working
  function problems(b) {
    const out = [], ids = new Set(b.patterns.map(p => p.id));
    for (const p of b.patterns) for (const s of p.steps) if (s.type === 'pattern' && !ids.has(s.id)) out.push('Pattern "' + p.name + '" uses a missing pattern "' + s.id + '"');
    b.stages.forEach((s) => {
      for (const r of s.patterns) if (!ids.has(r.id)) out.push('Stage "' + s.name + '" uses a missing pattern "' + r.id + '"');
      if (!s.patterns.some(r => expand(b, r.id).length)) out.push('Stage "' + s.name + '" has no moves');
    });
    const can = b.patterns.some(p => p.steps.some(m => m.type !== 'pattern' && (m.hurtWarn !== 'none' || m.hurtAct !== 'none' || m.hurtRecover !== 'none')));
    if (!can) out.push('No move lets the boss be damaged, so it cannot be defeated');
    return out;
  }

  // problems that need the other bosses to see
  function partProblems(b, all) {
    const out = [];
    for (const p of b.parts) { const d = all.find((x) => x.id === p.id); if (!d) out.push('Part "' + p.id + '" is not a saved boss'); else if (d.id === b.id) out.push('A boss cannot be a part of itself'); }
    return out;
  }

  // a pattern as a flat list of moves (patterns inside patterns unrolled, loops in them ignored)
  function expand(b, id, times, seen) {
    const p = b.patterns.find(x => x.id === id); seen = seen || [];
    if (!p || seen.includes(id)) return [];
    const once = [];
    for (const s of p.steps) {
      if (s.type === 'pattern') once.push(...expand(b, s.id, s.times, seen.concat(id)));
      else for (let i = 0; i < s.times; i++) once.push(s);
    }
    const out = []; for (let i = 0; i < (times || 1); i++) out.push(...once);
    return out;
  }

  // can this hit count?  ctx: { dot (boss facing . direction to attacker, 1 = in front), above, stomp }
  function canHurt(rule, c) {
    c = c || {};
    if (rule === 'any') return true;
    if (rule === 'back') return !c.stomp && c.dot < -0.3;
    if (rule === 'front') return !c.stomp && c.dot > 0.3;
    if (rule === 'top') return !!(c.above || c.stomp);
    if (rule === 'backtop') return !!(c.above || c.stomp || c.dot < -0.3);
    if (rule === 'stomp') return !!c.stomp;
    return false;
  }

  // how long the attack part of a move takes (seconds) before any speed-up
  function actTime(m) {
    if (m.type === 'charge') return m.distance / m.speed;
    if (m.type === 'ripple') return m.radius / m.speed;
    if (m.type === 'blast') return 0.4;
    if (m.type === 'zone' || m.type === 'burn') return 0.9;
    if (m.type === 'smash') return 0.4;
    if (m.type === 'throw') return (m.count - 1) * m.gap + 1.6;
    if (m.type === 'lob') return (m.count - 1) * m.gap + m.flight + 0.2;
    if (m.type === 'grab') return m.flight + 0.2;
    if (m.type === 'rings') return (m.count - 1) * m.gap + m.radius / m.speed;
    if (m.type === 'blowback') return Math.min(2.5, m.distance / m.speed + 0.3);
    if (m.type === 'seal') return 0.4;
    return m.duration || 0.5;
  }

  /* The fight as a clock. tick(dt, hpPct) returns events:
   *   {e:'stage', index, stage}  {e:'move', move}  {e:'phase', phase:'warn'|'act'|'recover', move}  {e:'end', result:'condition'} */
  class Brain {
    constructor(boss, tune, rand) {
      this.b = boss; this.tune = Object.assign({ speed: 1, warn: 1, tired: 1 }, tune); this.rand = rand || Math.random;
      this.time = 0; this.stageIndex = -1; this.queue = []; this.move = null; this.phase = ''; this.t = 0; this.len = 0; this.done = false;
    }
    get stage() { return this.b.stages[this.stageIndex]; }
    speed() { return (this.stage ? this.stage.speed : 1) * this.tune.speed; }
    hurtRule() { const m = this.move; return !m ? 'none' : this.phase === 'warn' ? m.hurtWarn : this.phase === 'act' ? m.hurtAct : m.hurtRecover; }
    enter(i, out) { this.stageIndex = i; this.stageTime = 0; this.loops = 0; this.queue = []; this.move = null; this.first = true; out.push({ e: 'stage', index: i, stage: this.b.stages[i] }); }
    fill() {
      const s = this.stage, refs = s.patterns.slice();
      if (!this.first) this.loops++;
      this.first = false;
      if (s.order === 'random') for (let i = refs.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [refs[i], refs[j]] = [refs[j], refs[i]]; }
      for (const r of refs) this.queue.push(...expand(this.b, r.id, r.times));
    }
    // has the current stage's condition been met?  (checked between moves)
    stageOver(hpPct) {
      const u = this.stage.until;
      return (u.hpBelow > 0 && hpPct <= u.hpBelow) || (u.time > 0 && this.stageTime >= u.time) || (u.loops > 0 && !this.queue.length && !this.first && this.loops + 1 >= u.loops);
    }
    length(phase) {
      const m = this.move, sp = this.speed();
      if (phase === 'warn') return m.warn * this.tune.warn / sp;
      if (phase === 'recover') return m.recover / sp;
      if (m.type === 'tired' || m.type === 'fall') return m.duration * this.tune.tired;
      if (m.type === 'guard' || m.type === 'wait' || m.type === 'spin' || m.type === 'chase') return actTime(m);
      return actTime(m) / sp;
    }
    setPhase(phase, out) { this.phase = phase; this.t = 0; this.len = this.length(phase); out.push({ e: 'phase', phase, move: this.move }); }
    next(hpPct, out) {
      for (let guard = 0; guard < 8; guard++) {
        if (this.stageIndex < 0) this.enter(0, out);
        if (this.stageOver(hpPct)) {
          if (this.stageIndex + 1 < this.b.stages.length) { this.enter(this.stageIndex + 1, out); return; }   // the new stage starts on the next tick (after any scene)
          this.done = true; out.push({ e: 'end', result: 'condition' }); return;
        }
        if (!this.queue.length) { this.fill(); if (!this.queue.length) return; }
        this.move = this.queue.shift(); out.push({ e: 'move', move: this.move });
        this.setPhase(this.move.warn > 0 ? 'warn' : 'act', out); return;
      }
    }
    // drop what it is doing and run a pattern next (a reaction, or an order from another part)
    interrupt(id) {
      const list = expand(this.b, id); if (!list.length) return false;
      if (this.stageIndex < 0) this.enter(0, []);
      this.move = null; this.queue = list.concat(this.queue); return true;
    }
    // end the current move now (a charge that hit a wall, a chase that is over)
    finishPhase() { this.t = this.len; }
    tick(dt, hpPct) {
      const out = []; if (this.done) return out;
      this.time += dt; if (this.stageIndex >= 0) this.stageTime += dt;
      const end = this.b.end;
      if ((end.hpPct > 0 && hpPct <= end.hpPct) || (end.time > 0 && this.time >= end.time)) { this.done = true; out.push({ e: 'end', result: 'condition' }); return out; }
      if (!this.move) { this.next(hpPct, out); return out; }
      this.t += dt;
      while (this.move && this.t >= this.len) {
        const over = this.t - this.len;
        if (this.phase === 'warn') this.setPhase('act', out);
        else if (this.phase === 'act' && this.move.recover > 0) this.setPhase('recover', out);
        else { this.move = null; out.push({ e: 'phase', phase: 'done' }); break; }
        this.t = over; break;
      }
      return out;
    }
    skipTo(i) { const out = []; this.done = false; this.enter(Math.max(0, Math.min(this.b.stages.length - 1, i)), out); return out; }
  }

  const api = { ELEMENTS, REACT_ON, normReaction, normPart, partProblems, ringOpenings, inOpening, HURT, MOVES, WARN_ANIMS, normMove, normPattern, normStage, normBoss, normData, problems, expand, canHurt, actTime, Brain, slug, clone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.BossModel = api;
})();
