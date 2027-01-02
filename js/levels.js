'use strict';

window.LevelEngine = (() => {
  const { setBlock } = WorldEngine;
  const { clearDynamicEntities, spawnAnimal, placeTrapInWorld, spawnCollectible, resetPlayers } = GameplayEngine;
  const state = StateStore.state;

  // Collections of the ACTIVE level; rebound whenever another level context is activated.
  let blocksMap = WorldEngine.blocksMap;
  let animals = WorldEngine.animals;
  let traps = WorldEngine.traps;
  let collectibles = WorldEngine.collectibles;
  WorldEngine.onContextActivated(ctx => {
    blocksMap = ctx.blocksMap;
    animals = ctx.animals;
    traps = ctx.traps;
    collectibles = ctx.collectibles;
  });

  const INTERNAL_LEVEL_NAMES = ['frontier', 'arena', 'obstacle', 'splitscreen', 'squad8'];

  function buildClimbableBuilding(startX, startZ, width, depth, height) {
    for (let y = 1; y <= height; y++) {
      for (let dx = 0; dx < width; dx++) {
        for (let dz = 0; dz < depth; dz++) {
          const isEdge = dx === 0 || dx === width - 1 || dz === 0 || dz === depth - 1;
          const isRoof = y === height;
          if (isEdge || isRoof) {
            setBlock(startX + dx, y, startZ + dz, 'building', false);
          }
        }
      }
    }
    setBlock(startX, height + 1, startZ, 'stone', false);
    setBlock(startX + width - 1, height + 1, startZ, 'stone', false);
    setBlock(startX, height + 1, startZ + depth - 1, 'stone', false);
    setBlock(startX + width - 1, height + 1, startZ + depth - 1, 'stone', false);
  }

  function buildCrawlTunnel(startX, startZ, dirX, dirZ, length) {
    for (let i = 0; i < length; i++) {
      const cx = startX + dirX * i;
      const cz = startZ + dirZ * i;
      setBlock(cx, 2, cz, 'stone', false);
      setBlock(cx, 3, cz, 'grass', false);
      if (dirX !== 0) {
        setBlock(cx, 1, cz - 1, 'stone', false);
        setBlock(cx, 2, cz - 1, 'stone', false);
        setBlock(cx, 1, cz + 1, 'stone', false);
        setBlock(cx, 2, cz + 1, 'stone', false);
      } else {
        setBlock(cx - 1, 1, cz, 'stone', false);
        setBlock(cx - 1, 2, cz, 'stone', false);
        setBlock(cx + 1, 1, cz, 'stone', false);
        setBlock(cx + 1, 2, cz, 'stone', false);
      }
    }
  }

  function inRectList(x, z, list) {
    if (!Array.isArray(list)) return false;
    return list.some(r => x >= r.xMin && x <= r.xMax && z >= r.zMin && z <= r.zMax);
  }

  function applyTileRangeEntry(rng) {
    if (!rng || typeof rng !== 'object' || !rng.type) return;
    const tName = resolveTileEntryName(rng.type);
    const xMin = Number(rng.xMin ?? rng.x ?? 0);
    const xMax = Number(rng.xMax ?? rng.x ?? 0);
    const zMin = Number(rng.zMin ?? rng.z ?? 0);
    const zMax = Number(rng.zMax ?? rng.z ?? 0);
    const yMin = Number(rng.yMin ?? rng.y ?? 0);
    const yMax = Number(rng.yMax ?? rng.y ?? 0);
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        for (let z = zMin; z <= zMax; z++) {
          applyTilePlacementEntry({ type: tName, x, y, z, meta: rng.meta || null });
        }
      }
    }
  }

  function applyLevelDefinition(lvl) {
    if (!lvl || typeof lvl !== 'object') return;
    window.LevelProps?.load?.(lvl.levelProps);
    window.FishRegions?.load?.(lvl.fishing);
    window.CodeRegions?.load?.(lvl.codeRegions);
    window.CgiMode?.load?.(lvl.cgi);

    if (lvl.range && typeof lvl.range === 'object') {
      applyTileRangeEntry(lvl.range);
    }

    if (Array.isArray(lvl.ranges)) {
      for (const rng of lvl.ranges) {
        applyTileRangeEntry(rng);
      }
    }

    if (Array.isArray(lvl.blocks)) {
      for (const b of lvl.blocks) applyTilePlacementEntry(b);
    }

    if (Array.isArray(lvl.animals)) {
      for (const a of lvl.animals) spawnAnimal(a.kind, a.waypoints, { model: a.model || null, enemy: a.enemy || null });
    }

    if (Array.isArray(lvl.cars)) {
      restoreCarsFromList(lvl.cars);
    }
  }

  const roomPlayerRosters = new Map();
  // Levels whose content has been generated. Each level is built once, lazily, into its own
  // persistent context and is never rebuilt when players move between levels.
  const builtLevels = new Set();
  const pendingLevelMoves = [];
  let currentRoomName = 'frontier';


  function resolveTileEntryName(rawType) {
    if (!rawType) return rawType;
    const s = String(rawType).trim();
    const ts = window.TilesetEngine;
    if (ts?.lookup?.(s)) return s;
    if (s === 'coin' || s === 'apple') {
      const cName = 'collect_' + s;
      if (ts?.lookup?.(cName)) return cName;
    }
    if (!s.startsWith('trap_')) {
      const tName = 'trap_' + s;
      if (ts?.lookup?.(tName)) return tName;
    }
    return s;
  }

  function applyTilePlacementEntry(entry) {
    if (!entry || typeof entry !== 'object' || !entry.type) return;
    const tName = resolveTileEntryName(entry.type);
    const x = Number(entry.x ?? 0);
    const y = Number(entry.y ?? 1);
    const z = Number(entry.z ?? 0);
    if (tName.startsWith('collect_')) {
      spawnCollectible(tName, x, y, z);
      return;
    }
    if (tName.startsWith('trap_') && tName !== 'trap_arrow_trap') {
      const shortTrap = tName.slice('trap_'.length);
      if (GameConfig.TRAP_DEFS?.[shortTrap]) {
        placeTrapInWorld(shortTrap, x, y, z);
        return;
      }
    }
    applyBlockEntryData({ ...entry, type: tName });
  }

  function normalizeBlockMeta(rawBlock) {
    if (!rawBlock || typeof rawBlock !== 'object') return null;
    const rawMeta = rawBlock.meta ?? rawBlock.metacode ?? rawBlock.metadata ?? null;
    const cloned = (rawMeta && typeof rawMeta === 'object')
      ? JSON.parse(JSON.stringify(rawMeta))
      : {};

    const rot = Number.isFinite(Number(rawBlock.rotationDeg))
      ? Number(rawBlock.rotationDeg)
      : (Number.isFinite(Number(rawBlock.rotation))
        ? Number(rawBlock.rotation)
        : (Number.isFinite(Number(cloned.rotationDeg)) ? Number(cloned.rotationDeg) : 0));

    const sc = Number.isFinite(Number(rawBlock.tileScale))
      ? Number(rawBlock.tileScale)
      : (Number.isFinite(Number(rawBlock.scale))
        ? Number(rawBlock.scale)
        : (Number.isFinite(Number(cloned.tileScale)) ? Number(cloned.tileScale) : 1.0));

    cloned.rotationDeg = ((rot % 360) + 360) % 360;
    cloned.tileScale = Math.max(0.25, Math.min(3.0, Number(sc.toFixed(3))));
    return cloned;
  }

  function applyBlockEntryData(rawBlock) {
    if (!rawBlock || typeof rawBlock !== 'object' || !rawBlock.type) return null;
    const bx = Math.round(Number(rawBlock.x ?? 0));
    const by = Math.round(Number(rawBlock.y ?? 0));
    const bz = Math.round(Number(rawBlock.z ?? 0));
    if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) return null;

    const facing = (rawBlock.facingDir && typeof rawBlock.facingDir === 'object')
      ? { x: Number(rawBlock.facingDir.x ?? 0), z: Number(rawBlock.facingDir.z ?? 0) }
      : null;

    const mergedMeta = normalizeBlockMeta(rawBlock);
    setBlock(bx, by, bz, rawBlock.type, false, facing, mergedMeta);

    const blk = WorldEngine.getBlock(bx, by, bz);
    if (blk) {
      blk.rotationDeg = mergedMeta.rotationDeg;
      blk.tileScale = mergedMeta.tileScale;
      if (rawBlock.type === 'door' || rawBlock.type === 'locked_door' || rawBlock.type === 'simple_door' || rawBlock.type === 'gate') {
        blk.meta = Object.assign({ isOpen: false }, blk.meta || {}, mergedMeta);
        WorldEngine.setDoorOpenVisual?.(blk, !!blk.meta.isOpen);
      }
      WorldEngine.applyBlockTransform?.(blk);
    }
    return blk;
  }

  function serializeBlockEntry(b) {
    const clonedMeta = b.meta ? JSON.parse(JSON.stringify(b.meta)) : {};
    const rotDeg = typeof b.rotationDeg === 'number'
      ? ((b.rotationDeg % 360) + 360) % 360
      : (typeof clonedMeta.rotationDeg === 'number' ? clonedMeta.rotationDeg : 0);
    const tileScale = typeof b.tileScale === 'number'
      ? b.tileScale
      : (typeof clonedMeta.tileScale === 'number' ? clonedMeta.tileScale : 1.0);

    clonedMeta.rotationDeg = rotDeg;
    clonedMeta.tileScale = tileScale;

    return {
      x: b.x,
      y: b.y,
      z: b.z,
      type: b.type,
      facingDir: b.facingDir ? { x: b.facingDir.x, z: b.facingDir.z } : null,
      rotationDeg: rotDeg,
      tileScale,
      meta: clonedMeta
    };
  }

  function restoreCarsFromList(carEntries) {
    const carsList = (typeof driveableCars !== 'undefined' && Array.isArray(driveableCars))
      ? driveableCars
      : GameplayEngine.driveableCars;
    const createCarFn = typeof createCarMesh === 'function' ? createCarMesh : GameplayEngine.createCarMesh;
    const targetScene = WorldEngine.levelScene;
    if (!Array.isArray(carEntries) || !Array.isArray(carsList) || typeof createCarFn !== 'function' || !targetScene) {
      return;
    }
    for (const c of carsList) {
      if (c?.group) targetScene.remove(c.group);
      if (c?.promptSprite) targetScene.remove(c.promptSprite);
    }
    carsList.length = 0;
    for (let i = 0; i < carEntries.length; i++) {
      const carData = carEntries[i];
      if (!carData) continue;
      const metaObj = (carData.meta ?? carData.metacode) ? JSON.parse(JSON.stringify(carData.meta ?? carData.metacode)) : null;
      if (carData.kind && carData.kind !== 'car' && GameplayEngine.createVehicle) {
        const v = GameplayEngine.createVehicle(carData.kind, Number(carData.x) || 0, Number.isFinite(Number(carData.y)) ? Number(carData.y) : null, Number(carData.z) || 0, Number(carData.yaw) || 0,
          { scene: targetScene, scale: carData.scale, custom: true, meta: metaObj, luggage: carData.luggage });
        if (v) { v._loadedTransformLock = true; carsList.push(v); }
        continue;
      }
      const isAmber = (carData.variant === 'amber') || (carData.slot === 1) || (metaObj?.carVariant === 'amber');
      const built = createCarFn(isAmber ? 0xf59e0b : 0xe11d48, isAmber ? 0xa78bfa : 0x38bdf8);
      const rawX = carData.x ?? carData.pos?.x ?? 0;
      const rawY = carData.y ?? carData.pos?.y ?? 1;
      const rawZ = carData.z ?? carData.pos?.z ?? 0;
      const cx = Number.isFinite(Number(rawX)) ? Number(rawX) : 0;
      const cy = Number.isFinite(Number(rawY)) ? Number(rawY) : 1;
      const cz = Number.isFinite(Number(rawZ)) ? Number(rawZ) : 0;
      const rawYaw = carData.yaw ?? carData.rotationY ?? carData.rotation ?? (typeof carData.rotationDeg === 'number' ? (carData.rotationDeg * Math.PI) / 180 : 0);
      const cyaw = Number.isFinite(Number(rawYaw)) ? Number(rawYaw) : 0;
      const rawScale = carData.scale ?? carData.tileScale ?? 1.0;
      const cscale = (Number.isFinite(Number(rawScale)) && Number(rawScale) > 0) ? Number(rawScale) : 1.0;
      built.group.position.set(cx, cy, cz);
      built.group.rotation.y = cyaw;
      built.group.scale.setScalar(cscale);
      targetScene.add(built.group);
      carsList.push({
        id: (typeof nextCarId !== 'undefined' ? nextCarId++ : i + 1),
        slot: carData.slot ?? (isAmber ? 1 : 0),
        variant: isAmber ? 'amber' : 'red',
        kind: 'car',
        luggage: Object.assign({}, carData.luggage || {}),
        isCustomPlaced: true,
        _loadedTransformLock: true,
        spawnPos: new THREE.Vector3(cx, cy, cz),
        pos: new THREE.Vector3(cx, cy, cz),
        vel: new THREE.Vector3(),
        steerAngle: 0,
        yaw: cyaw,
        scale: cscale,
        meta: metaObj,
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
    }
  }


  function getCurrentRoomName() {
    return WorldEngine.getActiveContext()?.name || currentRoomName;
  }

  function getRoomPlayerSummaries(roomName = getCurrentRoomName()) {
    return roomPlayerRosters.get(roomName) || [];
  }

  function syncRoomPlayerRoster(roomName, activePlayers) {
    if (!roomName || !Array.isArray(activePlayers)) return;
    const list = activePlayers.map(p => ({
      id: p.id,
      name: p.charCfg?.name || `P${p.id + 1}`,
      hp: Math.round(p.hp ?? 100),
      pos: p.pos ? { x: Number(p.pos.x.toFixed(2)), y: Number(p.pos.y.toFixed(2)), z: Number(p.pos.z.toFixed(2)) } : { x: 0, y: 1, z: 0 },
      room: roomName
    }));
    roomPlayerRosters.set(roomName, list);
  }

  // Returns the context of a level, generating it the first time it is needed. The previously
  // active context is restored, so this is safe to call in the middle of a simulation step.
  function ensureLevelContext(roomName) {
    const clean = sanitizeLevelFileName(roomName) || 'frontier';
    if (builtLevels.has(clean) && WorldEngine.hasContext(clean)) return WorldEngine.getContext(clean);
    const prev = WorldEngine.getActiveContext();
    buildPresetWorld(clean, { skipResetPlayers: true, quiet: true });
    if (prev && WorldEngine.hasContext(prev.name)) WorldEngine.activateContext(prev);
    return WorldEngine.getContext(clean);
  }

  // Compatibility wrappers for the old snapshot API.
  function ensureRoomSnapshotExists(roomName) {
    return ensureLevelContext(roomName);
  }

  function applyRoomSnapshotToScene(roomName) {
    const ctx = ensureLevelContext(roomName);
    if (!ctx) return false;
    WorldEngine.activateContext(ctx);
    currentRoomName = ctx.name;
    state.currentLevelName = ctx.name;
    return true;
  }

  // The level the primary (first) player is in; this is what menus, the editor and
  // single-viewport rendering operate on.
  function getPrimaryLevelContext() {
    const p0 = WorldEngine.players[0];
    return (p0 && WorldEngine.getPlayerContext(p0)) || WorldEngine.getActiveContext();
  }

  function activatePrimaryLevel() {
    const ctx = getPrimaryLevelContext();
    if (ctx) {
      WorldEngine.activateContext(ctx);
      currentRoomName = ctx.name;
      state.currentLevelName = ctx.name;
    }
    return ctx;
  }

  function applyLevelMove(move) {
    const { cleanTarget, destX, destY, destZ, movingPlayer } = move;
    const allPlayers = WorldEngine.players;
    const targetCtx = ensureLevelContext(cleanTarget);
    const prevName = movingPlayer?.roomName || getCurrentRoomName();

    for (const p of allPlayers) {
      if (p && !p.roomName) p.roomName = prevName || 'frontier';
    }

    if (movingPlayer) {
      // Switch the player's level: reparent the rig, nothing is rebuilt.
      WorldEngine.movePlayerToContext(movingPlayer, targetCtx);
      movingPlayer._doorExitRequired = true;
      movingPlayer.doorCooldown = 2.0;
      if (typeof destX === 'number') {
        const resolvedZ = (typeof destZ === 'number')
          ? destZ
          : (cleanTarget === 'frontier' ? 9.8 : 10.2);
        movingPlayer.pos.set(
          destX,
          typeof destY === 'number' ? destY : 1,
          resolvedZ
        );
        if (cleanTarget === 'frontier') {
          movingPlayer.yaw = 0;
        }
        movingPlayer.vel.set(0, 0, 0);
        movingPlayer.grounded = false;
        movingPlayer.sittingChair = null;
        movingPlayer.swingId = null;
        if (movingPlayer.rig?.root) {
          movingPlayer.rig.root.position.copy(movingPlayer.pos);
          movingPlayer.rig.root.rotation.y = movingPlayer.yaw || 0;
        }
      }
    }

    if (allPlayers.length === 0) {
      WorldEngine.activateContext(targetCtx);
      resetPlayers();
    }

    for (const name of new Set([prevName, cleanTarget])) {
      syncRoomPlayerRoster(name, allPlayers.filter(p => (p.roomName || 'frontier') === name));
    }
    window.UIEngine?.updateHudStats?.();
    const pLabel = movingPlayer ? `P${movingPlayer.id + 1}` : 'Party';
    window.UIEngine?.showToast?.(`${pLabel} entered ${cleanTarget} (${cleanTarget === 'bar' ? 'bar.level' : cleanTarget})`);
  }

  // Moves a player into another level. Called from inside a level's simulation step the move
  // is queued and applied once every level has been stepped, so the rest of that player's
  // physics for the frame never runs against the wrong level's blocks.
  function enterLevelAtLocation(targetLevelName, destX = null, destY = null, destZ = null, movingPlayer = null) {
    const cleanTarget = sanitizeLevelFileName(targetLevelName) || 'frontier';
    const move = { cleanTarget, destX, destY, destZ, movingPlayer };
    if (GameplayEngine.isSimulatingLevel?.()) {
      pendingLevelMoves.push(move);
    } else {
      applyLevelMove(move);
      activatePrimaryLevel();
    }
    return true;
  }

  function flushPendingLevelMoves() {
    if (pendingLevelMoves.length === 0) return false;
    const moves = pendingLevelMoves.splice(0, pendingLevelMoves.length);
    for (const m of moves) applyLevelMove(m);
    return true;
  }

  function buildFallbackBarRoom() {
    for (let x = -12; x <= 12; x++) {
      for (let z = -12; z <= 12; z++) {
        setBlock(x, -1, z, 'stone', false);
        if (Math.abs(x) === 12 || Math.abs(z) === 12) {
          if (!(z === 12 && Math.abs(x) <= 1)) {
            setBlock(x, 0, z, 'building', false);
            setBlock(x, 1, z, 'building', false);
            setBlock(x, 2, z, 'building', false);
          }
        } else {
          setBlock(x, 0, z, 'wood', false);
        }
      }
    }
    for (let bx = -5; bx <= 5; bx++) {
      setBlock(bx, 1, -6, 'crate', false);
      if (bx % 2 === 0) setBlock(bx, 1, -4, 'stool', false);
    }
    for (const [tx, tz] of [[-5, 1], [0, 1], [5, 1], [-5, 5], [5, 5]]) {
      setBlock(tx, 1, tz, 'crate', false);
      setBlock(tx - 1, 1, tz, 'chair', false);
      setBlock(tx + 1, 1, tz, 'chair', false);
    }
    setBlock(0, 1, 12, 'door', false, null, {
      doorId: 'bar_to_frontier',
      label: 'Bar Exit Door',
      isOpen: true,
      targetLevel: 'frontier',
      targetX: 0,
      targetY: 1,
      targetZ: 9.8
    });
    setBlock(0, 1, 8, 'spawn', false);
    spawnCollectible('collect_coin', -2, 1, -5);
    spawnCollectible('collect_coin', 2, 1, -5);
    spawnCollectible('collect_apple', 0, 1, -5);
    spawnAnimal('chicken', [{ x: -6, z: 3 }, { x: 6, z: 3 }, { x: 6, z: -1 }, { x: -6, z: -1 }]);
  }

  // Gives `name` a clean, active level context. With `replaceWorld` every other level is
  // discarded (a new match / loaded level starts a fresh session); otherwise the other levels
  // and the players in them are left alone.
  function prepareLevelContext(name, replaceWorld) {
    const ctx = WorldEngine.createLevelContext(name);
    ctx.music = null;
    WorldEngine.activateContext(ctx);
    if (replaceWorld) {
      WorldEngine.disposeAllContexts(name);
      builtLevels.clear();
      pendingLevelMoves.length = 0;
      roomPlayerRosters.clear();
    }
    if (typeof GameplayEngine?.setMapClearedFlag === 'function') GameplayEngine.setMapClearedFlag(false);
    WorldEngine.clearAllBlocks();
    clearDynamicEntities();
    return ctx;
  }

  function buildPresetWorld(presetName = 'frontier', opts = {}) {
    const extLevels = GameConfig.LEVEL_DATA;
    const key = (presetName === 'splitscreen' || presetName === 'squad8') ? 'arena' : presetName;
    prepareLevelContext(key, !opts.skipResetPlayers);

    if (extLevels && extLevels[key]) {
      const def = extLevels[key];
      if (def.basePreset && extLevels[def.basePreset]) {
        applyLevelDefinition(extLevels[def.basePreset]);
      }
      applyLevelDefinition(def);
      // A level may ask for a screen mode (e.g. "viewMode": "side" | "shooter" | "iso" | "classic").
      if (def.viewMode && window.ViewModes?.MODES.includes(def.viewMode)) {
        if (window.UIEngine?.applyViewMode) window.UIEngine.applyViewMode(def.viewMode, false);
        else window.ViewModes.setMode(def.viewMode);
      }
    } else if (key === 'bar') {
      buildFallbackBarRoom();
    } else {
      for (let x = -44; x <= 44; x++) {
        for (let z = -22; z <= 22; z++) {
          setBlock(x, -1, z, 'stone', false);
          if (Math.abs(x) > 22) {
            setBlock(x, 0, z, 'grass', false);
          } else {
            const inPond = (x >= 7 && x <= 16 && z >= -17 && z <= -8) || (x >= -18 && x <= -12 && z >= -18 && z <= -12);
            const inIceRink = (x >= -18 && x <= -8 && z >= 6 && z <= 16) || (x >= 12 && x <= 19 && z >= -3 && z <= 3);
            const inMudBog = (x >= 5 && x <= 14 && z >= 6 && z <= 15) || (x >= -17 && x <= -11 && z >= -4 && z <= 2);
            if (inPond) setBlock(x, 0, z, 'water', false);
            else if (inIceRink) setBlock(x, 0, z, 'ice', false);
            else if (inMudBog) setBlock(x, 0, z, 'mud', false);
            else setBlock(x, 0, z, 'grass', false);
          }
        }
      }
      for (let px = 35; px <= 37; px++) {
        for (let pz = -1; pz <= 1; pz++) {
          for (let py = 1; py <= 9; py++) setBlock(px, py, pz, 'stone', false);
          setBlock(px, 10, pz, 'grass', false);
        }
      }
      for (let ly = 1; ly <= 10; ly++) setBlock(34, ly, 0, 'ladder', false);
      setBlock(31, 1, 0, 'jump_tile', false);
      setBlock(32, 1, 2, 'sticky_tile', false);
      for (let sx = -37; sx <= -35; sx++) {
        for (let sz = -1; sz <= 1; sz++) {
          setBlock(sx, 1, sz, 'stone', false);
          setBlock(sx, 2, sz, 'grass', false);
        }
      }
      setBlock(-33, 1, 0, 'jump_tile', false);
      setBlock(-32, 1, -2, 'sticky_tile', false);
      setBlock(-30, 1, 2, 'moving_lr', false, null, { ampX: 2.5, speed: 1.5, phase: 0, sizeX: 2.4, sizeY: 0.45, sizeZ: 1.4 });
      setBlock(36, 11, 0, 'zip1', false);
      setBlock(-36, 3, 0, 'zip1', false);
      setBlock(-2, 1, 1, 'spawn', false);
      setBlock(2, 1, 1, 'spawn', false);
      setBlock(-7, 1, 7, 'spawn', false);
      setBlock(7, 1, 7, 'spawn', false);
      setBlock(0, 1, 12, 'spawn', false);
      setBlock(-10, 1, -6, 'spawn', false);

      buildClimbableBuilding(-4, 5, 4, 4, 5);
      buildClimbableBuilding(4, -3, 3, 3, 4);
      buildClimbableBuilding(-15, -10, 5, 4, 8);
      buildClimbableBuilding(14, 10, 4, 4, 6);
      buildClimbableBuilding(-1, -18, 4, 3, 3);

      buildCrawlTunnel(-8, -11, 1, 0, 6);
      buildCrawlTunnel(-2, 14, 1, 0, 6);
      buildCrawlTunnel(16, -6, 0, 1, 6);

      [[-7, -6], [-2, -9], [11, 2], [-11, -2], [-15, 18], [16, 17], [18, -15], [-4, 16]].forEach(([tx, tz]) => {
        setBlock(tx, 1, tz, 'wood', false);
        setBlock(tx, 2, tz, 'wood', false);
        setBlock(tx, 3, tz, 'wood', false);
        for (let lx = -1; lx <= 1; lx++) {
          for (let lz = -1; lz <= 1; lz++) setBlock(tx + lx, 4, tz + lz, 'leaves', false);
        }
      });

      setBlock(-1, 1, -4, 'fire', false);
      setBlock(0, 1, -4, 'spikes', false);
      setBlock(1, 1, -4, 'fire', false);
      setBlock(-9, 1, 3, 'fire', false);
      setBlock(-8, 1, 3, 'fire', false);
      setBlock(-7, 1, 3, 'lava', false);
      setBlock(8, 1, 4, 'lava', false);
      setBlock(9, 1, 4, 'lava', false);
      setBlock(-5, 1, -7, 'arrow_trap', false, { x: 1, z: 0 });
      setBlock(3, 1, -12, 'arrow_trap', false, { x: -1, z: 0 });
      setBlock(12, 1, 5, 'arrow_trap', false, { x: 0, z: 1 });
      setBlock(-2, 1, 2, 'crate', false);
      setBlock(2, 1, 2, 'crate', false);
      setBlock(0, 1, -2, 'bin', false);
      setBlock(1, 1, -2, 'bin', false);
      setBlock(10, 1, 1, 'stone', false);
      setBlock(10, 2, 1, 'iron', false);
      for (let ly = 1; ly <= 4; ly++) setBlock(6, ly, -2, 'ladder', false);

      setBlock(0, 0, 2, 'jump_tile', false);
      setBlock(4, 0, 0, 'jump_tile', false);
      setBlock(-5, 0, 6, 'jump_tile', false);

      setBlock(1, 0, 5, 'sticky_tile', false);
      setBlock(-3, 0, -2, 'sticky_tile', false);
      setBlock(6, 0, 6, 'sticky_tile', false);

      setBlock(-2, 1, 5, 'teleport_tile', false, null, { portalNumber: 1, portalRole: 'start' });
      setBlock(10, 1, -8, 'teleport_tile', false, null, { portalNumber: 1, portalRole: 'end' });
      setBlock(5, 1, 9, 'teleport_tile', false, null, { portalNumber: 2, portalRole: 'start' });
      setBlock(-11, 1, -10, 'teleport_tile', false, null, { portalNumber: 2, portalRole: 'end' });

      setBlock(-2, 1, 2, 'teleportA', false);
      setBlock(4, 1, 2, 'teleportA', false);
      setBlock(12, 1, 12, 'teleportA', false);

      setBlock(2, 1, -3, 'teleportB', false);
      setBlock(-8, 1, -3, 'teleportB', false);

      setBlock(-6, 1, 8, 'teleportC', false);
      setBlock(8, 1, 7, 'teleportC', false);

      setBlock(7, 1, -7, 'teleportD', false);
      setBlock(-9, 1, 12, 'teleportD', false);

      setBlock(-12, 1, -6, 'teleportE', false);
      setBlock(13, 1, -11, 'teleportE', false);

      setBlock(8, 1, 4, 'moving_lr', false, null, { ampX: 3.5, speed: 1.5, phase: 0, sizeX: 2.8, sizeY: 0.45, sizeZ: 1.6 });
      setBlock(0, 1, -10, 'moving_ud', false, null, { ampY: 2.6, speed: 1.45, phase: 0.5, sizeX: 2.0, sizeY: 0.4, sizeZ: 2.0 });
      setBlock(-6, 1, -2, 'moving_rot', false, null, { speed: 1.1, initialAngle: 0, barLength: 6.6, barHeight: 0.65, barThickness: 0.75 });
      spawnCollectible('collect_coin', -4, 1, -2);
      spawnCollectible('collect_apple', -8, 1, -2);
      spawnCollectible('collect_coin', 9, 1, 4);
      spawnCollectible('collect_apple', 0, 2, -10);

      setBlock(-3, 1, 1, 'bamboo_stalk', false);
      setBlock(3, 1, 1, 'tall_grass', false);
      setBlock(-1, 1, 1, 'scenery_pot', false);
      setBlock(1, 1, 1, 'scenery_vase', false);
      setBlock(-4, 1, 4, 'scenery_sign', false);
      setBlock(4, 1, 4, 'scenery_crate', false);
      setBlock(0, 1, 6, 'scenery_chest', false);
      setBlock(2, 1, 6, 'chair', false);
      setBlock(4, 1, 6, 'chair', false);
      setBlock(24, 1, 2, 'bed', false);
      setBlock(24, 1, 6, 'bed', false);

      placeTrapInWorld('trap_slip', 2, 1, 4);
      placeTrapInWorld('trap_stick', -6, 1, 3);
      placeTrapInWorld('trap_hole', 4, 1, 12);
      placeTrapInWorld('trap_clamp', -11, 1, 8);
      placeTrapInWorld('trap_noose', 11, 1, -6);

      [[0, 1, 3], [0, 1, 5], [-13, 1, 11], [-15, 1, 13], [9, 1, 10], [11, 1, -12], [-3, 6, 6], [-13, 9, -8]].forEach(([cx, cy, cz]) => {
        spawnCollectible('collect_coin', cx, cy, cz);
      });
      [[-7, 1, -5], [-2, 1, -8], [11, 1, 3], [-11, 1, -1], [-14, 1, 17], [15, 1, 16], [5, 5, -2], [15, 7, 11]].forEach(([ax, ay, az]) => {
        spawnCollectible('collect_apple', ax, ay, az);
      });

      spawnAnimal('chicken', [{ x: -6, z: -2 }, { x: -2, z: -5 }, { x: 2, z: -2 }, { x: -2, z: 2 }]);
      spawnAnimal('chicken', [{ x: 5, z: 2 }, { x: 8, z: 1 }, { x: 7, z: 3 }, { x: 4, z: 2 }]);
      spawnAnimal('chicken', [{ x: -14, z: 14 }, { x: -10, z: 15 }, { x: -11, z: 11 }, { x: -15, z: 11 }]);
      spawnAnimal('cow', [{ x: -8, z: 1 }, { x: -5, z: 2 }, { x: -5, z: 4 }, { x: -8, z: 3 }]);
      spawnAnimal('cow', [{ x: 8, z: -12 }, { x: 12, z: -10 }, { x: 12, z: -4 }, { x: 8, z: -4 }]);
      // critters for the net: butterflies flutter around, ladybirds crawl (anything smaller than the net head is caught)
      spawnAnimal('blue_butterfly', [{ x: 2, z: 6 }, { x: 5, z: 8 }, { x: 3, z: 11 }, { x: 0, z: 8 }]); spawnAnimal('blue_butterfly', [{ x: -3, z: 7 }, { x: -6, z: 9 }, { x: -4, z: 12 }]);
      spawnAnimal('red_butterfly', [{ x: 6, z: 4 }, { x: 9, z: 6 }, { x: 8, z: 9 }, { x: 5, z: 7 }]); spawnAnimal('yellow_butterfly', [{ x: -2, z: 3 }, { x: -5, z: 5 }, { x: -3, z: 8 }]);
      spawnAnimal('ladybird', [{ x: 1, z: 4 }, { x: 2, z: 5 }, { x: 0.5, z: 5.5 }]); spawnAnimal('ladybird', [{ x: -1, z: 9 }, { x: 0, z: 10 }, { x: -2, z: 10 }]);
      spawnAnimal('cow', [{ x: -16, z: -15 }, { x: -11, z: -16 }, { x: -11, z: -12 }, { x: -16, z: -12 }]);
      // supply chests on the west side of the map: one per inventory tab, each holding every item of that kind
      [['materials', 'Materials', '#b45309'], ['weapons', 'Weapons', '#dc2626'], ['food', 'Food', '#16a34a'], ['fish', 'Fish', '#2563eb'], ['blueprints', 'Blueprints', '#7c3aed'], ['keys', 'Key items', '#f59e0b'], ['accessories', 'Accessories', '#0891b2'], ['misc', 'Misc', '#64748b']].forEach(([kind, label, color], i) => {
        setBlock(-30, 1, -12 + i * 4, 'chest', false, null, { chest: { items: {}, color, label, starter: kind, locked: false, breakable: false, editable: true, keyItem: 'magic_key' } });
      });
      // talkers: Square next to one (talk files: data/talk/*.json, edited in the Talk & Query editor)
      setBlock(-24, 1, -12, 'npc_talker', false, null, { props: { talk: 'bridge_builder', label: 'Bridge Builder' } });
      setBlock(-24, 1, -9, 'npc_talker', false, null, { props: { talk: 'mountain_door', label: 'Mountain Guide' } });
      // the door the Mountain Guide asks you to knock on (Fire next to it)
      setBlock(-24, 1, -5, 'door', false, null, { doorId: 'mountain_door', label: 'Mountain Door', isOpen: false, targetLevel: '', targetX: 0, targetY: 1, targetZ: 0, props: { label: 'Mountain Door', knockVar: 'tval4' } });
      // plant pots: Square next to one for plant / maintain / clear / view
      for (let i = 0; i < 3; i++) setBlock(-27, 1, -12 + i * 2, 'plant_pot', false, null, {});
      setBlock(0, 1, 8, 'door', false, null, {
        doorId: 'frontier_to_bar',
        label: 'Door to bar.level',
        isOpen: false,
        targetLevel: 'bar',
        targetX: 0,
        targetY: 1,
        targetZ: 9.8
      });
    }

    builtLevels.add(key);
    WorldEngine.rebuildDirtyBatches();
    if (!opts.skipResetPlayers) {
      currentRoomName = key;
      state.currentLevelName = key;
      resetPlayers();
    }
  }

  function sanitizeLevelFileName(rawName) {
    const cleaned = String(rawName || '')
      .trim()
      .replace(/\.json$/i, '')
      .replace(/[^a-zA-Z0-9_-]/g, '');
    return cleaned;
  }

  async function loadLevelByName(rawName) {
    const cleanName = sanitizeLevelFileName(rawName);
    if (!cleanName) {
      return { ok: false, error: 'Please enter or select a valid level name.' };
    }

    const filePath = `data/${encodeURIComponent(cleanName)}.json`;
    let fetchError = null;

    try {
      const res = await fetch(filePath, { cache: 'no-store' });
      if (res.ok) {
        let json;
        try {
          json = await res.json();
        } catch (parseErr) {
          console.error(`Invalid JSON in ${filePath}:`, parseErr);
          return {
            ok: false,
            error: `JSON syntax error in "${filePath}": ${parseErr.message}`
          };
        }

        try {
          if (Array.isArray(json.blocks)) {
            const loaded = loadWorldSnapshot(json);
            if (!loaded) {
              return {
                ok: false,
                error: `"${filePath}" has an invalid blocks array.`
              };
            }
            return { ok: true, name: cleanName, source: filePath };
          }

          if (json && typeof json === 'object') {
            prepareLevelContext(cleanName, true);
            const extLevels = GameConfig.LEVEL_DATA;
            if (json.basePreset && extLevels && extLevels[json.basePreset]) {
              applyLevelDefinition(extLevels[json.basePreset]);
            }
            applyLevelDefinition(json);
            builtLevels.add(cleanName);
            currentRoomName = cleanName;
            state.currentLevelName = cleanName;
            WorldEngine.rebuildDirtyBatches();
            resetPlayers();
            return { ok: true, name: cleanName, source: filePath };
          }

          return {
            ok: false,
            error: `"${filePath}" loaded, but its root JSON value is not an object.`
          };
        } catch (applyErr) {
          console.error(`Error applying level data from ${filePath}:`, applyErr);
          return {
            ok: false,
            error: `Failed to build "${filePath}": ${applyErr.message}`
          };
        }
      }

      if (res.status !== 404) {
        fetchError = `HTTP ${res.status} (${res.statusText || 'Error'}) loading "${filePath}".`;
      } else {
        fetchError = `HTTP 404: "${filePath}" not found on server.`;
      }
    } catch (err) {
      console.warn(`Could not fetch ${filePath}:`, err);
      fetchError = `Network/fetch error for "${filePath}": ${err.message}`;
    }

    // Fallback to internal/bundled level key if matching
    const extLevels = GameConfig.LEVEL_DATA;
    if (extLevels && extLevels[cleanName]) {
      buildPresetWorld(cleanName);
      return { ok: true, name: cleanName, source: 'data/levels.json' };
    }
    if (INTERNAL_LEVEL_NAMES.includes(cleanName)) {
      buildPresetWorld(cleanName);
      return { ok: true, name: cleanName, source: 'built-in preset' };
    }

    return {
      ok: false,
      error: fetchError || `Level file "${filePath}" not found.`
    };
  }

  // ---- scene levels: built into their own context so nothing the player has is touched (see js/scenes/director.js)
  async function buildSceneLevel(rawName, inline) {
    const name = sanitizeLevelFileName(rawName); if (!name) return null;
    let data = inline || null;
    const saved = (state.savedLevels || []).find(l => l && l.name && l.name.toLowerCase() === String(rawName).toLowerCase());
    if (!data && saved && saved.data) data = saved.data;
    if (!data) { try { const r = await fetch(`data/${encodeURIComponent(name)}.json`, { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (j && (Array.isArray(j.blocks) || j.ranges || j.range || j.basePreset)) data = j; } } catch (e) { /* file:// */ } }
    const presets = GameConfig.LEVEL_DATA || {};
    if (!data) data = presets[name] || null;
    if (!data) return null;
    const prevCtx = WorldEngine.getActiveContext();
    const prevProps = window.LevelProps ? LevelProps.snapshot() : null;
    const prevBounds = state.mapBounds, prevRoom = currentRoomName;
    const ctx = WorldEngine.createLevelContext('cut:' + name);
    try {
      WorldEngine.activateContext(ctx);
      WorldEngine.clearAllBlocks();
      if (data.basePreset && presets[data.basePreset] && presets[data.basePreset] !== data) applyLevelDefinition(presets[data.basePreset]);
      if (Array.isArray(data.blocks) && data.version) {   // a saved level snapshot
        if (data.range) applyTileRangeEntry(data.range);
        for (const rng of data.ranges || []) applyTileRangeEntry(rng);
        for (const b of data.blocks) applyTilePlacementEntry(b);
        for (const a of data.animals || []) if (a && a.kind) spawnAnimal(a.kind, a.waypoints || [{ x: 0, z: 0 }, { x: 4, z: 4 }], { model: a.model || null, enemy: a.enemy || null });
        if (Array.isArray(data.cars)) restoreCarsFromList(data.cars);
      } else applyLevelDefinition(data);
      ctx.levelProps = data.levelProps || null;
    } finally {
      if (prevCtx) WorldEngine.activateContext(prevCtx);
      if (prevProps) LevelProps.load(prevProps);
      state.mapBounds = prevBounds; currentRoomName = prevRoom; state.currentLevelName = prevRoom;
    }
    return ctx;
  }
  function disposeSceneLevel(ctx) { if (ctx && String(ctx.name).startsWith('cut:')) WorldEngine.disposeContext(ctx); }

  function serializeWorldSnapshot(levelName = '') {
    const exportedBlocks = [];
    const linkedRooms = [];
    for (const b of blocksMap.values()) {
      if (!b || !b.type) continue;
      const serialized = serializeBlockEntry(b);
      exportedBlocks.push(serialized);
      const clonedMeta = serialized.meta;
      if (b.type === 'door' && clonedMeta && clonedMeta.targetLevel) {
        linkedRooms.push({
          doorId: clonedMeta.doorId || null,
          x: b.x,
          y: b.y,
          z: b.z,
          isOpen: !!clonedMeta.isOpen,
          targetLevel: clonedMeta.targetLevel,
          targetX: clonedMeta.targetX ?? 0,
          targetY: clonedMeta.targetY ?? 1,
          targetZ: clonedMeta.targetZ ?? 6.2
        });
      }
    }
    const carsList = (typeof driveableCars !== 'undefined' && Array.isArray(driveableCars))
      ? driveableCars
      : (GameplayEngine.driveableCars || []);
    const swingsList = (typeof swingProps !== 'undefined' && Array.isArray(swingProps))
      ? swingProps
      : (GameplayEngine.swingProps || []);
    const slidesList = (typeof slideProps !== 'undefined' && Array.isArray(slideProps))
      ? slideProps
      : (GameplayEngine.slideProps || []);

    const exportedCars = carsList.map(c => ({
      kind: c.kind || 'car',
      luggage: Object.assign({}, c.luggage || {}),
      slot: c.slot ?? 0,
      variant: c.variant || c.meta?.carVariant || ((c.slot === 1) ? 'amber' : 'red'),
      isCustomPlaced: true,
      x: Number(c.pos?.x ?? 0),
      y: Number(c.pos?.y ?? 1),
      z: Number(c.pos?.z ?? 0),
      yaw: Number(typeof c.yaw === 'number' ? c.yaw : ((c.group || c.mesh)?.rotation?.y ?? 0)),
      rotationY: Number(typeof c.yaw === 'number' ? c.yaw : ((c.group || c.mesh)?.rotation?.y ?? 0)),
      scale: Number(typeof c.scale === 'number' ? c.scale : ((c.group || c.mesh)?.scale?.x ?? 1.0)),
      meta: c.meta ? JSON.parse(JSON.stringify(c.meta)) : null
    }));
    const exportedSwings = swingsList.map(sw => ({
      x: Number(sw.pos?.x ?? 0),
      y: Number(sw.pos?.y ?? 1),
      z: Number(sw.pos?.z ?? 0),
      yaw: Number(typeof sw.yaw === 'number' ? sw.yaw : (sw.group?.rotation?.y ?? 0)),
      rotationY: Number(typeof sw.yaw === 'number' ? sw.yaw : (sw.group?.rotation?.y ?? 0)),
      scale: Number(typeof sw.scale === 'number' ? sw.scale : (sw.group?.scale?.x ?? 1.0)),
      phase: Number(sw.phase ?? 0),
      meta: sw.meta ? JSON.parse(JSON.stringify(sw.meta)) : null
    }));
    const exportedSlides = slidesList.map(sl => ({
      x: Number(sl.pos?.x ?? 0),
      y: Number(sl.pos?.y ?? 1),
      z: Number(sl.pos?.z ?? 0),
      yaw: Number(typeof sl.yaw === 'number' ? sl.yaw : (sl.group?.rotation?.y ?? 0)),
      rotationY: Number(typeof sl.yaw === 'number' ? sl.yaw : (sl.group?.rotation?.y ?? 0)),
      scale: Number(typeof sl.scale === 'number' ? sl.scale : (sl.group?.scale?.x ?? 1.0)),
      meta: sl.meta ? JSON.parse(JSON.stringify(sl.meta)) : null
    }));
    const allTileBlocks = [...exportedBlocks];
    for (const t of traps) {
      if (!t || !t.type) continue;
      allTileBlocks.push({
        type: resolveTileEntryName(t.type),
        x: Number(t.pos.x),
        y: Number(t.pos.y - 0.56),
        z: Number(t.pos.z),
        ...(t.meta ? { meta: JSON.parse(JSON.stringify(t.meta)) } : {})
      });
    }
    for (const c of collectibles) {
      if (!c || !c.type) continue;
      allTileBlocks.push({
        type: resolveTileEntryName(c.tileName || c.type),
        x: Number(c.pos.x),
        y: Number((c.baseY - (c.tileName ? 0.55 : 0.45)).toFixed(3)),   // weapon / item pickups hover 0.1 higher than coins and apples
        z: Number(c.pos.z),
        ...(c.meta ? { meta: JSON.parse(JSON.stringify(c.meta)) } : {})
      });
    }

    return {
      version: 11,
      name: sanitizeLevelFileName(levelName) || getCurrentRoomName() || 'custom_level',
      roomName: getCurrentRoomName(),
      linkedRooms,
      roomCode: state.roomCode,
      timestamp: Date.now(),
      mapBounds: state.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 },
      blocks: allTileBlocks,
      animals: animals.filter(a => !(a.enemy && a.enemy.spawned)).map(a => ({
        kind: a.kind,
        enemy: a.enemy ? a.enemy.id : undefined,
        model: a.model || null,
        waypoints: Array.isArray(a.waypoints) ? JSON.parse(JSON.stringify(a.waypoints)) : [],
        meta: a.meta ? JSON.parse(JSON.stringify(a.meta)) : null
      })),
      cars: exportedCars,
      swings: exportedSwings,
      slides: exportedSlides,
      levelProps: window.LevelProps ? LevelProps.snapshot() : undefined,
      harvest: window.Harvest ? Harvest.snapshot(getCurrentRoomName()) : undefined,   // which blocks make up each tree / rock
      fishing: window.FishRegions && FishRegions.hasData() ? FishRegions.snapshot() : undefined,
      codeRegions: window.CodeRegions ? CodeRegions.snapshot() : undefined,
      cgi: window.CgiMode ? CgiMode.snapshot() : undefined
    };
  }

  function downloadLevelJson(levelName = '') {
    const baseName = sanitizeLevelFileName(levelName) || 'custom_level';
    const snapshot = serializeWorldSnapshot(baseName);
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}.json`;
    a.click();
    URL.revokeObjectURL(url);
    return `${baseName}.json`;
  }

  function loadWorldSnapshot(data) {
    if (!data || (!Array.isArray(data.blocks) && !Array.isArray(data.ranges) && !data.range)) return false;
    const targetRoom = sanitizeLevelFileName(data.roomName || data.name) || getCurrentRoomName() || 'frontier';
    prepareLevelContext(targetRoom, true);
    window.LevelProps?.load?.(data.levelProps);
    window.Harvest?.restore(targetRoom, data.harvest);
    window.CodeRegions?.load?.(data.codeRegions);
    window.FishRegions?.load?.(data.fishing);   // gravity, light, sky, edge behaviour ... saved with the level
    window.CgiMode?.load?.(data.cgi);             // pre-rendered CGI scene (camera + baked images)
    if (data.mapBounds && typeof data.mapBounds === 'object') {
      state.mapBounds = {
        minX: Number(data.mapBounds.minX ?? -43),
        maxX: Number(data.mapBounds.maxX ?? 43),
        minZ: Number(data.mapBounds.minZ ?? -43),
        maxZ: Number(data.mapBounds.maxZ ?? 43)
      };
    }

    if (data.range && typeof data.range === 'object') {
      applyTileRangeEntry(data.range);
    }
    if (Array.isArray(data.ranges)) {
      for (const rng of data.ranges) applyTileRangeEntry(rng);
    }
    if (Array.isArray(data.blocks)) {
      for (const b of data.blocks) {
        applyTilePlacementEntry(b);
      }
    }
    if (Array.isArray(data.traps)) {
      for (const t of data.traps) {
        if (t && t.type) applyTilePlacementEntry({ ...t, type: resolveTileEntryName(t.type) });
      }
    }
    if (Array.isArray(data.collectibles)) {
      for (const c of data.collectibles) {
        if (c && c.type) applyTilePlacementEntry({ ...c, type: resolveTileEntryName(c.type) });
      }
    }
    if (Array.isArray(data.animals)) {
      for (const a of data.animals) {
        if (a && a.kind) spawnAnimal(a.kind, a.waypoints || [{ x: 0, z: 0 }, { x: 4, z: 4 }], { model: a.model || null, enemy: a.enemy || null });
      }
    }
    const targetScene = WorldEngine.levelScene;
    const carsList = (typeof driveableCars !== 'undefined' && Array.isArray(driveableCars))
      ? driveableCars
      : (GameplayEngine.driveableCars || []);
    if (Array.isArray(data.cars)) {
      restoreCarsFromList(data.cars);
    }
    const swingsList = (typeof swingProps !== 'undefined' && Array.isArray(swingProps))
      ? swingProps
      : GameplayEngine.swingProps;
    const addSwingFn = typeof addSwingAt === 'function' ? addSwingAt : GameplayEngine.addSwingAt;
    if (Array.isArray(data.swings) && Array.isArray(swingsList) && typeof addSwingFn === 'function') {
      for (const sw of swingsList) {
        if (sw?.group && targetScene) targetScene.remove(sw.group);
      }
      swingsList.length = 0;
      for (const swData of data.swings) {
        const sx = Number(swData.x ?? 0);
        const sy = Number(swData.y ?? 1);
        const sz = Number(swData.z ?? 0);
        const created = addSwingFn(sx, sz, sy);
        if (created) {
          const rotY = Number(swData.yaw ?? swData.rotationY ?? swData.rotation ?? 0);
          const scVal = Number(typeof swData.scale === 'number' ? swData.scale : 1.0);
          created.phase = Number(swData.phase ?? 0);
          created.yaw = rotY;
          created.scale = scVal;
          created.meta = (swData.meta ?? swData.metacode) ? JSON.parse(JSON.stringify(swData.meta ?? swData.metacode)) : null;
          if (created.group) {
            created.group.position.set(sx, sy, sz);
            created.group.rotation.y = rotY;
            created.group.scale.setScalar(scVal);
          }
        }
      }
    }
    const slidesList = (typeof slideProps !== 'undefined' && Array.isArray(slideProps))
      ? slideProps
      : GameplayEngine.slideProps;
    const addSlideFn = typeof addSlideAt === 'function' ? addSlideAt : GameplayEngine.addSlideAt;
    if (Array.isArray(data.slides) && Array.isArray(slidesList) && typeof addSlideFn === 'function') {
      for (const sl of slidesList) {
        if (sl?.group && targetScene) targetScene.remove(sl.group);
      }
      slidesList.length = 0;
      for (const slData of data.slides) {
        const sx = Number(slData.x ?? 0);
        const sy = Number(slData.y ?? 1);
        const sz = Number(slData.z ?? 0);
        const created = addSlideFn(sx, sz, sy);
        if (created) {
          const rotY = Number(slData.yaw ?? slData.rotationY ?? slData.rotation ?? 0);
          const scVal = Number(typeof slData.scale === 'number' ? slData.scale : 1.0);
          created.yaw = rotY;
          created.scale = scVal;
          created.meta = (slData.meta ?? slData.metacode) ? JSON.parse(JSON.stringify(slData.meta ?? slData.metacode)) : null;
          if (created.group) {
            created.group.position.set(sx, sy, sz);
            created.group.rotation.y = rotY;
            created.group.scale.setScalar(scVal);
          }
        }
      }
    }
    builtLevels.add(targetRoom);
    currentRoomName = targetRoom;
    state.currentLevelName = targetRoom;
    WorldEngine.rebuildDirtyBatches();
    resetPlayers();

    // Final enforcement pass for all blocks, cars, swings, slides, traps, and collectibles
    for (const b of blocksMap.values()) {
      if (!b) continue;
      if (b.type === 'door' || b.type === 'locked_door' || b.type === 'simple_door' || b.type === 'gate') {
        WorldEngine.setDoorOpenVisual?.(b, !!(b.meta && b.meta.isOpen));
      }
      WorldEngine.applyBlockTransform?.(b);
    }
    WorldEngine.rebuildDirtyBatches();

    if (Array.isArray(carsList)) {
      for (const c of carsList) {
        if (!c) continue;
        const cx = Number(c.pos?.x ?? c.spawnPos?.x ?? 0);
        const cy = Number(c.pos?.y ?? c.spawnPos?.y ?? 1);
        const cz = Number(c.pos?.z ?? c.spawnPos?.z ?? 0);
        const cyaw = Number(typeof c.yaw === 'number' ? c.yaw : ((c.group || c.mesh)?.rotation?.y ?? 0));
        const cscale = (typeof c.scale === 'number' && Number.isFinite(c.scale) && c.scale > 0) ? c.scale : 1.0;
        c.pos = c.pos || new THREE.Vector3(cx, cy, cz);
        c.pos.set(cx, cy, cz);
        c.spawnPos = c.spawnPos || new THREE.Vector3(cx, cy, cz);
        c.spawnPos.set(cx, cy, cz);
        c.yaw = cyaw;
        c.scale = cscale;
        const cObj = c.group || c.mesh;
        if (cObj) {
          cObj.position.set(cx, cy, cz);
          cObj.rotation.y = cyaw;
          cObj.scale.setScalar(cscale);
        }
      }
    }

    if (Array.isArray(swingsList)) {
      for (const sw of swingsList) {
        if (!sw) continue;
        const sx = Number(sw.pos?.x ?? 0);
        const sy = Number(sw.pos?.y ?? 1);
        const sz = Number(sw.pos?.z ?? 0);
        const syaw = Number(typeof sw.yaw === 'number' ? sw.yaw : (sw.group?.rotation?.y ?? 0));
        const sscale = (typeof sw.scale === 'number' && Number.isFinite(sw.scale) && sw.scale > 0) ? sw.scale : 1.0;
        sw.pos = sw.pos || new THREE.Vector3(sx, sy, sz);
        sw.pos.set(sx, sy, sz);
        sw.yaw = syaw;
        sw.scale = sscale;
        if (sw.group) {
          sw.group.position.set(sx, sy, sz);
          sw.group.rotation.y = syaw;
          sw.group.scale.setScalar(sscale);
        }
      }
    }

    if (Array.isArray(slidesList)) {
      for (const sl of slidesList) {
        if (!sl) continue;
        const sx = Number(sl.pos?.x ?? 0);
        const sy = Number(sl.pos?.y ?? 1);
        const sz = Number(sl.pos?.z ?? 0);
        const syaw = Number(typeof sl.yaw === 'number' ? sl.yaw : (sl.group?.rotation?.y ?? 0));
        const sscale = (typeof sl.scale === 'number' && Number.isFinite(sl.scale) && sl.scale > 0) ? sl.scale : 1.0;
        sl.pos = sl.pos || new THREE.Vector3(sx, sy, sz);
        sl.pos.set(sx, sy, sz);
        sl.topPos = new THREE.Vector3(sx, sy + 2.65 * sscale, sz - 1.9 * sscale);
        sl.bottomPos = new THREE.Vector3(sx, sy + 0.1 * sscale, sz + 2.3 * sscale);
        sl.ladderPos = new THREE.Vector3(sx, sy, sz - 2.2 * sscale);
        sl.yaw = syaw;
        sl.scale = sscale;
        if (sl.group) {
          sl.group.position.set(sx, sy, sz);
          sl.group.rotation.y = syaw;
          sl.group.scale.setScalar(sscale);
        }
      }
    }

    return true;
  }

  return {
    applyRoomSnapshotToScene,
    ensureRoomSnapshotExists,
    ensureLevelContext,
    getPrimaryLevelContext,
    activatePrimaryLevel,
    flushPendingLevelMoves,
    enterLevelAtLocation,
    getCurrentRoomName,
    getRoomPlayerSummaries,
    syncRoomPlayerRoster,
    INTERNAL_LEVEL_NAMES,
    buildClimbableBuilding,
    buildCrawlTunnel,
    buildPresetWorld,
    sanitizeLevelFileName,
    loadLevelByName,
    buildSceneLevel,
    disposeSceneLevel,
    serializeWorldSnapshot,
    downloadLevelJson,
    loadWorldSnapshot
  };
})();