
## Update 11

- **Studio > Weapons tab null error**: `WeaponEngine.raw()` now prefers `kind: weapon` entries (a skin/item sharing an id no longer shadows a weapon), misses are no longer cached, and the tab shows a warning card instead of throwing for an unresolvable weapon (cyclic or missing `base`).
- **Trap projectiles**: `arrow_trap` has `lifeOfProjectile: 2` / `maxProjectilesAllowed: 2`; when a third is fired the oldest is destroyed.
- **Tile texture**: textures on tile parts now persist through the tile editor (`tilestore.js`), render in the map (`tileset.js`), and textured tiles are removed from instanced batching so they display.
- **Edit mode L3 (or V on keyboard) properties menu** on the aimed block, saved in `block.meta.props` with the level:
  - Rope length, extended pole length, collapsing tile delay / fall time / regenerate.
  - Shops: items, prices, stock, unlimited. Quest givers: ingredients, reward item and amount.
  - Switches: number of states, invert, target blocks (pick with Fire), clear. Targets are active in the last state (XOR invert).
  - Animal path point: change the animal model and speed, and stack node actions (none, wait, sleep, hop, spin, nod, speed, model, set animation).

## Update 12 - gadget weapons

New weapons in `data/weapons.json` (all editable in Studio > Weapons, config blocks per type): Ghost Gun, InvisGun, Thermal Goggles, Hands, Slap, Kick, Map, Tracker, Signal Jammer, Signal Mixer, Brain Jammer, Brain Mixer, Mug, Handcuffs, Torch. Code: "GADGET WEAPONS" block in `js/gameplay.js`.

- Fire = Square / F. Torch on-off = Triangle / G. Hold-to-charge weapons (hands, slap, kick) act on release.
- Hands: tap = scoop tile (grass, mud, snow, ice, dirt, water, lava) / grab (5s, then 5s cooldown) / throw what you hold; if the grab is on cooldown, tap shoves. Hold and release = fast push. Thrown scoops put decals on the victim's screen (grass sticks, mud slides, dirt expands, snow/ice frost melts away).
- Signal weapons share one meter (10): tap 5 / 0.5s, hold 10 per second, empty = 5s recharge, 3s cooldown.
- Handcuffs: stand still 1s to get the prompt (buttons X O Square Triangle, keys 1-4 for P1, Numpad 7 8 9 4 for P2); sequence grows each round, a mistake resets, 4 rounds frees you. Another player behind you can free you with Fire.

## Update 13
- **Level properties** (World modal): gravity, breakable blocks, light level, sky colour, fall-off-edge vs stop, zoom, player scale. Saved with the level (`levelProps`). `js/levelprops.js`.
- **Voxel editor** (Studio tab "Voxels"): choose X/Y/Z cells and voxel size, click voxels (paint / add / erase / pick), views orbit/top/bottom/front/back/left/right, layer limit. Saving merges face-connected same-colour voxels into one mesh object each (exterior faces, coplanar faces merged). "Save, then texture / edit as an object" opens the normal part editor. Stored in `data/voxels.json`; usable as part library "Voxel model". `js/voxel.js`, `js/charstudio_voxel.js`, `tools/test-voxel.js`.
- **Elbows and knees**: humanoid skeleton has elbowL/R and kneeL/R; parts split automatically at the joint; all animations have derived elbow/knee keys.
- **Death animation**: characters play their death animation (new role "death", `death_fall_back` / `death_crumple`) then respawn. Void falls still respawn at once.
- **Particle system** (`js/particles.js`, `data/particles.json`, Studio tab "Particles"): named/described presets, reusable with a different colour/texture/part. Hooked into hits, explosions, water splash, mud/snow dust, block breaks, rocket trails, muzzle flash and spell effects.
- Sync scripts: `node tools/sync-particles-fallback.js`, `node tools/sync-voxels-fallback.js`.

## Update 14
- **Benchmark** (main menu): `js/bench.js`, `js/bench_ui.js`, scene files `data/bench_*.json` (listed in `data/benchmarks.json`; load your own with "Load scene .json"). Runs inside the real game: ramps up bouncing balls, racing cars, animated characters/creatures, every tile type and every particle system in a fixed seeded scene, single or 2/4/8-player split screen. Records frame cost, potential fps, draw calls and polygons per step; summary = max fps, objects and polygons that hold a steady 30 / 60 fps (95th percentile frame). Results are saved in browser storage and can be exported as .json. Esc stops a run.
- **Perf panel (F3)** now shows time to render one frame, potential fps (1000 / ms) and min / p95 / max, and counts draw calls / triangles across all split-screen viewports (`js/perfstats.js`). With the panel or a benchmark on, each frame ends with a GPU sync so the time includes the GPU.
- **Modes** (main menu "Modes" + a list under PLAY): `data/modes.json`, `js/modes.js`. A mode has name, description, level, time limit, camera, screen type, rules (coins / break blocks / defeat opponents / points, with an optional target), bots, max players, teams, block size and weapons. Mode editor = Character Studio "Modes" tab (X edit, Triangle menu: Square rename, Triangle delete, Circle edit, R1 clone, L1 test; "+ New mode"); Test plays the mode and "Exit test" returns to the editor.
- Sync scripts: `node tools/sync-bench-fallback.js`, `node tools/sync-modes-fallback.js`. Tests: `node tools/test-modes-bench.js`.

## Update 15
Attachment items 1-34. Nothing was browser-tested (no network/CDN in the build environment); syntax checks, sync scripts and Node logic tests (`tools/test-update15.js` plus the existing tests) pass.

- **Studio:** voxel editor views on right click and L1/R1 tool cycling; no duplicate/leftover voxel or particle previews; spell keyframe editor (`spellframes`); hit_spark / muzzle_flash / magic_sparkle blend fix; Fishing tab (fish, baits); food effects, Rubbish and Accessory (abilities) fields in the item editor.
- **Gameplay:** trap arrows limited and disposed; selected-tile logic in non-FPS views; "Press Square"; grapple ring (red/green); InvisiGun fully hides the character; thermal orange tint and heat shapes; map direction arrows; Signal Jammer/Mixer aim tolerance + feedback (root cause unverified).
- **L3 menu:** every numeric/boolean tile property, door destination/arrival, emitter side/part/orientation/rotation, saved in `meta.props.ov` and applied by `TileEffects.effectsOf(name, ov)`.
- **New:** locked door (`toggle` / `password` / `keyitem`), hit switch (`hitSwitch`), Connect mode (Circle exits), X-ray goggles, Turtle, tennis ball, beach ball, mop, towel (`stain:'floor'|'wall'` tiles), vacuum (`rubbish`/`rubbishItem` tiles; Circle empties), hands pick up rubbish, fishing rod minigame, character menu (**I** / Select: Stats, Inventory, Bag & Hold, Accessories, Graphics), bag/hold capacities, edible items, Graphics menu (main menu button too).
- **Data:** `data/fishing.json`, new tiles, items (rubbish, accessories with `abilities`, baits), foods with `effects`; run `node tools/sync-fishing-fallback.js` after editing.
- **Assumptions / partial:** the fishing spec text was truncated, so catching = surviving all direction rounds; abilities only gate climb/swim when "require gear" is on; hold capacity is enforced through the menu; item 34 (4-player >60fps) has Graphics presets and trap/arrow fixes but was not measured.

## Update 16 - new view modes
Cycle with the Screen Mode key (N) or the camera key (V); a level can also ask for one with `"viewMode"`.
- **Beat em up (side)** `beltscroll`: side-on, move left/right and up/down the screen inside a lane (`ViewModes.CONFIG.beltscroll.laneDepth`, 4 blocks each side). The camera keeps every player on screen. Tiles in front of the lane can hide players, so keep the foreground clear.
- **Fighter** `fighter`: close-up 2.5D camera that zooms and pans to keep both fighters in view. You always face the opponent: Back / Forward move away / toward, Down = crouch (dodges punches), X = jump, Square = punch, Triangle = kick, Circle (hold) = block (only 15% of a frontal hit gets through). Keyboard follows Settings > Controls (P1: S, Space, F, G, X). Numbers are in `FightMode.CFG` (js/fightmode.js). Poses are procedural, no new animation data needed.
- **CGI scene** `cgi`: World menu > "CGI scene". 1) frame the level in the editor and "Save camera from view"; 2) "Bake background" renders the level from that camera; 3) give a box in tile coordinates and "Bake foreground" for pieces characters should walk behind (each layer has a depth you can change). In play the 3D tiles are hidden (they still collide), the images are drawn as planes at the baked camera, and the camera only rotates to follow the characters, limited to the baked area. Data is saved in the level as `cgi` (images are embedded, so level files grow by a few hundred KB). Movement is relative to the baked camera.
- Not done / limits: in CGI mode tiles are hidden, so doors, traps and tiles that change at run time are not visible (place them as foreground or turn "Hide the 3D tiles" off); shadows are a simple blob; nothing here has been run in a browser.

## Update 17 — "New Issues Found" (28 items)

Nothing here has been run in a browser (Three.js loads from a CDN that was blocked in the build sandbox). Syntax checks, Node tests and stubs only.

- **Menus / input**: closing a props menu with Circle no longer fires weapons or starts a block-gun drag (`uiSuppressUntil`); props menu navigates in listed order; Connect uses the strictly aimed tile and Fire only connects.
- **Doors**: open doors no longer block the head cell; every door type has "connected switch can open/close" (`props.switchOpen`), lock mode, key item and a "you need X" message. L3 works on trap palette tiles and locked doors.
- **Collectables**: `collect_<food>` tiles (`collectType:'item'`); foods are `pickupOnly` and no longer handed out in inventories.
- **Gadgets**: grapple dotted aim line and line-of-sight target; InvisiGun hides fully; thermal goggles are monochrome orange with grey heat shapes; signal tap time 1.0s plus victim toast (cause of "still moves" NOT proven).
- **Rubbish** (bottles/cans/boxes): own shapes, pushed by walkers, explosions, hits; Circle with hands drops a hand-picked item. Tiles turn into loose items in play.
- **Turtle** shows tokens such as `L5 U3 U2J1 J1` (no space = still held; a tap = `J`).
- **Balls** float, can be shot and explode. **Terrain particles** on mud, grass, ice, snow, sand, dirt, fire, lava.
- **Water**: swimmers float half submerged, Circle dives, Jump surfaces; non-swimmers sink and can jump out; oxygen 100, drain 10/s (swim) or 50/s (no swim). Climb prompt hidden when climbing is off.
- **Studio**: voxel views on R3 (not right click); "Edit this object as voxels" in the part/tile shape editor (X Y Z box, writes back on save); added parts selectable in object mode; any shape paintable (converted to a mesh on first click); "Cut out clear texture pixels" and "Make one colour transparent" (`cutout`, `keyColor`, `keyTol`); opacity down to 0.05; 3-column smaller cards; "Character" button beside the Select-menu buttons.
- Tests: `tools/test-update17.js` (shapes -> voxels), plus extended `test-update15.js`.

### Update 17 hotfix — blank beat 'em up / fighter / CGI views
- Beat 'em up: `CONFIG.beltscroll` had no `yawSmooth`, so the camera yaw became NaN after the first frame (blank screen). Added it; `tools/test-viewmodes2.js` now checks several frames.
- All view modes: a non-finite camera now falls back to the classic camera for that frame (console warning) instead of rendering nothing.
- CGI: the real level is only hidden once the baked background image has loaded, so a failed or blank bake no longer gives an empty screen.
- Fighter: the camera maths checks out in the Node test (players between near and far plane), so no cause was found there; see the final message.

## Update 18 — View editor and views.json

- **`data/views.json`** (fallback `js/views_fallback.js`, regenerate with `node tools/sync-views-fallback.js`; seed with `node tools/gen-views.js`): every view has id, name, description, `base` type and that type's `props`. Built-in views (one per base: 3rd person, first person, top view, side scroller, shooter, isometric, beat em up, fighter, CGI) cannot be deleted; copies and new views can. A **Car view** (3rd person with a closer, lower chase camera) is included as an example.
- **`ViewEngine`** (`js/views.js`): list/get/upsert/remove/copy/create, `apply(id)` (used by modes), `props()` / `carCam()` (read by `ui.js` for 3rd person, FPS, top and the driving camera), `sync()` (pushes numbers into `ViewModes.CONFIG` for the screen modes). If the player changes camera by hand the view stops applying.
- **Studio → Views tab**: cards (X edit, Triangle menu: rename / delete / clone, `+ New view` asks for the base type). The editor lists every property of the base type, name and description, with a **preview window**: a test level with two walking characters (1 or 2 players), an optional car driven by player 1, and a slow orbit for 3rd person. Changes show immediately.
- **Game modes**: still stored in `data/modes.json` (the existing file and editor were kept rather than renaming it to gamemode.json). Modes now have `view` (an id from views.json; the `camera` field follows it) and `minPlayers` next to `maxPlayers`, bots, weapons, rules and so on. `minPlayers` is stored and shown but a mode still starts with `maxPlayers` human players, as before.
- `ViewModes.updateCamera` takes an optional 4th argument so the editor can reuse the real screen-mode camera maths. Tests: `tools/test-viewmodes2.js` (view engine section).

## Update 19 — Level Painter

Open it with the **🗺 Level Painter** button (edit HUD, next to Craft). A top view of the whole 89×89 map, drawn from the live level; every edit changes the real tiles and has Undo.

- **Paint** – a colour stands for a tile. Palettes (colour → tile, any number, add / remove / rename colours) are saved in `data/paintmaps.json` (fallback `js/paintmaps_fallback.js`, `node tools/sync-paintmaps-fallback.js`). Paint replaces the top tile of a column; an empty column starts at the base level.
- **Raise / Lower** – terrain brush (radius, round / square): adds a tile of the selected palette colour (or the column's own tile) / removes the top tile. Objects on top move with the ground.
- **Scatter** – drag an area, choose one or more objects, density %, minimum spacing, seed, optionally "only on tile X", then Scatter.
- **Image → tiles** – import a picture, set its size / position on the map; each pixel becomes the nearest palette colour's tile (tolerance can skip unmatched colours).
- **Image → height** – dark = low, white = high between *min* and *max tiles* (invert option); the pixel colour picks the tile type through the palette (browns → dirt, greens → grass). Option to build solid columns or hollow, and to clear old terrain first.
- **Triangle** (pad) or **T** opens the Level Properties (gravity, light, sky, fog ...). Other keys: Z undo, 1–6 tools, [ ] brush size, wheel zoom, right / shift drag pan, Esc closes. Pad: left stick cursor, right stick pan, X paint, L1/R1 tool, D-pad colour, L2/R2 brush, Square undo, Circle close.
- Test: `node tools/test-levelpaint.js`.

### Update 19 fixes
- **Level Painter speed**: it rebuilt a 7,921-column scan on every mouse move and drew thousands of rectangles per frame. Now the column cache is built once and updated per edited column, the map is one 89×89 picture drawn with a single scaled `drawImage`, 3D batches are rebuilt at most ~8×/s while dragging (and at the end of each stroke), and the 3D game is not simulated or drawn while the painter is open (`main.js`).
- **Doors**: new doors no longer lead anywhere (`targetLevel` default is empty; the props menu has "— none: a plain door on this level —"). Walk-through level changes only happen when a level was chosen. Doors that already have a level saved keep it.
- **CGI scene mode** with no baked scene now has a fixed camera (the pose it had when the mode started) - the player can not move it; with a baked scene the camera only follows the characters as before. The editor camera is unchanged.
- **Thermal goggles**: the colour filter was removed (it tinted everything the same). The world is dimmed by a dark shell round the camera and every other player / animal is drawn as a flat orange body with an additive glow: far = deep red-orange, close = bright yellow-orange with a strong glow. Thermal switches off the moment another weapon is equipped.

## Update 20 - Fishing timing ring, fish models, item-model consistency

**Timing ring (`js/ringgame.js`, `RingGame`)** replaces the old angle-matching fight. A needle spins around a ring along an unrolled track
(0..1000+ degrees, so zones repeat over several circles and upcoming zones are drawn ahead of it). Press when the needle is inside a zone:
the zone is split in thirds (early / perfect / late; anywhere else is a miss). Each zone is also split from the centre outwards into
power bands; one band is highlighted and the left-stick tilt must match it (right band = full damage, near = 0.6, off = 0.3).
Perfect hits hurt the fish most, early/late less, a miss does nothing and counts toward the fish's `maxMisses`.

**Per-fish settings** (`data/fishing.json`, fish editor): `ring` {minOuter,maxOuter (zones per ~1000 deg), minInner,maxInner (power bands),
minSpeed,maxSpeed (deg/s), change (0-1: how far min -> max per needle rotation)}, `bobs` (fake pulls) and `bobPattern` (s/l string),
`maxMisses`. Global `ringCfg` (minSize 20 deg etc.). The editor has a **Practice / try this fish** action (Space/Enter/pad X press, WASD/stick tilt, R restart, Esc close).

**Fish models:** minnow, carp, trout and koi have `prims` on their foods (`data/foods.json`, mirrored into `js/invdata_fallback.js`); the model is held up above the player when caught.

**Consistency:** item pickups (`collectType:'item'` tiles, e.g. bread) and dropped items now build the item's *saved* model (`prims`) instead of a plain box,
and already-placed pickups/drops are re-built when item/food data is saved (`InventoryEngine.onChange`).
Items without a model still show the coloured box.

Tests: `node tools/test-ringgame.js`, `node tools/test-fishing20.js`. Not browser-tested.

### Update 20b - vibration + ring difficulty
- **Vibration** (`Fishing15.buzz`, gamepad rumble through the game's rumble + `navigator.vibrate` on touch devices), a different pattern per event: float nibble (tiny tick), **bite** (three rising pulses), **hooked** (one long hard jolt), **valid hit** (perfect = sharp double tap, early/late = single soft tap, miss = faint tick), **caught** (build-up then a long rumble). The fish editor's practice mode vibrates too. Patterns are in `Fishing15.BUZZ`.
- **Ring spacing:** the gap between one zone's end and the next zone's start is never more than 100 degrees (`ringCfg.maxGap`).
- **Difficulty** is now mainly needle speed (min/max), power bands per zone (min/max inner) and **zone width** (`minWidth` -> `maxWidth` degrees, narrower = harder, never under 20). The old "outer" numbers only tighten the gaps a little.

### Update 20c - reel-in time instead of hit points
Each fish now has `reelTime` (seconds of perfect play, e.g. 5 / 8 / 10 / 15 for minnow / carp / trout / koi). When a fish is hooked the game dry-runs that fish's ring
for that long and counts the zones the needle reaches (`Fishing15.plan(fish).hits`); each perfect hit then takes 100/N % off the fish (early/late half, power band, rod power and weight scale it).
Zones keep being generated for as long as the fight lasts, so slower play just takes longer. The fish editor shows the hit count it works out. Old fish with only `hp` use reelTime = hp/12.

## Update 20d - interaction levels, stick mapping, power meter, cancel, catch card, fish skeleton
- **Left stick mapping:** `RingGame.stick(x,y)` removes the dead zone / saturation and maps neutral..max to 0..90 (`ringCfg.stickMax`), plus the angle. The stick is drawn on the ring: centre when still, rim when fully tilted, at the angle it points.
- **Interaction level per fish** (`ring.interaction`): 1 = fire in the zone; 2 = + tilt to the lit band; 3 = + point the stick at the zone's place on the ring (wrong place = the section is lost). Levels 1-2 only draw one band at level 1.
- **Look-ahead:** zones are generated at most 270 degrees ahead (`ringCfg.ahead`) so they never wrap round and overlap the needle.
- **Reverse needle** (`ring.reverse`, editor toggle; not used by the game yet): the needle runs counter-clockwise and the future zones are drawn the other way.
- **Fish power meter** (HUD + practice): how much power the fish has left; **each missed section the fish regains** `ring.regain` x one perfect hit (missed = needle passed it, pressed at the wrong angle).
- **Circle** winds the hook back to the rod tip (any state; during a fight the fish is released).
- **Catch card:** after the last hit the fish is held up (animated skeleton model) with its name and weight; Square puts it in the bag (or after 7 s).
- **Fish skeleton** (`js/fishrig.js`, `data/fishrig.json` + `js/fishrig_fallback.js`, `node tools/sync-fishrig-fallback.js`): bones head / jaw / lipU / lipL / body1 / root / body2 / body3 / tail1 / tail2 / tailfin / dorsal / anal / pectL / pectR; nested so a wave sent down the spine bends the fish; the jaw and lips open and close. One skeleton, many fish: per fish `rig` = skeleton + length / height / width + colours + `extra` markings. The fish swims round the float during the fight (faster while it has power) and is shown on the catch card.
- Tests: `tools/test-fishing-flow.js` (stubbed full cast -> bite -> fight -> catch card -> bag, cancel, level 3 angle, reverse), `tools/test-fishrig.js`, `tools/test-ringgame.js`.

## Update 21 - body-part aiming / detection and car mounts
- **Tags:** every bone has a `tag` (head, torso, pelvis, larm, rarm, lleg, rleg, tail ... list + damage groups in `data/bodyparts.json`, fallback `js/bodyparts_fallback.js`, `node tools/sync-bodyparts-fallback.js`). A skeleton without tags gets them guessed from the bone names. A bone can also carry a hit capsule `hit:{a,b,r}` (bone space); the Skeletons tab has a Tag chooser and Hit radius per bone.
- **Hits:** projectile weapons (guns, sniper, bow / arrows, traps) now test their path from the last frame to this frame against the capsules of the target's skeleton (players and animals that have one), so fast shots cannot skip through and the first part touched is the one hit. Damage = base x group multiplier: head x2, torso / pelvis / body x1, limbs and tail x0.5 (`multipliers` in bodyparts.json). A floating "HEAD 40" appears at the hit point (`hitText`); the damage label also says the part. Targets without tagged bones keep the old sphere test. Rockets / explosions, melee and spells are unchanged.
- **Part tags** (Part editor -> Tag, also for tile parts): `pelvis` (seat), `foot` (pedal), `hand` (steering wheel); `seat` / `pedal` / `wheel` also work. When a character drives, `BodyParts.poseSeated` puts the hips on the seat part, solves the legs to the pedals and the arms to the wheel (two-bone solve). The built-in car now carries these mount points; a car made from tile parts uses its own tagged parts.
- Tests: `node tools/test-bodyparts.js`.

## Update 22 - Level Painter options, oxygen meter, Blueprints

**Level Painter**: the level options that lived in the World/Group window (save / load slots, export / import, create or resize the map, Level Properties, CGI panel, Clear Flat) are now in the painter under LEVEL -> "Level options". The World window is now Group / Multiplayer only. Opening the painter shows a centred "Preparing the Level Painter..." message while the map is read; Scatter and Apply-image show one too. Zoom: mouse wheel (at the cursor), `+` / `-`, `0` = fit, the on-screen -/+/Fit bar, or the pad stick clicks.

**Swimming**: the oxygen bar is shown the whole time you are in water and until it has refilled.

**Blueprints** (Dragon Quest Builders style). Save a selection as a special object as before, then make a weapon of type `blueprint` (Studio > Weapons; sample: "Blueprint") and pick the object, mode, and reward (item and/or XP).
- Equip it and aim: the object's shadow shows green where it fits, red where tiles are in the way. Its materials list ("34 dirt, 1 table, 1 door") is in the HUD.
- Fire places it as shadow boxes tied to that object (several can exist at once).
- Put the right tile in the right cell and the percentage rises; wrong tiles in a cell get a red outline; correct ones stay. Walk into a shadow to see what is left and the percentage.
- Easy mode: stand inside with the materials in your bag and press B (player 2: M, pad: Triangle) to Build. Hard mode: place everything by hand. A weapon's own mode wins; blank uses `state.blueprintMode` (default easy).
- 100%: the shadow goes, the build stays, you get the reward, a fanfare, vibration and a message.
- Logic is in `js/blueprint15.js`; `node tools/test-blueprints.js`.

**Fix (22b)**: item / food models that use a voxel object (or any saved voxel part) now show on the map. The game never loaded the saved voxel models, so the part resolved to nothing. `main.js` now loads them at start, placed pickups refresh when a voxel model is saved, and an item whose model comes out empty falls back to the plain pickup shape (it used to crash with no model).

**Blueprints (22c)**: fixed Square not placing (the `blueprint` type was missing from the special-weapon lists in gameplay.js). Equipped, the HUD lists the requirements with how many you carry. Easy-mode Build (Square with the blueprint equipped inside the blue blocks, or Triangle / B) now bursts the blue away and builds the real blocks bottom to top, faster and faster: at most 5 s in total and never more than 250 ms between blocks. Finishing (easy or hard) bursts the blue, throws confetti and shows a reward card. Inside an unfinished blueprint, Circle / V opens cancel: Square / 1 keeps the placed blocks, Triangle / 2 takes them back into the bag (blocks that were already there before placing are never taken).

## Update 23 - Fishing Gun, fishing regions, game clock and profiles

**Fishing Gun** (edit mode, `js/fishregion.js`): works like the Path Gun. Square on a water tile traces the outline of the whole connected water surface and makes a polygon region (a point at every corner, drawn as a see-through shape). Square on an orange point grabs / drops it (it follows the aimed tile), Square on a small cyan mid-edge point inserts a new point, Circle (key C) cancels, R3 (X / Delete) deletes a point, Triangle (P) opens the region properties: name, seasons, time window, the fish that can be caught with chance % and a per-day limit.

**Level fishing**: Level Properties (in the Level Painter, Level options) has "Level fishing..." with the same properties. When a cast lands, the region under the hook is used; no region = the level's pool; a level with neither keeps the old bait behaviour. A pool only offers fish that are in season, inside the time window and not used up for today; chances are percentages of one cast (the rest = nothing bites). A landed fish uses up one of its daily catches, a fish that runs away does not. Regions and level fishing are saved with the level (`fishing`).

**Save profiles and the game clock** (`js/savegame.js`): one global object (clock, season, user, stats, progress, fishing catches). Clock speed = game seconds per real second (default 10); 4 seasons x 30 days; it only runs while playing. Profiles are saved in the browser (autosave) and can be exported / imported as .json: Settings / Profiles window (the button that used to say Group / Multiplayer). The date, season and time show on screen; each view has a "Show date / season / time on screen" property (View editor) to turn it off.

**Blueprint materials (23b)**: a blueprint now asks for what its tiles drop when destroyed (BLOCK_DEFS drop), so a tree costs wood + fibre, not wood + leaves. The same materials are used for the requirement list, the Build cost and "reclaim". Tiles that drop nothing are free.

## Update 24 - Surgery game

Open it with the **🩺 Surgery** button (top bar): the Animal ward lists the injured animals (data/surgery.json `patients`), pick one, pick a difficulty, Start. Stages: Scan, Shave, Gel, Scalpel, Inject, Extract, Syringe, Suture, Bandage. Pad: left stick moves, Square starts / stops a tool, R2 = hold to work, X = place / stitch, Circle puts the tool down, Start quits. Keyboard: WASD / arrows, Space = Square, Shift or R = R2, Enter or X = X, C = Circle, Esc = quit.

Each wound site is a rectangle (the site area) around several circles; a circle can hide a foreign object, poison, or both. A stage is 100% when its whole site area / every circle is done (shave all hair in the site area, gel it, cut side to side, inject / suck every circle fully, pull every object out slowly in its direction - wrong direction or too fast adds pain and bleeding, stitches alternating across the wound covering 80%, bandage over the whole wound).

Difficulty (edit it in the ward window, saved in the browser; or data/surgery.json): which stages (fewer = easier), helpers that show where to work, wound sites and circles per site, chance of object / poison, poison amount, how deeply objects are embedded, hair amount (0 = none), timers (ideal time = good score, longer = poor, far longer = the patient is lost; a stage timer starts with its first action), pain the animal can take, bandage size and the reward. Rules are in `js/surgery.js` (tested by `node tools/test-surgery.js`), drawing and the ward in `js/surgery_ui.js`.

## Update 25 - Sewing machine mini games
The existing Sewing Machine (craft `sewing`) now runs a sewing game when you press Make with a valid recipe in the slots (`"minigame":"sewing"`, `"minigameMode":"choose|manual|auto"`, `"passScore":50` in `data/crafts.json`; also editable in the craft editor). Reach the pass score and the item is made; below it nothing is used and you can retry. Esc cancels.
The pattern is black lines on white, drawn from polygon data (`data/sewing.json`, run `node tools/sync-sewing-fallback.js` after editing) or from a loaded image (`Sewing.start({image:url})`).
- **Manual**: stick moves the needle, Square puts it down (sewing mode, no moving). Stick left/right turns the red arrow; tilt = length. X stitches (yellow) to the tip. Square lifts again.
- **Automatic**: Square puts the foot down; left/right turns the whole picture round the needle, the red line points up; hold X to sew, a stitch is laid each stitch length. Square lifts it.
- Camera is always on the needle. Score = share of stitch length inside the black lines, reduced if lines are left unstitched (full marks need 90% covered). Stitches turn orange / red when off the line. Circle finishes (also automatic at 97% covered).
Pad: stick / Square / X / Circle. Keyboard: WASD, Space, Enter or X, C, Esc. Test: `node tools/test-sewing.js`.

## Update 26 - Milking game
Walk up to a cow (`kind: 'cow'`): the toast says "Square: milk the cow", Square opens the game (hooked in `GameplayEngine.performPriorityAction`, so it needs a free Square, e.g. no weapon bound to it). You look up at the cow's teats with an empty bucket beneath.
Two vertical bars, one per teat (left = L2, right = R2). Each has a green effective area and a thin marker sweeping top to bottom and back; the right marker is the mirror of the left, so exactly one bar is active (marker moving down). Hold the bar's trigger while its marker is inside the green: the teat is pulled, milk squirts into the bucket and the longer you hold the more it gives. Correct timing speeds the markers up; a trigger held outside the area, or on the inactive bar, slows them. Fill the bucket as fast as you can; 3 / 2 / 1 stars by time against a par time. Reward: 1 `milk` item per litre (new item `milk`). The cow rests for a while afterwards.
Settings (before each game: Up/Down, Left/Right, X to start; stored in localStorage and defaults in `data/milking.json`, then `node tools/sync-milking-fallback.js`): bucket size, litres per second of pulling ("amount per pull"), green area size, start / top speed, cow rest time.
Keys: A / Left = L2, D / Right = R2, X / Enter start, C / Esc leave. Test: `node tools/test-milking.js`.

## Update 27 - Plant pruner game
Open it from the 🌱 Plants button, or from any tile whose metadata is `{ "interact": "plantgame", "label": "Plant pot" }` (Fire / Square next to it). Rules are in `js/plantsim.js` (pure, tested by `node tools/test-plants.js`), the screen is `js/plantgame.js`, all data is `data/plants.json` (run `node tools/sync-plants-fallback.js` after editing).
- **Setup**: seed (tomato, chilli, blueberry), pot size + material (9 pots), soil (4), planting depth, watering amount, location (sun / shade / dark cupboard, each with its own light and temperature swing).
- **Growth** (speed follows the plant's vigor = temperature x light x water x soil x bugs x dryness): germinates (depth matters), sprouts upwards, splits in two, leaves, taller / thicker / more branches, buds, flowers (shape and colour per plant), fruit, ripe = harvest window (real days), then rotten. Leaves and branches dry out (brown, then leaves fall), greenfly-like bugs appear and spread. Overwatering spills and stresses, no water dries it.
- **Tools**: pruners (cut a branch where the crosshair is: the part beyond it goes, new shoots may sprout round the cut; or snip a leaf / bud / fruit), pluck (leaves and fruit; harvested fruit goes into the inventory as tomato / chilli / blueberry), bug spray (clears bugs near the crosshair), watering can.
- **Controls**: left stick aims the crosshair, right stick or arrows turn the plant in 3D (pitch too), L2/R2 or +/- zoom, Triangle (Tab) next tool, Square (Space / Enter / X) uses it, L1/R1 (Q/E) slower/faster (1x, 4x, 16x, paused), Start / Circle / Esc menu.
- **Menu**: change location, watering amount, speed, add / remove / switch on and off gadgets per area (thermometer shows the temperature, fan, heater, heat lamp, LED grow light, automatic watering), Save & leave (resume from the setup screen), end the game.
- **Configs**: the setup screen's "Edit plant configs": growth rate, height grown, split / leaf / bud ages, bud / flower / fruit times, harvest window, temperatures, light, thirst, sizes, flower shape / colour, fruit shape / colour, and the studio voxel objects used for the leaf, flower, fruit and the pot (empty = built-in shape). Stored in the browser; the JSON can also be edited directly.

## Update 28 - issues
- **L3 menus**: the properties screen crashed on rows with fixed option lists (arrow trap emitter side, door level...), which is why it showed no text - fixed. New L3 rows: **chest** (label, colour, locked + key item, breakable, editable in play, contents), **moving platforms / spinners** (speed, distance, size), **teleports** (portal number, role, choose the exact target tile), **cars** (top speed, acceleration, brakes, steering; stand next to the car), jump / sticky tiles (strength, durations). Changes apply immediately and are saved with the level. A destroyed chest (breakable, by spells / explosions) drops its contents.
- **Square near animals / players**: 1st operate on an injured animal (surgery game) or help a hurt player with food, 2nd caring (milk a cow, shear a sheep for wool), 3rd the equipped tool / interactions.
- **Hold slots**: 8 by default; empty slots can be selected with L1 / R1 (Square then does no weapon action but still opens doors, sits, picks up arrows and interacts with objects). Pickups fill free hold slots first (weapons, food), then the bag. Swap in the character menu (Bag & Hold tab).
- **Supply chests** on the west side of the starting map (x -30): Materials, Weapons, Food, Fish, Blueprints, Key items, Accessories.
- **Models**: fish items now exist as inventory items with their real fish model / icon (new Fish and Blueprints tabs); a studio voxel model with the same id as an item (e.g. `bread`) is used as that item's 3D model everywhere (map, inventory, studio previews).
- **Recipes**: all ingredients/outputs checked by `node tools/test-recipes.js`; new sewing recipes spin thread from wool and weave fabric from thread; sheep give wool.
- **Labels**: press Triangle next to any object (shop, crafting table, switch...) in play mode to rename it; chests keep colour + label editing.
- **Fish catch** now has the blueprint celebration (confetti, card, fanfare); Circle closes the fish card.

## Update 29 - plant pots, the camera and the net

**Plants (issue fix).** X / Enter on a value row of the plant screens (Seed, Pot, Soil, depth, location...) used to do nothing - it now steps the value forward (Left / Right still go both ways). New tile **plant_pot** (Interactables group, 3 are in the default map west side): every pot block owns its own plant (`b.meta.pot`), grows in the world (90 s per plant day, `settings.potDaySeconds` in plants.json) and is drawn in the pot (stems, leaves, buds, flowers, fruit, dry / ripe / rotten colours). Square next to a pot: **Plant** (empty pot) or **Maintain / View / Clear** (planted). Maintain = the full pruner game on that pot's plant, View = look only, Clear needs a second press to confirm.

**Camera** (`js/camera15.js`, weapons `camera_basic`, `camera_pro`, `camera_retro`). Weapon fields: can zoom, max zoom, memory, colour depth (full / 16 / bw), night vision (none / bw / green), object detection, motion detection, waterproof. Square opens the viewfinder (switches to first person, + / - or L2 / R2 zoom), Square again is the shutter (click sound, vibration, flash), Circle / V puts it away. A picture is JSON: the blocks, animals, enemies, players, items and spells in the frame plus the camera view (`localStorage` key `bf_pictures_v1`, per player). With object detection the picture also stores `detect` = counts of tiles / animals / enemies / items (`Camera15.count(p, 'blue_butterfly', 3)` for quests). Motion detection shoots by itself when an animal in view moves. Not waterproof = no shots in water, no night vision = no shots at night. User menu has a new **Pictures** tab: browse (left / right), zoom (up / down), Cross = show the item list (only when detection was on), Square / F = delete. The preview redraws the saved data with the saved view, colour depth and night-vision filter.

**Net** (`js/net15.js`, weapon `bug_net`, fields `length` and `netsize`). Square swipes right to left; the net head is a circle of diameter `netsize` at distance `length`; any animal smaller than `netsize` that touches it is removed from the map and `caught_<kind>` (e.g. `caught_blue_butterfly`, else `caught_critter`) goes into the bag.

Tests: `node tools/test-camera.js`, `node tools/test-plantpots.js`.

## Update 29b - query language, talk engine and the Talk & Query editor

**Why the 🌱 Plants button did nothing:** `plantsim.js`, `plantgame.js` and `plants_fallback.js` were never loaded by `index.html` (so `window.Plants` did not exist). They are now.

**Query language** (`js/qlang/`): `core.js` (tokenizer, parser, evaluator, word registry, no game code), `builtins.js` (var / setbit / maths / say), `game.js` (inventory, stat, time, season, tile, entity, player, quest, toast, game). All the examples of the design work: `IF inventory contains apple 3 and sword 3` (1 / 0), `? inventory apple`, `Stat Hp += 10`, `Inventory apple 1`, `Var tval = 1`, `tval4 = 1`, `If tval = 3 then 1 else 0`, `Setbit tval 4 1`, `If ((tval+tval1)-tval3) = 3 then 1 else 0`. Statements end at a new line or `;`; `{ ... }` groups statements; `if` nests; `and or not` and `&& || !` work; `"text"`, `$var`, `(expr)` as arguments. A word at the start of a statement is a COMMAND (`inventory apple 1`), inside an expression or after `?` it is a QUESTION (`? inventory apple`, `time hour >= 20`, `tile count grass 0 0 0 10 5 10`, `tile at 3 1 4`, `entity count blue_butterfly`, `? quest bridge = "done"`). Read-only words used with `=` compare. Variables, quest status and talk positions are saved in localStorage (`bf_qstate_v1`).
**Expanding it:** one `Q.registerNamespace('word', { query, command, doc, usage, examples })` call adds a word (the editor's reference lists it automatically); `Q.registerMacro` / the editor's "Add a keyword" makes new words from existing code with `$1 $2` arguments, no JavaScript. `Q.run(code, { p, roles, b })` is the one entry point, so doors, fire buttons and spells can use it later (not wired yet).

**Talk engine** (`js/talk/`): `engine.js` (parser + state machine, pure), `store.js` (library, localStorage overlay, import / export), `ui.js` (the in-game window: typewriter text, X = show all / next, items grid, options, Circle = leave), `editor.js`. Talk files are `data/talk/*.json` (`{ id, name, description, speed, script }`; `index.json` + `js/talk_fallback.js` come from `node tools/sync-talk-fallback.js`). Tags: `<talk n|p|u2\text\<t>`, `<ic [reward]\<ig item n ...>`, `<option> <o key\text`, `<if\query` with `<if true` / `<if false` lines, `<jump <label>`, `<jumpif q\label>`, `<ir> <ia> <SR> <C> <R> <R?> <S> <E> <set usr2\player2> <q code> <speed n>`, text tags `<hro> <nme> <usr2> <? query> <$var>`; `Talk.registerTag` adds tags (anim / icon / snd are passed on as `extra`). The spec's two examples are in `data/talk/bridge_builder.json` and `mountain_door.json`.
**Using it:** tile `npc_talker` (interact `talk`; two are in the default map west side); its Level Properties (Triangle in edit mode) have a "Talk file" choice. Any tile whose metadata is `{ "interact": "talk", "talk": "<file id>" }` is talkable. The 💬 Talk & Query button opens the editor (keyboard / mouse; no joypad navigation yet): lint as you type, ▶ Test the talk in the real window, ▶ Run for query code, save, download / import .json, reference list that inserts words, and "Add a keyword".

Tests: `node tools/test-qlang.js`, `node tools/test-talk.js`, `node tools/test-qgame.js`.

## Update 31

**Fixes**: Plants button / plant-pot L3 rows (pot, soil, location, seconds per day); fire next to a plant pot opens it instead of the destroy gun (edit mode); spinner L3 size changes now rebuild its mesh; food held in the hand shows its voxel model; bread tile/pickup uses the item's voxel model; hold slots are 9; a new game starts with sword / simple gun / stick (+ punch, shield), everything else sits in the level's supply chests (new **Misc** chest for items that fit no other chest); menus and the surgery ward no longer let the pad move the map (`js/padnav.js` makes the surgery ward and Talk editor pad-navigable); butterflies + ladybirds on the default map for the net.

**Camera v2** (`js/camera15.js`): a picture is now a named scene list, not coloured boxes. `pic.v = 2`, `pic.tiles = [{n:name,x,y,z,p?:[x,y,z],r?:[rx,ry,rz],s?:[..],f?:{x,z},props?:{...}}]` scanned top-left → bottom-right (spinner angle/size, platform position, facing, tile meta), `pic.ents` (animals with `yaw`/`sc`, players, items, spells). The preview rebuilds a Three.js scene from the libraries by name (`WorldEngine.createSpecialBlockMesh`, `AnimalEngine.build`, item models) and renders it with a shared offscreen renderer; colour depth / night vision are applied as a 2D filter afterwards. v1 pictures still render with the old box renderer. Pictures tab: **Export** (one), **Export all**, **Import .json** (single picture, array, or `{pictures:[…]}`).

**Studio**: fish are previewed in the Fishing tab, the fish editor and the new **Fish** tab (model: skeleton, size, colours); fish skeletons are listed in the **Skeletons** tab (badge FISH) and editable (bones, shapes, swim). `FishRig.save()` writes data/fishrig.json via the dev server or a browser overlay. Tile shapes plane / torus / ring / disc / edited mesh are stored as the studio's exact primitive (`part.prim`) so they no longer turn into cubes.

**Performance**: Level Properties has *Triangle budget for 60fps (one view)* (default 500 000). In edit mode `js/budget.js` shows a live meter (triangles, draw calls, 1P–4P fit). 

**Merged terrain (hybrid chunk meshing)**: while *playing* (not editing), plain opaque cubes (grass, dirt, mud, stone, building, wood, iron) are greedily merged by `js/chunkmesh.js` into big quads per 16x16x16 chunk, hidden faces dropped (a 16x16x3 slab: 9216 -> 12 triangles). Placing or breaking a tile re-meshes only the chunks it touches (hybrid), so `breakable` can stay on; a fully broken level falls back to roughly the old cost. Rotated / scaled / textured tiles stay instanced. Level property **Merge terrain into big surfaces while playing** (`mergeStatic`, default on) turns it off. Picking maps a hit on a merged mesh back to its tile (`input.js`). The edit-mode meter shows both the edit cost and the estimated play cost. Test: `node tools/test-chunkmesh.js`.

## Update 34 - issues
- **Fire dead at NPCs**: a talk that ended on its first step (the Mountain Guide on a second visit) stayed "active", so no NPC could be talked to again until reload. Fixed; a saved place on an `<if ...>` answer now asks the question again (old saves included).
- **Mountain task**: nothing on the map could set `tval4`. A **Mountain Door** now stands just south of the guide (Fire to knock). Door property `knockVar` = talk variable set to 1 on first opening.
- **L1 / R1**: order is punch, weapons, shield; one item per press; empty slots are skipped (click them on the hotbar to select an empty hand).
- **Match timer**: waits while a single player is in a talk / plant / shop screen; plant and talk screens close (plant saved) when time is up.
- **Pots**: planted pots show a plant label in the fruit colour; a plant is drawn as one merged mesh (fewer draw calls).
- **Delete saved data**: Settings / Profiles > Plants, NPC talks & quests, or Both (press twice).

## Update 35 - names
- **Character name**: edit mode, aim at a talking character, L3 (or V) > Change the character name. (Triangle in play also renames it.) Saved with the level.
- **Your name**: Settings / Profiles > Your name > Change. Used for player 1 in talk (`<hro>`). Players 2+ stay "Player N".
- `js/nameentry.js`: on-screen keyboard for joypads; typing on a keyboard works too.

## Update 36
- Talk: items on a line (`<ic\<ig ...`) show with that line, stay while choosing Yes / No, and while the answer is checked.

## Update 37 - Global Quests
Per player quests that follow you across levels (saved in the profile).

**In game**
- Active and finished quests show top right, with progress and time left. Click it for the quest log.
- Quest log: character menu (Select, or I) > **Quests** tab. Start a waiting quest or collect a reward there.
- Notices on the right (items, XP, levels, quest events). Turn off with "Show achievements" (Quests tab or Settings / Profiles).
- Statuses: waiting > active > completed (reward not collected) > closed. A timed quest that runs out is closed as failed, for good.

**Editor** (Quests tab or Settings / Profiles > Quest editor): add, edit, delete, export one / ticked / all, import as new or overwrite by name.
Saves to `data/quests.json` ("quests" and "questSettings"; quest givers are untouched) with `tools/devserver.py`, otherwise in the browser. Typing needs a keyboard.
If you edit the file by hand, run `node tools/sync-invdata-fallback.js`.

**Requirements** are script lines (the talk language); all must be true.

| Line | Meaning |
|---|---|
| `hasinventory apple 5` | at least 5 in your inventory now |
| `collected apple 5` | 5 gained since the quest started |
| `defeated cow 3` / `defeated 10` | defeats since the quest started (other players are `player`) |
| `jumped 6`, `walked 1000` | since the quest started |
| `haslevel 5`, `hasxp 200`, `hascoins 50` | current values |
| `questdone apples_5` | another quest finished |

Any other expression works too, e.g. `stat hp >= 50`. Add ` :: friendly text` to change what the player sees.
New words go in `js/quests.js` (`word(...)`).

**Giving quests**: "Add when" script (`1` = straight away, `hasinventory apple 1` = on first apple), "Given by talking to the giver"
(match the character's name or talk id), or in a talk file `<q quest add apples_5`. Also `quest collect|done|fail|reset <id>`.

**Limits**: inventory, level and XP still reset when the page is reloaded (as before). Quest status and the jump / walk / defeat counts are saved.
Tests: `node tools/test-quests.js`.

## Update 38
- **Joypad and settings screens**: while a settings screen, menu or the F3 bar is open, the pad no longer moves or acts in the game. A button still held when you close it is ignored until released.
- **Camera pictures**: right stick (or mouse drag) pans, L2 / R2, up / down or the wheel zooms. Pictures now also show the zoom they were taken with.
- **Sewing**: stitches are drawn as separate stitches, each one only after a full stitch length. Set the length with left / right on the Manual / Automatic choice screen
  (default in `data/sewing.json`). The choice screen is no longer skipped by the button that opened the machine. In Manual the arrow follows the stick's angle and tilt, and is hidden when the stick is let go.
- **Textures and speed**: a plain textured cube is now drawn in the same fast batch as an untextured one; a tile returns to the batch as soon as its texture is removed.
  Studio: "Remove all textures" and "Turn edited meshes into plain boxes" (tile editor and shape editor). Level Properties: "Show textures on tiles" (level tiles and placed objects; characters keep theirs).

## Update 39
- **Quest blueprints**: the quest editor has "Blueprint to build" (a saved object, x y z, level, "Where I stand"). It is placed while the quest is active, turns gold when built and is removed when the reward is collected. Script words: `blueprintexists <object> x y z`, `blueprintplace <object> x y z`, `blueprintdone [<object> x y z]`.
- **Animal foods**: hold a liked item and the animal follows and eats it; a disliked one makes it run away, attack or grow weak. Set them in Studio > Animals. Defaults: cow likes apple and bread, sheep fibre and apple, chicken worm and flour. Move materials to a hold slot in Bag & Hold.
- **Insects**: new Studio tab. Butterflies and ladybird use the new "insect" skeleton; a spider (new "spider" skeleton) is there for later use and is not placed on any map. Parts and animations are edited under the Parts / Animations tabs.
- **Trees and rocks**: outside edit mode, an axe fells a whole tree and a pickaxe breaks a whole rock. Objects pasted or built from a blueprint remember their blocks. Obj menu > Triangle > Tag: auto, tree, log, rock, not harvestable. Built-in trees are recognised by their trunk and leaves.
- Tests: `tools/test-harvest.js`, `tools/test-animalfood.js`, `tools/test-quests.js`.

## Update 40 - fire, water, throwing, turrets, possession, clone, code regions

**New tools** (weapon list): Matches, Fire Bow, Water Bow, Bucket, Water Balloon, Snowball, Ball Gun, Turret Remote, Possess, Clone. **New edit tool:** Code Region.
**New tiles:** thorns, vines, dry wood, ash, and animal tiles for frog, fish, monkey, elephant.

**Fire and water**
- Every block can be burnable or not: L3 / V menu on the block > Fire (burnable, burn time, leaves ash or nothing).
- Fire spreads to dry flammable neighbours. Burnt thorns and vines disappear; dry wood turns to ash. Returning to edit mode restores burnt blocks.
- Water puts fire out and keeps the block wet for 10s. A splashed player takes no fire damage for 3s.
- Bucket: Square at water fills it, Square near fire empties it.
- Wooden arrows burn up in flames; bullets pass through. A turret bullet burns only if its studio name contains "arrow" or "wood".

**Throwing and aiming**
- Balloon / snowball: Square for aim mode, left stick aims, hold Square to charge, release to throw, Circle cancels.
- A landing marker shows while charging: bow, balloon, snowball, fishing (red = no water there), tennis ball, ball mode.
- **Changed:** the normal bow is now hold-to-draw, release to shoot.
- Ball Gun balls fly straight, bounce at the angle they hit (turned blocks too) and trigger hit switches.
- Pushed blocks glide. Crouch and walk away from a crate to pull it.

**Turrets:** L3 / V menu on any block > "This block is a turret": auto or manual, bullet speed, cooldown, range, angle arc, power, defence,
energy (the turret's health), bullet, strong against (x2), weak against (x0.5). Auto fires at things that move. Turret Remote fires the manual ones,
never at the person holding it.

**Possession:** Square shows the ring, move it onto a creature (green), Square again (range 7 tiles). Square then does the creature's action,
Triangle returns. Your body stays behind: if it is destroyed you respawn; if the creature is destroyed you return to your body.
Abilities per creature: walk, jump, climb, swim, shoot, push, switch, door, items. Change them for one creature with L3 on its path point.

**Clone:** Square records, Square again stops (max 20s), Triangle plays. Replays movement and weapon actions, but not ball mode, tennis,
fishing, grapple, control rocket, wand, flute, boomerang, map or camera.

**Code regions:** with the Code Region tool, Square adds corners, press on the first corner to close; Circle removes a corner; Square inside a
region edits it (mouse and keyboard needed to type). Flip-flop or continuous, cooldown, block movement, on / off.
Script words: `hurt 5`, `savepoint`, `switches reset`, `region on|off|toggle <name>`, `warp x y z`, `warp level <name> x y z`.

Tests: `node tools/test-elements.js`.

## Update 41 - life cycles and pets

**Life cycles** (Studio > Life cycles): name, description, animal or plant, and stages. Each stage has a 3D model (animal, studio character, tile or
built-in shape), a duration (minutes, hours, days, months, years), food and amount every interval, water, and for plants a temperature range and harvest.
- Rating out of 100 = how well each interval's needs were met. Below the stage's pass mark (50 by default), or below every branch, the stage starts again.
- Branches have a required rating. Among those reached, the closer the rating the likelier: rating 80 with branches 70 / 80 / 90 gives 1/3, 2/3, none.
- A last stage with a duration ends in death; with duration 0 it lives forever.
- Time is the game clock (Settings > Profiles sets its speed), so it only passes while playing. A month is 30 game days, a year 120.
- Samples: Butterfly (three colours), Bear (baby bear to bear), Tomato plant. Data: `data/lifecycles.json`.

**Pets**
- Offered after you operate on a hurt animal (on the map or in the ward) or catch something with the net. Name it; up to 5 each.
- A pet starts at the stage that uses its animal type (bear at Bear, baby bear at Baby bear). Animals with no cycle can still be pets.
- It follows you. Face it and press Square: stage, needs, feed, give a gift, rename, release.
- Gifts: after 2 to 4 of an item the pet decides to like or dislike it, and each further one strengthens that. The same item counts once per
  10 game minutes. A liked gift adds up to 5 to the current stage rating, a disliked one takes it away (10 at most per stage).

**Grow plots:** place the "Grow Plot" tile, face it in play, press Square and sow. Water with the bucket, water balloon or water arrow;
a plot beside water waters itself. Fire nearby warms it by 10 degrees.

Tests: `node tools/test-life.js`.

## Update 42 - enemies

**Where to find them**
- Edit mode: the **👾 Enemy** entry (palette, next to the swing and slide) places an enemy like a sheep. Move its path points with the Path Gun. **L3 on a path point** swaps which enemy it is.
- Switches: **L3 on a switch > Enemies > Spawns enemy** (how many, where, only once).
- Query code (talk files, code regions): `enemy spawn <id> <x> <z>`, `enemy clear`, `enemy count [id]`.
- Character Studio: tabs **Enemies**, **Behaviours** and **Enemy moves**. Data is `data/enemies.json` (also saved in the level: which enemy stands where).

**What an enemy has**: name, description, type, level, XP, loot with chances, model (animal, studio character or `tile:<name>`), size, element, weak to (x1.5), resists (x0.5), HP, MP, speed, attack, defence, evasion, moves, carried cure items, sight, respawn time, path, and animations for standing / moving / hurt / dying.

**Turns**: after each action the enemy waits `20 / speed` seconds (0.5 - 12). Its behaviours are tried from the top until one action works.

**Behaviour scripts** (one line each, reusable by many enemies):
```
if hero level - self level > 10 then flee
if self hppct < 50 and self has item potion then use item potion
if self hppct < 50 then cure spell
find nearest
cast random
attack
```
- Actions (end the turn if they work): `attack [move]`, `attack now`, `cast random|<move>`, `move <move>`, `cure [spell|item]`, `use item <id>`, `flee`, `approach`, `wander`, `wait <s>`.
- Flow: `:label`, `jump label`, `skip n`, `next`, `exit`, `use <behaviour>` (run it now), `become <behaviour>` (replace this one for good), `if ... then ... else ...`.
- Queries: `self hp|hppct|mp|level|turns`, `self has cure`, `self can attack|cast|cure`, `hero level|hppct|distance`, `target distance|level|hppct`, `rand 100 < 30`.

**Moves**: a list of animations (times 0 = repeat until the action has finished), then the action (close attack, spell from the spell list, or heal). A spell's damage is applied and shown when its effect ends.

Tests: `node tools/test-enemies.js`.

## Update 43: story progression, battles, statuses

### Gating the story
- **Locked doors and chests** use a key item, as before. Put the key (for example `magic_key`) in a quest's reward items.
- **Locked switches** (new): L3 on a switch > *Locked: needs this item*.
- **Blocked paths**: place **Story Rock** tiles and set *Belongs to* (L3) to `rocks`. In the quest editor set the reward script to
  `scene play open_the_pass`. The scene points the camera at the rocks, blows them up and stores the change in the save,
  so they stay gone after loading. Edit mode shows them again.
- **Scenes**: Character Studio > Scenes (`data/scenes.json`). A switch can also play one.

### Area patterns
`single, line2, line3, line5, wide3, cross1, cross2, cone, square1, square2, diamond2`. The **Watering Can** waters the blue
tiles: level 1 one tile, level 2 that tile and two ahead, level 3 that tile and all eight around it (`upgrade watering_can`).
Spells take an area pattern, or one per level, in the spell editor (`upgrade <spell id>`).

### Statuses
Character Studio > Statuses (`data/statuses.json`). Each has a duration in turns (0 = until removed), a visual from the
spell studio and code run every turn, such as `hp -10` or `modstr -50%`. In real time a turn lasts the status's own seconds.
Spells, enemy moves and items can give or remove them. A spell plays its animation, then applies damage, statuses and code,
then shows the numbers. New items: Antidote, Wake Herb, Holy Water.

### Battles
Enemy editor > *Fights*: in real time (default), turn based, or tactics. Or in code: `battle start grumpy_ram ember_cow turns`.
- **Turn based**: two sides, speed fills the wait meter, full meters queue in order.
- **Tactics**: move on the blue tiles (by pathfinding), then act.
- Menu: Move, Attack, Magic, Item, Defend, Auto, Flee. Arrows + Enter / Esc, or D-pad + Cross / Circle.
- `battle ally <enemy id>` adds a computer-controlled ally. `learn <spell id>` teaches a spell for battles.
- A results screen shows items, EXP and stat changes.

## Update 44 - Scenes (timeline cut scenes)

Open the editor with **Scenes** on the main menu or the HUD button. The demo scene "Dark Shadow" is already there: press **Preview**.

**Start a scene from code** (quests, talk, switches, scripts): `scene play dark_shadow`, or `CutScenes.play('dark_shadow')` in JavaScript. The id is shown in Scene settings. The switch "Plays scene" list includes these scenes. The older text-script scenes still work.

### Editor
- **Add** puts characters, cameras, dialogue, titles, screen effects, lighting, sound, music, doors, blocks, spells, level loads, player control and scripts on the timeline at the red line.
- **Timeline**: click the ruler to move in time; drag dots to retime; Delete, copy/paste, Insert 1s / Remove 1s, undo.
- **Cameras**: click a camera dot to look through it, then drag in the picture (right-drag slides, wheel zooms, WASD/QE flies) to overwrite that frame. Types: free, orbit, follow, character's head, path. A new camera starts from your current view.
- **Characters**: "Walk to..." then click the ground; paths are drawn in Free view and the dots can be dragged (Shift = height).
- **Conditions**: "Only if" on a track or a dot takes the same queries as talk and quests. Dialogue can use a talk script or talk file, with choices.
- **Keys**: Space scrub, K key here, Ctrl+Z/Y undo/redo, Ctrl+S save.

### In a scene
- Dialogue is per line: wait for a button press, or advance by itself.
- Control: locked, walk only, or full. It can change part way through. If the scene is set in another level, the player walks about in that level and is returned afterwards.
- Broken/placed blocks and opened doors are undone at the end unless "Keep changes" is ticked.
- Hold Esc / Start to skip (can be turned off).

### Files
- Scenes live in `data/cutscenes.json`. Run the game with `python3 tools/devserver.py` for Save to write that file; otherwise scenes are saved in the browser. Export / Import moves them as `.json`.
- Imported sound files are stored inside the scene, as are small custom levels (`levels`).
- After editing `data/cutscenes.json`, run `node tools/sync-cutscenes-fallback.js`. Tests: `node tools/test-cutscenes.js`.
- Code: `js/scenes/` (model, director, editor, overlay, audio, store).

## Update 45 - Multiplayer party

Main menu → **🎉 Multiplayer party**. (The older Multiplayer button still works as before.)

1. **Join**: press START on a controller or ENTER on the keyboard. The keyboard player is always Player 1. Up to four players get full-height strips; five or more split into two rows (8 maximum). Each player picks a saved character (or a remembered player, marked ★), edits it, types a name, then chooses Ready.
2. **Games**: tick the games to include; they play in the order picked. Left / right changes the level of an arena game, and sets Teams (off, 2, 3 or 4).
3. **Teams** (if on): each player moves left / right onto a team. Shirts take the team colour.
4. **Briefing → countdown → play**, for each game: preview, rules and controls; everyone confirms.
5. **Scores** after each game, then the **final scoreboard** with the winner: Play again (same players and settings) or Back to menu.

- **Arena games** are the modes from data/modes.json, played at once in split screen. START / Esc pauses.
- **Take-turns games** (Milking Race, Stitch Perfect, Vet Surgery) pass from player to player; only that player's controller steers. Everyone gets the same settings.
- **Scoring**: 1st gets as many points as there are competitors, 2nd one fewer, and so on; ties share; a score of zero all round gives nothing. In take-turns games, teams compete on their average.
- Players, names and looks are remembered in the browser (localStorage). A controller is offered the player who last used it.

Files: js/party/model.js (rules, tested by `node tools/test-party.js`), js/party/party.js (screens).

### Fixes in this update
- `players is not defined` on key presses (js/input.js).
- Characters and animals stood about half a block above the ground.
- On the built-in levels, coins were drawn and collected as apples, so Coin Rush could not be scored.

## Update 46 - Boss battles

**Boss Editor** (rose button on the start menu). Three tabs: Patterns (moves strung together, with a timeline), Stages (which patterns, how fast and hard, when to move on, model change, scene), Boss and story (model, health, how the battle ends, talk, scenes, code). **Test fight** has live sliders (boss speed, warning time, tired time, damage, health), "I cannot be hurt", stage buttons and Restart.

- **Moves**: charge, spin, blast, ground ripple, chase, throw, lob, marked spell, fall and get stuck, tired, guard, wait, smash a block, pick up and throw a block, set something alight.
- **Damage windows**: each move has its own rule for its warning, attack and recovery: never, from anywhere, back, front, top, back or top, jumping on.
- **Start a fight**: a switch (L3 > Starts boss), or query code `boss start <id> [x z]` / `boss stop` / `boss won <id>`.
- **Sample bosses**: Training Boar, Ember Bull (3 stages, turns into a horse, talks first), Stone Warden (uses the arena's blocks). Test arena: `data/boss_arena.json`.
- **Saving**: with `tools/devserver.py` the editor writes `data/bosses.json`; otherwise it saves in the browser. After editing the file by hand run `node tools/sync-bosses-fallback.js`.
- The sword now damages bosses (it still does not damage ordinary animals).

Files: `js/boss/`, `data/bosses.json`, `tools/test-boss.js`.

## Update 47 - Music composer

**Open it:** 🎼 Music (main menu or edit HUD), from a Music key in the Scene editor, or from Level options.

**Composer** (`js/music/`)
- **Tracks:** piano, electric piano, organ, guitar, bass, synth bass, strings, trumpet, saxophone, flute, synth lead, 8-bit, soft pad, bells, marimba, drum kit. Volume, pan, mute, solo.
- **Notes:** click = add, drag = longer / move, right-click = delete, Select box, copy / paste / duplicate, loudness bars.
- **Beats:** drum grid (click squares) plus ready-made beats.
- **Patterns:** several per song; the *Song order* strip places them, drag a block's dark edge to repeat it.
- **Zoom:** - / + / Fit, Ctrl+wheel, row height, drag the ruler to mark a section then *Zoom to section* (This pattern / Whole song play loops the section).
- **Own instruments:** Instrument designer (waveforms or 8 harmonics, envelope, filter, vibrato...), per-drum tuning, or from a sound file (under 2 MB).
- **Files:** name + description, autosave to `data/music.json` with `tools/devserver.py` (else in the browser), ⬇ .json / ⬇ All / ⬆ Load .json. After editing the json by hand: `node tools/sync-music-fallback.js`.
- **Keys:** Space play/stop, Ctrl+Z/Y/S/C/V/D/A, Delete, arrows (Shift = octave), + / -, 1-4 tools.

**Scenes:** a Music key lists your songs; *Compose new…* / *Edit this music* open the composer and *Use in scene* returns. *Or by query* picks a name when the scene plays.

**Levels:** Level options has *Level music*, *Or pick by query*, volume, fade, loop. Saved as `levelProps.music / musicQuery / musicVolume / musicFade / musicLoop`. It plays in play mode, not while editing, and steps aside for scenes with their own music.

**Query words:** `music play "Name"`, `music stop`, `music level`, `? music current`, `? music playing`, `? music exists "Name"`, `? music find battle`, `? music count`.
Level query example: `if time night then "Night Watch" else "Village Morning"`.

Songs are found by name; a renamed song is still found by its old name. Each song carries its own copy of the custom instruments it uses.

Tests: `node tools/test-music.js`.

## Update 48 - VR view and analogue stick settings

### VR view (Meta Quest 3S)
The VR view is the first person view with your head on top: the left stick walks (relative to where you face), the right stick turns and looks, and moving your head looks and aims on top of that. Start it with **PLAY IN VR** on the main menu, the **VR** button in the top bar, or Camera Perspective > VR Headset. It shows player 1.

**Opening it on the headset.** Browsers only allow VR on `https://` or `localhost`. The simplest way from a computer:
1. Turn on Developer Mode for the headset (Meta Horizon phone app) and connect it to the computer by USB. Accept the debugging prompt in the headset.
2. `python3 tools/devserver.py` (serves port 8080)
3. `adb reverse tcp:8080 tcp:8080` (adb is part of Android platform-tools)
4. In the headset browser open `http://localhost:8080`, then press PLAY IN VR.

Alternatively put the folder on any https web host. The headset needs internet access either way (three.js and styles load from a CDN).

| Touch controller | Does |
|---|---|
| Left stick | walk |
| Right stick | turn, look up / down |
| Right trigger / left trigger | use, attack / place |
| A / B | jump / climb, back |
| Left grip / right grip | previous / next item |
| X / Y | kick / pick up, drop |
| Left stick click | crouch |
| Right stick click (hold) | re-centre |
| Both stick clicks (hold) | leave VR |

Trigger, button and grip actions follow your joypad bindings in the Controls window.

Controls window > VR headset: smooth or snap turning, snap step, picture sharpness, right stick look up/down (turn off if it feels uncomfortable), in-headset HP and messages.

Flat screens (inventory, shops, talk, editors) cannot be seen inside the headset; a note appears, and holding both stick clicks returns you to the normal screen.

### Analogue stick settings
Controls window > Analogue sticks, separately for left and right: sensitivity, centre and outer dead zones, linear or curved response with adjustable strength, flick boost (a fast push moves faster and further), invert up/down (right), and walking speed following the stick (left). The graph shows the result live. Reset Defaults restores these too. Saved in this browser. Code: `js/sticks.js`.

They apply to walking, looking, aiming, car steering, the Level Painter cursor, the camera album, surgery and sewing. Menu navigation and spell gestures keep their own fixed thresholds.

**Changed feel:** the controller used to be read several times per frame, so the right stick turned about four times faster than designed. That is fixed. For the old speed set right stick Sensitivity to 400%.

Code: `js/vrview.js`. Test: `node tools/test-vr.js`.

## Update 49 - Kitchen (cooking mini games)

Open it with **KITCHEN** on the main menu or the **Kitchen** button in the top bar, choose a recipe and follow the card on the left. Each step is scored; the finished dish goes into player 1's bag. Ingredients are free. Change station with **L1 / R1** (Tab) or click the tabs.

| Station | Controller | Keyboard / mouse |
|---|---|---|
| Chop | L stick moves the knife, R stick turns it, A or R2 chops, Y squares it, B undoes, X finishes | WASD, arrows / wheel, Space or click, V, C, Enter |
| Measure | choose with stick / D-pad, A picks up, R2 tilts more, L2 tilts back, X when enough | J L, Space, E, Q, Enter |
| Mix | circle the sticks as the card shows | WASD and arrows, or drag (left and right button) |
| Hob | D-pad up/down gas, L stick moves the pan (wiggle to shake), R stick tilts, R3 or Y flips; move over the plate and tilt to serve, X takes it off | I K, WASD, arrows, F or V, Enter |
| Oven / Microwave / Fridge | left/right setting, up/down shelf, A on/off, Y door, X in/out, L2 R2 timer | J L, I K, Space, V, Enter, Q E |
| Blender | hold R2, X pours | E or hold the mouse button, Enter |
| Plate / sauce | L stick + A to pick up and put down, R stick turns; hold R2 to squeeze sauce, Y wipes, X done | drag; hold the button to squeeze |

Press Start / Esc twice to give up a recipe. Appliances keep running while you work elsewhere (1 second = 1 kitchen minute).

Recipes and ingredients are in `data/cooking.json` (then run `node tools/sync-cooking-fallback.js`). Step types: `cut` (slice or dice, size in mm), `pour`, `mix` (stick turns), `fry`, `oven`, `microwave`, `chill`, `blend`, `plate`, `sauce` (spiral, zigzag or ring). A step follows the one before unless it lists `needs`. Code: `js/cooking/`; tests: `node tools/test-cooking.js`. Three dishes were added to `data/foods.json`.

Also fixed: a keyboard error (`isRepeat`) that stopped arrow keys and Space working in menus.

The kitchen is a flat screen and cannot be seen inside a VR headset.

## Update 50 - Washing up

A restaurant sink mini game. Open it with **Washing up** on the HUD or the main menu, or `Washing.open({ shift: 'lunch' })`.

| Action | Controller | Keyboard |
|---|---|---|
| Pick up the next item (empty hands only) | R2 | E |
| Put it away (clean or not) | L2 | Q |
| Scrub | left / right stick patterns | WASD / arrows |
| Give up, leave | B or Start (twice during a shift) | Esc or C |

Each move in an item's pattern removes one stain. Moves in a boxed group can be done together or one after the other.
Score is how much was cleaned, with up to 40% of it depending on time against the target, less one point per wrong move (15 at most).
Three stars needs every item clean and 85 points. Coins are paid for two or three stars.

Items, patterns, shifts, target times and pay are in `data/washing.json`. Patterns use the spell motion characters
(`7979` = right stick up, down, up, down; `[5C]` = left clockwise with right anticlockwise).
After editing it run `node tools/sync-washing-fallback.js`. Rules test: `node tools/test-washing.js`.

## Update 51 - Jobs (tagged source to tagged target)

One template for many games, played in the 3D world. Open with **Jobs** on the HUD or main menu, or `Jobs.start('postman')`.
Your own world is put aside while you work and restored when you leave.

| Venue | Games |
|---|---|
| Restaurant | Waiter, Food Delivery, Restaurant Clean-up, Washing Up |
| Supermarket | Till, Shopping, Aisle Clean-up, Grocery Delivery |
| Around Town | Postman, Taxi, Toy Tidy-up, Runaway Dogs |

| Action | Controller | Keyboard |
|---|---|---|
| Pick up / hand over | R2 or Square | R or F |
| Put down | L2 | K |
| Get in / out of a car | Square / Circle | F / X |
| Let a taxi passenger out | R2 | R |
| Leave | hold L2 with empty hands, or **Leave job** | **Leave job** |

Jobs are played by player 1.

### Making your own
Add an entry to `data/jobs.json`, then run `node tools/sync-jobs-fallback.js` and `node tools/test-jobs.js`.

* `things` (sources): `tags`, `name`, `model`, `color`, `pos [x,z]` (or a random one from the job's `spots`), `after` (seconds before it appears),
  `reusable` (a tool such as a mop), `required: false` (a distractor), `via` (a station it must pass), `ride` (gets into your car), `flee` (runs away).
* `places` (targets): `tags`, `name`, `model`, `color`, `pos`, `after`, `need` (how many it takes), `must` (needed to finish, for tool jobs), `station`.
* A thing is accepted by a place when they share any tag.
* Job settings: `radius`, `grab`, `capacity`, `pay`, `tip`, `patience`, `penalty`, `time`, `showList`.
* `level`: `floor` tile, `size [halfWidth, halfDepth]`, `spawn`, `rects` of tiles, `cars [x, z, yaw]`.

Models are in `js/jobs/art.js`.

## Update 52 - Sonar and spade, animal moves, bigger boss fights, three ways to build

**Sonar Scanner and Spade** (both in the starting hold slots, Square to use)
- Sonar pulses a 70 degree cone, 14 tiles, the way you face. Dots: yellow hidden item, orange chest, green pickup, blue creature, red enemy, pink boss. Angle, range and fade time are in `data/weapons.json` (`sonar`).
- Spade digs the tile in front (or underfoot). A buried item pops out and is collected; the tile stays.
- Any tile can hold an item: L3 / V on it in edit mode > Hidden item. Destroying it drops the item. Query code: `find hide coin 3 0 4 50`, or `find seed 8` to bury things round you.

**Moves** (Character menu > Accessories > Moves, or `moves preset spider`)
- Presets: human, monkey, ant, spider, fish, elephant. Adjustable: jumps in a row, each ability on / off, ground pound strength and radius, dodge style / speed / distance / wait.
- R3 / Z: dive in water, ground pound in the air. Circle / X while moving: dodge (standing still, Circle does what it did before). L3 sprints until you stop.
- Dodge styles: roll (protects against all but wall rings), leap (over ripples and charges), duck (under spins and throws), dash (far and fast, no protection).
- R2 in a battle: lock-on / free. Flick the right stick to change target.
- Accessories can grant or remove `jump`, `doublejump`, `autoclimb`, `groundpound`, `dive`, `dodge`.

**Bosses** (try `boss start thorn_queen`, or the Boss Editor)
- New moves: wall rings with openings, blow away / pull / send to a spot, go home, block abilities, command parts.
- Parts: other bosses fighting beside the main one, each with its own moves and health. Beating the main boss ends the fight.
- Reactions: on damage, element or ground pound (N times within a time) faint, run a pattern, or order the parts.
- `say` lines are speech bubbles that close by themselves.

**Blueprints**: after placing (or Square / Triangle inside one) choose:
- Build now for coins (blocks x 50, to the nearest 100; only the unbuilt share is charged).
- Builders, free, over time (2 s a block, shorter with builder level). They work while you are on that level.
- By hand, with your own materials: coins (half price) and builder xp for the blocks you placed, paid on completion.
Automatic building uses no materials unless the blueprint weapon's "also uses up materials" is set. Hard-mode blueprints are by hand only.

## Update 53 - vehicles

On the open map the new vehicles are parked near the two cars (the boat waits on water). They are also in the block
picker for the level editor, and query logic has `vehicle <id>` and `vehicle list`.

Square gets in (next free seat; seat 1 drives), Circle gets out, Triangle beside a vehicle with luggage opens it.

| Vehicle | Seats | Luggage slots | Controls (seat 1) |
|---|---|---|---|
| Car | 1 | 8 | as before |
| Family car | 3 | 16 | as the car |
| Motorbike | 2 | 1 | as the car. A hard start lifts the front wheel; stick back holds it |
| Skateboard | 1 (stand) | 0 | Square pushes (on the beat = bigger push), Cross ollies, Triangle drags |
| Rolling ball | 1 (stand) | 0 | stick rolls, hold Square to charge, release to launch |
| Boat | 3 | 10 | Square throttle, Triangle reverse, stick steers, L1 horn, R1 lights |
| Tank | 2 | 6 | stick drives, L1/R1 turret, Square fires (3 s reload) |
| Cargo cart | 0 | 24 | nobody rides it; other vehicles push it |

Keyboard turret keys: N / M (player 1), numpad 4 / 6 (player 2).

**Item sizes.** An item takes 1 slot unless `itemSlots` in data/vehicles.json or the item's own `slots` says
otherwise (bazooka 3, heavy bazooka 4, coins 0). Sizes count in vehicle luggage and in the bag. Hold slots are unchanged.

**Courier job** (Around Town): parcels of 1, 2 and 4 slots. Hands carry any one; Triangle loads it into a vehicle;
getting in loads what you hold, or refuses if it does not fit.

**Adding a vehicle.** Add an entry to data/vehicles.json, then run `node tools/sync-vehicles-fallback.js`:
`motion` (car, bike, board, ball, boat, tank, none), `seats` (tags `drive` + `sit` or `stand`, `at` = where the rider
goes), `luggage`, `parts` (boxes, cylinders, spheres; groups wheel, turret, ball, head, tail), `dims`, `radius`,
`spec` (speed, mass, camera, sound) and an optional `park` spot. A new way of moving needs code in js/vehicles/.

## Update 54 - export / import, the specification, birds, and fixes

- **Export / import (.json)**: in the Character Studio press △ on anything: *Export (.json)…* writes it and everything it
  refers to (parts, textures, skeletons, voxel models, items, tiles, talks, quests …); *Import (.json)…* reads a file,
  adds what is missing and asks whether to overwrite what differs. Characters, creatures and animals can be exported as
  model only, with skeleton, or with animations. The level window has *Export with everything*.
  Import needs a click, tap or drag-and-drop to choose the file (a joypad cannot open the browser's file picker).
  Vehicles and plant varieties are not included in packs.
- **docs/SPECIFICATION.md** describes the files (for giving to an AI), with `docs/example-pack.blockforge.json`.
- **R3 tile menu**: more tabs (birds, insects, fish, people and creatures, enemies, weapons, items, food, shops, quest
  givers, talking NPCs, craft machines, models). A tile is made the first time one of these needs it. Lists with nothing
  in them have no tab. `js/studiopicker.js`
- **Birds**: a Birds tab in the studio, a `bird` skeleton, and a new chicken with its own parts and animations.
- **L3 on a craft machine**: machine type, sewing manual / automatic, pattern, pass score, timed machines manual / automatic.
- **Character menu / studio**: keys and joypad no longer reach the screens behind.
- **Half-tile heights**: cars, swings, slides and their riders are drawn down to the floor, camera photos place creatures
  correctly, pickups placed by any tool sit at one height, and weapon / item pickups are now saved with the level.
- Tests: `node tools/test-pack.js`.

## Update 55 - Mini games

Open them from **Mini games** on the main menu or the top bar (also listed under Supermarket in Jobs). Each game builds its own level;
your world is put aside and restored when you leave. Circle / Esc twice leaves, as does the **Leave game** button.
Finishing pays 5 coins per star. Best results are kept in the browser.

| Game | Controller | Keyboard |
|---|---|---|
| Till | R1 pick up, left stick turn, right stick aim, R2 scan, Square / Triangle quantity, L1 basket | E, WASD, arrows, Space, F / V, Q |
| Shopping trip | walk as usual, Square take, Triangle put back, Square at the till to check out | WASD, F, V |
| Returned items | walk as usual, Triangle put back, Square at the till to finish | WASD, V, F |
| Save the fish | left stick | WASD |
| Mole dig | left stick or d-pad | WASD |
| Sheep herding | left stick run, right stick aim, R2 / Square bark | WASD, arrows, Space |
| Tree climb | left / right | A / D |

Rules worth knowing:
- **Till:** a quantity higher than the number on the belt overcharges the customer; a lower one leaves packs on the belt; putting a pack
  in the basket without the beep means it was never charged. Each wrongly charged or uncharged item adds 10 seconds.
- **Shopping:** a wrong check-out adds 5 seconds and says what is missing or extra.
- **Save the fish:** a follower that touches rock, the edge or a shark drops off. A shark that reaches you ends the game.
- **Sheep herding:** one, two or three colours, each colour with its own pen.
- **Tree climb:** the climber is your own character. Three knocks and you fall.

Files: `js/minis/` (model.js = rules, art.js = models, game.js = shared framework, till.js, market.js, outdoor.js).
Test: `node tools/test-minis.js`. Numbers such as times, speeds and penalties are at the top of each section of `model.js`.

Also fixed: things in **Jobs** stood half a block above the floor, and job levels could get a stray swing and slide.

## Update 56 - Farming
Open **🌾 Farm** (top bar, while playing) and press **Get farm tools**: hoe, seed bag, watering can, scythe and some starter seeds.

| Tool | □ on the outlined tiles |
|---|---|
| Hoe | grass / dirt → soil; on planted soil it pulls the plant out |
| Seed bag | sows empty tilled soil |
| Watering can | waters planted soil (rain, buckets and water arrows do too) |
| Scythe | cuts a young plant, clears a dried one, harvests crops such as wheat |
| Empty hands / punch | picks ripe crops such as tomatoes |

* **△** changes the tool's area: 1 tile, 2, 3, T shape, all around you (upgrade each tool in the Farm panel). With the seed bag, △ after the last area changes the seed.
* Plants are checked once a day at midnight: season, temperature, light and water. Unmet needs for too many days dry the plant out; only the scythe clears it.
* **Sleep till morning** skips to the next day (a game day is otherwise 2.4 real hours at the default clock speed).
* **Farm vehicles** (buy once with coins): tractor tills behind it, watering tractor waters, harvester stores ripe crops (△ beside it to unload).
* Tilled tiles, plants, upgrades and vehicles are saved in your profile.
* **Character Studio > Farm plants** edits or adds plants: needs, stages, days, 3D model (built in, voxel, item or tile), fruit and harvest. Data: `data/farmplants.json` (then `node tools/sync-farm-fallback.js`).
* Rules tests: `node tools/test-farm.js`.
* Not yet built: the drying machine that turns produce into seeds (buy seeds in the Farm panel for now).

## Update 57 - fixes, pedal and oar boats, fuel, holding items

**Menus**
- The main menu scrolls with the keyboard or pad; Jobs, Kitchen and Washing up moved into Mini Games.
- Select menu: Surgery, Jobs, Kitchen, Washing up and Plants are under Mini Games; Touch, Keys, Cam, VR, View, Level Painter, Craft, Settings, Scenes, Music and Talk are under **Game Edit**.
- Triangle opens the player menu (it no longer places blocks). Tabs stay in place.

**Fixes**
- Players stand on top of moving platforms; riders sit in their own seats; boats stay in water.
- Vehicle headlights have a visible beam (R1 / L switches them; they start on).
- Rematch puts chest items back. Ripe fruit stays on a potted plant until harvested (pot menu > Harvest).
- Washing up: dishes on the right, R2 picks up, L2 puts down, clean dishes on the left.
- Smaller tool models. Cameras in FPS show only the viewfinder; Pro Camera: Triangle night vision, L3 motion detection.
- Shots leave from the weapon and head for the crosshair.
- Possess: the body you control is hidden, distance is shown (limit 30 blocks), with a transition effect.
- VR: Quest stick movement. USB pad: full stick range; if a pad still reads wrongly use the set-up button in Controls > Analogue sticks.

**Vehicles and fuel**
- New pedal bike (timed Square, wheelies, 2-slot basket) and oar boat (timed Square). Faster boat with spray.
- Studio has a Vehicles tab and one tab per tile group. L3 on a vehicle edits storage, lights, horn, limited fuel, tank size and mpg.
- Limited fuel is on for the boat by default. Pumps with a hose (pick up, prompt to insert, R2 to fill, Square to remove). Cost is shown but no coins are taken. Fuel can and bucket (water, fuel or milk).

**Items**
- Move any item into a hold slot: R2 hold / put down, Square throw, Triangle give (within 3 blocks).
