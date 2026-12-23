// node tools/test-qlang.js - the query language: every example from the design plus errors, nesting, macros and extension
const assert = require('assert'); const Q = require('../js/qlang/core.js'); require('../js/qlang/builtins.js')(Q);
const bag = { apple: 3, sword: 3 }, P = { hp: 50 };
Q.registerNamespace('inventory', { andJoin: true, queryWords: ['contains'],
  query(a) { if (String(a[0]).toLowerCase() === 'contains') { for (let i = 1; i + 1 < a.length; i += 2) if ((bag[a[i]] || 0) < a[i + 1]) return 0; return 1; } return bag[a[0]] || 0; },
  command(a) { bag[a[0]] = (bag[a[0]] || 0) + (a[1] == null ? 1 : a[1]); return 1; } });
Q.registerNamespace('stat', { query: (a) => P[String(a[0]).toLowerCase()], command(a, op, v) { const k = String(a[0]).toLowerCase(); P[k] = op === '+=' ? P[k] + v : op === '-=' ? P[k] - v : v; return P[k]; } });
const v = (c) => { const r = Q.run(c); assert(r.ok, c + ' -> ' + r.error); return r.value; };
assert.strictEqual(v('IF inventory contains apple 3 and sword 3'), 1); assert.strictEqual(v('IF inventory contains apple 4 and sword 3'), 0); assert.strictEqual(v('IF inventory contains apple 3 and sword 3 and shield 1'), 0);
assert.strictEqual(v('? inventory apple'), 3); assert.strictEqual(v('? inventory pear'), 0);
v('Stat Hp += 10'); assert.strictEqual(P.hp, 60); v('stat hp -= 5'); assert.strictEqual(P.hp, 55);
v('Inventory apple 1'); assert.strictEqual(bag.apple, 4); v('inventory apple -2'); assert.strictEqual(bag.apple, 2);
v('Var tval = 1'); assert.strictEqual(Q.getVar('tval'), 1); assert.strictEqual(v('If tval = 3 then 1 else 0'), 0); v('tval = 3'); assert.strictEqual(v('If tval = 3 then 1 else 0'), 1);
v('Setbit tval 4 1'); assert.strictEqual(Q.getVar('tval'), 19); v('Setbit tval 4 0'); assert.strictEqual(Q.getVar('tval'), 3);
v('var tval1 = 5'); v('var tval3 = 5'); assert.strictEqual(v('If ((tval+tval1)-tval3) = 3 then 1 else 0'), 1);
// nesting, brackets, precedence, logic, text, blocks
assert.strictEqual(v('if tval = 3 then if tval1 = 5 then "a" else "b" else "c"'), 'a'); assert.strictEqual(v('if tval = 9 then if tval1 = 5 then "a" else "b" else "c"'), 'c');
assert.strictEqual(v('2 + 3 * 4'), 14); assert.strictEqual(v('(2 + 3) * 4'), 20); assert.strictEqual(v('not (1 = 2) and 1'), 1); assert.strictEqual(v('1 = 2 or 3 > 2'), 1); assert.strictEqual(v('1 == 1 && 2 != 3'), 1);
assert.strictEqual(v('"Ab" = "aB"'), 1); assert.strictEqual(v('{ var a = 2; a = a * 5; a + 1 }'), 11); assert.strictEqual(v('stat hp > 20 and inventory apple >= 2'), 1); assert.strictEqual(v('"x" + 1'), 'x1');
assert.strictEqual(v('if tval = 3 then\n 7\nelse\n 8'), 7); assert.strictEqual(v('tval4 = 1\n? tval4'), 1); assert.strictEqual(v('min 5 (tval+1)'), 4); assert.strictEqual(v('true'), 1); assert.strictEqual(v('? stat hp'), 55);
// errors never throw out of run()
for (const bad of ['if tval then', '1 +', '? 5', 'stat hp +=', '(1', '"abc', 'tval @ 3']) { const r = Q.run(bad); assert(!r.ok && r.error, 'should fail: ' + bad); }
assert.strictEqual(Q.run('setbit').ok, false); assert.deepStrictEqual(Q.lineCol('a\nbc', 3), { line: 2, col: 2 }); assert(Q.run('while 1 then 1').ok === false);
// macros = new keywords without JavaScript, and extension by registerNamespace
Q.registerMacro('heal', { params: ['n'], code: 'stat hp += $1', description: 'heal' }); v('heal 10'); assert.strictEqual(P.hp, 65);
Q.registerMacro('rich', { params: ['n'], code: 'inventory contains gold $1', description: '' }); bag.gold = 5; assert.strictEqual(v('if rich 5 then 1 else 0'), 1); assert.strictEqual(v('rich 6'), 0);
Q.registerNamespace('weather', { category: 'world', doc: 'x', query: () => 'rain' }); assert.strictEqual(v('weather = "rain"'), 1); assert(Q.docs().some(d => d.name === 'weather'));
Q.registerMacro('loop', { params: [], code: 'loop' }); assert.strictEqual(Q.run('loop').ok, false);
console.log('qlang tests passed');
