'use strict';

window.UIEngine = (() => {
  const { canvas, renderer, scene, playerCameras, camera, blocksMap, players, setBlock } = WorldEngine;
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

function updatePlayerCamera(cam, player, aspect) {
    if (state.cameraMode === 'mouse') {
      return;
    }
    if (!player) return;
    if (player.drivingCarId && state.cameraMode === 'fps' && !player.sniperZoomActive) {
      const cabinX = player.pos.x + Math.sin(player.yaw) * 0.28;
      const cabinZ = player.pos.z + Math.cos(player.yaw) * 0.28;
      const cabinY = player.pos.y + 1.06;
      const pitchOff = (typeof player.pitch === 'number') ? player.pitch * 0.45 : -0.06;
      if (Math.abs(cam.fov - 68) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001) {
        cam.fov = 68;
        cam.aspect = aspect;
        cam.updateProjectionMatrix();
      }
      cam.position.set(cabinX, cabinY, cabinZ);
      _camLookTarget.set(
        cabinX + Math.sin(player.yaw) * 6.5,
        cabinY + Math.sin(pitchOff - 0.08) * 6.5,
        cabinZ + Math.cos(player.yaw) * 6.5
      );
      cam.lookAt(_camLookTarget);
      return;
    }

    if (player.drivingCarId && state.cameraMode !== 'overhead') {
      const carDist = 10.5;
      const carHeight = 4.2;
      const backX = player.pos.x - Math.sin(player.yaw) * carDist;
      const backZ = player.pos.z - Math.cos(player.yaw) * carDist;
      const backY = player.pos.y + carHeight;
      if (Math.abs(cam.fov - 64) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001) {
        cam.fov = 64;
        cam.aspect = aspect;
        cam.updateProjectionMatrix();
      }
      cam.position.set(backX, backY, backZ);
      _camLookTarget.set(
        player.pos.x + Math.sin(player.yaw) * 2.5,
        player.pos.y + 0.85,
        player.pos.z + Math.cos(player.yaw) * 2.5
      );
      cam.lookAt(_camLookTarget);
      return;
    }
    const baseFov = 62;
    const zoomPct = player.sniperZoomActive ? Math.max(5, Math.min(80, player.sniperZoomPct || 20)) : 0;
    const targetFov = baseFov * (1 - zoomPct / 100);
    if (Math.abs(cam.fov - targetFov) > 0.01 || Math.abs(cam.aspect - aspect) > 0.001) {
      cam.fov = targetFov;
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }

    if (state.cameraMode === 'mouse') {
      return;
    } else if (state.cameraMode === 'fps' || player.sniperZoomActive) {
      const eyeY = player.crouching ? 0.30 : 1.52;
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
      const heightOff = 15.5 * zoomScale;
      const backOff = 8.5 * zoomScale;
      cam.position.set(cx, avgY + heightOff, cz + backOff);
      cam.lookAt(cx, avgY + 0.6, cz);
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
      const baseDist = player.orbitDist || 10.5;
      const dist = sameScreenMulti ? Math.max(baseDist, Math.min(34, baseDist + span * 0.95)) : baseDist;
      const ox = Math.sin(player.orbitYaw) * Math.cos(player.orbitPitch) * dist;
      const oy = Math.sin(player.orbitPitch) * dist + 1.6;
      const oz = Math.cos(player.orbitYaw) * Math.cos(player.orbitPitch) * dist;
      cam.position.set(cx + ox, avgY + oy, cz + oz);
      cam.lookAt(cx, avgY + 1.0, cz);
    }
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
    const sig = `${isSplit}-${state.playerCount}-${state.cameraMode}-${facingPosKey}`;

    if (!isSplit) {
      const p1 = players[0];
      const showSoloEditPicker = !!(state.screen === 'edit' && !state.isPreviewingEdit && p1 && p1.blockPickerOpen);
      const allTiles = getAllEditSelectableTiles();
      const blockKeys = allTiles.map(t => t.id);
      const pickerIdx = (p1 && typeof p1.blockPickerIndex === 'number')
        ? ((p1.blockPickerIndex % Math.max(1, allTiles.length)) + Math.max(1, allTiles.length)) % Math.max(1, allTiles.length)
        : 0;

      if (showSoloEditPicker) {
        overlay.classList.remove('hidden');
        overlay.innerHTML = `
          <div style="position:fixed;left:0%;top:0%;width:100%;height:100%;pointer-events:none;display:flex;flex-direction:column;justify-content:center;align-items:center;">
            <div class="mx-4 glass-panel border border-amber-400/70 rounded-xl p-3 text-xs font-mono-code text-slate-100 w-full max-w-2xl max-h-[70vh] flex flex-col pointer-events-auto">
              <div class="font-bold text-amber-300 mb-2 shrink-0">P1 Choose Tile (${allTiles.length} available • D-Pad/Stick: Move • X: Select • R3: Close)</div>
              <div id="solo-tile-picker-scroll" class="grid grid-cols-3 sm:grid-cols-4 gap-1.5 overflow-y-auto pr-1" style="max-height:56vh;">
                ${allTiles.map((tileItem, bIdx) => {
                  const sel = bIdx === pickerIdx;
                  return `<button type="button" data-picker-idx="${bIdx}" data-tile-id="${tileItem.id}" class="tile-picker-choice px-2 py-1.5 rounded border truncate flex items-center gap-1.5 text-left cursor-pointer ${sel ? 'bg-amber-400/35 border-amber-300 text-white font-extrabold' : 'bg-slate-900/85 border-slate-700/80 text-slate-300 hover:bg-slate-800'}"><span class="w-2.5 h-2.5 ${tileItem.isCollectible ? 'rounded-full' : 'rounded-sm'} shrink-0" style="background:${tileItem.hex}"></span><span class="truncate">${tileItem.label}</span></button>`;
                }).join('')}
              </div>
            </div>
          </div>
        `;
        const scrollBox = document.getElementById('solo-tile-picker-scroll');
        const activeTileEl = scrollBox?.querySelector(`[data-picker-idx="${pickerIdx}"]`);
        if (activeTileEl && scrollBox) {
          activeTileEl.scrollIntoView({ block: 'nearest' });
        }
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
        overlay.innerHTML = '';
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
            <div class="crosshair" style="left:50%;top:50%;"></div>
            <div class="sniper-zoom-badge" style="left:50%;top:calc(50% + 172px);">SNIPER ${Math.round(p1.sniperZoomPct || 20)}% &bull; L2 Out / R2 In &bull; Circle/RMB Exit</div>
          `;
        } else if (showCross) {
          crossContainer.innerHTML = `<div class="crosshair" style="left:${crossX}%;top:${crossY}%;"></div>`;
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
          }" title="${item.name}">${item.icon}</button>`;
      }).join('');

      const allSplitTiles = getAllEditSelectableTiles();
      const pickerIdx = typeof p.blockPickerIndex === 'number'
        ? ((p.blockPickerIndex % Math.max(1, allSplitTiles.length)) + Math.max(1, allSplitTiles.length)) % Math.max(1, allSplitTiles.length)
        : 0;
      const pickerHtml = (state.screen === 'edit' && !state.isPreviewingEdit && p.blockPickerOpen)
        ? `<div class="my-auto mx-3 self-center glass-panel border border-amber-400/60 rounded-xl p-2.5 text-[11px] font-mono-code text-slate-100 max-w-[92%] max-h-[55%] flex flex-col pointer-events-auto">
             <div class="font-bold text-amber-300 mb-1.5 shrink-0">P${i + 1} Choose Tile (${allSplitTiles.length} • D-Pad/Stick: Move • X: Select • R3: Close)</div>
             <div class="grid grid-cols-3 sm:grid-cols-4 gap-1 overflow-y-auto pr-1" style="max-height:28vh;">
               ${allSplitTiles.map((tileItem, bIdx) => {
                 const sel = bIdx === pickerIdx;
                 return `<div class="px-1.5 py-1 rounded border truncate flex items-center gap-1 ${sel ? 'bg-amber-400/30 border-amber-300 text-white font-extrabold' : 'bg-slate-900/80 border-slate-700/80 text-slate-300'}"><span class="w-2 h-2 ${tileItem.isCollectible ? 'rounded-full' : 'rounded-sm'} shrink-0" style="background:${tileItem.hex}"></span><span class="truncate">${tileItem.label}</span></div>`;
               }).join('')}
             </div>
           </div>`
        : '';

      html += `
        <div style="position:fixed;left:${leftPct}%;top:${topPct}%;width:${wPct}%;height:${hPct}%;border:2px solid ${pal.dividerColor};pointer-events:none;display:flex;flex-direction:column;justify-content:space-between;">
          <div class="mt-2 mx-2 self-start inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg text-[11px] font-mono-code border ${pal.badgeClass}">
            <strong>P${i + 1}</strong>
            <span>&#10084; <span id="split-hp-${i}">${Math.round(p.hp)}</span></span>
            <span>&#9733; <span id="split-pts-${i}">${p.points || 0}</span></span>
            <span id="split-wep-${i}">${eq.icon} ${eq.name}</span>
            <span>K:<span id="split-kills-${i}">${p.kills || 0}</span></span>
            <span>D:<span id="split-deaths-${i}">${p.deaths || 0}</span></span>
            ${renderSprintSquareHtml(p, `split-sprint-sq-${i}`, `split-jetpack-sq-${i}`)}
          </div>
          ${pickerHtml}
          <div class="mb-2 mx-2 self-center flex flex-col items-center gap-1 pointer-events-none">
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
        crossHtml += `<div class="crosshair" style="left:${cx}%;top:${cy}%;"></div>`;
      }
    }

    overlay.innerHTML = html;
    crossContainer.innerHTML = crossHtml;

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
    const hideOwnBodyExceptHands = state.screen !== 'menu' && (state.cameraMode === 'fps' || !!viewerPlayer?.sniperZoomActive) && !!rig;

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
      renderer.render(scene, targetCam);
    } finally {
      partsToHide.forEach((obj, idx) => {
        obj.visible = prevStates[idx];
      });
    }
  }

  function renderScene() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isSplit = state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split';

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
          } else if (state.cameraMode === 'third' || state.cameraMode === 'overhead') {
            const yaw = (typeof players[0].yaw === 'number') ? players[0].yaw : 0;
            const tx = Math.round(players[0].pos.x + Math.sin(yaw) * 1.25);
            const ty = Math.max(1, Math.round(players[0].pos.y));
            const tz = Math.round(players[0].pos.z + Math.cos(yaw) * 1.25);
            WorldEngine.hoverBox.position.set(tx, ty, tz);
            WorldEngine.hoverBox.visible = true;
          } else if (state.cameraMode === 'fps' && state.screen === 'edit' && !state.isPreviewingEdit && window.InputEngine) {
            window.InputEngine.updateRaycastTarget();
            const aimedBlock = window.InputEngine.getAimedBlock();
            const placeCell = window.InputEngine.getAimedPlacePosition();
            const targetCube = placeCell || aimedBlock;
            if (targetCube) {
              WorldEngine.hoverBox.position.set(targetCube.x, targetCube.y, targetCube.z);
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
      const primaryRoom = players[0]?.roomName || window.LevelEngine?.getCurrentRoomName?.() || 'frontier';
      for (const otherP of players) {
        if (otherP?.rig?.root) {
          otherP.rig.root.visible = ((otherP.roomName || 'frontier') === primaryRoom);
        }
      }
      //if (Array.isArray(players)) { for (const pl of players) updatePlayerJetpackFuelBar(pl); }
    renderer.render(scene, camera);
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
        if ((window.LevelEngine?.getCurrentRoomName?.() || 'frontier') !== roomName) {
          window.LevelEngine?.saveCurrentRoomSnapshot?.(window.LevelEngine?.getCurrentRoomName?.());
          window.LevelEngine?.applyRoomSnapshotToScene?.(roomName);
        }
        for (const otherP of players) {
          if (otherP?.rig?.root) {
            otherP.rig.root.visible = ((otherP.roomName || 'frontier') === roomName);
          }
        }
        for (const { p, cam, vx, vy } of entries) {
          renderer.setViewport(vx, vy, cellW, cellH);
          renderer.setScissor(vx, vy, cellW, cellH);
          updatePlayerCamera(cam, p, cellW / Math.max(1, cellH));
          //renderer.render(scene, cam);
		renderForPlayerView(cam, p);
        }
      }
      renderer.setScissorTest(false);
    }
  }

  let toastTimeout = null;
  function getAllEditSelectableTiles() {
    const priorityEntries = [
      { id: 'spawn_car_red', label: '🚗 Car (Crimson)', hex: '#e11d48', isCollectible: false },
      { id: 'spawn_car_amber', label: '🚕 Car (Amber)', hex: '#f59e0b', isCollectible: false },
      { id: 'spawn_swing', label: '🎢 Swing Set', hex: '#ef4444', isCollectible: false },
      { id: 'spawn_slide', label: '🛝 Slide & Ladder', hex: '#38bdf8', isCollectible: false }
    ];
    const baseEntries = Object.entries(GameConfig.BLOCK_DEFS || {}).map(([id, def]) => ({
      id,
      label: def?.label || id,
      hex: '#' + (def?.color ?? 0x94a3b8).toString(16).padStart(6, '0'),
      isCollectible: false
    }));
    const trapEntries = Object.entries(GameConfig.TRAP_DEFS || {}).map(([id, def]) => ({
      id: 'trap_' + id,
      label: '🪤 ' + (def?.label || id),
      hex: '#' + (def?.color ?? 0xf43f5e).toString(16).padStart(6, '0'),
      isCollectible: false
    }));
    const extraTiles = [
      { id: 'collect_coin', label: '🪙 Gold Coin', hex: '#facc15', isCollectible: true },
      { id: 'collect_apple', label: '🍎 Crisp Apple', hex: '#ef4444', isCollectible: true },
      { id: 'drop_egg', label: '🥚 Egg', hex: '#fef08a', isCollectible: true },
      { id: 'drop_fiber', label: '🌿 Fiber', hex: '#4ade80', isCollectible: true },
      { id: 'drop_leather', label: '🟫 Leather', hex: '#92400e', isCollectible: true },
      { id: 'drop_meat', label: '🥩 Meat', hex: '#f43f5e', isCollectible: true },
      { id: 'drop_wood', label: '🪵 Wood Scrap', hex: '#b45309', isCollectible: true },
      { id: 'drop_stone', label: '🪨 Stone Chunk', hex: '#94a3b8', isCollectible: true },
      { id: 'drop_scrap', label: '⚙️ Metal Scrap', hex: '#64748b', isCollectible: true }
    ];
    const combined = [...priorityEntries, ...baseEntries, ...trapEntries, ...extraTiles];
    const seen = new Set();
    return combined.filter(item => {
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
    if (player.zipState) {
      return `P${player.id + 1} ZIP WIRE (${player.zipState.zipType.toUpperCase()}): Sliding down • Jump to leap off • Circle/X to disconnect`;
    }
    if (player.activeZipWire) {
      return `P${player.id + 1} near Zip Wire (${player.activeZipWire.zipType.toUpperCase()}): Press X to attach (or Fire)`;
    }
    if (player.activeTeleportTile) {
      const tpLabel = ['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE'].includes(player.activeTeleportTile.type)
        ? player.activeTeleportTile.type
        : `Teleport #${player.activeTeleportTile.portalNumber} (${(player.activeTeleportTile.portalRole || 'start').toUpperCase()})`;
      return `P${player.id + 1} ${tpLabel}: Press X to teleport`;
    }
    if (player.isClimbing) {
      return `P${player.id + 1} CLIMBING: WASD to move • Press Climb to drop`;
    }
    if (player.nearClimbSurface) {
      return `P${player.id + 1} next to climbable surface — Press Climb`;
    }
    const nearStuckArrow = window.GameplayEngine?.findNearbyStuckArrow?.(player, 1.85);
    if (nearStuckArrow) {
      return `P${player.id + 1} Arrow: Press X to collect`;
    }
    if (player.sittingChair) {
      return `P${player.id + 1} Seated: Press X (or Fire / Jump) to stand`;
    }
    const nearSeat = window.GameplayEngine?.findNearbySittableBlock?.(player, 2.2);
    if (nearSeat && !player.drivingCarId && !player.swingId && !player.slideState) {
      const seatLabel = GameConfig.BLOCK_DEFS[nearSeat.type]?.label || nearSeat.type;
      return `P${player.id + 1} near ${seatLabel}: Press X to sit`;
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
    if (p) {
      p._actionBanner = {
        text: String(msg || ''),
        expiresAt: Date.now() + durationMs
      };
      updateHudStats();
    } else {
      showToast(msg);
    }
  }

  function showToast(msg) {
    const lower = String(msg || '').toLowerCase();
    const isPlayerActionMsg = lower.includes('teleport') || lower.includes('climb') || lower.includes('clone') || lower.includes('disguis') || lower.includes('zip');
    if (isPlayerActionMsg && players[0]) {
      showPlayerToast(0, msg, 2400);
      return;
    }
    const el = document.getElementById('toast-banner');
    if (!el) return;
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      el.style.opacity = '0';
    }, 2200);
  }

  function updateMaterialsHUD() {
    for (const [k, v] of Object.entries(state.materials)) {
      const el = document.getElementById(`mat-${k}`);
      if (el) el.textContent = v;
    }
  }

  function renderHotbar() {
    const container = document.getElementById('hotbar-slots');
    const p1 = players[0];
    if (!container || !p1) return;
    if (Array.isArray(p1.inventory) && !p1.inventory.includes('shield')) {
      p1.inventory.push('shield');
    }

    const isEditModeNow = (state.screen === 'edit' && !state.isPreviewingEdit);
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
    if (filteredInv.length > 0 && !filteredInv.includes(p1.inventory[p1.selectedSlotIndex || 0])) {
      p1.selectedSlotIndex = p1.inventory.indexOf(filteredInv[0]);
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
          <span class="whitespace-nowrap">${item.name}</span>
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
      { id: 'spawn_swing', label: '🎢 Swing Set', hex: '#ef4444' },
      { id: 'spawn_slide', label: '🛝 Slide & Ladder', hex: '#38bdf8' }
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
    const hpEl = document.getElementById('hud-hp');
    const ptsEl = document.getElementById('hud-p1-points');
    const slotEl = document.getElementById('hud-p1-slot');
    const surfEl = document.getElementById('hud-surface-badge');

    if (hpEl) hpEl.textContent = Math.round(p1.hp);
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
      for (let idx = 0; idx < Math.min(players.length, state.playerCount || 1); idx++) {
        const pl = players[idx];
        if (!pl) continue;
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
    const mats = state.materials || {};
    const matSummary = `W:${mats.wood || 0} S:${mats.stone || 0} F:${mats.fiber || 0} Sc:${mats.scrap || 0} 🪙:${mats.coin || 0} 🍎:${mats.apple || 0}`;

    const sections = [];
    for (let i = 0; i < count; i++) {
      const p = players[i];
      if (!p) continue;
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
          }" title="${item.name}">${item.icon} ${item.name}</button>`;
      }).join('');

      const weaponRowHtml = `
        <div data-same-weapon-scroll="${i}" style="width:100%;max-width:100%;overflow-x:auto;" class="mb-0.5 flex items-center justify-start gap-1 px-1.5 py-0.5 rounded-t-lg border border-slate-700/70 bg-slate-950/85 no-scrollbar">
          ${invSlots}
        </div>
      `;

      const matRowHtml = state.showPerfMetrics
        ? `<div style="max-width:100%;" class="mb-0.5 w-fit px-2 py-0.5 rounded-md border border-slate-600/70 bg-slate-950/85 text-slate-200 font-mono-code truncate ${compactScale}">
             Mats: ${matSummary}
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
          const items = getVisibleInteractiveElements();
          if (items.length > 0 && !items.includes(joypadFocusedEl)) {
            setJoypadFocus(items[0]);
          }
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

  function cycleCameraMode() {
    const order = ['third', 'fps', 'overhead', 'mouse'];
    const cur = order.indexOf(state.cameraMode);
    state.cameraMode = order[(cur + 1) % order.length];
    syncCameraModeLabel();
    updatePointerLockHint();
    updateMenuSummary();
    if (state.cameraMode === 'fps' && state.screen !== 'menu') {
      requestCanvasPointerLock();
    } else if (state.cameraMode !== 'fps' && document.pointerLockElement === canvas) {
      try { document.exitPointerLock(); } catch {}
    }
    showToast(`Camera Mode: ${({ third: '3rd Person', fps: 'FPS', overhead: 'Top View', mouse: 'MouseMode' })[state.cameraMode] || state.cameraMode}`);
  }

  function updateMenuSummary() {
    const camNames = { third: '3rd Person', fps: 'FPS', overhead: 'Overhead' };
    const layoutText = state.playerCount > 1
      ? (state.localLayout === 'split' ? 'Split-Screen' : 'Same-Screen')
      : 'Local';
    document.getElementById('menu-char-name').textContent = state.character.name || 'Ranger Vox';
    document.getElementById('menu-session-summary').textContent =
      `${state.playerCount}P ${layoutText} • ${camNames[state.cameraMode]}`;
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
    if (id === 'modal-controls') renderControlsTable();
    if (id === 'modal-world') renderWorldModal();
    syncTouchControlsVisibility();
    setTimeout(() => {
      const items = getVisibleInteractiveElements();
      if (items.length > 0) {
        setJoypadFocus(items[0]);
      }
    }, 25);
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
    setListeningBinding(null);
    syncTouchControlsVisibility();
  }

  function renderCraftingModal() {
    const grid = document.getElementById('crafting-recipes-grid');
    if (!grid) return;

    grid.innerHTML = GameConfig.RECIPES.map(r => {
      const canCraft = Object.entries(r.cost).every(([m, amt]) => (state.materials[m] || 0) >= amt);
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
    return ['modal-world', 'modal-craft', 'modal-controls', 'modal-character', 'modal-match-summary']
      .some(id => {
        const el = document.getElementById(id);
        return !!(el && !el.classList.contains('hidden'));
      });
  }

  function getActiveUiRoot() {
    const openModal = ['modal-world', 'modal-craft', 'modal-controls', 'modal-character', 'modal-match-summary']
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
    const openModal = ['modal-world', 'modal-craft', 'modal-controls', 'modal-character', 'modal-match-summary']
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
    updateSameScreenRoster();
  }

  function updatePerfMetricsOverlay(fps, frameMs) {
    if (!state.showPerfMetrics) return;
    const info = renderer.info;
    document.getElementById('perf-fps').textContent = `${Math.round(fps)} FPS`;
    document.getElementById('perf-ms').textContent = `${frameMs.toFixed(1)} ms`;
    document.getElementById('perf-calls').textContent = info.render.calls;
    document.getElementById('perf-tris').textContent = info.render.triangles.toLocaleString();
    document.getElementById('perf-blocks').textContent = blocksMap.size.toLocaleString();
    document.getElementById('perf-objects').textContent = scene.children.length;
    document.getElementById('perf-batches').textContent = WorldEngine.instancedBatches.size;
    document.getElementById('perf-mem').textContent = `${info.memory.geometries} / ${info.memory.textures}`;
  }

  function bindUIEvents() {
    syncMouseModeHudPointerEvents();
    bindTouchControlsUI();
    syncTouchControlsVisibility();
    document.getElementById('menu-btn-play').addEventListener('click', () => {
      GameplayEngine.resetMatchStatsAndTimer();
      setScreenMode('play');
      if (state.cameraMode === 'fps') requestCanvasPointerLock();
    });
    document.getElementById('menu-btn-edit').addEventListener('click', () => {
      setScreenMode('edit');
      if (state.cameraMode === 'fps') requestCanvasPointerLock();
    });
    document.getElementById('menu-btn-character').addEventListener('click', () => openModal('modal-character'));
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
    document.getElementById('btn-toggle-local-view').addEventListener('click', () => {
      state.localLayout = state.localLayout === 'same' ? 'split' : 'same';
      setScreenMode(state.screen);
      showToast(`Local Display: ${state.localLayout === 'split' ? 'Split Screen' : 'Same Screen'}`);
    });
    document.getElementById('btn-open-craft').addEventListener('click', () => openModal('modal-craft'));
    document.getElementById('btn-open-level-io').addEventListener('click', () => openModal('modal-world'));
    document.getElementById('btn-open-controls-hud').addEventListener('click', () => openModal('modal-controls'));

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
      GameplayEngine.resetMatchStatsAndTimer();
      setScreenMode('play');
      if (state.cameraMode === 'fps') requestCanvasPointerLock();
    });

    document.getElementById('btn-match-menu')?.addEventListener('click', () => {
      closeMatchSummaryModal();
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
        <td class="py-2 px-3">${r.label}</td>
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
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    armMatchSummaryDelay();
    syncTouchControlsVisibility();
  }

  function closeMatchSummaryModal() {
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
    updateMenuSummary,
    openModal,
    closeModal,
    renderCraftingModal,
    renderControlsTable,
    renderWorldModal,
    updateMenuBadgeCanvas,
    togglePerfMetrics,
    focusFirstHudMenuButton,
    navigateUiWithJoypad,
    activateFocusedUiElement,
    toggleTouchControls,
    syncTouchControlsVisibility,
    updatePerfMetricsOverlay,
    openMatchSummaryModal,
    closeMatchSummaryModal,
    getActiveUiRoot,
    cancelOrCloseActiveUi,
    bindUIEvents
  };
})();
