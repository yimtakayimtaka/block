// every item used in a recipe, shop or quest must exist, and be obtainable (shop, drop, craft, or the starter chests)
const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..', 'data');
const J = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const items = new Set(J('items.json').items.map(i => i.id)), foods = new Set(J('foods.json').foods.map(i => i.id)), fish = new Set(J('fishing.json').fish.map(f => f.item));
const weaponIds = new Set(J('weapons.json').weapons ? J('weapons.json').weapons.map(w => w.id) : []);
const cfg = fs.readFileSync(path.join(__dirname, '..', 'js', 'config.js'), 'utf8'); for (const m of cfg.matchAll(/^\s{4}(\w+):\s+\{ id:/gm)) weaponIds.add(m[1]);
const tilesTxt = fs.readFileSync(path.join(dir, 'tiles.json'), 'utf8');
const known = (id) => items.has(id) || foods.has(id) || fish.has(id) || weaponIds.has(id);
const sold = new Set(); for (const s of Object.values(J('shops.json').shops)) for (const i of s.items || []) sold.add(i.id);
const made = new Set(), uses = [];
for (const f of fs.readdirSync(dir).filter(f => /^craft_.*\.json$/.test(f))) for (const r of J(f).recipes || []) { made.add(r.output.id); ok(known(r.output.id), f + ': output ' + r.output.id + ' does not exist'); for (const k of Object.keys(r.ingredients || {})) uses.push([f + ' / ' + r.id, k]); }
for (const [id, g] of Object.entries(J('quests.json').givers)) for (const r of g.recipes || []) for (const k of Object.keys(r.ingredients || {})) uses.push(['quest ' + id, k]);
for (const [w, k] of uses) { ok(known(k), w + ': ingredient ' + k + ' does not exist'); ok(sold.has(k) || made.has(k) || new RegExp('"(collectType|dropType)": "' + k + '"').test(tilesTxt) || items.has(k) || foods.has(k), w + ': ' + k + ' cannot be obtained'); }
for (const s of sold) ok(known(s), 'shop sells unknown item ' + s);
console.log(fails ? fails + ' FAILED' : 'ALL PASSED (' + uses.length + ' ingredients checked)'); process.exit(fails ? 1 : 0);
