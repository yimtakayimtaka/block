/* SaveGame - the global game object (clock, season, user, stats, progress) and the save profiles it is stored in.
 *  - One live object: SaveGame.get() = { id, name, user, clock:{t,speed}, stats, progress, fishing:{day,pools} ... }.
 *  - Game clock: `speed` = game seconds per real second (10 = every real second is 10 game seconds). It only runs while playing.
 *    Calendar: 4 seasons x 30 days = a 120 day year, starting Spring 1, Year 1, 08:00.
 *  - Profiles are kept in the browser (localStorage); each can be exported to / imported from a .json file. The Profiles panel is in the
 *    settings window (Settings & Profiles). The date / season / time on screen can be turned off per view (view property "Show date / season / time").
 * The calendar maths is pure so tools/test-savegame.js can run it in Node.
 */
(function () {
  'use strict';
  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const SEASON_ICON = { spring: '🌱', summer: '☀️', autumn: '🍂', winter: '❄️' };
  const DAYS_PER_SEASON = 30, DAY_SEC = 86400, START_T = 8 * 3600;

  function parts(t) {
    t = Math.max(0, +t || 0);
    const dayIndex = Math.floor(t / DAY_SEC), sod = t - dayIndex * DAY_SEC;
    const dayOfYear = dayIndex % (DAYS_PER_SEASON * 4), seasonIdx = Math.floor(dayOfYear / DAYS_PER_SEASON);
    const hour = Math.floor(sod / 3600), minute = Math.floor((sod % 3600) / 60);
    return { dayIndex, year: Math.floor(dayIndex / (DAYS_PER_SEASON * 4)) + 1, seasonIdx, season: SEASONS[seasonIdx], day: dayOfYear - seasonIdx * DAYS_PER_SEASON + 1, hour, minute, minuteOfDay: hour * 60 + minute };
  }
  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  function label(p) { return SEASON_ICON[p.season] + ' ' + cap(p.season) + ' ' + p.day + ', Year ' + p.year + '  ' + pad2(p.hour) + ':' + pad2(p.minute); }
  function timeOf(season, day, hour, minute, year) {   // inverse of parts()
    const si = Math.max(0, SEASONS.indexOf(season));
    return (((Math.max(1, year || 1) - 1) * DAYS_PER_SEASON * 4) + si * DAYS_PER_SEASON + (Math.max(1, Math.min(DAYS_PER_SEASON, day || 1)) - 1)) * DAY_SEC + (hour || 0) * 3600 + (minute || 0) * 60;
  }
  const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Math.min(1440, (+m[1]) * 60 + (+m[2])) : null; };
  // is the minute of the day inside [from, to)?  from > to wraps past midnight, from == to (or missing) = all day
  function inWindow(minuteOfDay, from, to) {
    const a = hm(from), b = hm(to);
    if (a === null || b === null || a === b) return true;
    return a < b ? (minuteOfDay >= a && minuteOfDay < b) : (minuteOfDay >= a || minuteOfDay < b);
  }
  const pure = { SEASONS, DAYS_PER_SEASON, START_T, parts, label, timeOf, inWindow, hm };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // ------------------------------------------------------------------ runtime
  const KEY = 'bf_profiles_v1', clone = (o) => JSON.parse(JSON.stringify(o));
  let store = { current: null, profiles: {} }, data = null, dirty = false, saveT = 0, lastLabel = '';
  const listeners = new Set();
  const fire = () => listeners.forEach(f => { try { f(data); } catch (e) { /* ignore */ } });

  function blank(name) {
    const id = 'p_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    return { version: 1, id, name: name || 'Player', created: Date.now(), updated: Date.now(), user: { name: name || 'Player' }, clock: { t: START_T, speed: 10 }, stats: { playSeconds: 0, fishCaught: 0 }, progress: {}, fishing: { day: 0, pools: {} } };
  }
  function normalize(d) {
    const b = blank(d && d.name); const o = Object.assign(b, d || {});
    o.user = Object.assign({ name: o.name }, o.user || {}); o.clock = Object.assign({ t: START_T, speed: 10 }, o.clock || {});
    o.clock.speed = Math.max(0, Math.min(5000, +o.clock.speed || 0)); o.clock.t = Math.max(0, +o.clock.t || 0);
    o.stats = Object.assign({ playSeconds: 0, fishCaught: 0 }, o.stats || {}); o.progress = o.progress || {}; o.fishing = Object.assign({ day: 0, pools: {} }, o.fishing || {});
    return o;
  }
  function persist() {
    if (!data) return;
    data.updated = Date.now(); store.profiles[data.id] = clone(data); store.current = data.id;
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* storage full / blocked */ }
    dirty = false;
  }
  function init() {
    try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.profiles) store = s; } catch (e) { /* ignore */ }
    const cur = store.current && store.profiles[store.current];
    data = normalize(cur || blank('Player 1'));
    if (!cur) persist();
    window.addEventListener('pagehide', () => { if (dirty) persist(); });
    window.addEventListener('beforeunload', () => { if (dirty) persist(); });
  }
  init();

  const get = () => data;
  // the name people call you in talk: player 1 = the name in Settings / Profiles, others "Player N"
  const playerName = (p) => { const id = (p && p.id) || 0; return (p && p.name) || (id === 0 && data.user && data.user.name) || 'Player ' + (id + 1); };
  function setUserName(name) { name = String(name || '').trim().slice(0, 16); if (!name) return; data.user.name = name; persist(); fire(); }
  const now = () => parts(data.clock.t);
  const mark = () => { dirty = true; };
  function tick(dt, playing) {
    if (!playing || !(dt > 0) || dt > 1) return;
    data.clock.t += dt * data.clock.speed; data.stats.playSeconds += dt;
    const dn = Math.floor(data.clock.t / DAY_SEC);
    if (dn !== data.fishing.day) { data.fishing.day = dn; data.fishing.pools = {}; }   // a new day: every pool has its daily catches back
    dirty = true; saveT += dt; if (saveT > 20) { saveT = 0; persist(); }
    const lb = label(now()); if (lb !== lastLabel) { lastLabel = lb; fire(); }
  }
  function stat(k, inc) { data.stats[k] = (data.stats[k] || 0) + (inc === undefined ? 1 : inc); dirty = true; }
  function setTime(season, day, hour, minute, year) { data.clock.t = timeOf(season, day, hour, minute, year); data.fishing.day = Math.floor(data.clock.t / DAY_SEC); data.fishing.pools = {}; dirty = true; fire(); }
  function setSpeed(v) { data.clock.speed = Math.max(0, Math.min(5000, +v || 0)); dirty = true; }
  // today's catches of one fishing pool: { fishId: n }
  const catches = (key) => { if (Math.floor(data.clock.t / DAY_SEC) !== data.fishing.day) { data.fishing.day = Math.floor(data.clock.t / DAY_SEC); data.fishing.pools = {}; } return data.fishing.pools[key] || {}; };
  function addCatch(key, fishId) { const c = data.fishing.pools[key] || (data.fishing.pools[key] = {}); c[fishId] = (c[fishId] || 0) + 1; stat('fishCaught', 1); dirty = true; }

  // ---- profiles
  const list = () => Object.values(store.profiles).sort((a, b) => b.updated - a.updated).map(p => ({ id: p.id, name: p.name, updated: p.updated, when: label(parts(p.clock.t)), current: !!data && p.id === data.id }));
  function save() { persist(); fire(); return true; }
  function create(name) { if (dirty) persist(); data = normalize(blank(name || 'Player ' + (Object.keys(store.profiles).length + 1))); persist(); fire(); return data; }
  function load(id) { const p = store.profiles[id]; if (!p) return false; if (dirty) persist(); data = normalize(clone(p)); store.current = id; persist(); fire(); return true; }
  function remove(id) { delete store.profiles[id]; if (data && data.id === id) { const rest = Object.keys(store.profiles); if (rest.length) { data = normalize(clone(store.profiles[rest[0]])); } else data = normalize(blank('Player 1')); persist(); } else { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* ignore */ } } fire(); }
  function rename(id, name) { name = String(name || '').trim(); if (!name) return; if (data.id === id) { if (data.user.name === data.name) data.user.name = name; data.name = name; persist(); } else if (store.profiles[id]) { store.profiles[id].name = name; try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* ignore */ } } fire(); }
  function exportText(id) { if (dirty) persist(); const p = store.profiles[id || data.id]; return p ? JSON.stringify({ blockforgeProfile: 1, profile: p }, null, 2) : null; }
  function exportFile(id) {
    const txt = exportText(id); if (!txt) return;
    const nm = (store.profiles[id || data.id].name || 'profile').replace(/[^A-Za-z0-9 ._-]/g, '').trim() || 'profile';
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = 'blockforge profile ' + nm + '.json'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function importText(txt) {
    let j; try { j = JSON.parse(txt); } catch (e) { return { ok: false, error: 'Not a JSON file' }; }
    const p = j && (j.profile || (j.clock && j.stats ? j : null)); if (!p || typeof p !== 'object') return { ok: false, error: 'Not a BlockForge profile' };
    const n = normalize(p); if (store.profiles[n.id]) n.id = 'p_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    if (dirty) persist(); data = n; persist(); fire(); return { ok: true, name: n.name };
  }

  // ---- delete saved plants and/or everything the talking characters remember
  const WIPES = [['plants', '🌱 Plants'], ['npcs', '💬 NPC talks & quests'], ['all', '🗑 Both']];
  function wipe(what) {
    if (what === 'plants' || what === 'all') window.Plants?.forgetAll?.();
    if (what === 'npcs' || what === 'all') { window.Talk?.close?.(); window.QLang?.resetStore?.(); window.QGame?.save?.(); window.GlobalQuests?.reset?.(); }
  }

  // ---- panel (settings window) + the on-screen clock
  function buildPanel(host) {
    if (!host) return; if (!host.dataset.built) { host.dataset.built = '1'; }
    const btn = 'voxel-btn px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100';
    const inp = 'px-2 py-1 rounded bg-slate-900 border border-slate-600 text-white text-center';
    const profs = list();
    host.innerHTML = '<div class="font-bold text-emerald-300 uppercase font-mono-code text-[11px]">💾 Profiles &amp; game clock</div>' +
      '<div class="text-slate-300">Profile: <b id="pf-cur">' + data.name.replace(/</g, '&lt;') + '</b> <span class="text-slate-400">(saved in this browser; export to keep a copy)</span></div>' +
      '<div class="flex items-center gap-2"><span class="text-slate-300">Your name (used in talk): <b id="pf-user">' + String(data.user.name).replace(/</g, '&lt;') + '</b></span><button data-pf="uname" class="' + btn + '">✎ Change</button></div>' +
      '<div class="flex flex-wrap items-center gap-2"><button data-pf="ach" class="' + btn + '">' + (data.user.showAchievements !== false ? '☑' : '☐') + ' Show achievements</button>' + (window.QuestUI ? '<button data-pf="qedit" class="' + btn + '">📜 Quest editor</button>' : '') + '</div>' +
      '<div class="space-y-1">' + profs.map(p => '<div class="flex items-center gap-1 ' + (p.current ? 'text-emerald-200' : 'text-slate-200') + '"><span class="flex-1 truncate">' + (p.current ? '▶ ' : '') + p.name.replace(/</g, '&lt;') + ' <span class="text-slate-500">' + p.when + '</span></span>' +
        '<button data-pf="load" data-id="' + p.id + '" class="' + btn + '">Load</button><button data-pf="name" data-id="' + p.id + '" class="' + btn + '">Rename</button><button data-pf="exp" data-id="' + p.id + '" class="' + btn + '">Export</button><button data-pf="del" data-id="' + p.id + '" class="' + btn + '">✕</button></div>').join('') + '</div>' +
      '<div class="flex flex-wrap gap-1"><button data-pf="new" class="' + btn + '">＋ New profile</button><button data-pf="save" class="' + btn + '">💾 Save now</button><button data-pf="imp" class="' + btn + '">⬆ Import .json</button><input data-pf="file" type="file" accept=".json,application/json" class="hidden"></div>' +
      '<div class="grid grid-cols-2 gap-1 items-center"><span>Game clock speed (game sec per real sec)</span><input data-pf="speed" type="number" min="0" max="5000" step="1" value="' + data.clock.speed + '" class="' + inp + '">' +
      '<span>Now</span><b id="pf-now">' + label(now()) + '</b>' +
      '<span>Set season / day</span><span class="flex gap-1"><select data-pf="season" class="' + inp + '">' + SEASONS.map(s => '<option value="' + s + '"' + (s === now().season ? ' selected' : '') + '>' + cap(s) + '</option>').join('') + '</select><input data-pf="day" type="number" min="1" max="' + DAYS_PER_SEASON + '" value="' + now().day + '" class="w-14 ' + inp + '"></span>' +
      '<span>Set time (hour : minute)</span><span class="flex gap-1"><input data-pf="hour" type="number" min="0" max="23" value="' + now().hour + '" class="w-14 ' + inp + '"><input data-pf="min" type="number" min="0" max="59" value="' + now().minute + '" class="w-14 ' + inp + '"><button data-pf="settime" class="' + btn + '">Set</button></span></div>' +
      '<div class="text-slate-400">Stats: ' + Math.floor(data.stats.playSeconds / 60) + ' min played, ' + (data.stats.fishCaught || 0) + ' fish caught</div>' +
      '<div class="font-bold text-rose-300 uppercase font-mono-code text-[11px] pt-1">Delete saved game data</div>' +
      '<div class="flex flex-wrap gap-1">' + WIPES.map(w => '<button data-pf="wipe" data-id="' + w[0] + '" class="' + btn + '">' + w[1] + '</button>').join('') + '</div>' +
      '<div class="text-slate-400">Press twice to confirm. Your levels, studio edits, controls and profiles are kept.</div>';
    if (!host._pfBound) {
      host._pfBound = true;
      host.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pf]'); if (!b) return; const k = b.dataset.pf, id = b.dataset.id;
        if (k === 'wipe') {   // two presses (no browser confirm box: a joypad cannot answer one). The panel is not redrawn, so the focus stays on the button
          const name = WIPES.find(w => w[0] === id)[1];
          if (b.dataset.armed) { delete b.dataset.armed; wipe(id); b.textContent = '✔ Deleted'; setTimeout(() => { b.textContent = name; }, 1500); }
          else { b.dataset.armed = '1'; b.textContent = 'Press again to delete'; setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.textContent = name; } }, 4000); }
          return;
        }
        if (k === 'ach') { window.QuestUI?.setShowing(data.user.showAchievements === false); buildPanel(host); return; }
        if (k === 'qedit') { window.QuestUI?.openEditor(); return; }
        if (k === 'uname') { window.NameEntry?.open({ title: 'Your name', value: data.user.name, onDone: (n) => { setUserName(n); buildPanel(host); } }); return; }
        if (k === 'load') { load(id); } else if (k === 'new') { const n = prompt('Name for the new profile', 'Player ' + (Object.keys(store.profiles).length + 1)); if (n) create(n); }
        else if (k === 'save') { save(); }
        else if (k === 'name') { const n = prompt('Rename profile', (store.profiles[id] || {}).name || ''); if (n) rename(id, n); }
        else if (k === 'exp') exportFile(id);
        else if (k === 'del') { if (confirm('Delete this profile?')) remove(id); }
        else if (k === 'imp') host.querySelector('[data-pf=file]').click();
        else if (k === 'settime') { const g = (n) => host.querySelector('[data-pf=' + n + ']'); setTime(g('season').value, +g('day').value, +g('hour').value, +g('min').value, now().year); }
        buildPanel(host);
      });
      host.addEventListener('change', (e) => {
        const el = e.target; if (!el.dataset) return;
        if (el.dataset.pf === 'speed') setSpeed(el.value);
        else if (el.dataset.pf === 'file' && el.files && el.files[0]) { const r = new FileReader(); r.onload = () => { const res = importText(String(r.result)); if (!res.ok) alert(res.error); buildPanel(host); }; r.readAsText(el.files[0]); }
      });
    }
  }
  const panelHost = () => document.getElementById('profile-panel');
  function refreshPanel() { const h = panelHost(); if (h) buildPanel(h); }

  let hudEl = null;
  function hudUpdate(playing) {
    let show = playing;
    if (show && window.ViewEngine) { try { const v = ViewEngine.current && ViewEngine.current(); if (v && v.props && v.props.showClock === 0) show = false; } catch (e) { /* ignore */ } }
    if (!hudEl) {
      hudEl = document.createElement('div'); hudEl.id = 'game-clock';
      hudEl.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:35;padding:3px 12px;border-radius:999px;background:rgba(2,6,23,.6);color:#e2e8f0;font:600 13px system-ui,sans-serif;pointer-events:none;display:none;white-space:nowrap';
      document.body.appendChild(hudEl);
    }
    if (show) { const t = label(now()); if (hudEl.textContent !== t) hudEl.textContent = t; }
    hudEl.style.display = show ? 'block' : 'none';
  }
  let hudT = 0;
  function frame(dt, playing) { tick(dt, playing); hudT += dt; if (hudT > 0.25) { hudT = 0; hudUpdate(playing); } }

  window.SaveGame = Object.assign({ playerName, setUserName, wipe, get, now, tick, frame, stat, setTime, setSpeed, catches, addCatch, list, save, create, load, remove, rename, exportText, exportFile, importText, buildPanel, refreshPanel, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); } }, pure);
})();
