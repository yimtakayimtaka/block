'use strict';

window.WorldEngine = (() => {
  const canvas = document.getElementById('game-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  function updateRendererPixelRatio() {
    const isMulti = (typeof StateStore !== 'undefined' && StateStore.state.playerCount > 1);
    const maxDpr = isMulti ? 1.0 : 1.25;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  }
  updateRendererPixelRatio();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.BasicShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x7dd3fc);
  scene.fog = new THREE.FogExp2(0x93c5fd, 0.0095);

  const playerCameras = Array.from({ length: GameConfig.MAX_PLAYERS }, () =>
    new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 220)
  );
  const camera = playerCameras[0];

  const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 0.92);
  scene.add(hemiLight);

  // Each level context owns its own shadow-casting light (see createLevelContext).
  function createShadowLight() {
    const light = new THREE.DirectionalLight(0xfffbeb, 1.15);
    light.position.set(24, 40, 20);
    light.castShadow = true;
    light.shadow.mapSize.width = 512;
    light.shadow.mapSize.height = 512;
    light.shadow.camera.near = 2;
    light.shadow.camera.far = 110;
    const dCam = 34;
    light.shadow.camera.left = -dCam;
    light.shadow.camera.right = dCam;
    light.shadow.camera.top = dCam;
    light.shadow.camera.bottom = -dCam;
    return light;
  }

  const _hoverEdgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.04, 1.04, 1.04));
  const _hoverLineMat = new THREE.LineBasicMaterial({ color: 0xfef08a, linewidth: 2, transparent: true, opacity: 0.98 });
  const hoverBox = new THREE.LineSegments(_hoverEdgesGeo, _hoverLineMat);
  hoverBox.renderOrder = 999;
  hoverBox.visible = false;
  scene.add(hoverBox);

  const hoverFaceHighlight = new THREE.Mesh(
    new THREE.PlaneGeometry(1.02, 1.02),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  hoverFaceHighlight.visible = false;
  scene.add(hoverFaceHighlight);

  const selectedTileKeys = new Set();
  const _selOutlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.06, 1.06, 1.06));
  const _selOutlineMat = new THREE.LineBasicMaterial({ color: 0xfacc15, linewidth: 3 });
  const _selFillGeo = new THREE.BoxGeometry(1.05, 1.05, 1.05);
  const _selFillMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.34,
    depthWrite: false
  });
  const selectedOutlinesGroup = new THREE.Group();
  selectedOutlinesGroup.name = 'massSelectOutlines';
  selectedOutlinesGroup.renderOrder = 1000;
  scene.add(selectedOutlinesGroup);

  const playerSelectedTileKeys = new Map();
  const playerSelectedOutlinesGroup = new Map();
  const playerFilledSelectionGroup = new Map();

  function normalizePlayerIdForWorld(playerOrId) {
    if (typeof playerOrId === 'number' && Number.isFinite(playerOrId)) return playerOrId;
    if (playerOrId && typeof playerOrId.id === 'number') return playerOrId.id;
    return 0;
  }

  function getOrCreatePlayerSelectionSet(playerOrId) {
    const pid = normalizePlayerIdForWorld(playerOrId);
    if (!playerSelectedTileKeys.has(pid)) {
      playerSelectedTileKeys.set(pid, new Set());
    }
    return playerSelectedTileKeys.get(pid);
  }

  function getOrCreatePlayerOutlineGroup(playerOrId) {
    const pid = normalizePlayerIdForWorld(playerOrId);
    if (!playerSelectedOutlinesGroup.has(pid)) {
      const grp = new THREE.Group();
      grp.name = `massSelectOutlines_p${pid}`;
      grp.renderOrder = 1000;
      scene.add(grp);
      playerSelectedOutlinesGroup.set(pid, grp);
    }
    return playerSelectedOutlinesGroup.get(pid);
  }

  function getOrCreatePlayerFilledGroup(playerOrId) {
    const pid = normalizePlayerIdForWorld(playerOrId);
    if (!playerFilledSelectionGroup.has(pid)) {
      const grp = new THREE.Group();
      grp.name = `massSelectFilled_p${pid}`;
      grp.renderOrder = 998;
      scene.add(grp);
      playerFilledSelectionGroup.set(pid, grp);
    }
    return playerFilledSelectionGroup.get(pid);
  }

  function syncPlayerSelectionVisuals(playerOrId = 0) {
    const pid = normalizePlayerIdForWorld(playerOrId);
    const keySet = getOrCreatePlayerSelectionSet(pid);
    const outGrp = getOrCreatePlayerOutlineGroup(pid);
    const fillGrp = getOrCreatePlayerFilledGroup(pid);

    while (outGrp.children.length > 0) {
      outGrp.remove(outGrp.children[0]);
    }
    while (fillGrp.children.length > 0) {
      fillGrp.remove(fillGrp.children[0]);
    }

    for (const k of keySet) {
      const b = blocksMap.get(k);
      if (!b) continue;
      const sc = typeof b.tileScale === 'number' ? b.tileScale : 1.0;
      const rotRad = ((typeof b.rotationDeg === 'number' ? b.rotationDeg : 0) * Math.PI) / 180;

      const seg = new THREE.LineSegments(_selOutlineGeo, _selOutlineMat);
      seg.position.set(b.x, b.y, b.z);
      seg.rotation.y = rotRad;
      seg.scale.setScalar(sc);
      outGrp.add(seg);

      const fillMesh = new THREE.Mesh(_selFillGeo, _selFillMat);
      fillMesh.position.set(b.x, b.y, b.z);
      fillMesh.rotation.y = rotRad;
      fillMesh.scale.setScalar(sc);
      fillGrp.add(fillMesh);
    }

    if (pid === 0) {
      selectedTileKeys.clear();
      for (const k of keySet) selectedTileKeys.add(k);
      while (selectedOutlinesGroup.children.length > 0) {
        selectedOutlinesGroup.remove(selectedOutlinesGroup.children[0]);
      }
      for (const child of outGrp.children) {
        selectedOutlinesGroup.add(child.clone());
      }
    }
  }

  function setActiveViewerSelectionVisibility(viewerPlayerOrId = 0) {
    const activePid = normalizePlayerIdForWorld(viewerPlayerOrId);
    for (const [pid, grp] of playerSelectedOutlinesGroup.entries()) {
      if (grp) grp.visible = (pid === activePid);
    }
    for (const [pid, grp] of playerFilledSelectionGroup.entries()) {
      if (grp) grp.visible = (pid === activePid);
    }
    selectedOutlinesGroup.visible = (activePid === 0);
  }

  function syncSelectedTileOutlines(playerOrId = null) {
    if (playerOrId !== null && playerOrId !== undefined) {
      syncPlayerSelectionVisuals(playerOrId);
      return;
    }
    syncPlayerSelectionVisuals(0);
    for (const pid of playerSelectedTileKeys.keys()) {
      if (pid !== 0) syncPlayerSelectionVisuals(pid);
    }
  }

  function applyBlockTransform(entry) {
    if (!entry) return;
    const sc = typeof entry.tileScale === 'number' ? entry.tileScale : 1.0;
    // a wall stain sits on the +Z face of its cell: turn it so that face is against the wall it was placed on (once; the rotate gun still works afterwards)
    if ((entry.type === 'wall_stain' || window.TilesetEngine?.lookup?.(entry.type)?.data?.metadata?.stain === 'wall') && !(entry.rotationDeg) && !(entry.meta && entry.meta.autoFaced)) {
      for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
        if (isFullSolidAt(entry.x + dx, entry.y, entry.z + dz)) { entry.rotationDeg = Math.round(Math.atan2(dx, dz) * 180 / Math.PI + 360) % 360; break; }
      }
      entry.meta = Object.assign(entry.meta || {}, { autoFaced: true });
    }
    const rotDeg = typeof entry.rotationDeg === 'number' ? entry.rotationDeg : 0;
    const rotRad = (rotDeg * Math.PI) / 180;
    const needsIndividualMesh = Math.abs(sc - 1.0) > 0.001 || (Math.abs(rotDeg % 360) > 0.001);

    if (entry.isBatched && needsIndividualMesh) {
      entry.isBatched = false;
      markBatchDirty(entry.type);
      markNeighborsDirty(entry.x, entry.y, entry.z);
      rebuildDirtyBatches();
      if (!entry.mesh) {
        entry.mesh = createSpecialBlockMesh(entry.type, entry.facingDir, entry.meta);
        entry.mesh.position.set(entry.x, entry.y, entry.z);
        entry.mesh.castShadow = !['water', 'fire', 'spikes', 'spawn'].includes(entry.type);
        entry.mesh.receiveShadow = false;
        entry.mesh.userData.gridPos = { x: entry.x, y: entry.y, z: entry.z };
        entry.mesh.traverse(child => {
          if (child.isMesh) child.userData.gridPos = { x: entry.x, y: entry.y, z: entry.z };
        });
        worldGroup.add(entry.mesh);
      }
    }

    if (entry.mesh) {
      entry.mesh.position.set(entry.x, entry.y, entry.z);
      entry.mesh.rotation.y = rotRad;
      entry.mesh.scale.setScalar(sc);
    }
    if (entry.isBatched) {
      markBatchDirty(entry.type);
      rebuildDirtyBatches();
    }
    syncSelectedTileOutlines();
  }

  function rotateBlockByDegrees(x, y, z, deltaDeg) {
    const b = getBlock(x, y, z);
    if (!b) return null;
    if (isSurfaceBlock(b) && deltaDeg !== 0) {
      // Slopes, corners and stairs only exist in quarter turns, so every rotate step is a full 90.
      deltaDeg = Math.sign(deltaDeg) * 90;
    }
    b.rotationDeg = (((typeof b.rotationDeg === 'number' ? b.rotationDeg : 0) + deltaDeg) % 360 + 360) % 360;
    applyBlockTransform(b);
    if (b.type) {
      markBatchDirty(b.type);
      rebuildDirtyBatches();
    }
    if (b.mesh) {
      b.mesh.rotation.y = (b.rotationDeg * Math.PI) / 180;
    }
    return b;
  }

  function scaleBlockByDelta(x, y, z, deltaScale) {
    const b = getBlock(x, y, z);
    if (!b) return null;
    if (isSurfaceBlock(b)) return b; // the walkable surface assumes a full unit cell
    const cur = typeof b.tileScale === 'number' ? b.tileScale : 1.0;
    b.tileScale = Math.max(0.25, Math.min(3.0, Number((cur + deltaScale).toFixed(2))));
    applyBlockTransform(b);
    if (b.type) {
      markBatchDirty(b.type);
      rebuildDirtyBatches();
    }
    if (b.mesh) {
      b.mesh.scale.setScalar(b.tileScale);
    }
    return b;
  }

  function collectConnectedSameType(startX, startY, startZ) {
    const startBlock = getBlock(startX, startY, startZ);
    if (!startBlock) return [];
    const targetType = startBlock.type;
    const visited = new Set();
    const queue = [{ x: Math.round(startX), y: Math.round(startY), z: Math.round(startZ) }];
    const result = [];
    const dirs = [
      [1, 0, 0], [-1, 0, 0],
      [0, 1, 0], [0, -1, 0],
      [0, 0, 1], [0, 0, -1]
    ];
    while (queue.length > 0) {
      const cur = queue.shift();
      const k = blockKey(cur.x, cur.y, cur.z);
      if (visited.has(k)) continue;
      visited.add(k);
      const nb = blocksMap.get(k);
      if (!nb || nb.type !== targetType) continue;
      result.push(nb);
      for (const [dx, dy, dz] of dirs) {
        const nk = blockKey(cur.x + dx, cur.y + dy, cur.z + dz);
        if (!visited.has(nk)) {
          queue.push({ x: cur.x + dx, y: cur.y + dy, z: cur.z + dz });
        }
      }
    }
    return result;
  }

  function replaceConnectedTiles(startX, startY, startZ, newType) {
    if (!newType) return 0;
    const group = collectConnectedSameType(startX, startY, startZ);
    if (group.length === 0) return 0;
    for (const b of group) {
      setBlock(b.x, b.y, b.z, newType, true, b.facingDir, b.meta);
    }
    syncSelectedTileOutlines();
    return group.length;
  }

  function massDeleteConnectedTiles(startX, startY, startZ) {
    const group = collectConnectedSameType(startX, startY, startZ);
    if (group.length === 0) return 0;
    for (const b of group) {
      const bk = blockKey(b.x, b.y, b.z);
      selectedTileKeys.delete(bk);
      for (const s of playerSelectedTileKeys.values()) s.delete(bk);
      removeBlock(b.x, b.y, b.z, true);
    }
    syncSelectedTileOutlines();
    return group.length;
  }

  function toggleSelectTile(x, y, z, playerOrId = 0) {
    const pid = normalizePlayerIdForWorld(playerOrId);
    const keySet = getOrCreatePlayerSelectionSet(pid);
    const b = getBlock(x, y, z);
    if (!b) return { selected: false, count: keySet.size };
    const k = blockKey(b.x, b.y, b.z);
    let selected = false;
    if (keySet.has(k)) {
      keySet.delete(k);
      selected = false;
    } else {
      keySet.add(k);
      selected = true;
    }
    if (pid === 0) {
      selectedTileKeys.clear();
      for (const item of keySet) selectedTileKeys.add(item);
    }
    syncPlayerSelectionVisuals(pid);
    return { selected, count: keySet.size };
  }

  function moveBlockToPosition(fromX, fromY, fromZ, toX, toY, toZ) {
    const sx = Math.round(fromX);
    const sy = Math.round(fromY);
    const sz = Math.round(fromZ);
    let tx = Math.round(toX);
    const ty = Math.max(0, Math.round(toY));
    let tz = Math.round(toZ);
    if (sx === tx && sy === ty && sz === tz) return getBlock(sx, sy, sz);
    const srcBlock = getBlock(sx, sy, sz);
    if (!srcBlock) return null;
    if (getBlock(tx, ty, tz)) {
      const candidates = [
        [tx + 1, tz], [tx - 1, tz], [tx, tz + 1], [tx, tz - 1],
        [tx + 1, tz + 1], [tx + 1, tz - 1], [tx - 1, tz + 1], [tx - 1, tz - 1]
      ];
      const freeSpot = candidates.find(([cx, cz]) => !getBlock(cx, ty, cz) || (cx === sx && cz === sz));
      if (!freeSpot) return null;
      tx = freeSpot[0];
      tz = freeSpot[1];
      if (sx === tx && sy === ty && sz === tz) return getBlock(sx, sy, sz);
    }
    const savedType = srcBlock.type;
    const savedFacing = srcBlock.facingDir || null;
    const savedMeta = srcBlock.meta ? JSON.parse(JSON.stringify(srcBlock.meta)) : null;
    const savedRot = typeof srcBlock.rotationDeg === 'number' ? srcBlock.rotationDeg : 0;
    const savedScale = typeof srcBlock.tileScale === 'number' ? srcBlock.tileScale : 1.0;

    removeBlock(sx, sy, sz, true);
    const moved = setBlock(tx, ty, tz, savedType, true, savedFacing, savedMeta);
    if (moved) {
      moved.rotationDeg = savedRot;
      moved.tileScale = savedScale;
      applyBlockTransform(moved);
    }
    return moved;
  }

  function resetSelectedTiles(playerOrId = 0) {
    const pid = normalizePlayerIdForWorld(playerOrId);
    const keySet = getOrCreatePlayerSelectionSet(pid);
    const prevCount = keySet.size;
    keySet.clear();
    if (pid === 0) {
      selectedTileKeys.clear();
    }
    syncPlayerSelectionVisuals(pid);
    return prevCount;
  }

  function fillConnectedEmptySpace(startX, startY, startZ, newType, maxFill = 400) {
    const sx = Math.round(startX);
    const sy = Math.round(startY);
    const sz = Math.round(startZ);
    if (!newType || getBlock(sx, sy, sz)) return 0;
    const bounds = StateStore.state.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 };
    const queue = [{ x: sx, y: sy, z: sz }];
    const visited = new Set([blockKey(sx, sy, sz)]);
    let filled = 0;

    while (queue.length > 0 && filled < maxFill) {
      const cur = queue.shift();
      if (getBlock(cur.x, cur.y, cur.z)) continue;
      if (setBlock(cur.x, cur.y, cur.z, newType, true)) {
        filled++;
      }
      const neighbors = [
        { x: cur.x + 1, y: cur.y, z: cur.z },
        { x: cur.x - 1, y: cur.y, z: cur.z },
        { x: cur.x, y: cur.y, z: cur.z + 1 },
        { x: cur.x, y: cur.y, z: cur.z - 1 }
      ];
      for (const n of neighbors) {
        if (n.x < bounds.minX || n.x > bounds.maxX || n.z < bounds.minZ || n.z > bounds.maxZ) continue;
        const k = blockKey(n.x, n.y, n.z);
        if (!visited.has(k) && !getBlock(n.x, n.y, n.z)) {
          visited.add(k);
          queue.push(n);
        }
      }
    }
    if (filled > 0) rebuildDirtyBatches();
    return filled;
  }


  const _floorGridMat = new THREE.LineBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.48
  });
  let _floorGridGeo = null;
  let _floorGridKey = '';
  const editFloorGridLines = new THREE.LineSegments(new THREE.BufferGeometry(), _floorGridMat);
  editFloorGridLines.renderOrder = 950;
  editFloorGridLines.visible = false;
  scene.add(editFloorGridLines);

  function getLowestBlockLevel() {
    let minY = Infinity;
    for (const b of blocksMap.values()) {
      if (b && typeof b.y === 'number' && Number.isFinite(b.y)) {
        if (b.y < minY) minY = Math.round(b.y);
      }
    }
    if (!Number.isFinite(minY)) return 0;
    return minY;
  }

  function updateEditFloorGrid(isEditMode, mb) {
    if (!isEditMode || typeof THREE === 'undefined') {
      editFloorGridLines.visible = false;
      return;
    }
    const bounds = mb || StateStore?.state?.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 };
    const minX = Math.max(-44, Math.min(44, Math.round(bounds.minX ?? -43)));
    const maxX = Math.max(-44, Math.min(44, Math.round(bounds.maxX ?? 43)));
    const minZ = Math.max(-44, Math.min(44, Math.round(bounds.minZ ?? -43)));
    const maxZ = Math.max(-44, Math.min(44, Math.round(bounds.maxZ ?? 43)));
    const lowestBlockY = getLowestBlockLevel();
    // Each unit block at center y spans [y - 0.5, y + 0.5], so its base is at y - 0.5
    const baseY = lowestBlockY - 0.5;
    const key = `${minX},${maxX},${minZ},${maxZ}@${baseY}`;
    if (key !== _floorGridKey) {
      _floorGridKey = key;
      const positions = [];
      const y = baseY;
      // Draw cell outline squares at the base of the lowest block level
      for (let gx = minX; gx <= maxX; gx++) {
        for (let gz = minZ; gz <= maxZ; gz++) {
          const x0 = gx - 0.5, x1 = gx + 0.5;
          const z0 = gz - 0.5, z1 = gz + 0.5;
          positions.push(
            x0, y, z0, x1, y, z0,
            x1, y, z0, x1, y, z1,
            x1, y, z1, x0, y, z1,
            x0, y, z1, x0, y, z0
          );
        }
      }
      const nextGeo = new THREE.BufferGeometry();
      nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      if (_floorGridGeo) _floorGridGeo.dispose();
      _floorGridGeo = nextGeo;
      editFloorGridLines.geometry = _floorGridGeo;
    }
    editFloorGridLines.visible = true;
  }

  // ---------------------------------------------------------------------------
  // Level contexts
  // Every level owns a persistent context: its blocks, entities, instanced meshes,
  // scene group and shadow light. Players switch levels by switching context; nothing
  // is rebuilt. Modules that cache these collections rebind via onContextActivated().
  // ---------------------------------------------------------------------------
  const CONTEXT_COLLECTIONS = {
    // world
    blocksMap: () => new Map(),
    arrowTrapBlocks: () => [],
    movingBlocks: () => [],
    animals: () => [],
    traps: () => [],
    collectibles: () => [],
    projectiles: () => [],
    activeBombs: () => [],
    explosions: () => [],
    droppedItems: () => [],
    bubbles: () => [],
    // gameplay-owned, still per level
    stuckArrows: () => [],
    bulletImpactEffects: () => [],
    activeBoomerangs: () => [],
    fartGasClouds: () => [],
    fartGasShots: () => [],
    activeTripWires: () => [],
    pendingTripWireVisuals: () => new Map(),
    zipLineMeshes: () => [],
    zipPreviewLines: () => [],
    connectedZipKeysByType: () => new Map(),
    driveableCars: () => [],
    swingProps: () => [],
    slideProps: () => [],
    teleportEffects: () => []
  };

  const contexts = new Map();
  const activationListeners = [];
  let activeCtx = null;

  let blocksMap, arrowTrapBlocks, movingBlocks, animals, traps, collectibles, projectiles,
    activeBombs, explosions, droppedItems, bubbles;
  let worldGroup, instancedBatches, batchDirtySet;

  const players = [];

  function bindInternals(ctx) {
    activeCtx = ctx;
    blocksMap = ctx.blocksMap;
    arrowTrapBlocks = ctx.arrowTrapBlocks;
    movingBlocks = ctx.movingBlocks;
    animals = ctx.animals;
    traps = ctx.traps;
    collectibles = ctx.collectibles;
    projectiles = ctx.projectiles;
    activeBombs = ctx.activeBombs;
    explosions = ctx.explosions;
    droppedItems = ctx.droppedItems;
    bubbles = ctx.bubbles;
    worldGroup = ctx.worldGroup;
    instancedBatches = ctx.instancedBatches;
    batchDirtySet = ctx.batchDirtySet;
  }

  function createLevelContext(name) {
    const key = String(name || 'frontier');
    if (contexts.has(key)) return contexts.get(key);
    const ctx = {
      name: key,
      group: new THREE.Group(),
      worldGroup: new THREE.Group(),
      instancedBatches: new Map(),
      batchDirtySet: new Set(),
      dirLight: createShadowLight(),
      shadowDirty: true,
      mapCleared: false
    };
    for (const [k, make] of Object.entries(CONTEXT_COLLECTIONS)) ctx[k] = make();
    ctx.group.name = `level:${key}`;
    ctx.worldGroup.name = `level:${key}:world`;
    ctx.group.add(ctx.worldGroup);
    ctx.group.add(ctx.dirLight);
    ctx.group.visible = false;
    scene.add(ctx.group);
    contexts.set(key, ctx);
    return ctx;
  }

  function resolveContext(nameOrCtx) {
    if (nameOrCtx && typeof nameOrCtx === 'object' && nameOrCtx.group) return nameOrCtx;
    return createLevelContext(nameOrCtx || (activeCtx ? activeCtx.name : 'frontier'));
  }

  function getContext(name) { return contexts.get(String(name)) || null; }
  function hasContext(name) { return contexts.has(String(name)); }
  function listContexts() { return Array.from(contexts.values()); }
  function getActiveContext() { return activeCtx; }

  function onContextActivated(fn) {
    if (typeof fn !== 'function') return;
    activationListeners.push(fn);
    if (activeCtx) fn(activeCtx);
  }

  // Makes `nameOrCtx` the context that every rebinding module reads from and writes to.
  function activateContext(nameOrCtx) {
    const ctx = resolveContext(nameOrCtx);
    if (ctx === activeCtx) return ctx;
    bindInternals(ctx);
    for (let i = 0; i < activationListeners.length; i++) activationListeners[i](ctx);
    return ctx;
  }

  // Render-side visibility: only the viewer's level is drawn.
  function showOnlyContext(nameOrCtx) {
    const target = resolveContext(nameOrCtx);
    for (const c of contexts.values()) c.group.visible = (c === target);
    if (target.shadowDirty) {
      renderer.shadowMap.needsUpdate = true;
      target.shadowDirty = false;
    }
    return target;
  }

  function getPlayerContext(p) {
    if (!p) return activeCtx;
    return contexts.get(p.roomName || 'frontier') || activeCtx;
  }

  // Switches a player to another level by reparenting its visuals; nothing is rebuilt.
  function movePlayerToContext(p, nameOrCtx) {
    if (!p) return null;
    const ctx = resolveContext(nameOrCtx);
    p.roomName = ctx.name;
    const attach = (obj) => {
      if (!obj) return;
      if (obj.parent !== ctx.group) ctx.group.add(obj);
    };
    attach(p.rig?.root);
    attach(p.trajectoryVis?.line);
    attach(p.trajectoryVis?.marker);
    return ctx;
  }

  function disposeContext(nameOrCtx) {
    const ctx = (nameOrCtx && typeof nameOrCtx === 'object') ? nameOrCtx : contexts.get(String(nameOrCtx));
    if (!ctx) return false;
    if (ctx === activeCtx) {
      const other = Array.from(contexts.values()).find(c => c !== ctx) || createLevelContext(ctx.name + '_tmp');
      activateContext(other);
    }
    for (const im of ctx.instancedBatches.values()) im.dispose?.();
    ctx.dirLight.shadow?.dispose?.();
    scene.remove(ctx.group);
    contexts.delete(ctx.name);
    return true;
  }

  function disposeAllContexts(exceptName = null) {
    for (const ctx of Array.from(contexts.values())) {
      if (exceptName && ctx.name === exceptName) continue;
      disposeContext(ctx);
    }
  }

  bindInternals(createLevelContext('frontier'));
  activeCtx.group.visible = true;

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const MAX_INSTANCES_PER_TYPE = 8000;
  const SIMPLE_BATCH_TYPES = new Set([
    'grass', 'dirt', 'ice', 'mud', 'stone', 'building',
    'wood', 'leaves', 'ladder', 'water', 'crate', 'bin', 'iron', 'lava',
    'glass_clear', 'glass_red', 'glass_blue', 'glass_green',
    'glass_yellow', 'glass_purple', 'glass_orange', 'glass_pink'
  ]);

  const materialCache = new Map();
  const dummyObj = new THREE.Object3D();

  function getEffectiveTileDef(type) {
    const baseDef = GameConfig.BLOCK_DEFS[type] || GameConfig.BLOCK_DEFS.stone || {};
    const extData = (typeof window !== 'undefined' && window.TilesetEngine && typeof window.TilesetEngine.lookup === 'function')
      ? window.TilesetEngine.lookup(type)?.data
      : null;
    if (!extData) return baseDef;
    const merged = Object.assign({}, baseDef, extData);
    if (extData.color !== undefined) merged.color = extData.color;
    else if (typeof extData.hex === 'string' && extData.hex.startsWith('#')) {
      const parsed = parseInt(extData.hex.slice(1), 16);
      if (!Number.isNaN(parsed)) merged.color = parsed;
    }
    return merged;
  }

  function getCachedBlockMaterial(type) {
    if (materialCache.has(type)) return materialCache.get(type);
    const def = getEffectiveTileDef(type);
    let mat;
    if (type === 'water') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, transparent: true, opacity: 0.65
      });
    } else if (def?.glass || /^glass_/.test(type)) {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, transparent: true, opacity: 0.42, depthWrite: false
      });
    } else if (type === 'ice') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x0c4a6e, emissiveIntensity: 0.18
      });
    } else if (type === 'fire' || type === 'lava') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: type === 'fire' ? 0xea580c : 0xb91c1c, emissiveIntensity: 0.85
      });
    } else if (type === 'spawn') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x059669, emissiveIntensity: 0.65, transparent: true, opacity: 0.85
      });
    } else if (type === 'jump_tile') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x7e22ce, emissiveIntensity: 0.45
      });
    } else if (type === 'sticky_tile') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x4d7c0f, emissiveIntensity: 0.35
      });
    } else if (type === 'teleport_tile') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x0891b2, emissiveIntensity: 0.55, transparent: true, opacity: 0.88
      });
    } else if (type === 'teleportA') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x0891b2, emissiveIntensity: 0.55, transparent: true, opacity: 0.88
      });
    } else if (type === 'teleportB') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x059669, emissiveIntensity: 0.55, transparent: true, opacity: 0.88
      });
    } else if (type === 'teleportC') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0xd97706, emissiveIntensity: 0.55, transparent: true, opacity: 0.88
      });
    } else if (type === 'teleportD') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x7e22ce, emissiveIntensity: 0.55, transparent: true, opacity: 0.88
      });
    } else if (type === 'teleportE') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0xe11d48, emissiveIntensity: 0.55, transparent: true, opacity: 0.88
      });
    } else if (/^zip[1-8]$/.test(type)) {
      mat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    } else if (type === 'moving_lr') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x0369a1, emissiveIntensity: 0.45
      });
    } else if (type === 'moving_ud') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x0f766e, emissiveIntensity: 0.45
      });
    } else if (type === 'moving_rot') {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0xc2410c, emissiveIntensity: 0.5
      });
    } else if (['bamboo_stalk', 'short_grass', 'tall_grass', 'scenery_pot', 'scenery_vase', 'scenery_sign', 'scenery_crate', 'scenery_chest'].includes(type)) {
      mat = new THREE.MeshLambertMaterial({
        color: def.color, emissive: 0x0f172a, emissiveIntensity: 0.15
      });
    } else {
      mat = new THREE.MeshLambertMaterial({ color: def.color });
    }
    materialCache.set(type, mat);
    return mat;
  }

  // ---------------------------------------------------------------- merge mode (static terrain -> few big quads, per 16^3 chunk)
  // Plain opaque cubes are greedily merged by ChunkMesh (js/chunkmesh.js); placing / breaking a tile re-meshes only the chunks it touches.
  const MERGE_TYPES = new Set(['grass', 'dirt', 'mud', 'stone', 'building', 'wood', 'iron']);
  let mergeEnabled = false;
  const isMergeable = (b) => mergeEnabled && b && b.isBatched && MERGE_TYPES.has(b.type) && !texturedCube(b.type) && !(b.rotationDeg) && (b.tileScale == null || b.tileScale === 1);
  function markChunkDirty(x, y, z) {
    if (!mergeEnabled || !window.ChunkMesh) return;
    const S = ChunkMesh.SIZE, cs = activeCtx.chunkDirty = activeCtx.chunkDirty || new Set();
    for (const [dx, dy, dz] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) cs.add(ChunkMesh.chunkKey(x + dx, y + dy, z + dz));
    for (const t of MERGE_TYPES) batchDirtySet.add(t);
  }
  function clearChunkMeshes(ctx) {
    ctx = ctx || activeCtx; if (!ctx.chunks) return;
    for (const m of ctx.chunks.values()) { if (m.parent) m.parent.remove(m); m.geometry.dispose(); }
    ctx.chunks.clear(); if (ctx.chunkDirty) ctx.chunkDirty.clear();
  }
  function rebuildChunks() {
    const ctx = activeCtx, chunks = ctx.chunks = ctx.chunks || new Map();
    if (!mergeEnabled || !window.ChunkMesh) { if (chunks.size) clearChunkMeshes(ctx); return; }
    let dirty = ctx.chunkDirty; const all = ctx.chunkAll || !dirty || dirty.size === 0; ctx.chunkAll = false;
    const byChunk = new Map();   // chunkKey -> type -> [cells]
    for (const b of blocksMap.values()) {
      if (!isMergeable(b)) continue;
      const ck = ChunkMesh.chunkKey(b.x, b.y, b.z); if (!all && !dirty.has(ck)) continue;
      let t = byChunk.get(ck); if (!t) byChunk.set(ck, t = new Map());
      let l = t.get(b.type); if (!l) t.set(b.type, l = []); l.push([b.x, b.y, b.z]);
    }
    const opaque = (x, y, z) => { const n = blocksMap.get(x + ',' + y + ',' + z); return !!(n && n.isBatched && MERGE_TYPES.has(n.type)); };
    // drop the meshes of every chunk being re-meshed (they are rebuilt below if they still hold tiles)
    for (const [k, m] of Array.from(chunks.entries())) { const ck = k.slice(0, k.lastIndexOf('|')); if (all || dirty.has(ck)) { if (m.parent) m.parent.remove(m); m.geometry.dispose(); chunks.delete(k); } }
    for (const [ck, types] of byChunk) for (const [type, cells] of types) {
      const r = ChunkMesh.mesh(cells, opaque); if (!r.tris) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(r.positions, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(r.normals, 3)); g.setIndex(r.indices);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, getCachedBlockMaterial(type)); m.castShadow = false; m.receiveShadow = ['grass', 'dirt', 'mud', 'stone', 'building'].includes(type);
      m.userData.merged = true; m.userData.chunkType = type; worldGroup.add(m); chunks.set(ck + '|' + type, m);
    }
    if (dirty) dirty.clear();
  }
  // true: static terrain is drawn as merged chunk meshes (play mode); false: one instanced cube per tile (editing, picking per cube)
  function setMergeMode(on) {
    on = !!on && !!window.ChunkMesh; if (on === mergeEnabled) return;
    mergeEnabled = on;
    for (const ctx of contexts.values()) { ctx.chunkAll = true; for (const t of MERGE_TYPES) ctx.batchDirtySet.add(t); }
  }
  // triangles the merged terrain WOULD use in play (edit-mode budget meter); everything else keeps its normal cost
  function mergedEstimate() {
    if (!window.ChunkMesh) return null;
    const was = mergeEnabled; mergeEnabled = true; let merged = 0, saved = 0;
    try {
      const byChunk = new Map();
      for (const b of blocksMap.values()) {
        if (!isMergeable(b)) continue;
        const k = ChunkMesh.chunkKey(b.x, b.y, b.z) + '|' + b.type; let l = byChunk.get(k); if (!l) byChunk.set(k, l = []); l.push([b.x, b.y, b.z]);
      }
      const opaque = (x, y, z) => { const n = blocksMap.get(x + ',' + y + ',' + z); return !!(n && n.isBatched && MERGE_TYPES.has(n.type)); };
      for (const cells of byChunk.values()) { merged += ChunkMesh.mesh(cells, opaque).tris; saved += cells.length * 12; }
    } finally { mergeEnabled = was; }
    return { merged, instanced: saved };
  }
  const mergeStats = () => { let tris = 0, n = 0; if (activeCtx.chunks) for (const m of activeCtx.chunks.values()) { n++; tris += m.geometry.index.count / 3; } return { enabled: mergeEnabled, chunks: n, tris }; };

  function getOrCreateInstancedBatch(type) {
    if (instancedBatches.has(type)) return instancedBatches.get(type);
    const look = texturedCube(type);
    const im = new THREE.InstancedMesh(look ? look.geo : unitBoxGeo, look ? look.mat : getCachedBlockMaterial(type), MAX_INSTANCES_PER_TYPE);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = false;
    im.receiveShadow = ['grass', 'dirt', 'ice', 'mud', 'stone', 'building'].includes(type);
    im.userData.batchType = type;
    im.userData.indexToBlock = [];
    im.count = 0;
    worldGroup.add(im);
    instancedBatches.set(type, im);
    return im;
  }

  // Textures. A level can switch them all off (level property "textures"). A plain textured cube stays in the fast instanced batch with its
  // texture; only odd shaped textured tiles are drawn piece by piece.
  const texturesOn = () => window.LevelProps?.get?.().textures !== false;
  const hasTexPart = (q) => !!(q && ((q.tex && (q.tex.lib || q.tex.png)) || (q.prim && q.prim.tex && (q.prim.tex.lib || q.prim.tex.png))));
  const tileHasTexture = (type) => { const d = window.TilesetEngine?.lookup?.(type)?.data; return !!(d && Array.isArray(d.parts) && d.parts.some(hasTexPart)); };
  const lookCache = new Map();
  function texturedCube(type) {   // { geo, mat } when the whole tile is one full size textured box, else null
    if (!texturesOn() || !SIMPLE_BATCH_TYPES.has(type) || !window.CharRig?.buildPrimsGroup) return null;
    if (lookCache.has(type)) return lookCache.get(type);
    let look = null;
    try {
      const parts = window.TilesetEngine?.lookup?.(type)?.data?.parts, q = parts && parts.length === 1 ? parts[0] : null;
      const full = q && (q.shape || 'box') === 'box' && !q.prim && ['x', 'y', 'z'].every(k => Math.abs((Number(q[k]) || 1) - 1) < 0.01) && ['px', 'py', 'pz', 'rx', 'ry', 'rz'].every(k => !Number(q[k]));
      if (full && hasTexPart(q)) {
        const col = '#' + ((Number(q.color) || 0) >>> 0 & 0xffffff).toString(16).padStart(6, '0');
        const m = window.CharRig.buildPrimsGroup([{ id: 'tb', type: 'box', pos: [0, 0, 0], rot: [0, 0, 0], size: [1, 1, 1], color: col, tex: q.tex }], {}).children[0];
        if (m && m.geometry && m.material) look = { geo: m.geometry, mat: m.material };
      }
    } catch (e) { console.warn('textured batch', type, e); }
    lookCache.set(type, look); return look;
  }
  const tileTextured = (type) => texturesOn() && tileHasTexture(type) && !texturedCube(type);   // true = needs its own mesh
  function markBatchDirty(type) {
    if (SIMPLE_BATCH_TYPES.has(type)) {
      batchDirtySet.add(type);
    }
  }

  function markNeighborsDirty(x, y, z) {
    const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (let i = 0; i < 6; i++) {
      const nb = blocksMap.get(`${x + dirs[i][0]},${y + dirs[i][1]},${z + dirs[i][2]}`);
      if (nb && nb.isBatched) batchDirtySet.add(nb.type);
    }
  }

  function isBlockOccluded(x, y, z) {
    const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (let i = 0; i < 6; i++) {
      const nb = blocksMap.get(`${x + dirs[i][0]},${y + dirs[i][1]},${z + dirs[i][2]}`);
      if (!nb || nb.type === 'water' || nb.type === 'spawn' || nb.type === 'fire' || nb.type === 'spikes') {
        return false;
      }
    }
    return true;
  }

  const tileSigs = new Map();
  let drawnWithTextures = true;
  const tileSig = (type) => { const d = window.TilesetEngine?.lookup?.(type)?.data; return d ? JSON.stringify([d.color, d.parts, d.dimensions3d, d.metadata && d.metadata.animation, texturesOn()]) : ''; };
  // Placed tiles that are drawn individually (not instanced) are rebuilt when their tile was edited in the studio.
  function rebuildEditedTileMeshes() {
    const types = new Set();
    for (const ctx of contexts.values()) for (const b of ctx.blocksMap.values()) if (b && b.mesh && !b.isBatched) types.add(b.type);
    const changed = new Set();
    const switched = drawnWithTextures !== texturesOn(); drawnWithTextures = texturesOn();
    for (const t of types) { const sig = tileSig(t); if ((tileSigs.has(t) && tileSigs.get(t) !== sig) || (switched && tileHasTexture(t))) changed.add(t); tileSigs.set(t, sig); }
    if (!changed.size) return;
    const prevCtx = activeCtx;
    for (const ctx of contexts.values()) {
      bindInternals(ctx);
      for (const b of ctx.blocksMap.values()) {
        if (!b || !b.mesh || b.isBatched || b.motion || !changed.has(b.type)) continue;
        const old = b.mesh;
        const mesh = createSpecialBlockMesh(b.type, b.facingDir, b.meta);
        mesh.position.copy(old.position); mesh.rotation.copy(old.rotation); mesh.scale.copy(old.scale);
        mesh.castShadow = old.castShadow; mesh.receiveShadow = false;
        mesh.userData.gridPos = { x: b.x, y: b.y, z: b.z };
        mesh.traverse(child => { if (child.isMesh) child.userData.gridPos = { x: b.x, y: b.y, z: b.z }; });
        old.traverse(child => { if (child.isMesh && child.geometry) child.geometry.dispose(); });
        worldGroup.remove(old); worldGroup.add(mesh);
        b.mesh = mesh;
      }
    }
    if (activeCtx !== prevCtx) bindInternals(prevCtx);
  }

  // After a tile was edited or textures were switched on / off: put every placed block back on the right drawing path - BOTH ways
  // (a tile whose texture was removed returns to the fast batch at once).
  function redrawTextureTiles() {
    const prevCtx = activeCtx;
    for (const ctx of contexts.values()) {
      bindInternals(ctx);
      for (const b of ctx.blocksMap.values()) {
        if (!b || !SIMPLE_BATCH_TYPES.has(b.type) || b.motion) continue;
        const own = tileTextured(b.type) || Math.abs((b.rotationDeg || 0) % 360) > 0.001 || Math.abs((b.tileScale ?? 1) - 1) > 0.001;
        if (own === !b.isBatched) continue;
        if (b.mesh) { b.mesh.traverse(c => { if (c.isMesh && c.geometry && c.geometry !== unitBoxGeo) c.geometry.dispose(); }); worldGroup.remove(b.mesh); b.mesh = null; }
        b.isBatched = !own;
        if (own) {
          const mesh = createSpecialBlockMesh(b.type, b.facingDir, b.meta);
          mesh.position.set(b.x, b.y, b.z); mesh.rotation.y = ((b.rotationDeg || 0) * Math.PI) / 180;
          if (typeof b.tileScale === 'number') mesh.scale.setScalar(b.tileScale);
          mesh.receiveShadow = false; mesh.userData.gridPos = { x: b.x, y: b.y, z: b.z };
          mesh.traverse(child => { if (child.isMesh) child.userData.gridPos = { x: b.x, y: b.y, z: b.z }; });
          worldGroup.add(mesh); b.mesh = mesh;
        } else getOrCreateInstancedBatch(b.type);
        markBatchDirty(b.type); markChunkDirty(b.x, b.y, b.z);
      }
      ctx.chunkAll = true;
      for (const [type, im] of ctx.instancedBatches.entries()) {
        const look = texturedCube(type);
        im.geometry = look ? look.geo : unitBoxGeo; im.material = look ? look.mat : getCachedBlockMaterial(type);
        ctx.batchDirtySet.add(type);
      }
      for (const t of MERGE_TYPES) ctx.batchDirtySet.add(t);
    }
    if (activeCtx !== prevCtx) bindInternals(prevCtx);
  }

  function refreshTilesetOverride() {
    materialCache.clear(); lookCache.clear();
    try { rebuildEditedTileMeshes(); } catch (e) { console.warn('tile refresh', e); }
    try { redrawTextureTiles(); } catch (e) { console.warn('tile texture refresh', e); }
    for (const ctx of contexts.values()) {
      for (const [bType, im] of ctx.instancedBatches.entries()) {
        const def = getEffectiveTileDef(bType);
        if (im && im.material && def && typeof def.color === 'number' && im.material.color && !texturedCube(bType)) {
          im.material.color.setHex(def.color);
          im.material.needsUpdate = true;
        }
        ctx.batchDirtySet.add(bType);
      }
    }
    rebuildDirtyBatches();
  }

  // Rebuilds the dirty instanced batches of every level, so a level edited while active is
  // up to date whenever it is next drawn.
  function rebuildDirtyBatches() {
    const prev = activeCtx;
    for (const ctx of contexts.values()) {
      if (ctx.batchDirtySet.size === 0) continue;
      bindInternals(ctx);
      rebuildDirtyBatchesForActive();
    }
    if (activeCtx !== prev) bindInternals(prev);
  }

  function rebuildDirtyBatchesForActive() {
    if (batchDirtySet.size === 0) return;
    for (const type of batchDirtySet) {
      const im = instancedBatches.get(type);
      if (!im) continue;
      let count = 0;
      im.userData.indexToBlock.length = 0;

      for (const b of blocksMap.values()) {
        if (b.type !== type || !b.isBatched) continue;
        if (isMergeable(b)) continue;
        if (type !== 'water' && isBlockOccluded(b.x, b.y, b.z)) continue;
        if (count >= MAX_INSTANCES_PER_TYPE) break;
        const rotDeg = typeof b.rotationDeg === 'number' ? b.rotationDeg : 0;
        const sc = typeof b.tileScale === 'number' ? b.tileScale : 1.0;
        dummyObj.position.set(b.x, b.y, b.z);
        dummyObj.rotation.set(0, (rotDeg * Math.PI) / 180, 0);
        dummyObj.scale.setScalar(sc);
        dummyObj.updateMatrix();
        im.setMatrixAt(count, dummyObj.matrix);
        im.userData.indexToBlock[count] = b;
        count++;
      }
      dummyObj.rotation.set(0, 0, 0);
      dummyObj.scale.setScalar(1);
      im.count = count;
      im.instanceMatrix.needsUpdate = true;
    }
    batchDirtySet.clear();
    rebuildChunks();
    activeCtx.shadowDirty = true;
  }

  const sharedSpecialGeo = {
    spikeBase: new THREE.BoxGeometry(0.94, 0.12, 0.94),
    spikeCone: new THREE.ConeGeometry(0.11, 0.58, 4),
    embers: new THREE.BoxGeometry(0.92, 0.14, 0.92),
    flame: new THREE.ConeGeometry(0.24, 0.68, 5),
    spawnPad: new THREE.CylinderGeometry(0.44, 0.48, 0.14, 12),
    spawnRing: new THREE.TorusGeometry(0.32, 0.04, 6, 14),
    nozzle: new THREE.BoxGeometry(0.42, 0.42, 0.24),
    warningBand: new THREE.BoxGeometry(1.02, 0.14, 1.02)
  };
  const sharedSpecialMat = {
    spikeBase: new THREE.MeshLambertMaterial({ color: 0x334155 }),
    spikeCone: new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }),
    embers: new THREE.MeshLambertMaterial({ color: 0x7c2d12, emissive: 0xea580c, emissiveIntensity: 0.7 }),
    flame1: new THREE.MeshBasicMaterial({ color: 0xf97316 }),
    flame2: new THREE.MeshBasicMaterial({ color: 0xfacc15 }),
    spawnRing: new THREE.MeshBasicMaterial({ color: 0x6ee7b7 }),
    nozzle: new THREE.MeshLambertMaterial({ color: 0x0f172a }),
    warningBand: new THREE.MeshBasicMaterial({ color: 0xf43f5e })
  };

  const portalLabelTexCache = new Map();
  function getPortalNumberTexture(numStr, role = 'start') {
    const key = `${numStr}_${role}`;
    if (portalLabelTexCache.has(key)) return portalLabelTexCache.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 128, 128);
    ctx.beginPath();
    ctx.arc(64, 64, 50, 0, Math.PI * 2);
    ctx.fillStyle = role === 'end' ? 'rgba(14, 116, 144, 0.88)' : 'rgba(21, 94, 117, 0.88)';
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = role === 'end' ? '#facc15' : '#67e8f9';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(numStr), 64, 67);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    portalLabelTexCache.set(key, tex);
    return tex;
  }

  function createSpecialBlockMesh(type, facingDir = null, extraMeta = null) {
    tileSigs.set(type, tileSig(type));
    if (type === 'spikes') {
      const group = new THREE.Group();
      const base = new THREE.Mesh(sharedSpecialGeo.spikeBase, sharedSpecialMat.spikeBase);
      base.position.y = -0.44;
      group.add(base);
      const offsets = [[-0.25, -0.25], [0.25, -0.25], [0, 0], [-0.25, 0.25], [0.25, 0.25]];
      for (const [ox, oz] of offsets) {
        const s = new THREE.Mesh(sharedSpecialGeo.spikeCone, sharedSpecialMat.spikeCone);
        s.position.set(ox, -0.12, oz);
        group.add(s);
      }
      return group;
    }

    if (type === 'fire') {
      const group = new THREE.Group();
      const embers = new THREE.Mesh(sharedSpecialGeo.embers, sharedSpecialMat.embers);
      embers.position.y = -0.43;
      group.add(embers);
      const f1 = new THREE.Mesh(sharedSpecialGeo.flame, sharedSpecialMat.flame1);
      f1.position.set(-0.15, -0.08, -0.1);
      const f2 = new THREE.Mesh(sharedSpecialGeo.flame, sharedSpecialMat.flame2);
      f2.scale.set(0.8, 0.85, 0.8);
      f2.position.set(0.16, -0.12, 0.12);
      group.add(f1, f2);
      group.userData.flames = [f1, f2];
      return group;
    }

    if (type === 'spawn') {
      const group = new THREE.Group();
      const pad = new THREE.Mesh(sharedSpecialGeo.spawnPad, getCachedBlockMaterial('spawn'));
      pad.position.y = -0.43;
      const ring = new THREE.Mesh(sharedSpecialGeo.spawnRing, sharedSpecialMat.spawnRing);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -0.34;
      group.add(pad, ring);
      return group;
    }

    if (type === 'jump_tile') {
      const group = new THREE.Group();
      const base = new THREE.Mesh(unitBoxGeo, getCachedBlockMaterial('jump_tile'));
      group.add(base);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.22, 0.38, 24),
        new THREE.MeshBasicMaterial({ color: 0xf3e8ff, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.51;
      group.add(ring);
      return group;
    }

    if (type === 'sticky_tile') {
      const group = new THREE.Group();
      const base = new THREE.Mesh(unitBoxGeo, getCachedBlockMaterial('sticky_tile'));
      group.add(base);
      const blob = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.36, 0.08, 18),
        new THREE.MeshBasicMaterial({ color: 0xd9f99d, transparent: true, opacity: 0.75 })
      );
      blob.position.y = 0.52;
      group.add(blob);
      return group;
    }

    if (type === 'teleport_tile' || ['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE'].includes(type)) {
      const letterMap = { teleportA: 'A', teleportB: 'B', teleportC: 'C', teleportD: 'D', teleportE: 'E' };
      const ringColors = {
        teleportA: 0x67e8f9,
        teleportB: 0x6ee7b7,
        teleportC: 0xfcd34d,
        teleportD: 0xd8b4fe,
        teleportE: 0xfda4af
      };
      const labelText = letterMap[type] ?? (extraMeta?.portalNumber ?? 1);
      const portalRole = letterMap[type] ? 'letter' : (extraMeta?.portalRole || 'start');
      const group = new THREE.Group();
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.48, 0.08, 24),
        getCachedBlockMaterial(type)
      );
      pad.position.y = -0.44;
      const circle = new THREE.Mesh(
        new THREE.RingGeometry(0.30, 0.42, 28),
        new THREE.MeshBasicMaterial({
          color: ringColors[type] ?? (portalRole === 'end' ? 0xfacc15 : 0x67e8f9),
          side: THREE.DoubleSide
        })
      );
      circle.rotation.x = -Math.PI / 2;
      circle.position.y = -0.38;
      const badge = new THREE.Mesh(
        new THREE.PlaneGeometry(0.56, 0.56),
        new THREE.MeshBasicMaterial({
          map: getPortalNumberTexture(labelText, portalRole),
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false
        })
      );
      badge.rotation.x = -Math.PI / 2;
      badge.position.y = -0.37;
      group.add(pad, circle, badge);
      return group;
    }

    if (type === 'moving_lr') {
      const lenX = extraMeta?.sizeX || 2.6;
      const thickY = extraMeta?.sizeY || 0.45;
      const widZ = extraMeta?.sizeZ || 1.4;
      const group = new THREE.Group();
      const deck = new THREE.Mesh(new THREE.BoxGeometry(lenX, thickY, widZ), getCachedBlockMaterial(type));
      deck.position.y = -0.5 + thickY * 0.5;
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(lenX + 0.06, 0.1, widZ + 0.06),
        new THREE.MeshLambertMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.35 })
      );
      trim.position.y = -0.5 + thickY;
      group.add(deck, trim);
      return group;
    }

    if (type === 'moving_ud') {
      const lenX = extraMeta?.sizeX || 1.8;
      const thickY = extraMeta?.sizeY || 0.4;
      const widZ = extraMeta?.sizeZ || 1.8;
      const group = new THREE.Group();
      const deck = new THREE.Mesh(new THREE.BoxGeometry(lenX, thickY, widZ), getCachedBlockMaterial(type));
      deck.position.y = -0.5 + thickY * 0.5;
      const railTrim = new THREE.Mesh(
        new THREE.BoxGeometry(lenX + 0.08, 0.12, widZ + 0.08),
        new THREE.MeshLambertMaterial({ color: 0x5eead4, emissive: 0x0d9488, emissiveIntensity: 0.35 })
      );
      railTrim.position.y = -0.5 + thickY;
      group.add(deck, railTrim);
      return group;
    }

    if (type === 'moving_rot') {
      const barLen = extraMeta?.barLength || 6.4;
      const barThickY = extraMeta?.barHeight || 0.65;
      const barThickZ = extraMeta?.barThickness || 0.75;
      const group = new THREE.Group();
      const hub = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.55, barThickY + 0.2, 16),
        new THREE.MeshLambertMaterial({ color: 0x334155, emissive: 0x475569, emissiveIntensity: 0.3 })
      );
      hub.position.y = -0.5 + (barThickY + 0.2) * 0.5;
      const arm = new THREE.Mesh(
        new THREE.BoxGeometry(barLen, barThickY, barThickZ),
        getCachedBlockMaterial(type)
      );
      arm.position.y = -0.5 + barThickY * 0.5;
      group.add(hub, arm);
      return group;
    }

    if (type === 'bamboo_stalk') {
      const group = new THREE.Group();
      const stalkMat = new THREE.MeshLambertMaterial({ color: 0x22c55e });
      const nodeMat = new THREE.MeshLambertMaterial({ color: 0x15803d });
      const leafMat = new THREE.MeshLambertMaterial({ color: 0x4ade80 });
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.45, 10), stalkMat);
      stalk.position.y = 0.22;
      group.add(stalk);
      for (const ny of [-0.15, 0.25, 0.65]) {
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 10), nodeMat);
        ring.position.y = ny;
        group.add(ring);
      }
      const leaf1 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.12), leafMat);
      leaf1.position.set(0.18, 0.45, 0);
      leaf1.rotation.z = 0.35;
      const leaf2 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.12), leafMat);
      leaf2.position.set(-0.16, 0.72, 0.05);
      leaf2.rotation.z = -0.35;
      group.add(leaf1, leaf2);
      return group;
    }

    if (type === 'short_grass' || type === 'tall_grass') {
      const isTall = type === 'tall_grass';
      const group = new THREE.Group();
      const bladeH = isTall ? 1.88 : 0.54;
      const baseY = isTall ? 0.42 : -0.24;
      const bladeMat = new THREE.MeshLambertMaterial({ color: isTall ? 0x4ade80 : 0x22c55e });
      const tipMat = new THREE.MeshLambertMaterial({ color: isTall ? 0x86efac : 0x4ade80 });
      const offsets = [
        [-0.22, 0, -0.14, 0.16],
        [0.20,  1, -0.16, -0.18],
        [0.02,  0,  0.20, 0.12],
        [-0.14, 1,  0.16, -0.14],
        [0.24,  0,  0.10, 0.20],
        [-0.24, 1,  0.02, -0.16],
        [0.08,  1, -0.22, 0.14],
        [0.00,  0, -0.02, -0.08]
      ];
      const grassBlades = [];
      offsets.forEach(([bx, matIdx, bz, tilt], idx) => {
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.085, bladeH, 0.045),
          matIdx === 0 ? bladeMat : tipMat
        );
        blade.position.set(bx, baseY, bz);
        blade.rotation.z = tilt;
        blade.rotation.x = tilt * 0.5;
        blade.castShadow = isTall;
        group.add(blade);
        grassBlades.push({
          mesh: blade,
          baseRotX: blade.rotation.x,
          baseRotZ: blade.rotation.z,
          phase: idx * 0.85
        });
      });
      group.userData.grassBlades = grassBlades;
      return group;
    }

    if (type === 'scenery_pot') {
      const group = new THREE.Group();
      const potMat = new THREE.MeshLambertMaterial({ color: 0xc2410c });
      const rimMat = new THREE.MeshLambertMaterial({ color: 0x9a3412 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.24, 0.56, 14), potMat);
      body.position.y = -0.22;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.40, 0.10, 14), rimMat);
      rim.position.y = 0.08;
      group.add(body, rim);
      return group;
    }

    if (type === 'scenery_vase') {
      const group = new THREE.Group();
      const vaseMat = new THREE.MeshLambertMaterial({ color: 0x0284c7 });
      const trimMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
      const baseBulb = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.22, 0.48, 16), vaseMat);
      baseBulb.position.y = -0.24;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 0.34, 16), trimMat);
      neck.position.y = 0.15;
      const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.14, 0.08, 16), vaseMat);
      lip.position.y = 0.34;
      group.add(baseBulb, neck, lip);
      return group;
    }

    if (type === 'scenery_sign') {
      const group = new THREE.Group();
      const postMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
      const boardMat = new THREE.MeshLambertMaterial({ color: 0xd97706 });
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.85, 8), postMat);
      post.position.y = -0.08;
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.09), boardMat);
      board.position.y = 0.18;
      group.add(post, board);
      return group;
    }

    if (type === 'scenery_crate') {
      const group = new THREE.Group();
      const crateMat = new THREE.MeshLambertMaterial({ color: 0xd97706 });
      const braceMat = new THREE.MeshLambertMaterial({ color: 0x92400e });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.74, 0.74), crateMat);
      box.position.y = -0.13;
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.12, 0.78), braceMat);
      band.position.y = -0.13;
      group.add(box, band);
      return group;
    }

        if (type === 'bed') {
      const group = new THREE.Group();
      const frameMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
      const mattressMat = new THREE.MeshLambertMaterial({ color: 0x3b82f6 });
      const pillowMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });

      // Long bed along local Z (length = 1.72, width = 0.92)
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.14, 1.72), frameMat);
      frame.position.set(0, -0.22, 0);
      group.add(frame);

      const mattress = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.14, 1.60), mattressMat);
      mattress.position.set(0, -0.10, 0);
      group.add(mattress);

      const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.08, 0.30), pillowMat);
      pillow.position.set(0, -0.01, -0.56);
      group.add(pillow);

      const headboard = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.54, 0.10), frameMat);
      headboard.position.set(0, -0.03, -0.81);
      group.add(headboard);

      const legOffsets = [[-0.40, -0.78], [0.40, -0.78], [-0.40, 0.78], [0.40, 0.78]];
      for (const [lx, lz] of legOffsets) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.08), frameMat);
        leg.position.set(lx, -0.38, lz);
        group.add(leg);
      }
      if (facingDir && (Math.abs(facingDir.x || 0) > 0.01 || Math.abs(facingDir.z || 0) > 0.01)) {
        group.rotation.y = Math.atan2(facingDir.x || 0, facingDir.z || 1);
      }
      group.userData.bedLength = 1.72;
      group.userData.bedWidth = 0.92;
      return group;
    }

    if (type === 'door' || type === 'simple_door' || type === 'locked_door') {
      const isSimple = type === 'simple_door';
      const isLocked = type === 'locked_door';
      const group = new THREE.Group();
      const frameMat = new THREE.MeshLambertMaterial({ color: isSimple ? 0x1d4ed8 : 0x5c2d0c });
      const leafMat = new THREE.MeshLambertMaterial({ color: isSimple ? 0x2563eb : 0xb45309 });
      const trimMat = new THREE.MeshLambertMaterial({ color: isSimple ? 0x93c5fd : 0xf59e0b });

      const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.95, 0.24), frameMat);
      leftPost.position.set(-0.43, 0.47, 0);
      const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.95, 0.24), frameMat);
      rightPost.position.set(0.43, 0.47, 0);
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.14, 0.26), frameMat);
      lintel.position.set(0, 1.40, 0);
      group.add(leftPost, rightPost, lintel);

      const hingeGroup = new THREE.Group();
      hingeGroup.position.set(-0.36, -0.45, 0);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.80, 0.10), leafMat);
      leaf.position.set(0.36, 0.90, 0);
      leaf.castShadow = true;
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.22), trimMat);
      handle.position.set(0.60, 0.85, 0);
      hingeGroup.add(leaf, handle);
      if (isLocked) {   // a brass key plate on the leaf (both faces) marks it as a locked door
        const keyMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
        for (const zz of [0.07, -0.07]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.03, 6, 12), keyMat); ring.position.set(0.36, 1.12, zz);
          const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, 0.03), keyMat); shaft.position.set(0.36, 0.86, zz);
          const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.03), keyMat); tooth.position.set(0.41, 0.76, zz);
          hingeGroup.add(ring, shaft, tooth);
        }
        leaf.material = new THREE.MeshLambertMaterial({ color: 0x6b7280 });
      }
      group.add(hingeGroup);

      group.userData.doorHinge = hingeGroup;
      group.userData.doorLeaf = leaf;
      const isInitiallyOpen = !!(extraMeta && extraMeta.isOpen);
      hingeGroup.rotation.y = isInitiallyOpen ? (-Math.PI * 0.55) : 0;
      return group;
    }

    if (type === 'gate') {
      const group = new THREE.Group();
      const postMat = new THREE.MeshLambertMaterial({ color: 0x451a03 });
      const railMat = new THREE.MeshLambertMaterial({ color: 0x92400e });
      const latchMat = new THREE.MeshLambertMaterial({ color: 0xfbbf24 });

      const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.20, 2.0, 0.28), postMat);
      leftPost.position.set(-0.90, 0.50, 0);
      const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.20, 2.0, 0.28), postMat);
      rightPost.position.set(0.90, 0.50, 0);
      const topArch = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.16, 0.28), postMat);
      topArch.position.set(0, 1.42, 0);
      group.add(leftPost, rightPost, topArch);

      const hingeGroup = new THREE.Group();
      hingeGroup.position.set(-0.80, -0.45, 0);
      const gateWidth = 1.60;
      const gateHeight = 1.78;
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(gateWidth, 0.12, 0.12), railMat);
      topBar.position.set(gateWidth * 0.5, gateHeight - 0.08, 0);
      const midBar = new THREE.Mesh(new THREE.BoxGeometry(gateWidth, 0.10, 0.12), railMat);
      midBar.position.set(gateWidth * 0.5, gateHeight * 0.5, 0);
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(gateWidth, 0.12, 0.12), railMat);
      botBar.position.set(gateWidth * 0.5, 0.10, 0);
      hingeGroup.add(topBar, midBar, botBar);

      for (let s = 0; s <= 4; s++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.11, gateHeight - 0.12, 0.10), railMat);
        slat.position.set((s / 4) * gateWidth, gateHeight * 0.5, 0);
        slat.castShadow = true;
        hingeGroup.add(slat);
      }
      const latch = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.24), latchMat);
      latch.position.set(gateWidth - 0.08, gateHeight * 0.52, 0);
      hingeGroup.add(latch);
      group.add(hingeGroup);

      group.userData.doorHinge = hingeGroup;
      const isInitiallyOpen = !!(extraMeta && extraMeta.isOpen);
      hingeGroup.rotation.y = isInitiallyOpen ? (-Math.PI * 0.55) : 0;
      return group;
    }

    if (type === 'window') {
      const group = new THREE.Group();
      const frameMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
      const paneMat = new THREE.MeshLambertMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.42
      });
      const mullionMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });

      const topFrame = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 0.22), frameMat);
      topFrame.position.set(0, 0.44, 0);
      const botFrame = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.14, 0.28), frameMat);
      botFrame.position.set(0, -0.43, 0);
      const leftFrame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 0.22), frameMat);
      leftFrame.position.set(-0.94, 0, 0);
      const rightFrame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 0.22), frameMat);
      rightFrame.position.set(0.94, 0, 0);
      const centerBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.86, 0.12), mullionMat);
      centerBar.position.set(0, 0, 0);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.78, 0.05), paneMat);
      pane.position.set(0, 0, 0);
      group.add(topFrame, botFrame, leftFrame, rightFrame, centerBar, pane);
      return group;
    }

    if (type === 'chair' || type === 'bench' || type === 'stool') {
      const group = new THREE.Group();
      const woodMat = new THREE.MeshLambertMaterial({ color: GameConfig.BLOCK_DEFS[type]?.color || 0xb45309 });
      const legMat = new THREE.MeshLambertMaterial({ color: 0x451a03 });
      const isBench = type === 'bench';
      const isStool = type === 'stool';
      const seatW = isBench ? 1.15 : (isStool ? 0.54 : 0.62);
      const seatD = isBench ? 0.54 : (isStool ? 0.54 : 0.62);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(seatW, 0.1, seatD), woodMat);
      seat.position.y = -0.05;
      group.add(seat);

      const legOffsets = isStool
        ? [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]
        : [[-seatW * 0.4, -seatD * 0.4], [seatW * 0.4, -seatD * 0.4], [-seatW * 0.4, seatD * 0.4], [seatW * 0.4, seatD * 0.4]];
      for (const [lx, lz] of legOffsets) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.4, 0.08), legMat);
        leg.position.set(lx, -0.3, lz);
        group.add(leg);
      }
      if (!isStool) {
        const back = new THREE.Mesh(new THREE.BoxGeometry(seatW, 0.46, 0.09), woodMat);
        back.position.set(0, 0.2, -seatD * 0.42);
        group.add(back);
      }
      return group;
    }

    if (type === 'scenery_chest') {
      const group = new THREE.Group();
      const chestMat = new THREE.MeshLambertMaterial({ color: 0xa16207 });
      const lidMat = new THREE.MeshLambertMaterial({ color: 0xca8a04 });
      const latchMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
      const baseBox = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.42, 0.56), chestMat);
      baseBox.position.y = -0.29;
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.22, 0.58), lidMat);
      lid.position.y = 0.01;
      const latch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.08), latchMat);
      latch.position.set(0, -0.05, 0.29);
      group.add(baseBox, lid, latch);
      return group;
    }

    // Slopes, slope corners and stairs: built from the same shape code the player's physics reads.
    const surfDef = getEffectiveTileDef(type);
    const surfSpec = window.SurfaceEngine?.normalizeSpec?.(surfDef?.metadata?.surface, extraMeta);
    if (surfSpec) {
      return window.SurfaceEngine.buildGroup(surfSpec, typeof surfDef.color === 'number' ? surfDef.color : 0x94a3b8);
    }

    // Tiles drawn from their `parts` (data/tiles.json, edited in the Character Studio): chest, oven, rope ... and anything the player creates.
    if (type !== 'arrow_trap') {
      const td = window.TilesetEngine?.lookup?.(type)?.data;
      const ps = td && Array.isArray(td.parts) ? td.parts : null;
      const custom = ps && (ps.length > 1 || ps.some(q => q && ((q.tex && (q.tex.lib || q.tex.png)) || (q.shape || 'box') !== 'box' || Math.abs((Number(q.x) || 1) - 1) > 0.01 || Math.abs((Number(q.y) || 1) - 1) > 0.01 || Math.abs((Number(q.z) || 1) - 1) > 0.01 || Math.abs(Number(q.py) || 0) > 0.01)));
      if (custom) {
        const obj = window.TilesetEngine.createObjectFromTileData(type);
        if (obj) return obj;
      }
    }
    const mesh = new THREE.Mesh(unitBoxGeo, getCachedBlockMaterial(type));
    if (type === 'arrow_trap') {
      const fDir = facingDir || { x: 0, z: 1 };
      const nozzle = new THREE.Mesh(sharedSpecialGeo.nozzle, sharedSpecialMat.nozzle);
      nozzle.position.set(fDir.x * 0.44, 0.05, fDir.z * 0.44);
      const warningBand = new THREE.Mesh(sharedSpecialGeo.warningBand, sharedSpecialMat.warningBand);
      warningBand.position.y = 0.36;
      mesh.add(nozzle, warningBand);
    }
    return mesh;
    if (/^zip[1-8]$/.test(type)) {
      const numStr = type.replace('zip', '');
      const group = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.34, 0.055, 8, 20),
        new THREE.MeshBasicMaterial({ color: 0xfacc15 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.08;
      group.add(ring);

      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 0.55, 8),
        new THREE.MeshBasicMaterial({ color: 0xfef08a })
      );
      post.position.y = 0.28;
      group.add(post);

      const badge = makeBadgeSprite(`Z${numStr}`, '#fef08a', '#0f172a');
      badge.position.y = 0.72;
      group.add(badge);
      return group;
    }

  
    const tileObj = (typeof window.TilesetEngine?.createObjectFromTileData === 'function')
      ? window.TilesetEngine.createObjectFromTileData(type)
      : null;
    if (tileObj) return tileObj;
    return new THREE.Mesh(unitBoxGeo, getCachedBlockMaterial(type));
  }

  function blockKey(x, y, z) {
    return `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
  }

  function getBlock(x, y, z) {
    return blocksMap.get(blockKey(x, y, z)) || null;
  }

  // an OPEN door / gate can be walked through (and shot through)
  const OPENABLE = { door: 1, locked_door: 1, simple_door: 1, gate: 1 };
  function isOpenDoorBlock(b) { return !!(b && OPENABLE[b.type] && b.meta && b.meta.isOpen); }
  function isSolidAt(x, y, z) {
    const b = getBlock(x, y, z);
    return !!(b && getEffectiveTileDef(b.type)?.solid && !isOpenDoorBlock(b));
  }

  // ---- walkable surfaces (slopes, slope corners, stairs) --------------------------------------
  // A surface block fills its cell for bullets, animals and building, but a player walks on its
  // sloped / stepped top, so player movement asks for the surface height instead of the cell.
  function getSurfaceSpec(b) {
    if (!b) return null;
    if (b._surfSpec === undefined) {
      const def = getEffectiveTileDef(b.type);
      b._surfSpec = window.SurfaceEngine?.normalizeSpec?.(def?.metadata?.surface, b.meta) || null;
    }
    return b._surfSpec;
  }

  function isSurfaceBlock(b) {
    return !!getSurfaceSpec(b);
  }

  // Solid block that is a plain full cube for the player (not a slope / stairs surface).
  function isFullSolidAt(x, y, z) {
    const b = getBlock(x, y, z);
    return !!(b && getEffectiveTileDef(b.type)?.solid && !getSurfaceSpec(b) && !isOpenDoorBlock(b));
  }

  // Height of a surface block's top at world point (x, z), in player pos.y units (= blockY + h).
  function getSurfaceBlockHeight(b, x, z) {
    const spec = getSurfaceSpec(b);
    if (!spec) return null;
    return b.y + window.SurfaceEngine.heightAt(spec, x - b.x, z - b.z, b.rotationDeg || 0);
  }

  // Highest walkable surface under (x, z) that a player moving from fromY to toY would stand on.
  //  - lands when the move crosses the surface (toY at or below it, fromY not more than stepUp below it)
  //  - with opts.stick (player was grounded) it also holds on while the surface drops away by up to
  //    stepDown, so walking down a slope or stairs follows the ground instead of falling in hops.
  // Returns { y, block, spec, mode } or null.
  function getWalkSurfaceAt(x, z, fromY, toY, opts = null) {
    if (!window.SurfaceEngine) return null;
    const stepUp = opts?.stepUp ?? 0.62;
    const stepDown = opts?.stepDown ?? 0.62;
    const stick = !!opts?.stick;
    const gx = Math.round(x);
    const gz = Math.round(z);
    const lo = Math.floor(Math.min(fromY, toY) - stepDown) - 1;
    const hi = Math.ceil(Math.max(fromY, toY) + stepUp) + 1;
    let best = null;
    for (let gy = lo; gy <= hi; gy++) {
      const b = blocksMap.get(blockKey(gx, gy, gz));
      if (!b) continue;
      const spec = getSurfaceSpec(b);
      if (!spec) continue;
      const sy = b.y + window.SurfaceEngine.heightAt(spec, x - b.x, z - b.z, b.rotationDeg || 0);
      if (fromY < sy - stepUp) continue;
      const crosses = toY <= sy + 0.001;
      const holds = stick && (fromY - sy) <= stepDown;
      if (!crosses && !holds) continue;
      if (!best || sy > best.y) best = { y: sy, block: b, spec, mode: spec.mode };
    }
    return best;
  }

  function isLiquidAt(x, y, z) {
    const b = getBlock(x, y, z);
    return !!(b && getEffectiveTileDef(b.type)?.liquid);
  }

  function isClimbableAt(x, y, z) {
    const b = getBlock(x, y, z);
    return !!(b && getEffectiveTileDef(b.type)?.climbable);
  }

  function isBinAt(x, y, z) {
    const b = getBlock(x, y, z);
    return !!(b && getEffectiveTileDef(b.type)?.bin);
  }

  function getHazardAt(x, y, z) {
    const b = getBlock(x, y, z);
    if (!b) return null;
    return getEffectiveTileDef(b.type)?.hazard || null;
  }

  function getFloorSurfaceAt(x, y, z) {
    const gx = Math.round(x);
    const gz = Math.round(z);
    const fy = Math.floor(y - 0.15);
    const b = getBlock(gx, fy, gz) || getBlock(gx, fy - 1, gz);
    if (!b) return 'normal';
    return getEffectiveTileDef(b.type)?.surface || 'normal';
  }

  function findSurfaceY(x, z) {
    for (let y = 16; y >= -3; y--) {
      if (isSolidAt(Math.round(x), y, Math.round(z))) {
        return y + 1.0;
      }
    }
    return 1;
  }

  function findTeleportPartners(portalNumber, excludeKey = null) {
    const matches = [];
    for (const [k, b] of blocksMap.entries()) {
      if (b.type === 'teleport_tile' && String(b.portalNumber) === String(portalNumber) && k !== excludeKey) {
        matches.push(b);
      }
    }
    return matches;
  }

  function findNearestTeleportTile(srcX, srcY, srcZ, tileType) {
    const sx = Math.round(srcX);
    const sy = Math.round(srcY);
    const sz = Math.round(srcZ);
    let best = null;
    let bestDistSq = Infinity;
    for (const b of blocksMap.values()) {
      if (!b || b.type !== tileType) continue;
      const bx = Math.round(b.x);
      const by = Math.round(b.y);
      const bz = Math.round(b.z);
      if (bx === sx && by === sy && bz === sz) continue;
      const dx = b.x - srcX;
      const dy = b.y - srcY;
      const dz = b.z - srcZ;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = b;
      }
    }
    return best;
  }

  function setDoorOpenVisual(blockObj, isOpen) {
    if (!blockObj || !blockObj.mesh) return;
    const hinge = blockObj.mesh.userData?.doorHinge;
    if (hinge) {
      hinge.rotation.y = isOpen ? (-Math.PI * 0.55) : 0;
    }
    blockObj.meta = blockObj.meta || {};
    blockObj.meta.isOpen = !!isOpen;
    blockObj.solid = !isOpen;
  }

  function setBlock(x, y, z, type, recordGroupLog = true, customFacing = null, extraMeta = null) {
    if (window.StudioPicker && window.TilesetEngine?.lookup && !TilesetEngine.lookup(type)) StudioPicker.ensure(type);   // a studio thing placed for the first time
    x = Math.round(x);
    y = Math.round(y);
    z = Math.round(z);
    if (y < -4 || y > 28 || Math.abs(x) > 44 || Math.abs(z) > 44) return null;

    removeBlock(x, y, z, false);
    if (!type) return null;

    let facingDir = customFacing;
    if (type === 'arrow_trap' && !facingDir) {
      if (players[0]) {
        const dx = players[0].pos.x - x;
        const dz = players[0].pos.z - z;
        if (Math.abs(dx) >= Math.abs(dz)) {
          facingDir = { x: dx >= 0 ? 1 : -1, z: 0 };
        } else {
          facingDir = { x: 0, z: dz >= 0 ? 1 : -1 };
        }
      } else {
        facingDir = { x: 0, z: 1 };
      }
    }

    const isBatched = SIMPLE_BATCH_TYPES.has(type) && !tileTextured(type);
    let mesh = null;

    if (isBatched) {
      getOrCreateInstancedBatch(type);
      markBatchDirty(type);
      markNeighborsDirty(x, y, z);
      markChunkDirty(x, y, z);
    } else {
      const resolvedMeta = type === 'teleport_tile'
        ? { portalNumber: extraMeta?.portalNumber ?? 1, portalRole: extraMeta?.portalRole || 'start' }
        : (extraMeta || null);
      mesh = createSpecialBlockMesh(type, facingDir, resolvedMeta);
      mesh.position.set(x, y, z);
      mesh.castShadow = !['water', 'fire', 'spikes', 'spawn'].includes(type);
      mesh.receiveShadow = false;
      mesh.userData.gridPos = { x, y, z };
      mesh.traverse(child => {
        if (child.isMesh) child.userData.gridPos = { x, y, z };
      });
      worldGroup.add(mesh);
    }

    const isMoving = ['moving_lr', 'moving_ud', 'moving_rot'].includes(type);
    const motionMeta = isMoving ? {
      originX: x,
      originY: y,
      originZ: z,
      curX: x,
      curY: y,
      curZ: z,
      prevX: x,
      prevY: y,
      prevZ: z,
      angle: extraMeta?.initialAngle || 0,
      prevAngle: extraMeta?.initialAngle || 0,
      ampX: extraMeta?.ampX ?? (type === 'moving_lr' ? 3.2 : 0),
      ampY: extraMeta?.ampY ?? (type === 'moving_ud' ? 2.4 : 0),
      ampZ: extraMeta?.ampZ ?? 0,
      offX: extraMeta?.offX ?? 0,
      offY: extraMeta?.offY ?? 0,
      speed: extraMeta?.speed ?? (type === 'moving_rot' ? 1.15 : 1.65),
      phase: extraMeta?.phase ?? 0,
      sizeX: extraMeta?.sizeX ?? (type === 'moving_lr' ? 2.6 : (type === 'moving_ud' ? 1.8 : 6.4)),
      sizeY: extraMeta?.sizeY ?? (type === 'moving_ud' ? 0.4 : (type === 'moving_rot' ? 0.65 : 0.45)),
      sizeZ: extraMeta?.sizeZ ?? (type === 'moving_lr' ? 1.4 : (type === 'moving_ud' ? 1.8 : 0.75))
    } : null;

    const entry = {
      x, y, z,
      type,
      rotationDeg: typeof extraMeta?.rotationDeg === 'number' ? extraMeta.rotationDeg : 0,
      tileScale: typeof extraMeta?.tileScale === 'number' ? extraMeta.tileScale : 1.0,
      isBatched,
      mesh,
      meta: extraMeta ? JSON.parse(JSON.stringify(extraMeta)) : null,
      velX: 0, velY: 0, velZ: 0,
      facingDir: facingDir || null,
      fireCooldown: 0,
      portalNumber: type === 'teleport_tile' ? (extraMeta?.portalNumber ?? 1) : null,
      portalRole: type === 'teleport_tile' ? (extraMeta?.portalRole || 'start') : null,
      motion: motionMeta
    };
    blocksMap.set(blockKey(x, y, z), entry);
    if (type === 'arrow_trap' || window.TileEffects?.projectile?.(type)) { if (!entry.facingDir) entry.facingDir = { x: 0, z: 1 }; arrowTrapBlocks.push(entry); }
    if (isMoving) movingBlocks.push(entry);

    if (recordGroupLog && StateStore.state.groupEditEnabled && typeof window.logGroupAction === 'function') {
      window.logGroupAction(`Placed ${GameConfig.BLOCK_DEFS[type]?.label || type} at (${x}, ${y}, ${z})`);
    }
    return entry;
  }

  // Rebuilds a sliding / rotating platform's mesh after its size changed (sizes live in b.motion + b.meta)
  function refreshMovingBlockMesh(b) {
    if (!b || !b.motion || !b.mesh) return null;
    const m = b.motion;
    const meta = Object.assign({}, b.meta || {}, { sizeX: m.sizeX, sizeY: m.sizeY, sizeZ: m.sizeZ });
    if (b.type === 'moving_rot') {
      meta.barLength = m.sizeX;
      meta.barHeight = m.sizeY;
      meta.barThickness = m.sizeZ;
    }
    const old = b.mesh;
    const mesh = createSpecialBlockMesh(b.type, b.facingDir, meta);
    mesh.position.copy(old.position);
    mesh.rotation.copy(old.rotation);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    mesh.userData.gridPos = { x: b.x, y: b.y, z: b.z };
    mesh.traverse(child => {
      if (child.isMesh) child.userData.gridPos = { x: b.x, y: b.y, z: b.z };
    });
    old.traverse(child => { if (child.isMesh && child.geometry) child.geometry.dispose(); });
    worldGroup.remove(old);
    worldGroup.add(mesh);
    b.mesh = mesh;
    return mesh;
  }

  // Moves a sliding / rotating platform (and its whole path) to another cell; returns the new block entry
  function relocateMovingBlock(b, nx, ny, nz) {
    if (!b || !b.motion) return null;
    nx = Math.round(nx); ny = Math.round(ny); nz = Math.round(nz);
    if (nx === b.x && ny === b.y && nz === b.z) return b;
    if (Math.abs(nx) > 44 || Math.abs(nz) > 44 || ny < -4 || ny > 28) return null;
    const occupant = blocksMap.get(blockKey(nx, ny, nz));
    if (occupant && occupant !== b) return null;
    const m = b.motion;
    const meta = Object.assign({}, b.meta || {}, {
      ampX: m.ampX, ampY: m.ampY, ampZ: m.ampZ, offX: m.offX || 0, offY: m.offY || 0,
      speed: m.speed, phase: m.phase, sizeX: m.sizeX, sizeY: m.sizeY, sizeZ: m.sizeZ,
      rotationDeg: b.rotationDeg || 0, tileScale: b.tileScale || 1
    });
    if (b.type === 'moving_rot') {
      meta.barLength = m.sizeX;
      meta.barHeight = m.sizeY;
      meta.barThickness = m.sizeZ;
      meta.initialAngle = m.angle || 0;
    }
    const facing = b.facingDir;
    removeBlock(b.x, b.y, b.z, false);
    return setBlock(nx, ny, nz, b.type, false, facing, meta);
  }

  function removeBlock(x, y, z, recordGroupLog = true) {
    x = Math.round(x);
    y = Math.round(y);
    z = Math.round(z);
    const key = blockKey(x, y, z);
    const existing = blocksMap.get(key);
    if (!existing) return false;
    if (recordGroupLog && window.LevelProps && LevelProps.get().breakable === false && (StateStore.state.screen === 'play' || StateStore.state.isPreviewingEdit)) return false;   // level property: nothing can be destroyed
    if (recordGroupLog && existing.meta && existing.meta.chest && StateStore.state.screen === 'play' && !StateStore.state.isPreviewingEdit) { try { window.InventoryEngine?.onChestBroken?.(existing); } catch (e) { console.warn(e); } }
    if (recordGroupLog && existing.meta && existing.meta.hidden && (StateStore.state.screen === 'play' || StateStore.state.isPreviewingEdit)) { try { window.Finds?.onBreak(existing); } catch (e) { console.warn(e); } }
    if (window.ParticleEngine && StateStore.state.screen === 'play') {   // chunks fly when a block breaks
      const bd = GameConfig.BLOCK_DEFS[existing.type], c = bd && typeof bd.color === 'number' ? '#' + bd.color.toString(16).padStart(6, '0') : '#a8a29e';
      window.ModeEngine && ModeEngine.note && ModeEngine.note('break'); ParticleEngine.burst('block_break', { x, y: y + 0.5, z }, { color: [c, c], scene: worldGroup.parent || undefined });
    }

    if (existing.isBatched) {
      markBatchDirty(existing.type);
      markNeighborsDirty(x, y, z);
      markChunkDirty(x, y, z);
    } else if (existing.mesh) {
      worldGroup.remove(existing.mesh);
    }

    const trapIdx = arrowTrapBlocks.indexOf(existing);
    if (trapIdx !== -1) arrowTrapBlocks.splice(trapIdx, 1);
    const movIdx = movingBlocks.indexOf(existing);
    if (movIdx !== -1) movingBlocks.splice(movIdx, 1);
    blocksMap.delete(key);
    if (selectedTileKeys.has(key)) {
      selectedTileKeys.delete(key);
      syncSelectedTileOutlines();
    }

    if (recordGroupLog && StateStore.state.groupEditEnabled && typeof window.logGroupAction === 'function') {
      window.logGroupAction(`Removed block at (${x}, ${y}, ${z})`);
    }
    return true;
  }

  let worldEpoch = 0;
  function getWorldEpoch() { return worldEpoch; }

  function clearAllBlocks() {
    worldEpoch++;
    for (const b of blocksMap.values()) {
      if (!b.isBatched && b.mesh) {
        worldGroup.remove(b.mesh);
      }
    }
    blocksMap.clear();
    arrowTrapBlocks.length = 0;
    movingBlocks.length = 0;
    clearChunkMeshes();
    for (const [type, im] of instancedBatches.entries()) {
      im.count = 0;
      im.userData.indexToBlock.length = 0;
      im.instanceMatrix.needsUpdate = true;
      markBatchDirty(type);
    }
    activeCtx.shadowDirty = true;
  }

  let lastGrassSwaySec = 0;
  function updateGrassSway(dt = 0.016) {
    lastGrassSwaySec += Math.min(0.1, Math.max(0.001, dt || 0.016));
    const levelName = activeCtx.name;
    const playerList = players.filter(p => p && (p.roomName || 'frontier') === levelName);
    for (const b of blocksMap.values()) {
      const blades = b?.mesh?.userData?.grassBlades;
      if (!blades || !blades.length) continue;

      let pushX = 0;
      let pushZ = 0;
      for (let i = 0; i < playerList.length; i++) {
        const p = playerList[i];
        if (!p || !p.pos) continue;
        const dx = b.x - p.pos.x;
        const dz = b.z - p.pos.z;
        const dy = Math.abs((b.y + 0.4) - (p.pos.y + 0.7));
        const dist = Math.hypot(dx, dz);
        if (dist < 1.65 && dy < 2.6) {
          const strength = (1 - dist / 1.65) * 0.85;
          const inv = dist > 0.001 ? 1 / dist : 0;
          pushX += dx * inv * strength;
          pushZ += dz * inv * strength;
        }
      }

      for (let j = 0; j < blades.length; j++) {
        const bl = blades[j];
        const breezeZ = Math.sin(lastGrassSwaySec * 2.2 + bl.phase + b.x * 0.5) * 0.06;
        const breezeX = Math.cos(lastGrassSwaySec * 1.8 + bl.phase + b.z * 0.5) * 0.05;
        bl.mesh.rotation.z = bl.baseRotZ + breezeZ + pushX;
        bl.mesh.rotation.x = bl.baseRotX + breezeX - pushZ;
      }
    }
  }

  function getRayCastTargets() {
    const targets = [];
    for (const im of instancedBatches.values()) {
      if (im.count > 0) targets.push(im);
    }
    if (activeCtx.chunks) for (const m of activeCtx.chunks.values()) targets.push(m);
    for (const b of blocksMap.values()) {
      if (!b.isBatched && b.mesh) targets.push(b.mesh);
    }
    if (window.GameplayEngine?.getSpecialRayCastTargets) {
      const extra = window.GameplayEngine.getSpecialRayCastTargets();
      if (Array.isArray(extra)) {
        for (const obj of extra) {
          if (obj) targets.push(obj);
        }
      }
    }
    return targets;
  }

  // sky / fog / light from the level properties
  function applyAtmosphere(p) {
    const light = Math.max(0, Math.min(1, p && p.light !== undefined ? p.light : 1));
    const k = 0.06 + 0.94 * light;   // never fully black: the sky glow is the only light left when it is dark
    const sky = new THREE.Color((p && p.skyColor) || '#7dd3fc').multiplyScalar(k);
    scene.background = sky;
    scene.fog = new THREE.FogExp2(sky.getHex(), p && p.fogDensity !== undefined ? p.fogDensity : 0.0095);
    hemiLight.intensity = 0.92 * (0.04 + 0.96 * light);
    for (const c of contexts.values()) if (c.dirLight) c.dirLight.intensity = 1.15 * light;
  }
  return {
    applyAtmosphere,
    setDoorOpenVisual,
    canvas,
    renderer,
    scene,
    get levelScene() { return activeCtx.group; },
    getSurfaceSpec,
    isSurfaceBlock,
    isOpenDoorBlock,
    isFullSolidAt,
    getSurfaceBlockHeight,
    getWalkSurfaceAt,
    createLevelContext,
    activateContext,
    showOnlyContext,
    getContext,
    hasContext,
    listContexts,
    getActiveContext,
    getPlayerContext,
    movePlayerToContext,
    onContextActivated,
    disposeContext,
    disposeAllContexts,
    playerCameras,
    camera,
    hoverBox,
    hoverFaceHighlight,
    editFloorGridLines,
    updateEditFloorGrid,
    get blocksMap() { return blocksMap; },
    get arrowTrapBlocks() { return arrowTrapBlocks; },
    get movingBlocks() { return movingBlocks; },
    get worldGroup() { return worldGroup; },
    refreshMovingBlockMesh,
    relocateMovingBlock,
    get animals() { return animals; },
    get traps() { return traps; },
    get collectibles() { return collectibles; },
    get projectiles() { return projectiles; },
    get activeBombs() { return activeBombs; },
    get explosions() { return explosions; },
    get droppedItems() { return droppedItems; },
    get bubbles() { return bubbles; },
    players,
    get instancedBatches() { return instancedBatches; },
    blockKey,
    createSpecialBlockMesh,
    setMergeMode, mergeStats, mergedEstimate,
    createBlockMesh: createSpecialBlockMesh,
    getBlock,
    isSolidAt,
    getEffectiveTileDef,
    findNearestZipBlock(x, y, z, zipType) {
      if (!/^zip[1-8]$/.test(zipType || '')) return null;
      let best = null;
      let bestDistSq = Infinity;
      for (const b of blocksMap.values()) {
        if (!b || b.type !== zipType) continue;
        if (Math.round(b.x) === Math.round(x) && Math.round(b.y) === Math.round(y) && Math.round(b.z) === Math.round(z)) {
          continue;
        }
        const dSq = (b.x - x) ** 2 + (b.y - y) ** 2 + (b.z - z) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = b;
        }
      }
      return best;
    },
    isLiquidAt,
    isClimbableAt,
    isBinAt,
    getHazardAt,
    getFloorSurfaceAt,
    findSurfaceY,
    findTeleportPartners,
    findNearestTeleportTile,
    setBlock,
    removeBlock,
    rotateBlockByDegrees,
    applyTransform: applyBlockTransform,
    moveBlockToPosition,
    scaleBlockByDelta,
    replaceConnectedTiles,
    massDeleteConnectedTiles,
    toggleSelectTile,
    resetSelectedTiles,
    fillConnectedEmptySpace,
    syncSelectedTileOutlines,
    syncPlayerSelectionVisuals,
    setActiveViewerSelectionVisibility,
    clearAllBlocks,
    getWorldEpoch,
    rebuildDirtyBatches,
    refreshTilesetOverride,
    updateRendererPixelRatio,
    updateGrassSway,
    getRayCastTargets
  };
})();
