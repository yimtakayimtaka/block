'use strict';
/* farm/model.js - farming rules with no 3D or browser in them (tested by tools/test-farm.js).
 * A tile record: { prev:'grass'|'dirt', plant, stage, days, watered:dayIndex, bad, dead, why, ripe, harvests }.
 * A tilled tile without `plant` is empty soil. Plants are data (data/farmplants.json). */
(function () {
  const TILLABLE = ['grass', 'dirt'], SOIL = 'farm_soil', WET = 'farm_soil_wet';
  const isSoil = (t) => t === SOIL || t === WET;
  const NEVER = -999, CATCH_UP = 120;

  // ---------------------------------------------------------------- tool areas. Cells are [right, forward] from the tile in front
  const LEVELS = [
    { id: 'single', name: '1 tile', cells: [[0, 0]], cost: 0 },
    { id: 'line2', name: '2 tiles', cells: [[0, 0], [0, 1]], cost: 40 },
    { id: 'line3', name: '3 tiles', cells: [[0, 0], [0, 1], [0, 2]], cost: 90 },
    { id: 'tee', name: 'T shape', cells: [[0, 0], [0, 1], [-1, 1], [1, 1]], cost: 180 },
    { id: 'around', name: 'All around you', around: true, cells: [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]], cost: 350 }
  ];
  const TOOLS = { hoe: 'Hoe', seed_bag: 'Seed bag', watering_can: 'Watering can', scythe: 'Scythe' };
  const level = (id) => LEVELS.find((l) => l.id === id) || LEVELS[0];
  const unlocked = (n) => LEVELS.slice(0, Math.max(1, Math.min(LEVELS.length, Math.round(n || 1))));
  // the chosen pattern if it is unlocked, else the biggest unlocked one
  function pattern(n, choice) { const u = unlocked(n); return u.find((l) => l.id === choice) || u[u.length - 1]; }
  function cellsFor(patternId, px, pz, yaw) {
    const dx = Math.sin(yaw || 0), dz = Math.cos(yaw || 0);
    const fx = Math.abs(dx) > Math.abs(dz) ? Math.sign(dx) : 0, fz = fx ? 0 : (Math.sign(dz) || 1);
    const l = level(patternId), x0 = Math.round(px), z0 = Math.round(pz);
    const ox = l.around ? x0 : x0 + fx, oz = l.around ? z0 : z0 + fz;
    return l.cells.map(([r, f]) => ({ x: ox + f * fx - r * fz, z: oz + f * fz + r * fx }));
  }

  // ---------------------------------------------------------------- plants
  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const num = (v, d, lo, hi) => { v = Number(v); if (!isFinite(v)) v = d; return Math.max(lo, Math.min(hi, v)); };
  function normalise(p) {
    const stages = (Array.isArray(p.stages) && p.stages.length >= 2 ? p.stages : [{ name: 'Seedling', days: 1 }, { name: 'Ripe' }])
      .map((s, i) => ({ name: s.name || 'Stage ' + (i + 1), days: Math.round(num(s.days, 1, 1, 60)), model: s.model || 'farm:sprout', scale: num(s.scale, 1, 0.1, 4), color: s.color || '#22c55e' }));
    const h = p.harvest || {}, t = p.temp || {};
    return {
      id: p.id, name: p.name || p.id, icon: p.icon || '🌱', seed: p.seed || p.id + '_seeds', price: Math.round(num(p.price, 5, 0, 9999)),
      seasons: (p.seasons || SEASONS).filter((s) => SEASONS.includes(s)), temp: { min: num(t.min, 5, -30, 60), max: num(t.max, 35, -30, 60) },
      waterEvery: Math.round(num(p.waterEvery, 1, 0, 30)), light: num(p.light, 4, 0, 10), hardiness: Math.round(num(p.hardiness, 2, 1, 30)),
      stages, fruit: { model: (p.fruit && p.fruit.model) || '', color: (p.fruit && p.fruit.color) || '#ef4444', count: Math.round(num(p.fruit && p.fruit.count, 3, 0, 12)) },
      harvest: {
        tool: h.tool === 'scythe' ? 'scythe' : 'hand', removes: !!h.removes, regrowDays: Math.round(num(h.regrowDays, 2, 1, 60)), max: Math.round(num(h.max, 0, 0, 999)),
        gives: (h.gives || [{ item: p.id, qty: 1 }]).filter((g) => g && g.item).map((g) => ({ item: g.item, qty: Math.round(num(g.qty, 1, 1, 99)) }))
      }
    };
  }
  const growDays = (p) => p.stages.slice(0, -1).reduce((a, s) => a + s.days, 0);

  // ---------------------------------------------------------------- weather (the same day always has the same weather)
  function hash(n) { let h = (n * 374761393 + 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  const RAIN = { spring: 0.3, summer: 0.15, autumn: 0.35, winter: 0.2 }, TEMP = { spring: 15, summer: 25, autumn: 12, winter: 1 }, SUN = { spring: 8, summer: 10, autumn: 7, winter: 5 };
  const seasonOf = (day) => SEASONS[Math.floor((((day % 120) + 120) % 120) / 30)];
  function weather(day) {
    const season = seasonOf(day), rain = hash(day) < RAIN[season];
    return { day, season, rain, temp: Math.round(TEMP[season] + (hash(day + 7919) * 6 - 3)), sun: rain ? Math.max(1, SUN[season] - 2) : SUN[season] };
  }

  // ---------------------------------------------------------------- once a day, at midnight
  const emptied = (rec) => ({ prev: rec.prev || 'grass', watered: rec.watered === undefined ? NEVER : rec.watered });
  // Why a living plant is unhappy on the day that just ended ('' = all its needs were met).
  function problem(rec, p, w, covered) {
    if (!p.seasons.includes(w.season)) return 'wrong season';
    if (w.temp < p.temp.min) return 'too cold';
    if (w.temp > p.temp.max) return 'too hot';
    if ((covered ? 2 : w.sun) < p.light) return 'not enough light';
    if (p.waterEvery > 0 && w.day - (rec.watered === undefined ? NEVER : rec.watered) >= p.waterEvery) return 'no water';
    return '';
  }
  function processDay(rec, p, w, covered) {
    if (!rec.plant || rec.dead || !p) return '';
    const why = problem(rec, p, w, covered);
    rec.why = why;
    if (why) { rec.bad = (rec.bad || 0) + 1; if (rec.bad >= p.hardiness) { rec.dead = true; rec.ripe = false; return 'died'; } return 'struggling'; }
    rec.bad = 0;
    if (rec.ripe) return 'ripe';
    const last = p.stages.length - 1;
    rec.days = (rec.days || 0) + 1;
    const need = rec.harvests ? p.harvest.regrowDays : p.stages[Math.min(rec.stage || 0, last - 1)].days;
    if (rec.days < need) return 'growing';
    rec.days = 0; rec.stage = Math.min(last, (rec.stage || 0) + 1);
    if (rec.stage === last) { rec.ripe = true; return 'ripe'; }
    return 'stage';
  }
  // state = { day, tiles:{key:rec} }. Brings every tile up to `today`; rain waters all of them at the start of a wet day.
  function advance(state, today, plantOf, coveredOf) {
    if (state.day === undefined || state.day === null || today < state.day) state.day = today;
    if (today - state.day > CATCH_UP) state.day = today - CATCH_UP;
    let n = 0;
    while (state.day < today) {
      const w = weather(state.day);
      for (const k in state.tiles) { const r = state.tiles[k]; if (r.plant) processDay(r, plantOf(r.plant), w, coveredOf ? coveredOf(k) : false); }
      state.day++; n++;
      if (weather(state.day).rain) for (const k in state.tiles) if (!(coveredOf && coveredOf(k))) state.tiles[k].watered = state.day;
    }
    return n;
  }

  // ---------------------------------------------------------------- what one tool does to one tile
  // tile = the block type, rec = its record or null. Returns null (nothing to do) or
  // { op:'till'|'untill'|'plant'|'water'|'cut'|'clear'|'harvest', rec (the new record), gives, plant, note } | { refuse:'why' }
  function act(tool, tile, rec, p, ctx) {
    ctx = ctx || {};
    const soil = isSoil(tile);
    if (!soil && !TILLABLE.includes(tile)) return null;
    if (tool === 'hoe') {
      if (!soil) return { op: 'till', rec: { prev: tile, watered: NEVER } };
      if (!rec || !rec.plant) return null;
      if (rec.dead) return { refuse: 'This plant has dried out: cut it with the scythe' };
      return { op: 'untill', rec: emptied(rec) };
    }
    if (!soil) return null;
    const r = rec || { prev: 'grass', watered: NEVER };
    if (tool === 'seed_bag') {
      if (r.plant || !p) return null;
      return { op: 'plant', rec: { prev: r.prev, watered: r.watered, plant: p.id, stage: 0, days: 0, bad: 0, harvests: 0 } };
    }
    if (tool === 'watering_can') {
      if (!r.plant || r.dead || r.watered === ctx.day) return null;
      return { op: 'water', rec: Object.assign({}, r, { watered: ctx.day }) };
    }
    if (!r.plant || !p) return r.plant && tool === 'scythe' ? { op: 'clear', rec: emptied(r) } : null;
    if (r.dead) return tool === 'scythe' ? { op: 'clear', rec: emptied(r) } : null;
    if (!r.ripe) return tool === 'scythe' ? { op: 'cut', rec: emptied(r) } : null;
    if (tool !== p.harvest.tool) return { refuse: p.harvest.tool === 'hand' ? p.name + ' is picked by hand (put the tool away, then □)' : p.name + ' is harvested with the scythe' };
    return harvest(r, p);
  }
  function harvest(r, p) {
    const gives = p.harvest.gives.map((g) => Object.assign({}, g));
    if (p.harvest.removes) return { op: 'harvest', rec: emptied(r), gives, plant: p.id };
    const harvests = (r.harvests || 0) + 1, spent = p.harvest.max > 0 && harvests >= p.harvest.max;
    const rec = Object.assign({}, r, { harvests, ripe: false, days: 0, stage: p.stages.length - 2 });
    if (spent) { rec.dead = true; rec.why = 'finished cropping'; }
    return { op: 'harvest', rec, gives, plant: p.id, note: spent ? p.name + ' has given its last crop' : '' };
  }
  // the tractor / harvester / watering tractor do the same jobs as the tools
  const VEHICLE_JOBS = { till: ['till'], harvest: ['harvest'], water: ['water'] };
  function vehicleAct(job, tile, rec, p, ctx) {
    if (job === 'till') return !isSoil(tile) ? act('hoe', tile, rec, p, ctx) : null;           // never ploughs up a crop
    if (job === 'water') return act('watering_can', tile, rec, p, ctx);
    if (job === 'harvest') return rec && rec.plant && rec.ripe && !rec.dead && p && isSoil(tile) ? harvest(rec, p) : null;
    return null;
  }
  // one line about a tile, for the label over it
  function describe(rec, p, today) {
    if (!rec || !rec.plant) return 'Empty soil';
    if (!p) return 'Unknown plant';
    if (rec.dead) return '🥀 ' + p.name + ' dried out (' + (rec.why || 'died') + ')';
    const wet = rec.watered === today ? '💧' : (p.waterEvery ? 'needs water' : '');
    if (rec.ripe) return p.icon + ' ' + p.name + ' ready: ' + (p.harvest.tool === 'hand' ? 'pick it' : 'use the scythe') + (rec.bad ? ' ⚠ ' + rec.why : '');
    const last = p.stages.length - 1, need = rec.harvests ? p.harvest.regrowDays : p.stages[Math.min(rec.stage, last - 1)].days;
    return p.icon + ' ' + p.name + ' · ' + p.stages[Math.min(rec.stage, last)].name + ' · ' + (need - (rec.days || 0)) + 'd to next' + (wet ? ' · ' + wet : '') + (rec.bad ? ' ⚠ ' + rec.why : '');
  }

  const API = { TILLABLE, SOIL, WET, isSoil, LEVELS, TOOLS, level, unlocked, pattern, cellsFor, SEASONS, normalise, growDays, seasonOf, weather, problem, processDay, advance, act, harvest, VEHICLE_JOBS, vehicleAct, describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else window.FarmModel = API;
})();
