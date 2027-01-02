/* PlantSim - the rules of the plant pruner game (no drawing, so tools/test-plants.js can grow plants in Node).
 *  new PlantSim(data, { plant, pot, soil, depth (0..1), area, seed })   data = data/plants.json
 *  sim.step(days)  grows everything; sim.water(ml); sim.cut(stemId, f); sim.pluck(kind, id); sim.spray(x,y,z,radius); sim.setArea(id); sim.toggleGadget(id)
 * Life cycle (by growth age "bio", which advances with the plant's vigor): seed -> sprout (up) -> splits in 2 -> leaves -> taller / thicker / more
 * branches -> buds -> flowers -> fruit -> ripe (harvest window, real days) -> rotten. Dry parts go brown, bugs appear and spread, pruned stems
 * sprout new branches round the cut. Everything is plain JSON so the whole thing can be saved (serialize / restore).
 */
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function rngOf(seed) { let s = seed >>> 0; return { next() { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, get s() { return s; }, set s(v) { s = v >>> 0; } }; }
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const by = (list, id) => list.find(x => x.id === id) || list[0];

  class PlantSim {
    constructor(data, o) {
      o = o || {}; this.data = data; this.rng = rngOf(o.seed == null ? 12345 : o.seed);
      this.plantId = by(data.plants, o.plant).id; this.potId = by(data.pots, o.pot).id; this.soilId = by(data.soils, o.soil).id; this.areaId = by(data.areas, o.area).id;
      this.depth = clamp(o.depth == null ? 0.4 : o.depth, 0, 1);
      this.t = 0; this.bio = 0; this.germ = 0; this.germinated = false; this.water_ = 0.55; this.vigor = 0.7; this.health = 1; this.over = null;
      this.stems = []; this.leaves = []; this.sites = []; this.nid = 1; this.gad = {}; this.harvested = 0; this.lost = 0; this.qsum = 0; this.sitesEver = 0; this.spilled = 0; this.autoUsed = 0; this.branchT = 0; this.bugsSprayed = 0;
      this.env = { temp: 20, light: 0.5 }; this._sm = null; this.events = [];
    }
    get cfg() { return by(this.data.plants, this.plantId); } get pot() { return by(this.data.pots, this.potId); } get soil() { return by(this.data.soils, this.soilId); } get area() { return by(this.data.areas, this.areaId); }
    get waterLevel() { return this.water_; }
    stemMap() { if (!this._sm || this._sm.size !== this.stems.length) this._sm = new Map(this.stems.map(s => [s.id, s])); return this._sm; }
    stem(id) { return this.stemMap().get(id); }
    log(m) { this.events.push(m); if (this.events.length > 30) this.events.shift(); }
    // ---- gadgets / area
    gadgetOn(gid) { return !!(this.gad[this.areaId] && this.gad[this.areaId][gid] && this.gad[this.areaId][gid].on); }
    hasGadget(gid, area) { return !!(this.gad[area || this.areaId] && this.gad[area || this.areaId][gid]); }
    addGadget(gid) { (this.gad[this.areaId] = this.gad[this.areaId] || {})[gid] = { on: true }; }
    removeGadget(gid) { if (this.gad[this.areaId]) delete this.gad[this.areaId][gid]; }
    toggleGadget(gid) { const g = this.gad[this.areaId] && this.gad[this.areaId][gid]; if (g) g.on = !g.on; return !!(g && g.on); }
    setArea(id) { if (this.data.areas.some(a => a.id === id)) this.areaId = id; }
    environment(t) {
      const a = this.area, p = this.pot, f = ((t % 1) + 1) % 1, day = f > 0.25 && f < 0.75 ? Math.sin(Math.PI * (f - 0.25) / 0.5) : 0;
      let temp = a.temp + a.swing * (1 - p.insulation * 0.5) * Math.sin(2 * Math.PI * (f - 0.35)), light = a.id === 'dark' ? a.light : a.light * day, evap = 1;
      for (const g of this.data.gadgets) if (this.gadgetOn(g.id)) { temp += g.temp || 0; light += g.light || 0; evap += g.evap || 0; }
      let avg = a.id === 'dark' ? a.light : a.light * 0.318; for (const g of this.data.gadgets) if (this.gadgetOn(g.id)) avg += g.light || 0;
      return { temp, light: Math.max(0, light), lightAvg: avg, evap, day };
    }
    get thermometer() { return this.gadgetOn('thermometer'); }
    // ---- geometry
    base(s) { if (s.parent == null) return [0, 0, 0]; const p = this.stem(s.parent), b = this.base(p); return [b[0] + p.dir[0] * p.len * s.at, b[1] + p.dir[1] * p.len * s.at, b[2] + p.dir[2] * p.len * s.at]; }
    tip(s) { const b = this.base(s); return [b[0] + s.dir[0] * s.len, b[1] + s.dir[1] * s.len, b[2] + s.dir[2] * s.len]; }
    along(s, f) { const b = this.base(s); return [b[0] + s.dir[0] * s.len * f, b[1] + s.dir[1] * s.len * f, b[2] + s.dir[2] * s.len * f]; }
    get height() { let h = 0; for (const s of this.stems) h = Math.max(h, this.tip(s)[1]); return h; }
    get maxH() { return this.cfg.maxHeight * (0.6 + 0.4 * this.pot.rootSpace); }
    newStem(parent, at, dir, order, extra) {
      const s = Object.assign({ id: this.nid++, parent, at, dir: norm(dir), len: 0.01, target: 0.1, thick: 0.004, order, capped: false, dry: 0, bugs: 0, age: 0, leafAcc: 0, stubs: [], cut: false }, extra || {});
      this.stems.push(s); this._sm = null; return s;
    }
    targetFor(order) { return this.maxH * [0.5, 0.42, 0.3, 0.2, 0.14][Math.min(4, order)]; }
    sideDir(parentDir, spread) {
      const az = this.rng.next() * Math.PI * 2, up = norm(parentDir); let u = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const cx = norm([up[1] * u[2] - up[2] * u[1], up[2] * u[0] - up[0] * u[2], up[0] * u[1] - up[1] * u[0]]), cz = norm([up[1] * cx[2] - up[2] * cx[1], up[2] * cx[0] - up[0] * cx[2], up[0] * cx[1] - up[1] * cx[0]]);
      const sp = spread * (0.8 + this.rng.next() * 0.5), s = Math.sin(sp), c = Math.cos(sp);
      const d = [up[0] * c + (cx[0] * Math.cos(az) + cz[0] * Math.sin(az)) * s, up[1] * c + (cx[1] * Math.cos(az) + cz[1] * Math.sin(az)) * s, up[2] * c + (cx[2] * Math.cos(az) + cz[2] * Math.sin(az)) * s];
      d[1] += 0.25; return norm(d);
    }
    // ---- watering
    water(ml) {
      const add = Math.max(0, ml) / this.pot.volume; this.water_ += add; if (this.water_ > 1) { this.spilled += this.water_ - 1; this.water_ = 1; }
      return this.water_;
    }
    // ---- conditions
    factors() {
      const c = this.cfg, e = this.env, w = this.water_;
      const tempF = e.temp >= c.tempMin && e.temp <= c.tempMax ? 1 : e.temp < c.tempMin ? clamp(1 - (c.tempMin - e.temp) / 10, 0, 1) : clamp(1 - (e.temp - c.tempMax) / 10, 0, 1);
      const need = c.light * 0.4, lightF = clamp(e.lightAvg / need, 0, 1) * (e.lightAvg > need * 2.6 ? 0.8 : 1);
      const waterF = w < 0.3 ? w / 0.3 : w > 0.9 ? clamp(1 - (w - 0.9) * 6, 0.3, 1) : 1;
      return { tempF, lightF, waterF, soilF: 0.6 + 0.4 * this.soil.fertility };
    }
    // ---- one step (days)
    step(days) { let left = days; while (left > 1e-9 && !this.over) { const d = Math.min(0.05, left); this.sub(d); left -= d; } }
    sub(dt) {
      const c = this.cfg, rng = this.rng; this.t += dt; this.env = this.environment(this.t); const F = this.factors(), e = this.env;
      // auto watering
      for (const g of this.data.gadgets) if (g.autoWater && this.gadgetOn(g.id) && this.water_ < (g.below || 0.3)) { this.autoUsed += ((g.to || 0.6) - this.water_) * this.pot.volume; this.water_ = g.to || 0.6; }
      // water: plant use, evaporation, drainage
      const size = this.stems.reduce((n, s) => n + s.len, 0) + this.leaves.length * 0.01;
      const use = this.germinated ? c.thirst * (0.1 + size * 0.45) * (0.4 + F.tempF * 0.6) * 300 / this.pot.volume : 0;
      const evap = 0.07 * this.pot.evap * (Math.max(0, e.temp) / 25) * e.evap * (1 - this.soil.retention * 0.45);
      this.water_ = Math.max(0, this.water_ - (use + evap) * dt);
      const field = 0.55 + this.soil.retention * 0.35; if (this.water_ > field) this.water_ = Math.max(field, this.water_ - (this.water_ - field) * this.soil.drain * 1.5 * dt);
      // germination
      if (!this.germinated) {
        const dF = clamp(1 - Math.abs(this.depth - c.idealDepth) / c.depthTol, 0.1, 1);
        this.germ += dt * F.tempF * clamp(this.water_ / 0.3, 0, 1) * dF; this.vigor = 0;
        if (this.germ >= c.germDays) { this.germinated = true; this.newStem(null, 0, [0, 1, 0], 0, { target: this.maxH * 0.2, thick: 0.006 }); this.log('Sprouted!'); }
        if (this.t > 40 && !this.germinated) this.over = 'failed';
        return;
      }
      // vigor
      const bugAvg = this.leaves.length ? this.leaves.reduce((n, l) => n + l.bugs, 0) / this.leaves.length : 0, dryAvg = this.leaves.length ? this.leaves.reduce((n, l) => n + (l.dry >= 1 ? 1 : 0), 0) / this.leaves.length : 0;
      const target = F.tempF * Math.max(F.lightF, 0.05) * F.waterF * F.soilF * (1 - 0.6 * bugAvg) * (1 - 0.5 * dryAvg), lightPhase = this.leaves.length === 0 ? 1 : 1;
      this.vigor += (target * lightPhase - this.vigor) * Math.min(1, dt * 1.5);
      if (this.vigor < 0.12) this.health -= dt * 0.08 * (1 - this.vigor / 0.12); else this.health = Math.min(1, this.health + dt * 0.02);
      if (this.health <= 0) { this.over = 'dead'; return; }
      const dBio = dt * c.growthRate * this.vigor; this.bio += dBio;
      // dryness of parts
      const stress = Math.max(this.water_ < 0.2 ? 1 - this.water_ / 0.2 : 0, F.tempF < 0.5 ? 1 - F.tempF * 2 : 0);
      for (const l of this.leaves) {
        l.age += dBio; l.size = Math.min(l.max, l.size + dBio * l.max * 0.5);
        let r = stress * 0.35 + (l.age > c.leafLife ? 0.15 : 0) + (l.bugs > 0.5 ? 0.12 * l.bugs : 0); if (r > 0) l.dry = Math.min(1, l.dry + r * dt);
        if (l.dry >= 1) l.dryT = (l.dryT || 0) + dt;
        if (l.bugs > 0) l.bugs = Math.min(1, l.bugs + dt * 0.12);
      }
      this.leaves = this.leaves.filter(l => !(l.dryT > 6)); // dry leaves fall
      for (const s of this.stems) { s.age += dBio; let r = stress * 0.08 + (s.bugs > 0.6 ? 0.05 : 0); if (r > 0) s.dry = Math.min(1, s.dry + r * dt); if (s.bugs > 0) s.bugs = Math.min(1, s.bugs + dt * 0.08); }
      // stem growth
      const maxH = this.maxH, split = this.bio >= c.splitBio;
      for (const s of this.stems.slice()) {
        if (!s.capped && s.dry < 0.8) {
          const tgt = s.order === 0 && !split ? maxH * 0.2 : this.targetFor(s.order); s.target = tgt;
          if (s.len < tgt) { const g = maxH * 0.1 * dBio * (s.order === 0 ? 1.2 : 1); const old = s.len; s.len = Math.min(tgt, s.len + g); if (this.tip(s)[1] > maxH * 1.05) { s.len = old; s.capped = true; } s.leafAcc += (s.len - old) * c.leafDensity * 14; }
        }
        s.thick = Math.min(0.03 * (1 - s.order * 0.18), 0.004 + s.age * 0.0009 * (1 - s.order * 0.15));
        // stubs left by cuts sprout new branches
        for (const st of s.stubs) st.t -= dt;
        const ready = s.stubs.filter(st => st.t <= 0 && this.stems.length < c.maxStems);
        if (ready.length) {
          for (const st of ready) { const n = 1 + (rng.next() < 0.5 ? 1 : 0); for (let i = 0; i < n; i++) this.newStem(s.id, clamp(st.at + (rng.next() - 0.5) * 0.04, 0.02, 1), this.sideDir(s.dir, 0.9), Math.min(c.maxOrder, s.order + 1)); this.log('New growth round a cut'); }
          s.stubs = s.stubs.filter(st => st.t > 0);
        }
      }
      if (split && !this.didSplit) { this.didSplit = true; const tr = this.stems.find(s => s.order === 0); if (tr) { const d = this.sideDir(tr.dir, 0.6), d2 = [-d[0], d[1], -d[2]]; this.newStem(tr.id, 1, d, 1); this.newStem(tr.id, 1, d2, 1); this.log('The stem splits in two'); } }
      // branching
      if (this.bio >= c.splitBio + 1) { this.branchT += dBio; while (this.branchT >= c.branchEvery && this.stems.length < c.maxStems) { this.branchT -= c.branchEvery; const cand = this.stems.filter(s => s.order < c.maxOrder && s.len > 0.25 * s.target && s.dry < 0.5 && s.len < s.target * 1.01 + 1); if (!cand.length) break; const p = cand[Math.floor(rng.next() * cand.length)]; this.newStem(p.id, 0.45 + rng.next() * 0.5, this.sideDir(p.dir, 0.9), p.order + 1); } }
      // leaves
      if (this.bio >= c.leafBio) for (const s of this.stems) {
        while (s.leafAcc >= 1) { s.leafAcc -= 1; if (this.leaves.length >= 140) { s.leafAcc = 0; break; } if (s.order === 0 && s.len < 0.12) continue; this.leaves.push({ id: this.nid++, stem: s.id, at: 0.2 + rng.next() * 0.8, ang: rng.next() * Math.PI * 2, size: 0.01, max: c.leafSize * (0.7 + rng.next() * 0.6), age: 0, dry: 0, bugs: 0 }); }
      } else for (const s of this.stems) s.leafAcc = 0;
      // buds -> flowers -> fruit -> ripe -> rotten
      if (this.bio >= c.budBio) {
        const live = this.sites.length;
        if (live < c.maxSites * Math.min(1, this.vigor + 0.2)) for (const s of this.stems) { if (s.order < 1 || s.len < 0.08 || s.dry > 0.5) continue; if (this.sites.filter(x => x.stem === s.id).length < c.sitesPerStem && rng.next() < dt * 1.5 * this.vigor && this.sites.length < c.maxSites) { this.sites.push({ id: this.nid++, stem: s.id, at: 0.7 + rng.next() * 0.3, ang: rng.next() * Math.PI * 2, kind: 'bud', t: 0, size: 0.2, ripeT: 0, q: 1 }); this.sitesEver++; } }
      }
      for (const x of this.sites) {
        if (x.kind === 'rotten') continue; x.t += dBio;
        if (x.kind === 'bud') { x.size = 0.2 + 0.4 * x.t / c.budDays; if (x.t >= c.budDays) { x.kind = 'flower'; x.t = 0; x.size = 0.7; } }
        else if (x.kind === 'flower') { if (x.t >= c.flowerDays) { x.kind = 'fruit'; x.t = 0; x.size = 0.15; } }
        else if (x.kind === 'fruit') { x.size = 0.15 + 0.85 * Math.min(1, x.t / c.fruitDays); if (x.t >= c.fruitDays) { x.kind = 'ripe'; x.q = clamp(this.vigor + 0.1, 0, 1); x.ripeT = 0; this.log('A ' + c.fruitName + ' is ripe!'); } }
        else if (x.kind === 'ripe') { x.ripeT += dt; if (!this.keepRipe && x.ripeT > c.harvestDays) { x.kind = 'rotten'; this.lost++; this.log('A ' + c.fruitName + ' rotted'); } }
      }
      // bugs
      const infest = c.bugRate * (0.25 + this.water_) * Math.min(1, this.leaves.length / 25) * (e.temp > 16 ? 1 : 0.4) * (this.bio > c.leafBio ? 1 : 0);
      if (rng.next() < infest * dt && (this.leaves.length || this.stems.length)) { const pool = this.leaves.length ? this.leaves : this.stems, t = pool[Math.floor(rng.next() * pool.length)]; if (t.bugs === 0) { t.bugs = 0.15; this.log('Bugs on a ' + (t.stem != null ? 'leaf' : 'branch')); } }
      if (this.leaves.some(l => l.bugs > 0.4) && rng.next() < dt * 0.9) { const src = this.leaves.filter(l => l.bugs > 0.4)[Math.floor(rng.next() * this.leaves.filter(l => l.bugs > 0.4).length)], near = this.leaves.filter(l => l.bugs === 0 && (l.stem === src.stem || this.stem(l.stem).parent === src.stem || this.stem(src.stem).parent === l.stem)); if (near.length) near[Math.floor(rng.next() * near.length)].bugs = 0.1; }
      // the end
      if (!this.over && !this.keepRipe && this.sitesEver > 0 && !this.sites.some(x => x.kind !== 'rotten') && this.bio > c.budBio + 2) this.over = 'complete';
      if (!this.over && !this.keepRipe && this.sitesEver > 0 && this.sites.every(x => x.kind === 'rotten') && this.t > 0) this.over = 'complete';
    }
    // ---- stage text
    get stage() {
      const c = this.cfg; if (this.over === 'dead') return 'Dead'; if (!this.germinated) return 'Seed (germinating ' + Math.round(this.germ / c.germDays * 100) + '%)';
      if (this.sites.some(x => x.kind === 'ripe')) return 'Harvest window'; if (this.sites.some(x => x.kind === 'fruit')) return 'Fruiting'; if (this.sites.some(x => x.kind === 'flower')) return 'Flowering'; if (this.sites.some(x => x.kind === 'bud')) return 'Budding';
      if (this.bio < c.splitBio) return 'Sprout'; if (!this.leaves.length) return 'Splitting'; if (this.bio < c.budBio) return 'Growing'; return 'Mature';
    }
    // ---- user actions
    // cut a stem at fraction f along it (0 = at its base). Returns what was removed.
    cut(stemId, f) {
      const s = this.stem(stemId); if (!s) return null; f = clamp(f, 0, 1);
      const removeStem = (id) => { const kids = this.stems.filter(x => x.parent === id).map(x => x.id); kids.forEach(removeStem); this.leaves = this.leaves.filter(l => l.stem !== id); this.sites = this.sites.filter(x => x.stem !== id); this.stems = this.stems.filter(x => x.id !== id); this._sm = null; };
      if (f < 0.1 && s.parent != null) { const p = this.stem(s.parent), at = s.at; removeStem(s.id); p.stubs.push({ at, t: this.cfg.regrowDays }); return { removed: 'branch' }; }
      if (s.parent == null) f = Math.max(f, 0.15);
      if (f >= 0.97) return { removed: 'nothing' };
      for (const k of this.stems.filter(x => x.parent === s.id && x.at > f)) removeStem(k.id);
      this.leaves = this.leaves.filter(l => !(l.stem === s.id && l.at > f)); this.sites = this.sites.filter(x => !(x.stem === s.id && x.at > f));
      s.len = Math.max(0.02, s.len * f); s.capped = true; s.cut = true; s.stubs.push({ at: 1, t: this.cfg.regrowDays }); return { removed: 'tip' };
    }
    pluck(kind, id) {
      if (kind === 'leaf') { const n = this.leaves.length; this.leaves = this.leaves.filter(l => l.id !== id); return n !== this.leaves.length ? { removed: 'leaf' } : null; }
      const x = this.sites.find(s => s.id === id); if (!x) return null;
      this.sites = this.sites.filter(s => s !== x);
      if (x.kind === 'ripe') { this.harvested++; this.qsum += x.q; return { removed: 'fruit', harvested: 1, item: this.cfg.fruitItem, quality: x.q }; }
      if (x.kind === 'rotten') return { removed: 'rotten' };
      if (x.kind === 'fruit') { this.lost++; return { removed: 'unripe' }; }
      return { removed: x.kind };
    }
    spray(x, y, z, radius) {
      let n = 0; const r = radius || 0.25, near = (p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) <= r;
      for (const l of this.leaves) if (l.bugs > 0 && near(this.along(this.stem(l.stem), l.at))) { l.bugs = 0; n++; }
      for (const s of this.stems) if (s.bugs > 0 && near(this.along(s, 0.5))) { s.bugs = 0; n++; }
      this.bugsSprayed += n; return n;
    }
    get quality() { return this.harvested ? this.qsum / this.harvested : 0; }
    // ---- positions for drawing / picking
    leafPos(l) { const s = this.stem(l.stem); return this.along(s, l.at); }
    sitePos(x) { return this.along(this.stem(x.stem), x.at); }
    serialize() { return JSON.stringify({ k: 1, plantId: this.plantId, potId: this.potId, soilId: this.soilId, areaId: this.areaId, depth: this.depth, t: this.t, bio: this.bio, germ: this.germ, germinated: this.germinated, water: this.water_, vigor: this.vigor, health: this.health, over: this.over, stems: this.stems, leaves: this.leaves, sites: this.sites, nid: this.nid, gad: this.gad, harvested: this.harvested, lost: this.lost, qsum: this.qsum, sitesEver: this.sitesEver, branchT: this.branchT, didSplit: this.didSplit, rs: this.rng.s }); }
    static restore(data, json) {
      const o = JSON.parse(json), s = new PlantSim(data, { plant: o.plantId, pot: o.potId, soil: o.soilId, area: o.areaId, depth: o.depth });
      Object.assign(s, { t: o.t, bio: o.bio, germ: o.germ, germinated: o.germinated, water_: o.water, vigor: o.vigor, health: o.health, over: o.over, stems: o.stems, leaves: o.leaves, sites: o.sites, nid: o.nid, gad: o.gad, harvested: o.harvested, lost: o.lost, qsum: o.qsum, sitesEver: o.sitesEver, branchT: o.branchT, didSplit: o.didSplit }); s.rng.s = o.rs; s._sm = null; return s;
    }
  }
  const pure = { PlantSim };
  if (typeof window === 'undefined') module.exports = pure; else window.PlantSim = PlantSim;
})();
