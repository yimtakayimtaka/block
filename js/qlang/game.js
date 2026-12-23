/* QLang game words - everything that reads or changes the running game. Each word is one registerNamespace call, so adding "what is at this
 * position", "how many of a tile in a region" or a quest check later is one more block here and nothing else.
 * Words: inventory  stat  time  season  tile  entity  player  quest  toast  game
 * Needs the game adapter: QGame.init({ players(), blocks(), animals(), toast(p, msg) }) (called from gameplay.js).
 * Variables, quest status and talk positions live in QLang.store and are saved in localStorage ("bf_qstate_v1").
 */
(function () {
  'use strict';
  const Q = window.QLang; if (!Q) return;
  const { toNum, bool } = Q.util, LS = 'bf_qstate_v1';
  let G = null;
  const reg = (n, s) => Q.registerNamespace(n, s);
  const IE = () => window.InventoryEngine;
  const players = () => (G && G.players ? G.players() : []);
  const who = (ctx) => (ctx && (ctx.p || (ctx.roles && ctx.roles.hro))) || players()[0] || null;
  const lc = (v) => String(v == null ? '' : v).toLowerCase();
  // items are written loosely in scripts ("iWood", "Wood", "wood", "blue sword"): find the real id
  let idCache = null;
  function itemId(name) {
    const raw = String(name == null ? '' : name).trim(); if (!raw) return raw;
    const nowT = Date.now(); if (!idCache || nowT - idCache.t > 2000) idCache = { t: nowT, set: new Set(IE() && IE().allIds ? IE().allIds() : []) };
    const set = idCache.set, snake = (s) => lc(s).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const tries = [raw, lc(raw), snake(raw), snake(raw.replace(/([a-z0-9])([A-Z])/g, '$1_$2')), snake(raw.replace(/^i(?=[A-Z])/, '')), snake(raw.replace(/^i(?=[A-Z])/, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2'))];
    for (const t of tries) if (set.has(t)) return t;
    return tries[2] || raw;
  }
  const count = (p, id) => (p && IE() ? IE().count(p, itemId(id)) : 0);
  const giveItem = (p, id, n) => { if (!p || !IE() || !n) return; const i = itemId(id); if (n > 0) IE().add(p, i, n); else IE().remove(p, i, -n); };

  reg('inventory', { category: 'player', andJoin: true, queryWords: ['contains', 'has'],
    doc: 'The player\'s inventory. As a question: the count of an item (0 = none), or "contains" to test several items at once (1 or 0). As a command: add items (a negative number removes).',
    usage: ['? inventory <item>', 'inventory contains <item> <n> [and <item> <n> ...]', 'inventory <item> <n>', 'inventory remove <item> <n>'],
    examples: ['? inventory apple', 'IF inventory contains apple 3 and sword 3', 'inventory apple 1', 'inventory remove wood 5'],
    query(a, ctx) {
      const p = who(ctx); if (!a.length) return 0; const w = lc(a[0]);
      if (w === 'contains' || w === 'has') { if (a.length < 3) throw new Q.QError('inventory contains <item> <n> ...'); for (let i = 1; i + 1 < a.length; i += 2) if (count(p, a[i]) < toNum(a[i + 1])) return 0; return 1; }
      return count(p, a[0]);
    },
    command(a, op, v, ctx) {
      const p = who(ctx); if (!p) throw new Q.QError('No player to change');
      const w = lc(a[0]);
      if (w === 'add' || w === 'give') { giveItem(p, a[1], a[2] == null ? 1 : toNum(a[2])); return 1; }
      if (w === 'remove' || w === 'take') { giveItem(p, a[1], -(a[2] == null ? 1 : toNum(a[2]))); return 1; }
      if (op) { const cur = count(p, a[0]), n = toNum(v), tgt = op === '=' ? n : op === '+=' ? cur + n : op === '-=' ? cur - n : op === '*=' ? cur * n : cur; giveItem(p, a[0], tgt - cur); return tgt; }
      giveItem(p, a[0], a[1] == null ? 1 : toNum(a[1])); return 1;
    } });

  const STAT_ALIAS = { hp: 'hp', health: 'hp', maxhp: 'maxhp', xp: 'xp', coins: 'coin', coin: 'coin', gold: 'coin' };
  function statGet(p, name) {
    const n = STAT_ALIAS[lc(name)] || lc(name);
    if (n === 'maxhp') { const ab = window.Extras15 && window.Extras15.ab ? window.Extras15.ab(p) : {}; return 100 + (ab.maxHp || 0); }
    if (n === 'coin') return count(p, 'coin');
    if (n === 'xp') return toNum(p.xp || (p.stats && p.stats.xp));
    if (p.stats && p.stats[n] != null) return toNum(p.stats[n]);
    return toNum(p[n]);
  }
  function statSet(p, name, v) {
    const n = STAT_ALIAS[lc(name)] || lc(name);
    if (n === 'hp') { p.hp = Math.max(0, Math.min(statGet(p, 'maxhp'), v)); return p.hp; }
    if (n === 'coin') { giveItem(p, 'coin', v - count(p, 'coin')); return v; }
    if (n === 'maxhp') throw new Q.QError('maxhp comes from accessories - it cannot be set');
    if (n === 'xp') { p.xp = v; return v; }
    if (p.stats && typeof p.stats === 'object') p.stats[n] = v; else p[n] = v; return v;
  }
  reg('stat', { category: 'player', doc: 'A player stat: hp, maxhp, xp, coins, or any numeric property of the player.', usage: ['? stat <name>', 'stat <name> = <n>', 'stat <name> += <n>'], examples: ['Stat Hp += 10', 'if stat hp < 20 then 1 else 0'],
    query(a, ctx) { const p = who(ctx); return p ? statGet(p, a[0]) : 0; },
    command(a, op, v, ctx) { const p = who(ctx); if (!p) throw new Q.QError('No player'); if (!op) return statGet(p, a[0]); const cur = statGet(p, a[0]), n = toNum(v); return statSet(p, a[0], op === '=' ? n : op === '+=' ? cur + n : op === '-=' ? cur - n : op === '*=' ? cur * n : op === '/=' ? (n ? cur / n : cur) : cur % (n || 1)); } });

  const clock = () => (window.SaveGame && window.SaveGame.now ? window.SaveGame.now() : { hour: 12, minute: 0, day: 1, year: 1, season: 'spring', minuteOfDay: 720, dayIndex: 0 });
  reg('time', { category: 'world', doc: 'The game clock.', usage: ['time hour|minute|day|year|season|clock|night|dayindex'], examples: ['time hour >= 20', 'time night'],
    query(a) { const c = clock(), w = lc(a[0] || 'clock'); if (w === 'night') return bool(c.hour < 6 || c.hour >= 20); if (w === 'clock') return String(c.hour).padStart(2, '0') + ':' + String(c.minute).padStart(2, '0'); if (w === 'season') return c.season; return toNum(c[w === 'dayindex' ? 'dayIndex' : w]); } });
  reg('season', { category: 'world', doc: 'The current season name (spring, summer, autumn, winter).', usage: ['season'], examples: ['if season = "winter" then 1 else 0'], query: () => lc(clock().season) });

  const blocks = () => (G && G.blocks ? G.blocks() : null);
  const typeAt = (x, y, z) => { const m = blocks(); if (!m) return 'air'; const b = m.get ? (m.get(x + ',' + y + ',' + z) || (G.getBlock && G.getBlock(x, y, z))) : null; return b && b.type ? b.type : 'air'; };
  reg('tile', { category: 'world', doc: 'What is on the map. "tile at x y z" = the tile type there (air when empty); "tile count <type> [x1 y1 z1 x2 y2 z2]" = how many of a tile in a region (whole map if no region); "tile near <type> <radius>" = around the player.',
    usage: ['tile at <x> <y> <z>', 'tile count <type> [x1 y1 z1 x2 y2 z2]', 'tile near <type> <radius>'], examples: ['tile at 3 1 4 = "door"', 'tile count grass 0 0 0 10 5 10 >= 20'],
    query(a, ctx) {
      const m = blocks(), w = lc(a[0]); if (!m) return w === 'at' ? 'air' : 0;
      if (w === 'at') return typeAt(Math.round(toNum(a[1])), Math.round(toNum(a[2])), Math.round(toNum(a[3])));
      if (w === 'count' || w === 'near') {
        const t = lc(a[1]); let n = 0, box = null;
        if (w === 'count' && a.length >= 8) box = [Math.min(a[2], a[5]), Math.min(a[3], a[6]), Math.min(a[4], a[7]), Math.max(a[2], a[5]), Math.max(a[3], a[6]), Math.max(a[4], a[7])].map(toNum);
        const p = who(ctx), r = toNum(a[2]);
        for (const b of m.values()) { if (!b || lc(b.type) !== t) continue; if (box && (b.x < box[0] || b.y < box[1] || b.z < box[2] || b.x > box[3] || b.y > box[4] || b.z > box[5])) continue; if (w === 'near' && (!p || !p.pos || Math.hypot(b.x - p.pos.x, b.y - p.pos.y, b.z - p.pos.z) > r)) continue; n++; }
        return n;
      }
      throw new Q.QError('tile: use "at", "count" or "near"');
    } });
  reg('entity', { category: 'world', doc: 'Animals, enemies and critters on the map: "entity count <kind>" (everywhere) or "entity near <kind> <radius>" (around the player).', usage: ['entity count <kind>', 'entity near <kind> <radius>'], examples: ['entity count blue_butterfly >= 3'],
    query(a, ctx) { const list = G && G.animals ? G.animals() : [], k = lc(a[1]), p = who(ctx), near = lc(a[0]) === 'near', r = toNum(a[2]); let n = 0; for (const e of list) { if (!e || e.hp <= 0 || (k && lc(e.kind) !== k)) continue; if (near && (!p || !p.pos || !e.pos || Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) > r)) continue; n++; } return n; } });
  reg('player', { category: 'player', doc: 'Details of the player: name, id, x, y, z.', usage: ['player name|id|x|y|z'], examples: ['player y > 5'],
    query(a, ctx) { const p = who(ctx); if (!p) return 0; const w = lc(a[0] || 'name'); if (w === 'name') return window.SaveGame && window.SaveGame.playerName ? window.SaveGame.playerName(p) : p.name || 'Player ' + ((p.id || 0) + 1); if (w === 'id') return (p.id || 0) + 1; return p.pos ? toNum(p.pos[w]) : 0; } });
  const qs = () => Q.store.quests;
  reg('quest', { category: 'quests', doc: 'Quest status: none, active, done or failed. "quest <id>" asks; "quest start|done|fail|reset <id>" changes it.', usage: ['quest <id>', 'quest start <id>', 'quest done <id>'], examples: ['? quest bridge = "done"', 'quest start bridge'],
    query: (a) => qs()[lc(a[0])] || 'none',
    command(a, op, v) { const w = lc(a[0]); const map = { start: 'active', done: 'done', fail: 'failed', reset: 'none' }; if (map[w]) { qs()[lc(a[1])] = map[w]; if (map[w] === 'none') delete qs()[lc(a[1])]; return map[w]; } if (op === '=') { qs()[w] = lc(v); return lc(v); } return qs()[w] || 'none'; } });
  reg('toast', { category: 'output', doc: 'Show a short message to the player.', usage: ['toast "text"'], examples: ['toast "Door unlocked"'], command(a, op, v, ctx) { const p = who(ctx), m = a.join(' '); if (ctx.log) ctx.log(m); else if (G && G.toast && p) G.toast(p, m); return 1; } });
  reg('game', { category: 'world', doc: 'General game facts: players (how many), level (name), mode.', usage: ['game players|level|mode'], examples: ['game players = 2'],
    query(a) { const w = lc(a[0]); if (w === 'players') return players().length; const st = G && G.state ? G.state() : {}; if (w === 'level') return st.currentLevel || st.levelName || ''; if (w === 'mode') return st.modeId || st.mode || ''; return 0; } });

  // ---- persistence of the variable store (vars, quests, talk positions)
  function save() { try { localStorage.setItem(LS, JSON.stringify(Q.store)); } catch (e) { /* quota */ } }
  function load() { try { const o = JSON.parse(localStorage.getItem(LS) || 'null'); if (o) { Q.store.vars = o.vars || {}; Q.store.talk = o.talk || {}; Q.store.quests = o.quests || {}; } } catch (e) { /* none */ } }
  Q.hooks.afterRun = save; load();
  window.QGame = { init(c) { G = c; idCache = null; }, save, load, itemId, count, who, give: giveItem, players };
})();
