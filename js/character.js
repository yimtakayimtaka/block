'use strict';

window.CharacterEngine = (() => {
  const { findSurfaceY } = WorldEngine;
  // `scene` is the active level's scene group and `blocksMap` the active level's blocks;
  // both are rebound whenever a different level context is activated.
  let scene = WorldEngine.levelScene;
  let blocksMap = WorldEngine.blocksMap;
  WorldEngine.onContextActivated(ctx => {
    scene = ctx.group;
    blocksMap = ctx.blocksMap;
  });
  const state = StateStore.state;

  const THROWABLE_BOMB_IDS = new Set(['time_bomb', 'mine', 'remote_bomb']);

  function generateFaceTexture(faceType, skinHex) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = skinHex || '#f59e0b';
    ctx.fillRect(0, 0, 128, 128);

    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, 0, 128, 8);
    ctx.fillRect(0, 120, 128, 8);

    if (faceType === 'visor') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(14, 38, 100, 26);
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(22, 44, 36, 14);
      ctx.fillRect(70, 44, 36, 14);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(46, 84, 36, 8);
    } else if (faceType === 'determined') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(26, 44, 18, 18);
      ctx.fillRect(84, 44, 18, 18);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(30, 47, 6, 6);
      ctx.fillRect(88, 47, 6, 6);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(22, 35); ctx.lineTo(48, 42);
      ctx.moveTo(106, 35); ctx.lineTo(80, 42);
      ctx.stroke();
      ctx.fillRect(44, 86, 40, 7);
    } else if (faceType === 'beard') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(28, 40, 16, 16);
      ctx.fillRect(84, 40, 16, 16);
      ctx.fillStyle = '#78350f';
      ctx.fillRect(16, 68, 96, 52);
      ctx.fillStyle = '#fca5a5';
      ctx.fillRect(48, 72, 32, 10);
    } else if (faceType === 'ninja') {
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 62, 128, 66);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(28, 42, 18, 14);
      ctx.fillRect(82, 42, 18, 14);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(34, 45, 8, 8);
      ctx.fillRect(86, 45, 8, 8);
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(28, 42, 16, 18);
      ctx.fillRect(84, 42, 16, 18);
      ctx.fillRect(36, 82, 56, 8);
      ctx.fillRect(30, 74, 8, 10);
      ctx.fillRect(90, 74, 8, 10);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    return tex;
  }

  function buildHeldToolMesh(itemId, player) {
    const dataMesh = window.WeaponEngine && window.WeaponEngine.buildHeld(itemId, player); // data/weapons.json model, if the weapon has one
    if (dataMesh) return dataMesh;
    { // a food / consumable in the hand: its own model (voxel model of that name, else the item's saved model, else fish rig)
      const def = window.GameConfig && GameConfig.ITEM_DEFS && GameConfig.ITEM_DEFS[itemId];
      if (def && (def.category === 'consumable' || def.pickupOnly) && window.InventoryEngine && InventoryEngine.model) {
        try {
          const g0 = InventoryEngine.model(itemId);
          if (g0) {
            const bx = new THREE.Box3().setFromObject(g0), sz = new THREE.Vector3(); bx.getSize(sz); const m0 = Math.max(sz.x, sz.y, sz.z);
            const w = new THREE.Group(), c0 = new THREE.Vector3(); bx.getCenter(c0);
            if (isFinite(m0) && m0 > 1e-4) { const k = 0.34 / m0; g0.scale.multiplyScalar(k); g0.position.sub(c0.multiplyScalar(k)); }
            const hold = new THREE.Group(); hold.add(g0); hold.position.set(0, 0.02, 0.2); w.add(hold); return w;
          }
        } catch (e) { /* plain fallback below */ }
      }
    }
    const group = new THREE.Group();
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x92400e, roughness: 0.7 });
    const steelMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, metalness: 0.65, roughness: 0.3 });
    const goldMat = new THREE.MeshLambertMaterial({ color: 0xfacc15, metalness: 0.5, roughness: 0.35 });
    const gunMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.25 });
    const simpleGunMat = new THREE.MeshLambertMaterial({ color: 0x475569, metalness: 0.55, roughness: 0.35 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const bazookaMat = new THREE.MeshLambertMaterial({ color: 0x3f6212, metalness: 0.45, roughness: 0.45 });
    const bombMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, metalness: 0.5, roughness: 0.4 });
    const redBeacon = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

    if (itemId === 'punch') {
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.18), new THREE.MeshLambertMaterial({ color: 0xf43f5e, roughness: 0.5 }));
      fist.position.set(0, -0.02, 0.08);
      group.add(fist);
    } else if (itemId === 'sword') {
      const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.24), woodMat);
      hilt.position.z = 0.12;
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.07), goldMat);
      guard.position.z = 0.24;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.76), steelMat);
      blade.position.z = 0.64;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 4), steelMat);
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 1.08;
      group.add(hilt, guard, blade, tip);
    } else if (itemId === 'simple_gun') {
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.18, 0.11), woodMat);
      grip.position.set(0, -0.04, 0.12);
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.10, 0.38), simpleGunMat);
      barrel.position.set(0, 0.05, 0.26);
      const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfde047 }));
      muzzleFlash.position.set(0, 0.05, 0.48);
      muzzleFlash.visible = false;
      group.userData.muzzleFlash = muzzleFlash;
      group.add(grip, barrel, muzzleFlash);
    } else if (itemId === 'boomerang') {
      const arcMat = new THREE.MeshLambertMaterial({ color: 0xd97706 });
      const tipMat = new THREE.MeshLambertMaterial({ color: 0xfbbf24 });
      const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.10), arcMat);
      leg1.position.set(0.14, 0, -0.06);
      leg1.rotation.y = 0.45;
      const leg2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.10), tipMat);
      leg2.position.set(0.14, 0, 0.12);
      leg2.rotation.y = -0.45;
      group.add(leg1, leg2);
    } else if (itemId === 'axe') {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.75), woodMat);
      handle.position.z = 0.28;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.22), steelMat);
      blade.position.set(0, 0.1, 0.56);
      group.add(handle, blade);
    } else if (itemId === 'pickaxe') {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.76), woodMat);
      handle.position.z = 0.28;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.56, 0.12), steelMat);
      head.position.set(0, 0.04, 0.58);
      group.add(handle, head);
    } else if (itemId === 'scythe') {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.85), woodMat);
      handle.position.z = 0.32;
      const curve = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.14), steelMat);
      curve.position.set(-0.14, 0.06, 0.68);
      group.add(handle, curve);
    } else if (itemId === 'hammer') {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.72), woodMat);
      handle.position.z = 0.26;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.22), steelMat);
      head.position.set(0, 0.06, 0.56);
      group.add(handle, head);
    } else if (itemId === 'bazooka') {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.92, 12), bazookaMat);
      tube.rotation.x = Math.PI / 2;
      tube.position.set(0, 0.06, 0.36);
      const warhead = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 8), redBeacon);
      warhead.rotation.x = Math.PI / 2;
      warhead.position.set(0, 0.06, 0.88);
      const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf97316 }));
      muzzleFlash.position.set(0, 0.06, 0.96);
      muzzleFlash.visible = false;
      group.userData.muzzleFlash = muzzleFlash;
      group.add(tube, warhead, muzzleFlash);
    } else if (itemId === 'remote_bomb' || itemId === 'mine' || itemId === 'time_bomb') {
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), bombMat);
      core.position.set(0, 0.04, 0.26);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), itemId === 'time_bomb' ? goldMat : redBeacon);
      led.position.set(0, 0.18, 0.26);
      group.add(core, led);
    } else if (itemId === 'trip_wire') {
      const spoolMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
      const wireMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.42), spoolMat);
      body.position.set(0, 0, 0.12);
      const spool = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 12), wireMat);
      spool.rotation.z = Math.PI / 2;
      spool.position.set(0, 0.06, 0.22);
      group.add(body, spool);
    } else if (itemId === 'fart_gun') {
      const tankMat = new THREE.MeshLambertMaterial({ color: 0x22c55e });
      const nozzleMat = new THREE.MeshLambertMaterial({ color: 0x86efac });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.20, 0.52), tankMat);
      body.position.set(0, 0, 0.14);
      const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.34, 10), nozzleMat);
      canister.rotation.x = Math.PI / 2;
      canister.position.set(0, 0.13, 0.10);
      group.add(body, canister);
    } else if (itemId === 'gun') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.52), gunMat);
      body.position.set(0, 0.04, 0.24);
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.28), glowMat);
      barrel.position.set(0, 0.06, 0.52);
      const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
      muzzleFlash.position.set(0, 0.06, 0.72);
      muzzleFlash.visible = false;
      group.userData.muzzleFlash = muzzleFlash;
      group.add(body, barrel, muzzleFlash);
    } else if (itemId === 'sniper') {
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.34), woodMat);
      stock.position.set(0, -0.02, 0.14);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, 0.42), gunMat);
      body.position.set(0, 0.04, 0.42);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.56, 8), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.05, 0.86);
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.30, 10), gunMat);
      scope.rotation.x = Math.PI / 2;
      scope.position.set(0, 0.14, 0.44);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.038, 10), glowMat);
      lens.position.set(0, 0.14, 0.595);
      const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
      muzzleFlash.position.set(0, 0.05, 1.16);
      muzzleFlash.visible = false;
      group.userData.muzzleFlash = muzzleFlash;
      group.add(stock, body, barrel, scope, lens, muzzleFlash);
    } else if (itemId === 'bow') {
      const limb = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.68, 0.08), woodMat);
      limb.position.set(0, 0.05, 0.36);
      const string = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.64, 0.02), goldMat);
      string.position.set(0, 0.05, 0.24);
      group.add(limb, string);
    } else if (itemId === 'place_apple') {
      const apple = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), new THREE.MeshLambertMaterial({ color: 0xef4444, roughness: 0.35 }));
      apple.position.set(0, 0.02, 0.2);
      group.add(apple);
    } else {
      const stick = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.68), goldMat);
      stick.position.z = 0.26;
      group.add(stick);
    }
    return group;
  }

  function buildGliderGroup() {
        const gliderGroup = new THREE.Group();
    gliderGroup.name = 'triangleHangGlider';
    gliderGroup.visible = false;
    gliderGroup.position.set(0, 2.38, 0);

    const triSailShape = new THREE.Shape();
    triSailShape.moveTo(0, 1.65);
    triSailShape.lineTo(-2.05, -1.25);
    triSailShape.lineTo(2.05, -1.25);
    triSailShape.closePath();

    const triSailGeo = new THREE.ShapeGeometry(triSailShape);
    triSailGeo.rotateX(Math.PI * 0.5);

    const redSailMat = new THREE.MeshLambertMaterial({ color: 0xff3b1f, side: THREE.DoubleSide });
    const whiteEdgeMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
    const frameTubeMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
    const trimAccentMat = new THREE.MeshLambertMaterial({ color: 0xfacc15, side: THREE.DoubleSide });

    const mainTriangleSail = new THREE.Mesh(triSailGeo, redSailMat);
    mainTriangleSail.position.set(0, 0.14, 0);
    mainTriangleSail.castShadow = true;
    gliderGroup.add(mainTriangleSail);

    const rearBandShape = new THREE.Shape();
    rearBandShape.moveTo(-1.38, -0.32);
    rearBandShape.lineTo(1.38, -0.32);
    rearBandShape.lineTo(2.05, -1.25);
    rearBandShape.lineTo(-2.05, -1.25);
    rearBandShape.closePath();

    const rearBandGeo = new THREE.ShapeGeometry(rearBandShape);
    rearBandGeo.rotateX(Math.PI * 0.5);
    const rearBandMesh = new THREE.Mesh(rearBandGeo, whiteEdgeMat);
    rearBandMesh.position.set(0, 0.15, 0);
    gliderGroup.add(rearBandMesh);

    const leftLeadingEdge = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 3.55, 8), frameTubeMat);
    leftLeadingEdge.position.set(-1.025, 0.16, 0.2);
    leftLeadingEdge.rotation.z = Math.PI * 0.5 - 0.63;
    leftLeadingEdge.rotation.y = 0.22;
    gliderGroup.add(leftLeadingEdge);

    const rightLeadingEdge = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 3.55, 8), frameTubeMat);
    rightLeadingEdge.position.set(1.025, 0.16, 0.2);
    rightLeadingEdge.rotation.z = -(Math.PI * 0.5 - 0.63);
    rightLeadingEdge.rotation.y = -0.22;
    gliderGroup.add(rightLeadingEdge);

    const keelPole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 2.95, 8), frameTubeMat);
    keelPole.rotation.x = Math.PI * 0.5;
    keelPole.position.set(0, 0.16, 0.18);
    gliderGroup.add(keelPole);

    const crossbarTube = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 2.78, 8), frameTubeMat);
    crossbarTube.rotation.z = Math.PI * 0.5;
    crossbarTube.position.set(0, 0.16, -0.32);
    gliderGroup.add(crossbarTube);

    const yellowAccent = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 0.36), trimAccentMat);
    yellowAccent.position.set(-0.22, 0.16, -0.45);
    gliderGroup.add(yellowAccent);

    const leftStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.05, 6), frameTubeMat);
    leftStrut.position.set(-0.28, -0.38, 0.12);
    leftStrut.rotation.z = -0.22;
    gliderGroup.add(leftStrut);

    const rightStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.05, 6), frameTubeMat);
    rightStrut.position.set(0.28, -0.38, 0.12);
    rightStrut.rotation.z = 0.22;
    gliderGroup.add(rightStrut);

    return gliderGroup;
  }

  function buildJetpackGroup() {
    const jetpackGroup = new THREE.Group();
    jetpackGroup.name = 'playerJetpack';
    jetpackGroup.visible = false;
    jetpackGroup.position.set(0, 0.84, -0.26);

    const jpBodyMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
    const jpTrimMat = new THREE.MeshLambertMaterial({ color: 0xf97316 });
    const jpNozzleMat = new THREE.MeshLambertMaterial({ color: 0x090d16 });
    const jpFireOuterMat = new THREE.MeshBasicMaterial({ color: 0xff5500, transparent: true, opacity: 0.92 });
    const jpFireCoreMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.98 });
    const jpSmokeMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.72 });

    const jpChassis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.54, 0.22), jpBodyMat);
    jpChassis.position.set(0, 0, -0.04);
    jpChassis.castShadow = true;
    jetpackGroup.add(jpChassis);

    const jpStripe = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.11, 0.24), jpTrimMat);
    jpStripe.position.set(0, 0.11, -0.04);
    jetpackGroup.add(jpStripe);

    const jpNozzleL = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 0.14, 10), jpNozzleMat);
    jpNozzleL.position.set(-0.13, -0.32, -0.04);
    const jpNozzleR = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 0.14, 10), jpNozzleMat);
    jpNozzleR.position.set(0.13, -0.32, -0.04);
    jetpackGroup.add(jpNozzleL, jpNozzleR);

    const jpFlameOutL = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.52, 10), jpFireOuterMat);
    jpFlameOutL.rotation.x = Math.PI;
    jpFlameOutL.position.set(-0.13, -0.62, -0.04);

    const jpFlameCoreL = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.32, 8), jpFireCoreMat);
    jpFlameCoreL.rotation.x = Math.PI;
    jpFlameCoreL.position.set(-0.13, -0.52, -0.04);

    const jpFlameOutR = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.52, 10), jpFireOuterMat);
    jpFlameOutR.rotation.x = Math.PI;
    jpFlameOutR.position.set(0.13, -0.62, -0.04);

    const jpFlameCoreR = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.32, 8), jpFireCoreMat);
    jpFlameCoreR.rotation.x = Math.PI;
    jpFlameCoreR.position.set(0.13, -0.52, -0.04);

    const jpSmoke1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.12, 1), jpSmokeMat);
    jpSmoke1.position.set(-0.15, -0.96, -0.08);
    const jpSmoke2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.14, 1), jpSmokeMat);
    jpSmoke2.position.set(0.14, -1.10, -0.10);
    const jpSmoke3 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 1), jpSmokeMat);
    jpSmoke3.position.set(0.0, -1.28, -0.14);

    jetpackGroup.add(jpFlameOutL, jpFlameCoreL, jpFlameOutR, jpFlameCoreR, jpSmoke1, jpSmoke2, jpSmoke3);
    jetpackGroup.userData.flames = [jpFlameOutL, jpFlameCoreL, jpFlameOutR, jpFlameCoreR];
    jetpackGroup.userData.smokePuffs = [jpSmoke1, jpSmoke2, jpSmoke3];

    return jetpackGroup;
  }

  // shield look from data/weapons.json (the player's chosen shield design, else the shield weapon's default). Keeps the old model if there is none.
  function applyShieldSkin(group, player) {
    const sk = window.WeaponEngine && WeaponEngine.buildShield(player);
    if (!sk || !sk.children.length) return;
    const key = (window.WeaponEngine ? WeaponEngine.visualKey('shield', player) : '');
    if (group.userData.shieldSkinKey === key) return;
    group.userData.shieldSkinKey = key;
    [...group.children].forEach(c => group.remove(c));
    [...sk.children].forEach(c => group.add(c));
  }

  function buildShieldGroup() {
    const shieldGroup = new THREE.Group();
    shieldGroup.name = 'playerShield';
    shieldGroup.visible = false;
    shieldGroup.position.set(0, 0.90, 0.74);
    shieldGroup.userData.basePos = shieldGroup.position.clone();

    const shFaceMat = new THREE.MeshLambertMaterial({ color: 0x2563eb });
    const shRimMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b });
    const shBossMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });

    const shieldHeight = 1.80;
    const shieldWidth = 1.24;
    const shFace = new THREE.Mesh(new THREE.BoxGeometry(shieldWidth, shieldHeight, 0.12), shFaceMat);
    shFace.castShadow = true;
    const shTopRim = new THREE.Mesh(new THREE.BoxGeometry(shieldWidth + 0.06, 0.11, 0.15), shRimMat);
    shTopRim.position.set(0, shieldHeight * 0.5 - 0.03, 0);
    const shBotRim = new THREE.Mesh(new THREE.BoxGeometry(shieldWidth + 0.06, 0.11, 0.15), shRimMat);
    shBotRim.position.set(0, -shieldHeight * 0.5 + 0.03, 0);
    const shBoss = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.15, 12), shBossMat);
    shBoss.rotation.x = Math.PI / 2;
    shBoss.position.set(0, 0, 0.10);

    shieldGroup.add(shFace, shTopRim, shBotRim, shBoss);
    applyShieldSkin(shieldGroup, null);
    return shieldGroup;
  }

  // Original hard-coded rig. Kept as a fallback (file:// without data, or CharRig failing) and as the reference for tests.
  function buildLegacyBlockyRig(charCfg = {}) {
    const root = new THREE.Group();
    const pivot = new THREE.Group();
    root.add(pivot);

    const skinMat = new THREE.MeshLambertMaterial({ color: charCfg.skinColor || '#f59e0b', roughness: 0.6 });
    const shirtMat = new THREE.MeshLambertMaterial({ color: charCfg.shirtColor || '#10b981', roughness: 0.6 });
    const pantsMat = new THREE.MeshLambertMaterial({ color: charCfg.pantsColor || '#1e293b', roughness: 0.7 });
    const accentMat = new THREE.MeshLambertMaterial({ color: charCfg.accentColor || '#f97316', roughness: 0.5 });
    const shoeMat = new THREE.MeshLambertMaterial({ color: charCfg.shoeColor || charCfg.accentColor || '#334155', roughness: 0.65 });
    const hairMat = new THREE.MeshLambertMaterial({ color: charCfg.hairColor || charCfg.accentColor || '#451a03', roughness: 0.65 });
    const faceTex = generateFaceTexture(charCfg.face, charCfg.skinColor);
    const faceMat = new THREE.MeshLambertMaterial({ map: faceTex, roughness: 0.5 });

    const headStyle = charCfg.headStyle || 'helmet';
    const armStyle = charCfg.armStyle || 'blocky';
    const shirtStyle = charCfg.shirtStyle || 'tee';
    const bottomStyle = charCfg.bottomStyle || 'trousers';
    const shoeStyle = charCfg.shoeStyle || 'boots';
    const hairStyle = charCfg.hairStyle || 'short_crop';

    // Neck-pivoted headGroup so head, hair & hat tilt with camera pitch
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.12, 0);
    const headMats = [skinMat, skinMat, skinMat, skinMat, faceMat, skinMat];

    let headW = 0.56, headH = 0.56, headD = 0.56;
    if (headStyle === 'tall_block') { headW = 0.50; headH = 0.66; headD = 0.50; }
    else if (headStyle === 'wide_jaw') { headW = 0.66; headH = 0.52; headD = 0.58; }

    let headMesh;
    if (headStyle === 'round_dome') {
      headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.31, 14, 12), skinMat);
      headMesh.position.y = 0.27;
      const facePlate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.34), faceMat);
      facePlate.position.set(0, 0.27, 0.29);
      headGroup.add(facePlate);
    } else {
      headMesh = new THREE.Mesh(new THREE.BoxGeometry(headW, headH, headD), headMats);
      headMesh.position.y = 0.22 + headH * 0.08;
    }
    headMesh.castShadow = true;
    headGroup.add(headMesh);

    if (headStyle === 'helmet') {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.62), accentMat);
      cap.position.y = 0.50;
      cap.castShadow = true;
      headGroup.add(cap);
    } else if (headStyle === 'horned') {
      const hornGeo = new THREE.ConeGeometry(0.11, 0.34, 5);
      const lHorn = new THREE.Mesh(hornGeo, accentMat);
      lHorn.position.set(-0.24, 0.66, 0);
      lHorn.rotation.z = 0.35;
      const rHorn = new THREE.Mesh(hornGeo, accentMat);
      rHorn.position.set(0.24, 0.66, 0);
      rHorn.rotation.z = -0.35;
      headGroup.add(lHorn, rHorn);
    } else if (headStyle === 'cone_crest') {
      const crest = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.36, 6), accentMat);
      crest.position.set(0, 0.68, 0);
      crest.castShadow = true;
      headGroup.add(crest);
    }

    // Hair styles
    const hairGroup = new THREE.Group();
    if (hairStyle === 'short_crop') {
      const topHair = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.14, 0.58), hairMat);
      topHair.position.set(0, 0.54, 0);
      const backHair = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.30, 0.12), hairMat);
      backHair.position.set(0, 0.36, -0.25);
      hairGroup.add(topHair, backHair);
    } else if (hairStyle === 'spiky') {
      const spikeGeo = new THREE.ConeGeometry(0.10, 0.26, 4);
      const offsets = [[-0.18, 0.62, 0.08, 0.25], [0, 0.66, 0.12, 0.12], [0.18, 0.62, 0.08, -0.25], [-0.12, 0.62, -0.14, 0.3], [0.12, 0.62, -0.14, -0.3]];
      for (const [sx, sy, sz, rz] of offsets) {
        const sp = new THREE.Mesh(spikeGeo, hairMat);
        sp.position.set(sx, sy, sz);
        sp.rotation.z = rz;
        hairGroup.add(sp);
      }
    } else if (hairStyle === 'long_flowing') {
      const crownHair = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.16, 0.60), hairMat);
      crownHair.position.set(0, 0.54, 0);
      const backSheet = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.72, 0.14), hairMat);
      backSheet.position.set(0, 0.16, -0.26);
      const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.52, 0.30), hairMat);
      sideL.position.set(-0.28, 0.24, -0.06);
      const sideR = sideL.clone();
      sideR.position.x = 0.28;
      hairGroup.add(crownHair, backSheet, sideL, sideR);
    } else if (hairStyle === 'ponytail') {
      const topHair = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.14, 0.58), hairMat);
      topHair.position.set(0, 0.54, 0);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, 0.44), hairMat);
      tail.position.set(0, 0.38, -0.44);
      tail.rotation.x = -0.35;
      hairGroup.add(topHair, tail);
    } else if (hairStyle === 'mohawk') {
      const mohawkStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, 0.56), hairMat);
      mohawkStrip.position.set(0, 0.64, 0);
      hairGroup.add(mohawkStrip);
    } else if (hairStyle === 'curly_puff') {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 10), hairMat);
      puff.position.set(0, 0.42, -0.04);
      hairGroup.add(puff);
    } else if (hairStyle === 'twin_tails') {
      const topHair = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.14, 0.58), hairMat);
      topHair.position.set(0, 0.54, 0);
      const leftBun = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.42, 0.20), hairMat);
      leftBun.position.set(-0.36, 0.30, -0.08);
      leftBun.rotation.z = 0.2;
      const rightBun = leftBun.clone();
      rightBun.position.x = 0.36;
      rightBun.rotation.z = -0.2;
      hairGroup.add(topHair, leftBun, rightBun);
    }
    headGroup.add(hairGroup);

    const hatGroup = new THREE.Group();
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.07, 0.76), accentMat);
    brim.position.set(0, 0.57, 0);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.46), accentMat);
    crown.position.set(0, 0.70, 0);
    brim.castShadow = crown.castShadow = true;
    hatGroup.add(brim, crown);
    hatGroup.visible = !!charCfg.wearHat;
    headGroup.add(hatGroup);

    pivot.add(headGroup);

    // Torso & Shirt styles
    const isLongDress = bottomStyle === 'dress_long';
    const isALineDress = bottomStyle === 'dress_a_line';
    const isPleatedSkirt = bottomStyle === 'skirt_pleated';
    const torsoH = isLongDress ? 0.96 : (isALineDress ? 0.84 : 0.68);
    const torsoY = isLongDress ? 0.62 : (isALineDress ? 0.68 : 0.76);
    const torsoMat = (isLongDress || isALineDress) ? pantsMat : shirtMat;

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, torsoH, 0.34), torsoMat);
    torso.position.set(0, torsoY, 0);
    torso.castShadow = true;
    pivot.add(torso);

    if (shirtStyle === 'hoodie') {
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.22, 0.16), accentMat);
      hood.position.set(0, 0.98, -0.18);
      pivot.add(hood);
    } else if (shirtStyle === 'vest') {
      const leftLapel = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.66, 0.36), accentMat);
      leftLapel.position.set(-0.21, 0.76, 0);
      const rightLapel = leftLapel.clone();
      rightLapel.position.x = 0.21;
      pivot.add(leftLapel, rightLapel);
    } else if (shirtStyle === 'jacket') {
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.38), accentMat);
      collar.position.set(0, 1.04, 0);
      pivot.add(collar);
    } else if (shirtStyle === 'crop_top') {
      torso.scale.y = 0.72;
      torso.position.y = 0.86;
    } else if (shirtStyle === 'tunic') {
      const hem = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.20, 0.40), accentMat);
      hem.position.set(0, 0.46, 0);
      pivot.add(hem);
    }

    if (isPleatedSkirt) {
      const skirtMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 0.34, 8), pantsMat);
      skirtMesh.position.set(0, 0.34, 0);
      skirtMesh.castShadow = true;
      pivot.add(skirtMesh);
    }

    // Arm styles & shapes
    let armW = 0.24, armLen = 0.64;
    if (armStyle === 'slim') { armW = 0.17; armLen = 0.64; }
    else if (armStyle === 'bulky_gauntlet') { armW = 0.28; armLen = 0.64; }
    else if (armStyle === 'long_reach') { armW = 0.20; armLen = 0.74; }
    else if (armStyle === 'clawed') { armW = 0.21; armLen = 0.66; }

    const armGeo = new THREE.BoxGeometry(armW, armLen, armW);
    const armMat = armStyle === 'mechanical' ? accentMat : shirtMat;

    const makeArm = (sideSign) => {
      const armPivot = new THREE.Group();
      armPivot.position.set(sideSign * (0.31 + armW * 0.5), 1.04, 0);
      const armMesh = new THREE.Mesh(armGeo, armMat);
      armMesh.position.y = -armLen * 0.42;
      armMesh.castShadow = true;
      armPivot.add(armMesh);
      if (armStyle === 'mechanical' || armStyle === 'bulky_gauntlet') {
        const cuff = new THREE.Mesh(new THREE.BoxGeometry(armW * 1.18, 0.18, armW * 1.18), accentMat);
        cuff.position.y = -armLen * 0.72;
        armPivot.add(cuff);
      } else if (armStyle === 'clawed') {
        for (const cOff of [-0.06, 0, 0.06]) {
          const claw = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.14, 4), accentMat);
          claw.position.set(cOff, -armLen * 0.92, 0.04);
          claw.rotation.x = Math.PI;
          armPivot.add(claw);
        }
      }
      return armPivot;
    };

    const leftArmPivot = makeArm(-1);
    const rightArmPivot = makeArm(1);

    const heldToolHolder = new THREE.Group();
    heldToolHolder.position.set(0, -0.52, 0.06);
    const currentToolMesh = buildHeldToolMesh('punch');
    heldToolHolder.add(currentToolMesh);
    rightArmPivot.add(heldToolHolder);

    pivot.add(leftArmPivot, rightArmPivot);

    // Trousers / Shorts / Shoes
    const legLen = bottomStyle === 'shorts' ? 0.26 : 0.44;
    const legW = bottomStyle === 'cargo_pants' ? 0.29 : (bottomStyle === 'joggers' ? 0.22 : 0.25);
    const legGeo = new THREE.BoxGeometry(legW, legLen, 0.26);

    const makeLeg = (xPos) => {
      const legPivot = new THREE.Group();
      legPivot.position.set(xPos, 0.42, 0);
      if (!isLongDress) {
        const legMesh = new THREE.Mesh(legGeo, pantsMat);
        legMesh.position.y = -legLen * 0.5;
        legMesh.castShadow = true;
        legPivot.add(legMesh);
      }
      if (bottomStyle === 'cargo_pants') {
        const pocket = new THREE.Mesh(new THREE.BoxGeometry(legW * 1.14, 0.14, 0.20), accentMat);
        pocket.position.set(xPos < 0 ? -0.02 : 0.02, -0.24, 0);
        legPivot.add(pocket);
      }

      // Shoe styles
      let shoeH = 0.12, shoeD = 0.34, shoeW = legW * 1.08;
      if (shoeStyle === 'heavy_treads') { shoeH = 0.16; shoeD = 0.38; shoeW = legW * 1.2; }
      else if (shoeStyle === 'high_tops') { shoeH = 0.22; shoeD = 0.35; }
      else if (shoeStyle === 'sandals') { shoeH = 0.06; shoeD = 0.32; }
      else if (shoeStyle === 'slippers') { shoeH = 0.10; shoeD = 0.35; }

      const shoeMesh = new THREE.Mesh(new THREE.BoxGeometry(shoeW, shoeH, shoeD), shoeMat);
      shoeMesh.position.set(0, -0.42 + shoeH * 0.5, 0.04);
      shoeMesh.castShadow = true;
      legPivot.add(shoeMesh);
      return legPivot;
    };

    const leftLegPivot = makeLeg(-0.16);
    const rightLegPivot = makeLeg(0.16);

    pivot.add(leftLegPivot, rightLegPivot);

    const seatBumAnchor = new THREE.Group();
    seatBumAnchor.position.set(0, -0.34, 0.04);
    pivot.add(seatBumAnchor);

    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.54, -0.18);
    const tailSeg1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.36), accentMat);
    tailSeg1.position.set(0, 0.05, -0.16);
    tailSeg1.rotation.x = 0.35;
    const tailTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.24), shirtMat);
    tailTip.position.set(0, 0.15, -0.38);
    tailSeg1.castShadow = tailTip.castShadow = true;
    tailPivot.add(tailSeg1, tailTip);
    tailPivot.visible = !!charCfg.wearTail;
    pivot.add(tailPivot);

    const gliderGroup = buildGliderGroup();
    root.add(gliderGroup);

    // Jetpack mounted on the back of the character rig (connected to pivot so it follows torso & turns)
    // Back-mounted jetpack with animated fire and smoke plumes
    const jetpackGroup = buildJetpackGroup();
    pivot.add(jetpackGroup);

    // Front-mounted shield mesh shown when holding fire with shield equipped
    // Sized so its bottom rim reaches the bottom of the player (y = 0)
    const shieldGroup = buildShieldGroup();
    pivot.add(shieldGroup);

    return {
      root, pivot, headGroup, hatGroup, torso, tailPivot,
      leftArmPivot, rightArmPivot, leftLegPivot, rightLegPivot,
      heldToolHolder, currentToolMesh, equippedVisualId: 'punch',
      gliderGroup,
      jetpackGroup,
      shieldGroup
    };
  }

  // Characters are now data driven (js/charrig.js + data/char_*.json). The legacy builder is only the fallback.
  function buildBlockyCharacterRig(charCfg = {}) {
    if (window.CharRig && window.CharRig.isReady()) {
      try { return window.CharRig.buildRig(charCfg); } catch (err) { console.warn('CharRig failed, using legacy rig:', err); }
    }
    return buildLegacyBlockyRig(charCfg);
  }
  window.CharRig?.configure({ buildHeldToolMesh, buildGlider: buildGliderGroup, buildJetpack: buildJetpackGroup, buildShield: buildShieldGroup });

  function updatePlayerHeldToolVisual(player, itemId) {
    if (!player || !player.rig) return;
    const key = window.WeaponEngine ? WeaponEngine.visualKey(itemId, player) : itemId;
    if (player.rig.equippedVisualId === key) return;
    player.rig.equippedVisualId = key;
    player.rig.heldToolHolder.remove(player.rig.currentToolMesh);
    player.rig.currentToolMesh = buildHeldToolMesh(itemId, player);
    player.rig.heldToolHolder.add(player.rig.currentToolMesh);
  }

  // First-person viewmodel: lower-right foreground tool/arm attached to camera
  const fpsViewModel = new THREE.Group();
  const fpsArmMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.11, 0.32),
    new THREE.MeshLambertMaterial({ color: 0x10b981, roughness: 0.6 })
  );
  fpsArmMesh.position.set(0, -0.05, 0.12);
  fpsViewModel.add(fpsArmMesh);
  const fpsToolHolder = new THREE.Group();
  fpsToolHolder.position.set(0, -0.02, -0.12);
  let fpsCurrentToolMesh = buildHeldToolMesh('punch');
  let fpsEquippedId = 'punch';
  fpsToolHolder.add(fpsCurrentToolMesh);
  fpsViewModel.add(fpsToolHolder);
  fpsViewModel.position.set(0.38, -0.38, -0.58);
  WorldEngine.camera.add(fpsViewModel);
  WorldEngine.scene.add(WorldEngine.camera);

  const fpsShieldGroup = new THREE.Group();
  fpsShieldGroup.name = 'fpsShield';
  fpsShieldGroup.visible = false;
  fpsViewModel.add(fpsShieldGroup);

  function setFpsShieldVisible(_visible) {
    // Only the larger playerShield is used so it stays transparent and rotates with the user in FPS mode.
    fpsShieldGroup.visible = false;
  }

  function setPlayerShieldFpsTransparency(player, isTransparentInFps) {
    const sh = player?.rig?.shieldGroup;
    if (!sh) return;
    const makeTrans = !!isTransparentInFps;
    sh.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (typeof m.userData._origOpacity !== 'number') {
          m.userData._origOpacity = typeof m.opacity === 'number' ? m.opacity : 1.0;
          m.userData._origTransparent = !!m.transparent;
          m.userData._origDepthWrite = m.depthWrite !== false;
        }
        if (makeTrans) {
          m.transparent = true;
          m.opacity = Math.min(m.userData._origOpacity, 0.28);
          m.depthWrite = false;
        } else {
          m.transparent = m.userData._origTransparent;
          m.opacity = m.userData._origOpacity;
          m.depthWrite = m.userData._origDepthWrite;
        }
        m.needsUpdate = true;
      });
    });
  }

  function syncFpsViewModel(itemId, player) {
    const key = window.WeaponEngine ? WeaponEngine.visualKey(itemId, player) : itemId;
    if (fpsEquippedId === key) return;
    fpsEquippedId = key;
    fpsToolHolder.remove(fpsCurrentToolMesh);
    fpsCurrentToolMesh = buildHeldToolMesh(itemId, player);
    fpsCurrentToolMesh.rotation.y = Math.PI;
    fpsToolHolder.add(fpsCurrentToolMesh);
  }

  function createTrajectoryPreviewVisual(colorHex) {
    const pointCount = 28;
    const positions = new Float32Array(pointCount * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const lineMat = new THREE.LineBasicMaterial({ color: colorHex || 0xfacc15, transparent: true, opacity: 0.92 });
    const line = new THREE.Line(geo, lineMat);
    line.frustumCulled = false;
    line.visible = false;

    const marker = new THREE.Mesh(
      new THREE.RingGeometry(0.26, 0.48, 22),
      new THREE.MeshBasicMaterial({ color: colorHex || 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.visible = false;

    scene.add(line);
    scene.add(marker);
    return { line, marker, pointCount };
  }

  function computeBombLaunchState(player, kind) {
    const pitchAngle = state.cameraMode === 'fps' && !player.isBot
      ? Math.max(-0.55, Math.min(1.15, player.pitch + 0.25))
      : player.throwPitch;

    const cosP = Math.cos(pitchAngle);
    const dir = new THREE.Vector3(
      Math.sin(player.yaw) * cosP,
      Math.sin(pitchAngle),
      Math.cos(player.yaw) * cosP
    ).normalize();

    const startPos = player.pos.clone().add(new THREE.Vector3(
      Math.sin(player.yaw) * 0.85,
      player.crouching ? 0.55 : 1.15,
      Math.cos(player.yaw) * 0.85
    ));

    const speed = kind === 'mine' ? 9.5 : (kind === 'remote_bomb' ? 14.5 : 13.8);
    const velocity = dir.multiplyScalar(speed);
    return { startPos, velocity };
  }

  function updateBombTrajectoryPreview(player) {
    if (!player || !player.trajectoryVis) return;
    player._trajTick = ((player._trajTick || 0) + 1) & 1;
    if (player._trajTick !== 0 && player.trajectoryVis.line.visible) return;
    if (!player || !player.trajectoryVis) return;
    const item = window.GameplayEngine?.getEquippedItemForPlayer(player);
    const shouldShow = (state.screen === 'play' || state.isPreviewingEdit) &&
                       item && THROWABLE_BOMB_IDS.has(item.id) && !player.isBot;

    const { line, marker, pointCount } = player.trajectoryVis;
    if (!shouldShow) {
      line.visible = false;
      marker.visible = false;
      return;
    }

    const { startPos, velocity } = computeBombLaunchState(player, item.id);
    const posAttr = line.geometry.attributes.position;
    const simPos = startPos.clone();
    const simVel = velocity.clone();
    const simDt = 0.055;
    let landPos = simPos.clone();
    let hitWallNormal = null;

    for (let i = 0; i < pointCount; i++) {
      posAttr.setXYZ(i, simPos.x, simPos.y, simPos.z);
      landPos.copy(simPos);

      simVel.y -= 17.5 * simDt;
      const nextX = simPos.x + simVel.x * dtStep(simDt);
      const nextY = simPos.y + simVel.y * dtStep(simDt);
      const nextZ = simPos.z + simVel.z * dtStep(simDt);

      const wallBlockX = Math.round(nextX + Math.sign(simVel.x) * 0.18);
      const wallBlockZ = Math.round(nextZ + Math.sign(simVel.z) * 0.18);
      if (item.id === 'remote_bomb') {
        if (WorldEngine.isSolidAt(wallBlockX, Math.round(simPos.y), Math.round(simPos.z)) && !WorldEngine.isLiquidAt(wallBlockX, Math.round(simPos.y), Math.round(simPos.z))) {
          const nx = -Math.sign(simVel.x) || 1;
          landPos.set(wallBlockX + nx * 0.56, simPos.y, simPos.z);
          hitWallNormal = new THREE.Vector3(nx, 0, 0);
          for (let j = i + 1; j < pointCount; j++) posAttr.setXYZ(j, landPos.x, landPos.y, landPos.z);
          break;
        }
        if (WorldEngine.isSolidAt(Math.round(simPos.x), Math.round(simPos.y), wallBlockZ) && !WorldEngine.isLiquidAt(Math.round(simPos.x), Math.round(simPos.y), wallBlockZ)) {
          const nz = -Math.sign(simVel.z) || 1;
          landPos.set(simPos.x, simPos.y, wallBlockZ + nz * 0.56);
          hitWallNormal = new THREE.Vector3(0, 0, nz);
          for (let j = i + 1; j < pointCount; j++) posAttr.setXYZ(j, landPos.x, landPos.y, landPos.z);
          break;
        }
      }

      simPos.set(nextX, nextY, nextZ);

      const bx = Math.round(simPos.x);
      const by = Math.floor(simPos.y - 0.14);
      const bz = Math.round(simPos.z);
      if (WorldEngine.isSolidAt(bx, by, bz) && !WorldEngine.isLiquidAt(bx, by, bz)) {
        landPos.set(simPos.x, by + 1.05, simPos.z);
        for (let j = i + 1; j < pointCount; j++) {
          posAttr.setXYZ(j, landPos.x, landPos.y, landPos.z);
        }
        break;
      }
    }

    posAttr.needsUpdate = true;
    line.visible = true;
    if (hitWallNormal) {
      marker.position.copy(landPos);
      marker.lookAt(landPos.clone().add(hitWallNormal));
    } else {
      marker.rotation.set(-Math.PI / 2, 0, 0);
      marker.position.set(landPos.x, landPos.y + 0.04, landPos.z);
    }
    marker.visible = true;
  }

  function dtStep(v) { return v; }

  // Each player remembers the spawn tile they last used (keyed by player index). On a respawn a DIFFERENT
  // spawn tile is picked when there is one, and among the candidates the one with the fewest other players
  // around it wins (ties: the one whose nearest player is furthest away, then random).
  const lastSpawnKeyByPlayer = new Map();
  const SPAWN_CROWD_RADIUS = 9;

  function playersNearSpawn(spawnBlock, index) {
    const list = Array.isArray(WorldEngine.players) ? WorldEngine.players : [];
    let count = 0;
    let nearest = Infinity;
    for (const o of list) {
      if (!o || !o.pos || o.id === index || (o.hp !== undefined && o.hp <= 0)) continue;
      const d = Math.hypot(o.pos.x - spawnBlock.x, o.pos.z - spawnBlock.z);
      if (d <= SPAWN_CROWD_RADIUS) count++;
      if (d < nearest) nearest = d;
    }
    return { count, nearest };
  }

  function spawnPointFromBlock(chosen, index, crowded) {
    const ringOffset = crowded ? ((index % 4) - 1.5) * 1.4 : 0;
    const sx = Math.max(-20, Math.min(20, Math.round(chosen.x + ringOffset)));
    const sz = Math.max(-20, Math.min(20, Math.round(chosen.z + (crowded ? (((index >> 1) % 2) * 2 - 1) * 1.4 : 0))));
    return { x: sx, y: Math.max(chosen.y + 0.02, findSurfaceY(sx, sz)), z: sz };
  }

  // opts.respawn = true -> use the "remember my last spawn" rules above; otherwise (match start / world build)
  // players take spawn tile  index % count  as before, and that tile is remembered.
  function findSpawnPointForPlayer(index, opts = {}) {
    const spawns = [];
    for (const b of blocksMap.values()) {
      if (b.type === 'spawn') spawns.push(b);
    }
    if (spawns.length > 0) {
      const keyOf = b => `${b.x},${b.y},${b.z}`;
      let chosen;
      if (opts.respawn) {
        const last = lastSpawnKeyByPlayer.get(index);
        let candidates = spawns.filter(b => keyOf(b) !== last);
        if (candidates.length === 0) candidates = spawns;
        let bestScore = null;
        const ties = [];
        for (const b of candidates) {
          const { count, nearest } = playersNearSpawn(b, index);
          const score = [count, -Math.min(nearest, 999)];
          if (bestScore === null || score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1] - 1e-6)) {
            bestScore = score;
            ties.length = 0;
            ties.push(b);
          } else if (score[0] === bestScore[0] && Math.abs(score[1] - bestScore[1]) <= 1e-6) {
            ties.push(b);
          }
        }
        chosen = ties[Math.floor(Math.random() * ties.length)];
      } else {
        chosen = spawns[index % spawns.length];
      }
      lastSpawnKeyByPlayer.set(index, keyOf(chosen));
      const crowded = opts.respawn
        ? playersNearSpawn(chosen, index).nearest < 1.5
        : index >= spawns.length;
      return spawnPointFromBlock(chosen, index, crowded);
    }
    const angle = (index / Math.max(1, state.playerCount)) * Math.PI * 2;
    const radius = state.playerCount > 1 ? 3.2 : 1.5;
    const fx = Math.max(-20, Math.min(20, Math.round(Math.cos(angle) * radius)));
    const fz = Math.max(-20, Math.min(20, Math.round(Math.sin(angle) * radius)));
    return { x: fx, y: findSurfaceY(fx, fz), z: fz };
  }

  function forgetSpawnHistory() { lastSpawnKeyByPlayer.clear(); }

  function createPlayerEntity(index, startX, startZ, charCfg, explicitY = null) {
    const rig = buildBlockyCharacterRig(charCfg);
    window.CharRig?.ground?.(rig);
    const y = explicitY !== null ? explicitY : findSurfaceY(startX, startZ);
    rig.root.position.set(startX, y, startZ);
    scene.add(rig.root);

    const pal = GameConfig.PLAYER_PALETTES[index] || GameConfig.PLAYER_PALETTES[0];
    const trajectoryVis = createTrajectoryPreviewVisual(pal.shirt);

    const inventory = GameConfig.DEFAULT_PLAYER_LOADOUT.filter(id => !(window.WeaponEngine && WeaponEngine.get(id) && WeaponEngine.get(id).ownership === 'pickup')); // pickup weapons are not carried from the start
    const defaultSelectedIdx = index === 0 ? 0 : (index === 1 ? 2 : (index % inventory.length));

    return {
      id: index,
      isBot: index >= (typeof StateStore.state.modeHumans === 'number' ? StateStore.state.modeHumans : 2),
      botTargetYaw: (index / GameConfig.MAX_PLAYERS) * Math.PI * 2,
      botDecisionTimer: 0.4 + index * 0.25,
      botStrafeSign: index % 2 === 0 ? 1 : -1,
      inventory,
      selectedSlotIndex: defaultSelectedIdx,
      points: 0,
      sniperZoomActive: false,
      sniperZoomPct: 20,
      throwPitch: 0.42,
      boomerangCharge: 0,
      boomerangCharging: false,
      boomerangFireHeld: false,
      activeBoomerangId: null,
      gassedTimer: 0,
      gassedEmitAccum: 0,
      tripWireAnchor: null,
      gliderOpen: false,
      jetpackActive: false,
      jetpackFuel: 100,
      jetpackMaxFuel: 100,
      trajectoryVis,
      spawnPos: new THREE.Vector3(startX, y, startZ),
      pos: new THREE.Vector3(startX, y, startZ),
      vel: new THREE.Vector3(0, 0, 0),
      yaw: index % 2 === 0 ? 0 : Math.PI,
      pitch: 0,
      orbitYaw: ((index % 4) - 1.5) * 0.55,
      orbitPitch: 0.42,
      orbitDist: 10.5,
      hp: 100,
      grounded: false,
      jumpCount: 0,
      maxJumps: 2,
      prevJumpHeld: false,
      inWater: false,
      isClimbing: false,
      climbNormalX: 0,
      climbNormalZ: 0,
      nearClimbSurface: null,
      floorSurface: 'normal',
      crouching: false,
      inBin: false,
      peakAirY: y,
      hazardCooldown: 0,
      stunTimer: 0,
      hitFlash: 0,
      attackAnim: 0,
      attackDuration: 0.34,
      attackType: 'swing',
      walkCycle: 0,
      rig
    };
  }

  return {
    THROWABLE_BOMB_IDS,
    fpsViewModel,
    get fpsCurrentToolMesh() { return fpsCurrentToolMesh; },
    generateFaceTexture,
    buildHeldToolMesh,
    buildBlockyCharacterRig,
    buildLegacyBlockyRig,
    updatePlayerHeldToolVisual,
    applyShieldSkin,
    setFpsShieldVisible,
    setPlayerShieldFpsTransparency,
    syncFpsViewModel,
    createTrajectoryPreviewVisual,
    computeBombLaunchState,
    updateBombTrajectoryPreview,
    findSpawnPointForPlayer,
    forgetSpawnHistory,
    createPlayerEntity
  };
})();
