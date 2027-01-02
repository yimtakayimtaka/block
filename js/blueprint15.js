/* Blueprints (Dragon Quest Builders style).
 * A blueprint weapon points at a saved "special object" (the group of tiles saved with the selection tool).
 *  - Equipped: aim to see the shadow (green = fits, red = blocked) and the requirements with how many you already carry.
 *  - Square (fire) on a green shadow places it as blue "waiting" blocks.
 *  - Walk into the blue blocks: the HUD lists what is left and what you carry.
 *  - Easy mode: with every material in the bag press Square (blueprint equipped) or B / Triangle: the blue blocks burst away and the real blocks
 *    build in one by one, bottom to top, faster and faster. The whole build lasts at most 5 s and no gap is longer than 250 ms.
 *  - Hard mode: place the tiles yourself; correct ones are counted, wrong ones outlined red, the blue stays until it is 100%.
 *  - 100%: the blue bursts away, confetti, the reward card, fanfare, vibration.
 *  - Inside an unfinished site: Circle / V opens "cancel": keep the blocks you placed, or take them back into the bag.
 * Weapon data: { type:'blueprint', blueprint:{ object:'<saved object name>', mode:'' | 'easy' | 'hard', rewardItem:'', rewardAmount:1, rewardXp:0 } }
 * The pure helpers take callbacks, so tools/test-blueprints.js runs them in Node.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ pure logic
  function plan(obj, ox, oy, oz) {
    const out = [];
    if (!obj || !Array.isArray(obj.blocks)) return out;
    for (const b of obj.blocks) {
      if (!b || !b.type) continue;
      out.push({ x: ox + Math.round(b.dx || 0), y: oy + Math.round(b.dy || 0), z: oz + Math.round(b.dz || 0), type: b.type });
    }
    return out;
  }
  // counts of the blocks in `cells`; with a map (tile type -> material id, '' = free) they are counted as the MATERIALS needed.
  // A tile costs what it gives when it is destroyed (a tree's leaves are made of fibre, so fibre is what the blueprint asks for).
  function counts(cells, map) { const c = {}; for (const b of cells) { const k = map ? map(b.type) : b.type; if (k) c[k] = (c[k] || 0) + 1; } return c; }
  function progress(cells, typeAt) {
    let done = 0; const wrong = [], missing = [];
    for (const b of cells) {
      const t = typeAt(b.x, b.y, b.z) || '';
      if (t === b.type) done++; else if (t) wrong.push(b); else missing.push(b);
    }
    const total = cells.length;
    return { done, total, wrong, missing, pct: total ? Math.floor(done * 100 / total) : 100 };
  }
  function canPlace(cells, typeAt, inBounds) {
    const bad = [];
    for (const b of cells) {
      const t = typeAt(b.x, b.y, b.z) || '';
      if ((t && t !== b.type) || (inBounds && !inBounds(b.x, b.y, b.z))) bad.push(b);
    }
    return { ok: cells.length > 0 && bad.length === 0, bad };
  }
  function remaining(prog, map) { return counts(prog.missing.concat(prog.wrong), map); }
  function shortfall(need, have) {
    const s = {}; let any = false;
    for (const k in need) { const n = need[k] - (have(k) || 0); if (n > 0) { s[k] = n; any = true; } }
    return any ? s : null;
  }
  const nice = (t) => String(t).replace(/_/g, ' ');
  function fmt(c) { const k = Object.keys(c).sort((a, b) => c[b] - c[a]); return k.length ? k.map(t => c[t] + ' ' + nice(t)).join(', ') : 'nothing'; }
  // requirement rows: how many are needed, how many you carry, and whether that is enough
  function rows(need, have) {
    return Object.keys(need).sort((a, b) => need[b] - need[a]).map(t => { const h = have(t) || 0; return { type: t, need: need[t], have: h, ok: h >= need[t] }; });
  }
  function inside(cells, x, y, z, pad) {
    if (!cells.length) return false;
    let a = 1e9, b = 1e9, c = 1e9, d = -1e9, e = -1e9, f = -1e9;
    for (const q of cells) { a = Math.min(a, q.x); b = Math.min(b, q.y); c = Math.min(c, q.z); d = Math.max(d, q.x); e = Math.max(e, q.y); f = Math.max(f, q.z); }
    pad = pad || 0;
    return x >= a - 0.5 - pad && x <= d + 0.5 + pad && y >= b - 1.5 - pad && y <= e + 1.5 + pad && z >= c - 0.5 - pad && z <= f + 0.5 + pad;
  }
  // bottom to top, then row by row
  function buildOrder(cells) { return cells.slice().sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x); }
  // when each of n blocks appears (seconds): the gap shrinks all the way through (faster and faster); never a gap over maxGap, never longer than total
  function schedule(n, total, maxGap) {
    total = total || 5; maxGap = maxGap || 0.25;
    if (n <= 0) return [];
    const w = []; let sw = 0;
    for (let i = 0; i < n; i++) { w.push(1 - 0.85 * (n > 1 ? i / (n - 1) : 0)); sw += w[i]; }
    const k = Math.min(maxGap, total / sw), t = [0];
    for (let i = 1; i < n; i++) t.push(t[i - 1] + k * w[i - 1]);
    return t;
  }

  // ---- the three ways to build: pay coins (at once), wait (free), or by hand (which pays you)
  const COIN_PER_BLOCK = 50, SEC_PER_BLOCK = 2, REWARD_SHARE = 0.5, XP_PER_BLOCK = 10;
  // price of building n blocks at once: n x multiplier, to the nearest 100 (nearest 1000 from 10,000)
  function price(n, mult) {
    if (!(n > 0)) return 0;
    const v = n * (mult > 0 ? mult : COIN_PER_BLOCK), step = v >= 10000 ? 1000 : 100;
    return Math.max(100, Math.round(v / step) * step);
  }
  // pro rata for the blocks still to go
  const restPrice = (full, left, total) => (left > 0 && total > 0 ? Math.max(1, Math.ceil(full * Math.min(left, total) / total)) : 0);
  // coins for the share built by hand: always less than paying for the same blocks
  const handCoins = (full, byHand, total) => (byHand > 0 && total > 0 ? Math.floor(full * REWARD_SHARE * Math.min(byHand, total) / total) : 0);
  const builderLevel = (exp) => Math.floor(Math.sqrt(Math.max(0, exp || 0) / 100));
  const blockSeconds = (level, base) => (base > 0 ? base : SEC_PER_BLOCK) / (1 + 0.1 * Math.max(0, level));
  const timeText = (s) => { s = Math.ceil(s); return s >= 60 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : s + 's'; };

  const pure = { plan, counts, progress, canPlace, remaining, shortfall, fmt, rows, inside, buildOrder, schedule, price, restPrice, handCoins, builderLevel, blockSeconds, timeText, XP_PER_BLOCK };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // ------------------------------------------------------------------ runtime
  let C = null;
  const prev = {}, T = { acc: 0, vis: 0 }, vis = new Map(), anims = new Map();   // vis / anims: site id -> visuals / running build
  const ud = (p) => p.u15 || (p.u15 = {});
  const sites = () => { const s = C.state(); return s.blueprintSites || (s.blueprintSites = []); };
  const mapOk = (x, y, z) => y >= -4 && y <= 28 && Math.abs(x) <= 44 && Math.abs(z) <= 44;
  const typeAt = (x, y, z) => { const b = C.getBlock(x, y, z); return b ? b.type : ''; };
  const objByName = (n) => { const l = C.state().savedObjects; return Array.isArray(l) ? l.find(o => o && (o.name === n || o.id === n)) : null; };
  const modeOfSite = (s) => s.mode || C.state().blueprintMode || 'easy';
  const toast = (p, m) => C.toast(p, m);
  // material a tile type is made of = what destroying it drops (BLOCK_DEFS[type].drop); tiles that drop nothing cost nothing
  const mat = (t) => { const d = window.GameConfig && GameConfig.BLOCK_DEFS && GameConfig.BLOCK_DEFS[t]; return d ? (d.drop || '') : t; };
  const have = (p, t) => (window.InventoryEngine ? InventoryEngine.count(p, t) : 0);
  const keyOf = (b) => b.x + ',' + b.y + ',' + b.z;
  function init(ctx) { C = ctx; }

  // ---- builder experience (kept in this browser, per player)
  const XPK = 'bf_builder_v1';
  let xpStore = null;
  const xpAll = () => { if (!xpStore) { try { xpStore = JSON.parse(localStorage.getItem(XPK) || '{}') || {}; } catch (e) { xpStore = {}; } } return xpStore; };
  const builderExp = (p) => Number(xpAll()[p.id]) || 0;
  function addBuilderExp(p, n) { xpAll()[p.id] = builderExp(p) + n; try { localStorage.setItem(XPK, JSON.stringify(xpStore)); } catch (e) { /* ignore */ } }

  // ---- what a site costs and what is left
  const payable = (s) => Math.max(0, s.blocks.length - (s.pre || []).length);
  const todoOf = (s) => { const pr = progress(s.blocks, typeAt); return buildOrder(pr.missing.concat(pr.wrong)); };
  const fullPrice = (s) => price(payable(s), s.coinPerBlock);
  const priceNow = (s) => restPrice(fullPrice(s), todoOf(s).length, payable(s));
  const secondsLeft = (p, s) => todoOf(s).length * blockSeconds(builderLevel(builderExp(p)), s.secPerBlock);
  const byHandCount = (s) => { const skip = new Set((s.pre || []).concat(s.auto || [])); return s.blocks.filter(b => !skip.has(keyOf(b)) && typeAt(b.x, b.y, b.z) === b.type).length; };
  // the game puts one block in (timed or paid building)
  function autoBlock(s, b, p) {
    const was = typeAt(b.x, b.y, b.z);
    if (was && was !== b.type && p && mat(was) && window.InventoryEngine) InventoryEngine.add(p, mat(was), 1);   // a wrong block you put there comes back
    C.setBlock(b.x, b.y, b.z, b.type);
    const k = keyOf(b);
    (s.auto || (s.auto = [])).includes(k) || s.auto.push(k);
    if (!s.needsMaterials) (s.free || (s.free = [])).includes(k) || s.free.push(k);   // cost no materials: cannot be "taken back" for some
  }
  // if the materials rule is on for this blueprint, take them (all at once).  false = not enough
  function takeMaterials(p, cells) {
    const need = counts(cells, mat), sf = shortfall(need, (t) => have(p, t));
    if (sf) { toast(p, '🧱 Still need ' + fmt(sf) + ' in your bag'); C.rumble(p, 0.4, 120); return false; }
    for (const t in need) InventoryEngine.remove(p, t, need[t]);
    return true;
  }
  function refundTimed(p, s) { if (s.timer && s.timer.paid && p) for (const t in s.timer.paid) InventoryEngine.add(p, t, s.timer.paid[t]); }

  // ---- switching between the three
  function setManual(p, s) {
    if (s.timer) { refundTimed(p, s); s.timer = null; }
    s.way = 'manual';
    toast(p, '🧱 Building by hand: finish it to earn coins and builder experience');
  }
  function setTimed(p, s) {
    if (anims.has(s.id) || s.timer) return true;
    const todo = todoOf(s); if (!todo.length) return false;
    let paid = null;
    if (s.needsMaterials) { if (!takeMaterials(p, todo)) return false; paid = counts(todo, mat); }
    const per = blockSeconds(builderLevel(builderExp(p)), s.secPerBlock);
    s.way = 'timed'; s.timer = { per, acc: 0, owner: p.id, paid };
    toast(p, '⏳ Builders started: ' + timeText(todo.length * per) + ', free');
    return true;
  }
  function setInstant(p, s) {
    if (anims.has(s.id)) return false;
    const cost = priceNow(s), coins = have(p, 'coin');
    if (coins < cost) { toast(p, '🪙 ' + cost + ' coins needed, you have ' + coins); C.rumble(p, 0.4, 120); return false; }
    if (s.timer) { refundTimed(p, s); s.timer = null; }
    if (s.needsMaterials && !takeMaterials(p, todoOf(s))) return false;
    if (cost) InventoryEngine.remove(p, 'coin', cost);
    s.way = 'instant';
    startBuild(p, s);
    return true;
  }
  function chooser(p, s) {
    if (modeOfSite(s) === 'hard') { toast(p, '🧱 Hard mode - place every block yourself'); return false; }
    if (anims.has(s.id) || !window.InventoryEngine) return false;
    const pick = (fn) => () => { InventoryEngine.close(); if (sites().includes(s)) fn(p, s); };
    return InventoryEngine.openProps(p, { title: 'Build "' + s.obj + '"', rows: () => {
      const left = todoOf(s).length, total = payable(s), lvl = builderLevel(builderExp(p)), now = s.timer ? 'timed' : 'manual';
      return [
        { t: 'info', label: left + ' of ' + s.blocks.length + ' blocks to go  •  builder level ' + lvl + ' (' + builderExp(p) + ' xp)  •  you have ' + have(p, 'coin') + ' coins' },
        { t: 'action', label: '⚡ Build now: ' + priceNow(s) + ' coins', run: pick(setInstant) },
        { t: 'action', label: '⏳ Builders, free: ' + timeText(secondsLeft(p, s)) + (now === 'timed' ? '  ✓' : ''), run: pick(setTimed) },
        { t: 'action', label: '🧱 By hand: earn up to ' + handCoins(fullPrice(s), Math.min(left + byHandCount(s), total), total) + ' coins + xp' + (now === 'manual' ? '  ✓' : ''), run: pick(setManual) },
        { t: 'info', label: 'Change your mind at any time: walk in and press Square or Triangle.' }
      ];
    } });
  }
  function stepTimed(dt) {
    for (const s of sites().slice()) {
      const t = s.timer; if (!t || s.done || otherLevel(s)) continue;
      t.acc += dt;
      if (t.acc < t.per) continue;
      let todo = todoOf(s), did = false;
      const p = C.player(t.owner);
      while (t.acc >= t.per && todo.length) { t.acc -= t.per; const b = todo.shift(); autoBlock(s, b, p); emit(b.x, b.y, b.z, BLUE, 4, 1.8, 1.2, 6); did = true; }
      if (did) rebuildSite(s);
      if (!todo.length) { s.timer = null; complete(s, p); }
    }
  }

  // ---- ghost boxes
  function ghost(cells, colors, opacity) {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false });
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 1.02, 1.02), mat, Math.max(1, cells.length));
    const m = new THREE.Matrix4(), col = new THREE.Color();
    cells.forEach((c, i) => { m.makeTranslation(c.x, c.y, c.z); im.setMatrixAt(i, m); col.setHex(colors[i]); im.setColorAt(i, col); });
    im.count = cells.length; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.frustumCulled = false; im.renderOrder = 5;
    return im;
  }
  function outline(cells, hex) {
    if (!cells.length) return null;
    const pos = [], h = 0.51;
    const E = [[-1, -1, -1, 1, -1, -1], [-1, 1, -1, 1, 1, -1], [-1, -1, 1, 1, -1, 1], [-1, 1, 1, 1, 1, 1], [-1, -1, -1, -1, 1, -1], [1, -1, -1, 1, 1, -1], [-1, -1, 1, -1, 1, 1], [1, -1, 1, 1, 1, 1], [-1, -1, -1, -1, -1, 1], [1, -1, -1, 1, -1, 1], [-1, 1, -1, -1, 1, 1], [1, 1, -1, 1, 1, 1]];
    for (const c of cells) for (const e of E) pos.push(c.x + e[0] * h, c.y + e[1] * h, c.z + e[2] * h, c.x + e[3] * h, c.y + e[4] * h, c.z + e[5] * h);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: hex })); l.frustumCulled = false; l.renderOrder = 6; return l;
  }
  function drop(o) { if (!o) return; try { if (o.parent) o.parent.remove(o); if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); } catch (e) { /* ignore */ } }
  function dropVis(v) { if (!v) return; drop(v.fill); drop(v.red); }

  // ---- particles (bursts + confetti): one pooled Points object
  const PN = 900; let ps = null;
  function psInit() {
    if (!ps) {
      const g = new THREE.BufferGeometry(), pos = new Float32Array(PN * 3), col = new Float32Array(PN * 3);
      for (let i = 0; i < PN; i++) pos[i * 3 + 1] = -999;
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.2, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
      pts.frustumCulled = false; pts.renderOrder = 8;
      ps = { pts, pos, col, vel: new Float32Array(PN * 3), life: new Float32Array(PN), next: 0, live: 0, tmp: new THREE.Color() };
    }
    if (ps.pts.parent !== C.scene()) C.scene().add(ps.pts);
  }
  function emit(x, y, z, hex, n, speed, up, grav) {
    psInit();
    for (let k = 0; k < n; k++) {
      const i = ps.next; ps.next = (ps.next + 1) % PN;
      const a = Math.random() * Math.PI * 2, e = Math.random() * 2 - 1, r = Math.sqrt(1 - e * e), v = speed * (0.4 + Math.random() * 0.8);
      ps.pos[i * 3] = x + (Math.random() - 0.5) * 0.4; ps.pos[i * 3 + 1] = y + (Math.random() - 0.5) * 0.4; ps.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
      ps.vel[i * 3] = Math.cos(a) * r * v; ps.vel[i * 3 + 1] = e * v * 0.6 + up; ps.vel[i * 3 + 2] = Math.sin(a) * r * v;
      ps.tmp.setHex(Array.isArray(hex) ? hex[Math.floor(Math.random() * hex.length)] : hex);
      ps.col[i * 3] = ps.tmp.r; ps.col[i * 3 + 1] = ps.tmp.g; ps.col[i * 3 + 2] = ps.tmp.b;
      ps.life[i] = 0.7 + Math.random() * (grav > 4 ? 1.8 : 0.5); ps.grav = grav; ps.live++;
    }
  }
  function psStep(dt) {
    if (!ps || !ps.live) return;
    let live = 0; const g = ps.grav || 6;
    for (let i = 0; i < PN; i++) {
      if (ps.life[i] <= 0) continue;
      ps.life[i] -= dt;
      if (ps.life[i] <= 0) { ps.pos[i * 3 + 1] = -999; continue; }
      live++;
      ps.vel[i * 3 + 1] -= g * dt; ps.vel[i * 3] *= 0.99; ps.vel[i * 3 + 2] *= 0.99;
      ps.pos[i * 3] += ps.vel[i * 3] * dt; ps.pos[i * 3 + 1] += ps.vel[i * 3 + 1] * dt; ps.pos[i * 3 + 2] += ps.vel[i * 3 + 2] * dt;
    }
    ps.live = live; ps.pts.geometry.attributes.position.needsUpdate = true; ps.pts.geometry.attributes.color.needsUpdate = true;
  }
  const BLUE = 0x38bdf8, CONFETTI = [0xf43f5e, 0xfacc15, 0x22c55e, 0x38bdf8, 0xa855f7, 0xf97316, 0xffffff];

  // ---- progress / visuals of a placed site
  function rebuildSite(s) {
    const v = vis.get(s.id) || {}; dropVis(v);
    const pr = progress(s.blocks, typeAt); s.pct = pr.pct;
    const missing = pr.missing.concat(pr.wrong);
    v.fill = missing.length ? ghost(missing, missing.map(() => BLUE), 0.28) : null;
    v.red = outline(pr.wrong.length || !(s.quest && pr.pct >= 100) ? pr.wrong : s.blocks, s.quest && pr.pct >= 100 ? 0xfacc15 : 0xef4444);   // a finished quest blueprint stays, outlined gold
    if (pr.pct < 100) s.done = false;
    if (v.fill) C.scene().add(v.fill); if (v.red) C.scene().add(v.red);
    v.sig = pr.done + '/' + pr.wrong.length; v.pr = pr; vis.set(s.id, v);
    return pr;
  }

  // ---- blueprints placed by quests: they stay after completion until the quest reward is collected (js/quests.js removes them)
  const here = () => { const p = (C.players ? C.players() : [])[0]; return (p && p.roomName) || 'frontier'; };
  const otherLevel = (s) => !!(s.level && s.level !== here());
  const cellsAt = (name, x, y, z) => { const o = objByName(name); return o ? plan(o, x, y, z) : []; };
  const questSite = (key) => (C ? sites().find(s => s.quest === key) : null);
  function builtAt(name, x, y, z) { const c = C ? cellsAt(name, x, y, z) : []; return c.length ? progress(c, typeAt) : null; }
  function existsAt(name, x, y, z) { if (!C) return false; const o = objByName(name), c = cellsAt(name, x, y, z); if (!c.length) return false; const first = keyOf(c[0]); return sites().some(s => !otherLevel(s) && s.objName === o.name && s.blocks.length && keyOf(s.blocks[0]) === first) || progress(c, typeAt).pct >= 100; }
  function placeAt(name, x, y, z, key, owner) {
    if (!C) return 'noworld';
    const o = objByName(name), cells = cellsAt(name, x, y, z); if (!cells.length) return 'noobject';
    if (key && questSite(key)) return 'exists';
    if (!key && existsAt(name, x, y, z)) return 'exists';
    if (!canPlace(cells, typeAt, mapOk).ok) return 'blocked';
    const s = { id: 'bp_' + Date.now() + '_' + Math.floor(Math.random() * 1000), obj: o.name, objName: o.name, objId: o.id || null, blocks: cells, pre: cells.filter(c => typeAt(c.x, c.y, c.z) === c.type).map(keyOf), mode: '', rewardItem: '', rewardAmount: 0, rewardXp: 0, owner: owner || 0, pct: 0, quest: key || null, level: here() };
    sites().push(s); rebuildSite(s); return 'placed';
  }
  function removeQuest(key) {
    if (!C) return; const list = sites();
    for (let i = list.length - 1; i >= 0; i--) if (list[i].quest === key) { const s = list[i]; list.splice(i, 1); anims.delete(s.id); dropVis(vis.get(s.id)); vis.delete(s.id); }
  }

  // ---- the green / red preview under the cursor while a blueprint is equipped
  function preview(p, wd) {
    const u = ud(p), bp = wd && wd.blueprint, obj = bp && objByName(bp.object);
    const cell = obj && C.aimCell(p);
    if (!cell) { clearPreview(u); return null; }
    const cells = plan(obj, cell.x, cell.y, cell.z);
    const chk = canPlace(cells, typeAt, mapOk);
    const sig = cell.x + ',' + cell.y + ',' + cell.z + ':' + obj.name + ':' + chk.ok + ':' + chk.bad.length;
    if (!u.bpPrev || u.bpPrev.sig !== sig) {
      clearPreview(u);
      const bad = new Set(chk.bad.map(keyOf));
      const im = ghost(cells, cells.map(b => (bad.has(keyOf(b)) ? 0xef4444 : 0x22c55e)), 0.4); C.scene().add(im);
      u.bpPrev = { sig, im, cells, ok: chk.ok, cell, obj };
    }
    return u.bpPrev;
  }
  function clearPreview(u) { if (u.bpPrev) { drop(u.bpPrev.im); u.bpPrev = null; } }

  // ---- actions
  function place(p, wd) {
    const pv = preview(p, wd);
    if (!pv) { toast(p, '📐 Blueprint: pick a saved object in the weapon properties, and aim at the ground'); return; }
    if (!pv.ok) { toast(p, '📐 Cannot place here - the red blocks are in the way'); C.rumble(p, 0.4, 120); return; }
    const bp = wd.blueprint;
    const pre = pv.cells.filter(b => typeAt(b.x, b.y, b.z) === b.type).map(keyOf);   // already there before: never taken back by "reclaim"
    const s = { id: 'bp_' + Date.now() + '_' + Math.floor(Math.random() * 1000), objName: pv.obj.name, level: here(), obj: pv.obj.name, objId: pv.obj.id || null, blocks: pv.cells.map(b => ({ x: b.x, y: b.y, z: b.z, type: b.type })), pre,
      mode: bp.mode || '', rewardItem: bp.rewardItem || '', rewardAmount: bp.rewardAmount || 1, rewardXp: bp.rewardXp || 0, owner: p.id, pct: 0,
      coinPerBlock: Number(bp.coinPerBlock) || 0, secPerBlock: Number(bp.secPerBlock) || 0, needsMaterials: !!bp.needsMaterials, way: 'manual' };
    sites().push(s); clearPreview(ud(p));
    const pr = rebuildSite(s);
    pv.cells.forEach((b, i) => { if (i % 3 === 0) emit(b.x, b.y, b.z, BLUE, 2, 1.2, 1.5, 3); });
    toast(p, '📐 Blueprint "' + s.obj + '" placed - walk in to see what it needs');
    C.rumble(p, 0.35, 100);
    if (pr.pct >= 100) complete(s, p);
    else if (modeOfSite(s) !== 'hard') chooser(p, s);   // how would you like it built?
  }

  function startBuild(p, s) {
    if (anims.has(s.id)) return;
    if (!vis.get(s.id)) rebuildSite(s);
    const todo = todoOf(s);
    if (!todo.length) { complete(s, p); return; }
    anims.set(s.id, { cells: todo, times: schedule(todo.length, 5, 0.25), i: 0, t: 0, owner: p.id });
    toast(p, '🏗️ Building ' + s.obj + '...');
  }
  function stepAnims(dt) {
    for (const [id, a] of Array.from(anims.entries())) {
      const s = sites().find(x => x.id === id);
      if (!s) { anims.delete(id); continue; }
      a.t += dt;
      let did = false;
      while (a.i < a.cells.length && a.times[a.i] <= a.t) {
        const b = a.cells[a.i++];
        emit(b.x, b.y, b.z, BLUE, 5, 2.2, 1.5, 6);   // the blue block bursts away
        autoBlock(s, b, C.player(a.owner)); did = true;
      }
      if (did) { const q = C.player(a.owner); if (q) C.rumble(q, 0.15, 40); }
      T.vis += dt;
      if (did && T.vis > 0.12) { T.vis = 0; rebuildSite(s); }
      if (a.i >= a.cells.length) { anims.delete(id); complete(s, C.player(a.owner)); }
    }
  }

  function cancelSite(p, s, reclaim) {
    const list = sites(), i = list.indexOf(s); if (i < 0) return;
    let back = 0;
    refundTimed(p, s); s.timer = null;
    if (reclaim) {
      const pre = new Set((s.pre || []).concat(s.free || []));
      for (const b of s.blocks) if (!pre.has(keyOf(b)) && typeAt(b.x, b.y, b.z) === b.type) { C.removeBlock(b.x, b.y, b.z, false); if (mat(b.type)) InventoryEngine.add(p, mat(b.type), 1); back++; emit(b.x, b.y, b.z, 0xe5e7eb, 2, 1.5, 1, 5); }
    }
    s.blocks.forEach((b, k) => { if (k % 2 === 0) emit(b.x, b.y, b.z, BLUE, 2, 1.5, 1, 5); });
    list.splice(i, 1); anims.delete(s.id); dropVis(vis.get(s.id)); vis.delete(s.id);
    const u = ud(p); u.bpMenu = 0; u.bpMenuSite = null;
    toast(p, reclaim ? '📐 Blueprint cancelled - ' + back + ' block(s) returned to your bag' : '📐 Blueprint cancelled - the placed blocks stay');
  }

  function card(who, title, lines) {
    try {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:50%;top:30%;transform:translate(-50%,-50%) scale(0.6);z-index:99999;padding:18px 30px;border-radius:16px;background:linear-gradient(135deg,#1e3a8a,#7c3aed);color:#fff;font:600 20px system-ui,sans-serif;text-align:center;box-shadow:0 10px 40px #000a;transition:transform .35s cubic-bezier(.2,1.6,.4,1),opacity .6s;pointer-events:none;opacity:0';
      d.innerHTML = '<div style="font-size:30px">🎉 ' + title + '</div>' + lines.map(l => '<div style="margin-top:6px;font-size:18px">' + l + '</div>').join('');
      document.body.appendChild(d);
      requestAnimationFrame(() => { d.style.opacity = '1'; d.style.transform = 'translate(-50%,-50%) scale(1)'; });
      setTimeout(() => { d.style.opacity = '0'; }, 4200); setTimeout(() => d.remove(), 5000);
    } catch (e) { /* no DOM */ }
  }
  function complete(s, p) {
    if (s.quest && s.done) return;
    const list = sites(), i = list.indexOf(s); if (i >= 0 && !s.quest) list.splice(i, 1);
    anims.delete(s.id); dropVis(vis.get(s.id)); vis.delete(s.id);
    if (s.quest) { s.done = true; rebuildSite(s); }
    if (window.Harvest) { const o = objByName(s.objName || s.obj); if (o) Harvest.add(here(), o.name, Harvest.tagOf(o), s.blocks); }
    // the remaining blue goes with a bang, then confetti over the finished build
    let cx = 0, cy = -1e9, cz = 0; s.blocks.forEach((b, k) => { cx += b.x; cz += b.z; cy = Math.max(cy, b.y); if (k % 2 === 0) emit(b.x, b.y, b.z, BLUE, 3, 3, 2, 6); });
    cx /= Math.max(1, s.blocks.length); cz /= Math.max(1, s.blocks.length);
    for (let k = 0; k < 4; k++) emit(cx + (Math.random() - 0.5) * 3, cy + 2, cz + (Math.random() - 0.5) * 3, CONFETTI, 60, 4, 5, 5);
    const who = (p && typeof p === 'object' && p) || C.player(s.owner); if (!who) return;
    const lines = [];
    const hand = byHandCount(s), coins = handCoins(fullPrice(s), hand, payable(s));
    if (hand > 0) {
      const xp = hand * XP_PER_BLOCK, before = builderLevel(builderExp(who)); addBuilderExp(who, xp);
      if (coins && window.InventoryEngine) InventoryEngine.add(who, 'coin', coins);
      lines.push('🔨 ' + hand + ' by hand: +' + coins + ' coins, +' + xp + ' builder xp' + (builderLevel(builderExp(who)) > before ? ' (level ' + builderLevel(builderExp(who)) + '!)' : ''));
    }
    s.auto = s.blocks.map(keyOf);   // a quest blueprint that stays cannot pay twice
    if (s.rewardItem && window.InventoryEngine) { InventoryEngine.add(who, s.rewardItem, s.rewardAmount || 1); lines.push('🎁 ' + (s.rewardAmount || 1) + ' × ' + nice(s.rewardItem)); }
    if (s.rewardXp) { who.xp = (who.xp || 0) + s.rewardXp; lines.push('⭐ +' + s.rewardXp + ' XP'); }
    if (!lines.length) lines.push('Well built!');
    card(who, '"' + s.obj + '" complete!', lines);
    toast(who, '🏗️ "' + s.obj + '" complete! ' + lines.join('  ')); C.rumble(who, 0.9, 500);
    const S = window.SoundEngine;
    if (S && S.playTone) [523, 659, 784, 1047, 1319].forEach((f, k) => S.playTone({ freq: f, duration: 0.2, type: 'triangle', gain: 0.12, delay: k * 0.12 }));
  }

  function siteAt(p) { for (const s of sites()) if (!s.done && !otherLevel(s) && inside(s.blocks, p.pos.x, p.pos.y, p.pos.z, 0.5)) return s; return null; }
  function press(p, wd) {   // Square with the blueprint equipped
    const u = ud(p);
    if (u.bpMenu > 0 && u.bpMenuSite) { const s = sites().find(x => x.id === u.bpMenuSite); if (s) cancelSite(p, s, false); return; }
    const s = siteAt(p);
    if (s) { chooser(p, s); return; }
    place(p, wd);
  }

  // edge-detected keys / pad buttons (Cross 0, Circle 1, Square 2, Triangle 3)
  function edge(p, name, keys, padBtn, pad) {
    const k = C.keys(), on = keys.some(c => k.has(c)) || !!(pad && pad.buttons && pad.buttons[padBtn] && pad.buttons[padBtn].pressed);
    const id = p.id + name, was = prev[id]; prev[id] = on; return on && !was;
  }
  function update(p, dt, wd, pad) {
    const u = ud(p), eq = !!(wd && wd.type === 'blueprint');
    u.bpEq = eq;
    if (eq) preview(p, wd); else if (u.bpPrev) clearPreview(u);
    if (!sites().length) { u.bpSite = null; return; }
    const s = siteAt(p); u.bpSite = s ? s.id : null;
    const P2 = p.id === 1;
    const bBuild = edge(p, 'b', P2 ? ['KeyM'] : ['KeyB'], 3, pad), bCircle = edge(p, 'c', P2 ? ['KeyN'] : ['KeyV'], 1, pad);
    const k1 = edge(p, 'k1', P2 ? ['Digit9'] : ['Digit1'], 99, pad), k2 = edge(p, 'k2', P2 ? ['Digit0'] : ['Digit2'], 99, pad), sq = edge(p, 'sq', [], 2, pad);
    if (u.bpMenu > 0) {
      u.bpMenu -= dt;
      const ms = sites().find(x => x.id === u.bpMenuSite);
      if (!ms || !s || s.id !== ms.id) { u.bpMenu = 0; return; }
      if (k1 || (sq && !eq)) cancelSite(p, ms, false);
      else if (k2 || bBuild) cancelSite(p, ms, true);
      else if (bCircle) { u.bpMenu = 0; toast(p, '📐 Blueprint kept'); }
      return;
    }
    if (!s) return;
    if (bCircle) { u.bpMenu = 8; u.bpMenuSite = s.id; return; }
    if (bBuild) chooser(p, s);
  }
  function tick(dt) {
    stepTimed(dt);
    stepAnims(dt);
    psStep(dt);
    const list = sites(); if (!list.length && !vis.size) return;
    T.acc += dt; if (T.acc < 0.4) return; T.acc = 0;
    for (const s of list.slice()) {
      if (anims.has(s.id)) continue;
      if (otherLevel(s)) { dropVis(vis.get(s.id)); vis.delete(s.id); continue; }
      const v = vis.get(s.id);
      if (!v) { const pr = rebuildSite(s); if (pr.pct >= 100) complete(s, C.player(s.owner)); continue; }
      const pr = progress(s.blocks, typeAt), sig = pr.done + '/' + pr.wrong.length;
      if (sig !== v.sig) { rebuildSite(s); if (pr.pct >= 100) complete(s, C.player(s.owner)); }
    }
    for (const id of Array.from(vis.keys())) if (!list.some(s => s.id === id)) { dropVis(vis.get(id)); vis.delete(id); }
  }

  // ---- HUD
  const rowHtml = (r, verb) => '<div style="font-size:12px;color:' + (r.ok ? '#86efac' : '#fca5a5') + '">' + (r.ok ? '✔ ' : '✖ ') + r.need + ' × ' + nice(r.type) + ' <span style="opacity:.8">(' + verb + ' ' + r.have + ')</span></div>';
  function hud(p, wd) {
    const u = p.u15; let h = '';
    if (!u) return h;
    if (wd && wd.type === 'blueprint') {
      const obj = objByName((wd.blueprint || {}).object);
      if (!obj) h += '<div>📐 Blueprint: choose a saved object in the weapon properties</div>';
      else {
        const pv = u.bpPrev;
        h += '<div>📐 ' + obj.name + (pv ? (pv.ok ? ' - <b style="color:#22c55e">fits here, Square to place</b>' : ' - <b style="color:#ef4444">blocked</b>') : '') + '</div>';
        h += rows(counts(plan(obj, 0, 0, 0), mat), (t) => have(p, t)).map(r => rowHtml(r, 'you have')).join('');
      }
    }
    const s = u.bpSite && sites().find(x => x.id === u.bpSite), v = s && vis.get(s.id), pr = v && v.pr;
    if (s && pr) {
      const easy = modeOfSite(s) === 'easy', a = anims.get(s.id);
      h += '<div>🏗️ ' + s.obj + ' - ' + pr.pct + '% <span style="opacity:.7">(' + (easy ? 'easy' : 'hard') + ')</span></div><div class="gx-bar"><b style="width:' + pr.pct + '%"></b></div>';
      if (a) h += '<div style="font-size:12px">Building... ' + a.i + '/' + a.cells.length + '</div>';
      else if (s.timer && !(u.bpMenu > 0)) h += '<div style="font-size:12px;color:#fde047">⏳ Builders working: ' + timeText(Math.max(0, (pr.missing.length + pr.wrong.length) * s.timer.per - s.timer.acc)) + ' left</div><div style="font-size:11px;opacity:.85">Square / Triangle / B: change - Circle / V: cancel</div>';
      else if (u.bpMenu > 0) h += '<div style="color:#fde047">Cancel this blueprint?</div><div style="font-size:12px">Square / 1: remove it, keep the blocks placed<br>Triangle / 2: remove it and take the placed blocks back<br>Circle / V: no</div>';
      else {
        h += rows(remaining(pr, mat), (t) => have(p, t)).map(r => rowHtml(r, 'in bag')).join('');
        if (pr.wrong.length) h += '<div style="font-size:12px;color:#ef4444">' + pr.wrong.length + ' wrong block(s) (red outline)</div>';
        const sf = shortfall(remaining(pr, mat), (t) => have(p, t));
        h += '<div style="font-size:11px;opacity:.85">' + (easy ? 'By hand: ' + byHandCount(s) + ' placed. ' + (sf ? '' : 'You have all the materials. ') + '<b style="color:#22c55e">Square (blueprint equipped) or Triangle / B: build options</b>' : 'Hard mode: place the blocks yourself') + ' - Circle / V: cancel</div>';
      }
    }
    return h;
  }
  function wantsOverlay(p) { const u = p.u15; return !!(u && (u.bpSite || u.bpEq)); }
  function clear() { for (const v of vis.values()) dropVis(v); vis.clear(); anims.clear(); if (ps && ps.pts.parent) ps.pts.parent.remove(ps.pts); for (const q of (C && C.players ? C.players() : [])) if (q && q.u15) clearPreview(q.u15); }
  function info(name) { const o = objByName(name); return o ? { name: o.name, counts: counts(plan(o, 0, 0, 0), mat) } : null; }

  // the same celebration for other wins (a landed fish): confetti over `pos`, the reward card, a fanfare and a rumble
  function celebrate(who, pos, title, lines) {
    if (!C || !who) return;
    for (let k = 0; k < 3; k++) emit(pos.x + (Math.random() - 0.5) * 1.5, pos.y + 0.5, pos.z + (Math.random() - 0.5) * 1.5, CONFETTI, 50, 4, 5, 5);
    card(who, title, lines || []); C.rumble(who, 0.8, 450);
    const S = window.SoundEngine; if (S && S.playTone) [523, 659, 784, 1047, 1319].forEach((f, k) => S.playTone({ freq: f, duration: 0.2, type: 'triangle', gain: 0.12, delay: k * 0.12 }));
  }
  window.Blueprint15 = Object.assign({ builtAt, existsAt, placeAt, questSite, removeQuest, init, press, update, tick, hud, wantsOverlay, clear, info, celebrate, chooser, builderExp, sites: () => (C ? sites() : []) }, pure);
})();
