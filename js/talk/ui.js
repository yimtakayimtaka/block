/* TalkUI - shows a talk in the game: speaker name, text typed out letter by letter, item grid, options.
 * Talk.open(p, { id: '<talk file id>' | file: {script...}, b: <host block>, nme: 'Name' })    (called from the "talk" interactable and from the editor's test button)
 * Controls: Cross / Square / Enter / Space = show all the text, press again = next line.  Up / Down (D-pad, arrows) choose an option.  Circle / Esc = leave (the
 * saved <S> position is kept).  The typing speed is the file's "speed" (letters per second) or <speed n> in the script.
 */
(function () {
  'use strict';
  const T = window.Talk, Q = window.QLang; if (!T) return;
  let active = null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const COL = { nme: '#fde047', hro: '#7dd3fc', usr2: '#f9a8d4' };
  const hostKey = (b) => (b ? b.x + ',' + b.y + ',' + b.z : 'free');
  function itemHtml(it, kind, p) {
    const IE = window.InventoryEngine, id = window.QGame ? QGame.itemId(it.id) : it.id; let nm = it.id, ic = '📦';
    try { const i = IE && IE.info(id); if (i) { nm = i.name || nm; ic = i.icon || ic; } } catch (e) { /* none */ }
    const have = kind === 'need' && window.QGame ? QGame.count(p, it.id) : null, ok = have == null || have >= it.n;
    return '<div style="display:inline-block;min-width:78px;margin:3px;padding:6px 8px;border-radius:8px;background:#1e293b;border:1px solid ' + (ok ? '#475569' : '#7f1d1d') + ';text-align:center"><div style="font-size:22px">' + esc(ic) + '</div><div style="font-size:11px">' + esc(nm) + '</div><div style="font-size:12px;color:' + (ok ? '#86efac' : '#fca5a5') + '">' + (have == null ? '× ' + it.n : have + ' / ' + it.n) + '</div></div>';
  }
  async function open(p, o) {
    if (active && !document.getElementById('modal-talk')) { try { active.finish(); } catch (e) { active = null; } }
    if (active) return false; o = o || {}; if (window.TalkStore) await TalkStore.ready();
    const file = o.file || (window.TalkStore && TalkStore.get(o.id)); if (!file) { const m = 'Nothing to say here (talk file "' + o.id + '" not found).'; window.UIEngine?.showPlayerToast?.(p ? p.id : 0, m, 2600); return false; }
    if (!p && window.QGame) p = QGame.players()[0]; if (p) p.uiOpen = true;
    const players = window.QGame ? QGame.players() : [], pname = (q) => (window.SaveGame && SaveGame.playerName) ? SaveGame.playerName(q) : (q && (q.name || 'Player ' + ((q.id || 0) + 1))) || 'Player';
    const ctx = {
      key: (file.id || 'file') + '|' + hostKey(o.b) + (o.keySuffix || ''), p, b: o.b, give: (q, id, n) => window.QGame && QGame.give(q, id, n), log: (m) => { box.log = m; },
      roles: { nme: { name: o.nme || (o.b && o.b.meta && o.b.meta.props && o.b.meta.props.label) || file.nme || 'Stranger' }, hro: { name: pname(p), p } },
      resolveRole(t, role) { const m = /(\d+)$/.exec(String(t)); const q = m ? players[+m[1] - 1] : null; return { name: q ? pname(q) : String(t), p: q || null }; },
      toast: (m) => window.UIEngine?.showPlayerToast?.(p ? p.id : 0, m, 2400)
    };
    window.GlobalQuests?.visit(p, [file.id, o.id, ctx.roles.nme.name]);   // hand in finished quests / pick up this character's quests
    const run = new T.Run(file.script || '', ctx), box = {};
    const root = document.createElement('div'); root.id = 'modal-talk'; root.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99996;display:flex;justify-content:center;padding:12px;font-family:system-ui,sans-serif;user-select:none';
    root.innerHTML = '<div style="width:min(860px,96vw);background:rgba(15,23,42,.94);border:2px solid #64748b;border-radius:14px;padding:12px 16px;color:#f1f5f9"><div id="tk-name" style="font-weight:800;margin-bottom:4px"></div><div id="tk-text" style="font-size:18px;min-height:56px;white-space:pre-wrap"></div><div id="tk-items"></div><div id="tk-opts"></div><div id="tk-hint" style="text-align:right;font-size:11px;opacity:.6;margin-top:4px"></div></div>';
    document.body.appendChild(root); const $ = (s) => root.querySelector(s);
    const keys = new Set(), prev = {}; let ev = null, shown = 0, full = '', speed = file.speed || 40, sel = 0, closed = false, raf = 0, last = performance.now(), idle = 0, blip = 0; const t0 = last;
    const onDown = (e) => { keys.add(e.code); if (['Space', 'Enter', 'ArrowUp', 'ArrowDown', 'Escape'].includes(e.code)) e.preventDefault(); e.stopImmediatePropagation(); };
    const onUp = (e) => { keys.delete(e.code); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', onDown, true); window.addEventListener('keyup', onUp, true);
    const edge = (n, on) => { const w = prev[n]; prev[n] = on; return on && !w; };
    function pad() { const o = { use: false, back: false, up: false, dn: false }; for (const g of (navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [])) { const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed); o.use = o.use || b(0) || b(2); o.back = o.back || b(1); o.up = o.up || b(12) || (g.axes[1] || 0) < -0.6; o.dn = o.dn || b(13) || (g.axes[1] || 0) > 0.6; } return o; }
    function finish() { if (closed) return; closed = true; cancelAnimationFrame(raf); window.removeEventListener('keydown', onDown, true); window.removeEventListener('keyup', onUp, true); root.remove(); active = null; if (p) { p.uiOpen = false; p.uiSuppressUntil = performance.now() + 250; } run.leave(); if (o.onEnd) o.onEnd(run); }
    function show(e) {
      ev = e; sel = 0; shown = 0;
      if (e.type === 'end') return finish();
      if (e.type === 'options') { full = ev.text || full; $('#tk-opts').innerHTML = ''; drawItems(run.grid); return drawOpts(); }   // keep the items on screen while choosing
      if (e.type === 'say') { full = e.text; speed = e.speed || file.speed || 40; const col = COL[e.role] || '#fff'; $('#tk-name').innerHTML = '<span style="color:' + col + '">' + esc(e.name) + '</span>' + (e.p && e.role !== 'nme' ? ' <span style="opacity:.5;font-weight:400">(P' + ((e.p.id || 0) + 1) + ')</span>' : ''); }
      else if (e.type === 'wait') { full = e.text; shown = full.length; }
      $('#tk-opts').innerHTML = ''; drawItems(e.items);
      if (e.extra && e.extra.snd && window.SoundEngine && SoundEngine.playTone) SoundEngine.playTone({ freq: 660, duration: 0.1, type: 'triangle', gain: 0.06 });
    }
    function drawItems(g) { $('#tk-items').innerHTML = g && g.items.length ? g.items.map(it => itemHtml(it, g.kind, p)).join('') : ''; }
    function drawOpts() { $('#tk-opts').innerHTML = ev.options.map((x, i) => '<div style="margin:3px 0;padding:6px 10px;border-radius:8px;background:' + (i === sel ? '#0ea5e9' : '#1e293b') + ';color:' + (i === sel ? '#022' : '#e2e8f0') + '">' + (i === sel ? '▶ ' : '') + esc(x.text) + '</div>').join(''); }
    active = { finish };   // set BEFORE the first step: a talk can end immediately, and finish() must be able to clear it
    show(run.next());
    function frame(now) {
      if (!closed && !root.isConnected) { finish(); return; }
      if (closed) return; const dt = Math.min(0.05, (now - last) / 1000); last = now; const pd = pad();
      const use = edge('u', keys.has('Space') || keys.has('Enter') || pd.use), back = edge('b', keys.has('Escape') || pd.back), up = edge('up', keys.has('ArrowUp') || pd.up), dn = edge('dn', keys.has('ArrowDown') || pd.dn);
      if (now - t0 < 250) { raf = requestAnimationFrame(frame); return; }
      if (back) return finish();
      if (ev.type === 'say' || ev.type === 'wait') {
        if (shown < full.length) { const before = Math.floor(shown); shown = Math.min(full.length, shown + speed * dt); if (use) shown = full.length; if (Math.floor(shown) !== before && ((blip += 1) % 3 === 0) && window.SoundEngine && SoundEngine.playTone && ev.role !== 'hro') SoundEngine.playTone({ freq: 300 + (ev.role === 'nme' ? 60 : 160) + Math.random() * 30, duration: 0.03, type: 'square', gain: 0.02 }); $('#tk-text').textContent = full.slice(0, Math.floor(shown)); idle = 0; }
        else { $('#tk-text').textContent = full; idle += dt; if (use || (ev.type === 'say' && !ev.wait && idle > 0.7)) { idle = 0; show(run.next()); } }
        $('#tk-hint').textContent = shown < full.length ? '' : (ev.type === 'say' && !ev.wait ? '' : 'X / Enter ▶  •  Circle / Esc: leave');
      } else if (ev.type === 'options') {
        $('#tk-text').textContent = full; $('#tk-hint').textContent = '↑↓ choose  •  X / Enter: select  •  Circle / Esc: leave';
        if (up) { sel = (sel + ev.options.length - 1) % ev.options.length; drawOpts(); } if (dn) { sel = (sel + 1) % ev.options.length; drawOpts(); }
        if (use) { const k = ev.options[sel].key; ev = null; const e = run.choose(k); full = ''; show(e); }
      }
      if (!closed) raf = requestAnimationFrame(frame);
    }
    if (!closed) raf = requestAnimationFrame(frame); return true;
  }
  T.open = open; T.active = () => !!active; T.close = () => { if (active) active.finish(); };
})();
