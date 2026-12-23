'use strict';
// =====================================================================================================
// FIGHTER mode combat (view mode 'fighter', see viewmodes.js). Two-and-a-half-D beat 'em up:
//   Back / Forward  move away from / toward the opponent (you always face the opponent)
//   Down            crouch (dodges punches)
//   X (Jump)        jump
//   Square          punch      Triangle   kick      Circle (hold)   block
// Keyboard: P1 punch F, kick G, block X, crouch S.  P2 punch M, kick ., block /, crouch Down (all follow Settings > Controls).
// Poses are procedural (arm / leg pivots), so it works with any character. All numbers are in CFG.
// =====================================================================================================
window.FightMode = (() => {
  const CFG = {
    punch: { dur: 0.30, hitAt: 0.42, range: 1.55, dmg: 6, kb: 4.5, label: 'Punch', high: true },
    kick: { dur: 0.46, hitAt: 0.48, range: 1.95, dmg: 10, kb: 8.5, label: 'Kick', high: false },
    blockMul: 0.15,          // damage that gets through a block (from the front)
    laneHalfWidth: 1.3,      // z tolerance (the lane is 1 block deep)
    crouchSlow: 0,           // crouching players do not move
    blockSlow: 0.2           // blocking players creep at 20% speed
  };
  let C = null;
  const on = () => !!(window.ViewModes && ViewModes.active() === 'fighter');
  const fm = (p) => p.fm || (p.fm = { face: 1, act: null, block: false, crouchSet: false, stun: 0 });
  function init(ctx) { C = ctx; }

  function press(p, type) {
    if (!on() || !p || p.dying || !CFG[type]) return false;
    const f = fm(p);
    if (f.act || f.block || f.stun > 0 || p.isClimbing) return true;
    f.act = { type, t: 0, hit: false };
    return true;
  }

  function targetsOf(p) {
    const out = [];
    if (!C) return out;
    for (const q of C.players()) if (q && q !== p && q.pos && q.hp > 0 && !q.dying) out.push({ kind: 'player', ref: q });
    for (const a of C.animals()) if (a && a.pos && a.hp > 0) out.push({ kind: 'animal', ref: a });
    return out;
  }

  function strike(p, f) {
    const c = CFG[f.act.type];
    let any = false;
    for (const t of targetsOf(p)) {
      const q = t.ref;
      const dx = (q.pos.x - p.pos.x) * f.face;
      if (dx < -0.35 || dx > c.range) continue;
      if (Math.abs(q.pos.z - p.pos.z) > CFG.laneHalfWidth) continue;
      if (Math.abs(q.pos.y - p.pos.y) > 1.5) continue;
      if (c.high && q.crouching) continue;                         // crouching ducks under punches
      const dir = { x: f.face, y: 0.25, z: 0 };
      if (t.kind === 'player') C.damagePlayer(q, c.dmg, dir, c.kb, c.label, p.id);
      else C.hurtAnimal(q, c.dmg, p, dir, c.kb);
      if (t.kind === 'animal' && q.vel) { q.vel.x += f.face * c.kb; if (q.vel.y !== undefined) q.vel.y += 2; }
      any = true;
    }
    if (any) window.SoundEngine?.playTone?.({ freq: f.act.type === 'kick' ? 150 : 220, duration: 0.07, type: 'square', gain: 0.07 });
    f.act.hit = true;
  }

  function down(p, pad) {
    const k = C.keys(), ctrl = C.state().controls || {};
    const key = p.id === 0 ? ctrl.backward?.p1Key : ctrl.backward?.p2Key;
    if (key && k.has(key)) return true;
    if (pad) {
      if ((pad.axes && pad.axes[1] > 0.6) || (pad.buttons && pad.buttons[13] && pad.buttons[13].pressed)) return true;
    }
    return false;
  }
  function blockHeld(p, pad) {
    const k = C.keys(), ctrl = C.state().controls || {};
    const key = p.id === 0 ? ctrl.climb?.p1Key : ctrl.climb?.p2Key;
    if (key && k.has(key)) return true;
    return !!(pad && pad.buttons && pad.buttons[1] && pad.buttons[1].pressed);
  }

  // Called from ViewModes.postStep (after physics) for every player.
  function post(p, dt) {
    if (!C || !p || p.dying) return;
    const f = fm(p);
    // facing: always toward the nearest opponent; with nobody around, face the way we walk
    let best = null, bd = Infinity;
    for (const t of targetsOf(p)) { const d = Math.abs(t.ref.pos.x - p.pos.x); if (d < bd) { bd = d; best = t.ref; } }
    if (best && bd > 0.05) f.face = best.pos.x >= p.pos.x ? 1 : -1;
    else if (!best && Math.abs(p.vel.x) > 0.5) f.face = p.vel.x > 0 ? 1 : -1;
    p.yaw = f.face > 0 ? Math.PI / 2 : -Math.PI / 2;

    const pad = C.pad(p);
    const grounded = !!p.grounded;
    // crouch (Down) - only on the ground, not mid-attack
    const wantCrouch = grounded && !f.act && down(p, pad);
    if (wantCrouch && !p.crouching) { p.crouching = true; f.crouchSet = true; }
    else if (!wantCrouch && f.crouchSet) { p.crouching = false; f.crouchSet = false; }
    // block (Circle held)
    f.block = grounded && !f.act && !wantCrouch && blockHeld(p, pad);
    if (f.stun > 0) f.stun -= dt;
    // slow / stop while crouching, blocking or attacking on the ground
    if (grounded) {
      let k = 1;
      if (f.crouchSet) k = CFG.crouchSlow; else if (f.block) k = CFG.blockSlow; else if (f.act) k = 0.35;
      if (k < 1) { p.vel.x *= k; }
    }
    // attack timeline
    if (f.act) {
      const c = CFG[f.act.type];
      f.act.t += dt;
      if (!f.act.hit && f.act.t >= c.dur * c.hitAt) strike(p, f);
      if (f.act.t >= c.dur) f.act = null;
    }
  }

  // damage filter used by gameplay.damagePlayer: a block stops most of an attack that comes from the front
  function filterDamage(target, amount, attackerId) {
    if (!on() || !target || !target.fm || !target.fm.block) return amount;
    const att = attackerId >= 0 && C ? C.player(attackerId) : null;
    if (att && att.pos) {
      const side = att.pos.x >= target.pos.x ? 1 : -1;
      if (side !== target.fm.face) return amount;         // hit from behind
    }
    return amount * CFG.blockMul;
  }

  // procedural pose, applied after the normal walk / emote pose each frame
  function pose(p) {
    if (!on() || !p || !p.rig || p.dying) return;
    const r = p.rig, f = p.fm;
    if (!f || !r.rightArmPivot) return;
    if (f.act) {
      const c = CFG[f.act.type];
      const u = Math.min(1, f.act.t / c.dur), amt = Math.sin(u * Math.PI);
      if (f.act.type === 'punch') {
        r.rightArmPivot.rotation.x = -1.6 * amt; r.leftArmPivot.rotation.x = -0.7 * (1 - amt) - 0.3;
      } else {
        r.rightLegPivot.rotation.x = -1.65 * amt; r.leftLegPivot.rotation.x = 0.15;
        r.leftArmPivot.rotation.x = 0.5 * amt; r.rightArmPivot.rotation.x = -0.5 * amt;
      }
    } else if (f.block) {
      r.rightArmPivot.rotation.x = -1.8; r.leftArmPivot.rotation.x = -1.8;
      r.leftLegPivot.rotation.x = 0.1; r.rightLegPivot.rotation.x = -0.1;
    } else if (f.crouchSet) {
      r.leftArmPivot.rotation.x = -0.5; r.rightArmPivot.rotation.x = -0.5;
    } else return;
    if (r.bones && window.CharRig && CharRig.jointBend) CharRig.jointBend(r);
  }

  return { CFG, init, on, press, post, pose, filterDamage };
})();
