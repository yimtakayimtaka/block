/* FishRegions - fishing regions and the fish pools of a level.
 *  - Edit mode: the Fishing Gun works like the Path Gun. Square on a water tile traces the outline of the whole connected water surface and
 *    makes a polygon region (a point at each corner). Square on a point grabs / drops it, Square on a small mid-edge point inserts a new point,
 *    Circle cancels a drag, R3 deletes a point, Triangle opens the region's properties. The polygon is drawn as a see-through shape.
 *  - A pool (a region, or the level itself) holds: seasons (none = all), a time window, and the fish that can be caught with their chance (%)
 *    and how many can be caught per game day (0 = no limit).
 *  - Fishing: the cast looks for the region the hook lands in; its pool (current season, time, today's catches) picks the fish. No region = the
 *    level's pool. A level with no pool at all keeps the old behaviour (the rod's bait list). A caught fish uses up one of the pool's daily
 *    catches; a fish that runs away does not.
 * Saved with the level (levels.js: "fishing"). The geometry / pool maths is pure: tools/test-fishregion.js.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ pure
  // cells: [[x,z],...] of one connected area (tile centres on whole numbers). Returns the corner points of its outer outline (tile corners at x.5).
  function traceBoundary(cells) {
    const set = new Set(cells.map(c => c[0] + ',' + c[1])), has = (x, z) => set.has(x + ',' + z), edges = new Map();
    const add = (a, b, c, d) => { const k = a + ',' + b; if (!edges.has(k)) edges.set(k, []); edges.get(k).push({ ex: c, ez: d, used: false }); };
    for (const [x, z] of cells) {
      const X = x * 2, Z = z * 2;   // doubled so corners are whole numbers
      if (!has(x, z - 1)) add(X - 1, Z - 1, X + 1, Z - 1);
      if (!has(x + 1, z)) add(X + 1, Z - 1, X + 1, Z + 1);
      if (!has(x, z + 1)) add(X + 1, Z + 1, X - 1, Z + 1);
      if (!has(x - 1, z)) add(X - 1, Z + 1, X - 1, Z - 1);
    }
    const loops = [];
    for (const [k, list] of edges) {
      for (const e0 of list) {
        if (e0.used) continue;
        const [sx, sz] = k.split(',').map(Number), loop = [[sx, sz]]; let e = e0, guard = 0;
        while (e && !e.used && guard++ < 100000) {
          e.used = true;
          if (e.ex === sx && e.ez === sz) break;
          loop.push([e.ex, e.ez]);
          const nx = edges.get(e.ex + ',' + e.ez); e = nx ? nx.find(q => !q.used) : null;
        }
        if (loop.length >= 4) loops.push(loop);
      }
    }
    if (!loops.length) return [];
    const area = (l) => { let s = 0; for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
    loops.sort((a, b) => area(b) - area(a));
    const L = loops[0], out = [];
    for (let i = 0; i < L.length; i++) {   // keep the corners only
      const a = L[(i + L.length - 1) % L.length], b = L[i], c = L[(i + 1) % L.length];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) out.push({ x: b[0] / 2, z: b[1] / 2 });
    }
    return out;
  }
  // connected cells around (sx,sz) for which isCell(x,z); capped so a huge lake cannot hang the editor
  function flood(sx, sz, isCell, cap) {
    cap = cap || 6000; const seen = new Set([sx + ',' + sz]), q = [[sx, sz]], out = []; let truncated = false;
    if (!isCell(sx, sz)) return { cells: out, truncated };
    while (q.length) {
      const [x, z] = q.pop(); out.push([x, z]);
      if (out.length >= cap) { truncated = true; break; }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, nz = z + dz, k = nx + ',' + nz; if (!seen.has(k) && isCell(nx, nz)) { seen.add(k); q.push([nx, nz]); } }
    }
    return { cells: out, truncated };
  }
  function inPoly(x, z, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) c = !c;
    }
    return c;
  }
  const newPool = () => ({ seasons: [], from: '00:00', to: '00:00', fish: [] });
  const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Math.min(1440, (+m[1]) * 60 + (+m[2])) : null; };
  function inWindow(mod, from, to) { const a = hm(from), b = hm(to); if (a === null || b === null || a === b) return true; return a < b ? (mod >= a && mod < b) : (mod >= a || mod < b); }
  // the fish of a pool that can be caught now. clock = { season, minuteOfDay }, used = { fishId: caughtToday }
  function eligible(pool, clock, used) {
    if (!pool) return [];
    if (pool.seasons && pool.seasons.length && !pool.seasons.includes(clock.season)) return [];
    if (!inWindow(clock.minuteOfDay, pool.from, pool.to)) return [];
    return (pool.fish || []).filter(f => f && f.id && (+f.chance || 0) > 0 && (!(+f.daily > 0) || ((used && used[f.id]) || 0) < +f.daily));
  }
  // chances are percentages of one cast; if they add up to less than 100 the rest of the time nothing bites
  function pick(entries, rnd) {
    const sum = entries.reduce((a, f) => a + (+f.chance || 0), 0); let r = rnd * Math.max(100, sum);
    for (const f of entries) { r -= (+f.chance || 0); if (r < 0) return f; }
    return null;
  }
  // why nothing can be caught (for the message)
  function whyNot(pool, clock, used) {
    if (!pool || !(pool.fish || []).length) return 'no fish live here';
    if (pool.seasons && pool.seasons.length && !pool.seasons.includes(clock.season)) return 'the fish here are not around in ' + clock.season;
    if (!inWindow(clock.minuteOfDay, pool.from, pool.to)) return 'the fish here bite between ' + pool.from + ' and ' + pool.to;
    return 'everything here has been caught for today';
  }
  const pure = { traceBoundary, flood, inPoly, newPool, eligible, pick, inWindow, whyNot };
  if (typeof window === 'undefined') { module.exports = pure; return; }

  // ------------------------------------------------------------------ runtime
  let C = null, regions = [], level = newPool(), group = null, sig = '', selTick = 0;
  const per = new Map(), prevKeys = {};
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => 'fr_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const ps = (p) => { let s = per.get(p.id); if (!s) { s = { drag: null, hover: null, handles: [] }; per.set(p.id, s); } return s; };
  function init(ctx) { C = ctx; }

  function snapshot() { return { level: clone(level), regions: clone(regions) }; }
  function load(d) {
    regions = d && Array.isArray(d.regions) ? clone(d.regions).filter(r => r && Array.isArray(r.pts) && r.pts.length >= 3) : [];
    level = Object.assign(newPool(), d && d.level ? clone(d.level) : {});
    sig = ''; per.clear();
  }
  function clearAll() { regions = []; level = newPool(); sig = ''; }
  const hasData = () => regions.length > 0 || (level.fish || []).length > 0;

  // ---- which pool does the hook land in
  function regionAt(x, y, z) { for (const r of regions) if (Math.abs(y - r.y) <= 2.5 && inPoly(x, z, r.pts)) return r; return null; }
  function levelKey() { const s = C && C.state(); return 'level:' + ((s && s.currentLevelName) || ''); }
  function source(x, y, z) {
    const r = regionAt(x, y, z); if (r) return { key: r.id, pool: r, label: r.name || 'fishing region' };
    if ((level.fish || []).length) return { key: levelKey(), pool: level, label: 'this level' };
    return null;
  }
  const clockNow = () => (window.SaveGame ? SaveGame.now() : { season: 'spring', minuteOfDay: 12 * 60 });
  const usedToday = (key) => (window.SaveGame ? SaveGame.catches(key) : {});
  // Fishing15 calls this at the cast: null = nothing configured here (old behaviour), else { key, label, fish (a fish object or null), reason }
  function choose(x, y, z, bait) {
    const src = source(x, y, z); if (!src) return null;
    const F = window.Fishing15, ck = clockNow(), used = usedToday(src.key);
    let entries = eligible(src.pool, ck, used).filter(e => F && F.data().fish.some(f => f.id === e.id));
    if (!entries.length) return { key: src.key, label: src.label, fish: null, reason: whyNot(src.pool, ck, used) };
    if (bait) { const fav = entries.filter(e => (F.data().fish.find(f => f.id === e.id).baits || []).includes(bait.id)); if (fav.length) entries = fav; }
    const e = pick(entries, Math.random());
    return { key: src.key, label: src.label, fish: e ? F.data().fish.find(f => f.id === e.id) : null, reason: 'nothing is biting right now' };
  }
  function recordCatch(key, fishId) { if (key && window.SaveGame) SaveGame.addCatch(key, fishId); }

  // ---- drawing (edit mode only)
  let cubeGeo = null; const mats = {};
  function assets() {
    if (cubeGeo) return; cubeGeo = new THREE.BoxGeometry(1, 1, 1);
    mats.fill = new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
    mats.line = new THREE.LineBasicMaterial({ color: 0x5eead4 });
    mats.pt = new THREE.MeshBasicMaterial({ color: 0xf97316, depthTest: false }); mats.mid = new THREE.MeshBasicMaterial({ color: 0x22d3ee, depthTest: false });
    mats.hover = new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false }); mats.drag = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
  }
  function clearGroup() { if (!group) return; for (let i = group.children.length - 1; i >= 0; i--) { const o = group.children[i]; if (o.geometry && o.geometry !== cubeGeo) o.geometry.dispose(); group.remove(o); } }
  function drawRegion(r, showHandles, hov, drag) {
    const y = r.y + 0.52, sh = new THREE.Shape(r.pts.map(p => new THREE.Vector2(p.x, -p.z)));
    const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2);
    const fill = new THREE.Mesh(g, mats.fill); fill.position.y = y; fill.renderOrder = 4; group.add(fill);
    const loop = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(r.pts.map(p => new THREE.Vector3(p.x, y + 0.02, p.z))), mats.line); loop.renderOrder = 5; group.add(loop);
    if (!showHandles) return;
    r.pts.forEach((p, i) => {
      const isD = drag && drag.region === r && drag.idx === i, isH = hov && hov.region === r && hov.kind === 'pt' && hov.idx === i;
      const m = new THREE.Mesh(cubeGeo, isD ? mats.drag : isH ? mats.hover : mats.pt); m.scale.setScalar(0.34); m.position.set(p.x, y + 0.3, p.z); m.renderOrder = 999; group.add(m);
      const q = r.pts[(i + 1) % r.pts.length], isM = hov && hov.region === r && hov.kind === 'mid' && hov.idx === i;
      const mm = new THREE.Mesh(cubeGeo, isM ? mats.hover : mats.mid); mm.scale.setScalar(0.2); mm.position.set((p.x + q.x) / 2, y + 0.25, (p.z + q.z) / 2); mm.renderOrder = 999; group.add(mm);
    });
  }
  const eqId = (p) => (C.equipped ? (C.equipped(p) || {}).id : null);
  const gunUsers = () => (C.isEdit() ? C.players().filter(p => p && eqId(p) === 'edit_fish_gun') : []);

  function handlesFor() {
    const out = [];
    for (const r of regions) r.pts.forEach((p, i) => { const q = r.pts[(i + 1) % r.pts.length], y = r.y + 0.55; out.push({ region: r, kind: 'pt', idx: i, x: p.x, y, z: p.z }); out.push({ region: r, kind: 'mid', idx: i, x: (p.x + q.x) / 2, y, z: (p.z + q.z) / 2 }); });
    return out;
  }
  function pickHandle(p, hs) {
    const cam = C.camera(p); if (!cam) return null; let best = null, bd = 0.26; const v = new THREE.Vector3();
    for (const h of hs) { v.set(h.x, h.y, h.z).project(cam); if (v.z > 1 || v.z < -1) continue; const d = Math.hypot(v.x, v.y) * (h.kind === 'mid' ? 1.15 : 1); if (d < bd) { bd = d; best = h; } }
    return best;
  }

  // ---- per frame (called from the game loop)
  function update(dt) {
    const users = gunUsers(), editing = C.isEdit();
    if (!editing || (!regions.length && !users.length)) { if (group) { clearGroup(); group.visible = false; sig = ''; } for (const k of Array.from(per.keys())) if (!users.some(p => p.id === k)) per.delete(k); return; }
    assets();
    if (!group) { group = new THREE.Group(); group.renderOrder = 999; }
    if (group.parent !== C.scene()) C.scene().add(group);
    group.visible = true;
    const hs = users.length ? handlesFor() : [];
    for (const k of Array.from(per.keys())) if (!users.some(p => p.id === k)) per.delete(k);
    for (const p of users) {
      const s = ps(p); s.handles = hs;
      if (s.drag) {   // the grabbed point follows the aimed tile (it snaps to that tile's top-left corner)
        const cell = C.aimCell(p); if (cell) { const pt = s.drag.region.pts[s.drag.idx]; if (pt) { pt.x = cell.x - 0.5; pt.z = cell.z - 0.5; } }
        s.hover = { region: s.drag.region, kind: 'pt', idx: s.drag.idx };
      } else s.hover = pickHandle(p, hs);
      keys(p);
    }
    const s0 = JSON.stringify(regions.map(r => r.pts)) + users.map(p => { const s = ps(p); return (s.hover ? s.hover.kind + s.hover.idx + (s.hover.region.id) : '-') + (s.drag ? 'D' : ''); }).join('|') + users.length;
    if (s0 === sig) return; sig = s0;
    clearGroup();
    const hov = users.map(p => ps(p).hover).find(Boolean), drag = users.map(p => ps(p).drag).find(Boolean);
    for (const r of regions) drawRegion(r, users.length > 0, hov, drag);
  }
  function keys(p) {   // keyboard twins of the pad buttons: C cancel, X / Delete delete point, P properties (player 2: ; ' O)
    const k = C.keys(), P2 = p.id === 1, def = [[P2 ? 'Semicolon' : 'KeyC', 'cancel'], [P2 ? 'Quote' : 'KeyX', 'delete'], [P2 ? 'KeyO' : 'KeyP', 'props'], ['Delete', 'delete']];
    for (const [code, act] of def) { const id = p.id + code, on = k.has(code), was = prevKeys[id]; prevKeys[id] = on; if (on && !was) action(p, act); }
  }

  // ---- actions
  function toast(p, m) { C.toast(p, m); }
  function press(p) {   // Square
    if (!C.isEdit()) return false; const s = ps(p);
    if (s.drag) { s.drag = null; sig = ''; toast(p, '🎣 Point placed'); notify(); return true; }
    const h = s.hover || pickHandle(p, handlesFor());
    if (h) {
      if (h.kind === 'mid') { const r = h.region, a = r.pts[h.idx], b = r.pts[(h.idx + 1) % r.pts.length]; r.pts.splice(h.idx + 1, 0, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }); s.drag = { region: r, idx: h.idx + 1, orig: null }; toast(p, 'Point inserted - move it, Square drops it'); }
      else { const pt = h.region.pts[h.idx]; s.drag = { region: h.region, idx: h.idx, orig: { x: pt.x, z: pt.z } }; toast(p, 'Dragging - Square: drop - Circle: cancel - R3: delete'); }
      sig = ''; return true;
    }
    const t = C.aimTarget(p);
    if (!t) { toast(p, '🎣 Aim at a water tile to make a fishing region'); return true; }
    let y = t.y; const wet = (x, yy, z) => !!C.isLiquidAt(x, yy, z);
    if (!wet(t.x, y, t.z)) { toast(p, '🎣 That is not water - aim at a water tile (or a point to edit it)'); return true; }
    while (wet(t.x, y + 1, t.z) && y < t.y + 12) y++;
    const ex = regionAt(t.x, y, t.z); if (ex) { toast(p, '🎣 This water is already in "' + (ex.name || 'a region') + '" - aim at a point to edit it, Triangle for properties'); return true; }
    const f = flood(t.x, t.z, (x, z) => wet(x, y, z) && !wet(x, y + 1, z), 6000);
    const pts = traceBoundary(f.cells);
    if (pts.length < 3) { toast(p, '🎣 Could not trace this water'); return true; }
    const r = { id: uid(), name: 'Fishing region ' + (regions.length + 1), y: y, pts, seasons: [], from: '00:00', to: '00:00', fish: [] };
    regions.push(r); sig = '';
    toast(p, '🎣 Region made: ' + pts.length + ' points around ' + f.cells.length + ' water tiles' + (f.truncated ? ' (very large - stopped early)' : '') + '. Triangle = properties');
    notify(); return true;
  }
  function action(p, what) {
    if (!C.isEdit() || eqId(p) !== 'edit_fish_gun') return false; const s = ps(p);
    if (what === 'cancel') {
      if (!s.drag) return false;
      if (s.drag.orig) { const pt = s.drag.region.pts[s.drag.idx]; pt.x = s.drag.orig.x; pt.z = s.drag.orig.z; } else s.drag.region.pts.splice(s.drag.idx, 1);
      s.drag = null; sig = ''; toast(p, 'Drag cancelled'); return true;
    }
    if (what === 'delete') {
      const h = s.drag ? { region: s.drag.region, kind: 'pt', idx: s.drag.idx } : (s.hover || pickHandle(p, handlesFor()));
      if (!h) { toast(p, 'Aim at a point to delete'); return true; }
      if (h.region.pts.length <= 3) { toast(p, 'A region needs at least 3 points - use Triangle > Delete region'); return true; }
      h.region.pts.splice(h.kind === 'mid' ? h.idx + 1 : h.idx, 1); s.drag = null; s.hover = null; sig = ''; toast(p, 'Point deleted (' + h.region.pts.length + ' left)'); notify(); return true;
    }
    if (what === 'props') {
      const h = s.hover || pickHandle(p, handlesFor()); let r = h && h.region;
      if (!r) { const t = C.aimTarget(p); if (t) r = regionAt(t.x, t.y, t.z) || regionAt(t.x, t.y + 1, t.z); }
      if (!r) { toast(p, 'Aim at a region point (or its water) to edit its fishing'); return true; }
      openEditor({ title: '🎣 ' + (r.name || 'Fishing region'), pool: r, region: r, onDelete: () => { regions = regions.filter(q => q !== r); sig = ''; notify(); } }); return true;
    }
    return false;
  }
  const listeners = new Set();
  function notify() { listeners.forEach(f => { try { f(); } catch (e) { /* ignore */ } }); }

  // ---- the properties window (regions and the level use the same one)
  function openEditor(o) {
    const old = document.getElementById('fish-pool-editor'); if (old) old.remove();
    const F = window.Fishing15, fishList = F ? F.data().fish : [], d = clone({ name: o.region ? o.region.name : '', seasons: o.pool.seasons || [], from: o.pool.from || '00:00', to: o.pool.to || '00:00', fish: o.pool.fish || [] });
    const root = document.createElement('div'); root.id = 'fish-pool-editor';
    root.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(2,6,23,.8);display:flex;align-items:center;justify-content:center;font:13px system-ui,sans-serif;color:#e2e8f0';
    const box = document.createElement('div'); box.style.cssText = 'background:#0f172a;border:1px solid #334155;border-radius:14px;padding:16px;width:min(560px,94vw);max-height:90vh;overflow:auto'; root.appendChild(box);
    const inp = 'background:#1e293b;border:1px solid #475569;border-radius:6px;color:#fff;padding:3px 6px;';
    function render() {
      const sum = d.fish.reduce((a, f) => a + (+f.chance || 0), 0);
      box.innerHTML = '<div style="font-weight:800;font-size:16px;color:#5eead4;margin-bottom:8px">' + o.title + '</div>' +
        (o.region ? '<label style="display:block;margin-bottom:6px">Name <input data-k="name" value="' + String(d.name).replace(/"/g, '&quot;') + '" style="' + inp + 'width:60%"></label>' : '') +
        '<div style="margin-bottom:6px">Seasons <span style="opacity:.6">(none ticked = all year)</span><br>' + SEASONS.map(s => '<label style="margin-right:10px"><input type="checkbox" data-season="' + s + '"' + (d.seasons.includes(s) ? ' checked' : '') + '> ' + s + '</label>').join('') + '</div>' +
        '<div style="margin-bottom:8px">Between <input type="time" data-k="from" value="' + d.from + '" style="' + inp + '"> and <input type="time" data-k="to" value="' + d.to + '" style="' + inp + '"> <span style="opacity:.6">(same time = all day; 22:00 to 04:00 runs over midnight)</span></div>' +
        '<div style="font-weight:700;margin:6px 0 2px">Fish that can be caught</div>' +
        (d.fish.length ? '<div style="display:grid;grid-template-columns:1fr 70px 80px 24px;gap:4px;align-items:center"><span style="opacity:.6">fish</span><span style="opacity:.6">chance %</span><span style="opacity:.6">per day (0 = no limit)</span><span></span>' +
          d.fish.map((f, i) => '<select data-f="' + i + '" data-fk="id" style="' + inp + '">' + fishList.map(x => '<option value="' + x.id + '"' + (x.id === f.id ? ' selected' : '') + '>' + (x.name || x.id) + ' (' + (x.weight || 1) + ' kg)</option>').join('') + '</select>' +
            '<input type="number" min="0" max="100" step="1" data-f="' + i + '" data-fk="chance" value="' + (+f.chance || 0) + '" style="' + inp + '">' +
            '<input type="number" min="0" max="999" step="1" data-f="' + i + '" data-fk="daily" value="' + (+f.daily || 0) + '" style="' + inp + '"><button data-del="' + i + '" style="' + inp + 'cursor:pointer">✕</button>').join('') + '</div>' : '<div style="opacity:.6">No fish yet.</div>') +
        '<div style="margin-top:6px"><button data-add style="' + inp + 'cursor:pointer;padding:4px 10px">＋ Add fish</button> <span style="opacity:.7;margin-left:8px">Total ' + sum + '%' + (sum < 100 ? ' - the other ' + (100 - sum) + '% of casts catch nothing' : sum > 100 ? ' - chances are shared out' : '') + '</span></div>' +
        '<div style="display:flex;gap:8px;margin-top:14px;justify-content:flex-end">' + (o.onDelete ? '<button data-delete style="' + inp + 'cursor:pointer;color:#fca5a5;margin-right:auto;padding:5px 12px">Delete region</button>' : '') + '<button data-cancel style="' + inp + 'cursor:pointer;padding:5px 14px">Cancel</button><button data-save style="background:#0d9488;border:0;border-radius:6px;color:#fff;font-weight:700;cursor:pointer;padding:5px 16px">Save</button></div>';
    }
    box.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.season) { const s = t.dataset.season; d.seasons = t.checked ? d.seasons.concat(s) : d.seasons.filter(x => x !== s); }
      else if (t.dataset.k) d[t.dataset.k] = t.value;
      else if (t.dataset.fk) { const f = d.fish[+t.dataset.f]; f[t.dataset.fk] = t.dataset.fk === 'id' ? t.value : Math.max(0, Math.min(t.dataset.fk === 'chance' ? 100 : 999, Math.round(+t.value || 0))); }
      render();
    });
    box.addEventListener('click', (e) => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.add !== undefined) { const used = new Set(d.fish.map(f => f.id)), nf = fishList.find(x => !used.has(x.id)) || fishList[0]; if (nf) d.fish.push({ id: nf.id, chance: 20, daily: 0 }); render(); }
      else if (t.dataset.del !== undefined) { d.fish.splice(+t.dataset.del, 1); render(); }
      else if (t.dataset.cancel !== undefined) root.remove();
      else if (t.dataset.delete !== undefined) { if (confirm('Delete this fishing region?')) { o.onDelete(); root.remove(); } }
      else if (t.dataset.save !== undefined) {
        if (o.region) o.region.name = d.name || o.region.name;
        o.pool.seasons = d.seasons; o.pool.from = d.from; o.pool.to = d.to; o.pool.fish = d.fish; sig = ''; notify(); if (o.onSave) o.onSave(); root.remove();
      }
    });
    root.addEventListener('keydown', (e) => e.stopPropagation()); root.addEventListener('keyup', (e) => e.stopPropagation());
    document.body.appendChild(root); render();
  }
  const openLevelEditor = () => openEditor({ title: '🎣 Level fishing (used where no fishing region is)', pool: level });

  window.FishRegions = Object.assign({ init, update, press, action, choose, source, recordCatch, snapshot, load, clearAll, hasData, openEditor, openLevelEditor, regions: () => regions, level: () => level, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); } }, pure);
})();
