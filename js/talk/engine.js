/* Talk engine - parses talk scripts and runs them as a state machine (no drawing: js/talk/ui.js shows it, tools/test-talk.js drives it in Node).
 *
 * A talk script is plain text, one LINE per row, a line is TAGS separated by "\". A tag is <name args> (the closing ">" is optional).
 *   <talk n\Hi <hro>, you have <? inventory potion> potions\<t>     n = the host (nme), p = the hero (hro), u2 = usr2 ; <t> waits for a button press
 *   <ic\<ig iWood 5 iStone 3                                         show items (have / need) in a grid.   <ic reward\<ig iSeed 10   = a reward grid
 *   <option>  <o 1\Yes  <o 2\No  <t>   then   <talk o 1\...          options, the player's choice jumps to the line that starts with <talk o <key>
 *   <if\<i? iWood 5 && <i? iStone 3   then lines  <if true\...  <if false\...      branch on a query (see js/qlang/core.js)
 *   <jump <label   <jumpif expr\label   <label>   (any unknown <word> alone on a line is a label)
 *   <ir item n> remove items   <ia item n> add items   <SR> give the items of the last grid   <C> clear the grid
 *   <S> save this line as the place to come back to   <R> / <R?> reward given flag   <E> end the talk
 *   <set usr2\player2>  who a role is   <q code>  run query code   <speed 40>  letters per second   <anim x> <icon x> <snd x>  (extra tags for your UI)
 * Text tags: <hro> <nme> <usr2> = the character's name,  <? query>  = result of a query,  <$var> = a variable.
 * Add a tag: Talk.registerTag('name', (run, args, seg) => { ... }) - nothing else has to change. // comment lines and blank lines are ignored.
 */
(function () {
  'use strict';
  const Q = typeof module !== 'undefined' && module.exports ? require('../qlang/core.js') : window.QLang;
  const TAGS = new Map();   // extension tags
  const registerTag = (name, fn, doc) => TAGS.set(String(name).toLowerCase(), { fn, doc: doc || '' });
  const ROLE = { n: 'nme', nme: 'nme', p: 'hro', hro: 'hro', u2: 'usr2', usr2: 'usr2', '2': 'usr2' };
  const BUILTIN_DOCS = [
    ['talk <who>\\text', 'Say a line. who: n (host), p (hero), u2 (usr2), or "o <key>" = the answer line for option <key>.'], ['t', 'Wait for a button press before going on.'], ['E', 'End the talk.'],
    ['S', 'Save this line: the next talk with this character resumes here.'], ['option / o <key>\\text', 'Show options. Choosing one jumps to the line starting with <talk o <key>.'],
    ['if\\expr  /  if true  /  if false', 'Branch on a query. Continues at the next line starting <if true or <if false.'], ['jump <label>  /  jumpif expr\\label  /  <label>', 'Jump to a label line.'],
    ['ic [reward]  /  ig item n ...', 'Show items in a grid (need = have / needed, reward = what you get).'], ['ir item n  /  ia item n', 'Remove / add items.'], ['SR', 'Give the player the items of the last grid.'], ['C', 'Clear the grid.'],
    ['R  /  R?', 'Mark the reward as given / ask if it was given.'], ['set <role>\\<target>', 'Choose who usr2 / hro / nme is (player1, player2, user2...).'], ['q code', 'Run query code.'], ['speed <n>', 'Typing speed (letters per second).'], ['anim / icon / snd <name>', 'Extra info for the UI (animation, avatar, sound).']
  ];

  // ------------------------------------------------------------------ parse
  function splitSegs(line) { return line.split('\\').map(s => s.trim()); }
  function tagOf(seg) {
    if (!seg.startsWith('<')) return null;
    let body = seg.slice(1); const gt = body.lastIndexOf('>'); if (gt === body.length - 1) body = body.slice(0, -1);   // optional closing >
    const m = /^(\S+?)(?:\s+([\s\S]*))?$/.exec(body.trim()); if (!m) return { tag: '', args: '', raw: seg };
    return { tag: m[1], args: (m[2] || '').trim(), raw: seg };
  }
  function parseScript(text) {
    const lines = [], warnings = [], labels = {}; const src = String(text || '').split('\n');
    src.forEach((row, ri) => {
      const t = row.trim(); if (!t || t.startsWith('//')) return;
      if (!t.startsWith('<')) { warnings.push({ row: ri + 1, msg: 'Not a tag line (ignored): ' + t.slice(0, 40) }); return; }
      const raw = splitSegs(t), segs = [];
      for (let i = 0; i < raw.length; i++) {
        const tg = tagOf(raw[i]); if (!tg) { warnings.push({ row: ri + 1, msg: 'Loose text "' + raw[i].slice(0, 30) + '" - text must follow a <talk ..> or <o ..> tag' }); continue; }
        const key = tg.tag.toLowerCase(), seg = { tag: key, args: tg.args, row: ri + 1 };
        const needsText = (key === 'talk' || key === 'o');
        if (needsText) { seg.text = raw[i + 1] == null ? '' : raw[i + 1]; if (raw[i + 1] == null) warnings.push({ row: ri + 1, msg: '<' + key + '> has no text after it' }); i++; }
        else if (key === 'if' && !tg.args) { seg.expr = raw[i + 1] == null ? '' : raw[i + 1]; if (raw[i + 1] == null) warnings.push({ row: ri + 1, msg: '<if> needs a query after it' }); i++; }
        else if (key === 'jumpif') { seg.expr = tg.args; seg.args = ''; seg.target = raw[i + 1] == null ? '' : raw[i + 1].replace(/^<|>$/g, '').trim(); i++; }
        else if (key === 'set' && tg.args.split(/\s+/).length < 2) { seg.target = raw[i + 1] == null ? '' : raw[i + 1].replace(/^<|>$/g, '').trim(); i++; }
        segs.push(seg);
      }
      if (!segs.length) return;
      const first = segs[0], line = { index: lines.length, row: ri + 1, segs };
      if (first.tag === 'talk' && /^o\s+\S+/i.test(first.args)) line.branch = { kind: 'o', key: first.args.split(/\s+/)[1].toLowerCase() };
      else if (first.tag === 'if' && /^(true|false)$/i.test(first.args)) line.branch = { kind: 'if', key: first.args.toLowerCase() };
      if (segs.length === 1 && !first.args && !first.text && !first.expr && !isKnown(first.tag)) { line.label = first.tag; (labels[first.tag] = labels[first.tag] || []).push(line.index); }
      lines.push(line);
    });
    const p = { lines, labels, warnings }; lint(p); return p;
  }
  const KNOWN = new Set(['talk', 't', 'e', 's', 'c', 'r', 'r?', 'sr', 'option', 'o', 'if', 'jump', 'jumpif', 'ic', 'ig', 'ir', 'ia', 'set', 'q', 'speed', 'anim', 'icon', 'snd', 'end']);
  const isKnown = (t) => KNOWN.has(t) || TAGS.has(t);
  function lint(p) {
    for (const l of p.lines) for (const s of l.segs) {
      if (s.tag === 'jump' || s.tag === 'jumpif') { const tgt = (s.tag === 'jump' ? s.args : s.target).replace(/^<|>$/g, '').trim().toLowerCase(); if (!p.labels[tgt]) p.warnings.push({ row: s.row, msg: 'Jump to unknown label "' + tgt + '"' }); }
      if (s.tag === 'if' && s.expr) { const c = Q.check(translate(s.expr), true); if (!c.ok) p.warnings.push({ row: s.row, msg: 'Query error: ' + c.error }); }
      if (s.tag === 'q') { const c = Q.check(translate(s.args)); if (!c.ok) p.warnings.push({ row: s.row, msg: 'Query error: ' + c.error }); }
      if (s.tag === 'talk' && !/^(n|nme|p|hro|u2|usr2|2|o\s+\S+)$/i.test(s.args)) p.warnings.push({ row: s.row, msg: 'Unknown speaker "' + s.args + '" (use n, p, u2 or o <key>)' });
      if (!isKnown(s.tag) && !(p.lines[l.index].label === s.tag)) p.warnings.push({ row: s.row, msg: 'Unknown tag <' + s.tag + '>' });
    }
    const hasE = p.lines.some(l => l.segs.some(s => s.tag === 'e' || s.tag === 'end')); if (!hasE && p.lines.length) p.warnings.push({ row: 0, msg: 'No <E> - the talk ends when the last line is reached (fine, just so you know)' });
  }
  // item shorthand and talk words -> plain query code
  function translate(raw) {
    return String(raw || '').replace(/<i\?\s+(\S+)\s+(\d+)\s*>?/gi, '(inventory contains $1 $2)').replace(/<R\?>?/gi, '(talk rewarded)').replace(/<\?\s*([^>]*)>/g, '($1)').replace(/&&/g, ' and ').replace(/\|\|/g, ' or ');
  }
  const pairs = (args) => { const w = String(args).trim().split(/\s+/).filter(Boolean), out = []; for (let i = 0; i < w.length; i++) { if (/^\d+$/.test(w[i + 1] || '')) { out.push({ id: w[i], n: +w[i + 1] }); i++; } else out.push({ id: w[i], n: 1 }); } return out; };

  // ------------------------------------------------------------------ run
  // ctx = { roles: { nme: {name, id}, hro: {name, p}, usr2: {...} }, p (the hero player), resolveRole(target) -> role, file, key, log }
  class Run {
    constructor(script, ctx) {
      this.S = typeof script === 'string' ? parseScript(script) : script; this.ctx = ctx || {}; this.ctx.roles = this.ctx.roles || {};
      this.key = this.ctx.key || 'test'; const st = Q.store.talk[this.key] || (Q.store.talk[this.key] = {});
      this.st = st; this.li = Math.min(st.pos || 0, Math.max(0, this.S.lines.length - 1)); this.si = 0; this.pendingJump = null; this.grid = null; this.speed = null; this.done = false; this.opts = null; this.extra = {};
      this.ctx.talk = this; this.resumed = !!st.pos;
      if (this.resumed) this.resumeAt(this.li);
    }
    // A saved place can be an answer line (<if false\.. or <talk o 1\..). An "if" answer goes back to its question, so it is asked again
    // (the player may have done the task since); an option answer is simply entered.
    resumeAt(i) {
      const L = this.S.lines, line = L[i]; if (!line || !line.branch) return;
      if (line.branch.kind === 'if') { for (let k = i - 1; k >= 0; k--) if (L[k].segs.some(s => s.tag === 'if' && s.expr)) { this.li = k; return; } }
      this.entered = true;
    }
    get rewarded() { return !!this.st.rewarded; }
    role(k) { return this.ctx.roles[k] || null; }
    nameOf(k) { const r = this.role(k); return r ? (r.name || (r.p && r.p.name) || k) : k; }
    code(raw) { return translate(raw); }
    ask(code, asStmt) { const r = Q.run(this.code(code), this.ctx, asStmt ? null : { expr: true }); if (!r.ok && this.ctx.log) this.ctx.log('Query error: ' + r.error); return r; }
    text(t) {
      return String(t || '').replace(/<(hro|nme|usr2)>/gi, (m, k) => this.nameOf(k.toLowerCase())).replace(/<\?\s*([^>]*)>/g, (m, c) => { const r = Q.run(c, this.ctx, { expr: true }); return r.ok ? String(typeof r.value === 'number' ? Math.round(r.value * 100) / 100 : r.value) : '?'; })
        .replace(/<\$(\w+)>/g, (m, n) => String(Q.getVar(n.toLowerCase())));
    }
    labelLine(name, from) { const l = this.S.labels[String(name).toLowerCase()]; if (!l) return -1; const f = l.find(i => i >= from); return f != null ? f : l[0]; }
    branchLine(kind, key, from) { const L = this.S.lines; for (let k = 0; k < L.length; k++) { const i = (from + k) % L.length, b = L[i].branch; if (b && b.kind === kind && b.key === key) return i; } return -1; }
    save() { this.st.pos = this.li; }
    // returns the next blocking event: { type:'say'|'options'|'end', ... }
    next() {
      if (this.done) return { type: 'end', reason: 'done' };
      if (this.opts) return { type: 'options', options: this.opts.list };
      const ev = this.step_();
      // a saved place that no longer leads anywhere (the script was edited): start again from the top instead of saying nothing
      if (ev.type === 'end' && this.resumed && !this.spoke) { this.resumed = false; this.done = false; this.li = 0; this.si = 0; this.entered = false; this.pendingJump = null; this.st.pos = 0; return this.step_(); }
      this.spoke = true; return ev;
    }
    step_() {
      let guard = 0;
      while (guard++ < 5000) {
        const L = this.S.lines; if (this.li >= L.length) return this.finish('end of script');
        const line = L[this.li];
        if (this.si === 0 && line.branch && !this.entered) { this.li++; continue; }   // branch lines are only entered by a jump
        if (this.si >= line.segs.length) { this.entered = false; if (this.pendingJump != null) { this.li = this.pendingJump; this.pendingJump = null; this.si = 0; this.entered = true; if (L[this.li] && L[this.li].branch && L[this.li].branch.kind === 'if') this.si = 1; } else { this.li++; this.si = 0; } continue; }
        const seg = line.segs[this.si++]; const ev = this.exec(seg, line); if (ev) return ev;
      }
      return this.finish('too many steps');
    }
    finish(reason) { this.done = true; Q.hooks.afterRun && Q.hooks.afterRun(); return { type: 'end', reason }; }
    // the grid as it will be once the rest of this line has run, so "do you have?\<ic\<ig ..." shows the items WITH the question
    gridAfter(line, from) {
      let g = this.grid;
      for (let j = from; j < line.segs.length; j++) {
        const s = line.segs[j];
        if (s.tag === 'ic') g = { kind: /reward/i.test(s.args) ? 'reward' : 'need', items: [] };
        else if (s.tag === 'ig') g = { kind: g ? g.kind : 'need', items: (g ? g.items : []).concat(pairs(s.args)) };
      }
      return g;
    }
    exec(seg, line) {
      const t = seg.tag, ctx = this.ctx;
      switch (t) {
        case 'talk': {
          const m = /^(?:o\s+\S+|(\S+))$/i.exec(seg.args), who = m && m[1] ? (ROLE[m[1].toLowerCase()] || 'nme') : 'nme';
          let wait = false; for (let j = this.si; j < line.segs.length && ['t', 's', 'c', 'r', 'speed', 'ic', 'ig'].includes(line.segs[j].tag); j++) if (line.segs[j].tag === 't') { wait = true; (this.skipT = this.skipT || new Set()).add(line.index + ':' + j); break; }
          this.lastText = this.text(seg.text); this.lastRole = who;
          return { type: 'say', role: who, name: this.nameOf(who), p: (this.role(who) || {}).p || null, text: this.lastText, wait, items: this.gridAfter(line, this.si), speed: this.speed, extra: Object.assign({}, this.extra), line: line.index };
        }
        case 't': if (this.skipT && this.skipT.delete(line.index + ':' + (this.si - 1))) return null;
          return { type: 'wait', items: this.grid, text: this.lastText || '', role: this.lastRole || 'nme', name: this.nameOf(this.lastRole || 'nme'), line: line.index };   // a lone <t>: keep the last text and the item grid on screen until a button press
        case 'e': case 'end': return this.finish('E');
        case 's': this.save(); return null;
        case 'c': this.grid = null; return null;
        case 'r': this.st.rewarded = true; return null;
        case 'r?': return null;
        case 'sr': { const p = ctx.p || (this.role('hro') || {}).p; if (this.grid && ctx.give) for (const it of this.grid.items) ctx.give(p, it.id, it.n); return null; }
        case 'ic': this.grid = { kind: /reward/i.test(seg.args) ? 'reward' : 'need', items: [] }; return null;
        case 'ig': { if (!this.grid) this.grid = { kind: 'need', items: [] }; this.grid.items = this.grid.items.concat(pairs(seg.args)); return null; }
        case 'ir': for (const it of pairs(seg.args)) if (ctx.give) ctx.give((ctx.p || (this.role('hro') || {}).p), it.id, -it.n); return null;
        case 'ia': for (const it of pairs(seg.args)) if (ctx.give) ctx.give((ctx.p || (this.role('hro') || {}).p), it.id, it.n); return null;
        case 'q': this.ask(seg.args, true); return null;
        case 'speed': this.speed = Math.max(1, parseFloat(seg.args) || 40); return null;
        case 'set': { const w = seg.args.split(/\s+/).filter(Boolean), role = ROLE[(w[0] || '').toLowerCase()], target = w[1] || seg.target; if (role && ctx.resolveRole) ctx.roles[role] = ctx.resolveRole(target, role); return null; }
        case 'option': { const list = []; let i = this.li + 1; const L = this.S.lines; while (i < L.length && L[i].segs[0].tag === 'o') { const o = L[i].segs[0]; list.push({ key: o.args.toLowerCase(), text: this.text(o.text) }); i++; } if (i < L.length && L[i].segs[0].tag === 't') i++; this.opts = { list, resume: i }; this.li = i - 1; this.si = L[this.li].segs.length; return { type: 'options', options: list }; }
        case 'o': return null;
        case 'if': {
          if (!seg.expr && /^(true|false)$/i.test(seg.args)) return null;
          const r = this.ask(seg.expr), res = r.ok && Q.util.truthy(r.value) ? 'true' : 'false', ti = this.branchLine('if', res, this.li);
          if (ti >= 0) this.pendingJump = ti; return null;
        }
        case 'jump': { const ti = this.labelLine(seg.args.replace(/^<|>$/g, '').trim(), this.li); if (ti >= 0) this.pendingJump = ti; this.si = line.segs.length; return null; }
        case 'jumpif': { const r = this.ask(seg.expr); if (r.ok && Q.util.truthy(r.value)) { const ti = this.labelLine(seg.target, this.li); if (ti >= 0) this.pendingJump = ti; } return null; }
        default: {
          if (line.label === t) return null;
          const x = TAGS.get(t); if (x) { const r = x.fn(this, seg.args, seg); return r && r.type ? r : null; }
          if (ctx.onTag) ctx.onTag(t, seg.args, this); return null;
        }
      }
    }
    advance() { return this.next(); }
    choose(key) {
      if (!this.opts) return this.next(); key = String(key).toLowerCase(); const o = this.opts; this.opts = null;
      if (!o.list.some(x => x.key === key)) { this.opts = o; return { type: 'options', options: o.list }; }
      const ti = this.branchLine('o', key, o.resume); this.li = ti >= 0 ? ti : o.resume; this.si = 0; this.entered = true; if (ti >= 0) this.si = 0; return this.next();
    }
    // the talk was left half way (Esc): keep the saved position
    leave() { this.done = true; Q.hooks.afterRun && Q.hooks.afterRun(); }
  }
  Q.registerNamespace('talk', { category: 'talk', doc: 'Talk state of the character you are speaking to: "talk rewarded" (1 if the reward was given).', usage: ['talk rewarded'], examples: ['talk rewarded'], query: (a, ctx) => (ctx.talk && ctx.talk.rewarded ? 1 : 0) });
  const api = { parseScript, translate, Run, registerTag, docs: () => BUILTIN_DOCS.map(d => ({ tag: d[0], doc: d[1] })).concat(Array.from(TAGS.entries()).map(([n, x]) => ({ tag: n, doc: x.doc }))), TAGS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.Talk = api;
})();
