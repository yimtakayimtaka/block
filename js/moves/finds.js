/* Finding things: the sonar scanner, the spade, and items hidden inside blocks.
 * A block with meta.hidden = { item, count } keeps it until it is destroyed or dug up.
 * window.Finds */
(function () {
  'use strict';
  const M = window.MoveModel;
  let E = null;
  const pops = [], dots = [], pings = [];
  const COLORS = { hidden: 0xfde047, chest: 0xf59e0b, item: 0x4ade80, animal: 0x38bdf8, enemy: 0xf87171, boss: 0xe879f9 };
  const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const meta = (type) => window.TilesetEngine?.lookup?.(type)?.data?.metadata || {};
  const nameOf = (id) => (window.InventoryEngine?.item?.(id) || {}).name || String(id).replace(/_/g, ' ');
  const hiddenOf = (b) => { const h = b && b.meta && b.meta.hidden; return h && h.item ? { item: h.item, count: Math.max(1, Math.round(h.count || 1)) } : null; };

  function hide(x, y, z, item, count) {
    const b = E && E.getBlock(x, y, z); if (!b) return false;
    b.meta = b.meta || {};
    if (item) b.meta.hidden = { item, count: Math.max(1, Math.round(count || 1)) }; else delete b.meta.hidden;
    return true;
  }

  // ------------------------------------------------------------------ things popping out
  function mesh(item) {
    let m = null; try { m = E.itemMesh(item, 0.45); } catch (e) { m = null; }
    return m || new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), new THREE.MeshLambertMaterial({ color: item === 'coin' ? 0xfacc15 : 0x22d3ee }));
  }
  // taker: the player it flies to (digging).  Without one it waits on the ground for somebody to walk over it
  function popOut(x, y, z, h, taker) {
    const m = mesh(h.item); m.position.set(x, y + 0.6, z); E.scene().add(m);
    pops.push({ item: h.item, count: h.count, mesh: m, at: { x, y: y + 0.6, z }, t: 0, vy: 5, floor: y + 0.35, taker: taker || null, level: E.levelName() });
  }
  // the block has been destroyed (called by the world)
  function onBreak(b) {
    const h = hiddenOf(b); if (!h || !E) return;
    delete b.meta.hidden;
    popOut(b.x, b.y, b.z, h, null);
    window.SoundEngine?.playTone?.({ freq: 500, endFreq: 1200, duration: 0.2, type: 'triangle', gain: 0.07 });
  }
  function collect(o, p) {
    window.InventoryEngine?.add(p, o.item, o.count);
    E.toast(p, '✨ Found ' + (o.count > 1 ? o.count + ' × ' : '') + nameOf(o.item));
    window.SoundEngine?.playCollectCoin?.();
    E.scene().remove(o.mesh);
  }

  // ------------------------------------------------------------------ spade
  // the block that would be dug: in front first, then the one stood on
  function digCells(p) {
    const fx = Math.round(p.pos.x + Math.sin(p.yaw)), fz = Math.round(p.pos.z + Math.cos(p.yaw));
    const out = [], top = Math.floor(p.pos.y + 0.3);
    for (const [x, z] of [[fx, fz], [Math.round(p.pos.x), Math.round(p.pos.z)]])
      for (let y = top; y >= top - 2; y--) { const b = E.getBlock(x, y, z); if (b && b.type) { out.push({ x, y, z, b }); break; } }
    return out;
  }
  function dig(p, wd) {
    if (!E || E.isEdit()) return false;
    const cfg = (wd && wd.spade) || {}, now = performance.now();
    if (now < (p._digReady || 0)) return false;
    p._digReady = now + (cfg.cooldown || 0.5) * 1000;
    E.swing?.(p);
    const cells = digCells(p);
    if (!cells.length) { E.toast(p, 'Nothing to dig here'); return false; }
    const hit = cells.find(c => hiddenOf(c.b)) || cells[0];
    E.puff?.(hit);
    window.SoundEngine?.playTone?.({ freq: 160, endFreq: 60, duration: 0.14, type: 'sawtooth', gain: 0.08 });
    const h = hiddenOf(hit.b);
    if (!h) { E.toast(p, '🕳️ Nothing buried there'); return false; }
    delete hit.b.meta.hidden;
    popOut(hit.x, hit.y + 0.4, hit.z, h, p);
    return true;
  }

  // ------------------------------------------------------------------ sonar
  // every interesting thing inside the cone
  function scan(p, angle, range) {
    const found = [], at = p.pos, yaw = p.yaw;
    const add = (kind, x, y, z, ref) => { if (M.inCone(at, yaw, angle, range, { x, z })) found.push({ kind, x, y, z, ref }); };
    const R = Math.ceil(range), px = Math.round(at.x), pz = Math.round(at.z), py = Math.round(at.y);
    for (let x = px - R; x <= px + R; x++) for (let z = pz - R; z <= pz + R; z++) {
      if (!M.inCone(at, yaw, angle, range, { x, z })) continue;
      for (let y = py - 5; y <= py + 6; y++) {
        const b = E.getBlock(x, y, z); if (!b) continue;
        if (hiddenOf(b)) found.push({ kind: 'hidden', x, y, z, ref: b });
        else if (meta(b.type).interact === 'chest' || (b.meta && b.meta.chest)) found.push({ kind: 'chest', x, y, z, ref: b });
      }
    }
    for (const c of E.collectibles()) if (c && c.pos && c.mesh) add('item', c.pos.x, c.pos.y, c.pos.z, c);
    for (const d of E.dropped()) if (d && d.pos) add('item', d.pos.x, d.pos.y, d.pos.z, d);
    for (const o of pops) add('item', o.at.x, o.at.y, o.at.z, o);
    for (const a of E.animals()) if (a && a.pos && a.hp > 0 && !a.isBody) add(a.boss ? 'boss' : a.enemy ? 'enemy' : 'animal', a.pos.x, a.pos.y + 0.6, a.pos.z, a);
    return found;
  }
  function sonar(p, wd) {
    if (!E) return null;
    const c = Object.assign({ angle: 70, range: 14, time: 5, cooldown: 1.2 }, (wd && wd.sonar) || {}), now = performance.now();
    if (now < (p._sonarReady || 0)) return null;
    p._sonarReady = now + c.cooldown * 1000;
    const found = scan(p, c.angle, c.range);
    for (const f of found) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), new THREE.MeshBasicMaterial({ color: COLORS[f.kind], transparent: true, depthTest: false, depthWrite: false }));
      m.renderOrder = 998; m.position.set(f.x, f.y, f.z); m.visible = false; E.scene().add(m);
      dots.push({ mesh: m, t: 0, life: c.time, wait: flat(f, p.pos) / 30 });   // appears as the pulse reaches it
    }
    const half = c.angle * Math.PI / 360;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 40, 1, p.yaw - Math.PI / 2 - half, half * 2), new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(p.pos.x, p.pos.y + 0.5, p.pos.z); E.scene().add(ring);
    pings.push({ mesh: ring, t: 0, range: c.range });
    window.SoundEngine?.playTone?.({ freq: 1400, endFreq: 700, duration: 0.35, type: 'sine', gain: 0.08 });
    const n = {}; for (const f of found) n[f.kind] = (n[f.kind] || 0) + 1;
    const words = { hidden: 'hidden', chest: 'chest', item: 'item', animal: 'creature', enemy: 'enemy', boss: 'boss' };
    E.toast(p, found.length ? '📡 ' + Object.entries(n).map(([k, v]) => v + ' ' + words[k]).join(', ') : '📡 Nothing there');
    return found;
  }

  function kill(list, i) { const o = list[i]; E.scene().remove(o.mesh); o.mesh.geometry?.dispose?.(); o.mesh.material?.dispose?.(); list.splice(i, 1); }
  function tick(dt) {
    if (!E) return;
    for (let i = pings.length - 1; i >= 0; i--) { const g = pings[i]; g.t += dt; const k = g.t / (g.range / 30); g.mesh.scale.set(g.range * Math.min(1, k) + 0.1, g.range * Math.min(1, k) + 0.1, 1); g.mesh.material.opacity = Math.max(0, 1 - k * 0.8); if (k >= 1.2) kill(pings, i); }
    for (let i = dots.length - 1; i >= 0; i--) { const d = dots[i]; if (d.wait > 0) { d.wait -= dt; continue; } d.mesh.visible = true; d.t += dt; d.mesh.scale.setScalar(1 + 0.3 * Math.sin(d.t * 9)); d.mesh.material.opacity = Math.min(1, (d.life - d.t) / 1.2); if (d.t >= d.life) kill(dots, i); }
    const level = E.levelName();
    for (let i = pops.length - 1; i >= 0; i--) {
      const o = pops[i], q = o.at;
      if (o.level !== level) continue;
      o.t += dt; o.mesh.rotation.y += dt * 4; o.mesh.position.set(q.x, q.y, q.z);
      if (o.taker && o.t > 0.45) {
        const d = o.taker.pos, k = Math.min(1, dt * 12); q.x += (d.x - q.x) * k; q.y += (d.y + 0.8 - q.y) * k; q.z += (d.z - q.z) * k;
        if (Math.hypot(q.x - d.x, q.z - d.z) < 0.35 || o.t > 1.5) { collect(o, o.taker); pops.splice(i, 1); }
        continue;
      }
      o.vy -= 16 * dt; q.y += o.vy * dt; if (q.y < o.floor) { q.y = o.floor; o.vy = 0; }
      if (!o.taker && o.t > 0.6) { const p = E.players().find(p => p && !p.isBot && p.hp > 0 && flat(p.pos, q) < 1.3 && Math.abs(p.pos.y - q.y) < 2); if (p) { collect(o, p); pops.splice(i, 1); } }
    }
  }
  function clear() { if (!E) return; for (let i = dots.length - 1; i >= 0; i--) kill(dots, i); for (let i = pings.length - 1; i >= 0; i--) kill(pings, i); for (const o of pops) E.scene().remove(o.mesh); pops.length = 0; }

  // ------------------------------------------------------------------ editing
  function itemOptions() {
    const out = [{ v: '', l: 'Nothing' }, { v: 'coin', l: 'Coin' }], seen = new Set(['', 'coin']);
    for (const id of window.InventoryEngine?.allIds?.() || []) if (!seen.has(id)) { seen.add(id); out.push({ v: id, l: nameOf(id) }); }
    return out;
  }
  function rows(b) {
    const h = () => hiddenOf(b) || { item: '', count: 1 };
    const out = [{ t: 'header', label: 'Hidden item (shows when destroyed or dug up)' }, { t: 'choice', label: 'Item inside', options: itemOptions, get: () => h().item, set: (v) => hide(b.x, b.y, b.z, v, h().count) }];
    if (h().item) out.push({ t: 'num', label: 'How many', get: () => h().count, set: (v) => hide(b.x, b.y, b.z, h().item, v), step: 1, min: 1, max: 999, dec: 0 });
    return out;
  }

  // "find seed 8" buries a few things round the player, to try the sonar and spade
  function seed(p, n) {
    const things = [['coin', 25], ['stone', 3], ['wood', 3], ['apple', 1]];
    let done = 0;
    for (let i = 0; i < 400 && done < n; i++) {
      const a = Math.random() * 6.283, d = 2 + Math.random() * 10, x = Math.round(p.pos.x + Math.cos(a) * d), z = Math.round(p.pos.z + Math.sin(a) * d);
      for (let y = Math.floor(p.pos.y + 1.3); y >= Math.floor(p.pos.y) - 2; y--) {
        const b = E.getBlock(x, y, z); if (!b) continue;
        if (!hiddenOf(b) && !['spawn', 'water'].includes(b.type)) { const t = things[done % things.length]; hide(x, y, z, t[0], t[1]); done++; }
        break;
      }
    }
    return done;
  }
  if (window.QLang) QLang.registerNamespace('find', {
    category: 'find', doc: 'Hidden items: "find hide <item> <x> <y> <z> [count]" and "find seed [n]" (buries things near you).', usage: ['find hide <item> <x> <y> <z> [count]', 'find seed [n]'], examples: ['find hide coin 3 0 4 50', 'find seed 8'], queryWords: [],
    query() { return 0; },
    command(a, op, v, ctx) {
      const w = String(a[0] || '').toLowerCase(), p = (ctx && ctx.p) || (E && E.players()[0]);
      if (w === 'hide') return hide(Number(a[2]), Number(a[3]), Number(a[4]), a[1], Number(a[5]) || 1) ? 1 : 0;
      if (w === 'seed' && p) return seed(p, Math.max(1, Math.min(40, Number(a[1]) || 8)));
      return 0;
    }
  });

  window.Finds = { init(env) { E = env; }, hide, hiddenOf, onBreak, dig, sonar, scan, tick, clear, rows, seed, pops, dots };
})();
