'use strict';

/* ModeEngine - play modes loaded from data/modes.json.
 * A mode = name, description, level, time limit, camera, screen type (single / split), rules, bots, max players, teams, block size and the
 * weapons available.  The main menu "Modes" screen lists them (icons for players / time / camera ... and the description at the bottom);
 * the Character Studio "Modes" tab is the mode editor (new, clone, edit, rename, delete, test); the Play button runs the mode picked in the
 * list under it. */
(() => {
  const FILE = 'modes.json';
  const CAMERAS = [
    { v: 'third', l: '3rd person', i: '🎥' }, { v: 'fps', l: 'First person', i: '👁' }, { v: 'overhead', l: 'Overhead', i: '🦅' }, { v: 'mouse', l: 'Mouse / point & click', i: '🖱' },
    { v: 'side', l: 'Side scroller', i: '➡' }, { v: 'shooter', l: 'Top-down shooter', i: '🎯' }, { v: 'iso', l: 'Isometric', i: '◆' },
    { v: 'beltscroll', l: 'Beat em up (side)', i: '👊' }, { v: 'fighter', l: 'Fighter', i: '🥊' }, { v: 'cgi', l: 'CGI scene', i: '🎬' }];
  const RULES = [
    { v: 'coins', l: 'Collect coins', i: '🪙', unit: 'coins' }, { v: 'break', l: 'Break blocks', i: '🧱', unit: 'blocks broken' },
    { v: 'kills', l: 'Defeat opponents', i: '⚔', unit: 'defeated' }, { v: 'points', l: 'Score points', i: '⭐', unit: 'points' }];
  const TEAM_NAMES = ['Red', 'Blue', 'Green', 'Yellow'];
  const DEFAULT = { id: 'mode', name: 'New mode', description: '', icon: '🎮', level: '', timeLimit: 180, camera: 'third', view: '', screen: 'single', rules: [], bots: [], minPlayers: 1, maxPlayers: 1, teams: 0, blockSize: 1, weapons: [] };
  let data = { version: 1, modes: [] };
  let levels = ['frontier', 'arena', 'obstacle', 'sidescroll', 'skyshooter'];
  const listeners = new Set();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const clampN = (v, a, b, d) => { v = Number(v); if (!isFinite(v)) v = d; return Math.max(a, Math.min(b, v)); };
  const MAXP = 8;

  // ------------------------------------------------------------------ data
  function norm(m) {
    const o = Object.assign(clone(DEFAULT), clone(m || {}));
    o.id = String(o.id || 'mode'); o.name = String(o.name || o.id); o.description = String(o.description || ''); o.icon = String(o.icon || '🎮');
    o.level = String(o.level || ''); o.timeLimit = Math.round(clampN(o.timeLimit, 0, 5999, 180));
    if (!CAMERAS.some(c => c.v === o.camera)) o.camera = 'third';
    // a mode names a view from views.json; its camera type follows that view
    o.view = String(o.view || '');
    const vw = o.view && window.ViewEngine && ViewEngine.get(o.view);
    if (vw) o.camera = vw.base; else if (window.ViewEngine && o.view) o.view = '';
    o.screen = o.screen === 'split' ? 'split' : 'single';
    o.maxPlayers = Math.round(clampN(o.maxPlayers, 1, MAXP, 1));
    o.minPlayers = Math.round(clampN(o.minPlayers, 1, o.maxPlayers, 1));
    o.teams = Math.round(clampN(o.teams, 0, 4, 0)); if (o.teams === 1) o.teams = 0;
    o.blockSize = clampN(o.blockSize, 0.25, 4, 1);
    o.rules = (Array.isArray(o.rules) ? o.rules : []).filter(r => r && RULES.some(x => x.v === r.type)).map(r => ({ type: r.type, target: Math.round(clampN(r.target, 0, 100000, 0)) }));
    o.bots = (Array.isArray(o.bots) ? o.bots : []).slice(0, MAXP - 1).map((b, i) => ({ name: String((b && b.name) || 'Bot ' + (i + 1)), character: String((b && b.character) || '') }));
    o.weapons = (Array.isArray(o.weapons) ? o.weapons : []).map(String);
    // humans + bots can not exceed the player limit of the engine
    if (o.maxPlayers + o.bots.length > MAXP) o.bots = o.bots.slice(0, MAXP - o.maxPlayers);
    return o;
  }
  function set(json) { data = { version: 1, modes: Array.isArray(json && json.modes) ? json.modes.map(norm) : [] }; fillSelect(); listeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } }); }
  async function load() {
    const ov = window.InventoryEngine && InventoryEngine.overlay && InventoryEngine.overlay(FILE);
    try { const r = await fetch('data/' + FILE, { cache: 'no-cache' }); if (r.ok) set(ov || await r.json()); else throw new Error('no file'); }
    catch (e) { set(ov || window.MODES_FALLBACK || data); }
    try { const r = await fetch('data/levels.json', { cache: 'no-cache' }); if (r.ok) { const j = await r.json(); levels = Array.from(new Set(levels.concat(Object.keys(j || {})))); } } catch (e) { /* file:// */ }
    return data;
  }
  set(window.MODES_FALLBACK || data);
  const list = () => data.modes;
  const get = (id) => data.modes.find(m => m.id === id) || null;
  const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  function save() { fillSelect(); return window.InventoryEngine ? InventoryEngine.save(FILE, data) : null; }
  function upsert(m) { const c = norm(m); const i = data.modes.findIndex(x => x.id === c.id); if (i >= 0) data.modes[i] = c; else data.modes.push(c); listeners.forEach(fn => fn()); return save(); }
  function remove(id) { data.modes = data.modes.filter(m => m.id !== id); listeners.forEach(fn => fn()); return save(); }
  function levelNames() {
    let out = levels.slice();
    try { for (const l of (StateStore.state.savedLevels || [])) if (l && l.name && !out.includes(l.name)) out.push(l.name); } catch (e) { /* no state */ }
    return out;
  }
  const teamName = (i) => TEAM_NAMES[i % TEAM_NAMES.length];
  const fmtTime = (s) => (!s ? '∞' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'));
  // the icon strip shown on a mode card
  function describe(m) {
    const cam = CAMERAS.find(c => c.v === m.camera) || CAMERAS[0];
    const vw = m.view && window.ViewEngine && ViewEngine.get(m.view);
    const out = [{ i: '👥', t: (m.minPlayers > 1 ? m.minPlayers + '-' : '') + m.maxPlayers + (m.maxPlayers === 1 ? ' player' : ' players') }, { i: '⏱', t: fmtTime(m.timeLimit) }, { i: cam.i, t: vw ? vw.name : cam.l }, { i: m.screen === 'split' ? '◫' : '▭', t: m.screen === 'split' ? 'split screen' : 'single screen' }];
    if (m.bots.length) out.push({ i: '🤖', t: m.bots.length + ' bot' + (m.bots.length === 1 ? '' : 's') });
    if (m.teams) out.push({ i: '🏳', t: m.teams + ' teams' });
    if (m.blockSize !== 1) out.push({ i: '📐', t: 'block ×' + m.blockSize });
    if (m.weapons.length) out.push({ i: '🔫', t: m.weapons.length + ' weapons' });
    for (const r of m.rules) { const d = RULES.find(x => x.v === r.type); out.push({ i: d.i, t: r.target ? d.l + ' ' + r.target : d.l }); }
    return out;
  }
  const ruleText = (r) => { const d = RULES.find(x => x.v === r.type); return d.i + ' ' + d.l + (r.target ? ': ' + r.target + ' ' + d.unit : ' (as many as you can)'); };

  // ------------------------------------------------------------------ running a mode
  let active = null, testing = false, saved = null, hudEl = null, hudT = 0;
  const counters = () => (active ? active.counts : null);
  function note(type, n) { if (active) active.counts[type] = (active.counts[type] || 0) + (n === undefined ? 1 : n); }
  async function play(id, opts) {
    const mode = typeof id === 'string' ? get(id) : norm(id);
    if (!mode) return false;
    const st = StateStore.state;
    if (active) clear();
    saved = { playerCount: st.playerCount, localLayout: st.localLayout, cameraMode: st.cameraMode, viewMode: st.viewMode, viewId: st.viewId };
    UIEngine.closeModal && ['modal-modes', 'modal-bench'].forEach(m => UIEngine.closeModal(m));
    if (mode.level) {
      const r = await LevelEngine.loadLevelByName(mode.level);
      if (r && r.ok) { st.currentLevelName = r.name; try { WorldEngine.rebuildDirtyBatches(); } catch (e) { } }
      else UIEngine.showToast && UIEngine.showToast('Mode level "' + mode.level + '" could not be loaded - using the current level');
    }
    const humans = mode.maxPlayers, bots = Math.min(mode.bots.length, MAXP - humans);
    st.modeHumans = humans; st.playerCount = humans + bots; st.localLayout = mode.screen === 'split' ? 'split' : 'same';
    st.modeChars = {}; mode.bots.slice(0, bots).forEach((b, i) => { if (b.character) st.modeChars[humans + i] = b.character; });
    st.modeWeapons = mode.weapons.length ? mode.weapons.slice() : null;
    st.modeTeams = mode.teams;
    if (mode.view && window.ViewEngine && ViewEngine.apply(mode.view)) { /* the view sets camera type and numbers */ }
    else if (['third', 'fps', 'overhead', 'mouse'].includes(mode.camera)) { UIEngine.applyViewMode('classic', false); st.cameraMode = mode.camera; }
    else { UIEngine.applyViewMode(mode.camera, false); }
    if (window.LevelProps) LevelProps.set({ playerScale: +(1 / mode.blockSize).toFixed(3), zoom: +Math.max(0.4, Math.min(2.5, 1 / mode.blockSize)).toFixed(3) });
    GameplayEngine.resetPlayers();
    WorldEngine.players.forEach((p, i) => { if (!p) return; if (mode.teams) p.team = i % mode.teams; });
    UIEngine.setScreenMode('play');
    GameplayEngine.resetMatchStatsAndTimer(mode.timeLimit || 5999);
    active = { mode, counts: {}, lastCoins: {}, done: false };
    testing = !!(opts && opts.test);
    buildHud(); UIEngine.syncCameraModeLabel && UIEngine.syncCameraModeLabel();
    UIEngine.showToast && UIEngine.showToast('Mode: ' + mode.name + (mode.rules.length ? ' - ' + mode.rules.map(ruleText).join(' / ') : ''));
    if (st.cameraMode === 'fps') { try { UIEngine.requestCanvasPointerLock && UIEngine.requestCanvasPointerLock(); } catch (e) { } }
    return true;
  }
  function clear() {
    const st = StateStore.state;
    if (hudEl) { hudEl.remove(); hudEl = null; }
    if (!active && !saved) return;
    active = null; testing = false;
    st.modeHumans = undefined; st.modeChars = null; st.modeWeapons = null; st.modeTeams = 0;
    try { for (const p of WorldEngine.players) if (p) p.team = undefined; } catch (e) { /* no players */ }
    if (window.LevelProps) LevelProps.set({ playerScale: 1, zoom: 1 });
    if (saved) {
      st.playerCount = saved.playerCount; st.localLayout = saved.localLayout; st.cameraMode = saved.cameraMode;
      try { if (saved.viewMode !== st.viewMode) UIEngine.applyViewMode(saved.viewMode || 'classic', false); st.cameraMode = saved.cameraMode; } catch (e) { }
      if (window.ViewEngine) { try { st.viewId = saved.viewId || null; ViewEngine.sync(); } catch (e) { } }
      saved = null;
      try { GameplayEngine.resetPlayers(); } catch (e) { /* not ready */ }
    }
  }
  function humansList() { return (WorldEngine.players || []).filter(p => p && !p.isBot); }
  function progress(rule) {
    const hs = humansList(), c = counters() || {};
    if (rule.type === 'break') return c.break || 0;
    if (rule.type === 'kills') return hs.reduce((a, p) => a + (p.kills || 0), 0);
    if (rule.type === 'points') return hs.reduce((a, p) => a + (p.points || 0), 0);
    if (rule.type === 'coins') return c.coins || 0;
    return 0;
  }
  function update(dt) {
    const st = StateStore.state;
    if (!active) return;
    if (st.screen === 'menu') { if (!testing) clear(); return; }
    if (st.matchEnded || st.matchSummaryOpen) return;
    // coins: count every increase of a human's coin material (spending in a shop is not subtracted)
    for (const p of humansList()) {
      const now = (StateStore.matsOf ? StateStore.matsOf(p).coin : 0) || 0, prev = active.lastCoins[p.id];
      if (prev !== undefined && now > prev) note('coins', now - prev);
      active.lastCoins[p.id] = now;
    }
    hudT += dt; if (hudT < 0.25) return; hudT = 0;
    let won = false;
    const lines = active.mode.rules.map(r => { const v = progress(r); if (r.target && v >= r.target) won = true; return RULES.find(x => x.v === r.type).i + ' ' + RULES.find(x => x.v === r.type).l + ': ' + v + (r.target ? ' / ' + r.target : ''); });
    if (hudEl) hudEl.firstElementChild.innerHTML = lines.map(l => '<div>' + l + '</div>').join('');
    if (won && !active.done) { active.done = true; st.matchElapsedSec = st.matchDurationSec || 0; UIEngine.showToast && UIEngine.showToast('Objective complete!'); }
  }
  function buildHud() {
    if (hudEl) hudEl.remove();
    hudEl = document.createElement('div'); hudEl.id = 'mode-hud';
    hudEl.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:35;font:600 12px ui-monospace,monospace;color:#e2e8f0;text-align:center;pointer-events:none';
    const rules = document.createElement('div'); rules.style.cssText = 'background:rgba(15,23,42,.72);border:1px solid rgba(148,163,184,.4);border-radius:10px;padding:4px 10px'; hudEl.appendChild(rules);
    if (!active.mode.rules.length) rules.style.display = 'none';
    if (testing) {
      const b = document.createElement('button'); b.textContent = '⏹ Exit test (back to the mode editor)'; b.style.cssText = 'pointer-events:auto;margin-top:6px;padding:4px 12px;border-radius:8px;background:#f59e0b;color:#0f172a;font-weight:800';
      b.addEventListener('click', exitTest); hudEl.appendChild(b);
    }
    document.body.appendChild(hudEl);
  }
  function exitTest() {
    const was = active && active.mode;
    UIEngine.closeMatchSummaryModal && UIEngine.closeMatchSummaryModal();
    testing = false; clear(); UIEngine.setScreenMode('menu');
    if (window.CharStudio) CharStudio.open({ tab: 'modes' }).then(() => { try { if (was) CharStudio.api.go('modeedit', { id: was.id }); } catch (e) { } });
  }

  // ------------------------------------------------------------------ main menu: the mode list under PLAY and the Modes screen
  function fillSelect() {
    const sel = typeof document !== 'undefined' && document.getElementById('menu-mode-select'); if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '';
    const o0 = document.createElement('option'); o0.value = ''; o0.textContent = 'Free play (current level & settings)'; sel.appendChild(o0);
    for (const m of data.modes) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.icon + ' ' + m.name; sel.appendChild(o); }
    if (cur && data.modes.some(m => m.id === cur)) sel.value = cur;
  }
  let picked = null;
  function renderModal() {
    const grid = document.getElementById('modes-grid'), desc = document.getElementById('modes-desc'); if (!grid) return;
    grid.innerHTML = '';
    const show = (m) => { picked = m.id; desc.innerHTML = '<div class="font-extrabold text-emerald-300 mb-0.5">' + esc(m.icon + ' ' + m.name) + '</div><div>' + esc(m.description || 'No description.') + '</div>' + (m.rules.length ? '<div class="mt-1 text-slate-400">' + m.rules.map(r => esc(ruleText(r))).join(' &nbsp;•&nbsp; ') + '</div>' : ''); [...grid.children].forEach(b => b.classList.toggle('ring-2', b.dataset.id === m.id)); };
    for (const m of data.modes) {
      const b = document.createElement('button'); b.dataset.id = m.id; b.className = 'voxel-btn text-left p-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 ring-emerald-400';
      b.innerHTML = '<div class="font-extrabold text-white text-sm">' + esc(m.icon + ' ' + m.name) + '</div><div class="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-300">' + describe(m).slice(0, 6).map(d => '<span title="' + esc(d.t) + '">' + d.i + ' ' + esc(d.t) + '</span>').join('') + '</div>';
      b.addEventListener('focus', () => show(m)); b.addEventListener('mouseenter', () => show(m)); b.addEventListener('click', () => { show(m); play(m.id); });
      grid.appendChild(b);
    }
    if (!data.modes.length) grid.innerHTML = '<div class="text-slate-400 p-3">No modes yet - open the mode editor to create one.</div>';
    const first = data.modes.find(m => m.id === picked) || data.modes[0];
    if (first) show(first); else desc.textContent = '';
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function bindMenu() {
    document.getElementById('menu-btn-modes')?.addEventListener('click', () => UIEngine.openModal('modal-modes'));
    document.getElementById('modes-btn-play')?.addEventListener('click', () => { if (picked) play(picked); });
    document.getElementById('modes-btn-editor')?.addEventListener('click', () => { UIEngine.closeModal('modal-modes'); if (window.CharStudio) CharStudio.open({ tab: 'modes' }); });
    // the "Menu" button of a mode test returns to the editor
    document.addEventListener('click', (e) => { if (testing && e.target.closest && e.target.closest('#btn-menu-return')) { e.stopImmediatePropagation(); e.preventDefault(); exitTest(); } }, true);
    fillSelect();
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindMenu); else bindMenu(); }

  const api = { FILE, CAMERAS, RULES, TEAM_NAMES, DEFAULT, norm, load, set, list, get, onChange, save, upsert, remove, levelNames, teamName, fmtTime, describe, ruleText, play, clear, exitTest, update, note, progress, renderModal, fillSelect, isTesting: () => testing, get active() { return active; } };
  if (typeof window !== 'undefined') window.ModeEngine = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
