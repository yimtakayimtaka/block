const { PlantSim } = require('../js/plantsim.js'); const data = require('../data/plants.json');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
function run(opts, bot, days) { const s = new PlantSim(data, opts); const stages = []; for (let i = 0; i < days * 20 && !s.over; i++) { s.step(0.05); if (bot) bot(s); const st = s.stage.split(' (')[0]; if (stages[stages.length - 1] !== st) stages.push(st); } s.stages = stages; return s; }
const waterer = (s) => { if (s.germinated || s.water_ < 0.5) { if (s.water_ < 0.5) s.water(s.pot.volume * 0.25); } };
// healthy tomato in the sun with a good bot
let s = run({ plant: 'tomato', pot: 'clay_large', soil: 'loam', area: 'sun', seed: 3 }, (s) => { waterer(s); for (const x of s.sites.slice()) if (x.kind === 'ripe') s.pluck('fruit', x.id); }, 90);
console.log('stages', s.stages.join(' > '), 'harvest', s.harvested, 'lost', s.lost, 'h', s.height.toFixed(2), 'stems', s.stems.length, 'leaves', s.leaves.length, 'over', s.over, 't', s.t.toFixed(1));
ok(s.germinated, 'germinated'); ok(s.harvested > 0, 'harvested fruit');
const order = ['Sprout', 'Splitting', 'Growing', 'Budding', 'Flowering', 'Fruiting', 'Harvest window']; let last = -1, inorder = true; for (const st of s.stages) { const i = order.indexOf(st); if (i >= 0) { if (i < last && !['Fruiting', 'Flowering', 'Budding'].includes(st)) inorder = false; last = Math.max(last, i); } }
ok(inorder, 'stage order ' + s.stages.join(','));
ok(s.stages.includes('Budding') && s.stages.includes('Flowering') && s.stages.includes('Fruiting'), 'bud/flower/fruit seen');
ok(s.quality > 0.3, 'quality ' + s.quality);
// neglect: no water kills / dries
let n = run({ plant: 'tomato', pot: 'clay_small', soil: 'sandy', area: 'sun', seed: 4 }, null, 60);
ok(n.over === 'dead' || n.leaves.some(l => l.dry >= 1) || !n.germinated, 'neglect dries ' + n.over);
// dark cupboard stunts
let d = run({ plant: 'tomato', pot: 'clay_large', soil: 'loam', area: 'dark', seed: 5 }, waterer, 30); let b = run({ plant: 'tomato', pot: 'clay_large', soil: 'loam', area: 'sun', seed: 5 }, waterer, 30);
ok(b.bio > d.bio * 1.5, 'sun grows faster than dark ' + b.bio.toFixed(1) + ' vs ' + d.bio.toFixed(1));
// led + heater in the dark helps
let l = new PlantSim(data, { plant: 'tomato', pot: 'clay_large', soil: 'loam', area: 'dark', seed: 5 }); l.addGadget('led_light'); l.addGadget('heater'); for (let i = 0; i < 600; i++) { l.step(0.05); waterer(l); }
ok(l.bio > d.bio * 2, 'led + heater beats dark ' + l.bio.toFixed(1)); ok(l.env.temp > d.env.temp + 4, 'heater raises temperature');
ok(!l.thermometer && (l.addGadget('thermometer'), l.thermometer), 'thermometer gadget');
// pruning
let p = run({ plant: 'tomato', pot: 'clay_large', soil: 'loam', area: 'sun', seed: 3 }, waterer, 25);
const br = p.stems.filter(x => x.order >= 1 && x.len > 0.1)[0]; const leavesBefore = p.leaves.length, stemsBefore = p.stems.length; ok(!!br, 'has branch');
const ch = p.stems.filter(x => x.parent === br.id).length; const r = p.cut(br.id, 0.5); ok(br.len > 0 && br.capped && br.cut, 'truncated + capped'); ok(p.stems.length <= stemsBefore, 'children beyond cut removed');
const stubs = br.stubs.length; ok(stubs >= 1, 'stub waiting'); const kidsBefore = p.stems.filter(x => x.parent === br.id).length;
for (let i = 0; i < 120; i++) { p.step(0.05); waterer(p); } ok(p.stems.filter(x => x.parent === br.id).length > kidsBefore - 0 && p.stems.some(x => x.parent === br.id && x.at > 0.4), 'new branches grow round the cut');
const whole = p.stems.filter(x => x.order >= 2)[0]; if (whole) { const par = p.stem(whole.parent); p.cut(whole.id, 0.02); ok(!p.stem(whole.id) && par.stubs.length >= 1, 'whole branch removed leaves a stub'); }
const lf = p.leaves[0]; ok(p.pluck('leaf', lf.id) && !p.leaves.some(x => x.id === lf.id), 'leaf plucked');
// bugs + spray
let g = run({ plant: 'tomato', pot: 'clay_large', soil: 'loam', area: 'sun', seed: 8 }, waterer, 30); g.leaves.slice(0, 5).forEach(l => l.bugs = 0.6); const pos = g.leafPos(g.leaves[0]); const killed = g.spray(pos[0], pos[1], pos[2], 0.3); ok(killed >= 1 && g.leaves[0].bugs === 0, 'spray removes bugs ' + killed);
// auto water
let a = new PlantSim(data, { plant: 'tomato', pot: 'clay_small', soil: 'sandy', area: 'sun', seed: 6 }); a.addGadget('auto_water'); for (let i = 0; i < 1200; i++) a.step(0.05); ok(a.over !== 'dead' && a.autoUsed > 0, 'auto water keeps it alive ' + a.over + ' ' + a.autoUsed.toFixed(0));
// overwatering hurts
let o = new PlantSim(data, { plant: 'tomato', pot: 'clay_small', soil: 'clay', area: 'sun', seed: 6 }); for (let i = 0; i < 400; i++) { o.step(0.05); o.water(300); } ok(o.spilled > 0 && o.factors().waterF < 1, 'overwatering spills + stresses');
// save/restore
const js = p.serialize(); const q = PlantSim.restore(data, js); ok(q.stems.length === p.stems.length && q.t === p.t && q.stage === p.stage, 'restore'); const hq = q.height; q.step(1); p.step(1); ok(Math.abs(q.height - p.height) < 1e-9, 'restored sim is identical');
// other plants run
for (const id of ['chilli', 'blueberry']) { const x = run({ plant: id, pot: 'ceramic_large', soil: 'compost', area: 'sun', seed: 2 }, (s) => { waterer(s); for (const y of s.sites.slice()) if (y.kind === 'ripe') s.pluck('fruit', y.id); }, 90); ok(x.harvested > 0, id + ' harvests ' + x.harvested + ' ' + x.stages.join('>') + ' T' + x.t.toFixed(0)); }
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
