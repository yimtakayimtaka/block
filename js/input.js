'use strict';

window.InputEngine = (() => {
  const { canvas, camera, hoverBox, players, getBlock, setBlock, removeBlock } = WorldEngine;
  const { THROWABLE_BOMB_IDS } = CharacterEngine;
  const {
    setLatestActivePads, toggleClimbMode, toggleCrouchMode, getEquippedItemForPlayer,
    selectPlayerWeaponSlot, cycleEquippedItem, performPrimaryAction, performPlaceAction,
    performKickBlock, performPickupOrDropBlock
  } = GameplayEngine;

  const state = StateStore.state;
  const saveAllSettings = StateStore.saveAllSettings;

  const touchState = {
    moveX: 0,
    moveY: 0,
    lookX: 0,
    lookY: 0,
    lookStickX: 0,
    lookStickY: 0,
    heldActions: new Set()
  };

  function setTouchLookVector(x, y) {
    touchState.lookStickX = Math.max(-1, Math.min(1, Number(x) || 0));
    touchState.lookStickY = Math.max(-1, Math.min(1, Number(y) || 0));
  }

  function setTouchMoveVector(x, y) {
    touchState.moveX = Math.max(-1, Math.min(1, Number(x) || 0));
    touchState.moveY = Math.max(-1, Math.min(1, Number(y) || 0));
  }

  function addTouchLookDelta(dx, dy) {
    touchState.lookX += Number(dx) || 0;
    touchState.lookY += Number(dy) || 0;
  }

  function consumeTouchLookDelta() {
    const out = { x: touchState.lookX, y: touchState.lookY };
    touchState.lookX = 0;
    touchState.lookY = 0;
    return out;
  }

  function setTouchActionHeld(actionKey, pressed) {
    if (!actionKey) return;
    const p1 = players[0];
    if (pressed) {
      touchState.heldActions.add(actionKey);
      if (state.screen !== 'menu' && p1) {
        if (actionKey === 'jump') keysDown.add(state.controls.jump.p1Key);
        else if (actionKey === 'useAction') {
          if (getEquippedItemForPlayer(p1)?.id === 'boomerang') {
            window.GameplayEngine?.setBoomerangFireHeld?.(p1, true);
          }
          performPrimaryAction(p1);
        } else if (actionKey === 'placeItem') {
          performPlaceAction(p1, true);
        } else if (actionKey === 'nextItem') {
          cycleEquippedItem(p1, 1);
        } else if (actionKey === 'prevItem') {
          cycleEquippedItem(p1, -1);
        } else if (actionKey === 'crouch') {
          toggleCrouchMode(p1);
        } else if (actionKey === 'climb') {
          window.GameplayEngine?.performPriorityAction?.(p1);
        }
      }
    } else {
      touchState.heldActions.delete(actionKey);
      if (actionKey === 'jump') keysDown.delete(state.controls.jump.p1Key);
      else if (actionKey === 'useAction' && p1 && getEquippedItemForPlayer(p1)?.id === 'boomerang') {
        window.GameplayEngine?.setBoomerangFireHeld?.(p1, false);
      }
    }
  }

  function getTouchState() {
    return touchState;
  }

  const keysDown = new Set();
  let listeningBinding = null;
  let prevPadButtons = Array.from({ length: GameConfig.MAX_PLAYERS }, () => []);

  function setListeningBinding(val) { listeningBinding = val; }
  function getListeningBinding() { return listeningBinding; }

  function isObjMenuBlockingWorld() {
    if (window.CharStudio?.isOpen?.()) return true;
    if (window.UIEngine?.isObjSelectionMenuOpen?.()) return true;
    const ov = document.getElementById('obj-selection-overlay');
    if (ov && !ov.classList.contains('hidden') && ov.style.display !== 'none') return true;
    return false;
  }

  // the Character menu / Character Studio sit on top of everything: while one is up (and for a moment after it closes,
  // so the closing press is not read twice) nothing behind it may react to keys or to menu navigation on the pad
  let studioSeenAt = -1e9, charMenuSeenAt = -1e9;
  function studioOnTop() { if (document.querySelector('#cs-root.open')) studioSeenAt = performance.now(); return performance.now() - studioSeenAt < 200; }
  function charMenuOnTop() { if (document.getElementById('cm15')) charMenuSeenAt = performance.now(); return performance.now() - charMenuSeenAt < 200; }

  function resetPadEdgeState() {
    prevPadButtons.clear();
  }

  function isAnyModalOpen() {
    if (isObjMenuBlockingWorld()) return true;
    return ['modal-character', 'modal-craft', 'modal-controls', 'modal-world', 'modal-modes', 'modal-bench', 'modal-surgery', 'modal-surgery-ward', 'modal-sewing', 'modal-milking', 'modal-plants', 'modal-cooking', 'modal-washing', 'modal-jobs', 'modal-minis', 'modal-farm', 'modal-gameedit', 'modal-talk', 'modal-talkedit', 'modal-musicedit', 'modal-nameentry', 'modal-quests', 'modal-surgery-ward'].some(id => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    });
  }

  // ---- a settings screen owns the pad: the game behind it must not see it (movement is read from the pad list by gameplay.js)
  const SCREEN_MODALS = ['modal-world', 'modal-controls', 'modal-character', 'modal-craft', 'modal-modes', 'modal-bench', 'modal-match-summary', 'modal-talkedit', 'modal-musicedit', 'modal-cooking', 'modal-washing', 'modal-jobs', 'modal-minis', 'modal-farm', 'modal-gameedit', 'modal-quests', 'modal-nameentry'];
  function uiCaptured(player) {
    if (player && player.uiOpen) return true;
    if (state.screen === 'menu' || (state.showPerfMetrics && (!player || !player.id))) return true;
    if (document.querySelector('#cs-root.open')) return true;
    return SCREEN_MODALS.some(id => { const el = document.getElementById(id); return !!(el && !el.classList.contains('hidden')); });
  }
  const padMask = [];   // buttons still held from the screen that was just closed: ignored until released
  function gamePads(pads) {
    return pads.map((pad, i) => {
      const mask = padMask[i] || (padMask[i] = new Set()), players = window.QGame && QGame.players ? QGame.players() : [];
      const blocked = uiCaptured(players[i] || { id: i });
      pad.buttons.forEach((b, n) => { const down = !!(b && b.pressed); if (blocked && down) mask.add(n); else if (!down) mask.delete(n); });
      if (!blocked && !mask.size) return pad;
      const off = { pressed: false, touched: false, value: 0 };
      return { id: pad.id, index: pad.index, connected: true, mapping: pad.mapping, vibrationActuator: pad.vibrationActuator, hapticActuators: pad.hapticActuators,
        axes: blocked ? pad.axes.map(() => 0) : pad.axes, buttons: pad.buttons.map((b, n) => (blocked || mask.has(n) ? off : b)) };
    });
  }

  function isPointerLocked() {
    return document.pointerLockElement === canvas;
  }

  function requestCanvasPointerLock() {
    if (state.screen !== 'menu' && state.cameraMode === 'fps' && !isPointerLocked() && !isAnyModalOpen()) {
      try {
        const res = canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {}
    }
  }

  document.addEventListener('pointerlockchange', () => {
    window.UIEngine?.updatePointerLockHint();
  });

  window.addEventListener('keydown', (e) => {
    window.SoundEngine?.unlock?.();
    if (document.querySelector('#cs-root.open, #cm15')) return;   // the screen on top has the keyboard
    if (window.Cooking?.active()) return;   // the kitchen has the keyboard
    if (window.Washing?.active()) return;   // so does the sink
    if (window.Minis?.own()) return;   // and the mini games that own the screen
    if (isObjMenuBlockingWorld()) return;
    const isRepeat = e.repeat || keysDown.has(e.code);
    if (listeningBinding && listeningBinding.field !== 'padBtn') {
      e.preventDefault();
      state.controls[listeningBinding.actionKey][listeningBinding.field] = e.code;
      saveAllSettings();
      listeningBinding = null;
      window.UIEngine?.renderControlsTable();
      window.UIEngine?.showToast(`Bound key: ${e.code}`);
      return;
    }

    const activeTag = document.activeElement ? document.activeElement.tagName : '';
    const isTextInputFocused = ['INPUT', 'SELECT', 'TEXTAREA'].includes(activeTag) &&
      !(document.activeElement.type === 'checkbox' || document.activeElement.type === 'radio' || document.activeElement.type === 'button');
    if (isTextInputFocused) {
      if (e.code === 'KeyB' || e.code === 'Escape') {
        e.preventDefault();
        window.UIEngine?.cancelOrCloseActiveUi?.();
      }
      return;
    }

    const menuNavActive = (state.screen === 'menu' || isAnyModalOpen() || !!state.showPerfMetrics);
    if (menuNavActive && !isRepeat) {
      const fireP1Key = state.controls?.fire?.p1Key || 'KeyF';
      const useP1Key = state.controls?.useAction?.p1Key || 'KeyE';
      const isSelectKey = (e.code === 'Space' || e.code === 'Enter' || e.code === fireP1Key || e.code === useP1Key);
      const isCancelKey = (e.code === 'KeyB' || (isAnyModalOpen() && e.code === 'Escape'));
      const navDir = (e.code === 'ArrowUp' || e.code === 'KeyW') ? { up: true }
        : (e.code === 'ArrowDown' || e.code === 'KeyS' || e.code === 'Tab') ? { down: true }
        : (e.code === 'ArrowLeft' || e.code === 'KeyA') ? { left: true }
        : (e.code === 'ArrowRight' || e.code === 'KeyD') ? { right: true }
        : null;

      if (navDir) {
        e.preventDefault();
        window.UIEngine?.navigateUiWithJoypad?.(navDir);
        return;
      }
      if (isSelectKey) {
        e.preventDefault();
        window.UIEngine?.activateFocusedUiElement?.();
        return;
      }
      if (isCancelKey) {
        e.preventDefault();
        window.UIEngine?.cancelOrCloseActiveUi?.();
        return;
      }
    }

    if (state.screen !== 'menu' && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3', 'KeyH'].includes(e.code)) {
      e.preventDefault();
    }

    keysDown.add(e.code);

    if ((e.code === 'KeyX' || e.code === 'Slash') && state.screen !== 'menu') {
      const activeP = players[0];
      if (activeP && activeP.tripWireAnchor && window.GameplayEngine?.cancelTripWireForPlayer?.(activeP)) {
        return;
      }
      if (activeP && (activeP.stickyTimer || 0) > 0) {
        activeP.stickyTimer = Math.max(0, activeP.stickyTimer - 0.25);
        return;
      }
      if (activeP) {
        window.GameplayEngine?.performPriorityAction?.(activeP);
        return;
      }
    }

    if (e.code === 'KeyG' && state.screen !== 'menu' && !isRepeat && players[0]) {
      if (getEquippedItemForPlayer(players[0])?.id === 'clone') {
        window.GameplayEngine?.togglePlayerDisguise?.(players[0]);
        return;
      }
    }
    if (state.screen !== 'menu' && players[0] && (players[0].stickyTimer || 0) > 0) {
      players[0].stickyTimer = Math.max(0, players[0].stickyTimer - 0.14);
    }
    if (e.code === 'F3') {
      window.UIEngine?.togglePerfMetrics();
      return;
    }

    if (e.code === 'KeyH') {
      window.UIEngine?.toggleControlsOverlay();
      return;
    }

    // Taunt emote (Y key): plays the taunt animation chosen in the Character Studio
    if (e.code === 'KeyY' && state.screen !== 'menu' && !e.repeat && players[0] && !isAnyModalOpen()) {
      window.CharRig?.startEmote?.(players[0], 'taunt');
      return;
    }

    if (state.screen === 'menu') return;
    if (state.cameraMode === 'mouse') {
      if (e.code === 'KeyT' && state.screen === 'edit' && !state.isPreviewingEdit) {
        const p1 = players[0];
        if (p1) {
          p1.blockPickerOpen = !p1.blockPickerOpen;
          window.UIEngine?.updateHudStats?.();
        }
      } else if (e.code === 'Escape') {
        const p1Now = players[0];
        if (p1Now && p1Now.blockPickerOpen) {
          p1Now.blockPickerOpen = false;
          window.UIEngine?.updateSplitScreenOverlays?.(true);
        } else {
          window.UIEngine?.closeTopModal?.();
        }
      }
      return;
    }
    if (isRepeat) return;

    const p1 = players[0];
    const p2 = players[1];

    if (e.code.startsWith('Digit') && p1) {
      const num = parseInt(e.code.replace('Digit', ''), 10);
      if (num >= 1 && num <= p1.inventory.length) {
        selectPlayerWeaponSlot(p1, num - 1);
      }
    }

    if (e.code === 'KeyC') {
      if (isPointerLocked()) {
        try { document.exitPointerLock(); } catch {}
      }
      window.UIEngine?.openModal('modal-craft');
      return;
    }

    if (p1) {
      if (e.code === 'KeyT' && state.screen === 'edit' && !state.isPreviewingEdit) {
        p1.blockPickerOpen = !p1.blockPickerOpen;
        window.UIEngine?.updateHudStats?.();
        return;
      }
      if (e.code === state.controls.cameraMode.p1Key) {
        window.UIEngine?.cycleCameraMode();
      } else if (state.controls.viewMode && (e.code === state.controls.viewMode.p1Key || (state.playerCount > 1 && e.code === state.controls.viewMode.p2Key))) {
        window.UIEngine?.cycleViewMode();
      } else if (e.code === state.controls.climb?.p1Key) {
        if (!window.Moves?.dodge(p1)) window.GameplayEngine?.performPriorityAction?.(p1);
      } else if (e.code === state.controls.crouch?.p1Key || e.code === 'ControlLeft') {
        toggleCrouchMode(p1);
      } else if (e.code === state.controls.prevItem?.p1Key) {
        cycleEquippedItem(p1, -1);
      } else if (e.code === state.controls.nextItem?.p1Key) {
        cycleEquippedItem(p1, 1);
      } else if (e.code === state.controls.useAction.p1Key) {
        if (getEquippedItemForPlayer(p1)?.id === 'boomerang') {
          window.GameplayEngine?.setBoomerangFireHeld?.(p1, true);
        }
        const eqP1 = getEquippedItemForPlayer(p1);
        if (state.screen === 'edit' && !state.isPreviewingEdit && (eqP1?.id === 'edit_drag_gun' || eqP1?.id === 'edit_special_drag_gun')) {
          updateRaycastTarget(null);
        }
        performPrimaryAction(p1);
      } else if (e.code === state.controls.placeItem.p1Key) {
        performPlaceAction(p1);
      } else if (e.code === state.controls.kickBlock.p1Key) {
        performKickBlock(p1);
      } else if (e.code === state.controls.pickupDrop.p1Key && !window.Fuel?.capturesR2(window.GameplayEngine?.players?.[0])) {
        performPickupOrDropBlock(p1);
      }
    }

    if (p2) {
      if (e.code === state.controls.climb?.p2Key) {
        if (!window.Moves?.dodge(p2)) window.GameplayEngine?.performPriorityAction?.(p2);
      }
      if (e.code === state.controls.crouch?.p2Key) toggleCrouchMode(p2);
      if (e.code === state.controls.prevItem?.p2Key) cycleEquippedItem(p2, -1);
      if (e.code === state.controls.nextItem?.p2Key) cycleEquippedItem(p2, 1);
      if (e.code === state.controls.useAction.p2Key) {
        if (getEquippedItemForPlayer(p2)?.id === 'boomerang') {
          window.GameplayEngine?.setBoomerangFireHeld?.(p2, true);
        }
        performPrimaryAction(p2);
      }
      if (e.code === state.controls.placeItem.p2Key) performPlaceAction(p2);
      if (e.code === state.controls.kickBlock.p2Key) performKickBlock(p2);
      if (e.code === state.controls.pickupDrop.p2Key && !window.Fuel?.capturesR2(p2)) performPickupOrDropBlock(p2);
    }
  });

  window.addEventListener('keyup', (e) => {
    keysDown.delete(e.code);
    if (players[0] && (e.code === state.controls?.useAction?.p1Key || e.code === state.controls?.fire?.p1Key)) {
      window.GameplayEngine?.setBoomerangFireHeld?.(players[0], false);
      if (players[0]) players[0].shieldActive = false;
    }
    if (players[1] && (e.code === state.controls?.useAction?.p2Key || e.code === state.controls?.fire?.p2Key)) {
      window.GameplayEngine?.setBoomerangFireHeld?.(players[1], false);
      if (players[1]) players[1].shieldActive = false;
    }
  });

  window.addEventListener('blur', () => {
    keysDown.clear();
    isDraggingCamera = false;
  });

  const raycaster = new THREE.Raycaster();
  const pointerNDC = new THREE.Vector2();
  let isDraggingCamera = false;
  let lastMouseX = 0, lastMouseY = 0;

  canvas.addEventListener('contextmenu', e => e.preventDefault());

  canvas.addEventListener('mousedown', (e) => {
    if (isObjMenuBlockingWorld()) return;
    if (state.cameraMode === 'mouse') return;
    window.SoundEngine?.unlock?.();
    if (state.screen === 'menu') return;
    canvas.focus();

    const p1 = players[0];
    if (!p1) return;

    if (state.cameraMode === 'fps' && !isPointerLocked()) {
      requestCanvasPointerLock();
      isDraggingCamera = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;

      updateRaycastTarget(e);
      if (e.button === 0) {
        if (state.screen === 'edit' && !state.isPreviewingEdit && state.cameraMode !== 'mouse') {
          const hit = getAimedBlock();
          if (hit) removeBlock(hit.x, hit.y, hit.z, true);
        } else if (state.cameraMode !== 'mouse') {
          performPrimaryAction(p1);
        } else {
          const eqM = getEquippedItemForPlayer(p1);
          if (eqM?.id === 'edit_drag_gun' || eqM?.id === 'edit_special_drag_gun') {
            if (window.GameplayEngine?.hasActiveEditDragForPlayer?.(p1)) {
              window.GameplayEngine.endEditDragForPlayer(p1);
            } else {
              performPrimaryAction(p1);
            }
          }
        }
      } else if (e.button === 2) {
        if (state.screen === 'edit' && !state.isPreviewingEdit) {
          performPlaceAction(p1);
        } else {
          performPlaceAction(p1);
        }
      }
      return;
    }

    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      isDraggingCamera = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      return;
    }

    updateRaycastTarget(e);

    if (state.screen === 'edit' && !state.isPreviewingEdit && state.cameraMode !== 'mouse') {
      if (e.button === 0) {
        const hit = getAimedBlock();
        if (hit) removeBlock(hit.x, hit.y, hit.z, true);
      } else if (e.button === 2) {
        performPlaceAction(p1);
      }
    } else {
      if (e.button === 0) {
        performPrimaryAction(p1);
      } else if (e.button === 2) {
        performPlaceAction(p1);
      }
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (state.cameraMode === 'mouse') return;
    const p1 = players[0];
    if (!p1 || state.screen === 'menu') return;


    if (isPointerLocked() && (state.cameraMode === 'fps' || p1.sniperZoomActive)) {
        const adsScale = p1.sniperZoomActive ? 0.42 : (p1.crouching ? 0.72 : 1.0);
        const baseSens = 0.00215 * adsScale;
        const dx = Math.max(-140, Math.min(140, e.movementX || 0));
        const dy = Math.max(-140, Math.min(140, e.movementY || 0));
        const shapedX = Math.sign(dx) * Math.pow(Math.abs(dx), 1.12);
        const shapedY = Math.sign(dy) * Math.pow(Math.abs(dy), 1.12);
        p1.yaw -= shapedX * baseSens;
        p1.pitch = Math.max(-1.38, Math.min(1.38, p1.pitch - shapedY * baseSens * 0.88));
        return;
      }

    if (isDraggingCamera) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;

      if (state.cameraMode === 'fps' || p1.sniperZoomActive) {
        const zoomFactor = p1.sniperZoomActive ? Math.max(0.22, 1 - (p1.sniperZoomPct || 20) / 105) : 1;
        p1.yaw -= dx * 0.006 * zoomFactor;
        p1.pitch = Math.max(-1.38, Math.min(1.38, p1.pitch - dy * 0.006 * zoomFactor));
      } else {
        p1.orbitYaw -= dx * 0.008;
        p1.orbitPitch = Math.max(0.12, Math.min(1.38, p1.orbitPitch + dy * 0.007));
      }
      updateRaycastTarget(e);
      return;
    }

    updateRaycastTarget(e);
  });

  window.addEventListener('mouseup', () => {
    if (state.cameraMode === 'mouse') return;
    isDraggingCamera = false;
  });

  canvas.addEventListener('wheel', (e) => {
    if (state.cameraMode === 'mouse') return;
    if (state.screen === 'menu' || !players[0]) return;
    const p1 = players[0];
    const item = getEquippedItemForPlayer(p1);
    if (item && item.id === 'sniper' && p1.sniperZoomActive) {
      p1.sniperZoomPct = Math.max(5, Math.min(80, (p1.sniperZoomPct || 20) - e.deltaY * 0.03));
      window.UIEngine?.updateSplitScreenOverlays(true);
      return;
    }
    if (item && THROWABLE_BOMB_IDS.has(item.id) && state.cameraMode !== 'fps') {
      p1.throwPitch = Math.max(0.05, Math.min(1.2, p1.throwPitch - e.deltaY * 0.0008));
      return;
    }
    p1.orbitDist = Math.max(4, Math.min(28, p1.orbitDist + e.deltaY * 0.008));
  }, { passive: true });

  let aimedIntersection = null;
  let lastPointerClientX = null;
  let lastPointerClientY = null;
  const playerRaycastMap = new Map();

  function extractBlockFromHit(hit) {
    if (!hit || !hit.object) return null;
    if (hit.object.isInstancedMesh && typeof hit.instanceId === 'number') {
      const b = hit.object.userData.indexToBlock?.[hit.instanceId];
      return b ? { x: b.x, y: b.y, z: b.z } : null;
    }
    if (hit.object.userData.merged && hit.point && hit.face) { const n = hit.face.normal; return { x: Math.round(hit.point.x - n.x * 0.01), y: Math.round(hit.point.y - n.y * 0.01), z: Math.round(hit.point.z - n.z * 0.01) }; }
    return hit.object.userData.gridPos || null;
  }

  function computePlayerRaycastFromCam(player, targetCam, ndcVec) {
    if (!targetCam || typeof THREE === 'undefined') {
      return { hit: null, block: null, placePos: null, normal: null };
    }
    targetCam.updateMatrixWorld(true);
    targetCam.updateProjectionMatrix();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndcVec || new THREE.Vector2(0, 0), targetCam);
    const targets = WorldEngine.getRayCastTargets ? WorldEngine.getRayCastTargets() : [];
    const hits = Array.isArray(targets) && targets.length > 0 ? rc.intersectObjects(targets, true) : [];
    const hit = hits.length > 0 ? hits[0] : null;
    const blk = extractBlockFromHit(hit);
    let placePos = null;
    let normal = null;
    if (blk && hit?.face) {
      normal = { x: hit.face.normal.x, y: hit.face.normal.y, z: hit.face.normal.z };
      placePos = {
        x: Math.round(blk.x + hit.face.normal.x),
        y: Math.round(blk.y + hit.face.normal.y),
        z: Math.round(blk.z + hit.face.normal.z)
      };
    }
    return { hit, block: blk, placePos, normal, point: hit && hit.point ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : null };
  }

  function applyHighlightToWorldMeshes(targetCube, normal, specialObj, isEditActive, showFace) {
    const faceMesh = WorldEngine.hoverFaceHighlight;
    if (!hoverBox) return;
    if (specialObj && isEditActive) {
      if (hoverBox.material?.color) hoverBox.material.color.setHex(0xfef08a);
      if (specialObj.kind === 'car' && specialObj.car?.pos) {
        const sc = specialObj.car.scale || 1.0;
        hoverBox.position.set(specialObj.car.pos.x, (specialObj.car.pos.y || 0) + 0.65 * sc, specialObj.car.pos.z);
        hoverBox.scale.set(2.0 * sc, 1.3 * sc, 3.2 * sc);
        hoverBox.visible = true;
      } else if (specialObj.kind === 'swing' && specialObj.swing?.pos) {
        const sc = specialObj.swing.scale || 1.0;
        hoverBox.position.set(specialObj.swing.pos.x, (specialObj.swing.pos.y || 0) + 1.6 * sc, specialObj.swing.pos.z);
        hoverBox.scale.set(2.5 * sc, 3.2 * sc, 2.2 * sc);
        hoverBox.visible = true;
      } else if (specialObj.kind === 'slide' && specialObj.slide?.pos) {
        const sc = specialObj.slide.scale || 1.0;
        hoverBox.position.set(specialObj.slide.pos.x, (specialObj.slide.pos.y || 0) + 1.4 * sc, specialObj.slide.pos.z);
        hoverBox.scale.set(2.0 * sc, 2.8 * sc, 4.6 * sc);
        hoverBox.visible = true;
      } else if (specialObj.kind === 'collectible' && specialObj.collectible?.pos) {
        const sc = specialObj.collectible.scale || 1.0;
        hoverBox.position.set(specialObj.collectible.pos.x, specialObj.collectible.pos.y, specialObj.collectible.pos.z);
        hoverBox.scale.setScalar(sc);
        hoverBox.visible = true;
      } else if (specialObj.kind === 'block' && specialObj.block) {
        const sc = specialObj.block.tileScale || 1.0;
        hoverBox.position.set(specialObj.block.x, specialObj.block.y, specialObj.block.z);
        hoverBox.scale.setScalar(sc);
        hoverBox.visible = true;
      }
      if (faceMesh) faceMesh.visible = false;
      return;
    }

    if (targetCube) {
      hoverBox.scale.set(1, 1, 1);
      hoverBox.position.set(targetCube.x, targetCube.y, targetCube.z);
      if (hoverBox.material?.color) hoverBox.material.color.setHex(0xfef08a);
      hoverBox.visible = true;
      if (faceMesh && showFace && normal && (Math.abs(normal.x) + Math.abs(normal.y) + Math.abs(normal.z)) > 0.01) {
        faceMesh.position.set(
          targetCube.x + normal.x * 0.515,
          targetCube.y + normal.y * 0.515,
          targetCube.z + normal.z * 0.515
        );
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          new THREE.Vector3(normal.x, normal.y, normal.z).normalize()
        );
        faceMesh.quaternion.copy(q);
        faceMesh.visible = true;
      } else if (faceMesh) {
        faceMesh.visible = false;
      }
    } else {
      hoverBox.visible = false;
      if (faceMesh) faceMesh.visible = false;
    }
  }

  function updateRaycastTarget(e) {
    if (!canvas || !camera || typeof THREE === 'undefined') return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const p1 = (typeof players !== 'undefined' && Array.isArray(players) && players[0])
      ? players[0]
      : (Array.isArray(window.players) ? window.players[0] : null);
    if (state.cameraMode === 'fps' || p1?.sniperZoomActive) {
      pointerNDC.set(0, 0);
    } else if (e && typeof e.clientX === 'number') {
      lastPointerClientX = e.clientX;
      lastPointerClientY = e.clientY;
      pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    } else if (typeof lastPointerClientX === 'number' && typeof lastPointerClientY === 'number') {
      pointerNDC.x = ((lastPointerClientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((lastPointerClientY - rect.top) / rect.height) * 2 + 1;
    }
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    raycaster.setFromCamera(pointerNDC, camera);
    const targets = WorldEngine.getRayCastTargets();
    const hits = raycaster.intersectObjects(targets, true);
    if (state.cameraMode === 'mouse') {
      console.log(
        'Mouse Raycast',
        'targets=', targets.length,
        'hits=', hits.length,
        pointerNDC.x,
        pointerNDC.y
      );
    }
    aimedIntersection = hits.length > 0 ? hits[0] : null;
    if (p1 && typeof p1.id === 'number') {
      const blk = extractBlockFromHit(aimedIntersection);
      const nrm = (blk && aimedIntersection?.face)
        ? { x: aimedIntersection.face.normal.x, y: aimedIntersection.face.normal.y, z: aimedIntersection.face.normal.z }
        : null;
      const pPos = (blk && nrm)
        ? { x: Math.round(blk.x + nrm.x), y: Math.round(blk.y + nrm.y), z: Math.round(blk.z + nrm.z) }
        : null;
      playerRaycastMap.set(p1.id, { block: blk, placePos: pPos, normal: nrm });
    }

    let gp = getAimedBlock();
    const isEditActive = (state.screen === 'edit' && !state.isPreviewingEdit);
    const pMain = (typeof players !== 'undefined' && Array.isArray(players) && players[0])
      ? players[0]
      : (Array.isArray(window.players) ? window.players[0] : null);
    const aimedSpecial = (isEditActive && pMain)
      ? window.GameplayEngine?.getAimedSpecialObject?.(pMain)
      : null;
    let nrm = aimedIntersection?.face ? aimedIntersection.face.normal : null;
    if (isFrontMode() && pMain) { const ft = frontTile(pMain); gp = ft ? (ft.block || (isEditActive ? ft.cell : null)) : null; nrm = ft ? ft.normal : null; }
    applyHighlightToWorldMeshes(
      (gp && (isEditActive || state.cameraMode === 'mouse')) ? gp : null,
      nrm,
      aimedSpecial,
      isEditActive,
      !!(gp && (isEditActive || state.cameraMode === 'mouse') && nrm)
    );
  }


  // ---- "selected tile" for every view mode except first person and mouse: the tile in front of the player.
  // The highlight (hover box) and every create / remove / interact action use this ONE tile, so what you see is what is changed.
  function isFrontMode() { return state.screen !== 'menu' && state.cameraMode !== 'fps' && state.cameraMode !== 'mouse'; }
  function playerObj(pid) {
    const ps = (typeof players !== 'undefined' && Array.isArray(players)) ? players : (window.WorldEngine && WorldEngine.players) || [];
    return ps.find(q => q && q.id === pid) || null;
  }
  function frontTile(player) {
    if (!player || !player.pos) return null;
    const yaw = typeof player.yaw === 'number' ? player.yaw : 0, sx = Math.sin(yaw), sz = Math.cos(yaw);
    const own = [Math.round(player.pos.x), Math.round(player.pos.z)];
    let fx = Math.round(player.pos.x + sx * 1.25), fz = Math.round(player.pos.z + sz * 1.25);
    if (fx === own[0] && fz === own[1]) { fx = Math.round(player.pos.x + sx * 1.75); fz = Math.round(player.pos.z + sz * 1.75); }
    const py = Math.max(1, Math.round(player.pos.y));
    let block = null;
    for (const dy of [0, -1, 1]) { if (WorldEngine?.getBlock?.(fx, py + dy, fz)) { block = { x: fx, y: py + dy, z: fz }; break; } }
    const cell = { x: fx, y: py, z: fz };
    return { block, cell, normal: { x: 0, y: 1, z: 0 }, placePos: block ? { x: fx, y: block.y + 1, z: fz } : { x: fx, y: py, z: fz } };
  }

  function computePlayerViewportHighlight(player, targetCam, isEditActiveFrame) {
    if (!player || !targetCam || typeof THREE === 'undefined') return null;
    const pid = typeof player.id === 'number' ? player.id : 0;
    const isSplit = state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split';
    const centerNdc = new THREE.Vector2(0, 0);
    const rcResult = computePlayerRaycastFromCam(player, targetCam, centerNdc);

    let blk = rcResult.block;
    let normal = rcResult.normal;
    let placePos = rcResult.placePos;
    if (isFrontMode()) { const ft = frontTile(player); if (ft) { blk = ft.block; normal = ft.normal; placePos = ft.placePos; rcResult.block = null; if (!blk && isEditActiveFrame) blk = ft.cell; } }

    if (!blk && player.pos && !isFrontMode()) {
      const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
      const fx = Math.round(player.pos.x + Math.sin(yaw) * 1.5);
      const fz = Math.round(player.pos.z + Math.cos(yaw) * 1.5);
      const py = Math.max(1, Math.round(player.pos.y));
      for (const dy of [0, -1, 1]) {
        if (WorldEngine?.getBlock?.(fx, py + dy, fz)) {
          blk = { x: fx, y: py + dy, z: fz };
          normal = { x: 0, y: 1, z: 0 };
          placePos = { x: fx, y: py + dy + 1, z: fz };
          break;
        }
      }
      if (!blk && isEditActiveFrame) {
        blk = { x: fx, y: py, z: fz };
        normal = { x: 0, y: 1, z: 0 };
        placePos = { x: fx, y: py + 1, z: fz };
      }
    }

    playerRaycastMap.set(pid, { block: blk, placePos, normal, point: rcResult.block ? rcResult.point : null });

    const aimedSpecial = isEditActiveFrame
      ? window.GameplayEngine?.getAimedSpecialObject?.(player)
      : null;

    if (isSplit || isEditActiveFrame) {
      applyHighlightToWorldMeshes(
        (isEditActiveFrame || state.cameraMode === 'mouse') ? blk : null,
        normal,
        aimedSpecial,
        isEditActiveFrame,
        !!(blk && isEditActiveFrame && normal)
      );
    }
    return { block: blk, placePos, normal };
  }

  function getAimedBlockForPlayer(playerOrId) {
    const pid = (typeof playerOrId === 'object' && playerOrId !== null)
      ? (typeof playerOrId.id === 'number' ? playerOrId.id : 0)
      : (typeof playerOrId === 'number' ? playerOrId : 0);
    if (isFrontMode()) { const ft = frontTile(typeof playerOrId === 'object' && playerOrId ? playerOrId : playerObj(pid)); return ft && ft.block ? { ...ft.block } : null; }
    const entry = playerRaycastMap.get(pid);
    if (entry?.block) return { ...entry.block };
    if (pid === 0) return getAimedBlock();
    return null;
  }

  // exact world point under the cursor (not the tile centre)
  function getAimedPointForPlayer(playerOrId) {
    const pid = (typeof playerOrId === 'object' && playerOrId !== null) ? (typeof playerOrId.id === 'number' ? playerOrId.id : 0) : (typeof playerOrId === 'number' ? playerOrId : 0);
    const entry = playerRaycastMap.get(pid);
    return entry && entry.point ? { ...entry.point } : null;
  }

  function getAimedPlacePositionForPlayer(playerOrId) {
    const pid = (typeof playerOrId === 'object' && playerOrId !== null)
      ? (typeof playerOrId.id === 'number' ? playerOrId.id : 0)
      : (typeof playerOrId === 'number' ? playerOrId : 0);
    if (isFrontMode()) { const ft = frontTile(typeof playerOrId === 'object' && playerOrId ? playerOrId : playerObj(pid)); return ft ? { ...ft.placePos } : null; }
    const entry = playerRaycastMap.get(pid);
    if (entry?.placePos) return { ...entry.placePos };
    if (pid === 0) return getAimedPlacePosition();
    return null;
  }

  function getAimedIntersection() {
    return aimedIntersection;
  }

  function getAimedBlock() {
    if (!aimedIntersection) return null;
    if (aimedIntersection.object.isInstancedMesh && typeof aimedIntersection.instanceId === 'number') {
      const b = aimedIntersection.object.userData.indexToBlock?.[aimedIntersection.instanceId];
      return b ? { x: b.x, y: b.y, z: b.z } : null;
    }
    if (aimedIntersection.object.userData.merged && aimedIntersection.point && aimedIntersection.face) { const n = aimedIntersection.face.normal, pt = aimedIntersection.point; return { x: Math.round(pt.x - n.x * 0.01), y: Math.round(pt.y - n.y * 0.01), z: Math.round(pt.z - n.z * 0.01) }; }
    return aimedIntersection.object.userData.gridPos || null;
  }

  function getAimedPlacePosition() {
    const gp = getAimedBlock();
    if (!gp || !aimedIntersection?.face) return null;
    const n = aimedIntersection.face.normal;
    return {
      x: Math.round(gp.x + n.x),
      y: Math.round(gp.y + n.y),
      z: Math.round(gp.z + n.z)
    };
  }

  function shapeStickAxis(raw, deadzone = 0.14) {
    const mag = Math.abs(raw || 0);
    if (mag < deadzone) return 0;
    const norm = (mag - deadzone) / (1 - deadzone);
    return Math.sign(raw) * (norm * norm);
  }

  // this frame's pads, for systems that only need to read them (same UI masking as pollJoypads returns)
  let framePads = [];
  function currentPads() { return gamePads(framePads); }
  const rawFramePads = () => framePads;   // unmasked: for a question asked of a player while their controls are held

  function pollJoypads(dt) {
    const rawPads = navigator.getGamepads ? navigator.getGamepads() : [];
    const seated = window.Party?.seatPads();   // party games: pad N is player N
    const activePads = seated || [];
    for (let i = 0; !seated && i < rawPads.length; i++) {
      if (rawPads[i]) activePads.push(rawPads[i]);
    }
    setLatestActivePads(activePads);
    framePads = activePads;

    const statusEl = document.getElementById('gamepad-status-text');
    if (!activePads.some(Boolean)) {
      if (statusEl && !listeningBinding) {
        statusEl.textContent = 'Joypad status: No controller detected (press a button on a connected gamepad)';
      }
      return [];
    }

    if (statusEl && !listeningBinding) {
      statusEl.textContent = `Joypads connected: ${activePads.length} (${activePads.find(Boolean).id.slice(0, 36)}) • Rumble on hit active`;
    }

    if (listeningBinding && listeningBinding.field === 'padBtn') {
      const pad0 = activePads[0];
      for (let b = 0; b < pad0.buttons.length; b++) {
        if (pad0.buttons[b].pressed) {
          state.controls[listeningBinding.actionKey].padBtn = b;
          saveAllSettings();
          listeningBinding = null;
          window.UIEngine?.renderControlsTable();
          window.UIEngine?.showToast(`Bound Joypad Button ${b}`);
          return activePads;
        }
      }
    }

    activePads.forEach((pad, idx) => {
      const prevBtns = prevPadButtons[idx] || [];
      const blockDpadMoveInEdit = (state.screen === 'edit' && !state.isPreviewingEdit && !players[idx]?.blockPickerOpen);
      const isPadBtnPressed = (btnIdx) => {
        if (blockDpadMoveInEdit && (btnIdx === 12 || btnIdx === 13 || btnIdx === 14 || btnIdx === 15)) return false;
        return !!(pad.buttons[btnIdx]?.pressed);
      };
      const justPressed = (btnIdx) => !!(isPadBtnPressed(btnIdx) && !prevBtns[btnIdx]);
      const dpadJustPressed = (btnIdx) => !!(pad.buttons[btnIdx]?.pressed && !prevBtns[btnIdx]);
      window.SoundEngine?.unlock?.();

      if (window.NameEntry && NameEntry.active()) {   // the name keyboard reads the pad itself: nothing behind it may react
        prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
        return;
      }

      if (isObjMenuBlockingWorld()) {
        if (idx === 0 && window.UIEngine?.handleJoypadInObjSelectionMenu) {
          window.UIEngine.handleJoypadInObjSelectionMenu(pad, prevBtns);
        }
        const nextState = pad.buttons.map(b => !!(b && b.pressed));
        nextState._stickX = pad.axes && typeof pad.axes[0] === 'number' ? pad.axes[0] : 0;
        nextState._stickY = pad.axes && typeof pad.axes[1] === 'number' ? pad.axes[1] : 0;
        nextState._rStickX = pad.axes && typeof pad.axes[2] === 'number' ? pad.axes[2] : 0;
        nextState._rStickY = pad.axes && typeof pad.axes[3] === 'number' ? pad.axes[3] : 0;
        prevPadButtons[idx] = nextState;
        return;
      }

      const studioNow = studioOnTop(), charNow = charMenuOnTop() || studioNow;
      if (studioNow) {
        const st = pad.buttons.map(b => !!(b && b.pressed));
        st._stickX = pad.axes[0] || 0; st._stickY = pad.axes[1] || 0; st._rStickX = pad.axes[2] || 0; st._rStickY = pad.axes[3] || 0;
        prevPadButtons[idx] = st;
        return;
      }

      const modalOpenNow = isAnyModalOpen();
      const rematchOpenNow = !!(state.matchEnded || state.matchSummaryOpen);
      const menuUiActive = (idx === 0) && !charNow && (state.screen === 'menu' || modalOpenNow || rematchOpenNow || !!state.showPerfMetrics);
      if (menuUiActive) {
        const firePadBtn = typeof state.controls?.fire?.padBtn === 'number' ? state.controls.fire.padBtn : 0;
        const usePadBtn = typeof state.controls?.useAction?.padBtn === 'number' ? state.controls.useAction.padBtn : null;
        const lx = pad.axes && typeof pad.axes[0] === 'number' ? pad.axes[0] : 0;
        const ly = pad.axes && typeof pad.axes[1] === 'number' ? pad.axes[1] : 0;
        const prevLx = (prevPadButtons[idx] && typeof prevPadButtons[idx]._stickX === 'number') ? prevPadButtons[idx]._stickX : 0;
        const prevLy = (prevPadButtons[idx] && typeof prevPadButtons[idx]._stickY === 'number') ? prevPadButtons[idx]._stickY : 0;

        const stickLeft = (lx < -0.55 && prevLx >= -0.55);
        const stickRight = (lx > 0.55 && prevLx <= 0.55);
        const stickUp = (ly < -0.55 && prevLy >= -0.55);
        const stickDown = (ly > 0.55 && prevLy <= 0.55);

        const dUp = justPressed(12) || stickUp;
        const dDown = justPressed(13) || stickDown;
        const dLeft = justPressed(14) || stickLeft;
        const dRight = justPressed(15) || stickRight;
        const btnConfirm = justPressed(0) || justPressed(firePadBtn) || (usePadBtn !== null && justPressed(usePadBtn));
        const btnCancel = justPressed(1); // PSX Circle button

        if (dUp || dDown || dLeft || dRight) {
          window.UIEngine?.navigateUiWithJoypad?.({ up: dUp, down: dDown, left: dLeft, right: dRight });
        }
        const rematchBtnEl = document.getElementById('btn-match-rematch');
        const rematchLocked = !!(rematchOpenNow && rematchBtnEl && rematchBtnEl.disabled);
        if (!rematchLocked) {
          if (btnConfirm) {
            window.UIEngine?.activateFocusedUiElement?.();
          } else if (btnCancel) {
            window.UIEngine?.cancelOrCloseActiveUi?.();
          }
        }

        // F3 / Select menu: Select closes it again; gameplay input (jump, fire, movement) is ignored while it is open
        const perfMenuOnly = !!state.showPerfMetrics && state.screen !== 'menu' && !modalOpenNow && !rematchOpenNow;
        if (perfMenuOnly && justPressed(8)) {
          window.UIEngine?.togglePerfMetrics?.();
        }
        if (state.screen === 'menu' || modalOpenNow || rematchOpenNow || perfMenuOnly) {
          const nextState = pad.buttons.map(b => !!(b && b.pressed));
          nextState._stickX = lx;
          nextState._stickY = ly;
          prevPadButtons[idx] = nextState;
          return;
        }
      }

      const player = players[idx];
      window.UIEngine?.setToastActor?.(player);
      if (charNow && idx === 0 && (state.showPerfMetrics || isAnyModalOpen())) { if (player) player.uiSuppressUntil = performance.now() + 250; }
      if (!player || state.screen === 'menu' || uiCaptured(player) || player.uiOpen || (player.uiSuppressUntil && performance.now() < player.uiSuppressUntil)) {   // a craft / shop / chest / properties screen owns every button
        const nextState = pad.buttons.map(b => !!(b && b.pressed));
        nextState._stickX = pad.axes && typeof pad.axes[0] === 'number' ? pad.axes[0] : 0;
        nextState._stickY = pad.axes && typeof pad.axes[1] === 'number' ? pad.axes[1] : 0;
        prevPadButtons[idx] = nextState;
        return;
      }
      if (player.jetpackActive && (justPressed(1) || pad.buttons[1]?.pressed)) {
        window.GameplayEngine?.cancelJetpackForPlayer?.(player);
      }


      if (!player.blockPickerTab) {
        player.blockPickerTab = window.UIEngine?.getTabForEditTileId
          ? window.UIEngine.getTabForEditTileId(player.editBlockType || state.editSelectedBlock || 'grass')
          : (window.TilesetEngine?.getDefaultTabId?.() || 'map');
      }
      const pickerTiles = window.UIEngine?.getEditTilesForTab
        ? window.UIEngine.getEditTilesForTab(player.blockPickerTab)
        : (window.UIEngine?.getAllEditSelectableTiles
            ? window.UIEngine.getAllEditSelectableTiles()
            : [
                ...Object.entries(GameConfig.BLOCK_DEFS || {}).map(([id, def]) => ({ id, label: def?.label || id })),
                { id: 'collect_apple', label: '🍎 Crisp Apple' },
                { id: 'collect_coin', label: '🪙 Gold Coin' }
              ]);
      const resolvedPickerTiles = (Array.isArray(pickerTiles) && pickerTiles.length > 0)
        ? pickerTiles
        : (window.UIEngine?.getAllEditSelectableTiles?.() || Object.entries(GameConfig.BLOCK_DEFS || {}).map(([id, def]) => ({ id, label: def?.label || id })));
      const blockKeys = resolvedPickerTiles.map(t => t.id);
      const eqItemForR3 = getEquippedItemForPlayer(player);
      const isObjCopyOrPasteEquipped = (
        state.screen === 'edit' &&
        !state.isPreviewingEdit &&
        (eqItemForR3?.id === 'edit_obj_copy' || eqItemForR3?.id === 'edit_obj_paste')
      );

      // Path Gun: add-point menu, R3 delete and Triangle menu are handled before the generic R3 / Triangle actions
      if (state.screen === 'edit' && !state.isPreviewingEdit && eqItemForR3?.id === 'edit_path_gun') {
        const GE = window.GameplayEngine;
        const storePadState = () => { prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed)); };
        if (GE?.isPathMenuOpenForPlayer?.(player)) {
          if (justPressed(2)) GE.addPathPointForPlayer(player, 'before');
          else if (justPressed(3)) GE.addPathPointForPlayer(player, 'after');
          else if (justPressed(0)) GE.deletePathPointForPlayer(player); // X deletes this point
          else if (justPressed(1) || justPressed(11)) GE.closePathMenuForPlayer(player);
          else if (justPressed(4)) GE.pathMenuCycleModel?.(player, -1);
          else if (justPressed(5)) GE.pathMenuCycleModel?.(player, 1);
          else if (justPressed(7)) GE.pathMenuAddAction?.(player);
          else if (justPressed(12)) GE.pathMenuTweakAction?.(player);
          else if (justPressed(6)) GE.pathMenuRemoveAction?.(player);
          storePadState();
          return;
        }
        if (justPressed(11)) {
          GE?.deletePathPointForPlayer?.(player);
          storePadState();
          return;
        }
        if (justPressed(3)) {
          GE?.openPathMenuForPlayer?.(player);
          storePadState();
          return;
        }
      }

      // Fishing Gun (like the Path Gun): R3 deletes a point, Triangle opens the region's properties, Circle cancels a drag
      if (state.screen === 'edit' && !state.isPreviewingEdit && eqItemForR3?.id === 'edit_fish_gun') {
        const FR = window.FishRegions, storeFish = () => { prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed)); };
        if (justPressed(11)) { FR?.action(player, 'delete'); storeFish(); return; }
        if (justPressed(3)) { FR?.action(player, 'props'); storeFish(); return; }
        if (justPressed(1)) { FR?.action(player, 'cancel'); storeFish(); return; }
      }

      if (isObjCopyOrPasteEquipped && justPressed(11) && !player.blockPickerOpen) {
        player.blockPickerOpen = false;
        window.SoundEngine?.playUseWeapon?.();
        const draftNow = window.GameplayEngine?.getCurrentCopyOrPasteSelectionDraft?.(player);
        window.UIEngine?.openObjSelectionMenu?.({
          player,
          toolId: eqItemForR3.id,
          hasCopiedSelection: !!(draftNow && Array.isArray(draftNow.blocks) && draftNow.blocks.length > 0),
          defaultActionFocus: (draftNow && Array.isArray(draftNow.blocks) && draftNow.blocks.length > 0) ? 'new' : 'list'
        });
        prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
        return;
      }

      if (state.screen === 'edit' && !state.isPreviewingEdit && blockKeys.length > 0) {
        if (typeof player.blockPickerIndex !== 'number') {
          const curTileId = player.editBlockType || state.editSelectedBlock || 'grass';
          player.blockPickerIndex = Math.max(0, blockKeys.indexOf(curTileId));
        }
        if (justPressed(11)) {
          player.blockPickerOpen = !player.blockPickerOpen;
          if (player.blockPickerOpen) {
            const curTileId = player.editBlockType || state.editSelectedBlock || 'grass';
            const tabForCur = window.UIEngine?.getTabForEditTileId?.(curTileId) || player.blockPickerTab || 'map';
            player.blockPickerTab = tabForCur;
            const tabTiles = window.UIEngine?.getEditTilesForTab?.(tabForCur) || pickerTiles;
            const foundIdx = tabTiles.map(t => t.id).indexOf(curTileId);
            player.blockPickerIndex = foundIdx >= 0 ? foundIdx : 0;
          } else {
            player._lastPickerNavMs = 0;
            window.UIEngine?.disposeTilePreviewRenderer?.(state.playerCount === 1 && idx === 0 ? 'solo' : `p${idx}`);
          }
          window.SoundEngine?.playUseWeapon?.();
          window.UIEngine?.updateSplitScreenOverlays(true);
          prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
          return;
        }
        if (player.blockPickerOpen) {
          const rxStick = (pad && pad.axes && typeof pad.axes[2] === 'number') ? pad.axes[2] : 0;
          const ryStick = (pad && pad.axes && typeof pad.axes[3] === 'number') ? pad.axes[3] : 0;
          if (Math.abs(rxStick) > 0.14 || Math.abs(ryStick) > 0.14) {
            window.UIEngine?.rotateActiveTilePreviewsByStick?.(rxStick, ryStick);
          }
          const tabsList = window.UIEngine?.EDIT_TILE_TABS || [{ id: 'map', label: 'Map' }];
          const curTabIdx = Math.max(0, tabsList.findIndex(t => t.id === player.blockPickerTab));
          if (justPressed(4)) {
            player.blockPickerTab = tabsList[(curTabIdx - 1 + tabsList.length) % tabsList.length].id;
            player.blockPickerIndex = 0;
            window.SoundEngine?.playWalk?.();
            window.UIEngine?.updateSplitScreenOverlays(true);
            prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
            return;
          }
          if (justPressed(5)) {
            player.blockPickerTab = tabsList[(curTabIdx + 1) % tabsList.length].id;
            player.blockPickerIndex = 0;
            window.SoundEngine?.playWalk?.();
            window.UIEngine?.updateSplitScreenOverlays(true);
            prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
            return;
          }
          if (justPressed(1)) {
            player.blockPickerOpen = false;
            window.SoundEngine?.playUseWeapon?.();
            window.UIEngine?.updateSplitScreenOverlays(true);
            prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
            return;
          }
          const pickerCols = (typeof window.UIEngine?.getTilePickerColumns === 'function')
            ? window.UIEngine.getTilePickerColumns()
            : 3;
          let delta = 0;
          if (justPressed(14)) delta = -1; // Left
          else if (justPressed(15)) delta = 1; // Right
          else if (justPressed(12)) delta = -pickerCols; // Up row
          else if (justPressed(13)) delta = pickerCols; // Down row
          else {
            const lx = pad.axes[0] || 0;
            const ly = pad.axes[1] || 0;
            const nowMs = performance.now();
            if ((Math.abs(lx) > 0.65 || Math.abs(ly) > 0.65) && (!player._lastPickerNavMs || nowMs - player._lastPickerNavMs > 190)) {
              player._lastPickerNavMs = nowMs;
              if (Math.abs(lx) >= Math.abs(ly)) delta = lx < 0 ? -1 : 1;
              else delta = ly < 0 ? -pickerCols : pickerCols;
            }
          }
          if (delta !== 0) {
            player.blockPickerIndex = (player.blockPickerIndex + delta + blockKeys.length * 4) % blockKeys.length;
            window.SoundEngine?.playWalk?.();
            window.UIEngine?.updateSplitScreenOverlays(true);
          }
          if (justPressed(0) || justPressed(2)) {
            const chosenTile = pickerTiles[player.blockPickerIndex] || pickerTiles[0];
            const chosenId = chosenTile?.id || blockKeys[0];
            const chosenLabel = chosenTile?.label || GameConfig.BLOCK_DEFS[chosenId]?.label || chosenId;
            player.editBlockType = chosenId;
            if (idx === 0) {
              state.editSelectedBlock = chosenId;
              window.UIEngine?.renderEditPalette?.();
            }
            player.blockPickerOpen = false;
            player.jumpLockedByTileSelect = true;
            window.SoundEngine?.playCollectCoin?.();
            window.UIEngine?.showToast(`P${idx + 1} selected tile: ${chosenLabel}`);
            window.UIEngine?.updateSplitScreenOverlays(true);
          }
          prevPadButtons[idx] = pad.buttons.map(b => !!(b && b.pressed));
          return;
        }
      }

      const eqItem = getEquippedItemForPlayer(player);
      const isSniper = eqItem?.id === 'sniper';
      const isCloneWand = eqItem?.id === 'clone';
      if (justPressed(1)) {
        if (state.screen === 'edit' && !state.isPreviewingEdit && (
          eqItem?.id === 'edit_block_gun' ||
          eqItem?.id === 'edit_special_block_gun' ||
          eqItem?.id === 'edit_mass_block_gun' ||
          eqItem?.id === 'edit_obj_make' ||
          eqItem?.id === 'edit_obj_break' ||
          eqItem?.id === 'edit_obj_copy' ||
          eqItem?.id === 'edit_obj_paste' ||
          eqItem?.id === 'edit_path_gun' ||
          eqItem?.id === 'edit_fish_gun'
        )) {
          // Handled in edit mode tool block below
        } else if ((eqItem?.id === 'edit_drag_gun' || eqItem?.id === 'edit_special_drag_gun') && window.GameplayEngine?.hasActiveEditDragForPlayer?.(player)) {
          window.GameplayEngine.resetEditDragForPlayer(player);
        } else if (player.tripWireAnchor && window.GameplayEngine?.cancelTripWireForPlayer?.(player)) {
          // Canceled pending Trip Wire anchor
        } else if (player.activeTeleportTile && (player.teleportCooldown || 0) <= 0 && !player.teleportState) {
          if (['teleportA', 'teleportB', 'teleportC', 'teleportD', 'teleportE'].includes(player.activeTeleportTile.type)) {
            player.suppressJumpOnTeleport = true;
          }
          window.GameplayEngine?.triggerPlayerTeleport?.(player);
        } else if (isSniper) {
          GameplayEngine.toggleSniperZoom(player);
        } else if (isCloneWand) {
          window.GameplayEngine?.togglePlayerDisguise?.(player);
        } else if (!window.Moves?.dodge(player)) {
          window.GameplayEngine?.performPriorityAction?.(player);
        }
      } else if (justPressed(state.controls.climb?.padBtn)) {
        if (!window.Moves?.dodge(player)) window.GameplayEngine?.performPriorityAction?.(player);
      }
      const l3Btn = 10;
      const r3Btn = 11;
      const crouchBindingBtn = state.controls.crouch?.padBtn;
      if (justPressed(l3Btn)) {
        window.GameplayEngine?.startSprintForPlayer?.(player);
      } else if (crouchBindingBtn === l3Btn && justPressed(crouchBindingBtn)) {
        window.GameplayEngine?.startSprintForPlayer?.(player);
      }
      if (justPressed(r3Btn)) {
        toggleCrouchMode(player);
      } else if (typeof crouchBindingBtn === 'number' && crouchBindingBtn !== l3Btn && justPressed(crouchBindingBtn)) {
        toggleCrouchMode(player);
      }
      // L1/R1 handled below with edit-mode gun overrides
      const useBtnIdx = state.controls?.useAction?.padBtn;
      const squareBtnIdx = 2;
      const isSquareHeld = !!(pad.buttons[squareBtnIdx] && pad.buttons[squareBtnIdx].pressed);
      const wasSquareHeld = !!prevPadButtons[idx]?.[squareBtnIdx];
      // While driving, Square is the accelerator - it must not charge a boomerang or raise a shield.
      const isUseHeld = !player.drivingCarId && !!(
        (typeof useBtnIdx === 'number' && pad.buttons[useBtnIdx]?.pressed) ||
        isSquareHeld
      );
      const wasUseHeld = !player.drivingCarId && !!(
        (typeof useBtnIdx === 'number' && prevPadButtons[idx]?.[useBtnIdx]) ||
        wasSquareHeld
      );
      const eqNowId = getEquippedItemForPlayer(player)?.id;
      if (eqNowId === 'boomerang') {
        if (isUseHeld && !wasUseHeld) {
          window.GameplayEngine?.setBoomerangFireHeld?.(player, true);
        } else if (!isUseHeld && wasUseHeld) {
          window.GameplayEngine?.setBoomerangFireHeld?.(player, false);
        }
      }
      if (eqNowId === 'shield' && !player.drivingCarId) {
        player.shieldSquareHeld = isSquareHeld;
        if (isSquareHeld) {
          player.shieldActive = true;
          window.GameplayEngine?.syncShieldVisual?.(player);
        } else if (wasSquareHeld && !isSquareHeld) {
          player.shieldActive = false;
          window.GameplayEngine?.syncShieldVisual?.(player);
        }
      } else if (player.shieldSquareHeld) {
        player.shieldSquareHeld = false;
        player.shieldActive = false;
        window.GameplayEngine?.syncShieldVisual?.(player);
      }
      const l1Btn = typeof state.controls.prevItem?.padBtn === 'number' ? state.controls.prevItem.padBtn : 4;
      const r1Btn = typeof state.controls.nextItem?.padBtn === 'number' ? state.controls.nextItem.padBtn : 5;
      // L1 = horn and R1 = headlights while driving, so they must not cycle weapons
      if (!player.drivingCarId) {
        if (justPressed(l1Btn) || (l1Btn !== 4 && justPressed(4))) cycleEquippedItem(player, -1);
        if (justPressed(r1Btn) || (r1Btn !== 5 && justPressed(5))) cycleEquippedItem(player, 1);
      }

      const isEditModeNow = (state.screen === 'edit' && !state.isPreviewingEdit);
      let suppressPlaceActionForEditGun = !!(isEditModeNow && eqItem && (eqItem.editOnly || String(eqItem.id || '').startsWith('edit_')));
      if (isEditModeNow && eqItem) {
        if (eqItem.id === 'edit_block_gun') {
          if (justPressed(3)) {
            window.GameplayEngine?.deleteSelectedOrAimedBlock?.(player);
          } else if (justPressed(1)) {
            window.GameplayEngine?.toggleEditGunDragForPlayer?.(player, 'block');
          } else if (dpadJustPressed(14)) {
            window.GameplayEngine?.rotateAimedBlockForPlayer?.(player, -15);
          } else if (dpadJustPressed(15)) {
            window.GameplayEngine?.rotateAimedBlockForPlayer?.(player, 15);
          } else if (dpadJustPressed(12)) {
            window.GameplayEngine?.scaleAimedBlockForPlayer?.(player, 0.2);
          } else if (dpadJustPressed(13)) {
            window.GameplayEngine?.scaleAimedBlockForPlayer?.(player, -0.2);
          } else if (justPressed(7)) {
            window.GameplayEngine?.replaceAimedSingleBlock?.(player);
          }
        } else if (eqItem.id === 'edit_special_block_gun') {
          if (justPressed(3)) {
            window.GameplayEngine?.deleteAimedSpecialObject?.(player);
          } else if (justPressed(1)) {
            window.GameplayEngine?.toggleEditGunDragForPlayer?.(player, 'special');
          } else if (dpadJustPressed(14)) {
            window.GameplayEngine?.handleSpecialEditGunAction?.(player, 'edit_special_rotate_gun', -15, 0);
          } else if (dpadJustPressed(15)) {
            window.GameplayEngine?.handleSpecialEditGunAction?.(player, 'edit_special_rotate_gun', 15, 0);
          } else if (dpadJustPressed(12)) {
            window.GameplayEngine?.handleSpecialEditGunAction?.(player, 'edit_special_scale_gun', 0, 0.2);
          } else if (dpadJustPressed(13)) {
            window.GameplayEngine?.handleSpecialEditGunAction?.(player, 'edit_special_scale_gun', 0, -0.2);
          } else if (justPressed(7)) {
            window.GameplayEngine?.handleSpecialEditGunAction?.(player, 'edit_special_replace_gun', 0, 0);
          }
        } else if (eqItem.id === 'edit_mass_block_gun') {
          if (justPressed(1)) {
            window.GameplayEngine?.fillConnectedEmptyForPlayer?.(player);
          } else if (justPressed(3)) {
            window.GameplayEngine?.massDeleteConnectedForPlayer?.(player);
          } else if (justPressed(7)) {
            window.GameplayEngine?.massSelectTileForPlayer?.(player);
          }
        } else if (eqItem.id === 'edit_path_gun') {
          if (justPressed(1)) {
            window.GameplayEngine?.cancelPathDragForPlayer?.(player);
          } else if (dpadJustPressed(12)) {
            if (!window.GameplayEngine?.adjustPathHandleForPlayer?.(player, 'up')) window.GameplayEngine?.nudgePathDragForPlayer?.(player, 1);
          } else if (dpadJustPressed(13)) {
            if (!window.GameplayEngine?.adjustPathHandleForPlayer?.(player, 'down')) window.GameplayEngine?.nudgePathDragForPlayer?.(player, -1);
          } else if (dpadJustPressed(14)) {
            window.GameplayEngine?.adjustPathHandleForPlayer?.(player, 'left');
          } else if (dpadJustPressed(15)) {
            window.GameplayEngine?.adjustPathHandleForPlayer?.(player, 'right');
          }
        } else if (eqItem.id === 'edit_obj_make' || eqItem.id === 'edit_obj_break' || eqItem.id === 'edit_obj_copy' || eqItem.id === 'edit_obj_paste') {
          if (justPressed(3)) {
            window.GameplayEngine?.commitObjBuilderForPlayer?.(player, eqItem.id);
          } else if (justPressed(1)) {
            if (eqItem.id === 'edit_obj_paste') {
              window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
              window.GameplayEngine?.clearSelectedMultiObjectForPlayer?.(player);
              window.SoundEngine?.playUseWeapon?.();
              window.UIEngine?.showToast?.('Cleared multiObject and hid Obj Paste shadow box');
            } else {
              if (eqItem.id === 'edit_obj_copy') {
                window.GameplayEngine?.clearPendingCopiedObjectDraft?.();
              }
              window.GameplayEngine?.resetObjBuilderForPlayer?.(player, false);
            }
          } else if (dpadJustPressed(12)) {
            window.GameplayEngine?.adjustObjBuilderHeightForPlayer?.(player, 1);
          } else if (dpadJustPressed(13)) {
            window.GameplayEngine?.adjustObjBuilderHeightForPlayer?.(player, -1);
          } else if (dpadJustPressed(14)) {
            window.GameplayEngine?.adjustObjBuilderLateralForPlayer?.(player, -1);
          } else if (dpadJustPressed(15)) {
            window.GameplayEngine?.adjustObjBuilderLateralForPlayer?.(player, 1);
          }
        }
      }

      if (justPressed(state.controls.useAction.padBtn)) {
        if (state.screen === 'edit' && !state.isPreviewingEdit && ((eqItem?.id === 'edit_drag_gun' || eqItem?.id === 'edit_special_drag_gun') && player.id === 0)) {
          updateRaycastTarget(null);
        }
        performPrimaryAction(player);
      }
      if (!suppressPlaceActionForEditGun && !player.drivingCarId && justPressed(state.controls.placeItem.padBtn)) {
        performPlaceAction(player, true);
      }
      if (isSniper && player.sniperZoomActive) {
        const zoomRate = 45;
        if (pad.buttons[6]?.pressed) {
          player.sniperZoomPct = Math.max(5, (player.sniperZoomPct || 20) - zoomRate * dt);
          window.UIEngine?.updateSplitScreenOverlays(true);
        }
        if (pad.buttons[7]?.pressed) {
          player.sniperZoomPct = Math.min(80, (player.sniperZoomPct || 20) + zoomRate * dt);
          window.UIEngine?.updateSplitScreenOverlays(true);
        }
      } else {
        if (justPressed(state.controls.kickBlock.padBtn)) performKickBlock(player);
        const eqForR2 = getEquippedItemForPlayer(player);
        const fluteOut = window.WeaponEngine?.get?.(eqForR2?.id)?.type === 'flute';   // R2 plays the flute
        if (!fluteOut && !window.Fuel?.capturesR2(player) && justPressed(state.controls.pickupDrop.padBtn)) performPickupOrDropBlock(player);
      }
      if (idx === 0 && justPressed(state.controls.cameraMode.padBtn)) window.UIEngine?.cycleCameraMode();
      // (R3 is crouch; Start above now cycles the screen modes too)
      // D-pad up: taunt emote
      if (idx === 0 && state.screen !== 'menu' && !state.showPerfMetrics && !isAnyModalOpen() && justPressed(12) && players[0]) {
        window.CharRig?.startEmote?.(players[0], 'taunt');
      }

      // Joypad Select (button 8): toggle F3 HUD menu bar and focus first menu button (e.g. World / Group)
      if (idx === 0 && justPressed(8)) {
        window.UIEngine?.togglePerfMetrics?.();
        if (state.showPerfMetrics) {
          window.UIEngine?.focusFirstHudMenuButton?.();
        }
      }

      // Joypad navigation when F3 HUD menu is open or a modal (such as World / Group -> Resize Map) is open
      const f3MenuOpen = !!state.showPerfMetrics;
      const modalCurrentlyOpen = isAnyModalOpen();
      if (idx === 0 && (f3MenuOpen || modalCurrentlyOpen)) {
        const dUp = justPressed(12);
        const dDown = justPressed(13);
        const dLeft = justPressed(14);
        const dRight = justPressed(15);
        const btnConfirm = justPressed(0);
        const btnBack = justPressed(1);

        if (dUp || dDown || dLeft || dRight) {
          window.UIEngine?.navigateUiWithJoypad?.({
            up: dUp,
            down: dDown,
            left: dLeft,
            right: dRight
          });
        }
        if (btnConfirm) {
          window.UIEngine?.activateFocusedUiElement?.();
        } else if (btnBack && modalCurrentlyOpen) {
          window.UIEngine?.closeTopModal?.();
        }
      }

      // Right analogue stick camera movement (slower when zoomed in with scope gun)
      const look = window.Sticks ? Sticks.read(pad, 'right') : { x: shapeStickAxis(pad.axes[2], 0.14), y: shapeStickAxis(pad.axes[3], 0.14) };
      const lookX = look.x;
      const lookY = look.y;
      if ((lookX !== 0 || lookY !== 0) && !player.castInputActive && !(player.sw && player.sw.ball && player.sw.ball.phase === 'aim')) {
        const item = getEquippedItemForPlayer(player);
        const isZoomed = !!(player.sniperZoomActive && item?.id === 'sniper');
        const zoomPct = Math.max(5, Math.min(80, player.sniperZoomPct || 20));
        const zoomSpeedScale = isZoomed ? Math.max(0.18, 0.45 * (1 - zoomPct / 120)) : 1.0;
        const turnSpeed = 2.6 * zoomSpeedScale;
        const pitchSpeed = 2.0 * zoomSpeedScale;
        if (state.cameraMode === 'fps' || isZoomed) {
          player.yaw -= lookX * turnSpeed * dt;
          player.pitch = Math.max(-1.38, Math.min(1.38, player.pitch - lookY * pitchSpeed * dt));
        } else if (item && THROWABLE_BOMB_IDS.has(item.id)) {
          player.yaw -= lookX * turnSpeed * dt;
          player.throwPitch = Math.max(0.05, Math.min(1.2, player.throwPitch - lookY * 1.4 * dt));
        } else {
          player.orbitYaw -= lookX * turnSpeed * dt;
          player.orbitPitch = Math.max(0.12, Math.min(1.38, player.orbitPitch + lookY * pitchSpeed * dt));
        }
      }

      const nextButtonsState = pad.buttons.map(b => !!(b && b.pressed));
      nextButtonsState._stickX = pad.axes && typeof pad.axes[0] === 'number' ? pad.axes[0] : 0;
      nextButtonsState._stickY = pad.axes && typeof pad.axes[1] === 'number' ? pad.axes[1] : 0;
      prevPadButtons[idx] = nextButtonsState;
    });
    window.UIEngine?.setToastActor?.(null);

    return gamePads(activePads);
  }

  const mouseDragState = {
    activeButton: null,
    startX: 0,
    startY: 0,
    moved: false
  };

  function getMouseGroundOrAimedPlacePos(e) {
    updateRaycastTarget(e);
    const aimedPlace = getAimedPlacePosition();
    if (aimedPlace) return aimedPlace;
    const cam = (typeof camera !== 'undefined' && camera) ? camera : window.WorldEngine?.camera;
    if (!cam || typeof THREE === 'undefined') return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1);
    const hitPt = new THREE.Vector3();
    if (rc.ray.intersectPlane(groundPlane, hitPt)) {
      return {
        x: Math.round(hitPt.x),
        y: 1,
        z: Math.round(hitPt.z)
      };
    }
    return null;
  }

  canvas.addEventListener('contextmenu', e => {
    if (state.cameraMode === 'mouse' || state.screen === 'edit') {
      e.preventDefault();
    }
  }, true);

  window.addEventListener('mousedown', e => {
    console.log('mouse mode mousedown');
    if (state.screen === 'menu' || isAnyModalOpen()) return;
    if (state.cameraMode !== 'mouse') return;
    const tgt = e.target;
    if (isObjMenuBlockingWorld()) return;
    if (tgt && tgt !== canvas && tgt.closest && tgt.closest('button, input, select, textarea, label, [role="button"], #edit-palette, #obj-selection-overlay, .modal-card')) {
      return;
    }
    window.SoundEngine?.unlock?.();
    if (typeof e.clientX === 'number') {
      lastPointerClientX = e.clientX;
      lastPointerClientY = e.clientY;
    }
    if (e.button === 2) e.preventDefault();
    e.stopImmediatePropagation();
    canvas.focus();
    updateRaycastTarget(e);
    if (e.button === 0 || e.button === 2) {
      mouseDragState.activeButton = e.button;
      mouseDragState.startX = e.clientX;
      mouseDragState.startY = e.clientY;
      mouseDragState.moved = false;
    }
  }, true);

  window.addEventListener('mousemove', e => {
    console.log('mouse mode move');
    if (state.cameraMode !== 'mouse') return;
    if (mouseDragState.activeButton === null) {
      updateRaycastTarget(e);
      return;
    }
    const dx = e.clientX - mouseDragState.startX;
    const dy = e.clientY - mouseDragState.startY;
    if (Math.hypot(dx, dy) > 3) {
      mouseDragState.moved = true;
    }
    if (!mouseDragState.moved) return;
    mouseDragState.startX = e.clientX;
    mouseDragState.startY = e.clientY;
    if (mouseDragState.activeButton === 2) {
      // Right mouse down and drag: rotate camera around pivot
      window.GameplayEngine?.rotateMouseModeCamera?.(dx, dy);
      window.GameplayEngine?.updateMouseModeFrame?.();
    } else if (mouseDragState.activeButton === 0) {
      // Left mouse down and drag: pan camera & pivot
      window.GameplayEngine?.panMouseModeCamera?.(dx, dy);
      window.GameplayEngine?.updateMouseModeFrame?.();
    }
  }, true);

  window.addEventListener('mouseup', e => {
    if (state.cameraMode !== 'mouse' || mouseDragState.activeButton !== e.button) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const wasDrag = mouseDragState.moved;
    const btn = mouseDragState.activeButton;
    mouseDragState.activeButton = null;
    mouseDragState.moved = false;
    if (wasDrag) return;
    const p1 = (typeof players !== 'undefined' && Array.isArray(players) && players[0])
      ? players[0]
      : (Array.isArray(window.players) ? window.players[0] : null);
    if (!p1) return;
    updateRaycastTarget(e);
    if (btn === 0) {
      const eqMouse = getEquippedItemForPlayer(p1);
      if (state.cameraMode === 'mouse' && (eqMouse?.id === 'edit_drag_gun' || eqMouse?.id === 'edit_special_drag_gun')) {
        performPrimaryAction(p1);
        window.WorldEngine?.rebuildDirtyBatches?.();
      } else if (state.screen === 'edit' && !state.isPreviewingEdit && state.cameraMode === 'mouse') {
        const placePos = getMouseGroundOrAimedPlacePos(e) || getAimedBlock() || {
          x: Math.round(p1.pos?.x || 0),
          y: 1,
          z: Math.round(p1.pos?.z || 0)
        };
        if (placePos) {
          window.GameplayEngine?.placeSelectedEditItemAt?.(p1, placePos);
          window.WorldEngine?.rebuildDirtyBatches?.();
        }
      } else if (state.cameraMode === 'mouse') {
        const placePos = getMouseGroundOrAimedPlacePos(e);
        if (placePos) {
          window.GameplayEngine?.placeSelectedEditItemAt?.(p1, placePos);
          window.WorldEngine?.rebuildDirtyBatches?.();
        }
      }
    } else if (btn === 2 && state.cameraMode === 'mouse') {
      const aimedBlock = getAimedBlock();
      if (aimedBlock) {
        window.GameplayEngine?.removeBlockAtCoords?.(p1, aimedBlock.x, aimedBlock.y, aimedBlock.z);
        window.WorldEngine?.rebuildDirtyBatches?.();
      }
    }
  }, true);

  canvas.addEventListener('wheel', e => {
    if (state.screen === 'menu' || state.cameraMode !== 'mouse') return;
    window.GameplayEngine?.adjustMouseModeZoom?.(e.deltaY);
    window.GameplayEngine?.updateMouseModeFrame?.();
  }, { passive: true });

  return {
    resetPadEdgeState,
    keysDown,
    setListeningBinding,
    getListeningBinding,
    isAnyModalOpen,
    uiCaptured,
    isPointerLocked,
    requestCanvasPointerLock,
    updateRaycastTarget,
    computePlayerViewportHighlight,
    getAimedBlockForPlayer,
    frontTile,
    isFrontMode,
    getAimedPointForPlayer,
    getAimedPlacePositionForPlayer,
    getAimedBlock,
    getAimedIntersection,
    getAimedPlacePosition,
    shapeStickAxis,
    pollJoypads,
    currentPads,
    rawFramePads,
    setTouchMoveVector,
    setTouchLookVector,
    addTouchLookDelta,
    consumeTouchLookDelta,
    setTouchActionHeld,
    getTouchState
  };
})();

    window.addEventListener('keydown', (e) => {
      const players = window.WorldEngine?.players || [];
      const p1 = players[0];
      if (!p1 || !p1.blockPickerOpen || state.screen !== 'edit' || state.isPreviewingEdit || document.querySelector('#cs-root.open, #cm15')) return;
      const pickerTiles = window.UIEngine?.getEditTilesForTab?.(p1.blockPickerTab) || [];
      if (!pickerTiles.length) return;
      const cols = (typeof window.UIEngine?.getTilePickerColumns === 'function')
        ? window.UIEngine.getTilePickerColumns()
        : 3;
      const curIdx = typeof p1.blockPickerIndex === 'number' ? p1.blockPickerIndex : 0;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        p1.blockPickerIndex = (curIdx + 1) % pickerTiles.length;
        window.UIEngine?.updateSplitScreenOverlays?.(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        p1.blockPickerIndex = (curIdx - 1 + pickerTiles.length) % pickerTiles.length;
        window.UIEngine?.updateSplitScreenOverlays?.(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        p1.blockPickerIndex = (curIdx + cols) % pickerTiles.length;
        window.UIEngine?.updateSplitScreenOverlays?.(true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        p1.blockPickerIndex = (curIdx - cols + pickerTiles.length * cols) % pickerTiles.length;
        window.UIEngine?.updateSplitScreenOverlays?.(true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = pickerTiles[p1.blockPickerIndex] || pickerTiles[0];
        if (chosen) {
          p1.editBlockType = chosen.id;
          state.editSelectedBlock = chosen.id;
          p1.blockPickerOpen = false;
          window.UIEngine?.renderEditPalette?.();
          window.UIEngine?.updateSplitScreenOverlays?.(true);
          window.UIEngine?.showToast?.(`Selected Tile: ${chosen.label || chosen.id}`);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        p1.blockPickerOpen = false;
        window.UIEngine?.updateSplitScreenOverlays?.(true);
      }
    });
