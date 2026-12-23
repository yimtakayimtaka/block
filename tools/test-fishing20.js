// Data + ring checks for update 20.  node tools/test-fishing20.js
const fs = require('fs'), path = require('path'); const root = path.join(__dirname, '..');
global.window = global; eval(fs.readFileSync(path.join(root, 'js/ringgame.js'), 'utf8'));
const R = window.RingGame; let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok  ', m); };
const fish = JSON.parse(fs.readFileSync(path.join(root, 'data/fishing.json'), 'utf8'));
const foods = JSON.parse(fs.readFileSync(path.join(root, 'data/foods.json'), 'utf8')).foods;
eval(fs.readFileSync(path.join(root, 'js/fishing_fallback.js'), 'utf8')); ok(JSON.stringify(window.FISHING_FALLBACK) === JSON.stringify(fish), 'fishing fallback in sync');
eval(fs.readFileSync(path.join(root, 'js/invdata_fallback.js'), 'utf8'));
const fbFoods = (window.INV_FALLBACK['foods.json'] || window.INV_FALLBACK.foods || {}).foods || [];
let prev = 0;
for (const f of fish.fish) {
  ok(f.ring && f.ring.maxOuter >= f.ring.minOuter && f.ring.maxSpeed >= f.ring.minSpeed && typeof f.bobs === 'number' && /^[sl]+$/.test(f.bobPattern), f.id + ' ring/bob fields');
  const fd = foods.find(x => x.id === f.item); ok(fd && fd.prims && fd.prims.length >= 8, f.id + ' food has model (' + (fd && fd.prims && fd.prims.length) + ' prims)');
  const fb = fbFoods.find(x => x.id === f.item); ok(fb && JSON.stringify(fb.prims) === JSON.stringify(fd.prims), f.id + ' model in fallback');
  ok(fd.prims.every(p => ['box','sphere','cylinder','cone'].includes(p.type) && p.pos.length === 3 && p.size.length === 3 && /^#/.test(p.color)), f.id + ' prims valid');
  const s = R.create(f.ring, { seed: 5 }); R.update(s, 0.001); for (let i = 0; i < 4000; i++) R.update(s, 0.01);
  const z = s.stats.miss; ok(z >= 0, f.id + ' simulates (' + s.zones.length + ' zones live)');
}
const dens = fish.fish.map(f => f.ring.maxOuter); ok(dens.every((v, i) => !i || v >= dens[i - 1]), 'difficulty rises minnow -> koi');
{ // reel time -> number of zones: bigger time = more hits needed, and each fish's plan is sensible
  const sim = (f, T) => { const st = R.create(R.norm(f.ring), { cfg: fish.ringCfg, seed: 7 }); let n = 0, t = 0; const seen = new Set(); while (t < T) { R.update(st, 0.02); t += 0.02; for (const z of st.zones) if (!seen.has(z) && (z.a0 + z.a1) / 2 <= st.theta) { seen.add(z); n++; } } return n; };
  const k = fish.fish.find(x => x.id === 'koi'), m = fish.fish.find(x => x.id === 'minnow');
  ok(sim(m, 5) >= 3 && sim(m, 10) > sim(m, 5), 'minnow: 5 s = ' + sim(m, 5) + ' zones, 10 s = ' + sim(m, 10));
  ok(sim(k, 15) > sim(m, 5), 'koi 15 s needs more zones than minnow 5 s (' + sim(k, 15) + ' vs ' + sim(m, 5) + ')');
  ok(fish.fish.map(f => f.reelTime).join() === '5,8,10,15', 'reel times 5 / 8 / 10 / 15 s');
}
process.exit(bad ? 1 : 0);
