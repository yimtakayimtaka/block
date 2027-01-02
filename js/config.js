'use strict';

window.GameConfig = (() => {
  const MAX_PLAYERS = 8;
  const SAFE_FALL_HEIGHT = 3.2;
  const FALL_DAMAGE_PER_BLOCK = 18;
  const MELEE_MAX_REACH = 2.45;
  const EXPLOSION_RADIUS = 4.2;
  const MINE_TRIGGER_RADIUS = 1.65;

  let PLAYER_PALETTES = [
    { name: 'Player 1', shirt: '#10b981', skin: '#f59e0b', pants: '#1e293b', accent: '#f97316', badgeClass: 'bg-emerald-950/90 border-emerald-400/60 text-emerald-300', dividerColor: 'rgba(16, 185, 129, 0.85)' },
    { name: 'Player 2', shirt: '#38bdf8', skin: '#fbbf24', pants: '#1e293b', accent: '#f43f5e', badgeClass: 'bg-sky-950/90 border-sky-400/60 text-sky-300', dividerColor: 'rgba(56, 189, 248, 0.85)' },
    { name: 'Player 3', shirt: '#a855f7', skin: '#fcd34d', pants: '#1e1b4b', accent: '#ec4899', badgeClass: 'bg-purple-950/90 border-purple-400/60 text-purple-300', dividerColor: 'rgba(168, 85, 247, 0.85)' },
    { name: 'Player 4', shirt: '#f59e0b', skin: '#fdba74', pants: '#292524', accent: '#ef4444', badgeClass: 'bg-amber-950/90 border-amber-400/60 text-amber-300', dividerColor: 'rgba(245, 158, 11, 0.85)' },
    { name: 'Player 5', shirt: '#ec4899', skin: '#fde68a', pants: '#1f2937', accent: '#22d3ee', badgeClass: 'bg-pink-950/90 border-pink-400/60 text-pink-300', dividerColor: 'rgba(236, 72, 153, 0.85)' },
    { name: 'Player 6', shirt: '#14b8a6', skin: '#f59e0b', pants: '#0f172a', accent: '#facc15', badgeClass: 'bg-teal-950/90 border-teal-400/60 text-teal-300', dividerColor: 'rgba(20, 184, 166, 0.85)' },
    { name: 'Player 7', shirt: '#f97316', skin: '#fed7aa', pants: '#18181b', accent: '#818cf8', badgeClass: 'bg-orange-950/90 border-orange-400/60 text-orange-300', dividerColor: 'rgba(249, 115, 22, 0.85)' },
    { name: 'Player 8', shirt: '#6366f1', skin: '#fbbf24', pants: '#111827', accent: '#34d399', badgeClass: 'bg-indigo-950/90 border-indigo-400/60 text-indigo-300', dividerColor: 'rgba(99, 102, 241, 0.85)' }
  ];

  let DEFAULT_CHARACTER = {
    name: 'Ranger Vox',
    type: 'ranger',
    face: 'visor',
    headStyle: 'helmet',
    armStyle: 'blocky',
    skinColor: '#f59e0b',
    shirtColor: '#10b981',
    pantsColor: '#1e293b',
    accentColor: '#f97316',
    wearHat: true,
    wearTail: true
  };

  let CHARACTER_PRESETS = [DEFAULT_CHARACTER];
  let LEVEL_DATA = null;
  let OBJECT_DATA = [];

  const BLOCK_DEFS = {
    grass:      { id: 'grass',      label: 'Grass (Normal)',  color: 0x4ade80, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'scythe',  drop: 'fiber', hardness: 0.45 },
    dirt:       { id: 'dirt',       label: 'Dirt (Normal)',   color: 0x854d0e, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: null,      drop: 'fiber', hardness: 0.50 },
    farm_soil:       { id: 'farm_soil',       label: 'Tilled Soil',   color: 0x7c4a1e, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: null,      drop: null, hardness: 0.50 },
    farm_soil_wet:       { id: 'farm_soil_wet',       label: 'Watered Soil',   color: 0x4a2c14, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: null,      drop: null, hardness: 0.50 },
    ice:        { id: 'ice',        label: 'Ice Floor',       color: 0x7dd3fc, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'ice',    tool: 'pickaxe', drop: 'stone', hardness: 0.55 },
    mud:        { id: 'mud',        label: 'Mud Floor',       color: 0x451a03, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'mud',    tool: null,      drop: 'fiber', hardness: 0.55 },
    stone:      { id: 'stone',      label: 'Stone',           color: 0x64748b, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'pickaxe', drop: 'stone', hardness: 1.15 },
    building:   { id: 'building',   label: 'Building Wall',   color: 0xcbd5e1, solid: true,  climbable: true,  liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'pickaxe', drop: 'stone', hardness: 1.35 },
    wood:       { id: 'wood',       label: 'Wood Log',        color: 0xa16207, solid: true,  climbable: true,  liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'axe',     drop: 'wood',  hardness: 0.70 },
    leaves:     { id: 'leaves',     label: 'Leaves',          color: 0x15803d, solid: true,  climbable: true,  liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'axe',     drop: 'fiber', hardness: 0.35 },
    ladder:     { id: 'ladder',     label: 'Climb Wall',      color: 0xd97706, solid: false, climbable: true,  liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'axe',     drop: 'wood',  hardness: 0.35 },
    water:      { id: 'water',      label: 'Water',           color: 0x0ea5e9, solid: false, climbable: false, liquid: true,  pushable: false, bin: false, hazard: null,     surface: 'normal', tool: null,      drop: null,    hardness: 999 },
    crate:      { id: 'crate',      label: 'Push Crate',      color: 0xd97706, solid: true,  climbable: false, liquid: false, pushable: true,  bin: false, hazard: null,     surface: 'normal', tool: 'axe',     drop: 'wood',  hardness: 0.55 },
    bin:        { id: 'bin',        label: 'Crouch Bin',      color: 0x475569, solid: true,  climbable: false, liquid: false, pushable: true,  bin: true,  hazard: null,     surface: 'normal', tool: null,      drop: 'scrap', hardness: 0.65 },
    iron:       { id: 'iron',       label: 'Scrap Ore',       color: 0x94a3b8, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: 'pickaxe', drop: 'scrap', hardness: 1.25 },
    spawn:      { id: 'spawn',      label: 'Spawn Point',     color: 0x10b981, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal', tool: null,      drop: null,    hardness: 0.40 },
    fire:       { id: 'fire',       label: 'Fire Tile',       color: 0xf97316, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: 'fire',   surface: 'normal', tool: null,      drop: null,    hardness: 0.30 },
    spikes:     { id: 'spikes',     label: 'Spike Tile',      color: 0x94a3b8, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: 'spikes', surface: 'normal', tool: 'pickaxe', drop: 'scrap', hardness: 0.50 },
    lava:       { id: 'lava',       label: 'Lava Hazard',     color: 0xdc2626, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: 'lava',   surface: 'normal', tool: null,      drop: null,    hardness: 0.60 },
    arrow_trap:    { id: 'arrow_trap',    label: 'Arrow Trap Blk',  color: 0x334155, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'pickaxe', drop: 'scrap', hardness: 1.00 },
    jump_tile:     { id: 'jump_tile',     label: 'Jump Tile (2x)',  color: 0xa855f7, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'jump',     tool: null,      drop: null,    hardness: 0.45 },
    sticky_tile:   { id: 'sticky_tile',   label: 'Sticky Tile (3s)',color: 0x84cc16, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'sticky',   tool: null,      drop: null,    hardness: 0.45 },
    teleport_tile: { id: 'teleport_tile', label: 'Teleport Tile',   color: 0x06b6d4, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'teleport', tool: null,      drop: null,    hardness: 0.40 },
    teleportA:     { id: 'teleportA',     label: 'Teleport A',      color: 0x06b6d4, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'teleport', tool: null,      drop: null,    hardness: 0.40 },
    teleportB:     { id: 'teleportB',     label: 'Teleport B',      color: 0x10b981, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'teleport', tool: null,      drop: null,    hardness: 0.40 },
    teleportC:     { id: 'teleportC',     label: 'Teleport C',      color: 0xf59e0b, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'teleport', tool: null,      drop: null,    hardness: 0.40 },
    teleportD:     { id: 'teleportD',     label: 'Teleport D',      color: 0xa855f7, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'teleport', tool: null,      drop: null,    hardness: 0.40 },
    teleportE:     { id: 'teleportE',     label: 'Teleport E',      color: 0xf43f5e, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'teleport', tool: null,      drop: null,    hardness: 0.40 },
    zip1:          { id: 'zip1',          label: 'Zip Wire 1',      color: 0xfacc15, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip2:          { id: 'zip2',          label: 'Zip Wire 2',      color: 0xeab308, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip3:          { id: 'zip3',          label: 'Zip Wire 3',      color: 0xfde047, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip4:          { id: 'zip4',          label: 'Zip Wire 4',      color: 0xfbbf24, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip5:          { id: 'zip5',          label: 'Zip Wire 5',      color: 0xf59e0b, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip6:          { id: 'zip6',          label: 'Zip Wire 6',      color: 0xea580c, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip7:          { id: 'zip7',          label: 'Zip Wire 7',      color: 0xd97706, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    zip8:          { id: 'zip8',          label: 'Zip Wire 8',      color: 0xca8a04, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'zip',      tool: null,      drop: null,    hardness: 0.40 },
    moving_lr:     { id: 'moving_lr',     label: 'Mover L/R',       color: 0x0ea5e9, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'moving',   tool: null,      drop: null,    hardness: 0.60 },
    moving_ud:     { id: 'moving_ud',     label: 'Lift U/D',        color: 0x14b8a6, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'moving',   tool: null,      drop: null,    hardness: 0.60 },
    moving_rot:    { id: 'moving_rot',    label: 'Spinner Bar',     color: 0xf97316, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'moving',   tool: null,      drop: null,    hardness: 0.75 },
    bamboo_stalk:  { id: 'bamboo_stalk',  label: 'Bamboo Stalk',         color: 0x22c55e, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: null,      drop: null,    hardness: 0.40, scenery: true },
    short_grass:   { id: 'short_grass',   label: 'Short Grass (1 Tile)', color: 0x22c55e, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'grass',    tool: null,      drop: null,    hardness: 0.30, scenery: true, grassHeightTiles: 1 },
    tall_grass:    { id: 'tall_grass',    label: 'Tall Grass (2 Tiles)', color: 0x4ade80, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'grass',    tool: null,      drop: null,    hardness: 0.35, scenery: true, grassHeightTiles: 2 },
    scenery_pot:   { id: 'scenery_pot',   label: 'Clay Pot',        color: 0xc2410c, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: null,      drop: null,    hardness: 0.40, scenery: true },
    scenery_vase:  { id: 'scenery_vase',  label: 'Decor Vase',      color: 0x0284c7, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: null,      drop: null,    hardness: 0.40, scenery: true },
    scenery_sign:  { id: 'scenery_sign',  label: 'Wood Sign',       color: 0xb45309, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: null,      drop: null,    hardness: 0.40, scenery: true },
    scenery_crate: { id: 'scenery_crate', label: 'Decor Crate',     color: 0xd97706, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: null,      drop: null,    hardness: 0.45, scenery: true },
    scenery_chest: { id: 'scenery_chest', label: 'Decor Chest',     color: 0xa16207, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: null,      drop: null,    hardness: 0.50, scenery: true },
    chair:         { id: 'chair',         label: 'Wood Chair',      color: 0xb45309, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.45, sittable: true },
    bench:         { id: 'bench',         label: 'Park Bench',      color: 0x92400e, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.50, sittable: true },
    stool:         { id: 'stool',         label: 'Round Stool',     color: 0xd97706, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.40, sittable: true },
    door:          { id: 'door',          label: 'Room Door',       color: 0x92400e, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.80, door: true },
    simple_door:   { id: 'simple_door',   label: 'Simple Door',     color: 0x2563eb, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.75, door: true, simpleDoor: true },
    gate:          { id: 'gate',          label: 'Gate (2x2)',      color: 0x78350f, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.90, door: true, gate: true },
    window:        { id: 'window',        label: 'Window (2x1)',    color: 0x38bdf8, solid: true,  climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'pickaxe', drop: null,    hardness: 0.35, glass: true, windowTile: true },
    bed:           { id: 'bed',           label: 'Cozy Bed',        color: 0x3b82f6, solid: false, climbable: false, liquid: false, pushable: false, bin: false, hazard: null,     surface: 'normal',   tool: 'axe',     drop: 'wood',  hardness: 0.50, sittable: true, bed: true, lengthAxis: 'z' },
    glass_clear:  { id: 'glass_clear',  label: 'Clear Glass Tile',  color: 0xe2e8f0, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_red:    { id: 'glass_red',    label: 'Red Glass Tile',    color: 0xef4444, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_blue:   { id: 'glass_blue',   label: 'Blue Glass Tile',   color: 0x3b82f6, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_green:  { id: 'glass_green',  label: 'Green Glass Tile',  color: 0x22c55e, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_yellow: { id: 'glass_yellow', label: 'Yellow Glass Tile', color: 0xeab308, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_purple: { id: 'glass_purple', label: 'Purple Glass Tile', color: 0xa855f7, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_orange: { id: 'glass_orange', label: 'Orange Glass Tile', color: 0xf97316, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
    glass_pink:   { id: 'glass_pink',   label: 'Pink Glass Tile',   color: 0xec4899, solid: true, climbable: false, liquid: false, pushable: false, bin: false, hazard: null, surface: 'normal', tool: 'pickaxe', drop: null, hardness: 0.25, glass: true },
  };

  const TRAP_DEFS = {
    slip:  { id: 'slip',  label: 'Slip Trap',  color: 0x38bdf8, desc: 'Slides & launches entities across the ground' },
    stick: { id: 'stick', label: 'Stick Trap', color: 0xca8a04, desc: 'Sharp timber stakes that damage intruders' },
    hole:  { id: 'hole',  label: 'Hole Trap',  color: 0x1e1b4b, desc: 'Pitfall trap that drops targets downward' },
    clamp: { id: 'clamp', label: 'Clamp Trap', color: 0xf43f5e, desc: 'Snap jaw trap dealing heavy damage & stun' },
    noose: { id: 'noose', label: 'Noose Trap', color: 0xeab308, desc: 'Snare trap that lifts/trips & damages targets' }
  };

  const ITEM_DEFS = {
    punch:       { id: 'punch',       name: 'Punch',        category: 'weapon',    icon: '👊', damage: 12, range: 2.1,             knockback: 7,  animType: 'punch' },
    sword:       { id: 'sword',       name: 'Sword',        category: 'weapon',    icon: '⚔️', damage: 26, range: MELEE_MAX_REACH, knockback: 9,  animType: 'swing' },
    simple_gun:  { id: 'simple_gun',  name: 'Simple Gun',   category: 'weapon',    icon: '🔫', damage: 22, range: 28,              knockback: 5,  animType: 'shoot' },
    stick:       { id: 'stick',       name: 'Stick',        category: 'weapon',    icon: '🪵', damage: 15, range: MELEE_MAX_REACH, animType: 'swing' },
    hammer:      { id: 'hammer',      name: 'Hammer',       category: 'weapon',    icon: '🔨', damage: 28, range: MELEE_MAX_REACH, knockback: 12, animType: 'chop' },
    bow:         { id: 'bow',         name: 'Bow & Arrow',  category: 'weapon',    icon: '🏹', damage: 24, range: 28,  animType: 'shoot' },
    boomerang:   { id: 'boomerang',   name: 'Boomerang',    category: 'weapon',    icon: '🪃', damage: 24, range: 22,  knockback: 9, animType: 'swing' },
    fart_gun:    { id: 'fart_gun',    name: 'Fart Gun',     category: 'weapon',    icon: '💨', damage: 12, range: 18,  knockback: 4, animType: 'shoot' },
    trip_wire:   { id: 'trip_wire',   name: 'Trip Wire',    category: 'weapon',    icon: '🧵', damage: 55, radius: EXPLOSION_RADIUS, maxLength: 5.0, knockback: 15, animType: 'shoot' },
    gun:         { id: 'gun',         name: 'Blaster Gun',  category: 'weapon',    icon: '⚡', damage: 34, range: 34,  animType: 'shoot' },
    bazooka:     { id: 'bazooka',     name: 'Bazooka',      category: 'explosive', icon: '🚀', damage: 55, radius: EXPLOSION_RADIUS, knockback: 16, animType: 'shoot' },
    remote_bomb: { id: 'remote_bomb', name: 'Remote Bomb',  category: 'explosive', icon: '📡', damage: 50, radius: EXPLOSION_RADIUS, knockback: 14, animType: 'swing' },
    mine:        { id: 'mine',        name: 'Mine',         category: 'explosive', icon: '💣', damage: 48, radius: EXPLOSION_RADIUS, triggerRadius: MINE_TRIGGER_RADIUS, knockback: 15, animType: 'swing' },
    time_bomb:   { id: 'time_bomb',   name: 'Time Bomb 5s', category: 'explosive', icon: '⏱️', damage: 52, radius: EXPLOSION_RADIUS, fuse: 5.0, knockback: 15, animType: 'swing' },
    axe:         { id: 'axe',         name: 'Wood Axe',     category: 'tool',      icon: '🪓', damage: 20, range: MELEE_MAX_REACH, gather: 'axe',     animType: 'chop' },
    pickaxe:     { id: 'pickaxe',     name: 'PickAxe',      category: 'tool',      icon: '⛏️', damage: 20, range: MELEE_MAX_REACH, gather: 'pickaxe', animType: 'chop' },
    scythe:      { id: 'scythe',      name: 'Scythe',       category: 'tool',      icon: '🌾', damage: 18, range: MELEE_MAX_REACH, gather: 'scythe',  animType: 'swing' },
	sniper:      { id: 'sniper',      name: 'Sniper Rifle', category: 'weapon',    icon: '🎯', damage: 75, range: 65, knockback: 12, animType: 'shoot' },
    clone:       { id: 'clone',       name: 'Clone Wand',   category: 'weapon',    icon: '🎭', damage: 0,  range: 3.5, knockback: 0, animType: 'swing' },
    glider:      { id: 'glider',      name: 'Glider',       category: 'weapon',    icon: '🪂', damage: 0,  range: 0,   knockback: 0, animType: 'swing' },
    jetpack:     { id: 'jetpack',     name: 'Jetpack',      category: 'weapon',    icon: '🚀', damage: 0,  range: 0,   knockback: 0, animType: 'swing' },
    edit_block_gun:         { id: 'edit_block_gun',         name: 'Block Gun',         category: 'weapon', icon: '🧱', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_special_block_gun: { id: 'edit_special_block_gun', name: 'Special Block Gun', category: 'weapon', icon: '🚗', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_mass_block_gun:    { id: 'edit_mass_block_gun',    name: 'Mass Block Gun',    category: 'weapon', icon: '💥', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_obj_make:          { id: 'edit_obj_make',          name: 'Obj Make',          category: 'weapon', icon: '📐', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_obj_break:         { id: 'edit_obj_break',         name: 'Obj Break',         category: 'weapon', icon: '🧨', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_obj_copy:          { id: 'edit_obj_copy',          name: 'Obj Copy',          category: 'weapon', icon: '📋', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_path_gun:          { id: 'edit_path_gun',          name: 'Path Gun',          category: 'weapon', icon: '🧭', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    empty_hand:             { id: 'empty_hand',             name: 'Empty slot',        category: 'none', icon: '✋', damage: 0, range: 0, knockback: 0, hidden: true },
    edit_fish_gun:          { id: 'edit_fish_gun',          name: 'Fishing Gun',       category: 'weapon', icon: '🎣', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_code_gun:          { id: 'edit_code_gun',          name: 'Code Region',       category: 'weapon', icon: '📜', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    edit_obj_paste:         { id: 'edit_obj_paste',         name: 'Obj Paste',         category: 'weapon', icon: '📌', damage: 0, range: 32, knockback: 0, animType: 'shoot', editOnly: true },
    shield:      { id: 'shield',      name: 'Shield',       category: 'weapon',    icon: '🛡️', damage: 0,  range: 0,   knockback: 0, animType: 'swing' },
    hat:         { id: 'hat',         name: 'Explorer Hat', category: 'wearable',  icon: '🎩', wearSlot: 'hat',  animType: 'swing' },
    tail:        { id: 'tail',        name: 'Crafted Tail', category: 'wearable',  icon: '🦊', wearSlot: 'tail', animType: 'swing' },
    trap_slip:   { id: 'trap_slip',   name: 'Slip Trap',    category: 'trap',      icon: '🧊', trapType: 'slip' },
    trap_stick:  { id: 'trap_stick',  name: 'Stick Trap',   category: 'trap',      icon: '📌', trapType: 'stick' },
    trap_hole:   { id: 'trap_hole',   name: 'Hole Trap',    category: 'trap',      icon: '🕳️', trapType: 'hole' },
    trap_clamp:  { id: 'trap_clamp',  name: 'Clamp Trap',   category: 'trap',      icon: '🪤', trapType: 'clamp' },
    trap_noose:  { id: 'trap_noose',  name: 'Noose Trap',   category: 'trap',      icon: '🪢', trapType: 'noose' },
    place_coin:  { id: 'place_coin',  name: 'Gold Coin',    category: 'collectible', icon: '🪙', collectType: 'coin' },
    place_apple: { id: 'place_apple', name: 'Crisp Apple',  category: 'collectible', icon: '🍎', collectType: 'apple' }
  };

  const DEFAULT_PLAYER_LOADOUT = [
    'punch', 'sword', 'simple_gun', 'sniper', 'clone', 'stick', 'bazooka',
    'remote_bomb', 'mine', 'time_bomb', 'trip_wire', 'boomerang', 'glider', 'fart_gun', 'axe', 'pickaxe', 'bow', 'gun'
  ];

  const RECIPES = [
    { id: 'sword',       out: 'sword',       qty: 1, cost: { wood: 1, scrap: 2 }, label: '⚔️ Sword (Fast Slash)' },
    { id: 'simple_gun',  out: 'simple_gun',  qty: 1, cost: { wood: 1, scrap: 3 }, label: '🔫 Simple Gun (Standard Pistol)' },
    { id: 'stick',       out: 'stick',       qty: 2, cost: { wood: 2 }, label: 'Stick (x2)' },
    { id: 'axe',         out: 'axe',         qty: 1, cost: { wood: 3, stone: 2 }, label: 'Wood Axe (Cuts Trees/Logs)' },
    { id: 'pickaxe',     out: 'pickaxe',     qty: 1, cost: { wood: 2, stone: 3 }, label: 'PickAxe (Breaks Stone/Ore)' },
    { id: 'scythe',      out: 'scythe',      qty: 1, cost: { wood: 2, scrap: 2 }, label: 'Scythe (Cuts Grass/Fiber)' },
    { id: 'hammer',      out: 'hammer',      qty: 1, cost: { wood: 2, stone: 4, scrap: 1 }, label: 'Heavy Hammer' },
    { id: 'bow',         out: 'bow',         qty: 1, cost: { wood: 3, fiber: 3 }, label: 'Bow & Arrow' },
    { id: 'boomerang',   out: 'boomerang',   qty: 1, cost: { wood: 3, scrap: 2 }, label: '🪃 Boomerang (Charge Throw • Recall • Collects Items)' },
    { id: 'glider',      out: 'glider',      qty: 1, cost: { wood: 4, fiber: 4 }, label: '🪂 Glider (Open Mid-Air to Glide • Closes on Landing)' },
    { id: 'fart_gun',    out: 'fart_gun',    qty: 1, cost: { scrap: 3, fiber: 3 }, label: '💨 Fart Gun (Emits Lingering Green Gas Trail • Wash Off in Water)' },
    { id: 'trip_wire',   out: 'trip_wire',   qty: 1, cost: { fiber: 4, scrap: 3 }, label: '🧵 Trip Wire (Anchor 2 Surfaces <=5 Blocks • Explodes on Touch • Circle to Cancel)' },
    { id: 'gun',         out: 'gun',         qty: 1, cost: { scrap: 5, stone: 2 }, label: '⚡ Blaster Gun' },
    { id: 'sniper',      out: 'sniper',      qty: 1, cost: { scrap: 6, stone: 3 }, label: '🎯 Sniper Rifle (Scope Zoom • 75 DMG)' },
    { id: 'bazooka',     out: 'bazooka',     qty: 1, cost: { scrap: 6, stone: 3 }, label: '🚀 Bazooka (Radius Blast)' },
    { id: 'remote_bomb', out: 'remote_bomb', qty: 1, cost: { scrap: 4, fiber: 2 }, label: '📡 Remote Bomb (Sticky Wall + Trigger)' },
    { id: 'mine',        out: 'mine',        qty: 1, cost: { scrap: 4, stone: 2 }, label: '💣 Proximity Mine (Triggers on Any Step)' },
    { id: 'time_bomb',   out: 'time_bomb',   qty: 1, cost: { scrap: 3, wood: 2, fiber: 2 }, label: '⏱️ Time Bomb (Trajectory Aim • 5s Fuse)' },
    { id: 'hat',         out: 'hat',         qty: 1, cost: { leather: 2, fiber: 2 }, label: 'Hat (Wearable)' },
    { id: 'tail',        out: 'tail',        qty: 1, cost: { leather: 3, fiber: 2 }, label: 'Tail (Wearable)' },
    { id: 'trap_slip',   out: 'trap_slip',   qty: 2, cost: { fiber: 2, scrap: 1 }, label: 'Slip Trap (x2)' },
    { id: 'trap_stick',  out: 'trap_stick',  qty: 2, cost: { wood: 3, fiber: 1 }, label: 'Stick Trap (x2)' },
    { id: 'trap_hole',   out: 'trap_hole',   qty: 1, cost: { wood: 2, stone: 2 }, label: 'Hole Trap' },
    { id: 'trap_clamp',  out: 'trap_clamp',  qty: 1, cost: { scrap: 3, stone: 2 }, label: 'Clamp Trap' },
    { id: 'trap_noose',  out: 'trap_noose',  qty: 1, cost: { fiber: 4, wood: 2 }, label: 'Noose Trap' },
    { id: 'place_apple', out: 'place_apple', qty: 2, cost: { fiber: 1, apple: 1 }, label: '🍎 Apple Snack (+25 HP)' }
  ];

  const DEFAULT_CONTROLS = {
    forward:   { label: 'Move Forward / Climb Up',   p1Key: 'KeyW',         p2Key: 'ArrowUp',    padBtn: 12 },
    backward:  { label: 'Move Back / Climb Down',    p1Key: 'KeyS',         p2Key: 'ArrowDown',  padBtn: 13 },
    left:      { label: 'Move Left / Climb Left',    p1Key: 'KeyA',         p2Key: 'ArrowLeft',  padBtn: 14 },
    right:     { label: 'Move Right / Climb Right',  p1Key: 'KeyD',         p2Key: 'ArrowRight', padBtn: 15 },
    jump:      { label: 'Jump / Double Jump / Swim', p1Key: 'Space',        p2Key: 'Numpad0',    padBtn: 0  },
    climb:     { label: 'Climb / Drop Building',     p1Key: 'KeyX',         p2Key: 'Slash',      padBtn: 1  },
    crouch:    { label: 'Crawl / Crouch (Toggle)',   p1Key: 'KeyZ',         p2Key: 'ShiftRight', padBtn: 10 },
    useAction: { label: 'Use / Attack / Detonate',   p1Key: 'KeyF',         p2Key: 'KeyM',       padBtn: 2  },
    placeItem: { label: 'Place Block/Trap/Bomb',     p1Key: 'KeyG',         p2Key: 'Period',     padBtn: 3  },
    prevItem:  { label: 'Prev Weapon Slot (L1)',     p1Key: 'BracketLeft',  p2Key: 'Minus',      padBtn: 4  },
    nextItem:  { label: 'Next Weapon Slot (R1)',     p1Key: 'BracketRight', p2Key: 'Equal',      padBtn: 5  },
    kickBlock: { label: 'Kick Block',                p1Key: 'KeyK',         p2Key: 'Comma',      padBtn: 6  },
    pickupDrop:{ label: 'Pick Up / Drop Blk',        p1Key: 'KeyR',         p2Key: 'Semicolon',  padBtn: 7  },
    cameraMode:{ label: 'Cycle Camera View (incl. Side / Shooter / Iso)',         p1Key: 'KeyV',         p2Key: 'Enter',      padBtn: 9  },
    viewMode:  { label: 'Cycle Screen Mode (Side / Shooter / Iso / Beat em up / Fighter / CGI)', p1Key: 'KeyN', p2Key: 'Numpad5', padBtn: null }
  };

  function isValidLevelDef(def) {
    return !!(def && typeof def === 'object' && !Array.isArray(def) && (
      def.label ||
      Array.isArray(def.ranges) ||
      (def.range && typeof def.range === 'object') ||
      Array.isArray(def.blocks) ||
      def.basePreset
    ));
  }

  // Copies the loaded tileset (data/tiles.json) onto BLOCK_DEFS so gameplay, HUD and world code that
  // read GameConfig.BLOCK_DEFS (solid / climbable / liquid / label / colour ...) see the latest data.
  const TILE_DEF_FIELDS = ['label', 'color', 'solid', 'climbable', 'liquid', 'scenery', 'glass', 'door'];
  function applyTilesetToBlockDefs() {
    const ts = window.TilesetEngine;
    if (!ts || typeof ts.getAllTiles !== 'function') return 0;
    let n = 0;
    for (const t of ts.getAllTiles()) {
      const d = t && t.data;
      if (!t || !t.name || !d) continue;
      let def = BLOCK_DEFS[t.name];
      if (!def) {
        def = BLOCK_DEFS[t.name] = {
          id: t.name, label: t.name, color: 0x94a3b8, solid: true, climbable: false, liquid: false,
          pushable: false, bin: false, hazard: null, surface: 'normal', tool: null, drop: null, hardness: 0.8
        };
      }
      for (const k of TILE_DEF_FIELDS) {
        if (d[k] !== undefined && d[k] !== null) def[k] = d[k];
      }
      n++;
    }
    return n;
  }

  async function loadExternalData() {
    try {
      const [charRes, lvlRes, objRes, tileRes] = await Promise.all([
        fetch('data/characters.json'),
        fetch('data/levels.json'),
        fetch('data/objects.json').catch(() => null),
        fetch('data/tiles.json', { cache: 'no-cache' }).catch(() => null)
      ]);
      if (charRes.ok) {
        const cData = await charRes.json();
        if (cData && typeof cData === 'object') {
          if (cData.defaultCharacter) Object.assign(DEFAULT_CHARACTER, cData.defaultCharacter);
          if (Array.isArray(cData.playerPalettes) && cData.playerPalettes.length > 0) PLAYER_PALETTES = cData.playerPalettes;
          if (Array.isArray(cData.presets) && cData.presets.length > 0) CHARACTER_PRESETS = cData.presets;
        }
      }
      if (lvlRes.ok) {
        const parsed = await lvlRes.json();
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const validMap = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (isValidLevelDef(v)) validMap[k] = v;
          }
          LEVEL_DATA = Object.keys(validMap).length > 0 ? validMap : null;
        }
      }
      if (objRes && objRes.ok) {
        const objParsed = await objRes.json();
        const rawObjs = Array.isArray(objParsed) ? objParsed : (Array.isArray(objParsed?.objects) ? objParsed.objects : []);
        OBJECT_DATA = rawObjs.filter(o => o && typeof o === 'object' && Array.isArray(o.blocks) && o.blocks.length > 0);
      }
      let loadedExternalTiles = false;
      if (tileRes && tileRes.ok) {
        const tileParsed = await tileRes.json();
        const rawTiles = Array.isArray(tileParsed) ? tileParsed : (Array.isArray(tileParsed?.tiles) ? tileParsed.tiles : []);
        if (rawTiles.length > 0 && window.TilesetEngine?.loadTileset) {
          // External tiles.json replaces the internal fallback data (when it has at least one valid tile).
          window.TilesetEngine.loadTileset(rawTiles);
          loadedExternalTiles = !window.TilesetEngine.isUsingFallback?.();
          if (loadedExternalTiles) {
            applyTilesetToBlockDefs();
            window.WorldEngine?.refreshTilesetOverride?.();
          }
        }
      }
      if (!loadedExternalTiles) window.TilesetEngine?.ensureLoaded?.();
    } catch (err) {
      window.TilesetEngine?.ensureLoaded?.(); // never overwrite already-loaded external tiles with the fallback
      console.warn('External JSON data fallback used (serve over HTTP/local server to load data/*.json):', err);
    }
  }

  return {
    MAX_PLAYERS,
    SAFE_FALL_HEIGHT,
    FALL_DAMAGE_PER_BLOCK,
    MELEE_MAX_REACH,
    EXPLOSION_RADIUS,
    MINE_TRIGGER_RADIUS,
    get PLAYER_PALETTES() { return PLAYER_PALETTES; },
    get DEFAULT_CHARACTER() { return DEFAULT_CHARACTER; },
    get CHARACTER_PRESETS() { return CHARACTER_PRESETS; },
    get LEVEL_DATA() { return LEVEL_DATA; },
    get OBJECT_DATA() { return OBJECT_DATA; },
    BLOCK_DEFS,
    TRAP_DEFS,
    ITEM_DEFS,
    DEFAULT_PLAYER_LOADOUT,
    RECIPES,
    DEFAULT_CONTROLS,
    applyTilesetToBlockDefs,
    loadExternalData
  };
})();
