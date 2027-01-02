// jobs/model.js - the "tagged source -> tagged target" rules behind every job, with no 3D or browser in them.
// A SOURCE (dish, letter, toy, dog, passenger ...) carries tags. A TARGET (table, house, box, owner ...) carries tags.
// Taking a source within reach of a target that shares a tag deposits it and scores; otherwise it is no good.
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((t) => String(t).toLowerCase());
  const matches = (a, b) => list(a).some((t) => list(b).includes(t));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // spec.things = sources, spec.places = targets. Positions are [x, z].
  function createRun(job, rand = Math.random) {
    const spots = (job.spots || []).slice();
    for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    let next = 0;
    const sources = (job.things || []).map((s, i) => ({ ...s, id: s.id || 's' + i, tags: list(s.tags), pos: (s.pos || spots[next++] || [0, 0]).slice(), after: s.after || 0, state: 'waiting', passed: !s.via, readyAt: s.after || 0 }));
    const targets = (job.places || []).map((t, i) => ({ ...t, id: t.id || 't' + i, tags: list(t.tags), pos: t.pos.slice(), after: t.after || 0, need: t.need == null ? Infinity : t.need, got: 0 }));
    return { job, sources, targets, carried: [], stowed: {}, time: 0, points: 0, wrong: 0, cash: 0, over: false, won: false };
  }
  const byId = (run, id) => run.sources.find((s) => s.id === id);
  const reach = (run) => run.job.radius || 2.4;
  const isHere = (run, thing) => run.time >= thing.after;
  const open = (run, t) => isHere(run, t) && t.got < t.need && !t.station;
  const tick = (run, dt) => {
    if (run.over) return;
    run.time += dt;
    if (run.job.time && run.time >= run.job.time) { run.time = run.job.time; run.over = true; }
  };
  const near = (run, items, pos, radius) => items.map((t) => [dist(pos, t.pos), t]).filter((q) => q[0] <= radius).sort((a, b) => a[0] - b[0]).map((q) => q[1]);

  // What would happen if the action button were pressed at pos?
  function plan(run, pos, vid) {
    if (run.over) return { kind: 'none' };
    const r = reach(run), held = run.carried.map((id) => byId(run, id));
    const loaded = (vid != null && run.stowed[vid] ? run.stowed[vid] : []).map((id) => byId(run, id));
    const places = near(run, run.targets.filter((t) => open(run, t)), pos, r);
    for (const t of places) {
      const s = held.find((h) => matches(h.tags, t.tags)) || loaded.find((h) => matches(h.tags, t.tags));
      if (s) return s.passed ? { kind: 'deposit', source: s, target: t } : { kind: 'needvia', source: s, target: t };
    }
    const things = near(run, run.sources.filter((s) => s.state === 'waiting' && isHere(run, s) && !s.ride), pos, s_reach(run));
    if (things.length) return run.carried.length < (run.job.capacity || 1) ? { kind: 'pickup', source: things[0] } : places.length ? { kind: 'wrong', source: held[held.length - 1], target: places[0] } : { kind: 'full' };
    if (held.length && places.length) return { kind: 'wrong', source: held[held.length - 1], target: places[0] };
    return { kind: 'none' };
  }
  function s_reach(run) { return run.job.grab || reach(run); }

  function score(run, source, target) {
    target.got++;
    run.points++;
    const waited = run.time - Math.max(source.readyAt, target.after);
    const tip = run.job.tip ? Math.round(run.job.tip * clamp(1 - waited / (run.job.patience || 40), 0, 1)) : 0;
    const pay = (source.pay != null ? source.pay : run.job.pay || 1) + tip;
    run.cash += pay;
    return pay;
  }
  function press(run, pos, vid) {
    const a = plan(run, pos, vid);
    if (a.kind === 'pickup') { a.source.state = 'carried'; run.carried.push(a.source.id); }
    else if (a.kind === 'deposit') {
      a.pay = score(run, a.source, a.target);
      if (!a.source.reusable) { a.source.state = 'done'; a.source.target = a.target.id; const from = run.carried.includes(a.source.id) ? run.carried : run.stowed[vid]; from.splice(from.indexOf(a.source.id), 1); }
      check(run);
    } else if (a.kind === 'wrong') { run.wrong++; a.pay = -(run.job.penalty || 0); run.cash += a.pay; }
    return a;
  }
  // ---- big things and vehicles: a thing takes `slots` slots of a vehicle's luggage (hands carry any size)
  const sizeOf = (s) => (s && s.slots > 0 ? s.slots : 1);
  const loadedSlots = (run, vid) => (run.stowed[vid] || []).reduce((n, id) => n + sizeOf(byId(run, id)), 0);
  // move the last thing in the hands into vehicle vid (luggage of `capacity` slots, `used` already taken by other things)
  function stow(run, vid, capacity, used = 0) {
    const id = [...run.carried].reverse().find((i) => !byId(run, i).ride);
    if (!id) return { ok: false, reason: 'empty' };
    const s = byId(run, id), free = capacity - used - loadedSlots(run, vid);
    if (sizeOf(s) > free) return { ok: false, reason: 'big', source: s, need: sizeOf(s), free: Math.max(0, free) };
    run.carried.splice(run.carried.indexOf(id), 1);
    (run.stowed[vid] || (run.stowed[vid] = [])).push(id);
    s.state = 'stowed';
    return { ok: true, source: s };
  }
  function unstow(run, vid) {
    const list = run.stowed[vid] || [];
    if (!list.length || run.carried.length >= (run.job.capacity || 1)) return null;
    const s = byId(run, list.pop());
    s.state = 'carried'; run.carried.push(s.id);
    return s;
  }

  // put the last thing picked up back on the ground
  function drop(run, pos) {
    const id = run.carried.pop();
    if (!id) return null;
    const s = byId(run, id);
    s.state = 'waiting'; s.pos = pos.slice();
    return s;
  }
  // things that must pass a station first (groceries over the scanner)
  function passStations(run, pos) {
    const done = [];
    const stations = near(run, run.targets.filter((t) => t.station), pos, reach(run));
    for (const id of run.carried) {
      const s = byId(run, id);
      if (!s.passed && stations.some((t) => t.station === s.via)) { s.passed = true; done.push(s); }
    }
    return done;
  }

  // ---- taxi style: the source gets into the vehicle by itself and is let out by a button
  function board(run, pos) {
    if (run.over || run.carried.length >= (run.job.capacity || 1)) return null;
    const s = near(run, run.sources.filter((q) => q.ride && q.state === 'waiting' && isHere(run, q)), pos, run.job.grab || 4)[0];
    if (!s) return null;
    s.state = 'carried'; s.boardedAt = run.time; run.carried.push(s.id);
    return s;
  }
  function letOut(run, pos) {
    if (run.over || !run.carried.length) return null;
    const s = byId(run, run.carried[0]);
    const t = near(run, run.targets.filter((q) => open(run, q) && matches(s.tags, q.tags)), pos, reach(run))[0];
    if (!t) { run.wrong++; run.cash -= run.job.penalty || 0; return { ok: false, source: s, pay: -(run.job.penalty || 0) }; }
    s.readyAt = s.boardedAt;
    const pay = score(run, s, t);
    s.state = 'done'; s.target = t.id; s.pos = pos.slice(); run.carried.shift();
    check(run);
    return { ok: true, source: s, target: t, pay };
  }

  const goal = (run) => run.sources.filter((s) => !s.reusable && s.required !== false).length + run.targets.filter((t) => t.must).reduce((n, t) => n + t.need, 0);
  const progress = (run) => run.sources.filter((s) => !s.reusable && s.required !== false && s.state === 'done').length + run.targets.filter((t) => t.must).reduce((n, t) => n + t.got, 0);
  function check(run) { if (progress(run) >= goal(run)) { run.over = true; run.won = true; } }
  function result(run) {
    const done = progress(run), total = goal(run) || 1;
    const stars = run.won && run.wrong === 0 ? 3 : run.won ? 2 : done / total >= 0.5 ? 1 : 0;
    return { done, total, points: run.points, wrong: run.wrong, cash: Math.max(0, run.cash), time: run.time, won: run.won, stars };
  }

  const api = { matches, createRun, tick, plan, press, drop, stow, unstow, sizeOf, loadedSlots, passStations, board, letOut, goal, progress, result, byId, isHere };
  if (typeof window !== 'undefined') window.JobModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
