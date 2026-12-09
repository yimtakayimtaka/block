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

SLOPE, SLIDE AND STAIR TILES (js/surfaces.js)
---------------------------------------------
Nine tiles in the tile list (data/tiles.json, with a copy in tileset.js). Each carries
metadata.surface = { shape, mode, steps? }:
- slope_walk, slope_walk_corner_out, slope_walk_corner_in   (mode "walk": walk up and down it)
- slope_slide, slope_slide_corner_out, slope_slide_corner_in (mode "slide": you slide downhill)
- stairs_2, stairs (4 steps), stairs_8                       (shape "stairs", set number of steps)
You only need ONE slope tile: the height maths uses the block's rotation, snapped to quarter turns. Rotation 0
rises toward +X. The edit gun turns these tiles 90 degrees per click and ignores scaling.
To wrap a cube you need the straight slope plus two corner tiles: "outer" (convex, a cube corner) and "inner"
(concave, where two slopes meet). Place them one block lower than the cube top, around it.
Height model: the player stands at block y + h, where h (0..1) follows the position on the tile. The player
steps up to 0.62 and down 0.62 without leaving the ground; taller edges act as walls.
Chaining slides: a slope drops one block across its length, so build a slide as a staircase of slide tiles,
each one block lower than the last (same rotation). Slide constants are at the top of gameplay.js
(SLIDE_ACCEL, SLIDE_STEER, SLIDE_DRAG, SLIDE_MAX_SPEED, SLIDE_BOUNCE, SLIDE_COAST_TIME). The player keeps
momentum, can steer a little, and bounces off walls at SLIDE_BOUNCE of their speed.
Stairs set the player height to the exact step under them, so they step up and down. Stair corners do not exist.
Stair step count can also be overridden with meta.steps on a placed block.
Tested with a mock three.js only (no WebGL); visuals not yet seen in a real browser.

VEHICLES (data/tiles.json -> metadata.vehicle)
----------------------------------------------
Each vehicle tile (spawn_car_red, spawn_car_amber) has its own metadata.vehicle block: mass, maxSpeed, acceleration,
brakeForce, handbrakeForce, engineBraking, handling {wheelbase, maxSteerAngle, steerResponse, grip, driftGrip,
gripLimit, slideFriction, bodyRoll, bodyPitch, suspension*, wallBounce ...}, lights {headlights default on/off, colours,
beam, brake/reverse lights}, sound {engineWave, idleHz, maxHz, gears, volumes, horn notes}, camera {chase distance,
lag, FOV, cockpit FOV, top-view height}. Missing fields fall back to DEFAULT_VEHICLE_SPEC in js/gameplay.js.
Controls (FPS, 3rd person and top view): Square accelerate, Triangle brake then reverse, Cross handbrake/drift,
left stick or D-pad steer, L1 horn, R1 headlights, Circle exit. Keyboard: F/W accelerate, G/S brake, Space handbrake,
A/D steer, B horn, L lights, X exit.

TILE MENU TABS
--------------
One tab per unique "group" in tiles.json (built when tiles load). The internal fallback in js/tileset.js is a copy
of tiles.json; regenerate it after editing the JSON.
