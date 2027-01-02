// minis/till.js - working the till: scan each pack and put it in the customer's basket.
(function () {
  'use strict';
  const M = window.MiniModel, A = window.MiniArt, L = window.Minis.lib;
  const BELT_TOP = 1.05, BELT_X = 0.1, BELT_Z = 0.55, D = 2.5, FLY = 0.4;
  const beltPos = (kind, s) => [BELT_X, BELT_TOP + M.product(kind).size[1] / 2, BELT_Z - s];

  function create(S) {
    const t = S.st = M.makeTill(S.seed);
    L.blocks((set) => {
      L.room(set, 8, 12, 'stone', 'building', 1);
      for (const x of [-5, 5]) L.fill(set, x, -10, x, 2, 1, 'wood');
      L.fill(set, -3, -11, 3, -11, 1, 'wood');
    });
    const root = S.root, ids = M.PRODUCTS.map((p) => p.id);
    // stocked shelves round the shop
    for (const x of [-5, 5]) for (let z = -10; z <= 2; z++) {
      const it = A.product(ids[(z + 10 + (x > 0 ? 5 : 0)) % ids.length], 1.1);
      it.position.set(x, 1.5 + it.scale.y * 0.3, z); it.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2; root.add(it);
    }
    const belt = A.belt(11); belt.position.set(BELT_X, L.FLOOR, BELT_Z + 0.55); root.add(belt);
    S.belt = belt;
    A.box(root, 1.5, 0.55, 1.4, '#64748b', BELT_X - 1.45, L.FLOOR + 0.28, 0.35);
    const bag = A.basket(); bag.position.set(BELT_X - 1.35, L.FLOOR + 0.56, 0.3); bag.scale.setScalar(1.15); root.add(bag);
    S.bag = bag; S.bagIds = [];
    // the till on the right, and the customer beside their shopping
    A.box(root, 0.9, 0.55, 0.9, '#64748b', 1.5, L.FLOOR + 0.28, 0.4);
    A.box(root, 0.6, 0.45, 0.08, '#111827', 1.5, L.FLOOR + 0.95, 0.3); A.box(root, 0.52, 0.36, 0.02, '#22c55e', 1.5, L.FLOOR + 0.96, 0.35);
    S.customer = L.person(1 + (S.seed % 4), root);
    S.customer.position.set(1.65, L.FLOOR, -2.1); S.customer.rotation.y = -0.45;
    S.items = new Map();
    for (const it of t.belt) { const g = A.product(it.kind); g.position.set(...beltPos(it.kind, it.s)); g.rotation.y = ((it.uid * 7) % 5 - 2) * 0.18; root.add(g); S.items.set(it.uid, g); }
    S.flying = []; S.scroll = 0; S.flash = 0; S.after = -1;
    // hands, held pack and scanner live in their own scene, drawn over the shop and fixed to the view
    const cfg = L.playerCfg(), skin = cfg.skinColor || '#f1c27d', sleeve = cfg.shirtColor || '#2563eb';
    S.overlay = new THREE.Scene();
    S.overlay.add(new THREE.HemisphereLight(0xffffff, 0x475569, 0.95));
    const sun = new THREE.DirectionalLight(0xffffff, 0.45); sun.position.set(1, 2, 4); S.overlay.add(sun);
    S.view = new THREE.Group(); S.overlay.add(S.view);
    S.left = A.leftHand(skin, sleeve); S.left.scale.setScalar(0.8); S.view.add(S.left);
    S.scan = A.scannerHand(skin, sleeve); S.view.add(S.scan);
    S.heldMesh = null;
    sync(S, 0);
  }

  function sync(S, dt) {
    const t = S.st, moving = t.belt.length && t.belt[0].s > 0.01;
    if (moving) S.scroll += M.TILL.beltSpeed * dt;
    S.belt.userData.scroll(S.scroll);
    for (const it of t.belt) S.items.get(it.uid).position.set(...beltPos(it.kind, it.s));
    for (const f of S.flying) {
      f.k = Math.min(1, f.k + dt / FLY);
      if (f.k < 0) continue;
      const to = S.bag.position;
      f.g.position.set(f.from.x + (to.x - f.from.x) * f.k, f.from.y + (to.y + 0.4 - f.from.y) * f.k + Math.sin(f.k * Math.PI) * 0.8, f.from.z + (to.z - f.from.z) * f.k);
      f.g.scale.setScalar(1 - 0.45 * f.k);
    }
    for (const f of S.flying.filter((q) => q.k >= 1)) { S.root.remove(f.g); S.bagIds.push(f.kind); A.pile(S.bag.userData.load, S.bagIds.slice(-16)); }
    S.flying = S.flying.filter((f) => f.k < 1);
    S.customer.userData.actor.update(dt, 0);
    const [hx, hy] = M.TILL.hold;
    S.left.position.set(hx, hy - (t.held ? M.product(t.held.kind).size[1] * 0.45 + 0.12 : 0.55), 0);
    if (S.heldMesh) { S.heldMesh.position.set(hx, hy, 0); if (t.held) S.heldMesh.quaternion.set(...t.held.q); }
    S.scan.position.set(t.scanner[0], t.scanner[1], 0.45 - 0.45 * 0);
    // drawn nearer than the pack, so pull it in towards the middle of the view to line up with what it is aimed at
    const k = (D - S.scan.position.z) / D;
    S.scan.position.x *= k; S.scan.position.y *= k; S.scan.scale.setScalar(k * 0.85);
    S.scan.userData.setOn(M.canScan(t) || S.flash > 0);
    S.flash = Math.max(0, S.flash - dt);
  }

  function update(S, dt, inp) {
    const t = S.st, e = inp.edge;
    if (!S.ended) M.tillStep(t, dt, inp);
    if (e.r1 && !t.held) {
      const res = M.tillPickUp(t);
      if (res === 'held') {
        const g = S.items.get(t.held.uid); S.root.remove(g);
        S.heldMesh = A.product(t.held.kind, M.TILL.holdScale); S.view.add(S.heldMesh);
        L.tone(420, 0.05, 'triangle', 0.06); say('');
      } else if (res === 'wait') say('Wait for it to reach you');
    } else if (e.r1) say('Your left hand is full: L1 puts it in the basket');
    if (e.r2) {
      const res = M.tillScan(t);
      if (res === 'beep') { L.tone(1760, 0.16); S.flash = 0.35; const p = M.product(t.held.kind); say('BEEP!  ' + p.name + '  ' + M.money(p.price), 2); }
      else if (res === 'miss') { L.tone(150, 0.1, 'square', 0.06); say(M.barcodeVisible(t) ? 'Move the scanner over the barcode' : 'Turn the pack until you can see the barcode'); }
      else if (res === 'already') say('Already scanned: Square / Triangle set how many');
      else say('R1 picks something up first');
    }
    if ((e.square || e.triangle) && t.held) {
      if (M.tillQty(t, e.square ? 1 : -1)) L.tone(e.square ? 880 : 620, 0.05, 'triangle', 0.06);
      else say('Scan it first');
    }
    if (e.l1) {
      const out = M.tillBasket(t);
      if (out) {
        let delay = 0;
        for (const uid of out.moved) {
          let g = S.items.get(uid);
          if (uid === out.moved[0]) { g = A.product(out.kind); g.position.set(-0.6, 1.9, 1); S.root.add(g); }
          S.flying.push({ g, kind: out.kind, from: { x: g.position.x, y: g.position.y, z: g.position.z }, k: -delay });
          if (uid === out.moved[0]) S.items.set(uid, g);
          delay += 0.3;
        }
        S.view.remove(S.heldMesh); S.heldMesh = null;
        L.tone(260, 0.07, 'triangle', 0.07);
        say(out.moved.length > 1 ? out.moved.length + ' x ' + M.product(out.kind).name + ' in the basket' : M.product(out.kind).name + ' in the basket', 1.6);
      }
    }
    sync(S, dt);
    if (t.over_ && !S.ended) {
      if (S.after < 0) { S.after = 1.2; say('That is everything. The customer checks the receipt...', 2); }
      else if ((S.after -= dt) <= 0) report(S);
    }
  }
  const say = (m, s) => L.say(m, s);
  function report(S) {
    const t = S.st, r = M.tillResult(t);
    const names = (o) => Object.entries(o).map(([k, n]) => n + ' x ' + M.product(k).name).join(', ');
    const lines = [
      r.over ? 'Customer: "I was charged for things I never had! ' + names(t.over) + '." Refund ' + M.money(r.refund) + ', +' + r.over * M.TILL.penalty + 's' : 'Customer: "Receipt is spot on, thank you!"',
      r.missed ? 'Boss (watching CCTV): "You never charged for ' + names(t.missed) + '. We lost ' + M.money(r.lost) + '." +' + r.missed * M.TILL.penalty + 's' : 'Boss (watching CCTV): "Every item was charged. Good."',
      'Till time ' + L.clock(r.time) + ' • final time ' + L.clock(r.total) + ' • receipt ' + M.money(r.take)
    ];
    L.finish({ title: r.over || r.missed ? 'Shift over, with complaints' : 'Perfect checkout!', lines, stars: r.stars, score: -r.total });
  }

  function camera(S, cam, aspect) {
    cam.fov = 50;
    // on a narrow screen step the hands further away so both stay in view
    const dist = Math.max(D, 1.55 / (0.466 * aspect));
    const back = dist / D;
    cam.position.set(0, 2.55 + (back - 1) * 0.8, 3.2 + (back - 1) * 2.4);
    cam.lookAt(0, 1.45, -0.6);
    cam.updateMatrixWorld?.();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    S.view.position.set(cam.position.x + dir.x * dist, cam.position.y + dir.y * dist, cam.position.z + dir.z * dist);
    S.view.quaternion.set(cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w);
  }

  function hud(S) {
    const t = S.st, h = t.held;
    const card = `<div>&#9201; ${L.clock(t.time)} &nbsp; On the belt: <b>${t.belt.length}</b> &nbsp; Scanned: <b>${t.lines.reduce((n, l) => n + l.qty, 0)}</b></div>`;
    let now = '<div style="color:#94a3b8">Nothing scanned yet</div>';
    if (h?.scanned) {
      const p = M.product(h.kind);
      now = `<div style="border:2px solid #22c55e;border-radius:10px;padding:6px 8px"><b style="font-size:16px">${L.esc(p.name)}</b><br>${M.money(p.price)} x <b style="font-size:20px;color:#facc15">${h.qty}</b> = ${M.money(p.price * h.qty)}<br><span style="color:#cbd5e1">Square +1 &nbsp; Triangle -1</span></div>`;
    } else if (h) now = `<div style="border:2px dashed #94a3b8;border-radius:10px;padding:6px 8px">${L.esc(M.product(h.kind).name)} <span style="color:#fca5a5">not scanned</span></div>`;
    const lines = t.lines.slice(-8).map((l) => `<div style="display:flex;justify-content:space-between"><span>${l.qty} x ${L.esc(M.product(l.kind).name)}</span><span>${M.money(l.qty * M.product(l.kind).price)}</span></div>`).join('');
    const panel = `<div style="font:900 14px system-ui;color:#7dd3fc">TILL</div>${now}<div style="margin-top:6px">${lines}</div><div style="border-top:1px solid #475569;margin-top:6px;display:flex;justify-content:space-between"><b>Total</b><b>${M.money(M.tillTotal(t))}</b></div>`;
    let msg = '';
    if (!h) msg = t.belt.length ? 'R1 (E): pick up the next item' : '';
    else if (!h.scanned) msg = M.barcodeVisible(t) ? (M.canScan(t) ? 'R2 (Space): scan it' : 'Right stick (arrows): put the scanner on the barcode') : 'Left stick (WASD): turn the pack to find the barcode';
    else msg = 'L1 (Q): into the basket • Square (F) / Triangle (V): how many';
    return { card, panel, msg };
  }

  window.Minis.register('till', {
    name: 'Till', walk: false, create, update, camera, hud,
    how: 'Pick up each item (R1), turn it to find the barcode (left stick), aim the scanner (right stick), scan (R2), set how many (Square / Triangle) and put it in the basket (L1). Keys: E, WASD, arrows, Space, F / V, Q.',
    help: 'R1 pick up • left stick turn • right stick aim • R2 scan • Square/Triangle how many • L1 basket'
  });
})();
