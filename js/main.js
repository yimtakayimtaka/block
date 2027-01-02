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
  if (window.VRView && VRView.presenting()) return;   // the headset drives the loop while VR is running
  stepFrame(now);
}

function stepFrame(now) {
  const PS = window.PerfStats;
  if (PS) PS.begin();
  const dtBench = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  try { window.BenchmarkEngine?.update?.(dtBench, now); window.ModeEngine?.update?.(dtBench); } catch (e) { console.warn(e); }
  frameBody(now);
  if (PS) PS.end(now);
}

function frameBody(now) {
  const rawMs = now - lastTime;
  const dt = Math.max(0, Math.min(0.05, rawMs / 1000));   // the first headset frame can be stamped slightly early
  lastTime = now;

  // the Level Painter covers the whole screen: no need to simulate or draw the 3D game underneath (it made the tool crawl)
  if (window.LevelPaint && LevelPaint.isOpen()) return;
  if (window.MusicEditor && MusicEditor.isOpen()) return;   // the composer covers the screen too
  if (window.Cooking && Cooking.active()) return;           // and so does the kitchen
  if (window.Washing && Washing.active()) return;           // and the washing up
  if (window.Minis && Minis.own()) { Minis.frame(dt); return; }   // these mini games draw their own view

  if (rawMs > 0) {
    const instFps = 1000 / rawMs;
    fpsSmooth += (instFps - fpsSmooth) * 0.12;
  }

  const state = StateStore.state;
  const players = WorldEngine.players;

  // timeline scenes: the editor owns the whole frame; a playing scene may pause the world and draws through its own camera
  if (window.SceneEditor && SceneEditor.isOpen() && !(window.CutScenes && CutScenes.active())) { SceneEditor.frame(dt); return; }
  // party screens freeze the world (briefing fly-round, countdown, pause, scores)
  if (window.Party && Party.frame()) return;
  if (window.CutScenes && CutScenes.current) {
    if (state.screen === 'menu') CutScenes.stop();
    else if (!CutScenes.frame(dt)) {
      if (CutScenes.current) { InputEngine.pollJoypads(dt); WorldEngine.rebuildDirtyBatches(); CutScenes.render(); return; }
    }
  }

  if (state.screen === 'menu') {
    window.Jobs?.tick(dt);   // gives the job up
    window.Minis?.tick(dt);
    InputEngine.pollJoypads(dt);
    const t = now * 0.00025;
    WorldEngine.camera.position.set(Math.cos(t) * 28, 18, Math.sin(t) * 28);
    WorldEngine.camera.lookAt(0, 1, 0);
    WorldEngine.rebuildDirtyBatches();
    WorldEngine.showOnlyContext(LevelEngine.activatePrimaryLevel());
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
    if (!window.CutScenes?.current) GameplayEngine.updateMatchTimer(dt);

    // Group players by the level they are in. Only levels that currently have players are
    // simulated; empty levels stay frozen exactly as they were left.
    const playersByLevel = new Map();
    for (const p of players) {
      if (!p) continue;
      const ctx = WorldEngine.getPlayerContext(p);
      if (!playersByLevel.has(ctx)) playersByLevel.set(ctx, []);
      playersByLevel.get(ctx).push(p);
    }

    window.ViewModes?.tick(dt);

    for (const [ctx, levelPlayers] of playersByLevel.entries()) {
      // Activating the level rebinds blocks, entities and the scene group, and narrows
      // gameplay's `players` to this level, so combat and AI never see other levels.
      GameplayEngine.beginLevelSimulation(ctx);
      try {
        GameplayEngine.updateMovingBlocks(dt);
        for (const p of levelPlayers) {
          window.ViewModes?.preStep(p, dt);
          GameplayEngine.updatePlayerPhysics(p, dt, activePads);
          window.ViewModes?.postStep(p, dt);
          window.Moves?.after(p, dt);
        }
        UIEngine.setToastActor?.(null);
        GameplayEngine.updateWorldEntities(dt);
        GameplayEngine.updateBombsAndExplosions(dt);
      } finally {
        GameplayEngine.endLevelSimulation();
      }
    }

    window.ViewModes?.constrain();

    // Door transitions requested during the step are applied now that every level has run.
    LevelEngine.flushPendingLevelMoves();
    // Outside the simulation, shared code (UI, editor, input) works on the primary player's level.
    LevelEngine.activatePrimaryLevel();
  }

  window.Moves?.tick(dt);
  window.Finds?.tick(dt);
  window.Jobs?.tick(dt);
  window.Minis?.tick(dt);
  WorldEngine.rebuildDirtyBatches();

  hudSyncTimer += dt;
  if (hudSyncTimer > 0.14) {
    hudSyncTimer = 0;
    UIEngine.updateHudStats();
    UIEngine.updateClimbBanner();
    UIEngine.updatePerfMetricsOverlay(fpsSmooth, rawMs);
  }

  window.CharRig?.settle?.(players);
  window.GameplayEngine?.settleProps?.();
  if (window.CutScenes?.current) CutScenes.render(); else UIEngine.renderScene();
}

window.GameLoop = { step: stepFrame };

(async function bootstrapGame() {
  await GameConfig.loadExternalData();
  try { await window.VoxelEngine?.load?.(); } catch (e) { console.warn('voxel models failed to load', e); }   // item / weapon / character models may use voxel parts
  try { await window.InventoryEngine?.load?.(); } catch (e) { console.warn('inventory data failed to load; using the built-in copy', e); }
  try { await window.LevelPaint?.load?.(); } catch (e) { console.warn('paintmaps.json failed to load', e); }
  try { await window.ViewEngine?.load?.(); } catch (e) { console.warn('views.json failed to load', e); }
  try { await window.ModeEngine?.load?.(); } catch (e) { console.warn('modes.json failed to load', e); }
  try { await window.BenchmarkEngine?.load?.(); } catch (e) { console.warn('benchmark scenes failed to load', e); }
  try { await window.VoxelEngine?.load?.(); } catch (e) { console.warn('voxels.json failed to load', e); }
  try { await window.ParticleEngine?.load?.(); } catch (e) { console.warn('particles.json failed to load', e); }
  try { await window.SpellEngine?.load?.(); } catch (e) { console.warn('spells.json failed to load; using the built-in copy', e); }
  try { await window.AnimalEngine?.load?.(); } catch (e) { console.warn("animals failed to load; using built-in animals", e); }
  try { await window.CharRig?.load?.(); } catch (e) { console.warn('CharRig data failed to load; using the built-in rig', e); }
  window.WeaponEngine?.install?.();
  window.CharRig?.onChange?.((what) => { if (what === 'saved' || what === 'removed' || what === 'loaded') window.WeaponEngine?.changed?.(); });
  window.TilesetEngine?.ensureLoaded?.();
  window.TileStore?.boot?.();
  StateStore.syncLoadedDefaults();
  UIEngine.bindUIEvents();
  LevelEngine.buildPresetWorld('frontier');
  UIEngine.updateMenuSummary();
  UIEngine.updateMenuBadgeCanvas();
  UIEngine.focusDefaultMenuButton?.();
  requestAnimationFrame(animate);
})();
