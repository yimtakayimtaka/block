/* PadNav - joypad (and keyboard-free) navigation for any plain DOM screen.  PadNav.attach(root, { block: true, onBack })
 *   D-pad / left stick: move the focus to the nearest button / checkbox / field in that direction (left / right also change a number field or a dropdown)
 *   Cross (X) / Square: press the focused button, tick a checkbox, open a field            Circle: the screen's [data-close] button (or onBack)
 * block: true also marks every player as "in a menu" so the map ignores the joypad while the screen is open. The screen may redraw itself - the focus is restored.
 */
(function () {
  'use strict';
  const SEL = 'button,input,select,textarea,[data-nav]';
  const style = document.createElement('style'); style.textContent = '.padnav-focus{outline:3px solid #38bdf8 !important;outline-offset:1px;border-radius:6px}'; document.head.appendChild(style);
  function attach(root, opts) {
    opts = opts || {}; let idx = 0, raf = 0, dead = false; const prev = {}, hold = {};
    const players = () => (window.QGame && QGame.players ? QGame.players() : []);
    const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled && e.type !== 'hidden'; };
    const items = () => Array.from(root.querySelectorAll(SEL)).filter(visible);
    const setFocus = (el) => { root.querySelectorAll('.padnav-focus').forEach(x => x.classList.remove('padnav-focus')); if (el) { el.classList.add('padnav-focus'); el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } };
    const cur = () => { const l = items(); return l[Math.min(idx, l.length - 1)] || null; };
    function move(dx, dy) {
      const l = items(); if (!l.length) return; const c = l[Math.min(idx, l.length - 1)], rc = c.getBoundingClientRect(), cx = rc.left + rc.width / 2, cy = rc.top + rc.height / 2; let best = -1, bs = 1e12;
      l.forEach((e, i) => { if (e === c) return; const r = e.getBoundingClientRect(), x = r.left + r.width / 2 - cx, y = r.top + r.height / 2 - cy, along = x * dx + y * dy, perp = Math.abs(x * dy) + Math.abs(y * dx); if (along <= 2) return; const s = along + perp * 2.2; if (s < bs) { bs = s; best = i; } });
      if (best < 0 && dy) { best = dy > 0 ? Math.min(l.length - 1, idx + 1) : Math.max(0, idx - 1); if (best === idx) return; }
      if (best >= 0) { idx = best; setFocus(l[best]); }
    }
    function adjust(el, dir) {
      if (el.tagName === 'SELECT') { el.selectedIndex = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + dir)); el.dispatchEvent(new Event('change', { bubbles: true })); return true; }
      if (el.tagName === 'INPUT' && el.type === 'number') { const st = parseFloat(el.step) || 1, mn = el.min !== '' ? +el.min : -1e9, mx = el.max !== '' ? +el.max : 1e9; el.value = String(Math.round(Math.max(mn, Math.min(mx, (+el.value || 0) + dir * st)) * 1000) / 1000); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; }
      if (el.tagName === 'INPUT' && el.type === 'range') { const st = parseFloat(el.step) || 1; el.value = String(+el.value + dir * st); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; }
      return false;
    }
    function press() { const e = cur(); if (!e) return; if (e.tagName === 'INPUT' && (e.type === 'checkbox' || e.type === 'radio')) e.click(); else if (e.tagName === 'BUTTON' || e.dataset.nav !== undefined) e.click(); else e.focus(); }
    function back() { const c = root.querySelector('[data-close]'); if (c) c.click(); else if (opts.onBack) opts.onBack(); else root.remove(); }
    const setBlock = (v) => { if (opts.block) players().forEach(p => { p.uiOpen = v; }); };
    function frame(now) {
      if (dead) return; if (!root.isConnected) return stop();
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [], st = { up: false, dn: false, lf: false, rt: false, a: false, b: false };
      for (const g of pads) { const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed), ax = g.axes[0] || 0, ay = g.axes[1] || 0; st.up = st.up || b(12) || ay < -0.6; st.dn = st.dn || b(13) || ay > 0.6; st.lf = st.lf || b(14) || ax < -0.6; st.rt = st.rt || b(15) || ax > 0.6; st.a = st.a || b(0) || b(2); st.b = st.b || b(1); }
      for (const k of ['up', 'dn', 'lf', 'rt']) {
        if (st[k]) { if (!prev[k]) { hold[k] = now + 380; fire(k); } else if (now > hold[k]) { hold[k] = now + 110; fire(k); } }
      }
      if (st.a && !prev.a) press(); if (st.b && !prev.b) back();
      Object.assign(prev, st); raf = requestAnimationFrame(frame);
    }
    function fire(k) { const e = cur(); if ((k === 'lf' || k === 'rt') && e && adjust(e, k === 'rt' ? 1 : -1)) return; move(k === 'lf' ? -1 : k === 'rt' ? 1 : 0, k === 'up' ? -1 : k === 'dn' ? 1 : 0); }
    const mo = new MutationObserver(() => { if (dead) return; const l = items(); if (!l.length) return; idx = Math.min(idx, l.length - 1); const f = root.querySelector('.padnav-focus'); if (!f) setFocus(l[idx]); });
    mo.observe(root, { childList: true, subtree: true });
    function stop() { if (dead) return; dead = true; cancelAnimationFrame(raf); mo.disconnect(); setBlock(false); }
    setBlock(true); setTimeout(() => { const l = items(); if (l.length) setFocus(l[0]); }, 30); prev.a = true; prev.b = true; raf = requestAnimationFrame(frame);
    return { stop, refocus() { const l = items(); if (l.length) setFocus(l[Math.min(idx, l.length - 1)]); } };
  }
  window.PadNav = { attach };
})();
