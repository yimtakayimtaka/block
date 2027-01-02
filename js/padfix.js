'use strict';

/* PadFix - tidies up what navigator.getGamepads() reports before the rest of the game reads it.
 *  - Quest Touch controllers seen as gamepads (outside the immersive view too) keep their stick on axes 2 and 3,
 *    one pad per hand: they are joined into one ordinary pad, so the left stick walks and the right stick turns.
 *  - A pad that reports its sticks unusually (only right and down work, say) can be set up by pushing each way once
 *    (Controls > Analogue sticks). The answer is remembered for that pad. */
(function () {
  const KEY = 'bf_padmap_v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
  let maps = load();
  const clamp = (v) => Math.max(-1, Math.min(1, v));

  // a "reading" says where one push of a stick shows up: { a: axis, rest, full } or { b: button }
  function amount(pad, r) {
    if (!r) return 0;
    if (r.b !== undefined) return pad.buttons[r.b]?.value || (pad.buttons[r.b]?.pressed ? 1 : 0);
    const span = r.full - r.rest; if (Math.abs(span) < 0.2) return 0;
    return Math.max(0, Math.min(1, ((pad.axes[r.a] ?? r.rest) - r.rest) / span));
  }
  function apply(pad, map) {
    if (!map) return pad;
    const axes = Array.from(pad.axes);
    while (axes.length < 4) axes.push(0);
    const used = new Set();
    const set = (i, neg, pos) => { if (neg || pos) axes[i] = clamp(amount(pad, pos) - amount(pad, neg)); };
    for (const r of Object.values(map)) if (r && r.b !== undefined) used.add(r.b);
    set(0, map.left, map.right); set(1, map.up, map.down); set(2, map.rleft, map.rright); set(3, map.rup, map.rdown);
    const off = { pressed: false, touched: false, value: 0 };
    return { id: pad.id, index: pad.index, connected: true, mapping: pad.mapping, vibrationActuator: pad.vibrationActuator, hapticActuators: pad.hapticActuators,
      axes, buttons: Array.from(pad.buttons, (b, n) => (used.has(n) ? off : b)) };
  }

  // which axis or button moved since `rest` was taken
  function detect(pad, rest) {
    let best = null, bd = 0.45;
    pad.axes.forEach((v, a) => { const d = Math.abs(v - (rest.axes[a] || 0)); if (d > bd) { bd = d; best = { a, rest: rest.axes[a] || 0, full: v }; } });
    if (best) return best;
    const b = pad.buttons.findIndex((x, i) => x && x.pressed && !rest.buttons[i]);
    return b >= 0 ? { b } : null;
  }

  const handOf = (p, i) => (p.hand === 'left' || p.hand === 'right' ? p.hand : /left/i.test(p.id) ? 'left' : /right/i.test(p.id) ? 'right' : i ? 'right' : 'left');
  const isXr = (p) => p && (p.mapping === 'xr-standard' || /(oculus|quest|meta).*touch/i.test(p.id));
  function tidy(raw) {
    const list = Array.from(raw || []);
    const xr = list.filter(isXr);
    const out = list.map((p) => (p && !isXr(p) ? apply(p, maps[p.id]) : null));
    if (xr.length && window.VRView) {
      const joined = window.VRView.buildPad(xr.map((p, i) => ({ handedness: handOf(p, i), gamepad: p })), window.StateStore?.state?.controls);
      if (joined) { const free = out.findIndex((p) => !p); const at = free >= 0 ? free : out.length; joined.index = at; out[at] = joined; }
    }
    return out;
  }

  // ---------------------------------------------------------------- set-up screen
  let real = null;
  const STEPS = [['left', 'LEFT stick: hold it LEFT'], ['up', 'LEFT stick: hold it UP'], ['right', 'LEFT stick: hold it RIGHT'], ['down', 'LEFT stick: hold it DOWN'],
    ['rleft', 'RIGHT stick: hold it LEFT'], ['rup', 'RIGHT stick: hold it UP'], ['rright', 'RIGHT stick: hold it RIGHT'], ['rdown', 'RIGHT stick: hold it DOWN']];
  function wizard() {
    if (typeof document === 'undefined' || document.getElementById('padfix')) return;
    const el = document.createElement('div'); el.id = 'padfix';
    el.style.cssText = 'position:fixed;inset:0;z-index:95;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.85);color:#f1f5f9;font:600 15px ui-sans-serif,system-ui,sans-serif';
    el.innerHTML = '<div style="text-align:center;max-width:420px;padding:20px"><div data-t style="font-size:19px;margin-bottom:12px"></div><div data-s style="color:#94a3b8;font-size:12px;margin-bottom:14px"></div>'
      + '<button data-a="skip" style="margin:0 6px;padding:8px 14px;border-radius:8px;background:#334155">Skip this one</button><button data-a="clear" style="margin:0 6px;padding:8px 14px;border-radius:8px;background:#b45309">Forget my setup</button><button data-a="close" style="margin:0 6px;padding:8px 14px;border-radius:8px;background:#b91c1c">Close (Esc)</button></div>';
    document.body.appendChild(el);
    const title = el.querySelector('[data-t]'), sub = el.querySelector('[data-s]');
    let id = null, rest = null, step = -1, held = null, since = 0, waitRelease = false, map = {};
    const close = () => { clearInterval(timer); window.removeEventListener('keydown', esc, true); el.remove(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const next = () => { step++; held = null; if (step >= STEPS.length) { if (id) { maps[id] = map; try { localStorage.setItem(KEY, JSON.stringify(maps)); } catch (e) { /* not saved */ } } title.textContent = 'Done. This pad is set up.'; sub.textContent = id || ''; clearInterval(timer); } };
    el.querySelector('[data-a="close"]').onclick = close;
    el.querySelector('[data-a="skip"]').onclick = () => { if (step >= 0 && step < STEPS.length) next(); };
    el.querySelector('[data-a="clear"]').onclick = () => { if (id) delete maps[id]; else maps = {}; try { localStorage.setItem(KEY, JSON.stringify(maps)); } catch (e) { /* not saved */ } close(); };
    window.addEventListener('keydown', esc, true);
    const snap = (p) => ({ axes: Array.from(p.axes), buttons: Array.from(p.buttons, (b) => !!b.pressed) });
    const timer = setInterval(() => {
      const pads = Array.from(real()).filter((p) => p && !isXr(p));
      const pad = id ? pads.find((p) => p.id === id) : pads[0];
      if (!pad) { title.textContent = 'Plug in the pad and press any button on it'; sub.textContent = ''; return; }
      const now = performance.now();
      if (step < 0) {   // first: everything at rest
        id = pad.id; title.textContent = 'Let go of both sticks'; sub.textContent = pad.id;
        if (!since) since = now; else if (now - since > 1200) { rest = snap(pad); next(); waitRelease = false; }
        return;
      }
      const r = detect(pad, rest);
      title.textContent = waitRelease ? 'Let go' : STEPS[step][1];
      sub.textContent = 'Step ' + (step + 1) + ' of ' + STEPS.length + ' · hold it for a moment';
      if (waitRelease) { if (!r) waitRelease = false; return; }
      const key = r ? (r.b !== undefined ? 'b' + r.b : 'a' + r.a + Math.sign(r.full - r.rest)) : null;
      if (key !== held) { held = key; since = now; return; }
      if (key && now - since > 600) { map[STEPS[step][0]] = r; waitRelease = true; next(); }
    }, 60);
  }

  const api = { apply, detect, tidy, wizard, maps: () => maps };
  if (typeof window !== 'undefined') {
    window.PadFix = api;
    if (typeof navigator !== 'undefined' && navigator.getGamepads) {
      const own = navigator.getGamepads;
      real = () => own.call(navigator) || [];
      try { Object.defineProperty(navigator, 'getGamepads', { configurable: true, writable: true, value: () => tidy(real()) }); } catch (e) { /* leave the browser's own */ }
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
