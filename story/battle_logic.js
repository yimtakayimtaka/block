/* Turn order for turn-based and tactics battles. Pure. A unit: { id, side:'hero'|'foe', hp, spd, meter, statuses } */
(function () {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const E = node ? require('./effects.js') : window.Effects;
  const FILL = 8;   // meter points per second for each point of speed (speed 8 fills in about 1.6 s)
  const speedOf = (u) => E.stat(u.statuses, 'spd', u.spd);
  function create(units) { for (const u of units) { u.meter = u.meter || 0; u.statuses = u.statuses || []; } return { units, queue: [], rounds: 0 }; }
  // fill the wait meters; whoever is full joins the back of the queue
  function fill(b, dt) {
    const ready = [];
    for (const u of b.units) {
      if (!(u.hp > 0) || b.queue.includes(u) || b.acting === u) continue;
      u.meter = Math.min(100, u.meter + Math.max(0.5, speedOf(u)) * FILL * dt);
      if (u.meter >= 100) ready.push(u);
    }
    ready.sort((a, c) => speedOf(c) - speedOf(a));
    b.queue.push(...ready);
    return ready;
  }
  function next(b) { while (b.queue.length) { const u = b.queue.shift(); if (u.hp > 0) { b.acting = u; b.rounds++; u.defending = false; return u; } } return null; }
  function done(b, u) { u.meter = 0; if (b.acting === u) b.acting = null; }
  function outcome(b) {
    const alive = (side) => b.units.some(u => u.side === side && u.hp > 0);
    return !alive('hero') ? 'lose' : !alive('foe') ? 'win' : null;
  }
  // damage between battle units
  function damage(attacker, target, power, rnd) {
    const r = rnd || Math.random;
    if (r() * 100 < E.stat(target.statuses, 'eva', target.evasion || 0)) return { miss: true, amount: 0 };
    let n = power - E.stat(target.statuses, 'def', target.def || 0);
    if (target.defending) n /= 2;
    return { miss: false, amount: Math.max(1, Math.round(n * (0.9 + r() * 0.2))) };
  }
  const API = { FILL, create, fill, next, done, outcome, damage, speedOf };
  if (node) module.exports = API; else window.BattleLogic = API;
})();
