/* LifeCycle - the rules of life cycles for animals and plants (update 41). Pure logic, tested by tools/test-life.js.
 * cycle = { id, name, desc, type: 'animal'|'plant', start: stageId, stages: [stage] }
 * stage = { id, name, desc, model, scale, duration: {n, unit} | null, every: {n, unit}, food, amount, water, temp: {min, max} | null,
 *           pass, next: [{ to, need }], harvest: {item, count} | null }
 * Time is in game seconds (the SaveGame clock). Each `every` interval is one window; a window scores how well its needs were met.
 * When the stage's duration ends, the average (plus the gift bonus) is its rating out of 100. */
(function (root) {
  'use strict';
  const UNITS = { minutes: 60, hours: 3600, days: 86400, months: 30 * 86400, years: 120 * 86400 };   // the game calendar: 30 day months (seasons), 120 day years
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const secondsOf = (d) => (d && Number(d.n) > 0 ? Number(d.n) * (UNITS[d.unit] || 60) : 0);
  const stageOf = (cycle, id) => ((cycle && cycle.stages) || []).find(s => s.id === id) || null;
  const durationOf = (s) => secondsOf(s.duration) || (s.next && s.next.length ? 3600 : Infinity);   // only a last stage can last forever
  const intervalOf = (s) => { const i = secondsOf(s.every), d = durationOf(s); return i || (isFinite(d) ? d : 86400); };
  const windowsOf = (s) => { const d = durationOf(s); return isFinite(d) ? Math.max(1, Math.floor(d / intervalOf(s))) : Infinity; };
  const windowEnd = (s, st) => st.start + (st.win + 1 >= windowsOf(s) ? durationOf(s) : (st.win + 1) * intervalOf(s));
  const needsFood = (s) => !!s.food && Number(s.amount) > 0;

  // the first cycle that has a stage using this animal kind (a bear starts at "bear", a baby bear at "baby_bear")
  function findStart(cycles, kind, type) {
    for (const c of cycles || []) {
      if (type && (c.type || 'animal') !== type) continue;
      const s = (c.stages || []).find(x => x.model === kind);
      if (s) return { cycle: c, stage: s };
    }
    return null;
  }
  function enter(st, stageId, at) { Object.assign(st, { stage: stageId, start: at, last: at, win: 0, got: 0, watered: 0, tIn: 0, tAll: 0, scores: [], bonus: 0 }); return st; }
  const newState = (cycle, stageId, now) => enter({ cycle: cycle.id, history: [], dead: false, ready: false }, stageId || cycle.start || cycle.stages[0].id, now);

  function feed(st, s, item, n) {
    if (st.dead || !needsFood(s) || item !== s.food) return 0;
    const take = clamp(Math.floor(n), 0, Math.max(0, Number(s.amount) - st.got));
    st.got += take; return take;
  }
  function water(st, s, n) {
    if (st.dead || !(Number(s.water) > 0)) return 0;
    const take = clamp(n, 0, Math.max(0, Number(s.water) - st.watered)); st.watered += take; return take;
  }
  function windowScore(s, st) {
    const parts = [];
    if (needsFood(s)) parts.push(clamp(st.got / s.amount, 0, 1));
    if (Number(s.water) > 0) parts.push(clamp(st.watered / s.water, 0, 1));
    if (s.temp) parts.push(st.tAll > 0 ? st.tIn / st.tAll : 1);
    return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 1;
  }
  // the rating so far (finished windows), or null before the first one ends
  function ratingOf(st) {
    if (!st.scores.length) return null;
    return Math.round(clamp(st.scores.reduce((a, b) => a + b, 0) / st.scores.length * 100 + clamp(st.bonus || 0, -10, 10), 0, 100));
  }
  // which branches can be reached with this rating, and the chance of each. The closer the rating is to a requirement the likelier that branch:
  // weight = 1 / (1 + distance / 10), so with 80 rating, needs 70 and 80 give 1 : 2.
  function chances(next, rating) {
    const ok = (next || []).filter(b => rating >= (Number(b.need) || 0)).map(b => ({ to: b.to, need: Number(b.need) || 0, w: 1 / (1 + (rating - (Number(b.need) || 0)) / 10) }));
    const total = ok.reduce((a, b) => a + b.w, 0);
    return ok.map(b => ({ to: b.to, need: b.need, p: b.w / total }));
  }
  function choose(next, rating, rng) {
    const list = chances(next, rating);
    let r = (rng || Math.random)();
    for (const b of list) { r -= b.p; if (r <= 0) return b.to; }
    return list.length ? list[list.length - 1].to : null;
  }
  // nobody could look after it (its owner is away): the clock of this stage stands still
  function freeze(st, now) { const gap = now - st.last; if (gap > 0) { st.start += gap; st.last = now; } }

  // bring a state up to `now`. env: { temp() -> degrees, rng(), autoWater }. Returns the events that happened.
  function advance(st, cycle, now, env) {
    const out = [], e = env || {};
    if (st.dead) return out;
    if (now < st.last) { st.start -= st.last - now; st.last = now; return out; }   // the game clock was set back
    for (let guard = 0; guard < 20000; guard++) {
      let s = stageOf(cycle, st.stage);
      if (!s) { s = stageOf(cycle, cycle.start) || cycle.stages[0]; if (!s) return out; enter(st, s.id, st.last); }   // the stage was deleted in the editor
      const end = windowEnd(s, st), upto = Math.min(now, end), dt = upto - st.last;
      if (s.temp && dt > 0 && e.temp) { const t = e.temp(); st.tAll += dt; if (t >= s.temp.min && t <= s.temp.max) st.tIn += dt; }
      st.last = upto;
      if (e.autoWater && Number(s.water) > 0) st.watered = Number(s.water);
      if (now < end) return out;
      st.scores.push(windowScore(s, st));
      if (st.scores.length > 40 && !isFinite(windowsOf(s))) st.scores.shift();
      st.got = 0; st.watered = 0; st.tIn = 0; st.tAll = 0; st.win++;
      if (st.win < windowsOf(s)) continue;
      const rating = ratingOf(st), next = (s.next || []).filter(b => stageOf(cycle, b.to));
      st.history.push({ stage: s.id, rating }); if (st.history.length > 40) st.history.shift();
      if (!next.length) { st.dead = true; out.push({ type: 'death', stage: s.id, rating }); return out; }
      const to = rating >= (s.pass === undefined ? 50 : Number(s.pass)) ? choose(next, rating, e.rng) : null;
      enter(st, to || s.id, end);
      out.push(to ? { type: 'stage', from: s.id, stage: to, rating } : { type: 'repeat', stage: s.id, rating });
    }
    st.last = now;
    return out;
  }
  const fmt = (sec) => {
    if (!isFinite(sec)) return 'forever';
    for (const u of ['years', 'months', 'days', 'hours']) if (sec >= UNITS[u]) { const n = Math.round(sec / UNITS[u] * 10) / 10; return n + ' ' + (n === 1 ? u.slice(0, -1) : u); }
    return Math.max(1, Math.ceil(sec / 60)) + ' min';
  };
  const api = { UNITS, secondsOf, stageOf, durationOf, intervalOf, windowsOf, windowEnd, needsFood, findStart, newState, enter, feed, water, ratingOf, chances, choose, freeze, advance, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LifeCycle = api;
})(typeof window !== 'undefined' ? window : globalThis);
