/* QLang builtins - the words that need no game: var / bit tools / maths / random / text / say.  Game words live in js/qlang/game.js.
 * Add a new word here (or anywhere) with Q.registerNamespace(...) - nothing else has to change. */
(function () {
  'use strict';
  function install(Q) {
    const { toNum, bool } = Q.util, S = Q.store;
    const reg = (n, spec) => Q.registerNamespace(n, spec);
    reg('var', { category: 'variables', doc: 'Read a global variable: ? var tval  (same as just writing tval).', usage: ['? var <name>', 'var <name> = <expr>'], examples: ['var tval = 1', '? var tval'], query: (a) => Q.getVar(String(a[0] || '').toLowerCase()), command: undefined });
    // "var x = 1" is parsed by the language itself; this keyword form is only the question "? var x".
    reg('setbit', { category: 'variables', doc: 'Set bit <pos> (0 = lowest) of a variable to 1 or 0.', usage: ['setbit <var> <pos> <0|1>'], examples: ['setbit tval 4 1', 'setbit tval 4 0'],
      command(a) { const n = String(a[0] || '').toLowerCase(), pos = Math.floor(toNum(a[1])), on = toNum(a[2]) !== 0; if (!n) throw new Q.QError('setbit needs a variable name'); if (pos < 0 || pos > 30) throw new Q.QError('bit position must be 0..30'); let v = Math.floor(toNum(Q.getVar(n))); v = on ? (v | (1 << pos)) : (v & ~(1 << pos)); S.vars[n] = v; return v; } });
    reg('getbit', { category: 'variables', doc: 'Is bit <pos> of a variable set? 1 or 0.', usage: ['? getbit <var> <pos>'], examples: ['getbit tval 4 = 1'], query: (a) => bool((Math.floor(toNum(Q.getVar(String(a[0]).toLowerCase()))) >> Math.floor(toNum(a[1]))) & 1) });
    reg('rand', { category: 'maths', doc: 'Random whole number from 0 up to (but not including) n.', usage: ['rand <n>'], examples: ['if rand 10 < 3 then 1 else 0'], query: (a) => Math.floor(Math.random() * Math.max(1, toNum(a[0] || 2))) });
    reg('min', { category: 'maths', doc: 'Smaller of two numbers.', usage: ['min <a> <b>'], examples: ['min 5 (tval+1)'], query: (a) => Math.min(toNum(a[0]), toNum(a[1])) });
    reg('max', { category: 'maths', doc: 'Larger of two numbers.', usage: ['max <a> <b>'], examples: ['max 0 (stat hp)'], query: (a) => Math.max(toNum(a[0]), toNum(a[1])) });
    reg('abs', { category: 'maths', doc: 'Absolute value.', usage: ['abs <n>'], examples: ['abs (tval-10)'], query: (a) => Math.abs(toNum(a[0])) });
    reg('floor', { category: 'maths', doc: 'Round down.', usage: ['floor <n>'], examples: ['floor (tval/2)'], query: (a) => Math.floor(toNum(a[0])) });
    reg('say', { category: 'output', doc: 'Show a message to the player (or in the test console).', usage: ['say "text"'], examples: ['say "Hello"'], command(a, op, v, ctx) { const m = a.join(' '); if (ctx.log) ctx.log(m); else if (ctx.toast) ctx.toast(m); return 1; }, query: () => 0 });
    reg('len', { category: 'text', doc: 'Length of a text.', usage: ['len "text"'], examples: ['len "hello"'], query: (a) => String(a[0] == null ? '' : a[0]).length });
    return Q;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = install; else if (window.QLang) install(window.QLang);
})();
