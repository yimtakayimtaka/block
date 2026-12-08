'use strict';

window.addEventListener('resize', () => {
  window.WorldEngine?.renderer?.setSize?.(window.innerWidth, window.innerHeight);
  window.UIEngine?.updateSplitScreenOverlays?.(true);
});

let lastTime = performance.now();
let hudSyncTimer = 0;
let fpsSmooth = 60;

function animate(now) {
  requestAnimationFrame(animate);
  const rawMs = now - lastTime;
  const dt = Math.min(0.05, rawMs / 1000);
  lastTime = now;

  if (rawMs > 0) {
    const instFps = 1000 / rawMs;
    fpsSmooth += (instFps - fpsSmooth) * 0.12;
  }

  const state = StateStore.state;
  const players = WorldEngine.players;

  if (state.screen === 'menu') {
    InputEngine.pollJoypads(dt);
    const t = now * 0.00025;
    WorldEngine.camera.position.set(Math.cos(t) * 28, 18, Math.sin(t) * 28);
    WorldEngine.camera.lookAt(0, 1, 0);
    WorldEngine.renderer.setScissorTest(false);
    WorldEngine.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    WorldEngine.renderer.render(WorldEngine.scene, WorldEngine.camera);
    return;
  }

  const activePads = InputEngine.pollJoypads(dt);

  if (state.matchEnded || state.matchSummaryOpen) {
    UIEngine.renderScene();
    return;
  }

  if (!state.matchEnded && !state.matchSummaryOpen) {
    GameplayEngine.updateMatchTimer(dt);
    GameplayEngine.updateMovingBlocks(dt);
    const isSplitScreen = (state.screen !== 'menu' && state.playerCount > 1 && state.localLayout === 'split');
    const initialRoom = LevelEngine.getCurrentRoomName?.() || 'frontier';
    if (isSplitScreen && players.length > 1) {
      const playersByRoom = new Map();
      for (const p of players) {
        if (!p) continue;
        const pRoom = p.roomName || 'frontier';
        if (!playersByRoom.has(pRoom)) playersByRoom.set(pRoom, []);
        playersByRoom.get(pRoom).push(p);
      }
      for (const [roomName, roomPlayers] of playersByRoom.entries()) {
        if ((LevelEngine.getCurrentRoomName?.() || 'frontier') !== roomName) {
          LevelEngine.saveCurrentRoomSnapshot?.(LevelEngine.getCurrentRoomName?.());
          LevelEngine.applyRoomSnapshotToScene?.(roomName);
        }
        for (const p of roomPlayers) {
          GameplayEngine.updatePlayerPhysics(p, dt, activePads);
        }
      }
      if ((LevelEngine.getCurrentRoomName?.() || 'frontier') !== initialRoom) {
        LevelEngine.saveCurrentRoomSnapshot?.(LevelEngine.getCurrentRoomName?.());
        LevelEngine.applyRoomSnapshotToScene?.(initialRoom);
      }
    } else {
      for (const p of players) {
        GameplayEngine.updatePlayerPhysics(p, dt, activePads);
      }
    }
    UIEngine.setToastActor?.(null);
    GameplayEngine.updateWorldEntities(dt);
    GameplayEngine.updateBombsAndExplosions(dt);
  }

  WorldEngine.rebuildDirtyBatches();

  hudSyncTimer += dt;
  if (hudSyncTimer > 0.14) {
    hudSyncTimer = 0;
    UIEngine.updateHudStats();
    UIEngine.updateClimbBanner();
    UIEngine.updatePerfMetricsOverlay(fpsSmooth, rawMs);
  }

  UIEngine.renderScene();
}

(async function bootstrapGame() {
  await GameConfig.loadExternalData();
  window.TilesetEngine?.ensureLoaded?.();
  StateStore.syncLoadedDefaults();
  UIEngine.bindUIEvents();
  LevelEngine.buildPresetWorld('frontier');
  UIEngine.updateMenuSummary();
  UIEngine.updateMenuBadgeCanvas();
  UIEngine.focusDefaultMenuButton?.();
  requestAnimationFrame(animate);
})();
