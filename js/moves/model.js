/* Movement abilities, with no drawing: the animal presets, the numbers that can be changed, and which attacks a dodge gets past.
 * The game side is js/moves/game.js, tests tools/test-moves.js. */
(function () {
  'use strict';
  const num = (v, d, min, max) => { v = Number(v); if (!isFinite(v)) v = d; return Math.max(min, Math.min(max, v)); };

  // on / off abilities.  accessories can grant or remove any of them (same names)
  const FLAGS = { jump: 'Jump', doublejump: 'Double jump (extra jumps)', autoclimb: 'Auto climb (walk into a surface)', groundpound: 'Ground pound (crouch in mid-air)', dive: 'Dive (crouch in water)', dodge: 'Dodge (circle while moving)' };
  const EXTRA_FLAGS = { climb: 'Climb', swim: 'Swim' };
  const SEALABLE = ['jump', 'doublejump', 'dodge', 'groundpound', 'dive', 'sprint', 'climb', 'swim', 'lockon'];   // what a boss can block

  // what a dodge gets you past.  kinds: low (ripple, shockwave), high (spin, straight throws), body (charge, chase, touching), blast (blasts, marked areas, lobs)
  const STYLES = {
    roll: { label: 'Roll', evades: ['low', 'high', 'body', 'blast'], window: 0.7 },
    jump: { label: 'Leap over', evades: ['low', 'body'], window: 1 },
    duck: { label: 'Duck under', evades: ['high', 'body'], window: 1 },
    dash: { label: 'Dash', evades: [], window: 1 }
  };

  const PRESETS = {
    human: { label: 'Human', icon: '🧍', jumps: 2, flags: {}, pound: { strength: 5, radius: 2.5 }, dodge: { style: 'roll', speed: 12, distance: 3.5, cooldown: 0.6 } },
    monkey: { label: 'Monkey', icon: '🐒', jumps: 3, flags: { climb: true }, pound: { strength: 4, radius: 2 }, dodge: { style: 'jump', speed: 11, distance: 4.5, cooldown: 0.5 } },
    ant: { label: 'Ant', icon: '🐜', jumps: 0, flags: { jump: false, doublejump: false, climb: true, autoclimb: true, groundpound: false }, pound: { strength: 3, radius: 1.5 }, dodge: { style: 'duck', speed: 10, distance: 2.5, cooldown: 0.35 } },
    spider: { label: 'Spider', icon: '🕷️', jumps: 1, flags: { doublejump: false, climb: true, autoclimb: true }, pound: { strength: 2, radius: 1.5 }, dodge: { style: 'jump', speed: 13, distance: 3, cooldown: 0.5 } },
    fish: { label: 'Fish', icon: '🐟', jumps: 1, flags: { doublejump: false, groundpound: false, swim: true, dive: true }, pound: { strength: 2, radius: 1.5 }, dodge: { style: 'dash', speed: 20, distance: 7, cooldown: 1 } },
    elephant: { label: 'Elephant', icon: '🐘', jumps: 1, flags: { doublejump: false, dodge: false }, pound: { strength: 10, radius: 5 }, dodge: { style: 'roll', speed: 7, distance: 2, cooldown: 1.2 } }
  };

  const RANGE = { jumps: [1, 2, 0, 8], strength: [1, 5, 1, 10], radius: [0.5, 2.5, 1, 10], speed: [1, 12, 3, 30], distance: [0.5, 3.5, 1, 14], cooldown: [0.05, 0.6, 0.1, 5] };   // step, default, min, max

  // a saved config: preset plus anything changed on top of it
  function norm(c) {
    c = c || {};
    const preset = PRESETS[c.preset] ? c.preset : 'human', P = PRESETS[preset];
    const n = (v, d, k) => num(v === undefined || v === null || v === '' ? d : v, d, RANGE[k][2], RANGE[k][3]);
    const flags = Object.assign({}, P.flags);
    for (const k in c.flags || {}) if ((FLAGS[k] || EXTRA_FLAGS[k]) && typeof c.flags[k] === 'boolean') flags[k] = c.flags[k];
    const pound = c.pound || {}, dodge = c.dodge || {};
    return {
      preset, flags,
      jumps: Math.round(n(c.jumps, P.jumps, 'jumps')),
      pound: { strength: n(pound.strength, P.pound.strength, 'strength'), radius: n(pound.radius, P.pound.radius, 'radius') },
      dodge: { style: STYLES[dodge.style] ? dodge.style : P.dodge.style, speed: n(dodge.speed, P.dodge.speed, 'speed'), distance: n(dodge.distance, P.dodge.distance, 'distance'), cooldown: n(dodge.cooldown, P.dodge.cooldown, 'cooldown') }
    };
  }
  // the ability flags of a config.  gear = the "climbing and swimming need accessories" game rule
  function flagsOf(cfg, gear) {
    return Object.assign({ jump: true, doublejump: true, autoclimb: false, groundpound: true, dive: true, dodge: true, climb: !gear, swim: !gear }, norm(cfg).flags);
  }
  // how many jumps in a row, from the chosen number and the two switches
  function jumpsFor(cfg, flags) {
    if (flags.jump === false) return 0;
    const n = norm(cfg).jumps;
    return flags.doublejump === false ? Math.min(1, n) : n;
  }

  const poundSpeed = (strength) => 15 + strength * 1.4;
  const poundDamage = (strength) => Math.round(strength * 6);
  const dodgeTime = (d) => Math.max(0.08, d.distance / d.speed);
  // is an attack of this kind missed?  t = seconds since the dodge began
  function evades(dodge, t, kind) {
    const S = STYLES[dodge.style];
    return !!S && S.evades.includes(kind) && t >= 0 && t <= Math.max(0.3, dodgeTime(dodge)) * S.window + 0.04;
  }
  // direction from a list of words, e.g. a boss's "blocks" text
  const parseList = (text, allowed) => String(text || '').toLowerCase().split(/[\s,;]+/).filter((w, i, a) => w && allowed.includes(w) && a.indexOf(w) === i);

  // sonar: is point q inside the cone in front of p?  yaw 0 looks along +z
  function inCone(p, yaw, angleDeg, range, q) {
    const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
    if (d > range) return false;
    if (d < 0.8) return true;   // right underfoot
    return (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d >= Math.cos(Math.min(360, angleDeg) * Math.PI / 360) - 1e-9;
  }

  const api = { inCone, FLAGS, EXTRA_FLAGS, SEALABLE, STYLES, PRESETS, RANGE, norm, flagsOf, jumpsFor, poundSpeed, poundDamage, dodgeTime, evades, parseList };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.MoveModel = api;
})();
