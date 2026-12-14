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
    viewMode: 'classic',   // classic | side | shooter | iso  (see js/viewmodes.js)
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
    savedObjects: loadArray('bf3d_saved_objects_store_v1', loadArray('bf3d_objects_v1', [])),
    selectedMultiObjectId: null,
    groupEditLog: []
  };

  function syncLoadedDefaults() {
    if (!localStorage.getItem('bf3d_char_v1')) {
      state.character = structuredClone(GameConfig.DEFAULT_CHARACTER);
    }
    if (!localStorage.getItem('bf3d_char_list_v1')) {
      state.savedCharacters = structuredClone(GameConfig.CHARACTER_PRESETS);
    }
    if (Array.isArray(GameConfig.OBJECT_DATA) && GameConfig.OBJECT_DATA.length > 0) {
      const existingNames = new Set((state.savedObjects || []).map(o => String(o?.name || '').toLowerCase()));
      for (const extObj of GameConfig.OBJECT_DATA) {
        const nm = String(extObj?.name || '').toLowerCase();
        if (nm && !existingNames.has(nm)) {
          state.savedObjects.push(structuredClone(extObj));
          existingNames.add(nm);
        }
      }
    }
  }

  function saveAllSettings() {
    localStorage.setItem('bf3d_char_v1', JSON.stringify(state.character));
    localStorage.setItem('bf3d_char_list_v1', JSON.stringify(state.savedCharacters));
    localStorage.setItem('bf3d_controls_v5', JSON.stringify(state.controls));
    localStorage.setItem('bf3d_levels_v1', JSON.stringify(state.savedLevels));
    localStorage.setItem('bf3d_saved_objects_store_v1', JSON.stringify(state.savedObjects || []));
  }

  // Materials and coins belong to each player: state.materials is only the starting stock every new player gets.
  function matsOf(p) {
    if (!p) return state.materials;
    if (!p.materials) p.materials = Object.assign({}, state.materials);
    return p.materials;
  }
  return { state, saveAllSettings, syncLoadedDefaults, matsOf };
})();
