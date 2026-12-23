'use strict';

/* BodyParts - body-part tags, hit detection and damage multipliers (data/bodyparts.json, fallback js/bodyparts_fallback.js).
 *
 * TAGS.   Every bone of a skeleton (data/char_skeletons.json) has a `tag`: head, torso, pelvis, larm, rarm, lleg, rleg, tail ...
 *         Parts (shapes in the part editor, tile parts) can carry a `tag` too - for a CAR the tags place the driver:
 *             pelvis = the seat   foot = a pedal   hand = the steering wheel
 *         (RingGame-style "mounts"; see mounts() / poseSeated()).
 * HITS.   A bone can have a hit capsule  bone.hit = { a:[x,y,z], b:[x,y,z], r }  in the bone's own space (when missing, one is derived from the
 *         bone and its children).  hit(rig, p0, p1) moves the projectile's path p0 -> p1 against every capsule of a rig (player or animal) and tells
 *         you which tagged part it touched first.  damage(base, tag) applies the tag's multiplier:  head highest, body (torso / pelvis) normal, the rest least.
 * Pure vector maths on matrixWorld.elements, so it also runs in Node tests with fake bones.                                                  */
window.BodyParts = (() => {
  const FILE = 'bodyparts.json';
  const DEFAULTS = {
    version: 1,
    notes: 'tags: label + damage group.  multipliers: damage factor per group (head highest, body normal, limb least).  hitText: show "HEAD 25" where a projectile hits.',
    tags: {
      head: { label: 'Head', group: 'head' }, neck: { label: 'Neck', group: 'head' },
      torso: { label: 'Torso', group: 'body' }, pelvis: { label: 'Pelvis', group: 'body' }, body: { label: 'Body', group: 'body' },
      larm: { label: 'Left arm', group: 'limb' }, rarm: { label: 'Right arm', group: 'limb' }, lhand: { label: 'Left hand', group: 'limb' }, rhand: { label: 'Right hand', group: 'limb' },
      lleg: { label: 'Left leg', group: 'limb' }, rleg: { label: 'Right leg', group: 'limb' }, lfoot: { label: 'Left foot', group: 'limb' }, rfoot: { label: 'Right foot', group: 'limb' },
      tail: { label: 'Tail', group: 'limb' }, wing: { label: 'Wing', group: 'limb' }, other: { label: 'Other', group: 'limb' },
    },
    multipliers: { head: 2.0, body: 1.0, limb: 0.5 },
    hitText: true,
    // car tags (parts of a car / any model that carries a seated character)
    mountTags: { pelvis: 'pelvis', seat: 'pelvis', foot: 'foot', pedal: 'foot', hand: 'hand', wheel: 'hand' },
  };
  let cfg = JSON.parse(JSON.stringify(DEFAULTS));
  async function load() {
    let d = null;
    try { const r = await fetch('data/' + FILE, { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.BODYPARTS_FALLBACK) d = window.BODYPARTS_FALLBACK;
    if (d && d.tags && d.multipliers) cfg = d;
    return cfg;
  }
  const config = () => cfg;
  const defaults = () => JSON.parse(JSON.stringify(DEFAULTS));
  const tagList = () => Object.keys(cfg.tags);
  const groupOf = (tag) => (cfg.tags[tag] && cfg.tags[tag].group) || 'limb';
  const label = (tag) => (cfg.tags[tag] && cfg.tags[tag].label) || (tag ? String(tag) : 'Body');
  const multiplier = (tag) => { const m = cfg.multipliers[groupOf(tag)]; return typeof m === 'number' ? m : 1; };
  // damage after the part multiplier: { amount (rounded, at least 1 for a positive hit), mult, tag, label, group }
  function damage(base, tag) {
    const mult = multiplier(tag), raw = (Number(base) || 0) * mult;
    return { amount: raw > 0 ? Math.max(1, Math.round(raw)) : 0, mult, tag, label: label(tag), group: groupOf(tag) };
  }

  // ------------------------------------------------------------------ vector helpers (arrays [x,y,z])
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const xf = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
  const scaleOf = (m) => Math.hypot(m[0], m[1], m[2]) || 1;
  // closest points of segments p0-p1 and q0-q1: { d, s (0..1 along p), t (0..1 along q) }
  function segSeg(p0, p1, q0, q1) {
    const d1 = sub(p1, p0), d2 = sub(q1, q0), r = sub(p0, q0), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), EPS = 1e-9;
    let s, t;
    if (a <= EPS && e <= EPS) { s = t = 0; }
    else if (a <= EPS) { s = 0; t = clamp(f / e, 0, 1); }
    else {
      const c = dot(d1, r);
      if (e <= EPS) { t = 0; s = clamp(-c / a, 0, 1); }
      else {
        const b = dot(d1, d2), den = a * e - b * b;
        s = den > EPS ? clamp((b * f - c * e) / den, 0, 1) : 0;
        t = (b * s + f) / e;
        if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
      }
    }
    const c1 = add(p0, mul(d1, s)), c2 = add(q0, mul(d2, t)), dv = sub(c1, c2);
    return { d: Math.hypot(dv[0], dv[1], dv[2]), s, t };
  }

  // ------------------------------------------------------------------ hit volumes
  // a skeleton made without tags still works: the tag is guessed from the bone's name (headX, torso, armL, elbowR, legFL, kneeL, tail ...)
  function inferTag(id) {
    const s = String(id || '').toLowerCase();
    const side = /(^|[^a-z])(l|left)$|[a-z]l$|(fl|bl)$/.test(s) && !/tail$/.test(s) ? 'l' : (/r$|right$|(fr|br)$/.test(s) ? 'r' : '');
    if (/tail/.test(s)) return 'tail'; if (/head|skull|jaw/.test(s)) return 'head'; if (/neck/.test(s)) return 'neck';
    if (/wing/.test(s)) return 'wing';
    if (/hand|wrist/.test(s)) return (side || 'l') + 'hand'; if (/arm|elbow|shoulder/.test(s)) return (side || 'l') + 'arm';
    if (/foot|ankle/.test(s)) return (side || 'l') + 'foot'; if (/leg|knee|thigh|shin/.test(s)) return (side || 'l') + 'leg';
    if (/torso|spine|chest|body|ribs/.test(s)) return 'torso'; if (/pelvis|hip|pivot/.test(s)) return 'pelvis';
    return '';
  }
  const boneTag = (b) => (b && (b.tag || inferTag(b.id))) || '';
  // the capsule of a bone in its own space: its own `hit`, else from the bone origin towards its first child (or straight down) with a modest radius
  function localCapsule(skel, b) {
    if (b.hit && b.hit.a && b.hit.b) return { a: b.hit.a, b: b.hit.b, r: Number(b.hit.r) || 0.12 };
    const kid = (skel.bones || []).find(x => x.parent === b.id);
    const to = kid ? [kid.pos[0] || 0, kid.pos[1] || 0, kid.pos[2] || 0] : [0, -0.25, 0];
    return { a: [0, 0, 0], b: to, r: Number(b.hit && b.hit.r) || 0.12 };
  }
  function hasVolumes(rig) { return !!(rig && rig.skeleton && rig.bones && (rig.skeleton.bones || []).some(b => boneTag(b))); }
  // world capsules [{ tag, bone, a, b, r }] of every tagged bone (call after the rig was posed)
  function volumes(rig) {
    const out = []; if (!hasVolumes(rig)) return out;
    if (rig.root && rig.root.updateMatrixWorld) rig.root.updateMatrixWorld(true);
    for (const b of rig.skeleton.bones) {
      const tag = boneTag(b); if (!tag) continue;
      const node = rig.bones[b.id]; if (!node || !node.matrixWorld) continue;
      const m = node.matrixWorld.elements, c = localCapsule(rig.skeleton, b);
      out.push({ tag, bone: b.id, a: xf(m, c.a), b: xf(m, c.b), r: c.r * scaleOf(m) });
    }
    return out;
  }
  // the first tagged part a projectile moving p0 -> p1 (arrays or {x,y,z}) touches: { tag, bone, point, s, group, label } or null
  function hit(rig, p0, p1, extraRadius) {
    const A = Array.isArray(p0) ? p0 : [p0.x, p0.y, p0.z], B = Array.isArray(p1) ? p1 : [p1.x, p1.y, p1.z], pad = extraRadius || 0;
    let best = null;
    for (const v of volumes(rig)) {
      const r = segSeg(A, B, v.a, v.b);
      if (r.d > v.r + pad) continue;
      const L = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), si = L > 1e-9 ? Math.max(0, r.s - Math.sqrt(Math.max(0, (v.r + pad) * (v.r + pad) - r.d * r.d)) / L) : 0;   // where the path ENTERS the capsule
      if (!best || si < best.s - 1e-6 || (Math.abs(si - best.s) <= 1e-6 && r.d < best.d)) best = { tag: v.tag, bone: v.bone, s: si, d: r.d, point: add(A, mul(sub(B, A), si)) };
    }
    if (best) { best.group = groupOf(best.tag); best.label = label(best.tag); }
    return best;
  }

  // ------------------------------------------------------------------ tagged parts -> where a seated character goes (cars)
  // mounts(group): world positions of every object tagged pelvis / foot / hand (a tag may be written seat / pedal / wheel as well)
  function mounts(group) {
    const out = { pelvis: [], foot: [], hand: [] }; if (!group) return out;
    if (group.updateMatrixWorld) group.updateMatrixWorld(true);
    group.traverse((o) => {
      const t = o.userData && o.userData.tag; const k = t && cfg.mountTags[String(t).toLowerCase()]; if (!k || !out[k]) return;
      const m = o.matrixWorld.elements; out[k].push([m[12], m[13], m[14]]);
    });
    return out;
  }
  // two-bone limb in the plane (z forward, y up).  Returns the bone angles (rotation.x of the upper and of the lower bone) so that
  // the tip of a limb hanging along -y reaches `target` (relative to the joint at the top).  bend = +1 knee / elbow forward-up (legs), -1 elbow down (arms)
  function solveLimb(l1, l2, tz, ty, bend) {
    let D = Math.hypot(tz, ty); const lo = Math.abs(l1 - l2) + 1e-4, hi = l1 + l2 - 1e-4; D = clamp(D, lo, hi);
    const phiT = Math.atan2(tz, -ty), A = Math.acos(clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1));
    const phi1 = phiT + bend * A;
    const kz = Math.sin(phi1) * l1, ky = -Math.cos(phi1) * l1;
    const ez = Math.sin(phiT) * D, ey = -Math.cos(phiT) * D;   // an unreachable target is clamped to the limb's reach
    const phi2 = Math.atan2(ez - kz, -(ey - ky));
    return { upper: -phi1, lower: -(phi2 - phi1), reach: D };
  }
  // seat a humanoid rig: pelvis on the 'pelvis' mount, feet on the 'foot' mounts, hands on the 'hand' mounts (mount lists are world positions).
  // yaw = the car's heading (rotation.y of the rig root).  Returns false when there is no pelvis mount (the rig is left alone).
  function poseSeated(rig, m, yaw) {
    if (!rig || !rig.bones || !m || !m.pelvis || !m.pelvis.length) return false;
    const sk = rig.skeleton, pos = (id) => { const b = sk.bones.find(x => x.id === id); return b ? b.pos : [0, 0, 0]; };
    const hipY = pos('legL')[1], pel = m.pelvis[0];
    rig.root.position.set(pel[0], pel[1] - hipY, pel[2]); rig.root.rotation.y = yaw;
    const c = Math.cos(-yaw), s = Math.sin(-yaw);
    const local = (w) => { const dx = w[0] - rig.root.position.x, dz = w[2] - rig.root.position.z; return [dx * c + dz * s, w[1] - rig.root.position.y, -dx * s + dz * c]; };   // world -> rig space (undo yaw)
    const limbs = [['legL', 'kneeL', 'foot', -1, 1, 0.2], ['legR', 'kneeR', 'foot', 1, 1, 0.2], ['armL', 'elbowL', 'hand', -1, -1, 0.3], ['armR', 'elbowR', 'hand', 1, -1, 0.3]];
    const used = { foot: null, hand: null };
    for (const [top, mid, kind, side, bend, tipLen] of limbs) {
      const list = m[kind] || [];
      if (!rig.bones[top] || !rig.bones[mid]) continue;
      const tb = sk.bones.find(x => x.id === top), mb = sk.bones.find(x => x.id === mid), l1 = Math.abs(mb.pos[1]) || 0.25;
      const mine = list.map(local), lc = (mb.hit && mb.hit.b) ? Math.abs(mb.hit.b[1]) : tipLen;
      let target = null;
      if (mine.length) { target = mine.slice().sort((a, b) => Math.abs(a[0] - side * 0.15) - Math.abs(b[0] - side * 0.15))[0]; if (mine.length > 1 && used[kind] === target) target = mine.find(x => x !== used[kind]) || target; }
      if (!target) { // no mount for this limb: leave the thighs forward / arms down so it still reads as sitting
        rig.bones[top].rotation.x = bend > 0 ? -1.45 : 0; rig.bones[mid].rotation.x = bend > 0 ? 1.45 : 0; continue;
      }
      used[kind] = target;
      const r = solveLimb(l1, lc, target[2] - tb.pos[2], target[1] - tb.pos[1], bend);
      rig.bones[top].rotation.x = r.upper; rig.bones[mid].rotation.x = r.lower;
    }
    return true;
  }

  load();
  return { load, config, defaults, tagList, groupOf, label, multiplier, damage, segSeg, localCapsule, inferTag, boneTag, hasVolumes, volumes, hit, mounts, solveLimb, poseSeated, FILE };
})();
