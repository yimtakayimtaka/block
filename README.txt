BLOCKFORGE 3D — Modular Project Structure (v3.2)
================================================
1. index.html          - Clean HTML shell & UI modals (loads external JS modules & JSON data)
2. data/characters.json- External character presets, default rig config, and 1-8P color palettes
3. data/levels.json    - External level definitions (Expanded Grand Frontier, Arena, Gauntlet Obstacle Course)
4. js/config.js        - Constants, block/trap/weapon definitions, recipes, and JSON loader
5. js/state.js         - LocalStorage persistence and game state management
6. js/world.js         - Three.js WebGLRenderer, InstancedMesh batching, and block grid helpers
7. js/character.js     - Blocky character rig builder (neck-pivoted head/hat pitch sync), FPS viewmodel, and bomb trajectory arc renderer
8. js/gameplay.js      - Physics, double jump, wall climbing, combat, explosives, collectibles (coins & apples), animals & traps
9. js/levels.js        - External JSON level builder, procedural structures, and world snapshot serialization
10. js/input.js        - Keyboard, mouse pointer-lock, raycasting, and multi-joypad input polling
11. js/ui.js           - Split-screen per-window HUD & weapon bars, toggleable Key Guide drawer [H], modals, and 3D character preview
12. js/main.js         - Async bootstrapper & 60 FPS game loop with F3 performance metrics

Note: Because index.html fetches data/characters.json and data/levels.json via fetch(), serve the folder over a local web server (e.g. `npx serve .` or `python -m http.server 8080`). Built-in fallbacks are also included in js/config.js and js/levels.js if opened directly via file://.


Level contexts (multi-level play)
---------------------------------
Every level owns a persistent context created by WorldEngine.createLevelContext(name): its blocks,
entities, cars/swings/slides, instanced meshes, scene group and shadow light. Levels are built once,
lazily, and are never rebuilt when players move between them.

- Players belong to a level through player.roomName. Doors call LevelEngine.enterLevelAtLocation(), which
  reparents the player's rig to the destination level's group (queued while a level is being simulated and
  applied after every level has been stepped).
- main.js steps only levels that currently have players. For each one it calls
  GameplayEngine.beginLevelSimulation(ctx), which activates the context and narrows gameplay's `players` to
  that level, so combat, AI, pickups and explosions never see players in other levels.
- ui.js renders each viewport with WorldEngine.showOnlyContext(level), so a split-screen viewport shows only its
  own level. A level's shadow map is refreshed the first time it is drawn after its blocks change.
- Modules that cache per-level collections rebind through WorldEngine.onContextActivated(fn).
- Outside the simulation/render steps the active context is always the primary (first) player's level, so the
  editor, menus and input keep working on that level. Starting a new world or loading a level file discards the
  other levels (a fresh session).
