'use strict';

window.GameplayEngine = (() => {
  const {
    getBlock, isSolidAt, isFullSolidAt, isLiquidAt, isClimbableAt, isBinAt,
    getHazardAt, getFloorSurfaceAt, findSurfaceY, findTeleportPartners, setBlock, removeBlock
  } = WorldEngine;

  // Per-level state. Every level owns a persistent context (blocks, entities, cars, swings,
  // scene group...). These bindings always point at the ACTIVE level's collections and are
  // rebound by WorldEngine.onContextActivated() (registered at the end of this module).
  const initialCtx = WorldEngine.getActiveContext();
  let scene = initialCtx.group;
  let blocksMap = initialCtx.blocksMap;
  let arrowTrapBlocks = initialCtx.arrowTrapBlocks;
  let animals = initialCtx.animals;
  let traps = initialCtx.traps;
  let collectibles = initialCtx.collectibles;
  let projectiles = initialCtx.projectiles;
  let activeBombs = initialCtx.activeBombs;
  let explosions = initialCtx.explosions;
  let droppedItems = initialCtx.droppedItems;
  let bubbles = initialCtx.bubbles;

  // `allPlayers` is every player in every level. `players` is the same-level view used by
  // all combat, AI, pickup and physics code: while a level is being simulated it holds only
  // that level's players, so nothing can hit, target or pick up across levels.
  const allPlayers = WorldEngine.players;
  let players = allPlayers;
  let simulatedCtx = null;

  function levelOfPlayer(p) {
    return WorldEngine.getPlayerContext(p);
  }

  function getPlayersInLevel(ctx) {
    return allPlayers.filter(p => p && WorldEngine.getPlayerContext(p) === ctx);
  }

  function getPlayerById(id) {
    return allPlayers.find(p => p && p.id === id) || null;
  }

  // Activates `ctx` and narrows `players` to that level's players (null = all players).
  function beginLevelSimulation(ctx) {
    WorldEngine.activateContext(ctx);
    simulatedCtx = ctx;
    players = getPlayersInLevel(ctx);
    return players;
  }

  function endLevelSimulation() {
    simulatedCtx = null;
    players = allPlayers;
  }

  const {
    THROWABLE_BOMB_IDS, fpsViewModel, updatePlayerHeldToolVisual,
    syncFpsViewModel, computeBombLaunchState, updateBombTrajectoryPreview,
    findSpawnPointForPlayer, createPlayerEntity, buildBlockyCharacterRig
  } = CharacterEngine;

  const state = StateStore.state;
  const saveAllSettings = StateStore.saveAllSettings;

  let latestActivePads = [];
  function setLatestActivePads(pads) { latestActivePads = pads; }

  function angleDelta(from, to) {
    let diff = (to - from + Math.PI) % (Math.PI * 2);
    if (diff < 0) diff += Math.PI * 2;
    return diff - Math.PI;
  }

  function triggerJoypadRumble(playerId, amount = 1.0, durationMs = 240) {
    try {
      const rawPads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pads = [];
      if (rawPads) {
        for (let i = 0; i < rawPads.length; i++) {
          if (rawPads[i]) pads.push(rawPads[i]);
        }
      }
      const pad = pads[playerId] || latestActivePads[playerId] || null;
      if (!pad) return;

      const weakMag = Math.min(1, Math.max(0.2, amount * 0.75));
      const strongMag = Math.min(1, Math.max(0.3, amount));

      if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
        pad.vibrationActuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude: weakMag,
          strongMagnitude: strongMag
        });
      } else if (Array.isArray(pad.hapticActuators) && pad.hapticActuators.length > 0) {
        const act = pad.hapticActuators[0];
        if (typeof act.pulse === 'function') {
          act.pulse(strongMag, durationMs);
        }
      }
    } catch {}
  }

  function awardPlayerPoints(playerId, pts, reason = '') {
    const p = getPlayerById(playerId);
    if (!p) return;
    p.points = (p.points || 0) + pts;
    if (reason && (playerId < 2 || state.playerCount <= 2)) {
      window.UIEngine?.showToast(`P${playerId + 1} +${pts} pts (${reason})`);
    }
  }

  // 'collect_coin' / 'collect_apple' as before; weapon and ammo pickups are tiles whose metadata says what they give
  function pickupTileInfo(name) {
    const m = window.TilesetEngine?.lookup?.(name)?.data?.metadata;
    if (m && m.collectType === 'weapon' && m.weaponId) return { type: 'weapon', weaponId: m.weaponId };
    if (m && m.collectType === 'ammo' && m.ammoType) return { type: 'ammo', ammoType: m.ammoType, amount: Number(m.amount) || 5 };
    return null;
  }
  function collectKindOf(tileName) { // 'coin' | 'apple' | the tile name for weapon / ammo pickups | null
    if (tileName === 'collect_coin') return 'coin';
    if (tileName === 'collect_apple') return 'apple';
    return pickupTileInfo(tileName) ? tileName : null;
  }
  function spawnCollectible(type, x, y, z) {
    const group = new THREE.Group();
    const pickup = pickupTileInfo(type);
    if (pickup) {
      let m = pickup.type === 'weapon' && window.WeaponEngine ? WeaponEngine.buildHeld(pickup.weaponId, null) : null;
      if (m) { m.scale.setScalar(1.4); m.rotation.x = -0.4; } // weapons lie along +Z; tip them so they read well while spinning
      else m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), new THREE.MeshLambertMaterial({ color: pickup.type === 'ammo' ? 0xfacc15 : 0x38bdf8 }));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.03, 6, 20), new THREE.MeshBasicMaterial({ color: pickup.type === 'ammo' ? 0xfacc15 : 0x22d3ee }));
      ring.rotation.x = Math.PI / 2; group.add(m, ring);
      const by = y + 0.55; group.position.set(x, by, z); scene.add(group);
      collectibles.push(Object.assign({ baseY: by, phase: Math.random() * Math.PI * 2, pos: group.position, mesh: group }, pickup));
      return;
    }
    if (type === 'coin') {
      const coinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.08, 16);
      coinGeo.rotateX(Math.PI / 2);
      const coinMat = new THREE.MeshLambertMaterial({
        color: 0xfacc15,
        emissive: 0xca8a04,
        emissiveIntensity: 0.45,
        metalness: 0.85,
        roughness: 0.2
      });
      const coinMesh = new THREE.Mesh(coinGeo, coinMat);
      coinMesh.castShadow = true;
      group.add(coinMesh);
    } else {
      const appleBody = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 12, 12),
        new THREE.MeshLambertMaterial({ color: 0xef4444, roughness: 0.35 })
      );
      appleBody.castShadow = true;
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.025, 0.14, 6),
        new THREE.MeshLambertMaterial({ color: 0x78350f, roughness: 0.8 })
      );
      stem.position.y = 0.22;
      const leaf = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.04, 0.07),
        new THREE.MeshLambertMaterial({ color: 0x22c55e, roughness: 0.5 })
      );
      leaf.position.set(0.06, 0.24, 0);
      leaf.rotation.z = 0.3;
      group.add(appleBody, stem, leaf);
    }

    const baseY = y + 0.45;
    group.position.set(x, baseY, z);
    scene.add(group);
    collectibles.push({
      type,
      baseY,
      phase: Math.random() * Math.PI * 2,
      pos: group.position,
      mesh: group
    });
  }

  let bulletImpactEffects = WorldEngine.getActiveContext().bulletImpactEffects;
  let stuckArrows = WorldEngine.getActiveContext().stuckArrows;

  function spawnBulletImpactEffect(hitPos, hitType = 'surface') {
    if (!scene || typeof THREE === 'undefined' || !hitPos) return;
    const isEntity = hitType === 'player' || hitType === 'animal';
    const color = isEntity ? 0xef4444 : 0xfef08a;
    const group = new THREE.Group();
    group.position.copy(hitPos);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.26, 14),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
    );
    const camPos = WorldEngine?.camera?.position;
    if (camPos) {
      ring.lookAt(camPos);
    } else {
      ring.rotation.x = -Math.PI / 2;
    }
    group.add(ring);

    const sparks = [];
    for (let s = 0; s < 6; s++) {
      const spark = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.08, 0.08),
        new THREE.MeshBasicMaterial({ color: s % 2 === 0 ? color : 0xffffff, transparent: true, opacity: 0.95 })
      );
      const angle = (s / 6) * Math.PI * 2;
      const speed = 2.4 + Math.random() * 2.2;
      spark.userData.vel = new THREE.Vector3(
        Math.cos(angle) * speed,
        1.3 + Math.random() * 2.1,
        Math.sin(angle) * speed
      );
      group.add(spark);
      sparks.push(spark);
    }

    scene.add(group);
    bulletImpactEffects.push({ group, ring, sparks, age: 0, maxAge: 0.3 });
  }

  function lodgeArrowProjectile(proj, hitPos, attachedEntity = null, entityType = null) {
    if (!proj || !proj.mesh) return;
    proj.mesh.position.copy(hitPos);
    const arrowEntry = {
      mesh: proj.mesh,
      pos: hitPos.clone(),
      attachedEntity,
      entityType,
      offset: (attachedEntity && attachedEntity.pos)
        ? hitPos.clone().sub(attachedEntity.pos)
        : new THREE.Vector3(),
      age: 0
    };
    stuckArrows.push(arrowEntry);
  }

  function findNearbyStuckArrow(player, maxDist = 1.85) {
    if (!player || !player.pos) return null;
    let best = null;
    let bestDist = maxDist;
    for (const arr of stuckArrows) {
      if (!arr || !arr.pos) continue;
      const dx = player.pos.x - arr.pos.x;
      const dz = player.pos.z - arr.pos.z;
      const dy = Math.abs((player.pos.y + 0.6) - arr.pos.y);
      const horizDist = Math.hypot(dx, dz);
      if (horizDist <= bestDist && dy <= 1.8) {
        bestDist = horizDist;
        best = arr;
      }
    }
    return best;
  }

  function collectStuckArrowForPlayer(player, arrowEntry) {
    if (!player || !arrowEntry) return false;
    const idx = stuckArrows.indexOf(arrowEntry);
    if (idx === -1) return false;
    if (arrowEntry.mesh && scene) {
      scene.remove(arrowEntry.mesh);
    }
    stuckArrows.splice(idx, 1);

    if (Array.isArray(player.inventory) && !player.inventory.includes('bow')) {
      player.inventory.push('bow');
    }
    window.StateStore.matsOf(player).wood = (window.StateStore.matsOf(player).wood || 0) + 1;
    window.WeaponEngine?.addAmmo?.(player, 'arrow', 1);
    window.SoundEngine?.playCollectCoin?.();
    window.UIEngine?.showPlayerToast?.(player.id, 'Collected Arrow!');
    window.UIEngine?.updateMaterialsHUD?.();
    return true;
  }

  function spawnExplosionEffect(center, radius) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 14), mat);
    sphere.position.copy(center);
    scene.add(sphere);

    const ringMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.9 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.55, 20), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(center.x, center.y + 0.08, center.z);
    scene.add(ring);

    explosions.push({ center: center.clone(), maxRadius: radius, age: 0, duration: 0.42, sphere, ring });
  }

  function detonateAt(center, radius, damage, ownerId = -1, knockbackForce = 14, sourceLabel = 'Explosion') {
    spawnExplosionEffect(center, radius);
    window.SoundEngine?.playExplosion?.();

    // cars take blast damage directly (a driver inside is covered by this, so skip them below)
    for (let ci = driveableCars.length - 1; ci >= 0; ci--) {
      const car = driveableCars[ci];
      if (!car || !car.pos) continue;
      const dist = Math.max(0, Math.hypot(car.pos.x - center.x, car.pos.y + 0.6 - center.y, car.pos.z - center.z) - 1.3);
      if (dist <= radius) {
        const falloff = Math.max(0.35, 1 - (dist / (radius + 0.5)) * 0.65);
        damageCar(car, Math.max(8, Math.round(damage * falloff)), ownerId, sourceLabel);
      }
    }

    for (const targetP of players) {
      if (targetP.drivingCarId !== null && targetP.drivingCarId !== undefined) continue;
      const targetCenter = targetP.pos.clone().add(new THREE.Vector3(0, targetP.crouching ? 0.45 : 0.85, 0));
      const dist = targetCenter.distanceTo(center);
      if (dist <= radius) {
        const falloff = Math.max(0.35, 1 - (dist / (radius + 0.5)) * 0.65);
        const dmg = Math.max(8, Math.round(damage * falloff));
        const kbDir = targetCenter.clone().sub(center).setY(0);
        if (kbDir.lengthSq() < 0.001) {
          kbDir.set(Math.sin(targetP.yaw), 0, Math.cos(targetP.yaw));
        } else {
          kbDir.normalize();
        }
        damagePlayer(targetP, dmg, kbDir, knockbackForce * falloff, sourceLabel, ownerId);
      }
    }

    for (let i = animals.length - 1; i >= 0; i--) {
      const a = animals[i];
      const dist = a.pos.distanceTo(center);
      if (dist <= radius) {
        a.hp -= damage;
        a.hitFlash = 0.25;
        if (a.hp <= 0) {
          if (ownerId >= 0) awardPlayerPoints(ownerId, 25, a.kind);
          dropAnimalLoot(a);
          scene.remove(a.mesh);
          animals.splice(i, 1);
        }
      }
    }

    const rInt = Math.ceil(radius * 0.65);
    const cx = Math.round(center.x);
    const cy = Math.round(center.y);
    const cz = Math.round(center.z);
    for (let dx = -rInt; dx <= rInt; dx++) {
      for (let dy = -1; dy <= rInt; dy++) {
        for (let dz = -rInt; dz <= rInt; dz++) {
          const bx = cx + dx;
          const by = cy + dy;
          const bz = cz + dz;
          if (by <= 0) continue;
          const d = Math.hypot(bx - center.x, by - center.y, bz - center.z);
          if (d <= radius * 0.62) {
            const b = getBlock(bx, by, bz);
            if (b && !['spawn', 'water', 'building'].includes(b.type)) {
              const def = GameConfig.BLOCK_DEFS[b.type];
              if (def?.drop) spawnDroppedMaterial(def.drop, bx, by, bz);
              removeBlock(bx, by, bz, true);
            }
          }
        }
      }
    }
  }

  function throwBombDevice(player, kind) {
    const { startPos, velocity } = computeBombLaunchState(player, kind);

    const group = new THREE.Group();
    const bodyMat = new THREE.MeshLambertMaterial({
      color: kind === 'remote_bomb' ? 0x1d4ed8 : (kind === 'mine' ? 0x334155 : 0xb91c1c),
      metalness: 0.6,
      roughness: 0.3
    });
    const ledMat = new THREE.MeshBasicMaterial({
      color: kind === 'remote_bomb' ? 0x38bdf8 : (kind === 'mine' ? 0xf43f5e : 0xfacc15)
    });

    const body = new THREE.Mesh(
      kind === 'mine' ? new THREE.CylinderGeometry(0.28, 0.32, 0.14, 14) : new THREE.SphereGeometry(0.2, 12, 12),
      bodyMat
    );
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), ledMat);
    led.position.y = kind === 'mine' ? 0.1 : 0.18;
    group.add(body, led);
    group.position.copy(startPos);
    group.castShadow = true;
    scene.add(group);

    activeBombs.push({
      kind,
      ownerId: player.id,
      pos: startPos,
      vel: velocity,
      attached: false,
      surfaceNormal: null,
      armed: kind !== 'mine',
      armDelay: kind === 'mine' ? 0.55 : 0,
      ownerCleared: false,
      fuseLeft: kind === 'time_bomb' ? 5.0 : null,
      damage: kind === 'remote_bomb' ? 50 : (kind === 'mine' ? 48 : 52),
      radius: GameConfig.EXPLOSION_RADIUS,
      led,
      mesh: group
    });

    if (kind === 'remote_bomb') {
      window.UIEngine?.showToast(`P${player.id + 1} threw Remote Bomb — sticks to any wall! Press Attack again to detonate`);
    } else if (kind === 'mine') {
      window.UIEngine?.showToast(`P${player.id + 1} threw Mine — watch your step, anyone (including you) can trigger it!`);
    } else if (kind === 'time_bomb') {
      window.UIEngine?.showToast(`P${player.id + 1} threw Time Bomb — 5s fuse!`);
    }
  }

  function detonatePlayerRemoteBombs(player) {
    let triggered = 0;
    for (let i = activeBombs.length - 1; i >= 0; i--) {
      const b = activeBombs[i];
      if (b.kind === 'remote_bomb' && b.ownerId === player.id) {
        const blastCenter = b.pos.clone();
        const blastRadius = b.radius;
        const blastDmg = b.damage;
        scene.remove(b.mesh);
        activeBombs.splice(i, 1);
        detonateAt(blastCenter, blastRadius, blastDmg, player.id, 14, `P${player.id + 1}'s Remote Bomb`);
        triggered++;
      }
    }
    return triggered > 0;
  }


  let activeBoomerangs = WorldEngine.getActiveContext().activeBoomerangs;
  let nextBoomerangId = 1;

  function createBoomerangMesh() {
    const g = new THREE.Group();
    const woodMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const trimMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const armA = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.10, 0.18), woodMat);
    armA.position.set(0.22, 0, -0.12);
    armA.rotation.y = 0.52;
    const armB = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.10, 0.18), trimMat);
    armB.position.set(0.22, 0, 0.16);
    armB.rotation.y = -0.52;
    const hub = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), trimMat);
    hub.position.set(0.05, 0.04, 0.02);
    g.add(armA, armB, hub);
    return g;
  }

  function hasActiveBoomerangForPlayer(player) {
    if (!player) return false;
    return activeBoomerangs.some(bm => bm.ownerId === player.id);
  }

  function collectBoomerangForPlayer(player, bm) {
    if (!player || !bm) return;
    const idx = activeBoomerangs.indexOf(bm);
    if (idx !== -1) activeBoomerangs.splice(idx, 1);
    if (bm.mesh) scene.remove(bm.mesh);
    player.activeBoomerangId = null;
    player.boomerangCharge = 0;
    player.boomerangCharging = false;
    if (!player.inventory.includes('boomerang')) {
      player.inventory.push('boomerang');
    }
    const bmSlot = player.inventory.indexOf('boomerang');
    if (bmSlot !== -1 && (getEquippedItemForPlayer(player)?.id !== 'boomerang')) {
      player.selectedSlotIndex = bmSlot;
    }
    window.SoundEngine?.playCollectCoin?.();
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(player.id, `P${player.id + 1} caught/collected Boomerang!`);
    }
  }

  function throwBoomerangForPlayer(player, chargeRatio = 0) {
    if (!player || !player.pos) return;
    if (hasActiveBoomerangForPlayer(player)) return;

    const clampedCharge = Math.max(0, Math.min(1, chargeRatio || 0));
    const dir = new THREE.Vector3();
    if (state.cameraMode === 'fps' && WorldEngine?.camera) {
      WorldEngine.camera.getWorldDirection(dir);
      if (dir.lengthSq() < 0.0001) {
        dir.set(Math.sin(player.yaw), Math.sin(player.pitch || 0), Math.cos(player.yaw));
      }
      dir.normalize();
    } else if (state.cameraMode === 'fps') {
      dir.set(
        Math.sin(player.yaw) * Math.cos(player.pitch || 0),
        Math.sin(player.pitch || 0),
        Math.cos(player.yaw) * Math.cos(player.pitch || 0)
      ).normalize();
    } else {
      dir.set(Math.sin(player.yaw), 0.05, Math.cos(player.yaw)).normalize();
    }

    const baseEyeY = player.pos.y + (player.crouching ? 0.72 : 1.32);
    const startOrigin = (state.cameraMode === 'fps' && WorldEngine?.camera)
      ? WorldEngine.camera.position.clone()
      : new THREE.Vector3(player.pos.x, baseEyeY, player.pos.z);

    const startPos = new THREE.Vector3(
      startOrigin.x + dir.x * 1.15,
      (state.cameraMode === 'fps' ? startOrigin.y - 0.14 : baseEyeY) + dir.y * 0.65,
      startOrigin.z + dir.z * 1.15
    );

    const speed = 13.5 + clampedCharge * 19.5;
    const maxDist = 8.5 + clampedCharge * 18.5;
    const dmg = Math.round(22 + clampedCharge * 18);
    const kb = 8 + clampedCharge * 7;

    const mesh = createBoomerangMesh();
    mesh.position.copy(startPos);
    scene.add(mesh);

    const bmId = nextBoomerangId++;
    player.activeBoomerangId = bmId;
    player.boomerangCharge = 0;
    player.boomerangCharging = false;

    activeBoomerangs.push({
      id: bmId,
      ownerId: player.id,
      pos: startPos.clone(),
      startPos: startPos.clone(),
      vel: dir.clone().multiplyScalar(speed),
      speed,
      maxDist,
      damage: dmg,
      knockback: kb,
      state: 'flying',
      spinAngle: 0,
      hitCooldowns: {},
      mesh
    });

    triggerWeaponAnimation(player, 'swing', 0.28);
    window.SoundEngine?.playUseWeapon?.();
  }

  function setBoomerangFireHeld(player, isHeld) {
    if (!player) return;
    if (player.drivingCarId) isHeld = false;   // Square/F is the accelerator while driving
    const wasHeld = !!player.boomerangFireHeld;
    player.boomerangFireHeld = !!isHeld;
    const equipped = getEquippedItemForPlayer(player);
    const ownsActive = hasActiveBoomerangForPlayer(player);

    if (isHeld && !wasHeld) {
      if (!ownsActive && equipped && equipped.id === 'boomerang') {
        player.boomerangCharging = true;
        player.boomerangCharge = 0;
      }
    } else if (!isHeld && wasHeld) {
      if (player.boomerangCharging && !ownsActive) {
        const ratio = player.boomerangCharge || 0;
        throwBoomerangForPlayer(player, ratio);
      }
      player.boomerangCharging = false;
      player.boomerangCharge = 0;
    }
  }

  let fartGasClouds = WorldEngine.getActiveContext().fartGasClouds;
  let fartGasShots = WorldEngine.getActiveContext().fartGasShots;

  function spawnGreenGasCloud(x, y, z, scaleBase = 1.0) {
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.56,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42 * scaleBase, 1), cloudMat);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    fartGasClouds.push({
      pos: new THREE.Vector3(x, y, z),
      age: 0,
      maxAge: 6.5,
      baseScale: scaleBase,
      driftSeed: Math.random() * Math.PI * 2,
      mesh,
      mat: cloudMat
    });
  }

  function fireFartGun(player) {
    if (!player || !player.pos) return;
    const dir = new THREE.Vector3();
    if (state.cameraMode === 'fps' && WorldEngine?.camera) {
      WorldEngine.camera.getWorldDirection(dir);
      if (dir.lengthSq() < 0.0001) {
        dir.set(Math.sin(player.yaw), Math.sin(player.pitch || 0), Math.cos(player.yaw));
      }
      dir.normalize();
    } else if (state.cameraMode === 'fps') {
      dir.set(
        Math.sin(player.yaw) * Math.cos(player.pitch || 0),
        Math.sin(player.pitch || 0),
        Math.cos(player.yaw) * Math.cos(player.pitch || 0)
      ).normalize();
    } else {
      dir.set(Math.sin(player.yaw), 0.04, Math.cos(player.yaw)).normalize();
    }

    const baseEyeY = player.pos.y + (player.crouching ? 0.72 : 1.32);
    const origin = (state.cameraMode === 'fps' && WorldEngine?.camera)
      ? WorldEngine.camera.position.clone()
      : new THREE.Vector3(player.pos.x, baseEyeY, player.pos.z);

    const startPos = new THREE.Vector3(
      origin.x + dir.x * 1.15,
      (state.cameraMode === 'fps' ? origin.y - 0.14 : baseEyeY) + dir.y * 0.65,
      origin.z + dir.z * 1.15
    );

    const isFps = state.cameraMode === 'fps';
    const mat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.88,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(isFps ? 0.38 : 0.30, 1), mat);
    mesh.position.copy(startPos);
    scene.add(mesh);

    // Emit an immediate visible green gas puff right at the muzzle
    spawnGreenGasCloud(
      startPos.x + dir.x * 0.25,
      startPos.y + dir.y * 0.25,
      startPos.z + dir.z * 0.25,
      isFps ? 0.95 : 0.75
    );

    fartGasShots.push({
      ownerId: player.id,
      pos: startPos.clone(),
      vel: dir.clone().multiplyScalar(17.5),
      traveled: 0,
      maxRange: 18.0,
      trailAccum: 0,
      mesh,
      mat
    });
    triggerWeaponAnimation(player, 'shoot', 0.25);
    window.SoundEngine?.playUseWeapon?.();
  }

  function updateFartGasSystem(dt) {
    syncSpecialObjectsVisibilityInEditMode();
    for (const p of players) {
      if (!p || !p.pos) continue;
      if (p.inWater) {
        if ((p.gassedTimer || 0) > 0) {
          p.gassedTimer = 0;
          p.gassedEmitAccum = 0;
          if (p.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showPlayerToast?.(p.id, `P${p.id + 1} washed off the green gas in water!`);
          }
        }
        continue;
      }
      if ((p.gassedTimer || 0) > 0) {
        p.gassedTimer = Math.max(0, p.gassedTimer - dt);
        p.gassedEmitAccum = (p.gassedEmitAccum || 0) + dt;
        if (p.gassedEmitAccum >= 0.24) {
          p.gassedEmitAccum = 0;
          const jx = (Math.random() - 0.5) * 0.45;
          const jz = (Math.random() - 0.5) * 0.45;
          spawnGreenGasCloud(
            p.pos.x + jx,
            p.pos.y + (p.crouching ? 0.45 : 0.95),
            p.pos.z + jz,
            0.9 + Math.random() * 0.35
          );
        }
      }
    }

    for (let i = fartGasShots.length - 1; i >= 0; i--) {
      const shot = fartGasShots[i];
      if (!shot || !shot.pos || !shot.mesh) {
        fartGasShots.splice(i, 1);
        continue;
      }
      const stepDist = shot.vel.length() * dt;
      const nx = shot.pos.x + shot.vel.x * dt;
      const ny = shot.pos.y + shot.vel.y * dt;
      const nz = shot.pos.z + shot.vel.z * dt;
      shot.traveled += stepDist;

      let hitTargetPlayer = null;
      for (const otherP of players) {
        if (!otherP || !otherP.pos || otherP.id === shot.ownerId) continue;
        if ((otherP.hp || 0) <= 0) continue;
        const pMidY = otherP.pos.y + (otherP.crouching ? 0.55 : 1.0);
        const hDist = Math.hypot(otherP.pos.x - nx, otherP.pos.z - nz);
        const vDist = Math.abs(pMidY - ny);
        if (hDist <= 1.15 && vDist <= 1.35) {
          hitTargetPlayer = otherP;
          break;
        }
      }

      const hitBlock = isSolidAt(Math.round(nx), Math.round(ny), Math.round(nz));
      if (hitTargetPlayer) {
        hitTargetPlayer.gassedTimer = 12.0;
        hitTargetPlayer.gassedEmitAccum = 0.24;
        spawnGreenGasCloud(hitTargetPlayer.pos.x, hitTargetPlayer.pos.y + 0.95, hitTargetPlayer.pos.z, 1.25);
        damagePlayer(
          hitTargetPlayer,
          10,
          shot.vel.clone().normalize(),
          3,
          `P${shot.ownerId + 1}'s Fart Gun`,
          shot.ownerId
        );
        if (shot.ownerId < 2 || state.playerCount <= 2) {
          window.UIEngine?.showToast(`P${shot.ownerId + 1} gassed P${hitTargetPlayer.id + 1}! (Jump in water to wash off)`);
        }
        scene.remove(shot.mesh);
        fartGasShots.splice(i, 1);
        continue;
      }

      if (hitBlock || shot.traveled >= shot.maxRange) {
        spawnGreenGasCloud(shot.pos.x, shot.pos.y, shot.pos.z, 1.05);
        scene.remove(shot.mesh);
        fartGasShots.splice(i, 1);
        continue;
      }

      shot.pos.set(nx, ny, nz);
      shot.mesh.position.copy(shot.pos);
      shot.mesh.rotation.y += dt * 7;
      shot.mesh.scale.setScalar(1 + Math.min(0.9, shot.traveled * 0.06));
      shot.trailAccum = (shot.trailAccum || 0) + dt;
      if (shot.trailAccum >= 0.07) {
        shot.trailAccum = 0;
        spawnGreenGasCloud(shot.pos.x, shot.pos.y, shot.pos.z, 0.55);
      }
    }

    for (let i = fartGasClouds.length - 1; i >= 0; i--) {
      const cl = fartGasClouds[i];
      if (!cl || !cl.mesh || !cl.mat) {
        fartGasClouds.splice(i, 1);
        continue;
      }
      cl.age += dt;
      if (cl.age >= cl.maxAge) {
        scene.remove(cl.mesh);
        fartGasClouds.splice(i, 1);
        continue;
      }
      const lifeRatio = 1 - (cl.age / cl.maxAge);
      cl.pos.y += dt * 0.14;
      cl.pos.x += Math.sin(cl.age * 1.4 + cl.driftSeed) * dt * 0.12;
      cl.mesh.position.copy(cl.pos);
      cl.mesh.rotation.y += dt * 0.6;
      const expand = cl.baseScale * (1 + (cl.age / cl.maxAge) * 0.65);
      cl.mesh.scale.setScalar(expand);
      cl.mat.opacity = Math.max(0, 0.54 * lifeRatio);
    }
  }


  const TRIP_WIRE_MAX_LEN = 5.0;
  let activeTripWires = WorldEngine.getActiveContext().activeTripWires;
  let pendingTripWireVisuals = WorldEngine.getActiveContext().pendingTripWireVisuals;

  function createWireSegmentMesh(colorHex = 0xffffff, radius = 0.028) {
    const g = new THREE.Group();
    const wireMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1.0, 8), wireMat);
    cyl.rotation.x = Math.PI / 2;
    g.add(cyl);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 1)
    ]);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff });
    const whiteLine = new THREE.Line(lineGeo, lineMat);
    g.add(whiteLine);

    const pinMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const pinA = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), pinMat);
    const pinB = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), pinMat);
    g.add(pinA, pinB);

    g.userData = { cyl, wireMat, whiteLine, lineMat, pinA, pinB };
    return g;
  }

  function positionWireMeshBetween(group, startVec, endVec, colorHex = null, showLine = true, showBar = false) {
    if (!group || !startVec || !endVec) return;
    const { cyl, wireMat, whiteLine, lineMat, pinA, pinB } = group.userData || {};
    if (colorHex !== null) {
      if (wireMat) wireMat.color.setHex(colorHex);
      if (lineMat) lineMat.color.setHex(colorHex);
    }
    const mid = startVec.clone().add(endVec).multiplyScalar(0.5);
    const len = Math.max(0.02, startVec.distanceTo(endVec));
    if (cyl) {
      cyl.visible = !!showBar;
      cyl.position.copy(mid);
      cyl.scale.set(1, 1, len);
      cyl.lookAt(endVec);
    }
    if (whiteLine && whiteLine.geometry) {
      whiteLine.visible = !!showLine;
      const posAttr = whiteLine.geometry.getAttribute('position');
      if (posAttr) {
        posAttr.setXYZ(0, startVec.x, startVec.y, startVec.z);
        posAttr.setXYZ(1, endVec.x, endVec.y, endVec.z);
        posAttr.needsUpdate = true;
      }
      whiteLine.geometry.computeBoundingSphere();
    }
    if (pinA) {
      pinA.visible = true;
      pinA.position.copy(startVec);
    }
    if (pinB) {
      pinB.visible = true;
      pinB.position.copy(endVec);
    }
  }

  function removePendingTripWireVisual(playerId) {
    const vis = pendingTripWireVisuals.get(playerId);
    if (vis) {
      scene.remove(vis);
      pendingTripWireVisuals.delete(playerId);
    }
  }

  function cancelTripWireForPlayer(player, silent = false) {
    if (!player) return false;
    const hadAnchor = !!player.tripWireAnchor;
    player.tripWireAnchor = null;
    removePendingTripWireVisual(player.id);
    if (hadAnchor && !silent) {
      window.SoundEngine?.playUseWeapon?.();
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, `P${player.id + 1} canceled Trip Wire anchor`);
      }
    }
    return hadAnchor;
  }

  function findTripWireSurfacePoint(player, maxReach = 14.0) {
    if (!player || !player.pos) return null;
    const dir = new THREE.Vector3();
    let origin;
    if (state.cameraMode === 'fps' && WorldEngine?.camera && player.id === 0) {
      WorldEngine.camera.getWorldDirection(dir);
      origin = WorldEngine.camera.position.clone();
    } else if (state.cameraMode === 'fps') {
      dir.set(
        Math.sin(player.yaw) * Math.cos(player.pitch || 0),
        Math.sin(player.pitch || 0),
        Math.cos(player.yaw) * Math.cos(player.pitch || 0)
      ).normalize();
      origin = new THREE.Vector3(
        player.pos.x,
        player.pos.y + (player.crouching ? 0.72 : 1.32),
        player.pos.z
      );
    } else {
      dir.set(Math.sin(player.yaw), -0.08, Math.cos(player.yaw)).normalize();
      origin = new THREE.Vector3(
        player.pos.x,
        player.pos.y + (player.crouching ? 0.65 : 1.05),
        player.pos.z
      );
    }
    if (dir.lengthSq() < 0.0001) return null;
    dir.normalize();

    const step = 0.08;
    let prevPos = origin.clone();
    for (let d = 0.25; d <= maxReach; d += step) {
      const p = origin.clone().addScaledVector(dir, d);
      const bx = Math.round(p.x);
      const by = Math.round(p.y);
      const bz = Math.round(p.z);
      if (isSolidAt(bx, by, bz)) {
        const surfPoint = prevPos.clone().lerp(p, 0.45);
        return {
          point: surfPoint,
          blockKey: `${bx},${by},${bz}`
        };
      }
      prevPos.copy(p);
    }
    return null;
  }

  function getPlayerWireHandPoint(player) {
    const fwdX = Math.sin(player.yaw);
    const fwdZ = Math.cos(player.yaw);
    return new THREE.Vector3(
      player.pos.x + fwdX * 0.45,
      player.pos.y + (player.crouching ? 0.62 : 1.05),
      player.pos.z + fwdZ * 0.45
    );
  }

  function evaluateTripWireCandidate(player) {
    const startPt = player.tripWireAnchor?.point;
    const handPt = getPlayerWireHandPoint(player);
    const aimedSurface = findTripWireSurfacePoint(player, 14.0);
    if (!startPt) {
      return { endPt: handPt, colorHex: 0xffffff, valid: false };
    }
    if (aimedSurface) {
      const dist = startPt.distanceTo(aimedSurface.point);
      const isValid = dist >= 0.25 && dist <= TRIP_WIRE_MAX_LEN;
      return {
        endPt: aimedSurface.point.clone(),
        colorHex: isValid ? 0x22c55e : 0xef4444,
        valid: isValid,
        dist,
        aimedSurface
      };
    }
    const handDist = startPt.distanceTo(handPt);
    const isValid = handDist >= 0.25 && handDist <= TRIP_WIRE_MAX_LEN;
    return {
      endPt: handPt,
      colorHex: isValid ? 0x22c55e : 0xef4444,
      valid: false,
      dist: handDist,
      aimedSurface: null
    };
  }

  function fireTripWire(player) {
    if (!player || !player.pos) return;
    const hit = findTripWireSurfacePoint(player, 14.0);
    if (!hit) {
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Aim at a block surface to attach Trip Wire!');
      }
      return;
    }

    if (!player.tripWireAnchor) {
      player.tripWireAnchor = {
        point: hit.point.clone(),
        blockKey: hit.blockKey
      };
      const vis = createWireSegmentMesh(0x22c55e, 0.026);
      positionWireMeshBetween(vis, hit.point, getPlayerWireHandPoint(player), 0x22c55e, true, true);
      scene.add(vis);
      pendingTripWireVisuals.set(player.id, vis);
      triggerWeaponAnimation(player, 'shoot', 0.24);
      window.SoundEngine?.playUseWeapon?.();
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(
          player.id,
          `P${player.id + 1} attached Trip Wire start — aim at 2nd face (green = valid, red = invalid) or press Circle to cancel`
        );
      }
      return;
    }

    const startPt = player.tripWireAnchor.point.clone();
    const endPt = hit.point.clone();
    const wireLen = startPt.distanceTo(endPt);

    if (wireLen < 0.25) {
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Fire at a different surface point for the other end!');
      }
      return;
    }

    if (wireLen > TRIP_WIRE_MAX_LEN) {
      window.SoundEngine?.playUseWeapon?.();
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(
          player.id,
          `Trip Wire too long (${wireLen.toFixed(1)} / 5.0 blocks max) — cannot connect!`
        );
      }
      return;
    }

    const armedMesh = createWireSegmentMesh(0xef4444, 0.026);
    positionWireMeshBetween(armedMesh, startPt, endPt, 0xef4444, true, true);
    scene.add(armedMesh);

    activeTripWires.push({
      ownerId: player.id,
      start: startPt,
      end: endPt,
      armTimer: 3.0,
      mesh: armedMesh
    });

    player.tripWireAnchor = null;
    removePendingTripWireVisual(player.id);
    triggerWeaponAnimation(player, 'shoot', 0.26);
    window.SoundEngine?.playUseWeapon?.();
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(
        player.id,
        `P${player.id + 1} set Trip Wire (${wireLen.toFixed(1)} blocks) — flashing red for 3s before arming!`
      );
    }
  }

  function distancePointToSegment(pt, segA, segB) {
    const ab = segB.clone().sub(segA);
    const lenSq = ab.lengthSq();
    if (lenSq < 0.000001) return { dist: pt.distanceTo(segA), closest: segA.clone() };
    const t = Math.max(0, Math.min(1, pt.clone().sub(segA).dot(ab) / lenSq));
    const closest = segA.clone().addScaledVector(ab, t);
    return { dist: pt.distanceTo(closest), closest };
  }

  function segmentIntersectsSegment(p1, p2, q1, q2, hitRadius = 0.58) {
    const distStart = distancePointToSegment(p1, q1, q2);
    if (distStart.dist <= hitRadius) return distStart.closest;
    const distEnd = distancePointToSegment(p2, q1, q2);
    if (distEnd.dist <= hitRadius) return distEnd.closest;
    const moveLen = p1.distanceTo(p2);
    const steps = Math.max(2, Math.min(12, Math.ceil(moveLen / 0.15)));
    for (let s = 1; s < steps; s++) {
      const midPt = p1.clone().lerp(p2, s / steps);
      const res = distancePointToSegment(midPt, q1, q2);
      if (res.dist <= hitRadius) return res.closest;
    }
    return null;
  }

  function updateTripWires(dt) {
    // 1) Pending 1-point attachment: draw to potential target surface face when aiming (green if valid <=5 blocks, red if invalid)
    for (const p of players) {
      if (!p || !p.pos) continue;
      if (!p.tripWireAnchor) {
        if (pendingTripWireVisuals.has(p.id)) {
          removePendingTripWireVisual(p.id);
        }
        continue;
      }

      let vis = pendingTripWireVisuals.get(p.id);
      if (!vis) {
        vis = createWireSegmentMesh(0x22c55e, 0.026);
        scene.add(vis);
        pendingTripWireVisuals.set(p.id, vis);
      }

      const candidate = evaluateTripWireCandidate(p);
      positionWireMeshBetween(vis, p.tripWireAnchor.point, candidate.endPt, candidate.colorHex, true, true);
    }

    // 2) Active / initializing trip wires
    for (let i = activeTripWires.length - 1; i >= 0; i--) {
      const tw = activeTripWires[i];
      if (!tw || !tw.start || !tw.end || !tw.mesh) {
        activeTripWires.splice(i, 1);
        continue;
      }

      // Flash red while initializing for 3 seconds
      if ((tw.armTimer || 0) > 0) {
        tw.armTimer = Math.max(0, tw.armTimer - dt);
        const flashOn = Math.floor(tw.armTimer * 10) % 2 === 0;
        positionWireMeshBetween(tw.mesh, tw.start, tw.end, 0xef4444, flashOn, flashOn);
        for (const p of players) {
          if (p && p.pos) {
            p._prevTripWirePos = p.pos.clone();
            p._prevTripWireCrouch = !!p.crouching;
          }
        }
        continue;
      }

      // Active state: solid white line between start and end, and remove the middle cylinder bar
      positionWireMeshBetween(tw.mesh, tw.start, tw.end, 0xffffff, true, false);

      let triggeredContact = null;
      for (const p of players) {
        if (!p || !p.pos || (p.hp || 0) <= 0) continue;

        const prevPos = p._prevTripWirePos || p.pos;
        const prevCrouch = p._prevTripWireCrouch !== undefined ? p._prevTripWireCrouch : !!p.crouching;
        const currCrouch = !!p.crouching;

        const minH = 0.05;
        const maxH = currCrouch ? 0.95 : 1.55;
        const samples = 6;
        for (let hIdx = 0; hIdx < samples; hIdx++) {
          const frac = hIdx / (samples - 1);
          const hOff = minH + (maxH - minH) * frac;
          const prevHOff = 0.05 + ((prevCrouch ? 0.95 : 1.55) - 0.05) * frac;
          const segStart = new THREE.Vector3(prevPos.x, prevPos.y + prevHOff, prevPos.z);
          const segEnd = new THREE.Vector3(p.pos.x, p.pos.y + hOff, p.pos.z);
          const hitPt = segmentIntersectsSegment(segStart, segEnd, tw.start, tw.end, 0.58);
          if (hitPt) {
            triggeredContact = hitPt;
            break;
          }
        }
        if (triggeredContact) break;
      }

      if (triggeredContact) {
        scene.remove(tw.mesh);
        activeTripWires.splice(i, 1);
        window.SoundEngine?.playExplosion?.();
        detonateAt(
          triggeredContact,
          GameConfig.EXPLOSION_RADIUS,
          55,
          tw.ownerId,
          15,
          `P${tw.ownerId + 1}'s Trip Wire`
        );
      }
    }

    for (const p of players) {
      if (p && p.pos) {
        p._prevTripWirePos = p.pos.clone();
        p._prevTripWireCrouch = !!p.crouching;
      }
    }
  }
  let zipLineMeshes = WorldEngine.getActiveContext().zipLineMeshes;

  function getZipWireAnchorWorldPos(block) {
    return new THREE.Vector3(block.x, block.y + 0.55, block.z);
  }

  function rebuildZipWireVisuals() {
    while (zipLineMeshes.length > 0) {
      const m = zipLineMeshes.pop();
      if (m) scene.remove(m);
    }
    if (!blocksMap || typeof blocksMap.values !== 'function') return;

    const allBlocks = Array.from(blocksMap.values()).filter(b => b && /^zip[1-8]$/.test(b.type));
    const drawnPairs = new Set();

    for (const b of allBlocks) {
      let nearest = null;
      let bestDistSq = Infinity;
      for (const other of allBlocks) {
        if (other === b || other.type !== b.type) continue;
        const dSq = (other.x - b.x) ** 2 + (other.y - b.y) ** 2 + (other.z - b.z) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          nearest = other;
        }
      }
      if (!nearest) continue;
      const kA = `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.z)}`;
      const kB = `${Math.round(nearest.x)},${Math.round(nearest.y)},${Math.round(nearest.z)}`;
      const pairKey = [b.type, kA, kB].sort().join('|');
      if (drawnPairs.has(pairKey)) continue;
      drawnPairs.add(pairKey);

      const ptA = getZipWireAnchorWorldPos(b);
      const ptB = getZipWireAnchorWorldPos(nearest);
      const geo = new THREE.BufferGeometry().setFromPoints([ptA, ptB]);
      const mat = new THREE.LineBasicMaterial({ color: 0xfacc15 });
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      zipLineMeshes.push(line);
    }
  }

  function findNearbyZipWireForPlayer(player, maxDist = 2.6) {
    if (!player || !player.pos || !blocksMap || typeof blocksMap.values !== 'function') return null;
    const allBlocks = Array.from(blocksMap.values()).filter(b => b && /^zip[1-8]$/.test(b.type));
    let best = null;
    let bestScore = Infinity;

    for (const b of allBlocks) {
      let partner = null;
      let bestPartnerDistSq = Infinity;
      for (const other of allBlocks) {
        if (other === b || other.type !== b.type) continue;
        const dSq = (other.x - b.x) ** 2 + (other.y - b.y) ** 2 + (other.z - b.z) ** 2;
        if (dSq < bestPartnerDistSq) {
          bestPartnerDistSq = dSq;
          partner = other;
        }
      }
      if (!partner) continue;

      const ptA = getZipWireAnchorWorldPos(b);
      const ptB = getZipWireAnchorWorldPos(partner);
      const { dist, closest } = distancePointToSegment(
        new THREE.Vector3(player.pos.x, player.pos.y + 0.9, player.pos.z),
        ptA,
        ptB
      );
      const anchorDist = Math.hypot(player.pos.x - b.x, player.pos.z - b.z) + Math.abs((player.pos.y + 0.9) - ptA.y);
      const effDist = Math.min(dist, anchorDist);
      if (effDist <= maxDist && effDist < bestScore) {
        bestScore = effDist;
        const lowPt = ptA.y <= ptB.y ? ptA : ptB;
        const highPt = ptA.y > ptB.y ? ptA : ptB;
        best = {
          zipType: b.type,
          startAnchor: b,
          endAnchor: partner,
          ptA,
          ptB,
          highPt,
          lowPt,
          attachPt: closest,
          dist: effDist
        };
      }
    }
    return best;
  }

  function attachPlayerToZipWire(player, zipInfo = null) {
    if (!player || !player.pos) return false;
    if (player.zipState) return false;
    const info = zipInfo || player.activeZipWire || findNearbyZipWireForPlayer(player, 3.6);
    if (!info) return false;

    const segVec = info.lowPt.clone().sub(info.highPt);
    const segLenSq = segVec.lengthSq();
    let startPos = new THREE.Vector3(player.pos.x, player.pos.y, player.pos.z);
    if (segLenSq > 0.0001) {
      const pVec = startPos.clone().sub(info.highPt);
      const t = Math.max(0, Math.min(1, pVec.dot(segVec) / segLenSq));
      startPos = info.highPt.clone().lerp(info.lowPt, t);
    }
    player.zipState = {
      zipType: info.zipType,
      highPt: info.highPt.clone(),
      lowPt: info.lowPt.clone(),
      pos: startPos,
      speed: 10.5,
      cooldown: 0
    };
    player.isClimbing = false;
    player.grounded = false;
    player.vel.set(0, 0, 0);
    window.SoundEngine?.playUseWeapon?.();
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(
        player.id,
        `P${player.id + 1} riding ${info.zipType.toUpperCase()} — Press Jump to disconnect`
      );
    }
    return true;
  }

  function detachPlayerFromZipWire(player, reason = 'release', slideDir = null) {
    if (!player || !player.zipState) return false;
    player.zipState = null;
    player.zipCooldown = 0.45;
    player.grounded = false;
    player.peakAirY = player.pos.y;
    if (reason === 'jump') {
      player.vel.y = 8.4;
      if (slideDir) {
        player.vel.x = slideDir.x * 6.5;
        player.vel.z = slideDir.z * 6.5;
      }
      window.SoundEngine?.playJump?.(false);
    } else {
      player.vel.y = 0;
    }
    return true;
  }

  function updateZipWiresSystem(dt, playersList) {
    if (zipLineMeshes.length === 0 && blocksMap && blocksMap.size > 0) {
      rebuildZipWireVisuals();
    }

    const pads = (typeof window.InputEngine?.pollJoypads === 'function') ? window.InputEngine.pollJoypads(dt) : [];
    const ctrl = state.controls;
    const keysDown = window.InputEngine?.keysDown || new Set();

    for (const p of playersList) {
      if (!p || !p.pos) continue;
      if ((p.zipCooldown || 0) > 0) {
        p.zipCooldown = Math.max(0, p.zipCooldown - dt);
      }

      if (!p.zipState && (p.zipCooldown || 0) <= 0) {
        p.activeZipWire = findNearbyZipWireForPlayer(p, 3.4);
      } else if (p.zipState) {
        p.activeZipWire = null;
        const zs = p.zipState;
        const toLow = zs.lowPt.clone().sub(p.pos);
        const horizLen = Math.hypot(toLow.x, toLow.z);
        const slideDir = toLow.lengthSq() > 0.0001 ? toLow.clone().normalize() : new THREE.Vector3(0, -1, 0);
        if (horizLen > 0.01) {
          p.yaw = Math.atan2(toLow.x, toLow.z);
        }

        const pad = pads[p.id] || null;
        const jumpBtnIdx = ctrl?.jump?.padBtn;
        const circlePressed = !!(pad && pad.buttons && pad.buttons[1] && pad.buttons[1].pressed);
        const jumpKeyPressed = (p.id === 0 && keysDown.has(ctrl?.jump?.p1Key)) ||
          (p.id === 1 && keysDown.has(ctrl?.jump?.p2Key)) ||
          (typeof jumpBtnIdx === 'number' && !!(pad && pad.buttons && pad.buttons[jumpBtnIdx] && pad.buttons[jumpBtnIdx].pressed));

        if (circlePressed) {
          detachPlayerFromZipWire(p, 'circle', slideDir);
          continue;
        }
        if (jumpKeyPressed) {
          detachPlayerFromZipWire(p, 'jump', slideDir);
          continue;
        }
      }

      if (p.zipState) {
        const zs = p.zipState;
        const toLow = zs.lowPt.clone().sub(p.pos);
        const distToLow = toLow.length();

        if (distToLow <= 0.18 || p.pos.y <= zs.lowPt.y + 0.05) {
          const endX = Math.max(-43, Math.min(43, zs.lowPt.x));
          const endY = zs.lowPt.y;
          const endZ = Math.max(-43, Math.min(43, zs.lowPt.z));
          if (canPlayerOccupyHorizontal(endX, endY, endZ, p.crouching, null)) {
            p.pos.set(endX, endY, endZ);
          }
          detachPlayerFromZipWire(p, 'end');
          continue;
        }

        const stepDist = Math.min(distToLow, zs.speed * dt);
        const dir = toLow.normalize();
        if (Math.hypot(dir.x, dir.z) > 0.01) {
          p.yaw = Math.atan2(dir.x, dir.z);
        }
        const candX = Math.max(-43, Math.min(43, p.pos.x + dir.x * stepDist));
        const candY = p.pos.y + dir.y * stepDist;
        const candZ = Math.max(-43, Math.min(43, p.pos.z + dir.z * stepDist));

        const blockedHoriz = !canPlayerOccupyHorizontal(candX, candY, candZ, p.crouching, null);
        const blockedVert = dir.y < 0
          ? isSolidAt(Math.round(candX), Math.floor(candY), Math.round(candZ))
          : isSolidAt(Math.round(candX), Math.round(candY + (p.crouching ? 0.72 : 1.55)), Math.round(candZ));

        if (blockedHoriz || blockedVert) {
          detachPlayerFromZipWire(p, 'blocked');
          continue;
        }

        p.pos.set(candX, candY, candZ);
        p.vel.set(dir.x * zs.speed, dir.y * zs.speed, dir.z * zs.speed);
        p.peakAirY = Math.max(p.peakAirY || p.pos.y, p.pos.y);
        if (p.rig?.root) {
          p.rig.root.position.copy(p.pos);
          p.rig.root.rotation.y = p.yaw;
        }
      }
    }
  }


  let driveableCars = WorldEngine.getActiveContext().driveableCars;
  let nextCarId = 1;

  const CAR_SPAWN_CONFIGS = [
    { slot: 0, x: 26, z: 0, yaw: 0, bodyColor: 0xe11d48, cabinColor: 0x38bdf8 },
    { slot: 1, x: 26, z: 8, yaw: 0, bodyColor: 0xf59e0b, cabinColor: 0xa78bfa }
  ];

  function createCarMesh(bodyColor = 0xe11d48, cabinColor = 0x38bdf8) {
    const carGroup = new THREE.Group();
    carGroup.rotation.order = 'YXZ';

    const bodyMat = new THREE.MeshLambertMaterial({ color: bodyColor });
    const cabinMat = new THREE.MeshLambertMaterial({ color: cabinColor });
    const trimMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
    const wheelMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.52, 3.1), bodyMat);
    chassis.position.set(0, 0.56, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    carGroup.add(chassis);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.52, 1.5), cabinMat);
    cabin.position.set(0, 1.02, -0.15);
    cabin.castShadow = true;
    carGroup.add(cabin);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.22, 0.22), trimMat);
    bumper.position.set(0, 0.42, 1.58);
    carGroup.add(bumper);

    // Lamps. Each car owns its materials so lights can be switched per vehicle (see applyCarLamps).
    // Headlights / brake lights / reverse lights are emissive meshes (no real light sources, so no shader
    // recompiles when a car is added), with a faint additive beam in front of the headlights.
    const lamps = { head: [], beams: [], tail: [], reverse: [] };
    const lampMat = (hex) => new THREE.MeshBasicMaterial({ color: hex });
    for (const sx of [-0.56, 0.56]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.1), lampMat(0xfef3b0));
      hl.position.set(sx, 0.64, 1.56);
      carGroup.add(hl);
      lamps.head.push(hl);

      const beamGeo = new THREE.ConeGeometry(1.0, 5.5, 14, 1, true);
      beamGeo.translate(0, -2.75, 0);      // apex at the lamp
      beamGeo.rotateX(-Math.PI / 2);       // open end points forwards (+z)
      const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
        color: 0xfff6c8, transparent: true, opacity: 0.09, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending
      }));
      beam.position.set(sx, 0.62, 1.62);
      beam.visible = false;
      carGroup.add(beam);
      lamps.beams.push(beam);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.15, 0.08), lampMat(0x7a1414));
      tl.position.set(sx * 1.04, 0.64, -1.57);
      carGroup.add(tl);
      lamps.tail.push(tl);

      const rv = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.07), lampMat(0x55555a));
      rv.position.set(sx * 0.5, 0.5, -1.57);
      carGroup.add(rv);
      lamps.reverse.push(rv);
    }
    carGroup.userData.lamps = lamps;

    const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    // first two entries are the front wheels (they steer)
    const wheelOffsets = [
      [-0.95, 0.38, 1.02],
      [0.95, 0.38, 1.02],
      [-0.95, 0.38, -1.02],
      [0.95, 0.38, -1.02]
    ];
    const wheels = [];
    for (const [wx, wy, wz] of wheelOffsets) {
      const wMesh = new THREE.Mesh(wheelGeo, wheelMat);
      wMesh.position.set(wx, wy, wz);
      wMesh.rotation.order = 'YXZ';
      wMesh.castShadow = true;
      carGroup.add(wMesh);
      wheels.push(wMesh);
    }

    // Floating 'X' prompt signifier above the car when a nearby player can press Fire to enter
    const promptCanvas = document.createElement('canvas');
    promptCanvas.width = 96;
    promptCanvas.height = 96;
    const pCtx = promptCanvas.getContext('2d');
    if (pCtx) {
      pCtx.clearRect(0, 0, 96, 96);
      pCtx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      pCtx.beginPath();
      pCtx.arc(48, 48, 38, 0, Math.PI * 2);
      pCtx.fill();
      pCtx.lineWidth = 5;
      pCtx.strokeStyle = '#38bdf8';
      pCtx.stroke();
      pCtx.fillStyle = '#f8fafc';
      pCtx.font = 'bold 46px sans-serif';
      pCtx.textAlign = 'center';
      pCtx.textBaseline = 'middle';
      pCtx.fillText('X', 48, 51);
    }
    const promptTex = new THREE.CanvasTexture(promptCanvas);
    const promptSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: promptTex, transparent: true, depthTest: false }));
    promptSprite.scale.set(0.85, 0.85, 1);
    promptSprite.position.set(0, 2.05, 0);
    promptSprite.visible = false;
    carGroup.add(promptSprite);

    return { group: carGroup, wheels, promptSprite, lamps };
  }

  // ============================================================================================
  // VEHICLES
  // Every vehicle tile in data/tiles.json carries its own `metadata.vehicle` block: mass, top speed,
  // acceleration, braking, handling, lights, engine sound and camera. Cars read that block through
  // TilesetEngine (which falls back to the copy of tiles.json embedded in js/tileset.js), so editing
  // the JSON changes how that vehicle drives. DEFAULT_VEHICLE_SPEC only fills in missing fields.
  //
  // Controls (any camera mode - FPS, 3rd person, top):
  //   Square (or F / W)      accelerate          Triangle (or G / S)  brake, then reverse once stopped
  //   Cross  (or Space)      handbrake / drift   Left stick / D-pad / A,D   steer
  //   L1 (or B)              horn                R1 (or L)            headlights on/off
  //   Circle (or X)          get out
  // ============================================================================================
  const DEFAULT_VEHICLE_SPEC = {
    class: 'car',
    health: 220,            // hit points. Attacks on the car or its driver drain this; at 0 the driver is thrown out and the car blows up
    mass: 1200,
    maxSpeed: 20.0,
    maxReverseSpeed: 8.0,
    acceleration: 14.0,
    throttleResponse: 5.0,
    brakeForce: 30.0,
    brakeResponse: 10.0,
    handbrakeForce: 14.0,
    engineBraking: 4.5,
    dragCoefficient: 0.012,
    handling: {
      wheelbase: 2.2,
      maxSteerAngle: 0.58,
      highSpeedSteerRatio: 0.38,
      steerResponse: 7.0,
      steerReturn: 9.0,
      maxYawRate: 2.4,
      grip: 9.0,
      driftGrip: 2.2,
      gripLimit: 17.0,
      slideFriction: 8.5,
      bodyRoll: 0.06,
      bodyPitch: 0.06,
      suspensionStiffness: 60.0,
      suspensionDamping: 8.0,
      wallBounce: 0.28,
      wallFriction: 0.86
    },
    lights: {
      headlights: true,
      headlightColor: 0xfef3b0,
      headlightBeam: true,
      brakeLights: true,
      reverseLights: true,
      taillightColor: 0xff2a2a
    },
    sound: {
      engineWave: 'sawtooth',
      idleHz: 48,
      maxHz: 200,
      gears: 5,
      engineVolume: 0.05,
      lowpassHz: 900,
      hornHz: [392, 494],
      hornWave: 'square',
      hornVolume: 0.06,
      skidVolume: 0.05,
      impactVolume: 0.12
    },
    camera: {
      chaseDistance: 10.5,
      chaseHeight: 4.2,
      chaseLag: 4.0,
      fov: 64,
      fovSpeedBoost: 10,
      cockpitFov: 68,
      cockpitSway: 1.0,
      topHeight: 15.5,
      topLookAhead: 0.5
    }
  };

  function deepMergeSpec(base, over) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    if (!over || typeof over !== 'object') return out;
    for (const k of Object.keys(over)) {
      const v = over[k];
      if (v === undefined || v === null) continue;
      const b = base ? base[k] : undefined;
      if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
        out[k] = deepMergeSpec(b, v);
      } else {
        out[k] = Array.isArray(v) ? v.slice() : v;
      }
    }
    return out;
  }

  function getVehicleSpecForTile(tileId) {
    const entry = window.TilesetEngine?.lookup?.(tileId);
    return deepMergeSpec(DEFAULT_VEHICLE_SPEC, entry?.data?.metadata?.vehicle || null);
  }

  // Cars are created in several places with slightly different bookkeeping (slot / variant / meta.carVariant),
  // so the tile a car belongs to is worked out here in one place.
  function resolveVehicleTileId(car) {
    const raw = String(car?.vehicleTile || car?.variant || car?.meta?.carVariant || '').toLowerCase();
    if (raw.startsWith('spawn_car_')) return raw;
    if (raw === 'amber') return 'spawn_car_amber';
    if (raw === 'red' || raw === 'crimson') return 'spawn_car_red';
    if (raw) {
      const guess = 'spawn_car_' + raw;
      if (window.TilesetEngine?.lookup?.(guess)) return guess;
    }
    return (car && car.slot === 1) ? 'spawn_car_amber' : 'spawn_car_red';
  }

  function initCarVehicle(car) {
    if (!car) return;
    const tileId = resolveVehicleTileId(car);
    if (car.vehicle && car.vehicleTile === tileId) return;
    const first = !car.vehicle;
    const spec = getVehicleSpecForTile(tileId);
    car.vehicleTile = tileId;
    car.vehicle = spec;
    // keep the legacy fields other code reads in step with the spec
    car.maxSpeed = spec.maxSpeed;
    car.accel = spec.acceleration;
    car.brakeDecel = spec.brakeForce;
    car.coastDecel = spec.engineBraking;
    car.mass = spec.mass;
    if (first) {
      const yaw = typeof car.yaw === 'number' ? car.yaw : 0;
      const sp = typeof car.speed === 'number' ? car.speed : 0;
      car.vx = Math.sin(yaw) * sp;
      car.vz = Math.cos(yaw) * sp;
      car.vy = 0;
      car.speed = sp;
      car.steer = 0;
      car.yawRate = 0;
      car.throttle = 0;
      car.brakeAmt = 0;
      car.handbrakeAmt = 0;
      car.pitch = 0; car.pitchV = 0;
      car.roll = 0; car.rollV = 0;
      car.susp = 0; car.suspV = 0;
      car.skid = 0;
      car.aLong = 0;
      car.airborne = false;
      car.lightsOn = !!spec.lights.headlights;
    }
    if (typeof car.maxHp !== 'number' || car.maxHp <= 0) {
      car.maxHp = Math.max(1, Number(spec.health) || 220);
      car.hp = car.maxHp;
    }
    applyCarLamps(car);
  }

  function applyCarLamps(car) {
    const lamps = car?.group?.userData?.lamps;
    const V = car?.vehicle;
    if (!lamps || !V) return;
    const L = V.lights;
    const on = !!car.lightsOn;
    const braking = !!L.brakeLights && (car.brakeAmt > 0.12 || car.handbrakeAmt > 0.3);
    const reversing = !!L.reverseLights && car.speed < -0.4;
    const key = (on ? 1 : 0) | (braking ? 2 : 0) | (reversing ? 4 : 0);
    if (car._lampKey === key) return;
    car._lampKey = key;
    for (const m of lamps.head) m.material.color.setHex(on ? L.headlightColor : 0x6b6a58);
    for (const b of lamps.beams) b.visible = on && !!L.headlightBeam;
    const tail = new THREE.Color(L.taillightColor);
    const tailColor = braking ? tail.getHex() : (on ? tail.clone().multiplyScalar(0.5).getHex() : tail.clone().multiplyScalar(0.28).getHex());
    for (const m of lamps.tail) m.material.color.setHex(tailColor);
    for (const m of lamps.reverse) m.material.color.setHex(reversing ? 0xffffff : 0x55555a);
  }

  function stopCarVoice(car) {
    if (car && car._voice) {
      try { car._voice.stop(); } catch (_) {}
      car._voice = null;
    }
  }

  const CAR_CLAMP = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const CAR_FOOTPRINT_PTS = (() => {
    const r = Math.SQRT1_2;
    return [
      [-1, 1, -r, r], [-0.5, 1, 0, 1], [0.5, 1, 0, 1], [1, 1, r, r],
      [-1, 0, -1, 0], [1, 0, 1, 0],
      [-1, -1, -r, -r], [-0.5, -1, 0, -1], [0.5, -1, 0, -1], [1, -1, r, -r]
    ];
  })();

  // Is the car's footprint free at this pose? Only the edge points facing the direction of travel are tested
  // (so a car that is already touching something can always back away from it).
  function isCarPoseClear(cx, curY, cz, yaw, sc, mdx, mdz) {
    const halfW = 0.86 * sc;
    const halfL = 1.55 * sc;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const mlen = Math.hypot(mdx, mdz);
    const ux = mlen > 1e-6 ? mdx / mlen : 0;
    const uz = mlen > 1e-6 ? mdz / mlen : 0;
    for (const [px, pz, nx, nz] of CAR_FOOTPRINT_PTS) {
      if (mlen > 1e-6) {
        const nwx = nx * cosY + nz * sinY;
        const nwz = -nx * sinY + nz * cosY;
        if (nwx * ux + nwz * uz < 0.2) continue;
      }
      const lx = px * halfW;
      const lz = pz * halfL;
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      if (isPointBlockedForCar(wx, wz, curY)) return false;
    }
    return true;
  }

  function carSurfaceHeight(wx, wz, fallbackY) {
    const y = findSurfaceY(wx, wz);
    return Number.isFinite(y) ? y : fallbackY;
  }

  const CAR_IDLE_INPUT = { throttle: 0, brake: 0.55, handbrake: 0, steer: 0, noReverse: true };

  // One physics step for one car. `inp` = { throttle 0..1, brake 0..1, handbrake 0..1, steer -1..1 (+ = turn left) }.
  function stepCarPhysics(car, dt, inp, driver, opts) {
    const V = car.vehicle;
    const H = V.handling;
    const sc = (typeof car.scale === 'number' && car.scale > 0) ? car.scale : 1.0;
    const massK = Math.sqrt(1000 / Math.max(200, V.mass));
    let sinY = Math.sin(car.yaw);
    let cosY = Math.cos(car.yaw);
    let fwd = car.vx * sinY + car.vz * cosY;
    let lat = car.vx * cosY - car.vz * sinY;
    const absF = Math.abs(fwd);
    const sp01 = CAR_CLAMP(absF / V.maxSpeed, 0, 1);
    const grounded = !car.airborne;

    // ---- pedals ramp in and out instead of snapping ----
    car.throttle += (inp.throttle - car.throttle) * (1 - Math.exp(-V.throttleResponse * dt));
    car.brakeAmt += (inp.brake - car.brakeAmt) * (1 - Math.exp(-V.brakeResponse * dt));
    car.handbrakeAmt += (inp.handbrake - car.handbrakeAmt) * (1 - Math.exp(-14 * dt));
    const th = car.throttle < 0.02 ? 0 : car.throttle;
    const br = car.brakeAmt < 0.02 ? 0 : car.brakeAmt;
    const hb = car.handbrakeAmt < 0.02 ? 0 : car.handbrakeAmt;
    if (br === 0) car._stopHold = 0;

    // ---- longitudinal: engine, brake, reverse, engine braking, handbrake ----
    let a = 0;
    let drivingForce = false;   // true when the engine is actively pushing (so speed may cross zero)
    if (grounded) {
      if (th > 0) {
        if (fwd < -0.4) {
          a += V.brakeForce * th;                       // rolling backwards: brake first, then drive forward
        } else {
          a += V.acceleration * th * Math.max(0, 1 - Math.pow(absF / V.maxSpeed, 1.7));
          drivingForce = true;
        }
      }
      if (br > 0) {
        if (fwd > 0.05) {
          a -= V.brakeForce * br;
          car._stopHold = 0;
        } else if (inp.noReverse) {
          if (fwd < -0.05) a += V.brakeForce * br;     // unattended car: just roll to a stop
        } else if (fwd > -0.5 && (car._stopHold || 0) < 0.3) {
          car._stopHold = (car._stopHold || 0) + dt;    // hold at a standstill briefly before reversing
        } else {
          a -= V.acceleration * 0.6 * br * Math.max(0, 1 - Math.pow(absF / V.maxReverseSpeed, 1.4));
          drivingForce = true;
        }
      }
      if (th === 0 && br === 0 && absF > 0.001) {
        a -= Math.sign(fwd) * (V.engineBraking + V.dragCoefficient * absF * absF);
      }
      if (hb > 0 && absF > 0.001) {
        a -= Math.sign(fwd) * V.handbrakeForce * hb * Math.min(1, absF / 1.5);
      }
    }
    let newFwd = fwd + a * dt;
    if (!drivingForce && fwd !== 0 && newFwd * fwd < 0) newFwd = 0;   // brakes/drag can stop the car, never reverse it
    if (br > 0 && !drivingForce && Math.abs(newFwd) < 0.05) newFwd = 0;
    const aLongNow = (newFwd - fwd) / Math.max(dt, 1e-4);
    car.aLong += (aLongNow - car.aLong) * (1 - Math.exp(-6 * dt));

    // ---- steering: wheel angle slews towards the target; yaw follows a bicycle model, limited by tyre grip ----
    const speedFactor = 1 + (H.highSpeedSteerRatio - 1) * Math.pow(sp01, 0.8);
    const steerTarget = inp.steer * H.maxSteerAngle * speedFactor;
    const steerRate = Math.abs(inp.steer) > 0.02 ? H.steerResponse : H.steerReturn;
    car.steer += (steerTarget - car.steer) * (1 - Math.exp(-steerRate * dt));
    let yawTarget = (newFwd / H.wheelbase) * Math.tan(car.steer);
    yawTarget *= 1 + 0.45 * hb * Math.min(1, absF / 8);                  // handbrake: tail swings round
    const gripCap = (H.gripLimit * (1.3 + 0.9 * hb)) / Math.max(Math.abs(newFwd), 3);
    yawTarget = CAR_CLAMP(yawTarget, -Math.min(H.maxYawRate, gripCap), Math.min(H.maxYawRate, gripCap));
    if (!grounded) yawTarget *= 0.25;
    car.yawRate += (yawTarget - car.yawRate) * (1 - Math.exp(-9 * massK * dt));

    // world velocity before rotating the car (the car turns, its momentum does not)
    let wvx = sinY * newFwd + cosY * lat;
    let wvz = cosY * newFwd - sinY * lat;

    // ---- rotate (blocked if the new heading would push a corner into something) ----
    if (Math.abs(car.yawRate) > 1e-4) {
      const candYaw = car.yaw + car.yawRate * dt;
      const vm = Math.hypot(wvx, wvz);
      const mdx = vm > 0.2 ? wvx : Math.sin(candYaw) * (newFwd >= 0 ? 1 : -1);
      const mdz = vm > 0.2 ? wvz : Math.cos(candYaw) * (newFwd >= 0 ? 1 : -1);
      if (isCarPoseClear(car.pos.x, car.pos.y, car.pos.z, candYaw, sc, mdx, mdz)) {
        car.yaw = candYaw;
      } else {
        car.yawRate *= 0.2;
      }
    }
    sinY = Math.sin(car.yaw);
    cosY = Math.cos(car.yaw);

    // ---- tyre grip: pull the sideways slip back into the direction the car is facing ----
    let fwd2 = wvx * sinY + wvz * cosY;
    let lat2 = wvx * cosY - wvz * sinY;
    const latAccel = Math.abs(car.yawRate * fwd2);
    const over = CAR_CLAMP((latAccel - H.gripLimit) / (0.3 * H.gripLimit), 0, 1);
    let g = H.grip * (1 - 0.65 * over);
    g += (H.driftGrip - g) * hb;
    if (!grounded) g = 0.3;
    const speedBefore = Math.hypot(fwd2, lat2);
    lat2 *= Math.exp(-g * dt);
    const speedAfter = Math.hypot(fwd2, lat2);
    if (speedAfter > 1e-4) {
      const keep = speedBefore / speedAfter;
      const k = 1 + (keep - 1) * 0.88;            // most of the redirected slip stays as forward speed
      fwd2 *= k;
      lat2 *= k;
    }
    if (grounded) {
      // tyre scrub: a sideways slide loses energy, so drifts die away instead of gliding on forever
      const scrub = H.slideFriction * dt;
      lat2 = Math.abs(lat2) <= scrub ? 0 : lat2 - Math.sign(lat2) * scrub;
    }
    car.vx = sinY * fwd2 + cosY * lat2;
    car.vz = cosY * fwd2 - sinY * lat2;
    car.skid = CAR_CLAMP((Math.abs(lat2) - 2.0) / 5.0, 0, 1) + hb * Math.min(1, Math.abs(fwd2) / 10) * 0.7;

    // ---- move with wall sliding ----
    let hitX = false;
    let hitZ = false;
    const mvx = car.vx * dt;
    const mvz = car.vz * dt;
    const tryMove = (dx, dz) => {
      if (dx === 0 && dz === 0) return true;
      const nx = car.pos.x + dx;
      const nz = car.pos.z + dz;
      if (isCarPoseClear(nx, car.pos.y, nz, car.yaw, sc, dx, dz)) {
        car.pos.x = nx;
        car.pos.z = nz;
        return true;
      }
      return false;
    };
    if (!tryMove(mvx, mvz)) {
      if (mvx !== 0 && !tryMove(mvx, 0)) hitX = true;
      if (mvz !== 0 && !tryMove(0, mvz)) hitZ = true;
    }
    if (hitX || hitZ) {
      const vIn = Math.hypot(hitX ? car.vx : 0, hitZ ? car.vz : 0);
      if (hitX) car.vx *= -H.wallBounce;
      if (hitZ) car.vz *= -H.wallBounce;
      if (hitX && !hitZ) car.vz *= H.wallFriction;
      if (hitZ && !hitX) car.vx *= H.wallFriction;
      if (vIn > 2.2 && (car._impactCd || 0) <= 0) {
        car._impactCd = 0.25;
        const heft = Math.sqrt(V.mass / 1200);
        triggerCarImpactFeedback(car, driver, Math.min(1.8, (vIn / 9) * heft));
        window.SoundEngine?.playVehicleImpact?.(vIn / 10, V.sound.impactVolume);
      }
    }
    if (car._impactCd > 0) car._impactCd = Math.max(0, car._impactCd - dt);

    // ---- vertical: follow slopes/stairs, drop off edges under gravity, bounce the suspension on landing ----
    if (!opts?.freezeY) {
      const floorY = getCarGroundHeight(car.pos.x, car.pos.z, car.yaw, sc);
      const gap = car.pos.y - floorY;
      const climbRate = 7 + Math.abs(fwd2) * 0.6;
      if (gap < -0.001) {
        car.pos.y = Math.min(floorY, car.pos.y + climbRate * dt);
        car.vy = 0;
        car.airborne = false;
      } else if (gap > 0.001) {
        if (!car.airborne && gap <= 0.42) {
          car.pos.y = Math.max(floorY, car.pos.y - (7 + Math.abs(fwd2) * 0.8) * dt);
          car.vy = 0;
        } else {
          car.airborne = true;
          car.vy -= 30 * dt;
          car.pos.y += car.vy * dt;
          if (car.pos.y <= floorY) {
            const hit = -car.vy;
            car.pos.y = floorY;
            car.vy = 0;
            car.airborne = false;
            car.suspV -= Math.min(8, hit) * 0.5;
            if (hit > 6) {
              triggerCarImpactFeedback(car, driver, Math.min(1.4, hit / 14));
              window.SoundEngine?.playVehicleImpact?.(hit / 14, V.sound.impactVolume);
            }
          }
        }
      } else {
        car.vy = 0;
        car.airborne = false;
      }
    }

    // ---- body pitch / roll / ride height: springs driven by slope, acceleration and cornering ----
    let pitchTarget = 0;
    let rollTarget = 0;
    if (!car.airborne) {
      const hl = 1.4 * sc;
      const hw = 0.8 * sc;
      const sy = car.pos.y;
      const hF = carSurfaceHeight(car.pos.x + sinY * hl, car.pos.z + cosY * hl, sy);
      const hR = carSurfaceHeight(car.pos.x - sinY * hl, car.pos.z - cosY * hl, sy);
      const hRt = carSurfaceHeight(car.pos.x + cosY * hw, car.pos.z - sinY * hw, sy);
      const hLt = carSurfaceHeight(car.pos.x - cosY * hw, car.pos.z + sinY * hw, sy);
      pitchTarget += CAR_CLAMP(-Math.atan2(hF - hR, 2 * hl), -0.45, 0.45);
      rollTarget += CAR_CLAMP(Math.atan2(hRt - hLt, 2 * hw), -0.35, 0.35);
    }
    pitchTarget += -CAR_CLAMP(car.aLong / 20, -1.5, 1.5) * H.bodyPitch;
    rollTarget += CAR_CLAMP((car.yawRate * fwd2) / 18, -1.5, 1.5) * H.bodyRoll;
    const kS = H.suspensionStiffness;
    const cS = H.suspensionDamping;
    car.pitchV += (kS * (pitchTarget - car.pitch) - cS * car.pitchV) * dt;
    car.pitch += car.pitchV * dt;
    car.rollV += (kS * (rollTarget - car.roll) - cS * car.rollV) * dt;
    car.roll += car.rollV * dt;
    car.suspV += (kS * 1.4 * (0 - car.susp) - cS * 1.3 * car.suspV) * dt;
    car.susp = CAR_CLAMP(car.susp + car.suspV * dt, -0.35, 0.2);

    car.speed = fwd2;
    car.slip = lat2;
  }

  function spawnCarAtSlot(slotIndex) {
    if (!scene) return null;
    const cfg = CAR_SPAWN_CONFIGS[slotIndex % CAR_SPAWN_CONFIGS.length];
    const sx = cfg.x;
    const sz = cfg.z;
    const sy = Math.max(1, getCarGroundHeight(sx, sz, cfg.yaw));
    const built = createCarMesh(cfg.bodyColor, cfg.cabinColor);
    built.group.position.set(sx, sy, sz);
    built.group.rotation.y = cfg.yaw;
    scene.add(built.group);
    return {
      id: nextCarId++,
      slot: cfg.slot,
      isCustomPlaced: false,
      scale: 1.0,
      spawnPos: new THREE.Vector3(sx, sy, sz),
      pos: new THREE.Vector3(sx, sy, sz),
      yaw: cfg.yaw,
      speed: 0,
      maxSpeed: 19.5,
      accel: 14.0,
      brakeDecel: 26.0,
      coastDecel: 5.5,
      driverId: null,
      hitCooldowns: new Map(),
      group: built.group,
      mesh: built.group,
      wheels: built.wheels,
      promptSprite: built.promptSprite
    };
  }

  // ---- car health -------------------------------------------------------------------------------------
  // Anything that would hurt the driver (bullets, melee, explosions, traps ...) hurts the car instead while
  // they are inside it, and attacks on the car body itself count too. At 0 HP the driver is thrown out and the
  // car blows up and respawns.
  function damageCar(car, amount, attackerId = -1, label = 'Attack') {
    if (!car || !(amount > 0) || isInActiveEditMode()) return false;
    initCarVehicle(car);
    car.hp = Math.max(0, (typeof car.hp === 'number' ? car.hp : car.maxHp) - amount);
    car.shakeTimer = Math.max(car.shakeTimer || 0, 0.2);
    car.shakeMag = Math.max(car.shakeMag || 0, 0.06);
    window.SoundEngine?.playHit?.();
    const driver = (car.driverId !== null && car.driverId !== undefined) ? getPlayerById(car.driverId) : null;
    if (driver) {
      triggerJoypadRumble(driver.id, Math.min(1, Math.max(0.35, amount / 40)), 220);
      window.UIEngine?.showPlayerToast?.(driver.id, `Car took ${Math.round(amount)} dmg from ${label} (${Math.round(car.hp)}/${Math.round(car.maxHp)} HP)`);
    }
    if (car.hp <= 0) wreckCar(car, attackerId, label);
    return true;
  }

  function wreckCar(car, attackerId = -1, label = 'Attack') {
    const driver = (car.driverId !== null && car.driverId !== undefined) ? getPlayerById(car.driverId) : null;
    if (driver) {
      exitCarForPlayer(driver, 'wrecked');
      driver.vel.y = Math.max(driver.vel.y, 5);
      driver.grounded = false;
      window.UIEngine?.showPlayerToast?.(driver.id, 'Your car was destroyed!');
    }
    if (attackerId >= 0 && (!driver || attackerId !== driver.id)) awardPlayerPoints(attackerId, 50, 'Car destroyed');
    const idx = driveableCars.indexOf(car);
    const respawned = destroyAndRespawnCar(car, allPlayers);
    if (idx >= 0) {
      if (respawned) driveableCars[idx] = respawned;
      else driveableCars.splice(idx, 1);
    }
  }

  // the car whose body contains the world point (used by projectiles); cars driven by `ignoreOwnerId` are skipped
  function findCarAtPoint(pt, ignoreOwnerId = -1) {
    for (const car of driveableCars) {
      if (!car || !car.pos) continue;
      if (ignoreOwnerId >= 0 && car.driverId === ignoreOwnerId) continue;
      const vols = [];
      pushCarVolumes(vols, car);
      for (const v of vols) {
        if (pt.y >= v.y0 && pt.y <= v.y1 && insidePropVolume(v, pt.x, pt.z, 0.05)) return car;
      }
    }
    return null;
  }

  function destroyAndRespawnCar(car, playersList) {
    if (!car) return null;
    if (car.driverId !== null && car.driverId !== undefined) {
      const drv = Array.isArray(playersList)
        ? playersList.find(p => p && p.id === car.driverId)
        : null;
      if (drv) {
        drv.drivingCarId = null;
        drv.driveState = null;
        drv.pos.set(car.spawnPos.x, car.spawnPos.y + 0.65, car.spawnPos.z);
        drv.vel.set(0, 0, 0);
      }
      car.driverId = null;
    }
    stopCarVoice(car);
    if (car.group && scene) {
      scene.remove(car.group);
    }
    if (typeof spawnExplosionEffect === 'function') {
      spawnExplosionEffect(car.pos.clone(), 3.2);
    }
    window.SoundEngine?.playExplosion?.();
    if (car.isCustomPlaced && car.spawnPos && scene) {
      const cfg = CAR_SPAWN_CONFIGS[(car.slot ?? 0) % CAR_SPAWN_CONFIGS.length];
      const useAmber = (car.slot === 1) || (car.meta?.carVariant === 'amber') || (car.variant === 'amber');
      const built = createCarMesh(
        useAmber ? 0xf59e0b : (cfg?.bodyColor ?? 0xe11d48),
        useAmber ? 0xa78bfa : (cfg?.cabinColor ?? 0x38bdf8)
      );
      const sx = Number(car.spawnPos.x ?? 0);
      const sy = Number(car.spawnPos.y ?? 1);
      const sz = Number(car.spawnPos.z ?? 0);
      const syaw = Number(typeof car.yaw === 'number' ? car.yaw : (cfg?.yaw ?? 0));
      const sscale = Number(typeof car.scale === 'number' ? car.scale : 1.0);
      built.group.position.set(sx, sy, sz);
      built.group.rotation.y = syaw;
      built.group.scale.setScalar(sscale);
      scene.add(built.group);
      return {
        id: nextCarId++,
        slot: car.slot ?? 0,
        isCustomPlaced: true,
        spawnPos: new THREE.Vector3(sx, sy, sz),
        pos: new THREE.Vector3(sx, sy, sz),
        yaw: syaw,
        scale: sscale,
        meta: car.meta ? JSON.parse(JSON.stringify(car.meta)) : null,
        speed: 0,
        maxSpeed: 19.5,
        accel: 14.0,
        brakeDecel: 26.0,
        coastDecel: 5.5,
        driverId: null,
        hitCooldowns: new Map(),
        group: built.group,
        mesh: built.group,
        wheels: built.wheels,
        promptSprite: built.promptSprite
      };
    }
    const fresh = spawnCarAtSlot(car.slot ?? 0);
    return fresh;
  }

  function ensureCarSpawned() {
    if (mapClearedFlag || !scene) return;
    if (driveableCars.some(c => c && c.isCustomPlaced)) return;
    const presentSlots = new Set(driveableCars.map(c => c.slot));
    for (let i = 0; i < CAR_SPAWN_CONFIGS.length; i++) {
      if (!presentSlots.has(i)) {
        const created = spawnCarAtSlot(i);
        if (created) driveableCars.push(created);
      }
    }
  }

  function findNearbyCarForPlayer(player, maxDist = 3.2) {
    if (!player || !player.pos) return null;
    if (!mapClearedFlag) ensureCarSpawned();
    let best = null;
    let bestDist = maxDist;
    for (const c of driveableCars) {
      if (c.driverId !== null && c.driverId !== undefined && c.driverId !== player.id) continue;
      const d = Math.hypot(player.pos.x - c.pos.x, player.pos.z - c.pos.z);
      const dy = Math.abs(player.pos.y - c.pos.y);
      if (d <= bestDist && dy <= 2.4) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  }

  function enterCarForPlayer(player, car) {
    if (!player || !car) return false;
    if (car.driverId !== null && car.driverId !== undefined && car.driverId !== player.id) return false;
    if (player.zipState) {
      detachPlayerFromZipWire(player, 'release');
    }
    initCarVehicle(car);
    car.driverId = player.id;
    car.throttleLock = true;   // the Square press that got us in must not also floor the throttle
    car._lightsHeld = true;    // same for a held R1
    player.drivingCarId = car.id;
    player.isClimbing = false;
    player.grounded = true;
    player.vel.set(0, 0, 0);
    player.pos.set(car.pos.x, car.pos.y + 0.65, car.pos.z);
    player.yaw = car.yaw;
    if (player.rig?.root) {
      player.rig.root.position.copy(player.pos);
      player.rig.root.rotation.y = player.yaw;
    }
    window.SoundEngine?.playUseWeapon?.();
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(
        player.id,
        '□ Accelerate • △ Brake / Reverse • ✕ Handbrake • L1 Horn • R1 Lights • ○ Exit'
      );
    }
    return true;
  }

  function exitCarForPlayer(player, reason = 'circle') {
    if (!player) return false;
    const car = driveableCars.find(c => c.id === player.drivingCarId || c.driverId === player.id);
    if (!car) {
      player.drivingCarId = null;
      return false;
    }
    car.driverId = null;
    car.throttleLock = false;
    stopCarVoice(car);
    player.drivingCarId = null;
    player.driveState = null;
    const rightX = Math.cos(car.yaw) * 1.65;
    const rightZ = -Math.sin(car.yaw) * 1.65;
    const exitX = Math.max(-43, Math.min(43, car.pos.x + rightX));
    const exitZ = Math.max(-43, Math.min(43, car.pos.z + rightZ));
    const exitY = canPlayerOccupyHorizontal(exitX, car.pos.y, exitZ, player.crouching, null)
      ? car.pos.y
      : Math.max(car.pos.y, findSurfaceY(exitX, exitZ));
    player.pos.set(exitX, exitY, exitZ);
    player.vel.set(0, 0, 0);
    player.grounded = true;
    player.yaw = car.yaw;
    if (player.rig?.root) {
      player.rig.root.position.copy(player.pos);
      player.rig.root.rotation.y = player.yaw;
    }
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Exited Car');
    }
    return true;
  }

  function isSquareShieldHeldForPlayer(player, pad) {
    if (!player) return false;
    if (player.shieldSquareHeld) return true;
    if (pad?.buttons?.[2]?.pressed) return true;
    return false;
  }

  function isFireHeldForPlayer(player, pad, keysDown, ctrl) {
    if (!player) return false;
    if (player.boomerangFireHeld) return true;
    if (isSquareShieldHeldForPlayer(player, pad)) return true;
    if (player.id === 0 && ctrl?.useAction?.p1Key && keysDown.has(ctrl.useAction.p1Key)) return true;
    if (player.id === 1 && ctrl?.useAction?.p2Key && keysDown.has(ctrl.useAction.p2Key)) return true;
    const useBtnIdx = ctrl?.useAction?.padBtn;
    if (typeof useBtnIdx === 'number' && pad?.buttons?.[useBtnIdx]?.pressed) return true;
    return false;
  }

  function handleCarCollisionsAndPickups(car, driverPlayer) {
    const carRadius = 1.55;

    if (!isInActiveEditMode() && Array.isArray(collectibles)) {
      for (let i = collectibles.length - 1; i >= 0; i--) {
        const c = collectibles[i];
        if (!c || !c.pos) continue;
        const dist = Math.hypot(c.pos.x - car.pos.x, c.pos.z - car.pos.z);
        const dy = Math.abs(c.pos.y - car.pos.y);
        if (dist <= carRadius + 0.55 && dy <= 2.5) {
          if (c.type === 'coin') {
            const fx = window.TileEffects.collect('coin', true);
            state.coins = (state.coins || 0) + fx.coins;
            if (driverPlayer) awardPlayerPoints(driverPlayer.id, fx.points, 'coin');
            window.SoundEngine?.playCoin?.();
            window.UIEngine?.updateHudStats?.();
          } else if (c.type === 'apple') {
            const fx = window.TileEffects.collect('apple', true);
            window.StateStore.matsOf(driverPlayer).apple = (window.StateStore.matsOf(driverPlayer).apple || 0) + (fx.materials.apple || 0);
            if (driverPlayer) {
              driverPlayer.hp = Math.min(100, driverPlayer.hp + fx.heal);
              awardPlayerPoints(driverPlayer.id, fx.points, 'apple');
            }
            window.SoundEngine?.playPickup?.();
            window.UIEngine?.updateMaterialsHUD?.();
            window.UIEngine?.updateHudStats?.();
          } else {
            if (driverPlayer) awardPlayerPoints(driverPlayer.id, 10, c.type || 'collectible');
            window.SoundEngine?.playPickup?.();
            window.UIEngine?.updateHudStats?.();
          }
          if (c.mesh) scene.remove(c.mesh);
          collectibles.splice(i, 1);
        }
      }
    }

    const absSpeed = Math.hypot(car.vx || 0, car.vz || 0);
    if (absSpeed < 0.35) return;

    const fwdX = (car.vx || 0) / absSpeed;
    const fwdZ = (car.vz || 0) / absSpeed;
    // heavier vehicles hit harder
    const hitDmg = Math.max(15, Math.round(absSpeed * 1.8 * Math.sqrt((car.vehicle?.mass || 1200) / 1200)));

    if (Array.isArray(animals)) {
      for (let i = animals.length - 1; i >= 0; i--) {
        const a = animals[i];
        if (!a || !a.pos) continue;
        const dist = Math.hypot(a.pos.x - car.pos.x, a.pos.z - car.pos.z);
        const dy = Math.abs(a.pos.y - car.pos.y);
        if (dist <= carRadius + 0.9 && dy <= 2.8) {
          const cd = car.hitCooldowns.get('animal_' + i) || 0;
          if (cd <= 0) {
            car.hitCooldowns.set('animal_' + i, 0.35);
            a.hp -= hitDmg;
            a.hitFlash = 0.35;
            a.pos.x = Math.max(-43, Math.min(43, a.pos.x + fwdX * 1.4));
            a.pos.z = Math.max(-43, Math.min(43, a.pos.z + fwdZ * 1.4));
            window.SoundEngine?.playHit?.();
            if (driverPlayer && (driverPlayer.id < 2 || state.playerCount <= 2)) {
              window.UIEngine?.showPlayerToast?.(driverPlayer.id, `Hit ${a.kind} for ${hitDmg} DMG!`);
            }
            if (a.hp <= 0) {
              if (driverPlayer) awardPlayerPoints(driverPlayer.id, 25, a.kind);
              dropAnimalLoot(a);
              if (a.mesh) scene.remove(a.mesh);
              animals.splice(i, 1);
            }
          }
        }
      }
    }

    for (const otherP of players) {
      if (!otherP || !otherP.pos) continue;
      if (driverPlayer && otherP.id === driverPlayer.id) continue;
      if (otherP.drivingCarId !== null && otherP.drivingCarId !== undefined) continue;
      if (isPlayerAboveCar(car, otherP)) continue;
      const dist = Math.hypot(otherP.pos.x - car.pos.x, otherP.pos.z - car.pos.z);
      const dy = Math.abs(otherP.pos.y - car.pos.y);
      if (dist <= carRadius + 0.9 && dy <= 2.8) {
        const cd = car.hitCooldowns.get('player_' + otherP.id) || 0;
        if (cd <= 0) {
          car.hitCooldowns.set('player_' + otherP.id, 0.35);
          const kbDir = new THREE.Vector3(fwdX, 0.25, fwdZ).normalize();
          damagePlayer(
            otherP,
            hitDmg,
            kbDir,
            Math.min(18, Math.max(6, absSpeed * 0.85)),
            driverPlayer ? `P${driverPlayer.id + 1}'s Car` : 'Car Crash',
            driverPlayer ? driverPlayer.id : -1
          );
          if (driverPlayer && (driverPlayer.id < 2 || state.playerCount <= 2)) {
            window.UIEngine?.showPlayerToast?.(driverPlayer.id, `Ran into P${otherP.id + 1} for ${hitDmg} DMG!`);
          }
        }
      }
    }
  }

  function triggerGamepadVibration(playerId, durationMs = 140, strongMagnitude = 0.65, weakMagnitude = 0.45) {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    try {
      const pads = navigator.getGamepads();
      const pad = pads && pads[playerId];
      if (!pad) return;
      if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
        pad.vibrationActuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude,
          strongMagnitude
        }).catch(() => {});
      } else if (Array.isArray(pad.hapticActuators) && pad.hapticActuators.length > 0) {
        const act = pad.hapticActuators[0];
        if (act && typeof act.pulse === 'function') {
          act.pulse(strongMagnitude, durationMs).catch(() => {});
        }
      }
    } catch (_) {}
  }

  function triggerCarImpactFeedback(car, player, intensity = 1.0) {
    window.SoundEngine?.playHit?.();
    if (car) {
      car.shakeTimer = Math.max(car.shakeTimer || 0, 0.22);
      car.shakeMag = Math.max(car.shakeMag || 0, Math.min(0.28, 0.14 * intensity));
    }
    if (player && typeof player.id === 'number') {
      triggerGamepadVibration(player.id, 150, Math.min(1, 0.7 * intensity), Math.min(1, 0.5 * intensity));
    }
  }

  function isPointBlockedForCar(wx, wz, curGroundY) {
    if (wx < -43.2 || wx > 43.2 || wz < -43.2 || wz > 43.2) {
      return true;
    }
    const gx = Math.round(wx);
    const gz = Math.round(wz);
    const surfAtPt = findSurfaceY(wx, wz);
    if (Number.isFinite(surfAtPt) && surfAtPt > curGroundY + 0.35) {
      return true;
    }
    const floorLevel = Math.round(curGroundY);
    for (const gy of [floorLevel + 1, floorLevel + 2]) {
      if (isSolidAt(gx, gy, gz)) {
        return true;
      }
    }
    return false;
  }

  function isDirectionalTravelClear(cx, curGroundY, cz, yaw, travelSign, carScale = 1.0) {
    const sc = (typeof carScale === 'number' && Number.isFinite(carScale) && carScale > 0) ? carScale : 1.0;
    const halfW = 0.86 * sc;
    const halfL = 1.55 * sc;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const edgeZ = travelSign >= 0 ? halfL : -halfL;
    const leadingLocalPts = [
      [-halfW, edgeZ],
      [-halfW * 0.35, edgeZ],
      [halfW * 0.35, edgeZ],
      [halfW, edgeZ]
    ];

    for (const [lx, lz] of leadingLocalPts) {
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      if (isPointBlockedForCar(wx, wz, curGroundY)) {
        return false;
      }
    }
    return true;
  }

  function getCarGroundHeight(cx, cz, yaw, carScale = 1.0) {
    const sc = (typeof carScale === 'number' && Number.isFinite(carScale) && carScale > 0) ? carScale : 1.0;
    const halfW = 0.80 * sc;
    const halfL = 1.40 * sc;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const sampleLocals = [
      [0, 0],
      [0, halfL],
      [0, -halfL],
      [-halfW, halfL],
      [halfW, halfL],
      [-halfW, -halfL],
      [halfW, -halfL]
    ];
    let bestY = 1;
    for (const [lx, lz] of sampleLocals) {
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      const sy = findSurfaceY(wx, wz);
      if (Number.isFinite(sy) && sy > bestY) {
        bestY = sy;
      }
    }
    return bestY;
  }

  function resolveCarToCarCollisions(carsList, playersList) {
    const minSep = 2.65;
    for (let i = 0; i < carsList.length; i++) {
      for (let j = i + 1; j < carsList.length; j++) {
        const a = carsList[i];
        const b = carsList[j];
        if (!a || !b) continue;
        initCarVehicle(a);
        initCarVehicle(b);
        let dx = b.pos.x - a.pos.x;
        let dz = b.pos.z - a.pos.z;
        const dy = Math.abs(b.pos.y - a.pos.y);
        let dist = Math.hypot(dx, dz);
        if (dist < minSep && dy <= 2.5) {
          if (dist < 0.001) {
            dx = 1;
            dz = 0;
            dist = 1;
          }
          const nx = dx / dist;
          const nz = dz / dist;
          const ma = a.vehicle.mass;
          const mb = b.vehicle.mass;
          // the lighter car gets shoved further
          const overlap = minSep - dist;
          a.pos.x -= nx * overlap * (mb / (ma + mb));
          a.pos.z -= nz * overlap * (mb / (ma + mb));
          b.pos.x += nx * overlap * (ma / (ma + mb));
          b.pos.z += nz * overlap * (ma / (ma + mb));

          // momentum exchange along the contact normal
          const vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
          const relImpactSpeed = Math.abs(vn);
          if (vn < 0) {
            const e = 0.4;
            const jImp = -(1 + e) * vn / (1 / ma + 1 / mb);
            a.vx -= (jImp / ma) * nx;
            a.vz -= (jImp / ma) * nz;
            b.vx += (jImp / mb) * nx;
            b.vz += (jImp / mb) * nz;
          }

          if (relImpactSpeed > 1.2) {
            const pA = (a.driverId !== null && a.driverId !== undefined) ? playersList.find(p => p && p.id === a.driverId) : null;
            const pB = (b.driverId !== null && b.driverId !== undefined) ? playersList.find(p => p && p.id === b.driverId) : null;
            // a heavy car hits a light one harder than the other way round
            triggerCarImpactFeedback(a, pA, Math.min(2.0, (relImpactSpeed / 8) * Math.sqrt(mb / 1200)));
            triggerCarImpactFeedback(b, pB, Math.min(2.0, (relImpactSpeed / 8) * Math.sqrt(ma / 1200)));
            window.SoundEngine?.playVehicleImpact?.(relImpactSpeed / 10, a.vehicle.sound.impactVolume);
            const pairKey = `car_${a.id}_${b.id}`;
            if ((a.hitCooldowns.get(pairKey) || 0) <= 0) {
              a.hitCooldowns.set(pairKey, 0.35);
              b.hitCooldowns.set(pairKey, 0.35);
              const baseDmg = Math.max(8, Math.round(relImpactSpeed * 1.1));
              if (b.driverId !== null && b.driverId !== undefined) {
                const pB2 = playersList.find(p => p && p.id === b.driverId);
                if (pB2) {
                  damagePlayer(pB2, Math.round(baseDmg * Math.sqrt(ma / 1200)), new THREE.Vector3(nx, 0.2, nz), 5, 'Car Collision', a.driverId ?? -1);
                }
              }
              if (a.driverId !== null && a.driverId !== undefined) {
                const pA2 = playersList.find(p => p && p.id === a.driverId);
                if (pA2) {
                  damagePlayer(pA2, Math.round(baseDmg * Math.sqrt(mb / 1200)), new THREE.Vector3(-nx, 0.2, -nz), 5, 'Car Collision', b.driverId ?? -1);
                }
              }
            }
          }
        }
      }
    }
  }

  // Reads the driver's controls. Square = accelerate, Triangle = brake (and reverse once stopped),
  // Cross = handbrake, left stick / D-pad / A,D = steer. Works the same in FPS, 3rd person and top view.
  function readCarDriveInputs(driver, pad, ctrl, keysDown, car) {
    const btn = (i) => typeof i === 'number' && !!(pad && pad.buttons && pad.buttons[i] && pad.buttons[i].pressed);
    const isP1 = driver.id === 0;
    const isP2 = driver.id === 1;
    const kb = (action) => isP1 ? ctrl?.[action]?.p1Key : (isP2 ? ctrl?.[action]?.p2Key : null);
    const down = (k) => !!k && keysDown.has(k);

    const squareDown = btn(2) || btn(ctrl?.useAction?.padBtn) || down(kb('useAction')) || down(kb('forward'));
    // ignore the square press that got us into the car until it is released once
    if (car.throttleLock) {
      if (!squareDown) car.throttleLock = false;
    }
    const throttle = (squareDown && !car.throttleLock) ? 1 : 0;
    const brake = (btn(3) || btn(ctrl?.placeItem?.padBtn) || down(kb('placeItem')) || down(kb('backward'))) ? 1 : 0;
    const handbrake = (btn(typeof ctrl?.jump?.padBtn === 'number' ? ctrl.jump.padBtn : 0) || down(kb('jump'))) ? 1 : 0;

    let steer = 0;
    if (down(kb('left'))) steer += 1;
    if (down(kb('right'))) steer -= 1;
    if (btn(14)) steer += 1;
    if (btn(15)) steer -= 1;
    const ax = pad?.axes?.[0];
    if (typeof ax === 'number' && Math.abs(ax) > 0.14) {
      const m = Math.min(1, (Math.abs(ax) - 0.14) / 0.86);
      steer -= Math.sign(ax) * Math.pow(m, 1.25);
    }
    steer = CAR_CLAMP(steer, -1, 1);

    const hornKey = isP1 ? 'KeyB' : (isP2 ? 'Numpad1' : null);
    const lightKey = isP1 ? 'KeyL' : (isP2 ? 'Numpad2' : null);
    const horn = btn(4) || down(hornKey);
    const lightsBtn = btn(5) || down(lightKey);
    if (lightsBtn && !car._lightsHeld) {
      car.lightsOn = !car.lightsOn;
      window.SoundEngine?.playVehicleToggle?.(car.lightsOn);
      if (driver.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(driver.id, car.lightsOn ? 'Headlights ON' : 'Headlights OFF');
      }
    }
    car._lightsHeld = lightsBtn;

    const exit = btn(1) || down(kb('climb'));
    return { throttle, brake, handbrake, steer, horn, exit };
  }

  function updateDriveableCarsSystem(dtRaw, playersList) {
    if (!mapClearedFlag) ensureCarSpawned();
    const dt = Math.max(0, Math.min(0.1, dtRaw || 0));
    const pads = (typeof window.InputEngine?.pollJoypads === 'function') ? window.InputEngine.pollJoypads(dt) : [];
    const ctrl = state.controls;
    const keysDown = window.InputEngine?.keysDown || new Set();

    for (let idx = 0; idx < driveableCars.length; idx++) {
      let car = driveableCars[idx];
      if (!car) continue;
      initCarVehicle(car);
      const V = car.vehicle;

      for (const [k, v] of car.hitCooldowns.entries()) {
        if (v - dt <= 0) car.hitCooldowns.delete(k);
        else car.hitCooldowns.set(k, v - dt);
      }

      const driver = (car.driverId !== null && car.driverId !== undefined)
        ? playersList.find(p => p && p.id === car.driverId) || null
        : null;

      let showPrompt = false;
      if (!driver) {
        for (const p of playersList) {
          if (!p || !p.pos || p.drivingCarId) continue;
          const d = Math.hypot(p.pos.x - car.pos.x, p.pos.z - car.pos.z);
          if (d <= 3.2 && Math.abs(p.pos.y - car.pos.y) <= 2.4) {
            showPrompt = true;
            break;
          }
        }
      }
      if (car.promptSprite) {
        car.promptSprite.visible = showPrompt;
      }

      let inp = CAR_IDLE_INPUT;
      let hornHeld = false;
      if (driver) {
        car._loadedTransformLock = false;
        const pad = pads[driver.id] || null;
        const di = readCarDriveInputs(driver, pad, ctrl, keysDown, car);
        if (di.exit) {
          exitCarForPlayer(driver, 'circle');
          continue;
        }
        inp = di;
        hornHeld = di.horn;
      }

      const isBeingDragged = !!(activeEditDrags && Array.from(activeEditDrags.values()).some(d => d && d.kind === 'car' && d.car === car));
      if (isBeingDragged) {
        car._loadedTransformLock = false;
        car.vx = 0; car.vz = 0; car.speed = 0;
      }
      const idle = !driver && !car.airborne && Math.hypot(car.vx, car.vz) < 0.05 && Math.abs(car.yawRate) < 0.01;

      if (idle) {
        // Parked: settle pitch/roll, and keep the old "snap to the floor under it" behaviour for edited cars.
        car.vx = 0; car.vz = 0; car.speed = 0; car.slip = 0;
        car.throttle = 0; car.brakeAmt = 0; car.handbrakeAmt = 0; car.yawRate = 0;
        car.steer *= Math.exp(-8 * dt);
        car.pitchV += (V.handling.suspensionStiffness * (0 - car.pitch) - V.handling.suspensionDamping * car.pitchV) * dt;
        car.pitch += car.pitchV * dt;
        car.rollV += (V.handling.suspensionStiffness * (0 - car.roll) - V.handling.suspensionDamping * car.rollV) * dt;
        car.roll += car.rollV * dt;
        car.susp *= Math.exp(-8 * dt);
        if (!isBeingDragged && !car._loadedTransformLock) {
          const floorY = getCarGroundHeight(car.pos.x, car.pos.z, car.yaw, car.scale);
          if (floorY <= car.pos.y + 0.35) {
            car.pos.y = floorY;
          }
        }
      } else {
        const frozen = isBeingDragged || (!driver && car._loadedTransformLock);
        const steps = Math.max(1, Math.ceil(dt / 0.02));
        const sdt = dt / steps;
        for (let s = 0; s < steps; s++) {
          stepCarPhysics(car, sdt, inp, driver, { freezeY: frozen });
        }
      }

      if (driver) {
        driver.pos.set(car.pos.x, car.pos.y + 0.65, car.pos.z);
        driver.yaw = car.yaw;
        driver.vel.set(car.vx, 0, car.vz);
        if (driver.rig?.root) {
          driver.rig.root.position.copy(driver.pos);
          driver.rig.root.rotation.y = driver.yaw;
        }
        // read by the chase / cockpit / top-down cameras in ui.js
        driver.driveState = {
          speed: car.speed,
          speed01: CAR_CLAMP(Math.abs(car.speed) / V.maxSpeed, 0, 1.3),
          vx: car.vx,
          vz: car.vz,
          slip: car.slip || 0,
          steer: car.steer,
          yawRate: car.yawRate,
          roll: car.roll,
          pitch: car.pitch,
          airborne: !!car.airborne,
          camera: V.camera
        };
        handleCarCollisionsAndPickups(car, driver);
      }

      // ---- engine / skid / horn audio, one voice per driven vehicle ----
      if (driver) {
        if ((!car._voice || car._voice.isStopped()) && performance.now() >= (car._voiceRetryAt || 0)) {
          car._voice = window.SoundEngine?.createVehicleVoice?.(V.sound) || null;
          if (!car._voice) car._voiceRetryAt = performance.now() + 2000;
        }
        car._voice?.update?.({
          speed01: CAR_CLAMP(Math.abs(car.speed) / V.maxSpeed, 0, 1),
          throttle: car.throttle,
          brake: car.brakeAmt,
          skid: car.skid,
          horn: hornHeld
        });
      } else if (car._voice) {
        stopCarVoice(car);
      }

      if (Math.abs(car.pos.x) > 43.6 || Math.abs(car.pos.z) > 43.6 || car.pos.y < -5) {
        const respawned = destroyAndRespawnCar(car, playersList);
        if (respawned) driveableCars[idx] = respawned;
        continue;
      }

      if (car.shakeTimer && car.shakeTimer > 0) {
        car.shakeTimer = Math.max(0, car.shakeTimer - dt);
        if (car.shakeTimer === 0) car.shakeMag = 0;
      }
      applyCarLamps(car);

      const cObj = car.group || car.mesh;
      if (cObj) {
        const mag = (car.shakeTimer > 0 && car.shakeMag) ? car.shakeMag : 0;
        const jx = mag > 0 ? (Math.random() * 2 - 1) * mag : 0;
        const jz = mag > 0 ? (Math.random() * 2 - 1) * mag : 0;
        cObj.position.set(car.pos.x + jx, car.pos.y + (car.susp || 0), car.pos.z + jz);
        cObj.rotation.order = 'YXZ';
        cObj.rotation.set(car.pitch || 0, car.yaw, car.roll || 0);
        cObj.scale.setScalar(typeof car.scale === 'number' ? car.scale : 1.0);
      }
      if (car.wheels) {
        const wheelSpin = (car.speed * dt) / 0.38;
        for (let wi = 0; wi < car.wheels.length; wi++) {
          const w = car.wheels[wi];
          const isFront = wi < 2;
          if (isFront) {
            w.rotation.order = 'YXZ';
            w.rotation.y = car.steer;
            w.rotation.x += wheelSpin;
          } else {
            w.rotation.x += wheelSpin * (1 - Math.min(1, car.handbrakeAmt * 1.15));   // handbrake locks the rear wheels
          }
        }
      }
    }

    resolveCarToCarCollisions(driveableCars, playersList);
  }


  let swingProps = WorldEngine.getActiveContext().swingProps;
  let slideProps = WorldEngine.getActiveContext().slideProps;
  let nextSwingId = 1;
  let nextSlideId = 1;

  function createActionPromptSprite(label = 'X', strokeColor = '#38bdf8') {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 96, 96);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.beginPath();
      ctx.arc(48, 48, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 46px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 48, 51);
    }
    const tex = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sprite.scale.set(0.82, 0.82, 1);
    sprite.visible = false;
    return sprite;
  }

  function createSwingSetMesh() {
    const group = new THREE.Group();
    const postMat = new THREE.MeshLambertMaterial({ color: 0x92400e });
    const chainMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
    const seatMat = new THREE.MeshLambertMaterial({ color: 0xef4444 });

    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.2, 0.18), postMat);
    leftPost.position.set(-1.1, 1.6, 0);
    leftPost.castShadow = true;
    const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.2, 0.18), postMat);
    rightPost.position.set(1.1, 1.6, 0);
    rightPost.castShadow = true;
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.2, 0.2), postMat);
    topBar.position.set(0, 3.15, 0);
    topBar.castShadow = true;
    group.add(leftPost, rightPost, topBar);

    const pivotGroup = new THREE.Group();
    pivotGroup.position.set(0, 3.05, 0);

    const ropeL = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.05, 6), chainMat);
    ropeL.position.set(-0.35, -1.02, 0);
    const ropeR = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.05, 6), chainMat);
    ropeR.position.set(0.35, -1.02, 0);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.45), seatMat);
    seat.position.set(0, -2.05, 0);
    seat.castShadow = true;
    pivotGroup.add(ropeL, ropeR, seat);
    group.add(pivotGroup);

    const promptSprite = createActionPromptSprite('X', '#f87171');
    promptSprite.position.set(0, 3.75, 0);
    group.add(promptSprite);

    return { group, pivotGroup, promptSprite };
  }

  function addSwingAt(sx, sz, sy = null) {
    if (!scene) return null;
    const groundY = (typeof sy === 'number' && Number.isFinite(sy))
      ? sy
      : Math.max(1, getCarGroundHeight(sx, sz, 0));
    const built = createSwingSetMesh();
    built.group.position.set(sx, groundY, sz);
    scene.add(built.group);
    const prop = {
      id: nextSwingId++,
      pos: new THREE.Vector3(sx, groundY, sz),
      riderId: null,
      phase: 0,
      hpRewardCooldown: 0,
      group: built.group,
      pivotGroup: built.pivotGroup,
      promptSprite: built.promptSprite
    };
    swingProps.push(prop);
    return prop;
  }

  function ensureSwingSpawned() {
    if (mapClearedFlag || swingProps.length > 0 || !scene) return;
    addSwingAt(20, -8);
  }

  function findNearbySwingForPlayer(player, maxDist = 3.2) {
    if (!player || !player.pos) return null;
      if (state.screen === 'edit' && !state.isPreviewingEdit && ((eqItem?.id === 'edit_drag_gun' || eqItem?.id === 'edit_special_drag_gun') && player.id === 0)) {
    	if (typeof updateActiveEditDrags === 'function') updateActiveEditDrags(dt, playersList);
    if (typeof updateActiveObjBuilders === 'function') updateActiveObjBuilders(playersList);
	}
        if (!mapClearedFlag) ensureSwingSpawned();
    let best = null;
    let bestDist = maxDist;
    for (const sw of swingProps) {
      if (!sw || sw.riderId !== null) continue;
      const d = Math.hypot(player.pos.x - sw.pos.x, player.pos.z - sw.pos.z);
      const dy = Math.abs(player.pos.y - sw.pos.y);
      if (d <= bestDist && dy <= 2.4) {
        bestDist = d;
        best = sw;
      }
    }
    return best;
  }

  function enterSwingForPlayer(player, targetSwing = null) {
    if (!mapClearedFlag) ensureSwingSpawned();
    const sw = targetSwing || findNearbySwingForPlayer(player, 3.2);
    if (!player || !sw || sw.riderId !== null) return false;
    if (player.drivingCarId || player.zipState || player.slideState) return false;
    sw.riderId = player.id;
    sw.phase = 0.25;
    sw.hpRewardCooldown = 0.35;
    player.swingId = sw.id;
    player.isClimbing = false;
    player.grounded = false;
    player.vel.set(0, 0, 0);
    player.pos.set(sw.pos.x, sw.pos.y + 1.05, sw.pos.z);
    if (player.rig?.root) {
      player.rig.root.position.copy(player.pos);
    }
    window.SoundEngine?.playUseWeapon?.();
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Sat on Swing (+5 HP per swing) • Jump to leap • Circle to exit');
    }
    return true;
  }

  function exitSwingForPlayer(player, reason = 'circle') {
    if (!player) return false;
    const sw = swingProps.find(s => s && (s.id === player.swingId || s.riderId === player.id)) || null;
    if (!sw) {
      player.swingId = null;
      return false;
    }
    const phase = sw.phase || 0;
    const angle = Math.sin(phase) * 0.68;
    const angularVel = Math.cos(phase) * 0.68 * 3.4;
    const sc = sw.scale || 1.0;
    const yaw = sw.yaw || 0;
    const localZ = -Math.sin(angle) * 2.05 * sc;
    const seatYOffset = (3.05 - Math.cos(angle) * 2.05 + 0.06) * sc;
    const seatX = sw.pos.x + Math.sin(yaw) * localZ;
    const seatZ = sw.pos.z + Math.cos(yaw) * localZ;

    sw.riderId = null;
    player.swingId = null;
    if (sw.pivotGroup) {
      sw.pivotGroup.rotation.x = angle;
    }

    if (reason === 'jump') {
      // Jumping off the swing counts as jump #1; allow a 2nd jump in mid-air
      player.pos.set(seatX, sw.pos.y + seatYOffset, seatZ);
      player.grounded = false;
      player.maxJumps = Math.max(2, player.maxJumps || 2);
      player.jumpCount = 1;
      player.prevJumpHeld = true;
      player.peakAirY = player.pos.y;
      const swingVz = -Math.cos(angle) * 2.05 * angularVel;
      const swingVy = Math.sin(angle) * 2.05 * angularVel;
      player.vel.set(0, 8.6 + Math.max(0, swingVy * 0.55), swingVz * 1.15);
      if (player.rig?.root) {
        player.rig.root.position.copy(player.pos);
        player.rig.root.rotation.y = player.yaw;
      }
      applyPlayerSeatedRigPose(player, 0.016);
      window.SoundEngine?.playJump?.(false);
    } else {
      player.pos.set(sw.pos.x, sw.pos.y + 0.45, sw.pos.z + 1.45);
      player.grounded = false;
      player.peakAirY = player.pos.y;
      player.vel.set(0, 0, 0);
      if (player.rig?.root) {
        player.rig.root.position.copy(player.pos);
      }
    }
    return true;
  }

  function createSlideMesh() {
    const group = new THREE.Group();
    const ladderMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b });
    const chuteMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
    const railMat = new THREE.MeshLambertMaterial({ color: 0x0284c7 });

    const railL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.7, 0.1), ladderMat);
    railL.position.set(-0.55, 1.35, -2.2);
    const railR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.7, 0.1), ladderMat);
    railR.position.set(0.55, 1.35, -2.2);
    group.add(railL, railR);
    for (let r = 0; r < 5; r++) {
      const rung = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.08, 0.08), ladderMat);
      rung.position.set(0, 0.45 + r * 0.48, -2.2);
      group.add(rung);
    }

    const topDeck = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 0.9), railMat);
    topDeck.position.set(0, 2.55, -1.9);
    group.add(topDeck);

    const chute = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.14, 4.4), chuteMat);
    chute.position.set(0, 1.35, 0.35);
    chute.rotation.x = 0.52;
    chute.castShadow = true;
    group.add(chute);

    const promptSprite = createActionPromptSprite('X', '#38bdf8');
    promptSprite.position.set(0, 3.25, -2.2);
    group.add(promptSprite);

    return { group, promptSprite };
  }

  function addSlideAt(sx, sz, sy = null) {
    if (!scene) return null;
    const groundY = (typeof sy === 'number' && Number.isFinite(sy))
      ? sy
      : Math.max(1, getCarGroundHeight(sx, sz, 0));
    const built = createSlideMesh();
    built.group.position.set(sx, groundY, sz);
    scene.add(built.group);
    const prop = {
      id: nextSlideId++,
      pos: new THREE.Vector3(sx, groundY, sz),
      topPos: new THREE.Vector3(sx, groundY + 2.65, sz - 1.9),
      bottomPos: new THREE.Vector3(sx, groundY + 0.1, sz + 2.3),
      ladderPos: new THREE.Vector3(sx, groundY, sz - 2.2),
      group: built.group,
      promptSprite: built.promptSprite
    };
    slideProps.push(prop);
    return prop;
  }

  function ensureSlideSpawned() {
    if (mapClearedFlag || slideProps.length > 0 || !scene) return;
    addSlideAt(20, 8);
  }

  function findNearbySlideLadderForPlayer(player, maxDist = 3.2) {
    if (!player || !player.pos) return null;
    if (!mapClearedFlag) ensureSlideSpawned();
    let best = null;
    let bestDist = maxDist;
    for (const sl of slideProps) {
      if (!sl) continue;
      const dLadder = Math.hypot(player.pos.x - sl.ladderPos.x, player.pos.z - sl.ladderPos.z);
      const dy = Math.abs(player.pos.y - sl.ladderPos.y);
      if (dLadder <= bestDist && dy <= 2.4) {
        bestDist = dLadder;
        best = sl;
      }
    }
    return best;
  }

  function updateSwingAndSlideSystem(dt, playersList) {
    if (!mapClearedFlag) ensureSwingSpawned();
    if (!mapClearedFlag) ensureSlideSpawned();

    const pads = (typeof window.InputEngine?.pollJoypads === 'function') ? window.InputEngine.pollJoypads(dt) : [];
    const ctrl = state.controls;
    const keysDown = window.InputEngine?.keysDown || new Set();

    // Update every swing independently
    for (const sw of swingProps) {
      if (!sw) continue;
      const rider = (sw.riderId !== null && sw.riderId !== undefined)
        ? playersList.find(p => p && p.id === sw.riderId) || null
        : null;

      let showSwingPrompt = false;
      if (!rider) {
        for (const p of playersList) {
          if (!p || !p.pos || p.drivingCarId || p.swingId || p.slideState) continue;
          const d = Math.hypot(p.pos.x - sw.pos.x, p.pos.z - sw.pos.z);
          if (d <= 3.2 && Math.abs(p.pos.y - sw.pos.y) <= 2.4) {
            showSwingPrompt = true;
            break;
          }
        }
      }
      if (sw.promptSprite) {
        sw.promptSprite.visible = showSwingPrompt;
      }

      if (rider) {
        const pad = pads[rider.id] || null;
        const circlePressed = !!(pad && pad.buttons && pad.buttons[1] && pad.buttons[1].pressed);
        const jumpBtnIdx = ctrl?.jump?.padBtn;
        const jumpPressed =
          (rider.id === 0 && ctrl?.jump?.p1Key && keysDown.has(ctrl.jump.p1Key)) ||
          (rider.id === 1 && ctrl?.jump?.p2Key && keysDown.has(ctrl.jump.p2Key)) ||
          (typeof jumpBtnIdx === 'number' && !!(pad && pad.buttons && pad.buttons[jumpBtnIdx] && pad.buttons[jumpBtnIdx].pressed));

        if (circlePressed) {
          exitSwingForPlayer(rider, 'circle');
        } else if (jumpPressed) {
          exitSwingForPlayer(rider, 'jump');
        } else {
          sw.phase += dt * 3.4;
          const angle = Math.sin(sw.phase) * 0.68;
          if (sw.pivotGroup) {
            sw.pivotGroup.rotation.x = angle;
          }
          if (sw.hpRewardCooldown > 0) {
            sw.hpRewardCooldown = Math.max(0, sw.hpRewardCooldown - dt);
          }
          if (Math.abs(Math.cos(sw.phase)) < 0.14 && sw.hpRewardCooldown <= 0) {
            sw.hpRewardCooldown = 1.15;
            if (rider.hp < 100) {
              rider.hp = Math.min(100, rider.hp + 5);
              window.UIEngine?.updateHudStats?.();
              if (rider.id < 2 || state.playerCount <= 2) {
                window.UIEngine?.showPlayerToast?.(rider.id, '+5 HP from Swing!');
              }
            }
          }
          const sc = sw.scale || 1.0;
          const yaw = sw.yaw || 0;
          const localZ = -Math.sin(angle) * 2.05 * sc;
          const localY = (3.05 - Math.cos(angle) * 2.05 + 0.06) * sc;
          const worldX = sw.pos.x + Math.sin(yaw) * localZ;
          const worldZ = sw.pos.z + Math.cos(yaw) * localZ;
          rider.pos.set(worldX, sw.pos.y + localY, worldZ);
          rider.vel.set(0, 0, 0);
          if (rider.rig?.root) {
            rider.rig.root.position.copy(rider.pos);
          }
          applyPlayerSeatedRigPose(rider, dt);
        }
      } else if (sw.pivotGroup) {
        sw.pivotGroup.rotation.x *= Math.pow(0.05, dt);
      }
    }

    // Update every slide's ladder prompt independently
    for (const sl of slideProps) {
      if (!sl) continue;
      let showSlidePrompt = false;
      for (const p of playersList) {
        if (!p || !p.pos || p.drivingCarId || p.swingId || p.slideState) continue;
        const dLadder = Math.hypot(p.pos.x - sl.ladderPos.x, p.pos.z - sl.ladderPos.z);
        if (dLadder <= 3.2 && Math.abs(p.pos.y - sl.ladderPos.y) <= 2.4) {
          showSlidePrompt = true;
          break;
        }
      }
      if (sl.promptSprite) {
        sl.promptSprite.visible = showSlidePrompt;
      }
    }

    // Update active slide riders along their own slide instance
    for (const p of playersList) {
      if (!p || !p.pos || !p.slideState) continue;
      const ss = p.slideState;
      const sl = slideProps.find(s => s && s.id === ss.slideId) || slideProps[0] || null;
      if (!sl) {
        p.slideState = null;
        continue;
      }
      if (ss.phase === 'to_top') {
        const slYaw = sl.yaw || 0;
        const slSc = sl.scale || 1.0;
        const target = new THREE.Vector3(
          sl.pos.x + Math.sin(slYaw) * (-1.9 * slSc),
          sl.pos.y + 2.65 * slSc,
          sl.pos.z + Math.cos(slYaw) * (-1.9 * slSc)
        );
        const toTop = target.clone().sub(p.pos);
        const dist = toTop.length();
        if (dist <= 0.24) {
          p.pos.copy(target);
          p.vel.set(0, 0, 0);
          ss.phase = 'at_top';
          if (p.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showPlayerToast?.(p.id, 'At Top of Slide — Press Fire (X) to slide down!');
          }
        } else {
          const step = Math.min(dist, 6.8 * dt);
          toTop.normalize();
          p.pos.x += toTop.x * step;
          p.pos.y += toTop.y * step;
          p.pos.z += toTop.z * step;
          p.vel.set(toTop.x * 6.8, toTop.y * 6.8, toTop.z * 6.8);
        }
        if (p.rig?.root) p.rig.root.position.copy(p.pos);
        applyPlayerSeatedRigPose(p, dt);
      } else if (ss.phase === 'at_top') {
        const slYawTop = sl.yaw || 0;
        const slScTop = sl.scale || 1.0;
        p.pos.set(
          sl.pos.x + Math.sin(slYawTop) * (-1.9 * slScTop),
          sl.pos.y + (2.65 + 0.02) * slScTop,
          sl.pos.z + Math.cos(slYawTop) * (-1.9 * slScTop)
        );
        p.vel.set(0, 0, 0);
        if (p.rig?.root) p.rig.root.position.copy(p.pos);
        applyPlayerSeatedRigPose(p, dt);
      } else if (ss.phase === 'sliding') {
        const slYawBot = sl.yaw || 0;
        const slScBot = sl.scale || 1.0;
        const target = new THREE.Vector3(
          sl.pos.x + Math.sin(slYawBot) * (2.3 * slScBot),
          sl.pos.y + 0.1 * slScBot,
          sl.pos.z + Math.cos(slYawBot) * (2.3 * slScBot)
        );
        const toBot = target.clone().sub(p.pos);
        const dist = toBot.length();
        if (dist <= 0.30) {
          p.pos.copy(target);
          p.vel.set(0, 0, 0);
          p.grounded = true;
          p.slideState = null;
          p.hp = Math.min(100, (p.hp || 100) + 5);
          window.UIEngine?.updateHudStats?.();
          if (p.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showPlayerToast?.(p.id, 'Slid down! +5 HP restored');
          }
        } else {
          const step = Math.min(dist, 18.5 * dt);
          toBot.normalize();
          p.pos.x += toBot.x * step;
          p.pos.y += toBot.y * step;
          p.pos.z += toBot.z * step;
          p.vel.set(toBot.x * 18.5, toBot.y * 18.5, toBot.z * 18.5);
        }
        if (p.rig?.root) p.rig.root.position.copy(p.pos);
        applyPlayerSeatedRigPose(p, dt);
      }
    }
  }
  // =====================================================================================
  // Map mechanic tiles: rope, extended pole, collapsing tiles. All tuning comes from the
  // tile's metadata in data/tiles.json (kind: 'rope' | 'pole' | 'collapsing').
  // =====================================================================================
  const MECH_G = 18;
  const HAND_H = 1.15;
  const mechByMap = new WeakMap();
  const mechKindCache = new Map();

  function mechKindOf(type) {
    if (mechKindCache.has(type)) return mechKindCache.get(type);
    const md = window.TilesetEngine?.lookup?.(type)?.data?.metadata || null;
    const k = (md && (md.kind === 'rope' || md.kind === 'pole' || md.kind === 'collapsing')) ? md : null;
    mechKindCache.set(type, k);
    return k;
  }

  function getMech() {
    let M = mechByMap.get(blocksMap);
    if (!M) {
      M = { scanT: 0, ropes: new Map(), poles: new Map(), collapse: new Map(), regen: [], destroyed: [], debris: [], visuals: new Map() };
      mechByMap.set(blocksMap, M);
    }
    return M;
  }

  function mechScan(M) {
    const seenRopes = new Set(), seenPoles = new Set();
    for (const [k, b] of blocksMap.entries()) {
      if (!b) continue;
      const md = mechKindOf(b.type);
      if (!md) continue;
      if (md.kind === 'rope') {
        seenRopes.add(k);
        if (!M.ropes.has(k)) {
          const L = Math.max(1, Number(md.length) || 6);
          M.ropes.set(k, { key: k, b, md, L, d: new THREE.Vector3(0, -1, 0), v: new THREE.Vector3(), rider: null,
            A: new THREE.Vector3(b.x, b.y + 0.55, b.z) });
        } else {
          M.ropes.get(k).b = b;
        }
      } else if (md.kind === 'pole') {
        seenPoles.add(k);
        if (!M.poles.has(k)) {
          const L = Math.max(0.8, Number(md.length) || 3);
          const yaw = ((typeof b.rotationDeg === 'number' ? b.rotationDeg : 0) * Math.PI) / 180;
          const a = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
          const w = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
          M.poles.set(k, { key: k, b, md, L, a, w, C: new THREE.Vector3(b.x, b.y + 0.15, b.z), rider: null });
        } else {
          // keep the swing axis in step with the block's rotation (the block gun can rotate it after it was placed)
          const r = M.poles.get(k);
          r.b = b;
          const yaw = ((typeof b.rotationDeg === 'number' ? b.rotationDeg : 0) * Math.PI) / 180;
          r.a.set(Math.sin(yaw), 0, Math.cos(yaw));
          r.w.set(Math.cos(yaw), 0, -Math.sin(yaw));
        }
      }
    }
    for (const [k, r] of M.ropes) {
      if (!seenRopes.has(k)) { if (r.rider) clearHangStates(r.rider); mechDropVisual(M, 'r' + k); M.ropes.delete(k); }
    }
    for (const [k, r] of M.poles) {
      if (!seenPoles.has(k)) { if (r.rider) clearHangStates(r.rider); mechDropVisual(M, 'p' + k); M.poles.delete(k); }
    }
  }

  function mechDropVisual(M, vk) {
    const v = M.visuals.get(vk);
    if (v) { v.parent?.remove(v); v.traverse?.(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); M.visuals.delete(vk); }
  }

  function mechBar(M, vk, color, radius, withKnot) {
    let g = M.visuals.get(vk);
    if (g) return g;
    g = new THREE.Group();
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 8), new THREE.MeshStandardMaterial({ color }));
    cyl.name = 'bar';
    g.add(cyl);
    if (withKnot) {
      const knot = new THREE.Mesh(new THREE.SphereGeometry(radius * 2.2, 8, 6), new THREE.MeshStandardMaterial({ color: 0x92400e }));
      knot.name = 'knot';
      g.add(knot);
    }
    scene.add(g);
    M.visuals.set(vk, g);
    return g;
  }

  function mechPlaceBar(g, p0, p1) {
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = Math.max(0.01, dir.length());
    const bar = g.getObjectByName('bar');
    bar.scale.set(1, len, 1);
    bar.position.copy(p0).addScaledVector(dir, 0.5);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    const knot = g.getObjectByName('knot');
    if (knot) knot.position.copy(p1);
  }

  function clearHangStates(p) {
    if (!p) return;
    if (p.ropeState?.rope && p.ropeState.rope.rider === p) p.ropeState.rope.rider = null;
    if (p.poleState?.pole && p.poleState.pole.rider === p) p.poleState.pole.rider = null;
    p.ropeState = null;
    p.poleState = null;
  }

  function mechCanGrab(p) {
    if (!p || !p.pos || !(p.hp > 0)) return false;
    if (p.ropeState || p.poleState) return false;
    if (p.drivingCarId !== null && p.drivingCarId !== undefined) return false;
    if (p.zipState || p.slideState || p.swingId || p.sittingChair || p.inBin) return false;
    if (isInActiveEditMode()) return false;
    return (p.hangCooldown || 0) <= 0;
  }

  function segDist(P, A, B, out) {
    const ab = B.clone().sub(A);
    const t = Math.max(0, Math.min(1, ab.lengthSq() > 1e-8 ? P.clone().sub(A).dot(ab) / ab.lengthSq() : 0));
    const c = A.clone().addScaledVector(ab, t);
    if (out) out.copy(c);
    return { dist: c.distanceTo(P), t };
  }

  function findNearbyRope(p) {
    const M = getMech();
    const H = new THREE.Vector3(p.pos.x, p.pos.y + 0.9, p.pos.z);
    let best = null, bd = Infinity;
    for (const r of M.ropes.values()) {
      if (r.rider) continue;
      const tip = r.A.clone().addScaledVector(r.d, r.L);
      const { dist } = segDist(H, r.A, tip);
      const lim = Number(r.md.attachRadius) || 1.5;
      if (dist <= lim && dist < bd) { bd = dist; best = r; }
    }
    return best;
  }

  function findNearbyPole(p) {
    const M = getMech();
    const H = new THREE.Vector3(p.pos.x, p.pos.y + 0.9, p.pos.z);
    let best = null, bd = Infinity;
    for (const r of M.poles.values()) {
      if (r.rider) continue;
      const end = r.C.clone().addScaledVector(r.a, r.L);
      const { dist } = segDist(H, r.C, end);
      const lim = Number(r.md.attachRadius) || 1.5;
      if (dist <= lim && dist < bd) { bd = dist; best = r; }
    }
    return best;
  }

  function attachPlayerToRope(p, r) {
    if (!r || !mechCanGrab(p)) return false;
    const H = new THREE.Vector3(p.pos.x, p.pos.y + HAND_H, p.pos.z);
    const rr = Math.max(0.6, Math.min(r.L - 0.05, H.clone().sub(r.A).dot(r.d)));
    const v = new THREE.Vector3(p.vel.x, p.vel.y, p.vel.z);
    // the rope's own swing is carried by the rider, so give it whatever the rope was doing too
    v.addScaledVector(r.v, 0.5);
    r.rider = p;
    p.ropeState = { rope: r, r: rr, v, grace: 0.35 };
    p.isClimbing = false; p.grounded = false; p.keepMomentum = false;
    p.vel.set(0, 0, 0);
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(p.id, `P${p.id + 1} on rope — W/S climb • A/D swing • Jump to let go`);
    return true;
  }

  function attachPlayerToPole(p, r) {
    if (!r || !mechCanGrab(p)) return false;
    const rel = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z).sub(r.C);
    const s = Math.max(0.2, Math.min(r.L, rel.dot(r.a)));
    const dw = rel.dot(r.w);
    const dy = rel.y;
    let th = Math.atan2(dw, -dy);
    if (!isFinite(th)) th = 0;
    const R = HAND_H;
    const t = new THREE.Vector3().addScaledVector(r.w, Math.cos(th)).setY(Math.sin(th));
    const om = (p.vel.x * t.x + p.vel.y * t.y + p.vel.z * t.z) / R;
    r.rider = p;
    p.poleState = { pole: r, s, th, om: Math.max(-13, Math.min(13, om)), grace: 0.3 };
    p.isClimbing = false; p.grounded = false; p.keepMomentum = false;
    p.vel.set(0, 0, 0);
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(p.id, `P${p.id + 1} on pole — A/D or W/S to swing • Jump to release`);
    return true;
  }

  function mechIntentToWorld(p, nf, nr) {
    if (!nf && !nr) return [0, 0];
    const len = Math.hypot(nf, nr);
    nf /= len; nr /= len;
    if (window.ViewModes?.active()) return window.ViewModes.mapMove(p, nf, nr);
    if (state.cameraMode === 'overhead') return [nr, -nf];
    if (state.cameraMode === 'fps') {
      return [Math.sin(p.yaw) * nf - Math.cos(p.yaw) * nr, Math.cos(p.yaw) * nf + Math.sin(p.yaw) * nr];
    }
    const c = p.orbitYaw || 0;
    return [-Math.sin(c) * nf + Math.cos(c) * nr, -Math.cos(c) * nf - Math.sin(c) * nr];
  }

  function mechReleaseToAir(p, vel, upKick) {
    p.vel.set(vel.x, vel.y + (upKick || 0), vel.z);
    p.grounded = false;
    p.peakAirY = p.pos.y;
    p.keepMomentum = true;
    p.hangCooldown = 0.4;
    p.isClimbing = false;
  }

  function mechApplyRigPose(p, yawTo, tilt, armsUp) {
    const rig = p.rig;
    if (!rig?.root) return;
    rig.root.position.copy(p.pos);
    rig.root.rotation.y = p.yaw;
    if (armsUp) {
      if (rig.leftArmPivot) rig.leftArmPivot.rotation.x = -Math.PI * 0.95;
      if (rig.rightArmPivot) rig.rightArmPivot.rotation.x = -Math.PI * 0.95;
      if (rig.leftLegPivot) rig.leftLegPivot.rotation.x = 0.25;
      if (rig.rightLegPivot) rig.rightLegPivot.rotation.x = -0.1;
    }
    if (rig.pivot) rig.pivot.rotation.x = tilt || 0;
  }

  function mechResetRigPose(p) {
    const rig = p.rig;
    if (rig?.pivot) rig.pivot.rotation.x = 0;
  }

  // Standable spot beside / below the rope anchor, used when climbing over the top.
  function ropeTopExit(r) {
    const bx = r.b.x, by = r.b.y, bz = r.b.z;
    for (const cy of [by - 1, by]) {
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const gx = bx + dx, gz = bz + dz;
        if (!isSolidAt(gx, cy, gz)) continue;
        if (isSolidAt(gx, cy + 1, gz) || isSolidAt(gx, cy + 2, gz)) continue;
        if (dx === 0 && dz === 0 && cy === by - 1 && false) continue;
        return new THREE.Vector3(gx, cy + 1, gz);
      }
    }
    return null;
  }

  // returns true while the player is hanging (caller skips normal physics)
  function handleHangingPlayer(p, dt, nf, nr, jumpJustPressed, pad) {
    if (!p.ropeState && !p.poleState) return false;
    if (!(p.hp > 0) || isInActiveEditMode() || p.drivingCarId || p.zipState) {
      clearHangStates(p); mechResetRigPose(p); return false;
    }
    dt = Math.min(dt, 0.05);
    const circle = !!(pad && pad.buttons && pad.buttons[1] && pad.buttons[1].pressed);
    const wasCircle = !!p.prevHangCircle;
    p.prevHangCircle = circle;
    const release = jumpJustPressed || (circle && !wasCircle);
    const [ix, iz] = mechIntentToWorld(p, nf, nr);
    const mag = Math.min(1, Math.hypot(ix, iz));

    if (p.ropeState) {
      const rs = p.ropeState, r = rs.rope;
      rs.grace = Math.max(0, rs.grace - dt);
      const H = new THREE.Vector3(p.pos.x, p.pos.y + HAND_H, p.pos.z);
      // controls: climb with forward/back while hanging gently, otherwise pump the swing
      const sp = Math.hypot(rs.v.x, rs.v.z);
      const climbMode = sp < 2.2;
      const climbSpeed = Number(r.md.climbSpeed) || 2.6;
      const pump = Number(r.md.pump) || 9;
      let dr = 0;
      let pdx = ix, pdz = iz;
      if (climbMode) {
        dr = -nf * climbSpeed * dt;
        const [sx, sz] = mechIntentToWorld(p, 0, nr);
        pdx = sx; pdz = sz;
      }
      rs.v.x += pdx * pump * dt;
      rs.v.z += pdz * pump * dt;
      rs.v.y -= MECH_G * dt;
      const prevH = H.clone();
      const Hn = H.clone().addScaledVector(rs.v, dt);
      rs.r = Math.max(0.2, rs.r + dr);
      const w = Hn.clone().sub(r.A);
      const len = w.length();
      const dnew = len > 1e-4 ? w.divideScalar(len) : new THREE.Vector3(0, -1, 0);
      let Hc = r.A.clone().addScaledVector(dnew, rs.r);
      rs.v.copy(Hc).sub(prevH).divideScalar(Math.max(dt, 1e-4));
      if (dr !== 0) rs.v.multiplyScalar(0.98);
      const vm = rs.v.length();
      if (vm > 18) rs.v.multiplyScalar(18 / vm);
      rs.v.multiplyScalar(Math.max(0, 1 - 0.22 * dt));
      r.d.copy(dnew);
      r.v.copy(rs.v).multiplyScalar(r.L / Math.max(rs.r, 0.6));

      // wall hit: bounce back
      const np = Hc.clone().sub(new THREE.Vector3(0, HAND_H, 0));
      if (!canPlayerOccupyHorizontal(np.x, np.y, np.z, false)) {
        Hc.copy(prevH);
        rs.v.x *= -0.35; rs.v.z *= -0.35;
        np.copy(Hc).sub(new THREE.Vector3(0, HAND_H, 0));
      }
      p.pos.set(np.x, np.y, np.z);
      p.vel.set(0, 0, 0);
      if (sp > 0.8) p.yaw = Math.atan2(rs.v.x, rs.v.z);

      if (release) {
        const v = rs.v.clone();
        r.rider = null; p.ropeState = null;
        mechResetRigPose(p);
        mechReleaseToAir(p, v, 2.5);
        window.SoundEngine?.playJump?.(false);
        return false;
      }
      if (rs.r > r.L) {
        const v = rs.v.clone();
        r.rider = null; p.ropeState = null;
        mechResetRigPose(p);
        mechReleaseToAir(p, v, 0);
        window.UIEngine?.showPlayerToast?.(p.id, `P${p.id + 1} slipped off the rope end`);
        return false;
      }
      if (rs.r < 0.55 && nf > 0.3 && climbMode) {
        const spot = ropeTopExit(r);
        if (spot) {
          r.rider = null; p.ropeState = null;
          mechResetRigPose(p);
          p.pos.set(spot.x, spot.y, spot.z);
          p.vel.set(0, 0, 0);
          p.grounded = true;
          p.hangCooldown = 0.5;
          window.UIEngine?.showPlayerToast?.(p.id, `P${p.id + 1} climbed up`);
          return false;
        }
        rs.r = 0.55;
      }
      // touching the floor while heading down: let go and land
      if (rs.grace <= 0) {
        const cell = Math.round(p.pos.y - 1);
        if (isSolidAt(Math.round(p.pos.x), cell, Math.round(p.pos.z)) && p.pos.y < cell + 1.06 && (rs.v.y < -0.3 || dr > 0)) {
          const v = rs.v.clone();
          r.rider = null; p.ropeState = null;
          mechResetRigPose(p);
          p.pos.y = cell + 1;
          p.vel.set(v.x * 0.5, 0, v.z * 0.5);
          p.grounded = true;
          p.hangCooldown = 0.3;
          return false;
        }
      }
      mechApplyRigPose(p, 0, 0, true);
      return true;
    }

    // ---- pole ----
    const ps = p.poleState, r = ps.pole;
    ps.grace = Math.max(0, ps.grace - dt);
    const R = HAND_H;
    const iw = ix * r.w.x + iz * r.w.z;
    const ia = ix * r.a.x + iz * r.a.z;
    const pump = Number(r.md.pump) || 12;
    let acc = -(MECH_G / R) * Math.sin(ps.th);
    if (mag > 0.1) {
      const dir = Math.abs(ps.om) > 0.4 ? Math.sign(ps.om) : (Math.abs(iw) > 0.1 ? Math.sign(iw) : 1);
      acc += dir * pump * 0.5 * mag + pump * 0.5 * iw * Math.cos(ps.th);
    }
    ps.om += acc * dt;
    ps.om *= Math.max(0, 1 - 0.04 * dt);
    ps.om = Math.max(-13, Math.min(13, ps.om));
    ps.th += ps.om * dt;
    if (ps.th > Math.PI * 4 || ps.th < -Math.PI * 4) ps.th = ((ps.th + Math.PI) % (Math.PI * 2)) - Math.PI;
    const shim = Number(r.md.shimmySpeed) || 1.5;
    ps.s = Math.max(0.2, Math.min(r.L, ps.s + ia * shim * dt * (Math.abs(ps.om) < 2 ? 1 : 0.4)));
    const Q = r.C.clone().addScaledVector(r.a, ps.s);
    const off = new THREE.Vector3().addScaledVector(r.w, Math.sin(ps.th) * R);
    off.y = -Math.cos(ps.th) * R;
    const np = Q.clone().add(off);
    if (!canPlayerOccupyHorizontal(np.x, np.y, np.z, false)) {
      ps.om *= -0.3;
    } else {
      p.pos.set(np.x, np.y, np.z);
    }
    p.vel.set(0, 0, 0);
    p.yaw = Math.atan2(r.w.x, r.w.z) + (Math.sin(ps.th) >= 0 ? 0 : Math.PI);
    if (release) {
      const sv = ps.om * R;
      const v = new THREE.Vector3().addScaledVector(r.w, Math.cos(ps.th) * sv);
      v.y = Math.sin(ps.th) * sv;
      r.rider = null; p.poleState = null;
      mechResetRigPose(p);
      mechReleaseToAir(p, v, 0);
      window.SoundEngine?.playJump?.(false);
      return false;
    }
    if (ps.grace <= 0) {
      const cell = Math.round(p.pos.y - 1);
      if (isSolidAt(Math.round(p.pos.x), cell, Math.round(p.pos.z)) && p.pos.y < cell + 1.06) {
        r.rider = null; p.poleState = null;
        mechResetRigPose(p);
        p.pos.y = cell + 1; p.grounded = true; p.vel.set(0, 0, 0); p.hangCooldown = 0.3;
        return false;
      }
    }
    mechApplyRigPose(p, 0, -ps.th * Math.sign(Math.sin(ps.th) || 1) * 0, true);
    return true;
  }

  function mechStartDebris(M, b, fallTime) {
    const mesh = b.mesh;
    if (!mesh) return;
    mesh.position.set(b.x, b.y, b.z);
    scene.add(mesh);
    M.debris.push({ mesh, t: 0, life: fallTime, vy: 0, spin: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3) });
  }

  function mechMeshTint(mesh, on) {
    mesh.traverse?.(o => {
      const m = o.material;
      if (!m) return;
      for (const mm of (Array.isArray(m) ? m : [m])) {
        if (mm.emissive) { mm.emissive.setHex(on ? 0xff2200 : 0x000000); mm.emissiveIntensity = on ? 0.7 : 0; }
      }
    });
  }

  function mechRestoreCollapsed(M, e) {
    const ex = getBlock(e.x, e.y, e.z);
    if (ex) return false;
    const entry = setBlock(e.x, e.y, e.z, e.type, false, null, e.meta || null);
    if (entry) {
      entry.rotationDeg = e.rotationDeg || 0;
      if (entry.mesh) entry.mesh.rotation.y = (entry.rotationDeg * Math.PI) / 180;
    }
    return !!entry;
  }

  function updateCollapsingTiles(M, dt, playersList) {
    const nowEpoch = WorldEngine.getWorldEpoch?.() ?? 0;
    // arm tiles under grounded players
    for (const p of playersList) {
      if (!p || !p.pos || !p.grounded || !(p.hp > 0)) continue;
      const cy = Math.round(p.pos.y - 1);
      for (const [dx, dz] of [[0.25, 0.25], [-0.25, 0.25], [0.25, -0.25], [-0.25, -0.25]]) {
        const gx = Math.round(p.pos.x + dx), gz = Math.round(p.pos.z + dz);
        const k = `${gx},${cy},${gz}`;
        if (M.collapse.has(k)) continue;
        const b = getBlock(gx, cy, gz);
        if (!b) continue;
        const md = mechKindOf(b.type);
        if (!md || md.kind !== 'collapsing') continue;
        M.collapse.set(k, { b, md, t: 0, base: b.mesh ? b.mesh.position.clone() : null });
      }
    }
    for (const [k, c] of M.collapse) {
      const b = getBlock(c.b.x, c.b.y, c.b.z);
      if (b !== c.b) { M.collapse.delete(k); continue; }
      c.t += dt;
      const delay = Math.max(0, Number(c.md.delay) || 1);
      if (c.b.mesh && c.base) {
        const amp = 0.02 + 0.05 * Math.min(1, c.t / delay);
        c.b.mesh.position.set(c.base.x + (Math.random() - 0.5) * amp, c.base.y, c.base.z + (Math.random() - 0.5) * amp);
        mechMeshTint(c.b.mesh, Math.sin(c.t * 18) > 0);
      }
      if (c.t >= delay) {
        M.collapse.delete(k);
        if (c.b.mesh) { c.b.mesh.position.copy(c.base || c.b.mesh.position); mechMeshTint(c.b.mesh, false); }
        const rec = { x: c.b.x, y: c.b.y, z: c.b.z, type: c.b.type, rotationDeg: c.b.rotationDeg || 0, meta: c.b.meta || null, epoch: nowEpoch, map: blocksMap, at: 0 };
        removeBlock(c.b.x, c.b.y, c.b.z, false);
        mechStartDebris(M, c.b, Number(c.md.fallTime) || 1.4);
        window.SoundEngine?.playJump?.(false);
        if (c.md.regenerate) {
          rec.at = performance.now() / 1000 + Math.max(0.1, Number(c.md.regenDelay) || 5);
          M.regen.push(rec);
        }
        M.destroyed.push(rec);
      }
    }
    // regeneration
    if (M.regen.length) {
      const now = performance.now() / 1000;
      for (let i = M.regen.length - 1; i >= 0; i--) {
        const e = M.regen[i];
        if (e.epoch !== nowEpoch || e.map !== blocksMap) { M.regen.splice(i, 1); continue; }
        if (now < e.at) continue;
        const occupied = playersList.some(p => p && p.pos && Math.abs(p.pos.x - e.x) < 0.8 && Math.abs(p.pos.z - e.z) < 0.8 && p.pos.y > e.y - 0.6 && p.pos.y < e.y + 1.8);
        if (occupied || getBlock(e.x, e.y, e.z)) { e.at = now + 0.5; continue; }
        mechRestoreCollapsed(M, e);
        M.regen.splice(i, 1);
        const di = M.destroyed.indexOf(e);
        if (di >= 0) M.destroyed.splice(di, 1);
      }
    }
    // debris
    for (let i = M.debris.length - 1; i >= 0; i--) {
      const d = M.debris[i];
      d.t += dt;
      d.vy -= 20 * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      if (d.t >= d.life) {
        scene.remove(d.mesh);
        d.mesh.traverse?.(o => { o.geometry?.dispose?.(); const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach(x => x.dispose?.()); });
        M.debris.splice(i, 1);
      }
    }
  }

  function updateMechanicsSystem(dt, playersList) {
    if (!blocksMap) return;
    const M = getMech();
    M.scanT -= dt;
    if (M.scanT <= 0 || M.lastSize !== blocksMap.size) {
      M.scanT = 0.4;
      M.lastSize = blocksMap.size;
      mechScan(M);
    }
    const editing = isInActiveEditMode();
    if (editing) {
      // the editor always shows the intact map
      for (const p of playersList) if (p && (p.ropeState || p.poleState)) { clearHangStates(p); mechResetRigPose(p); }
      if (M.destroyed.length || M.collapse.size || M.debris.length) {
        const ep = WorldEngine.getWorldEpoch?.() ?? 0;
        for (const e of M.destroyed) if (e.epoch === ep && e.map === blocksMap) mechRestoreCollapsed(M, e);
        for (const c of M.collapse.values()) if (c.b.mesh && c.base) { c.b.mesh.position.copy(c.base); mechMeshTint(c.b.mesh, false); }
        for (const d of M.debris) scene.remove(d.mesh);
        M.destroyed.length = 0; M.regen.length = 0; M.debris.length = 0; M.collapse.clear();
      }
    } else {
      updateCollapsingTiles(M, dt, playersList);
    }

    // rope / pole prompts and idle pendulum
    for (const p of playersList) {
      if (!p) continue;
      if ((p.hangCooldown || 0) > 0) p.hangCooldown = Math.max(0, p.hangCooldown - dt);
      if (p.keepMomentum && p.grounded) p.keepMomentum = false;
      if (!editing && mechCanGrab(p) && (M.ropes.size || M.poles.size)) {
        p.activeRope = M.ropes.size ? findNearbyRope(p) : null;
        p.activePole = (!p.activeRope && M.poles.size) ? findNearbyPole(p) : null;
      } else {
        p.activeRope = null; p.activePole = null;
      }
    }
    for (const r of M.ropes.values()) {
      if (!r.rider) {
        // damped pendulum
        const tip = r.A.clone().addScaledVector(r.d, r.L);
        r.v.y -= MECH_G * dt;
        const nt = tip.clone().addScaledVector(r.v, dt);
        const dn = nt.sub(r.A).normalize();
        const pt = r.A.clone().addScaledVector(dn, r.L);
        r.v.copy(pt).sub(tip).divideScalar(Math.max(dt, 1e-4)).multiplyScalar(Math.max(0, 1 - 0.7 * dt));
        r.d.copy(dn);
        if (r.v.lengthSq() < 1e-5 && Math.abs(r.d.x) + Math.abs(r.d.z) < 1e-3) r.d.set(0, -1, 0);
      }
      const g = mechBar(M, 'r' + r.key, 0xd6a35c, 0.05, true);
      mechPlaceBar(g, r.A, r.A.clone().addScaledVector(r.d, r.L));
    }
    for (const r of M.poles.values()) {
      const g = mechBar(M, 'p' + r.key, 0xcbd5e1, 0.07, false);
      mechPlaceBar(g, r.C, r.C.clone().addScaledVector(r.a, r.L));
    }
    // players who are hanging but not driven by physics this frame (bots / safety)
    for (const p of playersList) {
      if (p && p.ropeState && !p.ropeState.rope.rider) p.ropeState = null;
      if (p && p.poleState && !p.poleState.pole.rider) p.poleState = null;
    }
  }

  // =====================================================================================
  // Special weapons: ball mode, grapple gun, control rocket, magic wand, flute.
  // All numbers come from data/weapons.json (ball / grapple / controlRocket / caster blocks);
  // spells come from data/spells.json through SpellEngine (js/spells.js).
  // =====================================================================================
  const SPECIAL_TYPES = new Set(['ball', 'grapple', 'controlrocket', 'wand', 'flute']);
  const swRockets = [];
  const swFx = { marker: null, markerScene: null };
  const SW_STICK_DIRS = { left: ['1', '2', '3', '4'], right: ['7', '8', '9', 'A'] };   // up, right, down, left
  const SW_TWIRL = { left: ['5', '6'], right: ['B', 'C'] };                              // clockwise, anticlockwise

  function swSpellHelpOn() {
    if (typeof state.spellHelp !== 'boolean') {
      let v = true;
      try { v = localStorage.getItem('bf_spell_help') !== '0'; } catch (e) { /* ignore */ }
      state.spellHelp = v;
    }
    return state.spellHelp;
  }
  function swSetSpellHelp(v) {
    state.spellHelp = !!v;
    try { localStorage.setItem('bf_spell_help', v ? '1' : '0'); } catch (e) { /* ignore */ }
    document.querySelectorAll('.spell-help-label').forEach(el => { el.textContent = v ? 'ON' : 'OFF'; });
  }

  function swPad(p) {
    try {
      const raw = navigator.getGamepads ? navigator.getGamepads() : [];
      const pads = [];
      for (let i = 0; i < raw.length; i++) if (raw[i]) pads.push(raw[i]);
      return pads[p.id] || latestActivePads[p.id] || null;
    } catch (e) { return null; }
  }
  function swKeys() { return window.InputEngine?.keysDown || new Set(); }
  // the flute is played with R2 (pad) - or the Fire key when the player has no pad
  function swR2Held(p, pad) { return !!(pad && pad.buttons && pad.buttons[7] && (pad.buttons[7].pressed || pad.buttons[7].value > 0.4)); }
  function swFluteHeld(p, pad) { return pad ? swR2Held(p, pad) : swFireHeld(p, pad); }
  function swFireHeld(p, pad) {
    const ctrl = state.controls;
    if (p.mouseFireHeld && state.cameraMode === 'fps') return true;
    if (p.id === 0) {
      const ts = window.InputEngine?.getTouchState?.();
      if (ts && ts.heldActions && ts.heldActions.has && ts.heldActions.has('useAction')) return true;
    }
    return isFireHeldForPlayer(p, pad, swKeys(), ctrl);
  }
  function swCircleHeld(p, pad) {
    const k = swKeys();
    return !!((pad && pad.buttons && pad.buttons[1] && pad.buttons[1].pressed) || (p.id === 0 && k.has('KeyX')) || (p.id === 1 && k.has('Slash')));
  }
  function swEyePos(p) { return new THREE.Vector3(p.pos.x, p.pos.y + (p.crouching ? 0.55 : 1.05), p.pos.z); }
  function swFloorY(x, z, fromY) {
    const gx = Math.round(x), gz = Math.round(z);
    for (let y = Math.round(fromY); y >= -4; y--) if (isSolidAt(gx, y, gz)) return y + 1;
    return 1;
  }
  function swLookDir(p) {
    if (state.cameraMode === 'fps') {
      const cp = Math.cos(p.pitch || 0);
      return new THREE.Vector3(Math.sin(p.yaw) * cp, Math.sin(p.pitch || 0), Math.cos(p.yaw) * cp).normalize();
    }
    return new THREE.Vector3(Math.sin(p.yaw), -0.12, Math.cos(p.yaw)).normalize();
  }

  // target point for spells: the selected tile (3rd person) or where the view ray lands. Y is standing height on top of it.
  function swAimPoint(p, maxRange) {
    if (state.cameraMode !== 'fps') {
      const sel = getSelectedTileBlock(p, maxRange + 4);
      if (sel) return new THREE.Vector3(sel.x, sel.y + 1, sel.z);
    }
    const eye = swEyePos(p);
    const dir = swLookDir(p);
    const reach = state.cameraMode === 'fps' ? maxRange : Math.min(maxRange, 7);
    let last = eye.clone();
    for (let d = 0; d <= reach; d += 0.25) {
      const q = eye.clone().addScaledVector(dir, d);
      if (isSolidAt(Math.round(q.x), Math.round(q.y), Math.round(q.z))) {
        return new THREE.Vector3(Math.round(last.x), swFloorY(last.x, last.z, Math.round(last.y) + 1), Math.round(last.z));
      }
      last = q;
    }
    const end = eye.clone().addScaledVector(dir, reach);
    return new THREE.Vector3(Math.round(end.x), swFloorY(end.x, end.z, Math.round(end.y)), Math.round(end.z));
  }

  function swMarkerShow(p, pt, color) {
    if (!swFx.marker || swFx.markerScene !== scene) {
      if (swFx.marker && swFx.markerScene) swFx.markerScene.remove(swFx.marker);
      swFx.marker = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 28), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
      swFx.marker.rotation.x = -Math.PI / 2;
      swFx.marker.renderOrder = 6;
      scene.add(swFx.marker);
      swFx.markerScene = scene;
    }
    swFx.marker.visible = true;
    swFx.marker.position.set(pt.x, pt.y - 0.45, pt.z);
    swFx.marker.material.color.set(color || '#ffffff');
    const s = 1 + Math.sin(performance.now() * 0.008) * 0.12;
    swFx.marker.scale.set(s, s, s);
  }
  function swMarkerHide() { if (swFx.marker) swFx.marker.visible = false; }

  // ---------------------------------------------------------------- stick reading for patterns
  function swReadSticks(p, pad) {
    const k = swKeys(), c = state.controls;
    const axis = (v) => (Math.abs(v) < 0.12 ? 0 : v);
    let L = { x: 0, y: 0 }, R = { x: 0, y: 0 };
    if (pad && pad.axes) {
      L.x = axis(pad.axes[0] || 0); L.y = -axis(pad.axes[1] || 0);
      R.x = axis(pad.axes[2] || 0); R.y = -axis(pad.axes[3] || 0);
    }
    const key = (code) => !!(code && k.has(code));
    if (p.id === 0) {
      L.x += (key(c.right?.p1Key) ? 1 : 0) - (key(c.left?.p1Key) ? 1 : 0);
      L.y += (key(c.forward?.p1Key) ? 1 : 0) - (key(c.backward?.p1Key) ? 1 : 0);
      R.x += (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
      R.y += (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    } else if (p.id === 1) {
      L.x += (key(c.right?.p2Key) ? 1 : 0) - (key(c.left?.p2Key) ? 1 : 0);
      L.y += (key(c.forward?.p2Key) ? 1 : 0) - (key(c.backward?.p2Key) ? 1 : 0);
      R.x += (k.has('KeyL') ? 1 : 0) - (k.has('KeyJ') ? 1 : 0);
      R.y += (k.has('KeyI') ? 1 : 0) - (k.has('KeyK') ? 1 : 0);
    }
    const clamp = (s) => { const m = Math.hypot(s.x, s.y); if (m > 1) { s.x /= m; s.y /= m; } return s; };
    return { left: clamp(L), right: clamp(R) };
  }

  function swDirIndex(x, y) {   // 0 up, 1 right, 2 down, 3 left
    if (Math.abs(y) >= Math.abs(x)) return y > 0 ? 0 : 2;
    return x > 0 ? 1 : 3;
  }

  // feeds one stick into its gesture tracker; returns tokens that were produced (and tells how many provisional ones to undo)
  function swStickGesture(g, side, x, y, cfg, allowTwirl, emit, retract) {
    const mag = Math.hypot(x, y);
    const ang = Math.atan2(y, x);
    if (!g.out) {
      if (mag >= cfg.threshold) {
        g.out = true; g.last = ang; g.acc = 0; g.prov = true; g.twirled = false;
        emit(SW_STICK_DIRS[side][swDirIndex(x, y)], true);
      }
      return;
    }
    if (mag < cfg.neutral) { g.out = false; g.prov = false; return; }
    if (mag < cfg.threshold * 0.7) return;
    let d = ang - g.last;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    g.last = ang;
    g.acc += d;
    if (allowTwirl && Math.abs(g.acc) >= (cfg.twirlDegrees * Math.PI) / 180) {
      if (g.prov) { retract(); g.prov = false; }
      emit(g.acc < 0 ? SW_TWIRL[side][0] : SW_TWIRL[side][1], false);   // y is up, so a negative sweep is clockwise
      g.twirled = true; g.acc = 0;
    }
  }

  // ---------------------------------------------------------------- HUD for casting
  function swHudEl(p) {
    let el = document.getElementById('cast-hud-' + p.id);
    if (!el) {
      el = document.createElement('div');
      el.id = 'cast-hud-' + p.id;
      el.style.cssText = 'position:fixed;bottom:96px;z-index:60;pointer-events:none;min-width:190px;max-width:260px;padding:8px 10px;border-radius:10px;background:rgba(15,23,42,0.86);border:1px solid rgba(167,139,250,0.7);color:#e9d5ff;font:12px/1.35 ui-monospace,monospace;display:none;' + (p.id === 1 ? 'right:12px;' : 'left:12px;');
      document.body.appendChild(el);
    }
    return el;
  }
  function swHudHide(p) { const el = document.getElementById('cast-hud-' + p.id); if (el) el.style.display = 'none'; }
  function swUpdateHud(p, c, wd) {
    const el = swHudEl(p);
    const help = swSpellHelpOn();
    const cfgMp = SpellEngine.cfg().mp;
    const mp = Math.round(p.mp === undefined ? cfgMp.max : p.mp);
    const pct = Math.max(0, Math.min(100, (mp / cfgMp.max) * 100));
    const tokens = c.tokens;
    const isFlute = wd.type === 'flute';
    const shown = isFlute ? tokens.join(' ') : SpellEngine.glyphs(tokens.join(''));
    let html = `<div style="font-weight:700;color:#fff">${wd.icon || ''} ${wd.name}</div>`;
    html += `<div style="margin:3px 0;height:6px;background:#1e293b;border-radius:3px;overflow:hidden"><div style="width:${pct}%;height:100%;background:#60a5fa"></div></div><div style="font-size:10px;color:#93c5fd">MP ${mp}/${cfgMp.max}</div>`;
    html += `<div style="margin-top:4px;min-height:16px;color:#fde68a;letter-spacing:1px">${help ? (shown || '&nbsp;') : '&bull;'.repeat(tokens.length) || '&nbsp;'}</div>`;
    if (help) {
      const pat = tokens.join('');
      for (const s of SpellEngine.list(wd.caster?.weapon || wd.type)) {
        const alive = s.pattern.startsWith(pat);
        const pshow = isFlute ? s.pattern.split('').join(' ') : SpellEngine.glyphs(s.pattern);
        html += `<div style="opacity:${alive ? 1 : 0.35};margin-top:2px"><span style="color:#fff">${s.name}</span> <span style="color:#c4b5fd">${pshow}</span> <span style="color:#7dd3fc">${s.mp}mp</span></div>`;
      }
    } else {
      html += `<div style="font-size:10px;color:#a78bfa;margin-top:2px">Casting from memory: +damage</div>`;
    }
    html += `<div style="font-size:10px;color:#94a3b8;margin-top:3px">&#9201; ${(c.time || 0).toFixed(1)}s</div>`;
    el.innerHTML = html;
    el.style.display = 'block';
  }

  // ---------------------------------------------------------------- per player state
  function swOf(p) { return p.sw || (p.sw = {}); }

  function swReset(p) {
    if (!p) return;
    const s = p.sw;
    if (s) {
      if (s.ball) swBallEnd(p, true);
      if (s.grapple) swGrappleDetach(p, true);
      if (s.cast) swCastCancel(p);
    }
    if (p.ctlRocket) { swRocketKill(p.ctlRocket, false); }
    p.ballState = null; p.grappleState = null; p.ctlRocket = null; p.camFocus = null; p.castInputActive = false;
    p.sw = null;
  }

  function swToast(p, msg) {
    if (!p.isBot && (p.id < 2 || state.playerCount <= 2)) window.UIEngine?.showPlayerToast?.(p.id, msg);
  }

  // ================================================================ BALL MODE
  function swBallBegin(p, wd) {
    const cfg = wd.ball || {};
    const s = swOf(p);
    if (s.ball) return;
    const r = Number(cfg.radius) || 0.55;
    let mesh = new THREE.Group();
    if (Array.isArray(wd.ballPrims) && wd.ballPrims.length && window.CharRig?.buildPrimsGroup) {
      // the ball's own model (edited in the Character Studio): modelled with a ball of diameter 1, scaled to the configured radius
      mesh.add(CharRig.buildPrimsGroup(wd.ballPrims, {}));
      mesh.scale.setScalar(r * 2);
    } else {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), new THREE.MeshLambertMaterial({ color: new THREE.Color(wd.color || '#38bdf8') }));
      const band = new THREE.Mesh(new THREE.TorusGeometry(r * 1.001, r * 0.08, 8, 24), new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
      mesh.add(orb, band);
    }
    const arrow = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 8), new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.85 }));
    shaft.rotation.x = Math.PI / 2; shaft.position.z = 0.5;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 10), new THREE.MeshBasicMaterial({ color: 0xfde047 }));
    head.rotation.x = Math.PI / 2; head.position.z = 1.0;
    arrow.add(shaft, head);
    scene.add(mesh, arrow);
    s.ball = { phase: 'aim', power: 0, prevHeld: true, aimYaw: p.yaw || 0, aimPitch: 0, pulseT: 0, vibT: 0, mesh, arrow, shaft, head, wd, cfg, dir: new THREE.Vector3(), remaining: 0, hit: new Set(), scene };
    p.ballState = s.ball;
    if (p.rig?.root) p.rig.root.visible = false;
    p.isClimbing = false;
    p.vel.set(0, 0, 0);
    window.SoundEngine?.playTone?.({ freq: 330, endFreq: 220, duration: 0.12, type: 'sine', gain: 0.1 });
    swToast(p, 'Ball mode: aim, hold Fire to charge, release to roll • Circle cancels');
  }

  function swBallDir(p, b) {
    const cp = Math.cos(b.aimPitch);
    return b.dir.set(Math.sin(b.aimYaw) * cp, Math.sin(b.aimPitch), Math.cos(b.aimYaw) * cp).normalize();
  }

  function swBallEnd(p, silent) {
    const b = p.sw && p.sw.ball;
    if (!b) { p.ballState = null; return; }
    b.scene.remove(b.mesh, b.arrow);
    b.mesh.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    b.arrow.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    if (p.rig?.root) p.rig.root.visible = true;
    p.sw.ball = null; p.ballState = null;
    if (!silent) p.vel.set(0, 0, 0);
  }

  function swBallBlocked(x, y, z) {
    const gx = Math.round(x), gz = Math.round(z);
    return isSolidAt(gx, Math.round(y + 0.1), gz) || isSolidAt(gx, Math.round(y + 0.95), gz);
  }

  function swBallPulse(p, b, ratio, dt) {
    const cfg = b.cfg, au = cfg.audio || {}, vi = cfg.vibration || {};
    const levels = Math.max(2, cfg.levels | 0 || 8);
    const lvl = Math.min(levels - 1, Math.floor(ratio * levels));
    const t = lvl / (levels - 1);
    const fMin = Number(au.freqMin) || 220, fMax = Number(au.freqMax) || 1320;
    const freq = fMin * Math.pow(fMax / fMin, t);
    const pHz = (Number(au.pulseMinHz) || 3) + ((Number(au.pulseMaxHz) || 14) - (Number(au.pulseMinHz) || 3)) * t;
    b.pulseT -= dt;
    if (b.pulseT <= 0) {
      b.pulseT = 1 / pHz;
      window.SoundEngine?.playTone?.({ freq, duration: Math.min(0.09, 0.7 / pHz), type: au.wave || 'square', gain: Number(au.gain) || 0.07 });
    }
    const vHz = (Number(vi.minHz) || 3) + ((Number(vi.maxHz) || 14) - (Number(vi.minHz) || 3)) * t;
    b.vibT -= dt;
    if (b.vibT <= 0) {
      b.vibT = 1 / vHz;
      const str = (Number(vi.minStrength) || 0.25) + ((Number(vi.maxStrength) || 1) - (Number(vi.minStrength) || 0.25)) * t;
      const ms = Math.max(20, Math.min(90, 450 / vHz));
      const hasPad = !!swPad(p);
      if (hasPad) triggerJoypadRumble(p.id, str, ms);
      else if (p.id === 0 && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { /* ignore */ } }
    }
    return lvl;
  }

  function swBallUpdate(p, dt, pad) {
    const b = p.sw.ball;
    const cfg = b.cfg;
    const held = swFireHeld(p, pad);
    if (swCircleHeld(p, pad)) { swBallEnd(p, false); swToast(p, 'Ball mode cancelled'); p.hangCooldown = 0.2; return; }
    const r = Number(cfg.radius) || 0.55;
    if (b.phase === 'aim') {
      const maxP = Number(cfg.maxCharge) || 100;
      if (held) {
        b.power = Math.min(maxP, b.power + (Number(cfg.chargeRate) || 50) * dt);
        swBallPulse(p, b, b.power / maxP, dt);
      } else if (b.prevHeld) {
        // released
        if (b.power >= (Number(cfg.minCharge) || 5)) {
          const ratio = b.power / maxP;
          b.remaining = (Number(cfg.minDistance) || 2) + ((Number(cfg.maxDistance) || 24) - (Number(cfg.minDistance) || 2)) * ratio;
          swBallDir(p, b);
          b.phase = 'travel';
          window.SoundEngine?.playTone?.({ freq: 180, endFreq: 520, duration: 0.25, type: 'sawtooth', gain: 0.09 });
          triggerJoypadRumble(p.id, 0.8, 160);
        } else {
          b.power = 0; b.pulseT = 0; b.vibT = 0;
        }
      } else {
        b.power = 0;
      }
      b.prevHeld = held;
      swBallDir(p, b);
      p.yaw = b.aimYaw;
      const ratio = b.power / (Number(cfg.maxCharge) || 100);
      b.arrow.position.set(p.pos.x, p.pos.y + r, p.pos.z);
      b.arrow.lookAt(b.arrow.position.clone().add(b.dir));
      b.shaft.scale.y = 0.6 + ratio * 2.4; b.shaft.position.z = b.shaft.scale.y / 2 + 0.3;
      b.head.position.z = b.shaft.scale.y + 0.4;
    } else if (b.phase === 'travel') {
      b.arrow.visible = false;
      const speed = Number(cfg.speed) || 22;
      let step = Math.min(b.remaining, speed * dt);
      const sub = Math.max(1, Math.ceil(step / 0.25));
      let stopped = false;
      for (let i = 0; i < sub && !stopped; i++) {
        const s = step / sub;
        const nx = p.pos.x + b.dir.x * s, nz = p.pos.z + b.dir.z * s;
        let ny = p.pos.y + b.dir.y * s;
        if (Math.abs(b.dir.y) < 0.15) {   // rolling: follow the floor
          const cell = Math.round(ny - 1);
          if (!isSolidAt(Math.round(nx), cell, Math.round(nz))) ny -= Math.min(0.3, s + 0.05);
          else if (ny < cell + 1) ny = cell + 1;
        }
        if (swBallBlocked(nx, ny, nz)) { stopped = true; break; }
        p.pos.set(nx, ny, nz);
        b.remaining -= s;
        for (const o of players) {
          if (!o || o === p || b.hit.has(o.id) || !(o.hp > 0)) continue;
          if (Math.hypot(o.pos.x - nx, o.pos.y + 0.6 - (ny + r), o.pos.z - nz) < 1.05) {
            b.hit.add(o.id);
            damagePlayer(o, Number(b.wd.damage) || 18, new THREE.Vector3(b.dir.x, 0, b.dir.z).normalize(), Number(b.wd.knockback) || 10, 'Ball', p.id);
          }
        }
      }
      if (b.remaining <= 0.01) stopped = true;
      b.mesh.rotation.x += dt * speed / r * 0.8;
      if (stopped) {
        window.SoundEngine?.playVehicleImpact?.(0.5, 0.08);
        const dir = b.dir.clone();
        swBallEnd(p, true);
        p.vel.set(dir.x * 5, Math.max(0, dir.y) * 5, dir.z * 5);
        p.grounded = false; p.keepMomentum = true; p.peakAirY = p.pos.y;
        return;
      }
    }
    b.mesh.position.set(p.pos.x, p.pos.y + r, p.pos.z);
  }

  // ================================================================ GRAPPLE GUN
  function swGrappleTarget(p, maxDist) {
    // the hook lands exactly where the cursor is (the point on the tile surface), not on the tile's centre
    const sel = getSelectedTileBlock(p, maxDist + 2);
    if (sel && getBlock(sel.x, sel.y, sel.z)) {
      const pt = window.InputEngine?.getAimedPointForPlayer?.(p.id);
      if (pt && Math.abs(pt.x - sel.x) <= 0.6 && Math.abs(pt.y - sel.y) <= 0.6 && Math.abs(pt.z - sel.z) <= 0.6) return Object.assign({}, sel, { point: pt });
      return sel;
    }
    const eye = swEyePos(p);
    const dir = swLookDir(p);
    if (state.cameraMode !== 'fps') dir.y = 0.35, dir.normalize();   // 3rd person: reach up and forward
    for (let d = 0.3; d <= maxDist; d += 0.25) {
      const q = eye.clone().addScaledVector(dir, d);
      const gx = Math.round(q.x), gy = Math.round(q.y), gz = Math.round(q.z);
      if (isSolidAt(gx, gy, gz)) {
        // refine: walk back to the surface along the ray
        let lo = Math.max(0, d - 0.25), hi = d;
        for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2, m = eye.clone().addScaledVector(dir, mid); if (isSolidAt(Math.round(m.x), Math.round(m.y), Math.round(m.z))) hi = mid; else lo = mid; }
        const pt = eye.clone().addScaledVector(dir, hi);
        return { x: gx, y: gy, z: gz, point: { x: pt.x, y: pt.y, z: pt.z } };
      }
    }
    return null;
  }

  function swGrapplePress(p, wd) {
    const s = swOf(p);
    if (s.grapple) return;
    const cfg = wd.grapple || {};
    const maxD = Number(cfg.maxDistance) || 18;
    const t = swGrappleTarget(p, maxD);
    if (!t) { swToast(p, 'Grapple: no tile in reach'); return; }
    const anchor = t.point ? new THREE.Vector3(t.point.x, t.point.y, t.point.z) : new THREE.Vector3(t.x, t.y, t.z);
    const eye = swEyePos(p);
    const dist = eye.distanceTo(anchor);
    if (dist > maxD) { swToast(p, `Grapple: too far (max ${maxD})`); return; }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([eye, anchor]), new THREE.LineBasicMaterial({ color: 0xfbbf24 }));
    line.frustumCulled = false;
    let hook;
    if (Array.isArray(wd.hookPrims) && wd.hookPrims.length && window.CharRig?.buildPrimsGroup) hook = CharRig.buildPrimsGroup(wd.hookPrims, {});   // +Z of the model faces the player
    else hook = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 6), new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
    hook.position.copy(anchor);
    scene.add(line, hook);
    s.grapple = { blk: { x: t.x, y: t.y, z: t.z }, anchor, key: `${t.x},${t.y},${t.z}`, len: dist, cfg, wd, line, hook, t: 0, reeling: false, scene };
    p.grappleState = s.grapple;
    window.SoundEngine?.playWeaponSound?.(wd.sound) || window.SoundEngine?.playUseWeapon?.();
    swToast(p, 'Hooked! Hold Fire to reel in • Jump or Circle to let go');
  }

  function swGrappleDetach(p, silent) {
    const g = p.sw && p.sw.grapple;
    if (!g) { p.grappleState = null; return; }
    g.scene.remove(g.line, g.hook);
    g.line.geometry.dispose(); g.line.material.dispose(); g.hook.traverse(o => { if (o.isMesh) { if (!(o.geometry && o.geometry.userData && o.geometry.userData.shared)) o.geometry && o.geometry.dispose(); o.material && o.material.dispose && o.material.dispose(); } });
    p.sw.grapple = null; p.grappleState = null;
    if (!silent) { p.hangCooldown = 0.25; }
  }

  function swGrappleUpdate(p, dt, pad) {
    const g = p.sw.grapple;
    g.t += dt;
    if (!getBlock(g.blk.x, g.blk.y, g.blk.z) || swCircleHeld(p, pad)) {
      const wasReel = g.reeling;
      const dir = g.anchor.clone().sub(swEyePos(p)).normalize();
      swGrappleDetach(p, false);
      if (wasReel) { p.vel.set(dir.x * 4, dir.y * 4, dir.z * 4); p.keepMomentum = true; p.grounded = false; }
      return;
    }
    g.reeling = g.t > 0.2 && swFireHeld(p, pad);
    const eye = swEyePos(p);
    const dist = eye.distanceTo(g.anchor);
    if (!g.reeling) {
      // rope as a length limit: only pulls back when you are further away than the rope allows
      if (dist > g.len + 0.05) {
        const n = eye.clone().sub(g.anchor).divideScalar(dist);
        const target = g.anchor.clone().addScaledVector(n, g.len);
        const dx = target.x - eye.x, dy = target.y - eye.y, dz = target.z - eye.z;
        if (canPlayerOccupyHorizontal(p.pos.x + dx, p.pos.y, p.pos.z + dz, false)) { p.pos.x += dx; p.pos.z += dz; }
        if (!isSolidAt(Math.round(p.pos.x), Math.round(p.pos.y + dy + 1.4), Math.round(p.pos.z)) && !(dy < 0 && isSolidAt(Math.round(p.pos.x), Math.round(p.pos.y + dy - 0.5), Math.round(p.pos.z)))) p.pos.y += dy;
        const vn = p.vel.x * n.x + p.vel.y * n.y + p.vel.z * n.z;
        if (vn > 0) { p.vel.x -= n.x * vn; p.vel.y -= n.y * vn; p.vel.z -= n.z * vn; }
      }
    }
    // rope visual
    const pos = g.line.geometry.attributes.position;
    pos.setXYZ(0, p.pos.x, p.pos.y + 1.0, p.pos.z);
    pos.setXYZ(1, g.anchor.x, g.anchor.y, g.anchor.z);
    pos.needsUpdate = true;
    g.hook.lookAt(p.pos.x, p.pos.y + 1, p.pos.z);
  }

  // movement while being reeled in (called from the physics hook; returns true to skip normal physics)
  function swGrappleReelMove(p, dt, jumpJustPressed) {
    const g = p.sw && p.sw.grapple;
    if (!g) return false;
    if (jumpJustPressed) {
      const dir = g.anchor.clone().sub(swEyePos(p)).normalize();
      const reeling = g.reeling;
      swGrappleDetach(p, false);
      if (reeling) { p.vel.set(dir.x * 6, 8.4, dir.z * 6); p.keepMomentum = true; p.grounded = false; p.peakAirY = p.pos.y; window.SoundEngine?.playJump?.(false); return true; }
      return false;
    }
    if (!g.reeling) return false;
    const cfg = g.cfg;
    const eye = swEyePos(p);
    const to = g.anchor.clone().sub(eye);
    const d = to.length();
    if (d <= (Number(cfg.stopDistance) || 1.6)) { p.vel.set(0, 0, 0); p.grounded = false; g.len = Math.min(g.len, d); return true; }
    to.divideScalar(d);
    const sp = Math.min(d - 0.2, (Number(cfg.reelSpeed) || 11) * dt);
    const dx = to.x * sp, dy = to.y * sp, dz = to.z * sp;
    if (canPlayerOccupyHorizontal(p.pos.x + dx, p.pos.y, p.pos.z, false)) p.pos.x += dx;
    if (canPlayerOccupyHorizontal(p.pos.x, p.pos.y, p.pos.z + dz, false)) p.pos.z += dz;
    const ny = p.pos.y + dy;
    const gx = Math.round(p.pos.x), gz = Math.round(p.pos.z);
    if (dy > 0 ? !isSolidAt(gx, Math.round(ny + 1.4), gz) : !isSolidAt(gx, Math.round(ny - 0.5), gz)) p.pos.y = ny;
    p.vel.set(0, 0, 0);
    p.grounded = false;
    p.peakAirY = p.pos.y;
    g.len = Math.min(g.len, eye.distanceTo(g.anchor));
    if (Math.abs(to.x) + Math.abs(to.z) > 0.05) p.yaw = Math.atan2(to.x, to.z);
    return true;
  }

  // ================================================================ CONTROL ROCKET
  function swRocketFire(p, wd) {
    if (p.ctlRocket || swRockets.some(r => r.ownerId === p.id && !r.dead)) { swToast(p, 'Control Rocket: one at a time'); return; }
    const cfg = wd.controlRocket || {};
    const vm = window.ViewModes?.active?.();
    let dir = computeProjectileAimDirection(p, false).clone();
    if (vm === 'side') { dir.z = 0; if (dir.lengthSq() < 0.01) dir.set(Math.sin(p.yaw) >= 0 ? 1 : -1, 0, 0); }
    else if (vm === 'shooter' || state.cameraMode === 'overhead') dir.y = 0;
    dir.normalize();
    const yaw = Math.atan2(dir.x, dir.z), pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    let mesh = window.WeaponEngine?.buildBullet?.(wd, p) || null;
    if (!mesh) {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.54, 10), new THREE.MeshLambertMaterial({ color: 0x475569 }));
      body.rotation.x = Math.PI / 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 10), new THREE.MeshBasicMaterial({ color: 0xa855f7 }));
      tip.rotation.x = Math.PI / 2; tip.position.z = 0.36;
      mesh.add(body, tip);
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.4, 8), new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.85 }));
    flame.rotation.x = -Math.PI / 2; flame.position.z = -0.42;
    mesh.add(flame);
    const eyeH = p.crouching ? 0.48 : 1.15;
    const pos = new THREE.Vector3(p.pos.x + dir.x * 0.95, p.pos.y + eyeH + dir.y * 0.5, p.pos.z + dir.z * 0.95);
    mesh.position.copy(pos);
    scene.add(mesh);
    const rk = { ownerId: p.id, owner: p, wd, cfg, pos, yaw, pitch, speed: Number(cfg.speed) || 13, fuel: Number(cfg.fuel) || 6, controlT: 0, dist: 0, controlling: true, age: 0, afterT: 0,
      vy: 0, mesh, flame, scene, dead: false, vm, lockZ: pos.z, input: { f: 0, r: 0 } };
    swRockets.push(rk);
    p.ctlRocket = rk;
    p.camFocus = rk.pos;
    p.camFocusDir = new THREE.Vector3(dir.x, dir.y, dir.z);
    window.SoundEngine?.playShoot?.('bazooka');
    triggerWeaponAnimation(p, 'shoot', 0.28);
    swToast(p, 'Steering rocket — you cannot move until it lands');
  }

  function swRocketKill(rk, explode) {
    if (!rk || rk.dead) return;
    rk.dead = true;
    if (explode) {
      const w = rk.wd;
      detonateAt(rk.pos.clone(), Number(w.radius) || 3.6, Number(w.damage) || 50, rk.ownerId, Number(w.knockback) || 14, 'Control Rocket');
    } else {
      spawnExplosionEffect(rk.pos.clone(), 0.8);
    }
    rk.scene.remove(rk.mesh);
    rk.mesh.traverse(o => { o.geometry?.dispose?.(); const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach(x => x.dispose?.()); });
    const p = rk.owner;
    if (p && p.ctlRocket === rk) { p.ctlRocket = null; p.camFocus = null; p.camFocusDir = null; }
  }

  function swRocketUpdate(rk, dt) {
    if (rk.dead) return;
    const p = rk.owner;
    rk.age += dt;
    if (rk.controlling && (!p || !(p.hp > 0) || p.ctlRocket !== rk || isInActiveEditMode())) { swRocketKill(rk, false); return; }
    const turn = Number(rk.cfg.turnRate) || 2.2;
    if (rk.controlling) {
      const f = rk.input.f, r = rk.input.r;
      const vm = rk.vm;
      if (vm === 'side') {
        rk.pitch = Math.max(-1.45, Math.min(1.45, rk.pitch + f * turn * dt));
      } else if (vm === 'shooter' || state.cameraMode === 'overhead') {
        rk.yaw -= r * turn * dt;
      } else {
        rk.yaw -= r * turn * dt;
        rk.pitch = Math.max(-1.45, Math.min(1.45, rk.pitch + f * turn * dt));
      }
      rk.controlT += dt;
      if (rk.controlT >= (Number(rk.cfg.controlTime) || 8) || rk.dist >= (Number(rk.cfg.controlDistance) || 45)) {
        rk.controlling = false;
        p.ctlRocket = null; p.camFocus = null; p.camFocusDir = null;
        swToast(p, 'Rocket out of control range');
      }
    }
    if (rk.fuel > 0) rk.fuel -= dt;
    const thrust = rk.fuel > 0;
    if (!thrust && rk.controlling) {
      rk.controlling = false;
      p.ctlRocket = null; p.camFocus = null; p.camFocusDir = null;
      swToast(p, 'Rocket out of fuel');
    }
    rk.flame.visible = thrust;
    const cp = Math.cos(rk.pitch);
    const dir = new THREE.Vector3(Math.sin(rk.yaw) * cp, Math.sin(rk.pitch), Math.cos(rk.yaw) * cp);
    if (rk.vm === 'side') dir.z = 0;
    if (!thrust) { rk.vy -= 18 * dt; }
    if (!rk.controlling) rk.afterT += dt;
    const vel = new THREE.Vector3(dir.x * rk.speed, dir.y * rk.speed + rk.vy, dir.z * rk.speed);
    if (!thrust) vel.multiplyScalar(0.9);
    const step = vel.length() * dt;
    const sub = Math.max(1, Math.ceil(step / 0.3));
    for (let i = 0; i < sub; i++) {
      rk.pos.addScaledVector(vel, dt / sub);
      if (rk.vm === 'side') rk.pos.z = rk.lockZ;
      rk.dist += (vel.length() * dt) / sub;
      const gx = Math.round(rk.pos.x), gy = Math.round(rk.pos.y), gz = Math.round(rk.pos.z);
      let hit = isSolidAt(gx, gy, gz) || rk.pos.y < -4 || Math.abs(rk.pos.x) > 60 || Math.abs(rk.pos.z) > 60;
      if (!hit) {
        for (const o of players) {
          if (!o || !o.pos || !(o.hp > 0)) continue;
          if (o.id === rk.ownerId && rk.age < 0.7) continue;
          if (Math.hypot(o.pos.x - rk.pos.x, o.pos.y + 0.8 - rk.pos.y, o.pos.z - rk.pos.z) < 0.95) { hit = true; break; }
        }
      }
      if (!hit) for (const a of animals) { if (a && a.pos && a.pos.distanceTo(rk.pos) < 1.0) { hit = true; break; } }
      if (hit) { swRocketKill(rk, true); return; }
    }
    if (rk.afterT > (Number(rk.cfg.lifeAfterControl) || 4)) { swRocketKill(rk, true); return; }
    rk.mesh.position.copy(rk.pos);
    rk.mesh.lookAt(rk.pos.clone().add(vel.lengthSq() > 1e-6 ? vel : dir));
    if (p && p.camFocusDir) p.camFocusDir.copy(dir);
    if (rk.flame.visible) rk.flame.scale.setScalar(0.8 + Math.random() * 0.5);
  }

  // ================================================================ WAND / FLUTE
  function swCastBegin(p, wd) {
    const s = swOf(p);
    if (s.cast) return;
    const caster = wd.caster || {};
    s.cast = { wd, tokens: [], gl: { left: {}, right: {} }, prevHeld: true, time: 0, noteWeapon: wd.type, lock: { yaw: p.yaw, pitch: p.pitch, oy: p.orbitYaw, op: p.orbitPitch }, caster };
    p.castInputActive = true;
    p.vel.x = 0; p.vel.z = 0;
    if (p.mp === undefined) p.mp = SpellEngine.cfg().mp.max;
  }

  function swCastCancel(p) {
    if (p.sw) p.sw.cast = null;
    p.castInputActive = false;
    swHudHide(p);
    swMarkerHide();
  }

  function swPlayNote(wd, note) {
    const c = wd.caster || {};
    const f = c.noteFreq && c.noteFreq[note];
    if (f) window.SoundEngine?.playTone?.({ freq: f, duration: Number(c.noteLen) || 0.35, type: c.wave || 'triangle', gain: Number(c.gain) || 0.14 });
  }

  function swCastUpdate(p, dt, pad) {
    const c = p.sw.cast, wd = c.wd;
    const isFlute = wd.type === 'flute';
    const held = isFlute ? swFluteHeld(p, pad) : swFireHeld(p, pad);
    c.time += dt;
    // keep the view and the aim where they were: the sticks are busy writing the pattern
    if (typeof c.lock.yaw === 'number') p.yaw = c.lock.yaw;
    if (typeof c.lock.pitch === 'number') p.pitch = c.lock.pitch;
    if (typeof c.lock.oy === 'number') p.orbitYaw = c.lock.oy;
    if (typeof c.lock.op === 'number') p.orbitPitch = c.lock.op;
    if (swCircleHeld(p, pad)) { swCastCancel(p); swToast(p, 'Cast cancelled'); return; }
    const maxRange = Number(wd.caster?.maxRange) || Number(wd.range) || 20;
    const aim = swAimPoint(p, maxRange);
    swMarkerShow(p, aim, isFlute ? '#22d3ee' : '#c084fc');
    if (held) {
      const sticks = swReadSticks(p, pad);
      const icfg = SpellEngine.cfg().input;
      const emit = (tok, prov) => {
        if (isFlute) {
          const names = { '1': 'leftUp', '2': 'leftRight', '3': 'leftDown', '4': 'leftLeft', '7': 'rightUp', '8': 'rightRight', '9': 'rightDown', 'A': 'rightLeft' };
          const note = wd.caster?.notes?.[names[tok]];
          if (!note) return;
          c.tokens.push(note);
          swPlayNote(wd, note);
        } else {
          c.tokens.push(tok);
          const base = { '1': 523, '2': 587, '3': 392, '4': 440, '5': 659, '6': 330, '7': 698, '8': 784, '9': 349, 'A': 494, 'B': 880, 'C': 294 }[tok] || 440;
          window.SoundEngine?.playTone?.({ freq: base, duration: 0.09, type: 'sine', gain: 0.08 });
        }
        c.provisional = prov;
        if (c.tokens.length > 12) c.tokens.shift();
      };
      const retract = () => { if (c.tokens.length) c.tokens.pop(); };
      swStickGesture(c.gl.left, 'left', sticks.left.x, sticks.left.y, icfg, !isFlute, emit, retract);
      swStickGesture(c.gl.right, 'right', sticks.right.x, sticks.right.y, icfg, !isFlute, emit, retract);
      swUpdateHud(p, c, wd);
    } else if (c.prevHeld) {
      swCastFinish(p, c, wd, aim, maxRange);
      return;
    }
    c.prevHeld = held;
    if (!held) swUpdateHud(p, c, wd);
  }

  function swCastFinish(p, c, wd, aim, maxRange) {
    const pattern = c.tokens.join('');
    swCastCancel(p);
    if (!pattern) return;
    const spell = SpellEngine.match(wd.caster?.weapon || wd.type, pattern);
    if (!spell) {
      window.SoundEngine?.playTone?.({ freq: 160, endFreq: 90, duration: 0.25, type: 'sawtooth', gain: 0.09 });
      swToast(p, 'The magic fizzles…');
      return;
    }
    const mpCfg = SpellEngine.cfg().mp;
    if (p.mp === undefined) p.mp = mpCfg.max;
    if (p.mp < spell.mp) { swToast(p, `Not enough MP for ${spell.name} (${Math.floor(p.mp)}/${spell.mp})`); window.SoundEngine?.playTone?.({ freq: 200, duration: 0.15, type: 'square', gain: 0.07 }); return; }
    p.mp -= spell.mp;
    p.mpIdle = 0;
    // keep the target within the spell's range
    const range = Math.min(Number(spell.range) || maxRange, maxRange);
    const centre = aim.clone();
    const dv = new THREE.Vector3(centre.x - p.pos.x, 0, centre.z - p.pos.z);
    if (dv.length() > range) { dv.setLength(range); centre.x = Math.round(p.pos.x + dv.x); centre.z = Math.round(p.pos.z + dv.z); centre.y = swFloorY(centre.x, centre.z, Math.round(p.pos.y + 2)); }
    const rating = swSpellRating(spell, c.time || 0);
    swCastSpell(p, spell, centre, true, rating);
  }

  // how quickly the pattern was finished compared with the spell's maxTime -> { name, mult }
  function swSpellRating(spell, elapsed) {
    const r = SpellEngine.cfg().difficulty.ratings;
    const maxT = Number(spell.maxTime) || 0;
    if (!(maxT > 0)) return { name: '', mult: 1 };
    const ratio = elapsed / maxT;
    if (ratio <= r.perfect) return { name: 'PERFECT', mult: r.perfectDamage };
    if (ratio <= r.good) return { name: 'GOOD', mult: r.goodDamage };
    return { name: 'POOR', mult: r.poorDamage };
  }

  function swHurtAnimal(a, dmg, owner, dir, kb) {
    a.hp = (a.hp || 30) - dmg;
    a.hitFlash = 0.25;
    if (a.hp > 0) return;
    const i = animals.indexOf(a);
    if (owner) awardPlayerPoints(owner.id, 25, a.kind);
    dropAnimalLoot(a);
    if (a.mesh) scene.remove(a.mesh);
    if (a.group) scene.remove(a.group);
    if (i >= 0) animals.splice(i, 1);
  }

  // tiles in the spell's area: breakable ones break, burnable ones burn (fire spells), switches flip
  function swSpellTiles(p, spell, centre, base) {
    const elem = String(spell.element || '');
    const doors = [];
    let changed = false;
    for (const t of SpellEngine.areaTiles(spell, centre)) {
      const b = getBlock(t.x, t.y, t.z);
      if (!b || !b.type || ['spawn', 'water'].includes(b.type) || t.y <= 0) continue;
      const md = window.TilesetEngine?.lookup?.(b.type)?.data?.metadata || {};
      if (md.switch) { swFlipSwitch(p, b); continue; }
      const burns = md.burnable && elem === 'fire';
      if ((md.breakable && base > 0) || burns) {
        if (!spendBreakPoint(p, true)) continue;
        const def = GameConfig.BLOCK_DEFS[b.type];
        if (def?.drop) spawnDroppedMaterial(def.drop, t.x, t.y, t.z);
        removeBlock(t.x, t.y, t.z, true);
        if (burns) spawnExplosionEffect(new THREE.Vector3(t.x, t.y, t.z), 0.9);
        changed = true;
      }
    }
    if (changed) window.SoundEngine?.playCollectMaterial?.();
  }

  // a switch toggles on / off and opens or closes doors / gates with the same channel (or all within 8 tiles when it has none)
  function swFlipSwitch(p, sw) {
    sw.meta = sw.meta || {};
    sw.meta.on = !sw.meta.on;
    const ch = sw.meta.channel || '';
    window.SoundEngine?.playTone?.({ freq: sw.meta.on ? 780 : 420, duration: 0.12, type: 'square', gain: 0.08 });
    if (sw.mesh) sw.mesh.traverse(o => { if (o.isMesh && o.material && o.material.emissive) { o.material.emissive.setHex(sw.meta.on ? 0x22c55e : 0x000000); } });
    for (const d of blocksMap.values()) {
      if (!d || !(d.type === 'door' || d.type === 'simple_door' || d.type === 'gate')) continue;
      const same = ch ? (d.meta && d.meta.channel === ch) : (Math.hypot(d.x - sw.x, d.y - sw.y, d.z - sw.z) <= 8);
      if (!same) continue;
      d.meta = Object.assign({ isOpen: false }, d.meta || {});
      d.meta.isOpen = !!sw.meta.on;
      WorldEngine.setDoorOpenVisual?.(d, d.meta.isOpen);
    }
    swToast(p, sw.meta.on ? 'Switch ON' : 'Switch OFF');
  }

  function swCastSpell(p, spell, centre, countHelp, rating) {
    const dmgCfg = SpellEngine.cfg().difficulty;
    const scale = (countHelp ? (swSpellHelpOn() ? dmgCfg.helpDamageScale : dmgCfg.noHelpDamageScale) : 1) * (rating ? rating.mult : 1);
    const targets = [];
    for (const o of players) {
      if (!o || !o.pos || !(o.hp > 0)) continue;
      if (o === p && !spell.hitsCaster) continue;
      if (SpellEngine.inArea(spell, centre, o.pos)) targets.push({ pos: o.pos.clone(), ref: o, kind: 'player' });
    }
    for (const a of animals) { if (a && a.pos && SpellEngine.inArea(spell, centre, a.pos)) targets.push({ pos: a.pos.clone(), ref: a, kind: 'animal' }); }
    for (const car of driveableCars) { if (car && car.pos && !(car.dead) && SpellEngine.inArea(spell, centre, car.pos)) targets.push({ pos: car.pos.clone(), ref: car, kind: 'car' }); }
    const snd = spell.sound || {};
    if (snd.tone) window.SoundEngine?.playTone?.({ freq: snd.tone[0], endFreq: snd.tone[1], duration: 0.5, type: 'triangle', gain: 0.12 });
    if (snd.noise) window.SoundEngine?.playNoise?.({ duration: 0.5, filterFreq: 900, gain: 0.1 * snd.noise });
    triggerWeaponAnimation(p, 'swing', 0.3);
    swToast(p, `${rating && rating.name ? rating.name + '! ' : ''}${spell.name}${swSpellHelpOn() ? '' : ' (from memory!)'}`);
    const base = ((Number(spell.damage) || 0) + (Number(spell.elementalDamage) || 0)) * (Number(spell.damage) < 0 ? 1 : scale);
    SpellEngine.schedule(Number(spell.cast && spell.cast.hitDelay) || 0.3, () => swSpellTiles(p, spell, centre, base));
    SpellEngine.cast(spell, {
      scene, centre, targets,
      onHit: (t) => {
        const o = t.ref;
        if (!o) return;
        if (t.kind === 'animal') { if (base > 0) swHurtAnimal(o, Math.round(base), p); return; }
        if (t.kind === 'car') { if (base > 0) damageCar(o, Math.round(base), p.id, spell.name); return; }
        if (!(o.hp > 0)) return;
        if (base < 0) {
          o.hp = Math.min(100, o.hp - base);
          window.UIEngine?.updateHudStats?.();
        } else if (base > 0) {
          const dir = new THREE.Vector3(o.pos.x - centre.x, 0, o.pos.z - centre.z);
          if (dir.lengthSq() < 0.01) dir.set(Math.sin(o.yaw || 0), 0, Math.cos(o.yaw || 0)); else dir.normalize();
          damagePlayer(o, Math.round(base), dir, Number(spell.knockback) || 0, spell.name, p.id);
        }
      },
    });
  }

  // ================================================================ per frame
  function swPress(p, wd) {
    switch (wd.type) {
      case 'ball': swBallBegin(p, wd); break;
      case 'grapple': swGrapplePress(p, wd); break;
      case 'controlrocket': swRocketFire(p, wd); break;
      case 'wand':
        if (!p.sw || !p.sw.cast) swCastBegin(p, wd);
        break;
      case 'flute':   // started by holding R2 (see updateSpecialWeaponsSystem); the Fire key only when there is no pad
        if (!swPad(p) && (!p.sw || !p.sw.cast)) swCastBegin(p, wd);
        break;
      default: break;
    }
  }

  function updateSpecialWeaponsSystem(dt, playersList) {
    SpellEngine?.update?.(dt);
    const editing = isInActiveEditMode();
    for (const p of playersList) {
      if (!p || !p.pos) continue;
      // MP regeneration
      const mpc = SpellEngine.cfg().mp;
      if (p.mp === undefined) p.mp = mpc.max;
      p.mpIdle = (p.mpIdle || 0) + dt;
      if (p.mp < mpc.max && p.mpIdle > mpc.regenDelay) p.mp = Math.min(mpc.max, p.mp + mpc.regen * dt);
      {   // flute: hold R2 to play, release to cast
        const pd0 = swPad(p), r2 = !!(pd0 && swR2Held(p, pd0));
        if (r2 && !p.fluteR2Prev && !editing && p.hp > 0 && !p.drivingCarId && !p.uiOpen && !(p.sw && p.sw.cast)) {
          const eq0 = getEquippedItemForPlayer(p), wd0 = eq0 && window.WeaponEngine && WeaponEngine.get(eq0.id);
          if (wd0 && wd0.type === 'flute') swCastBegin(p, wd0);
        }
        p.fluteR2Prev = r2;
      }
      const s = p.sw;
      if (!s) continue;
      if (editing || !(p.hp > 0) || p.drivingCarId || p.uiOpen) { swReset(p); continue; }
      const eq = getEquippedItemForPlayer(p);
      const pad = swPad(p);
      if (s.ball && eq?.id !== s.ball.wd.id) swBallEnd(p, false);
      if (s.grapple && eq?.id !== s.grapple.wd.id) swGrappleDetach(p, false);
      if (s.cast && eq?.id !== s.cast.wd.id) swCastCancel(p);
      if (s.ball) swBallUpdate(p, dt, pad);
      if (s.grapple) swGrappleUpdate(p, dt, pad);
      if (s.cast) swCastUpdate(p, dt, pad);
    }
    for (let i = swRockets.length - 1; i >= 0; i--) {
      const rk = swRockets[i];
      swRocketUpdate(rk, dt);
      if (rk.dead) swRockets.splice(i, 1);
    }
    if (!playersList.some(q => q && q.sw && q.sw.cast)) swMarkerHide();
  }

  // called from updatePlayerPhysics. returns 'skip' (do not run physics), 'freeze' (run physics without input) or null
  function swPhysicsHook(p, dt, nf, nr, jumpJustPressed) {
    if (p.ctlRocket) {
      p.ctlRocket.input.f = nf; p.ctlRocket.input.r = nr;
      return 'freeze';
    }
    if (p.sw) {
      if (p.sw.cast) return 'freeze';
      const b = p.sw.ball;
      if (b) {
        if (b.phase === 'aim') {
          // aiming / charging: the LEFT stick (WASD) turns the view and tilts the aim; the right stick is ignored (see input.js)
          const turn = 2.6;
          b.aimYaw -= nr * turn * dt;
          const k = swKeys();
          let up = nf;
          if (p.id === 0) up += (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
          b.aimPitch = Math.max(-0.9, Math.min(0.9, b.aimPitch + up * 1.5 * dt));
          if (state.cameraMode === 'fps') { p.yaw = b.aimYaw; p.pitch = b.aimPitch; }
          else { p.orbitYaw -= nr * turn * dt; }
        }
        return 'skip';
      }
      if (p.sw.grapple) {
        if (swGrappleReelMove(p, dt, jumpJustPressed)) return 'skip';
      }
    }
    return null;
  }

  (function swWire() {
    window.addEventListener('mousedown', (e) => { if (e.button === 0 && players[0] && state.cameraMode === 'fps' && e.target && e.target.tagName === 'CANVAS') players[0].mouseFireHeld = true; });
    window.addEventListener('mouseup', (e) => { if (e.button === 0 && players[0]) players[0].mouseFireHeld = false; });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyH' && state.screen !== 'menu' && !e.repeat && !/INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '')) {
        const eq = players[0] ? getEquippedItemForPlayer(players[0]) : null;
        if (eq && (eq.weaponType === 'wand' || eq.weaponType === 'flute')) {
          swSetSpellHelp(!swSpellHelpOn());
          window.UIEngine?.showPlayerToast?.(0, swSpellHelpOn() ? 'Spell help ON (weaker spells)' : 'Spell help OFF (stronger spells)');
        }
      }
    });
    document.querySelectorAll('.btn-toggle-spell-help').forEach(btn => btn.addEventListener('click', () => swSetSpellHelp(!swSpellHelpOn())));
    swSetSpellHelp(swSpellHelpOn());
  })();

  function updateBoomerangs(dt) {
    updateFartGasSystem(dt);
    updateTripWires(dt);
    updateZipWiresSystem(dt, players);
    updateMechanicsSystem(dt, players);
    updateSpecialWeaponsSystem(dt, players);
    window.InventoryEngine?.update?.(dt, players);
    updateDriveableCarsSystem(dt, players);
    updateSwingAndSlideSystem(dt, players);

    for (const p of players) {
      if (!p || !p.pos) continue;
      const eq = getEquippedItemForPlayer(p);
      const activeBm = activeBoomerangs.find(bm => bm.ownerId === p.id) || null;
      if (!activeBm) p.activeBoomerangId = null;

      if (p.boomerangFireHeld && p.boomerangCharging && !activeBm && eq && eq.id === 'boomerang') {
        p.boomerangCharge = Math.min(1, (p.boomerangCharge || 0) + dt * 1.15);
      } else {
        p.boomerangCharging = false;
        if (!p.boomerangFireHeld) p.boomerangCharge = 0;
      }

      if (p.boomerangFireHeld && activeBm) {
        if (activeBm.state === 'dropped') {
          activeBm.dropHoldSec = (activeBm.dropHoldSec || 0) + dt;
          activeBm.state = 'recalling';
        } else if (activeBm.state === 'recalling') {
          activeBm.dropHoldSec = (activeBm.dropHoldSec || 0) + dt;
        }
      } else if (activeBm && activeBm.state === 'dropped') {
        activeBm.dropHoldSec = 0;
      }
    }

    for (let i = activeBoomerangs.length - 1; i >= 0; i--) {
      const bm = activeBoomerangs[i];
      if (!bm || !bm.pos || !bm.mesh) {
        activeBoomerangs.splice(i, 1);
        continue;
      }
      const owner = getPlayerById(bm.ownerId);

      for (const k of Object.keys(bm.hitCooldowns)) {
        bm.hitCooldowns[k] = Math.max(0, bm.hitCooldowns[k] - dt);
        if (bm.hitCooldowns[k] <= 0) delete bm.hitCooldowns[k];
      }

      const beginAutoReturnToPlayer = () => {
        if (!owner || !owner.pos) {
          bm.state = 'dropped';
          return;
        }
        bm.state = 'returning_auto';
        bm.dropHoldSec = 0;
      };

      if (bm.state === 'flying') {
        const nx = bm.pos.x + bm.vel.x * dt;
        const ny = bm.pos.y + bm.vel.y * dt;
        const nz = bm.pos.z + bm.vel.z * dt;

        const hitLevelBlock = isSolidAt(Math.round(nx), Math.round(ny), Math.round(nz)) ||
                              isSolidAt(Math.round(nx), Math.round(ny - 0.15), Math.round(nz));

        if (hitLevelBlock) {
          bm.state = 'dropped';
          bm.dropHoldSec = 0;
          bm.vel.set(0, -5.0, 0);
        } else {
          bm.pos.set(nx, ny, nz);
          const traveled = Math.hypot(bm.pos.x - bm.startPos.x, bm.pos.y - bm.startPos.y, bm.pos.z - bm.startPos.z);
          if (traveled >= bm.maxDist || bm.pos.x < -31 || bm.pos.x > 31 || bm.pos.z < -31 || bm.pos.z > 31) {
            beginAutoReturnToPlayer();
          }
        }
        bm.spinAngle += dt * 18;
      } else if (bm.state === 'returning_auto') {
        if (!owner || !owner.pos) {
          bm.state = 'dropped';
        } else {
          const targetPos = new THREE.Vector3(
            owner.pos.x,
            owner.pos.y + (owner.crouching ? 0.65 : 1.15),
            owner.pos.z
          );
          const toOwner = targetPos.clone().sub(bm.pos);
          const dist = toOwner.length();
          if (dist <= 1.25) {
            collectBoomerangForPlayer(owner, bm);
            continue;
          }
          toOwner.normalize();
          const retSpeed = Math.max(bm.speed || 15, 16.0);
          const candPos = bm.pos.clone().addScaledVector(toOwner, Math.min(dist, retSpeed * dt));
          if (isSolidAt(Math.round(candPos.x), Math.round(candPos.y), Math.round(candPos.z))) {
            bm.state = 'dropped';
            bm.dropHoldSec = 0;
          } else {
            bm.pos.copy(candPos);
          }
          bm.spinAngle += dt * 18;
        }
      } else if (bm.state === 'dropped') {
        const floorY = findSurfaceY(bm.pos.x, bm.pos.z);
        const restY = floorY + 0.18;
        if (bm.pos.y > restY) {
          bm.pos.y = Math.max(restY, bm.pos.y - 14.0 * dt);
        } else {
          bm.pos.y = restY;
        }
        bm.spinAngle += dt * 1.2;
      } else if (bm.state === 'recalling') {
        if (!owner || !owner.pos) {
          bm.state = 'dropped';
        } else {
          const handTarget = new THREE.Vector3(
            owner.pos.x,
            owner.pos.y + (owner.crouching ? 0.65 : 1.15),
            owner.pos.z
          );
          const toHand = handTarget.clone().sub(bm.pos);
          const distToHand = toHand.length();
          const holdDuration = bm.dropHoldSec || 0;
          const recallSpeed = Math.min(24.0, 4.5 + holdDuration * 9.5);
          if (distToHand <= 1.2) {
            collectBoomerangForPlayer(owner, bm);
            continue;
          }
          const stepLen = Math.min(distToHand, recallSpeed * dt);
          toHand.normalize();
          const candPos = bm.pos.clone().addScaledVector(toHand, stepLen);
          if (isSolidAt(Math.round(candPos.x), Math.round(candPos.y), Math.round(candPos.z))) {
            candPos.y += 7.5 * dt;
          }
          bm.pos.copy(candPos);
          bm.spinAngle += dt * (14 + Math.min(18, holdDuration * 10));
        }
      }

      bm.mesh.position.copy(bm.pos);
      bm.mesh.rotation.set(0.45, bm.spinAngle, 0.25);
      const fpsScale = state.cameraMode === 'fps' ? 1.25 : 1.0;
      bm.mesh.scale.setScalar(fpsScale);

      let triggeredAutoReturn = false;

      if (bm.state === 'flying' || bm.state === 'returning_auto' || bm.state === 'recalling') {
        for (const otherP of players) {
          if (!otherP || !otherP.pos || otherP.id === bm.ownerId) continue;
          if ((otherP.hp || 0) <= 0) continue;
          if (bm.hitCooldowns[`p_${otherP.id}`]) continue;
          const pCenterY = otherP.pos.y + (otherP.crouching ? 0.55 : 1.0);
          const hDist = Math.hypot(otherP.pos.x - bm.pos.x, otherP.pos.z - bm.pos.z);
          const vDist = Math.abs(pCenterY - bm.pos.y);
          if (hDist <= 1.15 && vDist <= 1.35) {
            bm.hitCooldowns[`p_${otherP.id}`] = 0.45;
            const kbDir = new THREE.Vector3(otherP.pos.x - bm.pos.x, 0.15, otherP.pos.z - bm.pos.z);
            if (kbDir.lengthSq() < 0.0001) kbDir.set(0, 0.15, 1);
            kbDir.normalize();
            damagePlayer(
              otherP,
              bm.damage,
              kbDir,
              bm.knockback,
              owner ? `P${owner.id + 1}'s Boomerang` : 'Boomerang',
              bm.ownerId
            );
            triggeredAutoReturn = true;
          }
        }

        if (Array.isArray(animals)) {
          for (let aIdx = animals.length - 1; aIdx >= 0; aIdx--) {
            const a = animals[aIdx];
            if (!a || !a.pos) continue;
            const aKey = `a_${aIdx}`;
            if (bm.hitCooldowns[aKey]) continue;
            const aDist = Math.hypot(a.pos.x - bm.pos.x, a.pos.z - bm.pos.z);
            const aVDist = Math.abs((a.pos.y + 0.5) - bm.pos.y);
            if (aDist <= 1.15 && aVDist <= 1.35) {
              bm.hitCooldowns[aKey] = 0.45;
              a.hp = (a.hp || 30) - bm.damage;
              a.hitFlash = 0.25;
              if (a.hp <= 0) {
                if (a.mesh) scene.remove(a.mesh);
                animals.splice(aIdx, 1);
                if (owner) awardPlayerPoints(owner.id, 25);
              }
              triggeredAutoReturn = true;
            }
          }
        }
      }

      for (let cIdx = isInActiveEditMode() ? -1 : collectibles.length - 1; cIdx >= 0; cIdx--) {
        const c = collectibles[cIdx];
        if (!c || !c.pos || !c.mesh) continue;
        const cDist = Math.hypot(c.pos.x - bm.pos.x, c.pos.z - bm.pos.z);
        const cVDist = Math.abs(c.pos.y - bm.pos.y);
        if (cDist <= 1.35 && cVDist <= 1.45 && owner) {
          if (c.type === 'coin') {
            const fx = window.TileEffects.collect('coin');
            window.StateStore.matsOf(owner).coin = (window.StateStore.matsOf(owner).coin || 0) + (fx.materials.coin || 0);
            awardPlayerPoints(owner.id, fx.points);
            window.SoundEngine?.playCollectCoin?.();
            if (owner.id < 2 || state.playerCount <= 2) {
              window.UIEngine?.showToast(`P${owner.id + 1}'s Boomerang grabbed Gold Coin! (+${fx.points} pts)`);
            }
          } else {
            const fx = window.TileEffects.collect('apple');
            window.StateStore.matsOf(owner).apple = (window.StateStore.matsOf(owner).apple || 0) + (fx.materials.apple || 0);
            const healed = Math.min(fx.heal, 100 - owner.hp);
            owner.hp = Math.min(100, owner.hp + fx.heal);
            awardPlayerPoints(owner.id, fx.points);
            window.SoundEngine?.playCollectApple?.();
            if (owner.id < 2 || state.playerCount <= 2) {
              window.UIEngine?.showToast(
                healed > 0
                  ? `P${owner.id + 1}'s Boomerang grabbed Crisp Apple (+${Math.round(healed)} HP)!`
                  : `P${owner.id + 1}'s Boomerang grabbed Crisp Apple (+${fx.points} pts)!`
              );
            }
          }
          window.UIEngine?.updateMaterialsHUD();
          window.UIEngine?.updateHudStats();
          scene.remove(c.mesh);
          collectibles.splice(cIdx, 1);
          triggeredAutoReturn = true;
        }
      }

      if (Array.isArray(droppedItems) && owner) {
        for (let dIdx = droppedItems.length - 1; dIdx >= 0; dIdx--) {
          const di = droppedItems[dIdx];
          if (!di || !di.pos || !di.mesh) continue;
          const dDist = Math.hypot(di.pos.x - bm.pos.x, di.pos.z - bm.pos.z);
          const dVDist = Math.abs(di.pos.y - bm.pos.y);
          if (dDist <= 1.35 && dVDist <= 1.45) {
            const matKey = di.matType || di.type || 'scrap';
            const qty = di.qty || 1;
            window.StateStore.matsOf(owner || players[0])[matKey] = (window.StateStore.matsOf(owner || players[0])[matKey] || 0) + qty;
            window.SoundEngine?.playCollectCoin?.();
            window.UIEngine?.updateMaterialsHUD();
            scene.remove(di.mesh);
            droppedItems.splice(dIdx, 1);
            triggeredAutoReturn = true;
          }
        }
      }

      if (triggeredAutoReturn && bm.state === 'flying') {
        beginAutoReturnToPlayer();
      }

      if (owner && owner.pos) {
        const pDist = Math.hypot(owner.pos.x - bm.pos.x, owner.pos.z - bm.pos.z);
        const pVDist = Math.abs((owner.pos.y + 0.7) - bm.pos.y);
        if (pDist <= 1.25 && pVDist <= 1.45 && (bm.state === 'dropped' || bm.state === 'returning_auto' || bm.state === 'recalling')) {
          collectBoomerangForPlayer(owner, bm);
          continue;
        }
      }
    }
  }
  function updateBombsAndExplosions(dt) {
    updateTeleportSequences(dt);
    const nowSec = performance.now() * 0.001;
    updateMovingBlocksAndEntities(dt);

    for (let i = activeBombs.length - 1; i >= 0; i--) {
      const b = activeBombs[i];
      if (!b.armed) {
        b.armDelay -= dt;
        if (b.armDelay <= 0) b.armed = true;
      }

      if (b.kind === 'time_bomb') {
        b.fuseLeft -= dt;
        const pulseSpeed = b.fuseLeft < 1.5 ? 24 : 9;
        const pulse = 0.7 + Math.sin(nowSec * pulseSpeed) * 0.45;
        b.mesh.scale.setScalar(Math.max(0.75, pulse));
        if (b.fuseLeft <= 0) {
          const c = b.pos.clone();
          const r = b.radius;
          const d = b.damage;
          const oid = b.ownerId;
          scene.remove(b.mesh);
          activeBombs.splice(i, 1);
          detonateAt(c, r, d, oid, 15, 'Time Bomb (5s)');
          continue;
        }
      }

      if (!b.attached) {
        b.vel.y -= 17.5 * dt;

        const nextX = b.pos.x + b.vel.x * dt;
        const hitBlockX = Math.round(nextX + Math.sign(b.vel.x) * 0.18);
        if (isSolidAt(hitBlockX, Math.round(b.pos.y), Math.round(b.pos.z)) && !isLiquidAt(hitBlockX, Math.round(b.pos.y), Math.round(b.pos.z))) {
          if (b.kind === 'remote_bomb') {
            const nx = -Math.sign(b.vel.x) || 1;
            b.pos.x = hitBlockX + nx * 0.64;
            b.surfaceNormal = new THREE.Vector3(nx, 0, 0);
            b.mesh.lookAt(b.pos.clone().add(b.surfaceNormal));
            b.attached = true;
            b.vel.set(0, 0, 0);
          } else {
            b.vel.x = -b.vel.x * 0.62;
          }
        } else {
          b.pos.x = nextX;
        }

        const nextZ = b.pos.z + b.vel.z * dt;
        const hitBlockZ = Math.round(nextZ + Math.sign(b.vel.z) * 0.18);
        if (!b.attached && isSolidAt(Math.round(b.pos.x), Math.round(b.pos.y), hitBlockZ) && !isLiquidAt(Math.round(b.pos.x), Math.round(b.pos.y), hitBlockZ)) {
          if (b.kind === 'remote_bomb') {
            const nz = -Math.sign(b.vel.z) || 1;
            b.pos.z = hitBlockZ + nz * 0.64;
            b.surfaceNormal = new THREE.Vector3(0, 0, nz);
            b.mesh.lookAt(b.pos.clone().add(b.surfaceNormal));
            b.attached = true;
            b.vel.set(0, 0, 0);
          } else {
            b.vel.z = -b.vel.z * 0.62;
          }
        } else if (!b.attached) {
          b.pos.z = nextZ;
        }

        if (!b.attached) {
          const nextY = b.pos.y + b.vel.y * dt;
          const floorBlockY = Math.floor(nextY - 0.14);
          const ceilBlockY = Math.ceil(nextY + 0.14);

          if (b.vel.y > 0 && b.kind === 'remote_bomb' && isSolidAt(Math.round(b.pos.x), ceilBlockY, Math.round(b.pos.z))) {
            b.pos.y = ceilBlockY - 0.64;
            b.surfaceNormal = new THREE.Vector3(0, -1, 0);
            b.attached = true;
            b.vel.set(0, 0, 0);
          } else if (b.vel.y < 0 && isSolidAt(Math.round(b.pos.x), floorBlockY, Math.round(b.pos.z)) && !isLiquidAt(Math.round(b.pos.x), floorBlockY, Math.round(b.pos.z))) {
            b.pos.y = floorBlockY + 1.14;
            if (b.kind === 'remote_bomb' || b.kind === 'mine') {
              b.surfaceNormal = new THREE.Vector3(0, 1, 0);
              b.attached = true;
              b.vel.set(0, 0, 0);
            } else {
              b.vel.y = Math.abs(b.vel.y) * 0.56;
              b.vel.x *= 0.76;
              b.vel.z *= 0.76;
              if (b.vel.y < 1.4) b.vel.y = 0;
            }
          } else {
            b.pos.y = Math.max(-3, nextY);
          }
        }

        b.mesh.position.copy(b.pos);
        if (b.kind === 'time_bomb') {
          b.mesh.rotation.x += b.vel.z * dt * 0.5;
          b.mesh.rotation.z -= b.vel.x * dt * 0.5;
        }
      }

      if (b.kind === 'mine' && b.armed) {
        const owner = getPlayerById(b.ownerId);
        if (owner && !b.ownerCleared) {
          if (owner.pos.distanceTo(b.pos) > GameConfig.MINE_TRIGGER_RADIUS + 0.35) {
            b.ownerCleared = true;
          }
        }

        let tripped = false;
        for (const p of players) {
          if (p.id === b.ownerId && !b.ownerCleared) continue;
          if (p.pos.distanceTo(b.pos) <= GameConfig.MINE_TRIGGER_RADIUS && Math.abs(p.pos.y - b.pos.y) < 1.35) {
            tripped = true;
            break;
          }
        }
        if (!tripped) {
          for (const a of animals) {
            if (a.pos.distanceTo(b.pos) <= GameConfig.MINE_TRIGGER_RADIUS) {
              tripped = true;
              break;
            }
          }
        }
        if (tripped) {
          const c = b.pos.clone();
          const r = b.radius;
          const d = b.damage;
          const oid = b.ownerId;
          scene.remove(b.mesh);
          activeBombs.splice(i, 1);
          detonateAt(c, r, d, oid, 15, 'Proximity Mine');
          continue;
        }
      }
    }

    for (let i = explosions.length - 1; i >= 0; i--) {
      const ex = explosions[i];
      ex.age += dt;
      const progress = Math.min(1, ex.age / ex.duration);
      const s = 0.4 + progress * (ex.maxRadius * 1.45);
      ex.sphere.scale.setScalar(s);
      ex.sphere.material.opacity = Math.max(0, 0.85 * (1 - progress));

      ex.ring.scale.setScalar(0.5 + progress * (ex.maxRadius * 2.1));
      ex.ring.material.opacity = Math.max(0, 0.9 * (1 - progress));

      if (ex.age >= ex.duration) {
        scene.remove(ex.sphere);
        scene.remove(ex.ring);
        explosions.splice(i, 1);
      }
    }
  }

  function clearDynamicEntities() {
    animals.forEach(a => scene.remove(a.mesh));
    animals.length = 0;

    traps.forEach(t => scene.remove(t.mesh));
    traps.length = 0;

    activeBoomerangs.forEach(bm => { if (bm.mesh) scene.remove(bm.mesh); });
    activeBoomerangs.length = 0;
    fartGasClouds.forEach(cl => { if (cl.mesh) scene.remove(cl.mesh); });
    fartGasClouds.length = 0;
    fartGasShots.forEach(sh => { if (sh.mesh) scene.remove(sh.mesh); });
    fartGasShots.length = 0;
    activeTripWires.forEach(tw => { if (tw.mesh) scene.remove(tw.mesh); });
    activeTripWires.length = 0;
    for (const [pid, vis] of pendingTripWireVisuals.entries()) {
      if (vis) scene.remove(vis);
    }
    pendingTripWireVisuals.clear();
    players.forEach(pl => { if (pl) pl.tripWireAnchor = null; });
    collectibles.forEach(c => scene.remove(c.mesh));
    collectibles.length = 0;

    projectiles.forEach(p => scene.remove(p.mesh));
    projectiles.length = 0;

    activeBombs.forEach(b => scene.remove(b.mesh));
    activeBombs.length = 0;

    explosions.forEach(ex => {
      scene.remove(ex.sphere);
      scene.remove(ex.ring);
    });
    explosions.length = 0;

    bulletImpactEffects.forEach(ef => {
      if (ef.group && scene) scene.remove(ef.group);
    });
    bulletImpactEffects.length = 0;

    stuckArrows.forEach(arr => {
      if (arr.mesh && scene) scene.remove(arr.mesh);
    });
    stuckArrows.length = 0;

    droppedItems.forEach(d => scene.remove(d.mesh));
    droppedItems.length = 0;

    bubbles.forEach(b => scene.remove(b.mesh));
    bubbles.length = 0;

    if (typeof droppedMaterials !== 'undefined' && Array.isArray(droppedMaterials)) {
      droppedMaterials.forEach(dm => { if (dm?.mesh) scene.remove(dm.mesh); });
      droppedMaterials.length = 0;
    }

    if (typeof driveableCars !== 'undefined' && Array.isArray(driveableCars)) {
      driveableCars.forEach(c => {
        if (c?.group) scene.remove(c.group);
        if (c?.promptSprite) scene.remove(c.promptSprite);
      });
      driveableCars.length = 0;
    }

    if (typeof swingProps !== 'undefined' && Array.isArray(swingProps)) {
      swingProps.forEach(sw => {
        if (sw?.group) scene.remove(sw.group);
        if (sw?.pivotGroup) scene.remove(sw.pivotGroup);
        if (sw?.promptSprite) scene.remove(sw.promptSprite);
      });
      swingProps.length = 0;
    }

    if (typeof slideProps !== 'undefined' && Array.isArray(slideProps)) {
      slideProps.forEach(sl => {
        if (sl?.group) scene.remove(sl.group);
        if (sl?.promptSprite) scene.remove(sl.promptSprite);
      });
      slideProps.length = 0;
    }

    if (typeof zipPreviewLines !== 'undefined' && Array.isArray(zipPreviewLines)) {
      zipPreviewLines.forEach(ln => { if (ln) scene.remove(ln); });
      zipPreviewLines.length = 0;
    }

    if (typeof connectedZipKeysByType !== 'undefined') {
      connectedZipKeysByType.clear();
    }

    if (typeof players !== 'undefined' && Array.isArray(players)) {
      players.forEach(p => {
        if (!p) return;
        p.drivingCarId = null;
        p.swingId = null;
        p.slideState = null;
        p.zipState = null;
        clearHangStates(p);
        swReset(p);
      });
    }
  }

  // ---------- animals: models come from characters.json "animals" (AnimalEngine); boxes are only the fallback ----------
  function buildBoxAnimal(kind) {
    const isCow = kind === 'cow';
    const isSheep = kind === 'sheep';
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshLambertMaterial({ color: isCow ? 0xf8fafc : (isSheep ? 0xf1f5f9 : 0xfef08a), roughness: 0.65 });
    const spotMat = new THREE.MeshLambertMaterial({ color: isCow ? 0x1e293b : (isSheep ? 0x475569 : 0xef4444), roughness: 0.6 });

    const bw = isCow ? 0.95 : (isSheep ? 0.78 : 0.45);
    const bh = isCow ? 0.72 : (isSheep ? 0.62 : 0.42);
    const bd = isCow ? 1.25 : (isSheep ? 1.02 : 0.55);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(bw, bh, bd),
      bodyMat
    );
    body.position.y = isCow ? 0.68 : (isSheep ? 0.56 : 0.36);
    body.castShadow = true;

    const patch = new THREE.Mesh(
      new THREE.BoxGeometry(isCow ? 0.98 : (isSheep ? 0.8 : 0.18), isCow ? 0.38 : (isSheep ? 0.28 : 0.14), isCow ? 0.55 : (isSheep ? 0.45 : 0.18)),
      spotMat
    );
    patch.position.set(0, isCow ? 0.78 : (isSheep ? 0.66 : 0.56), isCow ? 0 : (isSheep ? 0.05 : 0.22));

    const head = new THREE.Mesh(
      new THREE.BoxGeometry(isCow ? 0.55 : (isSheep ? 0.44 : 0.32), isCow ? 0.52 : (isSheep ? 0.42 : 0.3), isCow ? 0.48 : (isSheep ? 0.4 : 0.32)),
      bodyMat
    );
    head.position.set(0, isCow ? 0.95 : (isSheep ? 0.76 : 0.62), isCow ? 0.72 : (isSheep ? 0.58 : 0.32));

    group.add(body, patch, head);
    return group;
  }
  const BOX_STATS = { cow: [50, 2.1], sheep: [35, 2.5], chicken: [20, 3.2] };

  function animalApplyModel(a, ref) {
    const old = a.mesh;
    let built = null;
    try { built = window.AnimalEngine?.build?.(ref); } catch (e) { built = null; }
    const grp = built ? built.group : buildBoxAnimal(a.kind);
    if (old) { scene.remove(old); old.traverse?.(o => { if (o.geometry && !built) { /* box geometry is cheap */ } }); }
    grp.position.copy(a.pos);
    if (old) grp.rotation.y = old.rotation.y;
    scene.add(grp);
    a.mesh = grp;
    a.actor = built ? built.actor : null;
    a.model = ref;
  }

  function dropAnimalLoot(a, only) {
    const d = window.AnimalEngine?.get?.(a.kind);
    let drops = (d && Array.isArray(d.drops)) ? d.drops : (a.kind === 'chicken' ? ['egg', 'fiber'] : ['leather', 'meat']);
    if (only) drops = drops.slice(0, 1);
    drops.forEach((m, i) => spawnDroppedMaterial(m, a.pos.x + i * 0.22, a.pos.y, a.pos.z + (i % 2) * 0.2));
  }

  // node actions stack on top of the plain "walk to the point" behaviour and run in order when the animal arrives:
  //   wait {time} • sleep {time} • animate {anim:'hop'|'spin'|'nod', time} • speed {value} • model {ref}
  const ANIMAL_ACTION_TYPES = ['wait', 'sleep', 'hop', 'spin', 'nod', 'speed', 'model'];
  function animalRunAction(a, dt) {
    const act = a.act;
    act.t = (act.t || 0) + dt;
    const m = a.mesh;
    const dur = Math.max(0.1, Number(act.time) || 2);
    const done = act.t >= dur;
    if (m) {
      m.rotation.z = 0; m.position.y = a.pos.y;
      if (!done) {
        if (act.type === 'sleep') { m.rotation.z = 1.25; m.position.y = a.pos.y + 0.18; }
        else if (act.type === 'hop') m.position.y = a.pos.y + Math.abs(Math.sin(act.t * 7)) * 0.6;
        else if (act.type === 'spin') m.rotation.y += dt * 7;
        else if (act.type === 'nod') m.rotation.x = Math.sin(act.t * 6) * 0.25;
      } else m.rotation.x = 0;
    }
    if (a.actor) a.actor.update(dt, 0);
    if (done) { a.act = a.actQueue.shift() || null; if (a.act) { a.act.t = 0; animalEnterAction(a, a.act); } }
  }
  function animalEnterAction(a, act) {
    if (act.type === 'speed') { a.speedMul = Math.max(0.1, Number(act.value) || 1); act.time = 0.1; }
    else if (act.type === 'model') { if (act.ref) animalApplyModel(a, act.ref); act.time = 0.1; }
  }
  function animalStartNode(a, w) {
    a.actQueue = Array.isArray(w && w.actions) ? w.actions.map(x => ({ ...x })) : [];
    a.act = a.actQueue.shift() || null;
    if (a.act) { a.act.t = 0; animalEnterAction(a, a.act); }
  }

  function spawnAnimal(kind, waypoints, opts) {
    opts = opts || {};
    const def = window.AnimalEngine?.get?.(kind) || null;
    const stats = BOX_STATS[kind] || [30, 2.4];
    const startWp = waypoints[0];
    const sy = findSurfaceY(startWp.x, startWp.z);
    const animal = {
      kind,
      hp: def && Number(def.hp) > 0 ? Number(def.hp) : stats[0],
      speed: def && Number(def.speed) > 0 ? Number(def.speed) : stats[1],
      speedMul: 1,
      waypoints: waypoints.map(w => JSON.parse(JSON.stringify(w))), // own copy (incl. node actions) so path edits never touch the source level data
      wpIndex: 1 % waypoints.length,
      pos: new THREE.Vector3(startWp.x, sy, startWp.z),
      vel: new THREE.Vector3(),
      mesh: null, actor: null, model: null,
      act: null, actQueue: [],
      hitFlash: 0
    };
    animalApplyModel(animal, opts.model || kind);
    animal.model = opts.model || null; // null = the animal's own model
    animals.push(animal);
    return animal;
  }

  function spawnDroppedMaterial(matType, x, y, z) {
    const colorMap = {
      wood: 0xb45309, stone: 0x94a3b8, fiber: 0x84cc16,
      egg: 0xfef9c3, leather: 0x9a3412, meat: 0xf43f5e, scrap: 0x38bdf8,
      coin: 0xfacc15, apple: 0xef4444
    };
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.34, 0.34),
      new THREE.MeshLambertMaterial({ color: colorMap[matType] || 0xfacc15, roughness: 0.45 })
    );
    mesh.position.set(x, y + 0.35, z);
    scene.add(mesh);

    droppedItems.push({ matType, pos: mesh.position, velY: 3.5, age: 0, mesh });
  }

  function placeTrapInWorld(trapType, x, y, z, ownerId = -1) {
    const def = GameConfig.TRAP_DEFS[trapType] || GameConfig.TRAP_DEFS.slip;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.86, 0.14, 0.86),
      new THREE.MeshLambertMaterial({ color: def.color, roughness: 0.4, metalness: 0.25 })
    );
    mesh.position.set(Math.round(x), Math.round(y) + 0.56, Math.round(z));
    scene.add(mesh);

    traps.push({ type: trapType, ownerId, pos: mesh.position.clone(), cooldown: 0, mesh });
  }

  function fireTrapArrow(trapBlock) {
    const dir = new THREE.Vector3(trapBlock.facingDir.x, 0, trapBlock.facingDir.z).normalize();
    const arrowGroup = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.78),
      new THREE.MeshLambertMaterial({ color: 0xb45309, roughness: 0.6 })
    );
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.22, 4),
      new THREE.MeshLambertMaterial({ color: 0xf43f5e, metalness: 0.7, roughness: 0.2 })
    );
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.44;
    arrowGroup.add(shaft, tip);

    arrowGroup.position.set(trapBlock.x + dir.x * 0.7, trapBlock.y + 0.05, trapBlock.z + dir.z * 0.7);
    arrowGroup.lookAt(arrowGroup.position.clone().add(dir));
    scene.add(arrowGroup);

    const arrowFx = window.TileEffects?.projectile(trapBlock.type || 'arrow_trap') || { speed: 19, damage: 0, life: 1.8 };
    projectiles.push({ kind: 'trap_arrow', trapRef: trapBlock, ownerId: -99, vel: dir.multiplyScalar(arrowFx.speed), damage: arrowFx.damage, life: arrowFx.life, mesh: arrowGroup });
  }

  function initPlayerMatchStats(p) {
    p.kills = 0;
    p.deaths = 0;
    p.killsByTarget = {};
    p.killedByBreakdown = {};
    const blockKeys = Object.keys(GameConfig.BLOCK_DEFS || {});
    p.blockPickerOpen = false;
    p.blockPickerIndex = Math.max(0, blockKeys.indexOf(p.editBlockType || state.editSelectedBlock || 'grass'));
    p.editBlockType = blockKeys[p.blockPickerIndex] || 'grass';
  }

  function recordEliminationStats(targetPlayer, sourceLabel = 'Hazard', attackerId = -1) {
    if (!targetPlayer) return;
    targetPlayer.deaths = (targetPlayer.deaths || 0) + 1;
    targetPlayer.killedByBreakdown = targetPlayer.killedByBreakdown || {};
    const killerLabel = (attackerId >= 0 && attackerId !== targetPlayer.id)
      ? `P${attackerId + 1}`
      : (sourceLabel || 'Hazard');
    targetPlayer.killedByBreakdown[killerLabel] = (targetPlayer.killedByBreakdown[killerLabel] || 0) + 1;

    const aid = Number(attackerId);
    if (!Number.isNaN(aid) && aid >= 0 && aid !== targetPlayer.id) {
      const attacker = getPlayerById(aid) || allPlayers[aid];
      if (attacker) {
        attacker.kills = (attacker.kills || 0) + 1;
        attacker.killsByTarget = attacker.killsByTarget || {};
        const victimKey = `P${targetPlayer.id + 1}`;
        attacker.killsByTarget[victimKey] = (attacker.killsByTarget[victimKey] || 0) + 1;
      }
    }
  }

  function respawnPlayerAtSpawn(targetPlayer, reasonLabel = 'Hazard') {
    if (targetPlayer.drivingCarId !== null && targetPlayer.drivingCarId !== undefined) exitCarForPlayer(targetPlayer, 'respawn');
    const sp = findSpawnPointForPlayer(targetPlayer.id, { respawn: true });
    clearHangStates(targetPlayer);
    swReset(targetPlayer);
    targetPlayer.keepMomentum = false;
    targetPlayer.hp = 100;
    targetPlayer.isClimbing = false;
    targetPlayer.crouching = false;
    targetPlayer.inBin = false;
    targetPlayer.jumpCount = 0;
    targetPlayer.stunTimer = 0;
    targetPlayer.hazardCooldown = 0.6;
    targetPlayer.pos.set(sp.x, sp.y, sp.z);
    targetPlayer.spawnPos.set(sp.x, sp.y, sp.z);
    targetPlayer.peakAirY = sp.y;
    targetPlayer.vel.set(0, 0, 0);
    if (targetPlayer.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showToast(`Player ${targetPlayer.id + 1} died (${reasonLabel})! Respawned at Spawn Point.`);
    }
    window.SoundEngine?.playRespawn?.();
    window.UIEngine?.updateHudStats();
  }

  function damagePlayer(targetPlayer, amount, knockbackDir = null, knockbackForce = 8, sourceLabel = 'Attack', attackerId = -1) {
    if (!targetPlayer) return;
    if (isInActiveEditMode()) return;
    if (targetPlayer.drivingCarId !== null && targetPlayer.drivingCarId !== undefined) {
      // the car takes the hit while the driver is inside it
      const hitCar = driveableCars.find(c => c && c.id === targetPlayer.drivingCarId);
      if (hitCar) {
        damageCar(hitCar, amount, attackerId, sourceLabel);
        return;
      }
    }
    targetPlayer.hp = Math.max(0, targetPlayer.hp - amount);
    targetPlayer.hitFlash = 0.25;
    if (amount > 0) window.SoundEngine?.playDamaged?.();
    targetPlayer.isClimbing = false;

    if (attackerId >= 0 && attackerId !== targetPlayer.id) {
      awardPlayerPoints(attackerId, Math.max(5, Math.round(amount * 0.5)));
    }

    const intensity = Math.min(1, Math.max(0.35, amount / 40));
    triggerJoypadRumble(targetPlayer.id, intensity, 250);

    if (knockbackDir) {
      targetPlayer.vel.x += knockbackDir.x * knockbackForce;
      targetPlayer.vel.z += knockbackDir.z * knockbackForce;
      targetPlayer.vel.y = Math.max(targetPlayer.vel.y, 4.2);
    }
    window.UIEngine?.updateHudStats();
    if (targetPlayer.hp <= 0) {
      window.SoundEngine?.playDie?.();
      recordEliminationStats(targetPlayer, sourceLabel, attackerId);
      if (attackerId >= 0 && attackerId !== targetPlayer.id) {
        awardPlayerPoints(attackerId, 100, `KO P${targetPlayer.id + 1}`);
      }
      respawnPlayerAtSpawn(targetPlayer, sourceLabel);
    } else if (targetPlayer.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showToast(`P${targetPlayer.id + 1} took ${amount} dmg from ${sourceLabel} (${Math.round(targetPlayer.hp)} HP left)`);
    }
  }

  function findAdjacentClimbSurface(player) {
    const px = Math.max(-43, Math.min(43, player.pos.x));
    const py = Math.max(-3, player.pos.y);
    const pz = Math.max(-43, Math.min(43, player.pos.z));

    const dirs = [
      { nx: 1, nz: 0 },
      { nx: -1, nz: 0 },
      { nx: 0, nz: 1 },
      { nx: 0, nz: -1 }
    ];

    const checkYs = [
      Math.round(py + 0.1),
      Math.round(py + 0.55),
      Math.round(py + 0.85),
      Math.round(py + 1.05),
      Math.floor(py)
    ];

    const getClimbBlockOnFace = (wx, wy, wz, nx, nz) => {
      if (Math.abs(wx) > 43 || Math.abs(wz) > 43 || wy < -3) return null;
      if (!isClimbableAt(wx, wy, wz)) return null;
      const blk = getBlock(wx, wy, wz);
      if (!blk) return null;
      // Verify the outward face side (wx - nx, wz - nz) is not occluded by a solid/climbable block
      const adjX = wx - nx;
      const adjZ = wz - nz;
      if (Math.abs(adjX) <= 43 && Math.abs(adjZ) <= 43) {
        if (isSolidAt(adjX, wy, adjZ) || isClimbableAt(adjX, wy, adjZ)) return null;
      }
      return blk;
    };

    let best = null;
    let bestScore = Infinity;
    const lookX = Math.sin(player.yaw);
    const lookZ = Math.cos(player.yaw);

    for (const d of dirs) {
      for (const cy of checkYs) {
        if (cy < -3) continue;
        const probes = [
          { wx: Math.round(px + d.nx * 0.72), wz: Math.round(pz + d.nz * 0.72) },
          { wx: Math.round(px + d.nx * 0.90), wz: Math.round(pz + d.nz * 0.90) },
          { wx: Math.round(px) + d.nx, wz: Math.round(pz) + d.nz }
        ];
        for (const p of probes) {
          const blk = getClimbBlockOnFace(p.wx, cy, p.wz, d.nx, d.nz);
          if (!blk) continue;
          const faceCenterX = p.wx - d.nx * 0.5;
          const faceCenterZ = p.wz - d.nz * 0.5;
          const dist = Math.hypot(faceCenterX - px, faceCenterZ - pz);
          const facingDot = lookX * d.nx + lookZ * d.nz;
          const score = dist - facingDot * 0.35;
          if (dist <= 1.25 && score < bestScore) {
            bestScore = score;
            best = {
              wallX: p.wx,
              wallZ: p.wz,
              faceY: cy,
              normalX: d.nx,
              normalZ: d.nz,
              block: blk
            };
          }
        }
      }
    }

    return best;
  }

  const SPRINT_MAX_ENERGY = 100;
  const SPRINT_DRAIN_PER_SEC = 20;
  const SPRINT_RECHARGE_PER_SEC = 10;

  function ensurePlayerSprintState(player) {
    if (!player) return;
    if (typeof player.sprintEnergy !== 'number' || Number.isNaN(player.sprintEnergy)) {
      player.sprintEnergy = SPRINT_MAX_ENERGY;
    }
    if (typeof player.sprinting !== 'boolean') {
      player.sprinting = false;
    }
    if (typeof player.sprintDepletedLock !== 'boolean') {
      player.sprintDepletedLock = false;
    }
  }

  function startSprintForPlayer(player) {
    if (!player) return false;
    ensurePlayerSprintState(player);
    if (player.sprintDepletedLock || player.sprintEnergy <= 0) {
      player.sprinting = false;
      player.sprintDepletedLock = true;
      window.UIEngine?.showToast?.(`Sprint energy depleted (${Math.round(player.sprintEnergy)}/${SPRINT_MAX_ENERGY}) — wait for full recharge`);
      return false;
    }
    player.sprinting = true;
    player.crouching = false;
    window.UIEngine?.showToast?.(`Sprinting (${Math.round(player.sprintEnergy)}/${SPRINT_MAX_ENERGY} energy)`);
    return true;
  }

  function updateSprintEnergyForPlayer(player, dt, isMoving) {
    if (!player) return;
    ensurePlayerSprintState(player);

    if (player.sprintDepletedLock) {
      player.sprinting = false;
      player.sprintEnergy = Math.min(SPRINT_MAX_ENERGY, player.sprintEnergy + SPRINT_RECHARGE_PER_SEC * dt);
      if (player.sprintEnergy >= SPRINT_MAX_ENERGY - 1e-6) {
        player.sprintEnergy = SPRINT_MAX_ENERGY;
        player.sprintDepletedLock = false;
      }
      return;
    }

    if (player.sprinting && !player.crouching && isMoving && player.sprintEnergy > 0) {
      player.sprintEnergy = Math.max(0, player.sprintEnergy - SPRINT_DRAIN_PER_SEC * dt);
      if (player.sprintEnergy <= 0) {
        player.sprintEnergy = 0;
        player.sprinting = false;
        player.sprintDepletedLock = true;
        window.UIEngine?.showToast?.('Sprint energy depleted! Recharging to 100...');
      }
    } else {
      if (player.sprintEnergy < SPRINT_MAX_ENERGY) {
        player.sprintEnergy = Math.min(SPRINT_MAX_ENERGY, player.sprintEnergy + SPRINT_RECHARGE_PER_SEC * dt);
      }
      if (!isMoving || player.crouching || player.sprintEnergy <= 0) {
        player.sprinting = false;
      }
    }
  }

  function toggleCrouchMode(player) {
    if (!player) return;
    const gx = Math.round(player.pos.x);
    const gz = Math.round(player.pos.z);
    const ceilBlock = getBlock(gx, Math.round(player.pos.y + 1.15), gz);
    const underLowCeiling = !!(ceilBlock && GameConfig.BLOCK_DEFS[ceilBlock.type]?.solid && !GameConfig.BLOCK_DEFS[ceilBlock.type]?.climbable);

    if (player.crouching) {
      if (underLowCeiling || player.inBin) {
        window.UIEngine?.showToast(`P${player.id + 1}: Low ceiling above — move out of tunnel to stand up!`);
        return;
      }
      player.crouching = false;
      window.UIEngine?.showToast(`P${player.id + 1} stood up`);
    } else {
      player.crouching = true;
      if (player.isClimbing) {
        player.isClimbing = false;
      }
      window.UIEngine?.showToast(`P${player.id + 1} crouching / crawling`);
    }
    window.UIEngine?.updateHudStats();
  }

  function toggleClimbMode(player) {
    if (!player) return;

    if (player.isClimbing) {
      player.isClimbing = false;
      player.pos.x -= player.climbNormalX * 0.25;
      player.pos.z -= player.climbNormalZ * 0.25;
      player.peakAirY = player.pos.y;
      player.vel.set(0, -1.5, 0);
      window.UIEngine?.showPlayerToast?.(player.id, `P${player.id + 1} dropped down from climb`);
      window.UIEngine?.updateClimbBanner();
      return;
    }

    const adj = findAdjacentClimbSurface(player);
    if (adj) {
      player.isClimbing = true;
      player._climbTrans = null;
      player.crouching = false;
      player.jumpCount = 0;
          resetGlidingOnGround(player);
      player.climbNormalX = adj.normalX;
      player.climbNormalZ = adj.normalZ;
      player.vel.set(0, 0, 0);
      player.yaw = Math.atan2(adj.normalX, adj.normalZ);
      if (adj.normalX !== 0) {
        player.pos.x = adj.wallX - adj.normalX * 0.82;
      }
      if (adj.normalZ !== 0) {
        player.pos.z = adj.wallZ - adj.normalZ * 0.82;
      }
      window.UIEngine?.showPlayerToast?.(player.id, `P${player.id + 1} entered Climb Mode!`);
      window.UIEngine?.updateClimbBanner();
    } else {
      window.UIEngine?.showPlayerToast?.(player.id, 'Move next to a Tree, Building Wall, or Ladder to enter Climb Mode');
    }
  }

  function getEquippedItemForPlayer(player) {
    if (!player || !Array.isArray(player.inventory) || player.inventory.length === 0) {
      return GameConfig.ITEM_DEFS.punch;
    }
    const idx = Math.max(0, Math.min(player.inventory.length - 1, player.selectedSlotIndex || 0));
    const itemId = player.inventory[idx];
    return GameConfig.ITEM_DEFS[itemId] || GameConfig.ITEM_DEFS.punch;
  }

  function toggleSniperZoom(player) {
    if (!player) return false;
    const item = getEquippedItemForPlayer(player);
    if (item.id !== 'sniper') return false;
    player.sniperZoomActive = !player.sniperZoomActive;
    if (player.sniperZoomActive && (!player.sniperZoomPct || player.sniperZoomPct < 5)) {
      player.sniperZoomPct = 20;
    }
    window.UIEngine?.updateSplitScreenOverlays(true);
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showToast(
        player.sniperZoomActive
          ? `P${player.id + 1} Sniper Mode ON (${Math.round(player.sniperZoomPct)}%)`
          : `P${player.id + 1} Sniper Mode OFF`
      );
    }
    return true;
  }

  function selectPlayerWeaponSlot(player, slotIdx) {
    if (!player || !Array.isArray(player.inventory)) return;
    if (activeEditDrags.has(player.id)) {
      removeDragGhostMesh(activeEditDrags.get(player.id));
      activeEditDrags.delete(player.id);
    }
    // Cancel active zoom before changing weapon
    if (player.sniperZoomActive) {
      player.sniperZoomActive = false;
      window.UIEngine?.updateSplitScreenOverlays?.(true);
    }
    const len = player.inventory.length;
    player.selectedSlotIndex = ((slotIdx % len) + len) % len;
    const item = getEquippedItemForPlayer(player);
    if (item.id !== 'jetpack' && (player.jetpackActive || player.jetpackOpen)) {
      player.jetpackActive = false;
      player.jetpackOpen = false;
      syncJetpackVisuals(player);
    }
    // Do NOT auto-enter zoom when selecting the scope gun
    player.sniperZoomActive = false;
    if (!player.sniperZoomPct || player.sniperZoomPct < 5) {
      player.sniperZoomPct = 20;
    }
    if (player.id === 0) window.UIEngine?.renderHotbar();
    window.UIEngine?.updateHudStats();
    window.UIEngine?.updateSplitScreenOverlays(true);
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showToast(`P${player.id + 1} Equipped: ${item.icon} ${item.name}`);
    }
  }

  function cycleEquippedItem(player, delta) {
    if (!player || player.uiOpen) return;
    selectPlayerWeaponSlot(player, (player.selectedSlotIndex || 0) + delta);
  }

  function pushBlockInDirection(blockObj, dx, dz, speed = 0) {
    if (!blockObj || !GameConfig.BLOCK_DEFS[blockObj.type]?.pushable) return false;
    const nx = Math.round(blockObj.x + dx);
    const nz = Math.round(blockObj.z + dz);
    const ny = blockObj.y;
    if (!getBlock(nx, ny, nz)) {
      removeBlock(blockObj.x, ny, blockObj.z, false);
      const moved = setBlock(nx, ny, nz, blockObj.type, false);
      if (moved && speed > 0) {
        moved.velX = dx * speed;
        moved.velZ = dz * speed;
      }
      return true;
    }
    return false;
  }

  function performKickBlock(player) {
    const fx = Math.sin(player.yaw);
    const fz = Math.cos(player.yaw);
    const stepX = Math.abs(fx) > Math.abs(fz) ? Math.sign(fx) : 0;
    const stepZ = Math.abs(fx) <= Math.abs(fz) ? Math.sign(fz) : 0;

    const targetX = Math.round(player.pos.x + stepX);
    const targetY = Math.round(player.pos.y + 0.2);
    const targetZ = Math.round(player.pos.z + stepZ);

    const selKick = getSelectedTileBlock(player, 3.2);
    const b = (selKick && getBlock(selKick.x, selKick.y, selKick.z)) || getBlock(targetX, targetY, targetZ) || getBlock(targetX, targetY - 1, targetZ);
    if (b && (GameConfig.BLOCK_DEFS[b.type]?.pushable || b.type === 'stone' || b.type === 'crate' || b.type === 'bin')) {
      if (pushBlockInDirection(b, stepX || 1, stepZ || 0, 9.5)) {
        triggerWeaponAnimation(player, 'swing', 0.28);
        window.UIEngine?.showPlayerToast?.(player?.id ?? 0, `Kicked ${GameConfig.BLOCK_DEFS[b.type].label}!`);
        return;
      }
    }
    window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'No kickable block directly ahead');
  }

  // In edit mode and in 3rd-person (non-first-person) views every tile action works on the tile that is currently
  // selected (the highlighted one), not on the cell in front of the player's feet.
  function usesSelectedTile(player) {
    return isInActiveEditMode() || state.cameraMode !== 'fps';
  }

  function getSelectedTileBlock(player, maxDist = Infinity) {
    if (!player || !usesSelectedTile(player)) return null;
    const pid = (typeof player.id === 'number') ? player.id : 0;
    const aimed = window.InputEngine?.getAimedBlockForPlayer?.(pid);
    if (!aimed) return null;
    if (maxDist !== Infinity && player.pos) {
      if (Math.hypot(aimed.x - player.pos.x, aimed.y - player.pos.y, aimed.z - player.pos.z) > maxDist) return null;
    }
    return { x: aimed.x, y: aimed.y, z: aimed.z };
  }

  function getSelectedTilePlacePos(player, maxDist = Infinity) {
    if (!player || !usesSelectedTile(player)) return null;
    const pid = (typeof player.id === 'number') ? player.id : 0;
    const pp = window.InputEngine?.getAimedPlacePositionForPlayer?.(pid);
    if (!pp) return null;
    if (maxDist !== Infinity && player.pos) {
      if (Math.hypot(pp.x - player.pos.x, pp.y - player.pos.y, pp.z - player.pos.z) > maxDist) return null;
    }
    return { x: pp.x, y: pp.y, z: pp.z };
  }

  function performPickupOrDropBlock(player) {
    const reach = isInActiveEditMode() ? 40 : 6;
    if (state.heldBlockType) {
      // drop onto the selected tile (on the face that is highlighted); fall back to the cell in front of the player
      const placePos = getSelectedTilePlacePos(player, reach) || getForwardGridCell(player, 1.4);
      if (!getBlock(placePos.x, placePos.y, placePos.z)) {
        setBlock(placePos.x, placePos.y, placePos.z, state.heldBlockType, true);
        window.UIEngine?.showPlayerToast?.(player?.id ?? 0, `Dropped ${GameConfig.BLOCK_DEFS[state.heldBlockType]?.label || state.heldBlockType}`);
        state.heldBlockType = null;
        ensureShieldInInventories();
        window.UIEngine?.renderHotbar();
        return;
      }
    }

    const selected = getSelectedTileBlock(player, reach);
    let b = null;
    if (selected) {
      b = getBlock(selected.x, selected.y, selected.z);
    } else if (!usesSelectedTile(player)) {
      const cell = getForwardGridCell(player, 1.5);
      b = getBlock(cell.x, cell.y, cell.z) || getBlock(cell.x, cell.y - 1, cell.z);
    }
    if (b && b.type !== 'water' && b.y >= 0 && spendBreakPoint(player)) {
      const bType = b.type;
      removeBlock(b.x, b.y, b.z, true);
      state.heldBlockType = bType;
      triggerWeaponAnimation(player, 'swing', 0.25);
      window.UIEngine?.showPlayerToast?.(player?.id ?? 0, `Picked up ${GameConfig.BLOCK_DEFS[bType]?.label || bType} (press R again to drop)`);
      window.UIEngine?.renderHotbar();
    } else if (usesSelectedTile(player)) {
      window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'No tile selected to pick up');
    }
  }

  function getFacingBlockPos(player, dist = 1.25) {
    const yaw = (typeof player.yaw === 'number') ? player.yaw : 0;
    const fx = Math.sin(yaw) * dist;
    const fz = Math.cos(yaw) * dist;
    return {
      x: Math.round(player.pos.x + fx),
      y: Math.max(1, Math.round(player.pos.y)),
      z: Math.round(player.pos.z + fz)
    };
  }

  function getForwardGridCell(player, dist) {
    return getFacingBlockPos(player, dist);
  }

  function findNearbyMeleeBlock(player, maxReach = GameConfig.MELEE_MAX_REACH, toolId = null) {
    const eyeHeight = player.crouching ? 0.55 : 0.85;
    const eyeOrigin = player.pos.clone().add(new THREE.Vector3(0, eyeHeight, 0));
    const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw)).normalize();

    const matchesToolFilter = (blk) => {
      if (!blk || blk.type === 'water') return false;
      if (toolId === 'axe') return blk.type === 'wood';
      if (toolId === 'pickaxe') return blk.type === 'stone';
      return true;
    };

    if (window.InputEngine && ((player.id === 0 && state.cameraMode === 'fps') || usesSelectedTile(player))) {
      const aimed = usesSelectedTile(player)
        ? window.InputEngine.getAimedBlockForPlayer?.(player.id)
        : window.InputEngine.getAimedBlock();
      if (aimed) {
        const distToAimed = eyeOrigin.distanceTo(new THREE.Vector3(aimed.x, aimed.y, aimed.z));
        if (distToAimed <= maxReach) {
          const b = getBlock(aimed.x, aimed.y, aimed.z);
          if (matchesToolFilter(b)) return b;
        }
      }
    }

    const frontCell = getFacingBlockPos(player, 1.15);
    const frontBlock = getBlock(frontCell.x, frontCell.y, frontCell.z);
    if (matchesToolFilter(frontBlock)) return frontBlock;

    const px = Math.round(player.pos.x);
    const py = Math.round(player.pos.y + 0.5);
    const pz = Math.round(player.pos.z);
    let bestBlock = null;
    let bestScore = Infinity;

    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -1; dy <= 2; dy++) {
        for (let dz = -2; dz <= 2; dz++) {
          const bx = px + dx;
          const by = py + dy;
          const bz = pz + dz;
          const b = getBlock(bx, by, bz);
          if (!matchesToolFilter(b)) continue;

          if (by < Math.floor(player.pos.y - 0.05) && bx === Math.round(player.pos.x) && bz === Math.round(player.pos.z)) {
            continue;
          }

          const blockCenter = new THREE.Vector3(bx, by, bz);
          const dist = eyeOrigin.distanceTo(blockCenter);
          if (dist > maxReach) continue;

          const toBlockXZ = new THREE.Vector3(bx - player.pos.x, 0, bz - player.pos.z);
          const horizLen = toBlockXZ.length();
          const dot = horizLen > 0.05 ? fwd.dot(toBlockXZ.normalize()) : 0.6;
          if (dot < 0.25) continue;

          const score = dist - dot * 0.65;
          if (score < bestScore) {
            bestScore = score;
            bestBlock = b;
          }
        }
      }
    }

    return bestBlock;
  }

  function triggerWeaponAnimation(player, animType, duration = 0.36) {
    player.attackType = animType || 'swing';
    player.attackDuration = duration;
    player.attackAnim = duration;

    const muzzle = player.rig?.currentToolMesh?.userData?.muzzleFlash;
    if (muzzle && animType === 'shoot') {
      muzzle.visible = true;
      setTimeout(() => { muzzle.visible = false; }, 120);
    }
    const fpsMuzzle = CharacterEngine.fpsCurrentToolMesh?.userData?.muzzleFlash;
    if (player.id === 0 && fpsMuzzle && animType === 'shoot') {
      fpsMuzzle.visible = true;
      setTimeout(() => { fpsMuzzle.visible = false; }, 120);
    }
  }

  function computeProjectileAimDirection(player, isBow) {
    if ((state.cameraMode === 'fps' || player.sniperZoomActive) && (!player.isBot)) {
      const cosP = Math.cos(player.pitch);
      const dir = new THREE.Vector3(
        Math.sin(player.yaw) * cosP,
        Math.sin(player.pitch) + (isBow ? 0.05 : 0),
        Math.cos(player.yaw) * cosP
      );
      return dir.normalize();
    }

    const fwd = new THREE.Vector3(Math.sin(player.yaw), isBow ? 0.06 : 0.01, Math.cos(player.yaw)).normalize();
    const origin = player.pos.clone().add(new THREE.Vector3(0, player.crouching ? 0.55 : 1.05, 0));

    let bestTarget = null;
    let bestScore = Infinity;

    const candidates = [];
    for (const otherP of players) {
      if (otherP.id !== player.id) candidates.push(otherP.pos.clone().add(new THREE.Vector3(0, otherP.crouching ? 0.5 : 0.95, 0)));
    }
    for (const a of animals) {
      candidates.push(a.pos.clone().add(new THREE.Vector3(0, 0.55, 0)));
    }

    for (const targetPos of candidates) {
      const toTarget = targetPos.clone().sub(origin);
      const dist = toTarget.length();
      if (dist < 0.8 || dist > 24) continue;
      const dirNorm = toTarget.clone().normalize();
      const dot = fwd.x * dirNorm.x + fwd.z * dirNorm.z;
      if (dot > 0.88 && dist < bestScore) {
        bestScore = dist;
        bestTarget = dirNorm;
      }
    }

    if (bestTarget) {
      if (isBow) bestTarget.y += 0.05;
      return bestTarget.normalize();
    }
    return fwd;
  }

  function hideGliderVisual(player) {
    if (!player) return;
    if (player.rig?.gliderGroup) {
      player.rig.gliderGroup.visible = false;
      player.rig.gliderGroup.rotation.set(0, 0, 0);
    }
  }

  function resetGlidingOnGround(player) {
    if (!player) return;
    if (player.gliderOpen) {
      player.gliderOpen = false;
      player.glidedSinceAirborne = false;
      hideGliderVisual(player);
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Touched ground — Glider closed');
      }
    } else {
      hideGliderVisual(player);
    }
  }

  function toggleGliderOnFire(player) {
    if (!player) return false;
    if (player.gliderOpen) {
      player.gliderOpen = false;
      player.glidedSinceAirborne = false;
      hideGliderVisual(player);
      window.SoundEngine?.playUseWeapon?.();
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Glider closed');
      }
      return true;
    }

    if (player.grounded) {
      player.gliderOpen = false;
      player.glidedSinceAirborne = false;
      hideGliderVisual(player);
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Cannot open glider on ground — jump or fall first!');
      }
      return false;
    }

    player.gliderOpen = true;
    if (player.rig?.gliderGroup) {
      player.rig.gliderGroup.visible = true;
      player.rig.gliderGroup.rotation.set(0.05, 0, 0);
    }
    if (player.vel && player.vel.y < -2.0) {
      player.vel.y = -2.0;
    }
    window.SoundEngine?.playUseWeapon?.();
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Glider open! Gliding forward (Fire again to close)');
    }
    return true;
  }

  function applyGliderFacingMotion(player, dt) {
    if (!player) return;
    if (player.grounded) {
      resetGlidingOnGround(player);
      return;
    }
    if (player.gliderOpen) {
      if (player.rig?.gliderGroup) {
        player.rig.gliderGroup.visible = true;
        player.rig.gliderGroup.rotation.set(0.05, 0, 0);
      }
      if (player.vel) {
        // Slow glide descent when falling/gliding
        if (player.vel.y < -1.15) {
          player.vel.y = -1.15;
        }
        // Move forward in the direction the player is facing
        const facingYaw = (typeof player.yaw === 'number') ? player.yaw : 0;
        const fwdX = Math.sin(facingYaw);
        const fwdZ = Math.cos(facingYaw);
        const glideSpeed = 4.8;
        player.vel.x = fwdX * glideSpeed;
        player.vel.z = fwdZ * glideSpeed;
      }
    } else {
      hideGliderVisual(player);
    }
  }

  function syncJetpackVisuals(player, dt = 0.016) {
    if (!player) return;
    const jp = player.rig?.jetpackGroup;
    if (!jp) return;
    const equippedItem = getEquippedItemForPlayer(player);
    const hasJetpackEquipped = equippedItem?.id === 'jetpack';
    const active = !!(hasJetpackEquipped && (player.jetpackActive || player.jetpackOpen) && (player.jetpackFuel || 0) > 0);
    jp.visible = active;
    if (!active) return;

    const nowSec = performance.now() * 0.001;
    const flames = jp.userData?.flames || [];
    for (let i = 0; i < flames.length; i++) {
      const f = flames[i];
      if (!f) continue;
      const wave = Math.sin(nowSec * 38 + i * 2.1 + (player.id || 0));
      const flickerY = Math.max(0.6, 1.15 + wave * 0.42);
      const flickerXZ = Math.max(0.75, 1.05 - wave * 0.2);
      f.scale.set(flickerXZ, flickerY, flickerXZ);
    }
    const puffs = jp.userData?.smokePuffs || [];
    for (let i = 0; i < puffs.length; i++) {
      const s = puffs[i];
      if (!s) continue;
      const phase = (nowSec * 3.4 + i * 0.34 + (player.id || 0) * 0.17) % 1.0;
      s.position.y = -0.82 - phase * 0.85;
      s.position.x = (i === 0 ? -0.15 : (i === 1 ? 0.15 : 0.0)) + Math.sin(nowSec * 10 + i * 2.0) * 0.11 * phase;
      s.position.z = -0.06 - phase * 0.32;
      s.scale.setScalar(0.6 + phase * 1.45);
      if (s.material) {
        s.material.opacity = Math.max(0.12, 0.78 * (1.0 - phase * 0.72));
      }
    }
  }

  function cancelJetpackForPlayer(player, reason = 'Jetpack cancelled') {
    if (!player) return false;
    const wasActive = !!player.jetpackActive;
    player.jetpackActive = false;
    syncJetpackVisuals(player);
    if (wasActive && (player.id < 2 || state.playerCount <= 2)) {
      window.UIEngine?.showPlayerToast?.(player.id, reason);
    }
    return wasActive;
  }

  function toggleJetpackOnFire(player) {
    if (!player) return false;
    if (typeof player.jetpackFuel !== 'number') player.jetpackFuel = 100;
    if (typeof player.jetpackMaxFuel !== 'number') player.jetpackMaxFuel = 100;

    if (player.jetpackActive) {
      return cancelJetpackForPlayer(player, 'Jetpack turned off');
    }

    if (player.grounded) {
      player.jetpackActive = false;
      syncJetpackVisuals(player);
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Jump first to activate Jetpack!');
      }
      return false;
    }

    if (player.jetpackFuel <= 0.1) {
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Jetpack out of fuel! Stand on ground to recharge.');
      }
      return false;
    }

    player.jetpackActive = true;
    if (player.vel && player.vel.y < -1.35) {
      player.vel.y = -1.35;
    }
    window.SoundEngine?.playUseWeapon?.();
    syncJetpackVisuals(player);
    if (player.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Jetpack active! Jump to boost • Circle to cancel');
    }
    return true;
  }

  function updateJetpackFuelAndMotion(player, dt, wantJump = false, jumpJustPressed = false) {
    if (!player) return;
    player.jetpackMaxFuel = 100;
    if (typeof player.jetpackFuel !== 'number') player.jetpackFuel = 100;

    const equippedItem = getEquippedItemForPlayer(player);
    const hasJetpackEquipped = equippedItem?.id === 'jetpack';
    const isJetpackEnabled = !!(hasJetpackEquipped && (player.jetpackActive || player.jetpackOpen));

    // Only recharge at 10 fuel/sec when jetpack is disabled/closed
    if (!isJetpackEnabled) {
      player.jetpackActive = false;
      player.jetpackOpen = false;
      player.jetpackFuel = Math.min(player.jetpackMaxFuel, player.jetpackFuel + 10 * dt);
      syncJetpackVisuals(player, dt);
      return;
    }

    // Jetpack is active: consume 10 fuel/sec whilst ascending (holding jump), or 5 fuel/sec whilst active
    const ascending = !!(wantJump && player.jetpackFuel > 0);
    if (ascending) {
      player.jetpackUsedSinceAirborne = true;
      player.grounded = false;
      player.vel.y = 7;
      player.jetpackFuel = Math.max(0, player.jetpackFuel - 10 * dt);
      if (jumpJustPressed) {
        window.SoundEngine?.playJump?.(false);
      }
    } else {
      player.jetpackFuel = Math.max(0, player.jetpackFuel - 5 * dt);
      player.jetpackUsedSinceAirborne = true;
      if (player.vel.y > 0) {
        player.vel.y = Math.max(-2, player.vel.y - 28 * dt);
      } else {
        player.vel.y = Math.max(-2, player.vel.y - 10 * dt);
      }
    }

    if (player.jetpackFuel <= 0) {
      player.jetpackFuel = 0;
      player.jetpackActive = false;
      player.jetpackOpen = false;
      syncJetpackVisuals(player, dt);
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Jetpack out of fuel — falling!');
      }
      return;
    }

    syncJetpackVisuals(player, dt);
  }

 function applyShieldPitchOrientation(player, sh, isFpsShieldView) {
    if (!sh) return;
    const basePos = sh.userData?.basePos || new THREE.Vector3(0, 0.90, 0.74);
    const halfShieldHeight = 0.90;
    if (isFpsShieldView) {
      const pitch = typeof player?.pitch === 'number' ? Math.max(-1.38, Math.min(1.38, player.pitch)) : 0;
      const dist = 0.88;
      const minCenterYForBottom = halfShieldHeight * Math.abs(Math.cos(pitch));
      const rawCenterY = 0.96 + Math.sin(pitch) * dist * 0.65;
      sh.position.set(
        0,
        Math.max(minCenterYForBottom, rawCenterY),
        Math.max(0.45, Math.cos(pitch) * dist)
      );
      sh.rotation.order = 'YXZ';
      sh.rotation.y = 0;
      sh.rotation.x = -pitch;
      sh.rotation.z = 0;
    } else {
      sh.position.copy(basePos);
      sh.rotation.order = 'YXZ';
      sh.rotation.set(0, 0, 0);
    }
  }

 function syncShieldVisual(player) {
    if (!player) return;
    if (isInActiveEditMode()) player.shieldActive = false;   // the shield is never shown in edit mode
    const active = !!player.shieldActive;
    const isFpsShieldView = !!(active && state.cameraMode === 'fps');
    const sh = player.rig?.shieldGroup;
    if (sh) {
      window.CharacterEngine?.applyShieldSkin?.(sh, player);
      sh.visible = active;
      applyShieldPitchOrientation(player, sh, isFpsShieldView);
    }
    if (player.rig?.root && typeof player.yaw === 'number') {
      player.rig.root.rotation.y = player.yaw;
    }
    if (window.CharacterEngine?.setPlayerShieldFpsTransparency) {
      window.CharacterEngine.setPlayerShieldFpsTransparency(player, active && isFpsShieldView);
    }
    if (player.id === 0 && window.CharacterEngine?.setFpsShieldVisible) {
      window.CharacterEngine.setFpsShieldVisible(false);
    }
  }

  function reflectProjectileOffShield(proj, targetP, hitPos) {
    if (!proj || !targetP || !proj.vel) return false;
    const yaw = typeof targetP.yaw === 'number' ? targetP.yaw : 0;
    // Shield faces forward along (sin(yaw), 0, cos(yaw))
    const shieldNormal = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).normalize();
    const speed = proj.vel.length();
    if (speed < 0.001) return false;

    const incomingDir = proj.vel.clone().normalize();
    // Check whether shield is facing toward the incoming projectile (incoming velocity points generally opposite to shield normal)
    const facingDot = incomingDir.dot(shieldNormal);
    if (facingDot > 0.15) {
      return false;
    }

    // Exact reflection R = D - 2(D·N)N
    const dDotN = incomingDir.dot(shieldNormal);
    const reflected = incomingDir.clone().sub(shieldNormal.clone().multiplyScalar(2 * dDotN));

    // Angle between shield normal and direction from shield toward incoming source
    const fromShieldDir = incomingDir.clone().negate();
    const angleDiff = Math.atan2(
      shieldNormal.x * fromShieldDir.z - shieldNormal.z * fromShieldDir.x,
      shieldNormal.x * fromShieldDir.x + shieldNormal.z * fromShieldDir.z
    );
    // Apply angle-based yaw deflection bias so tilting/rotating the shield steers the ricochet
    const steerAngle = angleDiff * 0.55;
    const cosS = Math.cos(steerAngle);
    const sinS = Math.sin(steerAngle);
    const rx = reflected.x * cosS - reflected.z * sinS;
    const rz = reflected.x * sinS + reflected.z * cosS;
    reflected.x = rx;
    reflected.z = rz;
    if (reflected.lengthSq() > 0.0001) {
      reflected.normalize();
    } else {
      reflected.copy(shieldNormal);
    }
    // Slight upward lift on arrows so bounced arrows fly cleanly
    if (proj.kind === 'bow' || proj.kind === 'trap_arrow') {
      reflected.y = Math.max(reflected.y + 0.14, 0.08);
      reflected.normalize();
    }

    proj.vel.copy(reflected.multiplyScalar(Math.max(16, speed * 1.1)));
    proj.ownerId = targetP.id;
    proj.shieldDeflectedBy = targetP.id;
    proj.shieldCooldown = 0.08;
    proj.life = Math.max(proj.life || 1.5, 2.2);

    if (hitPos && proj.mesh) {
      proj.mesh.position.copy(hitPos).addScaledVector(reflected, 0.35);
      proj.mesh.lookAt(proj.mesh.position.clone().add(proj.vel));
    }
    if (proj.kind === 'gun' || proj.kind === 'simple_gun' || proj.kind === 'sniper') {
      spawnBulletImpactEffect((hitPos || proj.mesh?.position || targetP.pos).clone(), 'surface');
    }
    window.SoundEngine?.playHit?.(false);
    if (targetP.id < 2 || state.playerCount <= 2) {
      window.UIEngine?.showPlayerToast?.(targetP.id, 'Shield Deflect!');
    }
    return true;
  }

  const EDIT_MODE_WEAPON_IDS = [
    'edit_block_gun',
    'edit_special_block_gun',
    'edit_mass_block_gun',
    'edit_obj_make',
    'edit_obj_break',
    'edit_obj_copy',
    'edit_obj_paste',
    'edit_path_gun'
  ];

  function isInActiveEditMode() {
    return state.screen === 'edit' && !state.isPreviewingEdit;
  }

  const PLAY_EXCLUDED_AFTER_SHIELD = new Set([
    'hat', 'tail', 'trap_slip', 'trap_stick', 'trap_hole', 'trap_clamp', 'trap_noose', 'place_coin', 'place_apple'
  ]);

  function getModeAllowedWeaponIds() {
    const allIds = Object.keys(GameConfig.ITEM_DEFS || {});
    if (isInActiveEditMode()) {
      return EDIT_MODE_WEAPON_IDS.filter(id => !!GameConfig.ITEM_DEFS[id]);
    }
    const shieldIdx = allIds.indexOf('shield');
    return allIds.filter((id, idx) => {
      const def = GameConfig.ITEM_DEFS[id];
      if (!def || def.editOnly) return false;
      if (PLAY_EXCLUDED_AFTER_SHIELD.has(id)) return false;
      if (shieldIdx >= 0 && idx > shieldIdx) return false;
      return true;
    });
  }

  function syncPlayerWeaponsForCurrentMode(player) {
    if (!player) return;
    const allowed = getModeAllowedWeaponIds();
    if (allowed.length === 0) return;
    const prevItemId = Array.isArray(player.inventory) ? player.inventory[player.selectedSlotIndex || 0] : null;
    player.inventory = window.WeaponEngine ? WeaponEngine.filterForPlayer(player, allowed) : [...allowed];
    if (player.stash && player.stash.size) player.inventory = player.inventory.filter(id => !player.stash.has(id));   // weapons put into a chest / sold
    const nextIdx = prevItemId ? player.inventory.indexOf(prevItemId) : -1;
    player.selectedSlotIndex = nextIdx >= 0 ? nextIdx : 0;
  }

  function syncAllPlayersWeaponsForCurrentMode() {
    if (!Array.isArray(players)) return;
    for (const p of players) {
      syncPlayerWeaponsForCurrentMode(p);
    }
    window.UIEngine?.renderHotbar?.();
    window.UIEngine?.updateSplitScreenOverlays?.(true);
  }

  function getSelectedEditTileType(player) {
    return player?.editBlockType || state.editSelectedBlock || 'grass';
  }

  function getAimedWorldTile(player) {
    const pid = (player && typeof player.id === 'number') ? player.id : 0;
    const aimed = window.InputEngine?.getAimedBlockForPlayer?.(pid) || (pid === 0 ? window.InputEngine?.getAimedBlock?.() : null);
    if (aimed) return aimed;
    if (!player?.pos) return null;
    const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
    const gx = Math.round(player.pos.x + Math.sin(yaw) * 2.0);
    const gy = Math.max(0, Math.round(player.pos.y));
    const gz = Math.round(player.pos.z + Math.cos(yaw) * 2.0);
    return getBlock(gx, gy, gz) ? { x: gx, y: gy, z: gz } : null;
  }

  function getAimedFaceCreatePos(player) {
    const pid = (player && typeof player.id === 'number') ? player.id : 0;
    const placePos = window.InputEngine?.getAimedPlacePositionForPlayer?.(pid) || (pid === 0 ? window.InputEngine?.getAimedPlacePosition?.() : null);
    if (placePos) return placePos;
    const aimed = getAimedWorldTile(player);
    if (aimed) {
      const above = { x: aimed.x, y: aimed.y + 1, z: aimed.z };
      if (!getBlock(above.x, above.y, above.z)) return above;
    }
    if (!player?.pos) return null;
    const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
    return {
      x: Math.round(player.pos.x + Math.sin(yaw) * 2.0),
      y: Math.max(0, Math.round(player.pos.y)),
      z: Math.round(player.pos.z + Math.cos(yaw) * 2.0)
    };
  }


  const STANDARD_TILE_TYPES = new Set([
    'grass', 'dirt', 'stone', 'cobble', 'sand', 'snow', 'ice', 'wood', 'plank',
    'brick', 'glass', 'water', 'lava', 'leaf', 'leaves', 'log', 'tile', 'floor', 'wall', 'roof'
  ]);

  function isSpecialBlockType(t, entry = null) {
    if (entry && entry.isBatched === false) return true;
    if (!t) return false;
    const def = GameConfig?.BLOCK_DEFS?.[t];
    if (def?.category === 'special' || def?.category === 'prop' || def?.category === 'furniture' || def?.category === 'interactive') {
      return true;
    }
    if (STANDARD_TILE_TYPES.has(t)) return false;
    if (def?.category === 'tile' || def?.category === 'terrain' || def?.category === 'block') {
      return false;
    }
    return true;
  }

  function applySpecialMeshWireframeMode(rootObj, useWireframe) {
    if (!rootObj) return;
    rootObj.traverse(child => {
      if (!child.isMesh || !child.material) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat, idx) => {
        if (!mat) return;
        if (!child.userData._specialOrigMat) child.userData._specialOrigMat = [];
        if (!child.userData._specialOrigMat[idx]) {
          child.userData._specialOrigMat[idx] = {
            wireframe: !!mat.wireframe,
            transparent: !!mat.transparent,
            opacity: typeof mat.opacity === 'number' ? mat.opacity : 1,
            depthWrite: mat.depthWrite !== false
          };
        }
        const orig = child.userData._specialOrigMat[idx];
        if (useWireframe) {
          mat.wireframe = true;
          mat.transparent = true;
          mat.opacity = 0.2;
          mat.depthWrite = false;
        } else {
          mat.wireframe = orig.wireframe;
          mat.transparent = orig.transparent;
          mat.opacity = orig.opacity;
          mat.depthWrite = orig.depthWrite;
        }
        mat.needsUpdate = true;
      });
    });
  }

  function syncSpecialObjectsVisibilityInEditMode() {
    const dimSpecial = isInActiveEditMode() && (state.editSpecialObjectsVisible === false);
    for (const car of driveableCars) {
      const cObj = car?.group || car?.mesh;
      if (cObj) applySpecialMeshWireframeMode(cObj, dimSpecial);
    }
    for (const sw of swingProps) {
      if (sw?.group) applySpecialMeshWireframeMode(sw.group, dimSpecial);
    }
    for (const sl of slideProps) {
      if (sl?.group) applySpecialMeshWireframeMode(sl.group, dimSpecial);
    }
    for (const c of collectibles) {
      if (c?.mesh) applySpecialMeshWireframeMode(c.mesh, dimSpecial);
    }
  }

  function tagSpecialMeshesForRaycast() {
    for (const car of driveableCars) {
      const cObj = car?.group || car?.mesh;
      if (cObj) {
        cObj.traverse(child => {
          if (child.isMesh) {
            child.userData = child.userData || {};
            child.userData.specialRef = { kind: 'car', car };
          }
        });
      }
    }
    for (const sw of swingProps) {
      if (sw?.group) {
        sw.group.traverse(child => {
          if (child.isMesh) {
            child.userData = child.userData || {};
            child.userData.specialRef = { kind: 'swing', swing: sw };
          }
        });
      }
    }
    for (const sl of slideProps) {
      if (sl?.group) {
        sl.group.traverse(child => {
          if (child.isMesh) {
            child.userData = child.userData || {};
            child.userData.specialRef = { kind: 'slide', slide: sl };
          }
        });
      }
    }
    for (const col of collectibles) {
      if (col?.mesh) {
        col.mesh.traverse(child => {
          if (child.isMesh) {
            child.userData = child.userData || {};
            child.userData.specialRef = { kind: 'collectible', collectible: col };
          }
        });
      }
    }
  }

  function getSpecialRayCastTargets() {
    tagSpecialMeshesForRaycast();
    const out = [];
    for (const car of driveableCars) {
      const cObj = car?.group || car?.mesh;
      if (cObj && cObj.visible !== false) out.push(cObj);
    }
    for (const sw of swingProps) {
      if (sw?.group && sw.group.visible !== false) out.push(sw.group);
    }
    for (const sl of slideProps) {
      if (sl?.group && sl.group.visible !== false) out.push(sl.group);
    }
    for (const col of collectibles) {
      if (col?.mesh && col.mesh.visible !== false) out.push(col.mesh);
    }
    return out;
  }

  function findAimedSpecialObject(player) {
    const hitObj = window.InputEngine?.getAimedIntersection?.()?.object || null;
    if (hitObj) {
      let cur = hitObj;
      while (cur) {
        if (cur.userData?.specialRef) {
          const ref = cur.userData.specialRef;
          if (ref.kind === 'car' && driveableCars.includes(ref.car)) {
            return { kind: 'car', car: ref.car };
          }
          if (ref.kind === 'swing' && swingProps.includes(ref.swing)) {
            return { kind: 'swing', swing: ref.swing };
          }
          if (ref.kind === 'slide' && slideProps.includes(ref.slide)) {
            return { kind: 'slide', slide: ref.slide };
          }
          if (ref.kind === 'collectible' && collectibles.includes(ref.collectible)) {
            return { kind: 'collectible', collectible: ref.collectible };
          }
        }
        cur = cur.parent;
      }
    }
    if (player?.pos) {
      const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      let bestCandidate = null;
      let bestDist = 4.5;
      const considerEntity = (posVec, maxD, maxDy, closeD, payload) => {
        if (!posVec) return;
        const dx = posVec.x - player.pos.x;
        const dz = posVec.z - player.pos.z;
        const d = Math.hypot(dx, dz);
        const dy = Math.abs((posVec.y || 0) - player.pos.y);
        if (d <= Math.min(maxD, bestDist) && dy <= maxDy) {
          const dot = d > 0.001 ? (dx * fx + dz * fz) / d : 1;
          if (dot >= 0.25 || d < closeD) {
            bestDist = d;
            bestCandidate = payload;
          }
        }
      };
      for (const car of driveableCars) {
        considerEntity(car?.pos, 4.5, 3.2, 1.8, { kind: 'car', car });
      }
      for (const sw of swingProps) {
        considerEntity(sw?.pos, 4.5, 3.5, 1.8, { kind: 'swing', swing: sw });
      }
      for (const sl of slideProps) {
        considerEntity(sl?.pos, 4.5, 3.5, 1.8, { kind: 'slide', slide: sl });
      }
      for (const col of collectibles) {
        considerEntity(col?.pos, 3.8, 2.6, 1.4, { kind: 'collectible', collectible: col });
      }
      if (bestCandidate) return bestCandidate;
    }
    return null;
  }

  function resolveSpecialTargetObject(player) {
    let target = findAimedSpecialObject(player);
    if (!target && player?.pos) {
      let bestDist = 8.0;
      for (const c of (driveableCars || [])) {
        if (!c?.pos) continue;
        const d = c.pos.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'car', car: c }; }
      }
      for (const sw of (swingProps || [])) {
        const p = sw?.group?.position;
        if (!p) continue;
        const d = p.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'swing', swing: sw }; }
      }
      for (const sl of (slideProps || [])) {
        const p = sl?.group?.position;
        if (!p) continue;
        const d = p.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'slide', slide: sl }; }
      }
      for (const col of (collectibles || [])) {
        const p = col?.mesh?.position;
        if (!p) continue;
        const d = p.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'collectible', collectible: col }; }
      }
    }
    return target;
  }

  function handleSpecialEditGunAction(player, itemId, deltaDeg = -15, deltaScale = -0.15) {
    const target = resolveSpecialTargetObject(player);
    if (!target) {
      window.UIEngine?.showToast?.('Aim at a special object (car, swing, slide, coin, apple)');
      return true;
    }
    const selectedType = getSelectedEditTileType(player);

    if (itemId === 'edit_special_rotate_gun') {
      const rad = (deltaDeg * Math.PI) / 180;
      if (target.kind === 'car') {
        target.car.yaw = (target.car.yaw || 0) + rad;
        const cObj = target.car.group || target.car.mesh;
        if (cObj) cObj.rotation.y = target.car.yaw;
      } else if (target.kind === 'swing' && target.swing?.group) {
        target.swing.yaw = (target.swing.yaw || 0) + rad;
        target.swing.group.rotation.y = target.swing.yaw;
      } else if (target.kind === 'slide' && target.slide?.group) {
        target.slide.yaw = (target.slide.yaw || 0) + rad;
        target.slide.group.rotation.y = target.slide.yaw;
      } else if (target.kind === 'collectible' && target.collectible.mesh) {
        target.collectible.mesh.rotation.y = (target.collectible.mesh.rotation.y || 0) + rad;
      }
      window.SoundEngine?.playUseWeapon?.();
      return true;
    }

    if (itemId === 'edit_special_scale_gun') {
      if (target.kind === 'car') {
        const nextSc = Math.max(0.4, Math.min(2.5, Number(((target.car.scale || 1.0) + deltaScale).toFixed(2))));
        target.car.scale = nextSc;
        const cObj = target.car.group || target.car.mesh;
        if (cObj) cObj.scale.setScalar(nextSc);
      } else if (target.kind === 'swing' && target.swing?.group) {
        const nextSc = Math.max(0.4, Math.min(2.5, Number(((target.swing.scale || 1.0) + deltaScale).toFixed(2))));
        target.swing.scale = nextSc;
        target.swing.group.scale.setScalar(nextSc);
      } else if (target.kind === 'slide' && target.slide?.group) {
        const nextSc = Math.max(0.4, Math.min(2.5, Number(((target.slide.scale || 1.0) + deltaScale).toFixed(2))));
        target.slide.scale = nextSc;
        target.slide.group.scale.setScalar(nextSc);
      } else if (target.kind === 'collectible' && target.collectible.mesh) {
        const curSc = target.collectible.scale || 1.0;
        const nextSc = Math.max(0.35, Math.min(2.5, Number((curSc + deltaScale).toFixed(2))));
        target.collectible.scale = nextSc;
        target.collectible.mesh.scale.setScalar(nextSc);
      }
      window.SoundEngine?.playUseWeapon?.();
      return true;
    }

    if (itemId === 'edit_special_replace_gun') {
      const isCarReplacement = (selectedType === 'spawn_car_red' || selectedType === 'spawn_car_amber');

      const spawnDriveableCarAt = (posVec, yawVal, scaleVal, slotVal, useAmber) => {
        if (!scene || !posVec) return;
        const built = createCarMesh(useAmber ? 0xf59e0b : 0xe11d48, useAmber ? 0xa78bfa : 0x38bdf8);
        built.group.position.set(posVec.x, posVec.y, posVec.z);
        built.group.rotation.y = yawVal || 0;
        built.group.scale.setScalar(scaleVal || 1.0);
        scene.add(built.group);
        driveableCars.push({
          id: nextCarId++,
          slot: slotVal ?? 0,
          isCustomPlaced: true,
          spawnPos: posVec.clone(),
          pos: posVec.clone(),
          vel: new THREE.Vector3(),
          speed: 0,
          maxSpeed: 19.5,
          accel: 14.0,
          brakeDecel: 26.0,
          coastDecel: 5.5,
          yaw: yawVal || 0,
          steerAngle: 0,
          driverId: null,
          hitCooldowns: new Map(),
          group: built.group,
          mesh: built.group,
          wheels: built.wheels,
          promptSprite: built.promptSprite,
          scale: scaleVal || 1.0
        });
      };

      if (target.kind === 'car') {
        const cObj = target.car.group || target.car.mesh;
        const idx = driveableCars.indexOf(target.car);
        if (idx >= 0) {
          if (cObj?.parent) cObj.parent.remove(cObj);
          if (target.car.promptSprite?.parent) target.car.promptSprite.parent.remove(target.car.promptSprite);
          driveableCars.splice(idx, 1);
        }
        if (selectedType === 'collect_coin' || selectedType === 'collect_apple') {
          const cType = selectedType === 'collect_coin' ? 'coin' : 'apple';
          spawnCollectible(cType, target.car.pos.x, target.car.pos.y + 0.5, target.car.pos.z);
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced car with ${cType}`);
        } else if (selectedType === 'spawn_swing') {
          addSwingAt(target.car.pos.x, target.car.pos.z, target.car.pos.y);
          window.UIEngine?.showPlayerToast?.(player.id, 'Replaced car with swing set');
        } else if (selectedType === 'spawn_slide') {
          addSlideAt(target.car.pos.x, target.car.pos.z, target.car.pos.y);
          window.UIEngine?.showPlayerToast?.(player.id, 'Replaced car with slide');
        } else if (isCarReplacement) {
          spawnDriveableCarAt(
            target.car.pos.clone(),
            target.car.yaw || 0,
            target.car.scale || 1.0,
            target.car.slot ?? 0,
            selectedType === 'spawn_car_amber'
          );
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced car with ${selectedType === 'spawn_car_amber' ? 'Amber Car' : 'Crimson Car'}`);
        } else if (selectedType) {
          setBlock(Math.round(target.car.pos.x), Math.max(0, Math.round(target.car.pos.y)), Math.round(target.car.pos.z), selectedType, true);
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced car with ${selectedType}`);
        }
      } else if (target.kind === 'swing') {
        const swPos = target.swing.pos.clone();
        const swYaw = target.swing.yaw || 0;
        const swScale = target.swing.scale || 1.0;
        if (target.swing.group?.parent) target.swing.group.parent.remove(target.swing.group);
        if (target.swing.group && scene) scene.remove(target.swing.group);
        if (target.swing.pivotGroup?.parent) target.swing.pivotGroup.parent.remove(target.swing.pivotGroup);
        if (target.swing.promptSprite?.parent) target.swing.promptSprite.parent.remove(target.swing.promptSprite);
        const idx = swingProps.indexOf(target.swing);
        if (idx >= 0) swingProps.splice(idx, 1);
        if (isCarReplacement) {
          spawnDriveableCarAt(swPos, swYaw, swScale, 0, selectedType === 'spawn_car_amber');
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced swing set with ${selectedType === 'spawn_car_amber' ? 'Amber Car' : 'Crimson Car'}`);
        } else if (selectedType === 'spawn_slide') {
          addSlideAt(swPos.x, swPos.z, swPos.y);
          window.UIEngine?.showPlayerToast?.(player.id, 'Replaced swing set with slide');
        } else if (selectedType === 'collect_coin' || selectedType === 'collect_apple') {
          spawnCollectible(selectedType === 'collect_coin' ? 'coin' : 'apple', swPos.x, swPos.y + 0.5, swPos.z);
          window.UIEngine?.showPlayerToast?.(player.id, 'Replaced swing set with collectible');
        } else if (selectedType) {
          setBlock(Math.round(swPos.x), Math.max(0, Math.round(swPos.y)), Math.round(swPos.z), selectedType, true);
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced swing set with ${selectedType}`);
        }
      } else if (target.kind === 'slide') {
        const slObj = target.slide;
        const slPos = slObj.pos.clone();
        const slYaw = typeof slObj.yaw === 'number' ? slObj.yaw : (slObj.group ? slObj.group.rotation.y : 0);
        const slScale = typeof slObj.scale === 'number' ? slObj.scale : (slObj.group ? slObj.group.scale.x : 1.0);
        if (slObj.group) {
          slObj.group.visible = false;
          if (slObj.group.parent) slObj.group.parent.remove(slObj.group);
          if (scene) scene.remove(slObj.group);
        }
        if (slObj.promptSprite) {
          slObj.promptSprite.visible = false;
          if (slObj.promptSprite.parent) slObj.promptSprite.parent.remove(slObj.promptSprite);
          if (scene) scene.remove(slObj.promptSprite);
        }
        for (let i = slideProps.length - 1; i >= 0; i--) {
          if (slideProps[i] === slObj || (slObj.id !== undefined && slideProps[i]?.id === slObj.id)) {
            slideProps.splice(i, 1);
          }
        }
        if (isCarReplacement) {
          spawnDriveableCarAt(slPos, slYaw, slScale, 0, selectedType === 'spawn_car_amber');
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced slide with ${selectedType === 'spawn_car_amber' ? 'Amber Car' : 'Crimson Car'}`);
        } else if (selectedType === 'spawn_swing') {
          const swNew = addSwingAt(slPos.x, slPos.z, slPos.y);
          if (swNew) {
            swNew.yaw = slYaw;
            swNew.scale = slScale;
            if (swNew.group) {
              swNew.group.rotation.y = slYaw;
              swNew.group.scale.setScalar(slScale);
            }
          }
          window.UIEngine?.showPlayerToast?.(player.id, 'Replaced slide with swing set');
        } else if (selectedType === 'collect_coin' || selectedType === 'collect_apple') {
          spawnCollectible(selectedType === 'collect_coin' ? 'coin' : 'apple', slPos.x, slPos.y + 0.5, slPos.z);
          window.UIEngine?.showPlayerToast?.(player.id, 'Replaced slide with collectible');
        } else if (selectedType) {
          setBlock(Math.round(slPos.x), Math.max(0, Math.round(slPos.y)), Math.round(slPos.z), selectedType, true);
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced slide with ${selectedType}`);
        }
      } else if (target.kind === 'collectible') {
        const cPos = target.collectible.pos.clone();
        const cYaw = target.collectible.mesh?.rotation?.y || 0;
        const cScale = target.collectible.scale || 1.0;
        if (isCarReplacement) {
          const idx = collectibles.indexOf(target.collectible);
          if (idx >= 0) {
            if (target.collectible.mesh?.parent) target.collectible.mesh.parent.remove(target.collectible.mesh);
            collectibles.splice(idx, 1);
          }
          spawnDriveableCarAt(cPos, cYaw, cScale, 0, selectedType === 'spawn_car_amber');
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced collectible with ${selectedType === 'spawn_car_amber' ? 'Amber Car' : 'Crimson Car'}`);
        } else if (selectedType === 'collect_coin' || selectedType === 'collect_apple') {
          target.collectible.type = selectedType === 'collect_coin' ? 'coin' : 'apple';
          window.UIEngine?.showPlayerToast?.(player.id, `Swapped collectible to ${target.collectible.type}`);
        } else {
          const idx = collectibles.indexOf(target.collectible);
          if (idx >= 0) {
            if (target.collectible.mesh?.parent) target.collectible.mesh.parent.remove(target.collectible.mesh);
            collectibles.splice(idx, 1);
          }
          setBlock(Math.round(cPos.x), Math.max(0, Math.round(cPos.y)), Math.round(cPos.z), selectedType, true);
          window.UIEngine?.showPlayerToast?.(player.id, `Replaced collectible with ${selectedType}`);
        }
      }
      window.SoundEngine?.playUseWeapon?.();
      return true;
    }

    return false;
  }

  function resolveEditTargetBlock(player) {
    const aimed = getAimedWorldTile(player);
    if (aimed && getBlock(aimed.x, aimed.y, aimed.z)) return aimed;
    const placePos = getAimedFaceCreatePos(player);
    if (placePos) {
      for (const dy of [0, -1, 1]) {
        if (getBlock(placePos.x, placePos.y + dy, placePos.z)) {
          return { x: placePos.x, y: placePos.y + dy, z: placePos.z };
        }
      }
    }
    if (player?.pos) {
      const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
      const fx = Math.round(player.pos.x + Math.sin(yaw) * 2.0);
      const fz = Math.round(player.pos.z + Math.cos(yaw) * 2.0);
      for (const dy of [-1, 0, 1]) {
        if (getBlock(fx, Math.round(player.pos.y) + dy, fz)) {
          return { x: fx, y: Math.round(player.pos.y) + dy, z: fz };
        }
      }
    }
    return aimed || null;
  }

  function spawnSpecialTileAtPos(player, tileType, targetPos) {
    if (!targetPos) return false;
    if (tileType === 'spawn_car_red' || tileType === 'spawn_car_amber') {
      const useAmber = tileType === 'spawn_car_amber';
      const built = createCarMesh(useAmber ? 0xf59e0b : 0xe11d48, useAmber ? 0xa78bfa : 0x38bdf8);
      const posVec = new THREE.Vector3(targetPos.x, targetPos.y, targetPos.z);
      built.group.position.set(posVec.x, posVec.y, posVec.z);
      built.group.rotation.y = player.yaw || 0;
      scene.add(built.group);
      driveableCars.push({
        id: nextCarId++,
        slot: useAmber ? 1 : 0,
        variant: useAmber ? 'amber' : 'red',
        isCustomPlaced: true,
        spawnPos: posVec.clone(),
        pos: posVec.clone(),
        vel: new THREE.Vector3(),
        speed: 0,
        maxSpeed: 19.5,
        accel: 14.0,
        brakeDecel: 26.0,
        coastDecel: 5.5,
        yaw: player.yaw || 0,
        steerAngle: 0,
        driverId: null,
        hitCooldowns: new Map(),
        group: built.group,
        mesh: built.group,
        wheels: built.wheels,
        promptSprite: built.promptSprite,
        scale: 1.0
      });
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Created ${useAmber ? 'Amber Car' : 'Crimson Car'}`);
      return true;
    }
    if (tileType === 'spawn_slide') {
      const sl = addSlideAt(targetPos.x, targetPos.z, targetPos.y);
      if (sl && sl.group) {
        sl.yaw = player.yaw || 0;
        sl.group.rotation.y = sl.yaw;
      }
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, 'Created Slide');
      return true;
    }
    if (tileType === 'spawn_swing') {
      const sw = addSwingAt(targetPos.x, targetPos.z, targetPos.y);
      if (sw && sw.group) {
        sw.yaw = player.yaw || 0;
        sw.group.rotation.y = sw.yaw;
      }
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, 'Created Swing');
      return true;
    }
    if (tileType === 'collect_coin' || tileType === 'collect_apple') {
      const cType = tileType === 'collect_coin' ? 'coin' : 'apple';
      spawnCollectible(cType, targetPos.x, targetPos.y + 0.5, targetPos.z);
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Created ${cType}`);
      return true;
    }
    if (tileType && tileType.startsWith('animal_')) {
      const kind = tileType.replace('animal_', '');
      const bx = Math.round(targetPos.x);
      const bz = Math.round(targetPos.z);
      spawnAnimal(kind, [
        { x: bx, z: bz },
        { x: bx + 3, z: bz },
        { x: bx + 3, z: bz + 3 },
        { x: bx, z: bz + 3 }
      ]);
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Created ${kind}`);
      return true;
    }
    if (tileType && tileType.startsWith('drop_')) {
      spawnDroppedMaterial(tileType.replace('drop_', ''), targetPos.x, targetPos.y, targetPos.z);
      window.SoundEngine?.playUseWeapon?.();
      return true;
    }
    if (tileType && tileType.startsWith('trap_')) {
      placeTrapInWorld(tileType.replace('trap_', ''), targetPos.x, Math.max(0, targetPos.y - 1), targetPos.z, player?.id ?? 0);
      window.SoundEngine?.playUseWeapon?.();
      return true;
    }
    window.UIEngine?.showPlayerToast?.(player.id, 'Select a special tile (Car, Slide, Swing, Coin, Apple, Animal)');
    return true;
  }

  function deleteAimedSpecialObject(player) {
    if (!player || !isInActiveEditMode()) return false;
    let target = findAimedSpecialObject(player);
    if (!target && player.pos) {
      let bestDist = 8.0;
      for (const c of (driveableCars || [])) {
        if (!c?.pos) continue;
        const d = c.pos.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'car', car: c }; }
      }
      for (const sw of (swingProps || [])) {
        const p = sw?.group?.position;
        if (!p) continue;
        const d = p.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'swing', swing: sw }; }
      }
      for (const sl of (slideProps || [])) {
        const p = sl?.group?.position;
        if (!p) continue;
        const d = p.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'slide', slide: sl }; }
      }
      for (const col of (collectibles || [])) {
        const p = col?.mesh?.position;
        if (!p) continue;
        const d = p.distanceTo(player.pos);
        if (d < bestDist) { bestDist = d; target = { kind: 'collectible', collectible: col }; }
      }
    }
    if (!target) {
      window.UIEngine?.showPlayerToast?.(player.id, 'No special object in range to delete');
      return false;
    }
    if (target.kind === 'car') {
      const idx = driveableCars.indexOf(target.car);
      if (idx >= 0) {
        const cObj = target.car.group || target.car.mesh;
        if (cObj?.parent) cObj.parent.remove(cObj);
        if (target.car.promptSprite?.parent) target.car.promptSprite.parent.remove(target.car.promptSprite);
        driveableCars.splice(idx, 1);
      }
    } else if (target.kind === 'swing') {
      const idx = swingProps.indexOf(target.swing);
      if (idx >= 0) {
        if (target.swing.group?.parent) target.swing.group.parent.remove(target.swing.group);
        if (target.swing.pivotGroup?.parent) target.swing.pivotGroup.parent.remove(target.swing.pivotGroup);
        if (target.swing.promptSprite?.parent) target.swing.promptSprite.parent.remove(target.swing.promptSprite);
        swingProps.splice(idx, 1);
      }
    } else if (target.kind === 'slide') {
      const idx = slideProps.indexOf(target.slide);
      if (idx >= 0) {
        if (target.slide.group?.parent) target.slide.group.parent.remove(target.slide.group);
        if (target.slide.promptSprite?.parent) target.slide.promptSprite.parent.remove(target.slide.promptSprite);
        slideProps.splice(idx, 1);
      }
    } else if (target.kind === 'collectible') {
      const idx = collectibles.indexOf(target.collectible);
      if (idx >= 0) {
        if (target.collectible.mesh?.parent) target.collectible.mesh.parent.remove(target.collectible.mesh);
        collectibles.splice(idx, 1);
      }
    }
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, `Deleted ${target.kind}`);
    return true;
  }

  function deleteAimedMoveBlockForPlayer(player) {
    if (!player || !isInActiveEditMode()) return false;
    const MOVING_TYPES = new Set(['moving_lr', 'moving_ud', 'moving_rot']);
    const aimed = (typeof getAimedWorldTile === 'function') ? getAimedWorldTile(player) : null;
    let targetMb = null;
    if (aimed) {
      const blk = (typeof getBlock === 'function') ? getBlock(aimed.x, aimed.y, aimed.z) : null;
      if (blk && MOVING_TYPES.has(blk.type)) {
        targetMb = blk;
      }
    }
    if (!targetMb && player.pos) {
      let bestDist = 4.5;
      for (const mb of (window.WorldEngine?.movingBlocks || [])) {
        if (!mb) continue;
        const mx = mb.motion?.curX ?? mb.x;
        const my = mb.motion?.curY ?? mb.y;
        const mz = mb.motion?.curZ ?? mb.z;
        const d = Math.hypot(mx - player.pos.x, mz - player.pos.z);
        if (d <= bestDist && Math.abs(my - player.pos.y) <= 3.5) {
          bestDist = d;
          targetMb = mb;
        }
      }
    }
    if (!targetMb) return false;
    removeBlock(targetMb.x, targetMb.y, targetMb.z, true);
    window.UIEngine?.showPlayerToast?.(player.id, `Deleted ${GameConfig.BLOCK_DEFS[targetMb.type]?.label || targetMb.type}`);
    return true;
  }

  function deleteSelectedOrAimedBlock(player) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    if (!targetTile) return false;
    removeBlock(targetTile.x, targetTile.y, targetTile.z, true);
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, `Deleted block (${targetTile.x}, ${targetTile.y}, ${targetTile.z})`);
    return true;
  }

  function rotateAimedBlockForPlayer(player, deltaDeg) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    if (!targetTile) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Aim at a block to rotate');
      return false;
    }
    const updated = window.WorldEngine?.rotateBlockByDegrees?.(targetTile.x, targetTile.y, targetTile.z, deltaDeg);
    window.SoundEngine?.playUseWeapon?.();
    if (updated) {
      window.UIEngine?.showPlayerToast?.(player.id, `Rotated block: ${updated.rotationDeg || 0}°`);
    }
    return true;
  }

  function scaleAimedBlockForPlayer(player, deltaScale) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    if (!targetTile) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Aim at a block to scale');
      return false;
    }
    const updated = window.WorldEngine?.scaleBlockByDelta?.(targetTile.x, targetTile.y, targetTile.z, deltaScale);
    window.SoundEngine?.playUseWeapon?.();
    if (updated) {
      window.UIEngine?.showPlayerToast?.(player.id, `Scaled block: ${(updated.tileScale || 1).toFixed(2)}x`);
    }
    return true;
  }

  function replaceAimedSingleBlock(player) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    const tileType = getSelectedEditTileType(player);
    if (!targetTile || !tileType) return false;
    const existing = getBlock(targetTile.x, targetTile.y, targetTile.z);
    const extraMeta = existing ? { rotationDeg: existing.rotationDeg || 0, tileScale: existing.tileScale || 1.0 } : null;
    setBlock(targetTile.x, targetTile.y, targetTile.z, tileType, true, existing?.facingDir || null, extraMeta);
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, `Replaced block with ${tileType}`);
    return true;
  }

  function toggleEditGunDragForPlayer(player, dragKind = 'block') {
    if (!player || !isInActiveEditMode()) return false;
    if (activeEditDrags.has(player.id)) {
      endEditDragForPlayer(player);
      return true;
    }
    if (player.id === 0 && state.cameraMode === 'fps') {
      window.InputEngine?.updateRaycastTarget?.(null);
    }
    return beginEditDragForPlayer(player, dragKind === 'special' ? 'edit_special_drag_gun' : 'edit_drag_gun');
  }

  function fillConnectedEmptyForPlayer(player) {
    if (!player || !isInActiveEditMode()) return false;
    const targetPos = getAimedFaceCreatePos(player);
    const tileType = getSelectedEditTileType(player);
    if (!targetPos || !tileType) return false;
    const count = window.WorldEngine?.fillConnectedEmptySpace?.(targetPos.x, targetPos.y, targetPos.z, tileType) || 0;
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, count > 0 ? `Filled ${count} connected empty tile(s)` : 'No empty connected space to fill');
    return true;
  }

  function massDeleteConnectedForPlayer(player) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    if (!targetTile) return false;
    const count = window.WorldEngine?.massDeleteConnectedTiles?.(targetTile.x, targetTile.y, targetTile.z) || 0;
    window.SoundEngine?.playUseWeapon?.();
    if (count > 0) {
      window.UIEngine?.showPlayerToast?.(player.id, `Mass deleted ${count} connected tile(s)`);
    }
    return true;
  }

  function massReplaceConnectedForPlayer(player) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    const tileType = getSelectedEditTileType(player);
    if (!targetTile || !tileType) return false;
    const count = window.WorldEngine?.replaceConnectedTiles?.(targetTile.x, targetTile.y, targetTile.z, tileType) || 0;
    window.SoundEngine?.playUseWeapon?.();
    if (count > 0) {
      window.UIEngine?.showPlayerToast?.(player.id, `Replaced ${count} connected tile(s)`);
    }
    return true;
  }

  function massSelectTileForPlayer(player) {
    if (!player || !isInActiveEditMode()) return false;
    const targetTile = resolveEditTargetBlock(player);
    if (!targetTile) return false;
    const res = window.WorldEngine?.toggleSelectTile?.(targetTile.x, targetTile.y, targetTile.z, player.id);
    window.SoundEngine?.playUseWeapon?.();
    if (res) {
      window.UIEngine?.showPlayerToast?.(
        player.id,
        res.selected ? `Selected tile (${res.count} selected)` : `Deselected tile (${res.count} selected)`
      );
    }
    return true;
  }

  function handleEditGunPrimaryAction(player, itemId) {
    if (!player || !isInActiveEditMode()) return false;
    const tileType = getSelectedEditTileType(player);

    if (itemId === 'edit_block_gun' || itemId === 'edit_create_gun' || itemId === 'edit_special_block_gun') {
      const targetPos = getAimedFaceCreatePos(player);
      if (!targetPos) return true;
      if (tileType && (
        tileType.startsWith('animal_') ||
        tileType === 'spawn_car_red' ||
        tileType === 'spawn_car_amber' ||
        tileType === 'spawn_swing' ||
        tileType === 'spawn_slide' ||
        tileType === 'collect_coin' ||
        tileType === 'collect_apple' ||
        tileType.startsWith('drop_') ||
        tileType.startsWith('trap_')
      )) {
        if (typeof placeSelectedEditItemAt === 'function') {
          const placed = placeSelectedEditItemAt(player, targetPos);
          if (placed) {
            window.SoundEngine?.playUseWeapon?.();
            return true;
          }
        }
        return spawnSpecialTileAtPos(player, tileType, targetPos);
      }
      setBlock(targetPos.x, targetPos.y, targetPos.z, tileType, true);
      if (typeof window.WorldEngine?.rebuildDirtyBatches === 'function') {
        window.WorldEngine.rebuildDirtyBatches();
      }
      window.SoundEngine?.playUseWeapon?.();
      return true;
    }

    if (itemId === 'edit_mass_block_gun') {
      return massReplaceConnectedForPlayer(player);
    }

    if (itemId === 'edit_obj_make' || itemId === 'edit_obj_break' || itemId === 'edit_obj_copy' || itemId === 'edit_obj_paste') {
      return addObjBuilderPointForPlayer(player, itemId);
    }

    if (itemId === 'edit_path_gun') {
      return togglePathDragForPlayer(player);
    }

    if (itemId === 'edit_delete_gun') {
      return deleteSelectedOrAimedBlock(player);
    }

    if (itemId === 'edit_rotate_gun') {
      return rotateAimedBlockForPlayer(player, -10);
    }

    if (itemId === 'edit_scale_gun') {
      return scaleAimedBlockForPlayer(player, -0.15);
    }

    if (itemId === 'edit_replace_gun') {
      return massReplaceConnectedForPlayer(player);
    }

    if (itemId === 'edit_mass_delete_gun') {
      return massDeleteConnectedForPlayer(player);
    }

    if (itemId === 'edit_mass_select_gun') {
      return massSelectTileForPlayer(player);
    }

    if (itemId === 'edit_special_rotate_gun' || itemId === 'edit_special_scale_gun' || itemId === 'edit_special_replace_gun') {
      return handleSpecialEditGunAction(player, itemId, -15, -0.15);
    }

    return false;
  }

  function rotateAimedTileLeft10(player) {
    const targetTile = getAimedWorldTile(player);
    if (!targetTile) return;
    window.WorldEngine?.rotateBlockByDegrees?.(targetTile.x, targetTile.y, targetTile.z, -10);
    window.SoundEngine?.playUseWeapon?.();
  }

  function rotateAimedTileRight10(player) {
    const targetTile = getAimedWorldTile(player);
    if (!targetTile) return;
    window.WorldEngine?.rotateBlockByDegrees?.(targetTile.x, targetTile.y, targetTile.z, 10);
    window.SoundEngine?.playUseWeapon?.();
  }

  function decreaseAimedTileScale(player) {
    const targetTile = getAimedWorldTile(player);
    if (!targetTile) return;
    window.WorldEngine?.scaleBlockByDelta?.(targetTile.x, targetTile.y, targetTile.z, -0.15);
    window.SoundEngine?.playUseWeapon?.();
  }

  function increaseAimedTileScale(player) {
    const targetTile = getAimedWorldTile(player);
    if (!targetTile) return;
    window.WorldEngine?.scaleBlockByDelta?.(targetTile.x, targetTile.y, targetTile.z, 0.15);
    window.SoundEngine?.playUseWeapon?.();
  }

  function resetMassSelectionForPlayer(player) {
    const pid = player && typeof player.id === 'number' ? player.id : 0;
    const cleared = window.WorldEngine?.resetSelectedTiles?.(pid) || 0;
    window.SoundEngine?.playUseWeapon?.();
    if (cleared > 0) {
      window.UIEngine?.showPlayerToast?.(pid, `Reset selection (${cleared} cleared)`);
    }
  }

  const activeEditDrags = new Map();

  function findNearestBlockForDrag(player, maxDist = 6.5) {
    if (!player || !player.pos || typeof blocksMap === 'undefined') return null;
    let best = null;
    let bestDist = maxDist;
    for (const b of blocksMap.values()) {
      if (!b) continue;
      const d = Math.hypot(b.x - player.pos.x, b.z - player.pos.z);
      if (d <= bestDist && Math.abs(b.y - player.pos.y) <= 4.0) {
        best = b;
        bestDist = d;
      }
    }
    return best;
  }

  function findNearestSpecialForDrag(player, maxDist = 8.0) {
    if (!player || !player.pos) return null;
    let best = null;
    let bestDist = maxDist;
    if (typeof driveableCars !== 'undefined' && Array.isArray(driveableCars)) {
      for (const c of driveableCars) {
        if (!c || !c.pos) continue;
        const d = Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z);
        if (d <= bestDist && Math.abs((c.pos.y || 0) - player.pos.y) <= 4.5) {
          best = { kind: 'car', car: c };
          bestDist = d;
        }
      }
    }
    if (typeof swingProps !== 'undefined' && Array.isArray(swingProps)) {
      for (const sw of swingProps) {
        if (!sw || !sw.pos) continue;
        const d = Math.hypot(sw.pos.x - player.pos.x, sw.pos.z - player.pos.z);
        if (d <= bestDist && Math.abs((sw.pos.y || 0) - player.pos.y) <= 4.5) {
          best = { kind: 'swing', swing: sw };
          bestDist = d;
        }
      }
    }
    if (typeof slideProps !== 'undefined' && Array.isArray(slideProps)) {
      for (const sl of slideProps) {
        if (!sl || !sl.pos) continue;
        const d = Math.hypot(sl.pos.x - player.pos.x, sl.pos.z - player.pos.z);
        if (d <= bestDist && Math.abs((sl.pos.y || 0) - player.pos.y) <= 4.5) {
          best = { kind: 'slide', slide: sl };
          bestDist = d;
        }
      }
    }
    if (typeof collectibles !== 'undefined' && Array.isArray(collectibles)) {
      for (const col of collectibles) {
        if (!col || !col.pos) continue;
        const d = Math.hypot(col.pos.x - player.pos.x, col.pos.z - player.pos.z);
        if (d <= bestDist && Math.abs((col.pos.y || 0) - player.pos.y) <= 4.5) {
          best = { kind: 'collectible', collectible: col };
          bestDist = d;
        }
      }
    }
    return best;
  }

  function createDragGhostMesh(blk) {
    if (!blk || typeof scene === 'undefined' || !scene) return null;
    const sc = typeof blk.tileScale === 'number' ? blk.tileScale : 1.0;
    const rotDeg = typeof blk.rotationDeg === 'number' ? blk.rotationDeg : 0;
    const rotRad = (rotDeg * Math.PI) / 180;
    const geo = new THREE.BoxGeometry(1.02 * sc, 1.02 * sc, 1.02 * sc);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: false,
      transparent: true,
      opacity: 0.55,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(blk.x, blk.y, blk.z);
    mesh.rotation.y = rotRad;
    scene.add(mesh);
    return mesh;
  }

  function removeDragGhostMesh(drag) {
    if (!drag || !drag.ghostMesh) return;
    if (typeof scene !== 'undefined' && scene) {
      scene.remove(drag.ghostMesh);
    }
    drag.ghostMesh.geometry?.dispose?.();
    drag.ghostMesh.material?.dispose?.();
    drag.ghostMesh = null;
  }

  function getSelectedFaceDestinationForBlockDrag(player, drag) {
    if (!player || !drag) return null;
    if (player.id === 0 && window.InputEngine) {
      window.InputEngine.updateRaycastTarget?.(null);
      const placePos = window.InputEngine.getAimedPlacePosition?.();
      if (placePos && Number.isFinite(placePos.x) && Number.isFinite(placePos.y) && Number.isFinite(placePos.z)) {
        return {
          x: Math.round(placePos.x),
          y: Math.max(0, Math.round(placePos.y)),
          z: Math.round(placePos.z)
        };
      }
      const aimedBlk = window.InputEngine.getAimedBlock?.();
      if (aimedBlk && Number.isFinite(aimedBlk.x) && Number.isFinite(aimedBlk.y) && Number.isFinite(aimedBlk.z)) {
        return {
          x: Math.round(aimedBlk.x),
          y: Math.max(0, Math.round(aimedBlk.y)),
          z: Math.round(aimedBlk.z)
        };
      }
    }
    const worldTile = getAimedWorldTile(player);
    if (worldTile && Number.isFinite(worldTile.x) && Number.isFinite(worldTile.y) && Number.isFinite(worldTile.z)) {
      return {
        x: Math.round(worldTile.x),
        y: Math.max(0, Math.round(worldTile.y)),
        z: Math.round(worldTile.z)
      };
    }
    if (typeof drag.targetX === 'number' && typeof drag.targetY === 'number' && typeof drag.targetZ === 'number') {
      return {
        x: Math.round(drag.targetX),
        y: Math.max(0, Math.round(drag.targetY)),
        z: Math.round(drag.targetZ)
      };
    }
    const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
    const dist = typeof drag.dist === 'number' ? drag.dist : 3.0;
    const offsetY = typeof drag.offsetY === 'number' ? drag.offsetY : 0;
    return {
      x: Math.round((player.pos?.x || 0) + Math.sin(yaw) * dist),
      y: Math.max(0, Math.round((player.pos?.y || 0) + offsetY)),
      z: Math.round((player.pos?.z || 0) + Math.cos(yaw) * dist)
    };
  }

  function hasActiveEditDragForPlayer(player) {
    if (!player) return false;
    return activeEditDrags.has(player.id);
  }

  function beginEditDragForPlayer(player, itemId) {
    if (!player || !isInActiveEditMode()) return false;
    if (itemId === 'edit_drag_gun') {
      if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget?.(null);
      const tile = getAimedWorldTile(player);
      const blk = tile ? getBlock(tile.x, tile.y, tile.z) : findNearestBlockForDrag(player);
      if (!blk) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Aim near a block to drag');
        return true;
      }
      const dx = blk.x - (player.pos?.x || 0);
      const dy = blk.y - (player.pos?.y || 0);
      const dz = blk.z - (player.pos?.z || 0);
      const dist = Math.max(1.5, Math.min(8.0, Math.hypot(dx, dz) || 3.0));
      const ghostMesh = createDragGhostMesh(blk);
      activeEditDrags.set(player.id, {
        kind: 'block',
        initialX: blk.x,
        initialY: blk.y,
        initialZ: blk.z,
        x: blk.x,
        y: blk.y,
        z: blk.z,
        targetX: blk.x,
        targetY: blk.y,
        targetZ: blk.z,
        dist,
        offsetY: Math.max(-2.0, Math.min(3.5, dy)),
        ghostMesh,
        lockedDrag: true,
        startedAtMs: performance.now()
      });
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, 'Dragging block — press fire again to release, Circle (O) to reset');
      return true;
    }

    if (itemId === 'edit_special_drag_gun') {
      if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget?.(null);
      const target = findAimedSpecialObject(player) || findNearestSpecialForDrag(player);
      if (!target) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Aim near a special object (car, swing, slide, collectible) to drag');
        return true;
      }
      const pPos = player.pos || new THREE.Vector3();
      let objPos = null;
      if (target.kind === 'car') objPos = target.car?.pos;
      else if (target.kind === 'swing') objPos = target.swing?.pos;
      else if (target.kind === 'slide') objPos = target.slide?.pos;
      else if (target.kind === 'collectible') objPos = target.collectible?.pos;
      if (!objPos) return true;
      const dist = Math.max(1.8, Math.min(9.0, Math.hypot(objPos.x - pPos.x, objPos.z - pPos.z) || 3.2));
      const dy = (objPos.y || 0) - pPos.y;
      activeEditDrags.set(player.id, {
        kind: target.kind,
        initialX: objPos.x,
        initialY: objPos.y,
        initialZ: objPos.z,
        initialBaseY: target.collectible?.baseY,
        car: target.car || null,
        swing: target.swing || null,
        slide: target.slide || null,
        collectible: target.collectible || null,
        dist,
        offsetY: Math.max(-2.0, Math.min(3.0, dy)),
        lockedDrag: true,
        startedAtMs: performance.now()
      });
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, 'Dragging special object — press fire again to release, Circle (O) to reset');
      return true;
    }

    return false;
  }

  const activeObjBuilders = new Map();

  function clearObjBuilderMeshes(builder) {
    if (!builder || !Array.isArray(builder.shadowMeshes)) return;
    for (const m of builder.shadowMeshes) {
      if (m?.parent) m.parent.remove(m);
    }
    builder.shadowMeshes = [];
  }

  const pendingCopiedObjDraftByPlayer = new Map();
  let pendingCopiedObjDraft = null;
  let activeSelectedMultiObject = null;
  let multiObjectDismissed = false;

  function getPlayerDraftKey(player) {
    if (player && typeof player.id === 'number') return player.id;
    return 0;
  }

  function isObjBuilderToolId(itemId) {
    return itemId === 'edit_obj_make' || itemId === 'edit_obj_break' || itemId === 'edit_obj_copy' || itemId === 'edit_obj_paste';
  }

  function isNewObjUiBlockingPlayer() {
    if (window.UIEngine?.isObjSelectionMenuOpen?.()) return true;
    if (typeof document !== 'undefined') {
      const ov = document.getElementById('obj-selection-overlay');
      if (ov && !ov.classList.contains('hidden') && ov.style.display !== 'none') return true;
    }
    return false;
  }

  function getOrCreateBuilderForPlayer(player, itemId) {
    let builder = activeObjBuilders.get(player.id);
    if (!builder || (itemId && builder.mode !== itemId)) {
      if (builder) clearObjBuilderMeshes(builder);
      builder = {
        mode: itemId || 'edit_obj_make',
        storedPoints: [],
        heightOffset: 0,
        lateralOffset: 0,
        shadowMeshes: [],
        lastSig: '',
        pasteDismissed: false,
        connectedTraceActive: false,
        connectedTraceCells: [],
        connectedTraceMinY: null
      };
      activeObjBuilders.set(player.id, builder);
    }
    if (!Array.isArray(builder.storedPoints)) builder.storedPoints = [];
    if (!Array.isArray(builder.connectedTraceCells)) builder.connectedTraceCells = [];
    if (typeof builder.heightOffset !== 'number') builder.heightOffset = 0;
    if (typeof builder.lateralOffset !== 'number') builder.lateralOffset = 0;
    return builder;
  }

  function resolveSeedTileBlockForCopy(player, cell) {
    const candidates = [];
    if (cell) {
      candidates.push({ x: Math.round(cell.x), y: Math.round(cell.y), z: Math.round(cell.z) });
    }
    const aimed = (typeof resolveEditTargetBlock === 'function') ? resolveEditTargetBlock(player) : null;
    if (aimed) {
      candidates.push({ x: Math.round(aimed.x), y: Math.round(aimed.y), z: Math.round(aimed.z) });
    }
    for (const c of candidates) {
      const blk = getBlock(c.x, c.y, c.z);
      if (blk && blk.type) {
        return { x: c.x, y: c.y, z: c.z, block: blk };
      }
    }
    return null;
  }

  function traceConnectedBlocksAtOrAboveY(seed) {
    if (!seed || !Number.isFinite(seed.x) || !Number.isFinite(seed.y) || !Number.isFinite(seed.z)) return [];
    const minY = Math.round(seed.y);
    const sx = Math.round(seed.x);
    const sz = Math.round(seed.z);
    const startBlk = getBlock(sx, minY, sz);
    if (!startBlk || !startBlk.type) return [];

    const visited = new Set([`${sx},${minY},${sz}`]);
    const queue = [{ x: sx, y: minY, z: sz }];
    const result = [];
    const dirs = [
      [1, 0, 0], [-1, 0, 0],
      [0, 1, 0], [0, -1, 0],
      [0, 0, 1], [0, 0, -1]
    ];

    while (queue.length > 0) {
      const cur = queue.shift();
      const blk = getBlock(cur.x, cur.y, cur.z);
      if (!blk || !blk.type || cur.y < minY) continue;
      result.push({ x: cur.x, y: cur.y, z: cur.z });

      for (const [dx, dy, dz] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nz = cur.z + dz;
        if (ny < minY) continue;
        const nKey = `${nx},${ny},${nz}`;
        if (visited.has(nKey)) continue;
        const nBlk = getBlock(nx, ny, nz);
        if (!nBlk || !nBlk.type) continue;
        visited.add(nKey);
        queue.push({ x: nx, y: ny, z: nz });
      }
      if (result.length >= 4096) break;
    }
    return result;
  }

  function getPlayerScreenRightAxis(player) {
    // Player forward vector is (sin(yaw), cos(yaw)) in XZ; right vector is (cos(yaw), -sin(yaw))
    const yaw = typeof player?.yaw === 'number' ? player.yaw : 0;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    if (Math.abs(rx) >= Math.abs(rz)) {
      return { x: rx >= 0 ? 1 : -1, z: 0 };
    }
    return { x: 0, z: rz >= 0 ? 1 : -1 };
  }

  function adjustObjBuilderHeightForPlayer(player, deltaY) {
    if (!player || !isInActiveEditMode()) return false;
    const eq = getEquippedItemForPlayer(player);
    const modeId = isObjBuilderToolId(eq?.id) ? eq.id : 'edit_obj_make';
    const builder = getOrCreateBuilderForPlayer(player, modeId);
    builder.pasteDismissed = false;
    multiObjectDismissed = false;
    const step = deltaY >= 0 ? 1 : -1;
    builder.heightOffset = Math.max(-32, Math.min(32, (builder.heightOffset || 0) + step));
    builder.lastSig = '';
    window.SoundEngine?.playUseWeapon?.();
    const totalHeight = Math.abs(builder.heightOffset) + 1;
    window.UIEngine?.showPlayerToast?.(player.id, `Tile height: ${totalHeight} block(s) (Y ${builder.heightOffset >= 0 ? '+' : ''}${builder.heightOffset})`);
    return true;
  }

  function adjustObjBuilderLateralForPlayer(player, deltaSide) {
    if (!player || !isInActiveEditMode()) return false;
    const eq = getEquippedItemForPlayer(player);
    const modeId = isObjBuilderToolId(eq?.id) ? eq.id : 'edit_obj_make';
    const builder = getOrCreateBuilderForPlayer(player, modeId);
    builder.pasteDismissed = false;
    multiObjectDismissed = false;
    const step = deltaSide >= 0 ? -1 : 1;
    builder.lateralOffset = Math.max(-32, Math.min(32, (builder.lateralOffset || 0) + step));
    builder.lastSig = '';
    window.SoundEngine?.playUseWeapon?.();
    const dirLabel = builder.lateralOffset > 0 ? `Right +${builder.lateralOffset}` : builder.lateralOffset < 0 ? `Left ${builder.lateralOffset}` : 'Center 0';
    window.UIEngine?.showPlayerToast?.(player.id, `Tile side offset: ${dirLabel}`);
    return true;
  }

  function resetObjBuilderForPlayer(player, silent = false) {
    if (!player) return false;
    const b = activeObjBuilders.get(player.id);
    if (b) {
      clearObjBuilderMeshes(b);
      activeObjBuilders.delete(player.id);
    }
    if (!silent) {
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, 'Obj tool reset');
    }
    return true;
  }

  function getObjBuilderCursorCell(player, heightOffset = 0, isBreakMode = false, lateralOffset = 0) {
    if (!player) return null;
    if (player.id === 0 && window.InputEngine) {
      window.InputEngine.updateRaycastTarget?.(null);
    }
    const placePos = window.InputEngine?.getAimedPlacePosition?.();
    const aimedBlock = resolveEditTargetBlock(player);

    let baseCell = null;
    if (isBreakMode) {
      if (aimedBlock) {
        baseCell = { x: Math.round(aimedBlock.x), y: Math.round(aimedBlock.y), z: Math.round(aimedBlock.z) };
      } else if (placePos) {
        baseCell = { x: Math.round(placePos.x), y: Math.round(placePos.y), z: Math.round(placePos.z) };
      }
    } else {
      if (placePos && Number.isFinite(placePos.x) && Number.isFinite(placePos.y) && Number.isFinite(placePos.z)) {
        baseCell = { x: Math.round(placePos.x), y: Math.round(placePos.y), z: Math.round(placePos.z) };
      } else if (aimedBlock) {
        baseCell = { x: Math.round(aimedBlock.x), y: Math.round(aimedBlock.y) + 1, z: Math.round(aimedBlock.z) };
      } else {
        const fallbackPlace = getAimedFaceCreatePos(player);
        if (fallbackPlace) {
          baseCell = { x: Math.round(fallbackPlace.x), y: Math.round(fallbackPlace.y), z: Math.round(fallbackPlace.z) };
        }
      }
    }

    if (!baseCell) return null;

    const rightAxis = getPlayerScreenRightAxis(player);
    const lat = Math.round(lateralOffset || 0);
    return {
      x: baseCell.x + rightAxis.x * lat,
      y: baseCell.y + Math.round(heightOffset || 0),
      z: baseCell.z + rightAxis.z * lat
    };
  }

  function computeLineCells(p1, p2) {
    const cells = [];
    const seen = new Set();
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dz = p2.z - p1.z;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz), 1);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = Math.round(p1.x + dx * t);
      const cy = Math.round(p1.y + dy * t);
      const cz = Math.round(p1.z + dz * t);
      const key = `${cx},${cy},${cz}`;
      if (!seen.has(key)) {
        seen.add(key);
        cells.push({ x: cx, y: cy, z: cz });
      }
    }
    return cells;
  }

  function computeRectangleFaceCells(p1, p2, p3) {
    const v12 = { x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z };
    const v23 = { x: p3.x - p2.x, y: p3.y - p2.y, z: p3.z - p2.z };
    const v13 = { x: p3.x - p1.x, y: p3.y - p1.y, z: p3.z - p1.z };

    const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    const d1 = Math.abs(dot(v12, v13));
    const d2 = Math.abs(dot({ x: -v12.x, y: -v12.y, z: -v12.z }, v23));
    const d3 = Math.abs(dot({ x: -v13.x, y: -v13.y, z: -v13.z }, { x: -v23.x, y: -v23.y, z: -v23.z }));

    let origin = p1;
    let uVec = v12;
    let wVec = v13;
    if (d2 <= d1 && d2 <= d3) {
      origin = p2;
      uVec = { x: -v12.x, y: -v12.y, z: -v12.z };
      wVec = v23;
    } else if (d3 <= d1 && d3 <= d2) {
      origin = p3;
      uVec = { x: -v13.x, y: -v13.y, z: -v13.z };
      wVec = { x: -v23.x, y: -v23.y, z: -v23.z };
    }

    const uSteps = Math.max(Math.abs(uVec.x), Math.abs(uVec.y), Math.abs(uVec.z), 1);
    const wSteps = Math.max(Math.abs(wVec.x), Math.abs(wVec.y), Math.abs(wVec.z), 1);
    const cells = [];
    const seen = new Set();

    for (let i = 0; i <= uSteps; i++) {
      const tu = i / uSteps;
      for (let j = 0; j <= wSteps; j++) {
        const tw = j / wSteps;
        const cx = Math.round(origin.x + uVec.x * tu + wVec.x * tw);
        const cy = Math.round(origin.y + uVec.y * tu + wVec.y * tw);
        const cz = Math.round(origin.z + uVec.z * tu + wVec.z * tw);
        const key = `${cx},${cy},${cz}`;
        if (!seen.has(key)) {
          seen.add(key);
          cells.push({ x: cx, y: cy, z: cz });
        }
      }
    }
    return cells;
  }

  function computeBoxCellsFromFaceAndP4(p1, p2, p3, p4, extraHeightOffset = 0) {
    const faceCells = computeRectangleFaceCells(p1, p2, p3);
    const dy = Math.round((p4.y + (extraHeightOffset || 0)) - p1.y);
    const stepY = dy >= 0 ? 1 : -1;
    const absY = Math.abs(dy);
    const cells = [];
    const seen = new Set();
    for (let h = 0; h <= absY; h++) {
      const offsetY = h * stepY;
      for (const fc of faceCells) {
        const cx = fc.x;
        const cy = fc.y + offsetY;
        const cz = fc.z;
        const key = `${cx},${cy},${cz}`;
        if (!seen.has(key)) {
          seen.add(key);
          cells.push({ x: cx, y: cy, z: cz });
        }
      }
    }
    return cells;
  }

  function resolveEffectivePointsAndCells(builder, cursorCell) {
    const stored = builder?.storedPoints || [];
    if (stored.length === 0) {
      return { activeCount: 0, cells: [], anchors: [] };
    }
    if (stored.length === 1) {
      const p1 = { x: stored[0].x, y: stored[0].y, z: stored[0].z };
      const p2 = cursorCell || p1;
      return {
        activeCount: 2,
        cells: computeLineCells(p1, p2),
        anchors: [p1]
      };
    }
    if (stored.length === 2) {
      const p1 = { x: stored[0].x, y: stored[0].y, z: stored[0].z };
      const p2 = { x: stored[1].x, y: stored[1].y, z: stored[1].z };
      const p3 = cursorCell || p2;
      return {
        activeCount: 3,
        cells: computeRectangleFaceCells(p1, p2, p3),
        anchors: [p1, p2]
      };
    }
    const p1 = stored[0];
    const p2 = stored[1];
    const p3 = stored[2];
    if (!cursorCell) {
      return {
        activeCount: 3,
        cells: computeRectangleFaceCells(p1, p2, p3),
        anchors: [p1, p2, p3]
      };
    }
    const p4 = cursorCell;
    return {
      activeCount: 4,
      cells: computeBoxCellsFromFaceAndP4(p1, p2, p3, p4, 0),
      anchors: [p1, p2, p3]
    };
  }

  function addObjBuilderPointForPlayer(player, itemId) {
    if (!player || !isInActiveEditMode()) return false;
    const builder = getOrCreateBuilderForPlayer(player, itemId);
    const cell = getObjBuilderCursorCell(player, builder.heightOffset || 0, itemId === 'edit_obj_break', builder.lateralOffset || 0);
    if (!cell) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Aim at a block to select point');
      return true;
    }

    if (itemId === 'edit_obj_copy' && builder.storedPoints.length === 1) {
      const p1 = builder.storedPoints[0];
      const aimedNow = (typeof resolveEditTargetBlock === 'function') ? resolveEditTargetBlock(player) : null;
      const aimedCoord = aimedNow
        ? { x: Math.round(aimedNow.x), y: Math.round(aimedNow.y), z: Math.round(aimedNow.z) }
        : null;
      const prevAimedCoord = builder.lastCopyAimedCoord || null;
      const sameCursorCell = (
        Math.round(p1.x) === Math.round(cell.x) &&
        Math.round(p1.y) === Math.round(cell.y) &&
        Math.round(p1.z) === Math.round(cell.z)
      );
      const sameAimedBlock = !!(
        aimedCoord && prevAimedCoord &&
        aimedCoord.x === prevAimedCoord.x &&
        aimedCoord.y === prevAimedCoord.y &&
        aimedCoord.z === prevAimedCoord.z
      );
      const sameTile = !!(sameCursorCell && (!aimedCoord || !prevAimedCoord || sameAimedBlock));
      if (sameTile) {
        const seed1 = resolveSeedTileBlockForCopy(player, p1);
        const seed2 = resolveSeedTileBlockForCopy(player, cell);
        const anchorSeed = seed1 || seed2 || aimedCoord || { x: Math.round(cell.x), y: Math.round(cell.y), z: Math.round(cell.z) };
        const traced = traceConnectedBlocksAtOrAboveY(anchorSeed);
        if (traced.length > 0) {
          builder.connectedTraceActive = true;
          builder.connectedTraceCells = traced;
          builder.connectedTraceMinY = anchorSeed.y;
          builder.lastSig = '';
          window.SoundEngine?.playUseWeapon?.();
          window.UIEngine?.showPlayerToast?.(player.id, `Traced ${traced.length} connected block(s) at Y>=${anchorSeed.y} — Triangle: Save Obj, Circle: Cancel`);
          return true;
        }
      }
    }

    builder.connectedTraceActive = false;
    builder.connectedTraceCells = [];
    builder.connectedTraceMinY = null;

    if (builder.storedPoints.length >= 3) {
      builder.storedPoints = [cell];
    } else {
      builder.storedPoints.push(cell);
    }
    if (itemId === 'edit_obj_copy') {
      const aimedFirst = (typeof resolveEditTargetBlock === 'function') ? resolveEditTargetBlock(player) : null;
      builder.lastCopyAimedCoord = aimedFirst
        ? { x: Math.round(aimedFirst.x), y: Math.round(aimedFirst.y), z: Math.round(aimedFirst.z) }
        : { x: Math.round(cell.x), y: Math.round(cell.y), z: Math.round(cell.z) };
    } else {
      builder.lastCopyAimedCoord = null;
    }
    builder.heightOffset = 0;
    builder.lateralOffset = 0;
    builder.lastSig = '';
    window.SoundEngine?.playUseWeapon?.();
    const n = builder.storedPoints.length;
    const msg = n === 1
      ? 'P1 stored (click same block with Square for connected Y>= selection, or P2 -> Line)'
      : n === 2
        ? 'P2 stored (P3 is current selection -> Face)'
        : 'P3 stored (P4 is current selection -> Box)';
    window.UIEngine?.showPlayerToast?.(player.id, msg);
    return true;
  }

  function buildCopiedObjectFromCells(cells, shapeName) {
    const blocks = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const c of cells) {
      const blk = getBlock(c.x, c.y, c.z);
      if (!blk || !blk.type) continue;
      const gx = Math.round(c.x);
      const gy = Math.round(c.y);
      const gz = Math.round(c.z);
      blocks.push({
        x: gx,
        y: gy,
        z: gz,
        type: blk.type,
        facingDir: blk.facingDir || null,
        extraMeta: blk.extraMeta ? structuredClone(blk.extraMeta) : null
      });
      minX = Math.min(minX, gx);
      minY = Math.min(minY, gy);
      minZ = Math.min(minZ, gz);
      maxX = Math.max(maxX, gx);
      maxY = Math.max(maxY, gy);
      maxZ = Math.max(maxZ, gz);
    }
    if (blocks.length === 0) return null;
    return {
      shapeName: shapeName || 'Box',
      bounds: {
        min: { x: minX, y: minY, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ },
        sizeX: maxX - minX + 1,
        sizeY: maxY - minY + 1,
        sizeZ: maxZ - minZ + 1
      },
      blocks: blocks.map(b => ({
        dx: b.x - minX,
        dy: b.y - minY,
        dz: b.z - minZ,
        type: b.type,
        facingDir: b.facingDir,
        extraMeta: b.extraMeta
      }))
    };
  }

  function resolveMultiObjectForPaste() {
    if (multiObjectDismissed) return null;
    if (activeSelectedMultiObject && Array.isArray(activeSelectedMultiObject.blocks) && activeSelectedMultiObject.blocks.length > 0) {
      return activeSelectedMultiObject;
    }
    const saved = Array.isArray(StateStore?.state?.savedObjects) ? StateStore.state.savedObjects : [];
    const selId = StateStore?.state?.selectedMultiObjectId;
    if (selId) {
      const found = saved.find(o => o && o.id === selId);
      if (found && Array.isArray(found.blocks) && found.blocks.length > 0) {
        activeSelectedMultiObject = structuredClone(found);
        return activeSelectedMultiObject;
      }
    }
    if (saved.length > 0) {
      const last = saved[saved.length - 1];
      if (last && Array.isArray(last.blocks) && last.blocks.length > 0) {
        activeSelectedMultiObject = structuredClone(last);
        return activeSelectedMultiObject;
      }
    }
    return null;
  }

  function setSelectedMultiObject(obj) {
    if (!obj || !Array.isArray(obj.blocks) || obj.blocks.length === 0) {
      activeSelectedMultiObject = null;
      if (StateStore?.state) StateStore.state.selectedMultiObjectId = null;
      for (const b of activeObjBuilders.values()) b.lastSig = '';
      return null;
    }
    multiObjectDismissed = false;
    activeSelectedMultiObject = structuredClone(obj);
    if (StateStore?.state) {
      StateStore.state.selectedMultiObjectId = obj.id || null;
    }
    for (const b of activeObjBuilders.values()) {
      b.pasteDismissed = false;
      b.lastSig = '';
    }
    refreshObjPastePreviews();
    return activeSelectedMultiObject;
  }

  // Loads the selected multiObject into every player's Obj Paste builder (if equipped) and redraws the shadow preview
  function refreshObjPastePreviews() {
    if (!isInActiveEditMode()) return;
    const list = (typeof players !== 'undefined' && Array.isArray(players)) ? players : [];
    for (const p of list) {
      if (!p) continue;
      const eq = getEquippedItemForPlayer(p);
      if (eq && eq.id === 'edit_obj_paste') {
        const b = getOrCreateBuilderForPlayer(p, 'edit_obj_paste');
        b.pasteDismissed = false;
        b.lastSig = '';
      }
    }
    try { updateActiveObjBuilders(list); } catch (e) { /* preview refresh is best-effort */ }
  }

  function clearSelectedMultiObjectForPlayer(player) {
    activeSelectedMultiObject = null;
    multiObjectDismissed = true;
    if (StateStore?.state) {
      StateStore.state.selectedMultiObjectId = null;
    }
    if (player) {
      const b = activeObjBuilders.get(player.id);
      if (b) {
        clearObjBuilderMeshes(b);
        b.pasteDismissed = true;
        b.storedPoints = [];
        b.connectedTraceActive = false;
        b.connectedTraceCells = [];
        b.connectedTraceMinY = null;
        b.lastSig = '';
      }
    } else {
      for (const b of activeObjBuilders.values()) {
        clearObjBuilderMeshes(b);
        b.pasteDismissed = true;
        b.storedPoints = [];
        b.connectedTraceActive = false;
        b.connectedTraceCells = [];
        b.connectedTraceMinY = null;
        b.lastSig = '';
      }
    }
  }

  function getSelectedMultiObject() {
    return resolveMultiObjectForPaste();
  }

  function pasteMultiObjectAtOrigin(originCell, multiObj) {
    const obj = multiObj || resolveMultiObjectForPaste();
    if (!obj || !Array.isArray(obj.blocks) || obj.blocks.length === 0) return 0;
    const baseX = Math.round(originCell?.x ?? 0);
    const baseY = Math.round(originCell?.y ?? 0);
    const baseZ = Math.round(originCell?.z ?? 0);
    let created = 0;
    for (const b of obj.blocks) {
      const tx = baseX + Math.round(b.dx || 0);
      const ty = baseY + Math.round(b.dy || 0);
      const tz = baseZ + Math.round(b.dz || 0);
      if (setBlock(tx, ty, tz, b.type, true)) {
        const blk = getBlock(tx, ty, tz);
        if (blk) {
          if (b.facingDir) blk.facingDir = b.facingDir;
          if (b.extraMeta) blk.extraMeta = structuredClone(b.extraMeta);
        }
        created++;
      }
    }
    return created;
  }

  function getPasteOriginCellForPlayer(player, builder) {
    const hOff = builder?.heightOffset || 0;
    const lOff = builder?.lateralOffset || 0;
    const cursorCell = getObjBuilderCursorCell(player, hOff, false, lOff);
    if (cursorCell) return cursorCell;
    if (builder && Array.isArray(builder.storedPoints) && builder.storedPoints.length > 0) {
      const p0 = builder.storedPoints[0];
      return { x: Math.round(p0.x), y: Math.round(p0.y), z: Math.round(p0.z) };
    }
    if (player) {
      return {
        x: Math.round(player.x || 0),
        y: Math.round(player.y || 0),
        z: Math.round((player.z || 0) + 2)
      };
    }
    return null;
  }

  function commitObjBuilderForPlayer(player, itemId) {
    if (!player || !isInActiveEditMode()) return false;
    const builder = getOrCreateBuilderForPlayer(player, itemId);

    if (itemId === 'edit_obj_paste') {
      const multiObj = resolveMultiObjectForPaste();
      if (!multiObj) {
        window.UIEngine?.showPlayerToast?.(player.id, 'No multiObject stored for Obj Paste — copy one with Obj Copy first');
        return true;
      }
      const origin = getPasteOriginCellForPlayer(player, builder);
      if (!origin) {
        window.UIEngine?.showPlayerToast?.(player.id, 'Move cursor/tile to set Obj Paste position');
        return true;
      }
      const created = pasteMultiObjectAtOrigin(origin, multiObj);
      window.WorldEngine?.rebuildDirtyBatches?.();
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Obj Paste ("${multiObj.name || 'Object'}"): placed ${created} block(s)`);
      builder.storedPoints = [];
      builder.heightOffset = 0;
      builder.lateralOffset = 0;
      builder.lastSig = '';
      return true;
    }

    if (itemId === 'edit_obj_copy' && builder.connectedTraceActive && Array.isArray(builder.connectedTraceCells) && builder.connectedTraceCells.length > 0) {
      const copied = buildCopiedObjectFromCells(builder.connectedTraceCells, 'Connected');
      if (!copied || copied.blocks.length === 0) {
        window.UIEngine?.showPlayerToast?.(player.id, 'No blocks in connected selection to copy');
        return true;
      }
      pendingCopiedObjDraft = copied;
      pendingCopiedObjDraftByPlayer.set(getPlayerDraftKey(player), copied);
      setSelectedMultiObject({
        ...copied,
        name: copied.name || 'Copied Selection'
      });
      resetObjBuilderForPlayer(player, true);
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.openObjSelectionMenu?.({
        player,
        toolId: itemId,
        hasCopiedSelection: true,
        defaultActionFocus: 'new'
      });
      return true;
    }

    if (!builder || !Array.isArray(builder.storedPoints) || builder.storedPoints.length < 1) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Select P1 with Square first');
      return true;
    }
    const cursorCell = getObjBuilderCursorCell(player, builder.heightOffset || 0, itemId === 'edit_obj_break', builder.lateralOffset || 0);
    const resolved = resolveEffectivePointsAndCells(builder, cursorCell);
    const cells = resolved.cells || [];
    if (cells.length === 0) {
      window.UIEngine?.showPlayerToast?.(player.id, 'No target blocks in selection');
      return true;
    }

    if (itemId === 'edit_obj_copy') {
      const shapeName = resolved.activeCount === 2 ? 'Line' : resolved.activeCount === 3 ? 'Face' : 'Box';
      const copied = buildCopiedObjectFromCells(cells, shapeName);
      if (!copied || copied.blocks.length === 0) {
        window.UIEngine?.showPlayerToast?.(player.id, `No blocks in ${shapeName} selection to copy`);
        return true;
      }
      pendingCopiedObjDraft = copied;
      pendingCopiedObjDraftByPlayer.set(getPlayerDraftKey(player), copied);
      setSelectedMultiObject({
        ...copied,
        name: copied.name || 'Copied Selection'
      });
      resetObjBuilderForPlayer(player, true);
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.openObjSelectionMenu?.({
        player,
        toolId: itemId,
        hasCopiedSelection: true,
        defaultActionFocus: 'new'
      });
      return true;
    }

    const isBreak = (itemId === 'edit_obj_break');
    if (isBreak) {
      let deleted = 0;
      for (const c of cells) {
        if (getBlock(c.x, c.y, c.z)) {
          removeBlock(c.x, c.y, c.z, true);
          deleted++;
        }
      }
      window.WorldEngine?.rebuildDirtyBatches?.();
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Obj Break: deleted ${deleted} block(s)`);
    } else {
      const tileType = getSelectedEditTileType(player);
      let created = 0;
      for (const c of cells) {
        if (setBlock(c.x, c.y, c.z, tileType, true)) {
          created++;
        }
      }
      window.WorldEngine?.rebuildDirtyBatches?.();
      window.SoundEngine?.playUseWeapon?.();
      const shapeName = resolved.activeCount === 2 ? 'Line' : resolved.activeCount === 3 ? 'Face' : 'Box';
      window.UIEngine?.showPlayerToast?.(player.id, `Obj Make (${shapeName}): created ${created} ${tileType} block(s)`);
    }

    resetObjBuilderForPlayer(player, true);
    return true;
  }

  function getCurrentCopyOrPasteSelectionDraft(player) {
    const pid = getPlayerDraftKey(player);
    const perPlayerDraft = pendingCopiedObjDraftByPlayer.get(pid);
    if (perPlayerDraft && Array.isArray(perPlayerDraft.blocks) && perPlayerDraft.blocks.length > 0) {
      return structuredClone(perPlayerDraft);
    }
    if (!player && pendingCopiedObjDraft && Array.isArray(pendingCopiedObjDraft.blocks) && pendingCopiedObjDraft.blocks.length > 0) {
      return structuredClone(pendingCopiedObjDraft);
    }
    const p = player || (allPlayers.length ? allPlayers[0] : null);
    if (p) {
      const builder = activeObjBuilders.get(p.id);
      if (builder) {
        if (builder.connectedTraceActive && Array.isArray(builder.connectedTraceCells) && builder.connectedTraceCells.length > 0) {
          const tracedCopy = buildCopiedObjectFromCells(builder.connectedTraceCells, 'Connected');
          if (tracedCopy && tracedCopy.blocks.length > 0) return tracedCopy;
        }
        if (Array.isArray(builder.storedPoints) && builder.storedPoints.length > 0) {
          const cursorCell = getObjBuilderCursorCell(p, builder.heightOffset || 0, false, builder.lateralOffset || 0);
          const resolved = resolveEffectivePointsAndCells(builder, cursorCell);
          const cells = resolved.cells || [];
          if (cells.length > 0) {
            const shapeName = resolved.activeCount === 2 ? 'Line' : resolved.activeCount === 3 ? 'Face' : 'Box';
            const selCopy = buildCopiedObjectFromCells(cells, shapeName);
            if (selCopy && selCopy.blocks.length > 0) return selCopy;
          }
        }
      }
    }
    const multi = resolveMultiObjectForPaste();
    if (multi && Array.isArray(multi.blocks) && multi.blocks.length > 0) {
      return structuredClone(multi);
    }
    return null;
  }

  // True only for a fresh Obj Copy selection (not a merely-selected saved object)
  function hasPendingSelectionToDelete() {
    return !!(pendingCopiedObjDraft && pendingCopiedObjDraft.bounds && pendingCopiedObjDraft.bounds.min &&
      Array.isArray(pendingCopiedObjDraft.blocks) && pendingCopiedObjDraft.blocks.length > 0);
  }

  // Removes every tile of the current Obj Copy selection from the world
  function deletePendingSelectionBlocks() {
    if (!hasPendingSelectionToDelete()) return 0;
    const min = pendingCopiedObjDraft.bounds.min;
    let removed = 0;
    for (const b of pendingCopiedObjDraft.blocks) {
      const x = Math.round(min.x + (b.dx || 0));
      const y = Math.round(min.y + (b.dy || 0));
      const z = Math.round(min.z + (b.dz || 0));
      if (removeBlock(x, y, z, true)) removed++;
    }
    pendingCopiedObjDraft = null;
    window.WorldEngine?.rebuildDirtyBatches?.();
    window.SoundEngine?.playUseWeapon?.();
    return removed;
  }

  function getPendingCopiedObjectDraft() {
    return getCurrentCopyOrPasteSelectionDraft(null);
  }

  function clearPendingCopiedObjectDraft() {
    pendingCopiedObjDraft = null;
  }

  let sharedObjMakeShadowGeo = null;
  let sharedObjThickYellowGeo = null;
  let sharedObjMakeShadowMat = null;
  let sharedObjBreakShadowMat = null;
  let sharedObjAnchorMat = null;
  let sharedObjThickYellowMat = null;

  function ensureObjShadowAssets() {
    if (typeof THREE === 'undefined') return;
    if (!sharedObjMakeShadowGeo) {
      sharedObjMakeShadowGeo = new THREE.BoxGeometry(1.01, 1.01, 1.01);
    }
    if (!sharedObjThickYellowGeo) {
      sharedObjThickYellowGeo = new THREE.BoxGeometry(1.06, 1.06, 1.06);
    }
    if (!sharedObjMakeShadowMat) {
      sharedObjMakeShadowMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
        depthWrite: false
      });
    }
    if (!sharedObjBreakShadowMat) {
      sharedObjBreakShadowMat = new THREE.MeshBasicMaterial({
        color: 0xf43f5e,
        transparent: true,
        opacity: 0.45,
        depthWrite: false
      });
    }
    if (!sharedObjAnchorMat) {
      sharedObjAnchorMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.72,
        depthWrite: false
      });
    }
    if (!sharedObjThickYellowMat) {
      sharedObjThickYellowMat = new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.78,
        depthWrite: false
      });
    }
  }

  function updateActiveObjBuilders(playersList) {
    if (!isInActiveEditMode()) {
      if (activeObjBuilders && activeObjBuilders.size > 0) {
        for (const b of activeObjBuilders.values()) clearObjBuilderMeshes(b);
        activeObjBuilders.clear();
      }
      return;
    }

    const list = Array.isArray(playersList) ? playersList : (typeof players !== 'undefined' ? players : []);
    const activeMulti = resolveMultiObjectForPaste();

    if (activeMulti && Array.isArray(activeMulti.blocks) && activeMulti.blocks.length > 0) {
      for (const p of list) {
        if (!p) continue;
        const eq = getEquippedItemForPlayer(p);
        if (eq && eq.id === 'edit_obj_paste') {
          const existing = activeObjBuilders.get(p.id);
          if (!existing || !existing.pasteDismissed) {
            getOrCreateBuilderForPlayer(p, 'edit_obj_paste');
          }
        }
      }
    }

    if (!activeObjBuilders || activeObjBuilders.size === 0) return;
    ensureObjShadowAssets();
    if (!sharedObjMakeShadowGeo || typeof scene === 'undefined' || !scene) return;

    for (const [pid, builder] of Array.from(activeObjBuilders.entries())) {
      const p = list.find(pl => pl && pl.id === pid) || null;
      const eq = p ? getEquippedItemForPlayer(p) : null;
      if (!p || !eq || !isObjBuilderToolId(eq.id)) {
        clearObjBuilderMeshes(builder);
        activeObjBuilders.delete(pid);
        continue;
      }

      const hOff = builder.heightOffset || 0;
      const lOff = builder.lateralOffset || 0;

      if (builder.mode === 'edit_obj_paste') {
        const multiObj = builder.pasteDismissed ? null : resolveMultiObjectForPaste();
        if (!multiObj || !Array.isArray(multiObj.blocks) || multiObj.blocks.length === 0) {
          clearObjBuilderMeshes(builder);
          builder.lastSig = '';
          continue;
        }
        const origin = getPasteOriginCellForPlayer(p, builder);
        const sig = `paste|${multiObj.id || multiObj.name || 'obj'}|h:${hOff}|l:${lOff}|${origin ? `${origin.x},${origin.y},${origin.z}` : 'none'}`;
        if (sig === builder.lastSig) continue;
        builder.lastSig = sig;
        clearObjBuilderMeshes(builder);
        if (origin) {
          const previewBlocks = multiObj.blocks.slice(0, 1600);
          for (let i = 0; i < previewBlocks.length; i++) {
            const b = previewBlocks[i];
            const isOrigin = (Math.round(b.dx || 0) === 0 && Math.round(b.dy || 0) === 0 && Math.round(b.dz || 0) === 0);
            const mat = isOrigin ? sharedObjAnchorMat : sharedObjMakeShadowMat;
            const m = new THREE.Mesh(sharedObjMakeShadowGeo, mat);
            m.position.set(
              Math.round(origin.x) + Math.round(b.dx || 0),
              Math.round(origin.y) + Math.round(b.dy || 0),
              Math.round(origin.z) + Math.round(b.dz || 0)
            );
            scene.add(m);
            builder.shadowMeshes.push(m);
          }
        }
        continue;
      }

      if (builder.mode === 'edit_obj_copy' && builder.connectedTraceActive && Array.isArray(builder.connectedTraceCells) && builder.connectedTraceCells.length > 0) {
        const sig = `trace|${builder.connectedTraceMinY}|${builder.connectedTraceCells.length}`;
        if (sig === builder.lastSig) continue;
        builder.lastSig = sig;
        clearObjBuilderMeshes(builder);
        const tracePreview = builder.connectedTraceCells.slice(0, 1600);
        for (const cell of tracePreview) {
          const m = new THREE.Mesh(sharedObjThickYellowGeo, sharedObjThickYellowMat);
          m.position.set(cell.x, cell.y, cell.z);
          scene.add(m);
          builder.shadowMeshes.push(m);
        }
        continue;
      }

      const cursorCell = getObjBuilderCursorCell(p, hOff, builder.mode === 'edit_obj_break', lOff);
      const sig = `${builder.mode}|h:${hOff}|l:${lOff}|${builder.storedPoints.map(pt => `${pt.x},${pt.y},${pt.z}`).join(';')}|${cursorCell ? `${cursorCell.x},${cursorCell.y},${cursorCell.z}` : 'none'}`;
      if (sig === builder.lastSig) continue;
      builder.lastSig = sig;

      clearObjBuilderMeshes(builder);
      const resolved = resolveEffectivePointsAndCells(builder, cursorCell);
      const previewCells = (resolved.cells || []).slice(0, 1600);
      const anchorKeys = new Set((resolved.anchors || []).map(pt => `${pt.x},${pt.y},${pt.z}`));
      const baseMat = builder.mode === 'edit_obj_break' ? sharedObjBreakShadowMat : sharedObjMakeShadowMat;

      for (const cell of previewCells) {
        const k = `${cell.x},${cell.y},${cell.z}`;
        const mat = anchorKeys.has(k) ? sharedObjAnchorMat : baseMat;
        const m = new THREE.Mesh(sharedObjMakeShadowGeo, mat);
        m.position.set(cell.x, cell.y, cell.z);
        scene.add(m);
        builder.shadowMeshes.push(m);
      }
    }
  }

  // ===================== PATH GUN =====================
  // Edits animal path points and the two end points of sliding (left/right, up/down) platforms.
  // Square: start/stop dragging the aimed point • R3: delete point • Triangle: add-point menu
  //   (Square = add before, Triangle = add after, Circle = cancel) • Circle while dragging: put the point back.
  const pathEdits = new Map();
  let pathGizmoGroup = null;
  let pathGizmoSig = '';
  let pathCubeGeo = null;
  const pathMats = {};

  function getPathEdit(player) {
    let pe = pathEdits.get(player.id);
    if (!pe) {
      pe = { dragging: false, menuOpen: false, sel: null, hover: null, orig: null };
      pathEdits.set(player.id, pe);
    }
    return pe;
  }

  function isPathGunEquipped(player) {
    return !!(player && isInActiveEditMode() && getEquippedItemForPlayer(player)?.id === 'edit_path_gun');
  }

  function platformAxis(b) {
    return b.type === 'moving_lr' ? 'x' : 'y';
  }

  // Current end point values (A = low, B = high) along the platform's travel axis
  function getPlatformEndValues(b) {
    const m = b.motion;
    if (b.type === 'moving_lr') {
      const c = m.originX + (m.offX || 0);
      return [c - m.ampX, c + m.ampX];
    }
    const c = m.originY + (m.offY || 0);
    return [c - m.ampY, c + m.ampY];
  }

  function setPlatformEndValues(b, v0, v1) {
    const lo = Math.min(v0, v1);
    const hi = Math.max(v0, v1);
    const m = b.motion;
    const amp = Math.max(0.25, (hi - lo) / 2);
    const center = (lo + hi) / 2;
    if (!b.meta || typeof b.meta !== 'object') b.meta = {};
    if (b.type === 'moving_lr') {
      m.ampX = amp;
      m.offX = center - m.originX;
      b.meta.ampX = amp;
      b.meta.offX = m.offX;
    } else {
      m.ampY = amp;
      m.offY = center - m.originY;
      b.meta.ampY = amp;
      b.meta.offY = m.offY;
    }
  }

  // Rest position (centre of travel) of a sliding / rotating platform
  function getSpecialCenter(b) {
    const m = b.motion;
    if (b.type === 'moving_lr') return { x: m.originX + (m.offX || 0), y: m.originY, z: m.originZ };
    if (b.type === 'moving_ud') return { x: m.originX, y: m.originY + (m.offY || 0), z: m.originZ };
    return { x: m.originX, y: m.originY, z: m.originZ };
  }

  function getHeightHandleOffset(b) {
    return b.type === 'moving_rot' ? 1.7 : 1.5;
  }

  function applySpecialSize(b, sx, sy, sz) {
    const m = b.motion;
    if (Math.abs(m.sizeX - sx) < 1e-6 && Math.abs(m.sizeY - sy) < 1e-6 && Math.abs(m.sizeZ - sz) < 1e-6) return false;
    m.sizeX = sx;
    m.sizeY = sy;
    m.sizeZ = sz;
    if (!b.meta || typeof b.meta !== 'object') b.meta = {};
    b.meta.sizeX = sx;
    b.meta.sizeY = sy;
    b.meta.sizeZ = sz;
    if (b.type === 'moving_rot') {
      b.meta.barLength = sx;
      b.meta.barHeight = sy;
      b.meta.barThickness = sz;
    }
    window.WorldEngine?.refreshMovingBlockMesh?.(b);
    return true;
  }

  function snapTo(v, step) {
    return Math.round(v / step) * step;
  }

  // Aim ray through the middle of the player's view
  function getPlayerAimRay(player) {
    const cam = window.WorldEngine?.playerCameras?.[player.id] || window.WorldEngine?.camera;
    if (!cam) return null;
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(0, 0), cam);
    return rc.ray;
  }

  function aimPointOnHorizontalPlane(player, planeY) {
    const ray = getPlayerAimRay(player);
    if (!ray || Math.abs(ray.direction.y) < 1e-4) return null;
    const t = (planeY - ray.origin.y) / ray.direction.y;
    if (t < 0 || t > 200) return null;
    return ray.at(t, new THREE.Vector3());
  }

  // Height the aim ray reaches on a vertical plane (facing the camera) through x,z
  function aimYOnVerticalPlane(player, px, pz) {
    const ray = getPlayerAimRay(player);
    if (!ray) return null;
    const h = Math.hypot(ray.direction.x, ray.direction.z);
    if (h < 1e-4) return null;
    const nx = ray.direction.x / h;
    const nz = ray.direction.z / h;
    const denom = ray.direction.x * nx + ray.direction.z * nz;
    if (Math.abs(denom) < 1e-4) return null;
    const t = ((px - ray.origin.x) * nx + (pz - ray.origin.z) * nz) / denom;
    if (t < 0 || t > 200) return null;
    return ray.origin.y + ray.direction.y * t;
  }

  function dragSpecialHandle(player, pe, pts) {
    const sel = pe.sel;
    let b = sel.ref;
    if (!b || !b.motion) return;
    const m = b.motion;
    const c = getSpecialCenter(b);
    const pt = findPathPoint(pts, sel);
    if (!pt) return;

    if (sel.idx === 10) {
      // Centre block: move the whole platform (and its path) to the aimed cell
      const cell = getObjBuilderCursorCell(player, 0, false, 0);
      if (!cell) return;
      const dx = Math.round(cell.x - c.x);
      const dz = Math.round(cell.z - c.z);
      if (dx !== 0 || dz !== 0) {
        const nb = window.WorldEngine?.relocateMovingBlock?.(b, b.x + dx, b.y, b.z + dz);
        if (nb) sel.ref = nb;
      }
    } else if (sel.idx === 11) {
      // Resize box: corner of a sliding platform / end of a rotating paddle
      const hit = aimPointOnHorizontalPlane(player, pt.y);
      if (!hit) return;
      if (b.type === 'moving_rot') {
        const len = Math.max(1.0, Math.min(30, snapTo(2 * Math.hypot(hit.x - c.x, hit.z - c.z), 0.5)));
        applySpecialSize(b, len, m.sizeY, m.sizeZ);
      } else {
        const sx = Math.max(0.5, Math.min(20, snapTo(2 * Math.abs(hit.x - c.x), 0.5)));
        const sz = Math.max(0.5, Math.min(20, snapTo(2 * Math.abs(hit.z - c.z), 0.5)));
        applySpecialSize(b, sx, m.sizeY, sz);
      }
    } else if (sel.idx === 12) {
      // Height box above the resize box: platform / paddle thickness
      const y = aimYOnVerticalPlane(player, pt.x, pt.z);
      if (y === null) return;
      const sy = Math.max(0.2, Math.min(8, snapTo(y - c.y + 0.5 - getHeightHandleOffset(b), 0.1)));
      applySpecialSize(b, m.sizeX, sy, m.sizeZ);
    }
  }

  // Every editable path point in the world: { kind, ref, idx, x, y, z, count }
  function collectPathPoints() {
    const pts = [];
    for (const a of animals) {
      if (!a || !Array.isArray(a.waypoints)) continue;
      a.waypoints.forEach((w, i) => {
        const gy = (typeof w.y === 'number') ? w.y : findSurfaceY(w.x, w.z);
        pts.push({ kind: 'animal', ref: a, idx: i, x: w.x, y: gy + 0.6, z: w.z, count: a.waypoints.length });
      });
    }
    const movers = window.WorldEngine?.movingBlocks || [];
    for (const b of movers) {
      if (!b || !b.motion) continue;
      const m = b.motion;
      if (b.type === 'moving_lr' || b.type === 'moving_ud') {
        const vals = getPlatformEndValues(b);
        for (let i = 0; i < 2; i++) {
          if (b.type === 'moving_lr') {
            pts.push({ kind: 'platform', ref: b, idx: i, x: vals[i], y: m.originY + 0.9, z: m.originZ, count: 2 });
          } else {
            pts.push({ kind: 'platform', ref: b, idx: i, x: m.originX, y: vals[i] + 0.9, z: m.originZ, count: 2 });
          }
        }
      }
      // Size / position handles for sliding and rotating platforms
      const c = getSpecialCenter(b);
      const topY = c.y - 0.5 + m.sizeY;
      if (b.type === 'moving_rot') {
        pts.push({ kind: 'handle', hid: 'center', ref: b, idx: 10, x: c.x, y: topY + 0.7, z: c.z, count: 1 });
        pts.push({ kind: 'handle', hid: 'size', ref: b, idx: 11, x: c.x + m.sizeX / 2, y: topY + 0.7, z: c.z, count: 1 });
        pts.push({ kind: 'handle', hid: 'height', ref: b, idx: 12, x: c.x + m.sizeX / 2, y: topY + 1.7, z: c.z, count: 1 });
      } else if (b.type === 'moving_lr' || b.type === 'moving_ud') {
        pts.push({ kind: 'handle', hid: 'center', ref: b, idx: 10, x: c.x, y: topY + 0.7, z: c.z, count: 1 });
        pts.push({ kind: 'handle', hid: 'size', ref: b, idx: 11, x: c.x + m.sizeX / 2, y: topY + 0.5, z: c.z + m.sizeZ / 2, count: 1 });
        pts.push({ kind: 'handle', hid: 'height', ref: b, idx: 12, x: c.x + m.sizeX / 2, y: topY + 1.5, z: c.z + m.sizeZ / 2, count: 1 });
      }
    }
    return pts;
  }

  function findPathPoint(pts, sel) {
    if (!sel) return null;
    return pts.find(p => p.ref === sel.ref && p.idx === sel.idx) || null;
  }

  // Point closest to the middle of the player's view (or the mouse in Mouse Mode)
  function pickPathPointForPlayer(player, pts) {
    const cam = window.WorldEngine?.playerCameras?.[player.id] || window.WorldEngine?.camera;
    if (!cam) return null;
    let best = null;
    let bestD = 0.28;
    const v = new THREE.Vector3();
    for (const p of pts) {
      v.set(p.x, p.y, p.z).project(cam);
      if (v.z > 1 || v.z < -1) continue;
      const d = Math.hypot(v.x, v.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best ? { ref: best.ref, idx: best.idx, kind: best.kind } : null;
  }

  function getPathTargetForPlayer(player, pts) {
    const pe = getPathEdit(player);
    if (pe.dragging || pe.menuOpen) return findPathPoint(pts, pe.sel) ? pe.sel : null;
    return pickPathPointForPlayer(player, pts);
  }

  function applyPathPointPosition(sel, x, y, z) {
    if (!sel) return;
    if (sel.kind === 'animal') {
      const w = sel.ref.waypoints[sel.idx];
      if (!w) return;
      w.x = x;
      w.z = z;
    } else {
      const vals = getPlatformEndValues(sel.ref);
      const other = vals[1 - sel.idx];
      const nv = sel.ref.type === 'moving_lr' ? x : y;
      vals[sel.idx] = nv;
      setPlatformEndValues(sel.ref, vals[0], vals[1]);
      sel.idx = nv <= other ? 0 : 1;
    }
  }

  function currentPathPointPos(sel) {
    if (!sel) return null;
    if (sel.kind === 'handle') {
      const b = sel.ref;
      return { special: true, x: b.x, y: b.y, z: b.z, sx: b.motion.sizeX, sy: b.motion.sizeY, sz: b.motion.sizeZ };
    }
    if (sel.kind === 'animal') {
      const w = sel.ref.waypoints[sel.idx];
      return w ? { x: w.x, y: 0, z: w.z } : null;
    }
    const vals = getPlatformEndValues(sel.ref);
    return { x: vals[sel.idx], y: vals[sel.idx], z: 0 };
  }

  function togglePathDragForPlayer(player) {
    if (!isPathGunEquipped(player)) return false;
    const pe = getPathEdit(player);
    if (pe.menuOpen) return true;
    if (pe.dragging) {
      pe.dragging = false;
      pe.orig = null;
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, 'Path point placed');
      return true;
    }
    const pts = collectPathPoints();
    const target = pickPathPointForPlayer(player, pts);
    if (!target) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Aim at a path point cube (animal path or sliding platform)');
      return true;
    }
    pe.sel = target;
    pe.dragging = true;
    pe.orig = currentPathPointPos(target);
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, 'Dragging — Square: drop • Circle: cancel • R3: delete point • D-Pad Up/Down: raise/lower', 4000);
    return true;
  }

  function cancelPathDragForPlayer(player) {
    const pe = pathEdits.get(player?.id);
    if (!pe || !pe.dragging) return false;
    if (pe.orig && pe.sel && pe.sel.kind === 'handle') {
      let b = pe.sel.ref;
      applySpecialSize(b, pe.orig.sx, pe.orig.sy, pe.orig.sz);
      const nb = window.WorldEngine?.relocateMovingBlock?.(b, pe.orig.x, pe.orig.y, pe.orig.z);
      if (nb) pe.sel.ref = nb;
    } else if (pe.orig && pe.sel) {
      applyPathPointPosition(pe.sel, pe.orig.x, pe.orig.y, pe.orig.z);
    }
    pe.dragging = false;
    pe.orig = null;
    window.UIEngine?.showPlayerToast?.(player.id, 'Drag cancelled — point restored');
    return true;
  }

  function isPathDraggingForPlayer(player) {
    return !!pathEdits.get(player?.id)?.dragging;
  }

  function isPathMenuOpenForPlayer(player) {
    return !!pathEdits.get(player?.id)?.menuOpen;
  }

  // D-Pad up/down moves a dragged sliding-platform end point vertically (Up/Down platforms)
  function nudgePathDragForPlayer(player, dy) {
    const pe = pathEdits.get(player?.id);
    if (pe && pe.dragging && pe.sel && pe.sel.kind === 'handle' && pe.sel.idx === 10) {
      // Centre block: D-Pad up/down raises or lowers the whole platform one cell
      const b = pe.sel.ref;
      const nb = window.WorldEngine?.relocateMovingBlock?.(b, b.x, b.y + (dy > 0 ? 1 : -1), b.z);
      if (nb) pe.sel.ref = nb;
      return true;
    }
    if (!pe || !pe.dragging || !pe.sel || pe.sel.kind !== 'platform' || pe.sel.ref.type !== 'moving_ud') return false;
    const vals = getPlatformEndValues(pe.sel.ref);
    applyPathPointPosition(pe.sel, 0, vals[pe.sel.idx] + dy, 0);
    return true;
  }

  // D-Pad fine adjust while an S / R box is aimed at (or being dragged):
  //   S box: Up/Down = height • R box: Up/Down = width, Left/Right = depth
  function adjustPathHandleForPlayer(player, dir) {
    if (!isPathGunEquipped(player)) return false;
    const pe = getPathEdit(player);
    const pts = collectPathPoints();
    const target = getPathTargetForPlayer(player, pts);
    if (!target || target.kind !== 'handle' || (target.idx !== 11 && target.idx !== 12)) return false;
    const b = target.ref;
    const m = b.motion;
    let changed = false;
    if (target.idx === 11 && (dir === 'up' || dir === 'down')) {
      const sy = Math.max(0.2, Math.min(8, snapTo(m.sizeY + (dir === 'up' ? 0.25 : -0.25), 0.05)));
      changed = applySpecialSize(b, m.sizeX, sy, m.sizeZ);
    } else if (target.idx === 12) {
      if (dir === 'up' || dir === 'down') {
        const sx = Math.max(0.5, Math.min(30, m.sizeX + (dir === 'up' ? 0.5 : -0.5)));
        changed = applySpecialSize(b, sx, m.sizeY, m.sizeZ);
      } else {
        const sz = Math.max(0.5, Math.min(20, m.sizeZ + (dir === 'right' ? 0.5 : -0.5)));
        changed = applySpecialSize(b, m.sizeX, m.sizeY, sz);
      }
    } else {
      return false;
    }
    if (changed) {
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Size ${m.sizeX.toFixed(1)} x ${m.sizeY.toFixed(2)} x ${m.sizeZ.toFixed(1)} (W x H x D)`, 1200);
    }
    return true;
  }

  function deletePathPointForPlayer(player) {
    if (!isPathGunEquipped(player)) return false;
    const pe = getPathEdit(player);
    const pts = collectPathPoints();
    const target = getPathTargetForPlayer(player, pts);
    if (!target) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Aim at a path point to delete');
      return true;
    }
    if (target.kind !== 'animal') {
      window.UIEngine?.showPlayerToast?.(player.id, target.kind === 'handle' ? 'Only animal path points can be deleted' : 'Sliding platforms always keep their 2 end points');
      return true;
    }
    const a = target.ref;
    if (a.waypoints.length <= 2) {
      window.UIEngine?.showPlayerToast?.(player.id, 'An animal needs at least 2 path points');
      return true;
    }
    a.waypoints.splice(target.idx, 1);
    if (a.wpIndex > target.idx) a.wpIndex--;
    if (a.wpIndex >= a.waypoints.length) a.wpIndex = 0;
    pe.dragging = false;
    pe.orig = null;
    pe.menuOpen = false;
    pe.sel = { kind: 'animal', ref: a, idx: Math.min(target.idx, a.waypoints.length - 1) };
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, `Deleted path point (${a.waypoints.length} left)`);
    return true;
  }

  function openPathMenuForPlayer(player) {
    if (!isPathGunEquipped(player)) return false;
    const pe = getPathEdit(player);
    const pts = collectPathPoints();
    const target = getPathTargetForPlayer(player, pts);
    if (!target) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Aim at an animal path point to open its menu');
      return true;
    }
    if (target.kind !== 'animal') {
      window.UIEngine?.showPlayerToast?.(player.id, target.kind === 'handle' ? 'Only animal path points have an add-point menu' : 'Sliding platforms always have exactly 2 end points');
      return true;
    }
    pe.dragging = false;
    pe.sel = target;
    pe.menuOpen = true;
    window.SoundEngine?.playUseWeapon?.();
    pathMenuToast(player);
    return true;
  }

  function closePathMenuForPlayer(player, silent = false) {
    const pe = pathEdits.get(player?.id);
    if (!pe || !pe.menuOpen) return false;
    pe.menuOpen = false;
    if (!silent) window.UIEngine?.showPlayerToast?.(player.id, 'Path menu closed', 700);
    else window.UIEngine?.showPlayerToast?.(player.id, '', 1);
    return true;
  }

  // Adds a point halfway between the selected point and its neighbour (before = previous point, else next)
  function addPathPointForPlayer(player, where) {
    const pe = pathEdits.get(player?.id);
    if (!pe || !pe.menuOpen || !pe.sel || pe.sel.kind !== 'animal') return false;
    const a = pe.sel.ref;
    const wps = a.waypoints;
    const i = pe.sel.idx;
    const n = wps.length;
    if (!wps[i]) { closePathMenuForPlayer(player, true); return true; }
    const neighbourIdx = where === 'before' ? (i - 1 + n) % n : (i + 1) % n;
    const nb = wps[neighbourIdx];
    const cur = wps[i];
    const mid = { x: (cur.x + nb.x) / 2, z: (cur.z + nb.z) / 2 };
    // Insert so the new point sits between the two (cyclic path: before first = end of list)
    let insertAt;
    if (where === 'before') insertAt = (i === 0) ? n : i;
    else insertAt = i + 1;
    wps.splice(insertAt, 0, mid);
    if (a.wpIndex >= insertAt) a.wpIndex++;
    pe.sel = { kind: 'animal', ref: a, idx: insertAt };
    pe.menuOpen = false;
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, `Added path point (${wps.length} total)`);
    return true;
  }

  // ---- path menu: model + stacked node actions (pad: L1/R1 = model prev/next • R2 = add action • L2 = remove last • Square on menu = add before ...)
  function pathMenuInfo(player) {
    const pe = pathEdits.get(player?.id);
    if (!pe || !pe.menuOpen || !pe.sel || pe.sel.kind !== 'animal') return null;
    const a = pe.sel.ref, w = a.waypoints[pe.sel.idx];
    return w ? { pe, a, w } : null;
  }
  function pathMenuToast(player) {
    const i = pathMenuInfo(player);
    if (!i) return;
    const acts = (i.w.actions || []).map(x => x.type + (x.type === 'model' ? ':' + x.ref : x.type === 'speed' ? ':x' + x.value : ' ' + (x.time || 2) + 's')).join(' → ') || 'none';
    window.UIEngine?.showPlayerToast?.(player.id, `Point ${i.pe.sel.idx + 1} • Model: ${i.a.model || i.a.kind} • Actions: ${acts}\nSquare add BEFORE • Triangle add AFTER • X delete • L1/R1 model • R2 add action • L2 remove action • D-Pad Up = change last action's time/speed • Circle close`, 600000);
  }
  function pathMenuCycleModel(player, dir) {
    const i = pathMenuInfo(player);
    if (!i) return false;
    const choices = window.AnimalEngine?.modelChoices?.() || [];
    if (!choices.length) return true;
    const cur = choices.findIndex(c => c.ref === (i.a.model || i.a.kind));
    const next = choices[(cur + (dir > 0 ? 1 : -1) + choices.length) % choices.length];
    animalApplyModel(i.a, next.ref);
    window.SoundEngine?.playUseWeapon?.();
    pathMenuToast(player);
    return true;
  }
  function pathMenuAddAction(player) {
    const i = pathMenuInfo(player);
    if (!i) return false;
    if (!Array.isArray(i.w.actions)) i.w.actions = [];
    const last = i.w.actions[i.w.actions.length - 1];
    const ti = last ? (ANIMAL_ACTION_TYPES.indexOf(last.type) + 1) % ANIMAL_ACTION_TYPES.length : 0;
    const type = ANIMAL_ACTION_TYPES[ti];
    const act = { type, time: 2 };
    if (type === 'speed') { act.value = 2; delete act.time; }
    if (type === 'model') { act.ref = i.a.model || i.a.kind; delete act.time; }
    i.w.actions.push(act);
    window.SoundEngine?.playUseWeapon?.();
    pathMenuToast(player);
    return true;
  }
  function pathMenuRemoveAction(player) {
    const i = pathMenuInfo(player);
    if (!i || !i.w.actions || !i.w.actions.length) return !!i;
    i.w.actions.pop();
    if (!i.w.actions.length) delete i.w.actions;
    pathMenuToast(player);
    return true;
  }
  // tweak the LAST action: time +1s (wraps 10 → 1), speed x1/x2/x3/x0.5, model → next model
  function pathMenuTweakAction(player) {
    const i = pathMenuInfo(player);
    const last = i && i.w.actions && i.w.actions[i.w.actions.length - 1];
    if (!last) return !!i;
    if (last.type === 'speed') { const v = [0.5, 1, 2, 3]; last.value = v[(v.indexOf(last.value) + 1) % v.length]; }
    else if (last.type === 'model') {
      const ch = window.AnimalEngine?.modelChoices?.() || [];
      const k = ch.findIndex(c => c.ref === last.ref);
      if (ch.length) last.ref = ch[(k + 1) % ch.length].ref;
    } else last.time = (Number(last.time) || 2) >= 10 ? 1 : (Number(last.time) || 2) + 1;
    pathMenuToast(player);
    return true;
  }

  const pathLabelMats = new Map();
  function getPathLabelMaterial(text) {
    let m = pathLabelMats.get(text);
    if (m) return m;
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const g = cv.getContext('2d');
    g.font = 'bold 46px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 7;
    g.strokeStyle = '#0f172a';
    g.strokeText(text, 32, 36);
    g.fillStyle = '#ffffff';
    g.fillText(text, 32, 36);
    const tex = new THREE.CanvasTexture(cv);
    m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    pathLabelMats.set(text, m);
    return m;
  }

  function ensurePathAssets() {
    if (!pathCubeGeo) pathCubeGeo = new THREE.BoxGeometry(0.6, 0.6, 0.6);
    if (!pathMats.normal) {
      const mk = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthTest: false });
      pathMats.normal = mk(0x38bdf8, 0.9);
      pathMats.start = mk(0xf8fafc, 0.95);
      pathMats.hover = mk(0xfacc15, 1.0);
      pathMats.drag = mk(0xf43f5e, 1.0);
      pathMats.hCenter = mk(0xe879f9, 0.95);
      pathMats.hSize = mk(0xfb923c, 0.95);
      pathMats.hHeight = mk(0xa3e635, 0.95);
      pathMats.lineAnimal = new THREE.LineBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.95, depthTest: false });
      pathMats.lineLoop = new THREE.LineBasicMaterial({ color: 0x86efac, transparent: true, opacity: 0.45, depthTest: false });
      pathMats.linePlat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.95, depthTest: false });
    }
  }

  function clearPathGizmos() {
    if (!pathGizmoGroup) return;
    for (let i = pathGizmoGroup.children.length - 1; i >= 0; i--) {
      const ch = pathGizmoGroup.children[i];
      if (ch.isLine && ch.geometry) ch.geometry.dispose();
      pathGizmoGroup.remove(ch);
    }
    pathGizmoSig = '';
  }

  function updatePathGizmos(playersList) {
    const list = Array.isArray(playersList) ? playersList : (typeof players !== 'undefined' ? players : []);
    const users = isInActiveEditMode() ? list.filter(p => p && isPathGunEquipped(p)) : [];

    // Drop state of players who put the gun away
    for (const [pid, pe] of Array.from(pathEdits.entries())) {
      if (!users.some(p => p.id === pid)) {
        if (pe.menuOpen) window.UIEngine?.showPlayerToast?.(pid, '', 1);
        pathEdits.delete(pid);
      }
    }
    if (users.length === 0) {
      if (pathGizmoGroup) clearPathGizmos();
      return;
    }
    ensurePathAssets();
    if (!pathGizmoGroup) {
      pathGizmoGroup = new THREE.Group();
      pathGizmoGroup.renderOrder = 999;
      scene.add(pathGizmoGroup);
    }

    let pts = collectPathPoints();

    // Apply dragging from each player's aim
    for (const p of users) {
      const pe = getPathEdit(p);
      if (pe.dragging && pe.sel) {
        const cur = findPathPoint(pts, pe.sel);
        if (!cur) { pe.dragging = false; continue; }
        if (pe.sel.kind === 'handle') {
          dragSpecialHandle(p, pe, pts);
          continue;
        }
        const cell = getObjBuilderCursorCell(p, 0, false, 0);
        if (cell) {
          if (pe.sel.kind === 'animal') {
            applyPathPointPosition(pe.sel, cell.x, 0, cell.z);
          } else if (pe.sel.ref.type === 'moving_lr') {
            applyPathPointPosition(pe.sel, cell.x, 0, 0);
          }
        }
      }
    }
    pts = collectPathPoints();

    const hovers = [];
    for (const p of users) {
      const pe = getPathEdit(p);
      pe.hover = (pe.dragging || pe.menuOpen) ? pe.sel : pickPathPointForPlayer(p, pts);
      hovers.push({ sel: pe.hover, drag: pe.dragging });
    }

    const isHover = (pt) => hovers.find(h => h.sel && h.sel.ref === pt.ref && h.sel.idx === pt.idx);
    const sig = pts.map(pt => `${pt.x.toFixed(2)},${pt.y.toFixed(2)},${pt.z.toFixed(2)}${isHover(pt) ? (isHover(pt).drag ? 'D' : 'H') : ''}`).join('|');
    if (sig === pathGizmoSig) return;
    pathGizmoSig = sig;

    clearPathGizmos();
    pathGizmoSig = sig;

    const byRef = new Map();
    for (const pt of pts) {
      if (pt.kind !== 'handle') {
        if (!byRef.has(pt.ref)) byRef.set(pt.ref, []);
        byRef.get(pt.ref).push(pt);
      }
      const h = isHover(pt);
      const baseMat = pt.kind === 'handle'
        ? (pt.hid === 'center' ? pathMats.hCenter : (pt.hid === 'size' ? pathMats.hSize : pathMats.hHeight))
        : (pt.kind === 'animal' && pt.idx === 0 ? pathMats.start : pathMats.normal);
      const mat = h ? (h.drag ? pathMats.drag : pathMats.hover) : baseMat;
      const cube = new THREE.Mesh(pathCubeGeo, mat);
      cube.position.set(pt.x, pt.y, pt.z);
      if (h) cube.scale.setScalar(1.35);
      cube.renderOrder = 999;
      pathGizmoGroup.add(cube);
      // Label: path points show their number, scale handle shows S, resize handle shows R
      let label = null;
      if (pt.kind === 'animal' || pt.kind === 'platform') label = String(pt.idx + 1);
      else if (pt.hid === 'center') label = 'M';
      else if (pt.hid === 'size') label = 'S';
      else if (pt.hid === 'height') label = 'R';
      if (label) {
        const sprite = new THREE.Sprite(getPathLabelMaterial(label));
        sprite.position.set(pt.x, pt.y, pt.z);
        sprite.scale.setScalar(h ? 0.62 : 0.46);
        sprite.renderOrder = 1000;
        pathGizmoGroup.add(sprite);
      }
    }
    for (const [ref, group] of byRef.entries()) {
      group.sort((a, b) => a.idx - b.idx);
      if (group.length < 2) continue;
      const verts = group.map(pt => new THREE.Vector3(pt.x, pt.y, pt.z));
      const isAnimal = group[0].kind === 'animal';
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(verts), isAnimal ? pathMats.lineAnimal : pathMats.linePlat);
      line.renderOrder = 998;
      pathGizmoGroup.add(line);
      if (isAnimal && group.length > 2) {
        const closing = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([verts[verts.length - 1], verts[0]]),
          pathMats.lineLoop
        );
        closing.renderOrder = 998;
        pathGizmoGroup.add(closing);
      } else if (isAnimal && group.length === 2) {
        // two points: animal walks there and back along the same line
      }
    }
  }
  // =================== END PATH GUN ===================

  function updateActiveEditDrags(dt, playersList) {
    if (!activeEditDrags || activeEditDrags.size === 0) return;
    if (!isInActiveEditMode()) {
      for (const drag of activeEditDrags.values()) removeDragGhostMesh(drag);
      activeEditDrags.clear();
      return;
    }
    const list = Array.isArray(playersList) ? playersList : (typeof players !== 'undefined' ? players : []);
    for (const [pid, drag] of Array.from(activeEditDrags.entries())) {
      const p = list.find(pl => pl && pl.id === pid) || null;
      if (!p || !p.pos) {
        removeDragGhostMesh(drag);
        activeEditDrags.delete(pid);
        continue;
      }

      if (drag.kind === 'block') {
        const dest = getSelectedFaceDestinationForBlockDrag(p, drag);
        if (dest) {
          drag.targetX = dest.x;
          drag.targetY = dest.y;
          drag.targetZ = dest.z;
          if (drag.ghostMesh) {
            drag.ghostMesh.position.set(dest.x, dest.y, dest.z);
          }
        }
        continue;
      }

      const yaw = typeof p.yaw === 'number' ? p.yaw : 0;
      let nextX = p.pos.x + Math.sin(yaw) * drag.dist;
      let nextZ = p.pos.z + Math.cos(yaw) * drag.dist;
      let nextY = Math.max(0, p.pos.y + drag.offsetY);
      if (state.cameraMode === 'mouse' && window.InputEngine) {
        const aimPt = window.InputEngine.getAimedPlacePosition?.() || window.InputEngine.getAimedIntersection?.()?.point || null;
        if (aimPt && Number.isFinite(aimPt.x) && Number.isFinite(aimPt.z)) {
          nextX = aimPt.x;
          nextZ = aimPt.z;
          nextY = Math.max(0, Number.isFinite(aimPt.y) ? aimPt.y : (p.pos.y + drag.offsetY));
        }
      }

      if (drag.kind === 'car' && drag.car) {
        drag.car.pos.set(nextX, nextY, nextZ);
        if (drag.car.spawnPos) drag.car.spawnPos.set(nextX, nextY, nextZ);
        const cObj = drag.car.group || drag.car.mesh;
        if (cObj) {
          cObj.position.set(nextX, nextY, nextZ);
          cObj.rotation.y = drag.car.yaw || 0;
          cObj.scale.setScalar(typeof drag.car.scale === 'number' ? drag.car.scale : 1.0);
        }
      } else if (drag.kind === 'swing' && drag.swing) {
        drag.swing.pos.set(nextX, nextY, nextZ);
        if (drag.swing.group) {
          drag.swing.group.position.set(nextX, nextY, nextZ);
          drag.swing.group.rotation.y = drag.swing.yaw || 0;
          drag.swing.group.scale.setScalar(typeof drag.swing.scale === 'number' ? drag.swing.scale : 1.0);
        }
      } else if (drag.kind === 'slide' && drag.slide) {
        drag.slide.pos.set(nextX, nextY, nextZ);
        if (drag.slide.group) {
          drag.slide.group.position.set(nextX, nextY, nextZ);
          drag.slide.group.rotation.y = drag.slide.yaw || 0;
          drag.slide.group.scale.setScalar(typeof drag.slide.scale === 'number' ? drag.slide.scale : 1.0);
        }
      } else if (drag.kind === 'collectible' && drag.collectible) {
        drag.collectible.pos.set(nextX, nextY, nextZ);
        drag.collectible.baseY = nextY;
        if (drag.collectible.mesh) {
          drag.collectible.mesh.position.set(nextX, nextY, nextZ);
          drag.collectible.mesh.scale.setScalar(typeof drag.collectible.scale === 'number' ? drag.collectible.scale : 1.0);
        }
      }
    }
  }

  function resetEditDragForPlayer(player) {
    if (!player) return false;
    const drag = activeEditDrags.get(player.id);
    if (!drag) return false;
    removeDragGhostMesh(drag);
    if (drag.kind === 'block') {
      const curBlk = getBlock(drag.x, drag.y, drag.z);
      if (curBlk && (curBlk.x !== drag.initialX || curBlk.y !== drag.initialY || curBlk.z !== drag.initialZ)) {
        window.WorldEngine?.moveBlockToPosition?.(curBlk.x, curBlk.y, curBlk.z, drag.initialX, drag.initialY, drag.initialZ);
      }
    } else if (drag.kind === 'car' && drag.car && typeof drag.initialX === 'number') {
      drag.car.pos.set(drag.initialX, drag.initialY, drag.initialZ);
      if (drag.car.spawnPos) drag.car.spawnPos.set(drag.initialX, drag.initialY, drag.initialZ);
      const cObj = drag.car.group || drag.car.mesh;
      if (cObj) cObj.position.set(drag.initialX, drag.initialY, drag.initialZ);
    } else if (drag.kind === 'swing' && drag.swing && typeof drag.initialX === 'number') {
      drag.swing.pos.set(drag.initialX, drag.initialY, drag.initialZ);
      if (drag.swing.group) drag.swing.group.position.set(drag.initialX, drag.initialY, drag.initialZ);
    } else if (drag.kind === 'slide' && drag.slide && typeof drag.initialX === 'number') {
      drag.slide.pos.set(drag.initialX, drag.initialY, drag.initialZ);
      if (drag.slide.group) drag.slide.group.position.set(drag.initialX, drag.initialY, drag.initialZ);
    } else if (drag.kind === 'collectible' && drag.collectible && typeof drag.initialX === 'number') {
      drag.collectible.pos.set(drag.initialX, drag.initialY, drag.initialZ);
      drag.collectible.baseY = typeof drag.initialBaseY === 'number' ? drag.initialBaseY : drag.initialY;
      if (drag.collectible.mesh) drag.collectible.mesh.position.set(drag.initialX, drag.initialY, drag.initialZ);
    }
    activeEditDrags.delete(player.id);
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, 'Reset object to original position');
    return true;
  }

  function endEditDragForPlayer(player) {
    if (!player) return false;
    const drag = activeEditDrags.get(player.id);
    if (!drag) return false;
    activeEditDrags.delete(player.id);
    removeDragGhostMesh(drag);
    if (drag.kind === 'block') {
      const latestDest = getSelectedFaceDestinationForBlockDrag(player, drag);
      const tx = latestDest ? latestDest.x : (typeof drag.targetX === 'number' ? Math.round(drag.targetX) : drag.x);
      const ty = latestDest ? latestDest.y : (typeof drag.targetY === 'number' ? Math.round(drag.targetY) : drag.y);
      const tz = latestDest ? latestDest.z : (typeof drag.targetZ === 'number' ? Math.round(drag.targetZ) : drag.z);
      if (tx !== drag.initialX || ty !== drag.initialY || tz !== drag.initialZ) {
        const srcBlk = getBlock(drag.initialX, drag.initialY, drag.initialZ);
        const moved = window.WorldEngine?.moveBlockToPosition?.(drag.initialX, drag.initialY, drag.initialZ, tx, ty, tz);
        if (!moved && srcBlk && typeof removeBlock === 'function' && typeof setBlock === 'function') {
          const blkType = srcBlk.type;
          removeBlock(drag.initialX, drag.initialY, drag.initialZ, true);
          setBlock(tx, ty, tz, blkType, true);
        }
      }
      window.SoundEngine?.playUseWeapon?.();
      window.UIEngine?.showPlayerToast?.(player.id, `Moved block to (${tx}, ${ty}, ${tz})`);
      return true;
    }
    window.SoundEngine?.playUseWeapon?.();
    window.UIEngine?.showPlayerToast?.(player.id, 'Released object at new position');
    return true;
  }

  function setEditDragFireHeld(player, isHeld) {
    if (!player) return;
    const drag = activeEditDrags.get(player.id);
    if (isHeld) {
      const eq = getEquippedItemForPlayer(player);
      if (eq && (eq.id === 'edit_drag_gun' || eq.id === 'edit_special_drag_gun')) {
        if (!drag) {
          beginEditDragForPlayer(player, eq.id);
        }
      }
    }
  }

  // how many of a player's projectiles / bombs of one weapon exist right now (WeaponEngine.maxLiveBullets)
  if (window.WeaponEngine) {
    WeaponEngine.hooks.liveCount = (player, id) => {
      let n = projectiles.filter(pr => pr.weaponId === id && pr.ownerId === player.id).length;
      n += activeBombs.filter(b => b.kind === id && b.ownerId === player.id).length;
      if (id === 'boomerang' && hasActiveBoomerangForPlayer(player)) n++;
      return n;
    };
    WeaponEngine.hooks.onDrop = (player, id, why) => {
      const d = GameConfig.ITEM_DEFS[id];
      window.UIEngine?.showPlayerToast?.(player.id, `${d ? d.icon + ' ' + d.name : id} ${why === 'replaced' ? 'was replaced' : why === 'expired' ? 'ran out of time' : 'is gone'}`);
      window.UIEngine?.renderHotbar?.(); window.UIEngine?.updateSplitScreenOverlays?.(true);
    };
  }

  // Fires a gun / bow style weapon from its data (speed, life, damage, bullet skin ...). The bullet keeps the older kinds
  // ('gun' bullet, 'bow' arrow, 'rocket' explosive) so hit, shield and impact handling all keep working.
  function fireDataProjectile(player, item, wd) {
    const behaviour = (wd.projectile && wd.projectile.behaviour) || (wd.type === 'bow' ? 'arrow' : 'bullet');
    const isArrow = behaviour === 'arrow', isRocket = behaviour === 'rocket';
    if (!WeaponEngine.playSound(wd)) window.SoundEngine?.playShoot?.(isArrow ? 'bow' : 'gun');
    const dir = computeProjectileAimDirection(player, isArrow);
    let mesh = WeaponEngine.buildBullet(wd, player);
    if (!mesh) {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(isArrow ? 0.1 : 0.16, isArrow ? 0.1 : 0.16, isArrow ? 0.72 : 0.44), new THREE.MeshBasicMaterial({ color: isArrow ? 0xfde047 : 0x38bdf8 }));
    }
    const useEye = state.cameraMode === 'fps' || player.sniperZoomActive;
    const eyeH = player.crouching ? (useEye ? 0.36 : 0.48) : (useEye ? 1.45 : 1.15);
    mesh.position.set(player.pos.x + dir.x * 0.95, player.pos.y + eyeH + dir.y * 0.4, player.pos.z + dir.z * 0.95);
    mesh.lookAt(mesh.position.clone().add(dir));
    scene.add(mesh);
    const speed = Number(wd.speed) || 30;
    projectiles.push({
      kind: isArrow ? 'bow' : (isRocket ? 'rocket' : 'gun'),
      weaponId: wd.id,
      ownerId: player.id,
      vel: dir.multiplyScalar(speed),
      damage: player.isBot ? Math.round((wd.damage || 20) * 0.55) : (wd.damage || 20),
      radius: wd.radius || GameConfig.EXPLOSION_RADIUS,
      life: Number(wd.life) || 1.6,
      gravity: isArrow ? ((wd.projectile && Number(wd.projectile.gravity)) || 6.5) : 0,
      label: (wd.projectile && wd.projectile.label) || wd.name,
      mesh
    });
  }

  function performPrimaryAction(player) {
    if (!player) return;
    if (player.uiOpen) return;
    if (window.InventoryEngine && (state.screen !== 'edit' || state.isPreviewingEdit) && InventoryEngine.tryInteract(player)) return;
    // While driving, Square is the accelerator (handled in updateDriveableCarsSystem), not an attack/interact button.
    if (player.drivingCarId && (state.screen !== 'edit' || state.isPreviewingEdit)) return;
    const eqItem = getEquippedItemForPlayer(player);
    if (eqItem?.id === 'edit_drag_gun' || eqItem?.id === 'edit_special_drag_gun') {
      if (activeEditDrags.has(player.id)) {
        endEditDragForPlayer(player);
      } else {
        beginEditDragForPlayer(player, eqItem.id);
      }
      return;
    }
    if (eqItem?.editOnly && handleEditGunPrimaryAction(player, eqItem.id)) {
      return;
    }
    if (eqItem?.id === 'shield' && !isInActiveEditMode()) {
      player.shieldActive = true;
      syncShieldVisual(player);
      return;
    }
    if (!player.drivingCarId && (!state.screen || state.screen !== 'menu')) {
      const nearDoor = findNearbyDoorBlock(player, 2.1);
      if (nearDoor) {
        toggleDoorBlock(player, nearDoor);
        return;
      }
    }
    if (state.screen !== 'edit' || state.isPreviewingEdit) {
      const nearArrow = findNearbyStuckArrow(player, 1.85);
      if (nearArrow) {
        collectStuckArrowForPlayer(player, nearArrow);
        return;
      }
      if (player.sittingChair) {
        exitSeatBlock(player);
        return;
      }
      if (!player.drivingCarId && !player.swingId && !player.slideState) {
        const nearSeat = findNearbySittableBlock(player, 2.2);
        if (nearSeat) {
          enterSeatBlock(player, nearSeat);
          return;
        }
      }
      if (!mapClearedFlag) ensureSwingSpawned();
      if (!mapClearedFlag) ensureSlideSpawned();
      if (player.swingId) {
        return;
      }
      if (player.slideState) {
        if (player.slideState.phase === 'at_top') {
          player.slideState.phase = 'sliding';
          window.SoundEngine?.playJump?.(false);
        }
        return;
      }
      if (!player.drivingCarId && !player.zipState) {
        const nearSwing = findNearbySwingForPlayer(player, 3.2);
        if (nearSwing && enterSwingForPlayer(player, nearSwing)) return;
        const nearSlide = findNearbySlideLadderForPlayer(player, 3.2);
        if (nearSlide) {
          player.slideState = { phase: 'to_top', slideId: nearSlide.id };
          window.SoundEngine?.playUseWeapon?.();
          if (player.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showPlayerToast?.(player.id, 'Climbing to top of slide...');
          }
          return;
        }
      }
    }
    if (state.screen !== 'edit' || state.isPreviewingEdit) {
      if (player.drivingCarId) {
        return;
      }
      const nearCar = findNearbyCarForPlayer(player, 3.2);
      if (nearCar && enterCarForPlayer(player, nearCar)) {
        return;
      }
    }
    if (player.ropeState || player.poleState) return;   // hanging: Jump / Circle lets go
    if (state.screen !== 'edit' || state.isPreviewingEdit) {
      if (mechCanGrab(player) && !player.zipState) {
        const nr = player.activeRope || findNearbyRope(player);
        if (nr && attachPlayerToRope(player, nr)) return;
        const np = player.activePole || findNearbyPole(player);
        if (np && attachPlayerToPole(player, np)) return;
      }
      if (!player.zipState && (player.zipCooldown || 0) <= 0) {
        const nearbyZip = player.activeZipWire || findNearbyZipWireForPlayer(player, 3.6);
        if (nearbyZip && attachPlayerToZipWire(player, nearbyZip)) {
          return;
        }
      }
    }

    if (state.screen === 'edit' && !state.isPreviewingEdit) {
      if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget(null);
      const hit = getSelectedTileBlock(player)
        || ((player.id === 0 && state.cameraMode === 'fps')
          ? (window.InputEngine?.getAimedBlock() || getFacingBlockPos(player, 1.25))
          : getFacingBlockPos(player, 1.25));
      if (hit && removeBlock(hit.x, hit.y, hit.z, true)) {
        triggerWeaponAnimation(player, 'chop', 0.28);
      }
      return;
    }

    const item = getEquippedItemForPlayer(player);

    // data/weapons.json: the weapon's rule decides whether it may fire (ammo / charge / shared energy / live bullet limit)
    const wd = (window.WeaponEngine && item && item.fromWeaponData) ? WeaponEngine.get(item.id) : null;
    if (wd && wd.type !== 'shield') {
      const isRemoteDetonate = item.id === 'remote_bomb' && activeBombs.some(b => b.kind === 'remote_bomb' && b.ownerId === player.id);
      if (!isRemoteDetonate) {
        const verdict = WeaponEngine.canUse(player, wd);
        if (verdict !== true) {
          if (verdict !== 'wait' && !player.isBot && (player.id < 2 || state.playerCount <= 2)) window.UIEngine?.showPlayerToast?.(player.id, `${item.icon || ''} ${item.name}: ${verdict}`);
          return;
        }
        const spent = WeaponEngine.use(player, wd);
        if (spent.broke) window.UIEngine?.showPlayerToast?.(player.id, `${item.name} broke!`);
        window.UIEngine?.updateHudStats?.();
      }
    }

    if (wd && SPECIAL_TYPES.has(wd.type)) {
      if (!player.ctlRocket && !player.ropeState && !player.poleState) swPress(player, wd);
      return;
    }

    if (item && item.id === 'glider') {
      toggleGliderOnFire(player);
      triggerWeaponAnimation(player, 'swing', 0.22);
      return;
    }

    if (item && item.id === 'jetpack') {
      toggleJetpackOnFire(player);
      triggerWeaponAnimation(player, 'swing', 0.22);
      return;
    }

    if (item.id === 'place_apple') {
      if ((window.StateStore.matsOf(player).apple || 0) > 0 && player.hp < 100) {
        window.StateStore.matsOf(player).apple--;
        player.hp = Math.min(100, player.hp + 25);
        window.UIEngine?.updateMaterialsHUD();
        window.UIEngine?.updateHudStats();
        window.UIEngine?.showToast(`P${player.id + 1} ate a Crisp Apple (+25 HP)!`);
      } else {
        window.UIEngine?.showToast(player.hp >= 100 ? 'Already at full HP!' : 'No apples in inventory!');
      }
      return;
    }

    if (item.id === 'trip_wire') {
      fireTripWire(player);
      return;
    }
    if (item.id === 'fart_gun') {
      fireFartGun(player);
      return;
    }
    if (item.id === 'boomerang') {
      if (!hasActiveBoomerangForPlayer(player)) {
        player.boomerangCharging = true;
        player.boomerangCharge = Math.max(player.boomerangCharge || 0, 0.12);
      }
      return;
    }
    if (item.id === 'remote_bomb') {
      const hasRemote = activeBombs.some(b => b.kind === 'remote_bomb' && b.ownerId === player.id);
      if (hasRemote) {
        triggerWeaponAnimation(player, 'swing', 0.24);
        detonatePlayerRemoteBombs(player);
        return;
      }
      triggerWeaponAnimation(player, 'swing', 0.28);
      throwBombDevice(player, 'remote_bomb');
      return;
    }

    if (item.id === 'mine' || item.id === 'time_bomb') {
      triggerWeaponAnimation(player, 'swing', 0.28);
      throwBombDevice(player, item.id);
      return;
    }

    triggerWeaponAnimation(player, item.animType || 'swing', item.animType === 'shoot' ? 0.28 : 0.34);
    const dataProjectile = !!(wd && (wd.type === 'gun' || wd.type === 'bow') && !wd.special);
    if (!dataProjectile && !['bazooka', 'bow', 'gun', 'simple_gun', 'sniper'].includes(item.id)) {
      window.SoundEngine?.playUseWeapon?.();
    }

    const forwardVec = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));

    if (dataProjectile) {
      fireDataProjectile(player, item, wd);
      return;
    }

    if (item.id === 'bazooka') {
      window.SoundEngine?.playShoot?.('bazooka');
      const dir = computeProjectileAimDirection(player, false);
      const rocketGroup = new THREE.Group();
      const casing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 0.54, 10),
        new THREE.MeshLambertMaterial({ color: 0x475569, metalness: 0.7, roughness: 0.25 })
      );
      casing.rotation.x = Math.PI / 2;
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.12, 0.22, 10),
        new THREE.MeshBasicMaterial({ color: 0xf97316 })
      );
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 0.36;
      rocketGroup.add(casing, tip);

      const eyeH = player.crouching
        ? (state.cameraMode === 'fps' ? 0.36 : 0.48)
        : (state.cameraMode === 'fps' ? 1.45 : 1.15);
      rocketGroup.position.set(
        player.pos.x + dir.x * 0.95,
        player.pos.y + eyeH + dir.y * 0.4,
        player.pos.z + dir.z * 0.95
      );
      rocketGroup.lookAt(rocketGroup.position.clone().add(dir));
      scene.add(rocketGroup);

      projectiles.push({
        kind: 'rocket',
        ownerId: player.id,
        vel: dir.multiplyScalar(28),
        damage: player.isBot ? 28 : (item.damage || 55),
        radius: item.radius || GameConfig.EXPLOSION_RADIUS,
        life: 2.2,
        mesh: rocketGroup
      });
      return;
    }

    if (item.id === 'bow' || item.id === 'gun' || item.id === 'simple_gun' || item.id === 'sniper') {
      window.SoundEngine?.playShoot?.(item.id);
      const isBow = item.id === 'bow';
      const isSimple = item.id === 'simple_gun';
      const isSniper = item.id === 'sniper';
      const dir = computeProjectileAimDirection(player, isBow);
      const projColor = isBow ? 0xfde047 : (isSniper ? 0x7dd3fc : (isSimple ? 0xfb923c : 0x38bdf8));
      const projMesh = new THREE.Mesh(
        new THREE.BoxGeometry(isBow ? 0.1 : (isSniper ? 0.11 : 0.16), isBow ? 0.1 : (isSniper ? 0.11 : 0.16), isBow ? 0.72 : (isSniper ? 0.95 : 0.44)),
        new THREE.MeshBasicMaterial({ color: projColor })
      );
      const useEye = state.cameraMode === 'fps' || player.sniperZoomActive;
      const eyeH = player.crouching
        ? (useEye ? 0.36 : 0.48)
        : (useEye ? 1.45 : 1.15);
      projMesh.position.set(
        player.pos.x + dir.x * 0.95,
        player.pos.y + eyeH + dir.y * 0.4,
        player.pos.z + dir.z * 0.95
      );
      projMesh.lookAt(projMesh.position.clone().add(dir));
      scene.add(projMesh);

      const projSpeed = isBow ? 24 : (isSniper ? 68 : (isSimple ? 30 : 36));
      projectiles.push({
        kind: item.id,
        ownerId: player.id,
        vel: dir.multiplyScalar(projSpeed),
        damage: player.isBot ? Math.round((item.damage || 20) * 0.55) : item.damage,
        life: isSniper ? 2.2 : 1.6,
        mesh: projMesh
      });
      return;
    }

    if (item.id === 'clone') {
      if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget(null);
      performCloneSceneryAction(player);
      return;
    }

    const meleeReach = Math.min(item.range || GameConfig.MELEE_MAX_REACH, GameConfig.MELEE_MAX_REACH);

    for (const otherP of players) {
      if (otherP.id === player.id) continue;
      const toOther = otherP.pos.clone().sub(player.pos);
      const dist = toOther.length();
      if (dist <= meleeReach) {
        const align = dist > 0.01 ? forwardVec.dot(toOther.clone().setY(0).normalize()) : 1;
        if (align > 0.35) {
          const dmg = player.isBot ? Math.round((item.damage || 15) * 0.6) : (item.damage || 16);
          damagePlayer(otherP, dmg, forwardVec, item.knockback || 8, `P${player.id + 1}'s ${item.name}`, player.id);
          return;
        }
      }
    }

    for (const car of driveableCars) {
      if (!car || !car.pos || car.driverId === player.id) continue;
      const toCar = new THREE.Vector3(car.pos.x - player.pos.x, 0, car.pos.z - player.pos.z);
      const dist = toCar.length();
      if (dist <= meleeReach + 1.4 && Math.abs(car.pos.y - player.pos.y) <= 2.0) {
        const align = dist > 0.01 ? forwardVec.dot(toCar.normalize()) : 1;
        if (align > 0.35) {
          damageCar(car, player.isBot ? Math.round((item.damage || 15) * 0.6) : (item.damage || 16), player.id, `P${player.id + 1}'s ${item.name}`);
          return;
        }
      }
    }

    if (item.id === 'sword') {
      const grassTarget = findNearbyMeleeBlock(player, meleeReach, null);
      if (grassTarget && (grassTarget.type === 'short_grass' || grassTarget.type === 'tall_grass')) {
        window.UIEngine?.showPlayerToast?.(player.id, "Can't cut grass with a sword!");
      }
      return;
    }
    if (player.isBot) return;

    for (let i = animals.length - 1; i >= 0; i--) {
      const a = animals[i];
      const dist = a.pos.distanceTo(player.pos);
      if (dist <= meleeReach) {
        a.hp -= item.damage || 15;
        a.hitFlash = 0.2;
        if (a.hp <= 0) {
          awardPlayerPoints(player.id, 25, a.kind);
          dropAnimalLoot(a);
          scene.remove(a.mesh);
          animals.splice(i, 1);
        } else {
          window.UIEngine?.showToast(`Hit ${a.kind} (${a.hp} HP left)`);
        }
        return;
      }
    }

    if (item.id === 'axe' || item.id === 'pickaxe') {
      if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget(null);
      const nearbyBlock = findNearbyMeleeBlock(player, meleeReach, item.id);
      if (nearbyBlock && !spendBreakPoint(player)) return;
      if (nearbyBlock) {
        const bDef = GameConfig.BLOCK_DEFS[nearbyBlock.type];
        const label = bDef.label;
        if (bDef.drop) {
          spawnDroppedMaterial(bDef.drop, nearbyBlock.x, nearbyBlock.y, nearbyBlock.z);
          spawnDroppedMaterial(bDef.drop, nearbyBlock.x + 0.15, nearbyBlock.y, nearbyBlock.z - 0.15);
        }
        removeBlock(nearbyBlock.x, nearbyBlock.y, nearbyBlock.z, true);
        awardPlayerPoints(player.id, 5);
        window.UIEngine?.showToast(`Used ${item.name} on ${label}`);
      } else {
        window.UIEngine?.showPlayerToast?.(player?.id ?? 0, item.id === 'axe' ? 'Axe only removes Wood blocks!' : 'Pickaxe only removes Stone blocks!');
      }
      return;
    }

    if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget(null);
    const nearbyBlock = findNearbyMeleeBlock(player, meleeReach, null);

    if (nearbyBlock && !spendBreakPoint(player)) return;
    if (nearbyBlock) {
      const bDef = GameConfig.BLOCK_DEFS[nearbyBlock.type];
      const toolMatch = item.gather && bDef.tool === item.gather;
      const label = bDef.label;

      if (bDef.drop) {
        const count = toolMatch ? 2 : 1;
        spawnDroppedMaterial(bDef.drop, nearbyBlock.x, nearbyBlock.y, nearbyBlock.z);
        if (count > 1) spawnDroppedMaterial(bDef.drop, nearbyBlock.x + 0.15, nearbyBlock.y, nearbyBlock.z - 0.15);
      }
      removeBlock(nearbyBlock.x, nearbyBlock.y, nearbyBlock.z, true);
      awardPlayerPoints(player.id, 5);
      window.UIEngine?.showPlayerToast?.(player?.id ?? 0, toolMatch ? `Used ${item.name} on ${label} (Bonus yield!)` : `Used ${item.name} on ${label}`);
    }
  }


  let zipPreviewLines = WorldEngine.getActiveContext().zipPreviewLines;
  let connectedZipKeysByType = WorldEngine.getActiveContext().connectedZipKeysByType;

  function getZipCoordKey(x, y, z) {
    return `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
  }

  function findFreeMatchingZipBlock(zipType, newX, newY, newZ) {
    if (!zipType || !/^zip[1-8]$/.test(zipType)) return null;
    if (typeof blocksMap === 'undefined' || !blocksMap) return null;
    const usedSet = connectedZipKeysByType.get(zipType) || new Set();
    const newKey = getZipCoordKey(newX, newY, newZ);

    let bestBlock = null;
    let bestDist = Infinity;

    for (const [, b] of blocksMap.entries()) {
      if (!b || b.type !== zipType) continue;
      const bKey = getZipCoordKey(b.x, b.y, b.z);
      if (bKey === newKey) continue;
      if (usedSet.has(bKey)) continue;
      const d = Math.hypot(b.x - newX, b.y - newY, b.z - newZ);
      if (d < bestDist) {
        bestDist = d;
        bestBlock = b;
      }
    }
    return bestBlock;
  }

  function connectAndDrawYellowZipLine(zipType, x1, y1, z1, x2, y2, z2) {
    if (!scene || typeof THREE === 'undefined') return;
    const k1 = getZipCoordKey(x1, y1, z1);
    const k2 = getZipCoordKey(x2, y2, z2);
    if (!connectedZipKeysByType.has(zipType)) {
      connectedZipKeysByType.set(zipType, new Set());
    }
    const usedSet = connectedZipKeysByType.get(zipType);
    usedSet.add(k1);
    usedSet.add(k2);

    const pts = [
      new THREE.Vector3(x1, y1 + 0.35, z1),
      new THREE.Vector3(x2, y2 + 0.35, z2)
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: 0xffff00 });
    const line = new THREE.Line(geo, mat);
    line.name = `zip_link_${zipType}_${k1}_${k2}`;
    scene.add(line);
    zipPreviewLines.push(line);
  }

  function performPlaceAction(player) {
    if (!player || player.drivingCarId || player.uiOpen) return;
    if (window.InventoryEngine && (state.screen !== 'edit' || state.isPreviewingEdit) && InventoryEngine.tryEdit(player)) return;
    if (isInActiveEditMode()) {
      const eq = getEquippedItemForPlayer(player);
      if (eq?.editOnly || eq?.id === 'edit_create_gun' || eq?.id === 'edit_rotate_gun' || eq?.id === 'edit_scale_gun' || eq?.id === 'edit_replace_gun' || eq?.id === 'edit_delete_gun' || eq?.id === 'edit_mass_delete_gun' || eq?.id === 'edit_mass_select_gun' || eq?.id === 'edit_special_rotate_gun' || eq?.id === 'edit_special_scale_gun' || eq?.id === 'edit_special_replace_gun' || eq?.id === 'edit_drag_gun' || eq?.id === 'edit_special_drag_gun') {
        return;
      }
    }
    if (state.screen === 'edit' && !state.isPreviewingEdit) {
      if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget(null);
      let pos = getAimedFaceCreatePos(player) || getFacingBlockPos(player, 1.25);
      if (state.cameraMode !== 'fps' && pos && getBlock(pos.x, pos.y, pos.z)) {
        pos = { x: pos.x, y: pos.y + 1, z: pos.z };
      }
      const sel = state.editSelectedBlock || player.editBlockType || 'grass';
      if (collectKindOf(sel)) {
        spawnCollectible(collectKindOf(sel), pos.x, pos.y, pos.z);
        triggerWeaponAnimation(player, 'swing', 0.22);
        return;
      }
      if (sel && sel.startsWith('drop_')) {
        const matType = sel.replace('drop_', '');
        spawnDroppedMaterial(matType, pos.x, pos.y, pos.z);
        triggerWeaponAnimation(player, 'swing', 0.22);
        return;
      }
      if (sel && sel.startsWith('trap_')) {
        const tType = sel.replace('trap_', '');
        placeTrapInWorld(tType, pos.x, Math.max(0, pos.y - 1), pos.z, player.id);
        triggerWeaponAnimation(player, 'swing', 0.22);
        return;
      }
      if (sel === 'spawn_car_red' || sel === 'spawn_car_amber') {
        if (scene) {
          const isRed = sel === 'spawn_car_red';
          const gy = Math.max(1, getCarGroundHeight(pos.x, pos.z, player.yaw || 0, 1.0));
          const built = createCarMesh(isRed ? 0xe11d48 : 0xf59e0b, isRed ? 0x38bdf8 : 0xa78bfa);
          built.group.position.set(pos.x, gy, pos.z);
          built.group.rotation.y = player.yaw || 0;
          built.group.scale.setScalar(1.0);
          scene.add(built.group);
          driveableCars.push({
            id: nextCarId++,
            slot: isRed ? 0 : 1,
            variant: isRed ? 'red' : 'amber',
            isCustomPlaced: true,
            scale: 1.0,
            spawnPos: new THREE.Vector3(pos.x, gy, pos.z),
            pos: new THREE.Vector3(pos.x, gy, pos.z),
            yaw: player.yaw || 0,
            speed: 0,
            maxSpeed: 19.5,
            accel: 14.0,
            brakeDecel: 26.0,
            coastDecel: 5.5,
            driverId: null,
            hitCooldowns: new Map(),
            group: built.group,
            mesh: built.group,
            wheels: built.wheels,
            promptSprite: built.promptSprite
          });
          triggerWeaponAnimation(player, 'swing', 0.22);
        }
        return;
      }
      if (sel === 'spawn_swing') {
        if (scene && addSwingAt(pos.x, pos.z)) {
          triggerWeaponAnimation(player, 'swing', 0.22);
        }
        return;
      }
      if (sel === 'spawn_slide') {
        if (scene && addSlideAt(pos.x, pos.z)) {
          triggerWeaponAnimation(player, 'swing', 0.22);
        }
        return;
      }
      const targetType = (typeof sel === 'string' && sel) ? sel : 'grass';
    if (setBlock(pos.x, pos.y, pos.z, targetType, true)) {
        if (sel && /^zip[1-8]$/.test(sel)) {
          const matchZip = findFreeMatchingZipBlock(sel, pos.x, pos.y, pos.z);
          if (matchZip) {
            connectAndDrawYellowZipLine(sel, pos.x, pos.y, pos.z, matchZip.x, matchZip.y, matchZip.z);
            if (player && (player.id < 2 || state.playerCount <= 2)) {
              window.UIEngine?.showPlayerToast?.(player.id, `Linked ${sel.toUpperCase()} with yellow line!`);
            }
          }
        }
        triggerWeaponAnimation(player, 'swing', 0.22);
      }
      return;
    }

    const item = getEquippedItemForPlayer(player);
    if (item.id === 'sniper') {
      toggleSniperZoom(player);
      return;
    }
    if (item.category === 'explosive' && item.id !== 'bazooka') {
      triggerWeaponAnimation(player, 'swing', 0.28);
      throwBombDevice(player, item.id);
      return;
    }

    if (player.id === 0 && state.cameraMode === 'fps') window.InputEngine?.updateRaycastTarget(null);
    const pos = getSelectedTilePlacePos(player, 40) || (player.id === 0 ? window.InputEngine?.getAimedPlacePosition() : null) || getForwardGridCell(player, 1.5);

    if (item.category === 'trap' && item.trapType) {
      placeTrapInWorld(item.trapType, pos.x, Math.max(0, pos.y - 1), pos.z, player.id);
      triggerWeaponAnimation(player, 'swing', 0.24);
      window.UIEngine?.showToast(`P${player.id + 1} placed ${item.name}!`);
      return;
    }

    if (player.id === 0 && state.heldBlockType) {
      setBlock(pos.x, pos.y, pos.z, state.heldBlockType, true);
      triggerWeaponAnimation(player, 'swing', 0.24);
      window.UIEngine?.showPlayerToast?.(player?.id ?? 0, `Placed ${GameConfig.BLOCK_DEFS[state.heldBlockType]?.label}`);
      state.heldBlockType = null;
      window.UIEngine?.renderHotbar();
      return;
    }

    if (window.StateStore.matsOf(player).wood > 0) {
      window.StateStore.matsOf(player).wood--;
      setBlock(pos.x, pos.y, pos.z, 'wood', true);
      triggerWeaponAnimation(player, 'swing', 0.24);
      window.UIEngine?.updateMaterialsHUD();
      window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'Placed Wood block (-1 Wood)');
    } else if (window.StateStore.matsOf(player).stone > 0) {
      window.StateStore.matsOf(player).stone--;
      setBlock(pos.x, pos.y, pos.z, 'stone', true);
      triggerWeaponAnimation(player, 'swing', 0.24);
      window.UIEngine?.updateMaterialsHUD();
      window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'Placed Stone block (-1 Stone)');
    } else {
      window.UIEngine?.showToast('Gather Wood or Stone or craft a Trap/Bomb to place!');
    }
  }

  function craftRecipe(recipeId) {
    const r = GameConfig.RECIPES.find(x => x.id === recipeId);
    if (!r) return;

    for (const [mat, amt] of Object.entries(r.cost)) {
      if ((window.StateStore.matsOf(players[0])[mat] || 0) < amt) {
        window.UIEngine?.showToast(`Need ${amt} ${mat} to craft ${r.label}`);
        return;
      }
    }

    for (const [mat, amt] of Object.entries(r.cost)) {
      window.StateStore.matsOf(players[0])[mat] -= amt;
    }

    if (r.out === 'hat') {
      state.character.wearHat = true;
      syncPlayerRigsWithCharacter();
    } else if (r.out === 'tail') {
      state.character.wearTail = true;
      syncPlayerRigsWithCharacter();
    } else if (r.out === 'place_apple') {
      window.StateStore.matsOf(players[0]).apple = (window.StateStore.matsOf(players[0]).apple || 0) + (r.qty || 1);
    }

    for (const p of players) {
      if (!p.inventory.includes(r.out)) {
        p.inventory.push(r.out);
      }
      if (p.id === 0) {
        p.selectedSlotIndex = p.inventory.indexOf(r.out);
      }
    }

    window.UIEngine?.updateMaterialsHUD();
    window.UIEngine?.renderHotbar();
    window.UIEngine?.renderCraftingModal();
    saveAllSettings();
    window.UIEngine?.showToast(`Crafted ${r.label}!`);
  }

  function getPlayerCharacterConfig(index) {
    if (index === 0) return structuredClone(state.character);
    const pal = GameConfig.PLAYER_PALETTES[index] || GameConfig.PLAYER_PALETTES[index % GameConfig.PLAYER_PALETTES.length];
    return {
      ...state.character,
      name: pal.name,
      shirtColor: pal.shirt,
      skinColor: pal.skin,
      pantsColor: pal.pants,
      accentColor: pal.accent
    };
  }

  function ensureShieldInInventories() {
    if (!Array.isArray(players) || isInActiveEditMode()) return;   // no shield in edit mode
    for (const p of players) {
      if (p && Array.isArray(p.inventory) && !p.inventory.includes('shield')) {
        p.inventory.push('shield');
      }
    }
  }

  function resetPlayers() {
    endLevelSimulation();
    rebuildZipWireVisuals();
    for (const p of allPlayers) {
      p.rig?.root?.parent?.remove(p.rig.root);
      if (p.trajectoryVis) {
        p.trajectoryVis.line?.parent?.remove(p.trajectoryVis.line);
        p.trajectoryVis.marker?.parent?.remove(p.trajectoryVis.marker);
      }
    }
    allPlayers.length = 0;
    const spawnLevel = WorldEngine.getActiveContext();

    const count = Math.max(1, Math.min(GameConfig.MAX_PLAYERS, state.playerCount));
    for (let i = 0; i < count; i++) {
      const sp = findSpawnPointForPlayer(i);
      const cfg = getPlayerCharacterConfig(i);
      const ent = createPlayerEntity(i, sp.x, sp.z, cfg, sp.y);
      initPlayerMatchStats(ent);
      ent.sprintEnergy = SPRINT_MAX_ENERGY;
      ent.sprinting = false;
      ent.sprintDepletedLock = false;
      ent.stickyTimer = 0;
      ent.stickyTileKey = null;
      ent.lastStickyTileKey = null;
      ent.stickyCooldowns = {};
      ent.prevMoveMag = 0;
      ent.activeTeleportTile = null;
      ent.teleportCooldown = 0;
      ent.suppressJumpOnTeleport = false;
      ent.teleportState = null;
      ent.teleportFxGroup = null;
      ent.clonedSceneryType = null;
      ent.disguiseActive = false;
      ent.disguiseMesh = null;
      ent.nearbySceneryTarget = null;
      if (Array.isArray(ent.inventory)) {
        if (!ent.inventory.includes('glider')) ent.inventory.push('glider');
        if (!ent.inventory.includes('jetpack')) ent.inventory.push('jetpack');
        if (!ent.inventory.includes('shield')) ent.inventory.push('shield');
        syncPlayerWeaponsForCurrentMode(ent);
      }
      // New players always start in the level that is active when the world is (re)built.
      ent.roomName = spawnLevel.name;
      allPlayers.push(ent);
    }
    window.UIEngine?.renderHotbar();
    window.UIEngine?.updateHudStats();
    window.UIEngine?.updateSplitScreenOverlays(true);
    window.UIEngine?.updateSameScreenRoster();
    for (const p of allPlayers) syncPlayerWeaponsForCurrentMode(p);
  }

  function syncPlayerRigsWithCharacter() {
    const p0 = allPlayers[0];
    if (!p0) return;
    const oldPos = p0.pos.clone();
    const oldYaw = p0.yaw;
    const home = WorldEngine.getPlayerContext(p0)?.group || scene;
    p0.rig.root.parent?.remove(p0.rig.root);
    p0.rig = buildBlockyCharacterRig(state.character);
    p0.rig.root.position.copy(oldPos);
    p0.yaw = oldYaw;
    home.add(p0.rig.root);
  }

  // Slopes, slope corners and stairs are walkable: their cell only blocks the player where the
  // surface at (tx, tz) is higher than `maxRise` above the player's feet (a wall, not a ramp).
  const SURFACE_STEP_UP = 0.62;
  // slide tiles
  const SLIDE_ACCEL = 17.0;       // downhill acceleration on a full-steepness slide tile
  const SLIDE_STEER = 5.0;        // how much the player can steer while sliding
  const SLIDE_DRAG = 0.22;        // per-second speed loss
  const SLIDE_MAX_SPEED = 15.0;
  const SLIDE_BOUNCE = 0.7;       // speed kept (and reversed) when a wall is hit
  const SLIDE_COAST_TIME = 0.9;   // seconds momentum is kept after the slide ends
  const SURFACE_STEP_DOWN = 0.62;
  function cellBlocksPlayer(gx, gy, gz, tx, tz, py, maxRise) {
    const b = getBlock(gx, gy, gz);
    if (!b) return false;
    if (WorldEngine.isSurfaceBlock(b)) {
      const surfY = WorldEngine.getSurfaceBlockHeight(b, tx, tz);
      return surfY > py + maxRise;
    }
    return isSolidAt(gx, gy, gz);
  }

  // ---- solid props: cars, swing sets, slides and furniture (chairs, beds, benches, crates ...) -------------
  // These are not blocks in the grid, so they get oriented box "volumes" (position space, y0..y1 = feet height range).
  // A player cannot walk into a volume whose top is more than PROP_STEP above their feet, but CAN jump on top of
  // the ones marked `standable` (cars and furniture) and stand there.
  const PROP_STEP = 0.2;
  const PROP_PLAYER_R = 0.26;
  const PROP_DECOR_TYPES = new Set(['scenery_pot', 'scenery_vase', 'scenery_sign', 'scenery_crate', 'scenery_chest']);
  const PROP_FURNITURE_KINDS = new Set(['chair', 'bench', 'stool', 'bed']);
  const furnitureCache = { map: null, size: -1, t: 0, list: [] };

  function isFurniturePropBlock(b) {
    if (!b || b.type === 'trap_bed' || b.type === 'trap_chair') return false;
    if (PROP_DECOR_TYPES.has(b.type)) return true;
    const def = GameConfig.BLOCK_DEFS[b.type];
    if (def?.sittable) return true;
    const kind = window.TilesetEngine?.lookup?.(b.type)?.data?.metadata?.interactive;
    return PROP_FURNITURE_KINDS.has(kind);
  }

  function getFurnitureBlocks() {
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    if (furnitureCache.map !== blocksMap || furnitureCache.size !== blocksMap.size || now - furnitureCache.t > 400) {
      furnitureCache.map = blocksMap;
      furnitureCache.size = blocksMap.size;
      furnitureCache.t = now;
      const list = [];
      for (const b of blocksMap.values()) {
        if (b && !b.isBatched && isFurniturePropBlock(b)) list.push(b);
      }
      furnitureCache.list = list;
    }
    return furnitureCache.list;
  }

  function pushPropVolume(out, ox, oz, yaw, sc, lx, lz, hx, hz, y0, y1, extra) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    out.push(Object.assign({
      cx: ox + (lx * c + lz * s) * sc,
      cz: oz + (-lx * s + lz * c) * sc,
      c, s, hx: hx * sc, hz: hz * sc, y0, y1
    }, extra || null));
  }

  function insidePropVolume(v, x, z, margin) {
    const dx = x - v.cx;
    const dz = z - v.cz;
    const lx = dx * v.c - dz * v.s;
    const lz = dx * v.s + dz * v.c;
    return Math.abs(lx) <= v.hx + margin && Math.abs(lz) <= v.hz + margin;
  }

  function pushCarVolumes(out, car) {
    const sc = (typeof car.scale === 'number' && car.scale > 0) ? car.scale : 1;
    const yaw = car.yaw || 0;
    // chassis (full footprint) and the smaller cabin on top of it
    pushPropVolume(out, car.pos.x, car.pos.z, yaw, sc, 0, 0, 0.88, 1.58, car.pos.y, car.pos.y + 0.86 * sc, { standable: true, car });
    pushPropVolume(out, car.pos.x, car.pos.z, yaw, sc, 0, -0.15, 0.72, 0.78, car.pos.y + 0.86 * sc, car.pos.y + 1.3 * sc, { standable: true, car });
  }

  function collectPropVolumes(exceptPlayer) {
    const out = [];
    for (const car of driveableCars) {
      if (!car || !car.pos) continue;
      if (exceptPlayer && car.driverId === exceptPlayer.id) continue;
      pushCarVolumes(out, car);
    }
    for (const sw of swingProps) {
      if (!sw || !sw.pos) continue;
      const sc = (typeof sw.scale === 'number' && sw.scale > 0) ? sw.scale : 1;
      const yaw = sw.yaw || 0;
      pushPropVolume(out, sw.pos.x, sw.pos.z, yaw, sc, -1.1, 0, 0.13, 0.13, sw.pos.y, sw.pos.y + 3.2 * sc, { swing: sw });
      pushPropVolume(out, sw.pos.x, sw.pos.z, yaw, sc, 1.1, 0, 0.13, 0.13, sw.pos.y, sw.pos.y + 3.2 * sc, { swing: sw });
      if (sw.riderId === null || sw.riderId === undefined) {
        pushPropVolume(out, sw.pos.x, sw.pos.z, yaw, sc, 0, 0, 0.48, 0.26, sw.pos.y + 0.92 * sc, sw.pos.y + 1.08 * sc, { swing: sw });
      }
    }
    for (const sl of slideProps) {
      if (!sl || !sl.pos) continue;
      const sc = (typeof sl.scale === 'number' && sl.scale > 0) ? sl.scale : 1;
      const yaw = sl.yaw || 0;
      // ladder
      pushPropVolume(out, sl.pos.x, sl.pos.z, yaw, sc, 0, -2.2, 0.66, 0.14, sl.pos.y, sl.pos.y + 2.7 * sc, { slide: sl });
      // the chute is tilted (see createSlideMesh): approximate it with a run of short boxes that follow it down
      const tilt = Math.tan(0.52);
      const zA = -1.56, zB = 2.26, n = 6;
      for (let i = 0; i < n; i++) {
        const za = zA + (zB - zA) * (i / n);
        const zb = zA + (zB - zA) * ((i + 1) / n);
        const yHi = 1.35 - (za - 0.35) * tilt + 0.1;
        const yLo = 1.35 - (zb - 0.35) * tilt - 0.1;
        pushPropVolume(out, sl.pos.x, sl.pos.z, yaw, sc, 0, (za + zb) * 0.5, 0.66, (zb - za) * 0.5, sl.pos.y + yLo * sc, sl.pos.y + yHi * sc, { slide: sl });
      }
    }
    for (const b of getFurnitureBlocks()) {
      const def = WorldEngine.getEffectiveTileDef ? WorldEngine.getEffectiveTileDef(b.type) : null;
      const dims = def?.dimensions3d || { x: 0.8, y: 0.8, z: 0.8 };
      const sc = (typeof b.tileScale === 'number' && b.tileScale > 0) ? b.tileScale : 1;
      let yaw = 0;
      if (b.mesh && typeof b.mesh.rotation?.y === 'number') yaw = b.mesh.rotation.y;
      else if (typeof b.rotationDeg === 'number') yaw = (b.rotationDeg * Math.PI) / 180;
      const y0 = b.y - 0.5 * sc;
      pushPropVolume(out, b.x, b.z, yaw, sc, 0, 0, Math.max(0.12, dims.x * 0.5), Math.max(0.12, dims.z * 0.5), y0, y0 + Math.max(0.2, dims.y) * sc, { standable: true, block: b });
    }
    return out;
  }

  // true when moving the player (feet at py) to (tx,tz) would walk them into a prop. A player who is already
  // overlapping that prop (exited a seat, was dropped there ...) may always walk out of it.
  function propBlocksMove(player, tx, tz, py, isCrawling) {
    const vols = collectPropVolumes(player);
    if (vols.length === 0) return false;
    const bodyTop = py + (isCrawling ? 0.75 : 1.5);
    for (const v of vols) {
      if (v.y1 <= py + PROP_STEP || v.y0 >= bodyTop) continue;
      if (!insidePropVolume(v, tx, tz, PROP_PLAYER_R)) continue;
      if (insidePropVolume(v, player.pos.x, player.pos.z, PROP_PLAYER_R)) continue;
      return true;
    }
    return false;
  }

  // Top height of a standable prop under (x,z) that a player falling from py to nextY lands on, or null.
  function propStandHeight(player, x, z, py, nextY) {
    const vols = collectPropVolumes(player);
    let best = null;
    for (const v of vols) {
      if (!v.standable) continue;
      if (!insidePropVolume(v, x, z, 0.1)) continue;
      if (py >= v.y1 - PROP_STEP && nextY <= v.y1 + 0.02 && (best === null || v.y1 > best)) best = v.y1;
    }
    return best;
  }

  // a player standing on / jumping over a car roof is not "hit" by the car underneath
  function isPlayerAboveCar(car, p) {
    const vols = [];
    pushCarVolumes(vols, car);
    return vols.some(v => p.pos.y >= v.y1 - PROP_STEP - 0.05 && insidePropVolume(v, p.pos.x, p.pos.z, 0.1));
  }

  function canPlayerOccupyHorizontal(tx, py, tz, isCrawling, ridingPlatform = null) {
    const gx = Math.round(tx);
    const gz = Math.round(tz);
    if (cellBlocksPlayer(gx, Math.round(py + 0.25), gz, tx, tz, py, SURFACE_STEP_UP)) return false;
    if (!isCrawling) {
      // In the head cell any real part of a slope / stair is in the way; only its very lowest sliver is not.
      const headCell = Math.round(py + 1.05);
      if (cellBlocksPlayer(gx, headCell, gz, tx, tz, py, (headCell + 0.12) - py)) return false;
    }
    const movList = WorldEngine?.movingBlocks;
    if (movList && movList.length > 0) {
      const pBot = py + 0.28;
      const pTop = py + (isCrawling ? 0.55 : 1.25);
      for (const mb of movList) {
        if (ridingPlatform && mb === ridingPlatform) continue;
        const m = mb.motion;
        if (!m) continue;
        const topY = m.curY - 0.5 + m.sizeY;
        const botY = m.curY - 0.5;
        if (py >= topY - 0.55) continue;
        if (pTop <= botY || pBot >= topY) continue;
        if (mb.type === 'moving_lr' || mb.type === 'moving_ud') {
          if (Math.abs(tx - m.curX) < (m.sizeX * 0.5 + 0.32) && Math.abs(tz - m.curZ) < (m.sizeZ * 0.5 + 0.32)) {
            return false;
          }
        } else if (mb.type === 'moving_rot') {
          const relX = tx - m.curX;
          const relZ = tz - m.curZ;
          const cosA = Math.cos(-m.angle);
          const sinA = Math.sin(-m.angle);
          const lx = relX * cosA - relZ * sinA;
          const lz = relX * sinA + relZ * cosA;
          if (Math.abs(lx) < (m.sizeX * 0.5 + 0.25) && Math.abs(lz) < (m.sizeZ * 0.5 + 0.32)) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function applyPlayerSeatedRigPose(player, dt = 0.016) {
    if (!player || !player.rig || !player.rig.leftLegPivot || !player.rig.rightLegPivot) return false;
    const isLayingBed = !!(player.sittingChair && player.sittingChair.type === 'bed');
    const isSitting = !!(
      player.swingId ||
      (player.slideState && (player.slideState.phase === 'at_top' || player.slideState.phase === 'sliding')) ||
      player.sittingChair
    );
    if (isLayingBed) {
      const bedYaw = (typeof player.sittingChair.bedYaw === 'number') ? player.sittingChair.bedYaw : (player.yaw || 0);
      player.yaw = bedYaw;
      // Place the middle of the user's body at the center (x, z) of the bed
      const bodyMidOffset = 0.65;
      const midShiftX = -Math.sin(bedYaw) * bodyMidOffset;
      const midShiftZ = -Math.cos(bedYaw) * bodyMidOffset;
      player.pos.set(player.sittingChair.x + midShiftX, player.sittingChair.seatTopY, player.sittingChair.z + midShiftZ);
      if (player.rig.root) {
        player.rig.root.position.copy(player.pos);
        player.rig.root.rotation.y = bedYaw;
      }
      if (player.rig.pivot) {
        player.rig.pivot.position.set(0, 0.24, 0);
        player.rig.pivot.rotation.x = -Math.PI / 2;
      }
      player.rig.leftLegPivot.rotation.set(0, 0, 0);
      player.rig.rightLegPivot.rotation.set(0, 0, 0);
      if (player.rig.leftArmPivot) player.rig.leftArmPivot.rotation.x = -0.2;
      if (player.rig.rightArmPivot && (!player.attackAnim || player.attackAnim <= 0)) {
        player.rig.rightArmPivot.rotation.x = -0.2;
      }
      // Every 2 seconds while laying on the bed, regain 5 HP
      player.sittingChair.bedHealTimer = (player.sittingChair.bedHealTimer || 0) + Math.max(0, dt);
      if (player.sittingChair.bedHealTimer >= 2.0) {
        player.sittingChair.bedHealTimer -= 2.0;
        if ((player.hp || 0) < (player.maxHp || 100)) {
          player.hp = Math.min(player.maxHp || 100, (player.hp || 0) + 5);
          window.UIEngine?.updateHudStats?.();
          if (player.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showPlayerToast?.(player.id, '+5 HP from Bed');
          }
        }
      }
      return true;
    }
    if (player.rig.pivot) {
      player.rig.pivot.rotation.x += (0 - player.rig.pivot.rotation.x) * Math.min(1, 22 * dt);
    }
    const targetPivotY = isSitting ? 0.24 : 0;
    if (player.rig.pivot) {
      player.rig.pivot.position.y += (targetPivotY - player.rig.pivot.position.y) * Math.min(1, 22 * dt);
    }
    if (isSitting) {
      player.rig.leftLegPivot.rotation.set(-Math.PI / 2, 0, 0);
      player.rig.rightLegPivot.rotation.set(-Math.PI / 2, 0, 0);
      if (player.rig.leftArmPivot) player.rig.leftArmPivot.rotation.x = -0.5;
      if (player.rig.rightArmPivot && (!player.attackAnim || player.attackAnim <= 0)) {
        player.rig.rightArmPivot.rotation.x = -0.5;
      }
      return true;
    }
    player.rig.leftLegPivot.rotation.z = 0;
    player.rig.rightLegPivot.rotation.z = 0;
    return false;
  }

  function updatePlayerPhysics(player, dt, activePads) {
    window.UIEngine?.setToastActor?.(player);
    if (player && (player.doorCooldown || 0) > 0) {
      player.doorCooldown = Math.max(0, player.doorCooldown - dt);
    }
    if (player && !player.teleportState && !player.drivingCarId) {
      updateDoorInteractionsForPlayer(player);
    }
    if (player && player.teleportState) {
      player.vel.set(0, 0, 0);
      if (player.rig?.root) {
        player.rig.root.visible = (state.cameraMode !== 'mouse');
        player.rig.root.position.copy(player.pos);
      }
      return;
    }
    if (player && player.drivingCarId) {
      if (player.rig?.root) {
        player.rig.root.position.copy(player.pos);
        player.rig.root.rotation.y = player.yaw;
      }
      return;
    }

    if (player && (player.swingId || player.slideState || player.sittingChair)) {
      const pIdx = player.id;
      const curCtrl = state.controls || {};
      const curKeys = window.InputEngine?.keysDown || new Set();
      const jumpKeyForP = pIdx === 0 ? curCtrl.jump?.p1Key : curCtrl.jump?.p2Key;
      const jumpPadBtn = curCtrl.jump?.padBtn;
      const padForP = (activePads && activePads[pIdx]) || null;
      const jumpInputNow = !!(
        (jumpKeyForP && curKeys.has(jumpKeyForP)) ||
        (typeof jumpPadBtn === 'number' && padForP && padForP.buttons && padForP.buttons[jumpPadBtn] && padForP.buttons[jumpPadBtn].pressed)
      );
      if (player.swingId && jumpInputNow) {
        exitSwingForPlayer(player, 'jump');
        player.swingId = null;
      }
      if (player.sittingChair && (jumpInputNow || (curCtrl.climb?.p1Key && curKeys.has(curCtrl.climb.p1Key)))) {
        exitSeatBlock(player);
      } else {
        if (player.sittingChair && typeof player.sittingChair.seatTopY === 'number') {
          player.pos.set(player.sittingChair.x, player.sittingChair.seatTopY, player.sittingChair.z);
        }
        if (player.rig?.root) {
          player.rig.root.position.copy(player.pos);
          player.rig.root.rotation.y = player.yaw;
        }
        applyPlayerSeatedRigPose(player, dt);
        return;
      }
    }

    if (player && player.zipState) {
      if (player.rig?.root) {
        player.rig.root.position.copy(player.pos);
        player.rig.root.rotation.y = player.yaw;
      }
      return;
    }

    const isP1 = player.id === 0;
    const ctrl = state.controls;
    const pad = activePads[player.id] || null;
    const equipped = getEquippedItemForPlayer(player);
    const keysDown = window.InputEngine?.keysDown || new Set();
    const shapeStickAxis = window.InputEngine?.shapeStickAxis || ((v) => v);

    let moveForward = 0;
    let moveRight = 0;
    let wantJump = false;

    if (isP1) {
      if (keysDown.has(ctrl.forward.p1Key)) moveForward += 1;
      if (keysDown.has(ctrl.backward.p1Key)) moveForward -= 1;
      if (keysDown.has(ctrl.right.p1Key)) moveRight += 1;
      if (keysDown.has(ctrl.left.p1Key)) moveRight -= 1;
      if (keysDown.has(ctrl.jump.p1Key)) wantJump = true;

      const tState = window.InputEngine?.getTouchState?.();
      if (tState && state.touchControlsEnabled) {
        if (Math.abs(tState.moveY) > 0.05) moveForward -= tState.moveY;
        if (Math.abs(tState.moveX) > 0.05) moveRight += tState.moveX;
        const lookDelta = window.InputEngine?.consumeTouchLookDelta?.();
        if (lookDelta && (Math.abs(lookDelta.x) > 0 || Math.abs(lookDelta.y) > 0)) {
          const sens = state.cameraMode === 'fps' ? 0.0042 : 0.0055;
          if (state.cameraMode === 'fps') {
            player.yaw -= lookDelta.x * sens;
            player.pitch = Math.max(-1.38, Math.min(1.38, player.pitch - lookDelta.y * sens * 0.88));
          } else {
            player.orbitYaw -= lookDelta.x * sens;
            player.orbitPitch = Math.max(0.12, Math.min(1.38, player.orbitPitch + lookDelta.y * sens));
          }
        }
        const stickX = Math.abs(tState.lookStickX) > 0.1 ? Math.sign(tState.lookStickX) * Math.pow(Math.abs(tState.lookStickX), 1.45) : 0;
        const stickY = Math.abs(tState.lookStickY) > 0.1 ? Math.sign(tState.lookStickY) * Math.pow(Math.abs(tState.lookStickY), 1.45) : 0;
        if (stickX !== 0 || stickY !== 0) {
          const yawSpeed = state.cameraMode === 'fps' ? 2.65 : 2.6;
          const pitchSpeed = state.cameraMode === 'fps' ? 1.78 : 2.0;
          if (state.cameraMode === 'fps') {
            player.yaw -= stickX * yawSpeed * dt;
            player.pitch = Math.max(-1.38, Math.min(1.38, player.pitch - stickY * pitchSpeed * dt));
          } else {
            player.orbitYaw -= stickX * yawSpeed * dt;
            player.orbitPitch = Math.max(0.12, Math.min(1.38, player.orbitPitch + stickY * pitchSpeed * dt));
          }
        }
      }

      const turnSpeed = 2.4;
      const pitchSpeed = 1.8;

      if (THROWABLE_BOMB_IDS.has(equipped.id) && state.cameraMode !== 'fps') {
        if (keysDown.has('KeyQ')) player.yaw += turnSpeed * dt;
        if (keysDown.has('KeyE')) player.yaw -= turnSpeed * dt;
        if (state.playerCount === 1 && keysDown.has('ArrowLeft')) player.yaw += turnSpeed * dt;
        if (state.playerCount === 1 && keysDown.has('ArrowRight')) player.yaw -= turnSpeed * dt;
        if (state.playerCount === 1 && keysDown.has('ArrowUp')) {
          player.throwPitch = Math.min(1.2, player.throwPitch + 1.15 * dt);
        }
        if (state.playerCount === 1 && keysDown.has('ArrowDown')) {
          player.throwPitch = Math.max(0.05, player.throwPitch - 1.15 * dt);
        }
      } else if (state.cameraMode === 'fps' || player.sniperZoomActive) {
        const zoomFactor = player.sniperZoomActive ? Math.max(0.25, 1 - (player.sniperZoomPct || 20) / 110) : 1;
        if (keysDown.has('KeyQ') || (state.playerCount === 1 && keysDown.has('ArrowLeft'))) {
          player.yaw += turnSpeed * zoomFactor * dt;
        }
        if (keysDown.has('KeyE') || (state.playerCount === 1 && keysDown.has('ArrowRight'))) {
          player.yaw -= turnSpeed * zoomFactor * dt;
        }
        if (state.playerCount === 1 && keysDown.has('ArrowUp')) {
          player.pitch = Math.min(1.38, player.pitch + pitchSpeed * zoomFactor * dt);
        }
        if (state.playerCount === 1 && keysDown.has('ArrowDown')) {
          player.pitch = Math.max(-1.38, player.pitch - pitchSpeed * zoomFactor * dt);
        }
      } else if (state.cameraMode === 'third') {
        if (keysDown.has('KeyQ')) player.orbitYaw += turnSpeed * dt;
        if (keysDown.has('KeyE')) player.orbitYaw -= turnSpeed * dt;
      }
    } else if (player.id === 1) {
      if (keysDown.has(ctrl.forward.p2Key)) moveForward += 1;
      if (keysDown.has(ctrl.backward.p2Key)) moveForward -= 1;
      if (keysDown.has(ctrl.right.p2Key)) moveRight += 1;
      if (keysDown.has(ctrl.left.p2Key)) moveRight -= 1;
      if (keysDown.has(ctrl.jump.p2Key)) wantJump = true;

      if (THROWABLE_BOMB_IDS.has(equipped.id)) {
        if (keysDown.has('Quote')) player.throwPitch = Math.min(1.2, player.throwPitch + 1.15 * dt);
        if (keysDown.has('Backslash')) player.throwPitch = Math.max(0.05, player.throwPitch - 1.15 * dt);
      }
    }

    const squareShieldHeldNow = !!(
      equipped?.id === 'shield' &&
      isSquareShieldHeldForPlayer(player, pad)
    );
    const isFpsShieldSquareCombo = !!(
      state.cameraMode === 'fps' &&
      equipped?.id === 'shield' &&
      (squareShieldHeldNow || player.shieldActive)
    );

    // Player 1's pad drives the Select/F3 menu, so it must not move or jump the player while the menu is open
    const objUiOpen = isNewObjUiBlockingPlayer() || (!!state.showPerfMetrics && player.id === 0);
    if (objUiOpen) {
      moveForward = 0;
      moveRight = 0;
      wantJump = false;
    }

    if (pad && !objUiOpen) {
      const axX = shapeStickAxis(pad.axes[0], 0.16);
      const axY = -shapeStickAxis(pad.axes[1], 0.16);
      if (isFpsShieldSquareCombo) {
        if (axX !== 0 || axY !== 0) {
          const shieldStickYawSpeed = 2.65;
          const shieldStickPitchSpeed = 1.85;
          player.yaw -= axX * shieldStickYawSpeed * dt;
          player.pitch = Math.max(-1.38, Math.min(1.38, player.pitch + axY * shieldStickPitchSpeed * dt));
        }
        moveRight = 0;
        moveForward = 0;
      } else {
        moveRight += axX;
        moveForward += axY;
      }
      const inEditNoMoveDpad = (state.screen === 'edit' && !state.isPreviewingEdit && !player.blockPickerOpen);
      const isMoveBtnPressed = (bIdx) => {
        if (typeof bIdx !== 'number') return false;
        if (inEditNoMoveDpad && (bIdx === 12 || bIdx === 13 || bIdx === 14 || bIdx === 15)) return false;
        return !!(pad.buttons[bIdx]?.pressed);
      };
      if (isMoveBtnPressed(ctrl.forward.padBtn)) moveForward += 1;
      if (isMoveBtnPressed(ctrl.backward.padBtn)) moveForward -= 1;
      if (isMoveBtnPressed(ctrl.right.padBtn)) moveRight += 1;
      if (isMoveBtnPressed(ctrl.left.padBtn)) moveRight -= 1;
      if (pad.buttons[ctrl.jump.padBtn]?.pressed) wantJump = true;
    }

    if (player.isBot && !pad && (state.screen === 'play' || state.isPreviewingEdit)) {
      player.botDecisionTimer -= dt;
      if (player.botDecisionTimer <= 0) {
        player.botDecisionTimer = 0.8 + ((player.id * 17) % 10) * 0.12;
        player.botTargetYaw += (Math.sin(performance.now() * 0.0015 + player.id * 2.1) * 1.35);
        if (Math.random() < 0.35) player.botStrafeSign *= -1;
        if (player.grounded && Math.random() < 0.25) wantJump = true;
        const item = getEquippedItemForPlayer(player);
        if (['bazooka', 'bow', 'gun', 'simple_gun'].includes(item.id)) {
          performPrimaryAction(player);
        } else if (item.id === 'mine' || item.id === 'time_bomb') {
          throwBombDevice(player, item.id);
        }
      }
      player.yaw += angleDelta(player.yaw, player.botTargetYaw) * Math.min(1, 5.0 * dt);
      moveForward = 0.72;
      moveRight = player.botStrafeSign * 0.22;
    }

    const inTileSelect = state.screen === 'edit' && !state.isPreviewingEdit && !!player.blockPickerOpen;
    if (inTileSelect) {
      player.jumpLockedByTileSelect = true;
      moveForward = 0;
      moveRight = 0;
      wantJump = false;
      player.vel.x = 0;
      player.vel.z = 0;
      if (player.grounded) player.vel.y = 0;
    } else if (player.jumpLockedByTileSelect) {
      if (!wantJump) {
        player.jumpLockedByTileSelect = false;
      } else {
        wantJump = false;
      }
    }
    if (window.ViewModes?.blocksAllJump()) wantJump = false;   // bullet shooter: fixed layer, no jumping
    if (player.uiOpen) { moveForward = 0; moveRight = 0; wantJump = false; }   // inventory / shop / craft screen is open
    const jumpJustPressed = wantJump && !player.prevJumpHeld;
    player.prevJumpHeld = wantJump;
    if ((player.ropeState || player.poleState) && handleHangingPlayer(player, dt, moveForward, moveRight, jumpJustPressed, pad)) return;
    if (player.sw || player.ctlRocket) {
      const swr = swPhysicsHook(player, dt, moveForward, moveRight, jumpJustPressed);
      if (swr === 'skip') { if (player.rig?.root && !player.ballState) { player.rig.root.position.copy(player.pos); player.rig.root.rotation.y = player.yaw; } return; }
      if (swr === 'freeze') { moveForward = 0; moveRight = 0; wantJump = false; if (player.grounded) { player.vel.x = 0; player.vel.z = 0; } }
    }

    const equippedNow = getEquippedItemForPlayer(player);
    const fireHeldNow = isFireHeldForPlayer(player, pad, keysDown, ctrl);
    if (equippedNow?.id === 'shield' && fireHeldNow && !inTileSelect && !isInActiveEditMode()) {
      player.shieldActive = true;
      if (!(state.cameraMode === 'fps' && isSquareShieldHeldForPlayer(player, pad))) {
        let aimF = moveForward;
        let aimR = moveRight;
        if (pad) {
          const lsX = shapeStickAxis(pad.axes?.[0], 0.14);
          const lsY = shapeStickAxis(pad.axes?.[1], 0.14);
          if (Math.hypot(lsX, lsY) > 0.15) {
            aimF = -lsY;
            aimR = lsX;
          }
        }
        if (Math.hypot(aimF, aimR) > 0.12) {
          const lenAim = Math.hypot(aimF, aimR);
          const nfAim = aimF / lenAim;
          const nrAim = aimR / lenAim;
          let aimDirX = 0;
          let aimDirZ = 0;
          if (window.ViewModes?.active()) {
            [aimDirX, aimDirZ] = window.ViewModes.mapMove(player, nfAim, nrAim);
          } else if (state.cameraMode === 'overhead') {
            aimDirX = nrAim;
            aimDirZ = -nfAim;
          } else if (state.cameraMode === 'fps') {
            const fwdX = Math.sin(player.yaw);
            const fwdZ = Math.cos(player.yaw);
            const rgtX = -Math.cos(player.yaw);
            const rgtZ = Math.sin(player.yaw);
            aimDirX = fwdX * nfAim + rgtX * nrAim;
            aimDirZ = fwdZ * nfAim + rgtZ * nrAim;
          } else {
            const camYaw = typeof player.orbitYaw === 'number' ? player.orbitYaw : 0;
            const fwdX = -Math.sin(camYaw);
            const fwdZ = -Math.cos(camYaw);
            const rgtX = Math.cos(camYaw);
            const rgtZ = -Math.sin(camYaw);
            aimDirX = fwdX * nfAim + rgtX * nrAim;
            aimDirZ = fwdZ * nfAim + rgtZ * nrAim;
          }
          if (Math.hypot(aimDirX, aimDirZ) > 0.01) {
            player.yaw = Math.atan2(aimDirX, aimDirZ);
          }
        }
      }
      moveForward = 0;
      moveRight = 0;
      player.vel.x = 0;
      player.vel.z = 0;
    } else {
      if (player.shieldActive) {
        player.shieldActive = false;
      }
      if (!isSquareShieldHeldForPlayer(player, pad)) {
        player.shieldSquareHeld = false;
      }
    }
    syncShieldVisual(player);

    if ((player.teleportCooldown || 0) > 0) {
      player.teleportCooldown = Math.max(0, player.teleportCooldown - dt);
    }

    if (!player.stickyCooldowns) player.stickyCooldowns = {};
    for (const k of Object.keys(player.stickyCooldowns)) {
      player.stickyCooldowns[k] = Math.max(0, player.stickyCooldowns[k] - dt);
      if (player.stickyCooldowns[k] <= 0) delete player.stickyCooldowns[k];
    }

    const curGridX = Math.round(player.pos.x);
    const curGridY = Math.round(player.pos.y);
    const curGridZ = Math.round(player.pos.z);
    const floorAtFeet = getBlock(curGridX, curGridY - 1, curGridZ);
    const floorAtSame = getBlock(curGridX, curGridY, curGridZ);
    const stickyCandidate = (floorAtFeet && floorAtFeet.type === 'sticky_tile')
      ? floorAtFeet
      : ((floorAtSame && floorAtSame.type === 'sticky_tile') ? floorAtSame : null);
    const stickyCandidateKey = stickyCandidate ? `${stickyCandidate.x},${stickyCandidate.y},${stickyCandidate.z}` : null;

    if (player.lastStickyTileKey && player.lastStickyTileKey !== stickyCandidateKey) {
      if (!player.stickyCooldowns[player.lastStickyTileKey]) {
        player.stickyCooldowns[player.lastStickyTileKey] = window.TileEffects.sticky('sticky_tile').cooldown;
      }
      player.lastStickyTileKey = null;
    }

    if ((player.stickyTimer || 0) > 0) {
      player.stickyTimer = Math.max(0, player.stickyTimer - dt);
      const moveMag = Math.hypot(moveForward, moveRight);
      const wiggleDelta = Math.abs(moveMag - (player.prevMoveMag || 0));
      player.prevMoveMag = moveMag;
      if (wiggleDelta > 0.12 || moveMag > 0.35 || jumpJustPressed) {
        const bonusReduce = (wiggleDelta > 0.12 ? 0.38 : 0.16) + (jumpJustPressed ? 0.24 : 0);
        player.stickyTimer = Math.max(0, player.stickyTimer - bonusReduce);
      }
      moveForward = 0;
      moveRight = 0;
      wantJump = false;
      player.vel.x = 0;
      player.vel.z = 0;
      if (player.stickyTimer <= 0) {
        player.lastStickyTileKey = player.stickyTileKey;
        if (player.stickyTileKey) {
          player.stickyCooldowns[player.stickyTileKey] = window.TileEffects.sticky('sticky_tile').cooldown;
        }
        player.stickyTileKey = null;
        window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'Freed from Sticky Tile!');
      }
    } else {
      player.prevMoveMag = Math.hypot(moveForward, moveRight);
      if (stickyCandidate && stickyCandidateKey) {
        const cdLeft = player.stickyCooldowns[stickyCandidateKey] || 0;
        if (cdLeft <= 0 && player.lastStickyTileKey !== stickyCandidateKey) {
          player.stickyTimer = window.TileEffects.sticky('sticky_tile').duration;
          player.stickyTileKey = stickyCandidateKey;
          player.vel.x = 0;
          player.vel.z = 0;
          window.UIEngine?.showPlayerToast?.(player?.id ?? 0, `Stuck on Sticky Tile (${player.stickyTimer.toFixed(1)}s)! Wiggle/mash to break free!`);
        }
      }
    }

    const LETTER_TP_TYPES = new Set(['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE']);
    const isAnyTeleportTile = (b) => !!(b && (b.type === 'teleport_tile' || LETTER_TP_TYPES.has(b.type)));
    let tpBlock = isAnyTeleportTile(floorAtSame)
      ? floorAtSame
      : (isAnyTeleportTile(floorAtFeet) ? floorAtFeet : null);
    if (!tpBlock && blocksMap && typeof blocksMap.values === 'function') {
      for (const b of blocksMap.values()) {
        if (isAnyTeleportTile(b)) {
          if (Math.abs(player.pos.x - b.x) <= 0.65 && Math.abs(player.pos.z - b.z) <= 0.65 && Math.abs(player.pos.y - b.y) <= 1.25) {
            tpBlock = b;
            break;
          }
        }
      }
    }
    player.activeTeleportTile = tpBlock
      ? {
          x: tpBlock.x,
          y: tpBlock.y,
          z: tpBlock.z,
          type: tpBlock.type,
          portalNumber: tpBlock.portalNumber ?? 1,
          portalRole: tpBlock.portalRole || 'start'
        }
      : null;

    const hasCloneEquipped = getEquippedItemForPlayer(player)?.id === 'clone';
    const nearbyScenery = hasCloneEquipped ? findNearbySceneryForPlayer(player) : null;
    const prevSceneryKey = player.nearbySceneryTarget
      ? `${player.nearbySceneryTarget.x},${player.nearbySceneryTarget.y},${player.nearbySceneryTarget.z}`
      : null;
    const curSceneryKey = nearbyScenery
      ? `${nearbyScenery.x},${nearbyScenery.y},${nearbyScenery.z}`
      : null;
    player.nearbySceneryTarget = nearbyScenery || null;
    if (isP1 && hasCloneEquipped && curSceneryKey && curSceneryKey !== prevSceneryKey) {
      const propName = GameConfig.BLOCK_DEFS[nearbyScenery.type]?.label || nearbyScenery.type;
      window.UIEngine?.showPlayerToast?.(player.id, `Near ${propName} — Press Fire (or X) to clone!`);
    }
    syncPlayerDisguiseVisual(player);

    if (player.stunTimer > 0) {
      player.stunTimer -= dt;
      moveForward *= 0.25;
      moveRight *= 0.25;
    }
    if (player.hitFlash > 0) player.hitFlash -= dt;
    if (player.hazardCooldown > 0) player.hazardCooldown -= dt;

    const gx = Math.round(player.pos.x);
    const gy = Math.round(player.pos.y);
    const gz = Math.round(player.pos.z);

    player.inWater = isLiquidAt(gx, gy, gz) || isLiquidAt(gx, gy + 1, gz);
    player.nearClimbSurface = findAdjacentClimbSurface(player);
    player.inBin = isBinAt(gx, gy, gz) || isBinAt(gx, gy - 1, gz);

    const ceilBlock = getBlock(gx, Math.round(player.pos.y + 1.15), gz);
    const underLowCeiling = !!(
      !player.isClimbing &&
      ceilBlock &&
      GameConfig.BLOCK_DEFS[ceilBlock.type]?.solid &&
      !GameConfig.BLOCK_DEFS[ceilBlock.type]?.climbable
    );
    if (player.inBin || underLowCeiling) {
      player.crouching = true;
    }

    climbBlock: if (player.isClimbing) {
      player.peakAirY = player.pos.y;
      player.jumpCount = 0;
      resetGlidingOnGround(player);

      const climbSpeed = 4.6;
      const EDGE_HALF_WIDTH = 0.46; // Reliable edge reach on a face block
      const FACE_STAND_DIST = 0.80; // Flush in front of the climbable face

      // Normalize normal strictly to one of the 4 cardinal face normals (+X, -X, +Z, -Z)
      let nx = Math.round(player.climbNormalX || 0);
      let nz = Math.round(player.climbNormalZ || 0);
      if ((nx === 0 && nz === 0) || (nx !== 0 && nz !== 0)) {
        if (Math.abs(player.climbNormalX || 1) >= Math.abs(player.climbNormalZ || 0)) {
          nx = Math.sign(player.climbNormalX) || 1;
          nz = 0;
        } else {
          nx = 0;
          nz = Math.sign(player.climbNormalZ) || 1;
        }
      }
      player.climbNormalX = nx;
      player.climbNormalZ = nz;

      const tangentX = -nz;
      const tangentZ = nx;

      const climbVert = (moveForward !== 0 ? moveForward : 0) + (wantJump ? 1 : 0);
      const climbHoriz = moveRight;
      const horizInputSign = Math.abs(climbHoriz) > 0.05 ? Math.sign(climbHoriz) : 0;

      // Smooth glide onto a connected face (started when the player pushes into a face edge)
      if (player._climbTrans) {
        const tr = player._climbTrans;
        tr.t += dt;
        const u = Math.min(1, tr.t / tr.dur);
        const e = u * u * (3 - 2 * u);
        player.pos.x = tr.fx + (tr.tx - tr.fx) * e;
        player.pos.z = tr.fz + (tr.tz - tr.fz) * e;
        player.pos.y = Math.max(-3, player.pos.y + climbVert * climbSpeed * dt);
        let dyaw = tr.tyaw - tr.fyaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        player.yaw = tr.fyaw + dyaw * e;
        player.vel.set(0, climbVert * climbSpeed, 0);
        player.grounded = false;
        player.peakAirY = player.pos.y;
        if (u >= 1) {
          player.climbNormalX = tr.nx;
          player.climbNormalZ = tr.nz;
          player.yaw = tr.tyaw;
          player._climbTrans = null;
          window.UIEngine?.updateClimbBanner?.();
        }
        break climbBlock;
      }

      player.vel.x = tangentX * climbHoriz * climbSpeed;
      player.vel.z = tangentZ * climbHoriz * climbSpeed;
      player.vel.y = climbVert * climbSpeed;
      player.grounded = false;
      player.yaw = Math.atan2(nx, nz);

      if (typeof player._climbEdgePushSec !== 'number') player._climbEdgePushSec = 0;
      if (typeof player._climbEdgePushDir !== 'number') player._climbEdgePushDir = 0;

      const resetEdgePushTimer = () => {
        player._climbEdgePushSec = 0;
        player._climbEdgePushDir = 0;
      };

      const hasFaceAt = (bx, cy, bz, fnx, fnz) => {
        if (Math.abs(bx) > 43 || Math.abs(bz) > 43 || cy < -3) return false;
        if (!isClimbableAt(bx, cy, bz) || !getBlock(bx, cy, bz)) return false;
        const outX = bx - fnx;
        const outZ = bz - fnz;
        if (Math.abs(outX) <= 43 && Math.abs(outZ) <= 43) {
          if (isSolidAt(outX, cy, outZ) || isClimbableAt(outX, cy, outZ)) return false;
        }
        return true;
      };

      const hasClimbableColumnAtY = (bx, yFoot, bz) => {
        if (Math.abs(bx) > 43 || Math.abs(bz) > 43 || yFoot < -3) return false;
        const ys = [
          Math.round(yFoot + 0.1),
          Math.round(yFoot + 0.55),
          Math.round(yFoot + 0.85),
          Math.round(yFoot + 1.05),
          Math.floor(yFoot)
        ];
        for (const cy of ys) {
          if (cy >= -3 && hasFaceAt(bx, cy, bz, nx, nz)) return true;
        }
        return false;
      };

      const isClearForStandingAt = (sx, sy, sz) => {
        if (Math.abs(sx) > 43 || Math.abs(sz) > 43 || sy < -3) return false;
        return !isSolidAt(sx, Math.round(sy + 0.4), sz) && !isSolidAt(sx, Math.round(sy + 1.15), sz);
      };

      const exitClimbAndStandOnTop = (topX, topY, topZ) => {
        const rx = Math.max(-43, Math.min(43, Math.round(topX)));
        const rz = Math.max(-43, Math.min(43, Math.round(topZ)));
        const surfY = Math.max(-3, topY, findSurfaceY(rx, rz));
        player.pos.set(rx, surfY, rz);
        player.peakAirY = surfY;
        player.vel.set(0, 0, 0);
        player.isClimbing = false;
        player.crouching = false;
        player.grounded = true;
        player.jumpCount = 0;
        resetEdgePushTimer();
        resetGlidingOnGround(player);
        window.UIEngine?.updateClimbBanner?.();
        window.UIEngine?.showPlayerToast?.(player.id, `P${player.id + 1} reached the top!`);
      };

      const sampleY = Math.max(-3, player.pos.y);
      let faceSwitchedThisFrame = false;

      // Find the active face block for the current normal
      let faceBlockX = Math.round(player.pos.x + nx * FACE_STAND_DIST);
      let faceBlockZ = Math.round(player.pos.z + nz * FACE_STAND_DIST);
      if (!hasClimbableColumnAtY(faceBlockX, sampleY, faceBlockZ)) {
        for (const d of [0.65, 1.0, 0.45, 1.2]) {
          const wx = Math.round(player.pos.x + nx * d);
          const wz = Math.round(player.pos.z + nz * d);
          if (hasClimbableColumnAtY(wx, sampleY, wz)) {
            faceBlockX = wx;
            faceBlockZ = wz;
            break;
          }
        }
      }

      const anchorX = Math.max(-43, Math.min(43, faceBlockX - nx * FACE_STAND_DIST));
      const anchorZ = Math.max(-43, Math.min(43, faceBlockZ - nz * FACE_STAND_DIST));
      const absNx = Math.abs(nx);
      const absNz = Math.abs(nz);
      const absTx = Math.abs(tangentX);
      const absTz = Math.abs(tangentZ);

      const lockedNormalCoord = anchorX * absNx + anchorZ * absNz;
      const curTangentOffset = (player.pos.x - anchorX) * tangentX + (player.pos.z - anchorZ) * tangentZ;
      const clampedCurTangent = Math.max(-EDGE_HALF_WIDTH, Math.min(EDGE_HALF_WIDTH, curTangentOffset));
      const rawNextTangent = clampedCurTangent + climbHoriz * climbSpeed * dt;

      // Check whether there is an adjacent block continuing the same face in the movement direction
      const stepCheckSign = horizInputSign !== 0 ? horizInputSign : (Math.abs(rawNextTangent) > 1e-4 ? Math.sign(rawNextTangent) : 0);
      const adjBlockX = Math.round(faceBlockX + tangentX * stepCheckSign);
      const adjBlockZ = Math.round(faceBlockZ + tangentZ * stepCheckSign);
      const hasAdjacentFaceContinuation = (stepCheckSign !== 0) && hasClimbableColumnAtY(adjBlockX, sampleY, adjBlockZ);

      // Does block (bx,bz) expose a climbable face with inward normal (fnx,fnz) around the player's height?
      const hasFaceColumnWithNormal = (bx, bz, fnx, fnz) => {
        const ys = [
          Math.round(sampleY + 0.1),
          Math.round(sampleY + 0.55),
          Math.round(sampleY + 0.85),
          Math.floor(sampleY)
        ];
        for (const cy of ys) {
          if (hasFaceAt(bx, cy, bz, fnx, fnz)) return true;
        }
        return false;
      };

      // Resolve the face reached by pushing past the edge of the current face (edgeSign = +/-1 along the tangent).
      // Walls are described by the inward normal (direction from the player into the wall):
      //  1) Concave / inside corner: a wall block sits beside the player's cell, so the player turns onto it.
      //  2) Convex / outside corner: the current block ends, so the player wraps around onto its side face.
      const resolveConnectedFace = (edgeSign) => {
        if (!edgeSign) return null;
        const sTx = tangentX * edgeSign;
        const sTz = tangentZ * edgeSign;

        // 1) Concave inside corner: wall block B = (faceBlock - n) + sT, climbed with inward normal sT
        {
          const bX = faceBlockX - nx + sTx;
          const bZ = faceBlockZ - nz + sTz;
          const cNx = Math.round(sTx);
          const cNz = Math.round(sTz);
          if (hasFaceColumnWithNormal(bX, bZ, cNx, cNz)) {
            const standX = Math.max(-43, Math.min(43, bX - cNx * FACE_STAND_DIST)) * absTx +
              player.pos.x * (1 - absTx);
            const standZ = Math.max(-43, Math.min(43, bZ - cNz * FACE_STAND_DIST)) * absTz +
              player.pos.z * (1 - absTz);
            if (isClearForStandingAt(Math.round(standX), sampleY, Math.round(standZ))) {
              return { nx: cNx, nz: cNz, standX, standZ };
            }
          }
        }

        // 2) Convex outside corner: side face of the current block, inward normal -sT
        {
          const oNx = Math.round(-sTx);
          const oNz = Math.round(-sTz);
          if (hasFaceColumnWithNormal(faceBlockX, faceBlockZ, oNx, oNz)) {
            // New tangent-axis coordinate = side of block; keep a hair in front of the corner along the old normal axis
            const standX = absTx > 0
              ? Math.max(-43, Math.min(43, faceBlockX + sTx * FACE_STAND_DIST))
              : Math.max(-43, Math.min(43, faceBlockX - nx * 0.46));
            const standZ = absTz > 0
              ? Math.max(-43, Math.min(43, faceBlockZ + sTz * FACE_STAND_DIST))
              : Math.max(-43, Math.min(43, faceBlockZ - nz * 0.46));
            if (isClearForStandingAt(Math.round(standX), sampleY, Math.round(standZ))) {
              return { nx: oNx, nz: oNz, standX, standZ };
            }
          }
        }

        return null;
      };

      // Ease the distance from the wall instead of snapping to it
      const normalBlend = 1 - Math.exp(-18 * dt);
      const curNormalCoord = player.pos.x * absNx + player.pos.z * absNz;
      const blendedNormalCoord = curNormalCoord + (lockedNormalCoord - curNormalCoord) * normalBlend;

      const makeFacePos = (tVal) => {
        const tangWorldX = anchorX + tVal * tangentX;
        const tangWorldZ = anchorZ + tVal * tangentZ;
        const pxOut = blendedNormalCoord * absNx + tangWorldX * absTx;
        const pzOut = blendedNormalCoord * absNz + tangWorldZ * absTz;
        return {
          x: Math.max(-43, Math.min(43, pxOut)),
          z: Math.max(-43, Math.min(43, pzOut))
        };
      };

      // If pushing at or past EDGE_HALF_WIDTH without an adjacent same-face continuation block, we are at the edge
      const pushingAtEdge =
        !hasAdjacentFaceContinuation &&
        horizInputSign !== 0 &&
        // Directional test: only the edge being pushed toward counts (not the edge just entered from)
        (horizInputSign * rawNextTangent >= EDGE_HALF_WIDTH || horizInputSign * clampedCurTangent >= EDGE_HALF_WIDTH - 1e-4);

      const atEdgeLimit = !hasAdjacentFaceContinuation && Math.abs(rawNextTangent) >= EDGE_HALF_WIDTH;
      const edgeSign = pushingAtEdge ? horizInputSign : (atEdgeLimit ? Math.sign(rawNextTangent) : 0);

      if (pushingAtEdge || atEdgeLimit) {
        const clampedEdgeVal = Math.max(-EDGE_HALF_WIDTH, Math.min(EDGE_HALF_WIDTH, edgeSign * EDGE_HALF_WIDTH));
        const edgePos = makeFacePos(clampedEdgeVal);
        if (isClearForStandingAt(Math.round(edgePos.x), sampleY, Math.round(edgePos.z))) {
          player.pos.x = edgePos.x;
          player.pos.z = edgePos.z;
        }

        if (horizInputSign !== 0 && horizInputSign === edgeSign) {
          // No hold delay: pushing into the edge glides straight onto the connected face (if there is one)
          const nextFace = resolveConnectedFace(edgeSign);
          if (nextFace) {
            player._climbTrans = {
              fx: player.pos.x,
              fz: player.pos.z,
              tx: nextFace.standX,
              tz: nextFace.standZ,
              fyaw: player.yaw,
              tyaw: Math.atan2(nextFace.nx, nextFace.nz),
              nx: nextFace.nx,
              nz: nextFace.nz,
              t: 0,
              dur: 0.17
            };
            faceSwitchedThisFrame = true;
            resetEdgePushTimer();
          }
        } else {
          resetEdgePushTimer();
        }
      } else {
        if (horizInputSign === 0 || horizInputSign !== player._climbEdgePushDir) {
          resetEdgePushTimer();
        }
        const maxAllowedTangent = hasAdjacentFaceContinuation ? 1.48 : EDGE_HALF_WIDTH;
        const nextTangent = Math.max(-maxAllowedTangent, Math.min(maxAllowedTangent, rawNextTangent));
        const candPos = makeFacePos(nextTangent);
        if (isClearForStandingAt(Math.round(candPos.x), sampleY, Math.round(candPos.z))) {
          player.pos.x = candPos.x;
          player.pos.z = candPos.z;
        } else {
          const stayPos = makeFacePos(clampedCurTangent);
          player.pos.x = stayPos.x;
          player.pos.z = stayPos.z;
        }
      }

      // Re-verify that the player has a valid face in front of them; if no face exists at all, exit climbing cleanly
      const postWallX = Math.round(player.pos.x + player.climbNormalX * FACE_STAND_DIST);
      const postWallZ = Math.round(player.pos.z + player.climbNormalZ * FACE_STAND_DIST);
      const hasAnyFaceNow =
        hasClimbableColumnAtY(postWallX, sampleY, postWallZ) ||
        hasClimbableColumnAtY(faceBlockX, sampleY, faceBlockZ);

      if (faceSwitchedThisFrame) {
        // New face established this frame; it is validated on the next frame
        player.vel.y = 0;
      } else if (!hasAnyFaceNow) {
        player.isClimbing = false;
        resetEdgePushTimer();
        window.UIEngine?.updateClimbBanner?.();
      } else {
        const snapWallX = hasClimbableColumnAtY(postWallX, sampleY, postWallZ) ? postWallX : faceBlockX;
        const snapWallZ = hasClimbableColumnAtY(postWallX, sampleY, postWallZ) ? postWallZ : faceBlockZ;
        if (Math.abs(player.climbNormalX) > 0) {
          const tgtX = Math.max(-43, Math.min(43, snapWallX - player.climbNormalX * FACE_STAND_DIST));
          player.pos.x += (tgtX - player.pos.x) * normalBlend;
        }
        if (Math.abs(player.climbNormalZ) > 0) {
          const tgtZ = Math.max(-43, Math.min(43, snapWallZ - player.climbNormalZ * FACE_STAND_DIST));
          player.pos.z += (tgtZ - player.pos.z) * normalBlend;
        }

        const nextCY = Math.max(-3, player.pos.y + player.vel.y * dt);
        const wallAtFeet = isClimbableAt(snapWallX, Math.round(nextCY + 0.15), snapWallZ);
        const wallAtChest = isClimbableAt(snapWallX, Math.round(nextCY + 0.85), snapWallZ);

        let topBlockY = null;
        for (let scanY = Math.floor(player.pos.y) - 1; scanY <= Math.floor(player.pos.y) + 4; scanY++) {
          if (scanY < -3) continue;
          const blk = getBlock(snapWallX, scanY, snapWallZ);
          if (blk && (isClimbableAt(snapWallX, scanY, snapWallZ) || isSolidAt(snapWallX, scanY, snapWallZ))) {
            topBlockY = scanY;
          }
        }

        const reachedTopOfColumn = (player.vel.y > 0 && !wallAtChest && !wallAtFeet) ||
          (topBlockY !== null && (nextCY + 1.0) >= (topBlockY + 1.0));

        if (reachedTopOfColumn) {
          const roofTopY = (topBlockY !== null) ? (topBlockY + 1.0) : findSurfaceY(snapWallX, snapWallZ);
          if (isClearForStandingAt(snapWallX, roofTopY, snapWallZ)) {
            exitClimbAndStandOnTop(snapWallX, roofTopY, snapWallZ);
          } else {
            const stepBackX = Math.round(player.pos.x);
            const stepBackZ = Math.round(player.pos.z);
            if (isClearForStandingAt(stepBackX, roofTopY, stepBackZ)) {
              exitClimbAndStandOnTop(stepBackX, roofTopY, stepBackZ);
            }
          }
        } else if (player.vel.y < 0 && isSolidAt(Math.round(player.pos.x), Math.floor(nextCY), Math.round(player.pos.z))) {
          player.pos.y = Math.max(-3, Math.floor(nextCY) + 1.0);
          player.peakAirY = player.pos.y;
          player.vel.set(0, 0, 0);
          player.isClimbing = false;
          player.grounded = true;
          player.jumpCount = 0;
          resetEdgePushTimer();
          resetGlidingOnGround(player);
          window.UIEngine?.updateClimbBanner?.();
          window.UIEngine?.showPlayerToast?.(player.id, `P${player.id + 1} reached the ground`);
        } else {
          const stillOnWall = isClimbableAt(snapWallX, Math.round(nextCY + 0.2), snapWallZ) ||
                              isClimbableAt(snapWallX, Math.round(nextCY + 0.9), snapWallZ);
          if (stillOnWall) {
            player.pos.y = Math.max(-3, nextCY);
            player.peakAirY = player.pos.y;
          } else if (player.vel.y < -0.05 && !atEdgeLimit) {
            player.isClimbing = false;
            resetEdgePushTimer();
            window.UIEngine?.updateClimbBanner?.();
          } else {
            player.pos.y = Math.max(-3, player.pos.y);
            player.peakAirY = player.pos.y;
          }
        }
      }
    } else {
      player.floorSurface = player.grounded ? getFloorSurfaceAt(player.pos.x, player.pos.y, player.pos.z) : 'normal';

      let dirX = 0, dirZ = 0;
      if (moveForward !== 0 || moveRight !== 0) {
        const len = Math.hypot(moveForward, moveRight);
        const nf = moveForward / len;
        const nr = moveRight / len;

        if (player.isBot && !pad) {
          dirX = Math.sin(player.yaw) * nf - Math.cos(player.yaw) * nr;
          dirZ = Math.cos(player.yaw) * nf + Math.sin(player.yaw) * nr;
        } else if (window.ViewModes?.active()) {
          // Side scroller / bullet shooter / isometric: see js/viewmodes.js
          [dirX, dirZ] = window.ViewModes.mapMove(player, nf, nr);
        } else if (state.cameraMode === 'overhead') {
          dirX = nr;
          dirZ = -nf;
        } else if (state.cameraMode === 'fps') {
          const fwdX = Math.sin(player.yaw);
          const fwdZ = Math.cos(player.yaw);
          const rgtX = -Math.cos(player.yaw);
          const rgtZ = Math.sin(player.yaw);
          dirX = fwdX * nf + rgtX * nr;
          dirZ = fwdZ * nf + rgtZ * nr;
        } else {
          const camYaw = player.orbitYaw;
          const fwdX = -Math.sin(camYaw);
          const fwdZ = -Math.cos(camYaw);
          const rgtX = Math.cos(camYaw);
          const rgtZ = -Math.sin(camYaw);
          dirX = fwdX * nf + rgtX * nr;
          dirZ = fwdZ * nf + rgtZ * nr;
        }

        if (state.cameraMode !== 'fps' && (!player.isBot || pad)) {
          const targetYaw = Math.atan2(dirX, dirZ);
          const diff = angleDelta(player.yaw, targetYaw);
          const turnRate = player.floorSurface === 'ice' ? 7.5 : 14.0;
          player.yaw += diff * Math.min(1, turnRate * dt);
        }
      }

      const hasMoveInput = (Math.abs(dirX) > 0.05 || Math.abs(dirZ) > 0.05);
      updateSprintEnergyForPlayer(player, dt, hasMoveInput);
      const isActivelySprinting = !!(player.sprinting && !player.crouching && !player.sprintDepletedLock && player.sprintEnergy > 0 && hasMoveInput);
      let baseSpeed = player.crouching ? 2.65 : (player.inWater ? 4.3 : (isActivelySprinting ? 10.6 : 6.6));
      if (player.isBot && !pad) baseSpeed *= 0.72;
      if (player.floorSurface === 'mud') {
        baseSpeed *= window.TileEffects.speedMultiplier('mud');
      } else if (player.floorSurface === 'ice') {
        baseSpeed *= window.TileEffects.speedMultiplier('ice');
      }

      const targetVx = dirX * baseSpeed;
      const targetVz = dirZ * baseSpeed;
      if ((Math.abs(dirX) > 0.05 || Math.abs(dirZ) > 0.05) && (player.grounded || player.inWater)) {
        window.SoundEngine?.playMoveStep?.(player.floorSurface, player.inWater);
      }

      // Slide tiles: gravity pulls the player down the slope, the player keeps their momentum and can
      // only steer a little. Leaving the slide keeps the momentum for a moment (ice-like coasting).
      const slideSurf = (player.grounded && player.surfaceUnder && player.surfaceUnder.mode === 'slide')
        ? player.surfaceUnder : null;
      if (slideSurf) {
        player.slideCoast = SLIDE_COAST_TIME;
      } else if (player.slideCoast > 0) {
        player.slideCoast = Math.max(0, player.slideCoast - dt);
      }
      player.slideActive = !!slideSurf || (player.slideCoast || 0) > 0;

      if (slideSurf) {
        const sb = slideSurf.block;
        const dh = window.SurfaceEngine.downhillAt(slideSurf.spec, player.pos.x - sb.x, player.pos.z - sb.z, sb.rotationDeg || 0);
        player.vel.x += (dh.x * SLIDE_ACCEL + dirX * SLIDE_STEER) * dt;
        player.vel.z += (dh.z * SLIDE_ACCEL + dirZ * SLIDE_STEER) * dt;
        const drag = Math.max(0, 1 - SLIDE_DRAG * dt);
        player.vel.x *= drag;
        player.vel.z *= drag;
        const spd = Math.hypot(player.vel.x, player.vel.z);
        if (spd > SLIDE_MAX_SPEED) {
          player.vel.x *= SLIDE_MAX_SPEED / spd;
          player.vel.z *= SLIDE_MAX_SPEED / spd;
        }
        if (spd > 1.2 && state.cameraMode !== 'fps') {
          player.yaw += angleDelta(player.yaw, Math.atan2(player.vel.x, player.vel.z)) * Math.min(1, 8 * dt);
        }
      } else if ((player.floorSurface === 'ice' && player.grounded) || (player.slideCoast || 0) > 0) {
        const iceAccel = (dirX !== 0 || dirZ !== 0) ? 4.2 : 0.85;
        const blend = Math.min(1, iceAccel * dt);
        player.vel.x += (targetVx - player.vel.x) * blend;
        player.vel.z += (targetVz - player.vel.z) * blend;
      } else if (player.floorSurface === 'mud' && player.grounded) {
        const mudBlend = Math.min(1, 18.0 * dt);
        player.vel.x += (targetVx - player.vel.x) * mudBlend;
        player.vel.z += (targetVz - player.vel.z) * mudBlend;
      } else if (player.shieldActive) {
        player.vel.x = 0;
        player.vel.z = 0;
      } else if (player.gliderOpen && !player.grounded) {
      player.glidedSinceAirborne = true;
        const facingYaw = (typeof player.yaw === 'number') ? player.yaw : 0;
        const glideSpeed = 4.8;
        const glideVx = Math.sin(facingYaw) * glideSpeed;
        const glideVz = Math.cos(facingYaw) * glideSpeed;
        const glideBlend = Math.min(1, 14.0 * dt);
        player.vel.x += (glideVx - player.vel.x) * glideBlend;
        player.vel.z += (glideVz - player.vel.z) * glideBlend;
      } else {
        const airOrNormalBlend = player.grounded ? Math.min(1, 22.0 * dt) : Math.min(1, (player.keepMomentum ? 0.7 : 5.5) * dt);
        player.vel.x += (targetVx - player.vel.x) * airOrNormalBlend;
        player.vel.z += (targetVz - player.vel.z) * airOrNormalBlend;
      }

      if (dirX !== 0 || dirZ !== 0) {
        const nextX = Math.round(player.pos.x + dirX * 0.65);
        const nextZ = Math.round(player.pos.z + dirZ * 0.65);
        const frontBlock = getBlock(nextX, gy, nextZ) || getBlock(nextX, gy + 1, nextZ);
        if (frontBlock && GameConfig.BLOCK_DEFS[frontBlock.type]?.pushable) {
          pushBlockInDirection(frontBlock, Math.sign(dirX) || 0, Math.sign(dirZ) || 0, 0);
        }
      }

      if (player.inWater) {
        player.peakAirY = player.pos.y;
        player.jumpCount = 0;
          resetGlidingOnGround(player);
        if (wantJump) {
          player.vel.y = 4.6;
        } else {
          player.vel.y += (-4.5 - player.vel.y) * Math.min(1, 5.0 * dt);
        }
        if (Math.random() < dt * 5) {
          spawnWaterBubble(player.pos.x, player.pos.y + 0.8, player.pos.z);
        }
      } else {
        if (player.suppressJumpOnTeleport) {
          if (!wantJump) {
            player.suppressJumpOnTeleport = false;
          }
          wantJump = false;
        }
        const effectiveJumpJustPressed = !player.suppressJumpOnTeleport && jumpJustPressed;
        const jetpackActiveNow = !!(player.jetpackActive || player.jetpackOpen) && (player.jetpackFuel || 0) > 0;
        if (!jetpackActiveNow && effectiveJumpJustPressed) {
          if (player.grounded) {
            const onJumpTile = player.floorSurface === 'jump' ||
              getBlock(Math.round(player.pos.x), Math.floor(player.pos.y - 0.15), Math.round(player.pos.z))?.type === 'jump_tile' ||
              getBlock(Math.round(player.pos.x), Math.floor(player.pos.y - 1.0), Math.round(player.pos.z))?.type === 'jump_tile';
            player.vel.y = onJumpTile ? window.TileEffects.jumpVelocity('jump_tile', 11.9) : 8.4;
            player.grounded = false;
            player.jumpCount = 1;
            player.peakAirY = player.pos.y;
            window.SoundEngine?.playJump?.(onJumpTile);
            if (onJumpTile) window.UIEngine?.showPlayerToast?.(player?.id ?? 0, '2x Jump Tile Boost!');
          } else if (player.jumpCount < player.maxJumps) {
            player.vel.y = 7.8;
            player.jumpCount++;
            player.peakAirY = player.pos.y;
            window.SoundEngine?.playJump?.(true);
            window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'Double Jump!');
          }
        }
        updateJetpackFuelAndMotion(player, dt, wantJump, jumpJustPressed);
        const jetpackStillActive = !!(
          getEquippedItemForPlayer(player)?.id === 'jetpack' &&
          (player.jetpackActive || player.jetpackOpen) &&
          (player.jetpackFuel || 0) > 0
        );
        if (jetpackStillActive) {
          player.jetpackUsedSinceAirborne = true;
          if (wantJump) {
            player.grounded = false;
            player.vel.y = 7;
            player.peakAirY = Math.max(player.peakAirY, player.pos.y);
          } else {
            if (player.vel.y > 0) {
              player.vel.y = Math.max(-2, player.vel.y - 28 * dt);
            } else {
              player.vel.y = Math.max(-2, player.vel.y - 10 * dt);
            }
          }
        } else if (player.gliderOpen && !player.grounded) {
          player.vel.y = Math.max(-1.15, player.vel.y - 1.8 * dt);
        } else {
          player.vel.y -= 21.5 * dt;
        }
      }

      applyGliderFacingMotion(player, dt);
      const nextX = player.pos.x + player.vel.x * dt;
      if (canPlayerOccupyHorizontal(nextX, player.pos.y, player.pos.z, player.crouching, player.ridingMovingBlock) &&
          !propBlocksMove(player, nextX, player.pos.z, player.pos.y, player.crouching)) {
        player.pos.x = Math.max(-43, Math.min(43, nextX));
      } else {
        player.vel.x = player.slideActive ? -player.vel.x * SLIDE_BOUNCE : 0;
      }

      const nextZ = player.pos.z + player.vel.z * dt;
      if (canPlayerOccupyHorizontal(player.pos.x, player.pos.y, nextZ, player.crouching, player.ridingMovingBlock) &&
          !propBlocksMove(player, player.pos.x, nextZ, player.pos.y, player.crouching)) {
        player.pos.z = Math.max(-43, Math.min(43, nextZ));
      } else {
        player.vel.z = player.slideActive ? -player.vel.z * SLIDE_BOUNCE : 0;
      }

      const nextY = player.pos.y + player.vel.y * dt;
      const headClearance = player.crouching ? 0.72 : 1.55;

      if (player.vel.y > 0) {
        const ceilY = Math.round(nextY + headClearance);
        if (isSolidAt(Math.round(player.pos.x), ceilY, Math.round(player.pos.z))) {
          player.vel.y = 0;
        } else {
          player.pos.y = nextY;
          player.peakAirY = Math.max(player.peakAirY, player.pos.y);
        }
        player.grounded = false;
      } else {
        const floorY = Math.floor(nextY);
        // Plain cubes land on their top face; slopes / corners / stairs land on their surface height.
        let fullSolidBelow = isFullSolidAt(Math.round(player.pos.x), floorY, Math.round(player.pos.z));
        // Leaving a slope / step onto a flat cube within step-down range: stay glued to the floor.
        let stickFloorY = null;
        if (!fullSolidBelow && player.grounded && !player.inWater && player.surfaceUnder) {
          const fy = Math.floor(player.pos.y - SURFACE_STEP_DOWN - 0.001);
          if (isFullSolidAt(Math.round(player.pos.x), fy, Math.round(player.pos.z)) && fy + 1.0 <= player.pos.y + 0.001) {
            stickFloorY = fy;
          }
        }
        const surfHit = WorldEngine.getWalkSurfaceAt(player.pos.x, player.pos.z, player.pos.y, nextY, {
          stepUp: SURFACE_STEP_UP,
          stepDown: SURFACE_STEP_DOWN,
          stick: player.grounded && !player.inWater
        });
        if (stickFloorY !== null) { fullSolidBelow = true; }
        const propTopY = propStandHeight(player, player.pos.x, player.pos.z, player.pos.y, nextY);
        if (fullSolidBelow || surfHit || propTopY !== null) {
          let landY = fullSolidBelow ? (stickFloorY !== null ? stickFloorY + 1.0 : floorY + 1.0) : -Infinity;
          if (surfHit && surfHit.y > landY) {
            landY = surfHit.y;
            player.surfaceUnder = surfHit;
          } else {
            player.surfaceUnder = null;
          }
          if (propTopY !== null && propTopY > landY) {   // standing on a car / furniture
            landY = propTopY;
            player.surfaceUnder = null;
          }
          if (!player.grounded && !player.inWater) {
            const hasJetpackItem = Array.isArray(player.inventory) && player.inventory.includes('jetpack');
            const landedFromJetpack = !!(hasJetpackItem || player.jetpackActive || player.jetpackOpen || player.jetpackUsedSinceAirborne);
            const landedFromGliding = !!(player.gliderOpen || player.glidedSinceAirborne || landedFromJetpack);
            const fallDist = player.peakAirY - landY;
            if (!isInActiveEditMode() && !landedFromGliding && fallDist > GameConfig.SAFE_FALL_HEIGHT) {
              const fallDmg = Math.round((fallDist - GameConfig.SAFE_FALL_HEIGHT) * GameConfig.FALL_DAMAGE_PER_BLOCK);
              if (fallDmg > 0) {
                damagePlayer(player, fallDmg, null, 0, 'Fall Damage', -1);
              }
            }
            player.glidedSinceAirborne = false;
          }
          if (!player.grounded && !player.inWater && (player.peakAirY - landY) > 1.2) {
            window.SoundEngine?.playFall?.((player.peakAirY - landY) > GameConfig.SAFE_FALL_HEIGHT);
          }
          const landedBlock = getBlock(Math.round(player.pos.x), floorY, Math.round(player.pos.z));
          const aboveLandBlock = getBlock(Math.round(player.pos.x), floorY + 1, Math.round(player.pos.z));
          const isJumpPadLanding = (landedBlock && landedBlock.type === 'jump_tile') ||
            (aboveLandBlock && aboveLandBlock.type === 'jump_tile');
          player.pos.y = landY;
          player.peakAirY = landY;
          if (isJumpPadLanding && !player.inWater) {
            player.vel.y = window.TileEffects.jumpVelocity('jump_tile', 11.9);
            player.grounded = false;
            player.jumpCount = 1;
            window.SoundEngine?.playJump?.(true);
            window.UIEngine?.showPlayerToast?.(player?.id ?? 0, '2x Jump Tile Auto-Launch!');
          } else {
            player.vel.y = 0;
            player.grounded = true;
            player.jumpCount = 0;
            player.jetpackUsedSinceAirborne = false;
          resetGlidingOnGround(player);
          }
        } else {
          let onMovingDeck = false;
          const movList = WorldEngine?.movingBlocks;
          if (movList && movList.length > 0 && player.vel.y <= 0.2) {
            for (const mb of movList) {
              if (mb.type !== 'moving_lr' && mb.type !== 'moving_ud') continue;
              const m = mb.motion;
              if (!m) continue;
              const topY = m.curY - 0.5 + m.sizeY;
              const withinXZ = Math.abs(player.pos.x - m.curX) <= (m.sizeX * 0.5 + 0.28) &&
                Math.abs(player.pos.z - m.curZ) <= (m.sizeZ * 0.5 + 0.28);
              const ridingThisDeck = player.ridingMovingBlock === mb;
              const deckTol = ridingThisDeck ? 0.65 : 0.35;
              if (withinXZ && Math.abs(nextY - topY) <= deckTol) {
                player.pos.y = topY;
                player.vel.y = 0;
                player.grounded = true;
                player.jumpCount = 0;
          resetGlidingOnGround(player);
                player.peakAirY = Math.max(player.peakAirY, topY);
                player.ridingMovingBlock = mb;
                onMovingDeck = true;
                break;
              }
            }
          }
          if (!onMovingDeck) {
            player.pos.y = nextY;
            player.grounded = false;
            player.surfaceUnder = null;
          }
        }
      }
    }

    if (player.pos.y < -6) {
      recordEliminationStats(player, 'Fell into Void', -1);
      respawnPlayerAtSpawn(player, 'Fell into Void');
      return;
    }

    if (player.hazardCooldown <= 0) {
      const hx = Math.round(player.pos.x);
      const hy = Math.round(player.pos.y);
      const hz = Math.round(player.pos.z);
      // Damage values live in data/tiles.json (metadata.effects.damage) - see js/tileeffects.js
      const hzBlock = getBlock(hx, hy, hz) || getBlock(hx, hy - 1, hz);
      const hzDmg = hzBlock ? window.TileEffects?.damage(hzBlock.type) : null;
      if (hzDmg) {
        player.hazardCooldown = hzDmg.interval;
        damagePlayer(player, hzDmg.amount, new THREE.Vector3(0, 0, 0), hzDmg.knockback, hzDmg.label, -1);
      }
    }

    for (const t of traps) {
      if (t.cooldown > 0) t.cooldown = Math.max(0, t.cooldown - dt);
      if (t.cooldown > 0) continue;
      if (player.pos.distanceTo(t.pos) < 0.85 && Math.abs(player.pos.y - t.pos.y) < 1.1) {
        t.cooldown = 1.6;
        if (t.type === 'slip') {
          player.vel.x += Math.sin(player.yaw) * 14;
          player.vel.z += Math.cos(player.yaw) * 14;
          player.vel.y = 5.5;
          player.stunTimer = 0.45;
          window.UIEngine?.showPlayerToast?.(player?.id ?? 0, 'Slipped on a Slip Trap!');
        } else if (t.type === 'stick') {
          damagePlayer(player, 18, null, 0, 'Stick Trap', t.ownerId);
        } else if (t.type === 'hole') {
          player.pos.y -= 1.25;
          player.stunTimer = 0.65;
          damagePlayer(player, 14, null, 0, 'Hole Trap', t.ownerId);
        } else if (t.type === 'clamp') {
          player.stunTimer = 1.25;
          damagePlayer(player, 26, null, 0, 'Clamp Trap', t.ownerId);
        } else if (t.type === 'noose') {
          player.vel.y = 9.5;
          player.stunTimer = 0.95;
          damagePlayer(player, 20, null, 0, 'Noose Trap', t.ownerId);
        }
      }
    }

    updatePlayerHeldToolVisual(player, equipped.id);
    if (isP1) syncFpsViewModel(equipped.id, player);

    player.rig.root.position.copy(player.pos);
    player.rig.root.rotation.y = player.yaw;

    if (!player.landingShadowMesh) {
      const shadowGeo = new THREE.CircleGeometry(0.42, 24);
      const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x020617,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      player.landingShadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      player.landingShadowMesh.rotation.x = -Math.PI / 2;
      scene.add(player.landingShadowMesh);
    }
    const groundY = findSurfaceY(player.pos.x, player.pos.z);
    const heightAboveGround = Math.max(0, player.pos.y - groundY);
    const shadowScale = Math.max(0.45, Math.min(1.05, 1.0 - heightAboveGround * 0.06));
    player.landingShadowMesh.position.set(player.pos.x, groundY + 0.03, player.pos.z);
    player.landingShadowMesh.scale.set(shadowScale, shadowScale, 1);
    player.landingShadowMesh.visible = true;

    // Rotate head & hat with camera pitch so looking up tilts the hat brim back out of view
    if (player.rig.headGroup) {
      const lookPitch = state.cameraMode === 'fps'
        ? player.pitch
        : (state.cameraMode === 'third' ? -(player.orbitPitch - 0.35) * 0.65 : -0.2);
      player.rig.headGroup.rotation.x = Math.max(-1.1, Math.min(1.1, -lookPitch));
    }

    const targetScaleY = player.crouching ? 0.3 : 1.0;
    player.rig.pivot.scale.y += (targetScaleY - player.rig.pivot.scale.y) * Math.min(1, 16 * dt);

    const horizSpeed = Math.hypot(player.vel.x, player.vel.z);
    if (horizSpeed > 0.25 || player.isClimbing) {
      player.walkCycle += dt * (player.isClimbing ? 10 : horizSpeed * 2.1);
    } else {
      player.walkCycle = 0;
    }

    const swing = Math.sin(player.walkCycle) * 0.65;
    if (!applyPlayerSeatedRigPose(player, dt)) {
      player.rig.leftLegPivot.rotation.x = swing;
      player.rig.rightLegPivot.rotation.x = -swing;
      player.rig.leftArmPivot.rotation.x = player.isClimbing ? Math.cos(player.walkCycle) * 0.9 - 1.4 : -swing * 0.8;
    }

    const isDataRig = !!(player.rig.bones && window.CharRig);
    if (isDataRig) {
      // data-driven idle/walk (only if the character has them assigned), then per-part procedural motion (tails, ponytails...)
      if (!player.isClimbing && !player.seat) window.CharRig.locomotion(player, dt, horizSpeed, player.walkCycle);
      window.CharRig.updateMotion(player.rig, performance.now() / 1000, player.id);
    } else if (player.rig.tailPivot?.visible) {
      player.rig.tailPivot.rotation.y = Math.sin(performance.now() * 0.007 + player.id) * 0.35;
    }

    if (player.attackAnim > 0) {
      player.attackAnim = Math.max(0, player.attackAnim - dt);
      const t = 1 - (player.attackAnim / player.attackDuration);
      if (player.attackType === 'shoot') {
        player.rig.rightArmPivot.rotation.x = -1.45 + Math.sin(t * Math.PI) * 0.25;
        if (isP1) fpsViewModel.position.z = -0.58 + Math.sin(t * Math.PI) * 0.09;
      } else if (player.attackType === 'punch') {
        player.rig.rightArmPivot.rotation.x = -1.55 * Math.sin(t * Math.PI);
        if (isP1) fpsViewModel.position.z = -0.58 - Math.sin(t * Math.PI) * 0.22;
      } else {
        player.rig.rightArmPivot.rotation.x = -2.1 * Math.sin(t * Math.PI);
        if (isP1) fpsViewModel.rotation.x = -0.85 * Math.sin(t * Math.PI);
      }
    } else {
      const aimPose = ['simple_gun', 'gun', 'sniper', 'bazooka', 'bow'].includes(equipped.id) ? -1.35 : swing * 0.8;
      player.rig.rightArmPivot.rotation.x = player.isClimbing ? -Math.cos(player.walkCycle) * 0.9 - 1.4 : aimPose;
      if (isP1) {
        fpsViewModel.position.z = -0.58;
        fpsViewModel.rotation.x = 0;
      }
    }

    // win / lose / taunt emotes (animations from char_animations.json) take over the skeleton while they play
    if (isDataRig && player.emote) {
      window.CharRig.updateEmote(player, dt, horizSpeed > 0.25 || player.isClimbing);
    }

    // In 1st-person mode, hide own headGroup (including hat brim) for all players so it never clips into their camera,
    // and hide full body rig in solo/same-screen 1st-person view
    const isOwnFpsCamera = (state.cameraMode === 'fps') && (
      (state.playerCount > 1 && state.localLayout === 'split') ||
      (isP1 && (state.playerCount === 1 || state.localLayout === 'same'))
    );
    if (player.rig.headGroup) {
      //player.rig.headGroup.visible = !isOwnFpsCamera;
    }
    const isDisguisedNow = !!(player.disguiseActive && player.clonedSceneryType);
    const showShieldInOwnFps = !!(isP1 && state.cameraMode === 'fps' && player.shieldActive);
    player.rig.root.visible = !isDisguisedNow && (
      showShieldInOwnFps || !!player.ctlRocket ||
      !(isP1 && (state.cameraMode === 'fps' || player.sniperZoomActive) && (state.playerCount === 1 || state.localLayout === 'same'))
    );
    if (showShieldInOwnFps && player.rig.headGroup) {
      player.rig.headGroup.visible = false;
    }
    if (isInActiveEditMode() && player.shieldActive) player.shieldActive = false;
    if (player.rig?.shieldGroup) {
      player.rig.shieldGroup.visible = !!player.shieldActive;
      applyShieldPitchOrientation(player, player.rig.shieldGroup, !!(player.shieldActive && state.cameraMode === 'fps'));
    }
    if (window.CharacterEngine?.setPlayerShieldFpsTransparency) {
      window.CharacterEngine.setPlayerShieldFpsTransparency(player, showShieldInOwnFps);
    }
    if (isDisguisedNow) {
      player.rig.root.visible = false;
      syncPlayerDisguiseVisual(player);
    }
    if (isP1) {
      fpsViewModel.visible = (state.cameraMode === 'fps' && !player.sniperZoomActive && !player.ctlRocket && state.screen !== 'menu');
    }

    updateBombTrajectoryPreview(player);
  }

  function spawnWaterBubble(x, y, z) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.75 })
    );
    mesh.position.set(x + (Math.random() - 0.5) * 0.4, y, z + (Math.random() - 0.5) * 0.4);
    scene.add(mesh);
    bubbles.push({ mesh, life: 0.9 });
  }


  function projectPointToRotatedArm(px, pz, cx, cz, angle, armHalfLen) {
    // Three.js mesh.rotation.y = angle maps local (lx, lz) -> world:
    // wx = cx + lx * cos(angle) + lz * sin(angle)
    // wz = cz - lx * sin(angle) + lz * cos(angle)
    // Inverse mapping (world -> local):
    // lx = dx * cos(angle) - dz * sin(angle)
    // lz = dx * sin(angle) + dz * cos(angle)
    const dx = px - cx;
    const dz = pz - cz;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const lx = dx * cosA - dz * sinA;
    const lz = dx * sinA + dz * cosA;
    const clampedLx = Math.max(-armHalfLen, Math.min(armHalfLen, lx));
    const wx = cx + clampedLx * cosA + lz * sinA;
    const wz = cz - clampedLx * sinA + lz * cosA;
    return { lx, lz, clampedLx, wx, wz, cosA, sinA };
  }


  let teleportEffects = WorldEngine.getActiveContext().teleportEffects;

  function createTeleportVfxRing(x, y, z, colorHex = 0x22d3ee) {
    const group = new THREE.Group();
    group.position.set(x, y + 0.1, z);

    const ring1 = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.55, 28),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    ring1.rotation.x = -Math.PI / 2;

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.52, 1.8, 20, 1, true),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    beam.position.y = 0.9;

    group.add(ring1, beam);
    scene.add(group);
    return { group, ring1, beam, colorHex };
  }

  function applyPlayerTeleportVisibility(player, visible) {
    if (!player) return;
    player.teleportHidden = !visible;
    if (player.rig?.root) {
      player.rig.root.visible = visible;
    }
    if (player.landingShadowMesh) {
      player.landingShadowMesh.visible = visible;
    }
  }

  function updateTeleportSequences(dt) {
    for (let i = teleportEffects.length - 1; i >= 0; i--) {
      const fx = teleportEffects[i];
      fx.elapsed += dt;
      const t = Math.min(1, fx.elapsed / fx.duration);
      if (fx.vfx?.ring1) {
        const s = fx.mode === 'out' ? (1.0 + t * 1.4) : (2.2 - t * 1.2);
        fx.vfx.ring1.scale.set(s, s, 1);
        fx.vfx.ring1.rotation.z += dt * 5.0;
        fx.vfx.ring1.material.opacity = fx.mode === 'out' ? Math.max(0, 0.9 * (1 - t)) : Math.min(0.95, 0.25 + t * 0.7);
      }
      if (fx.vfx?.beam) {
        fx.vfx.beam.rotation.y += dt * 4.5;
        fx.vfx.beam.material.opacity = fx.mode === 'out' ? Math.max(0, 0.5 * (1 - t)) : Math.min(0.6, t * 0.55);
      }
      if (fx.elapsed >= fx.duration) {
        if (fx.vfx?.group) {
          scene.remove(fx.vfx.group);
        }
        teleportEffects.splice(i, 1);
      }
    }

    for (const p of players) {
      const ts = p?.teleportState;
      if (!ts) continue;

      ts.elapsed += dt;
      p.vel.set(0, 0, 0);

      if (ts.phase === 'disappearing') {
        const progress = Math.min(1, ts.elapsed / 2.0);
        if (p.rig?.root) {
          const shrink = Math.max(0.02, 1.0 - progress);
          p.rig.root.scale.set(shrink, shrink, shrink);
          p.rig.root.rotation.y += dt * 12.0;
          p.rig.root.visible = progress < 0.96;
        }
        if (ts.vfx?.group) {
          ts.vfx.group.position.set(ts.srcX, ts.srcY + 0.1, ts.srcZ);
          if (ts.vfx.ring1) {
            const rScale = 0.6 + progress * 1.6;
            ts.vfx.ring1.scale.set(rScale, rScale, 1);
            ts.vfx.ring1.rotation.z += dt * 6.0;
          }
          if (ts.vfx.beam) {
            ts.vfx.beam.rotation.y += dt * 5.0;
            ts.vfx.beam.scale.y = Math.max(0.1, 1.0 - progress * 0.7);
          }
        }

        if (ts.elapsed >= 2.0) {
          if (ts.vfx?.group) {
            scene.remove(ts.vfx.group);
          }
          p.isClimbing = false;
          p.pos.set(ts.destX, ts.destY, ts.destZ);
          p.vel.set(0, 0, 0);
          p.grounded = true;
          p.jumpCount = 0;
          p.peakAirY = ts.destY;
          p.activeTeleportTile = null;
          if (p.rig?.root) {
            p.rig.root.position.copy(p.pos);
            p.rig.root.scale.set(0.05, 0.05, 0.05);
            p.rig.root.visible = true;
          }
          const reappearColor = ts.letterType ? 0x34d399 : 0xfacc15;
          const inVfx = createTeleportVfxRing(ts.destX, ts.destY, ts.destZ, reappearColor);
          teleportEffects.push({
            mode: 'in',
            elapsed: 0,
            duration: 2.0,
            vfx: inVfx
          });
          ts.phase = 'reappearing';
          ts.elapsed = 0;
          ts.vfx = inVfx;
        }
      } else if (ts.phase === 'reappearing') {
        const progress = Math.min(1, ts.elapsed / 2.0);
        if (p.rig?.root) {
          const grow = Math.max(0.05, Math.min(1.0, progress));
          p.rig.root.scale.set(grow, grow, grow);
          p.rig.root.rotation.y += dt * 10.0;
          p.rig.root.visible = true;
        }
        if (ts.vfx?.group) {
          ts.vfx.group.position.set(ts.destX, ts.destY + 0.1, ts.destZ);
          if (ts.vfx.ring1) {
            const rScale = 2.2 - progress * 1.2;
            ts.vfx.ring1.scale.set(rScale, rScale, 1);
            ts.vfx.ring1.rotation.z += dt * 6.0;
          }
          if (ts.vfx.beam) {
            ts.vfx.beam.rotation.y += dt * 5.0;
            ts.vfx.beam.scale.y = 0.3 + progress * 0.7;
          }
        }

        if (ts.elapsed >= 2.0) {
          if (ts.vfx?.group) {
            scene.remove(ts.vfx.group);
          }
          if (p.rig?.root) {
            p.rig.root.scale.set(1, 1, 1);
            p.rig.root.rotation.y = p.yaw;
            p.rig.root.visible = true;
          }
          p.teleportState = null;
          p.teleportCooldown = 0.65;
          window.SoundEngine?.playJump?.(true);
          if (p.id === 0) {
            window.UIEngine?.showPlayerToast?.(p.id, ts.toastLabel || 'Teleport complete!');
          }
          window.UIEngine?.updateHudStats?.();
        }
      }
    }
  }


  const SCENERY_TYPES = new Set([
    'bamboo_stalk', 'short_grass', 'tall_grass', 'scenery_pot', 'scenery_vase',
    'scenery_sign', 'scenery_crate', 'scenery_chest'
  ]);

  function isSceneryBlockType(type) {
    return !!(type && (SCENERY_TYPES.has(type) || GameConfig.BLOCK_DEFS[type]?.scenery));
  }

  function findNearbySceneryForPlayer(player, maxDist = 2.65) {
    if (!player || !blocksMap || typeof blocksMap.values !== 'function') return null;
    let best = null;
    let bestDist = maxDist;
    for (const b of blocksMap.values()) {
      if (!b || !isSceneryBlockType(b.type)) continue;
      const dx = b.x - player.pos.x;
      const dz = b.z - player.pos.z;
      const dy = Math.abs((b.y + 0.5) - (player.pos.y + 0.6));
      if (dy > 1.8) continue;
      const dist = Math.hypot(dx, dz);
      if (dist <= bestDist) {
        bestDist = dist;
        best = b;
      }
    }
    return best;
  }

  function clearPlayerDisguiseMesh(player) {
    if (!player) return;
    if (player.disguiseMesh) {
      if (player.disguiseMesh.parent) {
        player.disguiseMesh.parent.remove(player.disguiseMesh);
      }
      player.disguiseMesh = null;
    }
  }

  function syncPlayerDisguiseVisual(player) {
    if (!player) return;
    const isDisguised = !!(player.disguiseActive && player.clonedSceneryType);
    if (!isDisguised) {
      clearPlayerDisguiseMesh(player);
      if (player.rig?.root) {
        player.rig.root.traverse(child => {
          if (child === player.rig.root) return;
          if (child === player.rig.jetpackGroup) {
            child.visible = !!(player.jetpackActive || player.jetpackOpen);
          } else if (child === player.rig.gliderGroup) {
            child.visible = !!player.gliderOpen;
          } else if (child.name !== 'playerShield' && child.name !== 'playerBubble') {
            child.visible = true;
          }
        });
        if (!(player.teleportState?.phase === 'disappearing' && player.teleportState?.elapsed >= 1.92)) {
          player.rig.root.visible = true;
        }
      }
      return;
    }

    if (player.rig?.root) {
      player.rig.root.visible = false;
      player.rig.root.traverse(child => {
        if (child !== player.rig.root) child.visible = false;
      });
    }
    if (player.landingShadowMesh) {
      player.landingShadowMesh.visible = false;
    }

    if (!player.disguiseMesh || player.disguiseMesh.userData?.sceneryType !== player.clonedSceneryType) {
      clearPlayerDisguiseMesh(player);
      const propMesh = WorldEngine.createSpecialBlockMesh?.(player.clonedSceneryType, null, null);
      if (propMesh) {
        propMesh.userData = propMesh.userData || {};
        propMesh.userData.sceneryType = player.clonedSceneryType;
        propMesh.scale.set(1.2, 1.2, 1.2);
        scene.add(propMesh);
        player.disguiseMesh = propMesh;
      }
    }

    if (player.disguiseMesh) {
      player.disguiseMesh.position.set(player.pos.x, player.pos.y + 0.55, player.pos.z);
      player.disguiseMesh.rotation.y = player.yaw;
      player.disguiseMesh.visible = true;
    }
  }

  function computeBedDirectionYaw(seatBlock) {
    if (!seatBlock) return 0;
    if (seatBlock.mesh) {
      seatBlock.mesh.updateMatrixWorld(true);
      if (seatBlock.mesh.rotation && typeof seatBlock.mesh.rotation.y === 'number' && Math.abs(seatBlock.mesh.rotation.y) > 0.001) {
        return seatBlock.mesh.rotation.y;
      }
      if (typeof THREE !== 'undefined' && THREE.Box3) {
        const box = new THREE.Box3().setFromObject(seatBlock.mesh);
        const spanX = box.max.x - box.min.x;
        const spanZ = box.max.z - box.min.z;
        // A bed is always a long object: its longer horizontal axis defines its direction
        return spanX > spanZ ? Math.PI / 2 : 0;
      }
    }
    if (seatBlock.facingDir && (Math.abs(seatBlock.facingDir.x || 0) > 0.01 || Math.abs(seatBlock.facingDir.z || 0) > 0.01)) {
      return Math.atan2(seatBlock.facingDir.x || 0, seatBlock.facingDir.z || 1);
    }
    return 0;
  }

  function computeSeatTopYFromCenter(seatBlock) {
    if (!seatBlock) return 0;
    const baseY = Number(seatBlock.y) || 0;
    // Measure top-down at the center of the chair/bench/stool mesh if available
    if (seatBlock.mesh && typeof THREE !== 'undefined' && THREE.Box3) {
      seatBlock.mesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(seatBlock.mesh);
      if (isFinite(box.max.y)) {
        // For chairs/benches with a backrest, the seat cushion top is around seat slab height (baseY + 0.02),
        // while stools have no backrest so box.max.y is the exact top of the seat slab.
        if (seatBlock.type === 'stool') {
          return box.max.y + 0.02;
        }
        return Math.min(box.max.y, baseY + 0.04);
      }
    }
    return baseY + 0.02;
  }

  function findNearbySittableBlock(player, maxDist = 2.2) {
    if (!player || !player.pos || typeof blocksMap === 'undefined') return null;
    let best = null;
    let bestDist = maxDist;
    for (const b of blocksMap.values()) {
      if (!b || !GameConfig.BLOCK_DEFS[b.type]?.sittable) continue;
      const dist = Math.hypot(player.pos.x - b.x, player.pos.z - b.z);
      const dy = Math.abs(player.pos.y - b.y);
      if (dist <= bestDist && dy <= 1.8) {
        bestDist = dist;
        best = b;
      }
    }
    return best;
  }

  function enterSeatBlock(player, seatBlock) {
    if (!player || !seatBlock) return false;
    if (player.drivingCarId || player.swingId || player.slideState) return false;
    const isBed = seatBlock.type === 'bed';
    const seatTopY = isBed ? ((Number(seatBlock.y) || 0) - 0.02) : computeSeatTopYFromCenter(seatBlock);
    const bedYaw = isBed ? computeBedDirectionYaw(seatBlock) : player.yaw;
    if (isBed) {
      player.yaw = bedYaw;
    }
    player.sittingChair = {
      x: seatBlock.x,
      y: seatBlock.y,
      z: seatBlock.z,
      seatTopY,
      bedYaw,
      bedHealTimer: 0,
      type: seatBlock.type
    };
    player.isClimbing = false;
    player.grounded = false;
    player.vel.set(0, 0, 0);
    player.pos.set(seatBlock.x, seatTopY, seatBlock.z);
    if (player.rig?.root) {
      player.rig.root.position.copy(player.pos);
      player.rig.root.rotation.y = player.yaw;
    }
    applyPlayerSeatedRigPose(player, 0.016);
    window.SoundEngine?.playUseWeapon?.();
    const label = GameConfig.BLOCK_DEFS[seatBlock.type]?.label || seatBlock.type;
    window.UIEngine?.showPlayerToast?.(
      player.id,
      isBed
        ? `Lying on ${label} (+5 HP / 2s) • Press X / Fire / Jump to stand`
        : `Sat on ${label} • Press X / Fire / Jump to stand`
    );
    return true;
  }

  function exitSeatBlock(player) {
    if (!player || !player.sittingChair) return false;
    const sc = player.sittingChair;
    player.sittingChair = null;
    const fwdX = Math.sin(player.yaw || 0);
    const fwdZ = Math.cos(player.yaw || 0);
    const exitDist = sc.type === 'bed' ? 1.5 : 0.85;   // clear of the (longer) bed
    player.pos.set(sc.x + fwdX * exitDist, sc.y + 0.5, sc.z + fwdZ * exitDist);
    player.vel.set(0, 0, 0);
    player.grounded = true;
    if (player.rig?.root) {
      player.rig.root.position.copy(player.pos);
    }
    return true;
  }

  const TOGGLEABLE_OPEN_TYPES = new Set(['door', 'simple_door', 'gate']);

  function findNearbyDoorBlock(player, maxDist = 2.15) {
    if (!player || !player.pos || typeof blocksMap === 'undefined') return null;
    let best = null;
    let bestDist = maxDist;
    for (const b of blocksMap.values()) {
      if (!b || !TOGGLEABLE_OPEN_TYPES.has(b.type)) continue;
      const reach = b.type === 'gate' ? Math.max(bestDist, 2.75) : bestDist;
      const dist = Math.hypot(player.pos.x - b.x, player.pos.z - b.z);
      const dy = Math.abs(player.pos.y - b.y);
      if (dist <= reach && dy <= 2.4) {
        bestDist = dist;
        best = b;
      }
    }
    return best;
  }

  function toggleDoorBlock(player, doorBlock) {
    if (!doorBlock) return false;
    const isSimpleOrGate = (doorBlock.type === 'simple_door' || doorBlock.type === 'gate');
    const nameLabel = doorBlock.type === 'simple_door' ? 'Simple Door' : (doorBlock.type === 'gate' ? 'Gate' : 'Door');
    doorBlock.meta = Object.assign({ isOpen: false, targetLevel: 'bar', targetX: 0, targetY: 1, targetZ: 6.2 }, doorBlock.meta || {});
    doorBlock.meta.isOpen = !doorBlock.meta.isOpen;
    WorldEngine.setDoorOpenVisual?.(doorBlock, doorBlock.meta.isOpen);
    window.SoundEngine?.playUseWeapon?.();
    const tgtName = doorBlock.meta.targetLevel || 'bar';
    if (player) {
      window.UIEngine?.showPlayerToast?.(
        player.id,
        doorBlock.meta.isOpen
          ? (isSimpleOrGate
              ? `${nameLabel} opened -> Walk through (Fire to close)`
              : `Door opened -> Walk through to enter ${tgtName} (Fire to close)`)
          : `${nameLabel} closed (Fire to open)`
      );
    }
    return true;
  }

  function updateDoorInteractionsForPlayer(player) {
    if (!player || !player.pos || state.screen === 'menu') return;
    const nearDoor = findNearbyDoorBlock(player, 1.55);

    // Once we enter a new level, we must completely exit the door area (> 1.85 units from any door) before walk-through triggers again
    if (player._doorExitRequired) {
      const distAny = nearDoor ? Math.hypot(player.pos.x - nearDoor.x, player.pos.z - nearDoor.z) : 999;
      if (!nearDoor || distAny > 1.85) {
        player._doorExitRequired = false;
      }
    }

    if (!nearDoor) {
      player._lastDoorPromptKey = null;
      return;
    }

    nearDoor.meta = Object.assign({ isOpen: false, targetLevel: 'bar', targetX: 0, targetY: 1, targetZ: 6.2 }, nearDoor.meta || {});
    const promptText = nearDoor.meta.isOpen ? 'Fire to close' : 'Fire to open';
    const promptKey = `${nearDoor.x},${nearDoor.y},${nearDoor.z}:${promptText}`;
    if (player._lastDoorPromptKey !== promptKey) {
      player._lastDoorPromptKey = promptKey;
      if (player.id < 2 || state.playerCount <= 2) {
        window.UIEngine?.showPlayerToast?.(player.id, promptText);
      }
    }

    if (nearDoor.type === 'door' && nearDoor.meta.isOpen && !player._doorExitRequired && (player.doorCooldown || 0) <= 0) {
      const distCenter = Math.hypot(player.pos.x - nearDoor.x, player.pos.z - nearDoor.z);
      if (distCenter <= 0.85) {
        player.doorCooldown = 2.0;
        player._doorExitRequired = true;
        player._lastDoorPromptKey = null;
        const tgtLvl = nearDoor.meta.targetLevel || 'bar';
        const tx = typeof nearDoor.meta.targetX === 'number' ? nearDoor.meta.targetX : 0;
        const ty = typeof nearDoor.meta.targetY === 'number' ? nearDoor.meta.targetY : 1;
        const tz = typeof nearDoor.meta.targetZ === 'number' ? nearDoor.meta.targetZ : (tgtLvl === 'frontier' ? 9.8 : 10.2);
        window.LevelEngine?.enterLevelAtLocation?.(tgtLvl, tx, ty, tz, player);
      }
    }
  }

  function performPriorityAction(player) {
    if (!player || player.uiOpen) return false;
    if (player.drivingCarId) return false;

    const nearArrow = findNearbyStuckArrow(player, 1.85);
    if (nearArrow) {
      return collectStuckArrowForPlayer(player, nearArrow);
    }

    if (player.sittingChair) {
      return exitSeatBlock(player);
    }

    const nearSeat = findNearbySittableBlock(player, 2.2);
    if (nearSeat) {
      return enterSeatBlock(player, nearSeat);
    }

    if (player.activeTeleportTile && (player.teleportCooldown || 0) <= 0 && !player.teleportState) {
      if (['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE'].includes(player.activeTeleportTile.type)) {
        player.suppressJumpOnTeleport = true;
      }
      return !!(window.GameplayEngine?.triggerPlayerTeleport?.(player));
    }

    if (!player.drivingCarId && (player.isClimbing || findAdjacentClimbSurface(player))) {
      toggleClimbMode(player);
      return true;
    }

    if (getEquippedItemForPlayer(player)?.id === 'clone') {
      return performCloneSceneryAction(player);
    }

    return false;
  }

  function performCloneSceneryAction(player) {
    if (!player) return false;
    if (getEquippedItemForPlayer(player)?.id !== 'clone') {
      window.UIEngine?.showPlayerToast?.(player.id, 'Equip the Clone Wand first to clone scenery!');
      return false;
    }
    const target = findNearbySceneryForPlayer(player) || player.nearbySceneryTarget;
    if (!target) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Stand next to scenery (bamboo, grass, pot, vase, sign, crate, chest) to clone!');
      return false;
    }
    player.clonedSceneryType = target.type;
    window.SoundEngine?.playClone?.();
    const label = GameConfig.BLOCK_DEFS[target.type]?.label || target.type;
    window.UIEngine?.showPlayerToast?.(player.id, `Cloned ${label}! Press Circle (or G) to toggle disguise.`);
    syncPlayerDisguiseVisual(player);
    return true;
  }

  function togglePlayerDisguise(player) {
    if (!player) return false;
    if (getEquippedItemForPlayer(player)?.id !== 'clone') {
      window.UIEngine?.showPlayerToast?.(player.id, 'Equip the Clone Wand first to toggle disguise!');
      return false;
    }
    if (!player.clonedSceneryType) {
      window.UIEngine?.showPlayerToast?.(player.id, 'Stand next to scenery with the Clone Wand equipped and clone it first!');
      return false;
    }
    player.disguiseActive = !player.disguiseActive;
    window.SoundEngine?.playDisguiseToggle?.(player.disguiseActive);
    syncPlayerDisguiseVisual(player);
    const label = GameConfig.BLOCK_DEFS[player.clonedSceneryType]?.label || player.clonedSceneryType;
    window.UIEngine?.showPlayerToast?.(
      player.id,
      player.disguiseActive
        ? `Disguised as ${label} (move & jump enabled)!`
        : `Disguise OFF — returned to character form.`
    );
    return true;
  }

  function updateMovingBlocks(dt) {
    const movingList = WorldEngine?.movingBlocks;
    if (!movingList || movingList.length === 0) return;

    const nowSec = performance.now() * 0.001;

    for (const mb of movingList) {
      const m = mb.motion;
      if (!m || !mb.mesh) continue;

      m.prevX = m.curX;
      m.prevY = m.curY;
      m.prevZ = m.curZ;
      m.prevAngle = m.angle;

      if (mb.type === 'moving_lr') {
        const wave = Math.sin(nowSec * m.speed + m.phase);
        m.curX = m.originX + (m.offX || 0) + wave * m.ampX;
        m.curY = m.originY;
        m.curZ = m.originZ + Math.sin(nowSec * m.speed * 0.5 + m.phase) * m.ampZ;
        mb.mesh.position.set(m.curX, m.curY, m.curZ);
        mb.mesh.rotation.set(0, 0, 0);
      } else if (mb.type === 'moving_ud') {
        const wave = Math.sin(nowSec * m.speed + m.phase);
        m.curX = m.originX;
        m.curY = m.originY + (m.offY || 0) + wave * m.ampY;
        m.curZ = m.originZ;
        mb.mesh.position.set(m.curX, m.curY, m.curZ);
        mb.mesh.rotation.set(0, 0, 0);
      } else if (mb.type === 'moving_rot') {
        m.curX = m.originX;
        m.curY = m.originY;
        m.curZ = m.originZ;
        m.angle = (m.angle + m.speed * dt) % (Math.PI * 2);
        mb.mesh.position.set(m.curX, m.curY, m.curZ);
        mb.mesh.rotation.set(0, m.angle, 0);
      }

      const dx = m.curX - m.prevX;
      const dy = m.curY - m.prevY;
      const dz = m.curZ - m.prevZ;
      const dAngle = m.angle - m.prevAngle;
      mb._lastStepDx = dx;
      mb._lastStepDy = dy;
      mb._lastStepDz = dz;

      for (const p of players) {
        if (!p || !p.pos) continue;
        // In active Edit mode platforms keep moving but never carry, push or block players
        if (isInActiveEditMode()) {
          if (p.ridingMovingBlock === mb) p.ridingMovingBlock = null;
          continue;
        }
        const pHalfH = p.crouching ? 0.55 : 1.35;
        const pRadius = 0.42;

        if (mb.type === 'moving_lr' || mb.type === 'moving_ud') {
          const halfX = m.sizeX * 0.5 + 0.36;
          const halfZ = m.sizeZ * 0.5 + 0.36;
          const prevTopY = m.prevY - 0.5 + m.sizeY;
          const curTopY = m.curY - 0.5 + m.sizeY;
          const curBotY = m.curY - 0.5;

          const withinPrevXZ = Math.abs(p.pos.x - m.prevX) <= halfX && Math.abs(p.pos.z - m.prevZ) <= halfZ;
          const withinCurXZ = Math.abs(p.pos.x - m.curX) <= halfX && Math.abs(p.pos.z - m.curZ) <= halfZ;
          const alreadyRidingThis = (p.ridingMovingBlock === mb) && (withinPrevXZ || withinCurXZ);
          const nearTopY = (p.pos.y - prevTopY >= -0.85 && p.pos.y - prevTopY <= 0.65) ||
                           (p.pos.y - curTopY >= -0.85 && p.pos.y - curTopY <= 0.65) ||
                           (alreadyRidingThis && Math.abs(p.pos.y - curTopY) <= 1.25);
          const standingOnTop = (withinPrevXZ || withinCurXZ) && nearTopY && p.vel.y <= 4.0;

          if (standingOnTop) {
            const nextX = Math.max(-43, Math.min(43, p.pos.x + dx));
            const nextZ = Math.max(-43, Math.min(43, p.pos.z + dz));
            p.pos.x = nextX;
            p.pos.z = nextZ;
            p.pos.y = curTopY;
            p.vel.y = 0;
            p.grounded = true;
            p.jumpCount = 0;
            p.peakAirY = Math.max(p.peakAirY, p.pos.y);
            p.ridingMovingBlock = mb;
            if (p.rig?.root) p.rig.root.position.copy(p.pos);
          } else {
            if (p.ridingMovingBlock === mb) p.ridingMovingBlock = null;
            const overlapY = (p.pos.y + pHalfH) > curBotY && p.pos.y < (curTopY - 0.04);
            const overlapX = (m.sizeX * 0.5 + pRadius) - Math.abs(p.pos.x - m.curX);
            const overlapZ = (m.sizeZ * 0.5 + pRadius) - Math.abs(p.pos.z - m.curZ);

            if (overlapY && overlapX > 0 && overlapZ > 0) {
              let pushX = 0;
              let pushZ = 0;
              if (overlapX < overlapZ) {
                const signX = (p.pos.x >= m.curX) ? 1 : -1;
                pushX = signX * (overlapX + 0.05) + dx;
              } else {
                const signZ = (p.pos.z >= m.curZ) ? 1 : -1;
                pushZ = signZ * (overlapZ + 0.05) + dz;
              }
              const targetX = Math.max(-43, Math.min(43, p.pos.x + pushX));
              const targetZ = Math.max(-43, Math.min(43, p.pos.z + pushZ));
              if (canPlayerOccupyHorizontal(targetX, p.pos.y, targetZ, p.crouching)) {
                p.pos.x = targetX;
                p.pos.z = targetZ;
                if (p.rig?.root) p.rig.root.position.copy(p.pos);
              }
            }
          }
        } else if (mb.type === 'moving_rot') {
          const armHalfLen = m.sizeX * 0.5;
          const armHalfThick = m.sizeZ * 0.5 + pRadius;
          const armBotY = m.curY - 0.5;
          const armTopY = m.curY - 0.5 + m.sizeY;
          const overlapY = (p.pos.y + pHalfH) > armBotY && p.pos.y < (armTopY + 0.08);

          const standingOnRotTop = Math.abs(p.pos.y - armTopY) <= 0.35 && p.vel.y <= 2.5;
          if (overlapY || standingOnRotTop) {
            const proj = projectPointToRotatedArm(p.pos.x, p.pos.z, m.curX, m.curZ, m.angle, armHalfLen);
            if (Math.abs(proj.lx) <= armHalfLen + 0.30 && Math.abs(proj.lz) <= armHalfThick + (standingOnRotTop ? 0.15 : 0)) {
              if (standingOnRotTop) {
                const rx = p.pos.x - m.curX;
                const rz = p.pos.z - m.curZ;
                const cosD = Math.cos(dAngle);
                const sinD = Math.sin(dAngle);
                const rotX = Math.max(-43, Math.min(43, m.curX + (rx * cosD + rz * sinD) + dx));
                const rotZ = Math.max(-43, Math.min(43, m.curZ + (-rx * sinD + rz * cosD) + dz));
                if (canPlayerOccupyHorizontal(rotX, armTopY + 0.05, rotZ, p.crouching)) {
                  p.pos.x = rotX;
                  p.pos.z = rotZ;
                }
                p.pos.y = armTopY;
                p.vel.y = 0;
                p.grounded = true;
                p.jumpCount = 0;
                p.peakAirY = Math.max(p.peakAirY, p.pos.y);
                p.ridingMovingBlock = mb;
                if (p.rig?.root) p.rig.root.position.copy(p.pos);
                continue;
              }
              // Forward rotation of local point (clampedLx, lz) by +dAngle around Y:
              // New local lz pushes outward along local +Z or -Z depending on sign of proj.lz,
              // while moving tangentially along local +X / -X with the rotating arm.
              const outSignZ = proj.lz >= 0 ? 1 : -1;
              const targetLocalZ = outSignZ * (armHalfThick + 0.05);
              // Tangent step in world space from rotation around (curX, curZ) by dAngle:
              const rx = p.pos.x - m.curX;
              const rz = p.pos.z - m.curZ;
              const cosD = Math.cos(dAngle);
              const sinD = Math.sin(dAngle);
              const rotX = m.curX + (rx * cosD + rz * sinD);
              const rotZ = m.curZ + (-rx * sinD + rz * cosD);

              // Blend rotated position with outward surface push so the player is swept along with the bar
              const outLocalX = proj.clampedLx;
              const surfX = m.curX + outLocalX * proj.cosA + targetLocalZ * proj.sinA;
              const surfZ = m.curZ - outLocalX * proj.sinA + targetLocalZ * proj.cosA;

              const finalX = Math.max(-43, Math.min(43, rotX * 0.65 + surfX * 0.35));
              const finalZ = Math.max(-43, Math.min(43, rotZ * 0.65 + surfZ * 0.35));

              if (canPlayerOccupyHorizontal(finalX, p.pos.y, finalZ, p.crouching)) {
                p.pos.x = finalX;
                p.pos.z = finalZ;
                if (p.rig?.root) p.rig.root.position.copy(p.pos);
              }
            }
          }
        }
      }

      // Push collectibles (coins & apples) in the path of moving blocks / rotating bars
      for (const c of collectibles) {
        if (!c || !c.pos || !c.mesh) continue;
        if (mb.type === 'moving_lr' || mb.type === 'moving_ud') {
          const halfX = m.sizeX * 0.5 + 0.42;
          const halfZ = m.sizeZ * 0.5 + 0.42;
          const topY = m.curY - 0.5 + m.sizeY + 0.45;
          const botY = m.curY - 0.5 - 0.35;
          const inY = c.pos.y >= botY && c.pos.y <= topY;
          const inX = Math.abs(c.pos.x - m.curX) <= halfX;
          const inZ = Math.abs(c.pos.z - m.curZ) <= halfZ;
          if (inY && inX && inZ) {
            const signX = (c.pos.x >= m.curX) ? 1 : -1;
            const signZ = (c.pos.z >= m.curZ) ? 1 : -1;
            c.pos.x = Math.max(-43, Math.min(43, c.pos.x + dx + (Math.abs(dx) > 0.0001 ? signX * 0.08 : 0)));
            c.pos.z = Math.max(-43, Math.min(43, c.pos.z + dz + (Math.abs(dz) > 0.0001 ? signZ * 0.08 : 0)));
            if (typeof c.baseY === 'number') c.baseY += dy;
            c.pos.y += dy;
            c.mesh.position.x = c.pos.x;
            c.mesh.position.z = c.pos.z;
          }
        } else if (mb.type === 'moving_rot') {
          const armHalfLen = m.sizeX * 0.5 + 0.3;
          const armHalfThick = m.sizeZ * 0.5 + 0.42;
          const topY = m.curY - 0.5 + m.sizeY + 0.45;
          const botY = m.curY - 0.5 - 0.35;
          if (c.pos.y >= botY && c.pos.y <= topY) {
            const proj = projectPointToRotatedArm(c.pos.x, c.pos.z, m.curX, m.curZ, m.angle, armHalfLen);
            if (Math.abs(proj.lx) <= armHalfLen && Math.abs(proj.lz) <= armHalfThick) {
              const rx = c.pos.x - m.curX;
              const rz = c.pos.z - m.curZ;
              const cosD = Math.cos(dAngle);
              const sinD = Math.sin(dAngle);
              const rotX = m.curX + (rx * cosD + rz * sinD);
              const rotZ = m.curZ + (-rx * sinD + rz * cosD);
              const outSignZ = proj.lz >= 0 ? 1 : -1;
              const targetLocalZ = outSignZ * (armHalfThick + 0.06);
              const surfX = m.curX + proj.clampedLx * proj.cosA + targetLocalZ * proj.sinA;
              const surfZ = m.curZ - proj.clampedLx * proj.sinA + targetLocalZ * proj.cosA;
              c.pos.x = Math.max(-43, Math.min(43, rotX * 0.7 + surfX * 0.3));
              c.pos.z = Math.max(-43, Math.min(43, rotZ * 0.7 + surfZ * 0.3));
              c.mesh.position.x = c.pos.x;
              c.mesh.position.z = c.pos.z;
            }
          }
        }
      }
    }
  }

  function updateMovingBlocksAndEntities(dt) {
    updateMovingBlocks(dt);
    updateBoomerangs(dt);
  }

  function updateWorldEntities(dt) {
    if (typeof updateActiveEditDrags === 'function') updateActiveEditDrags(dt, players);
    if (typeof updateActiveObjBuilders === 'function') updateActiveObjBuilders(players);
    if (typeof updatePathGizmos === 'function') updatePathGizmos(players);
    const nowSec = performance.now() * 0.001;
    for (const p of players) {
      if (window.WeaponEngine) WeaponEngine.tickPlayer(p, dt); // ammo / charge / energy recharge, timed weapons
      syncPlayerDisguiseVisual(p);
      if (p?.disguiseActive && p?.clonedSceneryType && p?.rig?.root) {
        p.rig.root.visible = false;
      }
    }

    // Only animate fire meshes that are non-batched (avoid full blocksMap scan every frame)
    const worldChildren = WorldEngine.worldGroup.children;
    for (let i = 0; i < worldChildren.length; i++) {
      const ch = worldChildren[i];
      if (ch.userData?.flames) {
        const [f1, f2] = ch.userData.flames;
        f1.scale.y = 0.85 + Math.sin(nowSec * 14 + ch.position.x) * 0.25;
        f2.scale.y = 0.85 + Math.cos(nowSec * 16 + ch.position.z) * 0.25;
      }
    }

    for (const car of driveableCars) {
      if (car?.mesh && typeof car.scale === 'number') {
        car.mesh.scale.setScalar(car.scale);
      }
    }
    // Animate and collect Coins & Apples
    for (let i = collectibles.length - 1; i >= 0; i--) {
      const c = collectibles[i];
      c.mesh.rotation.y += dt * 2.8;
      c.mesh.position.y = c.baseY + Math.sin(nowSec * 4.2 + c.phase) * 0.14;

      let collectedBy = null;
      if (!isInActiveEditMode()) {
        for (const p of players) {
          const pMid = p.pos.clone().add(new THREE.Vector3(0, p.crouching ? 0.45 : 0.85, 0));
          if (pMid.distanceTo(c.pos) < 1.25) {
            collectedBy = p;
            break;
          }
        }
      }

      if (collectedBy) {
        if (c.type === 'weapon' || c.type === 'ammo') {
          const msg = c.type === 'weapon' ? WeaponEngine.pickupWeapon(collectedBy, c.weaponId) : (WeaponEngine.addAmmo(collectedBy, c.ammoType, c.amount), `Picked up ${c.amount} ${c.ammoType} ammo`);
          window.SoundEngine?.playCollectCoin?.();
          if (msg && (collectedBy.id < 2 || state.playerCount <= 2)) window.UIEngine?.showToast(`P${collectedBy.id + 1} ${msg}`);
          window.UIEngine?.renderHotbar?.(); window.UIEngine?.updateSplitScreenOverlays?.(true);
        } else if (c.type === 'coin') {
          const fx = window.TileEffects.collect('coin');
          window.StateStore.matsOf(collectedBy).coin = (window.StateStore.matsOf(collectedBy).coin || 0) + (fx.materials.coin || 0);
          awardPlayerPoints(collectedBy.id, fx.points);
          window.SoundEngine?.playCollectCoin?.();
          if (collectedBy.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showToast(`P${collectedBy.id + 1} collected Gold Coin! (+${fx.points} pts)`);
          }
        } else {
          const fx = window.TileEffects.collect('apple');
          window.StateStore.matsOf(collectedBy).apple = (window.StateStore.matsOf(collectedBy).apple || 0) + (fx.materials.apple || 0);
          const healed = Math.min(fx.heal, 100 - collectedBy.hp);
          collectedBy.hp = Math.min(100, collectedBy.hp + fx.heal);
          awardPlayerPoints(collectedBy.id, fx.points);
          window.SoundEngine?.playCollectApple?.();
          if (collectedBy.id < 2 || state.playerCount <= 2) {
            window.UIEngine?.showToast(
              healed > 0
                ? `P${collectedBy.id + 1} ate Crisp Apple (+${Math.round(healed)} HP, +${fx.points} pts)!`
                : `P${collectedBy.id + 1} collected Crisp Apple (+${fx.points} pts)!`
            );
          }
        }
        window.UIEngine?.updateMaterialsHUD();
        window.UIEngine?.updateHudStats();
        scene.remove(c.mesh);
        collectibles.splice(i, 1);
      }
    }

    window.WorldEngine?.updateGrassSway?.(dt);

    for (const tb of arrowTrapBlocks) {
      tb.fireCooldown -= dt;
      if (tb.fireCooldown <= 0) {
        tb.fireCooldown = window.TileEffects?.projectile(tb.type || 'arrow_trap')?.interval ?? 2.6;
        if (state.screen === 'play' || state.isPreviewingEdit) {
          // at most maxProjectilesAllowed of this trap's projectiles may exist; it fires again once one has died
          const fx = window.TileEffects?.projectile(tb.type || 'arrow_trap');
          const live = projectiles.reduce((n, pr) => n + (pr.trapRef === tb ? 1 : 0), 0);
          if (live < (fx ? fx.maxProjectilesAllowed : 1)) fireTrapArrow(tb);
          else tb.fireCooldown = 0.1; // check again shortly: the next one goes out as soon as one dies
        }
      }
    }

    for (const a of animals) {
      if (a.hitFlash > 0) a.hitFlash -= dt;
      if (a.act) { animalRunAction(a, dt); continue; }
      const target = a.waypoints[a.wpIndex];
      if (!target) continue;
      const dx = target.x - a.pos.x;
      const dz = target.z - a.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.35) {
        const arrived = target;
        a.wpIndex = (a.wpIndex + 1) % a.waypoints.length;
        if (a.mesh) { a.mesh.rotation.x = 0; a.mesh.rotation.z = 0; }
        if (a.actor) a.actor.update(dt, 0);
        if (arrived.actions && arrived.actions.length) animalStartNode(a, arrived);
      } else {
        const spd = a.speed * (a.speedMul || 1);
        const vx = (dx / dist) * spd;
        const vz = (dz / dist) * spd;
        a.pos.x += vx * dt;
        a.pos.z += vz * dt;
        a.pos.y = findSurfaceY(a.pos.x, a.pos.z);
        a.mesh.position.copy(a.pos);
        a.mesh.rotation.y = Math.atan2(vx, vz);
        if (a.actor) a.actor.update(dt, spd);
      }
    }

    for (let i = projectiles.length - 1; i >= 0; i--) {
      const proj = projectiles[i];
      proj.life -= dt;
      const isArrow = proj.kind === 'bow' || proj.kind === 'trap_arrow';
      const isBullet = proj.kind === 'gun' || proj.kind === 'simple_gun' || proj.kind === 'sniper';
      if (isArrow) {
        proj.vel.y -= (proj.gravity !== undefined ? proj.gravity : 6.5) * dt;
        if (proj.vel.lengthSq() > 0.01) {
          proj.mesh.lookAt(proj.mesh.position.clone().add(proj.vel));
        }
      }
      proj.mesh.position.addScaledVector(proj.vel, dt);

      let removeProj = proj.life <= 0;
      let keepStuckMesh = false;
      const pos = proj.mesh.position;

      if (!removeProj && isSolidAt(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z))) {
        if (proj.kind === 'rocket') {
          detonateAt(pos, proj.radius || GameConfig.EXPLOSION_RADIUS, proj.damage, proj.ownerId, 16, proj.label || 'Bazooka');
        } else if (isBullet) {
          spawnBulletImpactEffect(pos.clone(), 'surface');
        } else if (isArrow) {
          lodgeArrowProjectile(proj, pos.clone(), null, 'surface');
          keepStuckMesh = true;
        }
        removeProj = true;
      }

      if ((proj.shieldCooldown || 0) > 0) {
        proj.shieldCooldown = Math.max(0, proj.shieldCooldown - dt);
      }
      if (!removeProj) {
        let deflectedThisFrame = false;
        for (const targetP of players) {
          if (targetP.id === proj.ownerId) continue;
          if (proj.shieldDeflectedBy === targetP.id && (proj.shieldCooldown || 0) > 0) continue;
          const pCenter = targetP.pos.clone().add(new THREE.Vector3(0, targetP.crouching ? 0.45 : 0.85, 0));
          if (pCenter.distanceTo(pos) < 0.92) {
            const targetEq = getEquippedItemForPlayer(targetP);
            const shieldBlocking = !!(targetP.shieldActive && targetEq?.id === 'shield' && proj.kind !== 'rocket');
            if (shieldBlocking && reflectProjectileOffShield(proj, targetP, pos)) {
              deflectedThisFrame = true;
              break;
            }
            if (proj.kind === 'rocket') {
              detonateAt(pos, proj.radius || GameConfig.EXPLOSION_RADIUS, proj.damage, proj.ownerId, 16, proj.label || 'Bazooka');
            } else {
              const kb = proj.vel.clone().setY(0).normalize();
              damagePlayer(targetP, proj.damage, kb, 6, proj.kind === 'trap_arrow' ? 'Arrow Trap' : 'Projectile', proj.ownerId);
              if (isBullet) {
                spawnBulletImpactEffect(pos.clone(), 'player');
              } else if (isArrow) {
                lodgeArrowProjectile(proj, pos.clone(), targetP, 'player');
                keepStuckMesh = true;
              }
            }
            removeProj = true;
            break;
          }
        }
        if (deflectedThisFrame) {
          continue;
        }
      }

      if (!removeProj && driveableCars.length > 0) {
        const hitCar = findCarAtPoint(pos, proj.ownerId);
        if (hitCar) {
          if (proj.kind === 'rocket') {
            detonateAt(pos, proj.radius || GameConfig.EXPLOSION_RADIUS, proj.damage, proj.ownerId, 16, proj.label || 'Bazooka');
          } else {
            damageCar(hitCar, proj.damage || 10, proj.ownerId, proj.kind === 'trap_arrow' ? 'Arrow Trap' : 'Projectile');
            if (isBullet) spawnBulletImpactEffect(pos.clone(), 'surface');
          }
          removeProj = true;
        }
      }

      if (!removeProj && proj.ownerId >= 0) {
        for (let j = animals.length - 1; j >= 0; j--) {
          const a = animals[j];
          if (a.pos.clone().add(new THREE.Vector3(0, 0.5, 0)).distanceTo(pos) < 0.85) {
            if (proj.kind === 'rocket') {
              detonateAt(pos, proj.radius || GameConfig.EXPLOSION_RADIUS, proj.damage, proj.ownerId, 16, proj.label || 'Bazooka');
            } else {
              a.hp -= proj.damage;
              if (isBullet) {
                spawnBulletImpactEffect(pos.clone(), 'animal');
              }
              if (a.hp <= 0) {
                awardPlayerPoints(proj.ownerId, 25, a.kind);
                dropAnimalLoot(a, 1);
                if (isArrow) {
                  lodgeArrowProjectile(proj, pos.clone(), null, 'ground');
                  keepStuckMesh = true;
                }
                scene.remove(a.mesh);
                animals.splice(j, 1);
              } else if (isArrow) {
                lodgeArrowProjectile(proj, pos.clone(), a, 'animal');
                keepStuckMesh = true;
              }
            }
            removeProj = true;
            break;
          }
        }
      }

      if (removeProj) {
        if (!keepStuckMesh) {
          scene.remove(proj.mesh);
        }
        projectiles.splice(i, 1);
      }
    }

    // Keep arrows stuck in moving targets synced with their target's position
    for (let i = stuckArrows.length - 1; i >= 0; i--) {
      const arr = stuckArrows[i];
      arr.age += dt;
      if (arr.attachedEntity) {
        const stillValid = arr.entityType === 'animal'
          ? animals.includes(arr.attachedEntity)
          : players.includes(arr.attachedEntity);
        if (stillValid && arr.attachedEntity.pos) {
          arr.pos.copy(arr.attachedEntity.pos).add(arr.offset);
          arr.mesh.position.copy(arr.pos);
        } else {
          arr.attachedEntity = null;
        }
      }
    }

    // Animate & expire bullet impact sparks/rings
    for (let i = bulletImpactEffects.length - 1; i >= 0; i--) {
      const ef = bulletImpactEffects[i];
      ef.age += dt;
      const t = ef.age / ef.maxAge;
      if (t >= 1) {
        if (ef.group && scene) scene.remove(ef.group);
        bulletImpactEffects.splice(i, 1);
        continue;
      }
      const scale = 1 + t * 2.4;
      ef.ring.scale.set(scale, scale, 1);
      ef.ring.material.opacity = Math.max(0, 1 - t);
      for (const sp of ef.sparks) {
        sp.userData.vel.y -= 9.8 * dt;
        sp.position.addScaledVector(sp.userData.vel, dt);
        sp.material.opacity = Math.max(0, 1 - t);
      }
    }

    for (let i = droppedItems.length - 1; i >= 0; i--) {
      const d = droppedItems[i];
      d.age += dt;
      d.mesh.rotation.y += dt * 2.5;
      d.mesh.position.y += Math.sin(d.age * 5) * 0.003;

      let picked = false;
      for (const p of players) {
        if (p.pos.distanceTo(d.pos) < 1.25) {
          const dfx = window.TileEffects.collect(d.matType);
          const qtyGain = dfx.materials[d.matType] ?? 1;
          window.StateStore.matsOf(p)[d.matType] = (window.StateStore.matsOf(p)[d.matType] || 0) + qtyGain;
          if (dfx.points) awardPlayerPoints(p.id, dfx.points);
          if (dfx.heal) p.hp = Math.min(100, p.hp + dfx.heal);
          window.SoundEngine?.playCollectMaterial?.();
          window.UIEngine?.updateMaterialsHUD();
          if (p.id === 0) window.UIEngine?.showToast(`Collected +${qtyGain} ${d.matType}`);
          picked = true;
          break;
        }
      }
      if (picked || d.age > 45) {
        scene.remove(d.mesh);
        droppedItems.splice(i, 1);
      }
    }

    for (let i = bubbles.length - 1; i >= 0; i--) {
      const bub = bubbles[i];
      bub.life -= dt;
      bub.mesh.position.y += dt * 1.4;
      if (bub.life <= 0) {
        scene.remove(bub.mesh);
        bubbles.splice(i, 1);
      }
    }
  }

  // ---- break points: every player may break 5 blocks per match (play mode only)
  const START_BREAK_POINTS = 5;
  function breakPointsOf(p) { if (p.breakPoints === undefined) p.breakPoints = START_BREAK_POINTS; return p.breakPoints; }
  // true when the player may break a block right now; spends one point
  function spendBreakPoint(p, quiet) {
    if (!p || isInActiveEditMode()) return true;
    if (breakPointsOf(p) <= 0) { if (!quiet) window.UIEngine?.showPlayerToast?.(p.id, 'No break points left — you cannot break any more blocks'); return false; }
    p.breakPoints -= 1;
    window.UIEngine?.showPlayerToast?.(p.id, `Break points left: ${p.breakPoints}`);
    window.UIEngine?.updateSplitScreenOverlays?.(true);
    return true;
  }

  function resetMatchStatsAndTimer(durationSec = StateStore.state.matchDurationSec || 180) {
    const st = StateStore.state;
    st.matchDurationSec = durationSec;
    st.matchElapsedSec = 0;
    st.matchTimeRemainingSec = durationSec;
    st.matchEnded = false;
    st.matchSummaryOpen = false;
    for (const p of players) { if (p && p.emote) window.CharRig?.stopEmote?.(p); }
    window.SoundEngine?.resetCountdownTracker?.();

    for (const p of players) {
      initPlayerMatchStats(p);
      if (p) p.breakPoints = START_BREAK_POINTS;
    }
    window.UIEngine?.updateHudStats?.();
  }

  function updateMatchTimer(dt) {
    const st = StateStore.state;
    if (st.screen === 'menu' || st.matchEnded || st.matchSummaryOpen) return;
    if (st.screen === 'edit' || isInActiveEditMode()) {
      st.matchEnded = false;
      st.matchSummaryOpen = false;
      return;
    }

    st.matchElapsedSec = (st.matchElapsedSec || 0) + dt;
    st.matchTimeRemainingSec = Math.max(0, (st.matchDurationSec || 180) - st.matchElapsedSec);

    if (st.matchTimeRemainingSec > 0 && st.matchTimeRemainingSec <= 10) {
      window.SoundEngine?.playCountdownTick?.(st.matchTimeRemainingSec);
    }

    if (st.matchTimeRemainingSec <= 0) {
      st.matchEnded = true;
      st.matchSummaryOpen = true;
      try {
        const board = getMatchScoreboard();
        const topScore = board.length ? board[0].netScore : null;
        for (const p of players) {
          if (!p || !p.rig) continue;
          const mine = board.find(r => r.id === p.id);
          const won = mine && topScore !== null && mine.netScore === topScore;
          window.CharRig?.startEmote?.(p, won ? 'win' : 'lose');
        }
      } catch (e) { console.warn('emote start failed', e); }
      window.SoundEngine?.playGameOver?.();
      try { window.InventoryEngine?.close?.(); } catch (e) { /* craft / shop screen closes so the results can show */ }
      for (const p of players) { if (p) p.uiOpen = false; }
      window.UIEngine?.openMatchSummaryModal?.();
    }
  }

  function getMatchScoreboard() {
    return players
      .map((p) => {
        const kills = p.kills || 0;
        const deaths = p.deaths || 0;
        return {
          id: p.id,
          label: `P${p.id + 1}${p.isBot ? ' (Bot)' : ''}`,
          kills,
          deaths,
          netScore: kills - deaths,
          killsByTarget: { ...(p.killsByTarget || {}) },
          killedByBreakdown: { ...(p.killedByBreakdown || {}) },
          charCfg: (p.rig && p.rig.cfg) ? p.rig.cfg : null   // for the animated avatar on the results screen
        };
      })
      .sort((a, b) => {
        if (b.netScore !== a.netScore) return b.netScore - a.netScore;
        if (b.kills !== a.kills) return b.kills - a.kills;
        return a.deaths - b.deaths;
      });
  }


  let mapClearedFlag = false;

  function setMapClearedFlag(val) {
    mapClearedFlag = !!val;
    const ctx = WorldEngine.getActiveContext();
    if (ctx) ctx.mapCleared = mapClearedFlag;
  }

  function clearEntireMap() {
    setMapClearedFlag(true);
    const activeScene = (typeof scene !== 'undefined' && scene) ? scene : window.WorldEngine?.scene;
    const activeWorldGroup = window.WorldEngine?.worldGroup;

    const removeObj = (obj) => {
      if (!obj) return;
      if (obj.parent) {
        obj.parent.remove(obj);
      }
      if (activeScene) {
        activeScene.remove(obj);
      }
      if (activeWorldGroup) {
        activeWorldGroup.remove(obj);
      }
    };

    const clearArrayEntities = (arr, pickers) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item) continue;
        for (const pick of pickers) {
          removeObj(pick(item));
        }
      }
      arr.length = 0;
    };

    if (typeof WorldEngine?.clearAllBlocks === 'function') {
      WorldEngine.clearAllBlocks();
    }
    if (typeof clearDynamicEntities === 'function') {
      clearDynamicEntities();
    }

    // Clear both local arrays and WorldEngine-referenced arrays so animals, apples, coins, traps, drops, etc. are always removed
    clearArrayEntities(typeof animals !== 'undefined' ? animals : null, [a => a?.mesh, a => a?.group]);
    clearArrayEntities(window.WorldEngine?.animals, [a => a?.mesh, a => a?.group]);

    clearArrayEntities(typeof traps !== 'undefined' ? traps : null, [t => t?.mesh, t => t?.group]);
    clearArrayEntities(window.WorldEngine?.traps, [t => t?.mesh, t => t?.group]);

    clearArrayEntities(typeof collectibles !== 'undefined' ? collectibles : null, [c => c?.mesh, c => c?.group]);
    clearArrayEntities(window.WorldEngine?.collectibles, [c => c?.mesh, c => c?.group]);

    clearArrayEntities(typeof droppedMaterials !== 'undefined' ? droppedMaterials : null, [dm => dm?.mesh, dm => dm?.group]);
    clearArrayEntities(window.WorldEngine?.droppedItems, [di => di?.mesh, di => di?.group]);

    clearArrayEntities(typeof driveableCars !== 'undefined' ? driveableCars : null, [c => c?.group, c => c?.promptSprite]);
    clearArrayEntities(typeof swingProps !== 'undefined' ? swingProps : null, [sw => sw?.group, sw => sw?.pivotGroup, sw => sw?.promptSprite]);
    clearArrayEntities(typeof slideProps !== 'undefined' ? slideProps : null, [sl => sl?.group, sl => sl?.promptSprite]);

    clearArrayEntities(typeof zipPreviewLines !== 'undefined' ? zipPreviewLines : null, [ln => ln]);
    if (typeof connectedZipKeysByType !== 'undefined') {
      connectedZipKeysByType.clear();
    }

    if (typeof players !== 'undefined' && Array.isArray(players)) {
      for (const p of players) {
        if (!p) continue;
        p.drivingCarId = null;
        p.swingId = null;
        p.slideState = null;
        p.zipState = null;
        clearHangStates(p);
        swReset(p);
      }
    }

    if (typeof WorldEngine?.rebuildDirtyBatches === 'function') {
      WorldEngine.rebuildDirtyBatches();
    }
  }


  const mousePivot = new THREE.Vector3(0, 2, 0);
  let mouseOrbitYaw = 0.65;
  let mouseOrbitPitch = 0.58;
  let mouseOrbitDist = 18;
  let mousePivotMarker = null;

  function ensureMousePivotMarker() {
    if (!scene || typeof THREE === 'undefined') return null;
    if (!mousePivotMarker) {
      const geo = new THREE.RingGeometry(0.35, 0.55, 24);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide });
      mousePivotMarker = new THREE.Mesh(geo, mat);
      scene.add(mousePivotMarker);
    }
    return mousePivotMarker;
  }

  function rotateMouseModeCamera(dx, dy) {
    mouseOrbitYaw -= dx * 0.007;
    mouseOrbitPitch = Math.max(0.15, Math.min(1.42, mouseOrbitPitch + dy * 0.006));
  }

  function panMouseModeCamera(dx, dy) {
    const rightX = Math.cos(mouseOrbitYaw);
    const rightZ = -Math.sin(mouseOrbitYaw);
    const fwdX = -Math.sin(mouseOrbitYaw);
    const fwdZ = -Math.cos(mouseOrbitYaw);
    const scale = 0.035 * (mouseOrbitDist / 18);
    mousePivot.x += (-rightX * dx + fwdX * dy) * scale;
    mousePivot.z += (-rightZ * dx + fwdZ * dy) * scale;
  }


  function removeBlockAtCoords(player, x, y, z) {
    if (player && !spendBreakPoint(player)) return false;
    if (typeof removeBlock === 'function' && removeBlock(x, y, z, true)) {
      if (player) triggerWeaponAnimation(player, 'swing', 0.2);
      return true;
    }
    return false;
  }

  function placeSelectedEditItemAt(player, pos) {
    if (!player || !pos) return false;
    setMapClearedFlag(false);
    const sel = player.editBlockType || state.editSelectedBlock;
    if (sel && sel.startsWith('animal_')) {
      const kind = sel.replace('animal_', '');
      const bx = Math.round(pos.x);
      const bz = Math.round(pos.z);
      spawnAnimal(kind, [
        { x: bx, z: bz },
        { x: bx + 3, z: bz },
        { x: bx + 3, z: bz + 3 },
        { x: bx, z: bz + 3 }
      ]);
      triggerWeaponAnimation(player, 'swing', 0.22);
      window.UIEngine?.showPlayerToast?.(player.id, `Spawned ${kind}`);
      return true;
    }
    if (collectKindOf(sel)) {
      spawnCollectible(collectKindOf(sel), pos.x, pos.y, pos.z);
      triggerWeaponAnimation(player, 'swing', 0.22);
      return true;
    }
    if (sel && sel.startsWith('drop_')) {
      spawnDroppedMaterial(sel.replace('drop_', ''), pos.x, pos.y, pos.z);
      triggerWeaponAnimation(player, 'swing', 0.22);
      return true;
    }
    if (sel && sel.startsWith('trap_')) {
      placeTrapInWorld(sel.replace('trap_', ''), pos.x, Math.max(0, pos.y - 1), pos.z, player.id);
      triggerWeaponAnimation(player, 'swing', 0.22);
      return true;
    }
    if (sel === 'spawn_car_red' || sel === 'spawn_car_amber') {
      if (scene) {
        const isRed = sel === 'spawn_car_red';
        const gy = Math.max(1, getCarGroundHeight(pos.x, pos.z, player.yaw || 0, 1.0));
        const built = createCarMesh(isRed ? 0xe11d48 : 0xf59e0b, isRed ? 0x38bdf8 : 0xa78bfa);
        built.group.position.set(pos.x, gy, pos.z);
        built.group.rotation.y = player.yaw || 0;
        built.group.scale.setScalar(1.0);
        scene.add(built.group);
        driveableCars.push({
          id: nextCarId++,
          slot: isRed ? 0 : 1,
          isCustomPlaced: true,
          scale: 1.0,
          spawnPos: new THREE.Vector3(pos.x, gy, pos.z),
          pos: new THREE.Vector3(pos.x, gy, pos.z),
          yaw: player.yaw || 0,
          speed: 0,
          maxSpeed: 19.5,
          accel: 14.0,
          brakeDecel: 26.0,
          coastDecel: 5.5,
          driverId: null,
          hitCooldowns: new Map(),
          group: built.group,
          mesh: built.group,
          wheels: built.wheels,
          promptSprite: built.promptSprite
        });
        triggerWeaponAnimation(player, 'swing', 0.22);
        return true;
      }
      return false;
    }
    if (sel === 'spawn_swing') {
      if (scene && addSwingAt(pos.x, pos.z)) {
        triggerWeaponAnimation(player, 'swing', 0.22);
        return true;
      }
      return false;
    }
    if (sel === 'spawn_slide') {
      if (scene && addSlideAt(pos.x, pos.z)) {
        triggerWeaponAnimation(player, 'swing', 0.22);
        return true;
      }
      return false;
    }
    if (setBlock(pos.x, pos.y, pos.z, sel, true)) {
      if (typeof window.WorldEngine?.rebuildDirtyBatches === 'function') {
        window.WorldEngine.rebuildDirtyBatches();
      }
      if (sel && /^zip[1-8]$/.test(sel)) {
        const matchZip = findFreeMatchingZipBlock(sel, pos.x, pos.y, pos.z);
        if (matchZip) {
          connectAndDrawYellowZipLine(sel, pos.x, pos.y, pos.z, matchZip.x, matchZip.y, matchZip.z);
        }
      }
      triggerWeaponAnimation(player, 'swing', 0.22);
      return true;
    }
    return false;
  }


  function adjustMouseModeZoom(deltaY) {
    mouseOrbitDist = Math.max(5, Math.min(48, mouseOrbitDist + (deltaY || 0) * 0.012));
  }

  function updateMouseModeFrame() {
    const st = (typeof state !== 'undefined' && state) ? state : window.StateStore?.state;
    if (!st || st.cameraMode !== 'mouse') {
      if (mousePivotMarker) mousePivotMarker.visible = false;
      return;
    }
    if (typeof players !== 'undefined' && Array.isArray(players)) {
      for (const p of players) {
        if (p?.rig?.root) p.rig.root.visible = false;
      }
    }
    const marker = ensureMousePivotMarker();
    if (marker) {
      marker.visible = true;
      marker.position.set(mousePivot.x, Math.max(0.06, mousePivot.y), mousePivot.z);
    }
    const cam = (typeof camera !== 'undefined' && camera) ? camera : window.WorldEngine?.camera;
    if (cam) {
      const horizDist = Math.cos(mouseOrbitPitch) * mouseOrbitDist;
      const cx = mousePivot.x + Math.sin(mouseOrbitYaw) * horizDist;
      const cy = mousePivot.y + Math.sin(mouseOrbitPitch) * mouseOrbitDist;
      const cz = mousePivot.z + Math.cos(mouseOrbitYaw) * horizDist;
      cam.position.set(cx, cy, cz);
      cam.lookAt(mousePivot.x, mousePivot.y, mousePivot.z);
    }
  }

  function performRemoveAction(player) {
    if (!player) return;
    const hit = window.InputEngine?.getAimedBlockForPlayer?.(player.id)
      || (player.id === 0 ? window.InputEngine?.getAimedBreakBlock?.() : null)
      || getFacingBlockPos(player, 2.2);
    if (hit && typeof removeBlock === 'function' && spendBreakPoint(player)) {
      removeBlock(hit.x, hit.y, hit.z, true);
      triggerWeaponAnimation(player, 'swing', 0.2);
    }
  }

  function isOutOfMapBounds(x, z, mb) {
    if (typeof x !== 'number' || typeof z !== 'number' || !mb) return false;
    const rx = Math.round(x);
    const rz = Math.round(z);
    return rx < mb.minX || rx > mb.maxX || rz < mb.minZ || rz > mb.maxZ;
  }

  function pruneEntitiesOutsideBounds(mb) {
    const bounds = mb || (typeof StateStore !== 'undefined' && StateStore?.state?.mapBounds) || state.mapBounds;
    if (!bounds) return;

    const activeScene = (typeof scene !== 'undefined' && scene) ? scene : window.WorldEngine?.scene;
    const activeWorldGroup = window.WorldEngine?.worldGroup;

    const removeObj = (obj) => {
      if (!obj) return;
      if (obj.parent) {
        obj.parent.remove(obj);
      }
      if (activeScene) {
        activeScene.remove(obj);
      }
      if (activeWorldGroup) {
        activeWorldGroup.remove(obj);
      }
    };

    const getEntityPos = (item) => {
      if (!item) return null;
      return (
        item.pos ||
        item.spawnPos ||
        item.anchorPos ||
        item.topPos ||
        item.bottomPos ||
        item.group?.position ||
        item.pivotGroup?.position ||
        item.mesh?.position ||
        item.sphere?.position ||
        item.position ||
        null
      );
    };

    const pruneArrayEntities = (arr, pickers, onBeforeRemove) => {
      if (!Array.isArray(arr)) return;
      for (let i = arr.length - 1; i >= 0; i--) {
        const item = arr[i];
        if (!item) continue;
        const pt = getEntityPos(item);
        if (pt && isOutOfMapBounds(pt.x, pt.z, bounds)) {
          if (typeof onBeforeRemove === 'function') onBeforeRemove(item);
          if (Array.isArray(pickers)) {
            for (const pick of pickers) {
              removeObj(pick(item));
            }
          }
          arr.splice(i, 1);
        }
      }
    };

    pruneArrayEntities(typeof animals !== 'undefined' ? animals : null, [a => a?.mesh, a => a?.group]);
    pruneArrayEntities(window.WorldEngine?.animals, [a => a?.mesh, a => a?.group]);

    pruneArrayEntities(typeof traps !== 'undefined' ? traps : null, [t => t?.mesh, t => t?.group]);
    pruneArrayEntities(window.WorldEngine?.traps, [t => t?.mesh, t => t?.group]);

    pruneArrayEntities(typeof collectibles !== 'undefined' ? collectibles : null, [c => c?.mesh, c => c?.group]);
    pruneArrayEntities(window.WorldEngine?.collectibles, [c => c?.mesh, c => c?.group]);

    pruneArrayEntities(typeof droppedMaterials !== 'undefined' ? droppedMaterials : null, [dm => dm?.mesh, dm => dm?.group]);
    pruneArrayEntities(window.WorldEngine?.droppedItems, [di => di?.mesh, di => di?.group]);

    pruneArrayEntities(
      typeof driveableCars !== 'undefined' ? driveableCars : null,
      [c => c?.group, c => c?.promptSprite, c => c?.mesh],
      car => {
        if (typeof players !== 'undefined' && Array.isArray(players)) {
          for (const p of players) {
            if (p && p.drivingCarId === car.id) p.drivingCarId = null;
          }
        }
      }
    );

    pruneArrayEntities(
      typeof swingProps !== 'undefined' ? swingProps : null,
      [sw => sw?.group, sw => sw?.pivotGroup, sw => sw?.promptSprite],
      sw => {
        if (typeof players !== 'undefined' && Array.isArray(players)) {
          for (const p of players) {
            if (p && p.swingId === sw.id) p.swingId = null;
          }
        }
      }
    );

    pruneArrayEntities(
      typeof slideProps !== 'undefined' ? slideProps : null,
      [sl => sl?.group, sl => sl?.promptSprite],
      sl => {
        if (typeof players !== 'undefined' && Array.isArray(players)) {
          for (const p of players) {
            if (p && p.slideState && p.slideState.slideId === sl.id) p.slideState = null;
          }
        }
      }
    );

    pruneArrayEntities(typeof projectiles !== 'undefined' ? projectiles : null, [p => p?.mesh, p => p?.group]);
    pruneArrayEntities(typeof activeBombs !== 'undefined' ? activeBombs : null, [b => b?.mesh, b => b?.group]);
    pruneArrayEntities(typeof explosions !== 'undefined' ? explosions : null, [ex => ex?.sphere, ex => ex?.ring]);
    pruneArrayEntities(typeof bubbles !== 'undefined' ? bubbles : null, [b => b?.mesh, b => b?.group]);
    pruneArrayEntities(typeof zipPreviewLines !== 'undefined' ? zipPreviewLines : null, [ln => ln]);
    pruneArrayEntities(stuckArrows, [arr => arr?.mesh]);
  }

  function resizeMapBounds(dir, delta) {
    const storeState = (typeof StateStore !== 'undefined' && StateStore?.state) ? StateStore.state : state;
    const mb = { ...(storeState.mapBounds || state.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 }) };
    const d = Number.isFinite(delta) ? Math.round(delta) : 0;
    if (dir === 'left') {
      mb.minX = Math.max(-44, Math.min(44, mb.minX - d));
    } else if (dir === 'right') {
      mb.maxX = Math.max(-44, Math.min(44, mb.maxX + d));
    } else if (dir === 'top') {
      mb.minZ = Math.max(-44, Math.min(44, mb.minZ - d));
    } else if (dir === 'bottom') {
      mb.maxZ = Math.max(-44, Math.min(44, mb.maxZ + d));
    } else if (dir === 'all') {
      mb.minX = Math.max(-44, Math.min(44, mb.minX - d));
      mb.maxX = Math.max(-44, Math.min(44, mb.maxX + d));
      mb.minZ = Math.max(-44, Math.min(44, mb.minZ - d));
      mb.maxZ = Math.max(-44, Math.min(44, mb.maxZ + d));
    }
    if (mb.minX > mb.maxX) {
      const mid = Math.round((mb.minX + mb.maxX) / 2);
      mb.minX = mid;
      mb.maxX = mid;
    }
    if (mb.minZ > mb.maxZ) {
      const mid = Math.round((mb.minZ + mb.maxZ) / 2);
      mb.minZ = mid;
      mb.maxZ = mid;
    }
    state.mapBounds = { ...mb };
    if (typeof StateStore !== 'undefined' && StateStore.state) {
      StateStore.state.mapBounds = { ...mb };
    }

    const activeBlocksMap = (typeof blocksMap !== 'undefined' && blocksMap) ? blocksMap : window.WorldEngine?.blocksMap;
    const rmFn = (typeof removeBlock === 'function') ? removeBlock : window.WorldEngine?.removeBlock;
    if (activeBlocksMap && typeof rmFn === 'function') {
      const toDelete = [];
      for (const [, b] of activeBlocksMap.entries()) {
        if (isOutOfMapBounds(b.x, b.z, mb)) {
          toDelete.push({ x: b.x, y: b.y, z: b.z });
        }
      }
      for (const coord of toDelete) {
        rmFn(coord.x, coord.y, coord.z, false);
      }
      WorldEngine?.rebuildDirtyBatches?.();
    }

    pruneEntitiesOutsideBounds(mb);
  }

  // Rebind every per-level binding to the newly activated level context.
  WorldEngine.onContextActivated(ctx => {
    scene = ctx.group;
    blocksMap = ctx.blocksMap;
    arrowTrapBlocks = ctx.arrowTrapBlocks;
    animals = ctx.animals;
    traps = ctx.traps;
    collectibles = ctx.collectibles;
    projectiles = ctx.projectiles;
    activeBombs = ctx.activeBombs;
    explosions = ctx.explosions;
    droppedItems = ctx.droppedItems;
    bubbles = ctx.bubbles;
    stuckArrows = ctx.stuckArrows;
    bulletImpactEffects = ctx.bulletImpactEffects;
    activeBoomerangs = ctx.activeBoomerangs;
    fartGasClouds = ctx.fartGasClouds;
    fartGasShots = ctx.fartGasShots;
    activeTripWires = ctx.activeTripWires;
    pendingTripWireVisuals = ctx.pendingTripWireVisuals;
    zipLineMeshes = ctx.zipLineMeshes;
    zipPreviewLines = ctx.zipPreviewLines;
    connectedZipKeysByType = ctx.connectedZipKeysByType;
    driveableCars = ctx.driveableCars;
    swingProps = ctx.swingProps;
    slideProps = ctx.slideProps;
    teleportEffects = ctx.teleportEffects;
    mapClearedFlag = !!ctx.mapCleared;
    // Outside a level simulation `players` is the full list; inside one it stays that level's
    // players, which beginLevelSimulation() sets right after activating.
    if (!simulatedCtx) players = allPlayers;
  });

  return {
    beginLevelSimulation,
    endLevelSimulation,
    isSimulatingLevel: () => simulatedCtx !== null,
    getPlayersInLevel,
    getPlayerById,
    getSpecialRayCastTargets,
    getAimedSpecialObject: findAimedSpecialObject,
    syncSpecialObjectsVisibilityInEditMode,
    handleSpecialEditGunAction,
    setEditDragFireHeld,
    resetEditDragForPlayer,
    hasActiveEditDragForPlayer,
    updateActiveEditDrags,
    setLatestActivePads,
    clearDynamicEntities,
    spawnAnimal,
    spawnCollectible,
    spawnDroppedMaterial,
    placeTrapInWorld,
    toggleCrouchMode,
    syncShieldVisual,
    startSprintForPlayer,
    toggleClimbMode,
    togglePathDragForPlayer,
    cancelPathDragForPlayer,
    isPathDraggingForPlayer,
    isPathMenuOpenForPlayer,
    nudgePathDragForPlayer,
    deletePathPointForPlayer,
    adjustPathHandleForPlayer,
    openPathMenuForPlayer,
    closePathMenuForPlayer,
    pathMenuCycleModel, pathMenuAddAction, pathMenuRemoveAction, pathMenuTweakAction,
    addPathPointForPlayer,
    getEquippedItemForPlayer,
    selectPlayerWeaponSlot,
    cycleEquippedItem,
    performPriorityAction,
    findNearbyStuckArrow,
    findNearbySittableBlock,
    enterSeatBlock,
    exitSeatBlock,
    collectStuckArrowForPlayer,
    performCloneSceneryAction,
    togglePlayerDisguise,
    toggleSniperZoom,
    performKickBlock,
    performPickupOrDropBlock,
    performPrimaryAction,
    syncPlayerWeaponsForCurrentMode,
    syncAllPlayersWeaponsForCurrentMode,
    rotateAimedTileLeft10,
    rotateAimedTileRight10,
    decreaseAimedTileScale,
    increaseAimedTileScale,
    resetMassSelectionForPlayer,
    deleteAimedMoveBlockForPlayer,
    deleteAimedSpecialObject,
    deleteSelectedOrAimedBlock,
    rotateAimedBlockForPlayer,
    scaleAimedBlockForPlayer,
    replaceAimedSingleBlock,
    toggleEditGunDragForPlayer,
    fillConnectedEmptyForPlayer,
    massDeleteConnectedForPlayer,
    massReplaceConnectedForPlayer,
    massSelectTileForPlayer,
    addObjBuilderPointForPlayer,
    commitObjBuilderForPlayer,
    resetObjBuilderForPlayer,
    adjustObjBuilderHeightForPlayer,
    adjustObjBuilderLateralForPlayer,
    getPendingCopiedObjectDraft,
    getCurrentCopyOrPasteSelectionDraft,
    clearPendingCopiedObjectDraft,
    setSelectedMultiObject,
    clearSelectedMultiObjectForPlayer,
    getSelectedMultiObject,
    pasteMultiObjectAtOrigin,
    refreshObjPastePreviews,
    hasPendingSelectionToDelete,
    deletePendingSelectionBlocks,
    cancelJetpackForPlayer,
    performPlaceAction,
    performRemoveAction,
    removeBlockAtCoords,
    placeSelectedEditItemAt,
    updateMouseModeFrame,
    adjustMouseModeZoom,
    rotateMouseModeCamera,
    panMouseModeCamera,
    resizeMapBounds,
    pruneEntitiesOutsideBounds,
    clearEntireMap,
    setMapClearedFlag,
    craftRecipe,
    resetPlayers,
    triggerPlayerTeleport(player) {
      if (!player) return false;
      const LETTER_TP = new Set(['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE']);
      const isTp = (b) => !!(b && (b.type === 'teleport_tile' || LETTER_TP.has(b.type)));

      const allBlocks = (WorldEngine && WorldEngine.blocksMap && typeof WorldEngine.blocksMap.entries === 'function')
        ? Array.from(WorldEngine.blocksMap.entries())
        : ((typeof blocksMap !== 'undefined' && blocksMap && typeof blocksMap.entries === 'function')
            ? Array.from(blocksMap.entries())
            : []);

      let src = player.activeTeleportTile;
      let srcKey = src ? `${Math.round(src.x)},${Math.round(src.y)},${Math.round(src.z)}` : null;

      if (!src) {
        let bestDist = Infinity;
        for (const [k, b] of allBlocks) {
          if (!isTp(b)) continue;
          const dx = Math.abs(player.pos.x - b.x);
          const dz = Math.abs(player.pos.z - b.z);
          const dy = Math.abs(player.pos.y - b.y);
          if (dx <= 0.85 && dz <= 0.85 && dy <= 1.6) {
            const d = dx + dz + dy;
            if (d < bestDist) {
              bestDist = d;
              src = b;
              srcKey = k;
            }
          }
        }
      }

      if (!src) return false;
      if (LETTER_TP.has(src.type)) {
        player.suppressJumpOnTeleport = true;
      }
      if ((player.teleportCooldown || 0) > 0) return false;

      const sx = Math.round(src.x);
      const sy = Math.round(src.y);
      const sz = Math.round(src.z);
      srcKey = srcKey || `${sx},${sy},${sz}`;

      let dest = null;
      if (LETTER_TP.has(src.type)) {
        if (typeof WorldEngine?.findNearestTeleportTile === 'function') {
          dest = WorldEngine.findNearestTeleportTile(src.x, src.y, src.z, src.type);
        } else {
          let bestDistSq = Infinity;
          for (const [k, b] of allBlocks) {
            if (!b || b.type !== src.type) continue;
            const bx = Math.round(b.x);
            const by = Math.round(b.y);
            const bz = Math.round(b.z);
            const bKey = k || `${bx},${by},${bz}`;
            if (bKey === srcKey || (bx === sx && by === sy && bz === sz)) continue;
            const dSq = (b.x - src.x) ** 2 + (b.y - src.y) ** 2 + (b.z - src.z) ** 2;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              dest = b;
            }
          }
        }
        if (!dest) {
          if (player.id === 0) {
            window.UIEngine?.showPlayerToast?.(player.id, `No other ${src.type} tile to teleport to`);
          }
          return false;
        }
      } else {
        const targetNum = String(src.portalNumber ?? 1);
        const partners = [];
        for (const [k, b] of allBlocks) {
          if (!b || b.type !== 'teleport_tile') continue;
          const bx = Math.round(b.x);
          const by = Math.round(b.y);
          const bz = Math.round(b.z);
          const bKey = k || `${bx},${by},${bz}`;
          const isSameTile = (bKey === srcKey) || (bx === sx && by === sy && bz === sz);
          if (!isSameTile && String(b.portalNumber ?? 1) === targetNum) {
            partners.push(b);
          }
        }
        if (partners.length === 0) return false;
        dest = partners[0];
      }

      if (player.teleportState) return false;
      const destY = Math.max(Math.round(dest.y) || 1, findSurfaceY(dest.x, dest.z));
      const isLetter = LETTER_TP.has(src.type);
      const label = isLetter ? src.type : `Portal #${String(src.portalNumber ?? 1)}`;
      const outColor = isLetter ? 0x22d3ee : 0x38bdf8;
      const outVfx = createTeleportVfxRing(player.pos.x, player.pos.y, player.pos.z, outColor);
      teleportEffects.push({
        mode: 'out',
        elapsed: 0,
        duration: 2.0,
        vfx: outVfx
      });
      player.isClimbing = false;
      player.vel.set(0, 0, 0);
      player.activeTeleportTile = null;
      // Preserve disguise state and cloned scenery across teleportation
      player.teleportCooldown = 4.2;
      player.teleportState = {
        phase: 'disappearing',
        elapsed: 0,
        srcX: player.pos.x,
        srcY: player.pos.y,
        srcZ: player.pos.z,
        destX: dest.x,
        destY,
        destZ: dest.z,
        letterType: isLetter ? src.type : null,
        toastLabel: `Teleported via ${label}!`,
        vfx: outVfx
      };
      window.SoundEngine?.playJump?.(false);
      if (player.id === 0) {
        window.UIEngine?.showPlayerToast?.(player.id, `Teleporting via ${label}...`);
      }
      window.UIEngine?.updateHudStats?.();
      return true;
    },
    syncPlayerRigsWithCharacter,
    setBoomerangFireHeld,
    throwBoomerangForPlayer,
    cancelTripWireForPlayer,
    updateMovingBlocks,
    updatePlayerPhysics,
    updateWorldEntities,
    updateBombsAndExplosions,
    resetMatchStatsAndTimer,
    updateMatchTimer,
    getMatchScoreboard,
    driveableCars,
    swingProps,
    slideProps,
    createCarMesh,
    createSwingSetMesh,
    createSlideMesh,
    createCollectiblePreviewMesh: (cType) => {
      const group = new THREE.Group();
      if (cType === 'coin') {
        const coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.10, 20);
        coinGeo.rotateX(Math.PI / 2);
        const coinMat = new THREE.MeshLambertMaterial({ color: 0xfacc15, emissive: 0xca8a04, emissiveIntensity: 0.45 });
        const coinMesh = new THREE.Mesh(coinGeo, coinMat);
        group.add(coinMesh);
      } else {
        const appleBody = new THREE.Mesh(
          new THREE.SphereGeometry(0.30, 16, 14),
          new THREE.MeshLambertMaterial({ color: 0xef4444 })
        );
        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, 0.18, 8),
          new THREE.MeshLambertMaterial({ color: 0x78350f })
        );
        stem.position.y = 0.30;
        const leaf = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 0.05, 0.09),
          new THREE.MeshLambertMaterial({ color: 0x22c55e })
        );
        leaf.position.set(0.08, 0.33, 0);
        leaf.rotation.z = 0.3;
        group.add(appleBody, stem, leaf);
      }
      return group;
    },
    addSwingAt,
    addSlideAt
  };
})();
