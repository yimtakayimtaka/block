'use strict';

/* HoldItems - an item in your current hold slot can be taken in your hands, put down, thrown or given away.
 *   R2        take the selected item in your hands / put it down again
 *   Square    (in hands) throw it: a breakable item smashes on what it hits, a switch it hits is flipped
 *   Triangle  (in hands) give it to the nearest player or animal within 3 tiles; players are asked first
 * The item stays in your inventory until it actually leaves your hands. */
window.HoldItems = (() => {
  const GIVE_RANGE = 3, ASK_SECONDS = 20, GRAVITY = 18;
  const FRAGILE = /(^|_)(egg|bottle|glass|jar|vase|potion|cup|plate|mug|bowl|lamp|crystal|mirror|vial|flask)(_|s|$)/i;
  let E = null;
  const held = new Map();      // player id -> mesh
  const flying = [];           // thrown items
  let ask = null;              // an offer waiting for an answer
  const init = (env) => { E = env; };

  const IE = () => window.InventoryEngine;
  const toast = (p, m, ms) => window.UIEngine?.showPlayerToast?.(p.id, m, ms || 2600);
  const infoOf = (id) => IE()?.info?.(id) || { name: id };
  const nameOf = (id) => infoOf(id).name || id;
  const raw = (id) => (IE()?.data?.items || []).find((x) => x.id === id) || (IE()?.data?.foods || []).find((x) => x.id === id) || null;
  const breakable = (id) => { const r = raw(id); return r && typeof r.breakable === 'boolean' ? r.breakable : FRAGILE.test(id); };
  const selected = (p) => (!p.selectedEmpty && p.inventory ? p.inventory[p.selectedSlotIndex || 0] : null);
  // items (not weapons or tools): the bag counts them and the hold slot only points at them
  const holdable = (id) => { const d = id && window.GameConfig?.ITEM_DEFS?.[id]; return !!d && d.category === 'consumable'; };
  const usable = (p) => !!(E && p && p.pos && !E.isEdit() && !p.dying && !p.drivingCarId && !p.uiOpen);
  const inHands = (p) => !!(p && p.inHand && p.inHand === selected(p) && IE()?.count(p, p.inHand) > 0);

  // one of them has left your hands
  function spend(p, id) {
    if (!IE().remove(p, id, 1)) return false;
    if (IE().count(p, id) <= 0) { const i = p.inventory.indexOf(id); if (i >= 0) { p.inventory.splice(i, 1); p.selectedSlotIndex = Math.max(0, Math.min(p.selectedSlotIndex || 0, p.inventory.length - 1)); } }
    p.inHand = null;
    window.UIEngine?.renderHotbar?.();
    return true;
  }
  const ahead = (p, d) => ({ x: p.pos.x + Math.sin(p.yaw || 0) * d, y: p.pos.y, z: p.pos.z + Math.cos(p.yaw || 0) * d });

  function r2(p) {
    if (!usable(p) || E.carryingBlock()) return false;
    const id = selected(p);
    if (!holdable(id) || !(IE().count(p, id) > 0)) return false;
    if (inHands(p)) {
      const a = ahead(p, 1.5);
      if (!spend(p, id)) return true;
      E.addPickup(id, a.x, p.pos.y, a.z, 1.5);
      toast(p, 'Put down the ' + nameOf(id));
    } else {
      p.inHand = id;
      toast(p, 'Holding the ' + nameOf(id) + ' · Square throw · R2 put down · Triangle give', 3600);
    }
    return true;
  }

  function square(p) {
    if (!usable(p) || !inHands(p)) return false;
    const id = p.inHand, dir = E.aim(p);
    if (!spend(p, id)) return true;
    const mesh = meshFor(id);
    const pos = ahead(p, 0.6); pos.y += 0.45;
    mesh.position.set(pos.x, pos.y, pos.z); E.scene().add(mesh);
    flying.push({ id, owner: p, mesh, pos, vel: { x: dir.x * 12, y: dir.y * 12 + 4, z: dir.z * 12 }, life: 4 });
    E.animate(p, 'swing', 0.3);
    window.SoundEngine?.playTone?.({ freq: 320, endFreq: 520, duration: 0.09, type: 'triangle', gain: 0.06 });
    return true;
  }

  // ---------------------------------------------------------------- giving
  function nearestTaker(p) {
    let best = null, bd = GIVE_RANGE + 0.01;
    for (const q of E.players()) {
      if (!q || q === p || !q.pos || q.dying || !(q.hp > 0)) continue;
      const d = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
      if (d < bd && Math.abs(q.pos.y - p.pos.y) < 2.5) { bd = d; best = { kind: 'player', who: q }; }
    }
    if (best) return best;
    for (const pet of window.LifeGame?.petsOf?.(p.id) || []) {
      const at = LifeGame.petPos(pet.id); if (!at) continue;
      const d = Math.hypot(at.x - p.pos.x, at.z - p.pos.z);
      if (d < bd) { bd = d; best = { kind: 'pet', who: pet, pos: at }; }
    }
    for (const a of E.animals()) {
      if (!a || !a.pos || a.dying || !(a.hp > 0) || a.enemy) continue;
      const d = Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
      if (d < bd && Math.abs(a.pos.y - p.pos.y) < 2.5) { bd = d; best = { kind: 'animal', who: a, pos: a.pos }; }
    }
    return best;
  }

  function triangle(p) {
    if (!usable(p) || !inHands(p)) return false;
    const id = p.inHand, t = nearestTaker(p);
    if (!t) { toast(p, 'Nobody within ' + GIVE_RANGE + ' tiles to give it to'); return true; }
    if (t.kind === 'player') {
      if (ask) { toast(p, 'Someone else is still deciding'); return true; }
      if (t.who.uiOpen) { toast(p, 'P' + (t.who.id + 1) + ' is busy in a menu'); return true; }
      offer(p, t.who, id);
      return true;
    }
    if (t.kind === 'pet') {
      const msg = LifeGame.give(t.who, p, id);
      if (!(IE().count(p, id) > 0)) { const i = p.inventory.indexOf(id); if (i >= 0) p.inventory.splice(i, 1); p.selectedSlotIndex = Math.max(0, Math.min(p.selectedSlotIndex || 0, p.inventory.length - 1)); window.UIEngine?.renderHotbar?.(); }
      p.inHand = null; toast(p, msg, 3600); return true;
    }
    const a = t.who, def = window.AnimalEngine?.get?.(a.kind), taste = window.AnimalFood?.tastes?.(def, a.kind) || { likes: [], dislikes: [] };
    const name = a.kind.replace(/_/g, ' ');
    if (!spend(p, id)) return true;
    const loves = taste.likes.includes(id), hates = taste.dislikes.includes(id);
    window.ParticleEngine?.burst(loves ? 'magic_sparkle' : 'dust_run', { x: a.pos.x, y: a.pos.y + 1, z: a.pos.z }, { scene: E.scene() });
    toast(p, loves ? '💚 The ' + name + ' loves the ' + nameOf(id) + '!' : hates ? '💔 The ' + name + ' does not like the ' + nameOf(id) : '🎁 The ' + name + ' accepts your ' + nameOf(id), 3200);
    window.SoundEngine?.playCollectApple?.();
    return true;
  }

  function offer(from, to, id) {
    const el = document.createElement('div'); el.id = 'give-ask';
    el.style.cssText = 'position:fixed;inset:0;z-index:90;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.45);font:600 14px ui-sans-serif,system-ui,sans-serif;color:#f1f5f9';
    el.innerHTML = `<div style="background:#0f172a;border:2px solid #38bdf8;border-radius:14px;padding:18px 22px;max-width:340px;text-align:center">
      <div style="font-size:12px;color:#94a3b8">For P${to.id + 1}</div>
      <div style="font-size:17px;margin:6px 0">🎁 P${from.id + 1} wants to give you</div>
      <div style="font-size:22px;margin:8px 0">${String(infoOf(id).icon || '📦')} ${String(nameOf(id)).replace(/[<>&]/g, '')}</div>
      <button data-a="yes" style="margin:8px 6px 0;padding:8px 16px;border-radius:8px;background:#16a34a;color:#fff">✕ Yes, take it</button>
      <button data-a="no" style="margin:8px 6px 0;padding:8px 16px;border-radius:8px;background:#b91c1c;color:#fff">○ No thanks</button>
      <div data-time style="font-size:11px;color:#94a3b8;margin-top:8px"></div></div>`;
    document.body.appendChild(el);
    el.querySelector('[data-a="yes"]').onclick = () => answer(true);
    el.querySelector('[data-a="no"]').onclick = () => answer(false);
    to.uiOpen = true;
    ask = { from, to, id, el, left: ASK_SECONDS, ready: false };
    toast(from, 'Waiting for P' + (to.id + 1) + ' to answer…', 3000);
  }
  function answer(yes) {
    const a = ask; if (!a) return;
    ask = null; a.el.remove(); a.to.uiOpen = false; a.to.uiSuppressUntil = performance.now() + 350;
    if (yes && IE().count(a.from, a.id) > 0) {
      const before = IE().count(a.to, a.id);
      IE().add(a.to, a.id, 1);
      if (IE().count(a.to, a.id) > before && spend(a.from, a.id)) {
        toast(a.from, 'P' + (a.to.id + 1) + ' accepted your ' + nameOf(a.id), 3000); toast(a.to, '🎁 You received ' + nameOf(a.id) + ' from P' + (a.from.id + 1), 3000);
        window.SoundEngine?.playCollectApple?.();
      } else toast(a.from, 'P' + (a.to.id + 1) + ' has no room for it, so you keep it', 3200);
    } else {
      toast(a.from, 'P' + (a.to.id + 1) + ' rejected your ' + nameOf(a.id) + '. You keep it.', 3600);
    }
  }
  function tickAsk(dt) {
    if (!ask) return;
    ask.left -= dt;
    const t = ask.el.querySelector('[data-time]'); if (t) t.textContent = Math.ceil(ask.left) + ' s';
    const pad = E.pads()[ask.to.id], keys = E.keys();
    const yes = !!pad?.buttons?.[0]?.pressed || keys.has('Enter') || keys.has('KeyY'), no = !!pad?.buttons?.[1]?.pressed || keys.has('Escape') || keys.has('KeyN');
    if (!ask.ready) { if (!yes && !no) ask.ready = true; }   // a button already held down does not count
    else if (yes) return answer(true);
    else if (no) return answer(false);
    if (ask && (ask.left <= 0 || ask.to.dying || E.isEdit())) answer(false);
  }

  // ---------------------------------------------------------------- in hands and in the air
  function meshFor(id) {
    return E.itemMesh(id, 0.42) || new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshLambertMaterial({ color: 0x38bdf8 }));
  }
  function drop(mesh) { mesh.parent?.remove(mesh); }
  const switchAt = (x, y, z) => { const b = E.getBlock(x, y, z); const md = b && window.TilesetEngine?.lookup?.(b.type)?.data?.metadata; return md && (md.switch || md.interact === 'switch') ? b : null; };

  function land(f, hit, b) {
    drop(f.mesh);
    if (b) { E.flip(f.owner, b); toast(f.owner, '🎯 Your ' + nameOf(f.id) + ' hit the switch'); }
    if (hit && breakable(f.id)) {
      window.ParticleEngine?.burst('block_break', { x: f.pos.x, y: f.pos.y, z: f.pos.z }, { scene: E.scene() });
      window.SoundEngine?.playTone?.({ freq: 900, endFreq: 150, duration: 0.18, type: 'square', gain: 0.08 });
      toast(f.owner, '💥 The ' + nameOf(f.id) + ' broke');
      return;
    }
    E.addPickup(f.id, f.pos.x, f.pos.y - 0.4, f.pos.z, 0.8);
  }
  function tickFlying(dt) {
    for (let i = flying.length - 1; i >= 0; i--) {
      const f = flying[i]; f.life -= dt; f.vel.y -= GRAVITY * dt;
      let done = false;
      const steps = Math.max(1, Math.ceil(Math.hypot(f.vel.x, f.vel.y, f.vel.z) * dt / 0.25)), h = dt / steps;
      for (let s = 0; s < steps && !done; s++) {
        const next = { x: f.pos.x + f.vel.x * h, y: f.pos.y + f.vel.y * h, z: f.pos.z + f.vel.z * h };
        const cell = { x: Math.round(next.x), y: Math.round(next.y), z: Math.round(next.z) };
        const who = E.players().concat(E.animals()).find((q) => q && q !== f.owner && q.pos && q.hp > 0 && Math.hypot(q.pos.x - next.x, q.pos.z - next.z) < 0.55 && next.y > q.pos.y - 0.6 && next.y < q.pos.y + 1.1);
        // a switch is often lower than the throw: skimming just over it still counts
        const sw = switchAt(cell.x, cell.y, cell.z) || (next.y - cell.y < 0.35 && switchAt(cell.x, cell.y - 1, cell.z)) || null;
        if (sw || E.isSolidAt(cell.x, cell.y, cell.z) || who) { land(f, true, sw); done = true; }
        else f.pos = next;
      }
      if (!done && (f.life <= 0 || f.pos.y < -6)) { drop(f.mesh); done = true; if (f.pos.y >= -6) land(f, false); }
      if (done) flying.splice(i, 1);
      else { f.mesh.position.set(f.pos.x, f.pos.y, f.pos.z); f.mesh.rotation.x += dt * 9; }
    }
  }
  function tick(dt) {
    if (!E) return;
    for (const p of E.players()) {
      if (!p) continue;
      if (p.inHand && (!inHands(p) || p.dying || p.drivingCarId || E.isEdit())) p.inHand = null;
      let m = held.get(p.id);
      if (m && m.userData.holds !== p.inHand) { drop(m); held.delete(p.id); m = null; }
      if (p.inHand && !m) { m = meshFor(p.inHand); m.userData.holds = p.inHand; E.scene().add(m); held.set(p.id, m); }
      if (m) { const a = ahead(p, 0.5); m.position.set(a.x, p.pos.y + 0.35, a.z); m.rotation.y = p.yaw || 0; }
    }
    tickFlying(dt); tickAsk(dt);
  }
  function reset() {
    for (const m of held.values()) drop(m); held.clear();
    for (const f of flying) drop(f.mesh); flying.length = 0;
    if (ask) { ask.el.remove(); ask.to.uiOpen = false; ask = null; }
    for (const p of E?.players() || []) if (p) p.inHand = null;
  }

  return { init, r2, square, triangle, tick, reset, inHands, breakable, answer, flying };
})();
