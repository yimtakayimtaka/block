'use strict';

window.addEventListener('resize', () => {
  WorldEngine.renderer.setSize(window.innerWidth, window.innerHeight);
  UIEngine.updateSplitScreenOverlays(true);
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
    const t = now * 0.00025;
    WorldEngine.camera.position.set(Math.cos(t) * 28, 18, Math.sin(t) * 28);
    WorldEngine.camera.lookAt(0, 1, 0);
    WorldEngine.renderer.setScissorTest(false);
    WorldEngine.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    WorldEngine.renderer.render(WorldEngine.scene, WorldEngine.camera);
    return;
  }

  const activePads = InputEngine.pollJoypads(dt);

  if (!state.matchEnded && !state.matchSummaryOpen) {
    GameplayEngine.updateMatchTimer(dt);
    GameplayEngine.updateMovingBlocks(dt);
    for (const p of players) {
      GameplayEngine.updatePlayerPhysics(p, dt, activePads);
    }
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
  StateStore.syncLoadedDefaults();
  UIEngine.bindUIEvents();
  LevelEngine.buildPresetWorld('frontier');
  UIEngine.updateMenuSummary();
  UIEngine.updateMenuBadgeCanvas();
  requestAnimationFrame(animate);
})();
