// jobs/art.js - small 3D models and name labels for job things and places.
(function () {
  'use strict';
  const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
  function box(g, w, h, d, c, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; }
  function cyl(g, r, h, c, x = 0, y = 0, z = 0, r2 = r) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r2, h, 14), mat(c)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; }
  function ball(g, r, c, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), mat(c)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; }

  function person(g, colour, seed) {
    try {
      const presets = window.GameConfig?.CHARACTER_PRESETS || [];
      const cfg = JSON.parse(JSON.stringify(presets[seed % presets.length] || window.GameConfig.DEFAULT_CHARACTER));
      cfg.shirtColor = colour;
      const actor = window.CharRig.createActor(cfg, {});
      g.add(actor.root);
      g.userData.actor = actor;
      return;
    } catch (e) { /* fall back to blocks */ }
    box(g, 0.5, 0.7, 0.3, colour, 0, 0.85, 0); ball(g, 0.26, '#f1c27d', 0, 1.5, 0);
    box(g, 0.18, 0.5, 0.2, '#334155', -0.13, 0.25, 0); box(g, 0.18, 0.5, 0.2, '#334155', 0.13, 0.25, 0);
  }
  function dog(g, colour) {
    box(g, 0.42, 0.34, 0.8, '#a16207', 0, 0.45, 0);
    box(g, 0.36, 0.34, 0.34, '#a16207', 0, 0.72, 0.46); box(g, 0.2, 0.16, 0.2, '#78350f', 0, 0.66, 0.7);
    box(g, 0.1, 0.22, 0.12, '#451a03', -0.2, 0.86, 0.42); box(g, 0.1, 0.22, 0.12, '#451a03', 0.2, 0.86, 0.42);
    box(g, 0.48, 0.1, 0.16, colour, 0, 0.6, 0.3);
    box(g, 0.08, 0.08, 0.34, '#78350f', 0, 0.68, -0.52).rotation.x = 0.6;
    for (const x of [-0.14, 0.14]) for (const z of [-0.28, 0.28]) box(g, 0.11, 0.3, 0.11, '#78350f', x, 0.15, z);
  }
  // every builder adds to group g with its base at y = 0
  const MODELS = {
    dish: (g, c) => { cyl(g, 0.45, 0.07, '#f8fafc', 0, 0.04, 0); ball(g, 0.22, c, 0, 0.13, 0).scale.y = 0.55; },
    bag: (g, c) => { box(g, 0.5, 0.55, 0.36, '#d6a86c', 0, 0.28, 0); box(g, 0.52, 0.14, 0.38, c, 0, 0.34, 0); box(g, 0.24, 0.12, 0.05, '#92400e', 0, 0.62, 0); },
    letter: (g, c) => { box(g, 0.55, 0.06, 0.36, '#f8fafc', 0, 0.05, 0); box(g, 0.14, 0.07, 0.12, c, 0.17, 0.06, 0.08); },
    crate: (g, c) => { box(g, 0.66, 0.42, 0.5, '#b45309', 0, 0.21, 0); box(g, 0.68, 0.1, 0.52, c, 0, 0.3, 0); ball(g, 0.14, '#22c55e', -0.15, 0.48, 0); ball(g, 0.14, '#ef4444', 0.15, 0.48, 0); },
    grocery: (g, c) => { box(g, 0.36, 0.5, 0.26, c, 0, 0.25, 0); box(g, 0.38, 0.12, 0.28, '#f8fafc', 0, 0.28, 0); },
    rubbish: (g) => { ball(g, 0.2, '#e2e8f0', 0, 0.18, 0); ball(g, 0.14, '#cbd5e1', 0.18, 0.12, 0.08); cyl(g, 0.09, 0.3, '#65a30d', -0.2, 0.09, 0).rotation.z = 1.5; },
    mop: (g, c) => { cyl(g, 0.04, 1.3, '#a16207', 0, 0.75, 0); box(g, 0.5, 0.18, 0.3, c, 0, 0.1, 0); },
    cloth: (g, c) => { box(g, 0.45, 0.08, 0.45, c, 0, 0.05, 0).rotation.y = 0.4; },
    toy_teddy: (g, c) => { ball(g, 0.26, c, 0, 0.26, 0); ball(g, 0.19, c, 0, 0.62, 0); ball(g, 0.08, c, -0.15, 0.8, 0); ball(g, 0.08, c, 0.15, 0.8, 0); },
    toy_car: (g, c) => { box(g, 0.7, 0.2, 0.36, c, 0, 0.2, 0); box(g, 0.34, 0.18, 0.3, '#bae6fd', 0, 0.38, 0); for (const x of [-0.24, 0.24]) for (const z of [-0.2, 0.2]) cyl(g, 0.1, 0.06, '#1f2937', x, 0.1, z).rotation.x = Math.PI / 2; },
    toy_block: (g, c) => { box(g, 0.3, 0.3, 0.3, c, -0.16, 0.15, 0); box(g, 0.3, 0.3, 0.3, '#facc15', 0.18, 0.15, 0.06); box(g, 0.3, 0.3, 0.3, '#ef4444', 0, 0.45, 0); },
    toy_book: (g, c) => { box(g, 0.5, 0.12, 0.38, c, 0, 0.07, 0); box(g, 0.46, 0.08, 0.34, '#fef3c7', 0.03, 0.07, 0.03); },
    person: (g, c, seed) => person(g, c, seed),
    owner: (g, c, seed) => person(g, c, seed + 1),
    diner: (g, c, seed) => { const who = new THREE.Group(); person(who, c, seed); who.position.set(0, -0.5, -1.05); g.add(who); g.userData.actor = who.userData.actor; cyl(g, 0.4, 0.04, '#e2e8f0', 0, 0.03, 0); },
    dog: (g, c) => dog(g, c),
    doorstep: (g, c) => { box(g, 1.1, 1.7, 0.12, c, 0, 0.85, -1.4); ball(g, 0.08, '#facc15', 0.3, 0.85, -1.3); box(g, 1.4, 0.08, 0.8, '#e7e5e4', 0, 0.04, -0.9); },
    sink: (g) => { box(g, 1.6, 0.8, 1, '#94a3b8', 0, 0.4, 0); box(g, 1.2, 0.06, 0.7, '#0ea5e9', 0, 0.82, 0); cyl(g, 0.05, 0.5, '#e2e8f0', 0, 1.05, -0.4); },
    bin: (g, c) => { cyl(g, 0.45, 1, c, 0, 0.5, 0, 0.36); cyl(g, 0.5, 0.1, '#64748b', 0, 1.05, 0); },
    spill: (g, c) => { cyl(g, 0.8, 0.03, c, 0, 0.02, 0); cyl(g, 0.35, 0.03, c, 0.7, 0.02, 0.35); },
    crumbs: (g, c) => { for (let i = 0; i < 12; i++) box(g, 0.09, 0.05, 0.09, c, Math.cos(i * 2.4) * (0.1 + i * 0.028), 0.03, Math.sin(i * 2.4) * (0.1 + i * 0.028)); },
    scanner: (g, c) => { box(g, 1.2, 0.7, 1, '#334155', 0, 0.35, 0); box(g, 0.8, 0.05, 0.1, c, 0, 0.73, 0); box(g, 0.16, 0.7, 0.16, '#1f2937', 0.5, 1.05, -0.35); },
    bagopen: (g, c) => { for (const [w, d, x, z] of [[1, 0.08, 0, -0.4], [1, 0.08, 0, 0.4], [0.08, 0.8, -0.5, 0], [0.08, 0.8, 0.5, 0]]) box(g, w, 0.8, d, c, x, 0.4, z); },
    trolley: (g, c) => { for (const [w, d, x, z] of [[1.2, 0.08, 0, -0.45], [1.2, 0.08, 0, 0.45], [0.08, 0.9, -0.6, 0], [0.08, 0.9, 0.6, 0]]) box(g, w, 0.55, d, c, x, 0.75, z); box(g, 1.2, 0.06, 0.9, '#94a3b8', 0, 0.48, 0); for (const x of [-0.5, 0.5]) for (const z of [-0.35, 0.35]) ball(g, 0.11, '#1f2937', x, 0.11, z); },
    shelf: (g, c) => { for (const x of [-0.8, 0.8]) box(g, 0.1, 1.4, 0.5, '#64748b', x, 0.7, 0); for (const y of [0.4, 0.9, 1.4]) box(g, 1.7, 0.08, 0.55, c, 0, y, 0); },
    garage: (g, c) => { box(g, 1.6, 0.08, 1.2, '#475569', 0, 0.04, 0); box(g, 1.6, 0.9, 0.12, c, 0, 0.45, -0.6); box(g, 1.7, 0.12, 1.3, c, 0, 0.95, 0); },
    tub: (g, c) => MODELS.bagopen(g, c),
    bed: (g, c) => { box(g, 1.5, 0.4, 2, c, 0, 0.25, 0); box(g, 1.1, 0.18, 0.5, '#f8fafc', 0, 0.54, -0.7); },
    sign: (g, c) => { cyl(g, 0.08, 2.2, '#64748b', 0, 1.1, 0); box(g, 1.4, 0.6, 0.12, c, 0, 2.3, 0); box(g, 2.4, 0.04, 2.4, c, 0, 0.02, 0); }
  };
  function model(kind, colour, seed = 0) {
    const g = new THREE.Group();
    (MODELS[kind] || MODELS.grocery)(g, colour || '#f59e0b', seed);
    return g;
  }
  // floating name plate that always faces the camera
  function label(text, colour) {
    const cv = document.createElement('canvas'), g = cv.getContext('2d');
    g.font = '800 34px system-ui, sans-serif';
    const w = Math.ceil(g.measureText(text).width) + 34;
    cv.width = w; cv.height = 56;
    g.fillStyle = 'rgba(2,6,23,.82)'; g.beginPath(); g.roundRect(0, 0, w, 56, 14); g.fill();
    g.fillStyle = colour || '#fff'; g.fillRect(10, 46, w - 20, 6);
    g.font = '800 34px system-ui, sans-serif'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(text, w / 2, 37);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    s.scale.set(w / 110, 56 / 110, 1);
    return s;
  }
  window.JobArt = { model, label };
})();
