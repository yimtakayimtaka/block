// Insects: the butterflies, ladybird and spider use their own skeletons (insect / spider). This file upgrades older
// saved animal lists, makes flying insects settle now and then, and plays the dying animation.
(function (root) {
  'use strict';
  const DEFS = /*DEFS*/[{"kind":"blue_butterfly","name":"Blue Butterfly","group":"insect","hp":1,"speed":1.4,"scale":0.3,"drops":[],"size":0.3,"hover":1.1,"critter":true,"character":{"name":"Blue Butterfly","skeleton":"insect","parts":{"body":"butterfly_body","head":"butterfly_head","abdomen":"butterfly_abdomen","wings":"butterfly_wings","legs":"insect_legs"},"skinColor":"#38bdf8","shirtColor":"#38bdf8","pantsColor":"#1e293b","accentColor":"#f8fafc","shoeColor":"#1d4ed8","anims":{"idle":"insect_sit","walk":"insect_fly"}}},{"kind":"red_butterfly","name":"Red Butterfly","group":"insect","hp":1,"speed":1.6,"scale":0.3,"drops":[],"size":0.3,"hover":1.3,"critter":true,"character":{"name":"Red Butterfly","skeleton":"insect","parts":{"body":"butterfly_body","head":"butterfly_head","abdomen":"butterfly_abdomen","wings":"butterfly_wings","legs":"insect_legs"},"skinColor":"#ef4444","shirtColor":"#ef4444","pantsColor":"#1f2937","accentColor":"#fde047","shoeColor":"#7f1d1d","anims":{"idle":"insect_sit","walk":"insect_fly"}}},{"kind":"yellow_butterfly","name":"Yellow Butterfly","group":"insect","hp":1,"speed":1.3,"scale":0.3,"drops":[],"size":0.3,"hover":1.0,"critter":true,"character":{"name":"Yellow Butterfly","skeleton":"insect","parts":{"body":"butterfly_body","head":"butterfly_head","abdomen":"butterfly_abdomen","wings":"butterfly_wings","legs":"insect_legs"},"skinColor":"#fde047","shirtColor":"#fde047","pantsColor":"#422006","accentColor":"#f97316","shoeColor":"#f59e0b","anims":{"idle":"insect_sit","walk":"insect_fly"}}},{"kind":"ladybird","name":"Ladybird","group":"insect","hp":1,"speed":0.7,"scale":0.22,"drops":[],"size":0.15,"hover":0.0,"critter":true,"character":{"name":"Ladybird","skeleton":"insect","parts":{"body":"ladybird_body","head":"ladybird_head","abdomen":null,"wings":"ladybird_shell","legs":"insect_legs"},"skinColor":"#dc2626","shirtColor":"#dc2626","pantsColor":"#111827","accentColor":"#f8fafc","shoeColor":"#111827","anims":{"idle":"insect_rest","walk":"insect_crawl"}}},{"kind":"spider","name":"Spider","group":"insect","hp":8,"speed":1.6,"scale":0.6,"drops":["fiber"],"size":0.5,"hover":0.0,"critter":false,"character":{"name":"Spider","skeleton":"spider","parts":{"body":"spider_body","head":"spider_head","abdomen":"spider_abdomen","legs":"spider_legs"},"skinColor":"#3f3f46","shirtColor":"#3f3f46","pantsColor":"#18181b","accentColor":"#ef4444","shoeColor":"#18181b","anims":{"idle":"spider_idle","walk":"spider_walk"}}}]/*END*/;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const isInsect = (d) => !!d && d.group === 'insect';
  // old lists had butterflies built from the four-legged animal parts: swap those for the insect models
  function upgrade(defs) {
    let changed = false;
    const out = (defs || []).map(d => {
      const n = DEFS.find(x => x.kind === d.kind), c = d.character;
      if (!n || d.group || !c || c.skeleton !== 'quadruped' || !c.parts || c.parts.body !== 'pig_body' || c.parts.head !== 'cat_q_head') return d;
      changed = true;
      return Object.assign({}, d, { group: 'insect', scale: n.scale, character: clone(n.character) });
    });
    if (changed && !out.some(d => d.kind === 'spider')) out.push(clone(DEFS.find(d => d.kind === 'spider')));
    return out;
  }

  // ---------------- in the game
  const PERCH = { every: [7, 14], stay: [2.5, 5.5], startle: 1.6, die: 1.8 };
  const rand = (r, rng) => r[0] + (r[1] - r[0]) * rng();
  // env: { def(a), ground(x, z), players(), rng() }  -> true while the insect is sitting (it does not walk its path)
  function step(a, dt, env) {
    const d = env.def(a);
    if (!isInsect(d) || !(a.hover > 0)) return false;
    const rng = env.rng || Math.random;
    const b = a.bug || (a.bug = { wait: rand(PERCH.every, rng), sit: 0, flutter: 0, t: 0, anim: '' });
    b.t += dt;
    const near = env.players().some(p => p && p.pos && Math.hypot(p.pos.x - a.pos.x, p.pos.z - a.pos.z) < PERCH.startle);
    if (b.sit > 0) {
      b.sit -= dt;
      if (near || a.hitFlash > 0) { b.sit = 0; b.flutter = 1.2; }
      if (b.sit <= 0) { b.wait = rand(PERCH.every, rng); return false; }
      a.pos.y = env.ground(a.pos.x, a.pos.z) + 0.04;
      pose(a, b.anim, b.t);
      return true;
    }
    if (b.flutter > 0 || a.hitFlash > 0) {   // startled: beat the wings fast while it climbs away
      b.flutter = Math.max(0, b.flutter - dt);
      b.fast = true;
    } else b.fast = false;
    b.wait -= dt;
    if (b.wait <= 0 && !near) { b.sit = rand(PERCH.stay, rng); b.anim = rng() < 0.65 ? 'insect_sit' : 'insect_still'; }
    return false;
  }
  function pose(a, anim, t) {
    const R = root.CharRig, an = R && R.getAnimation(anim);
    if (a.mesh) a.mesh.position.copy(a.pos);
    if (a.actor && an) R.playAt(a.actor.rig, an, an.loop ? t : Math.min(t, R.animDuration(an)));
  }
  // called after the normal walk update, so a startled insect flutters instead of flying calmly
  function after(a) { if (a.bug && a.bug.fast) pose(a, 'insect_flutter', a.bug.t); }

  // defeated insects stay for a moment and play their dying animation
  const alive = new Set(), dying = [];
  function corpses(animals, dt, env) {
    const here = new Set(animals);
    for (const a of alive) if (!here.has(a)) { alive.delete(a); if (a.hp <= 0 && a.mesh && a.actor) { env.scene.add(a.mesh); dying.push({ a, t: 0 }); } }
    for (const a of animals) if (!alive.has(a) && isInsect(env.def(a))) alive.add(a);
    for (let i = dying.length - 1; i >= 0; i--) {
      const c = dying[i], a = c.a; c.t += dt;
      if (c.t >= PERCH.die) { env.scene.remove(a.mesh); dying.splice(i, 1); continue; }
      a.pos.y = Math.max(env.ground(a.pos.x, a.pos.z), a.pos.y - dt * 3);
      pose(a, a.actor.rig.skeleton.id === 'spider' ? 'spider_die' : 'insect_die', c.t);
    }
  }
  function clear(scene) { alive.clear(); for (const c of dying.splice(0)) scene.remove(c.a.mesh); }

  const api = { DEFS, PERCH, isInsect, upgrade, step, after, corpses, clear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Insects = api;
})(typeof window !== 'undefined' ? window : globalThis);
