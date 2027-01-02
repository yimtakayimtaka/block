/* StudioPicker (update 54) - the edit-mode R3 menu can place everything made in the studio.
 * The entries are worked out live from the studio's own lists. Creatures and enemies are placed straight from their id
 * ('animal_<kind or character name>', 'spawn_enemy_<id>'). Everything else needs a map tile: it is made the first time
 * you place it (StudioPicker.ensure) and saved with the other tiles, so levels save, load and export with it. */
window.StudioPicker = (() => {
  'use strict';
  const TABS = [['birds', 'Birds'], ['insects', 'Insects'], ['fish', 'Fish'], ['people', 'People & creatures'], ['enemies', 'Enemies'], ['weapons', 'Weapons'], ['items', 'Items'], ['food', 'Food'],
    ['shops', 'Shops'], ['quest_givers', 'Quest givers'], ['talkers', 'Talking NPCs'], ['crafts', 'Craft machines'], ['models', 'Models'], ['vehicles', 'Vehicles']];
  const tiles = () => (window.TilesetEngine?.getAllTiles?.() || []);
  const meta = (t) => (t && t.data && t.data.metadata) || {};
  const safe = (f) => { try { return f() || []; } catch (e) { console.warn('StudioPicker', e); return []; } };
  const inv = () => window.InventoryEngine?.data || {};
  const nice = (s) => String(s).replace(/[_-]+/g, ' ').replace(/^\w/, c => c.toUpperCase());

  // 'birds' | 'insects' | 'fish' | 'animal'
  function classOf(d) {
    const sk = d?.character?.skeleton || '';
    if (sk === 'bird') return 'birds';
    if (window.Insects?.DEFS?.some(x => x.kind === d.kind) || sk === 'insect' || sk === 'spider') return 'insects';
    if (sk === 'fish' || /(^|_)fish($|_)/.test(d.kind)) return 'fish';
    return 'animal';
  }
  const animals = (cls) => safe(() => (window.AnimalEngine?.list?.() || []).filter(d => classOf(d) === cls).map(d => ({ id: 'animal_' + d.kind, label: d.name || nice(d.kind), hex: '#84cc16' })));

  // a list of things that each need a tile: use the tile that already does the job, otherwise describe the one to make
  function viaTiles(list, matches, newName, from, md, label, extra) {
    return safe(() => list().map(x => {
      const have = tiles().find(t => !/^trap_/.test(t.name) && matches(meta(t), x));
      if (have) return { id: have.name, label: have.data.label || have.name, hex: have.data.hex };
      const id = newName(x);
      return { id, label: label(x), hex: '#38bdf8', make: () => {
        const src = window.TilesetEngine.lookup(from) || tiles()[0];
        const t = JSON.parse(JSON.stringify(src)); t.name = id; t.data.label = label(x);
        t.data.metadata = Object.assign({}, t.data.metadata, md(x));
        if (extra) extra(t, x);
        return t;
      } };
    }));
  }
  const pickups = (list) => viaTiles(list, (m, x) => m.collectType === 'item' && m.itemId === x.id, x => 'collect_' + x.id, 'collect_bread',
    x => ({ kind: 'collectable', collectType: 'item', itemId: x.id, amount: 1 }), x => x.name || nice(x.id));
  const dict = (o) => Object.keys(o || {}).map(id => Object.assign({ id }, o[id]));

  const SOURCES = {
    vehicles: () => safe(() => (window.Vehicles?.list?.() || []).map(v => ({ id: v.builtIn ? 'spawn_car_red' : 'spawn_vehicle_' + v.id, label: v.icon + ' ' + v.name, hex: '#0ea5e9' }))),
    animal: () => animals('animal'),
    birds: () => animals('birds'),
    insects: () => animals('insects'),
    fish: () => animals('fish').concat(pickups(() => (window.Fishing15?.data?.().fish || window.FISHING_FALLBACK?.fish || []).filter(f => f.item).map(f => ({ id: f.item, name: f.name })))),
    people: () => safe(() => (window.AnimalEngine?.modelChoices?.() || []).filter(o => !AnimalEngine.get(o.ref)).map(o => ({ id: 'animal_' + o.ref, label: o.label, hex: '#f59e0b' }))),
    enemies: () => safe(() => (window.EnemyGame?.data?.().enemies || []).map(e => ({ id: 'spawn_enemy_' + e.id, label: e.name || nice(e.id), hex: '#ef4444' }))),
    weapons: () => viaTiles(() => (window.WeaponEngine?.weaponList?.() || []), (m, x) => m.collectType === 'weapon' && m.weaponId === x.id, x => 'collect_weapon_' + x.id, 'collect_weapon_heavy_bazooka',
      x => ({ kind: 'collectable', collectType: 'weapon', weaponId: x.id }), x => x.name || nice(x.id)),
    items: () => pickups(() => inv().items || []),
    food: () => pickups(() => inv().foods || []),
    shops: () => viaTiles(() => dict(inv().shops), (m, x) => m.interact === 'shop' && m.shop === x.id, x => 'shop_' + x.id, 'shopkeeper', x => ({ shop: x.id }), x => x.name || nice(x.id)),
    quest_givers: () => viaTiles(() => dict(inv().quests), (m, x) => m.interact === 'quest' && m.giver === x.id, x => 'quest_giver_' + x.id, 'quest_giver', x => ({ giver: x.id }), x => x.name || nice(x.id)),
    talkers: () => viaTiles(() => (window.TalkStore?.list?.() || []).map(id => ({ id, name: TalkStore.get(id).name })), (m, x) => m.interact === 'talk' && m.talk === x.id, x => 'talk_' + x.id, 'npc_talker', x => ({ talk: x.id }), x => x.name || nice(x.id)),
    crafts: () => viaTiles(() => dict(inv().crafts), (m, x) => m.interact === 'craft' && m.craft === x.id, x => 'craft_' + x.id, 'workbench', x => ({ craft: x.id }), x => x.name || nice(x.id)),
    models: () => viaTiles(() => (window.VoxelEngine?.list?.() || []).filter(v => v.prims && v.prims.length), (m, x) => m.model === x.id, x => 'model_' + x.id, 'scenery_pot',
      x => ({ model: x.id, kind: 'nature' }), x => x.name || nice(x.id), (t, x) => { t.group = 'decoration'; t.data.parts = [{ shape: 'part', ref: { src: 'voxel', id: x.id }, x: 1, y: 1, z: 1, px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0 }]; delete t.data.metadata.plant; })
  };

  const entries = (tabId) => (SOURCES[tabId] ? SOURCES[tabId]() : []);
  // add the tabs that have something in them to the picker's tab list (which the tile set rebuilds from scratch on a save)
  function syncTabs(list) {
    for (const [id, label] of TABS) if (!list.some(t => t.id === id) && entries(id).length) list.push({ id, label });
  }
  function find(id) {
    for (const k of Object.keys(SOURCES)) { const e = entries(k).find(x => x.id === id); if (e) return Object.assign({ tab: k }, e); }
    return null;
  }
  // called just before something is placed: make its tile if it has none yet
  function ensure(id) {
    if (!id || window.TilesetEngine?.lookup?.(id) || !window.TileStore) return;
    const e = find(id);
    if (e && e.make) TileStore.save(e.make());
  }
  return { TABS, entries, syncTabs, find, ensure, classOf };
})();
