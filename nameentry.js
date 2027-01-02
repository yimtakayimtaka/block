/* NameEntry - type a name with a joypad (on-screen keys) or the keyboard.  NameEntry.open({ title, value, player, onDone(name), onClose() })
 * Pad: D-pad / stick choose a key, Cross / Square press it, Circle cancels.  Keyboard: just type, Backspace deletes, Enter = OK, Esc = cancel. */
(function () {
  'use strict';
  const MAX = 16, ALLOWED = /^[A-Za-z0-9 .'\-]$/;
  let current = null;
  function open(o) {
    if (current) return false; o = o || {};
    let text = String(o.value || '').slice(0, MAX), shift = !text, nav = null, done = false;
    const p = o.player || null; if (p) p.uiOpen = true;
    const root = document.createElement('div'); root.id = 'modal-nameentry';
    root.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(2,6,23,.82);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;color:#f1f5f9;user-select:none';
    const key = (label, act, wide) => '<button type="button" data-k="' + act + '" style="min-width:' + (wide ? 92 : 40) + 'px;height:40px;margin:3px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#f1f5f9;font-weight:700"' + (act === 'cancel' ? ' data-close="1"' : '') + '>' + label + '</button>';
    const rows = ['1234567890', 'qwertyuiop', 'asdfghjkl\'', 'zxcvbnm.-'];
    root.innerHTML = '<div style="background:#0f172a;border:2px solid #64748b;border-radius:14px;padding:16px;text-align:center;max-width:96vw"><div id="ne-title" style="font-weight:800;margin-bottom:8px"></div><div id="ne-text" style="font-size:24px;min-height:34px;border-bottom:2px solid #38bdf8;margin:0 8px 10px;white-space:pre"></div>' +
      rows.map(r => '<div>' + r.split('').map(c => key(c, c === '\'' ? 'c:&#39;' : 'c:' + c)).join('') + '</div>').join('') +
      '<div>' + key('⇧ Shift', 'shift', true) + key('Space', 'space', true) + key('⌫ Delete', 'back', true) + '</div><div>' + key('✔ OK', 'ok', true) + key('✖ Cancel', 'cancel', true) + '</div></div>';
    root.querySelector('#ne-title').textContent = o.title || 'Name';
    document.body.appendChild(root);
    const draw = () => { root.querySelector('#ne-text').textContent = text + '▏'; root.querySelectorAll('[data-k^="c:"]').forEach(b => { const c = b.dataset.k.slice(2); b.textContent = shift ? c.toUpperCase() : c; }); };
    const type = (c) => { if (text.length < MAX && ALLOWED.test(c)) { text += c; shift = c === ' '; } draw(); };
    function finish(ok) {
      if (done) return; const name = text.trim(); if (ok && !name) return;   // an empty name is not accepted
      done = true; window.removeEventListener('keydown', onKey, true); if (nav) nav.stop(); root.remove(); current = null;
      if (p) { p.uiOpen = false; p.uiSuppressUntil = performance.now() + 300; }
      if (ok && o.onDone) o.onDone(name); if (o.onClose) o.onClose();
    }
    function press(k) {
      if (k === 'ok') return finish(true); if (k === 'cancel') return finish(false);
      if (k === 'shift') shift = !shift; else if (k === 'space') return type(' '); else if (k === 'back') { text = text.slice(0, -1); shift = !text; }
      else if (k.startsWith('c:')) { const c = k.slice(2); return type(shift ? c.toUpperCase() : c); }
      draw();
    }
    function onKey(e) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Enter') { if (!e.repeat) finish(true); } else if (e.key === 'Escape') finish(false); else if (e.key === 'Backspace') press('back'); else if (e.key.length === 1) type(e.key);
    }
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); });
    window.addEventListener('keydown', onKey, true);
    draw(); if (window.PadNav) nav = PadNav.attach(root, { onBack: () => finish(false) });
    current = { finish }; return true;
  }
  window.NameEntry = { open, active: () => !!current, close: () => { if (current) current.finish(false); } };
})();
