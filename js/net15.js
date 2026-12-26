/* Net15 - the butterfly net.
 * Weapon data: { type:'net', net:{ length:1.6, netsize:0.8 } }
 * Square swipes the net from the user's right to their left. The net head is a circle (diameter = netsize) that sits `length` in front of the user;
 * during the swipe every animal / critter whose size is smaller than netsize and touches the circle is caught: it leaves the map and a
 * `caught_<kind>` item (the kind's item if it exists, else caught_critter) goes into the inventory.
 * Pure helpers (headAt, caught, itemFor) are exported for tools/test-net.js.
 */
(function () {
  'use strict';
  const DEF = { length: 1.6, netsize: 0.8, swipeTime: 0.35, arc: 150 };
  const cfgOf = (wd) => Object.assign({}, DEF, (wd && wd.net) || {});
  // yaw = facing (radians, 0 = +z in this game: forward = (sin yaw, cos yaw)); t = 0..1 across the swipe (right -> left)
  function headAt(pos, yaw, t, length, arc) {
    const half = (arc || 150) * Math.PI / 360, ang = yaw - half + t * 2 * half;   // starts on the right of the user (yaw - half), sweeps to the left
    return { x: pos.x + Math.sin(ang) * length, z: pos.z + Math.cos(ang) * length, ang };
  }
  // is the creature (pos, size) caught by a net head at `head` with diameter netsize?  Only things smaller than the net fit.
  function caught(head, y, pos, size, netsize) {
    if (!(size < netsize)) return false;
    return Math.hypot(pos.x - head.x, pos.z - head.z) <= netsize / 2 + size / 2 && Math.abs((pos.y + size / 2) - y) <= netsize / 2 + size / 2 + 0.4;
  }
  const KNOWN = ['caught_chicken', 'caught_blue_butterfly', 'caught_red_butterfly', 'caught_yellow_butterfly', 'caught_ladybird', 'caught_rabbit', 'caught_critter'];
  const itemFor = (kind, has) => ((has || ((i) => KNOWN.includes(i)))('caught_' + kind) ? 'caught_' + kind : 'caught_critter');
  const pure = { DEF, cfgOf, headAt, caught, itemFor };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  let C = null; const US = new Map();
  const ud = (p) => { let u = US.get(p.id); if (!u) { u = { sw: null }; US.set(p.id, u); } return u; };
  function init(ctx) { C = ctx; }
  function press(p, wd) {
    const u = ud(p); if (u.sw) return; const c = cfgOf(wd); u.sw = { t: 0, wd, c, got: 0 };
    if (C.anim) C.anim(p, 'swing', c.swipeTime); const S = window.SoundEngine; if (S && S.playTone) S.playTone({ freq: 380, duration: 0.12, type: 'sawtooth', gain: 0.04 });
  }
  function update(p, dt, wd) {
    const u = ud(p), s = u.sw; if (!s) return; if (!wd || wd.type !== 'net') { u.sw = null; return; }
    s.t += dt / s.c.swipeTime; const t = Math.min(1, s.t), yaw = p.yaw || 0, head = headAt(p.pos, yaw, t, s.c.length, s.c.arc); u.head = head;
    const y = p.pos.y + 1.0;
    for (const a of C.animals().slice()) {
      if (!a || a.enemy || !a.pos || a.hp <= 0) continue; const size = C.animalSize ? C.animalSize(a) : 1;
      if (!caught(head, y, a.pos, size, s.c.netsize)) continue;
      const id = itemFor(a.kind); if (C.removeAnimal) C.removeAnimal(a); C.addItem(p, id, 1); window.LifeGame?.offer(p, a.kind, () => window.InventoryEngine?.remove(p, id, 1)); s.got++; if (C.rumble) C.rumble(p, 0.4, 100);
      C.toast(p, '🦋 Caught a ' + String(a.kind).replace(/_/g, ' ') + '!');
    }
    if (s.t >= 1) { if (!s.got) C.toast(p, '…nothing in the net'); u.sw = null; }
  }
  function hud(p, wd) { if (!wd || wd.type !== 'net') return ''; const c = cfgOf(wd); return '<div>🥅 Net: length ' + c.length + ', size ' + c.netsize + '</div><div style="font-size:11px;opacity:.8">Square: swipe - catches things smaller than the net</div>'; }
  window.Net15 = Object.assign({ init, press, update, hud, clear() { US.clear(); } }, pure);
})();
