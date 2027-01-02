/* Global Quests - per player quests that follow the player across levels.
 * Definitions: data/quests.json -> "quests" (and "questSettings").  Player progress: the save profile (SaveGame.get().progress.quests).
 * Requirements, "add when" conditions and reward scripts are QLang (the same language the talk engine uses).
 *
 * Status of a quest for one player:  waiting -> active -> completed (reward not collected yet) -> closed
 *                                    active -> closed + failed (time ran out; it can never be done again)
 * The engine below has no drawing and no game code of its own (it talks to the game through `env`), so tools/test-quests.js runs it in Node.
 * Screens (active list, quest log, editor, notices) are in js/quests_ui.js.
 */
(function () {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports && typeof window === 'undefined';
  const Q = isNode ? require('./qlang/core.js') : window.QLang;
  const { toNum, truthy, bool } = Q.util;
  const DEFAULTS = { maxActive: 5, checkSeconds: 2, noticeSeconds: 1, maxNotices: 5 };
  const REWARD_MODES = ['auto', 'log', 'giver'];
  const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
  const slug = (s) => lc(s).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'quest';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean);

  // ------------------------------------------------------------------ definitions
  function normalize(q) {
    q = q || {};
    const name = String(q.name || q.id || 'New quest').trim().slice(0, 60);
    const reqs = (Array.isArray(q.requirements) ? q.requirements : String(q.requirements || '').split('\n'))
      .map(r => (r && typeof r === 'object' ? { check: String(r.check || '').trim(), text: String(r.text || '').trim() } : { check: String(r || '').trim(), text: '' })).filter(r => r.check);
    const rw = q.reward || {}, items = {};
    for (const [k, v] of Object.entries(rw.items || {})) { const n = Math.floor(toNum(v)); if (k && n > 0) items[k] = n; }
    const bp = q.blueprint && String(q.blueprint.object || '').trim() ? { object: String(q.blueprint.object).trim(), x: Math.round(toNum(q.blueprint.x)), y: Math.round(toNum(q.blueprint.y)), z: Math.round(toNum(q.blueprint.z)), level: String(q.blueprint.level || '').trim() } : null;
    if (bp && !reqs.length) reqs.push({ check: 'blueprintdone', text: 'Build the ' + bp.object });
    return {
      id: slug(q.id || name), name, blueprint: bp, description: String(q.description || ''), level: Math.max(1, Math.floor(toNum(q.level) || 1)), giver: String(q.giver || '').trim(),
      timeLimit: Math.max(0, Math.floor(toNum(q.timeLimit))), autoStart: q.autoStart !== false, addOnTalk: !!q.addOnTalk, startWhen: String(q.startWhen || '').trim(),
      requirements: reqs, rewardMode: REWARD_MODES.includes(q.rewardMode) ? q.rewardMode : 'log',
      reward: { items, xp: Math.max(0, Math.floor(toNum(rw.xp))), script: String(rw.script || '').trim() }, next: list(q.next).map(slug)
    };
  }
  // "apple 3, coin 10"  <->  { apple: 3, coin: 10 }
  function parseItems(text) {
    const out = {};
    for (const part of String(text || '').split(',')) { const w = part.trim().split(/\s+/).filter(Boolean); if (!w.length) continue; let n = 1; if (w.length > 1 && /^\d+$/.test(w[w.length - 1])) n = +w.pop(); const id = w.join('_'); out[id] = (out[id] || 0) + n; }
    return out;
  }
  const itemsText = (o) => Object.entries(o || {}).map(([k, v]) => k + ' ' + v).join(', ');
  function problems(q) {   // script mistakes, shown by the editor
    const out = [];
    q.requirements.forEach((r, i) => { const c = Q.check(r.check, true); if (!c.ok) out.push('Requirement ' + (i + 1) + ': ' + c.error); });
    if (q.startWhen) { const c = Q.check(q.startWhen, true); if (!c.ok) out.push('Add when: ' + c.error); }
    if (q.reward.script) { const c = Q.check(q.reward.script); if (!c.ok) out.push('Reward script: ' + c.error); }
    return out;
  }
  // ---- export / import
  const exportText = (defs) => JSON.stringify({ blockforgeQuests: 1, quests: defs.map(normalize) }, null, 2);
  // mode 'new': always adds (renaming on a clash).  mode 'overwrite': a quest with the same NAME is replaced (it keeps its id, so progress stays linked).
  function importText(txt, mode, current) {
    let j; try { j = JSON.parse(txt); } catch (e) { return { ok: false, error: 'Not a JSON file' }; }
    const raw = Array.isArray(j) ? j : j && Array.isArray(j.quests) ? j.quests : j && j.name && j.requirements ? [j] : null;
    if (!raw || !raw.length || raw.some(x => !x || typeof x !== 'object' || !(x.name || x.id))) return { ok: false, error: 'No quests found in this file' };
    const defs = current.map(normalize), incoming = raw.map(normalize), idMap = {}, touched = []; let added = 0, replaced = 0;
    for (const q of incoming) {
      const was = q.id, same = mode === 'overwrite' ? defs.findIndex(d => lc(d.name) === lc(q.name)) : -1;
      if (same >= 0) { q.id = defs[same].id; defs[same] = q; replaced++; }
      else {
        let id = q.id, i = 2; while (defs.some(d => d.id === id)) id = q.id + '_' + i++; q.id = id;
        let nm = q.name, k = 2; while (defs.some(d => lc(d.name) === lc(nm))) nm = q.name + ' (' + k++ + ')'; q.name = nm;
        defs.push(q); added++;
      }
      idMap[was] = q.id; touched.push(q);
    }
    for (const q of touched) q.next = q.next.map(n => idMap[n] || n);   // chains inside the file keep pointing at each other
    return { ok: true, defs, added, replaced };
  }

  // ------------------------------------------------------------------ engine
  /* env: defs() settings() state() save() pid(p) level(p) xp(p) count(p,id) give(p,id,n) addXp(p,n) itemName(id) notify(p,text,icon) */
  function create(env) {
    const settings = () => Object.assign({}, DEFAULTS, env.settings ? env.settings() : {});
    const def = (id) => env.defs().find(d => d.id === lc(id)) || null;
    function ps(p) {
      const s = env.state(); s.players = s.players || {};
      const x = s.players[env.pid(p)] || (s.players[env.pid(p)] = {});
      x.q = x.q || {}; x.c = x.c || {}; x.c.jumps = x.c.jumps || 0; x.c.steps = x.c.steps || 0; x.c.kills = x.c.kills || {}; x.c.items = x.c.items || {}; x.seq = x.seq || 0;
      return x;
    }
    const rec = (p, id) => ps(p).q[lc(id)] || null;
    const status = (p, id) => { const r = rec(p, id); return !r ? 'none' : r.status === 'closed' && r.failed ? 'failed' : r.status; };
    const activeCount = (p) => Object.entries(ps(p).q).filter(([id, r]) => r.status === 'active' && def(id)).length;
    const say = (p, t, i) => env.notify && env.notify(p, t, i);
    const changed = () => env.save && env.save();

    // ---- script access
    const ctxFor = (p, r, d) => ({ p, roles: { hro: { p } }, qbase: r ? r.base : null, qdef: d || null, toast: (m) => say(p, m, '💬'), log: (m) => say(p, m, '💬') });
    const astCache = new Map();
    function ast(code) { let a = astCache.get(code); if (a === undefined) { try { a = Q.parse(code, { expr: true }); } catch (e) { a = null; } astCache.set(code, a); } return a; }
    function value(node, ctx) { try { return { ok: true, v: Q.evalAst(node, ctx, { depth: 0 }) }; } catch (e) { return { ok: false, v: 0, error: e.message }; } }
    function test(code, ctx) { const a = ast(code); if (!a) return false; const r = value(a, ctx); return r.ok && truthy(r.v); }

    // one requirement line -> { done, cur, need } (cur/need only when they can be worked out)
    const COUNTING = ['hasinventory', 'defeated', 'jumped', 'walked', 'collected', 'haslevel', 'hasxp', 'hascoins'];
    function measure(code, ctx) {
      const a = ast(code), out = { done: test(code, ctx), cur: null, need: null };
      if (!a) return out;
      if (a.t === 'ns' && a.name === 'blueprintdone' && !a.args.length && ctx.qdef && ctx.qdef.blueprint && env.blueprint) { const b = ctx.qdef.blueprint, pr = env.blueprint.builtAt(b.object, b.x, b.y, b.z); if (pr) { out.cur = pr.done; out.need = pr.total; } return out; }
      if (a.t === 'ns' && COUNTING.includes(a.name) && a.args.length && a.args[a.args.length - 1].t === 'num') {
        const need = a.args[a.args.length - 1].v, r = value(Object.assign({}, a, { args: a.args.slice(0, -1) }), ctx);
        if (r.ok) { out.need = need; out.cur = Math.min(need, Math.floor(toNum(r.v))); }
      } else if (a.t === 'bin' && (a.op === '>=' || a.op === '>') && a.r.t === 'num') {
        const r = value(a.l, ctx); if (r.ok) { out.need = a.r.v; out.cur = Math.min(a.r.v, Math.floor(toNum(r.v))); }
      }
      return out;
    }
    function progress(p, id) {
      const d = def(id), r = rec(p, id); if (!d) return [];
      return d.requirements.map(q => {
        if (!r || r.status === 'waiting') return { label: q.text || q.check, done: false, cur: null, need: null };
        if (r.status !== 'active') return { label: q.text || q.check, done: !r.failed, cur: null, need: null };
        return Object.assign({ label: q.text || q.check }, measure(q.check, ctxFor(p, r, d)));
      });
    }

    // ---- life cycle
    function add(p, id) {
      const d = def(id), x = ps(p); if (!d || x.q[d.id]) return false;
      x.q[d.id] = { status: 'waiting', n: ++x.seq };
      say(p, 'New quest: ' + d.name, '📜'); fill(p); changed(); return true;
    }
    function activate(p, id) {
      const d = def(id), r = rec(p, id);
      if (!d || !r) return { ok: false, error: 'You do not have that quest' };
      if (r.status !== 'waiting') return { ok: false, error: 'That quest is not waiting' };
      if (env.level(p) < d.level) return { ok: false, error: 'Needs level ' + d.level };
      if (activeCount(p) >= settings().maxActive) return { ok: false, error: 'You already have ' + settings().maxActive + ' active quests' };
      r.status = 'active'; r.base = clone(ps(p).c); if (d.timeLimit) r.left = d.timeLimit; else delete r.left;
      say(p, 'Quest started: ' + d.name + (d.timeLimit ? ' (' + fmtTime(d.timeLimit) + ')' : ''), '▶️'); changed(); return { ok: true };
    }
    function fill(p) {
      const waiting = Object.entries(ps(p).q).filter(([, r]) => r.status === 'waiting').sort((a, b) => a[1].n - b[1].n);
      for (const [id] of waiting) { const d = def(id); if (d && d.autoStart && env.level(p) >= d.level && activeCount(p) < settings().maxActive) activate(p, id); }
    }
    function complete(p, id) {
      const d = def(id), r = rec(p, id); if (!d || !r || (r.status !== 'active' && r.status !== 'waiting')) return false;
      r.status = 'completed'; delete r.left; delete r.base;
      say(p, 'Quest completed: ' + d.name, '✅');
      if (d.rewardMode === 'auto') collect(p, d.id);
      else say(p, d.rewardMode === 'giver' && d.giver ? 'Go back to ' + d.giver + ' for your reward' : 'Collect your reward in the quest log', '🎁');
      changed(); return true;
    }
    function collect(p, id) {
      const d = def(id), r = rec(p, id); if (!d || !r || r.status !== 'completed') return false;
      r.status = 'closed';   // closed first: a reward script that asks about this quest sees it finished
      unbuild(p, d.id);
      for (const [item, n] of Object.entries(d.reward.items)) { env.give(p, item, n); say(p, 'Reward: ' + n + ' × ' + env.itemName(item), '🎁'); }
      if (d.reward.xp) { env.addXp(p, d.reward.xp); say(p, 'Reward: ' + d.reward.xp + ' XP', '🎁'); }
      if (d.reward.script) { const res = Q.run(d.reward.script, ctxFor(p, null)); if (!res.ok) say(p, 'Reward script error: ' + res.error, '⚠️'); }
      for (const n of d.next) add(p, n);
      fill(p); changed(); return true;
    }
    function fail(p, id, why) {
      const d = def(id), r = rec(p, id); if (!r || r.status === 'closed') return false;
      r.status = 'closed'; r.failed = true; r.why = why || 'failed'; delete r.left; delete r.base; unbuild(p, id);
      say(p, 'Quest failed: ' + (d ? d.name : id) + ' (' + r.why + ')', '❌'); fill(p); changed(); return true;
    }
    const remove = (p, id) => { unbuild(p, id); delete ps(p).q[lc(id)]; changed(); };

    function check(p) {
      for (const [id, r] of Object.entries(ps(p).q)) {
        if (r.status !== 'active') continue; const d = def(id); if (!d) continue;
        if (!onLevel(p, d)) continue; const c = ctxFor(p, r, d); if (d.requirements.every(q => test(q.check, c))) complete(p, id);
      }
    }
    function offer(p) { for (const d of env.defs()) if (d.startWhen && !rec(p, d.id) && test(d.startWhen, ctxFor(p, null))) add(p, d.id); }
    // a quest with a blueprint keeps it on the map while the quest is running (and until the reward is collected)
    const bpKey = (p, id) => env.pid(p) + ':' + id;
    const onLevel = (p, d) => !(d.blueprint && d.blueprint.level) || !env.levelName || lc(env.levelName(p)) === lc(d.blueprint.level);
    function build(p) {
      if (!env.blueprint) return;
      for (const [id, r] of Object.entries(ps(p).q)) {
        const d = def(id); if (!d || !d.blueprint || (r.status !== 'active' && r.status !== 'completed') || !onLevel(p, d)) continue;
        const b = d.blueprint, res = env.blueprint.placeAt(b.object, b.x, b.y, b.z, bpKey(p, id), p.id || 0);
        if (res === 'placed') { say(p, 'Blueprint placed: ' + b.object, '📐'); r.bpWarned = false; }
        else if ((res === 'blocked' || res === 'noobject') && !r.bpWarned && r.status === 'active') { r.bpWarned = true; say(p, res === 'blocked' ? 'The blueprint spot for "' + d.name + '" is blocked' : 'No saved object called "' + b.object + '"', '⚠️'); }
      }
    }
    const unbuild = (p, id) => { if (env.blueprint) env.blueprint.removeQuest(bpKey(p, lc(id))); };
    const step = (p) => { offer(p); fill(p); build(p); check(p); };
    // talking to someone: hand in finished quests that pay out at the giver, then pick up the quests they give
    function visit(p, names) {
      const who = names.map(lc).filter(Boolean), mine = (d) => d.giver && who.includes(lc(d.giver));
      check(p);
      const done = Object.entries(ps(p).q).filter(([id, r]) => r.status === 'completed' && def(id) && def(id).rewardMode === 'giver' && mine(def(id))).map(e => e[0]);
      const fresh = env.defs().filter(d => d.addOnTalk && mine(d) && !rec(p, d.id)).map(d => d.id);
      done.forEach(id => collect(p, id)); fresh.forEach(id => add(p, id));
      return { collected: done, added: fresh };
    }
    // time limits run every frame the game is running
    function timers(p, dt) {
      for (const [id, r] of Object.entries(ps(p).q)) {
        if (r.status !== 'active' || r.left === undefined) continue; const d = def(id); if (!d) continue;
        r.left -= dt;
        if (r.left <= 0) { const c = ctxFor(p, r, d); if (d.requirements.every(q => test(q.check, c))) complete(p, id); else fail(p, id, 'out of time'); }
      }
    }
    // things that happened, counted for good (quests measure from the moment they became active)
    function event(p, type, arg, n) {
      if (!p) return; const c = ps(p).c; n = n === undefined ? 1 : n;
      if (type === 'jump') c.jumps += n; else if (type === 'steps') c.steps += n;
      else if (type === 'defeat') { const k = lc(arg) || 'unknown'; c.kills[k] = (c.kills[k] || 0) + n; }
      else if (type === 'item') c.items[arg] = (c.items[arg] || 0) + n;
    }
    const reset = () => { for (const [pid, x] of Object.entries(env.state().players || {})) for (const id of Object.keys(x.q || {})) env.blueprint && env.blueprint.removeQuest(pid + ':' + id); env.state().players = {}; changed(); };

    // ---- script words. With a final number they answer yes/no ("has at least n"); without it they give the count.
    const split = (a) => { const w = a.slice(); let need = null; if (w.length && typeof w[w.length - 1] === 'number') need = w.pop(); return { name: lc(w.join(' ')), need }; };
    const ans = (have, need) => (need === null ? Math.floor(have) : bool(have >= need));
    const me = (ctx) => (ctx && (ctx.p || (ctx.roles && ctx.roles.hro && ctx.roles.hro.p))) || (env.first ? env.first() : null);
    const since = (ctx, pick) => { const p = me(ctx); if (!p) return 0; const now = pick(ps(p).c) || 0; return Math.max(0, now - ((ctx.qbase && pick(ctx.qbase)) || 0)); };
    const word = (name, doc, usage, examples, fn) => Q.registerNamespace(name, { category: 'quests', doc, usage, examples, query: fn });
    word('hasinventory', 'Do you have at least n of an item? (1 or 0). Without n: how many you have.', ['hasinventory <item> [n]'], ['hasinventory apple 5', 'hasinventory wooden axe 1'],
      (a, ctx) => { const s = split(a), p = me(ctx); return ans(p ? env.count(p, s.name) : 0, s.need); });
    word('haslevel', 'Have you reached level n? Without n: your level.', ['haslevel [n]'], ['haslevel 5'], (a, ctx) => { const p = me(ctx); return ans(p ? env.level(p) : 0, split(a).need); });
    word('hasxp', 'Do you have at least n experience?', ['hasxp [n]'], ['hasxp 200'], (a, ctx) => { const p = me(ctx); return ans(p ? env.xp(p) : 0, split(a).need); });
    word('hascoins', 'Do you have at least n coins?', ['hascoins [n]'], ['hascoins 50'], (a, ctx) => { const p = me(ctx); return ans(p ? env.count(p, 'coin') : 0, split(a).need); });
    word('jumped', 'Jumps made (in a quest: since it became active).', ['jumped [n]'], ['jumped 6'], (a, ctx) => ans(since(ctx, c => c.jumps), split(a).need));
    word('walked', 'Steps walked (in a quest: since it became active).', ['walked [n]'], ['walked 1000'], (a, ctx) => ans(since(ctx, c => c.steps), split(a).need));
    word('defeated', 'Creatures defeated of a kind, or any (in a quest: since it became active). Another player is "player".', ['defeated <kind> [n]', 'defeated [n]'], ['defeated worm 3', 'defeated 10'],
      (a, ctx) => { const s = split(a), k = s.name.replace(/ /g, '_'); return ans(since(ctx, c => (!k || k === 'any' ? Object.values(c.kills || {}).reduce((x, y) => x + y, 0) : (c.kills || {})[k])), s.need); });
    word('collected', 'Items gained of a kind (in a quest: since it became active), even if you used them since.', ['collected <item> [n]'], ['collected apple 5'],
      (a, ctx) => { const s = split(a); const id = env.itemId ? env.itemId(s.name) : s.name; return ans(since(ctx, c => (c.items || {})[id]), s.need); });
    word('questdone', 'Has a global quest been finished and its reward collected? 1 or 0.', ['questdone <id>'], ['questdone apples_5'], (a, ctx) => { const p = me(ctx); return bool(p && status(p, a[0]) === 'closed'); });

    // blueprints: "blueprintdone" alone = the blueprint of the quest being checked, otherwise <saved object> x y z
    const spot = (a, ctx) => { if (a.length >= 4) { const [x, y, z] = a.slice(-3).map(v => Math.round(toNum(v))); return { object: a.slice(0, -3).join(' '), x, y, z }; } return ctx.qdef && ctx.qdef.blueprint; };
    word('blueprintdone', 'Is the blueprint built (every block in place)? In a quest with a blueprint the arguments can be left out.', ['blueprintdone', 'blueprintdone <object> x y z'], ['blueprintdone house 4 1 6'],
      (a, ctx) => { const s = spot(a, ctx), pr = s && env.blueprint && env.blueprint.builtAt(s.object, s.x, s.y, s.z); return bool(pr && pr.pct >= 100); });
    word('blueprintexists', 'Is there a blueprint (or the finished build) of a saved object at x y z?', ['blueprintexists <object> x y z'], ['blueprintexists house 4 1 6'],
      (a, ctx) => { const s = spot(a, ctx); return bool(s && env.blueprint && env.blueprint.existsAt(s.object, s.x, s.y, s.z)); });
    Q.registerNamespace('blueprintplace', { category: 'quests', doc: 'Put a blueprint of a saved object at x y z if there is none yet.', usage: ['blueprintplace <object> x y z'], examples: ['blueprintplace house 4 1 6'],
      command(a, op, v, ctx) { const s = spot(a, ctx); return bool(s && env.blueprint && ['placed', 'exists'].includes(env.blueprint.placeAt(s.object, s.x, s.y, s.z, null, 0))); } });

    // "quest" keeps its old simple flags for ids that are not global quests
    const old = () => Q.store.quests;
    Q.registerNamespace('quest', { category: 'quests',
      doc: 'Global quests: "quest <id>" = none, waiting, active, completed, closed or failed. add / start / done (complete) / collect (reward) / fail / reset (forget it). For an id with no quest definition it is a simple flag.',
      usage: ['quest <id>', 'quest add <id>', 'quest collect <id>'], examples: ['quest add apples_5', 'quest apples_5 = "completed"'],
      query: (a, ctx) => { const id = lc(a[0]), p = me(ctx); return def(id) && p ? status(p, id) : old()[id] || 'none'; },
      command(a, op, v, ctx) {
        const w = lc(a[0]), id = lc(a[1]), p = me(ctx), verbs = ['add', 'start', 'done', 'collect', 'fail', 'reset'];
        if (verbs.includes(w) && def(id) && p) {
          if (w === 'add') add(p, id); else if (w === 'start') { add(p, id); activate(p, id); } else if (w === 'done') { add(p, id); complete(p, id); }
          else if (w === 'collect') collect(p, id); else if (w === 'fail') fail(p, id, 'failed'); else remove(p, id);
          return status(p, id);
        }
        if (verbs.includes(w)) { const map = { add: 'active', start: 'active', done: 'done', collect: 'done', fail: 'failed', reset: 'none' }; if (map[w] === 'none') delete old()[id]; else old()[id] = map[w]; return map[w]; }
        if (def(w) && p) return status(p, w);
        if (op === '=') { old()[w] = lc(v); return lc(v); } return old()[w] || 'none';
      } });

    return { settings, def, ps, rec, status, activeCount, progress, add, activate, complete, collect, fail, remove, check, offer, step, visit, timers, event, reset, fill };
  }
  const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const pure = { DEFAULTS, REWARD_MODES, normalize, parseItems, itemsText, problems, exportText, importText, create, fmtTime, slug };
  if (isNode) { module.exports = pure; return; }

  // ------------------------------------------------------------------ wiring to the game
  const IE = () => window.InventoryEngine, CM = () => window.CharMenu15, SG = () => window.SaveGame;
  const rawFile = () => (IE() && IE().raw && IE().raw('quests.json')) || {};
  const shipped = () => (window.INV_FALLBACK && window.INV_FALLBACK['quests.json']) || {};
  let cache = { src: null, defs: [] };
  function defs() {
    const r = rawFile(), src = Array.isArray(r.quests) ? r.quests : shipped().quests || [];   // an older saved copy of quests.json has no quests yet
    if (cache.src !== src) cache = { src, defs: src.map(normalize) };
    return cache.defs;
  }
  const settings = () => Object.assign({}, DEFAULTS, shipped().questSettings || {}, rawFile().questSettings || {});
  // write definitions back into quests.json (the dev server writes the file, otherwise the browser keeps it)
  function saveDefs(newDefs, newSettings) {
    const r = clone(Object.keys(rawFile()).length ? rawFile() : shipped());
    r.quests = newDefs.map(normalize); r.questSettings = Object.assign(settings(), newSettings || {}); cache = { src: null, defs: [] };
    return IE().save('quests.json', r);
  }
  const state = () => { const pr = SG() ? SG().get().progress : (window.__qp = window.__qp || {}); return pr.quests || (pr.quests = {}); };
  const itemId = (n) => (window.QGame ? QGame.itemId(n) : n);
  const players = () => (window.QGame ? QGame.players() : []);
  const notices = [];   // UI takes these
  const env = {
    defs, settings, state, itemId,
    levelName: (p) => (p && p.roomName) || 'frontier',
    get blueprint() { return window.Blueprint15 && Blueprint15.placeAt ? Blueprint15 : null; },
    save: () => { SG() && SG().save(); },
    pid: (p) => String((p && p.id) || 0),
    first: () => players()[0] || null,
    level: (p) => (CM() ? CM().level(p) : 1),
    xp: (p) => (CM() ? CM().S(p).exp : 0),
    count: (p, name) => { const id = itemId(name); let n = window.QGame ? QGame.count(p, id) : 0; if (p.stash && p.stash.has(id)) n += 1; return n; },
    give: (p, id, n) => window.QGame && QGame.give(p, itemId(id), n),
    addXp: (p, n) => { if (CM()) CM().S(p).exp += n; },
    itemName: (id) => { try { return IE().info(itemId(id)).name || id; } catch (e) { return id; } },
    notify: (p, text, icon) => { notices.push({ p, text, icon }); if (notices.length > 200) notices.shift(); }
  };
  const engine = create(env);

  // watch each player for new items, XP, levels and steps
  const seen = new WeakMap();
  function watch(p) {
    const items = {}; try { for (const e of IE().list(p)) items[e.id] = e.n; for (const id of (p.stash || [])) items[id] = (items[id] || 0) + 1; } catch (e) { /* not ready */ }
    const s = CM() ? CM().S(p) : { exp: 0, steps: 0 }, now = { items, xp: s.exp, level: env.level(p), steps: s.steps };
    const was = seen.get(p);
    if (!was) { seen.set(p, Object.assign(now, { age: 0 })); return; }
    const settled = was.age >= 4;   // the first 2 seconds: the starting kit is still arriving, it is not "new"
    if (settled) {
      for (const [id, n] of Object.entries(items)) { const d = n - (was.items[id] || 0); if (d > 0) { engine.event(p, 'item', id, d); env.notify(p, '+' + d + ' ' + env.itemName(id), (IE().info(id) || {}).icon || '📦'); } }
      if (now.xp > was.xp) env.notify(p, '+' + Math.round(now.xp - was.xp) + ' XP', '✨');
      if (now.level > was.level) env.notify(p, 'Level ' + now.level + '!', '⭐');
    }
    if (now.steps > was.steps) engine.event(p, 'steps', null, now.steps - was.steps);
    seen.set(p, Object.assign(now, { age: was.age + 1 }));
  }
  let watchT = 0, checkT = 0;
  function frame(dt, playing) {
    if (!(dt > 0) || dt > 1) return;
    const ps = players().filter(p => p && p.pos);
    if (playing) {
      const paused = ps.length === 1 && ps[0].uiOpen;   // like the match clock: one player reading a menu does not lose quest time
      watchT += dt; const look = watchT >= 0.5; if (look) watchT = 0;
      checkT += dt; const chk = checkT >= Math.max(0.5, engine.settings().checkSeconds); if (chk) checkT = 0;
      for (const p of ps) { if (!paused) engine.timers(p, dt); if (look) watch(p); if (chk) engine.step(p); }
    }
    window.QuestUI?.frame(dt, playing, ps);
  }

  window.GlobalQuests = Object.assign({}, pure, engine, {
    engine, env, defs, settings, saveDefs, frame, players, notices,
    event: (p, type, arg, n) => engine.event(p, type, arg, n),
    visit: (p, names) => (p ? engine.visit(p, names) : null),
    reset: () => { engine.reset(); notices.length = 0; }
  });
})();
