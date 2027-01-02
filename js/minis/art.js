// minis/art.js - 3D models for the mini games. Characters and animals come from CharRig / AnimalEngine, fish from FishRig.
(function () {
  'use strict';
  const M = () => window.MiniModel;
  const mats = new Map();
  const mat = (c) => { if (!mats.has(c)) mats.set(c, new THREE.MeshLambertMaterial({ color: c })); return mats.get(c); };
  function mesh(g, geo, c, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat(c)); m.position.set(x, y, z); g.add(m); return m; }
  const box = (g, w, h, d, c, x, y, z) => mesh(g, new THREE.BoxGeometry(w, h, d), c, x, y, z);
  const cyl = (g, r, h, c, x, y, z, r2 = r, seg = 16) => mesh(g, new THREE.CylinderGeometry(r, r2, h, seg), c, x, y, z);
  const ball = (g, r, c, x, y, z) => mesh(g, new THREE.SphereGeometry(r, 12, 10), c, x, y, z);
  const group = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); if (parent) parent.add(g); return g; };

  // a flat sign with writing on it (faces +z, does not turn)
  const plates = new Map();
  function plate(text, w, h, bg, fg) {
    const key = [text, w.toFixed(2), h.toFixed(2), bg, fg].join('|');   // packs are rebuilt often: make each label once
    if (!plates.has(key)) plates.set(key, drawPlate(text, w, h, bg, fg));
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), plates.get(key));
  }
  function drawPlate(text, w, h, bg, fg) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = Math.max(32, Math.round(256 * h / w));
    const c = cv.getContext('2d');
    c.fillStyle = bg; c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
    let size = Math.min(cv.height * 0.62, 96);
    do { c.font = '900 ' + size + 'px system-ui, sans-serif'; size -= 4; } while (c.measureText(text).width > cv.width - 16 && size > 14);
    c.fillText(text, cv.width / 2, cv.height / 2);
    return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv) });
  }
  // a floating label that always faces the camera
  function tag(text, colour) { return window.JobArt.label(text, colour); }

  // the barcode sits flat on the face the rules say it is on
  const TURN = { '+x': [0, Math.PI / 2], '-x': [0, -Math.PI / 2], '+y': [-Math.PI / 2, 0], '-y': [Math.PI / 2, 0], '+z': [0, 0], '-z': [0, Math.PI] };
  function barcode(g, p) {
    const f = M().FACE[p.code], [w, h, d] = p.size;
    const at = group(g, f[0] * (w / 2 + 0.004), f[1] * (h / 2 + 0.004), f[2] * (d / 2 + 0.004));
    at.rotation.x = TURN[p.code][0]; at.rotation.y = TURN[p.code][1];
    const fw = f[0] ? d : w, fh = f[1] ? d : h;
    const bw = Math.min(0.24, fw * 0.82), bh = Math.min(0.16, fh * 0.7);
    box(at, bw, bh, 0.008, '#ffffff', 0, 0, 0);
    let x = -bw * 0.42;
    for (const t of [2, 1, 1, 3, 1, 2, 1, 1, 2, 3, 1, 2]) {
      const tw = bw * 0.84 / 30 * t;
      box(at, tw * 0.75, bh * 0.76, 0.006, '#000000', x + tw / 2, 0.004, 0.006);
      x += bw * 0.84 / 20 * (t + 0.1) * 0.95;
      if (x > bw * 0.4) break;
    }
    return at;
  }
  const ROUND = { beans: 1, soup: 1, jam: 1 };
  // a pack of something, centred on its middle; +z is the front with the name on
  function product(id, scale = 1) {
    const p = M().product(id), [w, h, d] = p.size, g = group();
    const dark = id === 'milk' ? '#1d4ed8' : '#1f2937';
    if (ROUND[id]) {
      cyl(g, w / 2, h, p.color, 0, 0, 0);
      cyl(g, w / 2 + 0.008, 0.035, '#cbd5e1', 0, h / 2 - 0.018, 0); cyl(g, w / 2 + 0.008, 0.035, '#cbd5e1', 0, -h / 2 + 0.018, 0);
      if (id === 'jam') cyl(g, w / 2 + 0.012, 0.07, '#dc2626', 0, h / 2 - 0.035, 0);
    } else {
      box(g, w, h, d, p.color, 0, 0, 0);
      if (id === 'milk') box(g, w * 0.3, 0.05, d * 0.3, '#2563eb', 0, h / 2 + 0.025, 0);
      if (id === 'bread') for (const x of [-0.18, 0, 0.18]) box(g, 0.02, h + 0.006, d + 0.006, '#92400e', x, 0, 0);
      if (id === 'eggs') for (const x of [-0.18, 0, 0.18]) for (const z of [-0.08, 0.08]) ball(g, 0.065, '#fef3c7', x, h / 2, z);
    }
    const label = plate(p.name, w * 0.86, Math.min(h * 0.5, 0.2), '#f8fafc', dark);
    label.position.set(0, 0, d / 2 + 0.006); g.add(label);
    barcode(g, p);
    g.scale.setScalar(scale);
    return g;
  }

  // ---------------------------------------------------------------- hands and tools
  // the hand holding the pack: palm underneath, fingers curled round the back
  function leftHand(skin, sleeve) {
    const g = group();
    box(g, 0.36, 0.12, 0.3, skin, 0, 0, 0);
    for (let i = 0; i < 4; i++) box(g, 0.075, 0.3, 0.08, skin, -0.135 + i * 0.09, 0.13, -0.3);
    box(g, 0.09, 0.22, 0.09, skin, -0.23, 0.08, 0.06).rotation.z = 0.35;
    const arm = group(g, -0.28, -0.3, 0.1); arm.rotation.z = -0.75;
    box(arm, 0.22, 0.34, 0.22, skin, 0, 0.1, 0); box(arm, 0.28, 0.7, 0.28, sleeve, 0, -0.38, 0);
    return g;
  }
  // barcode scanner in the right hand; its window is at the group's origin
  function scannerHand(skin, sleeve) {
    const g = group();
    box(g, 0.34, 0.2, 0.2, '#1f2937', 0.04, 0, 0); box(g, 0.08, 0.24, 0.24, '#374151', -0.14, 0, 0);
    const beam = box(g, 0.025, 0.16, 0.025, '#ef4444', -0.19, 0, 0.11);
    const dot = group(g, 0, 0, 0.14);
    const red = [box(dot, 0.2, 0.014, 0.008, '#ef4444'), box(dot, 0.014, 0.2, 0.008, '#ef4444')];
    const grip = group(g, 0.16, -0.2, -0.02); grip.rotation.z = 0.35;
    box(grip, 0.13, 0.34, 0.13, '#111827', 0, 0, 0);
    box(grip, 0.24, 0.24, 0.22, skin, 0.02, -0.05, 0.02);
    for (let i = 0; i < 3; i++) box(grip, 0.2, 0.055, 0.07, skin, -0.04, 0.03 - i * 0.075, 0.13);
    box(grip, 0.22, 0.32, 0.22, skin, 0.1, -0.33, 0); box(grip, 0.28, 0.6, 0.28, sleeve, 0.22, -0.74, 0).rotation.z = 0.3;
    g.userData.setOn = (on) => { for (const m of red) m.material = mat(on ? '#22c55e' : '#ef4444'); beam.material = mat(on ? '#22c55e' : '#ef4444'); };
    return g;
  }

  // ---------------------------------------------------------------- shop fittings
  function belt(length) {
    const g = group();
    box(g, 1.3, 0.5, length, '#475569', 0, 0.25, -length / 2);
    box(g, 1.05, 0.05, length, '#111827', 0, 0.52, -length / 2);
    for (const x of [-0.6, 0.6]) box(g, 0.1, 0.14, length, '#cbd5e1', x, 0.57, -length / 2);
    const stripes = [];
    for (let z = 0; z < length - 0.1; z += 0.55) stripes.push(box(g, 1.04, 0.012, 0.05, '#334155', 0, 0.55, -z));
    g.userData.scroll = (d) => stripes.forEach((s, i) => { s.position.z = -((i * 0.55 - d % 0.55 + 0.55) % (stripes.length * 0.55)); });
    return g;
  }
  function basket(colour = '#dc2626') {
    const g = group();
    box(g, 0.9, 0.06, 0.62, '#7f1d1d', 0, 0.03, 0);
    for (const [w, d, x, z] of [[0.9, 0.05, 0, -0.31], [0.9, 0.05, 0, 0.31], [0.05, 0.62, -0.45, 0], [0.05, 0.62, 0.45, 0]]) box(g, w, 0.34, d, colour, x, 0.2, z);
    box(g, 0.05, 0.05, 0.62, '#1f2937', 0, 0.55, 0); for (const z of [-0.3, 0.3]) box(g, 0.05, 0.22, 0.04, '#1f2937', 0, 0.46, z);
    g.userData.load = group(g, 0, 0.08, 0);
    return g;
  }
  function trolley() {
    const g = window.JobArt.model('trolley', '#94a3b8');
    g.userData.load = group(g, 0, 0.54, 0);
    return g;
  }
  // little packs piled in a basket or trolley
  function pile(holder, ids, cols = 4, scale = 0.55) {
    while (holder.children.length) holder.remove(holder.children[0]);
    ids.slice(0, 24).forEach((id, i) => {
      const it = product(id, scale);
      it.position.set(((i % cols) - (cols - 1) / 2) * 0.22, 0.1 + Math.floor(i / (cols * 3)) * 0.24, ((Math.floor(i / cols) % 3) - 1) * 0.2);
      it.rotation.y = (i % 3 - 1) * 0.35;
      holder.add(it);
    });
  }
  function crate(id, n) {
    const g = group(), p = M().product(id);
    box(g, 0.44, 0.3, 0.36, '#d6a86c', 0, 0.15, 0); box(g, 0.45, 0.09, 0.37, p.color, 0, 0.17, 0);
    const s = plate(p.name + ' x' + n, 0.42, 0.16, '#fef3c7', '#1f2937'); s.position.set(0, 0.18, -0.19); s.rotation.y = Math.PI; g.add(s);
    const s2 = plate(p.name + ' x' + n, 0.42, 0.3, '#fef3c7', '#1f2937'); s2.position.set(0, 0.305, 0); s2.rotation.x = -Math.PI / 2; s2.rotation.z = Math.PI; g.add(s2);
    return g;
  }
  // a fence from one point to another
  function fence(x1, z1, x2, z2, colour) {
    const g = group(), dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), n = Math.max(1, Math.round(len / 1.2));
    for (let i = 0; i <= n; i++) box(g, 0.14, 0.8, 0.14, colour, x1 + dx * i / n, 0.4, z1 + dz * i / n);
    for (const y of [0.32, 0.64]) box(g, len, 0.09, 0.07, colour, (x1 + x2) / 2, y, (z1 + z2) / 2).rotation.y = Math.atan2(-dz, dx);
    return g;
  }
  function mole() {
    const g = group();
    ball(g, 0.34, '#4b3b34', 0, 0.34, 0).scale.set(1, 0.95, 1.15);
    ball(g, 0.2, '#4b3b34', 0, 0.4, 0.3); ball(g, 0.09, '#f9a8d4', 0, 0.38, 0.52);
    for (const x of [-0.09, 0.09]) ball(g, 0.04, '#0f172a', x, 0.5, 0.46);
    for (const x of [-0.3, 0.3]) { box(g, 0.2, 0.08, 0.24, '#f9a8d4', x, 0.14, 0.26); for (let i = -1; i <= 1; i++) box(g, 0.035, 0.035, 0.12, '#f8fafc', x + i * 0.06, 0.12, 0.42); }
    return g;
  }
  function gem() {
    const g = group();
    box(g, 0.34, 0.34, 0.14, '#facc15', 0, 0, 0).rotation.z = Math.PI / 4;
    box(g, 0.18, 0.18, 0.2, '#fef9c3', 0, 0, 0).rotation.z = Math.PI / 4;
    return g;
  }
  // fish and sharks share the FishRig skeleton
  const FISH_COLOURS = [['#f97316', '#fed7aa'], ['#facc15', '#fef9c3'], ['#22c55e', '#bbf7d0'], ['#ec4899', '#fbcfe8'], ['#a855f7', '#e9d5ff'], ['#f43f5e', '#ffe4e6']];
  function fish(i, big) {
    const [body, belly] = big ? ['#ef4444', '#fecaca'] : FISH_COLOURS[i % FISH_COLOURS.length];
    return window.FishRig.build({ length: big ? 1.15 : 0.75, height: big ? 0.5 : 0.34, width: big ? 0.36 : 0.24, colors: { body, belly, fin: body } });
  }
  function shark() {
    return window.FishRig.build({
      length: 2.6, height: 0.62, width: 0.6, colors: { body: '#64748b', belly: '#e2e8f0', fin: '#475569', lip: '#475569', eye: '#f8fafc' },
      extra: [{ bone: 'body1', kind: 'fin', fin: 'dorsal', pos: [0, 0.75, 0], size: [0.34, 0.9, 0.12], color: '#475569' }]
    });
  }
  function weed(h) {
    const g = group();
    for (let i = 0; i < 4; i++) box(g, 0.07, h * (0.6 + i * 0.13), 0.07, i % 2 ? '#15803d' : '#22c55e', (i - 1.5) * 0.14, h * (0.6 + i * 0.13) / 2, (i % 2) * 0.12).rotation.z = (i - 1.5) * 0.16;
    return g;
  }
  // a stretch of branch sticking out of the trunk, covering the angles the rules say are blocked
  function branch(b, radius) {
    const g = group();
    for (let a = -b.half; a <= b.half + 0.001; a += b.half / Math.max(1, Math.round(b.half / 0.22))) {
      const arm = group(g); arm.rotation.y = b.a + a;
      cyl(arm, 0.09, 1.7, '#7c4a1e', 0, 0, radius + 0.8, 0.17, 8).rotation.x = Math.PI / 2;
      ball(arm, 0.3, Math.round(a * 10) % 2 ? '#16a34a' : '#22c55e', 0, 0.08, radius + 1.55).scale.y = 0.55;
    }
    return g;
  }
  window.MiniArt = { mat, mesh, box, cyl, ball, group, plate, tag, product, barcode, leftHand, scannerHand, belt, basket, trolley, pile, crate, fence, mole, gem, fish, shark, weed, branch };
})();
