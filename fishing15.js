'use strict';
// =====================================================================================================
// Fishing: cast (hold Square to charge), wait for the float (a fish may fake-pull it a few times), hook the fish (1 second window), then the
// TIMING RING fight (js/ringgame.js): press Square when the needle is in a shaded zone, tilt the left stick to the power band the zone asks for.
// Fish / baits live in data/fishing.json (editable in the studio "Fishing" tab); rods are weapons of type "fishing".
// =====================================================================================================
window.Fishing15 = (() => {
  const FILE = 'fishing.json';
  let D = { fish: [], baits: [], any: { radius: 4, fish: [] } };
  let C = null;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;
  const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return Math.abs(d); };

  // ------------------------------------------------------------------ data (file, then fallback, then localStorage overlay like the other stores)
  const OV_KEY = 'bf_fishing_v1';
  function applyData(d) { if (d && Array.isArray(d.fish)) D = { fish: d.fish, baits: d.baits || [], any: d.any || { radius: 4, fish: [] }, version: d.version, notes: d.notes }; }
  async function load() {
    let d = null;
    try { const r = await fetch('data/' + FILE, { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.FISHING_FALLBACK) d = window.FISHING_FALLBACK;
    try { const o = localStorage.getItem(OV_KEY); if (o && !(d && window.DevServer)) d = JSON.parse(o); } catch (e) { /* ignore */ }
    applyData(d);
  }
  async function save() {
    let ok = false;
    try { const r = await fetch('data/' + FILE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(D, null, 2) }); ok = r.ok; } catch (e) { ok = false; }
    if (!ok) { try { localStorage.setItem(OV_KEY, JSON.stringify(D)); } catch (e) { /* ignore */ } }
    return ok ? 'file' : 'browser';
  }
  const data = () => D;
  const fishById = (id) => D.fish.find(f => f.id === id);
  const baitById = (id) => D.baits.find(b => b.id === id);

  function init(ctx) { C = ctx; load(); if (window.FishRig) FishRig.load(); }

  // ------------------------------------------------------------------ input helpers: left stick (pad) or WASD / arrows (keyboard, strength ramps while held)
  function stick(p, pad, st) {   // raw stick vector (dead zone / saturation are applied by RingGame.stick: neutral..max -> 0..90)
    if (pad && pad.axes) return { x: pad.axes[0] || 0, y: pad.axes[1] || 0 };
    const k = C.keys(); let x = 0, y = 0;
    const set = p.id === 1 ? ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] : ['KeyW', 'KeyS', 'KeyA', 'KeyD'];
    if (k.has(set[0])) y -= 1; if (k.has(set[1])) y += 1; if (k.has(set[2])) x -= 1; if (k.has(set[3])) x += 1;
    const m = Math.hypot(x, y);
    if (m > 0) { st.kb = Math.min(1, (st.kb || 0.25) + 0.9 * st.dt); return { x: x / m * st.kb, y: y / m * st.kb }; }   // keyboard: tilt ramps up while held
    st.kb = 0; return { x: 0, y: 0 };
  }
  const ang = (s) => Math.atan2(s.x, -s.y);   // 0 = up, clockwise

  // ------------------------------------------------------------------ meshes: float + line
  function makeFloat(fs) {
    const g = new THREE.Group();
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), new THREE.MeshLambertMaterial({ color: 0xef4444 })); top.position.y = 0.06;
    const bot = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), new THREE.MeshLambertMaterial({ color: 0xf8fafc })); bot.position.y = -0.04; bot.scale.y = 0.7;
    g.add(top, bot);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.22, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.userData.ring = true; g.add(ring);
    C.scene().add(g);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xe5e7eb }));
    line.frustumCulled = false; C.scene().add(line);
    return { g, line, ring };
  }
  function dropObj(o) { if (!o) return; try { if (o.parent) o.parent.remove(o); } catch (e) { /* ignore */ } }
  function dispose(fs) {
    if (!fs) return;
    dropObj(fs.fishObj && fs.fishObj.g); dropObj(fs.showObj && fs.showObj.g); fs.fishObj = fs.showObj = null;
    if (fs.mesh) {
      C.scene().remove(fs.mesh.g); C.scene().remove(fs.mesh.line);
      fs.mesh.g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
      fs.mesh.line.geometry.dispose(); fs.mesh.line.material.dispose();
    }
  }
  function rodTip(p) { const tip = C.eye(p).clone(); tip.y -= 0.1; tip.x += Math.sin(p.yaw || 0) * 0.7; tip.z += Math.cos(p.yaw || 0) * 0.7; return tip; }
  // the fish as a 3D object: its animated skeleton (fish.rig) when it has one, else the model of its food
  function fishModel(f) {
    try {
      if (f.rig && window.FishRig) { const r = FishRig.build(f.rig); return { g: r.group, rig: r }; }
      const food = window.InventoryEngine && InventoryEngine.data && InventoryEngine.data.foods.find(x => x.id === f.item);
      if (food && Array.isArray(food.prims) && food.prims.length && window.CharRig) return { g: CharRig.buildPrimsGroup(food.prims, {}) };
    } catch (e) { console.warn('fish model', e); }
    return null;
  }
  function reel(p, msg) {
    const u = p.u15; if (!u || !u.fish) return;
    dispose(u.fish); u.fish = null;
    if (msg) C.toast(p, msg);
  }
  // per-fish ring difficulty (data: fish.ring); older fish without one are derived from their hp (and reel time = hp/12 s)
  const ringOf = (f) => {
    if (f.ring) return window.RingGame.norm(f.ring);
    const k = clamp((f.hp || 60) / 120, 0, 1);
    return window.RingGame.norm({ minOuter: 1 + Math.round(k * 3), maxOuter: 3 + Math.round(k * 7), minInner: 1, maxInner: 1 + Math.round(k * 2), minSpeed: 110 + k * 50, maxSpeed: 170 + k * 120, change: 0.15 });
  };
  const bobsOf = (f, rod) => (typeof f.bobs === 'number' ? Math.max(0, Math.round(f.bobs)) : rod.fakeDips);
  // bob pattern: s = short dip, l = long dip (any other character is ignored); without a pattern the dips are short and long alternately
  function bobList(f, rod, wait) {
    const n = bobsOf(f, rod);
    let pat = String(f.bobPattern || '').toLowerCase().replace(/[^sl]/g, '');
    if (!pat) pat = Array.from({ length: n }, (_, i) => (i % 2 ? 'l' : 's')).join('');
    pat = pat.slice(0, Math.max(0, n)).padEnd(n, 's');
    const out = []; let t = 0.9;
    const span = Math.max(1.5, wait - 1.4), slot = span / Math.max(1, n);
    for (let i = 0; i < n; i++) { const long = pat[i] === 'l'; out.push({ t: Math.min(wait - 0.6, t + rand(0, Math.max(0.1, slot - 0.9))), dur: long ? 0.8 : 0.4, depth: long ? 0.16 : 0.09 }); t += slot; }
    return out.sort((a, b) => a.t - b.t);
  }
  const rodOf = (wd) => Object.assign({ castDistance: 14, maxWeight: 6, biteMin: 3, biteMax: 9, fakeDips: 2, power: 1 }, (wd && wd.fishing) || {});

  // ------------------------------------------------------------------ vibration feedback: a distinct pattern per event
  // each pulse = [strength 0..1, milliseconds]; strength 0 is a pause.  Gamepad rumble (via the game's rumble) plus navigator.vibrate on touch devices.
  const BUZZ = {
    dip:     [[0.25, 45]],                                                   // the float is nibbled (fake pull)
    bite:    [[0.85, 110], [0, 70], [0.85, 110], [0, 70], [1, 220]],         // the fish is biting - press now!
    hooked:  [[1, 420]],                                                     // one long hard jolt
    perfect: [[1, 70], [0, 35], [0.7, 70]],                                  // valid hit: sharp double tap
    good:    [[0.5, 80]],                                                    // early / late hit: single soft tap
    miss:    [[0.15, 40]],
    caught:  [[0.5, 90], [0, 60], [0.7, 90], [0, 60], [1, 480]],             // build-up and a long rumble
  };
  function buzz(p, name) {
    const seq = BUZZ[name]; if (!seq) return;
    let t = 0;
    for (const [amt, ms] of seq) {
      if (amt > 0) { const a = amt, d = ms; if (t === 0) rum(p, a, d); else setTimeout(() => rum(p, a, d), t); }
      t += ms;
    }
    try { if (navigator.vibrate && (!p || p.id === 0 || p.id == null)) navigator.vibrate(seq.map(x => x[1])); } catch (e) { /* no vibration */ }
  }
  function rum(p, amt, ms) {
    try {
      if (C && C.rumble) { C.rumble(p, amt, ms); return; }
      const pad = navigator.getGamepads && [].find.call(navigator.getGamepads(), q => q); if (!pad) return;
      if (pad.vibrationActuator && pad.vibrationActuator.playEffect) pad.vibrationActuator.playEffect('dual-rumble', { startDelay: 0, duration: ms, weakMagnitude: Math.min(1, amt * 0.75), strongMagnitude: amt });
    } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ cast / wait / bite
  function press(p, wd) {
    const u = p.u15 || (p.u15 = {}); const fs = u.fish;
    if (!fs) { u.fish = { state: 'charging', t: 0, dt: 0, circPrev: true }; return; }
    if (fs.state === 'wait') { reel(p, '🎣 You pulled too early - the fish got spooked'); return; }
    if (fs.state === 'bite') { startFight(p, wd, fs); return; }
    if (fs.state === 'show') { if (fs.showT > 0.7) finishCatch(p); return; }
    if (fs.state === 'fight' && fs.ring) {
      const r = RingGame.press(fs.ring, fs.userMag || 0, fs.userAng);
      applyHit(p, fs, r);
    }
  }
  // where a cast with this much charge comes down (used by the cast itself and by the preview while charging)
  function castTarget(p, rod, charge) {
    const dist = rod.castDistance * (0.2 + 0.8 * clamp(charge / 1.4, 0, 1));
    const look = C.look(p); const d = new THREE.Vector3(look.x, 0, look.z);
    if (C.cameraMode() !== 'fps') { const sel = C.selectedTile(p, 40); if (sel) { d.set(sel.x - p.pos.x, 0, sel.z - p.pos.z); } else d.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)); }
    if (d.lengthSq() < 1e-4) d.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)); d.normalize();
    const tx = p.pos.x + d.x * dist, tz = p.pos.z + d.z * dist;
    // find the water surface under the landing point
    let wy = null;
    for (let y = Math.round(p.pos.y) + 3; y >= Math.round(p.pos.y) - 8; y--) {
      if (C.isLiquidAt(Math.round(tx), y, Math.round(tz))) { wy = y; if (!C.isLiquidAt(Math.round(tx), y + 1, Math.round(tz))) break; }
      else if (wy !== null) break;
    }
    return { dist, tx, tz, wy };
  }
  function showCast(p, wd, charge) {
    if (!window.Powers?.ready()) return;
    const t = castTarget(p, rodOf(wd), charge), tip = rodTip(p);
    const end = { x: t.tx, y: (t.wy === null ? p.pos.y - 1 : t.wy) + 0.55, z: t.tz };
    const arc = 1 + t.dist * 0.18, pts = [];
    for (let i = 0; i <= 30; i++) { const k = i / 30; pts.push({ x: tip.x + (end.x - tip.x) * k, y: tip.y + (end.y - tip.y) * k + Math.sin(k * Math.PI) * arc, z: tip.z + (end.z - tip.z) * k }); }
    Powers.showAim('fish' + p.id, pts, end, t.wy === null ? '#ef4444' : '#38bdf8');   // blue = water, red = no water there
  }
  function cast(p, wd, charge) {
    const u = p.u15, fs = u.fish, rod = rodOf(wd);
    const { dist, tx, tz, wy } = castTarget(p, rod, charge);
    if (wy === null) { u.fish = null; C.toast(p, '🎣 No water there - aim at a pond, lake or river'); return; }
    // bait: use the best one in the bag
    let bait = null;
    for (const b of D.baits.slice().sort((a, b2) => b2.radius - a.radius)) if (window.InventoryEngine && InventoryEngine.count(p, b.id) > 0) { bait = b; break; }
    const radius = bait ? bait.radius : D.any.radius;
    // the fishing region the hook landed in (or the level's pool) decides which fish can bite: season, time of day, chances, today's catches
    const reg = window.FishRegions ? FishRegions.choose(tx, wy, tz, bait) : null;
    let fish, poolKey = null;
    if (reg) {
      if (!reg.fish) { u.fish = null; C.toast(p, '🎣 Nothing bites (' + reg.reason + ')'); return; }
      fish = reg.fish; poolKey = reg.key;
      if (bait) InventoryEngine.remove(p, bait.id, 1);
    } else {
      if (bait) InventoryEngine.remove(p, bait.id, 1);
      const pool = D.fish.filter(f => bait ? (f.baits || []).includes(bait.id) : (D.any.fish || []).includes(f.id));
      if (!pool.length) { u.fish = null; C.toast(p, '🎣 Nothing here is interested in that bait'); return; }
      // heavier fish are rarer; a bigger bait radius makes a bite come sooner
      const weights = pool.map(f => 1 / (1 + (f.weight || 1) * 0.35));
      let r = Math.random() * weights.reduce((a, b) => a + b, 0); fish = pool[0];
      for (let i = 0; i < pool.length; i++) { r -= weights[i]; if (r <= 0) { fish = pool[i]; break; } }
    }
    const wait = rand(rod.biteMin, Math.max(rod.biteMin + 1, rod.biteMax)) * clamp(1.1 - radius / 30, 0.45, 1.1);
    const dips = bobList(fish, rod, wait);
    const mesh = makeFloat(fs);
    mesh.g.position.set(tx, wy + 0.5 - 0.15, tz);
    u.fish = { state: 'wait', t: 0, dt: 0, wd, rod, fish, poolKey, bait, wait, dips, dipIdx: 0, dipT: 0, mesh, wy: wy + 0.35, cx: tx, cz: tz, angle: 0 };
    C.toast(p, '🎣 Cast ' + dist.toFixed(0) + ' tiles' + (bait ? ' with ' + bait.name : ' (no bait)') + ' - wait for the float...');
    C.anim(p, 'swing', 0.35);
    window.ParticleEngine?.burst?.('floor_splash', { x: tx, y: wy + 0.55, z: tz }, { scene: C.scene() });
  }
  // Reel-in time: `reelTime` seconds of PERFECT play.  We dry-run the fish's ring for that long and count the zones whose centre the needle reaches;
  // that many perfect hits are needed, so each one takes 100/N % off the fish.  Zones keep being generated for as long as the fight lasts.
  const reelTimeOf = (f) => clamp(+f.reelTime || (f.hp ? f.hp / 12 : 8), 2, 60);
  const planCache = new Map();
  function plan(f) {
    const key = JSON.stringify([f.ring, f.reelTime, f.hp, D.ringCfg]); if (planCache.has(key)) return planCache.get(key);
    const T = reelTimeOf(f); let sum = 0; const RUNS = 6;
    for (let k = 0; k < RUNS; k++) {
      const st = window.RingGame.create(ringOf(f), { cfg: D.ringCfg, seed: 101 + k * 17 }); let n = 0, t = 0; const seen = new Set();
      while (t < T) { window.RingGame.update(st, 0.02); t += 0.02; for (const z of st.zones) if (!seen.has(z) && (z.a0 + z.a1) / 2 <= st.theta) { seen.add(z); n++; } }
      sum += n;
    }
    const r = { time: T, hits: Math.max(3, Math.round(sum / RUNS)) }; planCache.set(key, r); return r;
  }
    function startFight(p, wd, fs) {
    const f = fs.fish, rod = fs.rod;
    const slack = clamp(rod.maxWeight / Math.max(0.1, f.weight || 1), 0.4, 1);   // a fish far heavier than the rod can take is harder to wear down
    Object.assign(fs, {
      state: 'fight', hp: 100, maxHp: 100, unit: 100 / plan(f).hits, slack, ring: RingGame.create(ringOf(f), { cfg: D.ringCfg }), userAng: 0, userMag: 0, misses: 0, maxMisses: typeof f.maxMisses === 'number' ? f.maxMisses : 8,
      lastTxt: '', lastT: 0, fightT: 0, angle: 0,
    });
    buzz(p, 'hooked');
    fs.userAng = null; fs.aim = { mag: 0, value: 0, ang: null };
    const fo = fishModel(f); if (fo) { fs.fishObj = fo; fo.g.position.set(fs.cx, fs.wy - 0.5, fs.cz); C.scene().add(fo.g); }
    const lvTxt = ['', 'press Square when the needle is in a shaded zone', 'press Square in a zone with the stick tilted to the lit band', 'press Square in a zone with the stick pointing at it and tilted to the lit band'][fs.ring.p.interaction] || '';
    C.toast(p, '🎣 Hooked a ' + f.name + '! ' + lvTxt);
    window.SoundEngine?.playTone?.({ freq: 520, duration: 0.15, type: 'square', gain: 0.08 });
  }
  const GRADE_TXT = { perfect: '✨ PERFECT', early: 'Early', late: 'Late', miss: '✖ Miss' };
  function applyHit(p, fs, r) {
    if (!r) return;
    const dmg = (fs.unit || 10) * (r.damage || 0) * (fs.slack || 1) * (fs.rod.power || 1);
    if (r.grade === 'miss') {
      fs.misses++;
      if (r.missedZone) { const back = (fs.unit || 10) * (fs.ring.p.regain == null ? 0.6 : fs.ring.p.regain); fs.hp = Math.min(fs.maxHp, fs.hp + back); fs.regainT = 0.8; }   // a missed section: the fish recovers
    } else fs.hp -= dmg;
    fs.lastTxt = GRADE_TXT[r.grade] + (r.grade !== 'miss' && r.power && r.power !== 'right' ? ' (power ' + r.power + ')' : '') + (r.stray ? ' - no zone' : '') + (r.wrongAngle ? ' - wrong spot on the ring' : '') + (r.missedZone ? ' - fish recovers' : '');
    fs.lastGrade = r.grade; fs.lastT = 0.9;
    buzz(p, r.grade === 'perfect' ? 'perfect' : r.grade === 'miss' ? 'miss' : 'good');
    window.SoundEngine?.playTone?.({ freq: r.grade === 'perfect' ? 880 : r.grade === 'miss' ? 150 : 600, duration: 0.07, type: 'square', gain: 0.06 });
    if (r.grade !== 'miss') window.ParticleEngine?.burst?.('floor_splash', { x: fs.mesh.g.position.x, y: fs.wy + 0.1, z: fs.mesh.g.position.z }, { scene: C.scene() });
    if (fs.hp <= 0) caught(p);
    else if (fs.misses > fs.maxMisses) escape(p, 'Too many misses - the fish got away');
  }
  function escape(p, why) { reel(p, '🐟 ' + why); }
  // caught: the fish is held up with its name and weight first; the item goes into the bag when the card is dismissed (Square) or after a few seconds
  function caught(p) {
    const fs = p.u15.fish, f = fs.fish;
    fs.state = 'show'; fs.showT = 0; fs.catchW = Math.round((f.weight || 1) * (0.85 + Math.random() * 0.3) * 10) / 10;
    dropObj(fs.fishObj && fs.fishObj.g); fs.fishObj = null;
    if (fs.mesh) { fs.mesh.g.visible = false; fs.mesh.line.visible = false; }
    const fo = fishModel(f);
    if (fo) { const holder = new THREE.Group(); holder.add(fo.g); if (fo.rig && window.FishRig) FishRig.fit(fo.g, 1.3); else { const bx = new THREE.Box3().setFromObject(fo.g), v = new THREE.Vector3(); bx.getSize(v); const m = Math.max(v.x, v.y, v.z) || 1; fo.g.scale.multiplyScalar(1.3 / m); const c = new THREE.Vector3(); bx.getCenter(c); fo.g.position.sub(c.multiplyScalar(1.3 / m)); } C.scene().add(holder); fs.showObj = { g: holder, rig: fo.rig }; }
    window.SoundEngine?.playCollectApple?.(); buzz(p, 'caught');
    if (window.Blueprint15 && Blueprint15.celebrate) Blueprint15.celebrate(p, p.pos, (f.icon || '🐟') + ' ' + f.name + ' caught!', [fs.catchW + ' kg', 'Circle = close']);
    if (fs.poolKey && window.FishRegions) FishRegions.recordCatch(fs.poolKey, f.id);   // only a landed fish uses up the pool's daily catches
  }
  function finishCatch(p) {
    const fs = p.u15 && p.u15.fish; if (!fs || fs.state !== 'show') return;
    const f = fs.fish, ok = !window.CharMenu15 || CharMenu15.canAdd(p, f.item);
    if (ok) C.addItem(p, f.item, 1); else C.spawnDrop && C.spawnDrop(f.item, p.pos);
    if (window.CharMenu15) CharMenu15.stat(p, 'fish', 1);
    reel(p, '🎣 Caught a ' + f.name + ' (' + fs.catchW + ' kg)!' + (ok ? '' : ' Bag full - it flopped on the ground'));
  }
  // circle: wind the hook back in to the rod tip
  function startRetract(p, fs, msg) {
    if (fs.state === 'retract') return;
    dropObj(fs.fishObj && fs.fishObj.g); fs.fishObj = null;
    fs.wasFight = fs.state === 'fight'; fs.state = 'retract'; fs.retractT = 0; fs.from = fs.mesh ? fs.mesh.g.position.clone() : null;
    if (msg) C.toast(p, msg);
  }

  // ------------------------------------------------------------------ per frame
  function update(p, dt, wd, pad) {
    const u = p.u15; const fs = u && u.fish; if (!fs) return;
    fs.dt = dt;
    if (!wd || wd.type !== 'fishing') { if (fs.state === 'show') { finishCatch(p); return; } reel(p, fs.state === 'fight' ? null : '🎣 You put the rod away'); return; }
    const held = C.fireHeld(p, pad);
    const circ = !!(C.circleHeld && C.circleHeld(p, pad)), circEdge = circ && !fs.circPrev; fs.circPrev = circ;
    if (circEdge && fs.state === 'show' && fs.showT > 0.3) { finishCatch(p); return; }   // Circle closes the caught-fish card quickly
    if (circEdge && fs.state !== 'show' && fs.state !== 'retract') {
      if (fs.state === 'charging') { reel(p, null); return; }
      startRetract(p, fs, fs.state === 'fight' ? '🎣 You let the fish go - hook back on the rod' : '🎣 Hook back on the rod');
    }
    if (fs.state === 'charging') {
      if (held) { fs.t += dt; showCast(p, wd, fs.t); }
      else { if (fs.t < 0.05) fs.t = 0.05; cast(p, wd, fs.t); }
      return;
    }
    // line from the rod to the float
    if (fs.mesh) {
      const tip = rodTip(p);
      const pos = fs.mesh.line.geometry.attributes.position;
      pos.setXYZ(0, tip.x, tip.y, tip.z); pos.setXYZ(1, fs.mesh.g.position.x, fs.mesh.g.position.y, fs.mesh.g.position.z); pos.needsUpdate = true;
      if (fs.state !== 'show' && fs.state !== 'retract' && Math.hypot(p.pos.x - fs.cx, p.pos.z - fs.cz) > fs.rod.castDistance + 5) { reel(p, '🎣 The line went slack - you walked too far'); return; }
    }
    fs.t += dt;
    if (fs.state === 'wait') {
      const g = fs.mesh.g; const bob = Math.sin(fs.t * 2.4) * 0.025;
      let dip = 0;
      if (fs.dipIdx < fs.dips.length && fs.t >= fs.dips[fs.dipIdx].t) { fs.cur = fs.dips[fs.dipIdx]; fs.dipT = fs.cur.dur; fs.dipIdx++; buzz(p, 'dip'); window.ParticleEngine?.burst?.('floor_splash', { x: fs.cx, y: fs.wy + 0.2, z: fs.cz }, { scene: C.scene() }); }
      if (fs.dipT > 0) { fs.dipT -= dt; dip = -(fs.cur ? fs.cur.depth : 0.09) * Math.sin(clamp(1 - fs.dipT / (fs.cur ? fs.cur.dur : 0.45), 0, 1) * Math.PI); }
      g.position.y = fs.wy + bob + dip;
      fs.mesh.ring.scale.setScalar(1 + (Math.sin(fs.t * 2) * 0.5 + 0.5) * 0.5);
      if (fs.t >= fs.wait) { fs.state = 'bite'; fs.biteT = 1.0; buzz(p, 'bite'); window.SoundEngine?.playTone?.({ freq: 330, duration: 0.12, type: 'triangle', gain: 0.08 }); C.toast(p, '🐟 BITE! Press Square now!'); window.ParticleEngine?.burst?.('floor_splash', { x: fs.cx, y: fs.wy + 0.2, z: fs.cz }, { scene: C.scene() }); }
    } else if (fs.state === 'bite') {
      fs.biteT -= dt;
      fs.mesh.g.position.y = fs.wy - 0.24 + Math.sin(fs.t * 30) * 0.02;
      if (fs.biteT <= 0) escape(p, 'Too slow - the fish got away');
    } else if (fs.state === 'fight') fight(p, dt, pad, fs);
    else if (fs.state === 'retract') {
      fs.retractT += dt; const k = clamp(fs.retractT / 0.45, 0, 1), tip = rodTip(p), g = fs.mesh.g;
      if (fs.from) { g.position.lerpVectors(fs.from, tip, k * k * (3 - 2 * k)); g.position.y += Math.sin(k * Math.PI) * 0.8; }
      if (k >= 1) reel(p, null);
    } else if (fs.state === 'show') {
      fs.showT += dt;
      const o = fs.showObj;
      if (o) {
        o.g.position.set(p.pos.x + Math.sin(p.yaw || 0) * 1.5, p.pos.y + 1.5 + Math.sin(fs.showT * 3) * 0.06, p.pos.z + Math.cos(p.yaw || 0) * 1.5);
        o.g.rotation.y = fs.showT * 1.2;
        if (o.rig && window.FishRig) FishRig.animate(o.rig, dt, { swim: 0.5, gape: 0.35 + 0.35 * Math.sin(fs.showT * 4), flap: 1 });
      }
      if (fs.showT > 7) finishCatch(p);
    }
  }
  function fight(p, dt, pad, fs) {
    const raw = stick(p, pad, fs), st = RingGame.stick(raw.x, raw.y, fs.ring.cfg);
    fs.aim = st; fs.userMag = st.mag; fs.userAng = st.ang;
    fs.fightT += dt; if (fs.lastT > 0) fs.lastT -= dt;
    fs.mesh.g.position.y = fs.wy - 0.1 + Math.sin(fs.fightT * 9) * 0.03;
    fs.mesh.g.position.x = fs.cx + Math.sin(fs.fightT * 1.7) * 0.4; fs.mesh.g.position.z = fs.cz + Math.cos(fs.fightT * 1.3) * 0.4;
    if (fs.regainT > 0) fs.regainT -= dt;
    if (fs.fishObj && fs.fishObj.rig && window.FishRig) { const pw = clamp(fs.hp / fs.maxHp, 0, 1); FishRig.circle(fs.fishObj.rig, dt, fs.mesh.g.position.x, fs.wy - 0.55, fs.mesh.g.position.z, 0.85, 0.9 + pw * 1.6, { swim: 0.5 + pw * 1.1, gape: 0.25 + 0.25 * Math.sin(fs.fightT * 5), flap: 1 }); }
    else if (fs.fishObj) { fs.fishObj.g.position.set(fs.mesh.g.position.x, fs.wy - 0.5, fs.mesh.g.position.z); fs.fishObj.g.rotation.y += dt * 2; }
    for (const e of RingGame.update(fs.ring, dt)) if (e.type === 'passed') { applyHit(p, fs, { grade: 'miss', damage: 0, missedZone: true }); if (!p.u15 || p.u15.fish !== fs) return; }
    if (fs.state === 'fight' && fs.fightT > 120) escape(p, 'The fish tired you out - it got away');
  }
  function tick(dt) { /* the catch display is animated in update() while the card is up */ }

  // ------------------------------------------------------------------ HUD  // ------------------------------------------------------------------ HUD: a dial in the player's viewport with the red fish arrow, yellow / blue user arrow
  function hud(p, wd) {
    const u = p.u15; const fs = u && u.fish; if (!fs) return '';
    if (fs.state === 'charging') return '<div>🎣 cast power</div><div class="gx-bar"><b style="width:' + clamp(fs.t / 1.4 * 100, 0, 100) + '%;background:#38bdf8"></b></div>';
    if (fs.state === 'wait') return '<div>🎣 waiting for a bite...</div><div style="font-size:10px;opacity:.7">Square now = pull in (spooks the fish)</div>';
    if (fs.state === 'bite') return '<div style="color:#fde047;font-size:15px">🐟 BITE! Press Square!</div><div class="gx-bar"><b style="width:' + clamp(fs.biteT * 100, 0, 100) + '%;background:#ef4444"></b></div>';
    if (fs.state === 'show') {
      const f = fs.fish; return '<div style="text-align:center;padding:6px 10px;background:rgba(2,6,23,.7);border-radius:8px"><div style="font-size:11px;opacity:.7">You caught</div><div style="font-size:17px;font-weight:700">' + (f.icon || '🐟') + ' ' + f.name + '</div><div style="font-size:14px;color:#fde047">' + fs.catchW + ' kg</div><div style="font-size:10px;opacity:.7;margin-top:3px">Square / Circle = put it in your bag</div></div>';
    }
    if (fs.state !== 'fight' || !fs.ring) return '';
    const r = fs.ring, inner = RingGame.innerNow(r), lv = r.p.interaction;
    const z = RingGame.zoneAt(r, r.theta), pw = clamp(fs.hp / fs.maxHp, 0, 1), pct = Math.round(pw * 100);
    const need = lv === 1 ? 'Square' : lv === 2 ? 'Square + tilt to the lit band' : 'Square + point the stick at the zone + tilt to the lit band';
    const hint = z && !z.res ? 'NOW! ' + (lv === 1 ? '' : lv === 2 ? 'tilt to the lit band' : 'aim at the zone, tilt to the lit band') : need + ' when the needle is in a shaded zone';
    const a = fs.aim || { mag: 0, value: 0 };
    return '<div style="text-align:center">🎣 ' + fs.fish.name + ' <span style="opacity:.7">misses ' + fs.misses + '/' + fs.maxMisses + '</span></div>' + RingGame.svg(r, 150, { mag: a.mag, ang: a.ang }) +
      '<div style="display:flex;justify-content:space-between;font-size:11px;margin-top:3px"><span>🐟 Fish power</span><b style="color:' + (fs.regainT > 0 ? '#f87171' : '#e2e8f0') + '">' + pct + '%' + (fs.regainT > 0 ? ' ▲' : '') + '</b></div>' +
      '<div class="gx-bar" style="height:10px"><b style="width:' + pct + '%;background:hsl(' + Math.round(120 * (1 - pw)) + ',80%,48%)"></b></div>' +
      '<div style="font-size:11px;text-align:center;min-height:14px;color:' + (fs.lastT > 0 ? (fs.lastGrade === 'perfect' ? '#4ade80' : fs.lastGrade === 'miss' ? '#f87171' : '#fbbf24') : '#cbd5e1') + '">' + (fs.lastT > 0 ? fs.lastTxt : hint) + '</div>' +
      '<div style="font-size:9px;text-align:center;opacity:.6">' + (lv >= 2 ? 'stick ' + Math.round(a.value) + '/' + r.cfg.stickMax + (inner > 1 ? ' · bands ' + inner : '') + ' · ' : '') + Math.round(RingGame.speedNow(r)) + '°/s · Circle = reel the hook in</div>';
  }
  function fighting(p) { const fs = p.u15 && p.u15.fish; return !!(fs && (fs.state === 'fight' || fs.state === 'show')); }
  function clear() { /* floats are removed per player */ }
  function reset(p) { reel(p, null); }

  return { init, load, save, data, fishById, baitById, press, update, tick, hud, fighting, clear, reset, setData: applyData, buzz, BUZZ, ringOf, plan, fishModel, reelTimeOf, maxMissesOf: (f) => (typeof f.maxMisses === 'number' ? f.maxMisses : 8) };
})();
