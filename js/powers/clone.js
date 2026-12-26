/* Clone (update 40). With the Clone tool: Square starts recording, Square again (or the timer) stops, Triangle plays it back.
 * The clone repeats where you went (walking, climbing, swimming, jumping) and what you did (weapons, charged shots, placing, pushing),
 * then disappears in a puff of smoke. */
(function () {
  'use strict';
  let E = null;
  const rec = new Map(), saved = new Map(), ghosts = new Map();   // player id -> ...
  const SKIP = new Set(['clone_tool', 'possess_tool']);
  const toast = (p, m) => E.toast(p, m);

  const sample = (p, t) => ({ t, x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: p.yaw || 0, pitch: p.pitch || 0, crouch: !!p.crouching, climb: !!p.isClimbing, slot: p.selectedSlotIndex || 0 });
  function stop(p, why) {
    const r = rec.get(p.id); if (!r) return;
    rec.delete(p.id);
    saved.set(p.id, r);
    toast(p, (why || 'Recorded') + ' ' + r.t.toFixed(1) + 's - Triangle plays your clone');
  }
  function press(p, wd) {
    if (rec.has(p.id)) { stop(p); return; }
    const max = Number(wd.clone && wd.clone.maxTime) || 20;
    rec.set(p.id, { p, level: E.ctxName(), t: 0, max, samples: [sample(p, 0)], events: [] });
    toast(p, '⏺ Recording (' + max + 's). Do things, then press Square on the Clone tool to stop');
  }
  // called by the game whenever a player does something worth repeating
  function note(p, ev) {
    if (!p || p.isClone) return;
    const r = rec.get(p.id); if (!r) return;
    if (ev.type === 'primary' || ev.type === 'place') { const eq = E.equipped(p); if (!eq || SKIP.has(eq.id)) return; }
    r.events.push(Object.assign({ t: r.t, slot: p.selectedSlotIndex || 0, yaw: p.yaw || 0, pitch: p.pitch || 0 }, ev));
  }
  function play(p) {
    const r = saved.get(p.id);
    if (rec.has(p.id)) { toast(p, 'Stop recording first (Square)'); return; }
    if (!r) { toast(p, 'Nothing recorded yet - press Square to record'); return; }
    if (ghosts.has(p.id)) { toast(p, 'Your clone is already out'); return; }
    if (r.level !== E.ctxName()) { toast(p, 'That recording was made in another level'); return; }
    const g = E.makeGhost(p); if (!g) return;
    const s = r.samples[0]; g.pos.set(s.x, s.y, s.z); g.yaw = s.yaw;
    ghosts.set(p.id, { g, r, t: 0, i: 0, e: 0, scene: E.scene(), level: E.ctxName(), walk: 0 });
    E.burst('smoke', g.pos);
    toast(p, '▶ Clone playing');
  }
  function finish(id, puff) {
    const c = ghosts.get(id); if (!c) return;
    if (puff) E.burst('smoke', { x: c.g.pos.x, y: c.g.pos.y + 0.6, z: c.g.pos.z });
    if (c.g.rig) c.scene.remove(c.g.rig.root);
    ghosts.delete(id);
  }
  function perform(c, ev) {
    const g = c.g;
    g.selectedSlotIndex = ev.slot; g.yaw = ev.yaw; g.pitch = ev.pitch;
    g.uiSuppressUntil = 0;
    try { E.replay(g, ev); } catch (e) { console.warn('clone action', e); }
  }
  function update(dt) {
    for (const [id, r] of rec) {
      if (r.level !== E.ctxName()) continue;
      const p = r.p;
      if (!E.players().includes(p) || p.dying || !(p.hp > 0)) { stop(p, 'Recording stopped at'); continue; }
      r.t += dt;
      r.samples.push(sample(p, r.t));
      if (r.t >= r.max) stop(p, 'Time up:');
    }
    for (const [id, c] of ghosts) {
      if (c.level !== E.ctxName()) continue;
      c.t += dt;
      const S = c.r.samples, g = c.g;
      while (c.i < S.length - 2 && S[c.i + 1].t <= c.t) c.i++;
      const a = S[c.i], b = S[Math.min(S.length - 1, c.i + 1)];
      const k = b.t > a.t ? Math.max(0, Math.min(1, (c.t - a.t) / (b.t - a.t))) : 1;
      const px = g.pos.x, pz = g.pos.z;
      g.pos.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
      g.vel.set((g.pos.x - px) / Math.max(dt, 1e-3), 0, (g.pos.z - pz) / Math.max(dt, 1e-3));
      g.yaw = a.yaw; g.pitch = a.pitch; g.crouching = a.crouch; g.isClimbing = a.climb; g.selectedSlotIndex = a.slot;
      while (c.e < c.r.events.length && c.r.events[c.e].t <= c.t) perform(c, c.r.events[c.e++]);
      const speed = Math.hypot(g.vel.x, g.vel.z);
      c.walk += dt * speed * 1.7;
      const rig = g.rig;
      if (rig && rig.root) {
        rig.root.position.copy(g.pos); rig.root.rotation.y = g.yaw;
        const sw = speed > 0.4 || g.isClimbing ? Math.sin(c.walk + (g.isClimbing ? c.t * 9 : 0)) * 0.7 : 0;
        if (rig.leftLegPivot) rig.leftLegPivot.rotation.x = sw;
        if (rig.rightLegPivot) rig.rightLegPivot.rotation.x = -sw;
        if (rig.leftArmPivot) rig.leftArmPivot.rotation.x = g.isClimbing ? sw - 1.4 : -sw;
        if (rig.rightArmPivot) rig.rightArmPivot.rotation.x = g.isClimbing ? -sw - 1.4 : sw;
        E.showHeld(g);
      }
      if (c.t >= c.r.t) finish(id, true);
    }
  }
  const list = () => Array.from(ghosts.values()).filter(c => c.level === E.ctxName()).map(c => c.g);
  const recording = (p) => rec.has(p.id);
  function reset() { rec.clear(); saved.clear(); for (const id of Array.from(ghosts.keys())) finish(id, false); }
  function init(env) { E = env; }
  window.PowerClone = { init, press, play, note, update, reset, ghosts: () => (E ? list() : []), recording };
})();
