// washing/model.js - the rules of the washing up, with no screen or browser in them (tools/test-washing.js runs them in Node).
// Patterns use the same motion characters as the wand spells (data/spells.json).
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const MOTIONS = {
    1: ['L', 'up'], 2: ['L', 'right'], 3: ['L', 'down'], 4: ['L', 'left'], 5: ['L', 'cw'], 6: ['L', 'ccw'],
    7: ['R', 'up'], 8: ['R', 'right'], 9: ['R', 'down'], A: ['R', 'left'], B: ['R', 'cw'], C: ['R', 'ccw']
  };

  // "79[5C]" -> [[7], [9], [5, C]] as { id, stick, move } objects. A group in [] can be done together or in either order.
  function parsePattern(text) {
    const steps = [];
    let group = null;
    for (const ch of String(text || '').toUpperCase()) {
      if (ch === '[') group = [];
      else if (ch === ']') { if (group && group.length) steps.push(group); group = null; }
      else if (MOTIONS[ch]) {
        const action = { id: ch, stick: MOTIONS[ch][0], move: MOTIONS[ch][1], done: false, turned: 0 };
        if (group) group.push(action); else steps.push([action]);
      }
    }
    if (group && group.length) steps.push(group);
    return steps;
  }
  const actionsOf = (steps) => steps.flat();

  // ---------------------------------------------------------------- reading the sticks
  const makeSticks = () => ({ L: { dir: null, ang: null, wrong: 0 }, R: { dir: null, ang: null, wrong: 0 } });
  // x right, y down (as a gamepad reports it)
  function direction(x, y) { return Math.abs(y) >= Math.abs(x) ? (y < 0 ? 'up' : 'down') : (x > 0 ? 'right' : 'left'); }

  // Feed both sticks for one frame. Returns { done: [actions finished now], mistakes: n }
  function readMotions(sticks, steps, index, input, cfg = {}) {
    const threshold = cfg.threshold || 0.6, neutral = cfg.neutral || 0.35, spin = (cfg.spinDegrees || 300) * Math.PI / 180;
    const out = { done: [], mistakes: 0 };
    let step = steps[index];
    for (const key of ['L', 'R']) {
      const g = sticks[key], s = input[key] || { x: 0, y: 0 }, mag = Math.hypot(s.x, s.y);
      if (mag < neutral) { g.dir = null; g.ang = null; g.wrong = 0; continue; }
      if (mag < threshold) { g.ang = null; continue; }
      const ang = Math.atan2(s.y, s.x), dir = direction(s.x, s.y), fromRest = g.dir === null;
      let turn = 0;
      if (g.ang !== null) {
        turn = Math.atan2(Math.sin(ang - g.ang), Math.cos(ang - g.ang));
        if (Math.abs(turn) > 2.4) turn = 0;
      }
      const flicked = dir !== g.dir;
      g.dir = dir; g.ang = ang;
      if (!step) continue;
      const want = step.find((a) => a.stick === key && !a.done);
      if (!want) {
        if (fromRest) out.mistakes++;
        continue;
      }
      if (want.move === 'cw' || want.move === 'ccw') {
        const along = want.move === 'cw' ? turn : -turn;
        want.turned = Math.max(0, want.turned + along);
        g.wrong = along < 0 ? g.wrong - along : Math.max(0, g.wrong - along);
        if (g.wrong > Math.PI * 0.85) { out.mistakes++; g.wrong = 0; }
        if (want.turned >= spin) { want.done = true; out.done.push(want); }
      } else if (flicked) {
        if (dir === want.move) { want.done = true; out.done.push(want); }
        else if (fromRest) out.mistakes++;
      }
    }
    return out;
  }
  const stepDone = (step) => !!step && step.every((a) => a.done);
  const progressOf = (a) => (a.done ? 1 : a.move === 'cw' || a.move === 'ccw' ? clamp(a.turned / (TAU * 300 / 360), 0, 1) : 0);

  // ---------------------------------------------------------------- the shift
  function makePile(data, shift, rand = Math.random) {
    const pile = [];
    for (const [id, n] of Object.entries(shift.counts)) {
      const def = data.items.find((i) => i.id === id);
      for (let i = 0; def && i < n; i++) pile.push({ def, seed: Math.floor(rand() * 1e6) });
    }
    for (let i = pile.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [pile[i], pile[j]] = [pile[j], pile[i]]; }
    return pile;
  }
  function makeShift(data, shift, rand) {
    const pile = makePile(data, shift, rand);
    const motions = pile.reduce((n, p) => n + actionsOf(parsePattern(p.def.pattern)).length, 0);
    const par = pile.length * data.time.perItem + motions * data.time.perMotion;
    return { data, shift, pile, hands: null, racked: [], time: 0, started: false, finished: false, mistakes: 0, par, total: pile.length, sticks: makeSticks() };
  }
  // R2: take the next item. Hands must be empty.
  function pickUp(w) {
    if (w.finished || w.hands || !w.pile.length) return false;
    const next = w.pile.shift();
    w.hands = { def: next.def, seed: next.seed, steps: parsePattern(next.def.pattern), index: 0 };
    w.started = true;
    return true;
  }
  // L2: put it away, clean or not
  function putAway(w) {
    if (w.finished || !w.hands) return false;
    const all = actionsOf(w.hands.steps), done = all.filter((a) => a.done).length;
    w.racked.push({ def: w.hands.def, seed: w.hands.seed, done, stains: all.length, clean: done === all.length });
    w.hands = null;
    if (!w.pile.length) w.finished = true;
    return true;
  }
  const isClean = (hands) => !!hands && hands.index >= hands.steps.length;
  // one frame: the clock, and the sticks if something dirty is in hand
  function washStep(w, dt, input) {
    if (w.started && !w.finished) w.time += dt;
    const h = w.hands;
    if (!h || isClean(h) || w.finished) {
      readMotions(w.sticks, [], 0, input, w.data.input);
      return { done: [], mistakes: 0, cleaned: false };
    }
    const r = readMotions(w.sticks, h.steps, h.index, input, w.data.input);
    w.mistakes += r.mistakes;
    if (stepDone(h.steps[h.index])) h.index++;
    return { done: r.done, mistakes: r.mistakes, cleaned: isClean(h) };
  }

  // Marks come from how clean things are; being quick adds up to the last 40%.
  function score(w) {
    const items = w.total || 1;
    const cleanness = w.racked.reduce((n, r) => n + (r.stains ? r.done / r.stains : 1), 0) / items;
    const clean = w.racked.filter((r) => r.clean).length;
    const speed = clamp(1 - (w.time - w.par) / w.par, 0, 1);
    const penalty = Math.min(15, w.mistakes);
    const total = Math.round(clamp(100 * cleanness * (0.6 + 0.4 * speed) - penalty, 0, 100));
    const stars = clean === items && total >= 85 ? 3 : total >= 65 ? 2 : total >= 40 ? 1 : 0;
    return { score: total, stars, clean, dirty: items - clean, time: w.time, par: w.par, mistakes: w.mistakes, speed };
  }

  const api = { MOTIONS, parsePattern, actionsOf, makeSticks, direction, readMotions, stepDone, progressOf, makePile, makeShift, pickUp, putAway, washStep, isClean, score };
  if (typeof window !== 'undefined') window.WashModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
