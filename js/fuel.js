'use strict';

/* Fuel - vehicle fuel tanks, filling pumps with a hose (tile "fuel_pump"), the fuel can and the bucket.
 * A vehicle uses fuel when its spec says fuel.enabled (data/vehicles.json "fuel", or changed with L3 in edit mode).
 * car.meta.fuelL holds the litres left, so it is kept with a saved level.                                        */
window.Fuel = (() => {
  const PRICE = 0.2, PUMP_REACH = 2.3, HOSE_MAX = 10, BUCKET_L = 10, CAN_L = 10, FLOW = 5, BLOCKS_PER_MPG = 6, SEGMENTS = 18;
  let E = null;
  const hoses = new Map();      // player id -> { pts, meshes }
  const init = (env) => { E = env; };

  // ---------------------------------------------------------------- tanks
  function cfg(car) {
    const f = (car && car.vehicle && car.vehicle.fuel) || {};
    return { enabled: !!f.enabled, capacity: Math.max(1, Number(f.capacity) || 40), mpg: Math.max(1, Number(f.mpg) || 40) };
  }
  function level(car) {
    const c = cfg(car), v = car.meta && car.meta.fuelL;
    return Math.max(0, Math.min(c.capacity, typeof v === 'number' ? v : c.capacity));
  }
  function setLevel(car, litres) { car.meta = car.meta || {}; car.meta.fuelL = Math.max(0, Math.min(cfg(car).capacity, litres)); }
  const isEmpty = (car) => cfg(car).enabled && level(car) <= 0;

  // an empty tank takes away the drive: you can still steer and brake
  function gate(car, input, ownMotion) {
    if (!input || !isEmpty(car)) return input;
    const moving = Math.hypot(car.vx || 0, car.vz || 0) > 0.5;
    if (!ownMotion) return Object.assign({}, input, { throttle: 0, brake: moving ? input.brake : 0 });
    const motion = car.kind && window.Vehicles ? Vehicles.defOf(car).motion : '';
    return Object.assign({}, input, motion === 'boat' ? { square: false, triangle: false, nf: 0 } : { nf: 0, nr: 0 });
  }
  function consume(car, dt, driver) {
    const c = cfg(car); if (!c.enabled) return;
    const before = level(car); if (before <= 0) return;
    const blocks = Math.hypot(car.vx || 0, car.vz || 0) * dt;
    const used = blocks / (c.mpg * BLOCKS_PER_MPG) + (driver ? 0.003 * dt : 0);
    if (!used) return;
    setLevel(car, before - used);
    if (driver && level(car) <= 0) toast(driver, '⛽ Out of fuel. Use a pump, a fuel can or a bucket of fuel.', 4000);
    else if (driver && before > c.capacity * 0.15 && level(car) <= c.capacity * 0.15) toast(driver, '⛽ Fuel is low', 3000);
  }
  function hudLine(car) {
    const c = cfg(car); if (!c.enabled) return '';
    const l = level(car), f = l / c.capacity, col = f <= 0.15 ? '#ef4444' : '#facc15';
    return `<div style="margin-top:2px">⛽ ${l.toFixed(1)} / ${c.capacity} L${l <= 0 ? ' · EMPTY' : f <= 0.15 ? ' · LOW' : ''}<div style="height:5px;width:180px;margin:2px auto 0;background:#334155;border-radius:3px"><div style="height:5px;width:${Math.round(f * 100)}%;background:${col};border-radius:3px"></div></div></div>`;
  }

  // ---------------------------------------------------------------- helpers
  const toast = (p, m, ms) => window.UIEngine?.showPlayerToast?.(p.id, m, ms || 2600);
  const wdOf = (p) => { const it = E.equipped(p); return it && window.WeaponEngine && WeaponEngine.get(it.id); };
  const typeOf = (p) => wdOf(p)?.type || '';
  const ahead = (p, d) => ({ x: p.pos.x + Math.sin(p.yaw || 0) * d, y: p.pos.y, z: p.pos.z + Math.cos(p.yaw || 0) * d });
  const pumps = () => { const out = []; for (const b of E.blocks().values()) if (b && b.type === 'fuel_pump') out.push(b); return out; };
  function pumpNear(p) {
    let best = null, bd = PUMP_REACH;
    for (const b of pumps()) { const d = Math.hypot(b.x - p.pos.x, b.z - p.pos.z); if (d < bd && Math.abs(b.y + 1 - p.pos.y) < 2.6) { bd = d; best = b; } }
    return best;
  }
  function carNear(p, test) {
    let best = null, bd = Infinity;
    for (const c of E.cars()) {
      const def = window.Vehicles?.defOf(c); if (!def) continue;
      const d = Math.hypot(p.pos.x - c.pos.x, p.pos.z - c.pos.z);
      if (d <= def.radius * (c.scale || 1) + 1.8 && d < bd && Math.abs(p.pos.y - c.pos.y) <= 2.6 && (!test || test(c))) { best = c; bd = d; }
    }
    return best;
  }
  const carById = (id) => E.cars().find((c) => c.id === id) || null;
  const nameOf = (c) => window.Vehicles?.defOf(c).name || 'Vehicle';

  // what the nozzle is pointing into just now
  function target(p) {
    const n = p.nozzle; if (!n) return null;
    if (n.carId != null) {
      const car = carById(n.carId); if (!car) return null;
      return { kind: 'car', name: nameOf(car), litres: level(car), capacity: cfg(car).capacity, add: (l) => setLevel(car, level(car) + l), car };
    }
    const t = typeOf(p);
    if (t === 'bucket' && (!p.bucketLiquid || p.bucketLiquid === 'fuel')) return { kind: 'bucket', name: 'Bucket', litres: p.bucketL || 0, capacity: BUCKET_L, add: (l) => { p.bucketLiquid = 'fuel'; p.bucketL = (p.bucketL || 0) + l; } };
    if (t === 'fuelcan') return { kind: 'can', name: 'Fuel can', litres: canL(p), capacity: CAN_L, add: (l) => { p.fuelCanL = canL(p) + l; } };
    return null;
  }
  const canL = (p) => (typeof p.fuelCanL === 'number' ? p.fuelCanL : CAN_L);
  const capturesR2 = (p) => !!(E && p && p.nozzle && target(p));

  // ---------------------------------------------------------------- Square
  function use(p) {
    if (!E || !p || !p.pos || p.drivingCarId || p.dying || E.isEdit()) return false;
    if (p.nozzle) {
      if (p.nozzle.carId != null) { hangUp(p, '⛽ Nozzle back on the pump · ' + receipt(p)); return true; }
      const car = carNear(p);
      if (car) {
        initSpec(car);
        if (cfg(car).enabled) { p.nozzle.carId = car.id; toast(p, '⛽ Nozzle in the ' + nameOf(car) + '. Hold R2 to fill, Square to take it out.', 3600); return true; }
        hangUp(p, 'The ' + nameOf(car) + ' has unlimited fuel'); return true;
      }
      hangUp(p, '⛽ Nozzle back on the pump' + (p.nozzle.filled ? ' · ' + receipt(p) : '')); return true;
    }
    const pump = pumpNear(p);
    if (pump) {
      p.nozzle = { x: pump.x, y: pump.y, z: pump.z, carId: null, filled: 0 };
      toast(p, target(p) ? '⛽ Hold R2 to fill, Square to put it back.' : '⛽ Walk to a vehicle and press Square to put the nozzle in.', 3600);
      return true;
    }
    const held = typeOf(p);
    if (held !== 'fuelcan' && held !== 'bucket') return false;
    const fuelled = carNear(p, (c) => { initSpec(c); return cfg(c).enabled; });
    if (held === 'bucket') { if (!fuelled || !p.bucketLiquid) return false; bucket(p, wdOf(p)); return true; }
    if (!fuelled && carNear(p)) return false;   // lets Square get into a vehicle that needs no fuel
    pourCan(p); return true;
  }
  const receipt = (p) => `${p.nozzle.filled.toFixed(1)} L, cost ${(p.nozzle.filled * PRICE).toFixed(2)}`;
  function hangUp(p, msg) { if (msg) toast(p, msg, 3200); p.nozzle = null; dropHose(p.id); }
  function initSpec(car) { if (!car.vehicle) E.initCar(car); }

  function pourCan(p) {
    const car = carNear(p, (c) => { initSpec(c); return cfg(c).enabled; });
    if (!car) { toast(p, `🛢 Fuel can: ${canL(p).toFixed(1)} L. Use it next to a vehicle, or fill it at a pump.`); return; }
    const l = Math.min(canL(p), cfg(car).capacity - level(car));
    if (l <= 0.05) { toast(p, canL(p) <= 0.05 ? '🛢 The can is empty. Fill it at a pump.' : 'The tank is already full'); return; }
    setLevel(car, level(car) + l); p.fuelCanL = canL(p) - l;
    E.animate(p, 'swing', 0.4); toast(p, `🛢 Poured ${l.toFixed(1)} L into the ${nameOf(car)}`);
  }

  // ---------------------------------------------------------------- bucket: what is in it decides what it does
  const empty = (p) => { p.bucketLiquid = null; p.bucketL = 0; };
  function bucket(p, wd) {
    if (!E) return;
    const cells = [];
    for (const d of [0.8, 1.4, 2.2]) for (const dy of [0, -1, 1]) { const a = ahead(p, d); cells.push([Math.round(a.x), Math.round(p.pos.y + dy), Math.round(a.z)]); }
    const have = p.bucketLiquid;
    if (!have) {
      if (cells.some(([x, y, z]) => E.isLiquidAt(x, y, z)) || E.isLiquidAt(Math.round(p.pos.x), Math.round(p.pos.y), Math.round(p.pos.z))) { p.bucketLiquid = 'water'; toast(p, '🪣 Bucket filled with WATER'); }
      else if (window.InventoryEngine?.count?.(p, 'milk') > 0 && InventoryEngine.remove(p, 'milk', 1)) { p.bucketLiquid = 'milk'; toast(p, '🪣 Bucket filled with MILK'); }
      else toast(p, '🪣 Empty. Fill it at water, at a fuel pump, or with milk you carry.');
      return;
    }
    E.animate(p, 'swing', 0.3);
    const car = carNear(p, (c) => { initSpec(c); return cfg(c).enabled; });
    if (car) {
      empty(p);
      if (have === 'fuel') { setLevel(car, level(car) + BUCKET_L); toast(p, `⛽ Fuel poured into the ${nameOf(car)}`); }
      else { E.damageCar(car, 30, p.id, have + ' in the fuel tank'); toast(p, `⚠ ${have === 'milk' ? 'Milk' : 'Water'} in the fuel tank damaged the ${nameOf(car)}!`, 3600); }
      return;
    }
    const pot = potAt(cells);
    if (pot && window.Plants?.pour) { empty(p); toast(p, Plants.pour(pot, have), 3600); return; }
    const hot = cells.find(([x, y, z]) => E.flameAt(x, y, z));
    const c = hot || cells[3], at = { x: c[0], y: c[1], z: c[2] };
    empty(p);
    if (have === 'water') { window.Powers?.splashAt(at, (wd.bucket && wd.bucket.splash) || 1.2); toast(p, '💦 Water thrown. The bucket is empty.'); return; }
    window.ParticleEngine?.burst('floor_splash', { x: at.x, y: at.y, z: at.z }, { scene: E.scene() });
    if (have === 'fuel') {
      window.Farm?.poison?.(at, 1.2); window.LifeGame?.poison?.(at, 1.2);
      let lit = 0;
      if (hot) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = -1; dy <= 1; dy++) if (E.igniteAt(at.x + dx, at.y + dy, at.z + dz)) lit++;
      toast(p, hot ? '🔥 Fuel on a fire: it spreads!' + (lit ? '' : ' (nothing else near it can burn)') : '⛽ Fuel thrown away. It harms plants.', 3600);
      return;
    }
    toast(p, hot ? '🥛 Milk does not put that out' : '🥛 Milk poured out');
  }
  function potAt(cells) {
    for (const [x, y, z] of cells) { const b = E.getBlock(x, y, z); if (b && b.type === 'plant_pot') return b; }
    return null;
  }

  // ---------------------------------------------------------------- the two pumps on the open map
  function placePumps() {
    const ctx = E && E.ctx(); if (!ctx || ctx._pumps || !E.blocks().size) return;
    ctx._pumps = true;
    if (pumps().length) return;
    const topAt = (x, z) => { for (let y = 10; y >= -4; y--) if (E.getBlock(x, y, z)) return y; return null; };
    const put = (x, z) => { const y = topAt(x, z); if (y === null || E.isLiquidAt(x, y, z)) return false; E.setBlock(x, y + 1, z, 'fuel_pump'); return true; };
    put(24, -8);
    const boat = E.cars().find((c) => window.Vehicles?.defOf(c).motion === 'boat');
    if (!boat) return;
    for (let r = 2; r <= 9; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = Math.round(boat.pos.x) + dx, z = Math.round(boat.pos.z) + dz, y = topAt(x, z);
      if (y !== null && !E.isLiquidAt(x, y, z) && Math.abs(y + 1 - boat.pos.y) <= 2 && put(x, z)) return;
    }
  }

  // ---------------------------------------------------------------- per frame: flow, hose and panel
  function holdingR2(p) {
    const ctrl = E.controls(), keys = E.keys(), pad = E.pads()[p.id];
    const key = p.id === 0 ? ctrl?.pickupDrop?.p1Key : p.id === 1 ? ctrl?.pickupDrop?.p2Key : null;
    return !!pad?.buttons?.[ctrl?.pickupDrop?.padBtn ?? 7]?.pressed || (!!key && keys.has(key));
  }
  function tick(dt) {
    if (!E) return;
    const panels = [];
    for (const p of E.players()) {
      if (!p || !p.nozzle) { if (p) dropHose(p.id); continue; }
      const n = p.nozzle, pump = E.getBlock(n.x, n.y, n.z);
      const car = n.carId != null ? carById(n.carId) : null;
      if (!pump || pump.type !== 'fuel_pump' || p.dying || p.drivingCarId || E.isEdit()) { hangUp(p, ''); continue; }
      const far = Math.hypot(p.pos.x - n.x, p.pos.z - n.z) > HOSE_MAX;
      if (n.carId != null && (!car || Math.hypot(car.pos.x - n.x, car.pos.z - n.z) > HOSE_MAX || car.speed > 1 || car.speed < -1)) { hangUp(p, '⛽ The hose pulled out'); continue; }
      if (n.carId == null && far) { hangUp(p, '⛽ The hose does not reach that far'); continue; }
      const t = target(p);
      let flowing = false;
      if (t && holdingR2(p)) {
        const l = Math.min(FLOW * dt, t.capacity - t.litres);
        if (l > 0.0001) { t.add(l); n.filled += l; flowing = true; }
      }
      drawHose(p, n, car, dt);
      const now = target(p);
      panels.push(now
        ? `<b>P${p.id + 1} ⛽ ${now.name}</b><br>${now.litres.toFixed(1)} / ${now.capacity} L${now.litres >= now.capacity - 0.01 ? ' · FULL' : flowing ? ' · filling…' : ' · hold R2'}<div style="height:6px;margin:4px 0;background:#334155;border-radius:3px"><div style="height:6px;width:${Math.round(now.litres / now.capacity * 100)}%;background:#facc15;border-radius:3px"></div></div>Filled ${n.filled.toFixed(1)} L · cost ${(n.filled * PRICE).toFixed(2)}<br><span style="opacity:.75">Square: take the nozzle out</span>`
        : `<b>P${p.id + 1} ⛽ Holding the nozzle</b><br><span style="opacity:.75">Square next to a vehicle to put it in. Square elsewhere puts it back.</span>`);
    }
    // what the bucket or can in your hand holds
    for (const p of E.players()) {
      if (!p || p.nozzle || p.drivingCarId || p.uiOpen) continue;
      const t = typeOf(p);
      if (t === 'bucket') panels.push(`P${p.id + 1} 🪣 Bucket: <b>${(p.bucketLiquid || 'empty').toUpperCase()}</b>`);
      else if (t === 'fuelcan') panels.push(`P${p.id + 1} 🛢 Fuel can: <b>${canL(p).toFixed(1)} L</b>`);
    }
    panel(panels);
  }
  function panel(rows) {
    if (typeof document === 'undefined') return;
    let el = document.getElementById('fuel-hud');
    if (!rows.length) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'fuel-hud';
      el.style.cssText = 'position:fixed;left:14px;bottom:150px;z-index:45;pointer-events:none;max-width:260px;padding:8px 12px;border-radius:10px;background:rgba(15,23,42,.85);border:1px solid #475569;font:600 12px ui-sans-serif,system-ui,sans-serif;color:#f1f5f9';
      document.body.appendChild(el);
    }
    const html = rows.join('<hr style="border-color:#334155;margin:6px 0">');
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
  }

  // a rope of points with gravity, pinned at the pump and at the nozzle
  function drawHose(p, n, car, dt) {
    const sc = E.scene(); if (!sc) return;
    const a = { x: n.x + 0.42, y: n.y + 0.2, z: n.z };
    let b;
    if (car) {
      const dx = n.x - car.pos.x, dz = n.z - car.pos.z, d = Math.hypot(dx, dz) || 1, r = (Vehicles.defOf(car).radius || 1) * 0.55 * (car.scale || 1);
      b = { x: car.pos.x + dx / d * r, y: car.pos.y + 0.25, z: car.pos.z + dz / d * r };
    } else { const f = ahead(p, 0.4), s = p.yaw || 0; b = { x: f.x - Math.cos(s) * 0.25, y: p.pos.y + 0.15, z: f.z + Math.sin(s) * 0.25 }; }
    let h = hoses.get(p.id);
    if (h && h.scene !== sc) { dropHose(p.id); h = null; }
    if (!h) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x111827 });
      h = { scene: sc, pts: [], meshes: [], mat };
      for (let i = 0; i <= SEGMENTS; i++) { const k = i / SEGMENTS, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k; h.pts.push({ x, y, z, px: x, py: y, pz: z }); }
      for (let i = 0; i < SEGMENTS; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1), mat); sc.add(m); h.meshes.push(m); }
      h.nozzle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.28), new THREE.MeshBasicMaterial({ color: 0xfacc15 })); sc.add(h.nozzle);
      hoses.set(p.id, h);
    }
    const step = Math.min(0.033, dt), pts = h.pts, floor = Math.min(a.y, b.y) - 0.65;
    for (let i = 1; i < SEGMENTS; i++) {
      const q = pts[i], vx = (q.x - q.px) * 0.9, vy = (q.y - q.py) * 0.9, vz = (q.z - q.pz) * 0.9;
      q.px = q.x; q.py = q.y; q.pz = q.z;
      q.x += vx; q.y += vy - 14 * step * step; q.z += vz;
    }
    const rest = Math.max(0.12, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 1.12 / SEGMENTS);
    for (let it = 0; it < 14; it++) {
      Object.assign(pts[0], a); Object.assign(pts[SEGMENTS], b);
      for (let i = 0; i < SEGMENTS; i++) {
        const u = pts[i], v = pts[i + 1], dx = v.x - u.x, dy = v.y - u.y, dz = v.z - u.z, d = Math.hypot(dx, dy, dz) || 1e-6, k = (d - rest) / d * 0.5;
        if (i > 0) { u.x += dx * k; u.y += dy * k; u.z += dz * k; }
        if (i + 1 < SEGMENTS) { v.x -= dx * k; v.y -= dy * k; v.z -= dz * k; }
      }
      for (let i = 1; i < SEGMENTS; i++) if (pts[i].y < floor) pts[i].y = floor;
    }
    h.meshes.forEach((m, i) => {
      const u = pts[i], v = pts[i + 1];
      m.position.set((u.x + v.x) / 2, (u.y + v.y) / 2, (u.z + v.z) / 2);
      m.scale.z = Math.max(0.01, Math.hypot(v.x - u.x, v.y - u.y, v.z - u.z));
      m.lookAt(v.x, v.y, v.z);
    });
    h.nozzle.position.set(b.x, b.y, b.z);
  }
  function dropHose(id) {
    const h = hoses.get(id); if (!h) return;
    for (const m of h.meshes.concat(h.nozzle)) { h.scene.remove(m); m.geometry.dispose?.(); }
    h.mat.dispose?.(); h.nozzle.material.dispose?.();
    hoses.delete(id);
  }

  function reset(p) { p.nozzle = null; p.fuelCanL = CAN_L; empty(p); dropHose(p.id); }

  return { init, cfg, level, setLevel, isEmpty, gate, consume, hudLine, use, bucket, tick, placePumps, capturesR2, reset, PRICE };
})();
