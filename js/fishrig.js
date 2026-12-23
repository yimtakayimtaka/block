'use strict';

/* FishRig - a reusable fish skeleton.  One skeleton (data/fishrig.json, "basic") makes fish of any size and colour:
 *
 *      lipU                    spine (head -> tail):  head - body1 - root - body2 - body3 - tail1 - tail2 - tailfin
 *   head ---- jaw - lipL       mouth:  jaw (hinge behind the lower lip) + lipU / lipL,  fins: dorsal, anal, pectL, pectR, tailfin
 *
 * Bones are nested THREE.Group objects, so a rotation on one bone bends everything behind it: FishRig.animate() sends a sine wave down the
 * spine (small at the head, big at the tail) so the fish swims and bends like a real one, opens / closes the jaw and lips, and flaps the pectoral fins.
 *
 * Size model: bone offsets and shape sizes are fractions of [length unit, height, width] where
 *   length unit = spec.length / skeleton.span,  height = spec.height,  width = spec.width      (shape.unit 'L' = all three axes use the length unit)
 * so the same skeleton gives a thin minnow or a deep, wide carp just by changing three numbers.
 *
 *   spec = { skeleton:'basic', length:0.5, height:0.16, width:0.11, colors:{ body, belly, fin, lip, eye, pupil },
 *            extra:[ { bone:'body2', kind:'ellipsoid', pos:[0,.4,0], size:[.2,.2,.5], color:'#fff' } ] }     (extra = markings / whiskers / spots)
 *   const f = FishRig.build(spec);  scene.add(f.group);  FishRig.animate(f, time, { swim:1, gape:0..1 });
 *   skeleton shape:  { span, bones:[{id,parent,at:[x,y,z]}], shapes:[{bone,kind:'ellipsoid'|'cone'|'fin',fin:'tail'|'dorsal'|'anal'|'pect',pos,size,rot,color:'body'|'belly'|'fin'|'lip'|'eye'|'pupil'|'#hex'}],
 *                      swim:{ weights:{ boneId: 0..1 bend weight }, order:[boneIds head->tail], ... } }                                              */
window.FishRig = (() => {
  const FILE = 'fishrig.json';
  const SKELETONS = {
    basic: {
      name: 'Basic fish', span: 1.2,
      bones: [
        { id: 'root', parent: null, at: [0, 0, 0] },
        { id: 'body1', parent: 'root', at: [0.16, 0, 0] },
        { id: 'head', parent: 'body1', at: [0.2, 0.01, 0] },
        { id: 'jaw', parent: 'head', at: [0.05, -0.07, 0] },
        { id: 'lipU', parent: 'head', at: [0.2, -0.03, 0] },
        { id: 'lipL', parent: 'jaw', at: [0.14, 0, 0] },
        { id: 'body2', parent: 'root', at: [-0.16, 0, 0] },
        { id: 'body3', parent: 'body2', at: [-0.18, 0, 0] },
        { id: 'tail1', parent: 'body3', at: [-0.16, 0, 0] },
        { id: 'tail2', parent: 'tail1', at: [-0.12, 0, 0] },
        { id: 'tailfin', parent: 'tail2', at: [-0.08, 0, 0] },
        { id: 'dorsal', parent: 'body1', at: [-0.02, 0.4, 0] },
        { id: 'anal', parent: 'body3', at: [0.02, -0.3, 0] },
        { id: 'pectL', parent: 'body1', at: [0.05, -0.2, 0.36] },
        { id: 'pectR', parent: 'body1', at: [0.05, -0.2, -0.36] },
      ],
      shapes: [
        { bone: 'body1', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.4, 1, 1], color: 'body' },
        { bone: 'body1', kind: 'ellipsoid', pos: [0, -0.2, 0], size: [0.36, 0.6, 0.92], color: 'belly' },
        { bone: 'head', kind: 'ellipsoid', pos: [0.02, 0, 0], size: [0.32, 0.9, 0.84], color: 'body' },
        { bone: 'head', kind: 'ellipsoid', pos: [0.12, -0.04, 0], size: [0.2, 0.55, 0.6], color: 'body' },
        { bone: 'head', kind: 'ellipsoid', pos: [0.06, 0.18, 0.36], size: [0.035, 0.035, 0.035], unit: 'L', color: 'eye' },
        { bone: 'head', kind: 'ellipsoid', pos: [0.06, 0.18, -0.36], size: [0.035, 0.035, 0.035], unit: 'L', color: 'eye' },
        { bone: 'head', kind: 'ellipsoid', pos: [0.075, 0.18, 0.41], size: [0.02, 0.02, 0.02], unit: 'L', color: 'pupil' },
        { bone: 'head', kind: 'ellipsoid', pos: [0.075, 0.18, -0.41], size: [0.02, 0.02, 0.02], unit: 'L', color: 'pupil' },
        { bone: 'jaw', kind: 'ellipsoid', pos: [0.07, 0, 0], size: [0.2, 0.22, 0.55], color: 'belly' },
        { bone: 'lipU', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.07, 0.14, 0.5], color: 'lip' },
        { bone: 'lipL', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.06, 0.12, 0.44], color: 'lip' },
        { bone: 'body2', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.4, 0.92, 0.86], color: 'body' },
        { bone: 'body2', kind: 'ellipsoid', pos: [0, -0.2, 0], size: [0.36, 0.55, 0.8], color: 'belly' },
        { bone: 'body3', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.4, 0.62, 0.56], color: 'body' },
        { bone: 'tail1', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.3, 0.38, 0.32], color: 'body' },
        { bone: 'tail2', kind: 'ellipsoid', pos: [0, 0, 0], size: [0.24, 0.26, 0.22], color: 'body' },
        { bone: 'tailfin', kind: 'fin', fin: 'tail', pos: [0, 0, 0], size: [0.22, 1.15, 1], color: 'fin' },
        { bone: 'dorsal', kind: 'fin', fin: 'dorsal', pos: [0, 0, 0], size: [0.3, 0.5, 1], color: 'fin' },
        { bone: 'anal', kind: 'fin', fin: 'anal', pos: [0, 0, 0], size: [0.16, 0.3, 1], color: 'fin' },
        { bone: 'pectL', kind: 'fin', fin: 'pect', pos: [0, 0, 0], size: [0.14, 0.8, 1], rot: [1.25, 0, 0], color: 'fin' },
        { bone: 'pectR', kind: 'fin', fin: 'pect', pos: [0, 0, 0], size: [0.14, 0.8, 1], rot: [-1.25, 0, 0], color: 'fin' },
      ],
      swim: {
        order: ['head', 'body1', 'root', 'body2', 'body3', 'tail1', 'tail2', 'tailfin'],
        weights: { head: 0.1, body1: 0.1, root: 0.12, body2: 0.22, body3: 0.38, tail1: 0.6, tail2: 0.8, tailfin: 0.9 },
        wave: 0.95, amp: 0.42, rate: 7,
      },
    },
  };
  const DEFAULT_COLORS = { body: '#8aa0b4', belly: '#e5edf3', fin: '#6f8397', lip: '#c98a8a', eye: '#ffffff', pupil: '#111111' };

  let table = { skeletons: JSON.parse(JSON.stringify(SKELETONS)) };
  async function load() {
    let d = null;
    try { const r = await fetch('data/' + FILE, { cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { /* file:// */ }
    if (!d && window.FISHRIG_FALLBACK) d = window.FISHRIG_FALLBACK;
    try { const ov = JSON.parse(localStorage.getItem('bf_fishrig_v1') || 'null'); if (ov && ov.skeletons) d = ov; } catch (e) { /* ignore */ }
    if (d && d.skeletons) table = d;
    return table;
  }
  // write data/fishrig.json when the dev server is running, otherwise keep an overlay in browser storage
  async function save() {
    let ok = false; table.version = table.version || 1;
    try { const r = await fetch('data/' + FILE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(table, null, 2) }); ok = r.ok; } catch (e) { ok = false; }
    if (!ok) { try { localStorage.setItem('bf_fishrig_v1', JSON.stringify(table)); } catch (e) { /* ignore */ } }
    return ok ? 'file' : 'browser';
  }
  function exportFile() { try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(table, null, 2)], { type: 'application/json' })); a.download = FILE; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); } catch (e) { /* ignore */ } }
  const skeletons = () => table.skeletons;
  const defaults = () => JSON.parse(JSON.stringify(SKELETONS));

  // ------------------------------------------------------------------ geometry (shared, never disposed)
  const geoCache = {}, matCache = {};
  function shared(key, make) { if (!geoCache[key]) { const g = make(); g.userData = g.userData || {}; g.userData.shared = true; geoCache[key] = g; } return geoCache[key]; }
  const FIN_POINTS = {
    tail: [[0, 0], [-0.55, 0.5], [-1, 0.5], [-0.72, 0], [-1, -0.5], [-0.55, -0.5]],
    dorsal: [[0.5, 0], [-0.5, 0], [-0.3, 0.7], [0.1, 1]],
    anal: [[0.5, 0], [-0.5, 0], [-0.2, -1]],
    pect: [[0, 0], [-0.9, 0.5], [-0.6, -0.2], [-0.2, -0.45]],
  };
  function geometry(kind, fin) {
    if (kind === 'fin') {
      const pts = FIN_POINTS[fin] || FIN_POINTS.tail;
      return shared('fin:' + fin, () => { const sh = new THREE.Shape(); pts.forEach((p, i) => (i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]))); sh.closePath(); return new THREE.ShapeGeometry(sh); });
    }
    if (kind === 'cone') return shared('cone', () => new THREE.ConeGeometry(0.5, 1, 8));
    return shared('sphere', () => new THREE.SphereGeometry(0.5, 12, 9));
  }
  function material(color, fin) {
    const k = color + (fin ? ':d' : '');
    if (!matCache[k]) matCache[k] = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), side: fin ? THREE.DoubleSide : THREE.FrontSide });
    return matCache[k];
  }

  // ------------------------------------------------------------------ build
  function build(spec) {
    spec = spec || {};
    const sk = table.skeletons[spec.skeleton || 'basic'] || table.skeletons.basic || SKELETONS.basic;
    const L = Math.max(0.02, +spec.length || 0.5), H = Math.max(0.01, +spec.height || L * 0.3), W = Math.max(0.01, +spec.width || L * 0.2);
    const lu = L / (sk.span || 1.2), colors = Object.assign({}, DEFAULT_COLORS, spec.colors || {});
    const colorOf = (c) => colors[c] || c || colors.body;
    const group = new THREE.Group(), bones = {};
    for (const b of sk.bones) {
      const o = new THREE.Group(); o.name = b.id; o.position.set(b.at[0] * lu, b.at[1] * H, b.at[2] * W); o.userData.rest = { x: o.position.x, y: o.position.y, z: o.position.z };
      bones[b.id] = o; (b.parent && bones[b.parent] ? bones[b.parent] : group).add(o);
    }
    const addShape = (sh) => {
      const bone = bones[sh.bone]; if (!bone) return;
      const m = new THREE.Mesh(geometry(sh.kind, sh.fin), material(colorOf(sh.color), sh.kind === 'fin'));
      const unitL = sh.unit === 'L';
      m.position.set(sh.pos[0] * lu, sh.pos[1] * H, sh.pos[2] * W);
      m.scale.set(sh.size[0] * (unitL ? L : lu), sh.size[1] * (unitL ? L : H), sh.size[2] * (unitL ? L : W));
      if (sh.rot) m.rotation.set(sh.rot[0] || 0, sh.rot[1] || 0, sh.rot[2] || 0);
      bone.add(m);
    };
    for (const sh of sk.shapes) addShape(sh);
    for (const sh of (spec.extra || [])) addShape(Object.assign({ kind: 'ellipsoid', pos: [0, 0, 0], size: [0.1, 0.1, 0.1] }, sh));
    return { group, bones, spec, skeleton: sk, t: 0, length: L, phase: Math.random() * 6.28 };
  }

  // ------------------------------------------------------------------ animation
  // opt: { swim: 0..2 (tail-beat speed + bend, 0 = still), gape: 0..1 mouth open, flap: pectoral fin flap, turn: -1..1 bends the whole body to one side }
  function animate(f, dt, opt) {
    opt = opt || {}; f.t += dt || 0;
    const sk = f.skeleton, sw = sk.swim || {}, order = sw.order || [], w = sw.weights || {};
    const sp = opt.swim == null ? 1 : opt.swim, ph = f.t * (sw.rate || 7) * (0.35 + sp * 0.65) + f.phase, amp = (sw.amp || 0.4) * sp, turn = opt.turn || 0;
    order.forEach((id, i) => {
      const b = f.bones[id]; if (!b) return;
      b.rotation.y = (Math.sin(ph - i * (sw.wave || 0.95)) * amp + turn * 0.35) * (w[id] == null ? 0.3 : w[id]) * (id === 'head' ? -0.6 : 1);
    });
    const gape = clamp01(opt.gape == null ? 0.12 + 0.1 * Math.sin(f.t * 3) : opt.gape);
    if (f.bones.jaw) f.bones.jaw.rotation.z = -gape * 0.7;
    if (f.bones.lipU) f.bones.lipU.rotation.z = gape * 0.3;
    if (f.bones.lipL) f.bones.lipL.rotation.z = -gape * 0.25;
    const fl = (opt.flap == null ? 0.5 : opt.flap) * Math.sin(f.t * 5 + 1);
    if (f.bones.pectL) f.bones.pectL.rotation.x = 0.25 * fl; if (f.bones.pectR) f.bones.pectR.rotation.x = -0.25 * fl;
    if (f.bones.tailfin) f.bones.tailfin.rotation.z = Math.sin(ph - 8 * (sw.wave || 0.95)) * 0.05 * sp;
    if (f.bones.dorsal) f.bones.dorsal.rotation.z = Math.sin(f.t * 2) * 0.03;
  }
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // a fish swimming round a point (used while it is on the line): sets the group's position / heading and animates it
  function circle(f, dt, cx, cy, cz, radius, speed, opt) {
    f.ang = (f.ang || 0) + speed * dt;
    const x = cx + Math.cos(f.ang) * radius, z = cz + Math.sin(f.ang) * radius;
    f.group.position.set(x, cy + Math.sin(f.t * 1.7) * 0.04, z);
    const sg = speed >= 0 ? 1 : -1, tx = -Math.sin(f.ang) * sg, tz = Math.cos(f.ang) * sg;
    f.group.rotation.y = Math.atan2(-tz, tx);
    animate(f, dt, Object.assign({ turn: speed >= 0 ? 1 : -1 }, opt));
  }
  // scale a group so its longest side is `size` and centre it on its own origin (for the catch display / editor preview)
  function fit(g, size) {
    const box = new THREE.Box3().setFromObject(g), v = new THREE.Vector3(); box.getSize(v);
    const m = Math.max(v.x, v.y, v.z); if (!(m > 1e-5)) return g;
    const k = size / m; g.scale.multiplyScalar(k);
    const c = new THREE.Vector3(); box.getCenter(c); g.position.sub(c.multiplyScalar(k)); return g;
  }

  return { load, save, exportFile, skeletons, defaults, build, animate, circle, fit, FILE, DEFAULT_COLORS };
})();
