// Liked and disliked foods. An animal follows a player who holds something it likes and eats it from their hand;
// something it dislikes held close by makes it run away, turn angry or grow weak. Pure logic (tools/test-animalfood.js).
(function (root) {
  'use strict';
  const RANGE = { notice: 6, lose: 10, reach: 1.2, chew: 0.9, rest: 2.5, scare: 5, safe: 9, hit: 1.4, cool: 1.5 };
  const ACTIONS = [{ v: 'flee', l: 'runs away' }, { v: 'angry', l: 'gets angry and attacks' }, { v: 'weaken', l: 'grows weak (slow, takes double damage)' }];
  // used until the animal is given its own lists in the studio (an empty list there means "nothing")
  const DEFAULTS = {
    cow: { likes: ['apple', 'bread'], dislikes: ['burnt_cake'], dislikeAction: 'angry' },
    sheep: { likes: ['fiber', 'apple'], dislikes: ['chilli'], dislikeAction: 'flee' },
    chicken: { likes: ['worm', 'flour'], dislikes: ['chilli'], dislikeAction: 'weaken' }
  };
  function tastes(def, kind) {
    const d = def || {}, b = DEFAULTS[kind] || {};
    return { likes: (d.likes || b.likes || []).filter(Boolean), dislikes: (d.dislikes || b.dislikes || []).filter(Boolean), action: d.dislikeAction || b.dislikeAction || 'flee' };
  }
  function treats(defs) {
    const out = new Set();
    for (const d of defs || []) { const t = tastes(d, d.kind); t.likes.concat(t.dislikes).forEach(i => out.add(i)); }
    return [...out];
  }
  const distTo = (a, p) => Math.hypot(p.pos.x - a.pos.x, p.pos.z - a.pos.z);
  // env: { def(a), players(), held(p) -> item id, take(p, id) -> bool, move(a, dx, dz, speed, dt), face(a, p), idle(a, dt), hurt(p, dmg, a), say(p, text) }
  // returns true when the animal's behaviour was taken over this frame (it does not walk its path)
  function step(a, dt, env) {
    const def = env.def(a), t = tastes(def, a.kind);
    let m = a.food;
    if (a.chew > 0) a.chew -= dt;
    if (!t.likes.length && !t.dislikes.length) { a.food = null; return false; }
    // keep the current target while it still holds the same sort of thing and is not too far away
    const still = () => {
      const p = m.p; if (!p || !p.pos || !(p.hp > 0) || !env.players().includes(p)) return false;
      const id = env.held(p); if (!id) return false;
      const d = distTo(a, p);
      return m.mode === 'like' ? t.likes.includes(id) && d <= RANGE.lose : t.dislikes.includes(id) && d <= (m.mode === 'weaken' ? RANGE.scare + 1 : m.mode === 'flee' ? RANGE.safe : RANGE.lose);
    };
    if (m && !still()) m = a.food = null;
    if (!m) {
      let best = null, bd = Infinity;
      for (const p of env.players()) {
        if (!p || !p.pos || !(p.hp > 0)) continue;
        const id = env.held(p); if (!id) continue;
        const d = distTo(a, p), bad = t.dislikes.includes(id), good = !bad && t.likes.includes(id);
        if ((bad && d <= RANGE.scare) || (good && d <= RANGE.notice)) if (d < bd) { bd = d; best = { p, mode: bad ? t.action : 'like', eat: 0, cool: 0, hp: a.hp }; }
      }
      if (!best) return false;
      m = a.food = best;
      const name = a.kind.replace(/_/g, ' ');
      env.say(m.p, m.mode === 'like' ? 'The ' + name + ' wants your food' : m.mode === 'flee' ? 'The ' + name + ' is scared of that' : m.mode === 'angry' ? 'The ' + name + ' is angry!' : 'The ' + name + ' looks weak');
    }
    const p = m.p, d = distTo(a, p), dx = d > 0 ? (p.pos.x - a.pos.x) / d : 0, dz = d > 0 ? (p.pos.z - a.pos.z) / d : 1;
    if (m.mode === 'weaken') {   // extra damage equal to what it just took (never the killing blow); it keeps walking, slowly
      if (a.hp < m.hp) a.hp = Math.max(Math.min(1, a.hp), a.hp - (m.hp - a.hp));
      m.hp = a.hp;
      return false;
    }
    if (m.mode === 'flee') { env.move(a, -dx, -dz, a.speed * 1.7, dt); return true; }
    if (m.mode === 'angry') {
      if (m.cool > 0) m.cool -= dt;
      if (d > RANGE.hit * 0.85) env.move(a, dx, dz, a.speed * 1.6, dt); else { env.face(a, p); env.idle(a, dt); }
      if (d <= RANGE.hit && m.cool <= 0) { m.cool = RANGE.cool; env.hurt(p, Math.max(2, Math.round((a.maxHp || 20) * 0.15)), a); }
      return true;
    }
    if (a.chew > 0) { env.face(a, p); env.idle(a, dt); return true; }
    if (d > RANGE.reach * 0.85) { m.eat = 0; env.move(a, dx, dz, Math.max(a.speed * 1.5, 3), dt); } else { env.face(a, p); env.idle(a, dt); }
    if (d <= RANGE.reach) {
      m.eat += dt;
      if (m.eat >= RANGE.chew) { m.eat = 0; a.chew = RANGE.rest; const id = env.held(p); if (env.take(p, id)) { a.hp = Math.min(a.maxHp || a.hp, a.hp + 5); env.say(p, 'The ' + a.kind.replace(/_/g, ' ') + ' ate your ' + id.replace(/_/g, ' ')); } }
    }
    return true;
  }
  const speedFactor = (a) => (a.food && a.food.mode === 'weaken' ? 0.45 : 1);
  const api = { RANGE, ACTIONS, DEFAULTS, tastes, treats, step, speedFactor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AnimalFood = api;
})(typeof window !== 'undefined' ? window : globalThis);
