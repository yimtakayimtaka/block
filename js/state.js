'use strict';

window.StateStore = (() => {
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...fallback, ...JSON.parse(raw) } : structuredClone(fallback);
    } catch {
      return structuredClone(fallback);
    }
  }

  function loadArray(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : structuredClone(fallback);
    } catch {
      return structuredClone(fallback);
    }
  }

  const state = {
    screen: 'menu',
    isPreviewingEdit: false,
    playerCount: 1,
    localLayout: 'same',
    cameraMode: 'third',
    mapBounds: { minX: -43, maxX: 43, minZ: -43, maxZ: 43 },
    groupEditEnabled: false,
    roomCode: 'ROOM-FORGE-01',
    editSelectedBlock: 'grass',
    editSpecialObjectsVisible: true,
    showPerfMetrics: false,
    touchControlsEnabled: false,
    showControlsOverlay: false,
    matchDurationSec: 180,
    matchElapsedSec: 0,
    matchTimeRemainingSec: 180,
    matchEnded: false,
    matchSummaryOpen: false,
    materials: { wood: 8, stone: 8, fiber: 8, egg: 2, leather: 2, meat: 2, scrap: 8, coin: 0, apple: 0 },
    heldBlockType: null,
    character: loadJSON('bf3d_char_v1', GameConfig.DEFAULT_CHARACTER),
    savedCharacters: loadArray('bf3d_char_list_v1', GameConfig.CHARACTER_PRESETS),
    controls: loadJSON('bf3d_controls_v5', GameConfig.DEFAULT_CONTROLS),
    savedLevels: loadArray('bf3d_levels_v1', []),
    groupEditLog: []
  };

  function syncLoadedDefaults() {
    if (!localStorage.getItem('bf3d_char_v1')) {
      state.character = structuredClone(GameConfig.DEFAULT_CHARACTER);
    }
    if (!localStorage.getItem('bf3d_char_list_v1')) {
      state.savedCharacters = structuredClone(GameConfig.CHARACTER_PRESETS);
    }
  }

  function saveAllSettings() {
    localStorage.setItem('bf3d_char_v1', JSON.stringify(state.character));
    localStorage.setItem('bf3d_char_list_v1', JSON.stringify(state.savedCharacters));
    localStorage.setItem('bf3d_controls_v5', JSON.stringify(state.controls));
    localStorage.setItem('bf3d_levels_v1', JSON.stringify(state.savedLevels));
  }

  return { state, saveAllSettings, syncLoadedDefaults };
})();
