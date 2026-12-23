'use strict';

/* Character Studio - frame-based animation editor and custom skeleton editor. */
(() => {
  const A = CharStudio.api, { S, h, Panel } = A;
  const clone = CharRig.clone;
  const FILE = 'char_animations.json';
  const CATS = ['idle', 'walk', 'win', 'lose', 'taunt', 'death'];
  const EASES = ['sine', 'linear', 'in', 'out', 'step'];
  const r2 = (v) => Math.round(v * 100) / 100;

  // ==================================================================== ANIMATION EDITOR
  A.registerScreen('animedit', (params) => {
    const scr = { title: 'Animation editor' };
    const skel = params.skel || (params.anim && params.anim.skeleton) || 'humanoid';
    const skelDef = CharRig.getSkeleton(skel);
    const draft = clone(params.anim || CharRig.getAnimation(params.id));
    draft.frames = draft.frames || []; draft.skeleton = draft.skeleton || skel;
    let saved = params.isNew ? '' : JSON.stringify(draft);
    let frame = 0, playing = false, ptime = 0, boneIdx = 0, panel, strip, headEl, cells = [], base;
    const bones = skelDef.bones.map(b => b.id);
    const bone = () => bones[boneIdx];
    const fps = () => draft.fps || 24, len = () => Math.max(1, draft.length || 24);
    const dirty = () => JSON.stringify(draft) !== saved;
    const touch = () => { delete draft._tracks; };
    const keyAt = (f) => draft.frames.find(k => k.f === f);
    const hasKey = (f, b) => { const k = keyAt(f); return !!(k && (!b || (k.bones && k.bones[b]))); };
    function ensureKey(f) {
      let k = keyAt(f);
      if (!k) { k = { f, ease: 'sine', bones: {} }; draft.frames.push(k); draft.frames.sort((a, b) => a.f - b.f); }
      k.bones = k.bones || {}; return k;
    }
    // value currently shown for a bone (sampled between keys)
    function cur(b) { const p = CharRig.sampleAnim(draft, frame)[b] || {}; return { r: p.r ? p.r.slice() : [0, 0, 0], p: p.p ? p.p.slice() : [0, 0, 0] }; }
    function setBone(kind, i, v) {
      const b = bone(), c = cur(b), k = ensureKey(frame);
      const e = k.bones[b] = k.bones[b] || { r: c.r.map(r2), p: c.p.map(r2) };
      e.r = e.r || c.r; e.p = e.p || c.p;
      (kind === 'r' ? e.r : e.p)[i] = v; touch(); pose(); drawStrip();
    }
    function pose() {
      const p = S.preview; if (!p || !p.rig) return;
      p.freeze = true; CharRig.playAt(p.rig, draft, playing ? ptime : frame / fps());
      poseGhosts();
    }
    function seek(f) { frame = Math.max(0, Math.min(len(), Math.round(f))); playing = false; pose(); fillPanel(true); drawStrip(); }
    function preview() {
      const cfg = clone(base);
      A.setPreview(cfg, {}, null); if (S.preview) S.preview.freeze = true; pose(); buildGhosts();
    }
    // ---- timeline strip
    function buildStrip() {
      strip = h('div', { class: 'cs-timeline' }); headEl = h('div', { class: 'cs-head' }); strip.appendChild(headEl);
      strip.style.cssText = 'position:absolute;left:8px;right:8px;bottom:8px;height:58px;background:#0b1224e0;border:1px solid #334155;border-radius:6px;overflow:hidden;cursor:pointer;pointer-events:auto';
      strip.addEventListener('pointerdown', (e) => { const r = strip.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * len()); const mv = (ev) => seek((ev.clientX - r.left) / r.width * len()); const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
      S.ui.overlay.appendChild(strip); drawStrip();
    }
    function drawStrip() {
      if (!strip) return;
      strip.textContent = '';
      const L = len();
      for (let f = 0; f <= L; f++) { const t = h('div', { style: `position:absolute;left:${f / L * 100}%;top:${f % 5 === 0 ? 0 : 38}px;width:1px;height:${f % 5 === 0 ? 58 : 20}px;background:#1e293b` }); strip.appendChild(t); if (f % 5 === 0) strip.appendChild(h('div', { style: `position:absolute;left:calc(${f / L * 100}% + 3px);top:1px;font-size:9px;color:#64748b` }, String(f))); }
      for (const k of draft.frames) { const sel = hasKey(k.f, bone()); strip.appendChild(h('div', { style: `position:absolute;left:calc(${k.f / L * 100}% - 5px);top:26px;width:10px;height:10px;transform:rotate(45deg);background:${sel ? '#fbbf24' : '#38bdf8'};border:1px solid #0b1224` })); }
      strip.appendChild(h('div', { style: `position:absolute;left:${(playing ? (ptime * fps()) % L : frame) / L * 100}%;top:0;bottom:0;width:2px;background:#f43f5e` }));
    }
    function fillPanel(keep) {
      const b = bone(), c = cur(b), key = hasKey(frame, b), k = keyAt(frame);
      const items = [
        { kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') },
        { kind: 'action', label: playing ? '⏸ Pause' : '▶ Play', onSelect: () => { playing = !playing; ptime = frame / fps(); if (!playing) pose(); fillPanel(true); } },
        { kind: 'num', label: 'Frame', get: () => frame, set: (v) => seek(v), step: 1, dec: 0, min: 0, max: len() },
        { kind: 'toggle', label: 'Onion skin (ghost frames)', get: () => onion.on, set: (v) => { onion.on = v; buildGhosts(); poseGhosts(); fillPanel(true); } },
        ...(onion.on ? [
          { kind: 'num', label: '  Ghosts before (red)', get: () => onion.before, set: (v) => { onion.before = Math.round(v); buildGhosts(); poseGhosts(); }, step: 1, dec: 0, min: 0, max: 4 },
          { kind: 'num', label: '  Ghosts after (green)', get: () => onion.after, set: (v) => { onion.after = Math.round(v); buildGhosts(); poseGhosts(); }, step: 1, dec: 0, min: 0, max: 4 },
          { kind: 'num', label: '  Frames between ghosts', get: () => onion.step, set: (v) => { onion.step = Math.round(v); poseGhosts(); }, step: 1, dec: 0, min: 1, max: 12 }] : []),
        { kind: 'choice', label: 'Bone  [L1/R1]', get: () => bone(), options: skelDef.bones.map(x => ({ v: x.id, l: x.label || x.id })), set: (v) => { boneIdx = bones.indexOf(v); fillPanel(true); drawStrip(); } },
        { kind: 'header', label: 'Rotation°  (' + (key ? '◆ key on this frame' : 'between keys — edit to add a key') + ')' }];
      ['X', 'Y', 'Z'].forEach((ax, i) => items.push({ kind: 'num', label: 'Rot ' + ax, keyed: key, get: () => r2(cur(b).r[i]), set: (v) => setBone('r', i, v), step: 5, dec: 1 }));
      items.push({ kind: 'header', label: 'Offset (position)' });
      ['X', 'Y', 'Z'].forEach((ax, i) => items.push({ kind: 'num', label: 'Move ' + ax, keyed: key, get: () => r2(cur(b).p[i]), set: (v) => setBone('p', i, v), step: 0.02, dec: 2 }));
      items.push({ kind: 'choice', label: 'Blend into next key', get: () => (k && k.ease) || 'sine', options: EASES.map(e => ({ v: e, l: e })), set: (v) => { if (!k) { A.toast('Add a key here first'); return; } k.ease = v; touch(); } });
      items.push({ kind: 'header', label: 'Keys' });
      items.push({ kind: 'action', label: '◆ Key every bone on this frame', onSelect: () => { const kk = ensureKey(frame); for (const id of bones) { const cc = cur(id); kk.bones[id] = kk.bones[id] || { r: cc.r.map(r2), p: cc.p.map(r2) }; } touch(); fillPanel(true); drawStrip(); } });
      items.push({ kind: 'action', label: '◇ Remove this bone\'s key', onSelect: () => { if (k && k.bones[b]) { delete k.bones[b]; if (!Object.keys(k.bones).length && draft.frames.length > 1) draft.frames.splice(draft.frames.indexOf(k), 1); touch(); pose(); fillPanel(true); drawStrip(); } } });
      items.push({ kind: 'action', label: '✖ Remove all keys on this frame', danger: true, onSelect: () => { if (k) { draft.frames.splice(draft.frames.indexOf(k), 1); touch(); pose(); fillPanel(true); drawStrip(); } } });
      items.push({ kind: 'action', label: '⧉ Copy pose to frame…', onSelect: () => A.prompt('Copy the whole pose at frame ' + frame + ' to frame', String(Math.min(len(), frame + 6)), (v) => { const to = Math.round(Number(v)); if (isNaN(to) || to < 0 || to > len()) return; const pz = CharRig.sampleAnim(draft, frame), kk = ensureKey(to); for (const [id, d] of Object.entries(pz)) kk.bones[id] = { r: (d.r || [0, 0, 0]).map(r2), p: (d.p || [0, 0, 0]).map(r2) }; touch(); drawStrip(); A.toast('Copied to frame ' + to); }) });
      items.push({ kind: 'action', label: '⇋ Mirror pose left ↔ right', onSelect: () => { const kk = ensureKey(frame), pz = CharRig.sampleAnim(draft, frame); for (const bd of skelDef.bones) { const src = pz[bd.mirror || bd.id] || { r: [0, 0, 0], p: [0, 0, 0] }, r = src.r || [0, 0, 0], p = src.p || [0, 0, 0]; kk.bones[bd.id] = bd.mirror ? { r: [r[0], -r[1], -r[2]].map(r2), p: [-p[0], p[1], p[2]].map(r2) } : { r: [r[0], -r[1], -r[2]].map(r2), p: [-p[0], p[1], p[2]].map(r2) }; } touch(); pose(); fillPanel(true); drawStrip(); } });
      items.push({ kind: 'action', label: '↺ Reset bone to rest on this frame', onSelect: () => { const kk = ensureKey(frame); kk.bones[b] = { r: [0, 0, 0], p: [0, 0, 0] }; touch(); pose(); fillPanel(true); drawStrip(); } });
      items.push({ kind: 'header', label: 'Animation' });
      items.push({ kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = v; fillPanel(true); } });
      items.push({ kind: 'choice', label: 'Used as', get: () => draft.category || 'taunt', options: CATS.map(x => ({ v: x, l: x })), set: (v) => { draft.category = v; if (v === 'win' || v === 'lose') draft.loop = false; if (v === 'idle' || v === 'walk') draft.loop = true; } });
      items.push({ kind: 'num', label: 'Frames per second', get: () => fps(), set: (v) => { draft.fps = Math.round(v); }, step: 1, dec: 0, min: 1, max: 60 });
      items.push({ kind: 'num', label: 'Length (frames)', get: () => len(), set: (v) => { draft.length = Math.round(v); frame = Math.min(frame, draft.length); touch(); drawStrip(); }, step: 1, dec: 0, min: 2, max: 240 });
      items.push({ kind: 'toggle', label: 'Loops', get: () => !!draft.loop, set: (v) => { draft.loop = v; touch(); } });
      items.push({ kind: 'toggle', label: 'Hold last pose at end', get: () => !!draft.hold, set: (v) => { draft.hold = v; } });
      items.push({ kind: 'header', label: 'Test on a character' });
      items.push({ kind: 'choice', label: 'Character', get: () => base.id || '', options: () => A.chars().filter(c => (c.skeleton || 'humanoid') === skel).map(c => ({ v: c.id, l: c.name || c.id })), set: (v) => { const c = A.chars().find(x => x.id === v); if (c) { base = clone(c); CharRig.normalizeChar(base); preview(); } } });
      items.push({ kind: 'action', label: '💾 Save animation', onSelect: () => save() });
      items.push({ kind: 'action', label: '＋ Save as a new animation', onSelect: () => A.prompt('Name', draft.name + ' copy', (n) => { if (n) { draft.name = n; draft.id = CharRig.uniqueId(FILE, n); save(); } }) });
      if (!params.isNew) items.push({ kind: 'action', label: '🗑 Delete animation', danger: true, onSelect: () => A.confirmModal('Delete "' + draft.name + '"? Characters using it fall back to the default.', async () => { await CharRig.removeItem(FILE, draft.id); saved = JSON.stringify(draft); A.back(); }) });
      panel.set(items, keep);
    }
    async function save() {
      touch(); const w = await CharRig.saveItem(FILE, draft); saved = JSON.stringify(draft); params.isNew = false;
      A.toast('Saved "' + draft.name + '"' + (w === 'file' ? ' → data/' + FILE : ' (browser storage — ⬇ Export or run tools/devserver.py)'), 3500); fillPanel(true);
    }

    // ---------------------------------------------------------------- onion skin: translucent renders of the neighbouring frames
    const onion = { on: false, before: 1, after: 1, step: 2 };
    let ghosts = [];
    function clearGhosts() { for (const g of ghosts) { if (S.vp) S.vp.group.remove(g.rig.root); (g.rig._mats || []).forEach(m => m.dispose && m.dispose()); } ghosts = []; }
    function buildGhosts() {
      clearGhosts(); if (!onion.on || !S.vp || !base) return;
      const mk = (k, dir, n, col) => {
        let rig; try { rig = CharRig.buildRig(clone(base), { bare: true }); } catch (e) { console.warn(e); return; }
        const op = Math.max(0.1, 0.36 - (k - 1) * 0.08);
        (rig._mats || []).forEach(m => { m.map = null; if (m.color && m.color.set) m.color.set(col); m.transparent = true; m.opacity = op; m.depthWrite = false; m.needsUpdate = true; });
        rig.root.renderOrder = 5; S.vp.group.add(rig.root); ghosts.push({ rig, k, dir });
      };
      for (let k = 1; k <= onion.before; k++) mk(k, -1, onion.before, '#f43f5e');
      for (let k = 1; k <= onion.after; k++) mk(k, 1, onion.after, '#22c55e');
    }
    function poseGhosts() {
      if (!ghosts.length) return;
      const L = len();
      for (const g of ghosts) {
        let f = frame + g.dir * g.k * onion.step;
        if (draft.loop) f = ((f % L) + L) % L; // wraps round the loop
        const out = !draft.loop && (f < 0 || f > L);
        g.rig.root.visible = !out; if (out) continue;
        CharRig.playAt(g.rig, draft, f / fps());
      }
    }

    // ---------------------------------------------------------------- pose mode (R3): camera views + drag / rotate a bone
    const V = { on: false, view: 'persp', P: { target: [0, 0.85, 0], yaw: 0.5, pitch: 0.18, dist: 3.4 }, O: {}, cursor: { x: 200, y: 200 } };
    const FOV = 40, TANH = Math.tan(FOV * Math.PI / 360);
    const ORTHO = { front: { fwd: [0, 0, -1], up: [0, 1, 0], name: 'FRONT' }, left: { fwd: [1, 0, 0], up: [0, 1, 0], name: 'LEFT' }, right: { fwd: [-1, 0, 0], up: [0, 1, 0], name: 'RIGHT' }, top: { fwd: [0, -1, 0], up: [0, 0, -1], name: 'TOP' }, back: { fwd: [0, 0, 1], up: [0, 1, 0], name: 'BACK' }, bottom: { fwd: [0, 1, 0], up: [0, 0, 1], name: 'BOTTOM' } };
    const CAM_ORDER = ['persp', 'front', 'left', 'right', 'top', 'back', 'bottom'];
    const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const vnorm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
    const csize = () => { const c = S.vp && S.vp.canvas; return { W: Math.max(50, (c && (c.clientWidth || S.vp.w)) || 800), H: Math.max(50, (c && (c.clientHeight || S.vp.h)) || 600) }; };
    function camBasis() {
      if (!V.on) return A.Q.vpBasis();
      const { W, H } = csize();
      if (V.view === 'persp') {
        const P = V.P, cp = Math.cos(P.pitch), off = [Math.sin(P.yaw) * cp * P.dist, Math.sin(P.pitch) * P.dist, Math.cos(P.yaw) * cp * P.dist];
        const fwd = vnorm(vmul(off, -1)), right = vnorm(vcross(fwd, [0, 1, 0]));
        return { persp: true, pos: vadd(P.target, off), fwd, right, up: vcross(right, fwd), W, H, aspect: W / H, half: 0 };
      }
      const d = ORTHO[V.view], st = V.O[V.view], right = vnorm(vcross(d.fwd, d.up));
      return { persp: false, pos: vadd(vadd(vmul(right, st.cx), vmul(d.up, st.cy)), vmul(d.fwd, -30)), fwd: d.fwd, right, up: d.up, W, H, aspect: W / H, half: st.half };
    }
    let pcam = null, ocam = null, hudEl = null, curEl = null;
    scr.updateCamera = () => {
      if (!V.on) return;
      if (!pcam) { pcam = new THREE.PerspectiveCamera(FOV, 1, 0.05, 80); ocam = THREE.OrthographicCamera ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 120) : pcam; }
      const b = camBasis(), cam = b.persp ? pcam : ocam;
      cam.position.set(b.pos[0], b.pos[1], b.pos[2]); cam.up.set(b.up[0], b.up[1], b.up[2]);
      if (b.persp) cam.aspect = b.aspect; else { cam.left = -b.half * b.aspect; cam.right = b.half * b.aspect; cam.top = b.half; cam.bottom = -b.half; }
      cam.lookAt(b.pos[0] + b.fwd[0], b.pos[1] + b.fwd[1], b.pos[2] + b.fwd[2]);
      cam.updateProjectionMatrix && cam.updateProjectionMatrix(); cam.updateMatrixWorld && cam.updateMatrixWorld();
      scr.camera = cam;
    };
    function camHud() {
      if (!hudEl) return;
      hudEl.style.display = V.on ? '' : 'none'; curEl.style.display = V.on ? '' : 'none';
      if (V.on) hudEl.textContent = 'POSE MODE · ' + (V.view === 'persp' ? 'PERSPECTIVE' : ORTHO[V.view].name) + ' · bone: ' + bone();
    }
    function setCamView(v) { // v = null leaves pose mode
      if (v && !V.on) { const vp = S.vp; V.P = { target: [0, vp.target[1], 0], yaw: vp.yaw, pitch: vp.pitch, dist: vp.dist }; V.O = {}; for (const k of Object.keys(ORTHO)) { const d = ORTHO[k], r = vnorm(vcross(d.fwd, d.up)); V.O[k] = { cx: vdot(V.P.target, r), cy: vdot(V.P.target, d.up), half: Math.max(0.5, vp.dist * 0.42) }; } const { W, H } = csize(); V.cursor = { x: W / 2, y: H / 2 }; }
      V.on = !!v; if (v) V.view = v; scr.noStickNav = V.on; vp0().auto = false;
      if (V.on) { scr.updateCamera(); } else { scr.camera = null; }
      camHud(); placeCur(); setAnimHints();
      A.toast(V.on ? 'Pose mode: ' + (v === 'persp' ? 'perspective' : ORTHO[v].name) + ' view   (R3 = next view)' : 'Pose mode off', 1300);
    }
    const vp0 = () => S.vp;
    function nextCamView() { const i = V.on ? CAM_ORDER.indexOf(V.view) + 1 : 0; setCamView(i >= CAM_ORDER.length ? null : CAM_ORDER[i]); }
    function placeCur() { if (curEl) curEl.style.transform = 'translate(' + (V.cursor.x - 11) + 'px,' + (V.cursor.y - 11) + 'px)'; }
    function setAnimHints() {
      if (V.on) A.setHints([['cross', 'Hold: drag bone'], ['L-stick', 'Cursor'], ['square', 'Hold: rotate X'], ['triangle', 'Hold: rotate Y'], ['circle', 'Hold: rotate Z'], ['R-stick', 'Orbit / pan·zoom'], ['l1', 'Prev bone'], ['r1', 'Next bone'], ['l2', 'Prev frame'], ['r2', 'Next frame'], ['start', 'Play/pause'], ['r3', 'Next view / leave']]);
      else A.setHints([['cross', 'Edit value'], ['↑↓', 'Row'], ['←→', 'Change'], ['l1', 'Prev bone'], ['r1', 'Next bone'], ['l2', 'Prev frame'], ['r2', 'Next frame'], ['square', 'Play/pause'], ['triangle', 'Step size'], ['r3', 'Pose mode / views'], ['circle', 'Back']]);
    }
    // bones: id -> group, and back
    const boneOf = (o, rig) => { const rev = new Map(Object.entries(rig.bones || {}).map(([id, g]) => [g, id])); while (o) { if (rev.has(o)) return rev.get(o); o = o.parent; } return null; };
    const matOf = (o) => { const m = o.matrixWorld; return Array.from(m.elements || m.e); };
    const xfP = (e, p) => [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]];
    const xfD = (e, d) => [e[0] * d[0] + e[4] * d[1] + e[8] * d[2], e[1] * d[0] + e[5] * d[1] + e[9] * d[2], e[2] * d[0] + e[6] * d[1] + e[10] * d[2]];
    function pickBone(px, py) {
      const rig = S.preview && S.preview.rig; if (!rig) return null; rig.root.updateMatrixWorld(true);
      const b = camBasis();
      if (THREE.Raycaster && S.vp.renderer) { // a real click on the model
        try {
          const cam = V.on ? scr.camera : S.vp.camera, rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(px / b.W * 2 - 1, -(py / b.H) * 2 + 1), cam);
          const hit = rc.intersectObjects(rig.root.children, true).find(x => x.object.isMesh && x.object.visible);
          if (hit) { const id = boneOf(hit.object, rig); if (id) return id; }
        } catch (e) { /* fall back to joints */ }
      }
      let best = null, bd = 34; // otherwise the nearest joint
      for (const [id, g] of Object.entries(rig.bones)) { const s = A.Q.project(b, xfP(matOf(g), [0, 0, 0])); if (s.z > 0) { const d = Math.hypot(s.x - px, s.y - py); if (d < bd) { bd = d; best = id; } } }
      return best;
    }
    function setBoneVec(kind, vec) {
      const b = bone(), c = cur(b), k = ensureKey(frame);
      const e = k.bones[b] = k.bones[b] || { r: c.r.map(r2), p: c.p.map(r2) };
      e.r = e.r || c.r; e.p = e.p || c.p;
      (kind === 'r' ? e.r : e.p).splice(0, 3, vec[0], vec[1], vec[2]); touch(); pose(); drawStrip(); panelStale = true;
    }
    let drag = null, panelStale = false, panelT = 0, mouseLeft = false, crossPrev = false;
    function startDrag(px, py) {
      const id = pickBone(px, py); if (!id) return false;
      if (id !== bone()) { boneIdx = bones.indexOf(id); fillPanel(true); drawStrip(); camHud(); }
      const rig = S.preview.rig, g = rig.bones[id], b = camBasis(), anchor = xfP(matOf(g), [0, 0, 0]), hit0 = rayPlane(A.Q.ray(b, px, py), anchor, b.fwd);
      if (!hit0) return false;
      drag = { id, anchor, nrm: b.fwd, hit0, p0: cur(id).p.slice() }; return true;
    }
    function rayPlane(r, p0, n) { const dn = vdot(r.d, n); if (Math.abs(dn) < 1e-7) return null; const t = vdot(vsub(p0, r.o), n) / dn; return vadd(r.o, vmul(r.d, t)); }
    function moveDrag(px, py) {
      if (!drag) return; const rig = S.preview.rig, g = rig.bones[drag.id]; rig.root.updateMatrixWorld(true);
      const b = camBasis(), hit = rayPlane(A.Q.ray(b, px, py), drag.anchor, drag.nrm); if (!hit) return;
      const pe = g.parent ? matOf(g.parent) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], dl = xfD(A.Q.affInv(pe), vsub(hit, drag.hit0));
      setBoneVec('p', drag.p0.map((v, i) => Math.round((v + dl[i]) * 1000) / 1000));
    }
    function rotateBone(axis, deg) { const c = cur(bone()).r.slice(); c[axis] = Math.round((c[axis] + deg) * 10) / 10; setBoneVec('r', c); }
    const rotAxis = () => (A.held('square') ? 0 : A.held('triangle') ? 1 : A.held('circle') ? 2 : -1);
    function camFrame(dt, ax) {
      const P = V.P, { W, H } = csize();
      if (V.view === 'persp') { if (ax.rx || ax.ry) { P.yaw -= ax.rx * dt * 2.2; P.pitch = clampN(P.pitch + ax.ry * dt * 1.8, -1.45, 1.45); } }
      else { const st = V.O[V.view]; if (ax.rx) st.cx += ax.rx * dt * st.half; if (ax.ry) st.half = clampN(st.half * Math.exp(ax.ry * dt * 1.5), 0.1, 12); }
      const ra = rotAxis(), down = A.held('cross') || mouseLeft;
      if (ra >= 0) { const d = ax.lx * dt * 120 - ax.ly * dt * 120 * 0; if (d) rotateBone(ra, d); }
      else if (ax.lx || ax.ly) { V.cursor.x = clampN(V.cursor.x + ax.lx * dt * 520, 0, W); V.cursor.y = clampN(V.cursor.y + ax.ly * dt * 520, 0, H); placeCur(); }
      if (down && !crossPrev && !drag) startDrag(V.cursor.x, V.cursor.y); else if (!down && crossPrev) drag = null;
      crossPrev = down;
      if (drag) moveDrag(V.cursor.x, V.cursor.y);
    }
    scr.onPointer = (kind, e) => {
      const r = S.vp.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (kind === 'down') {
        if (V.on) { V.cursor.x = x; V.cursor.y = y; placeCur(); }
        if (e.button === 0 && V.on && startDrag(x, y)) { mouseLeft = true; return true; }
        if (e.button === 1 && V.on) { scr._mid = { x: e.clientX, y: e.clientY }; return true; }
        return false;
      }
      if (kind === 'move') {
        if (V.on) { V.cursor.x = x; V.cursor.y = y; placeCur(); const ra = rotAxis(); if (ra >= 0 && e.movementX) rotateBone(ra, e.movementX * 0.5); }
        if (scr._mid && V.on) { const dx = e.clientX - scr._mid.x, dy = e.clientY - scr._mid.y; scr._mid = { x: e.clientX, y: e.clientY }; const { H } = csize(); if (V.view === 'persp') { V.P.yaw -= dx * 0.01; V.P.pitch = clampN(V.P.pitch + dy * 0.01, -1.45, 1.45); } else { const st = V.O[V.view]; st.cx -= dx / H * st.half * 2; st.cy += dy / H * st.half * 2; } return true; }
        if (drag && mouseLeft) { moveDrag(x, y); return true; }
        return V.on && !S.vp.drag ? false : false;
      }
      if (kind === 'up') { if (e.button === 1) scr._mid = null; if (e.button === 0 && mouseLeft) { mouseLeft = false; drag = null; return true; } return false; }
      return false;
    };
    scr.onWheel = (e) => {
      if (!V.on) return false; const f = 1 + Math.sign(e.deltaY) * 0.1;
      if (V.view === 'persp') V.P.dist = clampN(V.P.dist * f, 0.6, 14); else V.O[V.view].half = clampN(V.O[V.view].half * f, 0.1, 12);
      return true;
    };
    scr.debug = { V: () => V, setCamView, nextCamView, onion: () => onion, ghosts: () => ghosts, frame: () => frame, bone: () => bone(), startDrag, moveDrag, endDrag: () => { drag = null; }, rotateBone, camBasis, draft: () => draft, seek, setFrame: seek, rig: () => S.preview && S.preview.rig, buildGhosts, poseGhosts };
    scr.enter = () => {
      S.ui.leftCol.style.display = 'none'; S.ui.rightTitle.textContent = 'Frame animation  (' + skel + ')';
      base = clone(A.chars().find(c => (c.skeleton || 'humanoid') === skel) || A.newCharacter(skel)); CharRig.normalizeChar(base);
      panel = new Panel(S.ui.right); fillPanel(false); buildStrip(); preview(); A.viewFor(skel); S.vp.auto = false;
      hudEl = h('div', { style: 'position:absolute;left:10px;top:8px;padding:4px 10px;background:#0b1224d9;border:1px solid #f472b6;border-radius:6px;color:#fbcfe8;font:700 12px sans-serif;pointer-events:none;display:none' });
      curEl = h('div', { style: 'position:absolute;left:0;top:0;width:22px;height:22px;pointer-events:none;display:none;will-change:transform' }, h('div', { style: 'position:absolute;left:10px;top:0;width:2px;height:22px;background:#fff;box-shadow:0 0 2px #000' }), h('div', { style: 'position:absolute;left:0;top:10px;width:22px;height:2px;background:#fff;box-shadow:0 0 2px #000' }));
      S.ui.overlay.appendChild(hudEl); S.ui.overlay.appendChild(curEl); setAnimHints();
      S.ui.info.textContent = 'Click the timeline to scrub. Change a value (or drag a part with the mouse) to create a key. R3 / V = pose mode with camera views.';
    };
    scr.refresh = () => fillPanel(true);
    scr.onFrame = (dt, ax) => { if (V.on && !S.modal) camFrame(dt, ax || { lx: 0, ly: 0, rx: 0, ry: 0 }); if (panelStale && (panelT += dt) > 0.15) { panelStale = false; panelT = 0; fillPanel(true); } if (playing) { ptime += dt; const L = len() / fps(); if (!draft.loop && ptime > L) { ptime = L; playing = false; frame = len(); fillPanel(true); } else frame = Math.round((ptime * fps()) % len()); pose(); drawStrip(); } };
    scr.exit = () => { playing = false; clearGhosts(); V.on = false; scr.camera = null; scr.noStickNav = false; hudEl && hudEl.remove(); curEl && curEl.remove(); if (S.preview) S.preview.freeze = false; };
    scr.onAction = (a) => {
      if (a === 'r3') { nextCamView(); return true; }
      if (V.on) { // pose mode: X drags, square / triangle / circle rotate (handled as held buttons in onFrame)
        if (a === 'cross' || a === 'square' || a === 'triangle' || a === 'circle') return true;
        if (a === 'start') { playing = !playing; ptime = frame / fps(); if (!playing) pose(); fillPanel(true); return true; }
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') return true;
      }
      if (a === 'up' || a === 'down') return panel.move(a) || true;
      if (a === 'left' || a === 'right') return panel.adjust(a) || true;
      if (a === 'cross') { panel.activate(); return true; }
      if (a === 'l1' || a === 'r1') { boneIdx = (boneIdx + (a === 'r1' ? 1 : -1) + bones.length) % bones.length; fillPanel(true); drawStrip(); return true; }
      if (a === 'l2') { seek(frame - 1); return true; } if (a === 'r2') { seek(frame + 1); return true; }
      if (a === 'square') { playing = !playing; ptime = frame / fps(); if (!playing) pose(); fillPanel(true); return true; }
      if (a === 'triangle') { S.step = A.STEPS[(A.STEPS.indexOf(S.step) + 1) % A.STEPS.length]; A.toast('Step size ' + S.step); return true; }
      if (a === 'circle') {
        if (!dirty()) { A.back(); return true; }
        A.menuModal('Unsaved changes', [{ key: 'cross', label: 'Save & leave', run: async () => { await save(); A.back(); } }, { key: 'square', label: 'Discard', danger: true, run: () => A.back() }, { key: 'circle', label: 'Keep editing' }]);
        return true;
      }
      return false;
    };
    return scr;
  });

  // ==================================================================== SKELETON EDITOR
  A.registerScreen('skeledit', (params) => {
    const scr = { title: 'Skeleton editor' };
    const FILE_S = 'char_skeletons.json';
    const draft = clone(params.isNew ? CharRig.getSkeleton(params.skel || 'humanoid') : CharRig.getSkeleton(params.id));
    if (params.isNew) { draft.id = CharRig.uniqueId(FILE_S, 'custom'); draft.name = 'Custom skeleton'; draft.playable = false; }
    draft.bones = draft.bones || []; draft.sockets = draft.sockets || []; draft.slots = draft.slots || [];
    let saved = params.isNew ? '' : JSON.stringify(draft), panel, section = 'bones', bi = 0, si = 0, li = 0, gfx = null;
    const dirty = () => JSON.stringify(draft) !== saved;
    const boneOpts = () => draft.bones.map(b => ({ v: b.id, l: b.label || b.id }));
    function worldPos(b) { let x = 0, y = 0, z = 0, cur = b, g = 0; while (cur && g++ < 32) { x += cur.pos[0]; y += cur.pos[1]; z += cur.pos[2]; cur = draft.bones.find(q => q.id === cur.parent); } return [x, y, z]; }
    function redrawGfx() {
      if (!S.vp) return;
      if (gfx) { S.vp.group.remove(gfx); gfx = null; }
      gfx = new THREE.Group();
      const dot = (p, col, s) => { const m = new THREE.Mesh(new THREE.SphereGeometry(s, 10, 8), new THREE.MeshBasicMaterial({ color: col })); m.position.set(p[0], p[1], p[2]); gfx.add(m); };
      draft.bones.forEach((b, i) => {
        const w = worldPos(b), par = draft.bones.find(q => q.id === b.parent);
        dot(w, section === 'bones' && i === bi ? 0xfbbf24 : 0x38bdf8, section === 'bones' && i === bi ? 0.05 : 0.035);
        if (par) { const pw = worldPos(par), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([...pw, ...w], 3)); gfx.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x94a3b8 }))); }
      });
      draft.sockets.forEach((s, i) => { const b = draft.bones.find(q => q.id === s.bone); if (!b) return; const w = worldPos(b); dot([w[0] + s.pos[0], w[1] + s.pos[1], w[2] + s.pos[2]], section === 'sockets' && i === si ? 0xfbbf24 : 0xf472b6, 0.03); });
      S.vp.group.add(gfx);
    }
    const num = (label, get, set, o) => Object.assign({ kind: 'num', label, get, set: (v) => { set(v); redrawGfx(); }, step: 0.02 }, o || {});
    function fill(keep) {
      const items = [
        { kind: 'header', label: draft.name + (dirty() ? '  •  unsaved' : '') },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { draft.name = v; } },
        { kind: 'toggle', label: 'Playable as a player character', get: () => !!draft.playable, set: (v) => { draft.playable = v; } },
        { kind: 'choice', label: 'Edit', get: () => section, options: [{ v: 'bones', l: 'Bones' }, { v: 'sockets', l: 'Sockets' }, { v: 'slots', l: 'Part slots' }], set: (v) => { section = v; fill(false); redrawGfx(); } }];
      if (section === 'bones') {
        const b = draft.bones[bi];
        items.push({ kind: 'header', label: 'Bones — pick, then edit  [L1/R1]' });
        draft.bones.forEach((x, i) => items.push({ kind: 'row', label: (x.parent ? '↳ ' : '') + (x.label || x.id), sub: x.id + (x.parent ? ' → ' + x.parent : ''), onSelect: () => { bi = i; fill(true); redrawGfx(); } }));
        items.push({ kind: 'action', label: '＋ Add bone (child of selected)', onSelect: () => A.prompt('Bone id', 'bone' + draft.bones.length, (n) => { n = String(n || '').trim().replace(/\W+/g, '_'); if (!n || draft.bones.some(q => q.id === n)) return A.toast('Needs a unique id'); draft.bones.push({ id: n, parent: b ? b.id : null, pos: [0, 0.2, 0], label: n }); bi = draft.bones.length - 1; fill(false); redrawGfx(); }) });
        if (b) {
          items.push({ kind: 'header', label: 'Selected bone: ' + b.id });
          items.push({ kind: 'text', label: 'Label', get: () => b.label || b.id, set: (v) => { b.label = v; } });
          items.push({ kind: 'choice', label: 'Parent', get: () => b.parent || '', options: () => [{ v: '', l: '(root)' }].concat(boneOpts().filter(o => o.v !== b.id && !isDesc(o.v, b.id))), set: (v) => { b.parent = v || null; redrawGfx(); } });
          ['X', 'Y', 'Z'].forEach((ax, i) => items.push(num('Pivot ' + ax + ' (relative to parent)', () => b.pos[i], (v) => { b.pos[i] = v; })));
          items.push({ kind: 'choice', label: 'Body-part tag (hit detection)', get: () => b.tag || '', options: () => [{ v: '', l: '(auto from name: ' + (window.BodyParts ? (BodyParts.inferTag(b.id) || 'none') : '-') + ')' }].concat((window.BodyParts ? BodyParts.tagList() : []).map(t => ({ v: t, l: t + ' - ' + BodyParts.label(t) + ' (x' + BodyParts.multiplier(t) + ' damage)' }))), set: (v) => { b.tag = v || undefined; } });
          items.push(num('Hit radius (metres, 0 = default)', () => (b.hit && b.hit.r) || 0, (v) => { if (v > 0) { b.hit = b.hit || { a: [0, 0, 0], b: [0, -0.25, 0] }; b.hit.r = v; } else if (b.hit) { delete b.hit; } }));
          items.push({ kind: 'choice', label: 'Mirror of bone', get: () => b.mirror || '', options: () => [{ v: '', l: 'none' }].concat(boneOpts().filter(o => o.v !== b.id)), set: (v) => { b.mirror = v || undefined; } });
          items.push({ kind: 'action', label: '🗑 Delete bone', danger: true, onSelect: () => { if (b.id === draft.rootBone || !b.parent) return A.toast('The root bone can\'t be deleted'); draft.bones.filter(q => q.parent === b.id).forEach(q => q.parent = b.parent); draft.bones.splice(bi, 1); draft.slots.forEach(s => { if (s.bone === b.id) s.bone = b.parent; }); draft.sockets = draft.sockets.filter(s => s.bone !== b.id); bi = 0; fill(false); redrawGfx(); } });
        }
      } else if (section === 'sockets') {
        const s = draft.sockets[si];
        items.push({ kind: 'header', label: 'Sockets — places other parts snap to' });
        draft.sockets.forEach((x, i) => items.push({ kind: 'row', label: '⚓ ' + x.id, sub: 'on ' + x.bone, onSelect: () => { si = i; fill(true); redrawGfx(); } }));
        items.push({ kind: 'action', label: '＋ Add socket', onSelect: () => A.prompt('Socket id', 'socket' + draft.sockets.length, (n) => { n = String(n || '').trim().replace(/\W+/g, '_'); if (!n || draft.sockets.some(q => q.id === n)) return A.toast('Needs a unique id'); draft.sockets.push({ id: n, bone: draft.bones[bi] ? draft.bones[bi].id : draft.rootBone, pos: [0, 0, 0] }); si = draft.sockets.length - 1; fill(false); redrawGfx(); }) });
        if (s) {
          items.push({ kind: 'header', label: 'Selected: ' + s.id });
          items.push({ kind: 'choice', label: 'On bone', get: () => s.bone, options: boneOpts, set: (v) => { s.bone = v; redrawGfx(); } });
          ['X', 'Y', 'Z'].forEach((ax, i) => items.push(num('Offset ' + ax, () => s.pos[i], (v) => { s.pos[i] = v; })));
          items.push({ kind: 'action', label: '🗑 Delete socket', danger: true, onSelect: () => { draft.sockets.splice(si, 1); si = 0; fill(false); redrawGfx(); } });
        }
      } else {
        const sl = draft.slots[li];
        items.push({ kind: 'header', label: 'Part slots — each slot is a list of parts from a .json file' });
        draft.slots.forEach((x, i) => items.push({ kind: 'row', label: x.label || x.id, sub: x.file + ' → ' + (x.bone || '—'), onSelect: () => { li = i; fill(true); } }));
        items.push({ kind: 'action', label: '＋ Add slot', onSelect: () => A.prompt('Slot id', 'slot' + draft.slots.length, (n) => { n = String(n || '').trim().replace(/\W+/g, '_'); if (!n || draft.slots.some(q => q.id === n)) return A.toast('Needs a unique id'); draft.slots.push({ id: n, label: n, bone: draft.rootBone, file: 'char_' + draft.id + '_' + n + '.json' }); li = draft.slots.length - 1; fill(false); }) });
        if (sl) {
          items.push({ kind: 'header', label: 'Selected: ' + sl.id });
          items.push({ kind: 'text', label: 'Label', get: () => sl.label || sl.id, set: (v) => { sl.label = v; } });
          items.push({ kind: 'choice', label: 'Bone', get: () => sl.bone, options: boneOpts, set: (v) => { sl.bone = v; } });
          items.push({ kind: 'text', label: 'Parts file', get: () => sl.file, set: (v) => { sl.file = String(v).trim().replace(/[^\w.\-]/g, '_'); if (!/\.json$/.test(sl.file)) sl.file += '.json'; } });
          items.push({ kind: 'toggle', label: 'Accessory (snaps to a socket)', get: () => !!sl.accessory, set: (v) => { sl.accessory = v || undefined; } });
          items.push({ kind: 'action', label: '🗑 Delete slot', danger: true, onSelect: () => { draft.slots.splice(li, 1); li = 0; fill(false); } });
        }
      }
      items.push({ kind: 'header', label: 'Skeleton file' });
      items.push({ kind: 'action', label: '💾 Save skeleton', onSelect: () => save() });
      items.push({ kind: 'action', label: '＋ Save as a new skeleton', onSelect: () => A.prompt('Name', draft.name + ' 2', (n) => { if (n) { draft.name = n; draft.id = CharRig.uniqueId(FILE_S, n); save(); } }) });
      if (!params.isNew && !['humanoid', 'quadruped'].includes(draft.id)) items.push({ kind: 'action', label: '🗑 Delete skeleton', danger: true, onSelect: () => A.confirmModal('Delete this skeleton? Characters using it stop working.', async () => { await CharRig.removeItem(FILE_S, draft.id); saved = JSON.stringify(draft); A.back(); }) });
      panel.set(items, keep);
    }
    function isDesc(id, anc) { let cur = draft.bones.find(q => q.id === id), g = 0; while (cur && g++ < 32) { if (cur.parent === anc) return true; cur = draft.bones.find(q => q.id === cur.parent); } return false; }
    async function save() {
      const w = await CharRig.saveItem(FILE_S, draft); saved = JSON.stringify(draft); params.isNew = false;
      for (const sl of draft.slots) if (sl.kind !== 'face' && sl.file && !CharRig.getItems(sl.file).length) { /* creating an empty parts list is enough: it is filled in the part editor */ }
      A.toast('Saved "' + draft.name + '"' + (w === 'file' ? ' → data/' + FILE_S : ' (browser storage — ⬇ Export or run tools/devserver.py)'), 3500); fill(true);
    }
    scr.enter = () => {
      S.ui.leftCol.style.display = 'none'; S.ui.rightTitle.textContent = 'Skeleton';
      A.clearPreview(); const vp = A.ensureViewport(); const v = draft.view || { y: 0.85, d: 3.5 }; vp.target = [0, v.y, 0]; vp.dist = v.d; vp.auto = false;
      panel = new Panel(S.ui.right); fill(false); redrawGfx();
      A.setHints([['cross', 'Edit / pick'], ['↑↓', 'Row'], ['←→', 'Change value'], ['square', 'Step size'], ['circle', 'Back']]);
      S.ui.info.textContent = 'Blue dots = bone pivots, grey lines = parent links, pink = sockets, yellow = selection';
    };
    scr.exit = () => { if (gfx && S.vp) S.vp.group.remove(gfx); gfx = null; };
    scr.onAction = (a) => {
      if (a === 'up' || a === 'down') return panel.move(a) || true;
      if (a === 'left' || a === 'right') return panel.adjust(a) || true;
      if (a === 'cross') { panel.activate(); return true; }
      if (a === 'square') { S.step = A.STEPS[(A.STEPS.indexOf(S.step) + 1) % A.STEPS.length]; A.toast('Step size ' + S.step); return true; }
      if (a === 'l2') { A.zoom(1.12); return true; } if (a === 'r2') { A.zoom(0.89); return true; }
      if (a === 'circle') {
        if (!dirty()) { A.back(); return true; }
        A.menuModal('Unsaved changes', [{ key: 'cross', label: 'Save & leave', run: async () => { await save(); A.back(); } }, { key: 'square', label: 'Discard', danger: true, run: () => A.back() }, { key: 'circle', label: 'Keep editing' }]);
        return true;
      }
      return false;
    };
    return scr;
  });
})();
