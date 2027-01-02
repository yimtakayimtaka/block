/* Effect code and statuses, shared by statuses, spells, moves and items. Pure (tools/test-story.js runs it).
 * One line each:  hp -10 | hp +20 | mp -5 | damage 12 fire | heal 15 | modstr -50% | modspd +25% | moddef -3 | modeva +10
 *   addstatus poison [turns] | remstatus poison,confuse,sleep | skipturn | confuse | say "text" | if <query> then <line> [else <line>]
 *   any other line is query code (the same as talk files and quests).
 * A target: { name, hp, maxHp, mp, maxMp, statuses:[], damage(n, element) -> dealt, heal(n), note(text, colour) } */
(function () {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const Q = node ? require('../qlang/core.js') : window.QLang;
  const num = (v, d) => { const f = Number(v); return isFinite(f) && v !== '' && v != null ? f : d; };
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'status';
  const ids = (s) => String(s || '').split(/[,\s]+/).filter(Boolean).map(x => x.toLowerCase());
  const normStatus = (s) => ({ id: slug((s && (s.id || s.name)) || 'status'), name: String((s && (s.name || s.id)) || 'Status'), desc: String((s && (s.desc || s.description)) || ''), icon: String((s && s.icon) || '✨'),
    turns: Math.max(0, Math.round(num(s && s.turns, 3))), every: Math.max(0.25, num(s && s.every, 2)), visual: String((s && s.visual) || ''), code: String(Array.isArray(s && s.code) ? s.code.join('\n') : (s && s.code) || '') });
  let defs = [];
  const setDefs = (l) => { defs = (l || []).map(normStatus); return defs; };
  const get = (id) => defs.find(d => d.id === String(id).toLowerCase()) || null;
  const lines = (code) => String(code || '').split(/\n|;/).map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  const amount = (v) => { const m = /^([+-]?\d*\.?\d+)\s*(%?)$/.exec(String(v).replace(/\s+/g, '')); return m ? { v: Number(m[1]), pct: m[2] === '%' } : null; };

  // run effect code on a target. opts = { inst (status instance, for mods/flags), modsOnly, ctx, element, depth }
  function run(code, t, opts) {
    const o = opts || {}, out = { errors: [] };
    const one = (line) => {
      let m = /^if\s+(.*?)\s+then\s+(.*?)(?:\s+else\s+(.*))?$/i.exec(line);
      if (m) { const r = Q.run(m[1], Object.assign({ unit: t }, o.ctx), { expr: true }); if (!r.ok) out.errors.push(r.error); const next = r.ok && Q.util.truthy(r.value) ? m[2] : m[3]; if (next) one(next.trim()); return; }
      m = /^mod(str|spd|def|eva)\s+(.+)$/i.exec(line);
      if (m) { const a = amount(m[2]); if (!a) { out.errors.push('Bad amount: ' + m[2]); return; } if (o.inst) (o.inst.mods = o.inst.mods || {})[m[1].toLowerCase()] = a; return; }
      if (/^skipturn$/i.test(line)) { if (o.inst) o.inst.skip = true; return; }
      if (/^confuse$/i.test(line)) { if (o.inst) o.inst.confuse = true; return; }
      if (o.modsOnly) return;
      m = /^(hp|mp)\s*(\+=|-=|\+|-)\s*(\d*\.?\d+)\s*(%?)$/i.exec(line);
      if (m) {
        const hp = m[1].toLowerCase() === 'hp', sign = m[2][0] === '-' ? -1 : 1, n = Math.round(m[4] ? (hp ? t.maxHp : t.maxMp) * Number(m[3]) / 100 : Number(m[3]));
        if (!hp) { t.mp = Math.max(0, Math.min(t.maxMp, t.mp + sign * n)); t.note((sign > 0 ? '+' : '-') + n + ' MP', '#93c5fd'); }
        else if (sign > 0) { t.heal(n); t.note('+' + n, '#4ade80'); }
        else { const d = t.damage(n, o.element || 'status'); t.note('-' + d, '#f87171'); }
        return;
      }
      m = /^(damage|heal)\s+(\d*\.?\d+)(?:\s+(\w+))?$/i.exec(line);
      if (m) { if (m[1].toLowerCase() === 'heal') { t.heal(Number(m[2])); t.note('+' + Math.round(m[2]), '#4ade80'); } else { const d = t.damage(Number(m[2]), m[3] || o.element || 'status'); t.note('-' + d, '#f87171'); } return; }
      m = /^addstatus\s+(\S+)(?:\s+(\d+))?$/i.exec(line);
      if (m) { if ((o.depth || 0) < 3) add(t, m[1], { turns: m[2] === undefined ? undefined : Number(m[2]), depth: (o.depth || 0) + 1 }); return; }
      m = /^remstatus\s+(.+)$/i.exec(line);
      if (m) { remove(t, m[1]); return; }
      m = /^say\s+(.+)$/i.exec(line);
      if (m) { t.note(m[1].replace(/^"|"$/g, ''), '#ffffff'); return; }
      const r = Q.run(line, Object.assign({ unit: t }, o.ctx)); if (!r.ok) out.errors.push(line + ': ' + r.error);
    };
    for (const l of lines(code)) one(l);
    return out;
  }
  function lint(code) {
    const out = [];
    lines(code).forEach((line, i) => {
      const check = (l) => {
        const m = /^if\s+(.*?)\s+then\s+(.*?)(?:\s+else\s+(.*))?$/i.exec(l);
        if (m) { const c = Q.check(m[1]); if (!c.ok) out.push({ row: i + 1, msg: c.error }); check(m[2].trim()); if (m[3]) check(m[3].trim()); return; }
        if (/^mod(str|spd|def|eva)\s+/i.test(l)) { if (!amount(l.replace(/^\S+\s+/, ''))) out.push({ row: i + 1, msg: 'Amount should look like -50% or +3' }); return; }
        if (/^(skipturn|confuse)$/i.test(l) || /^(hp|mp)\s*(\+=|-=|\+|-)\s*[\d.]+\s*%?$/i.test(l) || /^(damage|heal)\s+[\d.]+(\s+\w+)?$/i.test(l) || /^(addstatus|remstatus|say)\s+\S/i.test(l)) return;
        const c = Q.check(l); if (!c.ok) out.push({ row: i + 1, msg: c.error });
      };
      check(line);
    });
    return out;
  }
  // ---- statuses on a target
  const has = (t, id) => (t.statuses || []).some(s => s.id === String(id).toLowerCase());
  function add(t, id, o) {
    const d = get(id); if (!d) return false;
    const turns = o && o.turns !== undefined ? o.turns : d.turns;
    let inst = t.statuses.find(s => s.id === d.id);
    if (inst) { inst.left = turns || Infinity; return true; }   // applying it again restarts the clock
    inst = { id: d.id, left: turns || Infinity, clock: 0, mods: {}, skip: false, confuse: false };
    t.statuses.push(inst); run(d.code, t, { inst, modsOnly: true, depth: o && o.depth });
    t.note(d.icon + ' ' + d.name, '#d8b4fe'); return true;
  }
  function remove(t, list) {
    let n = 0; const want = ids(list), all = want.includes('all');
    for (let i = t.statuses.length - 1; i >= 0; i--) if (all || want.includes(t.statuses[i].id)) { const d = get(t.statuses[i].id); t.statuses.splice(i, 1); n++; t.note((d ? d.name : 'Status') + ' cured', '#86efac'); }
    return n;
  }
  // one turn passes for one status: run its code, count down
  function turn(t, inst) {
    const d = get(inst.id); if (!d) { t.statuses.splice(t.statuses.indexOf(inst), 1); return; }
    run(d.code, t, { inst });
    if (--inst.left <= 0) { const i = t.statuses.indexOf(inst); if (i >= 0) t.statuses.splice(i, 1); t.note(d.name + ' wore off', '#94a3b8'); }
  }
  const turnAll = (t) => { for (const inst of t.statuses.slice()) if (t.statuses.includes(inst)) turn(t, inst); };
  // real time: each status takes a turn every `every` seconds
  function tick(t, dt, onTurn) {
    for (const inst of t.statuses.slice()) { const d = get(inst.id); if (!d) continue; inst.clock += dt; if (inst.clock >= d.every && t.statuses.includes(inst)) { inst.clock -= d.every; if (onTurn) onTurn(d); turn(t, inst); } }
  }
  // a stat with every status modifier on it: percentages multiply, plain numbers add
  function stat(statuses, key, base) {
    let mul = 1, plus = 0;
    for (const s of statuses || []) { const m = s.mods && s.mods[key]; if (!m) continue; if (m.pct) mul *= Math.max(0, 1 + m.v / 100); else plus += m.v; }
    return Math.max(0, base * mul + plus);
  }
  const skips = (statuses) => (statuses || []).some(s => s.skip);
  const confused = (statuses) => (statuses || []).some(s => s.confuse);
  const API = { normStatus, setDefs, get, all: () => defs, run, lint, has, add, remove, turn, turnAll, tick, stat, skips, confused, ids };
  if (node) module.exports = API; else window.Effects = API;
})();
