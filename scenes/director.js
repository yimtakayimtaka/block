/* Scene director.
 *   Stage   builds the actors / levels for one scene and can show it at ANY time t (cameras, characters, doors, blocks, lighting, text, effects).
 *           It never changes anything it cannot put back, so the editor can scrub forwards and backwards.
 *   Player  runs a Stage against a clock: fires dialogue, spells, sounds, music and scripts, handles player control, skipping and clean-up.
 * Start a scene from anywhere with  CutScenes.play('id')  or the query command  scene play id.
 */
(function () {
  'use strict';
  const M = window.SceneModel, O = window.SceneOverlay, A = window.SceneAudio;
  const DEG = Math.PI / 180;
  const W = () => window.WorldEngine, Q = () => window.QLang;
  const toast = (m) => window.UIEngine?.showToast?.(m);
  const DOORS = ['door', 'simple_door', 'locked_door', 'gate'];

  const playerName = (p) => (window.SaveGame && SaveGame.playerName && p) ? SaveGame.playerName(p) : (p && p.name) || 'Player';
  function test(expr, p, log) {
    if (!expr || !String(expr).trim()) return true;
    const q = Q(); if (!q) return true;
    const r = q.run(window.Talk ? Talk.translate(expr) : expr, { p, roles: { hro: { p, name: playerName(p) } } }, { expr: true });
    if (!r.ok) { if (log) log('Query "' + expr + '": ' + r.error); return false; }
    return q.util.truthy(r.value);
  }

  // ---------------------------------------------------------------- characters
  function characterChoices() {
    const out = [{ ref: 'player', label: 'The player (copy of their look)' }, { ref: 'player2', label: 'Player 2' }];
    try { for (const c of AnimalEngine.modelChoices()) out.push(c); } catch (e) { /* none */ }
    return out;
  }
  function modelCfg(ref) {
    const players = W().players, m = /^player(\d*)$/.exec(ref || '');
    if (m) { const p = players[(+m[1] || 1) - 1] || players[0]; return { cfg: (p && p.rig && p.rig.cfg) || (GameConfig.CHARACTER_PRESETS || [])[0] || {}, scale: (p && p.rig && p.rig.root.scale.x) || 1 }; }
    const r = window.AnimalEngine ? AnimalEngine.resolve(ref) : { cfg: null };
    if (r.cfg) return { cfg: r.cfg, scale: r.scale || 1 };
    const list = GameConfig.CHARACTER_PRESETS || [];
    return { cfg: list.find(c => c && c.name === ref) || list[1] || list[0] || {}, scale: 1 };
  }

  // ---------------------------------------------------------------- stage
  class Stage {
    constructor(scene, opts) {
      opts = opts || {};
      this.scene = scene; this.opts = opts; this.log = opts.log || ((m) => console.warn('scene:', m));
      this.p = opts.player || W().players[0] || null;
      this.home = this.p ? W().getPlayerContext(this.p) : W().getActiveContext();
      this.startPos = this.p ? [this.p.pos.x, this.p.pos.y, this.p.pos.z] : [0, 1, 0];
      this.startYaw = this.p ? (this.p.yaw || 0) / DEG : 0;
      this.off = scene.anchor === 'player' ? [0, 1, 2].map(i => this.startPos[i] - scene.origin[i]) : [0, 0, 0];
      this.levels = new Map(); this.actors = new Map(); this.applied = []; this.doors = new Map(); this.atmo = ''; this.live = false; this.talker = null;
      this.cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 600); this.debris = new THREE.Group(); this.snaps = new Map(); this.debrisList = [];
      this.compile();
    }
    async prepare() {
      const names = new Set(); if (this.scene.level) names.add(this.scene.level);
      for (const tr of this.scene.tracks) if (tr.type === 'world') for (const k of tr.keys) if (k.action === 'level' && k.level) names.add(k.level);
      for (const n of names) {
        if (this.levels.has(n)) continue;
        const ctx = await LevelEngine.buildSceneLevel(n, (this.scene.levels || {})[n]);
        if (ctx) this.levels.set(n, ctx); else this.log('Level "' + n + '" was not found');
      }
      return this;
    }
    // conditions on tracks and on property keys are decided here (and again after a choice in a talk)
    compile() {
      this.tracks = this.scene.tracks.filter(tr => !tr.muted && test(tr.if, this.p, this.log)).map(tr => {
        const def = M.TYPES[tr.type];
        return def.props ? Object.assign({}, tr, { keys: tr.keys.filter(k => test(k.if, this.p, this.log)) }) : tr;
      });
    }
    of(type) { return this.tracks.filter(t => t.type === type); }
    events(type) { const out = []; for (const tr of this.of(type)) for (const k of tr.keys) out.push({ k, tr }); return out.sort((a, b) => a.k.t - b.k.t); }
    toWorld(v) { return [v[0] + this.off[0], v[1] + this.off[1], v[2] + this.off[2]]; }
    fromWorld(v) { return [M.round(v[0] - this.off[0]), M.round(v[1] - this.off[1]), M.round(v[2] - this.off[2])]; }
    levelAt(t) {
      let name = this.scene.level;
      for (const { k } of this.events('world')) if (k.action === 'level' && k.t <= t + 1e-9) name = k.level;
      return (name && this.levels.get(name)) || this.home;
    }
    inContext(ctx, fn) {
      const prev = W().getActiveContext(); W().activateContext(ctx);
      try { return fn(); } finally { if (prev && W().hasContext(prev.name)) W().activateContext(prev); }
    }

    // ---- blocks
    cellsOf(k) {
      const off = this.off.map(Math.round), a = (k.pos || [0, 0, 0]).map((v, i) => Math.round(v) + off[i]), b = k.to ? k.to.map((v, i) => Math.round(v) + off[i]) : a, out = [];
      for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let z = Math.min(a[2], b[2]); z <= Math.max(a[2], b[2]); z++) {
        if (k.hollow && x !== a[0] && x !== b[0] && z !== a[2] && z !== b[2]) continue;
        out.push([x, y, z]);
        if (out.length >= 2000) return out;
      }
      return out;
    }
    remember(x, y, z) {
      const b = W().getBlock(x, y, z);
      return { x, y, z, b: b ? { type: b.type, meta: b.meta ? M.clone(b.meta) : null, rot: b.rotationDeg || 0, scale: b.tileScale || 1, facing: b.facingDir } : null };
    }
    putBack(s) {
      W().removeBlock(s.x, s.y, s.z, false);
      if (!s.b) return;
      let meta = s.b.meta; if (s.b.rot || s.b.scale !== 1) meta = Object.assign({}, meta, { rotationDeg: s.b.rot, tileScale: s.b.scale });
      const e = W().setBlock(s.x, s.y, s.z, s.b.type, false, s.b.facing, meta);
      if (e && meta && meta.isOpen) W().setDoorOpenVisual(e, true);
    }
    applyBlocks(t) {
      const want = this.events('world').filter(({ k }) => k.t <= t + 1e-9 && ['break', 'explode', 'place'].includes(k.action) && (!k.if || this.ifCache(k)));
      let n = 0; while (n < this.applied.length && n < want.length && this.applied[n].id === want[n].k.id) n++;
      while (this.applied.length > n) this.undoLast();
      for (let i = n; i < want.length; i++) {
        const k = want[i].k, ctx = this.levelAt(k.t), rec = { id: k.id, ctx, undo: [], gone: [], t: k.t, action: k.action };
        this.inContext(ctx, () => {
          for (const [x, y, z] of this.cellsOf(k)) {
            const before = this.remember(x, y, z);
            if (k.action === 'place') { if (!k.tile) continue; rec.undo.push(before); W().setBlock(x, y, z, k.tile, false, null, null); }
            else { if (!before.b) continue; rec.undo.push(before); if (k.action === 'explode') rec.gone.push([x, y, z, before.b.type]); W().removeBlock(x, y, z, false); }
          }
        });
        this.applied.push(rec);
      }
    }
    undoLast() { const rec = this.applied.pop(); if (!rec || !W().hasContext(rec.ctx.name)) return; this.inContext(rec.ctx, () => { for (let i = rec.undo.length - 1; i >= 0; i--) this.putBack(rec.undo[i]); }); }
    ifCache(k) { this.conds = this.conds || new Map(); if (!this.conds.has(k.id)) this.conds.set(k.id, test(k.if, this.p, this.log)); return this.conds.get(k.id); }

    // ---- doors swing smoothly and are put back afterwards
    applyDoors(t) {
      const cells = new Map();
      for (const { k } of this.events('world')) {
        if ((k.action !== 'open' && k.action !== 'close') || (k.if && !this.ifCache(k))) continue;
        const ctx = this.levelAt(k.t), c = this.cellsOf(k);
        for (const [x, y, z] of c) { const key = ctx.name + '|' + x + ',' + y + ',' + z; if (!cells.has(key)) cells.set(key, { ctx, x, y, z, list: [] }); cells.get(key).list.push(k); }
      }
      for (const [key, d] of this.doors) if (!cells.has(key)) cells.set(key, { ctx: d.ctx, x: d.x, y: d.y, z: d.z, list: [] });
      for (const [key, c] of cells) {
        if (!W().hasContext(c.ctx.name)) continue;
        this.inContext(c.ctx, () => {
          let b = null; for (const dy of [0, 1, -1]) { const q = W().getBlock(c.x, c.y + dy, c.z); if (q && DOORS.includes(q.type)) { b = q; break; } }
          if (!b) return;
          let d = this.doors.get(key); if (!d) { d = { ctx: c.ctx, x: c.x, y: c.y, z: c.z, open: !!(b.meta && b.meta.isOpen) }; this.doors.set(key, d); }
          let from = d.open ? 1 : 0, to = from, at = -10;
          for (const k of c.list) { if (k.t > t + 1e-9) break; from = from + (to - from) * Math.min(1, (k.t - at) / 0.6); to = k.action === 'open' ? 1 : 0; at = k.t; }
          const v = from + (to - from) * M.ease('ease', Math.min(1, Math.max(0, (t - at) / 0.6)));
          if (!!(b.meta && b.meta.isOpen) !== (to === 1)) W().setDoorOpenVisual(b, to === 1);
          const hinge = b.mesh && b.mesh.userData && b.mesh.userData.doorHinge; if (hinge) hinge.rotation.y = -Math.PI * 0.55 * v;
        });
      }
    }
    applyDebris(t, ctx) {
      for (const m of this.debris.children.slice()) this.debris.remove(m);
      if (this.debris.parent !== ctx.group) ctx.group.add(this.debris);
      let used = 0;
      for (const rec of this.applied) {
        const age = t - rec.t; if (rec.action !== 'explode' || rec.ctx !== ctx || age > 1.2) continue;
        for (const [x, y, z, type] of rec.gone) {
          const def = W().getEffectiveTileDef ? W().getEffectiveTileDef(type) : null;
          for (let i = 0; i < 4 && used < 160; i++, used++) {
            let m = this.debrisList[used];
            if (!m) { m = this.debrisList[used] = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), new THREE.MeshLambertMaterial({ color: 0x8b7355 })); }
            m.material.color.set((def && (def.color !== undefined ? def.color : def.hex)) || 0x8b7355);
            const h = Math.abs(Math.sin((x * 12.9 + y * 78.2 + z * 37.7 + i * 11.3))) % 1, a = h * 6.283 + i * 1.57, sp = 1.5 + h * 3;
            m.position.set(x + Math.cos(a) * sp * age, y + (3 + h * 4) * age - 7 * age * age, z + Math.sin(a) * sp * age);
            m.rotation.set(age * 7 * h, age * 5, 0); m.scale.setScalar(Math.max(0.02, 1 - age / 1.2)); this.debris.add(m);
          }
        }
      }
    }

    // ---- characters
    actorTrack(id) { return this.tracks.find(t => t.type === 'actor' && t.id === id) || null; }
    isPlayerActor(tr) { return /^player\d*$/.test(this.modelOf(tr)); }
    playerOf(tr) { const m = /^player(\d*)$/.exec(this.modelOf(tr)); return m ? (W().players[(+m[1] || 1) - 1] || this.p) : null; }
    modelOf(tr) {
      for (const v of tr.settings.variants || []) if (v && v.model && test(v.if, this.p, this.log)) return v.model;
      return tr.settings.model || 'player';
    }
    rawPos(tr, t) {
      const v = M.sampleProp(tr.keys, 'pos', t);
      if (v) return this.toWorld(v);
      const p = this.playerOf(tr); if (p) return p === this.p ? this.startPos.slice() : [p.pos.x, p.pos.y, p.pos.z];
      return this.toWorld(this.scene.origin);
    }
    heading(tr, t) {
      const look = M.sampleProp(tr.keys, 'lookAt', t);
      if (look) {
        const a = this.rawPos(tr, t), b = look === 'camera' ? [this.cam.position.x, 0, this.cam.position.z] : this.actorTrack(look) ? this.rawPos(this.actorTrack(look), t) : null;
        if (b && Math.hypot(b[0] - a[0], b[2] - a[2]) > 0.05) return Math.atan2(b[0] - a[0], b[2] - a[2]) / DEG;
      }
      const a = this.rawPos(tr, t), b = this.rawPos(tr, t + 0.05);
      if (Math.hypot(b[0] - a[0], b[2] - a[2]) > 0.012) return Math.atan2(b[0] - a[0], b[2] - a[2]) / DEG;
      // standing: whichever is newer, the direction last walked or a "facing" key
      let yawKey = null; for (const k of tr.keys) if (k.yaw !== undefined && k.t <= t + 1e-9) yawKey = k;
      const moves = tr.keys.filter(k => k.pos);
      for (let i = moves.length - 1; i > 0; i--) {
        const e = moves[i], s = moves[i - 1]; if (e.t > t + 0.06) continue;
        if (Math.hypot(e.pos[0] - s.pos[0], e.pos[2] - s.pos[2]) < 0.05) continue;
        if (yawKey && yawKey.t >= e.t - 0.06) break;
        const p = this.rawPos(tr, Math.max(s.t, e.t - 0.08)), q = this.rawPos(tr, e.t);
        return Math.atan2(q[0] - p[0], q[2] - p[2]) / DEG;
      }
      const v = M.sampleProp(tr.keys, 'yaw', t);
      if (v !== undefined) return v;
      return this.playerOf(tr) ? this.startYaw : 0;
    }
    actorState(tr, t) {
      const p = this.playerOf(tr);
      if (p && this.live) return { pos: [p.pos.x, p.pos.y, p.pos.z], yaw: (p.yaw || 0) / DEG, speed: 0, visible: false, scale: 1 };
      const pos = this.rawPos(tr, t), a = this.rawPos(tr, t - 0.05), b = this.rawPos(tr, t + 0.05);
      let x = 0, z = 0; for (const d of [0, 0.08, 0.16]) { const h = this.heading(tr, Math.max(0, t - d)) * DEG; x += Math.sin(h); z += Math.cos(h); }
      const vis = M.sampleProp(tr.keys, 'visible', t), sc = M.sampleProp(tr.keys, 'scale', t);
      return { pos, yaw: Math.atan2(x, z) / DEG, speed: Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.1, visible: vis === undefined ? true : !!vis, scale: sc === undefined ? 1 : sc };
    }
    buildActor(tr, outfit) {
      const ref = this.modelOf(tr), key = ref + '|' + JSON.stringify(outfit || tr.settings.outfit || {});
      let a = this.actors.get(tr.id);
      if (a && a.key === key) return a;
      if (a) { a.holder.parent && a.holder.parent.remove(a.holder); CharRig.disposeRig(a.rig); }
      const m = modelCfg(ref), cfg = M.clone(m.cfg), o = Object.assign({}, tr.settings.outfit || {}, outfit || {});
      if (o.parts) cfg.parts = Object.assign({}, CharRig.normalizeChar(cfg).parts, o.parts);
      for (const c of ['skinColor', 'shirtColor', 'pantsColor', 'accentColor', 'shoeColor', 'hairColor']) if (o[c]) cfg[c] = o[c];
      const rig = CharRig.ground(CharRig.buildRig(cfg, { bare: true })), holder = new THREE.Group();
      holder.add(rig.root); holder.userData.actorId = tr.id;
      a = { key, rig, holder, base: m.scale };
      this.actors.set(tr.id, a);
      return a;
    }
    pose(a, tr, st, t, clock) {
      const rig = a.rig; CharRig.resetBones(rig);
      const animId = M.sampleProp(tr.keys, 'anim', t), moving = st.speed > 0.25;
      let anim = animId && animId !== 'auto' ? CharRig.getAnimation(animId) : null, time = 0;
      if (anim) time = Math.max(0, clock - M.since(tr.keys, 'anim', t));
      else {
        const role = moving ? 'walk' : 'idle';
        anim = CharRig.getAnimation(rig.cfg.anims && rig.cfg.anims[role]) || CharRig.listAnimations(rig.skeleton.id).find(x => x.category === role) || null;
        time = moving ? t * Math.max(0.6, Math.min(2, st.speed / 3)) : clock;
      }
      if (anim) CharRig.applyPose(rig, CharRig.sampleAnim(anim, (anim.loop ? time : Math.min(time, CharRig.animDuration(anim))) * (anim.fps || 24)));
      else if (moving) {
        const s = Math.sin(t * 9) * 0.65, b = rig.bones;
        if (b.legL) b.legL.rotation.x += s; if (b.legR) b.legR.rotation.x -= s; if (b.armL) b.armL.rotation.x -= s * 0.8; if (b.armR) b.armR.rotation.x += s * 0.8;
      }
      CharRig.jointBend(rig);
      if (this.talker === tr.id && rig.bones.head) rig.bones.head.rotation.x += Math.sin(clock * 11) * 0.06;
      CharRig.updateMotion(rig, clock, 0);
    }
    applyActors(t, clock, ctx) {
      const seen = new Set();
      for (const tr of this.of('actor')) {
        const st = this.actorState(tr, t), a = this.buildActor(tr, M.sampleProp(tr.keys, 'outfit', t));
        seen.add(tr.id); a.state = st;
        if (a.holder.parent !== ctx.group) ctx.group.add(a.holder);
        a.holder.visible = st.visible;
        a.holder.position.set(st.pos[0], st.pos[1], st.pos[2]); a.holder.rotation.y = st.yaw * DEG; a.holder.scale.setScalar(a.base * st.scale);
        this.pose(a, tr, st, t, clock);
        a.holder.updateMatrixWorld(true);
      }
      for (const [id, a] of this.actors) if (!seen.has(id)) a.holder.visible = false;
    }
    // the real player's own model is hidden while a stand-in plays their part
    playerStandIns() { const s = new Set(); for (const tr of this.of('actor')) { const p = this.playerOf(tr); if (p) s.add(p); } return s; }

    // ---- cameras
    lookPoint(eff, t) {
      if (eff.aim === 'point' && eff.point) return this.toWorld(eff.point);
      const tr = this.actorTrack(eff.target); if (!tr) return null;
      const st = this.actorState(tr, t); return [st.pos[0], st.pos[1] + (eff.lookHeight == null ? 0.7 : eff.lookHeight), st.pos[2]];
    }
    cameraPose(tr, t) {
      const eff = M.sample(tr.keys, t, Object.assign({ mode: 'free', fov: 55, yaw: 0, pitch: 0, roll: 0 }, tr.settings));
      if (!eff.target) { const first = this.of('actor')[0]; if (first) eff.target = first.id; }
      const aim = eff.aim || (eff.mode === 'orbit' || eff.mode === 'follow' ? 'target' : eff.mode === 'path' && tr.settings.target ? 'target' : 'own');
      const out = { pos: [0, 4, 8], yaw: eff.yaw, pitch: eff.pitch, roll: eff.roll, fov: eff.fov };
      const tg = this.actorTrack(eff.target), st = tg ? this.actorState(tg, t) : null;
      if (eff.mode === 'orbit' && st) {
        const a = ((eff.angle || 0)) * DEG, r = eff.radius == null ? 5 : eff.radius;
        out.pos = [st.pos[0] + Math.sin(a) * r, st.pos[1] + (eff.height == null ? 2 : eff.height), st.pos[2] + Math.cos(a) * r];
      } else if (eff.mode === 'follow' && st) {
        const o = eff.offset || [0, 2.5, -4.5];
        if (eff.relative === false) out.pos = [st.pos[0] + o[0], st.pos[1] + o[1], st.pos[2] + o[2]];
        else { const y = st.yaw * DEG; out.pos = [st.pos[0] + Math.cos(y) * o[0] + Math.sin(y) * o[2], st.pos[1] + o[1], st.pos[2] - Math.sin(y) * o[0] + Math.cos(y) * o[2]]; }
      } else if (eff.mode === 'head' && st) {
        const a = this.actors.get(tg.id), head = a && a.rig.bones.head;
        let yaw = st.yaw, pitch = 0, pos = [st.pos[0], st.pos[1] + (1.55 * st.scale - 0.5), st.pos[2]];
        if (head) {
          head.updateWorldMatrix(true, false);
          const wp = head.getWorldPosition(new THREE.Vector3()), f = new THREE.Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
          pos = [wp.x, wp.y + 0.22 * st.scale, wp.z]; yaw = Math.atan2(f.x, f.z) / DEG; pitch = Math.asin(Math.max(-1, Math.min(1, f.y))) / DEG;
        }
        const y = yaw * DEG; out.pos = [pos[0] + Math.sin(y) * 0.38, pos[1], pos[2] + Math.cos(y) * 0.38]; out.yaw = yaw + eff.yaw; out.pitch = pitch + eff.pitch;
      } else if (eff.mode === 'path' && tr.settings.path && tr.settings.path.length) {
        out.pos = this.toWorld(M.pathPoint(tr.settings.path, eff.u || 0, tr.settings.smoothPath !== false));
      } else if (eff.pos) out.pos = this.toWorld(eff.pos);
      if (aim !== 'own' && !(eff.mode === 'head' && aim === 'target' && !eff.aim)) {
        const l = this.lookPoint(Object.assign({}, eff, { aim }), t);
        if (l) { const d = [l[0] - out.pos[0], l[1] - out.pos[1], l[2] - out.pos[2]]; out.yaw = Math.atan2(d[0], d[2]) / DEG; out.pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG; }
      }
      if (eff.shake > 0) { const s = eff.shake; out.pos = [out.pos[0] + Math.sin(t * 47) * s * 0.12, out.pos[1] + Math.sin(t * 61 + 2) * s * 0.12, out.pos[2] + Math.sin(t * 53 + 4) * s * 0.12]; out.roll += Math.sin(t * 37) * s * 1.5; }
      return out;
    }
    // which camera is showing at time t
    activeCamera(t) {
      const cams = this.of('camera'); if (!cams.length) return { tr: null, key: null, prev: null };
      let key = null, prev = null;
      for (const { k } of this.events('shots')) { if (k.t > t + 1e-9) break; if (cams.some(c => c.id === k.camera)) { prev = key; key = k; } }
      const tr = (key && cams.find(c => c.id === key.camera)) || cams[0];
      return { tr, key, prev: (prev && cams.find(c => c.id === prev.camera)) || (key ? cams[0] : null) };
    }
    gamePose() {
      const c = W().camera, f = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
      return { pos: [c.position.x, c.position.y, c.position.z], yaw: Math.atan2(f.x, f.z) / DEG, pitch: Math.asin(Math.max(-1, Math.min(1, f.y))) / DEG, roll: 0, fov: c.fov };
    }
    poseAt(t) {
      const a = this.activeCamera(t);
      if (!a.tr) return this.fallbackPose || (this.fallbackPose = this.gamePose());
      let pose = this.cameraPose(a.tr, t);
      const k = a.key, dur = k && k.blend === 'smooth' ? (k.dur || 1) : 0;
      if (dur && a.prev && a.prev.id !== a.tr.id && t < k.t + dur) {
        const u = M.ease('ease', (t - k.t) / dur), q = this.cameraPose(a.prev, t);
        pose = { pos: [0, 1, 2].map(i => M.lerp(q.pos[i], pose.pos[i], u)), yaw: M.lerpAngle(q.yaw, pose.yaw, u), pitch: M.lerp(q.pitch, pose.pitch, u), roll: M.lerp(q.roll, pose.roll, u), fov: M.lerp(q.fov, pose.fov, u) };
      }
      return pose;
    }
    setCamera(cam, pose, aspect) {
      const y = pose.yaw * DEG, p = Math.max(-89.5, Math.min(89.5, pose.pitch)) * DEG;
      cam.position.set(pose.pos[0], pose.pos[1], pose.pos[2]); cam.up.set(0, 1, 0);
      cam.lookAt(pose.pos[0] + Math.sin(y) * Math.cos(p), pose.pos[1] + Math.sin(p), pose.pos[2] + Math.cos(y) * Math.cos(p));
      if (pose.roll) cam.rotateZ(pose.roll * DEG);
      cam.fov = Math.max(10, Math.min(130, pose.fov)); cam.aspect = aspect; cam.updateProjectionMatrix();
    }

    // ---- light, text, screen effects
    applyEnv(t) {
      let v = null;
      for (const tr of this.of('env')) if (tr.keys.length && t >= tr.keys[0].t - 1e-9) v = M.sample(tr.keys, t);
      const base = Object.assign({}, window.LevelProps ? LevelProps.get() : {}, (this.ctx && this.ctx.levelProps) || {});
      const env = v ? Object.assign({}, base, v) : base, sig = [env.light, env.skyColor, env.fogDensity].join('|');
      if (sig !== this.atmo) { this.atmo = sig; W().applyAtmosphere(env); }
    }
    textsAt(t) {
      const out = [];
      for (const tr of this.of('text')) {
        if (!tr.keys.length || t < tr.keys[0].t - 1e-9) continue;
        const v = M.sample(tr.keys, t, Object.assign({ x: 50, y: 40, size: 10, color: '#ffffff', alpha: 1, rot: 0, font: 'Inter' }, tr.settings));
        if (v.alpha > 0.003) out.push(Object.assign({ track: tr.id }, v));
      }
      return out;
    }
    transitionAt(t) {
      let cur = null; for (const e of this.events('transition')) { if (e.k.t > t + 1e-9) break; cur = e.k; }
      if (!cur) return null;
      const dur = Math.max(0.01, cur.dur || 1), u = (t - cur.t) / dur;
      if (cur.mode === 'out') return { key: cur, kind: cur.type || 'fade', k: 1 - Math.min(1, u) };
      if (u >= 1) return null;
      return { key: cur, kind: cur.type || 'fade', k: u };
    }

    // ---- everything at time t
    evaluate(t, clock) {
      if (clock === undefined) clock = t;
      const ctx = this.levelAt(t); this.ctx = ctx;
      this.applyBlocks(t); this.applyDoors(t); this.applyDebris(t, ctx); this.applyActors(t, clock, ctx); this.applyEnv(t);
    }
    // draw the 3D view into rect (CSS pixels, from the top left)
    renderView(cam, rect) {
      const r = W().renderer, y = window.innerHeight - rect.y - rect.h;
      W().rebuildDirtyBatches(); W().showOnlyContext(this.ctx || this.home);
      window.ParticleEngine?.beforeRender?.(cam);
      r.setScissorTest(true); r.setViewport(rect.x, y, rect.w, rect.h); r.setScissor(rect.x, y, rect.w, rect.h);
      // block-gun cursor and selection outlines are editing aids, never part of a shot
      const E = W(), aids = E.scene.children.filter(o => o.visible && (o === E.hoverBox || o === E.hoverFaceHighlight || o === E.editFloorGridLines || /^mass/i.test(o.name)));
      for (const o of aids) o.visible = false;
      r.render(E.scene, cam);
      for (const o of aids) o.visible = true;
      r.setScissorTest(false);
    }
    // picture of the shot just before a cross transition
    snapshot(key, rect, clock) {
      const at = Math.max(0, key.t - 0.02), sig = key.id + '|' + rect.w + 'x' + rect.h;
      let c = this.snaps.get(sig); if (c) return c;
      this.evaluate(at, at); this.setCamera(this.cam, this.poseAt(at), rect.w / rect.h); this.renderView(this.cam, rect);
      const src = W().renderer.domElement, k = src.width / window.innerWidth;
      c = document.createElement('canvas'); c.width = Math.round(rect.w); c.height = Math.round(rect.h);
      c.getContext('2d').drawImage(src, rect.x * k, rect.y * k, rect.w * k, rect.h * k, 0, 0, c.width, c.height);
      this.snaps.set(sig, c); return c;
    }
    // full frame through the scene camera: 3D + screen effect + text + bars.  Returns the camera pose used.
    draw(t, clock, rect, overlay, o) {
      o = o || {};
      const tra = this.transitionAt(t);
      const snap = tra && tra.key.mode === 'cross' ? this.snapshot(tra.key, rect, clock) : null;
      this.evaluate(t, clock);
      const pose = o.pose || this.poseAt(t);
      this.setCamera(this.cam, pose, rect.w / rect.h);
      // in head view the character's own head would block the lens
      const a = this.activeCamera(t), hide = !o.pose && a.tr && M.sample(a.tr.keys, t, a.tr.settings).mode === 'head' ? (this.actors.get(a.tr.settings.target || (this.of('actor')[0] || {}).id) || {}).rig : null;
      const hd = hide && hide.bones.head; if (hd) hd.visible = false;
      this.renderView(this.cam, rect);
      if (hd) hd.visible = true;
      const { g, W: w, H: h } = overlay.begin(rect);
      if (this.scene.letterbox && !o.noBars) O.letterbox(g, w, h, 1);
      if (tra) O.transition(g, w, h, tra.kind, tra.k, snap || tra.key.color || '#000000');
      for (const tx of this.textsAt(t)) O.text(g, w, h, tx);
      return pose;
    }

    // the editor changed the scene: put the world back and start again, keeping built actors and levels
    reset(scene) {
      while (this.applied.length) this.undoLast(); this.applyDoorsReset();
      this.scene = scene; this.conds = null; this.snaps.clear(); this.fallbackPose = null;
      this.off = scene.anchor === 'player' ? [0, 1, 2].map(i => this.startPos[i] - scene.origin[i]) : [0, 0, 0];
      this.compile();
    }

    dispose(keepWorld) {
      if (!keepWorld) { while (this.applied.length) this.undoLast(); this.applyDoorsReset(); }
      else for (const rec of this.applied) rec.undo.length = 0;
      for (const a of this.actors.values()) { a.holder.parent && a.holder.parent.remove(a.holder); CharRig.disposeRig(a.rig); }
      this.actors.clear();
      this.debris.parent && this.debris.parent.remove(this.debris);
      for (const m of this.debrisList) { m.geometry.dispose(); m.material.dispose(); }
      window.LevelProps && W().applyAtmosphere(LevelProps.get());
      for (const ctx of this.levels.values()) if (ctx !== this.home) LevelEngine.disposeSceneLevel(ctx);
      this.levels.clear();
      W().rebuildDirtyBatches(); W().showOnlyContext(this.home);
    }
    applyDoorsReset() {
      for (const d of this.doors.values()) {
        if (!W().hasContext(d.ctx.name)) continue;
        this.inContext(d.ctx, () => { for (const dy of [0, 1, -1]) { const b = W().getBlock(d.x, d.y + dy, d.z); if (b && DOORS.includes(b.type)) { W().setDoorOpenVisual(b, d.open); break; } } });
      }
      this.doors.clear();
    }
  }

  // ---------------------------------------------------------------- dialogue box
  const COL = { nme: '#fde047', hro: '#7dd3fc', usr2: '#f9a8d4' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  class TalkBox {
    constructor(stage, key, rect) {
      this.stage = stage; this.key = key; this.done = false; this.shown = 0; this.full = ''; this.wait = 0; this.sel = 0; this.ev = null;
      this.auto = key.advance === 'auto';
      const p = stage.p, spk = stage.actorTrack(key.speaker), other = stage.actorTrack(key.other);
      const nme = spk ? spk.name : key.speakerName || 'Stranger';
      this.speakerTrack = spk && !stage.isPlayerActor(spk) ? 'nme' : spk ? 'hro' : 'nme';
      const skey = 'scene|' + stage.scene.id + '|' + key.id; if (Q()) delete Q().store.talk[skey];
      const ctx = { key: skey, p, give: (q, id, n) => window.QGame && QGame.give(q, id, n), log: (m) => stage.log(m), toast,
        roles: { nme: { name: nme }, hro: { name: playerName(p), p }, usr2: { name: other ? other.name : 'Someone' } },
        resolveRole: (t) => { const a = stage.of('actor').find(x => x.name.toLowerCase() === String(t).toLowerCase()); return { name: a ? a.name : String(t), p: a ? stage.playerOf(a) : null }; } };
      let script = key.script || '';
      if (key.file && window.TalkStore) { const f = TalkStore.get(key.file); if (f) script = f.script; }
      this.run = window.Talk ? new Talk.Run(script || '', ctx) : null;
      this.scripted = !!(key.script || key.file) && !!this.run;
      this.el = document.createElement('div'); this.el.className = 'scene-talk';
      this.el.style.cssText = 'position:fixed;z-index:99990;display:flex;justify-content:center;pointer-events:none;font-family:Inter,system-ui,sans-serif';
      this.el.innerHTML = '<div style="pointer-events:auto;cursor:pointer;width:min(820px,94%);background:rgba(15,23,42,.93);border:2px solid #64748b;border-radius:14px;padding:12px 18px;color:#f1f5f9"><div data-n style="font-weight:800;margin-bottom:4px"></div><div data-t style="font-size:18px;min-height:30px;white-space:pre-wrap"></div><div data-o></div><div data-h style="text-align:right;font-size:11px;opacity:.6;margin-top:4px"></div></div>';
      document.body.appendChild(this.el); this.place(rect);
      this.el.firstChild.addEventListener('click', (e) => { const o = e.target.closest('[data-opt]'); if (o) this.choose(+o.dataset.opt); else this.press(); });
      this.show(this.scripted ? this.run.next() : { type: 'say', role: this.speakerTrack, name: nme, text: this.run ? this.run.text(key.text || '') : key.text || '' });
    }
    place(rect) { if (!rect) return; this.el.style.left = rect.x + 'px'; this.el.style.width = rect.w + 'px'; this.el.style.bottom = (window.innerHeight - rect.y - rect.h + Math.max(10, rect.h * 0.1)) + 'px'; }
    show(e) {
      if (!e || e.type === 'end') return this.close();
      this.ev = e; this.sel = 0; this.wait = 0;
      const $ = (s) => this.el.querySelector(s);
      if (e.type === 'options') { this.drawOptions(); return; }
      this.full = e.text || ''; this.shown = e.type === 'wait' ? this.full.length : 0; $('[data-o]').innerHTML = '';
      $('[data-n]').innerHTML = '<span style="color:' + (COL[e.role] || '#fff') + '">' + esc(e.name) + '</span>';
      this.speakerNow = e.role === 'hro' ? (this.stage.of('actor').find(a => this.stage.isPlayerActor(a)) || {}).id : e.role === 'usr2' ? this.key.other : this.key.speaker;
      $('[data-t]').textContent = this.full.slice(0, this.shown);
    }
    drawOptions() { this.el.querySelector('[data-o]').innerHTML = this.ev.options.map((o, i) => '<div data-opt="' + i + '" style="margin:3px 0;padding:6px 10px;border-radius:8px;background:' + (i === this.sel ? '#0ea5e9' : '#1e293b') + '">' + esc(o.text) + '</div>').join(''); this.el.querySelector('[data-h]').textContent = 'Up / Down, then Enter'; }
    choose(i) { if (!this.ev || this.ev.type !== 'options') return; const o = this.ev.options[i]; if (!o) return; const e = this.run.choose(o.key); this.stage.conds = null; this.stage.compile(); this.show(e); }
    move(d) { if (this.ev && this.ev.type === 'options') { this.sel = (this.sel + d + this.ev.options.length) % this.ev.options.length; this.drawOptions(); } }
    press() {
      if (this.done || !this.ev) return;
      if (this.ev.type === 'options') return this.choose(this.sel);
      if (this.shown < this.full.length) { this.shown = this.full.length; this.el.querySelector('[data-t]').textContent = this.full; return; }
      this.next();
    }
    next() { this.show(this.scripted ? this.run.next() : null); }
    update(dt) {
      if (this.done || !this.ev || this.ev.type === 'options') return;
      const $ = (s) => this.el.querySelector(s);
      this.talking = this.shown < this.full.length;
      if (this.talking) {
        const before = Math.floor(this.shown); this.shown = Math.min(this.full.length, this.shown + (this.key.speed || this.ev.speed || 40) * dt);
        if (Math.floor(this.shown) !== before && Math.floor(this.shown) % 3 === 0) window.SoundEngine?.playTone?.({ freq: this.ev.role === 'hro' ? 440 : 340, duration: 0.025, type: 'square', gain: 0.015 });
        $('[data-t]').textContent = this.full.slice(0, Math.floor(this.shown));
      } else {
        this.wait += dt;
        if (this.auto && this.wait >= (this.key.delay == null ? 1.2 : this.key.delay)) return this.next();
      }
      $('[data-h]').textContent = this.talking || this.auto ? '' : 'Enter / click  ▶';
    }
    close() { if (this.done) return; this.done = true; this.el.remove(); this.run && this.run.leave(); }
  }

  // ---------------------------------------------------------------- playing
  let cur = null; const queue = [];
  const EVENTS = ['talk', 'spell', 'sound', 'music', 'code', 'world', 'control'];
  const fitRect = () => ({ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });

  class Player {
    constructor(stage, opts) {
      this.stage = stage; this.scene = stage.scene; this.opts = opts; this.t = Math.max(0, Math.min(opts.from || 0, stage.scene.duration)); this.clock = this.t;
      this.talks = []; this.talk = null; this.skipHold = 0; this.done = false; this.keys = new Set(); this.prevPad = {}; this.age = 0; this.live = false; this.spells = false;
      this.overlay = O.create();
      this.hint = document.createElement('div'); this.hint.style.cssText = 'position:fixed;right:14px;top:10px;z-index:99992;font:12px Inter,system-ui;color:#e2e8f0;opacity:.55;pointer-events:none;text-shadow:0 1px 3px #000';
      document.body.appendChild(this.hint);
      this.saved = { camMode: StateStore.state.cameraMode, orbit: W().players.map(p => p.orbitYaw), ui: W().players.map(p => p.uiOpen) };
      this.fired = new Set();
      // events before the start point are not replayed, except the music that should be running
      for (const { k } of this.list()) if (k.t < this.t - 1e-9) this.fired.add(k.id);
      if (this.t > 0) { let m = null; for (const { k } of stage.events('music')) if (k.t < this.t) m = k; if (m && (m.music || m.query)) this.music(m, this.t - m.t); }
      document.body.classList.add('scene-running');
      if (document.pointerLockElement) document.exitPointerLock?.();
      this.onDown = (e) => this.key(e, true); this.onUp = (e) => this.key(e, false);
      window.addEventListener('keydown', this.onDown, true); window.addEventListener('keyup', this.onUp, true);
      this.applyControl();
      this.fire();
    }
    list() { const out = []; for (const type of EVENTS) out.push(...this.stage.events(type)); return out.sort((a, b) => a.k.t - b.k.t); }
    controlAt(t) { let c = this.scene.control; for (const { k } of this.stage.events('control')) if (k.t <= t + 1e-9) c = k.control; return c; }
    key(e, down) {
      const talking = !!this.talk, free = this.live;
      const mine = e.code === 'Escape' || (talking && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || (!free && e.code === 'Space')));
      if (down) this.keys.add(e.code); else this.keys.delete(e.code);
      if (mine && down && !e.repeat && talking) {
        if (e.code === 'ArrowUp') this.talk.move(-1); else if (e.code === 'ArrowDown') this.talk.move(1); else if (e.code !== 'Escape') this.talk.press();
      }
      if (mine || !free) { e.preventDefault(); e.stopImmediatePropagation(); }
    }
    pads() {
      const o = { a: false, skip: false, up: false, down: false };
      for (const g of (navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [])) { const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed); o.a = o.a || b(0) || (!this.live && b(2)); o.skip = o.skip || b(9) || b(8); o.up = o.up || b(12); o.down = o.down || b(13); }
      return o;
    }
    music(k, offset) {
      let name = k.music;
      if (k.query && window.QLang) { const r = QLang.run(k.query, { p: this.stage.p, roles: { hro: { p: this.stage.p } } }, { expr: true }); if (r.ok && r.value && r.value !== '0') name = 'song:' + r.value; else if (!r.ok) toast('Music query: ' + r.error); }
      A.music(name, { vol: k.vol, fade: k.fade, loop: k.loop, offset, asset: name && name.startsWith('asset:') ? this.scene.assets[name.slice(6)] : null });
    }
    fire() {
      for (const { k, tr } of this.list()) {
        if (k.t > this.t + 1e-9 || this.fired.has(k.id)) continue;
        this.fired.add(k.id);
        if (k.if && tr.type !== 'world' && !test(k.if, this.stage.p, this.stage.log)) continue;
        this.event(tr.type, k);
        if (tr.type === 'talk' && k.hold !== false) { this.t = k.t; break; }   // wait for this line before anything later happens
      }
    }
    event(type, k) {
      const S = this.stage;
      if (type === 'talk') { this.talks.push(k); this.nextTalk(); }
      else if (type === 'sound') A.sfx(k.sound, { vol: k.vol, asset: k.sound && k.sound.startsWith('asset:') ? this.scene.assets[k.sound.slice(6)] : null });
      else if (type === 'music') this.music(k, 0);
      else if (type === 'code') { const q = Q(); if (q) { const r = q.run(k.code || '', { p: S.p, roles: { hro: { p: S.p } }, toast, log: S.log }); if (!r.ok) toast('Scene script: ' + r.error); S.conds = null; S.compile(); } }
      else if (type === 'world') { if (k.if && !S.ifCache(k)) return; if (k.action === 'open' || k.action === 'close') A.sfx('door'); if (k.action === 'explode') A.sfx('explosion'); }
      else if (type === 'spell') this.spell(k);
      else if (type === 'control') this.applyControl();
    }
    spell(k) {
      const SE = window.SpellEngine, spell = SE && SE.get(k.spell); if (!spell) return;
      const S = this.stage, ctx = S.levelAt(k.t), at = k.target && S.actorTrack(k.target) ? S.actorState(S.actorTrack(k.target), this.t).pos : S.toWorld(k.pos || S.scene.origin);
      const centre = new THREE.Vector3(at[0], at[1], at[2]);
      SE.cast(spell, { scene: ctx.group, centre, targets: [], onHit: () => {} });
      this.spells = true;
      A.sfx('magic');
      if (k.breakTiles) S.inContext(ctx, () => {
        const rec = { id: 'spell' + k.id, ctx, undo: [], gone: [], t: this.t, action: 'break' };
        for (const c of SE.areaTiles(spell, centre)) { const before = S.remember(c.x, c.y, c.z); if (before.b) { rec.undo.push(before); W().removeBlock(c.x, c.y, c.z, false); } }
        this.spellDamage = this.spellDamage || []; this.spellDamage.push(rec);
      });
    }
    nextTalk() {
      if (this.talk && !this.talk.done) return;
      const k = this.talks.shift(); this.talk = k ? new TalkBox(this.stage, k, this.rect || fitRect()) : null;
      if (this.talk && this.talk.done) { this.talk = null; this.nextTalk(); }
    }
    applyControl() {
      const c = this.controlAt(this.t), live = c !== 'none', players = W().players;
      if (live !== this.live) {
        if (live) {   // hand over: the player carries on from where their stand-in stood
          for (const tr of this.stage.of('actor')) {
            const p = this.stage.playerOf(tr); if (!p || W().getPlayerContext(p) !== this.stage.levelAt(this.t)) continue;
            const st = this.stage.actorState(tr, this.t); p.pos.set(st.pos[0], st.pos[1], st.pos[2]); p.yaw = st.yaw * DEG; p.vel.set(0, 0, 0);
          }
        }
        this.live = live; this.stage.live = live;
      }
      if (live) this.visit();
      this.control = c;
      for (const p of players) { if (!p) continue; p.uiOpen = !live; p.sceneMoveOnly = c === 'move'; }
    }
    // Control during a scene that is set somewhere else: bring the players into that level (they go home at the end).
    visit() {
      const ctx = this.stage.levelAt(this.t);
      W().players.forEach((p, i) => {
        if (!p || W().getPlayerContext(p) === ctx) return;
        this.away = this.away || new Map();
        if (!this.away.has(p)) this.away.set(p, { ctx: W().getPlayerContext(p), pos: p.pos.clone(), yaw: p.yaw });
        const tr = this.stage.of('actor').find(a => this.stage.playerOf(a) === p) || this.stage.of('actor').find(a => this.stage.playerOf(a) === this.stage.p);
        const at = tr ? this.stage.actorState(tr, this.t).pos : this.stage.toWorld(this.scene.origin);
        const offset = tr && this.stage.playerOf(tr) === p ? 0 : i;
        W().movePlayerToContext(p, ctx);
        p.pos.set(at[0] + offset, at[1], at[2]); p.vel.set(0, 0, 0); if (p.rig && p.rig.root) p.rig.root.position.copy(p.pos);
      });
    }
    goHome() {
      for (const [p, was] of this.away || []) {
        W().movePlayerToContext(p, was.ctx); p.pos.copy(was.pos); p.yaw = was.yaw; p.vel.set(0, 0, 0);
        if (p.rig && p.rig.root) { p.rig.root.position.copy(p.pos); p.rig.root.rotation.y = p.yaw; }
      }
      this.away = null;
    }
    frame(dt) {
      if (this.done) return;
      this.age += dt; this.clock += dt;
      const pad = this.pads(), edge = (n, on) => { const w = this.prevPad[n]; this.prevPad[n] = on; return on && !w; };
      if (edge('a', pad.a) && this.talk && this.age > 0.3) this.talk.press();
      if (edge('u', pad.up) && this.talk) this.talk.move(-1);
      if (edge('d', pad.down) && this.talk) this.talk.move(1);
      const skippable = this.scene.skippable || this.opts.preview;
      if (skippable && (this.keys.has('Escape') || pad.skip)) { this.skipHold += dt; if (this.skipHold > (this.opts.preview ? 0.05 : 0.9)) return this.end(true); }
      else this.skipHold = 0;
      this.hint.textContent = this.opts.preview ? 'PREVIEW  ' + this.t.toFixed(1) + 's  •  Esc: back to editor' : skippable ? (this.skipHold > 0 ? 'Skipping… ' + '●'.repeat(Math.ceil(this.skipHold / 0.3)) : 'Hold Esc to skip') : '';
      if (this.talk) { this.talk.update(dt); if (this.talk.done) { this.talk = null; this.nextTalk(); } }
      this.stage.talker = this.talk && this.talk.talking ? this.talk.speakerNow : null;
      const held = (this.talk && this.talk.key.hold !== false) || this.talks.some(k => k.hold !== false);
      if (!held) {
        this.t = Math.min(this.scene.duration, this.t + dt);
        this.fire();
        if (this.t >= this.scene.duration - 1e-9 && !this.talk && !this.talks.length) return this.end(false);
      }
      this.applyControl();
      const live = this.simulating();
      if (!live && this.spells) { window.SpellEngine?.update?.(dt); window.ParticleEngine?.setScene?.(W().scene); window.ParticleEngine?.update?.(dt); }
    }
    simulating() { return this.live || !this.scene.pauseWorld; }
    render() {
      if (this.done) return;
      const rect = this.rect = fitRect(), S = this.stage;
      const stand = S.playerStandIns();
      for (const p of W().players) if (p && p.rig && p.rig.root) p.rig.root.visible = this.live || !stand.has(p);
      const pose = S.draw(this.t, this.clock, rect, this.overlay);
      if (this.live) {   // the stick follows the scene camera: "up" is away from it
        StateStore.state.cameraMode = 'third';
        for (const p of W().players) if (p) p.orbitYaw = (pose.yaw + 180) * DEG;
      }
      if (this.talk) this.talk.place(rect);
    }
    end(skipped) {
      if (this.done) return; this.done = true;
      const S = this.stage, scene = this.scene, preview = !!this.opts.preview;
      if (skipped && !preview) {   // jumping to the end still runs the story's scripts
        for (const { k, tr } of this.list()) if ((tr.type === 'code') && !this.fired.has(k.id) && (!k.if || test(k.if, S.p))) this.event('code', k);
      }
      this.talk && this.talk.close(); this.talks.length = 0;
      window.removeEventListener('keydown', this.onDown, true); window.removeEventListener('keyup', this.onUp, true);
      this.overlay.remove(); this.hint.remove(); A.stopAll(0.6); window.SpellEngine?.clear?.();
      document.body.classList.remove('scene-running');
      // where the player is left: at their stand-in's last position if the scene says so
      let dest = null;
      for (const tr of S.of('actor')) if (tr.settings.keepPosition && S.playerOf(tr) === S.p && !preview && !this.live && S.levelAt(scene.duration) === S.home) dest = S.actorState(tr, scene.duration);
      const keep = scene.keepChanges && !preview;
      if (keep) S.evaluate(scene.duration, this.clock);
      this.goHome();
      for (const rec of (this.spellDamage || []).reverse()) if (!keep) S.inContext(rec.ctx, () => rec.undo.forEach(s => S.putBack(s)));
      S.dispose(keep);
      StateStore.state.cameraMode = this.saved.camMode;
      W().players.forEach((p, i) => { if (!p) return; p.uiOpen = false; p.sceneMoveOnly = false; p.uiSuppressUntil = performance.now() + 350; if (this.saved.orbit[i] !== undefined) p.orbitYaw = this.saved.orbit[i]; if (p.rig && p.rig.root) p.rig.root.visible = true; });
      if (dest && S.p) { S.p.pos.set(dest.pos[0], dest.pos[1], dest.pos[2]); S.p.yaw = dest.yaw * DEG; S.p.vel.set(0, 0, 0); S.p.rig.root.position.copy(S.p.pos); S.p.rig.root.rotation.y = S.p.yaw; }
      W().updateRendererPixelRatio?.();
      cur = null;
      if (!preview && window.StoryGame) { StoryGame.bag('scenesDone')[scene.id] = true; StoryGame.persist(); }
      this.opts.onEnd && this.opts.onEnd({ skipped, t: this.t });
      if (!cur && queue.length) { const n = queue.shift(); api.play(n.id, n.opts); }
    }
  }

  let starting = null;
  const api = {
    Stage, test, characterChoices, modelCfg,
    get current() { return cur; },
    active: () => !!cur || !!starting,
    done: (id) => !!(window.StoryGame && StoryGame.bag('scenesDone')[id]),
    has: (id) => !!(window.SceneStore && SceneStore.get(id)),
    // play(id or scene object, { player, preview, from, force, onEnd }) -> true if it will play
    play(ref, opts) {
      opts = opts || {};
      const scene = typeof ref === 'string' ? (window.SceneStore && SceneStore.get(ref)) : ref ? M.normalize(ref) : null;
      if (!scene) return false;
      if (!opts.preview && !opts.force && scene.once && api.done(scene.id)) return false;
      if (cur || starting) { if (!queue.some(q => q.id === ref) && (cur ? cur.scene.id : starting) !== scene.id) queue.push({ id: ref, opts }); return true; }
      starting = scene.id;
      (async () => {
        // a talk or a menu that started the scene closes first
        while (window.Talk && Talk.active && Talk.active()) await new Promise(r => setTimeout(r, 100));
        if (window.TalkStore) await TalkStore.ready();
        const stage = new Stage(scene, { player: opts.player, log: opts.preview ? (m) => toast('Scene: ' + m) : undefined });
        await stage.prepare();
        if (starting !== scene.id) { stage.dispose(false); return; }
        starting = null; cur = new Player(stage, opts);
      })().catch((e) => { starting = null; console.error(e); toast('Scene could not start: ' + e.message); opts.onEnd && opts.onEnd({ error: e }); });
      return true;
    },
    stop() { starting = null; queue.length = 0; if (cur) cur.end(true); },
    // main loop: returns true when the game world should be simulated this frame
    frame(dt) { if (!cur) return false; cur.frame(dt); return cur ? cur.simulating() : false; },
    render() { if (cur) cur.render(); }
  };
  window.CutScenes = api;
})();
