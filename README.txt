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


SCREEN MODES (js/viewmodes.js, state.viewMode)
----------------------------------------------
Pick one with the HUD "View:" button, or the N key (P2: Numpad5).
A level can also ask for one with  "viewMode": "side" | "shooter" | "iso" | "classic"  in data/levels.json.
Modes only apply while playing / previewing; the editor and MouseMode always use the classic camera.
Start (pad) or V cycles EVERY camera in one sequence: 3rd person, FPS, top view, MouseMode, side, shooter, isometric, round again.
R3 is crouch only now.
- side     Mario style. A/D (or stick) move left/right, Jump jumps. Depth (Z) is locked to one lane per level; the camera
           clips everything in front of the lane so foreground blocks never hide you.
- shooter  Top-down, level auto-scrolls upwards (-Z). Height (Y) is locked, jumping is disabled, you always face up the
           screen, so every weapon fires "up". Players are held inside the scroll window.
- iso      True isometric view (35.26 deg). Movement follows the screen. Q / E (P1) turn the view in 90 degree steps.
All three work in 1 player, split screen (each window has its own camera) and shared screen (one camera that
zooms out / stretches so every player stays in view; players are tethered if they would exceed the maximum stretch).
All camera / scroll numbers are in ViewModes.CONFIG at the top of js/viewmodes.js.
Demo levels: "sidescroll" and "skyshooter" (choose them in the level list).

TILE EFFECTS LIVE IN data/tiles.json (metadata.effects, read by js/tileeffects.js)
----------------------------------------------------------------------------------
  fire / spikes / lava : effects.damage      {amount, interval (s between hits), knockback, label}
  arrow_trap           : effects.projectile  {damage, interval, speed, life, label}
  collect_coin/apple   : effects.collect     {points, coins, heal, materials{...}, vehicle{points, heal}}  (vehicle = picked up while driving)
  drop_*               : effects.collect     {materials{wood:1}, points, heal}
  sticky_tile          : effects.sticky      {duration, cooldown}
  jump_tile            : effects.jump        {velocity}
  ice / mud            : effects.surface     {speedMultiplier}
Add an effects.damage block to ANY tile to make it hurt; give any collectible tile effects.collect to change its reward.
A tile without an effects block has no effect (the code keeps no copies of these numbers).

AFTER EDITING data/tiles.json RUN:   python3 tools/sync-tiles-fallback.py
This rewrites INTERNAL_BACKUP_TILES in js/tileset.js so the file:// fallback matches the JSON.
(python3 tools/sync-tiles-fallback.py --check  reports whether they match.)
node tools/test-viewmodes.js "$PWD"  runs the camera / mode logic tests (uses a mock of three.js).


CHARACTER STUDIO (v98)
----------------------
Menu -> Character opens the studio (js/charstudio*.js). Everything is data driven; the runtime is js/charrig.js.

How characters are built
- data/char_skeletons.json   bones (parent + pivot), sockets (named attach points) and slots (which parts file feeds which bone).
  Shipped: "humanoid" (playable) and "quadruped" (animals / enemies, not playable yet).
- data/char_heads.json, char_hair, char_hats, char_torsos, char_arms, char_bottoms, char_shoes, char_tails, char_backs
  (quadruped: char_q_bodies, char_q_heads, char_q_legs, char_q_tails). One file per slot; each part stores its name, pivot,
  sockets, shapes (box / sphere / cylinder / cone / plane / mesh), colours, textures and optional procedural motion.
- Accessories (hair, hat, back) snap to a socket on another part (head_top, back, ...), so they follow it when you swap heads.
- data/char_faces.json, char_textures.json   faces and tileable patterns.
- data/char_animations.json  frame based animations shared by every character on the same skeleton.
  Categories: idle, walk, win, lose, taunt. Keys are sparse per bone and blended with linear / sine / in / out / step easing.
- data/characters.json       preset characters. Saved characters still live in browser storage (bf3d_char_list_v1).
Colour tokens in parts: @skin @shirt @pants @accent @shoe @hair (take the character's colours) or any #hex.

Using it
- Characters tab: Cross/Square = use this character, Triangle = submenu (Square copy, Triangle edit, R1 delete, Circle cancel), Select/Z = undo delete.
- Edit: pick a slot, then pick a replacement part from the grid (live preview). Triangle on a part edits it, Square copies it first.
- Part editor: add / move / rotate / size / scale / colour shapes, sockets, textures; Paint UVW or a single face; Edit points
  (move, add, delete points, extrude, shrink, expand, split or delete faces).
- Animations tab: timeline with keys; change any value on a frame to key it. Assign win / lose / taunt animations per character in Edit.
- Skeletons tab: add bones, sockets and slots to make your own skeleton (animals, enemies), then make parts for its slots.
- In game: Y or D-pad up = taunt. Win / lose emotes play when a match ends.
- Keys: arrows/WASD move, Enter/Space = Cross, Esc/Backspace/B = Circle, F = Square, G = Triangle, [ ] = L1/R1, Del = R1, PgUp/PgDn = L2/R2 zoom, Z = Select.

Quick Edit mode (v99)
- In the part editor (or the point editor) right-click the 3D view, or use the mouse; right-click again (or Circle) leaves.
- R3 (or V) enters / leaves quick edit from the part editor.
- Start / Tab cycles views: top, left, right, bottom, front, back, perspective.
- L2 / R2 zoom out / in. Dragging is in world units, so the closer you zoom the finer the movement.
- Left stick = cursor (mouse also works). Hold L1: the left stick PANS up / down / left / right in every view (perspective too).
  Right stick zooms (ortho) or orbits (perspective). Wheel zooms, middle mouse pans/orbits.
- T (or the Rendered / Wireframe button, or the triangle view menu) toggles wireframe / rendered display.
- R1 cycles point / face / edge / object / PAINT mode. Whatever is under the cursor is highlighted.
- Hold X (or the left mouse button) on a point, face, edge or object to drag it; release to drop it.
- Triangle opens the menu for the hovered or selected item (delete, split, extrude, weld, convert to mesh ...).
- Point mode: Square on the line between two points inserts a point there.
- Select / Z undo (hold L1 for redo).
- Face menu: extrude, bevel, split, collapse (welds all its points into one), resize / flip, delete.
- Bevel mode: left/right inset, up/down extrude, L2/R2 draft angle, X accepts, Circle cancels and undoes. Point / face / edge modes turn the active shape into an editable mesh (a painted texture on it is reset).
- UVW painting: the template now shows every face (circles for cylinder / cone caps, triangles, sphere grid) and the face and
  point under the cursor are shown live on the 3D model.
  Paint extras: 'Show faces in their real shape' (true proportions, dimmed outside circles/triangles), Texture zoom (L2/R2 or wheel over the canvas),
  Model zoom (right stick up/down or wheel over the model), Export face / whole texture as PNG, Import a PNG into a face / the whole model (or drop a PNG on the canvas).
  Note: browsers only open the file picker from a mouse click, not a gamepad press. Cylinders and cones have a proper side + cap layout.

Paint mode (quick edit, R1 after object mode; js/charstudio_paint.js)
- Paints straight onto the faces of the editable mesh under the cursor (hold X / left mouse; the hovered face is highlighted). A tool panel
  sits on the left (mouse), and Triangle opens a tool menu for the gamepad. Everything ends up in the shape's ONE texture file
  (prim.tex.png, one cell per face). Undo with Select / Z.
- Brush: size, colour, opacity, eraser.   Fill colour: click a face to colour all of it.
- Pattern: pick from the pattern list (data/char_textures.json) or make your own (+ New pattern: 16x16 tile editor, or from an image) which
  is saved to the list. Options: tile direction (both / across / down / single), scale, rotation.
- Map image: import picture file(s) first, pick one, click a face: a mapper opens showing the picture with the face's corner points - drag
  the points over the part of the picture you want (drag inside to move all, wheel to zoom). Apply bakes that part into the face's cell of the
  single texture file, so the parts of all pictures you used live in one texture. (Mouse driven; Enter / Esc, or X / O on a pad, accept / cancel.)
- Stamp: stamps are images saved to the stamp list (data/char_stamps.json). Choose size, rotation, tint and alpha, click a face to place; place as many as
  you like, they layer. If a stamp sticks out past the face you choose: Clip to face, or Keep as plane (a small decal plane prim sitting on the face showing the whole stamp).
- Note: converting a shape to a mesh for point / face / edge / paint mode resets its old texture; browsers only open file pickers from a mouse click.

Animation editor
- R3 (or V) enters POSE MODE and cycles perspective / front / left / right / top / back / bottom, then leaves it again.
- In pose mode: hold X (or the left mouse button) on a part to drag it (it moves that bone's offset); hold Square = rotate around X, Triangle = Y, Circle = Z
  while moving the left stick left / right (or the mouse) to rotate the selected bone. Circle does not leave the screen while in pose mode - R3 out first. Start = play / pause.
  Right stick orbits (perspective) / pans + zooms (ortho); wheel zooms; middle mouse pans.
- Onion skinning: 'Onion skin (ghost frames)' in the panel shows translucent renders of the previous (red) and next (green) frames, with count and spacing settings.

Where edits are saved
- Run `python3 tools/devserver.py` and open http://127.0.0.1:8080/ : edits are written straight into data/char_*.json.
- Without it, edits go to browser storage (merged over the data files). Use Export in the part / animation / skeleton screens to get the json file.
- For file:// use, run `node tools/sync-chardata-fallback.js` after changing data files (regenerates js/chardata_fallback.js).

Tests
- node tools/test-charrig.js "$PWD"    parity with the old hard-coded rig, sockets, mirroring, animation, mesh ops, persistence
- tools/ui-test.html is a harness for headless UI smoke tests with tools/mock-three.js.
- Tested with a mock three.js and headless Chrome only (no WebGL): visuals have not been seen in a real browser.

WEAPONS (data/weapons.json)  -  Round 3
- Every weapon, gun skin, bullet skin and shield skin is an entry in data/weapons.json (edit them in Studio > Weapons / Skins). Inventory ids point at it;
  js/weapons.js (WeaponEngine) resolves them and rebuilds GameConfig.ITEM_DEFS.  Top level: energy {max, regenPerSec, regenDelay, resumeAt}, slots {special:1}.
- Weapon fields: id, name, description, icon, color, type (gun|bow|sword|melee|bomb|tool|boomerang|shield), location (hand|back), prims (3D model, same format as
  character parts), animation {type,time}, sound {preset}, damage (alias dmg), range, knockback, speed (projectile), life, fireInterval, maxLiveBullets (0/unset = no limit;
  bazooka 1, gun 20), capacity, reload, ammoType, startAmmo, ammoPerShot, cost, durability, lifetime, ownership, capacitySlot, resourceModel, lifetimeModel.
- Inheritance: "base": "gun" copies everything from that weapon; only the fields you write override it.  e.g.
  { id:"slime_gun", base:"gun", gun:"greengun", bullet:"slimeBall", damage:30, reload:10, capacity:10, resourceModel:"charge" }
- resourceModel: unlimited | ammo (collected ammo, player.weaponState.ammo[type]) | charge (limited charges, recover after `reload` s when empty, trickle recharge when idle)
  | sharedEnergy (one pool for all such weapons, `cost` per shot, regenerates after regenDelay idle seconds; locked until resumeAt of the pool when emptied).
  New rules: WeaponEngine.registerRule(name, {canFire(player,w,state), consume, tick, hud}).
- ownership "owned" = always in the inventory;  "pickup" = only after collecting a tile with metadata {collectType:"weapon", weaponId}.  lifetimeModel "durability" drops it after N uses,
  "timed" after `lifetime` s; capacitySlot limits how many of that class can be carried (file slots.special).  Ammo tiles: {collectType:"ammo", ammoType, amount}.
- customisable: ["gun","bullet"] / ["shield"] lets each character choose skins (character editor > Weapons).  Characters may also list cfg.weapons to restrict their loadout.
- Each use goes through WeaponEngine.canUse(player,id) / use(player,id) (bots are exempt from ammo / energy).  Legacy behaviours keep their handlers via the `special` flag.
TILES  -  emitters and editing
- tiles.json  effects.projectile: { damage, emitRate (s between shots), speed, lifeOfProjectile (s), maxProjectilesAllowed (default 1) }.
- Studio > Tiles edits tiles (label, group, colour, size, flags, emitter, pickup type, 3D shape via the part editor).  Saved to data/tiles.json with tools/devserver.py,
  else to browser storage (re-applied at start-up; use Export tiles.json).  After changing tiles.json by hand run `python3 tools/sync-tiles-fallback.py`.
- After changing weapons.json by hand run `node tools/sync-chardata-fallback.js` (file:// fallback).

------------------------------------------------------------------
NEW WEAPONS (data/weapons.json) AND SPELLS (data/spells.json)
Ball Mode (ball_mode)  Fire = enter ball mode and aim (move keys / left stick; arrows / right stick tilt). Hold Fire to charge:
                       the beep pitch+rate and the controller vibration rate rise per power level. Release = roll. Circle / X cancels.
                       Settings: weapons.json -> "ball" (maxCharge, chargeRate, levels, minDistance, maxDistance, audio, vibration).
Grapple Gun            Fire at a tile to hook it, hold Fire to reel in, Jump or Circle lets go. weapons.json -> "grapple" (maxDistance, reelSpeed, stopDistance).
Control Rocket         Fire, then steer the rocket (fps/3rd/iso: up-down + left-right, top view: left-right, side scroll: up-down).
                       weapons.json -> "controlRocket" (fuel, speed, turnRate, controlDistance, controlTime, lifeAfterControl).
Magic Wand / Flute     Hold Fire, draw a pattern with both sticks (keyboard: move keys = left stick, arrow keys = right stick; P2 uses I/J/K/L),
                       release Fire to cast. Wand motions: 1-4 left stick up/right/down/left, 5/6 left twirl cw/ccw, 7-9,A right stick, B/C right twirl.
                       Flute notes: left stick C D E F, right stick G A B c. Spell help (menu button / H key) shows the list but casts weaker.
                       Spells, areas, damage, MP, effects: data/spells.json (see its "notation"). After editing run: node tools/sync-spells-fallback.js


INVENTORY, CHESTS, SHOPS, CRAFTING, QUEST GIVERS  (js/inventory.js)
- Tiles (group "interact"): chest, shopkeeper, blacksmith, workbench, oven, oven_auto, blender, sewing_machine, stove, quest_giver.
  Stand next to one: Fire opens it, Triangle edits a chest (colour + label shown above it). Circle / Esc / X closes.
- Screen: container / shop / machine on the left, your items on the right, name + description + 3D preview below.
  Pad: D-pad/stick move, Cross = move amount, Square = move all, L1/R1 = amount, Triangle = eat food. Keyboard: arrows/WASD, Enter, Shift+Enter, Q/E, U.
- Data (data/): items.json, foods.json (hp), shops.json (items, price, stock, sellRatio, maxItems), crafts.json (machines),
  craft_<name>.json (recipes; extras temp/time/quality), quests.json (givers: say[], recipes[]).
  Item lookup order: items.json, foods.json, weapons.json, built-in items, tiles.json (previews use their 3D models).
- Any tile can trigger these via tiles.json metadata: {interact:'shop',shop:'id'} / {interact:'craft',craft:'id'} / {interact:'quest',giver:'id'} / {interact:'chest'}.
  Code (characters, switches): InventoryEngine.trigger(player, {interact:'shop', shop:'smith'}).
- After editing the JSON run: node tools/sync-invdata-fallback.js (keeps file:// working).


STUDIO: ITEMS, FOODS, SHOPS, QUEST GIVERS, CRAFTS, SPELLS  (js/charstudio_world.js)
- New library tabs in the Character Studio: Items, Foods, Shops, Quest givers, Crafts (machines + their recipes), Spells.
  Items / foods have a name, description, icon, value (foods: HP) and an optional 3D model (used in the inventory preview).
- Shop editor: items, price, stock, buy-back ratio, shelf limit; "Make a shopkeeper tile" puts it on the map.
  Quest giver editor: lines it says, boxes, quests (what it wants -> reward); "Make a quest giver tile".
  Craft editor: how the machine works (boxes / animation / temperature + time), its recipes; "Make a machine tile".
  Spell editor: pattern, area, damage, element, casting and every visual effect (object / decal with animation).
- Tile editor has an "Interaction" section (chest / shop / craft / quest) so any tile can trigger these.
- Ball Mode and Grapple Gun have editable models (Weapon editor -> "Edit ball model" / "Edit hook model").
- Edits are written to data/ when tools/devserver.py is running, otherwise kept in browser storage (use Export).
- Materials and coins are now per player.
- Fixed: tiles drawn from their parts (chest, oven, rope, your own) now appear as models on the map, and editing a tile (e.g. grass colour) updates blocks already placed.

==== Update 9 (fixes) ====
- Main screen "Load Level" button now works (typed name wins, otherwise the dropdown).
- Grapple gun anchors at the exact cursor hit point. Ball charging: left stick looks/aims. Control rocket: your body is visible (frozen) while you steer.
- Spells hit players, animals, cars, breakable / burnable tiles and switches (tile metadata: breakable, burnable, switch). Flute = hold R2, release to cast.
- Spell timer rating: spells.json "maxTime" per spell, difficulty.ratings sets PERFECT/GOOD/POOR thresholds and damage multipliers.
- Break points: 5 per player in play mode, -1 per broken block.
- Craft/shop/chest UI locks all game controls; level end closes it and goes to results.
- Inventory tabs (All/Weapons/Food/Key items/Materials, L2/R2 or [ ]). Shops: Buy / Sell first.
- Animals: data/characters.json -> "animals" (kind, name, hp, speed, scale, drops, character or characterName). New Animals tab in the studio. Map animals are built from those models (box fallback).
- Path gun menu (Triangle on a path point): L1/R1 change the animal's model (any animal / creature / character), R2 adds a stacked node action (wait, sleep, hop, spin, nod, speed, model), L2 removes the last, D-Pad Up tweaks the last action's time. Saved with the level.
- Studio: Parts and Animations tabs now start with a Skeleton card (press X) to switch to the quadruped etc; create / edit / copy / delete work for any skeleton. Tab bar wraps and scrolls so Weapons is visible.
- Extended pole: swing axis follows the rotation set with the block gun.

==== Update 10 ====
- Spells are models: every spell effect now has a model (same shapes/parts/motion as tiles, weapons, animals). Studio > Spells > Edit model opens the normal part editor; "Play the cast" previews the animation; the Spells tab previews the models. Old effects were converted (new shapes: torus, ring, disc).
- New "part" shape in the part editor (Add > part): loads a whole model from map tiles, character/animal parts, weapons, skins, items or spells. Tiles can contain parts too. Parts can have Motion (swing/spin/bob) in the editor.
- Ball form and grapple hook are now skins (Skins tab: Ball form, Grapple hook), picked in the weapon editor. The Weapons tab preview shows held model + ball + hook + bullet side by side; weapons with no model are badged NO MODEL.
- Option pickers: pressing X on any choice with 3+ options opens a picker (arrows/D-pad in 2D). Models with a 3D look (skins, weapons, items, animals) show preview tiles; text options show a list. Left/Right still cycles.
- Quest giver: your inventory only opens after you click an empty box; it closes again after placing an item (Circle also closes it).
- Tests: tools/test-charrig.js covers part shapes and motion.
