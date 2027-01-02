'use strict';

window.UIEngine = (() => {
  const { canvas, renderer, scene, playerCameras, camera, players, setBlock } = WorldEngine;
  // `scene` is the root scene (every level's group hangs off it); `blocksMap` follows the active level.
  let blocksMap = WorldEngine.blocksMap;
  WorldEngine.onContextActivated(ctx => { blocksMap = ctx.blocksMap; });
  const { buildBlockyCharacterRig } = CharacterEngine;
  const {
    toggleClimbMode, getEquippedItemForPlayer, selectPlayerWeaponSlot,
    craftRecipe, resetPlayers, syncPlayerRigsWithCharacter
  } = GameplayEngine;
  const { buildPresetWorld, serializeWorldSnapshot, loadWorldSnapshot } = LevelEngine;
  const { isPointerLocked, requestCanvasPointerLock, setListeningBinding, getListeningBinding } = InputEngine;

  const state = StateStore.state;
  const saveAllSettings = StateStore.saveAllSettings;

  function computeSplitGrid(count) {
    if (count <= 1) return { cols: 1, rows: 1 };
    if (count === 2) return { cols: 2, rows: 1 };
    if (count <= 4) return { cols: 2, rows: 2 };
    if (count <= 6) return { cols: 3, rows: 2 };
    return { cols: 4, rows: 2 };
  }

  const _projVec = new THREE.Vector3();
  const _groupCenter = new THREE.Vector3();
  function projectWorldPointToViewportPct(worldPos, cam, leftPct = 0, topPct = 0, wPct = 100, hPct = 100) {
    if (!worldPos || !cam) return null;
    cam.updateMatrixWorld();
    _projVec.copy(worldPos).project(cam);
    // Clamp slightly if behind camera so we still have a safe fallback
    const nx = Math.max(-0.95, Math.min(0.95, _projVec.x));
    const ny = Math.max(-0.95, Math.min(0.95, _projVec.y));
    const px = leftPct + ((nx + 1) * 0.5) * wPct;
    const py = topPct + ((1 - ny) * 0.5) * hPct;
    return { x: px, y: py, visible: _projVec.z <= 1.0 && Math.abs(_projVec.x) <= 1.05 && Math.abs(_projVec.y) <= 1.05 };
  }

  function getPlayerFrontTargetWorldPos(player) {
    const yaw = (typeof player.yaw === 'number') ? player.yaw : 0;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const targetY = player.pos.y + (player.crouching ? 0.55 : 0.95);
    // 1 block in front of the player in the direction they are facing
    return new THREE.Vector3(player.pos.x + fx * 1.0, targetY, player.pos.z + fz * 1.0);
  }

  const _camLookTarget = new THREE.Vector3();
    const playerJetpackFuelBars = new Map();

  function updatePlayerJetpackFuelBar(p) {
    if (!p) return;
    const entry = playerJetpackFuelBars.get(p.id);
    if (entry?.sprite) {
      entry.sprite.visible = false;
      if (entry.sprite.parent) {
        entry.sprite.parent.remove(entry.sprite);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Driving cameras. Settings (distance, lag, FOV ...) come from the vehicle's own `camera` block in tiles.json
  // via player.driveState (written every frame by gameplay.js). Works in FPS (cockpit), 3rd person (chase)
  // and top-down views. Returns false when it has nothing to do (so the normal camera code runs).
  // ---------------------------------------------------------------------------------------------
  const _angDiff = (a, b) => {
    let d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  };

  function updateDrivingCamera(cam, player, aspect) {
    const ds = player.driveState;
    const cc = ds?.camera ? (window.ViewEngine ? ViewEngine.carCam(ds.camera) : ds.camera) : null;   // the active view may override / switch off the chase camera
    if (!ds || !cc) return false;
    const nowMs = performance.now();
    const rawDt = (nowMs - (player._driveCamT || nowMs)) / 1000;
    player._driveCamT = nowMs;
    // the camera can be updated more than once per frame (split screen); a tiny dt makes repeats harmless
    const dt = Math.max(0, Math.min(0.1, rawDt));
    const spd = Math.min(1.3, ds.speed01 || 0);
    const setFov = (target) => {
      const cur = (typeof player._driveFov === 'number') ? player._driveFov : target;
      const next = cur + (target - cur) * (1 - Math.exp(-4 * dt));
      player._driveFov = next;
      if (Math.abs(cam.fov - next) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001) {
        cam.fov = next;
        cam.aspect = aspect;
        cam.updateProjectionMatrix();
      }
    };
    const fresh = !player._driveCamInit;
    if (fresh) {
      player._driveCamInit = true;
      player._driveCamYaw = player.yaw;
      player._driveFov = null;
    }

    if (state.cameraMode === 'fps' && !player.sniperZoomActive) {
      // Cockpit: sits in the cabin, leans with the body, swings slightly into corners, FOV widens with speed.
      setFov((cc.cockpitFov || 68) + (cc.fovSpeedBoost || 8) * 0.6 * Math.pow(spd, 1.5));
      const sway = cc.cockpitSway ?? 1;
      const lookYaw = player.yaw + (ds.steer || 0) * 0.10 * sway;
      const cabinX = player.pos.x + Math.sin(player.yaw) * 0.28;
      const cabinZ = player.pos.z + Math.cos(player.yaw) * 0.28;
      const cabinY = player.pos.y + 1.06 - spd * 0.03;
      const pitchOff = (typeof player.pitch === 'number') ? player.pitch * 0.45 : -0.06;
      cam.position.set(cabinX, cabinY, cabinZ);
      _camLookTarget.set(
        cabinX + Math.sin(lookYaw) * 6.5,
        cabinY + Math.sin(pitchOff - 0.08 - (ds.pitch || 0) * 0.8) * 6.5,
        cabinZ + Math.cos(lookYaw) * 6.5
      );
      cam.lookAt(_camLookTarget);
      cam.rotateZ(-(ds.roll || 0) * 0.55 * sway);
      return true;
    }

    if (state.cameraMode === 'overhead') {
      const sameScreenMulti = state.playerCount > 1 && state.localLayout === 'same';
      if (sameScreenMulti) return false;     // shared screen keeps the group framing
      // Top view: follows the car, leads in the direction of travel, and pulls up as the car speeds up.
      setFov(62);
      const look = cc.topLookAhead ?? 0.5;
      const tx = player.pos.x + (ds.vx || 0) * look;
      const tz = player.pos.z + (ds.vz || 0) * look;
      if (fresh || !Number.isFinite(player._driveTopX)) {
        player._driveTopX = tx;
        player._driveTopZ = tz;
      }
      const k = 1 - Math.exp(-4.5 * dt);
      player._driveTopX += (tx - player._driveTopX) * k;
      player._driveTopZ += (tz - player._driveTopZ) * k;
      const h = (cc.topHeight || 15.5) + spd * 5.0;
      const back = h * (8.5 / 15.5);
      cam.position.set(player._driveTopX, player.pos.y + h, player._driveTopZ + back);
      cam.lookAt(player._driveTopX, player.pos.y + 0.6, player._driveTopZ);
      return true;
    }

    // Third person chase camera: trails the car with lag, looks into the slide when drifting, FOV kicks with speed.
    setFov((cc.fov || 64) + (cc.fovSpeedBoost || 10) * Math.pow(spd, 1.5));
    const speedAbs = Math.hypot(ds.vx || 0, ds.vz || 0);
    let targetYaw = player.yaw;
    if (speedAbs > 3 && (ds.speed || 0) > 0) {
      const heading = Math.atan2(ds.vx, ds.vz);
      targetYaw = player.yaw + Math.max(-0.5, Math.min(0.5, _angDiff(heading, player.yaw))) * 0.6;
    } else if ((ds.speed || 0) < -1) {
      targetYaw = player.yaw;   // reversing: stay behind the car
    }
    const lag = cc.chaseLag || 4.0;
    player._driveCamYaw += _angDiff(targetYaw, player._driveCamYaw) * (1 - Math.exp(-lag * dt));
    const cy = player._driveCamYaw;
    const dist = (cc.chaseDistance || 10.5) + spd * 1.8;
    const height = (cc.chaseHeight || 4.2) + spd * 0.5;
    cam.position.set(
      player.pos.x - Math.sin(cy) * dist,
      player.pos.y + height,
      player.pos.z - Math.cos(cy) * dist
    );
    _camLookTarget.set(
      player.pos.x + Math.sin(player.yaw) * 2.5 + (ds.vx || 0) * 0.08,
      player.pos.y + 0.85,
      player.pos.z + Math.cos(player.yaw) * 2.5 + (ds.vz || 0) * 0.08
    );
    cam.lookAt(_camLookTarget);
    return true;
  }

function updatePlayerCamera(cam, player, aspect) {
    if (state.cameraMode === 'mouse') {
      return;
    }
    if (!player) return;
    if (window.ViewEngine) ViewEngine.sync();   // push the active view's numbers into the screen-mode cameras
    if (window.ViewModes) {
      if (window.ViewModes.updateCamera(cam, player, aspect)) return;   // side / shooter / iso
    }
    if (!player.drivingCarId) player._driveCamInit = false;
    if (player.drivingCarId && updateDrivingCamera(cam, player, aspect)) {
      return;
    }

    const VPR = window.ViewEngine ? ViewEngine.props() : {};
    const baseFov = VPR.fov > 0 ? VPR.fov : 62;
    const zoomPct = player.sniperZoomActive ? Math.max(5, Math.min(80, player.sniperZoomPct || 20)) : 0;
    const targetFov = baseFov * (1 - zoomPct / 100);
    if (Math.abs(cam.fov - targetFov) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001) {
      cam.fov = targetFov;
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }

    const camFocus = player.camFocus || null;   // steering a control rocket: the camera rides with it
    if (state.cameraMode === 'mouse') {
      return;
    } else if (camFocus && player.camFocusDir && (state.cameraMode === 'fps' || player.sniperZoomActive)) {
      cam.position.set(camFocus.x, camFocus.y + 0.25, camFocus.z);
      cam.lookAt(camFocus.x + player.camFocusDir.x, camFocus.y + 0.25 + player.camFocusDir.y, camFocus.z + player.camFocusDir.z);
    } else if (state.cameraMode === 'fps' || player.sniperZoomActive) {
      const eyeY = player.crouching ? 0.30 : (VPR.eyeHeight > 0 ? VPR.eyeHeight : 1.52);
      cam.position.set(player.pos.x, player.pos.y + eyeY, player.pos.z);
      const cosP = Math.cos(player.pitch);
      _camLookTarget.set(
        cam.position.x + Math.sin(player.yaw) * cosP,
        cam.position.y + Math.sin(player.pitch),
        cam.position.z + Math.cos(player.yaw) * cosP
      );
      cam.lookAt(_camLookTarget);
    } else if (state.cameraMode === 'overhead') {
      const sameScreenMulti = state.playerCount > 1 && state.localLayout === 'same';
      const activeList = sameScreenMulti ? players.filter(Boolean).slice(0, state.playerCount) : [player];
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, avgY = 0;
      for (const pl of activeList) {
        minX = Math.min(minX, pl.pos.x);
        maxX = Math.max(maxX, pl.pos.x);
        minZ = Math.min(minZ, pl.pos.z);
        maxZ = Math.max(maxZ, pl.pos.z);
        avgY += pl.pos.y;
      }
      avgY = activeList.length ? avgY / activeList.length : player.pos.y;
      const cx = sameScreenMulti && isFinite(minX) ? (minX + maxX) * 0.5 : player.pos.x;
      const cz = sameScreenMulti && isFinite(minZ) ? (minZ + maxZ) * 0.5 : player.pos.z;
      const span = sameScreenMulti && isFinite(minX) ? Math.hypot(maxX - minX, maxZ - minZ) : 0;
      const zoomScale = sameScreenMulti ? Math.max(1.0, Math.min(2.6, 1.0 + span * 0.085)) : 1.0;
      const heightOff = (VPR.height > 0 ? VPR.height : 15.5) * zoomScale;
      const backOff = (typeof VPR.back === 'number' ? VPR.back : 8.5) * zoomScale;
      const ox2 = camFocus ? camFocus.x : cx, oz2 = camFocus ? camFocus.z : cz, oy2 = camFocus ? camFocus.y : avgY;
      cam.position.set(ox2, oy2 + heightOff, oz2 + backOff);
      cam.lookAt(ox2, oy2 + 0.6, oz2);
    } else {
      const sameScreenMulti = state.playerCount > 1 && state.localLayout === 'same';
      const activeList = sameScreenMulti ? players.filter(Boolean).slice(0, state.playerCount) : [player];
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, avgY = 0;
      for (const pl of activeList) {
        minX = Math.min(minX, pl.pos.x);
        maxX = Math.max(maxX, pl.pos.x);
        minZ = Math.min(minZ, pl.pos.z);
        maxZ = Math.max(maxZ, pl.pos.z);
        avgY += pl.pos.y;
      }
      avgY = activeList.length ? avgY / activeList.length : player.pos.y;
      const cx = sameScreenMulti && isFinite(minX) ? (minX + maxX) * 0.5 : player.pos.x;
      const cz = sameScreenMulti && isFinite(minZ) ? (minZ + maxZ) * 0.5 : player.pos.z;
      const span = sameScreenMulti && isFinite(minX) ? Math.hypot(maxX - minX, maxZ - minZ) : 0;
      const baseDist = (VPR.distance > 0 ? VPR.distance : (player.orbitDist || 10.5)) * (window.LevelProps ? LevelProps.get().zoom : 1);
      const dist = sameScreenMulti ? Math.max(baseDist, Math.min(34, baseDist + span * (typeof VPR.spanZoom === 'number' ? VPR.spanZoom : 0.95))) : baseDist;
      const opx = VPR.pitch > 0 ? VPR.pitch : player.orbitPitch;   // a view can lock the camera tilt
      const ox = Math.sin(player.orbitYaw) * Math.cos(opx) * dist;
      const oy = Math.sin(opx) * dist + (typeof VPR.height === 'number' ? VPR.height : 1.6);
      const oz = Math.cos(player.orbitYaw) * Math.cos(opx) * dist;
      const fx2 = camFocus ? camFocus.x : cx, fz2 = camFocus ? camFocus.z : cz, fy2 = camFocus ? camFocus.y : avgY;
      cam.position.set(fx2 + ox, fy2 + oy, fz2 + oz);
      cam.lookAt(fx2, fy2 + (typeof VPR.lookUp === 'number' ? VPR.lookUp : 1.0), fz2);
    }
  }

  // where a player's viewport cell is on screen, in % of the window (used by screen-effect overlays)
  function playerViewPct(i) {
    if (state.playerCount <= 1) return { left: 0, top: 0, w: 100, h: 100 };
    const { cols, rows } = computeSplitGrid(state.playerCount);
    return { left: (i % cols) * 100 / cols, top: Math.floor(i / cols) * 100 / rows, w: 100 / cols, h: 100 / rows };
  }

  let lastSplitSignature = '';
  function isPlayerUsingJetpack(player) {
    if (!player) return false;
    const eq = typeof getEquippedItemForPlayer === 'function' ? getEquippedItemForPlayer(player) : null;
    return !!(eq?.id === 'jetpack' || player.jetpackActive || player.jetpackOpen);
  }

  function renderJetpackFuelSquareHtml(player, idAttr = '') {
    if (!isPlayerUsingJetpack(player)) return '';
    const maxF = typeof player?.jetpackMaxFuel === 'number' && player.jetpackMaxFuel > 0 ? player.jetpackMaxFuel : 100;
    const rawF = typeof player?.jetpackFuel === 'number' ? Math.max(0, Math.min(maxF, player.jetpackFuel)) : maxF;
    const pct = Math.max(0, Math.min(100, (rawF / maxF) * 100));
    const fillColor = pct <= 20 ? '#ef4444' : (player?.jetpackActive || player?.jetpackOpen ? '#c084fc' : '#a855f7');
    const idPart = idAttr ? ` id="${idAttr}"` : '';
    return `<span title="Jetpack Fuel (${Math.round(pct)}%)" style="display:inline-flex;align-items:flex-end;vertical-align:middle;width:12px;height:12px;border:2px solid #000000;background:#0f172a;overflow:hidden;border-radius:1px;flex-shrink:0;"><span${idPart} style="display:block;width:100%;height:${pct}%;background:${fillColor};transition:height 80ms linear;"></span></span>`;
  }

  function renderSprintSquareHtml(player, idAttr = '', jetpackIdAttr = '') {
    const curE = Math.max(0, Math.min(100, typeof player?.sprintEnergy === 'number' ? player.sprintEnergy : 100));
    const pct = Math.max(0, Math.min(100, curE));
    const fillColor = player?.sprintDepletedLock ? '#f59e0b' : (pct <= 20 ? '#f43f5e' : '#22d3ee');
    const idPart = idAttr ? ` id="${idAttr}"` : '';
    const sprintSq = `<span title="Sprint Energy (${Math.round(curE)}%)" style="display:inline-flex;align-items:flex-end;vertical-align:middle;width:12px;height:12px;border:2px solid #000000;background:#0f172a;overflow:hidden;border-radius:1px;flex-shrink:0;"><span${idPart} style="display:block;width:100%;height:${pct}%;background:${fillColor};transition:height 80ms linear;"></span></span>`;
    return sprintSq + renderJetpackFuelSquareHtml(player, jetpackIdAttr);
  }

  function updateSplitScreenOverlays(forceRebuild = false) {
    const overlay = document.getElementById('split-grid-overlay');
    const crossContainer = document.getElementById('split-crosshairs-container');
    if (!overlay || !crossContainer) return;

    const isSplit = state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split';
    const facingPosKey = (state.cameraMode === 'third' || state.cameraMode === 'overhead')
      ? players.slice(0, state.playerCount).map(pl => pl ? `${Math.round(pl.pos.x*4)}_${Math.round(pl.pos.z*4)}_${Math.round((pl.yaw||0)*12)}` : '').join('|')
      : '';
    const editHudActive = (state.screen === 'edit' && !state.isPreviewingEdit);
    const sig = `${isSplit}-${state.playerCount}-${state.cameraMode}-${facingPosKey}-${editHudActive ? 'e' : 'p'}`;

    if (!isSplit) {
      const p1 = players[0];
      const showSoloEditPicker = !!(state.screen === 'edit' && !state.isPreviewingEdit && p1 && p1.blockPickerOpen);
      const activeSoloTab = resolveEditTabId(p1 && p1.blockPickerTab);
      const allTiles = getEditTilesForTab(activeSoloTab);
      const blockKeys = allTiles.map(t => t.id);
      const pickerIdx = (p1 && typeof p1.blockPickerIndex === 'number')
        ? ((p1.blockPickerIndex % Math.max(1, allTiles.length)) + Math.max(1, allTiles.length)) % Math.max(1, allTiles.length)
        : 0;

      const soloPickerSig = `${activeSoloTab}|${pickerIdx}|${allTiles.length}|${allTiles[0]?.id || ''}|${allTiles[allTiles.length - 1]?.id || ''}|${window.TilesetEngine?.isUsingFallback?.() ? 1 : 0}`;
      const soloCanvasLive = showSoloEditPicker ? document.getElementById('tile-preview-3d-canvas-solo') : null;
      const soloPickerReuse = !!(soloCanvasLive && overlay.contains(soloCanvasLive) && overlay.dataset.soloPickerSig === soloPickerSig);

      if (showSoloEditPicker && soloPickerReuse) {
        // Same tab/selection and DOM still alive: don't rebuild the overlay or canvas, just refresh the preview.
        overlay.classList.remove('hidden');
        syncTile3DPreviewCanvas('solo', allTiles[pickerIdx] || allTiles[0]);
      } else if (showSoloEditPicker) {
        pruneTilePreviewRenderers(['solo']);
        overlay.dataset.soloPickerSig = soloPickerSig;
        overlay.style.background = 'transparent';
        overlay.classList.remove('hidden');
        overlay.innerHTML = `
          <div style="position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(54rem,calc(100vw - 2rem));height:66vh;pointer-events:none;display:flex;flex-direction:column;">
            <div class="glass-panel border border-amber-400/70 rounded-xl p-3 text-xs font-mono-code text-slate-100 w-full h-full flex flex-col pointer-events-auto">
              <div class="flex items-center justify-between gap-2 mb-2 shrink-0">
                <div class="font-bold text-amber-300">P1 Choose Tile • L1/R1: Tab • D-Pad/Stick: Move • X / □: Select • ○ / R3: Close</div>
                <div class="text-[10px] px-2 py-0.5 rounded border ${window.TilesetEngine?.isUsingFallback?.() ? 'bg-amber-950/80 border-amber-500/60 text-amber-300' : 'bg-emerald-950/70 border-emerald-500/50 text-emerald-300'}">${window.TilesetEngine?.isUsingFallback?.() ? 'Internal Backup Tiles (tiles.json fallback)' : 'Loaded: data/tiles.json'}</div>
              </div>
              <div class="flex flex-wrap items-center gap-1 mb-2 shrink-0 border-b border-slate-700/80 pb-2">
                ${EDIT_TILE_TABS.map(tab => {
                  const isTabActive = tab.id === activeSoloTab;
                  return `<button type="button" data-picker-tab="${tab.id}" class="tile-picker-tab-btn px-2 py-1 rounded text-[11px] font-bold border cursor-pointer ${isTabActive ? 'bg-amber-400/35 border-amber-300 text-white' : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:bg-slate-800'}">${tab.label}</button>`;
                }).join('')}
              </div>
              <div class="grid grid-cols-1 md:grid-cols-3 gap-3 flex-1 min-h-0 overflow-hidden">
                <div id="solo-tile-picker-scroll" class="md:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-1.5 overflow-y-auto pr-1 h-full content-start">
                  ${allTiles.map((tileItem, bIdx) => {
                    const sel = bIdx === pickerIdx;
                    return `<button type="button" data-picker-idx="${bIdx}" data-tile-id="${tileItem.id}" class="tile-picker-choice px-2 py-1.5 rounded border truncate flex items-center gap-1.5 text-left cursor-pointer ${sel ? 'bg-amber-400/35 border-amber-300 text-white font-extrabold' : 'bg-slate-900/85 border-slate-700/80 text-slate-300 hover:bg-slate-800'}"><span class="w-2.5 h-2.5 ${tileItem.isCollectible ? 'rounded-full' : 'rounded-sm'} shrink-0" style="background:${tileItem.hex}"></span><span class="truncate">${tileItem.label}</span></button>`;
                  }).join('')}
                </div>
                <div class="rounded-xl bg-slate-950/90 border border-slate-800 p-2.5 flex flex-col items-center justify-between gap-1.5">
                  <div class="w-full flex items-center justify-between text-[11px]">
                    <span class="font-bold text-cyan-300 truncate">${(allTiles[pickerIdx]?.label || 'Tile Preview')}</span>
                    <span class="text-slate-400 shrink-0">${(allTiles[pickerIdx]?.id || '')}</span>
                  </div>
                  <canvas id="tile-preview-3d-canvas-solo" width="190" height="170" class="my-0.5 rounded-lg bg-slate-900/90 border border-slate-800/90 cursor-grab"></canvas>
                  <div class="w-full text-[10px] text-slate-300 bg-slate-900/90 border border-slate-800 rounded p-1.5 space-y-0.5">
                    ${(() => {
                      const selTile = allTiles[pickerIdx];
                      const looked = selTile ? (window.TilesetEngine?.lookup?.(selTile.id) || null) : null;
                      const d = looked?.data || selTile?.data || {};
                      const dims = d.dimensions3d || { x: 1, y: 1, z: 1 };
                      const partsCnt = Array.isArray(d.parts) ? d.parts.length : 1;
                      const grpName = looked?.group || selTile?.group || activeSoloTab;
                      return `<div>Group: <span class="text-amber-300">${escapeHtmlStr(String(grpName))}</span> • Parts: <span class="text-cyan-300">${partsCnt}</span></div>
                              <div>3D Size: <span class="text-emerald-300">${Number(dims.x || 1).toFixed(2)}×${Number(dims.y || 1).toFixed(2)}×${Number(dims.z || 1).toFixed(2)}</span> • Color: <span class="font-mono-code">${escapeHtmlStr(String(d.hex || selTile?.hex || '#94a3b8'))}</span></div>`;
                    })()}
                  </div>
                  <div class="text-[10px] text-slate-400 text-center">Drag Preview to Rotate</div>
                </div>
              </div>
            </div>
          </div>
        `;
        overlay.querySelectorAll('.tile-picker-tab-btn').forEach(tabBtn => {
          tabBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (p1) {
              p1.blockPickerTab = resolveEditTabId(tabBtn.dataset.pickerTab);
              p1.blockPickerIndex = 0;
              updateSplitScreenOverlays(true);
            }
          });
        });
        const scrollBox = document.getElementById('solo-tile-picker-scroll');
        const activeTileEl = scrollBox?.querySelector(`[data-picker-idx="${pickerIdx}"]`);
        if (activeTileEl && scrollBox) {
          activeTileEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        const soloPreviewCanvas = document.getElementById('tile-preview-3d-canvas-solo');
        if (soloPreviewCanvas) {
          let dragging = false, lastX = 0, lastY = 0;
          soloPreviewCanvas.addEventListener('pointerdown', (ev) => {
            dragging = true; lastX = ev.clientX; lastY = ev.clientY;
            try { soloPreviewCanvas.setPointerCapture(ev.pointerId); } catch {}
          });
          soloPreviewCanvas.addEventListener('pointermove', (ev) => {
            if (!dragging) return;
            const dx = ev.clientX - lastX, dy = ev.clientY - lastY;
            lastX = ev.clientX; lastY = ev.clientY;
            rotateTilePreviewAngles('solo', dx * 0.015, dy * 0.015);
          });
          soloPreviewCanvas.addEventListener('pointerup', () => { dragging = false; });
          soloPreviewCanvas.addEventListener('pointercancel', () => { dragging = false; });
        }
        syncTile3DPreviewCanvas('solo', allTiles[pickerIdx] || allTiles[0]);
        scrollBox?.querySelectorAll('.tile-picker-choice').forEach(btn => {
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const chosenId = btn.dataset.tileId;
            const chosenIdx = parseInt(btn.dataset.pickerIdx || '0', 10) || 0;
            if (chosenId && p1) {
              p1.editBlockType = chosenId;
              p1.blockPickerIndex = chosenIdx;
              p1.blockPickerOpen = false;
              state.editSelectedBlock = chosenId;
              renderEditPalette();
              updateHudStats();
              showToast(`Selected Tile: ${btn.textContent?.trim() || chosenId}`);
            }
          });
        });
      } else {
        delete overlay.dataset.soloPickerSig;
        pruneTilePreviewRenderers([]);
        const staleSoloCanvas = document.getElementById('tile-preview-3d-canvas-solo');
        if (staleSoloCanvas && staleSoloCanvas.parentNode) {
          staleSoloCanvas.parentNode.removeChild(staleSoloCanvas);
        }
        overlay.innerHTML = '';
        overlay.style.cssText = '';
        overlay.style.background = 'none';
        overlay.style.backdropFilter = 'none';
        overlay.style.webkitBackdropFilter = 'none';
        overlay.style.filter = 'none';
        overlay.classList.add('hidden');
      }

      const sniperOn = !!(state.screen !== 'menu' && p1 && p1.sniperZoomActive);
      const isFacingWorldCross = !!(state.screen !== 'menu' && p1 && !sniperOn && (state.cameraMode === 'third' || state.cameraMode === 'overhead'));
      const showCross = !!(state.screen !== 'menu' && (state.cameraMode === 'fps' || isFacingWorldCross || sniperOn));
      let crossX = 50;
      let crossY = 50;
      if (isFacingWorldCross) {
        const frontPt = getPlayerFrontTargetWorldPos(p1);
        const projected = projectWorldPointToViewportPct(frontPt, camera, 0, 0, 100, 100);
        if (projected) {
          crossX = projected.x;
          crossY = projected.y;
        }
      }
      const nextSig = isFacingWorldCross
        ? `solo-world-${Math.round(crossX * 2)}-${Math.round(crossY * 2)}-${showSoloEditPicker}-${pickerIdx}`
        : `solo-${showCross}-${sniperOn}-${sniperOn ? Math.round(p1.sniperZoomPct || 20) : 0}-${showSoloEditPicker}-${pickerIdx}`;
      if (nextSig !== lastSplitSignature) {
        lastSplitSignature = nextSig;
        if (sniperOn) {
          crossContainer.innerHTML = `
            <div class="sniper-scope-ring" style="left:50%;top:50%;width:320px;height:320px;"></div>
            <div class="crosshair" data-p="0" style="left:50%;top:50%;"></div>
            <div class="sniper-zoom-badge" style="left:50%;top:calc(50% + 172px);">SNIPER ${Math.round(p1.sniperZoomPct || 20)}% &bull; L2 Out / R2 In &bull; Circle/RMB Exit</div>
          `;
        } else if (showCross) {
          crossContainer.innerHTML = `<div class="crosshair" data-p="0" style="left:${crossX}%;top:${crossY}%;"></div>`;
        } else {
          crossContainer.innerHTML = '';
        }
      }
      return;
    }

    overlay.classList.remove('hidden');
    if (!forceRebuild && sig === lastSplitSignature) {
      for (let idx = 0; idx < state.playerCount; idx++) {
        const p = players[idx];
        if (!p) continue;
        const hpRounded = Math.round(p.hp);
        if (p._uiHp !== hpRounded) {
          p._uiHp = hpRounded;
          const hpEl = document.getElementById(`split-hp-${idx}`);
          if (hpEl) hpEl.textContent = hpRounded;
        }
        const pts = p.points || 0;
        if (p._uiPts !== pts) {
          p._uiPts = pts;
          const ptsEl = document.getElementById(`split-pts-${idx}`);
          if (ptsEl) ptsEl.textContent = pts;
        }
        const killsVal = p.kills || 0;
        if (p._uiKills !== killsVal) {
          p._uiKills = killsVal;
          const kEl = document.getElementById(`split-kills-${idx}`);
          if (kEl) kEl.textContent = killsVal;
        }
        const deathsVal = p.deaths || 0;
        if (p._uiDeaths !== deathsVal) {
          p._uiDeaths = deathsVal;
          const dEl = document.getElementById(`split-deaths-${idx}`);
          if (dEl) dEl.textContent = deathsVal;
        }
        const liveToast = (p._editToastBanner && p._editToastBanner.text && Date.now() < (p._editToastBanner.expiresAt || 0))
          ? p._editToastBanner.text
          : '';
        if (p._uiEditToast !== liveToast) {
          p._uiEditToast = liveToast;
          const toastEl = document.getElementById(`split-toast-${idx}`);
          if (toastEl) {
            toastEl.textContent = liveToast;
            toastEl.style.display = liveToast ? '' : 'none';
          }
        }
        const liveMsg = getPlayerActionMessage(p);
        if (p._uiActionMsg !== liveMsg) {
          p._uiActionMsg = liveMsg;
          const msgEl = document.getElementById(`split-msg-${idx}`);
          if (msgEl) {
            msgEl.textContent = liveMsg;
            msgEl.style.display = liveMsg ? '' : 'none';
          }
        }
        if (p._uiSlot !== p.selectedSlotIndex) {
          p._uiSlot = p.selectedSlotIndex;
          const wepEl = document.getElementById(`split-wep-${idx}`);
          if (wepEl) {
            const it = getEquippedItemForPlayer(p);
            wepEl.textContent = `${it.icon} ${it.name}`;
          }
          const barEl = document.getElementById(`split-wepbar-${idx}`);
          if (barEl) {
            barEl.querySelectorAll('[data-split-slot]').forEach(btn => {
              const sIdx = parseInt(btn.dataset.splitSlot, 10);
              const active = sIdx === p.selectedSlotIndex;
              btn.className = `px-1.5 py-0.5 rounded text-[10px] font-semibold border pointer-events-auto cursor-pointer ${
                active
                  ? 'bg-emerald-500/35 border-emerald-300 text-white'
                  : 'bg-slate-900/80 border-slate-700/80 text-slate-300 hover:bg-slate-800'
              }`;
            });
          }
        }
      }
      return;
    }

    lastSplitSignature = sig;
    for (const pl of players) {
      if (pl) {
        pl._uiKills = undefined;
        pl._uiDeaths = undefined;
      }
    }
    const { cols, rows } = computeSplitGrid(state.playerCount);
    let html = '';
    let crossHtml = '';

    for (let i = 0; i < state.playerCount; i++) {
      const p = players[i];
      if (!p) continue;
      const pal = GameConfig.PLAYER_PALETTES[i] || GameConfig.PLAYER_PALETTES[0];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const leftPct = (col / cols) * 100;
      const topPct = (row / rows) * 100;
      const wPct = 100 / cols;
      const hPct = 100 / rows;
      const eq = getEquippedItemForPlayer(p);

      const topOffsetClass = row === 0 ? 'mt-12' : 'mt-2';

      const weaponButtons = (p.inventory || []).map((itemId, sIdx) => {
        const item = GameConfig.ITEM_DEFS[itemId] || GameConfig.ITEM_DEFS.punch;
        const active = sIdx === p.selectedSlotIndex;
        return `<button type="button" data-split-player="${i}" data-split-slot="${sIdx}"
          class="px-1.5 py-0.5 rounded text-[10px] font-semibold border pointer-events-auto cursor-pointer ${
            active
              ? 'bg-emerald-500/35 border-emerald-300 text-white'
              : 'bg-slate-900/80 border-slate-700/80 text-slate-300 hover:bg-slate-800'
          }" title="${item.name}">${item.icon}${weaponHud(p, itemId)}</button>`;
      }).join('');

      const activeSplitTab = resolveEditTabId(p.blockPickerTab);
      const allSplitTiles = getEditTilesForTab(activeSplitTab);
      const pickerIdx = typeof p.blockPickerIndex === 'number'
        ? ((p.blockPickerIndex % Math.max(1, allSplitTiles.length)) + Math.max(1, allSplitTiles.length)) % Math.max(1, allSplitTiles.length)
        : 0;
      const pickerHtml = (state.screen === 'edit' && !state.isPreviewingEdit && p.blockPickerOpen)
        ? `<div style="position:fixed;left:${leftPct + wPct * 0.5}%;top:${topPct + hPct * 0.5}%;transform:translate(-50%,-50%);width:min(${Math.max(28, wPct * 0.90)}vw,94%);height:${Math.max(24, hPct * 0.64)}vh;" class="glass-panel border border-amber-400/60 rounded-xl p-2.5 text-[11px] font-mono-code text-slate-100 flex flex-col pointer-events-auto">
             <div class="flex items-center justify-between gap-2 mb-1 shrink-0">
               <div class="font-bold text-amber-300">P${i + 1} Choose Tile • L1/R1: Tab • D-Pad/Stick: Move • X/□: Select • ○/R3: Close</div>
               <div class="text-[9px] px-1.5 py-0.5 rounded border ${window.TilesetEngine?.isUsingFallback?.() ? 'bg-amber-950/80 border-amber-500/60 text-amber-300' : 'bg-emerald-950/70 border-emerald-500/50 text-emerald-300'}">${window.TilesetEngine?.isUsingFallback?.() ? 'Fallback Copy' : 'tiles.json'}</div>
             </div>
             <div class="flex flex-wrap items-center gap-1 mb-1.5 shrink-0 border-b border-slate-700/80 pb-1">
               ${EDIT_TILE_TABS.map(tab => {
                 const isTabActive = tab.id === activeSplitTab;
                 return `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${isTabActive ? 'bg-amber-400/35 border-amber-300 text-white' : 'bg-slate-900/80 border-slate-700 text-slate-300'}">${tab.label}</span>`;
               }).join('')}
             </div>
             <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1 min-h-0 overflow-hidden">
               <div id="split-tile-picker-scroll-${i}" class="sm:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-1 overflow-y-auto pr-1 h-full content-start">
                 ${allSplitTiles.map((tileItem, bIdx) => {
                   const sel = bIdx === pickerIdx;
                   return `<div data-split-picker-idx="${bIdx}" class="px-1.5 py-1 rounded border truncate flex items-center gap-1 ${sel ? 'bg-amber-400/30 border-amber-300 text-white font-extrabold' : 'bg-slate-900/80 border-slate-700/80 text-slate-300'}"><span class="w-2 h-2 ${tileItem.isCollectible ? 'rounded-full' : 'rounded-sm'} shrink-0" style="background:${tileItem.hex}"></span><span class="truncate">${tileItem.label}</span></div>`;
                 }).join('')}
               </div>
               <div class="rounded-lg bg-slate-950/90 border border-slate-800 p-1.5 flex flex-col items-center justify-between">
                 <div class="w-full text-[10px] font-bold text-cyan-300 truncate text-center">${(allSplitTiles[pickerIdx]?.label || 'Preview')}</div>
                 <canvas id="tile-preview-3d-canvas-p${i}" width="128" height="128" class="rounded bg-slate-900/90 border border-slate-800/90"></canvas>
                 <div class="text-[9px] text-slate-400 text-center">3D Preview</div>
               </div>
             </div>
           </div>`
        : '';

      html += `
        <div style="position:fixed;left:${leftPct}%;top:${topPct}%;width:${wPct}%;height:${hPct}%;border:2px solid ${pal.dividerColor};pointer-events:none;display:flex;flex-direction:column;justify-content:space-between;">
          ${editHudActive ? '' : `<div class="mt-2 mx-2 self-start inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg text-[11px] font-mono-code border ${pal.badgeClass}">
            <strong>P${i + 1}</strong>
            <span>&#10084; <span id="split-hp-${i}">${Math.round(p.hp)}</span></span>
            <span>&#9733; <span id="split-pts-${i}">${p.points || 0}</span></span>
            <span id="split-wep-${i}">${eq.icon} ${eq.name}</span>
            <span>K:<span id="split-kills-${i}">${p.kills || 0}</span></span>
            <span>D:<span id="split-deaths-${i}">${p.deaths || 0}</span></span>
            ${renderSprintSquareHtml(p, `split-sprint-sq-${i}`, `split-jetpack-sq-${i}`)}
          </div>`}
          ${pickerHtml}
          <div class="mb-2 mx-2 self-center flex flex-col items-center gap-1 pointer-events-none">
            <div id="split-toast-${i}" style="${(p._editToastBanner && p._editToastBanner.text && Date.now() < (p._editToastBanner.expiresAt || 0)) ? '' : 'display:none;'}" class="px-2.5 py-0.5 rounded-md border border-amber-400/70 bg-slate-950/95 text-amber-200 font-mono-code text-[10px] font-bold shadow">
              ${(p._editToastBanner && p._editToastBanner.text && Date.now() < (p._editToastBanner.expiresAt || 0)) ? escapeHtmlStr(p._editToastBanner.text) : ''}
            </div>
            <div id="split-msg-${i}" style="${getPlayerActionMessage(p) ? '' : 'display:none;'}" class="px-2.5 py-0.5 rounded-md border border-cyan-400/60 bg-slate-950/90 text-cyan-200 font-mono-code text-[10px] font-bold shadow">
              ${getPlayerActionMessage(p)}
            </div>
            <div id="split-wepbar-${i}" class="flex flex-wrap items-center justify-center gap-1 px-2 py-1 rounded-xl glass-panel pointer-events-auto">
            ${weaponButtons}
            </div>
          </div>
        </div>
      `;

      if (state.cameraMode === 'fps' || state.cameraMode === 'third' || state.cameraMode === 'overhead' || p.sniperZoomActive) {
        let cx = leftPct + wPct * 0.5;
        let cy = topPct + hPct * 0.5;
        if (!p.sniperZoomActive && (state.cameraMode === 'third' || state.cameraMode === 'overhead')) {
          const frontPt = getPlayerFrontTargetWorldPos(p);
          const projected = projectWorldPointToViewportPct(frontPt, playerCameras[i] || camera, leftPct, topPct, wPct, hPct);
          if (projected) {
            cx = projected.x;
            cy = projected.y;
          }
        }
        if (p.sniperZoomActive) {
          crossHtml += `<div class="sniper-scope-ring" style="left:${cx}%;top:${cy}%;width:210px;height:210px;"></div>`;
          crossHtml += `<div class="sniper-zoom-badge" style="left:${cx}%;top:calc(${cy}% + 114px);">P${i + 1} ${Math.round(p.sniperZoomPct || 20)}%</div>`;
        }
        crossHtml += `<div class="crosshair" data-p="${i}" style="left:${cx}%;top:${cy}%;"></div>`;
      }
    }

    const anySplitPickerOpen = players.slice(0, state.playerCount).some(pl => !!(pl && pl.blockPickerOpen));
    if (!anySplitPickerOpen) {
      overlay.style.background = 'none';
      overlay.style.backdropFilter = 'none';
      overlay.style.webkitBackdropFilter = 'none';
      overlay.style.filter = 'none';
    }
    overlay.innerHTML = html;
    crossContainer.innerHTML = crossHtml;
    pruneTilePreviewRenderers(
      players.slice(0, state.playerCount).map((pl, i) => (pl && pl.blockPickerOpen ? `p${i}` : null)).filter(Boolean)
    );
    for (let i = 0; i < state.playerCount; i++) {
      const p = players[i];
      if (!p || !p.blockPickerOpen) {
        disposeTilePreviewRenderer(`p${i}`);
        continue;
      }
      const splitScroll = document.getElementById(`split-tile-picker-scroll-${i}`);
      const splitTiles = getEditTilesForTab(resolveEditTabId(p.blockPickerTab));
      const sIdx = typeof p.blockPickerIndex === 'number'
        ? ((p.blockPickerIndex % Math.max(1, splitTiles.length)) + Math.max(1, splitTiles.length)) % Math.max(1, splitTiles.length)
        : 0;
      const activeEl = splitScroll?.querySelector(`[data-split-picker-idx="${sIdx}"]`);
      if (activeEl && splitScroll) {
        activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      syncTile3DPreviewCanvas(`p${i}`, splitTiles[sIdx] || splitTiles[0]);
    }

    overlay.querySelectorAll('[data-split-player]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pIdx = parseInt(btn.dataset.splitPlayer, 10);
        const sIdx = parseInt(btn.dataset.splitSlot, 10);
        if (players[pIdx]) {
          selectPlayerWeaponSlot(players[pIdx], sIdx);
          updateSplitScreenOverlays(false);
        }
      });
    });
  }
  
	function renderForPlayerView(targetCam, viewerPlayer) {
    if (!targetCam) return;
    const rig = viewerPlayer?.rig;
    const hideOwnBodyExceptHands = state.screen !== 'menu' && (state.cameraMode === 'fps' || !!viewerPlayer?.sniperZoomActive) && !!rig && !viewerPlayer?.ctlRocket;   // steering a rocket: you can see yourself, standing still

    const partsToHide = rig
      ? [rig.headGroup, rig.torso, rig.leftLegPivot, rig.rightLegPivot, rig.tailPivot].filter(Boolean)
      : [];
    const prevStates = partsToHide.map(obj => obj.visible);

    if (hideOwnBodyExceptHands) {
      for (const obj of partsToHide) {
        obj.visible = false;
      }
    }
    try {
      if (Array.isArray(players)) { for (const pl of players) updatePlayerJetpackFuelBar(pl); }
      window.WorldEngine?.setActiveViewerSelectionVisibility?.(viewerPlayer?.id ?? 0);
      window.ParticleEngine?.beforeRender?.(targetCam);
      window.StoryGame?.applyCamera(targetCam);   // story scenes and battles frame the action
      window.GameplayEngine?.gxBeforeRender?.(viewerPlayer, targetCam);   // thermal heat shapes / own invisibility preview
      renderer.render(scene, targetCam);
    } finally {
      window.GameplayEngine?.gxAfterRender?.(viewerPlayer);
      partsToHide.forEach((obj, idx) => {
        obj.visible = prevStates[idx];
      });
    }
  }

  function renderScene() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isSplit = state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split' && !window.VRView?.presenting();   // VR shows player 1

    if (!isSplit) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, w, h);
      if (players[0]) {
        updatePlayerCamera(camera, players[0], w / h);
        const isEditActiveFrame = (state.screen === 'edit' && !state.isPreviewingEdit);
        WorldEngine?.updateEditFloorGrid?.(isEditActiveFrame, state.mapBounds);
        if (state.cameraMode === 'mouse') {
          window.GameplayEngine?.updateMouseModeFrame?.();
          if (isEditActiveFrame && window.InputEngine?.updateRaycastTarget) {
            window.InputEngine.updateRaycastTarget();
          }
        }
        if (state.screen !== 'menu' && WorldEngine.hoverBox) {
          if (state.cameraMode === 'mouse' && window.InputEngine) {
            const aimedBlock = window.InputEngine.getAimedBlock();
            const placeCell = window.InputEngine.getAimedPlacePosition();
            const targetCube = (state.screen === 'edit' && !state.isPreviewingEdit)
              ? (aimedBlock || placeCell)
              : (aimedBlock || placeCell);
            if (targetCube) {
              WorldEngine.hoverBox.position.set(targetCube.x, targetCube.y, targetCube.z);
              if (WorldEngine.hoverBox.material?.color) WorldEngine.hoverBox.material.color.setHex(0xfef08a);
              WorldEngine.hoverBox.visible = true;
            } else {
              WorldEngine.hoverBox.visible = false;
              if (WorldEngine.hoverFaceHighlight) WorldEngine.hoverFaceHighlight.visible = false;
            }
          } else if (window.InputEngine && InputEngine.isFrontMode && InputEngine.isFrontMode()) {
            // the selected tile = the tile in front of the player (also what every action uses)
            const ft = InputEngine.frontTile(players[0]);
            const at = ft && (ft.block || ft.cell);
            if (at) { WorldEngine.hoverBox.scale.set(1, 1, 1); WorldEngine.hoverBox.position.set(at.x, at.y, at.z); WorldEngine.hoverBox.visible = true; }
            else WorldEngine.hoverBox.visible = false;
          } else if (state.cameraMode === 'fps' && state.screen === 'edit' && !state.isPreviewingEdit && window.InputEngine) {
            window.InputEngine.updateRaycastTarget();
            const aimedBlock = window.InputEngine.getAimedBlock();
            const targetCube = aimedBlock || window.InputEngine.getAimedPlacePosition();
            if (targetCube) {
              WorldEngine.hoverBox.scale.set(1, 1, 1);
              WorldEngine.hoverBox.position.set(targetCube.x, targetCube.y, targetCube.z);
              if (WorldEngine.hoverBox.material?.color) WorldEngine.hoverBox.material.color.setHex(0xfef08a);
              WorldEngine.hoverBox.visible = true;
            }
          }
        }
      }
      if (state.screen === 'edit' && !state.isPreviewingEdit && WorldEngine.hoverBox && players[0]) {
        const spTarget = window.GameplayEngine?.getAimedSpecialObject?.(players[0]);
        if (spTarget) {
          if (WorldEngine.hoverBox.material?.color) WorldEngine.hoverBox.material.color.setHex(0xfef08a);
          if (spTarget.kind === 'car' && spTarget.car?.pos) {
            const sc = spTarget.car.scale || 1.0;
            WorldEngine.hoverBox.position.set(spTarget.car.pos.x, (spTarget.car.pos.y || 0) + 0.65 * sc, spTarget.car.pos.z);
            WorldEngine.hoverBox.scale.set(2.0 * sc, 1.3 * sc, 3.2 * sc);
            WorldEngine.hoverBox.visible = true;
          } else if (spTarget.kind === 'swing' && spTarget.swing?.pos) {
            const sc = spTarget.swing.scale || 1.0;
            WorldEngine.hoverBox.position.set(spTarget.swing.pos.x, (spTarget.swing.pos.y || 0) + 1.6 * sc, spTarget.swing.pos.z);
            WorldEngine.hoverBox.scale.set(2.5 * sc, 3.2 * sc, 2.2 * sc);
            WorldEngine.hoverBox.visible = true;
          } else if (spTarget.kind === 'slide' && spTarget.slide?.pos) {
            const sc = spTarget.slide.scale || 1.0;
            WorldEngine.hoverBox.position.set(spTarget.slide.pos.x, (spTarget.slide.pos.y || 0) + 1.4 * sc, spTarget.slide.pos.z);
            WorldEngine.hoverBox.scale.set(2.0 * sc, 2.8 * sc, 4.6 * sc);
            WorldEngine.hoverBox.visible = true;
          } else if (spTarget.kind === 'collectible' && spTarget.collectible?.pos) {
            const sc = spTarget.collectible.scale || 1.0;
            WorldEngine.hoverBox.position.set(spTarget.collectible.pos.x, spTarget.collectible.pos.y, spTarget.collectible.pos.z);
            WorldEngine.hoverBox.scale.setScalar(sc);
            WorldEngine.hoverBox.visible = true;
          } else if (spTarget.kind === 'block' && spTarget.block) {
            const sc = spTarget.block.tileScale || 1.0;
            WorldEngine.hoverBox.position.set(spTarget.block.x, spTarget.block.y, spTarget.block.z);
            WorldEngine.hoverBox.scale.setScalar(sc);
            WorldEngine.hoverBox.visible = true;
          }
        }
      }
      // Draw only the primary player's level; every other level's group is hidden.
      const primaryLevel = WorldEngine.getPlayerContext(players[0]);
      WorldEngine.showOnlyContext(primaryLevel);
      if (!window.VRView?.presenting()) renderer.render(scene, camera);   // in VR every extra pass costs frame rate
	  renderForPlayerView(camera, players[0]);
    } else {
      renderer.setScissorTest(true);
      const { cols, rows } = computeSplitGrid(state.playerCount);
      const cellW = Math.floor(w / cols);
      const cellH = Math.floor(h / rows);

      const viewEntries = [];
      for (let i = 0; i < state.playerCount; i++) {
        const p = players[i];
        const cam = playerCameras[i];
        if (!p || !cam) continue;

        const col = i % cols;
        const row = Math.floor(i / cols);
        const vx = col * cellW;
        const vy = h - (row + 1) * cellH;
        const pRoom = p.roomName || 'frontier';
        viewEntries.push({ p, cam, vx, vy, pRoom });
      }

      const viewsByRoom = new Map();
      for (const entry of viewEntries) {
        if (!viewsByRoom.has(entry.pRoom)) viewsByRoom.set(entry.pRoom, []);
        viewsByRoom.get(entry.pRoom).push(entry);
      }

      for (const [roomName, entries] of viewsByRoom.entries()) {
        // Each viewport draws only its own level. Activating the level also points the
        // per-viewport helpers (camera collision, highlights) at that level's blocks.
        const levelCtx = WorldEngine.activateContext(window.LevelEngine?.ensureLevelContext?.(roomName) || roomName);
        WorldEngine.showOnlyContext(levelCtx);
        const isEditActiveSplit = (state.screen === 'edit' && !state.isPreviewingEdit);
        WorldEngine?.updateEditFloorGrid?.(isEditActiveSplit, state.mapBounds);
        for (const { p, cam, vx, vy } of entries) {
          renderer.setViewport(vx, vy, cellW, cellH);
          renderer.setScissor(vx, vy, cellW, cellH);
          updatePlayerCamera(cam, p, cellW / Math.max(1, cellH));
          if (state.screen !== 'menu' && WorldEngine.hoverBox) {
            window.InputEngine?.computePlayerViewportHighlight?.(p, cam, isEditActiveSplit);
          }
          renderForPlayerView(cam, p);
        }
      }
      renderer.setScissorTest(false);
      window.LevelEngine?.activatePrimaryLevel?.();
    }
  }

  let toastTimeout = null;
  const EDIT_TILE_TABS = window.TilesetEngine?.TABS || [{ id: 'map', label: 'Map' }];

  // Tabs come from the unique groups in tiles.json; fall back to the first tab if a stored id no longer exists.
  function resolveEditTabId(tabId) {
    window.StudioPicker?.syncTabs(EDIT_TILE_TABS);   // the studio's own lists (insects, fish, birds, weapons ...)
    if (tabId && EDIT_TILE_TABS.some(t => t.id === tabId)) return tabId;
    return EDIT_TILE_TABS[0]?.id || 'map';
  }

  function toPickerTileItem(entry) {
    if (!entry) return null;
    const d = entry.data || {};
    return {
      id: entry.name,
      group: entry.group,
      label: d.label || entry.name,
      hex: d.hex || '#94a3b8',
      isCollectible: !!d.isCollectible,
      data: d
    };
  }

  function getCategorizedEditTiles() {
    window.TilesetEngine?.ensureLoaded?.();
    const categories = {
      build: [],
      furniture: [],
      animals: [],
      platforms: [],
      collectable: [],
      movement: [],
      trap: []
    };
    for (const tab of EDIT_TILE_TABS) {
      const list = window.TilesetEngine?.getTilesForGroup?.(tab.id) || [];
      categories[tab.id] = list.map(toPickerTileItem).filter(Boolean);
    }
    return categories;
  }

  function getTabForEditTileId(tileId) {
    if (!tileId) return resolveEditTabId('map');
    if (!window.TilesetEngine?.lookup?.(tileId)) { const e = window.StudioPicker?.find(tileId); if (e) return resolveEditTabId(e.tab); }
    return resolveEditTabId(window.TilesetEngine?.getGroupForTile?.(tileId));
  }

  function getEditTilesForTab(tabId) {
    const id = resolveEditTabId(tabId);
    const out = (window.TilesetEngine?.getTilesForGroup?.(id) || []).map(toPickerTileItem).filter(Boolean);
    for (const e of window.StudioPicker?.entries(id) || []) {
      // the Animals tab keeps its own tiles; the other studio tabs may re-list a tile made earlier
      if (out.some(o => o.id === e.id)) continue;
      out.push({ id: e.id, group: id, label: e.label, hex: e.hex || '#94a3b8', isCollectible: /^collect_/.test(e.id), data: window.TilesetEngine?.lookup?.(e.id)?.data || { label: e.label, hex: e.hex } });
    }
    return out;
  }

  function getAllEditSelectableTiles() {
    window.TilesetEngine?.ensureLoaded?.();
    const all = EDIT_TILE_TABS.flatMap(t => getEditTilesForTab(t.id));
    const seen = new Set();
    return all.filter(item => {
      if (!item || !item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }
  function getPlayerActionMessage(player) {
    if (!player) return '';
    const now = Date.now();
    if (player._actionBanner && player._actionBanner.text && now < (player._actionBanner.expiresAt || 0)) {
      return player._actionBanner.text;
    }
    if ((player.stickyTimer || 0) > 0 && state.playerCount > 1 && state.localLayout === 'split') {
      return `STUCK: ${player.stickyTimer.toFixed(1)}s — Wiggle stick or mash buttons!`;
    }
    if (player.zipState) {
      return `P${player.id + 1} ZIP WIRE (${player.zipState.zipType.toUpperCase()}): Sliding down • Jump to leap off • Circle / Square to disconnect`;
    }
    if (player.uiOpen) return '';
    if (player.activeInteract && window.InventoryEngine) { const ip = InventoryEngine.promptFor(player); if (ip) return ip; }
    if (player.ropeState) {
      return `P${player.id + 1} ROPE: W/S climb • A/D swing (hold with the swing) • Jump to let go`;
    }
    if (player.poleState) {
      return `P${player.id + 1} POLE: hold a direction to swing faster • Jump to release`;
    }
    if (player.activeRope) {
      return `P${player.id + 1} near Rope: Press Square to grab (or Fire)`;
    }
    if (player.activePole) {
      return `P${player.id + 1} near Pole: Press Square to hold on`;
    }
    if (player.activeZipWire) {
      return `P${player.id + 1} near Zip Wire (${player.activeZipWire.zipType.toUpperCase()}): Press Square to attach`;
    }
    if (player.activeTeleportTile) {
      const tpLabel = ['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE'].includes(player.activeTeleportTile.type)
        ? player.activeTeleportTile.type
        : `Teleport #${player.activeTeleportTile.portalNumber} (${(player.activeTeleportTile.portalRole || 'start').toUpperCase()})`;
      return `P${player.id + 1} ${tpLabel}: Press Square to teleport`;
    }
    if (player.isClimbing) {
      return `P${player.id + 1} CLIMBING: WASD to move • Press Climb to drop`;
    }
    if (player.nearClimbSurface) {
      return `P${player.id + 1} next to climbable surface — Press Climb`;
    }
    const nearStuckArrow = window.GameplayEngine?.findNearbyStuckArrow?.(player, 1.85);
    if (nearStuckArrow) {
      return `P${player.id + 1} Arrow: Press Square to collect`;
    }
    if (player.sittingChair) {
      return `P${player.id + 1} Seated: Press Square (or Jump) to stand`;
    }
    const vehicleText = window.Vehicles?.promptFor(player);
    if (vehicleText && !player.swingId && !player.slideState) return vehicleText;
    const nearSeat = window.GameplayEngine?.findNearbySittableBlock?.(player, 2.2);
    if (nearSeat && !player.drivingCarId && !player.swingId && !player.slideState) {
      const seatLabel = GameConfig.BLOCK_DEFS[nearSeat.type]?.label || nearSeat.type;
      return `P${player.id + 1} near ${seatLabel}: Press Square to sit`;
    }
    if (getEquippedItemForPlayer(player)?.id === 'clone' && player.nearbySceneryTarget) {
      const propName = GameConfig.BLOCK_DEFS[player.nearbySceneryTarget.type]?.label || player.nearbySceneryTarget.type;
      return `P${player.id + 1} near ${propName} — Press Fire (or X) to clone`;
    }
    return '';
  }

  function showPlayerToast(playerIdx, msg, durationMs = 2400) {
    const idx = typeof playerIdx === 'number' ? playerIdx : 0;
    const p = players[idx];
    const cleanText = String(msg || '');
    if (idx === 0) window.VRView?.toast(cleanText, durationMs);
    if (p) {
      const expiresAt = Date.now() + durationMs;
      p._actionBanner = {
        text: cleanText,
        expiresAt
      };
      p._editToastBanner = {
        text: cleanText,
        expiresAt
      };
      updateHudStats();
      const splitToastEl = document.getElementById(`split-toast-${idx}`);
      if (splitToastEl) {
        splitToastEl.textContent = cleanText;
        splitToastEl.style.display = cleanText ? '' : 'none';
      }
      if (state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split') {
        updateSplitScreenOverlays(false);
      }
    } else {
      const el = document.getElementById('toast-banner');
      if (!el) return;
      el.textContent = cleanText;
      el.style.opacity = '1';
      clearTimeout(toastTimeout);
      toastTimeout = setTimeout(() => {
        el.style.opacity = '0';
      }, 2200);
    }
  }

  // The player whose update/input is currently running; lets player-specific messages find their own screen
  let toastActor = null;
  function setToastActor(playerOrNull) {
    toastActor = playerOrNull || null;
  }

  function isSplitScreenActive() {
    return state.screen !== 'menu' && (state.playerCount || 1) > 1 && state.localLayout === 'split';
  }

  function showToast(msg, playerOrId = null) {
    const cleanText = String(msg || '');
    window.VRView?.toast(cleanText);
    const splitNow = isSplitScreenActive();
    const maxIdx = (Array.isArray(players) ? players.length : 1) - 1;
    if (playerOrId !== null && playerOrId !== undefined) {
      const pid = (typeof playerOrId === 'object' && playerOrId !== null)
        ? (typeof playerOrId.id === 'number' ? playerOrId.id : 0)
        : (typeof playerOrId === 'number' ? playerOrId : 0);
      showPlayerToast(pid, cleanText, 2400);
      return;
    }
    const pMatch = cleanText.match(/\bP(?:layer )?([1-8])\b/i);
    if (pMatch) {
      const pIdx = Math.max(0, Math.min(maxIdx, parseInt(pMatch[1], 10) - 1));
      if (players[pIdx]) {
        showPlayerToast(pIdx, cleanText, 2400);
        return;
      }
    }
    // Message raised while a specific player was being updated: show it on that player's own screen
    if (toastActor && typeof toastActor.id === 'number' && players[toastActor.id] && (splitNow || (state.playerCount || 1) > 1)) {
      showPlayerToast(toastActor.id, cleanText, 2400);
      return;
    }
    const lower = cleanText.toLowerCase();
    const isPlayerActionMsg =
      lower.includes('teleport') ||
      lower.includes('climb') ||
      lower.includes('clone') ||
      lower.includes('disguis') ||
      lower.includes('zip') ||
      lower.includes('double jump') ||
      lower.includes('kickable') ||
      lower.includes('no kickable');
    if (isPlayerActionMsg && Array.isArray(players) && players[0]) {
      showPlayerToast(0, cleanText, 2400);
      return;
    }
    // Split screen: never put messages in the middle of the whole display; show on every player's window
    if (splitNow) {
      const n = Math.min(players.length, state.playerCount || 1);
      for (let i = 0; i < n; i++) {
        if (players[i]) showPlayerToast(i, cleanText, 2400);
      }
      return;
    }
    const el = document.getElementById('toast-banner');
    if (!el) return;
    el.textContent = cleanText;
    el.style.opacity = '1';
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      el.style.opacity = '0';
    }, 2200);
  }

  function updateMaterialsHUD() {
    for (const [k, v] of Object.entries(window.StateStore.matsOf(players[0]) || state.materials)) {
      const el = document.getElementById(`mat-${k}`);
      if (el) el.textContent = v;
    }
  }

  // ammo / charges / energy shown next to a weapon in the hotbars (nothing for unlimited weapons)
  function weaponHud(p, itemId) {
    const w = window.WeaponEngine && WeaponEngine.get(itemId);
    if (!w || w.resourceModel === 'unlimited') return '';
    return ` <span class="font-mono-code text-[10px] text-amber-300" data-wh="${p.id}|${itemId}">${WeaponEngine.hudText(p, itemId)}</span>`;
  }

  function renderHotbar() {
    const container = document.getElementById('hotbar-slots');
    const p1 = players[0];
    if (!container || !p1) return;
    const isEditModeNow = (state.screen === 'edit' && !state.isPreviewingEdit);
    if (!isEditModeNow && Array.isArray(p1.inventory) && !p1.inventory.includes('shield')) {
      p1.inventory.push('shield');
    }

    const allDefIds = Object.keys(GameConfig.ITEM_DEFS || {});
    const shieldDefIdx = allDefIds.indexOf('shield');
    const filteredInv = p1.inventory.filter(id => {
      const def = GameConfig.ITEM_DEFS[id];
      if (!def) return false;
      if (isEditModeNow) return !!def.editOnly;
      if (def.editOnly) return false;
      const defIdx = allDefIds.indexOf(id);
      if (shieldDefIdx >= 0 && defIdx > shieldDefIdx) return false;
      return true;
    });
    if (filteredInv.length > 0 && !p1.selectedEmpty && !filteredInv.includes(p1.inventory[p1.selectedSlotIndex || 0])) {
      p1.selectedSlotIndex = p1.inventory.indexOf(filteredInv[0]);
    }
    if (!isEditModeNow && window.GameplayEngine && GameplayEngine.slotLayout) {   // play mode: fixed hold slots (default 8), empty ones can be selected too
      const lay = GameplayEngine.slotLayout(p1); let en = 0;
      container.innerHTML = lay.map((e, pos) => {
        if (e.empty) { en++; const active = p1.selectedEmpty === en; return `<button type="button" data-slot="${1000 + en}" class="hotbar-slot-btn voxel-btn px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${active ? 'bg-emerald-500/25 border-emerald-400 text-white shadow-md' : 'bg-slate-900/50 border-slate-800 text-slate-500 hover:bg-slate-800'}"><span class="text-[10px] font-mono-code text-slate-500">${pos + 1}</span><span>✋</span><span class="whitespace-nowrap">Empty</span></button>`; }
        const item = GameConfig.ITEM_DEFS[e.id] || GameConfig.ITEM_DEFS.punch, active = !p1.selectedEmpty && e.idx === p1.selectedSlotIndex;
        return `<button type="button" data-slot="${e.idx}" class="hotbar-slot-btn voxel-btn px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${active ? 'bg-emerald-500/25 border-emerald-400 text-white shadow-md' : 'bg-slate-900/80 border-slate-700/80 text-slate-300 hover:bg-slate-800'}"><span class="text-[10px] font-mono-code text-slate-400">${pos + 1}</span><span>${item.icon}</span><span class="whitespace-nowrap">${item.name}</span>${weaponHud(p1, e.id)}</button>`;
      }).join('');
      container.querySelectorAll('.hotbar-slot-btn').forEach(btn => { btn.addEventListener('click', () => { selectPlayerWeaponSlot(p1, parseInt(btn.dataset.slot, 10)); }); });
      return;
    }
    container.innerHTML = filteredInv.map((itemId) => {
      const idx = p1.inventory.indexOf(itemId);
      const item = GameConfig.ITEM_DEFS[itemId] || GameConfig.ITEM_DEFS.punch;
      const active = idx === p1.selectedSlotIndex;
      return `
        <button type="button" data-slot="${idx}"
          class="hotbar-slot-btn voxel-btn px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
            active
              ? 'bg-emerald-500/25 border-emerald-400 text-white shadow-md'
              : 'bg-slate-900/80 border-slate-700/80 text-slate-300 hover:bg-slate-800'
          }">
          <span class="text-[10px] font-mono-code text-slate-400">${idx + 1}</span>
          <span>${item.icon}</span>
          <span class="whitespace-nowrap">${item.name}</span>${weaponHud(p1, itemId)}
        </button>
      `;
    }).join('');

    container.querySelectorAll('.hotbar-slot-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectPlayerWeaponSlot(p1, parseInt(btn.dataset.slot, 10));
      });
    });
  }

  function syncSpecialEditToggleUI() {
    const spBtn = document.getElementById('btn-edit-toggle-special');
    if (!spBtn) return;
    const isEditActive = (state.screen === 'edit' && !state.isPreviewingEdit);
    spBtn.classList.toggle('hidden', !isEditActive);
    const isOn = state.editSpecialObjectsVisible !== false;
    const lbl = document.getElementById('hud-special-label');
    if (lbl) lbl.textContent = isOn ? 'ON' : 'OFF';
    else spBtn.textContent = isOn ? '✨ Special: ON' : '✨ Special: OFF';
  }

  function renderEditPalette() {
    syncSpecialEditToggleUI();
    const container = document.getElementById('edit-block-buttons');
    if (!container) return;

    const makeBtn = (id, label, hex) => {
      const active = state.editSelectedBlock === id;
      return `
        <button type="button" data-block="${id}"
          class="edit-blk-btn voxel-btn px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border ${
            active
              ? 'bg-amber-400/25 border-amber-300 text-amber-100'
              : 'bg-slate-900/85 border-slate-700 text-slate-300 hover:bg-slate-800'
          }">
          <span class="w-2.5 h-2.5 rounded-sm inline-block" style="background:${hex}"></span>
          <span>${label}</span>
        </button>
      `;
    };

    const featuredProps = [
      { id: 'spawn_car_red', label: '🚗 Car (Crimson)', hex: '#e11d48' },
      { id: 'spawn_car_amber', label: '🚕 Car (Amber)', hex: '#f59e0b' },
      ...(window.Vehicles ? Vehicles.list().filter(v => !v.builtIn).map(v => ({ id: 'spawn_vehicle_' + v.id, label: v.icon + ' ' + v.name, hex: '#0ea5e9' })) : []),
      { id: 'spawn_swing', label: '🎢 Swing Set', hex: '#ef4444' },
      { id: 'spawn_slide', label: '🛝 Slide & Ladder', hex: '#38bdf8' },
      { id: 'spawn_enemy', label: '👾 Enemy', hex: '#7c3aed' }
    ].map(c => makeBtn(c.id, c.label, c.hex)).join('');

    const blockHtml = Object.values(GameConfig.BLOCK_DEFS || {}).map(b =>
      makeBtn(b.id, b.label, '#' + b.color.toString(16).padStart(6, '0'))
    ).join('');

    const trapHtml = Object.values(GameConfig.TRAP_DEFS || {}).map(t =>
      makeBtn('trap_' + t.id, '🪤 ' + t.label, '#' + t.color.toString(16).padStart(6, '0'))
    ).join('');

    const extras = [
      { id: 'collect_coin', label: '🪙 Gold Coin', hex: '#facc15' },
      { id: 'collect_apple', label: '🍎 Crisp Apple', hex: '#ef4444' },
      { id: 'drop_egg', label: '🥚 Egg', hex: '#fef08a' },
      { id: 'drop_fiber', label: '🌿 Fiber', hex: '#4ade80' },
      { id: 'drop_leather', label: '🟫 Leather', hex: '#92400e' },
      { id: 'drop_meat', label: '🥩 Meat', hex: '#f43f5e' },
      { id: 'drop_wood', label: '🪵 Wood Scrap', hex: '#b45309' },
      { id: 'drop_stone', label: '🪨 Stone Chunk', hex: '#94a3b8' },
      { id: 'drop_scrap', label: '⚙️ Metal Scrap', hex: '#64748b' }
    ].map(c => makeBtn(c.id, c.label, c.hex)).join('');

    container.innerHTML = featuredProps + blockHtml + trapHtml + extras;

    container.querySelectorAll('.edit-blk-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.editSelectedBlock = btn.dataset.block;
        updateEditPaletteSelection();
      });
    });
  }

  function updateEditGunHelperGraphic() {
    let helperEl = document.getElementById('edit-gun-helper-card');
    if (!helperEl) {
      helperEl = document.createElement('div');
      helperEl.id = 'edit-gun-helper-card';
      helperEl.style.position = 'fixed';
      helperEl.style.top = '136px';
      helperEl.style.left = '16px';
      helperEl.style.zIndex = '25';
      helperEl.style.pointerEvents = 'none';
      document.body.appendChild(helperEl);
    }

    const p1 = players[0];
    const inEdit = !!(state.screen === 'edit' && !state.isPreviewingEdit && p1 && !isAnyModalOpen());
    if (!inEdit) {
      helperEl.classList.add('hidden');
      helperEl.innerHTML = '';
      return;
    }

    const eq = getEquippedItemForPlayer(p1);
    const id = eq?.id || '';
    const guides = {
      edit_block_gun: {
        title: '🧱 BLOCK GUN',
        accent: 'border-amber-400/80 text-amber-200',
        badgeBg: 'bg-amber-500/20 border-amber-400/50 text-amber-100',
        rows: [
          ['▢ Square', 'Create Block'],
          ['△ Triangle', 'Delete Block'],
          ['◯ Circle', 'Start / End Drag'],
          ['◀ ▶ D-Pad', 'Rotate L / R'],
          ['▲ ▼ D-Pad', 'Scale Up / Down'],
          ['R2', 'Replace Block']
        ]
      },
      edit_special_block_gun: {
        title: '🚗 SPECIAL BLOCK GUN',
        accent: 'border-cyan-400/80 text-cyan-200',
        badgeBg: 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100',
        rows: [
          ['▢ Square', 'Create Special'],
          ['△ Triangle', 'Delete Special'],
          ['◯ Circle', 'Start / Set Drag'],
          ['◀ ▶ D-Pad', 'Rotate L / R'],
          ['▲ ▼ D-Pad', 'Scale Up / Down'],
          ['R2', 'Replace Special']
        ]
      },
      edit_mass_block_gun: {
        title: '💥 MASS BLOCK GUN',
        accent: 'border-rose-400/80 text-rose-200',
        badgeBg: 'bg-rose-500/20 border-rose-400/50 text-rose-100',
        rows: [
          ['◯ Circle', 'Fill Empty Space'],
          ['△ Triangle', 'Mass Delete Same'],
          ['▢ Square', 'Mass Replace Same'],
          ['R2', 'Mass Select']
        ]
      },
      edit_fish_gun: {
        title: '🎣 FISHING GUN',
        accent: 'border-teal-400/80 text-teal-200',
        badgeBg: 'bg-teal-500/20 border-teal-400/50 text-teal-100',
        rows: [
          ['▢ Square', 'Water: make region • Point: grab / drop • Small point: insert'],
          ['◯ Circle', 'Cancel Drag'],
          ['R3', 'Delete Point'],
          ['△ Triangle', 'Region properties (seasons, times, fish)'],
          ['Keys', 'C cancel • X / Del delete point • P properties']
        ]
      },
      edit_path_gun: {
        title: '🧭 PATH GUN',
        accent: 'border-emerald-400/80 text-emerald-200',
        badgeBg: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100',
        rows: [
          ['▢ Square', 'Grab / Drop Point'],
          ['◯ Circle', 'Cancel Drag'],
          ['R3', 'Delete Point'],
          ['△ Triangle', 'Add-Point Menu'],
          ['▲ ▼ D-Pad', 'Raise/Lower • S: Height • R: Width'],
          ['◀ ▶ D-Pad', 'R box: Depth'],
          ['M box', 'Move platform'],
          ['S box', 'Scale / Length'],
          ['R box', 'Height']
        ]
      },
      edit_obj_make: {
        title: '📐 OBJ MAKE',
        accent: 'border-emerald-400/80 text-emerald-200',
        badgeBg: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100',
        rows: [
          ['▢ Square', 'Set P1 / P2 / P3 / P4'],
          ['D-Pad', 'Up/Down Height, L/R Move'],
          ['△ Triangle', 'Create Line/Face/Box'],
          ['◯ Circle', 'Reset Selection']
        ]
      },
      edit_obj_break: {
        title: '🧨 OBJ BREAK',
        accent: 'border-orange-400/80 text-orange-200',
        badgeBg: 'bg-orange-500/20 border-orange-400/50 text-orange-100',
        rows: [
          ['▢ Square', 'Set P1 / P2 / P3 / P4'],
          ['D-Pad', 'Up/Down Height, L/R Move'],
          ['△ Triangle', 'Delete Line/Face/Box'],
          ['◯ Circle', 'Reset Selection']
        ]
      }
    };

    const g = guides[id];
    if (!g) {
      helperEl.classList.add('hidden');
      helperEl.innerHTML = '';
      return;
    }

    helperEl.classList.remove('hidden');
    helperEl.innerHTML = `
      <div class="glass-panel rounded-lg border ${g.accent} px-2.5 py-2 shadow-lg backdrop-blur-md text-[10px] font-mono-code w-[232px]">
        <div class="font-extrabold tracking-wide mb-1">${g.title}</div>
        <div class="grid grid-cols-1 gap-0.5">
          ${g.rows.map(([btn, desc]) => `
            <div class="flex items-center justify-between gap-2">
              <span class="px-1.5 py-0.5 rounded border ${g.badgeBg} font-bold text-[9px] shrink-0">${btn}</span>
              <span class="text-slate-200 text-right truncate">${desc}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function updateHudStats() {
    const p1 = players[0];
    if (!p1) return;
    // edit mode: no player info (P1 hp / points / weapon / kills / deaths / energy) - it comes back in play / preview
    const statsBoxEl = document.getElementById('player-stats-box');
    if (statsBoxEl) statsBoxEl.classList.toggle('hidden', state.screen === 'edit' && !state.isPreviewingEdit);
    const hpEl = document.getElementById('hud-hp');
    const ptsEl = document.getElementById('hud-p1-points');
    const slotEl = document.getElementById('hud-p1-slot');
    const surfEl = document.getElementById('hud-surface-badge');

    if (hpEl) hpEl.textContent = Math.round(p1.hp);
    document.querySelectorAll('[data-wh]').forEach(el => { const [pid, id] = el.dataset.wh.split('|'); const pl = players[Number(pid)]; if (pl && window.WeaponEngine) el.textContent = WeaponEngine.hudText(pl, id); });
    if (ptsEl) ptsEl.textContent = p1.points || 0;
    const k1El = document.getElementById('hud-p1-kills');
    const d1El = document.getElementById('hud-p1-deaths');
    const tEl = document.getElementById('hud-match-timer');
    if (k1El) k1El.textContent = p1.kills || 0;
    if (d1El) d1El.textContent = p1.deaths || 0;
    if (tEl) tEl.textContent = formatMatchClock(state.matchTimeRemainingSec ?? state.matchDurationSec ?? 180);
    if (slotEl) {
      const it = getEquippedItemForPlayer(p1);
      slotEl.textContent = `${it.icon} ${it.name}`;
    }
    if (surfEl) {
      const surfLabel = p1.isClimbing ? 'Climbing' : (p1.crouching ? 'Crawling' : (p1.sprinting ? 'Sprinting' : p1.floorSurface.toUpperCase()));
      surfEl.textContent = `State: ${surfLabel}`;
    }
    const curENum = Math.max(0, Math.min(100, typeof p1.sprintEnergy === 'number' ? p1.sprintEnergy : 100));
    const curE = Math.round(curENum);
    const lockSuffix = p1.sprintDepletedLock ? ' (Recharging)' : '';
    const energyEl = document.getElementById('hud-sprint-energy-badge');
    if (energyEl) {
      energyEl.textContent = `Energy: ${curE}/100${lockSuffix}`;
    }
    const squareFillEl = document.getElementById('hud-p1-sprint-square-fill');
    if (squareFillEl) {
      const pct = Math.max(0, Math.min(100, curENum));
      squareFillEl.style.height = `${pct}%`;
      squareFillEl.style.background = p1.sprintDepletedLock ? '#f59e0b' : (pct <= 20 ? '#f43f5e' : '#22d3ee');
    }
    const p1JpWrap = document.getElementById('hud-p1-jetpack-square-wrap');
    const p1JpFill = document.getElementById('hud-p1-jetpack-square-fill');
    const p1HasJp = isPlayerUsingJetpack(p1);
    if (p1JpWrap) {
      p1JpWrap.classList.toggle('hidden', !p1HasJp);
    }
    if (p1JpFill && p1HasJp) {
      const maxF1 = typeof p1.jetpackMaxFuel === 'number' && p1.jetpackMaxFuel > 0 ? p1.jetpackMaxFuel : 100;
      const fuel1 = typeof p1.jetpackFuel === 'number' ? Math.max(0, Math.min(maxF1, p1.jetpackFuel)) : maxF1;
      const pct1 = Math.max(0, Math.min(100, (fuel1 / maxF1) * 100));
      p1JpFill.style.height = `${pct1}%`;
      p1JpFill.style.background = pct1 <= 20 ? '#ef4444' : (p1.jetpackActive || p1.jetpackOpen ? '#c084fc' : '#a855f7');
    }
    if (Array.isArray(players)) {
      for (let idx = 0; idx < players.length; idx++) {
        const pl = players[idx];
        if (!pl) continue;
        const pEnergy = Math.max(0, Math.min(100, typeof pl.sprintEnergy === 'number' ? pl.sprintEnergy : 100));
        const pColor = pl.sprintDepletedLock ? '#f59e0b' : (pEnergy <= 20 ? '#f43f5e' : '#22d3ee');
        for (const prefix of ['split-sprint-sq-', 'bar-sprint-sq-']) {
          const el = document.getElementById(`${prefix}${idx}`);
          if (el) {
            el.style.height = `${pEnergy}%`;
            el.style.background = pColor;
          }
        }
        const maxFp = typeof pl.jetpackMaxFuel === 'number' && pl.jetpackMaxFuel > 0 ? pl.jetpackMaxFuel : 100;
        const fuelp = typeof pl.jetpackFuel === 'number' ? Math.max(0, Math.min(maxFp, pl.jetpackFuel)) : maxFp;
        const pctp = Math.max(0, Math.min(100, (fuelp / maxFp) * 100));
        const colorp = pctp <= 20 ? '#ef4444' : (pl.jetpackActive || pl.jetpackOpen ? '#c084fc' : '#a855f7');
        for (const jpPrefix of ['split-jetpack-sq-', 'bar-jetpack-sq-']) {
          const jEl = document.getElementById(`${jpPrefix}${idx}`);
          if (jEl) {
            jEl.style.height = `${pctp}%`;
            jEl.style.background = colorp;
          }
        }
      }
    }

    const p2Wrap = document.getElementById('hud-p2-wrap');
    if (p2Wrap) {
      if (state.playerCount >= 2 && players[1]) {
        p2Wrap.classList.remove('hidden');
        document.getElementById('hud-p2-hp').textContent = Math.round(players[1].hp);
        document.getElementById('hud-p2-points').textContent = players[1].points || 0;
        const k2El = document.getElementById('hud-p2-kills');
        const d2El = document.getElementById('hud-p2-deaths');
        if (k2El) k2El.textContent = players[1].kills || 0;
        if (d2El) d2El.textContent = players[1].deaths || 0;
        const it2 = getEquippedItemForPlayer(players[1]);
        document.getElementById('hud-p2-slot').textContent = `${it2.icon} ${it2.name}`;
      } else {
        p2Wrap.classList.add('hidden');
      }
    }

    const extraBadge = document.getElementById('hud-extra-players-badge');
    if (extraBadge) {
      if (state.playerCount > 2) {
        extraBadge.classList.remove('hidden');
        extraBadge.textContent = `+${state.playerCount - 2} Squad / Bots Active`;
      } else {
        extraBadge.classList.add('hidden');
      }
    }

    let promptEl = document.getElementById('tile-interaction-banner');
    if (!promptEl) {
      promptEl = document.createElement('div');
      promptEl.id = 'tile-interaction-banner';
      promptEl.style.position = 'fixed';
      promptEl.style.top = '18%';
      promptEl.style.left = '50%';
      promptEl.style.transform = 'translateX(-50%)';
      promptEl.style.zIndex = '40';
      promptEl.style.pointerEvents = 'none';
      document.body.appendChild(promptEl);
    }

    if (state.screen === 'menu') {
      promptEl.classList.add('hidden');
      promptEl.innerHTML = '';
    } else {
      const banners = [];
      const splitHere = state.playerCount > 1 && state.localLayout === 'split';
      for (let idx = 0; idx < Math.min(players.length, state.playerCount || 1); idx++) {
        const pl = players[idx];
        if (!pl || splitHere) continue; // split screen shows this inside each player's own window
        if ((pl.stickyTimer || 0) > 0) {
          banners.push(
            `<div class="px-3 py-1 rounded-lg border border-lime-300 bg-slate-950/90 text-lime-200 font-mono-code text-xs font-bold shadow">
              P${idx + 1} STUCK: ${pl.stickyTimer.toFixed(1)}s — Wiggle stick or mash buttons!
            </div>`
          );
        }

      }
      if (banners.length > 0) {
        promptEl.classList.remove('hidden');
        promptEl.innerHTML = `<div class="flex flex-col items-center gap-1.5">${banners.join('')}</div>`;
      } else {
        promptEl.classList.add('hidden');
        promptEl.innerHTML = '';
      }
    }

    updateSameScreenRoster();
    syncTouchControlsVisibility();
    updateSplitScreenOverlays(false);
    updateEditGunHelperGraphic();
  }

  function updateSameScreenRoster() {
    const roster = document.getElementById('same-screen-roster');
    const topBar = document.getElementById('same-screen-top-bar');
    const botBar = document.getElementById('same-screen-bottom-bar');
    if (!roster || !topBar || !botBar) return;

    const isSplitMode = state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split';
    if (state.screen === 'menu' || isSplitMode) {
      roster.classList.add('hidden');
      topBar.innerHTML = '';
      botBar.innerHTML = '';
      return;
    }

    roster.classList.remove('hidden');
    roster.style.position = 'fixed';
    roster.style.left = '0';
    roster.style.right = '0';
    roster.style.bottom = '0px';
    roster.style.top = 'auto';
    roster.style.width = '100%';
    roster.style.margin = '0';
    roster.style.padding = '0';
    roster.style.pointerEvents = 'none';
    roster.style.zIndex = '25';

    const count = Math.max(1, Math.min(players.length, state.playerCount || 1));
    const sliceWidthPct = 100 / count;
    const compactScale = count >= 4 ? 'text-[9px]' : (count === 3 ? 'text-[10px]' : 'text-[11px]');

    const sections = [];
    for (let i = 0; i < count; i++) {
      const p = players[i];
      if (!p) continue;
      const mats = window.StateStore.matsOf(p);
      const matSummary = `W:${mats.wood || 0} S:${mats.stone || 0} F:${mats.fiber || 0} Sc:${mats.scrap || 0} 🪙:${mats.coin || 0} 🍎:${mats.apple || 0}`;
      const pal = GameConfig.PLAYER_PALETTES[i] || GameConfig.PLAYER_PALETTES[0];
      const eq = getEquippedItemForPlayer(p);

      const invSlots = (p.inventory || []).map((itemId, sIdx) => {
        const item = GameConfig.ITEM_DEFS[itemId] || GameConfig.ITEM_DEFS.punch;
        const active = sIdx === p.selectedSlotIndex;
        return `<button type="button" data-p-idx="${i}" data-slot-idx="${sIdx}" data-active-slot="${active ? '1' : '0'}"
          class="px-1.5 py-0.5 rounded border font-semibold pointer-events-auto cursor-pointer shrink-0 ${compactScale} ${
            active
              ? 'bg-emerald-500/45 border-emerald-300 ring-2 ring-emerald-300 text-white'
              : 'bg-slate-900/85 border-slate-700/80 text-slate-300 hover:bg-slate-800'
          }" title="${item.name}">${item.icon} ${item.name}${weaponHud(p, itemId)}</button>`;
      }).join('');

      const weaponRowHtml = `
        <div data-same-weapon-scroll="${i}" style="width:100%;max-width:100%;overflow-x:auto;" class="mb-0.5 flex items-center justify-start gap-1 px-1.5 py-0.5 rounded-t-lg border border-slate-700/70 bg-slate-950/85 no-scrollbar">
          ${invSlots}
        </div>
      `;

      const matRowHtml = state.showPerfMetrics
        ? `<div style="max-width:100%;" class="mb-0.5 w-fit px-2 py-0.5 rounded-md border border-slate-600/70 bg-slate-950/85 text-slate-200 font-mono-code truncate ${compactScale}">
             Mats: ${matSummary} ⛏${p.breakPoints === undefined ? 5 : p.breakPoints}
           </div>`
        : '';

      const pActionMsg = getPlayerActionMessage(p);
      const playerActionMsgHtml = pActionMsg
        ? `<div style="max-width:100%;" class="mb-0.5 w-fit px-2 py-0.5 rounded-md border border-cyan-400/60 bg-slate-950/90 text-cyan-200 font-mono-code text-center truncate ${compactScale}">
             ${pActionMsg}
           </div>`
        : '';

      const playerInfoRowHtml = `
        <div style="max-width:100%;" class="w-fit px-2 py-0.5 border font-mono-code text-center truncate ${compactScale} ${pal.badgeClass}">
          <strong>P${i + 1}</strong> &#10084;${Math.round(p.hp)} &bull; &#9733;${p.points || 0} &bull; ${eq.icon} ${eq.name} &bull; K:${p.kills || 0} &bull; D:${p.deaths || 0} ${renderSprintSquareHtml(p, `bar-sprint-sq-${i}`, `bar-jetpack-sq-${i}`)}
        </div>
      `;

      sections.push(`
        <div style="width:${sliceWidthPct}%;" class="px-1 flex flex-col items-center justify-end min-w-0 overflow-hidden">
          ${playerActionMsgHtml}
          ${matRowHtml}
          ${weaponRowHtml}
          ${playerInfoRowHtml}
        </div>
      `);
    }

    topBar.innerHTML = '';
    botBar.style.position = 'static';
    botBar.style.bottom = '0';
    botBar.style.left = '0';
    botBar.style.transform = 'none';
    botBar.style.margin = '0';
    botBar.style.padding = '0';
    botBar.style.width = '100%';
    botBar.innerHTML = `<div style="display:flex;flex-direction:row;align-items:flex-end;width:100%;margin:0;padding:0;">${sections.join('')}</div>`;

    const syncCenteredSlots = () => {
      botBar.querySelectorAll('[data-same-weapon-scroll]').forEach(sc => {
        const activeBtn = sc.querySelector('[data-active-slot="1"]');
        if (activeBtn) {
          const btnCenter = activeBtn.offsetLeft + (activeBtn.offsetWidth / 2);
          const desiredScroll = btnCenter - (sc.clientWidth / 2);
          const maxScroll = Math.max(0, sc.scrollWidth - sc.clientWidth);
          sc.scrollLeft = Math.max(0, Math.min(maxScroll, desiredScroll));
        }
      });
    };
    syncCenteredSlots();
    requestAnimationFrame(syncCenteredSlots);

    botBar.querySelectorAll('[data-p-idx][data-slot-idx]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pIdx = parseInt(btn.dataset.pIdx, 10);
        const sIdx = parseInt(btn.dataset.slotIdx, 10);
        if (players[pIdx]) {
          selectPlayerWeaponSlot(players[pIdx], sIdx);
          updateHudStats();
        }
      });
    });
  }

  function updatePointerLockHint() {
    const hintEl = document.getElementById('pointer-lock-hint');
    if (!hintEl) return;
    if (state.screen !== 'menu' && state.cameraMode === 'fps' && !isPointerLocked()) {
      hintEl.classList.remove('hidden');
    } else {
      hintEl.classList.add('hidden');
    }
  }

  function updateClimbBanner() {
    const banner = document.getElementById('climb-prompt-banner');
    if (banner) banner.classList.add('hidden');
    for (let i = 0; i < Math.min(players.length, state.playerCount || 1); i++) {
      if (players[i]) {
        players[i]._uiActionMsg = undefined;
      }
    }
    updateSameScreenRoster();
    updateSplitScreenOverlays(false);
  }

  function toggleControlsOverlay() {
    state.showControlsOverlay = !state.showControlsOverlay;
    const drawer = document.getElementById('key-hints-drawer');
    const label = document.getElementById('hud-hints-label');
    if (drawer) drawer.classList.toggle('hidden', !state.showControlsOverlay);
    if (label) label.textContent = state.showControlsOverlay ? 'ON' : 'OFF';
  }

  function setScreenMode(mode) {
    state.screen = mode;
    WorldEngine.updateRendererPixelRatio?.();
    state.isPreviewingEdit = false;

    const startMenu = document.getElementById('start-menu');
    const hudTop = document.getElementById('hud-top');
    const hudBottom = document.getElementById('hud-bottom');
    const editPalette = document.getElementById('edit-palette');
    const modeBadge = document.getElementById('mode-badge');
    const previewBtn = document.getElementById('btn-toggle-preview');
    const localViewBtn = document.getElementById('btn-toggle-local-view');
    const isSplit = state.playerCount > 1 && state.localLayout === 'split';
    window.GameplayEngine?.syncAllPlayersWeaponsForCurrentMode?.();

    if (mode === 'menu') {
      startMenu.classList.remove('hidden');
      hudTop.classList.add('hidden');
      hudBottom.classList.add('hidden');
      const cTimer = document.getElementById('hud-center-timer');
      if (cTimer) cTimer.classList.add('hidden');
      editPalette.classList.add('hidden');
      if (isPointerLocked()) {
        try { document.exitPointerLock(); } catch {}
      }
      setTimeout(() => {
        if (state.screen === 'menu' && !isAnyModalOpen()) {
          focusDefaultMenuButton();
        }
      }, 25);
    } else {
      startMenu.classList.add('hidden');
      hudTop.classList.remove('hidden');
      hudTop.classList.add('flex');
      const cTimerShow = document.getElementById('hud-center-timer');
      if (cTimerShow) {
        const hideTimerInEdit = mode === 'edit' && !state.isPreviewingEdit;
        cTimerShow.classList.toggle('hidden', hideTimerInEdit);
      }

      if (isSplit) {
        hudBottom.classList.add('hidden');
        hudBottom.classList.remove('flex');
      } else {
        hudBottom.classList.remove('hidden');
        hudBottom.classList.add('flex');
      }

      if (state.playerCount > 1) {
        localViewBtn.classList.remove('hidden');
        document.getElementById('hud-local-view-label').textContent =
          state.localLayout === 'split' ? 'Split Screen' : 'Same Screen';
      } else {
        localViewBtn.classList.add('hidden');
      }

      if (mode === 'edit') {
        editPalette.classList.add('hidden');
        previewBtn.classList.remove('hidden');
        previewBtn.textContent = '▶ Preview Level';
        modeBadge.textContent = 'EDIT MODE';
        modeBadge.className = 'glass-panel px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider text-amber-300';
        renderEditPalette();
    const resizeBtn = document.getElementById('btn-edit-resize-map');
    const resizePanel = document.getElementById('edit-resize-panel');
    const specialToggleBtn = document.getElementById('btn-edit-toggle-special');
    syncSpecialEditToggleUI();
    if (specialToggleBtn && !specialToggleBtn.dataset.boundSpecialToggle) {
      specialToggleBtn.dataset.boundSpecialToggle = '1';
      specialToggleBtn.addEventListener('click', () => {
        state.editSpecialObjectsVisible = !(state.editSpecialObjectsVisible !== false);
        syncSpecialEditToggleUI();
        window.GameplayEngine?.syncSpecialObjectsVisibilityInEditMode?.();
        showToast(
          state.editSpecialObjectsVisible
            ? 'Special objects shown normally'
            : 'Special objects set to wireframe (20% face opacity)'
        );
      });
    }
        const clearBtn = document.getElementById('btn-edit-clear-map');
    const readout = document.getElementById('resize-bounds-readout');
    const refreshBoundsLabel = () => {
      const mb = state.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 };
      if (readout) readout.textContent = `Bounds: X[${mb.minX}..${mb.maxX}] Z[${mb.minZ}..${mb.maxZ}]`;
    };
    refreshBoundsLabel();
    resizeBtn?.addEventListener('click', () => {
      resizePanel?.classList.toggle('hidden');
      refreshBoundsLabel();
    });
    document.querySelectorAll('.resize-dir-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.resizeDir;
        const deltaEl = document.getElementById('resize-map-delta');
        const delta = parseInt(deltaEl?.value || '4', 10) || 0;
        if (typeof window.GameplayEngine?.resizeMapBounds === 'function') {
          window.GameplayEngine.resizeMapBounds(dir, delta);
          refreshBoundsLabel();
        }
      });
    });
    clearBtn?.addEventListener('click', () => {
      if (typeof window.GameplayEngine?.clearEntireMap === 'function') {
        window.GameplayEngine.clearEntireMap();
        refreshBoundsLabel();
      }
    });
      } else {
        editPalette.classList.add('hidden');
        previewBtn.classList.add('hidden');
        modeBadge.textContent = 'PLAY MODE';
        modeBadge.className = 'glass-panel px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider text-emerald-300';
      }

      renderHotbar();
    if (typeof syncSpecialEditToggleUI === 'function') syncSpecialEditToggleUI();
      updateMaterialsHUD();
      updateHudStats();
      canvas.focus();
    }

    updatePointerLockHint();
    updateClimbBanner();
    updateSplitScreenOverlays(true);
    syncTouchControlsVisibility();
  }

  function syncMouseModeHudPointerEvents() {
    const isMouse = state.cameraMode === 'mouse';
    if (document.body) {
      document.body.classList.toggle('mouse-mode-active', isMouse);
    }
    const containers = [
      'hud-top',
      'edit-palette',
      'hud-bottom',
      'same-screen-top-bar',
      'same-screen-bottom-bar',
      'key-hints-drawer'
    ];
    for (const id of containers) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (isMouse) {
        el.style.setProperty('pointer-events', 'none');
        const controls = el.querySelectorAll('button, input, select, textarea, label, [role="button"]');
        controls.forEach(ctrl => ctrl.style.setProperty('pointer-events', 'auto'));
      } else {
        el.style.removeProperty('pointer-events');
        const controls = el.querySelectorAll('button, input, select, textarea, label, [role="button"]');
        controls.forEach(ctrl => ctrl.style.removeProperty('pointer-events'));
      }
    }
  }

  function syncCameraModeLabel() {
    syncMouseModeHudPointerEvents();
    const labels = { third: '3rd Person', fps: 'FPS', overhead: 'Top View', mouse: 'MouseMode' };
    const text = labels[state.cameraMode] || '3rd Person';
    const hudCamLabel = document.getElementById('hud-cam-label');
    if (hudCamLabel) hudCamLabel.textContent = text;
    const btnToggle = document.getElementById('btn-toggle-camera');
    if (btnToggle) btnToggle.textContent = text;
    const settingCam = document.getElementById('setting-camera-mode');
    if (settingCam && settingCam.value !== state.cameraMode) {
      settingCam.value = state.cameraMode;
    }
  }

  function syncViewModeLabels() {
    const name = window.ViewModes ? window.ViewModes.label() : 'Classic';
    const hud = document.getElementById('hud-view-label');
    if (hud) hud.textContent = name;
    const sel = document.getElementById('menu-view-mode');
    if (sel && sel.value !== (state.viewMode || 'classic')) sel.value = state.viewMode || 'classic';
  }

  function applyViewMode(mode, announce = true) {
    window.ViewModes?.setMode(mode);
    syncCameraModeLabel();
    syncViewModeLabels();
    updatePointerLockHint();
    updateMenuSummary();
    if (announce) showToast(`Screen Mode: ${window.ViewModes?.label() || mode}`);
  }

  function cycleViewMode() {
    applyViewMode(window.ViewModes.MODES[(window.ViewModes.MODES.indexOf(state.viewMode || 'classic') + 1) % window.ViewModes.MODES.length]);
  }

  // Start / V cycles every camera: 3rd person, FPS, top view, MouseMode, then the screen modes (side scroller, shooter, isometric), then round again.
  function cycleCameraMode() {
    const VM = window.ViewModes;
    const seq = [['classic', 'third'], ['classic', 'fps'], ['classic', 'overhead'], ['classic', 'mouse']].concat((VM ? VM.MODES : []).filter(m => m !== 'classic').map(m => [m, 'third']));
    const curVm = state.viewMode || 'classic';
    let cur = seq.findIndex(q => q[0] === curVm && (curVm !== 'classic' || q[1] === state.cameraMode));
    if (cur < 0) cur = 0;
    const [vm, cam] = seq[(cur + 1) % seq.length];
    if (vm !== curVm) applyViewMode(vm, false);
    state.cameraMode = cam;
    syncCameraModeLabel();
    updatePointerLockHint();
    updateMenuSummary();
    if (state.cameraMode === 'fps' && state.screen !== 'menu') {
      requestCanvasPointerLock();
    } else if (state.cameraMode !== 'fps' && document.pointerLockElement === canvas) {
      try { document.exitPointerLock(); } catch {}
    }
    showToast(vm === 'classic' ? `Camera Mode: ${({ third: '3rd Person', fps: 'FPS', overhead: 'Top View', mouse: 'MouseMode' })[state.cameraMode] || state.cameraMode}` : `Screen Mode: ${VM.label()}`);
  }

  function updateMenuSummary() {
    const camNames = { third: '3rd Person', fps: 'FPS', overhead: 'Overhead', mouse: 'MouseMode' };
    const layoutText = state.playerCount > 1
      ? (state.localLayout === 'split' ? 'Split-Screen' : 'Same-Screen')
      : 'Local';
    document.getElementById('menu-char-name').textContent = state.character.name || 'Ranger Vox';
    document.getElementById('menu-session-summary').textContent =
      `${state.playerCount}P ${layoutText} • ${(state.viewMode && state.viewMode !== 'classic') ? (window.ViewModes?.label() || state.viewMode) : camNames[state.cameraMode]}`;
  }

  function openModal(id) {
    if (isPointerLocked()) {
      try { document.exitPointerLock(); } catch {}
    }
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    el.classList.add('flex');
    if (id === 'modal-character') initCharacterCustomiserModal();
    if (id === 'modal-craft') renderCraftingModal();
    if (id === 'modal-controls') { renderControlsTable(); window.Sticks?.renderPanel(document.getElementById('stick-settings')); window.VRView?.renderPanel(document.getElementById('vr-settings')); }
    if (id === 'modal-world') renderWorldModal();
    if (id === 'modal-modes') window.ModeEngine?.renderModal?.();
    if (id === 'modal-bench') window.BenchUI?.render?.();
    syncTouchControlsVisibility();
    setTimeout(() => {
      const items = getVisibleInteractiveElements();
      if (items.length > 0) {
        setJoypadFocus(items[0]);
      }
    }, 25);
  }

  function closeModal(id) {
    if (id === 'obj-selection-overlay') {
      closeObjSelectionMenu(false);
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
    setListeningBinding(null);
    syncTouchControlsVisibility();
  }

  function closeTopModal() {
    if (isObjSelectionMenuOpen()) {
      closeObjSelectionMenu(false);
      return true;
    }
    return cancelOrCloseActiveUi();
  }

  const objMenuState = {
    open: false,
    player: null,
    toolId: 'edit_obj_copy',
    focusZone: 'header', // 'header' | 'list'
    headerIdx: 0,        // 0: NewObj, 1: Delete Selection, 2: Export All, 3: Export Selected, 4: Import All, 5: Import Selected, 6: Close
    selectedIdx: 0,
    keyboardOpen: false,
    keyboardMode: 'create', // 'create' | 'rename'
    renameTargetIdx: -1,
    keyboardText: '',
    keyboardKeyIdx: 0,
    itemOptionsOpen: false, // Triangle sub-menu on focused object: Square=Rename, Triangle=Delete, Circle=Cancel
    itemOptionsIdx: 0,      // 0: Rename, 1: Delete, 2: Cancel
    // Selective Export UI (pick which saved objects to export into .json)
    exportSelectOpen: false,
    exportSelectCursorIdx: 0,
    exportSelectedSet: {},  // map of savedObjects index -> true
    exportSelectFocusZone: 'list', // 'list' | 'actions'
    exportSelectActionIdx: 0,      // 0: Confirm Export Selected, 1: Select All / None, 2: Cancel
    // Selective Import UI (load .json, preview & pick which objects to import before running conflict resolution)
    importSelectOpen: false,
    importSelectCandidates: [],
    importSelectCursorIdx: 0,
    importSelectedSet: {},  // map of candidate index -> true
    importSelectFocusZone: 'list', // 'list' | 'actions'
    importSelectActionIdx: 0,      // 0: Import Selected, 1: Select All / None, 2: Cancel
    // Duplicate-name conflict prompt during import
    importConflictOpen: false,
    importConflictName: '',
    importConflictIncoming: null,
    importConflictQueue: [],
    importConflictSelectedIdx: 0, // 0: Overwrite, 1: Rename (append number), 2: Ignore
    importConflictPolicy: null,   // null | 'overwrite' | 'rename' | 'ignore'
    importStats: { added: 0, overwritten: 0, renamed: 0, ignored: 0 },
    previewYaw: 0.65,
    previewPitch: 0.45
  };

  let objPreviewScene = null;
  let objPreviewCamera = null;
  let objPreviewGroup = null;
  let objPreviewLastSig = '';
  let objPreviewAnimId = null;

  // ---------------------------------------------------------------------------
  // Shared offscreen preview renderer.
  // Every picker/preview canvas is a plain 2D canvas that receives a blit from ONE
  // lazily-created WebGL context. This avoids creating a new WebGL context each time
  // the overlay HTML is rebuilt (browsers cap contexts at ~16 and then kill the oldest,
  // which could take down the main game renderer -> white flash / sad-face tab).
  // ---------------------------------------------------------------------------
  let sharedPreviewRenderer = null;
  let sharedPreviewCanvas = null;

  function getSharedPreviewRenderer() {
    if (typeof THREE === 'undefined') return null;
    if (sharedPreviewRenderer) return sharedPreviewRenderer;
    try {
      sharedPreviewCanvas = document.createElement('canvas');
      sharedPreviewCanvas.width = 256;
      sharedPreviewCanvas.height = 256;
      sharedPreviewCanvas.addEventListener('webglcontextlost', (ev) => {
        ev.preventDefault();
        sharedPreviewRenderer = null;
        sharedPreviewCanvas = null;
      }, { once: true });
      sharedPreviewRenderer = new THREE.WebGLRenderer({ canvas: sharedPreviewCanvas, antialias: true, alpha: true });
      sharedPreviewRenderer.setPixelRatio(1);
      sharedPreviewRenderer.setClearColor(0x000000, 0);
    } catch (e) {
      sharedPreviewRenderer = null;
      sharedPreviewCanvas = null;
    }
    return sharedPreviewRenderer;
  }

  function releaseSharedPreviewRenderer() {
    if (!sharedPreviewRenderer) return;
    try { sharedPreviewRenderer.renderLists?.dispose?.(); } catch {}
    try { sharedPreviewRenderer.dispose(); } catch {}
    try { sharedPreviewRenderer.forceContextLoss(); } catch {}
    sharedPreviewRenderer = null;
    sharedPreviewCanvas = null;
  }

  // Renders `scene` from `camera` and copies the result into targetCanvas (2D).
  function blitPreviewToCanvas(scene, camera, targetCanvas) {
    const r = getSharedPreviewRenderer();
    if (!r || !targetCanvas) return false;
    const w = targetCanvas.width || 180;
    const h = targetCanvas.height || 180;
    const ctx2d = targetCanvas.getContext('2d');
    if (!ctx2d) return false;
    try {
      if (sharedPreviewCanvas.width !== w || sharedPreviewCanvas.height !== h) {
        r.setSize(w, h, false);
      }
      const aspect = w / Math.max(1, h);
      if (Math.abs(camera.aspect - aspect) > 1e-4) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
      r.render(scene, camera);
      ctx2d.clearRect(0, 0, w, h);
      ctx2d.drawImage(sharedPreviewCanvas, 0, 0, w, h);
      return true;
    } catch (e) {
      return false;
    }
  }

  // Frees GPU-side resources (geometry, materials, textures) of everything under `root`.
  function disposeObject3DTree(root, { keepRoot = true } = {}) {
    if (!root) return;
    const seen = new Set();
    const disposeMat = (m) => {
      if (!m || seen.has(m)) return;
      seen.add(m);
      for (const k in m) {
        const v = m[k];
        if (v && v.isTexture && !seen.has(v)) { seen.add(v); try { v.dispose(); } catch {} }
      }
      try { m.dispose(); } catch {}
    };
    root.traverse?.((o) => {
      if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); try { o.geometry.dispose(); } catch {} }
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(disposeMat); else disposeMat(o.material);
      }
    });
    if (keepRoot) {
      while (root.children.length > 0) root.remove(root.children[0]);
    } else if (root.parent) {
      root.parent.remove(root);
    }
  }

  function anyPreviewActive() {
    return tilePreviewRenderers.size > 0 || !!objPreviewScene;
  }

  const tilePreviewRenderers = new Map(); // key -> { scene, camera, group, sig, lastAnimSec }
  const tilePreviewAngles = new Map();

  function getTilePreviewYawPitch(key) {
    if (!tilePreviewAngles.has(key)) {
      tilePreviewAngles.set(key, { yaw: 0.55, pitch: 0.35 });
    }
    return tilePreviewAngles.get(key);
  }

  function rotateTilePreviewAngles(key, dYaw, dPitch) {
    const ang = getTilePreviewYawPitch(key);
    ang.yaw += dYaw;
    ang.pitch = Math.max(-1.45, Math.min(1.45, ang.pitch + dPitch));
    syncTile3DPreviewCanvas(key);
  }

  function disposeTilePreviewEntry(entry) {
    if (!entry) return;
    disposeObject3DTree(entry.group);
    entry.sig = '';
    entry.scene = null;
    entry.camera = null;
    entry.group = null;
  }

  function disposeTilePreviewRenderer(key = null) {
    if (key) {
      const entry = tilePreviewRenderers.get(key);
      if (entry) {
        disposeTilePreviewEntry(entry);
        tilePreviewRenderers.delete(key);
      }
      tilePreviewAngles.delete(key);
    } else {
      for (const [, entry] of tilePreviewRenderers.entries()) disposeTilePreviewEntry(entry);
      tilePreviewRenderers.clear();
      tilePreviewAngles.clear();
    }
    if (!anyPreviewActive()) releaseSharedPreviewRenderer();
  }

  // Dispose every tile preview whose key is not in `keepKeys` (e.g. solo <-> split switch).
  function pruneTilePreviewRenderers(keepKeys) {
    const keep = new Set(keepKeys || []);
    for (const key of Array.from(tilePreviewRenderers.keys())) {
      if (!keep.has(key)) disposeTilePreviewRenderer(key);
    }
  }

  function framePreviewGroupToCamera(group, camera) {
    if (!group || !camera) return;
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) {
      camera.position.set(0, 0.35, 3.2);
      camera.lookAt(0, 0, 0);
      return;
    }
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    group.position.set(-center.x, -center.y, -center.z);
    group.updateMatrixWorld(true);
    const maxDim = Math.max(size.x, size.y, size.z, 0.65);
    const fovRad = (camera.fov || 40) * Math.PI / 180;
    const dist = Math.max(1.5, (maxDim * 0.5) / Math.tan(fovRad * 0.5) * 1.55);
    camera.position.set(0, 0, dist);
    camera.lookAt(0, 0, 0);
  }

  // Single unified preview renderer using TilesetEngine lookup + preview object builder
  function getTilePickerColumns() {
    const scrollBox = document.getElementById('solo-tile-picker-scroll');
    if (scrollBox) {
      const style = window.getComputedStyle(scrollBox);
      const colsStr = style.gridTemplateColumns || '';
      const colsCount = colsStr.split(' ').filter(Boolean).length;
      if (colsCount > 0) return colsCount;
    }
    return (typeof window.innerWidth === 'number' && window.innerWidth >= 640) ? 3 : 2;
  }

  function renderSingleTilePreviewObject(targetGroup, camera, tileItem) {
    if (!targetGroup || typeof THREE === 'undefined') return;
    disposeObject3DTree(targetGroup); // free the previous tile's geometry/materials/textures
    const tid = String(tileItem?.id || 'grass');
    const lookedUp = window.TilesetEngine?.lookup?.(tid);
    const previewObj = window.TilesetEngine?.createPreviewObject?.(tid);
    if (previewObj) {
      targetGroup.add(previewObj);
    } else {
      const hex = lookedUp?.data?.color ?? getBlockPreviewColorHex(tid);
      const mat = new THREE.MeshLambertMaterial({ color: hex });
      targetGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), mat));
    }
    framePreviewGroupToCamera(targetGroup, camera);
  }

  function createTilePreviewEntry() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    camera.position.set(0, 0.35, 3.6);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(6, 10, 8);
    scene.add(dir);
    const group = new THREE.Group();
    scene.add(group);
    return { scene, camera, group, sig: '', lastAnimSec: undefined };
  }

  // Only the selected tile is ever built, and only when its signature changes.
  function syncTile3DPreviewCanvas(key = 'solo', tileItem = null) {
    if (typeof THREE === 'undefined') return;
    const canvasId = key === 'solo' ? 'tile-preview-3d-canvas-solo' : `tile-preview-3d-canvas-${key}`;
    const canvasEl = document.getElementById(canvasId);
    if (!canvasEl) return;

    let entry = tilePreviewRenderers.get(key);
    if (!entry) {
      if (!tileItem) return; // nothing selected yet -> nothing to preview
      entry = createTilePreviewEntry();
      tilePreviewRenderers.set(key, entry);
    }

    if (tileItem) {
      const tid = String(tileItem.id || 'grass');
      const grp = tileItem.group || window.TilesetEngine?.getGroupForTile?.(tid) || '';
      const sig = `${grp}::${tid}`;
      if (sig !== entry.sig) {
        entry.sig = sig;
        entry.lastAnimSec = undefined;
        renderSingleTilePreviewObject(entry.group, entry.camera, tileItem);
      }
    }
    if (!entry.sig) return;

    const ang = getTilePreviewYawPitch(key);
    const nowSec = performance.now() * 0.001;
    const prevSec = typeof entry.lastAnimSec === 'number' ? entry.lastAnimSec : nowSec;
    const animDt = Math.min(0.1, Math.max(0.001, nowSec - prevSec));
    entry.lastAnimSec = nowSec;
    if (entry.group.children[0]) {
      window.TilesetEngine?.stepPreviewAnimation?.(entry.group.children[0], nowSec, animDt);
    }
    entry.group.rotation.y = ang.yaw;
    entry.group.rotation.x = ang.pitch;
    blitPreviewToCanvas(entry.scene, entry.camera, canvasEl);
  }

  function rotateActiveTilePreviewsByStick(rx, ry) {
    if (Math.abs(rx) <= 0.14 && Math.abs(ry) <= 0.14) return false;
    const dYaw = Math.abs(rx) > 0.14 ? rx * 0.055 : 0;
    const dPitch = Math.abs(ry) > 0.14 ? ry * 0.045 : 0;
    let rotated = false;
    for (const [key] of tilePreviewRenderers.entries()) {
      rotateTilePreviewAngles(key, dYaw, dPitch);
      rotated = true;
    }
    return rotated;
  }

  const ONSCREEN_KEYS = [
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J',
    'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
    'U', 'V', 'W', 'X', 'Y', 'Z', '0', '1', '2', '3',
    '4', '5', '6', '7', '8', '9', '-', '_', ' ', 'BACKSPACE',
    'CLEAR', 'SUBMIT'
  ];

  function escapeHtmlStr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function ensureSavedObjectsArray() {
    if (!Array.isArray(state.savedObjects)) {
      state.savedObjects = [];
    }
    return state.savedObjects;
  }

  function sanitizeObjName(raw, fallback) {
    const cleaned = String(raw || '').trim();
    return cleaned || (fallback || 'Object');
  }

  function generateUniqueObjectName(baseName, existingList, skipIdx = -1) {
    const cleanBase = sanitizeObjName(baseName, 'Object');
    const used = new Set();
    existingList.forEach((o, i) => {
      if (i !== skipIdx && o && o.name) {
        used.add(String(o.name).trim().toLowerCase());
      }
    });
    if (!used.has(cleanBase.toLowerCase())) return cleanBase;
    let counter = 2;
    while (used.has(`${cleanBase} ${counter}`.toLowerCase())) {
      counter++;
    }
    return `${cleanBase} ${counter}`;
  }

  function getActiveSelectionDraftForObjMenu() {
    const p = objMenuState.player || (typeof players !== 'undefined' ? players[0] : null);
    if (window.GameplayEngine?.getCurrentCopyOrPasteSelectionDraft) {
      return window.GameplayEngine.getCurrentCopyOrPasteSelectionDraft(p);
    }
    return window.GameplayEngine?.getPendingCopiedObjectDraft?.() || null;
  }

  function deleteCurrentSelectionTiles() {
    if (!window.GameplayEngine?.hasPendingSelectionToDelete?.()) return false;
    const n = window.GameplayEngine.deletePendingSelectionBlocks?.() || 0;
    showToast('Deleted ' + n + ' selected tile(s)');
    closeObjSelectionMenu(false);
    return true;
  }

  // tree / log / rock: what an axe or pickaxe does to this object once it is on the map (js/harvest.js)
  function objTagLabel(obj) {
    if (!window.Harvest) return 'auto';
    const t = Harvest.TAGS.find(x => x.v === (obj.tag || '')) || Harvest.TAGS[0];
    return t.v ? t.l : 'auto (' + (Harvest.tagOf(obj) || 'none') + ')';
  }
  function cycleObjTag(idx) {
    const obj = ensureSavedObjectsArray()[idx];
    if (!obj || !window.Harvest) return;
    const i = Harvest.TAGS.findIndex(x => x.v === (obj.tag || ''));
    obj.tag = Harvest.TAGS[(i + 1) % Harvest.TAGS.length].v;
    saveAllSettings();
    renderObjSelectionOverlay();
  }

  function loadSavedObjectIntoPasteMemory(entry, idx) {
    if (!entry) return;
    if (typeof idx === 'number') {
      objMenuState.selectedIdx = idx;
    }
    const cloned = structuredClone(entry);
    window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
    window.GameplayEngine?.setSelectedMultiObject?.(cloned);
    if (typeof window.GameplayEngine?.setPasteMemoryObject === 'function') {
      window.GameplayEngine.setPasteMemoryObject(cloned);
    }
    saveAllSettings();
    window.GameplayEngine?.refreshObjPastePreviews?.();
  }

  function activateSavedObjectEntry(entry, idx) {
    if (!entry) return;
    if (typeof idx === 'number') {
      objMenuState.selectedIdx = idx;
    }
    // A chosen saved object supersedes any stale copy draft so it is not overwritten on menu close
    window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
    window.GameplayEngine?.setSelectedMultiObject?.(entry);
    saveAllSettings();
  }

  function saveSelectionAsObject(nameStr, overwriteIdx) {
    const draft = getActiveSelectionDraftForObjMenu();
    if (!draft || !Array.isArray(draft.blocks) || draft.blocks.length === 0) return false;
    const list = ensureSavedObjectsArray();
    if (typeof overwriteIdx === 'number' && overwriteIdx >= 0 && overwriteIdx < list.length) {
      const existing = list[overwriteIdx];
      const updated = {
        id: existing && existing.id ? existing.id : ('obj_' + Date.now() + '_' + Math.floor(Math.random() * 1000)),
        name: existing && existing.name ? existing.name : sanitizeObjName(nameStr, 'Object ' + (overwriteIdx + 1)),
        tag: (existing && existing.tag) || '',
        updatedAt: Date.now(),
        shapeName: draft.shapeName || 'Box',
        bounds: draft.bounds ? structuredClone(draft.bounds) : null,
        blocks: structuredClone(draft.blocks)
      };
      list[overwriteIdx] = updated;
      window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
      activateSavedObjectEntry(updated, overwriteIdx);
      showToast('Overwrote "' + updated.name + '" with current selection & saved');
      return true;
    }
    const finalName = sanitizeObjName(nameStr, 'Object ' + (list.length + 1));
    const entry = {
      id: 'obj_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name: finalName,
      createdAt: Date.now(),
      shapeName: draft.shapeName || 'Box',
      bounds: draft.bounds ? structuredClone(draft.bounds) : null,
      blocks: structuredClone(draft.blocks)
    };
    list.push(entry);
    window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
    activateSavedObjectEntry(entry, list.length - 1);
    showToast('Saved "' + entry.name + '" — selected as multiObject');
    return true;
  }

  function downloadObjectsPayloadJson(objectsArr, fileName) {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      objects: structuredClone(objectsArr)
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'blockforge_objects.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 500);
    showToast(`Exported ${objectsArr.length} object(s) to ${fileName || 'blockforge_objects.json'}`);
  }

  function exportAllSavedObjectsToJson() {
    const list = ensureSavedObjectsArray();
    if (list.length === 0) {
      showToast('No saved objects to export');
      return;
    }
    downloadObjectsPayloadJson(list, 'blockforge_objects.json');
  }

  function openSelectiveExportDialog() {
    const list = ensureSavedObjectsArray();
    if (list.length === 0) {
      showToast('No saved objects available to select for export');
      return;
    }
    objMenuState.exportSelectOpen = true;
    objMenuState.exportSelectCursorIdx = Math.max(0, Math.min(objMenuState.selectedIdx || 0, list.length - 1));
    objMenuState.exportSelectedSet = {};
    list.forEach((_, idx) => {
      objMenuState.exportSelectedSet[idx] = true;
    });
    objMenuState.exportSelectFocusZone = 'list';
    objMenuState.exportSelectActionIdx = 0;
    objMenuState.itemOptionsOpen = false;
    objMenuState.keyboardOpen = false;
    objMenuState.importSelectOpen = false;
    objMenuState.importConflictOpen = false;
    renderObjSelectionOverlay();
  }

  function confirmSelectiveExport() {
    const list = ensureSavedObjectsArray();
    const chosen = list.filter((_, idx) => !!objMenuState.exportSelectedSet[idx]);
    if (chosen.length === 0) {
      showToast('Select at least one object to export');
      return;
    }
    objMenuState.exportSelectOpen = false;
    downloadObjectsPayloadJson(chosen, 'blockforge_selected_objects.json');
    renderObjSelectionOverlay();
  }

  function normalizeImportedObjectRecord(raw, fallbackIdx) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.blocks)) return null;
    const validBlocks = raw.blocks
      .filter(b => b && typeof b === 'object' && b.type)
      .map(b => ({
        dx: Math.round(Number(b.dx ?? b.x ?? 0)),
        dy: Math.round(Number(b.dy ?? b.y ?? 0)),
        dz: Math.round(Number(b.dz ?? b.z ?? 0)),
        type: String(b.type),
        facingDir: b.facingDir || null,
        extraMeta: b.extraMeta ? structuredClone(b.extraMeta) : null
      }));
    if (validBlocks.length === 0) return null;
    let maxX = 0, maxY = 0, maxZ = 0;
    for (const b of validBlocks) {
      maxX = Math.max(maxX, b.dx);
      maxY = Math.max(maxY, b.dy);
      maxZ = Math.max(maxZ, b.dz);
    }
    return {
      id: 'obj_' + Date.now() + '_' + fallbackIdx + '_' + Math.floor(Math.random() * 10000),
      name: sanitizeObjName(raw.name, 'Imported Object ' + (fallbackIdx + 1)),
      createdAt: raw.createdAt || Date.now(),
      updatedAt: Date.now(),
      shapeName: raw.shapeName || 'Box',
      bounds: raw.bounds && typeof raw.bounds === 'object'
        ? structuredClone(raw.bounds)
        : { min: { x: 0, y: 0, z: 0 }, max: { x: maxX, y: maxY, z: maxZ }, sizeX: maxX + 1, sizeY: maxY + 1, sizeZ: maxZ + 1 },
      blocks: validBlocks
    };
  }

  function applySingleImportedObject(incomingObj, policy) {
    const list = ensureSavedObjectsArray();
    const existingIdx = list.findIndex(o => o && String(o.name || '').trim().toLowerCase() === incomingObj.name.trim().toLowerCase());
    if (existingIdx === -1) {
      list.push(incomingObj);
      objMenuState.importStats.added++;
      return;
    }
    if (policy === 'overwrite') {
      const preservedId = list[existingIdx].id || incomingObj.id;
      list[existingIdx] = { ...incomingObj, id: preservedId, name: list[existingIdx].name };
      objMenuState.importStats.overwritten++;
    } else if (policy === 'rename') {
      const uniqueName = generateUniqueObjectName(incomingObj.name, list, -1);
      list.push({ ...incomingObj, name: uniqueName });
      objMenuState.importStats.renamed++;
    } else {
      objMenuState.importStats.ignored++;
    }
  }

  function processNextImportedObjectQueue() {
    const list = ensureSavedObjectsArray();
    while (objMenuState.importConflictQueue.length > 0) {
      const nextObj = objMenuState.importConflictQueue[0];
      const existingIdx = list.findIndex(o => o && String(o.name || '').trim().toLowerCase() === nextObj.name.trim().toLowerCase());
      if (existingIdx === -1) {
        objMenuState.importConflictQueue.shift();
        list.push(nextObj);
        objMenuState.importStats.added++;
        continue;
      }
      if (objMenuState.importConflictPolicy) {
        objMenuState.importConflictQueue.shift();
        applySingleImportedObject(nextObj, objMenuState.importConflictPolicy);
        continue;
      }
      // Pause and ask the user once for how to resolve duplicate object names
      objMenuState.importConflictOpen = true;
      objMenuState.importConflictName = nextObj.name;
      objMenuState.importConflictIncoming = nextObj;
      objMenuState.importConflictSelectedIdx = 0;
      renderObjSelectionOverlay();
      return;
    }

    // Finished importing all objects
    objMenuState.importConflictOpen = false;
    objMenuState.importConflictIncoming = null;
    objMenuState.importConflictName = '';
    saveAllSettings();
    const st = objMenuState.importStats;
    if (list.length > 0 && objMenuState.selectedIdx >= list.length) {
      objMenuState.selectedIdx = list.length - 1;
    }
    if (list.length > 0 && objMenuState.focusZone === 'header') {
      objMenuState.focusZone = 'list';
    }
    showToast(`Import complete: +${st.added} added, ${st.overwritten} overwritten, ${st.renamed} renamed, ${st.ignored} ignored`);
    renderObjSelectionOverlay();
  }

  function enqueueObjectsForImportWithConflictCheck(objectsList) {
    if (!Array.isArray(objectsList) || objectsList.length === 0) {
      showToast('No objects selected to import');
      return;
    }
    objMenuState.importConflictQueue = structuredClone(objectsList);
    objMenuState.importConflictPolicy = null;
    objMenuState.importConflictOpen = false;
    objMenuState.importStats = { added: 0, overwritten: 0, renamed: 0, ignored: 0 };
    processNextImportedObjectQueue();
  }

  function confirmSelectiveImport() {
    const cands = objMenuState.importSelectCandidates || [];
    const chosen = cands.filter((_, idx) => !!objMenuState.importSelectedSet[idx]);
    if (chosen.length === 0) {
      showToast('Select at least one object to import');
      return;
    }
    objMenuState.importSelectOpen = false;
    objMenuState.importSelectCandidates = [];
    enqueueObjectsForImportWithConflictCheck(chosen);
  }

  function startObjectsJsonImportFromText(rawText, selectiveMode) {
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      showToast('Invalid JSON file: ' + (err?.message || 'parse error'));
      return;
    }
    const rawArr = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.objects) ? parsed.objects : (parsed && Array.isArray(parsed.blocks) ? [parsed] : []));
    const normalized = rawArr
      .map((item, idx) => normalizeImportedObjectRecord(item, idx))
      .filter(Boolean);
    if (normalized.length === 0) {
      showToast('No valid objects found in imported .json file');
      return;
    }

    if (selectiveMode) {
      objMenuState.importSelectOpen = true;
      objMenuState.importSelectCandidates = normalized;
      objMenuState.importSelectCursorIdx = 0;
      objMenuState.importSelectedSet = {};
      normalized.forEach((_, idx) => {
        objMenuState.importSelectedSet[idx] = true;
      });
      objMenuState.importSelectFocusZone = 'list';
      objMenuState.importSelectActionIdx = 0;
      objMenuState.exportSelectOpen = false;
      objMenuState.itemOptionsOpen = false;
      objMenuState.keyboardOpen = false;
      objMenuState.importConflictOpen = false;
      renderObjSelectionOverlay();
      return;
    }

    enqueueObjectsForImportWithConflictCheck(normalized);
  }

  function triggerImportObjectsFilePicker(selectiveMode = false) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.style.display = 'none';
    inp.addEventListener('change', () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        startObjectsJsonImportFromText(String(reader.result || ''), selectiveMode);
      };
      reader.readAsText(file);
    });
    document.body.appendChild(inp);
    inp.click();
    setTimeout(() => {
      if (inp.parentNode) inp.parentNode.removeChild(inp);
    }, 1000);
  }

  function openNewObjKeyboard() {
    const draft = getActiveSelectionDraftForObjMenu();
    if (!draft || !Array.isArray(draft.blocks) || draft.blocks.length === 0) return;
    const list = ensureSavedObjectsArray();
    objMenuState.keyboardOpen = true;
    objMenuState.keyboardMode = 'create';
    objMenuState.renameTargetIdx = -1;
    objMenuState.keyboardText = 'Object ' + (list.length + 1);
    objMenuState.keyboardKeyIdx = 0;
    objMenuState.itemOptionsOpen = false;
    renderObjSelectionOverlay();
  }

  function openRenameObjKeyboard(targetIdx) {
    const list = ensureSavedObjectsArray();
    if (targetIdx < 0 || targetIdx >= list.length) return;
    objMenuState.keyboardOpen = true;
    objMenuState.keyboardMode = 'rename';
    objMenuState.renameTargetIdx = targetIdx;
    objMenuState.keyboardText = String(list[targetIdx].name || ('Object ' + (targetIdx + 1)));
    objMenuState.keyboardKeyIdx = 0;
    objMenuState.itemOptionsOpen = false;
    renderObjSelectionOverlay();
  }

  function deleteSavedObjectAtIndex(targetIdx) {
    const list = ensureSavedObjectsArray();
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const removed = list.splice(targetIdx, 1)[0];
    const activeMulti = window.GameplayEngine?.getSelectedMultiObject?.();
    if (activeMulti && removed && activeMulti.id === removed.id) {
      window.GameplayEngine?.setSelectedMultiObject?.(list[0] || null);
    }
    if (list.length === 0) {
      objMenuState.selectedIdx = 0;
      objMenuState.focusZone = 'header';
      objMenuState.headerIdx = 6;
    } else {
      objMenuState.selectedIdx = Math.max(0, Math.min(targetIdx, list.length - 1));
    }
    objMenuState.itemOptionsOpen = false;
    saveAllSettings();
    showToast('Deleted "' + (removed?.name || 'Object') + '"');
    renderObjSelectionOverlay();
  }

  function disposeObjPreviewRenderer() {
    if (objPreviewAnimId) {
      cancelAnimationFrame(objPreviewAnimId);
      objPreviewAnimId = null;
    }
    if (objPreviewGroup) {
      disposeObject3DTree(objPreviewGroup);
    }
    objPreviewScene = null;
    objPreviewCamera = null;
    objPreviewGroup = null;
    objPreviewLastSig = '';
    if (!anyPreviewActive()) releaseSharedPreviewRenderer();
  }

  function getBlockPreviewColorHex(blockType) {
    const key = String(blockType || '');
    if (GameConfig.BLOCK_DEFS && GameConfig.BLOCK_DEFS[key] && typeof GameConfig.BLOCK_DEFS[key].color === 'number') {
      return GameConfig.BLOCK_DEFS[key].color;
    }
    if (key.startsWith('trap_')) {
      const tid = key.slice(5);
      if (GameConfig.TRAP_DEFS && GameConfig.TRAP_DEFS[tid] && typeof GameConfig.TRAP_DEFS[tid].color === 'number') {
        return GameConfig.TRAP_DEFS[tid].color;
      }
    }
    const fallbackMap = {
      wood: 0x92400e,
      leaves: 0x16a34a,
      grass: 0x22c55e,
      stone: 0x94a3b8,
      dirt: 0x78350f,
      sand: 0xfde047,
      water: 0x38bdf8,
      ice: 0xbae6fd,
      brick: 0xdc2626,
      glass: 0xe0f2fe
    };
    return fallbackMap[key.toLowerCase()] || 0x38bdf8;
  }

  function getObjectFor3DPreview() {
    // When Selective Import picker is open, preview the highlighted candidate from the JSON file!
    if (objMenuState.importSelectOpen && Array.isArray(objMenuState.importSelectCandidates) && objMenuState.importSelectCandidates.length > 0) {
      const cand = objMenuState.importSelectCandidates[objMenuState.importSelectCursorIdx];
      if (cand) return cand;
    }
    const list = ensureSavedObjectsArray();
    // When Selective Export picker is open, preview the highlighted saved object!
    if (objMenuState.exportSelectOpen && list.length > 0 && list[objMenuState.exportSelectCursorIdx]) {
      return list[objMenuState.exportSelectCursorIdx];
    }
    if (objMenuState.focusZone === 'list' && list.length > 0 && list[objMenuState.selectedIdx]) {
      return list[objMenuState.selectedIdx];
    }
    const draft = getActiveSelectionDraftForObjMenu();
    if (draft && Array.isArray(draft.blocks) && draft.blocks.length > 0) {
      return { name: draft.name || 'Current Selection', blocks: draft.blocks };
    }
    if (list.length > 0 && list[objMenuState.selectedIdx]) {
      return list[objMenuState.selectedIdx];
    }
    const multi = window.GameplayEngine?.getSelectedMultiObject?.();
    if (multi && Array.isArray(multi.blocks) && multi.blocks.length > 0) {
      return multi;
    }
    return null;
  }

  function syncObj3DPreviewCanvas() {
    const canvasEl = document.getElementById('obj-preview-3d-canvas');
    if (!canvasEl || typeof THREE === 'undefined') return;
    const previewObj = getObjectFor3DPreview();
    if (!previewObj || !Array.isArray(previewObj.blocks) || previewObj.blocks.length === 0) {
      disposeObjPreviewRenderer();
      return;
    }

    if (!objPreviewScene) {
      objPreviewScene = new THREE.Scene();
      objPreviewCamera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
      const amb = new THREE.AmbientLight(0xffffff, 0.8);
      const dir = new THREE.DirectionalLight(0xffffff, 0.85);
      dir.position.set(8, 14, 10);
      objPreviewScene.add(amb);
      objPreviewScene.add(dir);
      objPreviewGroup = new THREE.Group();
      objPreviewScene.add(objPreviewGroup);
    }

    const sig = `${previewObj.id || previewObj.name || 'sel'}_${previewObj.blocks.length}_${previewObj.updatedAt || 0}`;
    if (sig !== objPreviewLastSig && objPreviewGroup) {
      objPreviewLastSig = sig;
      disposeObject3DTree(objPreviewGroup); // free previous object's shared geometry + materials
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const b of previewObj.blocks) {
        const bx = Number(b.dx || 0);
        const by = Number(b.dy || 0);
        const bz = Number(b.dz || 0);
        minX = Math.min(minX, bx); minY = Math.min(minY, by); minZ = Math.min(minZ, bz);
        maxX = Math.max(maxX, bx); maxY = Math.max(maxY, by); maxZ = Math.max(maxZ, bz);
      }
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const span = Math.max(maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1, 1);

      const unitGeo = new THREE.BoxGeometry(0.96, 0.96, 0.96);
      const matCache = new Map();
      const blocksToRender = previewObj.blocks.slice(0, 1500);
      for (const b of blocksToRender) {
        const hex = getBlockPreviewColorHex(b.type);
        let mat = matCache.get(hex);
        if (!mat) {
          mat = new THREE.MeshLambertMaterial({ color: hex });
          matCache.set(hex, mat);
        }
        const mesh = new THREE.Mesh(unitGeo, mat);
        mesh.position.set(Number(b.dx || 0) - cx, Number(b.dy || 0) - cy, Number(b.dz || 0) - cz);
        objPreviewGroup.add(mesh);
      }
      const dist = Math.max(3.2, span * 1.85);
      objPreviewCamera.position.set(0, 0, dist);
      objPreviewCamera.lookAt(0, 0, 0);
    }

    if (objPreviewGroup && objPreviewScene && objPreviewCamera) {
      objPreviewGroup.rotation.y = objMenuState.previewYaw;
      objPreviewGroup.rotation.x = objMenuState.previewPitch;
      blitPreviewToCanvas(objPreviewScene, objPreviewCamera, canvasEl);
    }
  }

  function removeAllObjSelectionOverlays() {
    disposeObjPreviewRenderer();
    const overlays = document.querySelectorAll('#obj-selection-overlay');
    overlays.forEach(el => {
      el.classList.add('hidden');
      el.style.display = 'none';
      el.style.background = 'transparent';
      el.innerHTML = '';
      if (el.parentNode) el.parentNode.removeChild(el);
    });
  }

  function closeObjSelectionMenu(clearDraft) {
    const draft = window.GameplayEngine?.getPendingCopiedObjectDraft?.();
    if (draft && Array.isArray(draft.blocks) && draft.blocks.length > 0) {
      const cur = window.GameplayEngine?.getSelectedMultiObject?.();
      // Keep the already-selected object (and its id) unless a new copy draft differs
      if (!(cur && cur.id && draft.id === cur.id)) {
        window.GameplayEngine?.setSelectedMultiObject?.({
          ...draft,
          name: draft.name || 'Copied Selection'
        });
      }
    }
    objMenuState.open = false;
    objMenuState.keyboardOpen = false;
    objMenuState.itemOptionsOpen = false;
    objMenuState.exportSelectOpen = false;
    objMenuState.importSelectOpen = false;
    objMenuState.importSelectCandidates = [];
    objMenuState.importConflictOpen = false;
    if (clearDraft) {
      window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
    }
    removeAllObjSelectionOverlays();
    window.InputEngine?.resetPadEdgeState?.();
    // Immediately refresh Obj Paste shadow-block preview for the newly loaded object
    window.GameplayEngine?.refreshObjPastePreviews?.();
  }

  function openObjSelectionMenu(opts) {
    if (state.screen !== 'edit' || state.isPreviewingEdit) return;
    const o = opts || {};
    const list = ensureSavedObjectsArray();
    objMenuState.open = true;
    objMenuState.player = o.player || (typeof players !== 'undefined' ? players[0] : null);
    objMenuState.toolId = o.toolId || 'edit_obj_copy';
    objMenuState.selectedIdx = Math.max(0, Math.min(objMenuState.selectedIdx || 0, Math.max(0, list.length - 1)));
    objMenuState.keyboardOpen = false;
    objMenuState.itemOptionsOpen = false;
    objMenuState.exportSelectOpen = false;
    objMenuState.importSelectOpen = false;
    objMenuState.importSelectCandidates = [];
    objMenuState.importConflictOpen = false;

    const draft = getActiveSelectionDraftForObjMenu();
    const hasDraft = !!(draft && Array.isArray(draft.blocks) && draft.blocks.length > 0);
    if (o.defaultActionFocus === 'list' && list.length > 0) {
      objMenuState.focusZone = 'list';
    } else if (hasDraft || o.defaultActionFocus === 'new') {
      objMenuState.focusZone = 'header';
      objMenuState.headerIdx = 0;
    } else if (list.length > 0) {
      objMenuState.focusZone = 'list';
    } else {
      objMenuState.focusZone = 'header';
      objMenuState.headerIdx = 4; // Import All when empty & no draft
    }
    renderObjSelectionOverlay();
  }

  function activateOnscreenKeyAtIndex(kIdx) {
    const key = ONSCREEN_KEYS[kIdx];
    if (!key) return;
    if (key === 'BACKSPACE') {
      objMenuState.keyboardText = (objMenuState.keyboardText || '').slice(0, -1);
      renderObjSelectionOverlay();
    } else if (key === 'CLEAR') {
      objMenuState.keyboardText = '';
      renderObjSelectionOverlay();
    } else if (key === 'SUBMIT') {
      const list = ensureSavedObjectsArray();
      if (objMenuState.keyboardMode === 'rename' && objMenuState.renameTargetIdx >= 0 && objMenuState.renameTargetIdx < list.length) {
        const newName = sanitizeObjName(objMenuState.keyboardText, list[objMenuState.renameTargetIdx].name || 'Object');
        list[objMenuState.renameTargetIdx].name = newName;
        list[objMenuState.renameTargetIdx].updatedAt = Date.now();
        const activeMulti = window.GameplayEngine?.getSelectedMultiObject?.();
        if (activeMulti && activeMulti.id === list[objMenuState.renameTargetIdx].id) {
          activateSavedObjectEntry(list[objMenuState.renameTargetIdx], objMenuState.renameTargetIdx);
        } else {
          saveAllSettings();
        }
        objMenuState.keyboardOpen = false;
        showToast('Renamed object to "' + newName + '"');
        renderObjSelectionOverlay();
      } else {
        const text = sanitizeObjName(objMenuState.keyboardText, 'Object ' + (list.length + 1));
        saveSelectionAsObject(text, -1);
        closeObjSelectionMenu(false);
      }
    } else {
      objMenuState.keyboardText = (objMenuState.keyboardText || '') + key;
      renderObjSelectionOverlay();
    }
  }

  function renderObjSelectionOverlay() {
    if (!objMenuState.open || state.screen !== 'edit' || state.isPreviewingEdit) {
      closeObjSelectionMenu(false);
      return;
    }
    const menuPlayer = objMenuState.player || (typeof players !== 'undefined' ? players[0] : null);
    const menuPlayerIdx = Math.max(0, (Array.isArray(players) ? players.indexOf(menuPlayer) : -1));
    const isSplitForMenu = state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split';
    let container = document.getElementById('obj-selection-overlay');
    if (!container) {
      container = document.createElement('div');
      container.id = 'obj-selection-overlay';
      container.style.cssText = 'position:fixed;inset:0;z-index:95;background:rgba(2,6,23,0.84);display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:auto;';
      document.body.appendChild(container);
    }
    container.classList.remove('hidden');
    container.style.display = 'flex';
    if (isSplitForMenu && menuPlayer) {
      const { cols, rows } = computeSplitGrid(state.playerCount);
      const col = menuPlayerIdx % cols;
      const row = Math.floor(menuPlayerIdx / cols);
      const leftPct = (col / cols) * 100;
      const topPct = (row / rows) * 100;
      const wPct = 100 / cols;
      const hPct = 100 / rows;
      container.style.position = 'fixed';
      container.style.left = `${leftPct}%`;
      container.style.top = `${topPct}%`;
      container.style.width = `${wPct}%`;
      container.style.height = `${hPct}%`;
      container.style.inset = 'auto';
      container.style.padding = '8px';
      container.style.background = 'rgba(2,6,23,0.78)';
    } else {
      container.style.position = 'fixed';
      container.style.inset = '0';
      container.style.left = '0';
      container.style.top = '0';
      container.style.width = '100%';
      container.style.height = '100%';
      container.style.padding = '16px';
      container.style.background = 'rgba(2,6,23,0.84)';
    }

    const list = ensureSavedObjectsArray();
    const draft = getActiveSelectionDraftForObjMenu();
    const hasDraft = !!(draft && Array.isArray(draft.blocks) && draft.blocks.length > 0);
    const activeMulti = window.GameplayEngine?.getSelectedMultiObject?.();
    const activeMultiId = activeMulti?.id || null;

    const subModalActive = objMenuState.keyboardOpen || objMenuState.itemOptionsOpen || objMenuState.importConflictOpen || objMenuState.exportSelectOpen || objMenuState.importSelectOpen;
    const hZone = !subModalActive && objMenuState.focusZone === 'header';

    const newSelected = hZone && objMenuState.headerIdx === 0 && hasDraft;
    const hasPendingSel = !!window.GameplayEngine?.hasPendingSelectionToDelete?.();
    const delSelected = hZone && objMenuState.headerIdx === 1 && hasPendingSel;
    const exportAllSelected = hZone && objMenuState.headerIdx === 2;
    const exportSelSelected = hZone && objMenuState.headerIdx === 3;
    const importAllSelected = hZone && objMenuState.headerIdx === 4;
    const importSelSelected = hZone && objMenuState.headerIdx === 5;
    const closeSelected = hZone && objMenuState.headerIdx === 6;

    let keyboardHtml = '';
    if (objMenuState.keyboardOpen) {
      const keyButtons = ONSCREEN_KEYS.map((k, kIdx) => {
        const isSel = kIdx === objMenuState.keyboardKeyIdx;
        const label = k === ' ' ? 'SPACE' : k;
        const baseTone = k === 'SUBMIT'
          ? 'bg-emerald-700 hover:bg-emerald-600 text-white border-emerald-400'
          : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600';
        const activeTone = isSel ? 'bg-emerald-400 text-slate-950 border-white ring-2 ring-emerald-300' : baseTone;
        return '<button type="button" data-osk-idx="' + kIdx + '" class="osk-key px-1.5 py-1.5 rounded border text-[11px] font-mono-code font-bold cursor-pointer ' + activeTone + '">' + label + '</button>';
      }).join('');

      const kbTitle = objMenuState.keyboardMode === 'rename'
        ? 'Rename Object (D-Pad/Stick + Cross, Circle: Cancel)'
        : 'Name New Object (D-Pad/Stick + Cross, SUBMIT to save)';

      keyboardHtml =
        '<div class="mb-3 p-3 rounded-xl border border-emerald-400/80 bg-slate-900/95 text-slate-100">' +
          '<div class="flex items-center justify-between gap-2 mb-2">' +
            '<span class="font-bold text-emerald-300 text-xs">' + kbTitle + '</span>' +
            '<span class="px-2 py-0.5 rounded bg-slate-950 border border-emerald-500/50 font-mono-code text-xs text-emerald-200">' + escapeHtmlStr(objMenuState.keyboardText || '_') + '</span>' +
          '</div>' +
          '<div id="obj-onscreen-keyboard-grid" class="grid grid-cols-10 gap-1">' + keyButtons + '</div>' +
        '</div>';
    }

    let itemOptionsHtml = '';
    if (objMenuState.itemOptionsOpen && list[objMenuState.selectedIdx]) {
      const targetItem = list[objMenuState.selectedIdx];
      const optDefs = [
        { idx: 0, label: 'Square: Rename', cls: 'bg-sky-500/25 border-sky-300 text-sky-100' },
        { idx: 1, label: 'Triangle: Delete', cls: 'bg-rose-500/25 border-rose-300 text-rose-100' },
        { idx: 2, label: 'Circle: Cancel', cls: 'bg-slate-700/70 border-slate-500 text-slate-200' },
        { idx: 3, label: 'Tag (×): ' + objTagLabel(targetItem), cls: 'bg-emerald-500/25 border-emerald-300 text-emerald-100' }
      ];
      const optBtns = optDefs.map(od => {
        const focused = objMenuState.itemOptionsIdx === od.idx;
        return '<button type="button" data-item-opt="' + od.idx + '" class="obj-item-opt-btn px-3 py-1.5 rounded-lg border font-bold cursor-pointer ' + od.cls + (focused ? ' ring-2 ring-white scale-[1.02]' : '') + '">' + od.label + '</button>';
      }).join('');

      itemOptionsHtml =
        '<div class="mb-3 p-3 rounded-xl border border-amber-400/80 bg-slate-900/95 text-slate-100 flex flex-wrap items-center justify-between gap-2">' +
          '<div class="font-bold text-amber-300">Object Options for "' + escapeHtmlStr(targetItem.name || 'Object') + '"</div>' +
          '<div class="flex flex-wrap items-center gap-2">' + optBtns + '</div>' +
        '</div>';
    }

    let conflictHtml = '';
    if (objMenuState.importConflictOpen) {
      const cChoices = [
        { idx: 0, policy: 'overwrite', label: 'Overwrite objects with same name' },
        { idx: 1, policy: 'rename', label: 'Rename objects with same name (append number)' },
        { idx: 2, policy: 'ignore', label: 'Ignore objects with same name' }
      ];
      const cBtns = cChoices.map(cc => {
        const sel = objMenuState.importConflictSelectedIdx === cc.idx;
        return '<button type="button" data-conflict-policy="' + cc.policy + '" data-conflict-idx="' + cc.idx + '" class="obj-conflict-btn w-full text-left px-3 py-2 rounded-lg border font-bold cursor-pointer ' + (sel ? 'bg-amber-400 text-slate-950 border-white ring-2 ring-amber-200' : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600') + '">' + cc.label + '</button>';
      }).join('');

      conflictHtml =
        '<div class="mb-3 p-3.5 rounded-xl border-2 border-amber-400 bg-slate-900 text-slate-100">' +
          '<div class="font-black text-amber-300 text-xs mb-1">Duplicate Object Name Found: "' + escapeHtmlStr(objMenuState.importConflictName) + '"</div>' +
          '<div class="text-[11px] text-slate-300 mb-2.5">Choose once how to handle objects with the same name for the rest of this imported file (D-Pad + Cross):</div>' +
          '<div class="flex flex-col gap-1.5">' + cBtns + '</div>' +
        '</div>';
    }

    // Selective Export UI panel (choose which saved objects to include in the .json)
    let selectivePanelHtml = '';
    if (objMenuState.exportSelectOpen) {
      const checkedCount = list.filter((_, idx) => !!objMenuState.exportSelectedSet[idx]).length;
      const allChecked = checkedCount === list.length && list.length > 0;
      const rowsHtml = list.map((obj, idx) => {
        const isChecked = !!objMenuState.exportSelectedSet[idx];
        const isCur = objMenuState.exportSelectFocusZone === 'list' && objMenuState.exportSelectCursorIdx === idx;
        const bCount = Array.isArray(obj.blocks) ? obj.blocks.length : 0;
        const rowCls = isCur
          ? 'bg-cyan-500/25 border-cyan-300 text-white ring-2 ring-cyan-300'
          : (isChecked ? 'bg-emerald-900/30 border-emerald-500/60 text-emerald-100' : 'bg-slate-950/85 border-slate-800 text-slate-400');
        return '<div data-exp-sel-row="' + idx + '" class="obj-exp-sel-row flex items-center justify-between gap-2 px-3 py-2 rounded-lg border cursor-pointer ' + rowCls + '">' +
          '<div class="flex items-center gap-2.5 min-w-0">' +
            '<span class="w-4 h-4 rounded border flex items-center justify-center text-[11px] font-black ' + (isChecked ? 'bg-emerald-400 text-slate-950 border-emerald-200' : 'bg-slate-900 text-slate-500 border-slate-600') + '">' + (isChecked ? '✓' : '') + '</span>' +
            '<div class="min-w-0">' +
              '<div class="font-bold truncate">' + escapeHtmlStr(obj.name || ('Object ' + (idx + 1))) + '</div>' +
              '<div class="text-[10px] text-slate-400">' + bCount + ' block(s)</div>' +
            '</div>' +
          '</div>' +
          '<span class="text-[10px] font-bold shrink-0 ' + (isChecked ? 'text-emerald-300' : 'text-slate-500') + '">' + (isChecked ? 'Included' : 'Excluded') + '</span>' +
        '</div>';
      }).join('');

      const aZone = objMenuState.exportSelectFocusZone === 'actions';
      const btnConfirmCls = (aZone && objMenuState.exportSelectActionIdx === 0)
        ? 'bg-cyan-300 text-slate-950 ring-2 ring-white border-white'
        : 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-400/60';
      const btnToggleAllCls = (aZone && objMenuState.exportSelectActionIdx === 1)
        ? 'bg-amber-300 text-slate-950 ring-2 ring-white border-white'
        : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600';
      const btnCancelCls = (aZone && objMenuState.exportSelectActionIdx === 2)
        ? 'bg-rose-400 text-slate-950 ring-2 ring-white border-white'
        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600';

      selectivePanelHtml =
        '<div class="mb-3 p-3 rounded-xl border-2 border-cyan-400 bg-slate-900/95 text-slate-100">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
            '<div>' +
              '<div class="font-black text-cyan-300 text-xs">Select Objects to Export to .json (' + checkedCount + ' / ' + list.length + ' selected)</div>' +
              '<div class="text-[10px] text-slate-400">D-Pad/Stick: Move • Cross: Toggle • Square: Toggle All • Right Stick: Rotate Preview • Circle: Cancel</div>' +
            '</div>' +
            '<div class="flex flex-wrap items-center gap-1.5">' +
              '<button type="button" id="btn-exp-sel-confirm" class="px-2.5 py-1 rounded border font-bold cursor-pointer ' + btnConfirmCls + '">Export Selected (' + checkedCount + ')</button>' +
              '<button type="button" id="btn-exp-sel-toggle-all" class="px-2.5 py-1 rounded border font-bold cursor-pointer ' + btnToggleAllCls + '">' + (allChecked ? 'Deselect All' : 'Select All') + '</button>' +
              '<button type="button" id="btn-exp-sel-cancel" class="px-2.5 py-1 rounded border font-bold cursor-pointer ' + btnCancelCls + '">Cancel (○)</button>' +
            '</div>' +
          '</div>' +
          '<div class="flex flex-col gap-1 max-h-44 overflow-y-auto pr-1">' + rowsHtml + '</div>' +
        '</div>';
    }

    // Selective Import UI panel (shows objects loaded from .json so user can select which ones to import)
    if (objMenuState.importSelectOpen) {
      const cands = objMenuState.importSelectCandidates || [];
      const checkedCount = cands.filter((_, idx) => !!objMenuState.importSelectedSet[idx]).length;
      const allChecked = checkedCount === cands.length && cands.length > 0;
      const existingLower = new Set(list.map(o => String(o?.name || '').trim().toLowerCase()));

      const rowsHtml = cands.map((cand, idx) => {
        const isChecked = !!objMenuState.importSelectedSet[idx];
        const isCur = objMenuState.importSelectFocusZone === 'list' && objMenuState.importSelectCursorIdx === idx;
        const bCount = Array.isArray(cand.blocks) ? cand.blocks.length : 0;
        const hasSameName = existingLower.has(String(cand.name || '').trim().toLowerCase());
        const rowCls = isCur
          ? 'bg-indigo-500/30 border-indigo-300 text-white ring-2 ring-indigo-300'
          : (isChecked ? 'bg-emerald-900/30 border-emerald-500/60 text-emerald-100' : 'bg-slate-950/85 border-slate-800 text-slate-400');
        return '<div data-imp-sel-row="' + idx + '" class="obj-imp-sel-row flex items-center justify-between gap-2 px-3 py-2 rounded-lg border cursor-pointer ' + rowCls + '">' +
          '<div class="flex items-center gap-2.5 min-w-0">' +
            '<span class="w-4 h-4 rounded border flex items-center justify-center text-[11px] font-black ' + (isChecked ? 'bg-emerald-400 text-slate-950 border-emerald-200' : 'bg-slate-900 text-slate-500 border-slate-600') + '">' + (isChecked ? '✓' : '') + '</span>' +
            '<div class="min-w-0">' +
              '<div class="font-bold truncate">' + escapeHtmlStr(cand.name || ('Object ' + (idx + 1))) + (hasSameName ? ' <span class="text-[10px] text-amber-300">(Same name exists)</span>' : '') + '</div>' +
              '<div class="text-[10px] text-slate-400">' + bCount + ' block(s)</div>' +
            '</div>' +
          '</div>' +
          '<span class="text-[10px] font-bold shrink-0 ' + (isChecked ? 'text-emerald-300' : 'text-slate-500') + '">' + (isChecked ? 'Will Import' : 'Skip') + '</span>' +
        '</div>';
      }).join('');

      const aZone = objMenuState.importSelectFocusZone === 'actions';
      const btnConfirmCls = (aZone && objMenuState.importSelectActionIdx === 0)
        ? 'bg-indigo-300 text-slate-950 ring-2 ring-white border-white'
        : 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-400/60';
      const btnToggleAllCls = (aZone && objMenuState.importSelectActionIdx === 1)
        ? 'bg-amber-300 text-slate-950 ring-2 ring-white border-white'
        : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600';
      const btnCancelCls = (aZone && objMenuState.importSelectActionIdx === 2)
        ? 'bg-rose-400 text-slate-950 ring-2 ring-white border-white'
        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600';

      selectivePanelHtml =
        '<div class="mb-3 p-3 rounded-xl border-2 border-indigo-400 bg-slate-900/95 text-slate-100">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
            '<div>' +
              '<div class="font-black text-indigo-300 text-xs">Select Objects to Import from .json (' + checkedCount + ' / ' + cands.length + ' selected)</div>' +
              '<div class="text-[10px] text-slate-400">D-Pad/Stick: Move • Cross: Toggle • Square: Toggle All • Right Stick: Rotate 3D Preview • Circle: Cancel</div>' +
            '</div>' +
            '<div class="flex flex-wrap items-center gap-1.5">' +
              '<button type="button" id="btn-imp-sel-confirm" class="px-2.5 py-1 rounded border font-bold cursor-pointer ' + btnConfirmCls + '">Import Selected (' + checkedCount + ')</button>' +
              '<button type="button" id="btn-imp-sel-toggle-all" class="px-2.5 py-1 rounded border font-bold cursor-pointer ' + btnToggleAllCls + '">' + (allChecked ? 'Deselect All' : 'Select All') + '</button>' +
              '<button type="button" id="btn-imp-sel-cancel" class="px-2.5 py-1 rounded border font-bold cursor-pointer ' + btnCancelCls + '">Cancel (○)</button>' +
            '</div>' +
          '</div>' +
          '<div class="flex flex-col gap-1 max-h-44 overflow-y-auto pr-1">' + rowsHtml + '</div>' +
        '</div>';
    }

    const listHtml = list.length === 0
      ? '<div class="p-6 rounded-xl bg-slate-900/70 border border-slate-800 text-center text-slate-400">No saved objects yet' + (hasDraft ? ' — press Cross on NewObj to name & save, or Import JSON.' : ' — copy an object or Import JSON.') + '</div>'
      : list.map((obj, idx) => {
          const isFocused = !subModalActive && objMenuState.focusZone === 'list' && idx === objMenuState.selectedIdx;
          const isCurrentMulti = !!(activeMultiId && obj.id === activeMultiId);
          const bCount = Array.isArray(obj.blocks) ? obj.blocks.length : 0;
          const rowCls = isFocused
            ? 'bg-cyan-500/25 border-cyan-300 text-white ring-2 ring-cyan-300'
            : (isCurrentMulti ? 'bg-emerald-900/35 border-emerald-500/70 text-emerald-100' : 'bg-slate-900/85 border-slate-800 text-slate-300 hover:bg-slate-800/90');
          const isPasteGun = objMenuState.toolId === 'edit_obj_paste';
          const badge = isPasteGun
            ? (isCurrentMulti ? 'In Paste Memory (×: Reload)' : '× (Cross): Load to Paste')
            : (hasDraft ? '× (Cross): Overwrite' : (isCurrentMulti ? 'Active (×: Select)' : '× (Cross): Select'));
          return '<div data-obj-row="' + idx + '" class="obj-list-row flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer ' + rowCls + '">' +
            '<div class="min-w-0">' +
              '<div class="font-bold truncate">' + escapeHtmlStr(obj.name || ('Object ' + (idx + 1))) + '</div>' +
              '<div class="text-[10px] text-slate-400">' + bCount + ' block(s)</div>' +
            '</div>' +
            '<span class="text-[10px] text-cyan-300 font-bold shrink-0">' + badge + '</span>' +
          '</div>';
        }).join('');

    const isPasteGun = objMenuState.toolId === 'edit_obj_paste';
    const titleTool = isPasteGun ? 'Obj Paste' : 'Obj Copy';
    const activeLabel = activeMulti ? (' | Paste Memory: ' + (activeMulti.name || 'Object')) : '';
    const subPrompt = isPasteGun
      ? ('Obj Paste: × (Cross) loads item into paste memory • △: Options • R-Stick: Rotate • ○: Close' + activeLabel)
      : (hasDraft
          ? ('Obj Copy (' + draft.blocks.length + ' blocks): × on NewObj = save new • × on item = overwrite • △: Options')
          : ('Obj Copy: × (Cross) on item = select • △: Options • R-Stick: Rotate • ○: Close' + activeLabel));

    const previewObj = getObjectFor3DPreview();
    const previewTitle = previewObj ? escapeHtmlStr(previewObj.name || 'Preview') : 'No Object Selected';
    const previewCount = previewObj && Array.isArray(previewObj.blocks) ? `${previewObj.blocks.length} block(s)` : '0 blocks';

    const newBtnDisabled = hasDraft ? '' : 'opacity-50 pointer-events-none';
    const newBtnCls = newSelected
      ? 'bg-emerald-400 text-slate-950 ring-2 ring-white border border-emerald-200'
      : 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500/50';
    const exportAllBtnCls = exportAllSelected
      ? 'bg-cyan-400 text-slate-950 ring-2 ring-white border border-cyan-200'
      : 'bg-cyan-700 hover:bg-cyan-600 text-white border-cyan-500/50';
    const exportSelBtnCls = exportSelSelected
      ? 'bg-teal-300 text-slate-950 ring-2 ring-white border border-teal-100'
      : 'bg-teal-700 hover:bg-teal-600 text-white border-teal-500/50';
    const importAllBtnCls = importAllSelected
      ? 'bg-indigo-400 text-slate-950 ring-2 ring-white border border-indigo-200'
      : 'bg-indigo-700 hover:bg-indigo-600 text-white border-indigo-500/50';
    const importSelBtnCls = importSelSelected
      ? 'bg-violet-300 text-slate-950 ring-2 ring-white border border-violet-100'
      : 'bg-violet-700 hover:bg-violet-600 text-white border-violet-500/50';
    const delBtnCls = delSelected
      ? 'bg-rose-400 text-slate-950 ring-2 ring-white border border-rose-200'
      : 'bg-rose-700 hover:bg-rose-600 text-white border border-rose-500/50';
    const delBtnDisabled = hasPendingSel ? '' : 'opacity-50 pointer-events-none';
    const closeBtnCls = closeSelected
      ? 'bg-amber-400 text-slate-950 ring-2 ring-white border border-amber-200'
      : 'bg-slate-700 hover:bg-slate-600 text-slate-200 border border-slate-600';

    container.innerHTML =
      '<div class="glass-panel border border-cyan-400/60 rounded-2xl p-4 w-full max-w-5xl max-h-[90vh] flex flex-col text-xs font-mono-code text-slate-100">' +
        '<div class="flex flex-col gap-2.5 pb-3 mb-3 border-b border-slate-700/80">' +
          '<div class="flex items-center justify-between gap-3">' +
            '<div class="min-w-0">' +
              '<div class="text-sm font-black text-cyan-300 tracking-wide">Saved Objects Menu (' + titleTool + ')</div>' +
              '<div class="text-[11px] text-slate-300 truncate">' + escapeHtmlStr(subPrompt) + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5 items-stretch">' +
            '<button type="button" id="btn-obj-new" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + newBtnCls + ' ' + newBtnDisabled + '">NewObj</button>' +
            '<button type="button" id="btn-obj-delete-selection" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + delBtnCls + ' ' + delBtnDisabled + '">Delete Sel</button>' +
            '<button type="button" id="btn-obj-export-json" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + exportAllBtnCls + '">Export All</button>' +
            '<button type="button" id="btn-obj-export-selected" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + exportSelBtnCls + '">Export Sel</button>' +
            '<button type="button" id="btn-obj-import-json" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + importAllBtnCls + '">Import All</button>' +
            '<button type="button" id="btn-obj-import-selected" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + importSelBtnCls + '">Import Sel</button>' +
            '<button type="button" id="btn-obj-menu-close" class="px-2 py-1.5 rounded font-bold cursor-pointer text-center whitespace-nowrap ' + closeBtnCls + '">Close (○)</button>' +
          '</div>' +
        '</div>' +
        conflictHtml +
        selectivePanelHtml +
        itemOptionsHtml +
        keyboardHtml +
        '<div class="grid grid-cols-1 md:grid-cols-3 gap-3 flex-1 min-h-0 overflow-hidden">' +
          '<div class="md:col-span-2 flex flex-col gap-1.5 overflow-y-auto pr-1 min-h-[180px]">' + listHtml + '</div>' +
          '<div class="rounded-xl bg-slate-950/90 border border-slate-800 p-2.5 flex flex-col items-center justify-between">' +
            '<div class="w-full flex items-center justify-between text-[11px]">' +
              '<span class="font-bold text-cyan-300 truncate">' + previewTitle + '</span>' +
              '<span class="text-slate-400 shrink-0">' + previewCount + '</span>' +
            '</div>' +
            '<canvas id="obj-preview-3d-canvas" width="220" height="220" class="my-1 rounded-lg bg-slate-900/90 border border-slate-800/90 cursor-grab"></canvas>' +
            '<div class="text-[10px] text-slate-400 text-center">Right Stick / Drag: Rotate 3D Preview</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const closeBtn = document.getElementById('btn-obj-menu-close');
    if (closeBtn) closeBtn.addEventListener('click', () => closeObjSelectionMenu(false));

    const newBtn = document.getElementById('btn-obj-new');
    if (newBtn) {
      newBtn.addEventListener('click', () => {
        if (!hasDraft) return;
        openNewObjKeyboard();
      });
    }

    const delSelBtn = document.getElementById('btn-obj-delete-selection');
    if (delSelBtn) {
      delSelBtn.addEventListener('click', () => deleteCurrentSelectionTiles());
    }

    const exportAllBtn = document.getElementById('btn-obj-export-json');
    if (exportAllBtn) {
      exportAllBtn.addEventListener('click', () => exportAllSavedObjectsToJson());
    }

    const exportSelBtn = document.getElementById('btn-obj-export-selected');
    if (exportSelBtn) {
      exportSelBtn.addEventListener('click', () => openSelectiveExportDialog());
    }

    const importAllBtn = document.getElementById('btn-obj-import-json');
    if (importAllBtn) {
      importAllBtn.addEventListener('click', () => triggerImportObjectsFilePicker(false));
    }

    const importSelBtn = document.getElementById('btn-obj-import-selected');
    if (importSelBtn) {
      importSelBtn.addEventListener('click', () => triggerImportObjectsFilePicker(true));
    }

    // Selective Export handlers
    container.querySelectorAll('.obj-exp-sel-row').forEach(row => {
      row.addEventListener('click', () => {
        const rIdx = parseInt(row.dataset.expSelRow || '0', 10) || 0;
        objMenuState.exportSelectCursorIdx = rIdx;
        objMenuState.exportSelectFocusZone = 'list';
        objMenuState.exportSelectedSet[rIdx] = !objMenuState.exportSelectedSet[rIdx];
        renderObjSelectionOverlay();
      });
    });
    const expSelConfirmBtn = document.getElementById('btn-exp-sel-confirm');
    if (expSelConfirmBtn) expSelConfirmBtn.addEventListener('click', () => confirmSelectiveExport());
    const expSelToggleAllBtn = document.getElementById('btn-exp-sel-toggle-all');
    if (expSelToggleAllBtn) {
      expSelToggleAllBtn.addEventListener('click', () => {
        const allOn = list.length > 0 && list.every((_, idx) => !!objMenuState.exportSelectedSet[idx]);
        list.forEach((_, idx) => { objMenuState.exportSelectedSet[idx] = !allOn; });
        renderObjSelectionOverlay();
      });
    }
    const expSelCancelBtn = document.getElementById('btn-exp-sel-cancel');
    if (expSelCancelBtn) {
      expSelCancelBtn.addEventListener('click', () => {
        objMenuState.exportSelectOpen = false;
        renderObjSelectionOverlay();
      });
    }

    // Selective Import handlers
    container.querySelectorAll('.obj-imp-sel-row').forEach(row => {
      row.addEventListener('click', () => {
        const rIdx = parseInt(row.dataset.impSelRow || '0', 10) || 0;
        objMenuState.importSelectCursorIdx = rIdx;
        objMenuState.importSelectFocusZone = 'list';
        objMenuState.importSelectedSet[rIdx] = !objMenuState.importSelectedSet[rIdx];
        renderObjSelectionOverlay();
      });
    });
    const impSelConfirmBtn = document.getElementById('btn-imp-sel-confirm');
    if (impSelConfirmBtn) impSelConfirmBtn.addEventListener('click', () => confirmSelectiveImport());
    const impSelToggleAllBtn = document.getElementById('btn-imp-sel-toggle-all');
    if (impSelToggleAllBtn) {
      impSelToggleAllBtn.addEventListener('click', () => {
        const cands = objMenuState.importSelectCandidates || [];
        const allOn = cands.length > 0 && cands.every((_, idx) => !!objMenuState.importSelectedSet[idx]);
        cands.forEach((_, idx) => { objMenuState.importSelectedSet[idx] = !allOn; });
        renderObjSelectionOverlay();
      });
    }
    const impSelCancelBtn = document.getElementById('btn-imp-sel-cancel');
    if (impSelCancelBtn) {
      impSelCancelBtn.addEventListener('click', () => {
        objMenuState.importSelectOpen = false;
        objMenuState.importSelectCandidates = [];
        renderObjSelectionOverlay();
      });
    }

    container.querySelectorAll('.osk-key').forEach(btn => {
      btn.addEventListener('click', () => {
        const kIdx = parseInt(btn.dataset.oskIdx || '0', 10) || 0;
        objMenuState.keyboardKeyIdx = kIdx;
        activateOnscreenKeyAtIndex(kIdx);
      });
    });

    container.querySelectorAll('.obj-item-opt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const opt = parseInt(btn.dataset.itemOpt || '2', 10);
        if (opt === 0) {
          openRenameObjKeyboard(objMenuState.selectedIdx);
        } else if (opt === 1) {
          deleteSavedObjectAtIndex(objMenuState.selectedIdx);
        } else if (opt === 3) {
          cycleObjTag(objMenuState.selectedIdx);
        } else {
          objMenuState.itemOptionsOpen = false;
          renderObjSelectionOverlay();
        }
      });
    });

    container.querySelectorAll('.obj-conflict-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pol = btn.dataset.conflictPolicy || 'ignore';
        objMenuState.importConflictPolicy = pol;
        objMenuState.importConflictOpen = false;
        processNextImportedObjectQueue();
      });
    });

    container.querySelectorAll('.obj-list-row').forEach(row => {
      row.addEventListener('click', () => {
        const rIdx = parseInt(row.dataset.objRow || '0', 10) || 0;
        objMenuState.selectedIdx = rIdx;
        objMenuState.focusZone = 'list';
        const chosen = list[rIdx];
        const targetName = (chosen && chosen.name) ? chosen.name : ('Object ' + (rIdx + 1));
        if (objMenuState.toolId === 'edit_obj_paste') {
          loadSavedObjectIntoPasteMemory(chosen, rIdx);
          showToast('Loaded "' + targetName + '" into paste memory');
          closeObjSelectionMenu(false);
        } else if (hasDraft) {
          saveSelectionAsObject(targetName, rIdx);
          closeObjSelectionMenu(false);
        } else {
          activateSavedObjectEntry(chosen, rIdx);
          showToast('Selected "' + targetName + '" as multiObject for Obj Paste');
          closeObjSelectionMenu(false);
        }
      });
    });

    const previewCanvas = document.getElementById('obj-preview-3d-canvas');
    if (previewCanvas) {
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      previewCanvas.addEventListener('pointerdown', (ev) => {
        dragging = true;
        lastX = ev.clientX;
        lastY = ev.clientY;
        try { previewCanvas.setPointerCapture(ev.pointerId); } catch {}
      });
      previewCanvas.addEventListener('pointermove', (ev) => {
        if (!dragging) return;
        const dx = ev.clientX - lastX;
        const dy = ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;
        objMenuState.previewYaw += dx * 0.015;
        objMenuState.previewPitch = Math.max(-1.45, Math.min(1.45, objMenuState.previewPitch + dy * 0.015));
        syncObj3DPreviewCanvas();
      });
      previewCanvas.addEventListener('pointerup', () => { dragging = false; });
      previewCanvas.addEventListener('pointercancel', () => { dragging = false; });
    }

    syncObj3DPreviewCanvas();
  }

  function isObjSelectionMenuOpen() {
    return !!(objMenuState.open && state.screen === 'edit' && !state.isPreviewingEdit);
  }

  function handleJoypadInObjSelectionMenu(pad, prevBtns) {
    if (!isObjSelectionMenuOpen()) return false;
    const pButtons = (pad && pad.buttons) ? pad.buttons : [];
    const prev = prevBtns || [];
    const justPressed = (b) => !!(pButtons[b] && pButtons[b].pressed && !prev[b]);
    const lx = (pad && pad.axes && typeof pad.axes[0] === 'number') ? pad.axes[0] : 0;
    const ly = (pad && pad.axes && typeof pad.axes[1] === 'number') ? pad.axes[1] : 0;
    const rx = (pad && pad.axes && typeof pad.axes[2] === 'number') ? pad.axes[2] : 0;
    const ry = (pad && pad.axes && typeof pad.axes[3] === 'number') ? pad.axes[3] : 0;
    const prevLx = typeof prev._stickX === 'number' ? prev._stickX : 0;
    const prevLy = typeof prev._stickY === 'number' ? prev._stickY : 0;
    const dUp = justPressed(12) || (ly < -0.55 && prevLy >= -0.55);
    const dDown = justPressed(13) || (ly > 0.55 && prevLy <= 0.55);
    const dLeft = justPressed(14) || (lx < -0.55 && prevLx >= -0.55);
    const dRight = justPressed(15) || (lx > 0.55 && prevLx <= 0.55);

    // Right analog stick continuously rotates the 3D render preview of the selected object
    if (Math.abs(rx) > 0.14 || Math.abs(ry) > 0.14) {
      objMenuState.previewYaw += (Math.abs(rx) > 0.14 ? rx * 0.055 : 0);
      objMenuState.previewPitch = Math.max(
        -1.45,
        Math.min(1.45, objMenuState.previewPitch + (Math.abs(ry) > 0.14 ? ry * 0.045 : 0))
      );
      syncObj3DPreviewCanvas();
    }

    // 1. Import duplicate-name conflict dialog active
    if (objMenuState.importConflictOpen) {
      const policies = ['overwrite', 'rename', 'ignore'];
      if (dUp) {
        objMenuState.importConflictSelectedIdx = (objMenuState.importConflictSelectedIdx + 2) % 3;
        renderObjSelectionOverlay();
      } else if (dDown) {
        objMenuState.importConflictSelectedIdx = (objMenuState.importConflictSelectedIdx + 1) % 3;
        renderObjSelectionOverlay();
      } else if (justPressed(0)) {
        objMenuState.importConflictPolicy = policies[objMenuState.importConflictSelectedIdx] || 'ignore';
        objMenuState.importConflictOpen = false;
        processNextImportedObjectQueue();
      } else if (justPressed(1)) {
        objMenuState.importConflictPolicy = 'ignore';
        objMenuState.importConflictOpen = false;
        processNextImportedObjectQueue();
      }
      return true;
    }

    // 2. Selective Export UI active
    if (objMenuState.exportSelectOpen) {
      const list = ensureSavedObjectsArray();
      if (dUp) {
        if (objMenuState.exportSelectFocusZone === 'actions') {
          objMenuState.exportSelectFocusZone = 'list';
          objMenuState.exportSelectCursorIdx = Math.max(0, list.length - 1);
        } else if (objMenuState.exportSelectCursorIdx === 0) {
          objMenuState.exportSelectFocusZone = 'actions';
          objMenuState.exportSelectActionIdx = 0;
        } else {
          objMenuState.exportSelectCursorIdx = (objMenuState.exportSelectCursorIdx - 1 + list.length) % list.length;
        }
        renderObjSelectionOverlay();
      } else if (dDown) {
        if (objMenuState.exportSelectFocusZone === 'actions') {
          objMenuState.exportSelectFocusZone = 'list';
          objMenuState.exportSelectCursorIdx = 0;
        } else if (objMenuState.exportSelectCursorIdx === list.length - 1) {
          objMenuState.exportSelectFocusZone = 'actions';
          objMenuState.exportSelectActionIdx = 0;
        } else {
          objMenuState.exportSelectCursorIdx = (objMenuState.exportSelectCursorIdx + 1) % list.length;
        }
        renderObjSelectionOverlay();
      } else if (dLeft) {
        if (objMenuState.exportSelectFocusZone === 'actions') {
          objMenuState.exportSelectActionIdx = (objMenuState.exportSelectActionIdx + 2) % 3;
          renderObjSelectionOverlay();
        }
      } else if (dRight) {
        if (objMenuState.exportSelectFocusZone === 'actions') {
          objMenuState.exportSelectActionIdx = (objMenuState.exportSelectActionIdx + 1) % 3;
          renderObjSelectionOverlay();
        }
      } else if (justPressed(2)) {
        // Square toggles Select All / Deselect All
        const allOn = list.length > 0 && list.every((_, idx) => !!objMenuState.exportSelectedSet[idx]);
        list.forEach((_, idx) => { objMenuState.exportSelectedSet[idx] = !allOn; });
        renderObjSelectionOverlay();
      } else if (justPressed(0)) {
        if (objMenuState.exportSelectFocusZone === 'list') {
          const cIdx = objMenuState.exportSelectCursorIdx;
          objMenuState.exportSelectedSet[cIdx] = !objMenuState.exportSelectedSet[cIdx];
          renderObjSelectionOverlay();
        } else if (objMenuState.exportSelectActionIdx === 0) {
          confirmSelectiveExport();
        } else if (objMenuState.exportSelectActionIdx === 1) {
          const allOn = list.length > 0 && list.every((_, idx) => !!objMenuState.exportSelectedSet[idx]);
          list.forEach((_, idx) => { objMenuState.exportSelectedSet[idx] = !allOn; });
          renderObjSelectionOverlay();
        } else {
          objMenuState.exportSelectOpen = false;
          renderObjSelectionOverlay();
        }
      } else if (justPressed(1)) {
        objMenuState.exportSelectOpen = false;
        renderObjSelectionOverlay();
      }
      return true;
    }

    // 3. Selective Import UI active
    if (objMenuState.importSelectOpen) {
      const cands = objMenuState.importSelectCandidates || [];
      if (dUp) {
        if (objMenuState.importSelectFocusZone === 'actions') {
          objMenuState.importSelectFocusZone = 'list';
          objMenuState.importSelectCursorIdx = Math.max(0, cands.length - 1);
        } else if (objMenuState.importSelectCursorIdx === 0) {
          objMenuState.importSelectFocusZone = 'actions';
          objMenuState.importSelectActionIdx = 0;
        } else {
          objMenuState.importSelectCursorIdx = (objMenuState.importSelectCursorIdx - 1 + cands.length) % cands.length;
        }
        renderObjSelectionOverlay();
      } else if (dDown) {
        if (objMenuState.importSelectFocusZone === 'actions') {
          objMenuState.importSelectFocusZone = 'list';
          objMenuState.importSelectCursorIdx = 0;
        } else if (objMenuState.importSelectCursorIdx === cands.length - 1) {
          objMenuState.importSelectFocusZone = 'actions';
          objMenuState.importSelectActionIdx = 0;
        } else {
          objMenuState.importSelectCursorIdx = (objMenuState.importSelectCursorIdx + 1) % cands.length;
        }
        renderObjSelectionOverlay();
      } else if (dLeft) {
        if (objMenuState.importSelectFocusZone === 'actions') {
          objMenuState.importSelectActionIdx = (objMenuState.importSelectActionIdx + 2) % 3;
          renderObjSelectionOverlay();
        }
      } else if (dRight) {
        if (objMenuState.importSelectFocusZone === 'actions') {
          objMenuState.importSelectActionIdx = (objMenuState.importSelectActionIdx + 1) % 3;
          renderObjSelectionOverlay();
        }
      } else if (justPressed(2)) {
        // Square toggles Select All / Deselect All
        const allOn = cands.length > 0 && cands.every((_, idx) => !!objMenuState.importSelectedSet[idx]);
        cands.forEach((_, idx) => { objMenuState.importSelectedSet[idx] = !allOn; });
        renderObjSelectionOverlay();
      } else if (justPressed(0)) {
        if (objMenuState.importSelectFocusZone === 'list') {
          const cIdx = objMenuState.importSelectCursorIdx;
          objMenuState.importSelectedSet[cIdx] = !objMenuState.importSelectedSet[cIdx];
          renderObjSelectionOverlay();
        } else if (objMenuState.importSelectActionIdx === 0) {
          confirmSelectiveImport();
        } else if (objMenuState.importSelectActionIdx === 1) {
          const allOn = cands.length > 0 && cands.every((_, idx) => !!objMenuState.importSelectedSet[idx]);
          cands.forEach((_, idx) => { objMenuState.importSelectedSet[idx] = !allOn; });
          renderObjSelectionOverlay();
        } else {
          objMenuState.importSelectOpen = false;
          objMenuState.importSelectCandidates = [];
          renderObjSelectionOverlay();
        }
      } else if (justPressed(1)) {
        objMenuState.importSelectOpen = false;
        objMenuState.importSelectCandidates = [];
        renderObjSelectionOverlay();
      }
      return true;
    }

    // 4. Onscreen keyboard active (Create NewObj or Rename)
    if (objMenuState.keyboardOpen) {
      const cols = 10;
      let delta = 0;
      if (dLeft) delta = -1;
      else if (dRight) delta = 1;
      else if (dUp) delta = -cols;
      else if (dDown) delta = cols;
      if (delta !== 0) {
        objMenuState.keyboardKeyIdx = (objMenuState.keyboardKeyIdx + delta + ONSCREEN_KEYS.length * 4) % ONSCREEN_KEYS.length;
        renderObjSelectionOverlay();
      }
      if (justPressed(0)) {
        activateOnscreenKeyAtIndex(objMenuState.keyboardKeyIdx);
      } else if (justPressed(1)) {
        objMenuState.keyboardOpen = false;
        renderObjSelectionOverlay();
      }
      return true;
    }

    // 5. Triangle item options sub-menu active (Square=Rename, Triangle=Delete, Circle=Cancel)
    if (objMenuState.itemOptionsOpen) {
      if (dLeft || dUp) {
        objMenuState.itemOptionsIdx = (objMenuState.itemOptionsIdx + 3) % 4;
        renderObjSelectionOverlay();
      } else if (dRight || dDown) {
        objMenuState.itemOptionsIdx = (objMenuState.itemOptionsIdx + 1) % 4;
        renderObjSelectionOverlay();
      } else if (justPressed(2)) {
        // Square -> Rename
        openRenameObjKeyboard(objMenuState.selectedIdx);
      } else if (justPressed(3)) {
        // Triangle -> Delete
        deleteSavedObjectAtIndex(objMenuState.selectedIdx);
      } else if (justPressed(1)) {
        // Circle -> Cancel from this options menu
        objMenuState.itemOptionsOpen = false;
        renderObjSelectionOverlay();
      } else if (justPressed(0)) {
        // Cross activates currently highlighted option button
        if (objMenuState.itemOptionsIdx === 0) {
          openRenameObjKeyboard(objMenuState.selectedIdx);
        } else if (objMenuState.itemOptionsIdx === 1) {
          deleteSavedObjectAtIndex(objMenuState.selectedIdx);
        } else if (objMenuState.itemOptionsIdx === 3) {
          cycleObjTag(objMenuState.selectedIdx);
        } else {
          objMenuState.itemOptionsOpen = false;
          renderObjSelectionOverlay();
        }
      }
      return true;
    }

    // 6. Main Saved Objects Selection Menu navigation
    const list = ensureSavedObjectsArray();
    const draft = getActiveSelectionDraftForObjMenu();
    const hasDraft = !!(draft && Array.isArray(draft.blocks) && draft.blocks.length > 0);
    const hasPendingSelNav = !!window.GameplayEngine?.hasPendingSelectionToDelete?.();
    const minHeaderIdx = hasDraft ? 0 : 2;
    const maxHeaderIdx = 6;
    const skipDel = (idx, dir) => (idx === 1 && !hasPendingSelNav) ? (dir > 0 ? 2 : (hasDraft ? 0 : 6)) : idx;

    if (dLeft) {
      if (objMenuState.focusZone === 'header') {
        objMenuState.headerIdx = skipDel(objMenuState.headerIdx <= minHeaderIdx ? maxHeaderIdx : (objMenuState.headerIdx - 1), -1);
        renderObjSelectionOverlay();
      } else if (list.length > 0) {
        objMenuState.selectedIdx = (objMenuState.selectedIdx - 1 + list.length) % list.length;
        renderObjSelectionOverlay();
      }
    } else if (dRight) {
      if (objMenuState.focusZone === 'header') {
        objMenuState.headerIdx = skipDel(objMenuState.headerIdx >= maxHeaderIdx ? minHeaderIdx : (objMenuState.headerIdx + 1), 1);
        renderObjSelectionOverlay();
      } else if (list.length > 0) {
        objMenuState.selectedIdx = (objMenuState.selectedIdx + 1) % list.length;
        renderObjSelectionOverlay();
      }
    } else if (dDown) {
      if (objMenuState.focusZone === 'header') {
        if (list.length > 0) {
          objMenuState.focusZone = 'list';
          objMenuState.selectedIdx = Math.max(0, Math.min(objMenuState.selectedIdx, list.length - 1));
          renderObjSelectionOverlay();
        }
      } else if (list.length > 0) {
        objMenuState.selectedIdx = (objMenuState.selectedIdx + 1) % list.length;
        renderObjSelectionOverlay();
      }
    } else if (dUp) {
      if (objMenuState.focusZone === 'list') {
        if (objMenuState.selectedIdx === 0) {
          objMenuState.focusZone = 'header';
          objMenuState.headerIdx = hasDraft ? 0 : 2;
        } else {
          objMenuState.selectedIdx = (objMenuState.selectedIdx - 1 + list.length) % list.length;
        }
        renderObjSelectionOverlay();
      } else {
        objMenuState.focusZone = 'header';
        objMenuState.headerIdx = hasDraft ? 0 : 2;
        renderObjSelectionOverlay();
      }
    } else if (justPressed(3)) {
      // Triangle while focused on a saved object opens the Rename / Delete / Cancel sub-menu
      if (objMenuState.focusZone === 'list' && list.length > 0 && list[objMenuState.selectedIdx]) {
        objMenuState.itemOptionsOpen = true;
        objMenuState.itemOptionsIdx = 0;
        renderObjSelectionOverlay();
      }
    } else if (justPressed(0)) {
      if (objMenuState.focusZone === 'header') {
        if (objMenuState.headerIdx === 0 && hasDraft) {
          openNewObjKeyboard();
        } else if (objMenuState.headerIdx === 1) {
          deleteCurrentSelectionTiles();
        } else if (objMenuState.headerIdx === 2) {
          exportAllSavedObjectsToJson();
        } else if (objMenuState.headerIdx === 3) {
          openSelectiveExportDialog();
        } else if (objMenuState.headerIdx === 4) {
          triggerImportObjectsFilePicker(false);
        } else if (objMenuState.headerIdx === 5) {
          triggerImportObjectsFilePicker(true);
        } else {
          closeObjSelectionMenu(false);
        }
      } else if (list.length > 0) {
        const targetObj = list[objMenuState.selectedIdx];
        const targetName = (targetObj && targetObj.name) ? targetObj.name : ('Object ' + (objMenuState.selectedIdx + 1));
        if (objMenuState.toolId === 'edit_obj_paste' && targetObj) {
          loadSavedObjectIntoPasteMemory(targetObj, objMenuState.selectedIdx);
          showToast('Loaded "' + targetName + '" into paste memory');
          closeObjSelectionMenu(false);
        } else if (hasDraft) {
          saveSelectionAsObject(targetName, objMenuState.selectedIdx);
          closeObjSelectionMenu(false);
        } else if (targetObj) {
          activateSavedObjectEntry(targetObj, objMenuState.selectedIdx);
          showToast('Selected "' + targetName + '" as multiObject for Obj Paste');
          closeObjSelectionMenu(false);
        }
      }
    } else if (justPressed(1) || justPressed(11)) {
      // Circle or R3 closes the Saved Objects Menu without clearing current selection
      closeObjSelectionMenu(false);
    }
    return true;
  }

  function renderCraftingModal() {
    const grid = document.getElementById('crafting-recipes-grid');
    if (!grid) return;

    grid.innerHTML = GameConfig.RECIPES.map(r => {
      const canCraft = Object.entries(r.cost).every(([m, amt]) => ((window.StateStore.matsOf(players[0]) || state.materials)[m] || 0) >= amt);
      const costStr = Object.entries(r.cost).map(([m, amt]) => `${amt} ${m}`).join(' + ');
      return `
        <div class="p-3 rounded-xl bg-slate-900/90 border ${canCraft ? 'border-amber-400/45' : 'border-slate-800'} flex items-center justify-between gap-3">
          <div>
            <div class="font-bold text-white text-xs">${r.label}</div>
            <div class="text-[11px] font-mono-code text-slate-400 mt-0.5">Cost: ${costStr}</div>
          </div>
          <button type="button" data-craft="${r.id}"
            class="craft-btn voxel-btn px-3 py-1.5 rounded-lg text-xs font-extrabold ${
              canCraft
                ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
            }">
            Craft
          </button>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.craft-btn').forEach(btn => {
      btn.addEventListener('click', () => craftRecipe(btn.dataset.craft));
    });
  }

  function renderControlsTable() {
    const tbody = document.getElementById('controls-binding-tbody');
    if (!tbody) return;
    const listeningBinding = getListeningBinding();

    tbody.innerHTML = Object.entries(state.controls).map(([key, cfg]) => {
      const listenP1 = listeningBinding?.actionKey === key && listeningBinding?.field === 'p1Key';
      const listenP2 = listeningBinding?.actionKey === key && listeningBinding?.field === 'p2Key';
      const listenPad = listeningBinding?.actionKey === key && listeningBinding?.field === 'padBtn';

      return `
        <tr class="hover:bg-slate-900/60">
          <td class="py-2 px-2 font-semibold text-slate-200">${cfg.label}</td>
          <td class="py-2 px-2">
            <button type="button" data-act="${key}" data-field="p1Key"
              class="rebind-btn px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border ${listenP1 ? 'border-emerald-400 text-emerald-300 animate-pulse' : 'border-slate-600 text-slate-100'} font-mono-code text-[11px]">
              ${listenP1 ? 'Press any key...' : cfg.p1Key}
            </button>
          </td>
          <td class="py-2 px-2">
            <button type="button" data-act="${key}" data-field="p2Key"
              class="rebind-btn px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border ${listenP2 ? 'border-sky-400 text-sky-300 animate-pulse' : 'border-slate-600 text-slate-100'} font-mono-code text-[11px]">
              ${listenP2 ? 'Press any key...' : cfg.p2Key}
            </button>
          </td>
          <td class="py-2 px-2">
            <button type="button" data-act="${key}" data-field="padBtn"
              class="rebind-btn px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border ${listenPad ? 'border-amber-400 text-amber-300 animate-pulse' : 'border-slate-600 text-amber-200'} font-mono-code text-[11px]">
              ${listenPad ? 'Press pad button...' : `Button ${cfg.padBtn}`}
            </button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.rebind-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setListeningBinding({ actionKey: btn.dataset.act, field: btn.dataset.field });
        renderControlsTable();
      });
    });
  }

  function renderWorldModal() {
    window.SaveGame?.refreshPanel?.();
    window.LevelProps?.refreshPanel?.();
    document.getElementById('setting-player-count').value = String(state.playerCount);
    document.getElementById('setting-local-layout').value = state.localLayout;
    document.getElementById('setting-camera-mode').value = state.cameraMode;
    document.getElementById('setting-group-edit').checked = state.groupEditEnabled;
    document.getElementById('room-code-input').value = state.roomCode;

    const listEl = document.getElementById('saved-levels-list');
    if (state.savedLevels.length === 0) {
      listEl.innerHTML = `<div class="text-[11px] text-slate-500 italic py-2 text-center">No saved custom levels yet</div>`;
    } else {
      listEl.innerHTML = state.savedLevels.map((lvl, idx) => `
        <div class="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-slate-900 border border-slate-800">
          <span class="font-semibold text-slate-200 truncate">${lvl.name}</span>
          <div class="flex gap-1">
            <button type="button" data-load-lvl="${idx}" class="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">Load</button>
            <button type="button" data-del-lvl="${idx}" class="px-2 py-0.5 rounded bg-rose-900 hover:bg-rose-800 text-rose-200 text-[10px] font-bold">Del</button>
          </div>
        </div>
      `).join('');

      listEl.querySelectorAll('[data-load-lvl]').forEach(b => {
        b.addEventListener('click', () => {
          const entry = state.savedLevels[parseInt(b.dataset.loadLvl, 10)];
          if (entry && loadWorldSnapshot(entry.data)) {
            closeModal('modal-world');
            setScreenMode('play');
            showToast(`Loaded "${entry.name}"`);
          }
        });
      });

      listEl.querySelectorAll('[data-del-lvl]').forEach(b => {
        b.addEventListener('click', () => {
          state.savedLevels.splice(parseInt(b.dataset.delLvl, 10), 1);
          saveAllSettings();
          renderWorldModal();
        });
      });
    }
  }

  let charPreviewRenderer = null;
  let charPreviewScene = null;
  let charPreviewCamera = null;
  let charPreviewRig = null;
  let charPreviewYaw = 0.45;
  let isSpinningPreview = false;
  let prevSpinX = 0;

  function initCharacterCustomiserModal() {
    const c = state.character;
    document.getElementById('char-name-input').value = c.name || 'Ranger Vox';
    document.getElementById('char-type-select').value = c.type || 'ranger';
    document.getElementById('char-face-select').value = c.face || 'visor';
    document.getElementById('char-head-select').value = c.headStyle || 'helmet';
    document.getElementById('char-arm-select').value = c.armStyle || 'blocky';
    document.getElementById('char-shirt-select').value = c.shirtStyle || 'tee';
    document.getElementById('char-bottom-select').value = c.bottomStyle || 'trousers';
    document.getElementById('char-shoe-select').value = c.shoeStyle || 'boots';
    document.getElementById('char-hair-select').value = c.hairStyle || 'short_crop';
    document.getElementById('char-color-skin').value = c.skinColor || '#f59e0b';
    document.getElementById('char-color-shirt').value = c.shirtColor || '#10b981';
    document.getElementById('char-color-pants').value = c.pantsColor || '#1e293b';
    document.getElementById('char-color-shoe').value = c.shoeColor || c.accentColor || '#334155';
    document.getElementById('char-color-hair').value = c.hairColor || c.accentColor || '#451a03';
    document.getElementById('char-color-accent').value = c.accentColor || '#f97316';
    document.getElementById('char-wear-hat').checked = !!c.wearHat;
    document.getElementById('char-wear-tail').checked = !!c.wearTail;

    renderSavedCharactersList();

    const previewCanvas = document.getElementById('char-3d-canvas');
    if (!charPreviewRenderer) {
      charPreviewRenderer = new THREE.WebGLRenderer({ canvas: previewCanvas, antialias: true, alpha: true });
      charPreviewRenderer.setSize(280, 280);
      charPreviewScene = new THREE.Scene();
      charPreviewCamera = new THREE.PerspectiveCamera(42, 1, 0.1, 30);
      charPreviewCamera.position.set(0, 1.15, 3.1);
      charPreviewCamera.lookAt(0, 0.9, 0);

      charPreviewScene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.1));
      const d = new THREE.DirectionalLight(0xffffff, 0.9);
      d.position.set(3, 5, 4);
      charPreviewScene.add(d);

      previewCanvas.addEventListener('mousedown', (e) => {
        isSpinningPreview = true;
        prevSpinX = e.clientX;
      });
      window.addEventListener('mouseup', () => { isSpinningPreview = false; });
      window.addEventListener('mousemove', (e) => {
        if (!isSpinningPreview) return;
        charPreviewYaw += (e.clientX - prevSpinX) * 0.015;
        prevSpinX = e.clientX;
        renderCharacterPreview3D();
      });
    }

    rebuildCharacterPreviewRig();
  }

  function readCharacterFormInputs() {
    state.character = {
      name: document.getElementById('char-name-input').value.trim() || 'Ranger Vox',
      type: document.getElementById('char-type-select').value,
      face: document.getElementById('char-face-select').value,
      headStyle: document.getElementById('char-head-select').value,
      armStyle: document.getElementById('char-arm-select').value,
      shirtStyle: document.getElementById('char-shirt-select').value,
      bottomStyle: document.getElementById('char-bottom-select').value,
      shoeStyle: document.getElementById('char-shoe-select').value,
      hairStyle: document.getElementById('char-hair-select').value,
      skinColor: document.getElementById('char-color-skin').value,
      shirtColor: document.getElementById('char-color-shirt').value,
      pantsColor: document.getElementById('char-color-pants').value,
      shoeColor: document.getElementById('char-color-shoe').value,
      hairColor: document.getElementById('char-color-hair').value,
      accentColor: document.getElementById('char-color-accent').value,
      wearHat: document.getElementById('char-wear-hat').checked,
      wearTail: document.getElementById('char-wear-tail').checked
    };
  }

  function rebuildCharacterPreviewRig() {
    if (!charPreviewScene) return;
    if (charPreviewRig) charPreviewScene.remove(charPreviewRig.root);
    charPreviewRig = buildBlockyCharacterRig(state.character);
    charPreviewScene.add(charPreviewRig.root);
    renderCharacterPreview3D();
    updateMenuBadgeCanvas();
  }

  function renderCharacterPreview3D() {
    if (!charPreviewRenderer || !charPreviewRig) return;
    charPreviewRig.root.rotation.y = charPreviewYaw;
    charPreviewRenderer.render(charPreviewScene, charPreviewCamera);
  }

  function renderSavedCharactersList() {
    const el = document.getElementById('saved-chars-list');
    if (!el) return;
    el.innerHTML = state.savedCharacters.map((ch, idx) => `
      <button type="button" data-char-idx="${idx}"
        class="saved-char-chip px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-semibold text-cyan-200">
        ${ch.name}
      </button>
    `).join('');

    el.querySelectorAll('.saved-char-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const chosen = state.savedCharacters[parseInt(btn.dataset.charIdx, 10)];
        if (chosen) {
          state.character = structuredClone(chosen);
          initCharacterCustomiserModal();
          syncPlayerRigsWithCharacter();
          updateMenuSummary();
        }
      });
    });
  }

  function updateMenuBadgeCanvas() {
    const c = document.getElementById('menu-char-preview');
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 54, 54);
    if (window.CharRig?.isReady?.()) {
      try {
        const cfg = CharRig.normalizeChar(JSON.parse(JSON.stringify(state.character)));
        const url = CharRig.renderThumb(cfg, {});
        if (url) { const img = new Image(); img.onload = () => { ctx.clearRect(0, 0, 54, 54); ctx.drawImage(img, 0, 0, 54, 54); }; img.src = url; return; }
      } catch (e) { /* fall through to the flat badge */ }
    }
    ctx.fillStyle = state.character.shirtColor || '#10b981';
    ctx.fillRect(14, 28, 26, 20);
    ctx.fillStyle = state.character.skinColor || '#f59e0b';
    ctx.fillRect(16, 10, 22, 20);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(20, 16, 4, 4);
    ctx.fillRect(30, 16, 4, 4);
    if (state.character.wearHat) {
      ctx.fillStyle = state.character.accentColor || '#f97316';
      ctx.fillRect(11, 7, 32, 4);
      ctx.fillRect(17, 2, 20, 6);
    }
  }

  window.logGroupAction = function(msg) {
    state.groupEditLog.unshift(`[${new Date().toLocaleTimeString()}] ${msg}`);
    if (state.groupEditLog.length > 20) state.groupEditLog.pop();
    const ind = document.getElementById('group-sync-indicator');
    if (ind) ind.textContent = `Synced (${state.roomCode}): ${msg}`;
  };

  let joypadFocusedEl = null;

  function isAnyModalOpen() {
    if (typeof window.InputEngine?.isAnyModalOpen === 'function') {
      return !!window.InputEngine.isAnyModalOpen();
    }
    return ['modal-world', 'modal-craft', 'modal-controls', 'modal-character', 'modal-modes', 'modal-bench', 'modal-jobs', 'modal-minis', 'modal-farm', 'modal-gameedit', 'modal-match-summary']
      .some(id => {
        const el = document.getElementById(id);
        return !!(el && !el.classList.contains('hidden'));
      });
  }

  function getActiveUiRoot() {
    const openModal = ['modal-world', 'modal-craft', 'modal-controls', 'modal-character', 'modal-modes', 'modal-bench', 'modal-jobs', 'modal-minis', 'modal-farm', 'modal-gameedit', 'modal-match-summary']
      .map(id => document.getElementById(id))
      .find(el => el && !el.classList.contains('hidden'));
    if (openModal) return openModal;
    if (state.screen === 'menu') {
      const startMenu = document.getElementById('start-menu');
      if (startMenu && !startMenu.classList.contains('hidden')) return startMenu;
    }
    if (state.showPerfMetrics) {
      const hudTop = document.getElementById('hud-top');
      if (hudTop && !hudTop.classList.contains('hidden')) return hudTop;
    }
    return null;
  }

  function getVisibleInteractiveElements() {
    const root = getActiveUiRoot();
    if (!root) return [];
    return Array.from(
      root.querySelectorAll('button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled])')
    ).filter(el => {
      if (el.offsetParent === null) return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      return !style || (style.display !== 'none' && style.visibility !== 'hidden');
    });
  }

  function setJoypadFocus(el) {
    if (joypadFocusedEl) {
      joypadFocusedEl.classList.remove('ring-2', 'ring-amber-400', 'ring-offset-1', 'ring-offset-slate-900');
    }
    joypadFocusedEl = el || null;
    if (joypadFocusedEl) {
      joypadFocusedEl.classList.add('ring-2', 'ring-amber-400', 'ring-offset-1', 'ring-offset-slate-900');
      joypadFocusedEl.focus({ preventScroll: false });
      joypadFocusedEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function focusDefaultMenuButton() {
    const playBtn = document.getElementById('menu-btn-play');
    if (playBtn && playBtn.offsetParent !== null) {
      setJoypadFocus(playBtn);
      return;
    }
    const items = getVisibleInteractiveElements();
    if (items.length > 0) setJoypadFocus(items[0]);
  }

  function focusFirstHudMenuButton() {
    const mapBtn = document.getElementById('btn-open-level-io');
    const items = getVisibleInteractiveElements();
    setJoypadFocus(mapBtn && items.includes(mapBtn) ? mapBtn : items[0] || null);
  }

  function navigateUiWithJoypad({ up, down, left, right }) {
    const active = document.activeElement;
    if (active && active.tagName === 'INPUT' && active.type === 'number' && (left || right)) {
      const step = parseFloat(active.step || '1') || 1;
      const min = active.min !== '' ? parseFloat(active.min) : -Infinity;
      const max = active.max !== '' ? parseFloat(active.max) : Infinity;
      const cur = parseFloat(active.value || '0') || 0;
      active.value = String(Math.max(min, Math.min(max, cur + (right ? step : -step))));
      active.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const items = getVisibleInteractiveElements();
    if (items.length === 0) return;
    const curIdx = items.indexOf(joypadFocusedEl);
    const delta = (down || right) ? 1 : -1;
    const nextIdx = curIdx === -1 ? 0 : (curIdx + delta + items.length) % items.length;
    setJoypadFocus(items[nextIdx]);
  }

  function activateFocusedUiElement() {
    if (matchSummaryButtonsLocked) return;
    const items = getVisibleInteractiveElements();
    const candidate = (joypadFocusedEl && items.includes(joypadFocusedEl))
      ? joypadFocusedEl
      : ((document.activeElement && items.includes(document.activeElement)) ? document.activeElement : items[0]);
    if (!candidate) return;
    if (candidate.tagName === 'SELECT') {
      const opts = candidate.options || [];
      if (opts.length > 0) {
        candidate.selectedIndex = (candidate.selectedIndex + 1) % opts.length;
        candidate.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (candidate.tagName === 'INPUT' && candidate.type === 'checkbox') {
      candidate.checked = !candidate.checked;
      candidate.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (candidate.tagName === 'INPUT' && (candidate.type === 'text' || candidate.type === 'number' || candidate.type === 'search')) {
      candidate.focus();
      return;
    }
    if (candidate.tagName === 'INPUT' && candidate.type === 'color') {
      candidate.click();
      return;
    }
    candidate.click();
    setTimeout(() => {
      syncTouchControlsVisibility();
      const nextItems = getVisibleInteractiveElements();
      if (nextItems.length > 0 && !nextItems.includes(joypadFocusedEl)) {
        setJoypadFocus(nextItems[0]);
      }
    }, 35);
  }

  function cancelOrCloseActiveUi() {
    if (matchSummaryButtonsLocked) return false;
    const openModal = ['modal-world', 'modal-craft', 'modal-controls', 'modal-character', 'modal-modes', 'modal-bench', 'modal-jobs', 'modal-minis', 'modal-farm', 'modal-gameedit', 'modal-match-summary']
      .map(id => document.getElementById(id))
      .find(el => el && !el.classList.contains('hidden'));
    if (openModal) {
      if (openModal.id === 'modal-match-summary') {
        closeMatchSummaryModal();
      } else {
        closeModal(openModal.id);
      }
      setTimeout(() => {
        const items = getVisibleInteractiveElements();
        if (items.length > 0) setJoypadFocus(items[0]);
      }, 25);
      return true;
    }
    const active = document.activeElement;
    if (active && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName)) {
      active.blur();
      return true;
    }
    return false;
  }

  function syncTouchControlsVisibility() {
    const enabled = !!state.touchControlsEnabled;
    const overlay = document.getElementById('touch-controls-overlay');
    const menuNavBar = document.getElementById('touch-menu-nav-bar');
    const moveZone = document.getElementById('touch-move-zone');
    const lookZone = document.getElementById('touch-look-zone');
    const f3Btn = document.getElementById('btn-touch-f3');
    const actionPad = document.querySelector('#touch-controls-overlay .grid');
    const labels = document.querySelectorAll('.touch-status-label');
    const modalOpen = isAnyModalOpen();
    const inMenuOrModal = state.screen === 'menu' || modalOpen;

    if (overlay) overlay.classList.toggle('hidden', !enabled);
    if (menuNavBar) {
      menuNavBar.classList.toggle('hidden', !(enabled && inMenuOrModal));
      menuNavBar.classList.toggle('flex', !!(enabled && inMenuOrModal));
    }
    const showGameplaySticks = enabled && !inMenuOrModal;
    if (moveZone) moveZone.classList.toggle('hidden', !showGameplaySticks);
    if (lookZone) lookZone.classList.toggle('hidden', !showGameplaySticks);
    if (f3Btn) f3Btn.classList.toggle('hidden', !showGameplaySticks);
    if (actionPad) actionPad.classList.toggle('hidden', !showGameplaySticks);

    labels.forEach(lbl => {
      lbl.textContent = enabled ? 'ON' : 'OFF';
    });
    if (!enabled || inMenuOrModal) {
      window.InputEngine?.setTouchMoveVector?.(0, 0);
      window.InputEngine?.setTouchLookVector?.(0, 0);
    }
  }

  function toggleTouchControls(forceVal) {
    state.touchControlsEnabled = typeof forceVal === 'boolean' ? forceVal : !state.touchControlsEnabled;
    syncTouchControlsVisibility();
    showToast(`Touch Screen Controls: ${state.touchControlsEnabled ? 'ON' : 'OFF'}`);
  }

  let touchControlsBound = false;
  function bindTouchControlsUI() {
    if (touchControlsBound) return;
    touchControlsBound = true;
    document.querySelectorAll('.btn-toggle-touch-controls').forEach(btn => {
      btn.addEventListener('click', () => toggleTouchControls());
    });
    document.getElementById('btn-touch-ui-prev')?.addEventListener('click', () => {
      navigateUiWithJoypad({ left: true });
    });
    document.getElementById('btn-touch-ui-next')?.addEventListener('click', () => {
      navigateUiWithJoypad({ right: true });
    });
    document.getElementById('btn-touch-ui-select')?.addEventListener('click', () => {
      activateFocusedUiElement();
    });
    document.getElementById('btn-touch-ui-cancel')?.addEventListener('click', () => {
      cancelOrCloseActiveUi();
    });

    const moveZone = document.getElementById('touch-move-zone');
    const moveKnob = document.getElementById('touch-move-knob');
    if (moveZone && moveKnob) {
      let activeTouchId = null;
      const maxR = 44;
      const updateStick = (clientX, clientY) => {
        const rect = moveZone.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) {
          dx = (dx / dist) * maxR;
          dy = (dy / dist) * maxR;
        }
        moveKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        window.InputEngine?.setTouchMoveVector?.(dx / maxR, dy / maxR);
      };
      const resetStick = () => {
        activeTouchId = null;
        moveKnob.style.transform = 'translate(0px, 0px)';
        window.InputEngine?.setTouchMoveVector?.(0, 0);
      };
      moveZone.addEventListener('touchstart', e => {
        e.preventDefault();
        const t = e.changedTouches[0];
        if (!t) return;
        activeTouchId = t.identifier;
        updateStick(t.clientX, t.clientY);
      }, { passive: false });
      moveZone.addEventListener('touchmove', e => {
        e.preventDefault();
        for (const t of e.changedTouches) {
          if (t.identifier === activeTouchId) {
            updateStick(t.clientX, t.clientY);
            break;
          }
        }
      }, { passive: false });
      moveZone.addEventListener('touchend', e => {
        for (const t of e.changedTouches) {
          if (t.identifier === activeTouchId) resetStick();
        }
      });
      moveZone.addEventListener('touchcancel', resetStick);
    }

    const lookZone = document.getElementById('touch-look-zone');
    const lookKnob = document.getElementById('touch-look-knob');
    if (lookZone && lookKnob) {
      let lookTouchId = null;
      const maxLookR = 44;
      const updateLookStick = (clientX, clientY) => {
        const rect = lookZone.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxLookR) {
          dx = (dx / dist) * maxLookR;
          dy = (dy / dist) * maxLookR;
        }
        lookKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        window.InputEngine?.setTouchLookVector?.(dx / maxLookR, dy / maxLookR);
      };
      const resetLookStick = () => {
        lookTouchId = null;
        lookKnob.style.transform = 'translate(0px, 0px)';
        window.InputEngine?.setTouchLookVector?.(0, 0);
      };
      lookZone.addEventListener('touchstart', e => {
        e.preventDefault();
        const t = e.changedTouches[0];
        if (!t) return;
        lookTouchId = t.identifier;
        updateLookStick(t.clientX, t.clientY);
      }, { passive: false });
      lookZone.addEventListener('touchmove', e => {
        e.preventDefault();
        for (const t of e.changedTouches) {
          if (t.identifier === lookTouchId) {
            updateLookStick(t.clientX, t.clientY);
            break;
          }
        }
      }, { passive: false });
      lookZone.addEventListener('touchend', e => {
        for (const t of e.changedTouches) {
          if (t.identifier === lookTouchId) resetLookStick();
        }
      });
      lookZone.addEventListener('touchcancel', resetLookStick);
    }

    document.querySelectorAll('[data-touch-action]').forEach(btn => {
      const act = btn.dataset.touchAction;
      btn.addEventListener('touchstart', e => {
        e.preventDefault();
        window.InputEngine?.setTouchActionHeld?.(act, true);
      }, { passive: false });
      btn.addEventListener('touchend', e => {
        e.preventDefault();
        window.InputEngine?.setTouchActionHeld?.(act, false);
      }, { passive: false });
      btn.addEventListener('touchcancel', () => {
        window.InputEngine?.setTouchActionHeld?.(act, false);
      });
    });

    document.getElementById('btn-touch-f3')?.addEventListener('click', e => {
      e.preventDefault();
      togglePerfMetrics();
      if (state.showPerfMetrics) focusFirstHudMenuButton();
    });
  }

    function togglePerfMetrics() {
    state.showPerfMetrics = !state.showPerfMetrics;
    const panel = document.getElementById('perf-metrics-panel');
    const leftGroup = document.getElementById('hud-left-f3-group');
    const viewGroup = document.getElementById('hud-view-info-group');
    const rightGroup = document.getElementById('hud-right-f3-group');
    const lbl = document.getElementById('hud-perf-label');
    if (panel) panel.classList.toggle('hidden', !state.showPerfMetrics);
    for (const grp of [leftGroup, viewGroup, rightGroup]) {
      if (grp) {
        grp.classList.toggle('hidden', !state.showPerfMetrics);
        grp.classList.toggle('flex', state.showPerfMetrics);
      }
    }
    if (lbl) lbl.textContent = state.showPerfMetrics ? 'ON' : 'OFF';
    window.PerfStats?.setGpuSync?.(state.showPerfMetrics || !!(window.BenchmarkEngine && window.BenchmarkEngine.running));
    updateSameScreenRoster();
  }

  const perfWatch = { t: 0, n: 0, hist: [] };
  function updatePerfMetricsOverlay(fps, frameMs) {
    if (!state.showPerfMetrics) return;
    const li = window.PerfStats && window.PerfStats.info();
    const info = li ? { render: { calls: li.calls, triangles: li.triangles }, memory: { geometries: li.geometries, textures: li.textures } } : renderer.info;
    document.getElementById('perf-fps').textContent = `${Math.round(fps)} FPS`;
    document.getElementById('perf-ms').textContent = `${frameMs.toFixed(1)} ms`;
    const ps = window.PerfStats && window.PerfStats.stats(60);
    if (ps && ps.frames) {
      document.getElementById('perf-work').textContent = `${ps.avgMs.toFixed(2)} ms`;
      document.getElementById('perf-potential').textContent = `${Math.round(ps.potentialFps)} fps`;
      document.getElementById('perf-range').textContent = `${ps.minMs.toFixed(1)} / ${ps.p95Ms.toFixed(1)} / ${ps.maxMs.toFixed(1)}`;
    }
    document.getElementById('perf-calls').textContent = info.render.calls;
    document.getElementById('perf-tris').textContent = info.render.triangles.toLocaleString();
    document.getElementById('perf-blocks').textContent = blocksMap.size.toLocaleString();
    document.getElementById('perf-objects').textContent = WorldEngine.levelScene.children.length + WorldEngine.worldGroup.children.length;
    const nowMs = performance.now();
    if (!perfWatch.t || nowMs - perfWatch.t > 2000) {
      let n = 0; try { WorldEngine.scene.traverse(() => { n++; }); } catch (e) { /* no scene */ }
      perfWatch.t = nowMs; perfWatch.n = n; perfWatch.hist.push([nowMs, n]); while (perfWatch.hist.length && nowMs - perfWatch.hist[0][0] > 60000) perfWatch.hist.shift();
    }
    const h0 = perfWatch.hist[0], grow = h0 ? perfWatch.n - h0[1] : 0;
    const allEl = document.getElementById('perf-allobjs'); if (allEl) allEl.textContent = perfWatch.n.toLocaleString() + ' (' + (grow >= 0 ? '+' : '') + grow + ')';
    document.getElementById('perf-batches').textContent = WorldEngine.instancedBatches.size;
    document.getElementById('perf-mem').textContent = `${info.memory.geometries} / ${info.memory.textures}`;
  }

  function bindUIEvents() {
    syncMouseModeHudPointerEvents();
    bindTouchControlsUI();
    syncTouchControlsVisibility();
    document.getElementById('menu-btn-play').addEventListener('click', () => {
      const modeId = document.getElementById('menu-mode-select')?.value;
      if (modeId && window.ModeEngine && ModeEngine.get(modeId)) { ModeEngine.play(modeId); return; }   // a mode from modes.json: level, camera, rules, bots ...
      window.ModeEngine?.clear?.();
      GameplayEngine.resetMatchStatsAndTimer();
      setScreenMode('play');
      if (state.cameraMode === 'fps') requestCanvasPointerLock();
    });
    // Load Level: the typed name wins, otherwise the one picked in the list. data/<name>.json, levels.json, a built-in preset or a level saved in this browser.
    document.getElementById('btn-load-level-choice')?.addEventListener('click', async () => {
      const typed = document.getElementById('level-name-input')?.value.trim();
      const picked = document.getElementById('level-name-select')?.value;
      const raw = typed || picked || '';
      if (!raw) { showToast('Pick or type a level name first'); return; }
      let res = await LevelEngine.loadLevelByName(raw);
      if (!res.ok) {
        const saved = (state.savedLevels || []).find(l => l && l.name && l.name.toLowerCase() === raw.toLowerCase());
        if (saved && saved.data && loadWorldSnapshot(saved.data)) res = { ok: true, name: saved.name };
      }
      const btn = document.getElementById('btn-load-level-choice');
      let st = document.getElementById('level-load-status');
      if (!st && btn) { st = document.createElement('div'); st.id = 'level-load-status'; st.className = 'mt-1 text-[11px] font-mono-code'; btn.parentElement.appendChild(st); }
      if (st) { st.textContent = res.ok ? `Loaded "${res.name}"` : (res.error || 'Could not load that level'); st.style.color = res.ok ? '#6ee7b7' : '#fca5a5'; }
      if (res.ok) {
        state.currentLevelName = res.name;
        try { WorldEngine.rebuildDirtyBatches(); } catch (e) { /* already rebuilt */ }
        updateMenuSummary();
        showToast(`Loaded level "${res.name}" — press PLAY or EDIT`);
      } else {
        showToast(res.error || 'Could not load that level');
      }
    });
    document.getElementById('menu-btn-edit').addEventListener('click', () => {
      setScreenMode('edit');
      if (state.cameraMode === 'fps') requestCanvasPointerLock();
    });
    document.getElementById('menu-btn-character').addEventListener('click', () => {
      if (window.CharStudio && window.CharRig) {
        window.CharStudio.open().catch((e) => { console.error(e); openModal('modal-character'); });
      } else openModal('modal-character');
    });
    document.getElementById('menu-btn-controls').addEventListener('click', () => openModal('modal-controls'));
    document.getElementById('menu-btn-multiplayer').addEventListener('click', () => openModal('modal-world'));

    document.getElementById('btn-menu-return').addEventListener('click', () => {
      updateMenuSummary();
      setScreenMode('menu');
    });

    document.getElementById('btn-toggle-hints')?.addEventListener('click', () => toggleControlsOverlay());
    document.getElementById('btn-close-hints')?.addEventListener('click', () => toggleControlsOverlay());
    document.getElementById('btn-toggle-perf').addEventListener('click', () => togglePerfMetrics());
    document.getElementById('btn-hud-climb')?.addEventListener('click', () => {
      if (players[0]) toggleClimbMode(players[0]);
    });

    document.getElementById('btn-cycle-cam').addEventListener('click', cycleCameraMode);
    document.getElementById('btn-cycle-view')?.addEventListener('click', cycleViewMode);
    document.getElementById('menu-view-mode')?.addEventListener('change', (ev) => applyViewMode(ev.target.value, false));
    document.getElementById('btn-toggle-local-view').addEventListener('click', () => {
      state.localLayout = state.localLayout === 'same' ? 'split' : 'same';
      setScreenMode(state.screen);
      showToast(`Local Display: ${state.localLayout === 'split' ? 'Split Screen' : 'Same Screen'}`);
    });
    document.getElementById('modal-gameedit')?.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (b && (/^btn-(open-|enter-vr)/.test(b.id))) closeModal('modal-gameedit');
    }, true);
    document.getElementById('btn-open-craft').addEventListener('click', () => openModal('modal-craft'));
    document.getElementById('btn-open-level-io').addEventListener('click', () => openModal('modal-world'));
    document.getElementById('btn-open-controls-hud').addEventListener('click', () => openModal('modal-controls'));
    document.getElementById('btn-open-charmenu')?.addEventListener('click', () => window.CharMenu15 && CharMenu15.openFirst && CharMenu15.openFirst());

    document.getElementById('btn-toggle-preview').addEventListener('click', () => {
      state.isPreviewingEdit = !state.isPreviewingEdit;
      const btn = document.getElementById('btn-toggle-preview');
      const badge = document.getElementById('mode-badge');
      if (state.isPreviewingEdit) {
        btn.textContent = '⏹ Back to Edit';
        badge.textContent = 'LIVE PREVIEW';
        badge.className = 'glass-panel px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider text-cyan-300';
        showToast('Testing edited level live!');
      } else {
        btn.textContent = '▶ Preview Level';
        badge.textContent = 'EDIT MODE';
        badge.className = 'glass-panel px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase tracking-wider text-amber-300';
      }
    });

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });

    document.querySelectorAll('.preset-world-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.preset;
        if (preset === 'arena') {
          state.playerCount = 2;
          state.localLayout = 'same';
          state.cameraMode = 'overhead';
        } else if (preset === 'splitscreen') {
          state.playerCount = 2;
          state.localLayout = 'split';
          state.cameraMode = 'third';
        } else if (preset === 'squad8') {
          state.playerCount = 8;
          state.localLayout = 'split';
          state.cameraMode = 'third';
        }
        buildPresetWorld(preset);
        updateMenuSummary();
        const camLabels = { third: '3rd Person', fps: '1st Person (FPS)', overhead: 'Overhead' };
        document.getElementById('hud-cam-label').textContent = camLabels[state.cameraMode];
        showToast(`Loaded world: ${btn.textContent}`);
      });
    });

    ['char-name-input', 'char-type-select', 'char-face-select', 'char-head-select', 'char-arm-select',
      'char-shirt-select', 'char-bottom-select', 'char-shoe-select', 'char-hair-select',
      'char-color-skin', 'char-color-shirt', 'char-color-pants', 'char-color-shoe', 'char-color-hair', 'char-color-accent',
      'char-wear-hat', 'char-wear-tail'
    ].forEach(id => {
      document.getElementById(id).addEventListener('input', () => {
        readCharacterFormInputs();
        rebuildCharacterPreviewRig();
      });
    });

    document.getElementById('btn-save-character').addEventListener('click', () => {
      readCharacterFormInputs();
      const idx = state.savedCharacters.findIndex(c => c.name === state.character.name);
      if (idx >= 0) state.savedCharacters[idx] = structuredClone(state.character);
      else state.savedCharacters.push(structuredClone(state.character));
      saveAllSettings();
      syncPlayerRigsWithCharacter();
      renderSavedCharactersList();
      updateMenuSummary();
      updateMenuBadgeCanvas();
      showToast(`Saved & equipped "${state.character.name}"`);
    });

    document.getElementById('btn-random-character').addEventListener('click', () => {
      const types = ['explorer', 'builder', 'ranger', 'bot'];
      const faces = ['classic', 'determined', 'visor', 'beard', 'ninja'];
      const heads = ['cube', 'helmet', 'horned', 'round_dome', 'tall_block', 'wide_jaw', 'cone_crest'];
      const arms = ['blocky', 'slim', 'mechanical', 'bulky_gauntlet', 'long_reach', 'clawed'];
      const shirts = ['tee', 'hoodie', 'vest', 'jacket', 'crop_top', 'tunic'];
      const bottoms = ['trousers', 'shorts', 'cargo_pants', 'joggers', 'dress_a_line', 'dress_long', 'skirt_pleated'];
      const shoes = ['boots', 'sneakers', 'heavy_treads', 'high_tops', 'sandals', 'slippers'];
      const hairs = ['short_crop', 'spiky', 'long_flowing', 'ponytail', 'mohawk', 'curly_puff', 'twin_tails', 'none'];
      const randHex = () => '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
      state.character = {
        name: `Hero-${Math.floor(100 + Math.random() * 899)}`,
        type: types[Math.floor(Math.random() * types.length)],
        face: faces[Math.floor(Math.random() * faces.length)],
        headStyle: heads[Math.floor(Math.random() * heads.length)],
        armStyle: arms[Math.floor(Math.random() * arms.length)],
        shirtStyle: shirts[Math.floor(Math.random() * shirts.length)],
        bottomStyle: bottoms[Math.floor(Math.random() * bottoms.length)],
        shoeStyle: shoes[Math.floor(Math.random() * shoes.length)],
        hairStyle: hairs[Math.floor(Math.random() * hairs.length)],
        skinColor: randHex(),
        shirtColor: randHex(),
        pantsColor: randHex(),
        shoeColor: randHex(),
        hairColor: randHex(),
        accentColor: randHex(),
        wearHat: Math.random() > 0.35,
        wearTail: Math.random() > 0.35
      };
      initCharacterCustomiserModal();
      syncPlayerRigsWithCharacter();
    });

    document.getElementById('btn-reset-controls').addEventListener('click', () => {
      state.controls = structuredClone(GameConfig.DEFAULT_CONTROLS);
      saveAllSettings();
      renderControlsTable();
      window.Sticks?.reset();
      window.Sticks?.renderPanel(document.getElementById('stick-settings'));
      showToast('Controls reset to defaults');
    });

    document.getElementById('setting-player-count').addEventListener('change', (e) => {
      state.playerCount = Math.max(1, Math.min(GameConfig.MAX_PLAYERS, parseInt(e.target.value, 10) || 1));
      WorldEngine.updateRendererPixelRatio?.();
      resetPlayers();
      updateMenuSummary();
      if (state.screen !== 'menu') setScreenMode(state.screen);
      showToast(`Players set to ${state.playerCount}`);
    });

    document.getElementById('setting-local-layout').addEventListener('change', (e) => {
      state.localLayout = e.target.value;
      updateMenuSummary();
      if (state.screen !== 'menu') setScreenMode(state.screen);
    });

    document.getElementById('setting-camera-mode').addEventListener('change', (e) => {
      if (e.target.value === 'vr') { e.target.value = state.cameraMode; window.VRView?.enter(); return; }
      state.cameraMode = e.target.value;
      const labels = { third: '3rd Person', fps: '1st Person (FPS)', overhead: 'Overhead', mouse: 'MouseMode' };
      document.getElementById('hud-cam-label').textContent = labels[state.cameraMode] || state.cameraMode;
      if (state.cameraMode === 'mouse') {
        window.GameplayEngine?.updateMouseModeFrame?.();
      }
      updateMenuSummary();
      updatePointerLockHint();
      updateSplitScreenOverlays(true);
    });

    document.getElementById('setting-group-edit').addEventListener('change', (e) => {
      state.groupEditEnabled = e.target.checked;
      document.getElementById('group-sync-indicator').textContent = state.groupEditEnabled
        ? `Group Sync Active (${state.roomCode})`
        : 'Solo Edit';
    });

    document.getElementById('btn-copy-room').addEventListener('click', () => {
      state.roomCode = document.getElementById('room-code-input').value.trim() || 'ROOM-FORGE-01';
      navigator.clipboard?.writeText(state.roomCode);
      showToast(`Copied room code: ${state.roomCode}`);
    });

    document.getElementById('btn-save-level-slot').addEventListener('click', () => {
      const name = document.getElementById('level-slot-name').value.trim() || `Level ${state.savedLevels.length + 1}`;
      const snapshot = serializeWorldSnapshot(name);
      const existingIdx = state.savedLevels.findIndex(l => l && l.name === name);
      if (existingIdx >= 0) {
        state.savedLevels[existingIdx] = { name, data: snapshot };
      } else {
        state.savedLevels.push({ name, data: snapshot });
      }
      saveAllSettings();
      renderWorldModal();
      showToast(`Saved world "${name}"`);
    });

    document.getElementById('btn-export-level-pack')?.addEventListener('click', async () => {
      const name = document.getElementById('level-slot-name')?.value.trim() || 'my_level';
      try {
        const r = await PackGame.exportLevel(name, serializeWorldSnapshot(name));
        showToast(`Saved ${r.file} (${r.pack.entries.length} records)${r.missing.length ? ` - ${r.missing.length} referred-to records were not found` : ''}`);
      } catch (e) { console.warn(e); showToast('Export failed: ' + e.message); }
    });
    document.getElementById('btn-export-level-json').addEventListener('click', () => {
      const slotName = document.getElementById('level-slot-name')?.value.trim() || '';
      const fileBase = LevelEngine.sanitizeLevelFileName(slotName) || `blockforge-world-${Date.now()}`;
      const blob = new Blob([JSON.stringify(serializeWorldSnapshot(fileBase), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileBase}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${fileBase}.json`);
    });

    document.getElementById('input-import-level').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (loadWorldSnapshot(parsed)) {
            closeModal('modal-world');
            setScreenMode('play');
            showToast('Imported level JSON!');
          } else {
            showToast('Invalid level JSON format');
          }
        } catch {
          showToast('Could not parse level JSON');
        } finally {
          e.target.value = '';
        }
      };
      reader.readAsText(file);
    });

    const refreshWorldModalBounds = () => {
      const mb = state.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 };
      const el = document.getElementById('world-modal-bounds-readout');
      if (el) el.textContent = `Bounds: X[${mb.minX}..${mb.maxX}] Z[${mb.minZ}..${mb.maxZ}]`;
      const editEl = document.getElementById('resize-bounds-readout');
      if (editEl) editEl.textContent = `Bounds: X[${mb.minX}..${mb.maxX}] Z[${mb.minZ}..${mb.maxZ}]`;
    };
    refreshWorldModalBounds();
    const btnCreateSizedMap = document.getElementById('btn-create-sized-map');
    btnCreateSizedMap?.addEventListener('click', () => {
      const colsInput = document.getElementById('create-map-cols');
      const rowsInput = document.getElementById('create-map-rows');
      const cols = Math.max(4, Math.min(87, parseInt(colsInput?.value || '24', 10) || 24));
      const rows = Math.max(4, Math.min(87, parseInt(rowsInput?.value || '24', 10) || 24));
      const halfX = Math.floor(cols / 2);
      const halfZ = Math.floor(rows / 2);
      const minX = Math.max(-43, -halfX);
      const maxX = Math.min(43, minX + cols - 1);
      const minZ = Math.max(-43, -halfZ);
      const maxZ = Math.min(43, minZ + rows - 1);

      if (typeof GameplayEngine?.setMapClearedFlag === 'function') GameplayEngine.setMapClearedFlag(true);
      WorldEngine?.clearAllBlocks?.();
      if (typeof GameplayEngine?.clearDynamicEntities === 'function') GameplayEngine.clearDynamicEntities();
      if (typeof GameplayEngine?.pruneEntitiesOutsideBounds === 'function') {
        GameplayEngine.pruneEntitiesOutsideBounds({ minX, maxX, minZ, maxZ });
      }

      const nextBounds = { minX, maxX, minZ, maxZ };
      state.mapBounds = { ...nextBounds };
      if (typeof StateStore !== 'undefined' && StateStore.state) {
        StateStore.state.mapBounds = { ...nextBounds };
      }

      // Lay a flat base floor of grass tiles across the requested width x depth
      for (let gx = minX; gx <= maxX; gx++) {
        for (let gz = minZ; gz <= maxZ; gz++) {
          WorldEngine?.setBlock?.(gx, 0, gz, 'grass', false);
        }
      }
      WorldEngine?.rebuildDirtyBatches?.();
      WorldEngine?.updateEditFloorGrid?.(state.screen === 'edit' && !state.isPreviewingEdit, state.mapBounds);
      refreshWorldModalBounds();
      showToast(`Created ${maxX - minX + 1}x${maxZ - minZ + 1} map`);
    });

        document.querySelectorAll('.world-resize-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.worldResize;
        const deltaInput = document.getElementById('world-resize-delta');
        const delta = parseInt(deltaInput?.value ?? '0', 10);
        if (!Number.isFinite(delta) || delta === 0) {
          showToast('Enter a non-zero row/column delta (negative removes)');
          return;
        }
        if (typeof window.GameplayEngine?.resizeMapBounds === 'function') {
          window.GameplayEngine.resizeMapBounds(dir, delta);
          refreshWorldModalBounds();
          showToast(`Resized ${dir} by ${delta > 0 ? '+' : ''}${delta}`);
        }
      });
    });

    document.getElementById('btn-clear-level').addEventListener('click', () => {
      if (typeof GameplayEngine?.clearEntireMap === 'function') {
        GameplayEngine.clearEntireMap();
      } else {
        WorldEngine.clearAllBlocks();
        GameplayEngine.clearDynamicEntities();
      }
      const mb = state.mapBounds || { minX: -43, maxX: 43, minZ: -43, maxZ: 43 };
      const minX = Math.max(-44, Math.min(44, Math.round(mb.minX ?? -43)));
      const maxX = Math.max(-44, Math.min(44, Math.round(mb.maxX ?? 43)));
      const minZ = Math.max(-44, Math.min(44, Math.round(mb.minZ ?? -43)));
      const maxZ = Math.max(-44, Math.min(44, Math.round(mb.maxZ ?? 43)));
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          setBlock(x, 0, z, 'grass', false);
        }
      }
      setBlock(-2, 1, 1, 'spawn', false);
      setBlock(2, 1, 1, 'spawn', false);
      WorldEngine.rebuildDirtyBatches();
      resetPlayers();
      showToast('Cleared to flat grass world with Spawn Points');
    });

    document.getElementById('btn-match-rematch')?.addEventListener('click', () => {
      closeMatchSummaryModal();
      GameplayEngine.resetPlayers();
      window.InventoryEngine?.restoreRound?.();
      GameplayEngine.resetMatchStatsAndTimer();
      setScreenMode('play');
      if (state.cameraMode === 'fps') requestCanvasPointerLock();
    });

    document.getElementById('btn-match-menu')?.addEventListener('click', () => {
      closeMatchSummaryModal();
      window.InventoryEngine?.restoreRound?.();
      GameplayEngine.resetMatchStatsAndTimer();
      updateMenuSummary();
      setScreenMode('menu');
    });
  }

  let matchSummaryUnlockTimer = null;
  let matchSummaryButtonsLocked = false;

  function setMatchSummaryButtonsLocked(locked, remainingSec = 0) {
    matchSummaryButtonsLocked = !!locked;
    const btns = ['btn-match-rematch', 'btn-match-menu']
      .map(id => document.getElementById(id))
      .filter(Boolean);
    btns.forEach(btn => {
      if (!btn.dataset.origLabel) {
        btn.dataset.origLabel = btn.textContent;
      }
      btn.disabled = !!locked;
      btn.setAttribute('aria-disabled', locked ? 'true' : 'false');
      btn.classList.toggle('opacity-45', !!locked);
      btn.classList.toggle('cursor-not-allowed', !!locked);
      btn.classList.toggle('pointer-events-none', !!locked);
      if (locked && remainingSec > 0) {
        btn.textContent = `${btn.dataset.origLabel} (${remainingSec}s)`;
      } else {
        btn.textContent = btn.dataset.origLabel;
      }
    });
  }

  function armMatchSummaryDelay() {
    if (matchSummaryUnlockTimer) {
      clearInterval(matchSummaryUnlockTimer);
      matchSummaryUnlockTimer = null;
    }
    const unlockAt = performance.now() + 3000;
    const tickLock = () => {
      const remMs = Math.max(0, unlockAt - performance.now());
      const remSec = Math.ceil(remMs / 1000);
      if (remMs <= 0) {
        if (matchSummaryUnlockTimer) {
          clearInterval(matchSummaryUnlockTimer);
          matchSummaryUnlockTimer = null;
        }
        setMatchSummaryButtonsLocked(false, 0);
        const rematchBtn = document.getElementById('btn-match-rematch');
        const items = getVisibleInteractiveElements();
        setJoypadFocus(rematchBtn && items.includes(rematchBtn) ? rematchBtn : (items[0] || null));
      } else {
        setMatchSummaryButtonsLocked(true, remSec);
      }
    };
    tickLock();
    matchSummaryUnlockTimer = setInterval(tickLock, 100);
  }

  function formatMatchClock(seconds) {
    const safe = Math.max(0, Math.ceil(seconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function openMatchSummaryModal() {
    if (window.Party?.playing) { Party.matchOver(); return; }   // a party shows its own scores
    const modal = document.getElementById('modal-match-summary');
    const banner = document.getElementById('match-winner-banner');
    const tbody = document.getElementById('match-scoreboard-body');
    const breakdown = document.getElementById('match-kill-breakdown');
    if (!modal || !tbody || !breakdown) return;

    StateStore.state.matchEnded = true;
    StateStore.state.matchSummaryOpen = true;

    const rows = GameplayEngine.getMatchScoreboard();
    if (banner) {
      if (rows.length === 0) {
        banner.textContent = 'Match Complete';
      } else if (rows.length > 1 && rows[0].netScore === rows[1].netScore) {
        const top = rows[0].netScore;
        const tied = rows.filter(r => r.netScore === top).map(r => r.label).join(' & ');
        banner.textContent = `Draw! Top Score: ${tied} (${top} pts)`;
      } else {
        banner.textContent = `Winner: ${rows[0].label} (${rows[0].netScore} pts)`;
      }
    }

    tbody.innerHTML = rows.map((r, idx) => `
      <tr class="${idx === 0 ? 'bg-emerald-500/10 font-bold' : ''}">
        <td class="py-2 px-3">#${idx + 1}</td>
        <td class="py-2 px-3">
          <div class="flex items-center gap-2">
            <canvas data-match-avatar="${r.id}" width="96" height="96" class="w-12 h-12 rounded-lg bg-slate-800/80 border border-slate-700 shrink-0"></canvas>
            <span>${r.label}</span>
          </div>
        </td>
        <td class="py-2 px-3 text-emerald-300">${r.kills}</td>
        <td class="py-2 px-3 text-orange-300">${r.deaths}</td>
        <td class="py-2 px-3 text-amber-300">${r.netScore}</td>
      </tr>
    `).join('');

    breakdown.innerHTML = rows.map((r) => {
      const killsList = Object.entries(r.killsByTarget || {})
        .map(([target, count]) => `${target} (${count})`)
        .join(', ') || 'None';
      const deathsList = Object.entries(r.killedByBreakdown || {})
        .map(([killer, count]) => `${killer} (${count})`)
        .join(', ') || 'None';
      return `
        <div class="p-2 rounded-lg bg-slate-900/90 border border-slate-800">
          <div class="font-bold text-slate-100">${r.label}</div>
          <div class="text-emerald-300">Killed: ${killsList}</div>
          <div class="text-orange-300">Killed by: ${deathsList}</div>
        </div>
      `;
    }).join('');

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    startMatchSummaryAvatars(rows);
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    armMatchSummaryDelay();
    syncTouchControlsVisibility();
  }

  // Animated character avatars next to each player's name on the results screen: winners (top score, ties
  // included, same rule the in-game emotes use) play their win animation, everyone else plays lose.
  let matchAvatarRaf = 0;
  let matchAvatars = [];

  function stopMatchSummaryAvatars() {
    if (matchAvatarRaf) cancelAnimationFrame(matchAvatarRaf);
    matchAvatarRaf = 0;
    for (const a of matchAvatars) { try { a.dispose(); } catch (e) { /* ignore */ } }
    matchAvatars = [];
  }

  function startMatchSummaryAvatars(rows) {
    stopMatchSummaryAvatars();
    if (!window.CharRig?.createAvatar || !window.CharRig.isReady?.()) return;
    const top = rows.length ? rows[0].netScore : null;
    for (const r of rows) {
      const canvas = document.querySelector(`#match-scoreboard-body canvas[data-match-avatar="${r.id}"]`);
      if (!canvas || !r.charCfg) continue;
      try {
        const av = CharRig.createAvatar(r.charCfg, r.netScore === top ? 'win' : 'lose', canvas);
        if (av) matchAvatars.push(av);
      } catch (e) { console.warn('match avatar failed', e); }
    }
    if (matchAvatars.length === 0) return;
    const t0 = performance.now();
    const tick = () => {
      const m = document.getElementById('modal-match-summary');
      if (!m || m.classList.contains('hidden')) { stopMatchSummaryAvatars(); return; }
      const t = (performance.now() - t0) / 1000;
      for (const a of matchAvatars) a.draw(t);
      matchAvatarRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  function closeMatchSummaryModal() {
    stopMatchSummaryAvatars();
    if (matchSummaryUnlockTimer) {
      clearInterval(matchSummaryUnlockTimer);
      matchSummaryUnlockTimer = null;
    }
    setMatchSummaryButtonsLocked(false, 0);
    const modal = document.getElementById('modal-match-summary');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
    StateStore.state.matchSummaryOpen = false;
    syncTouchControlsVisibility();
  }

  return {
    renderScene,
    showToast,
    showPlayerToast,
    setToastActor,
    EDIT_TILE_TABS,
    getEditTilesForTab,
    getTilePickerColumns,
    rotateActiveTilePreviewsByStick,
    getTabForEditTileId,
    getAllEditSelectableTiles,
    updateMaterialsHUD,
    renderHotbar,
    renderEditPalette,
    updateHudStats,
    updateSameScreenRoster,
    updateSplitScreenOverlays,
    updatePointerLockHint,
    updateClimbBanner,
    toggleControlsOverlay,
    setScreenMode,
    cycleCameraMode,
    syncCameraModeLabel,
    requestCanvasPointerLock,
    cycleViewMode,
    applyViewMode,
    updateMenuSummary,
    openModal,
    closeModal,
    renderCraftingModal,
    renderControlsTable,
    renderWorldModal,
    updateMenuBadgeCanvas,
    togglePerfMetrics,
    focusFirstHudMenuButton,
    focusDefaultMenuButton,
    navigateUiWithJoypad,
    activateFocusedUiElement,
    toggleTouchControls,
    syncTouchControlsVisibility,
    updatePerfMetricsOverlay,
    openMatchSummaryModal,
    closeMatchSummaryModal,
    getActiveUiRoot,
    cancelOrCloseActiveUi,
    closeTopModal,
    openObjSelectionMenu,
    closeObjSelectionMenu,
    isObjSelectionMenuOpen,
    handleJoypadInObjSelectionMenu,
    bindUIEvents,
    playerViewPct
  };
})();
