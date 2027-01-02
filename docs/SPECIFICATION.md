# BlockForge file specification

This document describes every file BlockForge can import, so that a person, or an AI given this document plus a design, can write content that works without building it by hand in the studio.

## 0. Instructions for an AI writing content

1. Reply with **one JSON object** in the pack format of section 1. No comments, no trailing commas.
2. Put every new record the design needs in `entries`. Anything referred to must be in the file or already in the game (section 12 lists what ships).
3. Use new, unique ids (lower case, digits, `_`) unless the design asks to change something that exists.
4. Use only the shapes, tile names, bones, talk tags and query words listed here. Do not invent fields or commands: unknown fields are ignored and unknown commands fail.
5. In `talk` and script text, a line break is `\n` and the talk tag separator is a backslash, written `\\` inside JSON.
6. A complete, importable example is in `docs/example-pack.blockforge.json` (copied in section 11).

**Importing:** open the Character Studio, press △ (key G) on any card, choose **Import (.json)**, then click *Choose a file* (or drop the file onto the studio). Records that already exist and differ are never replaced without asking: keep yours, overwrite, or decide one by one.

## 1. The pack file

```json
{ "blockforgePack": 1, "name": "My creation", "mode": "animations",
  "roots": [ { "type": "animal", "id": "snow_owl" } ],
  "entries": [ { "type": "animal", "id": "snow_owl", "data": { } } ] }
```

| Field | Meaning |
|---|---|
| `blockforgePack` | Format version, `1`. Required. |
| `name` | Shown when importing. |
| `mode` | What an export contained: `model`, `skeleton` or `animations`. Information only. |
| `roots` | What was chosen for export. Optional when writing by hand. |
| `entries` | The records: `type`, `id`, `data`. Required. |

| `type` | `id` is | `data` |
|---|---|---|
| `skeleton` | `data.id` | section 2 |
| `part` | `char_<file>.json::<data.id>` | section 2 |
| `face` | `data.id` | section 2 |
| `texture` | `data.id` | section 2 |
| `animation` | `data.id` | section 2 |
| `character` | `data.name` | section 2 |
| `animal` | `data.kind` | section 2 |
| `voxel` | `data.id` | section 2 |
| `item` | `data.id` | section 3 |
| `food` | `data.id` | section 3 |
| `weapon` | `data.id` (weapons **and** weapon skins) | section 4 |
| `tile` | `data.name` | section 5 |
| `object` | `data.name` | section 6 |
| `level` | the level name | section 7 |
| `talk` | `data.id` | section 8 |
| `quest` | `data.id` | section 10 |

Other types the importer accepts, each with `data` equal to one record of the matching file in `data/` (copy the shape of an existing record there): `particle`, `instrument`, `song` (music.json), `fishskel` (fishrig.json), `bait`, `fish` (fishing.json), `spell` (spells.json), `status` (statuses.json), `shop` (shops.json: `{name, sellRatio, maxItems, items:[{id, price, stock}]}`), `giver` (quests.json → givers), `craft` (crafts.json entry plus `recipeList: [{id, name, ingredients:{item:n}, output:{id, count}}]`), `macro`, `snippet` (qlang.json), `scene` (scenes.json: `{id, name, once, script}`), `cutscene` (cutscenes.json), `enemy`, `enemyMove`, `enemyBehaviour` (enemies.json), `boss` (bosses.json), `lifecycle` (lifecycles.json), `view` (views.json), `mode` (modes.json). Vehicles and plants are not part of packs; the built-in ones exist in every install.

## Conventions

- Length unit: one tile. `y` is up. A model faces `+z`; `x` is its side. Character and creature models stand with their feet at y = 0.
- Colours: `"#rrggbb"`, or in model shapes a token that follows the character's colours: `@skin @shirt @pants @accent @shoe @hair`. **Tile colours are integers** (`0x84cc16` written as `8703254`).
- Rotations: model shapes use **degrees**; tile shapes use **radians**.

## 2. Models, skeletons, animations, characters

### Shapes (`prims`) — used by parts, items, foods, weapons and skins

```json
{ "id": "eye", "type": "sphere", "pos": [0.08, 0.09, 0.22], "rot": [0, 0, 0], "size": [0.08, 0.08, 0.05], "color": "#facc15", "mirror": true }
```

| Field | Meaning |
|---|---|
| `id` | Unique inside the list. |
| `type` | `box`, `sphere`, `cylinder`, `cone`, `torus`, `ring`, `disc`, `plane`, `mesh`, `part` |
| `pos`, `rot`, `size`, `scale` | Centre, degrees, width/height/depth, one multiplier. |
| `color`, `opacity`, `glow` | `glow: true` is unlit. |
| `mirror` | `true` also draws the mirror image across x (on the mirrored bone for legs and arms). |
| `bone` | Put this shape on another bone than the slot's bone. |
| `seg`, `taper` | Roundness (3–32); top radius factor of a cylinder. |
| `verts`, `faces` | For `mesh`: `[[x,y,z]…]` and `[[i,j,k(,l)]…]`, faces wound counter-clockwise seen from outside. |
| `tex` | `{ "lib": "<texture id>" }` for a library pattern, and/or `{ "png": "data:image/png;base64,…", "res": 128 }`. |
| `ref` | For `type:"part"`: `{ "src": "charpart"|"weapon"|"skin"|"tile"|"item"|"voxel"|"spell", "id": "…" }` — a whole other model used as one shape. A `charpart` id is `char_file.json::part_id`. |

### Skeleton

`{ id, name, playable, rootBone, view:{y,d}, bones:[…], sockets:[{id,bone,pos}], slots:[…], joints, legacy }`

- bone: `{ id, parent (null for the root), pos (relative to the parent), label, mirror (the opposite bone), tag, hit:{a:[x,y,z], b:[x,y,z], r} }`. `tag` is the body part for damage: `head, neck, torso, pelvis, body, larm, rarm, lleg, rleg, tail`.
- slot: `{ id, label, bone, file: "char_<name>.json", accessory?, kind?: "face", zoom:{y,d} }`. Each slot's parts live in its file.
- socket: a named attachment point (`hand_r`, `head_top`, `back`).
- Start from a copy of a shipped skeleton (`data/char_skeletons.json`); `legacy` maps game code names to bones and matters for walking.

### Part

`{ id, name, prims:[…], sockets?: {"back":[x,y,z]}, attach?: "<socket>", overrides?: {"<shape id of another part>": {…}}, motion?: [{prim?, axis:"x"|"y"|"z", amp (degrees), speed, phase?, phaseById?}] }`

Positions are relative to the slot's bone. With `attach` they are relative to that socket.

### Face and texture

`{ id, name, ops:[…] }` drawn on a 128×128 square. Ops: `{op:"rect", x,y,w,h,c}`, `{op:"circle", x,y,r,c}`, `{op:"line", pts:[x,y,x,y…], w, c}`, `{op:"poly", pts:[…], c}`.

### Animation

```json
{ "id": "owl_hop", "name": "Owl hop", "skeleton": "quadruped", "category": "taunt", "fps": 24, "length": 24, "loop": false, "hold": false,
  "frames": [ { "f": 0, "ease": "sine", "bones": {} }, { "f": 12, "ease": "sine", "bones": { "body": { "p": [0, 0.2, 0] }, "head": { "r": [15, 0, 0] } } }, { "f": 24, "ease": "sine", "bones": {} } ] }
```

`category`: `idle, walk, win, lose, taunt, death`. `f` is the frame number, `r` rotation in degrees, `p` offset from the rest position.

### Character (players and creature designs)

`{ name, skeleton, parts:{ "<slot id>": "<part or face id>" | null }, skinColor, shirtColor, pantsColor, shoeColor, hairColor, accentColor, anims:{win,lose,taunt,death,idle,walk: "<animation id>"}, weapons?: ["<weapon id>"], weaponSkins?: {gun,bullet,shield} }`

### Animal (a creature that lives on the map)

`{ kind, name, hp, speed, scale, drops:[item ids], characterName: "<character name>"  (or an inline "character": {…}), likes?:[ids], dislikes?:[ids], dislikeAction? }`

### Voxel model

`{ id, name, description, nx, ny, nz (1–48), size (tile units per voxel), voxels: [[x, y, z, "#rrggbb"], …] }`

## 3. Items and foods

- item: `{ id, name, description, icon (emoji), value, kind: "item"|"material"|"accessory", shared?, rubbish?, prims?, abilities?: {climb, swim, …}, consumable?, effects? }`
- food: `{ id, name, description, icon, hp (health restored), value, prims?, fish?, effects? }`

Copy `abilities` and `effects` from a shipped record in `data/items.json`; they are read by the game code.

## 4. Weapons and skins

All live in `data/weapons.json`; `kind` separates them.

**Skin:** `{ id, kind: "gunSkin"|"bulletSkin"|"shieldSkin"|"ballSkin"|"hookSkin", name, prims }`

**Weapon:** `{ id, kind: "weapon", name, description, icon, color, type, base?, location: "hand", prims, damage, range, knockback, animation:{type:"shoot"|"swing"|"chop"|"punch", time}, sound:{preset:"gun"|"sniper"|"bow"|"boom"|"zap"|"swing"|"none"}, ownership:"owned"|"pickup", resourceModel:"unlimited"|"charge"|"sharedEnergy"|"ammo" }`

- `base` inherits every field not given from another weapon. This is the safest way to make a new one: `{ "id":"ice_sword", "kind":"weapon", "name":"Ice Sword", "base":"sword", "color":"#7dd3fc", "damage":30, "prims":[…] }`.
- `type` selects the behaviour and must be one of: `ball`, `beachball`, `blueprint`, `bomb`, `boomerang`, `bow`, `bucket`, `camera`, `clone`, `controlrocket`, `cuffs`, `fishing`, `flute`, `ghost`, `grapple`, `gun`, `hands`, `invis`, `kick`, `map`, `matches`, `melee`, `mop`, `mug`, `net`, `possess`, `remote`, `shield`, `signal`, `slap`, `sonar`, `spade`, `sword`, `tennis`, `thermal`, `thrower`, `tool`, `torch`, `towel`, `tracker`, `turtle`, `vacuum`, `wand`, `wateringcan`, `xray`.
- Guns: `gun`, `bullet` (skin ids), `speed`, `life`, `fireInterval`, `maxLiveBullets`. Charges: `capacity`, `reload`, `rechargeDelay`, `rechargeRate`. Ammo: `ammoType`. Each special type has its own block of settings (`ball`, `grapple`, `controlRocket`, …): copy it from the shipped weapon of that type.

## 5. Tiles

```json
{ "name": "owl_post", "group": "interact", "data": { "label": "Owl post", "color": 8673303, "hex": "#845817",
  "solid": true, "climbable": false, "liquid": false, "scenery": false, "door": false, "glass": false, "isCollectible": false,
  "dimensions3d": {"x":1,"y":1,"z":1},
  "parts": [ { "shape": "box", "x": 1, "y": 1, "z": 1, "px": 0, "py": 0, "pz": 0, "rx": 0, "ry": 0, "rz": 0, "color": 8673303 } ],
  "metadata": { "kind": "block" } } }
```

- A tile occupies one cell centred on the block position: its floor is at `py = -0.5`, its top at `py = +0.5`. A thin thing lying on the ground has `py` near `-0.45`.
- `parts`: `shape` is `box, cylinder, cone, sphere, plane` or `part` (with `ref`); `x,y,z` sizes; `px,py,pz` centre; `rx,ry,rz` **radians**. A cylinder or cone uses `x` as diameter and `y` as height; a sphere uses `x`.
- `group`: `map`, `surface`, `action`, `game`, `damage`, `decoration`, `furniture`, `collectable`, `animal`, `interact` (or a new one).
- `metadata.kind`: `block`, `decoration`, `interactable`, `furniture`, `collectible`, `collapsing`, `animal`.

| Metadata | Effect |
|---|---|
| `interact`: `craft` + `craft`: `workbench/oven/oven_auto/blender/sewing/stove` | Opens a craft machine. |
| `interact`: `shop` + `shop`: id | Opens a shop. |
| `interact`: `quest` + `giver`: id | A quest giver. |
| `interact`: `chest`, `plantgame` | Storage; plant growing. |
| `talk`: id, with `tags: ["npc","talk"]` | Press the action button to talk. |
| `interactive`: `bed, bench, chair, door, gate, …` | Built-in furniture behaviour. |
| `hazard`: `fire|spikes`, `damage`: {amount, interval, knockback} | Hurts. |
| `pad`: `jump|sticky`, `portal`: `teleportA…E`, `channel` (zip lines) | Movement. |
| `surface`: {shape: slope, corner_in or corner_out; mode: walk or slide} | Slopes. |
| `burnable`, `burn`: {into, time}, `breakable`, `regenerate`, `regenDelay` | World rules. |

Behaviours are attached to particular built-in ids as well; to make a variation of an existing tile, copy its whole record from `data/tiles.json` and change `name`, `label`, colours and parts.

## 6. Special objects (saved, reusable builds)

```json
{ "id": "hut_1", "name": "Small hut", "shapeName": "Box",
  "blocks": [ { "dx": 0, "dy": 0, "dz": 0, "type": "wood", "facingDir": null, "extraMeta": null } ],
  "bounds": { "min": {"x":0,"y":0,"z":0}, "max": {"x":0,"y":0,"z":0}, "sizeX": 1, "sizeY": 1, "sizeZ": 1 } }
```

`dx,dy,dz` are cell offsets from the object's lowest corner (all 0 or more); `type` is a tile name. `bounds` must enclose the blocks. These appear in Obj Paste, blueprints and `blueprintplace`.

## 7. Levels

```json
{ "version": 11, "name": "owl_wood", "roomName": "owl_wood", "mapBounds": {"minX":-20,"maxX":20,"minZ":-20,"maxZ":20},
  "ranges": [ {"type":"grass","xMin":-20,"xMax":20,"y":0,"zMin":-20,"zMax":20} ],
  "blocks": [ {"x":0,"y":1,"z":4,"type":"owl_post","rotationDeg":0,"tileScale":1,"facingDir":null,"meta":{}} ],
  "animals": [ {"kind":"snow_owl","waypoints":[{"x":2,"z":2},{"x":6,"z":2}]} ],
  "cars": [], "swings": [], "slides": [], "levelProps": {}, "codeRegions": [] }
```

- Blocks sit on whole-number cells. A block at `y` fills `y-0.5 … y+0.5`; a player standing on ground at `y = 0` is at height 1, so things that sit on that ground go at `y = 1`.
- `ranges` fill boxes (`xMin…xMax`, `y` or `yMin…yMax`, `zMin…zMax`, inclusive); `blocks` place single tiles. Player spawn is near x 0, z 0: keep ground there.
- `meta.props` (per block): `talk` (talk id), `shopItems: [{id, price, stock}]` (this shopkeeper's own list), `quests` (this giver's own recipes), `craftId` (another machine) and `craftOv` (this machine's settings: sewing `minigameMode: choose|manual|auto`, `minigame`, `pattern`, `passScore`, `stitchLength`; ovens `mode: manual|auto`, `gameMinutesPerSecond`; blenders `animSeconds`).
- `meta` (per block): doors `targetLevel, targetX, targetY, targetZ, isOpen, locked`, `channel` (switch wiring), `rotationDeg`, `tileScale`.
- Animals: `{kind, waypoints:[{x,z,actions?}], model?, enemy?: {id}}`. An action is `{type:"wait"|"sleep"|"hop"|"spin"|"nod", time}`, `{type:"anim", anim, time}`, `{type:"speed", value}` or `{type:"model", ref}`.
- `cars`: `{kind: "car|family_car|motorbike|skateboard|rolling_ball|boat|tank|cargo_cart", x, y, z, yaw}`. `swings`, `slides`: `{x,y,z,yaw}`.
- `levelProps`: gravity 0.1–3 (1), breakable (true), light 0–1 (1), skyColor `#rrggbb`, fogDensity 0–0.08 (0.0095), edge (`fall`), zoom 0.4–2.5, playerScale 0.3–2, polyBudget, mergeStatic, textures, music (song name), musicQuery, musicVolume 0–1, musicFade (seconds), musicLoop.
- `codeRegions`: `{name, on, style:"flipflop", cooldown, block, height, y, pts:[{x,z}, … at least 3], enter:"<query code>", exit:"<query code>"}`.

An imported level appears under the saved levels in the World menu. To export the level you are standing in with everything it uses: World menu → **Export with everything**.

## 8. Talk scripts

`{ "id", "name", "description", "speed": 40, "script": "…" }`. One line per row, tags separated by `\`, a tag is `<name args>` (the closing `>` is optional). Every line starts with a tag; `//` starts a comment line. `<talk …>` and `<o …>` are followed by their text. Roles: `n` the character spoken to, `p` the player, `u2` a second person. In text, `<hro> <nme> <usr2>` insert names, `<? query>` a query result, `<$var>` a variable.

| Tag | Meaning |
|---|---|
| `talk <who>\text` | Say a line. who: n (host), p (hero), u2 (usr2), or "o <key>" = the answer line for option <key>. |
| `t` | Wait for a button press before going on. |
| `E` | End the talk. |
| `S` | Save this line: the next talk with this character resumes here. |
| `option / o <key>\text` | Show options. Choosing one jumps to the line starting with <talk o <key>. |
| `if\expr  /  if true  /  if false` | Branch on a query. Continues at the next line starting <if true or <if false. |
| `jump <label>  /  jumpif expr\label  /  <label>` | Jump to a label line. |
| `ic [reward]  /  ig item n ...` | Show items in a grid (need = have / needed, reward = what you get). |
| `ir item n  /  ia item n` | Remove / add items. |
| `SR` | Give the player the items of the last grid. |
| `C` | Clear the grid. |
| `R  /  R?` | Mark the reward as given / ask if it was given. |
| `set <role>\<target>` | Choose who usr2 / hro / nme is (player1, player2, user2...). |
| `q code` | Run query code. |
| `speed <n>` | Typing speed (letters per second). |
| `anim / icon / snd <name>` | Extra info for the UI (animation, avatar, sound). |

Branching:

```
<talk n\Would you like to help?
<option>
<o 1\Yes
<o 2\No
<t>
<talk o 2\Maybe later.\<t>
<E>
<talk o 1\Bring me 3 wood.\<t>
<if\<i? wood 3
<if true\<talk n\You already have it!\<ir wood 3\<ia coin 10\<t>
<jump <done
<if false\<talk n\Come back when you do.\<t>
<done
<E>
```

`<i? item n>` is a short way to ask whether the player carries n of an item. Use real item ids.

## 9. The query language (talk conditions, quests, code regions, rewards)

- Statements are separated by new lines or `;`: `name = expr`, `var name = expr`, `name += expr`, `if cond then A else B end`, `{ … }`, or a command.
- Expressions: numbers, `"text"`, variables, `( )`, `+ - * / %`, `= != < > <= >=`, `and or not`.
- A word from the list below is a **question** inside an expression (or after `?`) and a **command** at the start of a statement: `? inventory apple` counts, `inventory apple 1` gives one.


#### boss

- **boss** — Boss battles (Boss Editor): "boss start <id> [x z]", "boss stop", "boss won <id>" and "boss active".
  - Use: `boss start <id> [x z]` · `boss stop` · `boss won <id>` · `boss active`
  - Example: `boss start stone_warden` · `boss won stone_warden`

#### enemy

- **enemy** — Enemies from enemies.json: "enemy spawn <id> <x> <z>" brings one in, "enemy clear" removes them all, "enemy count [id]" counts them.
  - Use: `enemy spawn <id> <x> <z>` · `enemy clear` · `enemy count [id]`
  - Example: `enemy spawn grumpy_ram 4 6` · `enemy count = 0`
- **hero** — The nearest hero.
  - Use: `hero level` · `hero hppct` · `hero distance`
  - Example: `hero level` · `hero hppct` · `hero distance`
- **self** — The enemy running the behaviour.
  - Use: `self hppct < 50` · `self mp >= 10` · `self level` · `self has cure` · `self has item potion` · `self can cast` · `self can attack` · `self turns`
  - Example: `self hppct < 50` · `self mp >= 10` · `self level` · `self has cure` · `self has item potion` · `self can cast` · `self can attack` · `self turns`
- **target** — The hero the enemy has found (find nearest).
  - Use: `target found` · `target distance <= 2` · `target hppct` · `target level`
  - Example: `target found` · `target distance <= 2` · `target hppct` · `target level`

#### macro

- **hasitem** — 1 if the player carries at least n of the item.
  - Use: `hasitem item n`
- **heal** — Heal the player by n.
  - Use: `heal n`
- **hurt** — Damage the player by n.
  - Use: `hurt n`

#### maths

- **abs** — Absolute value.
  - Use: `abs <n>`
  - Example: `abs (tval-10)`
- **floor** — Round down.
  - Use: `floor <n>`
  - Example: `floor (tval/2)`
- **max** — Larger of two numbers.
  - Use: `max <a> <b>`
  - Example: `max 0 (stat hp)`
- **min** — Smaller of two numbers.
  - Use: `min <a> <b>`
  - Example: `min 5 (tval+1)`
- **rand** — Random whole number from 0 up to (but not including) n.
  - Use: `rand <n>`
  - Example: `if rand 10 < 3 then 1 else 0`

#### output

- **say** — Show a message to the player (or in the test console).
  - Use: `say "text"`
  - Example: `say "Hello"`
- **toast** — Show a short message to the player.
  - Use: `toast "text"`
  - Example: `toast "Door unlocked"`

#### player

- **inventory** — The player's inventory. As a question: the count of an item (0 = none), or "contains" to test several items at once (1 or 0). As a command: add items (a negative number removes).
  - Use: `? inventory <item>` · `inventory contains <item> <n> [and <item> <n> ...]` · `inventory <item> <n>` · `inventory remove <item> <n>`
  - Example: `? inventory apple` · `IF inventory contains apple 3 and sword 3` · `inventory apple 1` · `inventory remove wood 5`
- **player** — Details of the player: name, id, x, y, z.
  - Use: `player name|id|x|y|z`
  - Example: `player y > 5`
- **stat** — A player stat: hp, maxhp, xp, coins, or any numeric property of the player.
  - Use: `? stat <name>` · `stat <name> = <n>` · `stat <name> += <n>`
  - Example: `Stat Hp += 10` · `if stat hp < 20 then 1 else 0`

#### quests

- **blueprintdone** — Is the blueprint built (every block in place)? In a quest with a blueprint the arguments can be left out.
  - Use: `blueprintdone` · `blueprintdone <object> x y z`
  - Example: `blueprintdone house 4 1 6`
- **blueprintexists** — Is there a blueprint (or the finished build) of a saved object at x y z?
  - Use: `blueprintexists <object> x y z`
  - Example: `blueprintexists house 4 1 6`
- **blueprintplace** — Put a blueprint of a saved object at x y z if there is none yet.
  - Use: `blueprintplace <object> x y z`
  - Example: `blueprintplace house 4 1 6`
- **collected** — Items gained of a kind (in a quest: since it became active), even if you used them since.
  - Use: `collected <item> [n]`
  - Example: `collected apple 5`
- **defeated** — Creatures defeated of a kind, or any (in a quest: since it became active). Another player is "player".
  - Use: `defeated <kind> [n]` · `defeated [n]`
  - Example: `defeated worm 3` · `defeated 10`
- **hascoins** — Do you have at least n coins?
  - Use: `hascoins [n]`
  - Example: `hascoins 50`
- **hasinventory** — Do you have at least n of an item? (1 or 0). Without n: how many you have.
  - Use: `hasinventory <item> [n]`
  - Example: `hasinventory apple 5` · `hasinventory wooden axe 1`
- **haslevel** — Have you reached level n? Without n: your level.
  - Use: `haslevel [n]`
  - Example: `haslevel 5`
- **hasxp** — Do you have at least n experience?
  - Use: `hasxp [n]`
  - Example: `hasxp 200`
- **jumped** — Jumps made (in a quest: since it became active).
  - Use: `jumped [n]`
  - Example: `jumped 6`
- **quest** — Global quests: "quest <id>" = none, waiting, active, completed, closed or failed. add / start / done (complete) / collect (reward) / fail / reset (forget it). For an id with no quest definition it is a simple flag.
  - Use: `quest <id>` · `quest add <id>` · `quest collect <id>`
  - Example: `quest add apples_5` · `quest apples_5 = "completed"`
- **questdone** — Has a global quest been finished and its reward collected? 1 or 0.
  - Use: `questdone <id>`
  - Example: `questdone apples_5`
- **walked** — Steps walked (in a quest: since it became active).
  - Use: `walked [n]`
  - Example: `walked 1000`

#### region

- **region** — Turn a code region on or off.
  - Use: `region on|off|toggle <name>`
  - Example: `region off smoke`
- **savepoint** — Make this spot where the player respawns.
  - Use: `savepoint`
  - Example: `savepoint`
- **switches** — Set every switch on the level back to its first position.
  - Use: `switches reset`
  - Example: `switches reset`
- **warp** — Move the player: "warp x y z", or "warp level <name> x y z".
  - Use: `warp <x> <y> <z>` · `warp level <name> <x> <y> <z>`
  - Example: `warp 0 2 0`

#### story

- **battle** — Battles: "battle start <enemy> [<enemy> ...] [turns|tactics]", "battle ally <enemy>" (joins your side), "battle dismiss <enemy>", "battle active".
  - Use: `battle start <id> ... [turns|tactics]` · `battle ally <id>` · `battle dismiss <id>` · `battle active`
  - Example: `battle start grumpy_ram ember_cow turns` · `battle ally pond_sprite`
- **learn** — The player learns a spell for battles.
  - Use: `learn <spell>`
  - Example: `learn fire`
- **scene** — Story scenes (scenes.json).
  - Use: `scene play <id>` · `scene done <id>` · `scene reset <id>`
  - Example: `scene play open_the_pass` · `scene done open_the_pass`
- **status** — Statuses on the player.
  - Use: `status add <id> [turns]` · `status remove <id> ...` · `status <id>`
  - Example: `status add poison` · `if status poison then 1 else 0`
- **toollevel** — The level of a tool or spell.
  - Use: `toollevel <id>`
  - Example: `toollevel watering_can >= 2`
- **upgrade** — Level up a tool or spell (bigger target area).
  - Use: `upgrade <id> [level]`
  - Example: `upgrade watering_can` · `upgrade fire 2`

#### talk

- **talk** — Talk state of the character you are speaking to: "talk rewarded" (1 if the reward was given).
  - Use: `talk rewarded`
  - Example: `talk rewarded`

#### text

- **len** — Length of a text.
  - Use: `len "text"`
  - Example: `len "hello"`

#### variables

- **getbit** — Is bit <pos> of a variable set? 1 or 0.
  - Use: `? getbit <var> <pos>`
  - Example: `getbit tval 4 = 1`
- **setbit** — Set bit <pos> (0 = lowest) of a variable to 1 or 0.
  - Use: `setbit <var> <pos> <0|1>`
  - Example: `setbit tval 4 1` · `setbit tval 4 0`
- **var** — Read a global variable: ? var tval  (same as just writing tval).
  - Use: `? var <name>` · `var <name> = <expr>`
  - Example: `var tval = 1` · `? var tval`

#### vehicle

- **vehicle** — Vehicles: "vehicle <id>" places one in front of you, "vehicle list".
  - Use: `vehicle <id>` · `vehicle list`
  - Example: `vehicle tank` · `vehicle boat`

#### world

- **entity** — Animals, enemies and critters on the map: "entity count <kind>" (everywhere) or "entity near <kind> <radius>" (around the player).
  - Use: `entity count <kind>` · `entity near <kind> <radius>`
  - Example: `entity count blue_butterfly >= 3`
- **game** — General game facts: players (how many), level (name), mode.
  - Use: `game players|level|mode`
  - Example: `game players = 2`
- **music** — Music made in the composer. "music play <name>" plays it in this level, "music stop" silences it, "music level" goes back to the level's own music. As a question: "music current" (name), "music playing", "music exists <name>", "music find <words>" (first song whose name or description has those words, "" if none).
  - Use: `music play "<name>"` · `music stop` · `music level` · `? music current` · `? music exists "<name>"` · `? music find <words>`
  - Example: `music play "Village Morning"` · `if time night then "Night Watch" else "Village Morning"` · `music play (music find battle)`
- **path** — Is there a way from the player to a tile?
  - Use: `path <x> <z>`
  - Example: `path 4 6`
- **season** — The current season name (spring, summer, autumn, winter).
  - Use: `season`
  - Example: `if season = "winter" then 1 else 0`
- **tile** — What is on the map. "tile at x y z" = the tile type there (air when empty); "tile count <type> [x1 y1 z1 x2 y2 z2]" = how many of a tile in a region (whole map if no region); "tile near <type> <radius>" = around the player.
  - Use: `tile at <x> <y> <z>` · `tile count <type> [x1 y1 z1 x2 y2 z2]` · `tile near <type> <radius>`
  - Example: `tile at 3 1 4 = "door"` · `tile count grass 0 0 0 10 5 10 >= 20`
- **time** — The game clock.
  - Use: `time hour|minute|day|year|season|clock|night|dayindex`
  - Example: `time hour >= 20` · `time night`

## 10. Quests

```json
{ "id": "owl_errand", "name": "The owl's errand", "description": "…", "level": 1, "giver": "", "timeLimit": 0,
  "autoStart": true, "addOnTalk": false, "startWhen": "1",
  "requirements": [ { "check": "hasinventory apple 2", "text": "Carry 2 apples" } ],
  "rewardMode": "log", "reward": { "items": { "coin": 10 }, "xp": 20, "script": "" }, "next": [] }
```

| Field | Meaning |
|---|---|
| `level` | Lowest player level. |
| `timeLimit` | Seconds; 0 = none. Running out fails the quest for good. |
| `autoStart` / `startWhen` | Added by itself when the query is true (`"1"` = at once). |
| `addOnTalk`, `giver` | Offered when talking to the giver. |
| `requirements` | Every `check` (a query) must be true. `text` is what the player reads. `jumped`, `walked`, `collected`, `defeated` count from when the quest became active. |
| `rewardMode` | `auto` (paid at once), `log` (collect in the quest log), `giver` (collect from the giver). |
| `reward` | `items` `{id: count}`, `xp`, `script` (query code). |
| `next` | Quest ids added when this one is done. |
| `blueprint` | Optional `{object: "<saved object name>", x, y, z}` to have the player build it; add the check `blueprintdone`. |

At most 5 quests are active at once.

## 11. A complete example

```json
{
 "blockforgePack": 1,
 "name": "Snow Owl",
 "mode": "animations",
 "roots": [
  {
   "type": "animal",
   "id": "snow_owl"
  },
  {
   "type": "tile",
   "id": "owl_post"
  }
 ],
 "entries": [
  {
   "type": "part",
   "id": "char_q_heads.json::owl_head",
   "data": {
    "id": "owl_head",
    "name": "Owl head",
    "prims": [
     {
      "id": "skull",
      "type": "sphere",
      "pos": [
       0,
       0.05,
       0.08
      ],
      "size": [
       0.36,
       0.34,
       0.3
      ],
      "color": "#f8fafc"
     },
     {
      "id": "eye",
      "type": "sphere",
      "pos": [
       0.08,
       0.09,
       0.22
      ],
      "size": [
       0.08,
       0.08,
       0.05
      ],
      "color": "#facc15",
      "mirror": true
     },
     {
      "id": "beak",
      "type": "cone",
      "pos": [
       0,
       0.01,
       0.25
      ],
      "rot": [
       90,
       0,
       0
      ],
      "size": [
       0.07,
       0.1,
       0.07
      ],
      "color": "#334155"
     }
    ]
   }
  },
  {
   "type": "character",
   "id": "Snow Owl",
   "data": {
    "name": "Snow Owl",
    "skeleton": "quadruped",
    "parts": {
     "body": "pig_body",
     "head": "owl_head",
     "legs": "short_legs",
     "tail": null,
     "back": null
    },
    "skinColor": "#f8fafc",
    "shirtColor": "#f8fafc",
    "pantsColor": "#e2e8f0",
    "accentColor": "#94a3b8",
    "anims": {}
   }
  },
  {
   "type": "item",
   "id": "owl_feather",
   "data": {
    "id": "owl_feather",
    "name": "Owl feather",
    "description": "Soft and white.",
    "icon": "🪶",
    "value": 6,
    "kind": "item",
    "prims": [
     {
      "id": "quill",
      "type": "box",
      "pos": [
       0,
       0.1,
       0
      ],
      "size": [
       0.04,
       0.4,
       0.02
      ],
      "color": "#f8fafc"
     }
    ]
   }
  },
  {
   "type": "animal",
   "id": "snow_owl",
   "data": {
    "kind": "snow_owl",
    "name": "Snow Owl",
    "hp": 20,
    "speed": 2.4,
    "scale": 0.7,
    "drops": [
     "owl_feather"
    ],
    "characterName": "Snow Owl"
   }
  },
  {
   "type": "talk",
   "id": "owl_talk",
   "data": {
    "id": "owl_talk",
    "name": "The owl post",
    "speed": 40,
    "script": "<talk n\\Hoo. Bring me 2 apples.\\<t>\n<talk n\\Have you got them?\\<ic\\<ig apple 2\n<if\\? inventory contains apple 2\n<if true\\<talk n\\Thank you!\\<ir apple 2\\<ia owl_feather 1\\<t>\n<jump <done\n<if false\\<talk n\\Come back with two apples.\\<t>\n<done\n<E>"
   }
  },
  {
   "type": "tile",
   "id": "owl_post",
   "data": {
    "name": "owl_post",
    "group": "interact",
    "data": {
     "label": "Owl post",
     "color": 8673303,
     "solid": true,
     "climbable": false,
     "liquid": false,
     "scenery": false,
     "door": false,
     "glass": false,
     "isCollectible": false,
     "dimensions3d": {
      "x": 1,
      "y": 1,
      "z": 1
     },
     "hex": "#845817",
     "parts": [
      {
       "shape": "cylinder",
       "x": 0.18,
       "y": 0.8,
       "z": 0.18,
       "px": 0,
       "py": -0.1,
       "pz": 0,
       "rx": 0,
       "ry": 0,
       "rz": 0,
       "color": 8673303
      },
      {
       "shape": "box",
       "x": 0.6,
       "y": 0.2,
       "z": 0.4,
       "px": 0,
       "py": 0.38,
       "pz": 0,
       "rx": 0,
       "ry": 0,
       "rz": 0,
       "color": 14251782
      }
     ],
     "metadata": {
      "kind": "interactable",
      "talk": "owl_talk",
      "label": "Owl post",
      "tags": [
       "npc",
       "talk"
      ],
      "animation": {
       "animated": false
      }
     }
    }
   }
  },
  {
   "type": "quest",
   "id": "owl_errand",
   "data": {
    "id": "owl_errand",
    "name": "The owl's errand",
    "description": "The owl is hungry.",
    "level": 1,
    "giver": "",
    "timeLimit": 0,
    "autoStart": true,
    "addOnTalk": false,
    "startWhen": "1",
    "requirements": [
     {
      "check": "hasinventory apple 2",
      "text": "Carry 2 apples"
     }
    ],
    "rewardMode": "log",
    "reward": {
     "items": {
      "owl_feather": 1
     },
     "xp": 10,
     "script": "say \"Hoo!\""
    },
    "next": []
   }
  }
 ]
}
```

## 12. What ships with the game

### Skeletons, bones and slots

| id | name | bones | slots → file |
|---|---|---|---|
| `humanoid` | Humanoid | pivot, torso, head, armL, armR, legL, legR, elbowL, elbowR, kneeL, kneeR, tail | head → `char_heads.json`, face → `char_faces.json`, hair → `char_hair.json`, hat → `char_hats.json`, torso → `char_torsos.json`, arms → `char_arms.json`, bottoms → `char_bottoms.json`, shoes → `char_shoes.json`, tail → `char_tails.json`, back → `char_backs.json` |
| `quadruped` | Quadruped (animals) | body, head, legFL, legFR, legBL, legBR, tail | body → `char_q_bodies.json`, head → `char_q_heads.json`, legs → `char_q_legs.json`, tail → `char_q_tails.json`, back → `char_backs.json` |
| `insect` | Insect (winged) | body, head, abdomen, wingR, wingL, wingBR, wingBL, legsR, legsL | body → `char_i_bodies.json`, head → `char_i_heads.json`, abdomen → `char_i_abdomens.json`, wings → `char_i_wings.json`, legs → `char_i_legs.json` |
| `spider` | Spider / crawler | body, head, abdomen, leg1R, leg1L, knee1R, knee1L, leg2R, leg2L, knee2R, knee2L, leg3R, leg3L, knee3R, knee3L, leg4R, leg4L, knee4R, knee4L | body → `char_s_bodies.json`, head → `char_s_heads.json`, abdomen → `char_s_abdomens.json`, legs → `char_s_legs.json` |
| `bird` | Bird (chicken, hen) | body, neck, head, wingL, wingR, legL, legR, tail | body → `char_b_bodies.json`, head → `char_b_heads.json`, wings → `char_b_wings.json`, legs → `char_b_legs.json`, tail → `char_b_tails.json`, back → `char_backs.json` |

### Parts by file
- `char_heads.json`: cube, helmet, horned, cone_crest, tall_block, wide_jaw, round_dome, robot, cat, bunny, pumpkin, alien
- `char_hair.json`: short_crop, spiky, long_flowing, ponytail, mohawk, curly_puff, twin_tails, messy_bangs
- `char_hats.json`: classic_hat, top_hat, wizard_hat, crown, beanie, baseball_cap, party_hat, viking_helm
- `char_torsos.json`: tee, hoodie, vest, jacket, crop_top, tunic, armor, overalls
- `char_arms.json`: blocky, slim, mechanical, bulky_gauntlet, long_reach, clawed, puffy
- `char_bottoms.json`: trousers, shorts, cargo_pants, joggers, dress_a_line, dress_long, skirt_pleated, stilts
- `char_shoes.json`: boots, sneakers, heavy_treads, high_tops, sandals, slippers, flippers, rocket_boots
- `char_tails.json`: fox_tail, cat_tail, dragon_tail, bunny_tail
- `char_backs.json`: backpack, quiver, cape, wings, air_tank, turtle_shell
- `char_q_bodies.json`: dog_body, pig_body, cow_body
- `char_q_heads.json`: dog_head, pig_head, cat_q_head
- `char_q_legs.json`: short_legs, long_legs
- `char_q_tails.json`: short_tail, curly_tail, bushy_tail
- `char_i_bodies.json`: butterfly_body, ladybird_body
- `char_i_heads.json`: butterfly_head, ladybird_head
- `char_i_abdomens.json`: butterfly_abdomen
- `char_i_wings.json`: butterfly_wings, ladybird_shell, clear_wings
- `char_i_legs.json`: insect_legs
- `char_s_bodies.json`: spider_body
- `char_s_heads.json`: spider_head
- `char_s_abdomens.json`: spider_abdomen
- `char_s_legs.json`: spider_legs
- `char_b_bodies.json`: hen_body
- `char_b_heads.json`: hen_head
- `char_b_wings.json`: hen_wings
- `char_b_legs.json`: hen_legs
- `char_b_tails.json`: hen_tail

### Faces
`visor`, `determined`, `beard`, `ninja`, `classic`, `angry`, `happy`, `cyclops`, `robot`

### Textures
`bricks`, `stripes`, `checker`, `dots`, `camo`, `planks`, `noise`, `hazard`, `stars`, `scales`

### Animations
- `idle_breathe` (humanoid, idle)
- `walk_cycle` (humanoid, walk)
- `win_cheer` (humanoid, win)
- `win_dance` (humanoid, win)
- `win_spin` (humanoid, win)
- `lose_slump` (humanoid, lose)
- `lose_collapse` (humanoid, lose)
- `taunt_wave` (humanoid, taunt)
- `taunt_flex` (humanoid, taunt)
- `taunt_spin` (humanoid, taunt)
- `quad_idle` (quadruped, idle)
- `quad_walk` (quadruped, walk)
- `death_fall_back` (humanoid, death)
- `death_crumple` (humanoid, death)
- `insect_fly` (insect, walk)
- `insect_crawl` (insect, walk)
- `insect_sit` (insect, idle)
- `insect_still` (insect, idle)
- `insect_rest` (insect, idle)
- `insect_flutter` (insect, taunt)
- `insect_die` (insect, death)
- `spider_walk` (spider, walk)
- `spider_idle` (spider, idle)
- `spider_rear` (spider, taunt)
- `spider_die` (spider, death)
- `bird_idle` (bird, idle)
- `bird_walk` (bird, walk)
- `bird_peck` (bird, win)
- `bird_flap` (bird, taunt)
- `bird_die` (bird, death)

### Items
`coin`, `wood`, `stone`, `scrap`, `fiber`, `leather`, `meat`, `egg`, `milk`, `apple`, `flour`, `sugar`, `water`, `fabric`, `thread`, `scarf`, `cloth_bag`, `gem`, `bottle`, `can`, `empty_box`, `magic_key`, `worm`, `dough_ball`, `shiny_lure`, `climb_gloves`, `swim_fins`, `running_shoes`, `spring_boots`, `lucky_charm`, `iron_ring`, `tomato`, `chilli`, `blueberry`, `wool`, `caught_chicken`, `caught_blue_butterfly`, `caught_red_butterfly`, `caught_yellow_butterfly`, `caught_ladybird`, `caught_rabbit`, `caught_critter`, `antidote`, `wake_herb`, `holy_water`

### Foods
`bread`, `cake`, `burnt_cake`, `apple_pie`, `roast_meat`, `steak`, `tough_steak`, `smoothie`, `juice`, `stew`, `fish_minnow`, `fish_carp`, `fish_trout`, `fish_koi`, `omelette`, `salad`, `porridge`

### Weapons and skins
`punch`, `sword`, `stick`, `hammer`, `axe`, `pickaxe`, `scythe`, `gun`, `simple_gun`, `sniper`, `bazooka`, `heavy_bazooka`, `slime_gun`, `bow`, `boomerang`, `fart_gun`, `trip_wire`, `remote_bomb`, `mine`, `time_bomb`, `ball_mode`, `grapple_gun`, `control_rocket`, `magic_wand`, `flute`, `shield`, `ghost_gun`, `invis_gun`, `thermal_goggles`, `hands`, `slap`, `kick`, `map_tool`, `tracker`, `signal_jammer`, `signal_mixer`, `brain_jammer`, `brain_mixer`, `mug`, `handcuffs`, `torch`, `matches`, `fire_bow`, `water_bow`, `bucket`, `watering_can`, `water_balloon`, `snowball`, `ball_gun`, `turret_remote`, `possess_tool`, `clone_tool`, `blaster`, `pistol`, `greengun`, `sniper_rifle`, `bazooka_tube`, `plasma`, `orange_bolt`, `sniper_round`, `slimeBall`, `arrow`, `rocket`, `round_blue`, `red_wall`, `wood_plank`, `ball_orb`, `grapple_hook`, `xray_goggles`, `turtle`, `tennis_ball`, `mop`, `towel`, `vacuum`, `beach_ball`, `fishing_rod`, `blueprint_plan`, `camera_basic`, `camera_pro`, `camera_retro`, `bug_net`, `sonar_scanner`, `spade`

### Animals
`cow`, `sheep`, `chicken`, `blue_butterfly`, `red_butterfly`, `yellow_butterfly`, `ladybird`, `spider`, `frog`, `fish`, `monkey`, `elephant`, `bear`, `baby_bear`, `dog`, `pig`, `rabbit`

### Music
`Battle Drums`, `Night Watch`, `Village Morning`

### Particle effects
`floor_splash`, `hit_spark`, `block_break`, `rocket_trail`, `muzzle_flash`, `explosion_burst`, `dust_run`, `magic_sparkle`

### Tiles by group

**map** — `grass` (solid), `dirt` (solid), `ice` (solid), `stone` (solid), `story_rock` (solid), `building` (solid/climbable), `wood` (solid/climbable), `leaves` (solid/climbable), `bin` (solid), `iron` (solid), `glass_clear` (solid/glass), `glass_red` (solid/glass), `glass_blue` (solid/glass), `glass_green` (solid/glass), `glass_yellow` (solid/glass), `glass_purple` (solid/glass), `glass_orange` (solid/glass), `glass_pink` (solid/glass)

**surface** — `mud` (solid), `ladder` (climbable), `water` (liquid), `jump_tile` (solid), `sticky_tile` (solid), `moving_lr` (solid), `moving_ud` (solid), `moving_rot` (solid), `slip`, `stick`, `hole`, `clamp`, `noose`, `trap_grass`, `trap_dirt`, `trap_ice`, `trap_mud`, `trap_stone`, `trap_building`, `trap_wood`, `trap_leaves`, `trap_ladder`, `trap_water`, `trap_crate`, `trap_bin`, `trap_iron`, `trap_spawn`, `trap_fire`, `trap_spikes`, `trap_lava`, `trap_arrow_trap`, `trap_jump_tile`, `trap_sticky_tile`, `trap_teleport_tile`, `trap_teleportA`, `trap_teleportB`, `trap_teleportC`, `trap_teleportD`, `trap_teleportE`, `trap_zip1`, `trap_zip2`, `trap_zip3`, `trap_zip4`, `trap_zip5`, `trap_zip6`, `trap_zip7`, `trap_zip8`, `trap_moving_lr`, `trap_moving_ud`, `trap_moving_rot`, `trap_bamboo_stalk`, `trap_short_grass`, `trap_tall_grass`, `trap_scenery_pot`, `trap_scenery_vase`, `trap_scenery_sign`, `trap_scenery_crate`, `trap_scenery_chest`, `trap_chair`, `trap_bench`, `trap_stool`, `trap_door`, `trap_simple_door`, `trap_gate`, `trap_window`, `trap_bed`, `trap_glass_clear`, `trap_glass_red`, `trap_glass_blue`, `trap_glass_green`, `trap_glass_yellow`, `trap_glass_purple`, `trap_glass_orange`, `trap_glass_pink`, `trap_slip`, `trap_stick`, `trap_hole`, `trap_clamp`, `trap_noose`, `slope_walk` (solid), `slope_walk_corner_out` (solid), `slope_walk_corner_in` (solid), `slope_slide` (solid), `slope_slide_corner_out` (solid), `slope_slide_corner_in` (solid), `stairs_2` (solid), `stairs` (solid), `stairs_8` (solid), `ash`

**action** — `crate` (solid), `spawn_car_red`, `spawn_car_amber`, `spawn_swing`, `spawn_enemy`, `spawn_slide`, `thorns` (solid), `vines` (solid/climbable), `dry_wood` (solid)

**game** — `spawn`, `teleport_tile`, `teleportA`, `teleportB`, `teleportC`, `teleportD`, `teleportE`, `zip1`, `zip2`, `zip3`, `zip4`, `zip5`, `zip6`, `zip7`, `zip8`, `door`, `rope`, `pole`, `collapse_regen` (solid), `collapse_once` (solid), `locked_door`, `life_plot` (scenery)

**damage** — `fire`, `spikes`, `lava`, `arrow_trap` (solid)

**decoration** — `bamboo_stalk`, `short_grass` (scenery), `tall_grass` (scenery), `scenery_pot`, `scenery_vase`, `scenery_sign`, `scenery_crate`, `scenery_chest`, `floor_stain` (scenery), `wall_stain` (scenery), `rubbish_bottle` (scenery), `rubbish_can` (scenery), `rubbish_box` (scenery)

**furniture** — `chair`, `bench`, `stool`, `simple_door`, `gate` (solid/door), `window` (solid/glass), `bed`

**collectable** — `collect_coin` (isCollectible), `collect_apple` (isCollectible), `collect_weapon_heavy_bazooka` (isCollectible), `collect_ammo_arrow` (isCollectible), `drop_egg` (isCollectible), `drop_fiber` (isCollectible), `drop_leather` (isCollectible), `drop_meat` (isCollectible), `drop_wood` (isCollectible), `drop_stone` (isCollectible), `drop_scrap` (isCollectible), `collect_bread` (isCollectible), `collect_cake` (isCollectible), `collect_burnt_cake` (isCollectible), `collect_apple_pie` (isCollectible), `collect_roast_meat` (isCollectible), `collect_steak` (isCollectible), `collect_tough_steak` (isCollectible), `collect_smoothie` (isCollectible), `collect_juice` (isCollectible), `collect_stew` (isCollectible), `collect_fish_minnow` (isCollectible), `collect_fish_carp` (isCollectible), `collect_fish_trout` (isCollectible), `collect_fish_koi` (isCollectible)

**animal** — `animal_cow`, `animal_sheep`, `animal_chicken`, `animal_frog`, `animal_fish`, `animal_monkey`, `animal_elephant`

**interact** — `chest` (solid), `shopkeeper` (solid), `blacksmith` (solid), `workbench` (solid), `oven` (solid), `oven_auto` (solid), `blender` (solid), `sewing_machine` (solid), `plant_pot` (solid), `npc_talker` (solid), `stove` (solid), `quest_giver` (solid), `spell_switch` (solid), `hit_switch` (solid)
