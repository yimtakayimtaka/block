// node tools/test-talk.js - the talk engine against the example talk script from the design (items, options, if / else, saved position, reward once)
const assert = require('assert'), fs = require('fs'), path = require('path');
const Q = require('../js/qlang/core.js'); require('../js/qlang/builtins.js')(Q); const Talk = require('../js/talk/engine.js');
const file = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '../data/talk/' + n + '.json'), 'utf8'));
// a fake player + inventory: words registered the same way the game does it
const bag = {}; const give = (p, id, n) => { id = id.replace(/^i(?=[A-Z])/, '').toLowerCase(); bag[id] = (bag[id] || 0) + n; };
Q.registerNamespace('inventory', { andJoin: true, query(a) { const w = String(a[0]).toLowerCase(); if (w === 'contains') { for (let i = 1; i + 1 < a.length; i += 2) if ((bag[String(a[i]).replace(/^i(?=[A-Z])/, '').toLowerCase()] || 0) < a[i + 1]) return 0; return 1; } return bag[String(a[0]).toLowerCase()] || 0; }, command(a) { give(null, a[0], a[1] == null ? 1 : a[1]); return 1; } });
Q.registerNamespace('stat', { query: (a) => (a[0] === 'hp' ? 80 : 0) });
const mkctx = (key) => ({ key, give, p: {}, roles: { nme: { name: 'Bob' }, hro: { name: 'Ann', p: {} } }, resolveRole: (t, r) => ({ name: t }) });
const script = Talk.parseScript(file('bridge_builder').script);
assert.deepStrictEqual(script.warnings.filter(w => w.row), [], 'no warnings: ' + JSON.stringify(script.warnings));
const says = (r) => { const out = []; let e = r.next(); while (e.type === 'say') { out.push(e.role + ':' + e.text); e = r.next(); } return { out, e }; };

// 1) first visit, chooses "No" -> talk ends, position saved at the item line
Q.resetStore(); let r = new Talk.Run(script, mkctx('bridge|bob'));
let s = says(r); assert.strictEqual(s.out.length, 7);
{ Q.resetStore(); const q = new Talk.Run(script, mkctx('grid|bob')); let ev = q.next(); while (!/do you have/.test(ev.text)) ev = q.next(); assert.strictEqual(ev.items && ev.items.items.length, 2, 'items shown with the question'); Q.resetStore(); r = new Talk.Run(script, mkctx('bridge|bob')); s = says(r); } assert.strictEqual(s.e.type, 'options'); assert.deepStrictEqual(s.e.options.map(o => o.key + o.text), ['1Yes', '2No']);
assert.strictEqual(r.grid.items.length, 2); assert.strictEqual(r.grid.kind, 'need');
let e = r.choose('2'); assert.strictEqual(e.type, 'say'); assert(/come back/.test(e.text)); e = r.next(); assert.strictEqual(e.type, 'end');
assert(Q.store.talk['bridge|bob'].pos > 0, 'position saved by <S>');
// 2) comes back: resumes at the saved line (not at "Hi how are you"), says Yes without the items
r = new Talk.Run(script, mkctx('bridge|bob')); e = r.next(); assert(/do you have/.test(e.text), 'resumed: ' + e.text); e = r.next(); assert.strictEqual(e.type, 'options');
e = r.choose('1'); assert(/let me check/.test(e.text)); e = r.next(); assert(/dont have all/.test(e.text), e.text); e = r.next(); assert.strictEqual(e.type, 'end'); assert(!bag.wood, 'nothing taken');
// 3) with the items: items are removed, reward shown, given once
bag.wood = 5; bag.stone = 3;
r = new Talk.Run(script, mkctx('bridge|bob')); r.next(); r.next(); e = r.choose('1'); e = r.next(); assert(/Thanks alot/.test(e.text)); e = r.next(); assert(/Here's your reward/.test(e.text)); e = r.next(); assert.strictEqual(e.type, 'wait'); assert.strictEqual(e.items.kind, 'reward'); assert.strictEqual(e.items.items.length, 2);
assert.strictEqual(bag.wood, 0); assert.strictEqual(bag.stone, 0); e = r.next(); assert(/Thanks for all your help/.test(e.text)); assert.strictEqual(bag.coin, 25); assert.strictEqual(bag.apple, 3); assert.strictEqual(r.rewarded, true);
e = r.next(); assert.strictEqual(e.type, 'end');
// 4) later: reward already given -> just a thank you, no second reward
bag.wood = 5; bag.stone = 3; r = new Talk.Run(script, mkctx('bridge|bob')); e = r.next(); assert(/do you have|Thanks for all/.test(e.text));
if (/do you have/.test(e.text)) { r.next(); e = r.choose('1'); e = r.next(); e = r.next(); assert(/Thanks for all your help/.test(e.text), e.text); assert.strictEqual(bag.coin, 25, 'no second reward'); }
// 5) the door example: branching on a variable another object set, text queries, <q> code
const door = Talk.parseScript(file('mountain_door').script); assert.deepStrictEqual(door.warnings.filter(w => w.row), []);
Q.resetStore(); r = new Talk.Run(door, mkctx('door|npc')); e = r.next(); assert.strictEqual(e.text, 'Hello Ann! You look like you have 80 health.'); e = r.next(); assert(/Please go and knock/.test(e.text), e.text);
Q.run('tval4 = 1'); r = new Talk.Run(door, mkctx('door|npc2')); r.next(); e = r.next(); assert(/knocked the mountain door/.test(e.text)); e = r.next(); assert(/apple/.test(e.text)); assert.strictEqual(bag.apple >= 4, true); e = r.next(); assert(/any time/.test(e.text), e.text); e = r.next(); assert.strictEqual(e.type, 'end'); assert.strictEqual(Q.getVar('tval4'), 2);
// 5b) talking again after being told to knock: the question is asked again, so knocking afterwards completes the task
Q.resetStore(); r = new Talk.Run(door, mkctx('door|again')); r.next(); e = r.next(); assert(/Please go and knock/.test(e.text)); r.next();
r = new Talk.Run(door, mkctx('door|again')); e = r.next(); assert(/Please go and knock/.test(e.text), 'repeat visit: ' + e.text);
Q.run('tval4 = 1'); r = new Talk.Run(door, mkctx('door|again')); e = r.next(); assert(/knocked the mountain door/.test(e.text), 'after knocking: ' + e.text);
// 5c) a saved place that leads nowhere starts again instead of saying nothing
Q.resetStore(); Q.store.talk['door|stale'] = { pos: 99 }; r = new Talk.Run(door, mkctx('door|stale')); e = r.next(); assert.strictEqual(e.type, 'say');
// 6) roles and lint
const lint = Talk.parseScript('<talk x\\hi\\<t>\n<jump <nowhere\nplain words\n<if\\1 +\n'); assert(lint.warnings.length >= 4, JSON.stringify(lint.warnings));
const rr = new Talk.Run('<set usr2\\player2\n<talk u2\\I am <usr2>\\<t>\n', Object.assign(mkctx('roles'), { resolveRole: (t) => ({ name: t === 'player2' ? 'Zed' : t }) })); e = rr.next(); assert.strictEqual(e.text, 'I am Zed'); assert.strictEqual(e.role, 'usr2');
Talk.registerTag('shout', (run, a) => { run.extra.shout = a; }, 'test'); const rt = new Talk.Run('<shout loud\n<talk n\\x\\<t>', mkctx('t')); assert.strictEqual(rt.next().extra.shout, 'loud');
console.log('talk tests passed');
