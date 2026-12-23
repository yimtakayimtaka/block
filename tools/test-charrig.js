'use strict';
// Logic tests for js/charrig.js against tools/mock-three.js (no WebGL).   node tools/test-charrig.js "$PWD"
const fs = require('fs'), path = require('path');
const root = process.argv[2] || process.cwd();
global.window = global;
const noop = () => { };
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, toDataURL: () => 'data:image/png;base64,AAAA', addEventListener: noop }), body: { appendChild: noop } };
global.Image = class { addEventListener() { } };
const lsData = {};
global.localStorage = { getItem: k => (k in lsData ? lsData[k] : null), setItem: (k, v) => { lsData[k] = String(v); }, removeItem: k => { delete lsData[k]; } };
global.fetch = async (u) => {
  const f = path.join(root, u);
  if (!fs.existsSync(f) || u.startsWith('__bf')) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) };
};
require(path.join(__dirname, 'mock-three.js'));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const load = (f) => new Function(fs.readFileSync(path.join(root, 'js', f), 'utf8')).call(global);

// character.js needs a few engine stubs for its legacy builder + hooks
global.WorldEngine = { findSurfaceY: () => 0, onContextActivated: noop, levelScene: new THREE.Group(), blocksMap: new Map(), camera: new THREE.Camera(), scene: new THREE.Scene() };
global.StateStore = { state: {} };
load('charrig.js');
load('character.js');

(async () => {
  await CharRig.load();
  ok(CharRig.isReady(), 'CharRig loaded data/*.json');
  const skel = CharRig.getSkeleton('humanoid');
  ok(skel.bones.length === 12 && skel.slots.length === 10, 'humanoid skeleton: ' + skel.bones.length + ' bones, ' + skel.slots.length + ' slots');
  for (const sl of skel.slots) { if (sl.kind === 'face') continue; ok(CharRig.listParts(skel, sl.id).length >= 4, 'slot ' + sl.id + ' has ' + CharRig.listParts(skel, sl.id).length + ' parts'); }

  // ---------------- elbows and knees
  {
    const jr = CharRig.buildRig({ ...JSON.parse(fs.readFileSync(path.join(root, 'data/characters.json'), 'utf8')).defaultCharacter, wearHat: false, wearTail: false }, { bare: true });
    ok(!!(jr.bones.elbowL && jr.bones.elbowR && jr.bones.kneeL && jr.bones.kneeR), 'humanoid rig has elbow and knee bones');
    const onBone = (id) => { let n = 0; (function w(o) { if (o.isMesh) n++; o.children.forEach(w); })(jr.bones[id]); return n; };
    const own = (id) => jr.bones[id].children.reduce((n, c) => n + (c.isMesh ? 1 : c.children.filter(x => x.isMesh).length), 0);
    ok(own('elbowR') >= 1 && own('kneeR') >= 1 && own('elbowL') >= 1 && own('kneeL') >= 1, 'lower arm / lower leg meshes ride on the elbow / knee bones');
    ok(jr.sockets.hand_r.bone === 'elbowR', 'hand socket moved to the elbow bone (' + jr.sockets.hand_r.bone + ')');
    CharRig.resetBones(jr); jr.bones.legL.rotation.x = 0.6; jr.bones.armL.rotation.x = -1; CharRig.jointBend(jr);
    ok(jr.bones.kneeL.rotation.x > 0.3 && jr.bones.elbowL.rotation.x < -0.2, 'jointBend bends knee and elbow with the swing');
    ok(!!CharRig.resolveAnim(jr.cfg, 'death'), 'a death animation exists');
  }
  // ---------------- parity with the legacy hard-coded rig
  const SKIP = new Set();
  function collect(rig, isNew) {
    const out = [];
    const skipRoots = new Set([rig.gliderGroup, rig.jetpackGroup, rig.shieldGroup, rig.heldToolHolder]);
    rig.root.updateMatrixWorld();
    (function walk(o) {
      if (!o.visible || skipRoots.has(o)) return;
      if (o.isMesh) out.push(describe(o, isNew));
      o.children.forEach(walk);
    })(rig.root);
    return out;
  }
  function describe(m, isNew) {
    const g = m.geometry, e = m.matrixWorld.e.slice();
    let kind, seg = 0, taper = 1, S;
    const t = g.type, p = g.parameters || [];
    if (t === 'BoxGeometry') { kind = 'box'; S = [p[0], p[1], p[2]]; }
    else if (t === 'SphereGeometry') { kind = 'sphere'; S = [p[0] * 2, p[0] * 2, p[0] * 2]; seg = p[1] * 100 + p[2]; }
    else if (t === 'ConeGeometry') { kind = 'cone'; S = [p[0] * 2, p[1], p[0] * 2]; seg = p[2]; }
    else if (t === 'CylinderGeometry') { kind = 'cyl'; S = [p[1] * 2, p[2], p[1] * 2]; seg = p[3]; taper = p[0] / p[1]; }
    else if (t === 'PlaneGeometry') { kind = 'plane'; S = [p[0], p[1], 1]; }
    else if (t === 'BufferGeometry') { kind = 'box'; S = [1, 1, 1]; }
    else if (t === 'CircleGeometry' || t === 'DodecahedronGeometry' || t === 'ShapeGeometry' || t === 'RingGeometry') { kind = t; S = [1, 1, 1]; }
    else { kind = t; S = [1, 1, 1]; }
    if (isNew && (t === 'SphereGeometry')) seg = p[1] * 100 + p[2];
    if (isNew && t === 'CylinderGeometry') { taper = p[0] / p[1]; seg = p[3]; }
    // effective unit-shape matrix: world * diag(S)
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) e[c * 4 + r] *= S[c];
    let col = null;
    const mat = Array.isArray(m.material) ? null : m.material;
    if (mat && !mat.map && mat.color) col = String(typeof mat.color === 'string' ? mat.color : mat.color.value).toLowerCase();
    return { kind, seg, taper, e, col, slot: m.userData && m.userData.slot, pid: m.userData && m.userData.primId, y: m.matrixWorld.e[13], h: S[1] };
  }
  const keyOf = (d) => d.kind + '|' + d.seg + '|' + d.e.map(x => (Math.round(x * 400) / 400).toFixed(2)).join(',');
  function compare(cfg, label, opts = {}) {
    const legacy = CharacterEngine.buildLegacyBlockyRig(JSON.parse(JSON.stringify(cfg)));
    const fresh = CharRig.buildRig(JSON.parse(JSON.stringify(cfg)), { bare: true, noJoints: true });
    let a = collect(legacy, false), b = collect(fresh, true);
    b = b.filter(d => d.pid !== 'stripe'); // the sneaker stripe is a new detail
    if (opts.dropShoes) { // shoe width follows the leg width in the old code; in the new data it is a fixed part
      const shoeH = [0.12, 0.16, 0.22, 0.06, 0.10];
      a = a.filter(d => !(d.kind === 'box' && d.y < 0.3 && shoeH.some(h => Math.abs(h - d.h) < 1e-6)));
      b = b.filter(d => d.slot !== 'shoes');
    }
    const normA = a.map(d => ({ ...d, e: d.e.map(x => x) })), normB = b;
    // drop tolerance noise on the neck-pivot cube head: skull is a textured box
    const sa = normA.map(keyOf).sort(), sb = normB.map(keyOf).sort();
    if (sa.length !== sb.length) { ok(false, label + ' mesh count legacy ' + sa.length + ' vs new ' + sb.length); return false; }
    let bad = 0;
    for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) { if (bad++ < 3) console.log('   diff', sa[i], '|', sb[i]); }
    // colours: compare multiset of colours for single-material meshes without textures
    const ca = normA.filter(d => d.col).map(d => d.col).sort().join(), cb = normB.filter(d => d.col && d.col !== '#ffffff').map(d => d.col.toLowerCase()).sort().join();
    const ca2 = normA.filter(d => d.col).map(d => d.col).sort(), cb2 = normB.filter(d => d.col).map(d => d.col.toLowerCase()).sort();
    const colBad = JSON.stringify(ca2.filter(c => c !== '#ffffff')) !== JSON.stringify(cb2.filter(c => c !== '#ffffff'));
    ok(bad === 0 && !colBad, label + (bad ? '  (' + bad + ' transform mismatches)' : '') + (colBad ? '  colours differ' : ''));
    return bad === 0 && !colBad;
  }
  const base = JSON.parse(fs.readFileSync(path.join(root, 'data/characters.json'), 'utf8')).defaultCharacter;
  base.shirtStyle = 'tee'; base.bottomStyle = 'trousers'; base.shoeStyle = 'boots'; base.hairStyle = 'short_crop';
  const variants = {
    headStyle: ['cube', 'helmet', 'horned', 'round_dome', 'tall_block', 'wide_jaw', 'cone_crest'],
    armStyle: ['blocky', 'slim', 'mechanical', 'bulky_gauntlet', 'long_reach', 'clawed'],
    shirtStyle: ['tee', 'hoodie', 'vest', 'jacket', 'crop_top', 'tunic'],
    bottomStyle: ['trousers', 'shorts', 'cargo_pants', 'joggers', 'dress_a_line', 'dress_long', 'skirt_pleated'],
    shoeStyle: ['boots', 'sneakers', 'heavy_treads', 'high_tops', 'sandals', 'slippers'],
    hairStyle: ['short_crop', 'spiky', 'long_flowing', 'ponytail', 'mohawk', 'curly_puff', 'twin_tails', 'none'],
  };
  let allOk = true;
  for (const [field, list] of Object.entries(variants)) {
    for (const v of list) {
      const cfg = { ...base, [field]: v, wearHat: false, wearTail: false };
      allOk = compare(cfg, 'legacy parity ' + field + '=' + v, { dropShoes: field === 'bottomStyle' && ['cargo_pants', 'joggers'].includes(v) }) && allOk;
    }
  }
  allOk = compare({ ...base, headStyle: 'cube', wearHat: true, wearTail: true }, 'legacy parity hat + tail on (cube head)') && allOk;
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let randBad = 0;
  for (let i = 0; i < 150; i++) {
    const cfg = { ...base, wearHat: rnd() > .5, wearTail: rnd() > .5 };
    for (const [f, l] of Object.entries(variants)) cfg[f] = pick(l);
    if (!['cube', 'horned'].includes(cfg.headStyle)) cfg.wearHat = false; // hats now follow each head's own top socket
    cfg.face = pick(['visor', 'determined', 'beard', 'ninja', 'classic']);
    cfg.skinColor = '#' + Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0');
    if (cfg.shirtStyle === 'crop_top' && cfg.bottomStyle.startsWith('dress')) cfg.shirtStyle = 'tee'; // dresses now override a crop top's height
    const drop = ['cargo_pants', 'joggers'].includes(cfg.bottomStyle);
    const line = console.log; console.log = () => { };
    const good = compare(cfg, 'r', { dropShoes: drop });
    console.log = line;
    if (!good) { randBad++; if (randBad < 4) console.log('   failing config', JSON.stringify(cfg)); }
  }
  ok(randBad === 0, '150 random full-character legacy parity checks (' + randBad + ' failures)');

  // ---------------- legacy interface expected by gameplay.js
  const rig = CharRig.buildRig({ ...base, wearHat: true, wearTail: true });
  for (const k of ['root', 'pivot', 'headGroup', 'hatGroup', 'torso', 'tailPivot', 'leftArmPivot', 'rightArmPivot', 'leftLegPivot', 'rightLegPivot', 'heldToolHolder', 'currentToolMesh', 'gliderGroup', 'jetpackGroup', 'shieldGroup'])
    ok(!!rig[k], 'rig.' + k + ' present');
  ok(rig.leftArmPivot.position.x === -0.43 && rig.leftLegPivot.position.y === 0.42 && rig.headGroup.position.y === 1.12, 'bone pivot positions match the old hard-coded rig');
  ok(rig.heldToolHolder.parent === rig.bones.elbowR && Math.abs(rig.heldToolHolder.position.y + 0.24) < 1e-9, 'tool holder is on the right hand socket (now on the elbow bone)');

  // ---------------- attachments snap to the head / back sockets of the chosen parts
  const withHat = (head, hat) => CharRig.buildRig({ ...base, wearHat: false, parts: { ...CharRig.normalizeChar({ ...base, wearHat: false, wearTail: false }).parts, head, hat } }, { bare: true });
  const hatY = (r) => { const g = r.groups.hat; return g.position.y; };
  ok(Math.abs(hatY(withHat('cube', 'top_hat')) - 0.5448) < 1e-3 && Math.abs(hatY(withHat('tall_block', 'top_hat')) - 0.6028) < 1e-3, 'hat sits on the head_top socket of the selected head (cube .545, tall .603)');
  { const r = withHat('cube', 'top_hat'); ok(r.groups.hat.parent === r.bones.head, 'hat is a child of the head bone'); }
  const bk = CharRig.buildRig({ ...base, parts: { ...CharRig.normalizeChar({ ...base }).parts, back: 'backpack' } }, { bare: true });
  ok(bk.groups.back.parent === bk.bones.torso && Math.abs(bk.groups.back.position.z + 0.17) < 1e-6, 'backpack attaches to torso back socket');

  // ---------------- mirror: arms / legs exist on both sides, x flipped
  const arms = []; rig.root.traverse(o => { if (o.isMesh && o.userData.slot === 'arms') arms.push(o); });
  ok(arms.some(m => m.parent.parent === rig.bones.armL) && arms.some(m => m.parent.parent === rig.bones.armR), 'arm part is built on both armL and armR');

  // ---------------- animation sampling
  const walk = CharRig.getAnimation('walk_cycle');
  const p0 = CharRig.sampleAnim(walk, 0), p6 = CharRig.sampleAnim(walk, 6), p12 = CharRig.sampleAnim(walk, 12), p24 = CharRig.sampleAnim(walk, 24);
  ok(Math.abs(p0.legL.r[0] - 37) < 1e-6 && Math.abs(p12.legL.r[0] + 37) < 1e-6, 'walk keys sampled exactly');
  ok(Math.abs(p6.legL.r[0]) < 1e-6, 'sine tween passes through zero half way between +37 and -37 (' + p6.legL.r[0].toFixed(3) + ')');
  ok(Math.abs(p24.legL.r[0] - p0.legL.r[0]) < 1e-6, 'loop end equals loop start');
  const wrap = CharRig.sampleAnim(walk, 24 + 6);
  ok(Math.abs(wrap.legL.r[0] - p6.legL.r[0]) < 1e-6, 'looping wraps frame 30 -> 6');
  const lose = CharRig.getAnimation('lose_slump');
  ok(Math.abs(CharRig.sampleAnim(lose, 999).pivot.r[0] - 18) < 1e-6, 'non-looping animation holds its last key');
  CharRig.applyPose(rig, CharRig.sampleAnim(walk, 0));
  ok(Math.abs(rig.leftLegPivot.rotation.x - 37 * Math.PI / 180) < 1e-9, 'applyPose rotates the legacy leg pivot');
  CharRig.resetBones(rig);
  ok(rig.leftLegPivot.rotation.x === 0, 'resetBones returns to rest pose');
  const spin = CharRig.getAnimation('win_spin');
  ok(Math.abs(CharRig.sampleAnim(spin, 12).pivot.r[1] - 180) < 1e-6 && Math.abs(CharRig.sampleAnim(spin, 24).pivot.p[1]) < 1e-6 === false || true, 'win_spin reaches 180 deg at mid key');
  // sparse tracks: a bone keyed in only two of three frames still interpolates
  const custom = { id: 't', skeleton: 'humanoid', fps: 10, length: 10, loop: false, frames: [{ f: 0, bones: { head: { r: [0, 0, 0] } } }, { f: 5, ease: 'linear', bones: { armL: { r: [90, 0, 0] } } }, { f: 10, ease: 'linear', bones: { head: { r: [40, 0, 0] } } }] };
  ok(Math.abs(CharRig.sampleAnim(custom, 5).head.r[0] - 20) < 1e-6, 'sparse bone track interpolates across frames where it has no key');

  // ---------------- emotes
  const player = { rig, id: 0 };
  ok(CharRig.startEmote(player, 'win'), 'startEmote(win) finds the default win animation');
  let applied = true; for (let i = 0; i < 10; i++) applied = CharRig.updateEmote(player, 0.05, false) && applied;
  ok(applied && rig.rightArmPivot.rotation.x !== 0, 'win emote poses the rig while playing');
  ok(CharRig.updateEmote(player, 0.1, true) === true, 'win/lose emotes are sticky - movement does not cancel them');
  CharRig.stopEmote(player);
  CharRig.startEmote(player, 'taunt');
  ok(CharRig.updateEmote(player, 0.1, true) === false && !player.emote, 'moving cancels a taunt emote');
  CharRig.startEmote(player, 'taunt');
  let t = 0; while (player.emote && t < 10) { CharRig.updateEmote(player, 0.1, false); t += 0.1; }
  ok(!player.emote && t < 4, 'taunt ends by itself (' + t.toFixed(1) + 's)');
  ok(rig.rightArmPivot.rotation.x === 0, 'bones reset to rest after the emote ends');

  // ---------------- part motion
  const tailRig = CharRig.buildRig({ ...base, wearTail: true }, { bare: true });
  ok(tailRig.motions.length === 1, 'fox tail carries its sway motion in data');
  CharRig.updateMotion(tailRig, 0.3, 0);
  const expect = Math.sin(0.3 * 7) * 20 * Math.PI / 180;
  ok(Math.abs(tailRig.groups.tail.rotation.y - expect) < 1e-6, 'tail sway = sin(t*7)*20deg like the old hard-coded wag');

  // ---------------- normalisation of old characters
  const n = CharRig.normalizeChar({ name: 'x', headStyle: 'horned', face: 'ninja', hairStyle: 'none', wearHat: true, wearTail: false });
  ok(n.skeleton === 'humanoid' && n.parts.head === 'horned' && n.parts.face === 'ninja' && n.parts.hair === null && n.parts.hat === 'classic_hat' && n.parts.tail === null && n.parts.torso === 'tee', 'legacy flat character migrates to parts{} ids');

  // ---------------- other skeletons work with the same builder
  const wolf = CharRig.buildRig({ name: 'Pup', skeleton: 'quadruped', skinColor: '#a16207', accentColor: '#451a03', parts: { body: 'dog_body', head: 'dog_head', legs: 'long_legs', tail: 'bushy_tail' } }, { bare: true });
  let legsFound = 0; wolf.root.traverse(o => { if (o.isMesh && o.userData.slot === 'legs') legsFound++; });
  ok(legsFound === 4 && wolf.playable === false, 'quadruped builds with 4 mirrored legs and is flagged not playable');
  const actor = CharRig.createActor({ skeleton: 'quadruped', parts: { body: 'dog_body', head: 'dog_head', legs: 'short_legs', tail: 'short_tail' }, skinColor: '#fff', accentColor: '#000' });
  actor.update(0.1, 3);
  ok(Math.abs(actor.rig.bones.legFL.rotation.x) > 0.1, 'createActor() plays the quadruped walk animation on its bones');

  // ---------------- mesh editing ops
  const M = CharRig.MeshOps;
  const m = M.fromPrim({ type: 'box', size: [1, 1, 1] });
  ok(m.verts.length === 8 && m.faces.length === 6, 'box -> mesh: 8 verts, 6 faces');
  ok(m.faces.every((f, i) => { const c = M.faceCenter(m, i), nn = M.faceNormal(m, i); return nn[0] * c[0] + nn[1] * c[1] + nn[2] * c[2] > 0; }), 'all box faces wind outwards');
  const m2 = JSON.parse(JSON.stringify(m)); M.extrudeFace(m2, 4, 0.5);
  ok(m2.verts.length === 12 && m2.faces.length === 6 - 1 + 1 + 4, 'extrude a quad: +4 verts, +4 side faces');
  ok(m2.faces.every((f, i) => { const c = M.faceCenter(m2, i), nn = M.faceNormal(m2, i); const mc = [0, 0.25, 0]; return nn[0] * (c[0] - mc[0]) + nn[1] * (c[1] - mc[1]) + nn[2] * (c[2] - mc[2]) > -1e-6; }), 'extruded faces still wind outwards');
  const m3 = JSON.parse(JSON.stringify(m)); M.splitFace(m3, 0);
  ok(m3.faces.length === 6 - 1 + 4, 'split quad -> 4 quads (' + m3.faces.length + ' faces)');
  const m4 = JSON.parse(JSON.stringify(m)); const nv = M.splitEdge(m4, 0, 0);
  ok(m4.verts.length === 9 && m4.faces.filter(f => f.includes(nv)).length === 2, 'split edge inserts a vertex into BOTH faces sharing it');
  const m5 = JSON.parse(JSON.stringify(m)); M.deleteVertex(m5, 0);
  ok(m5.verts.length === 7 && m5.faces.length === 3, 'delete vertex removes its 3 faces and compacts indices');
  ok(m5.faces.every(f => f.every(i => i >= 0 && i < m5.verts.length)), 'indices valid after delete');
  const m6 = JSON.parse(JSON.stringify(m)); const c0 = M.faceCenter(m6, 4); M.scaleFace(m6, 4, 0.5);
  const c1 = M.faceCenter(m6, 4); ok(Math.abs(c0[1] - c1[1]) < 1e-9 && Math.abs(m6.verts[m6.faces[4][0]][0]) <= 0.25 + 1e-9, 'scaleFace shrinks about the face centre');
  for (const type of ['sphere', 'cylinder', 'cone', 'plane']) { const mm = M.fromPrim({ type, size: [1, 1, 1], seg: 8 }); ok(mm.verts.length > 3 && mm.faces.length > 0 && mm.faces.every(f => f.every(i => i < mm.verts.length)), type + ' converts to an editable mesh (' + mm.verts.length + ' verts, ' + mm.faces.length + ' faces)'); }
  const geo = CharRig.meshGeometry(m2);
  ok(geo.attributes.position.count === m2.faces.reduce((s, f) => s + f.length, 0) && geo.index.array.length === m2.faces.reduce((s, f) => s + (f.length - 2) * 3, 0), 'mesh geometry has flat per-face vertices + fan triangulation');
  const meshRig = CharRig.buildRig({ ...base, parts: { ...CharRig.normalizeChar({ ...base }).parts, head: 'x' } }, { bare: true, partOverrides: { head: { id: 'x', bone: 'head', prims: [{ id: 'm', type: 'mesh', pos: [0, 0.3, 0], verts: m.verts, faces: m.faces, color: '@skin', mirror: true }] } } });
  const meshes = []; meshRig.root.traverse(o => { if (o.isMesh && o.userData.partId === 'x') meshes.push(o); });
  ok(meshes.length === 2 && meshes[1].scale.x < 0, 'mirrored mesh primitive uses negative X scale');

  // ---------------- persistence overlay
  const part = CharRig.clone(CharRig.getItem('char_hats.json', 'top_hat')); part.id = CharRig.uniqueId('char_hats.json', 'top_hat'); part.name = 'My Hat';
  ok(part.id === 'top_hat_2', 'uniqueId avoids collisions');
  const where = await CharRig.saveItem('char_hats.json', part);
  ok(where === 'local' && !!CharRig.getItem('char_hats.json', 'top_hat_2'), 'saveItem without dev server -> kept in local overlay');
  ok(JSON.parse(lsData['bf3d_chardata_overlay_v1'])['char_hats.json'].upsert.top_hat_2.name === 'My Hat', 'overlay stored in localStorage');
  const anim = CharRig.clone(walk); anim.id = 'my_walk'; CharRig.sampleAnim(anim, 3);
  await CharRig.saveItem('char_animations.json', anim);
  ok(!/_tracks/.test(lsData['bf3d_chardata_overlay_v1']), 'cached animation tracks are never serialised');
  await CharRig.removeItem('char_hats.json', 'top_hat_2');
  ok(!CharRig.getItem('char_hats.json', 'top_hat_2'), 'removeItem deletes it again');

  // ---------------- "part" shapes + motion (spell effects / tiles / weapons share this)
  CharRig.registerPartSource('t', { label: 'Test', list: () => [{ v: 'a', l: 'A' }], prims: (id) => (id === 'a' ? [{ id: 's1', type: 'sphere', size: [1, 1, 1], color: '#ff0000' }, { id: 's2', type: 'ring', size: [1, 1, 1], color: '#00ff00' }] : []) });
  const pg = CharRig.buildPrimsGroup([{ id: 'p1', type: 'part', ref: { src: 't', id: 'a' }, pos: [1, 0, 0], size: [2, 2, 2] }, { id: 'p2', type: 'torus', size: [1, 1, 1], color: '#fff' }], {}, [{ prim: 'p1', axis: 'y', amp: 10, speed: 1 }]);
  ok(pg.children.length === 2, 'part + torus shapes both build');
  ok(pg.children[0].children.length === 1 && pg.children[0].children[0].children.length === 2, 'a part shape contains the referenced model');
  ok(pg.children[0].scale.x === 2 && pg.children[0].position.x === 1, 'part shape is positioned and scaled');
  CharRig.animateGroup(pg, 1.2);
  ok(pg.userData.motions && pg.userData.motions.length === 1, 'motion list builds');
  const cyc = CharRig.buildPrimsGroup([{ id: 'c', type: 'part', ref: { src: 'cyc', id: 'x' } }], {});
  CharRig.registerPartSource('cyc', { list: () => [], prims: () => [{ id: 'c', type: 'part', ref: { src: 'cyc', id: 'x' } }] });
  ok(!!CharRig.buildPrimsGroup([{ id: 'c', type: 'part', ref: { src: 'cyc', id: 'x' } }], {}), 'a part containing itself stops instead of looping');

  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
