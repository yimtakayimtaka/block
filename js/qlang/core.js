/* QLang core - the query / script language (tokenizer, parser, evaluator, registry). No game code in here, so tools/test-qlang.js runs it in Node.
 *
 *   IF inventory contains apple 3 and sword 3     -> 1 or 0                    ? inventory apple        -> how many apples (0 = none)
 *   Stat Hp += 10                                  Inventory apple 1       -> add one apple
 *   Var tval = 1        tval4 = 1        Setbit tval 4 1        If tval = 3 then 1 else 0
 *   If ((tval+tval1)-tval3) = 3 then 1 else 0
 *
 * Statements are separated by new lines or ';'. A statement is one of
 *   var name = expr  |  name op= expr  |  if cond then A [else B] [end]  |  { statements }  |  <word> args... (command)  |  expression
 * Expressions: numbers, "strings", variables, ( ), + - * / %, = == != <> < > <= >=, and / or / not (also && || !), if..then..else, and queries.
 * A QUERY is a registered word (a "namespace") inside an expression or after '?':   ? inventory apple    stat hp > 5    time hour = 12
 * A COMMAND is the same word at the start of a statement:                              inventory apple 1       stat hp += 10
 * Words after a namespace are its arguments: bare words are text ("apple"), numbers are numbers, $name reads a variable, (expr) is any expression.
 *
 * EXTENDING: Q.registerNamespace('time', { query(args, ctx) {...}, command(args, op, value, ctx) {...}, doc: '...', usage: [...], examples: [...] })
 *            Q.registerMacro('heal', { params: ['n'], code: 'stat hp += $1', description: '...' })   (your own keywords, no JS needed)
 * The same engine runs inside the talk engine (js/talk/) and can later be attached to spells, doors, tiles and fire buttons: Q.run(code, { p, roles, b }).
 */
(function () {
  'use strict';
  class QError extends Error { constructor(msg, pos) { super(msg); this.name = 'QError'; this.pos = pos == null ? -1 : pos; } }
  const RESERVED = new Set(['then', 'else', 'end', 'endif', 'and', 'or', 'not', 'if']);
  const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=']);
  const CMP = new Set(['=', '==', '!=', '<>', '<', '>', '<=', '>=']);

  // ------------------------------------------------------------------ tokenizer
  function tokenize(src) {
    const out = []; let i = 0, sp = false; const n = src.length;
    const push = (k, v, pos, extra) => { out.push(Object.assign({ k, v, pos, sp }, extra || {})); sp = false; };
    while (i < n) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\r') { sp = true; i++; continue; }
      if (c === '\n') { push('nl', '\n', i); i++; sp = true; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) { const m = /^\d*\.?\d+/.exec(src.slice(i)); push('num', parseFloat(m[0]), i); i += m[0].length; continue; }
      if (c === '"' || c === "'") {
        let j = i + 1, s = ''; while (j < n && src[j] !== c) { if (src[j] === '\\' && j + 1 < n) { j++; s += src[j] === 'n' ? '\n' : src[j]; } else s += src[j]; j++; }
        if (j >= n) throw new QError('Unterminated text', i); push('str', s, i); i = j + 1; continue;
      }
      if (c === '$' || /[A-Za-z_]/.test(c)) { const m = /^\$?[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i)); if (!m) throw new QError('Unexpected "$"', i); push('id', m[0].replace(/^\$/, ''), i, { dollar: m[0][0] === '$' }); i += m[0].length; continue; }
      const two = src.slice(i, i + 2);
      if (['==', '!=', '<>', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&&', '||'].includes(two)) { push('op', two, i); i += 2; continue; }
      if ('+-*/%(){}=<>!?;,'.includes(c)) { push('op', c, i); i++; continue; }
      throw new QError('Unexpected character "' + c + '"', i);
    }
    push('eof', '', n); return out;
  }

  // ------------------------------------------------------------------ registry
  const NS = new Map();   // word -> spec
  const MACROS = new Map();
  function registerNamespace(name, spec) { NS.set(String(name).toLowerCase(), Object.assign({ name: String(name).toLowerCase(), category: 'general', usage: [], examples: [], doc: '' }, spec)); }
  function registerMacro(name, m) {
    name = String(name).toLowerCase(); MACROS.set(name, m);
    registerNamespace(name, {
      category: 'macro', doc: m.description || 'Custom keyword', usage: [name + ' ' + (m.params || []).join(' ')], examples: [], macro: true,
      query(args, ctx, env) { return runMacro(m, args, ctx, env); }, command(args, op, v, ctx, env) { return runMacro(m, args, ctx, env); }
    });
  }
  function unregister(name) { NS.delete(String(name).toLowerCase()); MACROS.delete(String(name).toLowerCase()); }
  function runMacro(m, args, ctx, env) {
    if (env.depth > 20) throw new QError('Keyword nesting too deep');
    const code = String(m.code || '').replace(/\$(\d+)/g, (s, k) => { const v = args[+k - 1]; return v == null ? '0' : (typeof v === 'number' ? String(v) : JSON.stringify(String(v))); });
    return evalAst(parse(code), ctx, Object.assign({}, env, { depth: (env.depth || 0) + 1 }));
  }

  // ------------------------------------------------------------------ parser
  function parse(src, opts) {
    const T = tokenize(src); let i = 0;
    const peek = (o) => T[Math.min(T.length - 1, i + (o || 0))], next = () => T[i++];
    const isOp = (t, v) => t.k === 'op' && t.v === v, isId = (t, v) => t.k === 'id' && !t.dollar && t.v.toLowerCase() === v;
    const err = (m, t) => { throw new QError(m, (t || peek()).pos); };
    const expectOp = (v) => { const t = next(); if (!isOp(t, v)) err('Expected "' + v + '"', t); return t; };
    const skipNl = () => { while (peek().k === 'nl' || isOp(peek(), ';')) i++; };
    const atEnd = (t) => t.k === 'eof' || t.k === 'nl' || isOp(t, ';') || isOp(t, '}') || isOp(t, ')') || (t.k === 'id' && !t.dollar && ['then', 'else', 'end', 'endif'].includes(t.v.toLowerCase()));
    const nsOf = (t) => (t.k === 'id' && !t.dollar ? NS.get(t.v.toLowerCase()) : null);

    function program() { const s = seq(); if (peek().k !== 'eof') err('Unexpected "' + peek().v + '"'); return s; }
    function seq(stopAtBrace) {
      const list = []; skipNl();
      while (peek().k !== 'eof' && !(stopAtBrace && isOp(peek(), '}'))) { list.push(statement()); const t = peek(); if (t.k === 'nl' || isOp(t, ';')) skipNl(); else if (t.k !== 'eof' && !(stopAtBrace && isOp(t, '}'))) err('Unexpected "' + t.v + '"', t); }
      return { t: 'seq', list };
    }
    function statement() {
      const t = peek();
      if (isOp(t, '{')) { next(); const s = seq(true); expectOp('}'); return s; }
      if (isId(t, 'if')) return ifExpr();
      if (isId(t, 'var')) { next(); const n = next(); if (n.k !== 'id') err('Expected a variable name', n); expectOp('='); return { t: 'assign', name: n.v.toLowerCase(), op: '=', e: expr(), pos: t.pos }; }
      if (t.k === 'id' && !t.dollar && !RESERVED.has(t.v.toLowerCase())) {
        const ns = NS.get(t.v.toLowerCase());
        if (ns) {   // a command - unless an operator follows ("stat hp > 5 and ..."), then the whole statement is a question
          const save = i, c = nsCall('command'), nx = peek();
          if (c.op === '=' && !ns.command) { i = save; return expr(); }   // read-only word: "time hour = 12" is a comparison
          if (!c.op && ((nx.k === 'op' && (CMP.has(nx.v) || '+-*/%'.includes(nx.v) || nx.v === '&&' || nx.v === '||')) || isId(nx, 'and') || isId(nx, 'or'))) { i = save; return expr(); }
          return c;
        }
        if (peek(1).k === 'op' && ASSIGN.has(peek(1).v)) { next(); const op = next().v; return { t: 'assign', name: t.v.toLowerCase(), op, e: expr(), pos: t.pos }; }
      }
      return expr();
    }
    function ifExpr() {
      const t = next(); const cond = expr(); if (!isId(peek(), 'then')) { if (atEnd(peek())) return { t: 'truth', e: cond }; err('Expected "then"'); } next(); skipNl();
      const a = statement(); let b = null; let save = i; skipNl();
      if (isId(peek(), 'else')) { next(); skipNl(); b = statement(); save = i; } else i = save;
      if (isId(peek(), 'end') || isId(peek(), 'endif')) next();
      return { t: 'if', c: cond, a, b, pos: t.pos };
    }
    // ---- namespace call: word + argument atoms [+ assignment]
    function atom() {
      const t = peek();
      if (t.k === 'num') { next(); return { t: 'num', v: t.v }; }
      if (t.k === 'str') { next(); return { t: 'str', v: t.v }; }
      if (isOp(t, '(')) { next(); const e = expr(); expectOp(')'); return e; }
      if (isOp(t, '-') && t.sp && peek(1).k === 'num' && !peek(1).sp) { next(); return { t: 'num', v: -next().v }; }
      if (t.k === 'id') { if (!t.dollar && RESERVED.has(t.v.toLowerCase())) return null; next(); return t.dollar ? { t: 'var', name: t.v.toLowerCase() } : { t: 'str', v: t.v }; }
      return null;
    }
    function nsCall(mode) {
      const t = next(), ns = NS.get(t.v.toLowerCase()), args = [];
      for (;;) {
        const p = peek();
        if (isId(p, 'and') && ns.andJoin && peek(1).k === 'id' && !peek(1).dollar && peek(2).k === 'num') { next(); args.push({ t: 'str', v: next().v }); args.push(atom()); continue; }
        const a = atom(); if (!a) break; args.push(a);
      }
      let op = null, rhs = null;
      if (mode === 'command' && peek().k === 'op' && ASSIGN.has(peek().v)) { op = next().v; rhs = expr(); }
      return { t: 'ns', name: ns.name, args, mode, op, rhs, pos: t.pos };
    }
    // ---- expressions
    function expr() { return orE(); }
    function orE() { let l = andE(); while (isId(peek(), 'or') || isOp(peek(), '||')) { next(); l = { t: 'bin', op: 'or', l, r: andE() }; } return l; }
    function andE() { let l = notE(); while (isId(peek(), 'and') || isOp(peek(), '&&')) { next(); l = { t: 'bin', op: 'and', l, r: notE() }; } return l; }
    function notE() { if (isId(peek(), 'not') || isOp(peek(), '!')) { next(); return { t: 'not', e: notE() }; } return cmpE(); }
    function cmpE() { let l = addE(); while (peek().k === 'op' && CMP.has(peek().v)) { const op = next().v; l = { t: 'bin', op: op === '==' ? '=' : op === '<>' ? '!=' : op, l, r: addE() }; } return l; }
    function addE() { let l = mulE(); while (isOp(peek(), '+') || isOp(peek(), '-')) { const op = next().v; l = { t: 'bin', op, l, r: mulE() }; } return l; }
    function mulE() { let l = unE(); while (isOp(peek(), '*') || isOp(peek(), '/') || isOp(peek(), '%')) { const op = next().v; l = { t: 'bin', op, l, r: unE() }; } return l; }
    function unE() { if (isOp(peek(), '-')) { next(); return { t: 'neg', e: unE() }; } return prim(); }
    function prim() {
      const t = peek();
      if (t.k === 'num') { next(); return { t: 'num', v: t.v }; }
      if (t.k === 'str') { next(); return { t: 'str', v: t.v }; }
      if (isOp(t, '(')) { next(); const e = expr(); expectOp(')'); return e; }
      if (isOp(t, '?')) { next(); const w = peek(); if (nsOf(w)) return nsCall('query'); if (w.k === 'id') { next(); return { t: 'var', name: w.v.toLowerCase() }; } err('"?" must be followed by a query word (e.g. ? inventory apple)', w); }
      if (isId(t, 'if')) return ifExpr();
      if (t.k === 'id') {
        if (!t.dollar && RESERVED.has(t.v.toLowerCase())) err('Unexpected "' + t.v + '"', t);
        if (nsOf(t)) return nsCall('query');
        next(); return { t: 'var', name: t.v.toLowerCase() };
      }
      if (t.k === 'eof' || t.k === 'nl') err('Unexpected end of line', t);
      return err('Unexpected "' + t.v + '"', t);
    }
    if (opts && opts.expr) { skipNl(); const e = expr(); skipNl(); if (peek().k !== 'eof') err('Unexpected "' + peek().v + '"'); return e; }
    return program();
  }

  // ------------------------------------------------------------------ evaluator
  const isNum = (v) => typeof v === 'number';
  const toNum = (v) => { if (isNum(v)) return v; if (typeof v === 'boolean') return v ? 1 : 0; const f = parseFloat(v); return isNaN(f) ? 0 : f; };
  const truthy = (v) => (isNum(v) ? v !== 0 : typeof v === 'string' ? v !== '' && v !== '0' && v.toLowerCase() !== 'false' : !!v);
  const bool = (b) => (b ? 1 : 0);
  const looksNum = (v) => isNum(v) || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
  const same = (a, b) => (looksNum(a) && looksNum(b) ? Number(a) === Number(b) : String(a).toLowerCase() === String(b).toLowerCase());
  const store = { vars: {}, talk: {}, quests: {} };
  const getVar = (n) => (n in store.vars ? store.vars[n] : n === 'true' ? 1 : 0);
  function evalAst(n, ctx, env) {
    env = env || {}; if (env.steps == null) env.steps = { n: 0 };
    if (++env.steps.n > 20000) throw new QError('Script ran too long (loop?)');
    switch (n.t) {
      case 'seq': { let v = 0; for (const s of n.list) v = evalAst(s, ctx, env); return v; }
      case 'num': case 'str': return n.v;
      case 'var': return getVar(n.name);
      case 'neg': return -toNum(evalAst(n.e, ctx, env));
      case 'truth': return bool(truthy(evalAst(n.e, ctx, env)));
      case 'not': return bool(!truthy(evalAst(n.e, ctx, env)));
      case 'if': return truthy(evalAst(n.c, ctx, env)) ? evalAst(n.a, ctx, env) : (n.b ? evalAst(n.b, ctx, env) : 0);
      case 'assign': {
        const v = evalAst(n.e, ctx, env), cur = getVar(n.name); let r = v;
        if (n.op !== '=') { const a = toNum(cur), b = toNum(v); r = n.op === '+=' ? ((looksNum(cur) && looksNum(v)) ? a + b : String(cur) + String(v)) : n.op === '-=' ? a - b : n.op === '*=' ? a * b : n.op === '/=' ? (b === 0 ? 0 : a / b) : (b === 0 ? 0 : a % b); }
        store.vars[n.name] = r; return r;
      }
      case 'bin': {
        if (n.op === 'and') { const l = evalAst(n.l, ctx, env); return bool(truthy(l) && truthy(evalAst(n.r, ctx, env))); }
        if (n.op === 'or') { const l = evalAst(n.l, ctx, env); return bool(truthy(l) || truthy(evalAst(n.r, ctx, env))); }
        const l = evalAst(n.l, ctx, env), r = evalAst(n.r, ctx, env);
        switch (n.op) {
          case '+': return (looksNum(l) && looksNum(r)) || (isNum(l) && isNum(r)) ? toNum(l) + toNum(r) : String(l) + String(r);
          case '-': return toNum(l) - toNum(r); case '*': return toNum(l) * toNum(r);
          case '/': return toNum(r) === 0 ? 0 : toNum(l) / toNum(r); case '%': return toNum(r) === 0 ? 0 : toNum(l) % toNum(r);
          case '=': return bool(same(l, r)); case '!=': return bool(!same(l, r));
          case '<': return bool(toNum(l) < toNum(r)); case '>': return bool(toNum(l) > toNum(r));
          case '<=': return bool(toNum(l) <= toNum(r)); case '>=': return bool(toNum(l) >= toNum(r));
        }
        throw new QError('Bad operator ' + n.op);
      }
      case 'ns': {
        const ns = NS.get(n.name), args = n.args.map(a => evalAst(a, ctx, env));
        try {
          if (n.mode === 'command' && !(ns.queryWords && args.length && ns.queryWords.includes(String(args[0]).toLowerCase()))) {
            const val = n.rhs ? evalAst(n.rhs, ctx, env) : undefined;
            if (ns.command) { const r = ns.command(args, n.op, val, ctx || {}, env); return r === undefined ? 1 : r; }
            if (n.op) throw new QError('"' + n.name + '" is read-only');
          }
          if (!ns.query) throw new QError('"' + n.name + '" cannot be used as a question - it is a command');
          const r = ns.query(args, ctx || {}, env); return r === undefined ? 0 : r;
        } catch (e) { if (e instanceof QError) { if (e.pos < 0) e.pos = n.pos; throw e; } throw e; }
      }
    }
    throw new QError('Unknown node ' + n.t);
  }
  // run: never throws. { ok, value, error, pos }
  function run(code, ctx, env) {
    try { const ast = parse(String(code == null ? '' : code), env && env.expr ? { expr: true } : null); const v = evalAst(ast, ctx || {}, Object.assign({ depth: 0 }, env || {})); if (Q.hooks.afterRun) Q.hooks.afterRun(); return { ok: true, value: v }; }
    catch (e) { return { ok: false, value: 0, error: e.message, pos: e.pos != null ? e.pos : -1 }; }
  }
  const evaluate = (code, ctx, env) => { const r = run(code, ctx, env); if (!r.ok) throw new QError(r.error, r.pos); return r.value; };
  const check = (code, asExpr) => { try { parse(String(code || ''), asExpr ? { expr: true } : null); return { ok: true }; } catch (e) { return { ok: false, error: e.message, pos: e.pos }; } };
  const docs = () => Array.from(NS.values()).map(s => ({ name: s.name, category: s.category, doc: s.doc, usage: s.usage, examples: s.examples, macro: !!s.macro, canQuery: !!s.query, canCommand: !!s.command })).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const lineCol = (code, pos) => { if (pos == null || pos < 0) return null; const pre = String(code).slice(0, pos).split('\n'); return { line: pre.length, col: pre[pre.length - 1].length + 1 }; };
  const resetStore = () => { store.vars = {}; store.talk = {}; store.quests = {}; };
  const Q = { hooks: { afterRun: null }, QError, tokenize, parse, run, evaluate, evalAst, check, docs, lineCol, registerNamespace, registerMacro, unregister, has: (n) => NS.has(String(n).toLowerCase()), macros: () => MACROS, store, getVar, resetStore, util: { toNum, truthy, bool, looksNum, same } };
  if (typeof module !== 'undefined' && module.exports) module.exports = Q; else window.QLang = Q;
})();
