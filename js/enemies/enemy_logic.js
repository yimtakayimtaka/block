/* Enemy logic - no game code here, so tools/test-enemies.js runs it in Node.
 *
 * A BEHAVIOUR is a small script, one line each, read top to bottom when the enemy takes a turn.
 *   // comment            :label  (or <label>)          jump label            skip 2
 *   if <query> then <line> [else <line>]                 use <behaviour>       become <behaviour>
 *   next  (go to the enemy's next behaviour)             exit  (end the turn)
 * Action lines end the turn when they work and are passed over when they cannot (no MP, no target, full HP ...):
 *   attack [move]   attack now [move]   cast random | cast <move>   move <move>   cure [spell|item]   use item <id>
 *   flee   approach   wander   wait <seconds>
 * Steps that never end the turn:  find [nearest|weakest]   say "text"   and any query code (var n = 1, n += 1 ...).
 * Queries:  self hp|hppct|mp|mppct|level|speed|attack|defence|evasion|name|type|element|turns ; self has cure ; self has item <id> ;
 *           self can attack|cast|cure ;  hero level|hp|hppct|distance ;  target found|distance|hp|hppct|level
 */
(function () {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const Q = node ? require('../qlang/core.js') : window.QLang;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const num = (v, d) => { const f = Number(v); return isFinite(f) && v !== '' && v !== null && v !== undefined ? f : d; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item';
  const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(/[,\s]+/).filter(Boolean) : []);

  const ELEMENTS = ['', 'fire', 'water', 'ice', 'wind', 'earth', 'thunder', 'holy', 'dark'];
  const STATS = { hp: 40, mp: 20, speed: 8, attack: 8, defence: 1, evasion: 5 };
  const PROC_ANIMS = ['turn', 'shake', 'hop', 'lunge', 'spin', 'nod', 'sink', 'flash'];   // work on any model, also tiles

  // ------------------------------------------------------------------ data
  function normEnemy(e) {
    e = e || {}; const s = e.stats || {};
    const stats = {}; for (const k in STATS) stats[k] = num(s[k], STATS[k]);
    stats.hp = Math.max(1, stats.hp); stats.evasion = clamp(stats.evasion, 0, 90);
    return {
      id: slug(e.id || e.name), name: String(e.name || e.id || 'Enemy'), desc: String(e.desc || e.description || ''), model: String(e.model || 'sheep'), scale: clamp(num(e.scale, 1), 0.2, 6),
      type: String(e.type || 'beast'), level: Math.max(1, Math.round(num(e.level, 1))), exp: Math.max(0, Math.round(num(e.exp, 10))),
      element: String(e.element || '').toLowerCase(), weak: list(e.weak || e.weakness).map(x => String(x).toLowerCase()), resist: list(e.resist).map(x => String(x).toLowerCase()),
      stats, moves: list(e.moves), behaviours: list(e.behaviours || e.behaviors),
      loot: (e.loot || []).filter(l => l && l.item).map(l => ({ item: String(l.item), count: Math.max(1, Math.round(num(l.count, 1))), chance: clamp(num(l.chance, 100), 0, 100) })),
      items: (e.items || []).filter(l => l && l.item).map(l => ({ item: String(l.item), count: Math.max(0, Math.round(num(l.count, 1))), hp: Math.max(0, num(l.hp, 30)) })),
      anims: Object.assign({ idle: '', walk: '', hurt: 'flash', die: 'sink' }, e.anims || {}),
      battle: ['turns', 'tactics'].includes(e.battle) ? e.battle : '', move: Math.max(1, Math.round(num(e.move, 4))), jump: Math.max(0, num(e.jump, 1)), swim: !!e.swim, climb: !!e.climb, fly: !!e.fly,
      path: (e.path || []).filter(p => p).map(p => ({ x: num(p.x, 0), z: num(p.z, 0) })), sight: clamp(num(e.sight, 10), 1, 60), respawn: Math.max(0, num(e.respawn, 0))
    };
  }
  function normMove(m) {
    m = m || {}; const kind = ['melee', 'spell', 'heal'].includes(m.kind) ? m.kind : 'melee';
    return {
      id: slug(m.id || m.name), name: String(m.name || m.id || 'Move'), desc: String(m.desc || m.description || ''), kind, mpCost: Math.max(0, num(m.mpCost, 0)),
      steps: (Array.isArray(m.steps) && m.steps.length ? m.steps : [{ anim: 'lunge', times: 1 }]).map(s => ({ anim: String(s.anim || 'shake'), times: Math.max(0, Math.round(num(s.times, 1))) })),
      area: String(m.area || 'single'), statuses: list(m.statuses), remstatus: list(m.remstatus), code: String(m.code || ''), target: m.target === 'all' ? 'all' : 'single', turns: Math.max(0, Math.round(num(m.turns, 0))),
      spell: String(m.spell || ''), element: String(m.element || '').toLowerCase(), power: num(m.power, kind === 'heal' ? 25 : 4), range: num(m.range, kind === 'spell' ? 8 : 1.8)
    };
  }
  const normBehaviour = (b) => ({ id: slug((b && (b.id || b.name)) || 'behaviour'), name: String((b && (b.name || b.id)) || 'Behaviour'), desc: String((b && (b.desc || b.description)) || ''),
    script: String(Array.isArray(b && b.script) ? b.script.join('\n') : (b && b.script) || '') });
  function normData(d) { d = d || {}; return { enemies: (d.enemies || []).map(normEnemy), moves: (d.moves || []).map(normMove), behaviours: (d.behaviours || []).map(normBehaviour) }; }

  // ------------------------------------------------------------------ rules
  const waitTime = (speed) => Math.round(clamp(20 / Math.max(0.1, num(speed, STATS.speed)), 0.5, 12) * 100) / 100;   // seconds between moves
  const walkSpeed = (speed) => clamp(1.2 + num(speed, 8) * 0.12, 0.6, 5.5);
  function elementFactor(enemy, element) {
    const el = String(element || '').toLowerCase(); if (!el) return 1;
    if (enemy.weak.includes(el)) return 1.5;
    if (enemy.resist.includes(el) || enemy.element === el) return 0.5;
    return 1;
  }
  // damage the enemy actually takes: evasion (physical only), element, then defence. 0 = missed.
  function mitigate(enemy, amount, element, rnd) {
    if (!(amount > 0)) return { amount: 0, factor: 1 };
    if (!element && (rnd || Math.random)() * 100 < enemy.stats.evasion) return { amount: 0, factor: 1, miss: true };
    const factor = elementFactor(enemy, element);
    return { amount: Math.max(1, Math.round(amount * factor - enemy.stats.defence)), factor };
  }
  function rollLoot(enemy, rnd) { const r = rnd || Math.random; return enemy.loot.filter(l => r() * 100 < l.chance).map(l => ({ item: l.item, count: l.count })); }

  // ------------------------------------------------------------------ behaviour language
  const ACTIONS = ['attack', 'cast', 'move', 'cure', 'use', 'flee', 'approach', 'wander', 'wait'];
  const FLOW = ['jump', 'skip', 'next', 'exit', 'become', 'if', 'find', 'say'];
  function words(s) { return String(s).match(/"[^"]*"|\S+/g) || []; }
  const unq = (s) => String(s || '').replace(/^"|"$/g, '');
  // split at a keyword that is not inside quotes
  function cut(text, kw) { let q = false; const low = text.toLowerCase(); for (let i = 0; i < text.length; i++) { if (text[i] === '"') q = !q; if (!q && low.startsWith(' ' + kw + ' ', i)) return [text.slice(0, i), text.slice(i + kw.length + 2)]; } return [text, null]; }
  function labelOf(t) { let m = /^:(\S+)$/.exec(t) || /^<([A-Za-z_]\w*)>?$/.exec(t); return m ? m[1].toLowerCase() : null; }
  function parseLine(text) {
    let t = text.trim(); const tag = /^<(jump|if|use|become|skip)\b\s*([^>]*)>?$/i.exec(t); if (tag) t = tag[1] + ' ' + tag[2];
    const w = words(t), v = (w[0] || '').toLowerCase(), rest = t.slice((w[0] || '').length).trim();
    if (v === 'if') {
      const [cond, after] = cut(t.slice(2), 'then'); if (after == null) return { op: 'error', error: 'if needs "then"' };
      const [a, b] = cut(after, 'else'); return { op: 'if', cond: cond.trim(), a: parseLine(a), b: b == null ? null : parseLine(b) };
    }
    if (v === 'jump' || v === 'goto') return { op: 'jump', to: (rest.replace(/^[:<]|>$/g, '')).toLowerCase() };
    if (v === 'skip') return { op: 'skip', n: Math.max(0, parseInt(rest, 10) || 1) };
    if (v === 'next' && !rest) return { op: 'next' };
    if ((v === 'exit' || v === 'end' || v === 'stop') && !rest) return { op: 'exit' };
    if (v === 'use' && w[1] && w[1].toLowerCase() === 'item') return { op: 'action', verb: 'useitem', args: w.slice(2).map(unq) };
    if (v === 'use' || v === 'load') return { op: 'use', id: unq(rest) };
    if (v === 'become') return { op: 'become', id: unq(rest) };
    if (v === 'find') return { op: 'find', how: (w[1] || 'nearest').toLowerCase() };
    if (v === 'say' && rest) return { op: 'say', text: unq(rest) };
    if (ACTIONS.includes(v) && !(w[1] && /^([-+*/%]?=)/.test(w[1]))) return { op: 'action', verb: v, args: w.slice(1).map(unq) };
    return { op: 'code', code: t };
  }
  function parse(script) {
    const lines = [], labels = {};
    String(script || '').split('\n').forEach((raw, row) => {
      const t = raw.trim(); if (!t || t.startsWith('//')) return;
      const lab = labelOf(t); if (lab) { labels[lab] = lines.length; return; }
      const l = parseLine(t); l.row = row + 1; lines.push(l);
    });
    return { lines, labels };
  }
  // problems as you type: [{row, msg}]
  function lint(script, behaviourIds) {
    const p = parse(script), out = [];
    const check = (l, row) => {
      if (!l) return;
      if (l.op === 'error') out.push({ row, msg: l.error });
      if (l.op === 'jump' && p.labels[l.to] == null) out.push({ row, msg: 'No label "' + l.to + '"' });
      if ((l.op === 'use' || l.op === 'become') && behaviourIds && !behaviourIds.includes(l.id)) out.push({ row, msg: 'No behaviour "' + l.id + '"' });
      if (l.op === 'code') { const c = Q.check(l.code); if (!c.ok) out.push({ row, msg: c.error }); }
      if (l.op === 'if') { const c = Q.check(l.cond); if (!c.ok) out.push({ row, msg: c.error }); check(l.a, row); check(l.b, row); }
    };
    for (const l of p.lines) check(l, l.row);
    return out;
  }
  // Run one turn. host = { behaviour(id) -> {script}, action(verb, args) -> truthy if done, find(how) -> bool, say(text), ctx }
  // ids = the enemy's behaviour ids in order (become changes them). Returns { done, action, trace }
  function takeTurn(ids, host) {
    const trace = []; let steps = 0, loads = 0;
    for (let slot = 0; slot < ids.length; slot++) {
      let b = host.behaviour(ids[slot]); if (!b) { trace.push('missing behaviour ' + ids[slot]); continue; }
      let prog = parse(b.script), i = 0, result = null;
      while (i < prog.lines.length && !result) {
        if (++steps > 400) { trace.push('stopped: the script loops'); return { done: false, action: null, trace }; }
        let l = prog.lines[i++];
        while (l && l.op === 'if') { const r = Q.run(l.cond, host.ctx, { expr: true }); if (!r.ok) trace.push('line ' + l.row + ': ' + r.error); l = r.ok && Q.util.truthy(r.value) ? l.a : l.b; }
        if (!l) continue;
        const row = prog.lines[i - 1].row;
        if (l.op === 'jump') { if (prog.labels[l.to] != null) i = prog.labels[l.to]; else trace.push('line ' + row + ': no label ' + l.to); }
        else if (l.op === 'skip') i += l.n;
        else if (l.op === 'next') result = 'next';
        else if (l.op === 'exit') return { done: true, action: 'exit', trace };
        else if (l.op === 'use' || l.op === 'become') {
          const nb = host.behaviour(l.id);
          if (!nb) trace.push('line ' + row + ': no behaviour ' + l.id);
          else if (++loads > 10) { trace.push('stopped: behaviours keep loading each other'); return { done: false, action: null, trace }; }
          else { if (l.op === 'become') ids[slot] = l.id; prog = parse(nb.script); i = 0; trace.push(l.op + ' ' + l.id); }
        }
        else if (l.op === 'find') host.find(l.how);
        else if (l.op === 'say') host.say(l.text);
        else if (l.op === 'action') { if (host.action(l.verb, l.args)) { trace.push('line ' + row + ': ' + l.verb); return { done: true, action: l.verb, trace }; } }
        else if (l.op === 'code') { const r = Q.run(l.code, host.ctx); if (!r.ok) trace.push('line ' + row + ': ' + r.error); }
        else if (l.op === 'error') trace.push('line ' + row + ': ' + l.error);
      }
    }
    return { done: false, action: null, trace };
  }

  // ------------------------------------------------------------------ query words. ctx.enemy = { self(k, args), hero(k), target(k) }
  const reg = (name, doc, usage) => Q.registerNamespace(name, {
    category: 'enemy', doc, usage, examples: usage,
    query(a, ctx) { const h = ctx && ctx.enemy; if (!h) return 0; const r = h[name](a.map(x => String(x).toLowerCase())); return r === true ? 1 : r === false || r == null ? 0 : r; }
  });
  reg('self', 'The enemy running the behaviour.', ['self hppct < 50', 'self mp >= 10', 'self level', 'self has cure', 'self has item potion', 'self can cast', 'self can attack', 'self turns']);
  reg('hero', 'The nearest hero.', ['hero level', 'hero hppct', 'hero distance']);
  reg('target', 'The hero the enemy has found (find nearest).', ['target found', 'target distance <= 2', 'target hppct', 'target level']);

  // ------------------------------------------------------------------ built-in moves and behaviours (always available)
  const STRIKE = normMove({ id: 'strike', name: 'Strike', kind: 'melee', steps: [{ anim: 'lunge', times: 1 }], power: 2 });

  const API = { ELEMENTS, STATS, PROC_ANIMS, ACTIONS, FLOW, STRIKE, normEnemy, normMove, normBehaviour, normData, waitTime, walkSpeed, elementFactor, mitigate, rollLoot, parse, parseLine, lint, takeTurn, slug, clone };
  if (node) module.exports = API; else window.EnemyLogic = API;
})();
