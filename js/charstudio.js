'use strict';

/*
 * Character Studio - framework + character screens.
 *   charstudio.js        UI toolkit, 3D viewport, input (pad / keys / mouse), character list, submenu, part swapping
 *   charstudio_edit.js   part editor, texture / UVW / face painting, point (vertex) editing
 *   charstudio_anim.js   animation editor and skeleton editor
 *
 * Pad: Cross select, Circle back, Square / Triangle contextual, L1 R1 previous / next, L2 R2 zoom, right stick orbit.
 * Keys: arrows/WASD move, Enter/Space = Cross, Esc/Backspace/B = Circle, F = Square, G = Triangle, [ ] = L1 R1, Delete = R1, PgUp/PgDn = L2/R2, Z = Select (undo).
 */
window.CharStudio = (() => {
  const state = StateStore.state;
  const S = {
    isOpen: false, root: null, ui: {}, stack: [], screen: null, modal: null, step: 0.05, loop: 0, last: 0,
    vp: null, preview: null, thumbQueue: [], padPrev: [], padHeld: {}, screens: {}, undo: null,
  };
  const STEPS = [0.01, 0.05, 0.1, 0.5, 1];
  const SLOT_ICON = { head: '🙂', face: '😀', hair: '💇', hat: '🎩', torso: '👕', arms: '💪', bottoms: '👖', shoes: '👟', tail: '🦊', back: '🎒', body: '🐾', legs: '🦵' };

  // ------------------------------------------------------------------ tiny DOM helper + styles
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    return e;
  }
  const CSS = `
  #cs-root{position:fixed;inset:0;z-index:120;background:#0a0f1d;color:#e2e8f0;font:13px/1.35 system-ui,Segoe UI,Roboto,sans-serif;display:none;flex-direction:column;user-select:none}
  #cs-root.open{display:flex}
  .cs-top{display:flex;align-items:center;gap:14px;padding:8px 14px;background:#111a30;border-bottom:1px solid #243049}
  .cs-top h1{font-size:15px;margin:0;color:#67e8f9;font-weight:800;letter-spacing:.04em}
  .cs-crumb{color:#94a3b8;font-size:12px;flex:1}
  .cs-tabs{display:flex;gap:4px;flex-wrap:wrap;flex:1;min-width:0}
  .cs-tab{padding:3px 8px;margin-bottom:2px;border-radius:7px;background:#16213a;border:1px solid #2a3a5c;color:#9fb0cf;cursor:pointer;font-size:12px;font-weight:600}
  .cs-tab.on{background:#0e7490;color:#fff;border-color:#22d3ee}
  .cs-body{flex:1;display:flex;min-height:0}
  .cs-col{display:flex;flex-direction:column;min-height:0;min-width:0}
  .cs-left{width:340px;border-right:1px solid #1d2943}
  .cs-center{flex:1;position:relative;background:#0d1426;isolation:isolate}
  .cs-reflayer{position:absolute;inset:0;overflow:hidden;z-index:-1;pointer-events:none}
  .cs-refimg{position:absolute;left:0;top:0;transform-origin:0 0;display:none;max-width:none;user-select:none;-webkit-user-drag:none}
  .cs-modebadge{position:absolute;left:50%;top:10px;transform:translateX(-50%);padding:5px 22px 6px;border:3px solid currentColor;border-radius:12px;background:#050a16e6;font:900 26px/1.1 system-ui,Segoe UI,Roboto,sans-serif;letter-spacing:.14em;text-transform:uppercase;text-shadow:0 0 14px currentColor;box-shadow:0 4px 20px #000a;pointer-events:none;white-space:nowrap}
  .cs-modebadge small{display:block;font:700 11px/1.2 system-ui,sans-serif;letter-spacing:.06em;text-transform:none;color:#cbd5e1;text-shadow:none;margin-top:2px;text-align:center}
  @keyframes csPop{0%{transform:translateX(-50%) scale(1.45);opacity:.2}100%{transform:translateX(-50%) scale(1);opacity:1}}
  .cs-reftool{position:absolute;right:10px;top:8px;display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:auto;font:600 12px system-ui,sans-serif}
  .cs-reftool .cs-rbtn{padding:5px 11px;border-radius:7px;background:#0b1224e6;border:1px solid #334155;color:#e2e8f0;cursor:pointer}
  .cs-reftool .cs-rbtn:hover{background:#18254a}
  .cs-reftool .cs-rbtn.on{background:#0e7490;border-color:#22d3ee;color:#fff}
  .cs-refpanel{display:none;flex-direction:column;gap:6px;min-width:230px;padding:9px 10px;background:#0b1224f2;border:1px solid #334155;border-radius:9px;color:#cbd5e1}
  .cs-refpanel.open{display:flex}
  .cs-refpanel .cs-rhead{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:#67e8f9}
  .cs-refpanel .cs-rrow{display:flex;align-items:center;gap:8px}
  .cs-refpanel .cs-rrow label{flex:1}
  .cs-refpanel input[type=range]{flex:1.4;accent-color:#22d3ee}
  .cs-refpanel .cs-rbtn.off{opacity:.45;pointer-events:none}
  .cs-right{width:370px;border-left:1px solid #1d2943}
  .cs-panel{flex:1;overflow-y:auto;padding:6px;scrollbar-width:thin}
  .cs-ptitle{padding:6px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#7c8db0;background:#0f1730;border-bottom:1px solid #1d2943}
  .cs-row{display:flex;align-items:center;gap:8px;padding:6px 9px;margin:2px 0;border-radius:7px;background:#121c35;border:1px solid transparent;cursor:pointer;min-height:30px}
  .cs-row:hover{background:#18254a}
  .cs-row.focus{border-color:#fbbf24;background:#1b2a52;box-shadow:0 0 0 1px #fbbf24 inset}
  .cs-panel.dim .cs-row.focus{border-color:#475569;box-shadow:none}
  .cs-row.hdr{background:none;border:none;color:#67e8f9;font-weight:800;font-size:11px;text-transform:uppercase;letter-spacing:.08em;margin-top:8px;cursor:default;min-height:22px}
  .cs-row.info{cursor:default;color:#94a3b8}
  .cs-row.danger .cs-lbl{color:#fca5a5}
  .cs-row.act{justify-content:center;font-weight:700;background:#14335a}
  .cs-lbl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .cs-sub{color:#8da0c4;font-size:11px}
  .cs-val{display:flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums;color:#fde68a;font-weight:700}
  .cs-val b{cursor:pointer;color:#67e8f9;padding:0 5px;font-size:14px}
  .cs-val input{width:64px;background:#0a1020;border:1px solid #fbbf24;color:#fff;border-radius:4px;padding:1px 4px}
  .cs-sw{width:20px;height:20px;border-radius:5px;border:1px solid #fff4;flex:none}
  .cs-th{width:38px;height:38px;border-radius:6px;background:#0d1426;flex:none;object-fit:contain}
  .cs-pick{width:min(760px,92vw);max-height:84vh;display:flex;flex-direction:column}
  .cs-pick .pgrid{display:grid;gap:8px;overflow:auto;padding:6px;max-height:60vh}
  .cs-pick .plist{display:flex;flex-direction:column;gap:3px;overflow:auto;padding:4px;max-height:60vh}
  .cs-pick .pit{padding:7px 12px;border:2px solid #22304f;border-radius:8px;background:#121c35;cursor:pointer;font-weight:600}
  .cs-pick .pit.on{border-color:#34d399}.cs-pick .pit.focus{border-color:#fbbf24;background:#1b2a52}
  .cs-pick .cs-card.on{border-color:#34d399}
  .cs-grid{display:grid;gap:5px;padding:6px}
  .cs-card{position:relative;background:#121c35;border:2px solid #22304f;border-radius:8px;padding:4px;font-size:11px;text-align:center;cursor:pointer}
  .cs-card:hover{background:#18254a}
  .cs-card.focus{border-color:#fbbf24;box-shadow:0 0 12px #fbbf2455}
  .cs-card.active{border-color:#34d399}
  .cs-panel.dim .cs-card.focus{border-color:#64748b;box-shadow:none}
  .cs-card img,.cs-card .ph{width:100%;aspect-ratio:1;object-fit:contain;background:#0b1224;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:24px}
  .cs-card .nm{margin-top:5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cs-card .sb{font-size:9px;color:#8da0c4}
  .cs-badge{position:absolute;top:5px;left:5px;background:#059669;color:#fff;border-radius:5px;font-size:9px;font-weight:800;padding:1px 5px}
  .cs-badge.u{background:#7c3aed;left:auto;right:5px}
  .cs-hints{display:flex;flex-wrap:wrap;gap:6px 16px;padding:7px 14px;background:#111a30;border-top:1px solid #243049;color:#9fb0cf;font-size:12px;min-height:32px}
  .cs-hints span b{display:inline-block;min-width:18px;text-align:center;background:#22304f;border-radius:5px;padding:0 5px;margin-right:4px;color:#fde68a}
  #cs-canvas{width:100%;height:100%;display:block;touch-action:none}
  .cs-vpinfo{position:absolute;left:10px;top:8px;color:#8da0c4;font-size:11px;pointer-events:none;text-shadow:0 1px 2px #000}
  .cs-toast{position:absolute;left:50%;bottom:48px;transform:translateX(-50%);background:#0e7490;color:#fff;padding:7px 16px;border-radius:9px;font-weight:700;opacity:0;transition:opacity .2s;pointer-events:none;z-index:5;max-width:80%}
  .cs-toast.on{opacity:1}
  .cs-modal{position:absolute;inset:0;background:#030612cc;display:flex;align-items:center;justify-content:center;z-index:9}
  .cs-mbox{background:#111a30;border:2px solid #22d3ee;border-radius:14px;padding:16px 18px;min-width:330px;max-width:560px;box-shadow:0 12px 50px #000a}
  .cs-mbox h2{margin:0 0 10px;font-size:15px;color:#67e8f9}
  .cs-mbtns{display:flex;flex-direction:column;gap:6px}
  .cs-mbtn{display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:9px;background:#18254a;border:1px solid #2a3a5c;cursor:pointer;font-weight:700}
  .cs-mbtn:hover{background:#21336a}
  .cs-mbtn.danger{color:#fca5a5}
  .cs-mbtn b{min-width:26px;text-align:center;background:#0b1224;border-radius:6px;padding:1px 6px;color:#fde68a;font-size:11px}
  .cs-pal{display:grid;grid-template-columns:repeat(8,1fr);gap:5px;margin:8px 0}
  .cs-pal div{aspect-ratio:1;border-radius:6px;border:2px solid transparent;cursor:pointer}
  .cs-pal div.focus{border-color:#fbbf24;transform:scale(1.12)}
  .cs-ptoks{display:flex;flex-wrap:wrap;gap:5px;margin:4px 0 8px}
  .cs-ptoks span{padding:3px 8px;border-radius:6px;background:#1c2a4f;border:2px solid transparent;cursor:pointer;font-size:11px}
  .cs-ptoks span.focus{border-color:#fbbf24}
  .cs-inp{width:100%;box-sizing:border-box;background:#0a1020;border:1px solid #475569;color:#fff;border-radius:7px;padding:7px 9px;font-size:14px}
  .cs-timeline{position:absolute;left:0;right:0;bottom:0;height:54px;background:#0b1224dd;border-top:1px solid #243049}
  .cs-timeline .tk{position:absolute;top:0;bottom:0;width:1px;background:#1e2b49}
  .cs-timeline .key{position:absolute;top:16px;width:9px;height:9px;margin-left:-4px;background:#fbbf24;transform:rotate(45deg)}
  .cs-timeline .ph{position:absolute;top:0;bottom:0;width:2px;background:#22d3ee}
  .cs-timeline .fl{position:absolute;top:36px;font-size:9px;color:#7c8db0;margin-left:2px}
  .cs-paintwrap{position:absolute;inset:0;display:flex;overflow:auto;background:transparent}
  .cs-paintwrap .pbox{position:relative;flex:none;margin:auto}
  .cs-paintwrap canvas{display:block;image-rendering:pixelated;background:#222;box-shadow:0 0 0 2px #334155;cursor:crosshair}
  .cs-paintwrap canvas.pcur{position:absolute;left:0;top:0;pointer-events:none;background:transparent;box-shadow:none;image-rendering:auto}
  .cs-paintwrap.refadj canvas{cursor:grab}
  `;

  // ------------------------------------------------------------------ colours
  const PALETTE = ['#000000', '#1e293b', '#475569', '#94a3b8', '#e2e8f0', '#ffffff', '#7f1d1d', '#b91c1c', '#ef4444', '#f97316', '#fbbf24', '#facc15', '#a3e635', '#22c55e', '#15803d', '#064e3b',
    '#14b8a6', '#22d3ee', '#38bdf8', '#2563eb', '#1e3a8a', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#fda4af', '#78350f', '#a16207', '#d4a373', '#fed7aa',
    '#f59e0b', '#fcd34d', '#fde68a', '#fbbf24', '#fb923c', '#c2410c', '#451a03', '#27272a'];
  const TOKEN_LABEL = { skin: 'Skin', shirt: 'Shirt', pants: 'Pants', accent: 'Accent', shoe: 'Shoe', hair: 'Hair' };

  // ------------------------------------------------------------------ list / grid panel
  class Panel {
    constructor(parent, o) {
      o = o || {};
      this.cols = o.cols || 1;
      this.title = o.title;
      this.el = h('div', { class: 'cs-panel' + (o.cls ? ' ' + o.cls : '') });
      if (this.cols > 1) this.el.appendChild(this.gridEl = h('div', { class: 'cs-grid', style: `grid-template-columns:repeat(${this.cols},1fr)` }));
      this.items = []; this.index = 0; this.dim = false;
      this.onMove = o.onMove || null;
      parent.appendChild(this.el);
    }
    host() { return this.gridEl || this.el; }
    focusable(i) { const it = this.items[i]; return !!it && it.kind !== 'header' && it.kind !== 'info' && !it.disabled; }
    set(items, keep) {
      const old = this.index;
      this.items = items.filter(Boolean);
      this.index = keep ? Math.min(old, this.items.length - 1) : 0;
      if (!this.focusable(this.index)) this.index = Math.max(0, this.items.findIndex((_, i) => this.focusable(i)));
      this.render();
    }
    setDim(d) { this.dim = d; this.el.classList.toggle('dim', d); }
    render() {
      const keepScroll = this.el.scrollTop;
      const host = this.host(); host.textContent = '';
      this.items.forEach((it, i) => host.appendChild(this.rowEl(it, i)));
      this.el.scrollTop = keepScroll;
      this.markFocus(true);
    }
    rerow(i) { const old = this.host().children[i]; if (old) this.host().replaceChild(this.rowEl(this.items[i], i), old); this.markFocus(false); }
    markFocus(scroll) {
      [...this.host().children].forEach((c, i) => c.classList.toggle('focus', i === this.index));
      const c = this.host().children[this.index];
      if (c && scroll && c.scrollIntoView) { try { c.scrollIntoView({ block: 'nearest' }); } catch { } }
    }
    setIndex(i, silent) { if (i === this.index || !this.items[i]) return; this.index = i; this.markFocus(true); if (!silent && this.onMove) this.onMove(this.items[i], i); }
    cur() { return this.items[this.index]; }
    move(dir) {
      const n = this.items.length; if (!n) return false;
      const step = (dir === 'up' || dir === 'left') ? -1 : 1;
      const stride = this.cols > 1 && (dir === 'up' || dir === 'down') ? this.cols : 1;
      let i = this.index;
      for (let guard = 0; guard < n; guard++) {
        i += step * stride;
        if (i < 0 || i >= n) return false;
        if (this.focusable(i)) { this.setIndex(i); return true; }
      }
      return false;
    }
    // left / right on a value row changes the value; returns true if consumed
    adjust(dir) {
      const it = this.cur(); if (!it) return false;
      const d = dir === 'left' ? -1 : 1;
      if (it.kind === 'num') { this.numAdd(it, d); return true; }
      if (it.kind === 'choice') {
        const opts = typeof it.options === 'function' ? it.options() : it.options; if (!opts.length) return true;
        const cur = opts.findIndex(o => o.v === it.get());
        const nxt = opts[(cur + d + opts.length) % opts.length];
        it.set(nxt.v); this.rerow(this.index); return true;
      }
      if (it.kind === 'toggle') { it.set(!it.get()); this.rerow(this.index); return true; }
      return false;
    }
    numAdd(it, d, mult) {
      const step = (it.step != null ? it.step : S.step) * (mult || 1);
      let v = (Number(it.get()) || 0) + d * step;
      if (it.min != null) v = Math.max(it.min, v);
      if (it.max != null) v = Math.min(it.max, v);
      v = Math.round(v * 10000) / 10000;
      it.set(v); this.rerow(this.index);
    }
    activate() {
      const it = this.cur(); if (!it) return;
      if (it.kind === 'toggle') { it.set(!it.get()); this.rerow(this.index); }
      else if (it.kind === 'color') pickColor(it.get(), it.tokens, (v) => { it.set(v); this.rerow(this.index); });
      else if (it.kind === 'text') prompt(it.label, it.get(), (v) => { if (v != null) { it.set(v); this.rerow(this.index); } });
      else if (it.kind === 'num') { const el = this.host().children[this.index]; const val = el && el.querySelector('.cs-val span'); if (val) this.editNum(it, val); }
      else if (it.kind === 'choice') {
        if (it.onSelect) { it.onSelect(it); return; }
        const opts = typeof it.options === 'function' ? it.options() : it.options;
        if (opts.length > 2 && !it.noPicker) pickOption(it.label.trim(), opts, it.get(), (v) => { it.set(v); this.rerow(this.index); });
        else this.adjust('right');
      }
      else if (it.onSelect) it.onSelect(it, this.index);
    }
    editNum(it, spanEl) {
      const inp = h('input', { type: 'number', step: 'any', value: it.get() });
      spanEl.replaceWith(inp); inp.focus(); inp.select();
      const done = (ok) => { if (ok && inp.value !== '') { let v = Number(inp.value); if (!isNaN(v)) { if (it.min != null) v = Math.max(it.min, v); if (it.max != null) v = Math.min(it.max, v); it.set(v); } } this.rerow(this.index); };
      inp.addEventListener('keydown', (e) => { if (e.code === 'Enter') { done(true); e.stopPropagation(); } else if (e.code === 'Escape') { done(false); e.stopPropagation(); } });
      inp.addEventListener('blur', () => done(true));
    }
    rowEl(it, i) {
      const click = (ev) => { if (!this.focusable(i)) return; this.setIndex(i); if (ev && ev.target && ev.target.closest && ev.target.closest('.cs-val b, .cs-val input')) return; this.activate(); };
      if (it.kind === 'header') return h('div', { class: 'cs-row hdr' }, it.label);
      if (it.kind === 'card') {
        return h('div', { class: 'cs-card' + (it.active ? ' active' : ''), onclick: click },
          it.badge ? h('div', { class: 'cs-badge' }, it.badge) : null, it.badge2 ? h('div', { class: 'cs-badge u' }, it.badge2) : null,
          this.thumbEl(it), h('div', { class: 'nm' }, it.label), it.sub ? h('div', { class: 'sb' }, it.sub) : null);
      }
      const cls = 'cs-row' + (it.kind === 'info' ? ' info' : '') + (it.kind === 'action' ? ' act' : '') + (it.danger ? ' danger' : '');
      const row = h('div', { class: cls, onclick: click });
      if (it.thumb !== undefined && it.kind !== 'action') row.appendChild(this.thumbEl(it, 'cs-th'));
      row.appendChild(h('span', { class: 'cs-lbl' }, it.label, it.sub ? h('div', { class: 'cs-sub' }, typeof it.sub === 'function' ? it.sub() : it.sub) : null));
      if (it.kind === 'num') {
        const dec = it.dec != null ? it.dec : 2;
        const key = it.keyed ? '◆ ' : '';
        row.appendChild(h('span', { class: 'cs-val' }, key, h('b', { onclick: (e) => { e.stopPropagation(); this.setIndex(i); this.numAdd(it, -1); } }, '◀'),
          h('span', { ondblclick: (e) => { e.stopPropagation(); this.setIndex(i); this.editNum(it, e.target); } }, Number(it.get()).toFixed(dec) + (it.unit || '')),
          h('b', { onclick: (e) => { e.stopPropagation(); this.setIndex(i); this.numAdd(it, 1); } }, '▶')));
      } else if (it.kind === 'choice') {
        const opts = typeof it.options === 'function' ? it.options() : it.options;
        const cur = opts.find(o => o.v === it.get());
        row.appendChild(h('span', { class: 'cs-val' }, h('b', { onclick: (e) => { e.stopPropagation(); this.setIndex(i); this.adjust('left'); } }, '◀'), cur ? cur.l : '—',
          h('b', { onclick: (e) => { e.stopPropagation(); this.setIndex(i); this.adjust('right'); } }, '▶')));
      } else if (it.kind === 'toggle') row.appendChild(h('span', { class: 'cs-val' }, it.get() ? '● ON' : '○ off'));
      else if (it.kind === 'color') {
        const v = it.get(); const real = typeof v === 'string' && v[0] === '@' ? CharRig.resolveColor(v, studioColors()) : v;
        row.appendChild(h('span', { class: 'cs-val' }, typeof v === 'string' && v[0] === '@' ? v.slice(1) : v, h('span', { class: 'cs-sw', style: `background:${real}` })));
      } else if (it.kind === 'text') row.appendChild(h('span', { class: 'cs-val' }, String(it.get())));
      else if (it.kind === 'info' && it.get) row.appendChild(h('span', { class: 'cs-val' }, String(it.get())));
      else if (it.value != null) row.appendChild(h('span', { class: 'cs-val' }, typeof it.value === 'function' ? it.value() : it.value));
      return row;
    }
    thumbEl(it, cls) {
      const url = typeof it.thumb === 'function' ? it.thumb() : it.thumb;
      if (url) return h('img', { src: url, class: cls || '' });
      if (it.thumbLazy) { const img = h('img', { class: cls || '', style: 'visibility:hidden' }); queueThumb(it.thumbLazy, (u) => { if (u) { img.src = u; img.style.visibility = 'visible'; } }); return img; }
      return h('div', { class: cls ? 'cs-th' : 'ph' }, it.icon || '');
    }
  }

  function queueThumb(fn, cb) { S.thumbQueue.push({ fn, cb }); }
  function pumpThumbs() {
    let n = 0;
    while (S.thumbQueue.length && n++ < 3) { const t = S.thumbQueue.shift(); let u = null; try { u = t.fn(); } catch (e) { console.warn('thumb', e); } t.cb(u); }
  }

  // ------------------------------------------------------------------ modals
  function openModal(spec) { closeModal(); S.modal = spec; const box = h('div', { class: 'cs-mbox' }); spec.box = box; spec.el = h('div', { class: 'cs-modal' }, box); S.ui.main.appendChild(spec.el); if (spec.build) spec.build(box); return spec; }
  function closeModal() { if (S.modal && S.modal.el) S.modal.el.remove(); S.modal = null; }
  const GLYPH = { cross: '✕', circle: '○', square: '◻', triangle: '△', l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2', select: 'Sel', start: 'Start' };
  function menuModal(title, buttons, extra) {
    const m = openModal(Object.assign({
      buttons,
      build(box) {
        box.appendChild(h('h2', null, title));
        if (extra && extra.note) box.appendChild(h('div', { class: 'cs-sub', style: 'margin-bottom:8px' }, extra.note));
        const wrap = h('div', { class: 'cs-mbtns' });
        for (const b of buttons) wrap.appendChild(h('div', { class: 'cs-mbtn' + (b.danger ? ' danger' : ''), onclick: () => { closeModal(); b.run && b.run(); } }, h('b', null, GLYPH[b.key] || b.key), b.label));
        box.appendChild(wrap);
      },
      onAction(a) {
        const b = buttons.find(x => x.key === a);
        if (b) { closeModal(); b.run && b.run(); return; }
        if (a === 'circle' && !buttons.some(x => x.key === 'circle')) closeModal();
      },
    }, extra || {}));
    return m;
  }
  // Option picker: 2D navigation (arrows / D-pad / stick), ✕ picks, ○ cancels.
  // options: [{v, l, sub?, icon?, thumb? | thumbLazy? | prims? | cfg?}] - any option with a 3D representation turns the list into preview tiles.
  function pickOption(title, options, curV, cb) {
    options = options || [];
    const visual = options.some(o => o.thumb || o.thumbLazy || (o.prims && o.prims.length) || o.cfg);
    const cols = visual ? Math.min(5, Math.max(3, Math.ceil(Math.sqrt(options.length)))) : 1;
    let idx = Math.max(0, options.findIndex(o => o.v === curV));
    let els = [];
    const mark = () => { els.forEach((e, i) => e.classList.toggle('focus', i === idx)); const e = els[idx]; if (e && e.scrollIntoView) { try { e.scrollIntoView({ block: 'nearest' }); } catch { } } };
    const pick = (i) => { const o = options[i]; if (!o) return; closeModal(); cb(o.v, o); };
    const thumbOf = (o) => {
      if (o.thumb) return typeof o.thumb === 'function' ? o.thumb() : o.thumb;
      if (o.prims && o.prims.length) return CharRig.renderObject(CharRig.buildPrimsGroup(o.prims, {}), { cacheKey: 'pk' + JSON.stringify(o.prims).length + ':' + (o.key || o.v) });
      if (o.cfg) return CharRig.renderThumb(o.cfg, { cacheKey: o.key || ('pkc' + o.v) });
      return o.thumbLazy ? o.thumbLazy() : null;
    };
    openModal({
      build(box) {
        box.classList.add('cs-pick');
        box.appendChild(h('h2', null, title));
        const host = h('div', { class: visual ? 'pgrid' : 'plist', style: visual ? 'grid-template-columns:repeat(' + cols + ',1fr)' : '' });
        options.forEach((o, i) => {
          let el;
          if (visual) {
            const img = h('img', { style: 'visibility:hidden' }); const ph = h('div', { class: 'ph' }, o.icon || '');
            const holder = h('div', null, ph);
            queueThumb(() => thumbOf(o), (u) => { if (u) { img.src = u; img.style.visibility = 'visible'; holder.textContent = ''; holder.appendChild(img); } });
            el = h('div', { class: 'cs-card' + (o.v === curV ? ' on' : ''), onclick: () => pick(i) }, holder, h('div', { class: 'nm' }, o.l), o.sub ? h('div', { class: 'sb' }, o.sub) : null);
          } else el = h('div', { class: 'pit' + (o.v === curV ? ' on' : ''), onclick: () => pick(i) }, (o.icon ? o.icon + ' ' : '') + o.l, o.sub ? h('span', { class: 'cs-sub', style: 'margin-left:8px' }, o.sub) : null);
          els.push(el); host.appendChild(el);
        });
        box.appendChild(host);
        box.appendChild(h('div', { class: 'cs-sub', style: 'margin-top:6px' }, '✕ choose   ○ cancel   arrows / D-pad move'));
        mark();
      },
      onAction(a) {
        const n = options.length; if (!n) { if (a === 'circle' || a === 'cross') closeModal(); return; }
        const step = a === 'left' ? -1 : a === 'right' ? 1 : a === 'up' ? -cols : a === 'down' ? cols : 0;
        if (step) { const j = idx + step; if (j >= 0 && j < n) idx = j; else if (cols === 1) idx = (idx + step + n) % n; mark(); }
        else if (a === 'cross' || a === 'square') pick(idx);
        else if (a === 'circle') closeModal();
        else if (a === 'l1') { idx = Math.max(0, idx - cols * 3); mark(); } else if (a === 'r1') { idx = Math.min(n - 1, idx + cols * 3); mark(); }
      },
    });
  }
  function confirmModal(msg, yes, no) {
    menuModal(msg, [{ key: 'cross', label: 'Yes', run: yes }, { key: 'circle', label: 'No', run: no }]);
  }
  function prompt(label, value, cb) {
    let inp;
    openModal({
      build(box) { box.appendChild(h('h2', null, label)); inp = h('input', { class: 'cs-inp', value: value == null ? '' : String(value), maxlength: 40 }); box.appendChild(inp); box.appendChild(h('div', { class: 'cs-sub', style: 'margin-top:8px' }, 'Enter = OK   Esc = cancel')); setTimeout(() => { inp.focus(); inp.select(); }, 20); inp.addEventListener('keydown', (e) => { if (e.code === 'Enter') { e.stopPropagation(); closeModal(); cb(inp.value); } else if (e.code === 'Escape') { e.stopPropagation(); closeModal(); } }); },
      onAction(a) { if (a === 'circle') closeModal(); if (a === 'cross') { const v = inp.value; closeModal(); cb(v); } },
    });
  }
  function studioColors() { const c = (S.screen && S.screen.colorCtx && S.screen.colorCtx()) || state.character || {}; return c; }
  function pickColor(cur, tokens, cb) {
    let idx = Math.max(0, PALETTE.indexOf(typeof cur === 'string' ? cur.toLowerCase() : ''));
    let zone = 'pal'; let tokIdx = 0;
    const toks = tokens ? CharRig.COLOR_TOKENS.map(t => '@' + t) : [];
    let palEl, tokEl, hex;
    const refresh = () => { [...palEl.children].forEach((c, i) => c.classList.toggle('focus', zone === 'pal' && i === idx)); if (tokEl) [...tokEl.children].forEach((c, i) => c.classList.toggle('focus', zone === 'tok' && i === tokIdx)); };
    openModal({
      build(box) {
        box.appendChild(h('h2', null, 'Pick a colour'));
        if (toks.length) { box.appendChild(h('div', { class: 'cs-sub' }, 'Character colour slot (follows the character\'s colours)')); tokEl = h('div', { class: 'cs-ptoks' }, toks.map((t, i) => h('span', { onclick: () => { closeModal(); cb(t); } }, TOKEN_LABEL[t.slice(1)]))); box.appendChild(tokEl); }
        palEl = h('div', { class: 'cs-pal' }, PALETTE.map((c, i) => h('div', { style: `background:${c}`, onclick: () => { closeModal(); cb(c); } })));
        box.appendChild(palEl);
        hex = h('input', { class: 'cs-inp', placeholder: '#rrggbb  (type a custom colour, Enter)', value: typeof cur === 'string' && cur[0] === '#' ? cur : '' });
        hex.addEventListener('keydown', (e) => { if (e.code === 'Enter') { e.stopPropagation(); if (/^#[0-9a-f]{6}$/i.test(hex.value)) { closeModal(); cb(hex.value.toLowerCase()); } } else if (e.code === 'Escape') { e.stopPropagation(); closeModal(); } });
        box.appendChild(hex);
        refresh();
      },
      onAction(a) {
        if (a === 'circle') return closeModal();
        if (a === 'cross') { closeModal(); cb(zone === 'tok' ? toks[tokIdx] : PALETTE[idx]); return; }
        if (zone === 'pal') {
          if (a === 'left') idx = Math.max(0, idx - 1); else if (a === 'right') idx = Math.min(PALETTE.length - 1, idx + 1);
          else if (a === 'down') idx = Math.min(PALETTE.length - 1, idx + 8);
          else if (a === 'up') { if (idx < 8 && toks.length) zone = 'tok'; else idx = Math.max(0, idx - 8); }
        } else {
          if (a === 'left') tokIdx = Math.max(0, tokIdx - 1); else if (a === 'right') tokIdx = Math.min(toks.length - 1, tokIdx + 1); else if (a === 'down') zone = 'pal';
        }
        refresh();
      },
    });
  }

  // ------------------------------------------------------------------ toast / hints
  let toastTimer = 0;
  function toast(msg, ms) { const t = S.ui.toast; t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms || 2200); }
  function setHints(list) { S.ui.hints.textContent = ''; for (const [k, t] of list) S.ui.hints.appendChild(h('span', null, h('b', null, GLYPH[k] || k), t)); }
  const NAV_HINT = [['↑↓←→', 'Move'], ['R-stick', 'Orbit view'], ['L2/R2', 'Zoom']];

  // ------------------------------------------------------------------ 3D viewport
  function ensureViewport() {
    if (S.vp) return S.vp;
    const canvas = h('canvas', { id: 'cs-canvas' });
    let renderer;
    // alpha: true so a reference image behind the canvas can show through (the clear colour is only made transparent while one is shown)
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch (e) { console.warn('Studio viewport unavailable', e); renderer = null; }
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3b4660, 1.0));
    const d = new THREE.DirectionalLight(0xffffff, 0.9); d.position.set(3, 6, 4); scene.add(d);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 80);
    if (renderer && renderer.setClearColor) renderer.setClearColor(0x0d1426, 1);
    const floor = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 40), new THREE.MeshBasicMaterial({ color: 0x1e3a5f, side: THREE.DoubleSide }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.01; scene.add(floor);
    const group = new THREE.Group(); scene.add(group);
    S.vp = { canvas, renderer, scene, camera, group, yaw: 0.5, pitch: 0.18, dist: 3.4, target: [0, 0.85, 0], auto: true, w: 0, h: 0, drag: null, floor };
    const vp = S.vp;
    const scrPointer = (kind, e) => !!(S.screen && S.screen.onPointer && S.screen.onPointer(kind, e, vp) === true);
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); if (S.screen && S.screen.onContext) S.screen.onContext(e); });
    canvas.addEventListener('pointerdown', (e) => { try { canvas.setPointerCapture(e.pointerId); } catch { } if (scrPointer('down', e)) { vp.drag = null; return; } vp.drag = { x: e.clientX, y: e.clientY, moved: 0, button: e.button }; });
    canvas.addEventListener('pointermove', (e) => {
      if (scrPointer('move', e)) return;
      if (!vp.drag) { if (S.screen && S.screen.onHover) S.screen.onHover(e, vp); return; }
      const dx = e.clientX - vp.drag.x, dy = e.clientY - vp.drag.y; vp.drag.x = e.clientX; vp.drag.y = e.clientY; vp.drag.moved += Math.abs(dx) + Math.abs(dy);
      if (S.screen && S.screen.onDrag && S.screen.onDrag(dx, dy, e, vp)) return;
      vp.yaw -= dx * 0.01; vp.pitch = Math.max(-1.2, Math.min(1.4, vp.pitch + dy * 0.01)); vp.auto = false;
    });
    canvas.addEventListener('pointerup', (e) => { if (scrPointer('up', e)) { vp.drag = null; return; } const dr = vp.drag; vp.drag = null; if (dr && dr.moved < 5 && S.screen && S.screen.onPick) S.screen.onPick(pick(e), e); });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (S.screen && S.screen.onWheel && S.screen.onWheel(e) === true) return; vp.dist = Math.max(0.6, Math.min(14, vp.dist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: false });
    return vp;
  }
  function pick(e) {
    const vp = S.vp; if (!vp.renderer || !THREE.Raycaster) return null;
    const r = vp.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, vp.camera);
    const hits = rc.intersectObjects(vp.group.children, true);
    for (const h of hits) {   // the shape may be a child of an added part's group: walk up to the object that carries the shape id
      let o = h.object; while (o && !(o.userData && o.userData.primId)) o = o.parent;
      if (o) return o;
    }
    return null;
  }
  function fitViewport() {
    const vp = S.vp; if (!vp || !vp.renderer) return;
    const host = vp.canvas.parentElement; if (!host) return;
    const w = host.clientWidth | 0, hgt = host.clientHeight | 0;
    if (w && hgt && (w !== vp.w || hgt !== vp.h)) { vp.w = w; vp.h = hgt; vp.renderer.setSize(w, hgt, false); vp.camera.aspect = w / hgt; vp.camera.updateProjectionMatrix(); if (S.screen && S.screen.onResize) S.screen.onResize(w, hgt); }
  }
  function updateCamera(dt) {
    const vp = S.vp; if (vp.auto && !S.noAuto) vp.yaw += dt * 0.5;
    const cp = Math.cos(vp.pitch);
    vp.camera.position.set(vp.target[0] + Math.sin(vp.yaw) * cp * vp.dist, vp.target[1] + Math.sin(vp.pitch) * vp.dist, vp.target[2] + Math.cos(vp.yaw) * cp * vp.dist);
    vp.camera.lookAt(vp.target[0], vp.target[1], vp.target[2]);
    if (vp.camera.updateMatrixWorld) vp.camera.updateMatrixWorld();
  }
  function viewFor(skelId) { const s = CharRig.getSkeleton(skelId); const v = (s && s.view) || { y: 0.85, d: 3.5 }; S.vp.target = [0, v.y, 0]; S.vp.dist = v.d; }

  // ------------------------------------------------------------------ reference (background) images
  // A picture to trace over. Purely a visual aid: it is never saved with the character and lives only while the studio page is open.
  // Each screen / view keeps its own entry (quick edit: one per view, so a "front" and a "side" sketch can sit side by side; the
  // texture screen has one). The screen decides where the picture sits on screen (corners) so that it follows that screen's own
  // pan / zoom / orbit; this module only loads the picture, draws it behind the canvas, fades the model in front of it and
  // hands the screens a ready made file picker.
  const REFS = {};
  const ref = {
    entry(key) { return REFS[key] || (REFS[key] = { key, img: null, url: '', name: '', alpha: 1, x: 0, y: 0, w: 1, plane: null, placed: false }); },
    has(e) { return !!(e && e.img && e.img.naturalWidth); },
    aspect(e) { return e.img.naturalHeight / e.img.naturalWidth; }, // height / width
    load(e, file, done) {
      if (!file) return;
      const rd = new FileReader();
      rd.onload = () => {
        const img = new Image();
        img.onload = () => { e.img = img; e.url = rd.result; e.name = file.name || 'image'; e.placed = false; e.alpha = Math.min(e.alpha, 0.6); done && done(e); };
        img.onerror = () => toast('That file is not an image');
        img.src = rd.result;
      };
      rd.onerror = () => toast('Could not read that file');
      rd.readAsDataURL(file);
    },
    pick(e, done) {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp,image/gif'; inp.style.display = 'none'; document.body.appendChild(inp);
      inp.onchange = () => { ref.load(e, inp.files && inp.files[0], done); inp.remove(); };
      try { inp.click(); } catch (err) { toast('Could not open the file picker here'); inp.remove(); }
    },
    clear(e) { e.img = null; e.url = ''; e.name = ''; e.placed = false; e.alpha = 1; },
    hide() { if (S.ui.refImg) S.ui.refImg.style.display = 'none'; },
    // corners: four [x, y] points in canvas pixels for the picture's top-left, top-right, bottom-right, bottom-left (null = hide)
    place(e, corners) {
      const im = S.ui.refImg; if (!im) return;
      if (!corners || !ref.has(e)) { im.style.display = 'none'; return; }
      if (im._url !== e.url) { im.src = e.url; im._url = e.url; }
      const w = e.img.naturalWidth, hh = e.img.naturalHeight, [p0, p1, p2, p3] = corners;
      const dx1 = p1[0] - p2[0], dx2 = p3[0] - p2[0], dx3 = p0[0] - p1[0] + p2[0] - p3[0], dy1 = p1[1] - p2[1], dy2 = p3[1] - p2[1], dy3 = p0[1] - p1[1] + p2[1] - p3[1];
      let a, b, g = 0, k = 0, d, f;
      if (Math.abs(dx3) < 1e-6 && Math.abs(dy3) < 1e-6) { a = p1[0] - p0[0]; b = p3[0] - p0[0]; d = p1[1] - p0[1]; f = p3[1] - p0[1]; }
      else { const den = dx1 * dy2 - dx2 * dy1; if (Math.abs(den) < 1e-9) { im.style.display = 'none'; return; } g = (dx3 * dy2 - dx2 * dy3) / den; k = (dx1 * dy3 - dx3 * dy1) / den; a = p1[0] - p0[0] + g * p1[0]; b = p3[0] - p0[0] + k * p3[0]; d = p1[1] - p0[1] + g * p1[1]; f = p3[1] - p0[1] + k * p3[1]; }
      const e0 = p0[0], f0 = p0[1];
      // (u, v) in the unit square -> screen; css wants it in picture pixels, as a column-major matrix3d
      const m = [a / w, d / w, 0, g / w, b / hh, f / hh, 0, k / hh, 0, 0, 1, 0, e0, f0, 0, 1];
      const css = 'matrix3d(' + m.map(v => (Math.abs(v) < 1e-12 ? 0 : +v.toFixed(8))).join(',') + ')';
      if (im.style.width !== w + 'px') { im.style.width = w + 'px'; im.style.height = hh + 'px'; }
      if (im._css !== css) { im.style.transform = css; im._css = css; }
      im.style.display = 'block';
    },
    // fade the model drawn in front of the picture (materials only, so selection overlays stay crisp). Safe to repeat.
    fade(rig, a) {
      if (!rig || !rig._mats) return;
      for (const m of rig._mats) {
        const ud = m.userData || (m.userData = {});
        if (ud.baseOp === undefined) { ud.baseOp = typeof m.opacity === 'number' ? m.opacity : 1; ud.baseTr = !!m.transparent; }
        m.opacity = ud.baseOp * a; m.transparent = ud.baseTr || a < 1; m.depthWrite = a >= 1; m.needsUpdate = true;
      }
    },
    // let the page behind the canvas (the picture) show through the 3D viewport
    backdrop(on) { const vp = S.vp; if (vp && vp.renderer && vp.renderer.setClearColor) vp.renderer.setClearColor(0x0d1426, on ? 0 : 1); },
  };

  // ---- preview rig (what the centre viewport shows)
  function setPreview(cfg, opts, anim) {
    const vp = ensureViewport();
    clearPreview();
    if (!cfg) return;
    const p = S.preview = { cfg, opts: opts || {}, anim: anim || null, time: 0, playing: true, rig: null };
    try { p.rig = CharRig.buildRig(cfg, Object.assign({ bare: true }, p.opts)); } catch (e) { console.error(e); toast('Could not build this character: ' + e.message, 4000); return; }
    vp.group.add(p.rig.root);
    if (S.screen && S.screen.afterRebuild) S.screen.afterRebuild(p.rig);
  }
  // a plain three.js group as the preview (fish, anything that is not a CharRig character); tick(dt,t) animates it
  function setPreviewGroup(group, tick) {
    const vp = ensureViewport(); clearPreview(); if (!group) return;
    S.preview = { cfg: null, opts: {}, anim: null, time: 0, playing: true, rig: null, custom: { group, tick } }; vp.group.add(group);
  }
  function clearPreview() {
    const p = S.preview; if (!p) return;
    if (p.custom) { S.vp.group.remove(p.custom.group); S.preview = null; return; }
    if (p.rig) { S.vp.group.remove(p.rig.root); CharRig.disposeRig(p.rig); }
    S.preview = null;
  }
  function rebuildPreview() { const p = S.preview; if (p && !p.custom) setPreview(p.cfg, p.opts, p.anim); }
  function tickPreview(dt) {
    const p = S.preview; if (p && p.custom) { p.time += dt; if (p.custom.tick) p.custom.tick(dt, p.time); return; }
    if (!p || !p.rig) return;
    p.time += dt;
    const rig = p.rig;
    if (p.still) return; // quick edit: keep the model perfectly still so picking and dragging stay exact
    if (p.freeze) { /* screens (animation editor) pose the rig themselves */ }
    else if (p.anim) {
      const dur = CharRig.animDuration(p.anim);
      if (!p.anim.loop && p.time > dur + (p.anim.hold ? 99999 : 0.6)) { p.time = 0; }
      CharRig.playAt(rig, p.anim, p.anim.loop ? p.time : Math.min(p.time, dur));
    } else {
      const idle = CharRig.listAnimations(rig.skeleton.id).find(a => a.category === 'idle');
      if (idle) CharRig.playAt(rig, idle, p.time);
    }
    CharRig.updateMotion(rig, p.time, 0);
  }

  // ------------------------------------------------------------------ character helpers
  const chars = () => state.savedCharacters;
  const isPlayable = (c) => !!(CharRig.getSkeleton(c.skeleton || 'humanoid') || {}).playable;
  function thumbOf(cfg) { return CharRig.renderThumb(cfg, {}); }
  function uniqueName(base, ignoreIdx) {
    let n = base, i = 2; const taken = (x) => chars().some((c, k) => k !== ignoreIdx && c.name === x);
    while (taken(n)) n = base.replace(/ \d+$/, '') + ' ' + i++;
    return n;
  }
  function persistChars(msg) {
    StateStore.saveAllSettings();
    CharRig.saveCharacterPresets(chars().map(c => JSON.parse(JSON.stringify(c)))).then(w => { if (msg) toast(msg + (w === 'file' ? ' — written to data/characters.json' : '')); });
  }
  function equip(cfg) {
    state.character = CharRig.clone(cfg);
    StateStore.saveAllSettings();
    window.GameplayEngine?.syncPlayerRigsWithCharacter?.();
    window.UIEngine?.updateMenuSummary?.();
    window.UIEngine?.updateMenuBadgeCanvas?.();
  }
  function newCharacter(skelId) {
    skelId = skelId || 'humanoid';
    const skel = CharRig.getSkeleton(skelId);
    const base = skelId === 'humanoid' ? CharRig.clone(GameConfig.DEFAULT_CHARACTER) : { skinColor: '#c08a4b', shirtColor: '#10b981', pantsColor: '#1e293b', accentColor: '#451a03', shoeColor: '#334155', hairColor: '#451a03' };
    base.name = uniqueName(skelId === 'humanoid' ? 'New Hero' : 'New ' + skel.name.split(' ')[0]);
    base.skeleton = skelId;
    base.parts = {};
    for (const sl of skel.slots) { const list = sl.kind === 'face' ? CharRig.getItems('char_faces.json') : CharRig.listParts(skel, sl.id); base.parts[sl.id] = sl.accessory ? null : (list[0] ? list[0].id : null); }
    if (skelId === 'humanoid') { base.parts.head = 'cube'; base.parts.face = 'classic'; base.parts.torso = 'tee'; base.parts.arms = 'blocky'; base.parts.bottoms = 'trousers'; base.parts.shoes = 'boots'; }
    base.anims = {};
    return CharRig.normalizeChar(base);
  }
  function copyCharacter(i) {
    const c = CharRig.clone(chars()[i]); c.name = uniqueName(c.name + ' copy'); chars().splice(i + 1, 0, c); persistChars(); toast('Copied → "' + c.name + '"'); return i + 1;
  }
  function deleteCharacter(i) {
    const list = chars(); const c = list[i];
    const sameKind = list.filter(x => isPlayable(x) === isPlayable(c));
    if (isPlayable(c) && sameKind.length <= 1) { toast('You need at least one playable character'); return false; }
    list.splice(i, 1);
    S.undo = { kind: 'char', item: c, at: i };
    if (state.character && state.character.name === c.name) { const f = list.find(isPlayable); if (f) equip(f); }
    persistChars(); toast('Deleted "' + c.name + '"  —  press Select / Z to undo', 4000); return true;
  }
  function undoDelete() {
    const u = S.undo; if (!u) return toast('Nothing to undo');
    S.undo = null;
    if (u.kind === 'char') { chars().splice(Math.min(u.at, chars().length), 0, u.item); persistChars('Restored "' + u.item.name + '"'); }
    else if (u.kind === 'item') { CharRig.saveItem(u.file, u.item).then(() => toast('Restored "' + (u.item.name || u.item.id) + '"')); }
    if (S.screen && S.screen.refresh) S.screen.refresh();
  }

  // ------------------------------------------------------------------ screen stack
  function registerScreen(name, factory) { S.screens[name] = factory; }
  function go(name, params) { const f = S.screens[name]; if (!f) return console.warn('no screen', name); const scr = f(params || {}); scr.name = name; S.stack.push(scr); enterScreen(scr); }
  function back() { if (S.stack.length <= 1) return close(); const old = S.stack.pop(); if (old.exit) old.exit(); enterScreen(S.stack[S.stack.length - 1], true); }
  function replace(name, params) { const old = S.stack.pop(); if (old && old.exit) old.exit(); go(name, params); }
  // preview effects (particles / spell animations) belong to the screen or tab that started them: stop them whenever the view changes
  function stopPreviewFx() { S.fxTick = null; try { if (window.ParticleEngine) ParticleEngine.clear(); if (window.SpellEngine) SpellEngine.clear(); } catch (e) { /* ignore */ } }
  // a screen that pushes another screen on top of itself (e.g. voxel editor -> part editor) can remove what it put into the 3D view via scr.suspend()
  function suspendTop() { const t = S.screen; if (t && t.suspend) { try { t.suspend(); } catch (e) { console.warn(e); } } }
  function enterScreen(scr, returning) {
    suspendTop(); closeModal(); stopPreviewFx();
    S.screen = scr;
    const ui = S.ui;
    ui.left.textContent = ''; ui.right.textContent = ''; ui.leftTitle.textContent = ''; ui.rightTitle.textContent = ''; ui.tabs.textContent = '';
    ui.leftCol.style.display = ''; ui.rightCol.style.display = ''; ui.leftCol.style.width = ''; ui.rightCol.style.width = '';
    S.keysDown = S.keysDown || new Set();
    placeViewport(ui.center);
    ui.overlay.textContent = '';
    ref.hide(); ref.backdrop(false); // a screen that uses a reference image turns it back on itself
    S.noAuto = false;
    if (scr.enter) scr.enter(returning);
    ui.crumb.textContent = S.stack.map(s => s.title || s.name).join('  ›  ');
    if (scr.hints) setHints(scr.hints);
    fitViewport();
  }
  function placeViewport(host) { const vp = ensureViewport(); if (vp.canvas.parentElement !== host) host.insertBefore(vp.canvas, host.firstChild); vp.w = 0; }
  function dispatch(a) {
    if (!S.isOpen) return;
    if (S.modal) { S.modal.onAction && S.modal.onAction(a); return; }
    if (a === 'select') { if (S.screen && S.screen.onAction && S.screen.onAction('select') === true) return; undoDelete(); return; }
    if (S.screen && S.screen.onAction && S.screen.onAction(a) === true) return;
    // defaults
    if (a === 'circle') back();
  }

  // ------------------------------------------------------------------ input
  const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Enter: 'cross', Space: 'cross', Escape: 'circle', Backspace: 'circle', KeyB: 'circle', KeyF: 'square', KeyG: 'triangle', Delete: 'r1', BracketRight: 'r1', KeyE: 'r1x', BracketLeft: 'l1', KeyQ: 'l1', PageUp: 'l2', PageDown: 'r2', KeyZ: 'select', KeyV: 'r3', KeyT: 'toggle', Tab: 'tab' };
  function onKey(e) {
    if (!S.isOpen) return;
    const t = e.target; const tag = t && t.tagName;
    if (tag === 'INPUT' && !['checkbox', 'button'].includes(t.type) || tag === 'TEXTAREA' || tag === 'SELECT') { e.stopPropagation(); return; }
    if (S.keysDown) S.keysDown.add(e.code);
    let a = KEYMAP[e.code];
    if (a === 'r1x') a = null;
    if (a === 'tab') a = e.shiftKey ? 'l1' : 'r1t';
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    if (a === 'r1t') { if (S.screen && S.screen.onAction && (S.screen.onAction('start') === true || S.screen.onAction('next') === true)) return; return; }
    if (['circle', 'cross', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2', 'select', 'toggle'].includes(a) && e.repeat) return;
    dispatch(a);
  }
  function pollPad(dt) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = [...pads].find(p => p);
    const axes = { lx: 0, ly: 0, rx: 0, ry: 0 };
    S.padBtn = [];
    if (!pad) return axes;
    const dz = (v) => (Math.abs(v) < 0.2 ? 0 : v);
    axes.lx = dz(pad.axes[0] || 0); axes.ly = dz(pad.axes[1] || 0); axes.rx = dz(pad.axes[2] || 0); axes.ry = dz(pad.axes[3] || 0);
    const b = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
    const prev = S.padPrev;
    const edge = (i, name) => { if (b(i) && !prev[i]) dispatch(name); };
    edge(0, 'cross'); edge(1, 'circle'); edge(2, 'square'); edge(3, 'triangle'); edge(4, 'l1'); edge(5, 'r1'); edge(6, 'l2'); edge(7, 'r2'); edge(8, 'select'); edge(9, 'start'); edge(11, 'r3');
    const sn = !(S.screen && S.screen.noStickNav);
    const dirs = { up: b(12) || (sn && axes.ly < -0.6), down: b(13) || (sn && axes.ly > 0.6), left: b(14) || (sn && axes.lx < -0.6), right: b(15) || (sn && axes.lx > 0.6) };
    for (const [d, on] of Object.entries(dirs)) {
      if (!on) { S.padHeld[d] = 0; continue; }
      const held = S.padHeld[d] || 0;
      if (held === 0) dispatch(d);
      else if (held > 0.38 && Math.floor((held - 0.38) / 0.075) !== Math.floor((held - 0.38 - dt) / 0.075)) dispatch(d);
      S.padHeld[d] = held + dt + 1e-6;
    }
    S.padPrev = pad.buttons.map(x => !!(x && x.pressed));
    S.padBtn = S.padPrev;
    return axes;
  }

  // ------------------------------------------------------------------ main loop
  function tick(now) {
    if (!S.isOpen) return;
    S.loop = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - (S.last || now)) / 1000); S.last = now;
    const axes = pollPad(dt);
    const vp = S.vp;
    const camScr = S.screen && S.screen.camera;
    if (!camScr && S.screen && S.screen.rsZoom && axes.ry) { vp.dist = Math.max(0.5, Math.min(14, vp.dist * Math.exp(axes.ry * dt * 1.4))); }
    if (!camScr && (axes.rx || axes.ry)) { vp.yaw -= axes.rx * dt * 2.4; vp.pitch = Math.max(-1.2, Math.min(1.4, vp.pitch + (S.screen && S.screen.rsZoom ? 0 : axes.ry) * dt * 1.8)); vp.auto = false; }
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].find(p => p) : null;
    if (pads && (!S.modal)) { if (S.screen && S.screen.zoomKeys !== false) { /* L2/R2 handled via dispatch */ } }
    if (S.screen && S.screen.onFrame) S.screen.onFrame(dt, axes);
    pumpThumbs();
    tickPreview(dt);
    if (S.fxTick) { try { S.fxTick(dt); } catch (e) { S.fxTick = null; } }
    fitViewport();
    if (camScr && S.screen.updateCamera) S.screen.updateCamera(dt); else updateCamera(dt);
    if (vp.renderer) vp.renderer.render(vp.scene, camScr || vp.camera);
  }
  function zoom(f) { S.vp.dist = Math.max(0.6, Math.min(14, S.vp.dist * f)); }

  // ------------------------------------------------------------------ DOM build / open / close
  function build() {
    if (S.root) return;
    document.head.appendChild(h('style', null, CSS));
    const ui = S.ui;
    ui.crumb = h('div', { class: 'cs-crumb' });
    ui.tabs = h('div', { class: 'cs-tabs' });
    const top = h('div', { class: 'cs-top' }, h('h1', null, '🧩 CHARACTER STUDIO'), ui.crumb, ui.tabs, h('div', { class: 'cs-tab', onclick: () => close() }, '✕ Close'));
    ui.left = h('div', { style: 'display:flex;flex-direction:column;flex:1;min-height:0' }); ui.leftTitle = h('div', { class: 'cs-ptitle' });
    ui.right = h('div', { style: 'display:flex;flex-direction:column;flex:1;min-height:0' }); ui.rightTitle = h('div', { class: 'cs-ptitle' });
    ui.center = h('div', { class: 'cs-center' });
    ui.overlay = h('div', { style: 'position:absolute;inset:0;pointer-events:none' });
    ui.info = h('div', { class: 'cs-vpinfo' });
    ui.refImg = h('img', { class: 'cs-refimg', alt: '', draggable: 'false' });
    ui.refLayer = h('div', { class: 'cs-reflayer' }, ui.refImg);
    ui.center.appendChild(ui.refLayer); ui.center.appendChild(ui.info); ui.center.appendChild(ui.overlay);
    ui.leftCol = h('div', { class: 'cs-col cs-left' }, ui.leftTitle, ui.left);
    ui.rightCol = h('div', { class: 'cs-col cs-right' }, ui.rightTitle, ui.right);
    ui.left.parentElement || 0;
    ui.hints = h('div', { class: 'cs-hints' });
    ui.toast = h('div', { class: 'cs-toast' });
    ui.main = h('div', { class: 'cs-body' }, ui.leftCol, ui.center, ui.rightCol);
    S.root = h('div', { id: 'cs-root' }, top, ui.main, ui.hints, ui.toast);
    if (window.PackStudio) PackStudio.wireDrop(S.root, () => S.screen);
    document.body.appendChild(S.root);
    ui.left.parentElement.style.position = 'relative';
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', (e) => { if (S.keysDown) S.keysDown.delete(e.code); }, true);
    S.root.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => { if (S.vp) S.vp.w = 0; });
  }

  async function open(opts) {
    build();
    if (!CharRig.isLoaded()) { try { await CharRig.load(); } catch (e) { console.error(e); } }
    if (!CharRig.isReady()) { alert('Character data (data/char_*.json) could not be loaded. Serve the folder with a local web server (python3 tools/devserver.py).'); return; }
    chars().forEach(c => CharRig.normalizeChar(c));
    if (state.character) CharRig.normalizeChar(state.character);
    S.root.classList.add('open'); S.isOpen = true; S.stack = []; S.last = 0; S.padPrev = [];
    ensureViewport();
    go('select', { tab: opts && opts.tab });
    cancelAnimationFrame(S.loop); S.loop = requestAnimationFrame(tick);
  }
  function close() {
    if (!S.isOpen) return;
    closeModal(); S.isOpen = false; cancelAnimationFrame(S.loop);
    const scr = S.screen; if (scr && scr.exit) scr.exit();
    S.stack = []; S.screen = null; clearPreview(); stopPreviewFx();
    S.root.classList.remove('open');
    try { window.GameplayEngine?.syncPlayerRigsWithCharacter?.(); } catch (e) { console.warn(e); }
    window.UIEngine?.updateMenuSummary?.(); window.UIEngine?.updateMenuBadgeCanvas?.();
    window.UIEngine?.focusDefaultMenuButton?.();
  }
  const isOpen = () => S.isOpen;
  // held state for 'hold to paint' style controls
  function held(name) {
    const pb = S.padBtn || [], kd = S.keysDown || new Set();
    if (name === 'cross') return !!pb[0] || kd.has('Space') || kd.has('Enter');
    if (name === 'circle') return !!pb[1] || kd.has('Escape') || kd.has('Backspace') || kd.has('KeyB');
    if (name === 'square') return !!pb[2] || kd.has('KeyF');
    if (name === 'triangle') return !!pb[3] || kd.has('KeyG');
    if (name === 'l1') return !!pb[4] || kd.has('KeyQ') || kd.has('BracketLeft');
    if (name === 'l2') return !!pb[6] || kd.has('PageUp');
    if (name === 'r2') return !!pb[7] || kd.has('PageDown');
    return false;
  }

  // ==================================================================== SCREEN: select (tabs of browsers)
  const TABS = ['chars', 'creatures', 'parts', 'anims', 'skels'];
  const TAB_LABEL = { chars: 'Characters', creatures: 'Creatures', parts: 'Parts', anims: 'Animations', skels: 'Skeletons' };
  // extra library tabs added by other files (weapons, skins, tiles): { label, cards(scr), focus(card, scr), choose, edit, copy, del, hints }
  // up to four buttons fit the pad: with more skeletons the fourth button shows the next ones
  function chooseSkeleton(title, list, label, run, from) {
    const keys = ['cross', 'square', 'triangle', 'r1'], paged = list.length > 4, start = from || 0, page = list.slice(start, start + (paged ? 3 : 4));
    const buttons = page.map((x, i) => ({ key: keys[i], label: label(x), run: () => run(x) }));
    if (paged) buttons.push({ key: 'r1', label: 'More…', run: () => setTimeout(() => chooseSkeleton(title, list, label, run, start + 3 >= list.length ? 0 : start + 3), 0) });
    menuModal(title, buttons.concat([{ key: 'circle', label: 'Cancel' }]));
  }
  const tabHooks = {};
  function registerTab(id, hook) { tabHooks[id] = hook; TAB_LABEL[id] = hook.label; if (!TABS.includes(id)) TABS.push(id); }

  registerScreen('select', (params) => {
    const scr = { title: 'Library', tab: params.tab || 'chars', slot: null, panel: null, info: null, skel: 'humanoid' };
    const activeCfg = () => { const c = chars().find(x => x.name === (state.character || {}).name) || chars().find(isPlayable) || chars()[0]; return c; };
    // the Parts / Animations tabs work on ONE skeleton at a time; the first card switches it (humanoid, quadruped, your own...)
    const skelBase = () => (scr.skel === 'humanoid' ? activeCfg() : (chars().find(c => c.skeleton === scr.skel) || newCharacter(scr.skel)));
    const skelCard = () => ({ kind: 'card', id: '__skel', skelCard: true, label: 'Skeleton: ' + (CharRig.getSkeleton(scr.skel).name || scr.skel), sub: 'press ✕ to switch (animals: quadruped, butterflies: insect)', icon: '🦴' });
    function pickSkeleton() {
      const sk = CharRig.listSkeletons().filter(x => !x.hidden && x.id !== 'weapon');
      chooseSkeleton('Edit parts / animations for which skeleton?', sk, (x) => x.name + (x.id === scr.skel ? '  ✓' : ''), (x) => { scr.skel = x.id; scr.slot = null; refresh(false); });
    }
    const cardsFor = {
      chars: () => {
        const cards = chars().map((c, i) => ({ kind: 'card', id: i, label: c.name, sub: (c.parts.head || '') + ' • ' + (c.parts.torso || ''), badge: state.character && state.character.name === c.name ? 'ACTIVE' : null, active: state.character && state.character.name === c.name, thumbLazy: () => thumbOf(c), data: c, idx: i, icon: '🙂' })).filter(c => isPlayable(c.data));
        cards.push({ kind: 'card', id: 'new', label: '+ New character', sub: 'start from the default', icon: '➕', isNew: true });
        return cards;
      },
      creatures: () => {
        const cards = chars().map((c, i) => ({ kind: 'card', id: i, label: c.name, sub: c.skeleton, thumbLazy: () => thumbOf(c), data: c, idx: i, icon: '🐾' })).filter(c => !isPlayable(c.data));
        cards.push({ kind: 'card', id: 'new', label: '+ New creature', sub: 'pick a skeleton', icon: '➕', isNew: true });
        return cards;
      },
      parts: () => {
        const skel = CharRig.getSkeleton(scr.skel);
        if (!scr.slot) return [skelCard()].concat(skel.slots.map(sl => ({ kind: 'card', id: sl.id, label: sl.label, sub: (sl.kind === 'face' ? CharRig.getItems('char_faces.json') : CharRig.listParts(skel, sl.id)).length + ' items • ' + sl.file, icon: SLOT_ICON[sl.id] || '🧩', slotCard: sl })));
        const sl = CharRig.getSlot(skel, scr.slot);
        const base = skelBase();
        const items = sl.kind === 'face' ? CharRig.getItems('char_faces.json') : CharRig.listParts(skel, sl.id);
        const cards = items.map(p => ({ kind: 'card', id: p.id, label: p.name || p.id, sub: p.id, thumbLazy: () => (sl.kind === 'face' ? thumbOf(Object.assign({}, base, { parts: Object.assign({}, base.parts, { face: p.id, head: base.parts.head || 'cube' }) }), {}) : CharRig.renderThumb(base, { slot: sl.id, partId: p.id })), data: p, icon: '🧩' }));
        cards.push({ kind: 'card', id: 'new', label: '+ New part', sub: 'blank, in ' + sl.file, icon: '➕', isNew: true });
        return cards;
      },
      anims: () => {
        const cards = [skelCard()].concat(CharRig.listAnimations(scr.skel).map(a => ({ kind: 'card', id: a.id, label: a.name || a.id, sub: a.category + ' • ' + a.length + 'f @' + a.fps, badge: a.loop ? 'LOOP' : null, icon: a.category === 'win' ? '🏆' : a.category === 'lose' ? '😵' : a.category === 'taunt' ? '😜' : a.category === 'death' ? '💀' : '🎞', data: a })));
        cards.push({ kind: 'card', id: 'new', label: '+ New animation', sub: 'for ' + scr.skel, icon: '➕', isNew: true });
        return cards;
      },
      skels: () => {
        const cards = CharRig.listSkeletons().filter(s => !s.hidden).map(s => ({ kind: 'card', id: s.id, label: s.name || s.id, sub: s.bones.length + ' bones • ' + s.slots.length + ' slots', badge: s.playable ? 'PLAYABLE' : null, icon: '🦴', data: s }));
        if (window.FishRig) { const fs = FishRig.skeletons(); Object.keys(fs).forEach(k => cards.push({ kind: 'card', id: 'fish:' + k, label: (fs[k].name || k), sub: 'fish skeleton • ' + fs[k].bones.length + ' bones • ' + fs[k].shapes.length + ' shapes', badge: 'FISH', icon: '🐟', fishSkel: k })); }
        cards.push({ kind: 'card', id: 'new', label: '+ New skeleton', sub: 'copy of the one in focus', icon: '➕', isNew: true });
        return cards;
      },
    };
    const refresh = (keep) => {
      const hk = tabHooks[scr.tab];
      const items = hk ? hk.cards(scr) : cardsFor[scr.tab]();
      scr.panel.set(items, keep);
      ui_title();
      onFocus(scr.panel.cur());
    };
    scr.refresh = () => refresh(true);
    const ui_title = () => {
      const skel = CharRig.getSkeleton(scr.skel);
      S.ui.leftTitle.textContent = TAB_LABEL[scr.tab] + (scr.tab === 'parts' ? (scr.slot ? ' › ' + CharRig.getSlot(skel, scr.slot).label : '  (pick a body slot)') : '');
      S.ui.hints.textContent = '';
      if (tabHooks[scr.tab]) { S.ui.leftTitle.textContent = TAB_LABEL[scr.tab]; return setHints((tabHooks[scr.tab].hints || [['cross', 'Edit'], ['triangle', 'Menu: copy / edit / delete']]).concat([['l1', 'Prev tab'], ['r1', 'Next tab'], ['circle', 'Close']])); }
      const common = [['l1', 'Prev tab'], ['r1', 'Next tab'], ['circle', scr.tab === 'parts' && scr.slot ? 'Up' : 'Close']];
      if (scr.tab === 'chars' || scr.tab === 'creatures') setHints([['cross', 'Select'], ['square', 'Select'], ['triangle', 'Menu: copy / edit / delete'], ['l2', 'Emote preview'], ['select', 'Undo delete'], ...common]);
      else if (scr.tab === 'parts' && !scr.slot) setHints([['cross', 'Open list'], ...common]);
      else setHints([['cross', 'Open / edit'], ['triangle', 'Menu: copy / edit / delete'], ['select', 'Undo delete'], ...common]);
    };
    function onFocus(card) {
      const p = S.ui.info;
      if (!card) { clearPreview(); return; }
      if (card.fishSkel) { const g = window.CharStudio && CharStudio.api.fishPreview ? CharStudio.api.fishPreview({ skeleton: card.fishSkel }) : null; if (!g) clearPreview(); p.textContent = card.label + '  (fish skeleton - edit bones and shapes)'; scr.focusCfg = null; return; }
      let cfg = null, anim = null;
      if (tabHooks[scr.tab]) { if (tabHooks[scr.tab].focus) tabHooks[scr.tab].focus(card, scr, p); else clearPreview(); return; }
      if (scr.tab === 'chars' || scr.tab === 'creatures') { cfg = card.data || null; if (cfg) { viewFor(cfg.skeleton); p.textContent = cfg.name + '  •  ' + cfg.skeleton; } }
      else if (scr.tab === 'parts') {
        const base = skelBase(); cfg = base; viewFor(base.skeleton);
        p.textContent = scr.slot ? (card.label + '  (' + card.id + ')') : card.label;
        if (scr.slot && card.data && card.id !== 'new') {
          const sl = CharRig.getSlot(CharRig.getSkeleton(scr.skel), scr.slot);
          cfg = Object.assign({}, base, { parts: Object.assign({}, base.parts, { [scr.slot]: card.id }) });
          if (sl.kind === 'face') cfg.parts.face = card.id;
        }
      } else if (scr.tab === 'anims') { cfg = activeCfg(); if (card.data) { anim = card.data; const base = chars().find(c => c.skeleton === anim.skeleton) || cfg; cfg = base; viewFor(cfg.skeleton); p.textContent = anim.name + ' — ' + anim.category; } }
      else if (scr.tab === 'skels') { const s = card.data; const c = s && chars().find(x => x.skeleton === s.id); cfg = c || null; if (s) { viewFor(s.id); p.textContent = s.name + (c ? '' : '  (no character uses it yet — create one in Creatures)'); } }
      if (cfg) setPreview(CharRig.clone(cfg), {}, anim); else clearPreview();
      scr.focusCfg = cfg;
    }
    function chooseCard(card) {
      if (!card) return;
      if (card.skelCard) return pickSkeleton();
      if (card.fishSkel) return go('fishskeledit', { id: card.fishSkel });
      if (tabHooks[scr.tab]) return tabHooks[scr.tab].choose(card, scr);
      if (scr.tab === 'chars') {
        if (card.isNew) { const c = newCharacter('humanoid'); chars().push(c); persistChars(); go('charedit', { index: chars().length - 1 }); return; }
        equip(card.data); toast('"' + card.data.name + '" is now your character'); refresh(true);
      } else if (scr.tab === 'creatures') {
        if (card.isNew) { newCreature(); return; }
        toast('Creatures are for levels (animals / enemies) — open the menu (△) to edit them');
      } else if (scr.tab === 'parts') {
        if (!scr.slot) { scr.slot = card.id; refresh(false); return; }
        if (card.isNew) return newPart();
        editCard(card);
      } else if (scr.tab === 'anims') { if (card.isNew) return newAnimation(); editCard(card); }
      else if (scr.tab === 'skels') { if (card.isNew) return newSkeleton(); editCard(card); }
    }
    function newCreature() {
      const sk = CharRig.listSkeletons().filter(s => !s.playable && !s.hidden);
      if (!sk.length) return toast('Make a non-playable skeleton first (Skeletons tab)');
      chooseSkeleton('Which skeleton?', sk, (s) => s.name, (s) => { const c = newCharacter(s.id); chars().push(c); persistChars(); go('charedit', { index: chars().length - 1 }); });
    }
    function editCard(card) {
      if (card.fishSkel) return go('fishskeledit', { id: card.fishSkel });
      if (tabHooks[scr.tab]) return tabHooks[scr.tab].edit(card, scr);
      if (scr.tab === 'chars' || scr.tab === 'creatures') go('charedit', { index: card.idx });
      else if (scr.tab === 'parts') { const sl = CharRig.getSlot(CharRig.getSkeleton(scr.skel), scr.slot); if (sl.kind === 'face') go('paint', { faceId: card.id, base: activeCfg() }); else go('partedit', { slot: scr.slot, skel: scr.skel, base: skelBase(), partId: card.id }); }
      else if (scr.tab === 'anims') go('animedit', { id: card.id, skel: scr.skel });
      else if (scr.tab === 'skels') go('skeledit', { id: card.id });
    }
    function newPart() {
      const sl = CharRig.getSlot(CharRig.getSkeleton(scr.skel), scr.slot);
      if (sl.kind === 'face') { prompt('New face name', 'My Face', (n) => { if (!n) return; const id = CharRig.uniqueId('char_faces.json', n); CharRig.saveItem('char_faces.json', { id, name: n, ops: [] }).then(() => { refresh(true); go('paint', { faceId: id, base: activeCfg() }); }); }); return; }
      prompt('New ' + sl.label + ' name', 'My ' + sl.label, (n) => {
        if (!n) return;
        const id = CharRig.uniqueId(sl.file, n);
        const part = { id, name: n, prims: [CharRig.newPrim('box', { id: 'shape1', pos: [0, 0.2, 0], size: [0.3, 0.3, 0.3] })] };
        if (sl.accessory) part.attach = sl.id === 'back' ? 'back' : (sl.id === 'hat' ? 'head_top' : undefined);
        go('partedit', { slot: scr.slot, skel: scr.skel, part, isNew: true, base: skelBase() });
      });
    }
    function newAnimation() {
      prompt('New animation name', 'My Animation', (n) => {
        if (!n) return;
        const id = CharRig.uniqueId('char_animations.json', n);
        go('animedit', { skel: scr.skel, anim: { id, name: n, skeleton: scr.skel, category: 'taunt', fps: 24, length: 24, loop: false, hold: false, frames: [{ f: 0, ease: 'sine', bones: {} }] }, isNew: true });
      });
    }
    function newSkeleton() {
      const src = CharRig.getSkeleton(scr.panel.cur() && scr.panel.cur().data ? scr.panel.cur().data.id : 'humanoid');
      prompt('New skeleton name', 'My Creature', (n) => {
        if (!n) return;
        const s = CharRig.clone(src); s.id = CharRig.uniqueId('char_skeletons.json', n); s.name = n; s.playable = false; s.slots = s.slots.map(sl => (sl.id === 'face' ? sl : Object.assign({}, sl, { file: sl.file })));
        go('skeledit', { skel: s, isNew: true });
      });
    }
    // ---- delete / copy for non-character items
    function copyItem(card) {
      if (card.fishSkel) return window.CharStudio.api.fishSkelCopy(card.fishSkel, () => refresh(true));
      if (tabHooks[scr.tab]) return tabHooks[scr.tab].copy(card, scr);
      if (scr.tab === 'chars' || scr.tab === 'creatures') { copyCharacter(card.idx); refresh(true); return; }
      if (scr.tab === 'parts' && scr.slot) { const sl = CharRig.getSlot(CharRig.getSkeleton(scr.skel), scr.slot); const file = sl.file; const c = CharRig.clone(card.data); c.id = CharRig.uniqueId(file, c.id + '_copy'); c.name = (c.name || c.id) + ' copy'; CharRig.saveItem(file, c).then(() => { toast('Copied part → ' + c.id); CharRig.clearThumbs(); refresh(true); }); }
      else if (scr.tab === 'anims') { const c = CharRig.clone(card.data); c.id = CharRig.uniqueId('char_animations.json', c.id + '_copy'); c.name += ' copy'; CharRig.saveItem('char_animations.json', c).then(() => { toast('Copied animation'); refresh(true); }); }
      else if (scr.tab === 'skels') { const c = CharRig.clone(card.data); c.id = CharRig.uniqueId('char_skeletons.json', c.id + '_copy'); c.name += ' copy'; c.playable = false; CharRig.saveItem('char_skeletons.json', c).then(() => { toast('Copied skeleton'); refresh(true); }); }
    }
    function deleteItem(card) {
      if (card.fishSkel) return window.CharStudio.api.fishSkelDelete(card.fishSkel, () => refresh(true));
      if (tabHooks[scr.tab]) return tabHooks[scr.tab].del(card, scr);
      if (scr.tab === 'chars' || scr.tab === 'creatures') { if (deleteCharacter(card.idx)) refresh(true); return; }
      let file = null;
      if (scr.tab === 'parts' && scr.slot) { const sl = CharRig.getSlot(CharRig.getSkeleton(scr.skel), scr.slot); file = sl.kind === 'face' ? 'char_faces.json' : sl.file; }
      else if (scr.tab === 'anims') file = 'char_animations.json';
      else if (scr.tab === 'skels') {
        file = 'char_skeletons.json';
        if (chars().some(c => c.skeleton === card.id)) return toast('Characters still use this skeleton');
        if (card.id === 'humanoid') return toast('The humanoid skeleton is required by the game');
      }
      if (!file) return;
      if (scr.tab === 'parts' && chars().some(c => Object.values(c.parts).includes(card.id) && scr.slot && c.parts[scr.slot] === card.id)) toast('Note: a saved character still uses it (it falls back to nothing)');
      const item = CharRig.clone(card.data);
      CharRig.removeItem(file, card.id).then(() => { S.undo = { kind: 'item', file, item }; toast('Deleted "' + (item.name || item.id) + '"  —  press Select / Z to undo', 4000); CharRig.clearThumbs(); refresh(true); });
    }
    function submenu(card) {
      const pk = window.PackStudio ? PackStudio.menuButtons(card, scr) : [];
      if (!card || card.isNew || card.slotCard || card.skelCard || card.run) return menuModal((card && card.label) || TAB_LABEL[scr.tab], pk.concat([{ key: 'circle', label: 'Cancel' }]));
      const isChar = scr.tab === 'chars' || scr.tab === 'creatures';
      if (tabHooks[scr.tab] && tabHooks[scr.tab].menu) return menuModal(card.label, tabHooks[scr.tab].menu(card, scr).concat(pk));
      menuModal(card.label, [
        { key: 'square', label: 'Copy', run: () => copyItem(card) },
        { key: 'triangle', label: isChar ? 'Edit this character' : 'Edit', run: () => editCard(card) },
        { key: 'r1', label: 'Delete', danger: true, run: () => deleteItem(card) },
        ...pk,
        { key: 'circle', label: 'Cancel' },
      ]);
    }
    let emoteIdx = 0;
    scr.enter = (returning) => {
      S.ui.rightCol.style.display = 'none';
      const ui = S.ui;
      TABS.forEach(t => ui.tabs.appendChild(h('div', { class: 'cs-tab' + (t === scr.tab ? ' on' : ''), onclick: () => switchTab(t) }, TAB_LABEL[t])));
      scr.panel = new Panel(ui.left, { cols: 3, onMove: (card) => onFocus(card) });
      S.ui.leftCol.style.width = '470px';
      refresh(returning);
    };
    scr.exit = () => { S.ui.leftCol.style.width = ''; S.ui.rightCol.style.display = ''; };
    function switchTab(t) { stopPreviewFx(); scr.tab = t; scr.slot = null; S.ui.tabs.textContent = ''; TABS.forEach(x => S.ui.tabs.appendChild(h('div', { class: 'cs-tab' + (x === t ? ' on' : ''), onclick: () => switchTab(x) }, TAB_LABEL[x]))); try { const on = S.ui.tabs.querySelector('.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {} if (t === 'anims' || t === 'parts') scr.skel = scr.skel || 'humanoid'; refresh(false); }
    scr.onAction = (a) => {
      const p = scr.panel;
      if (['up', 'down', 'left', 'right'].includes(a)) { p.move(a); return true; }
      if (a === 'square' && tabHooks[scr.tab] && tabHooks[scr.tab].square) { tabHooks[scr.tab].square(scr); return true; }
      if (a === 'cross' || a === 'square') { const c = p.cur(); if (a === 'square' && (tabHooks[scr.tab] || scr.tab === 'parts' || scr.tab === 'anims' || scr.tab === 'skels')) return true; chooseCard(c); return true; }
      if (a === 'triangle') { submenu(p.cur()); return true; }
      if (a === 'l1' || a === 'r1') { const i = TABS.indexOf(scr.tab); switchTab(TABS[(i + (a === 'r1' ? 1 : -1) + TABS.length) % TABS.length]); return true; }
      if (a === 'l2' && (scr.tab === 'chars' || scr.tab === 'creatures')) { const roles = ['win', 'lose', 'taunt']; const role = roles[emoteIdx++ % 3]; const an = S.preview && CharRig.resolveAnim(S.preview.cfg, role); if (an) { S.preview.anim = an; S.preview.time = 0; toast('Preview: ' + role + ' — ' + an.name); } return true; }
      if (a === 'l2') { zoom(1.12); return true; } if (a === 'r2') { zoom(0.89); return true; }
      if (a === 'circle') { if (scr.tab === 'parts' && scr.slot) { scr.slot = null; refresh(false); } else close(); return true; }
      return false;
    };
    return scr;
  });

  // ==================================================================== SCREEN: character editor (level 1: swap parts)
  registerScreen('charedit', (params) => {
    const scr = { title: 'Edit character' };
    const idx = params.index;
    const orig = chars()[idx];
    let draft = CharRig.clone(orig);
    CharRig.normalizeChar(draft);
    const skel = CharRig.getSkeleton(draft.skeleton);
    let main, picker, mode = 'main', pickSlot = null, pickBackup = null, dirty = false, showShield = false;
    // the Weapons rows show the character's shield design on the preview (the preview rig is built "bare", i.e. without weapons)
    scr.afterRebuild = (rig) => {
      if (!showShield || !window.WeaponEngine || !rig) return;
      try {
        const sh = window.WeaponEngine.buildShield({ rig: { cfg: draft } }, 'shield');
        if (sh) { sh.position.set(0, 0.9, 0.74); (rig.pivot || rig.root).add(sh); }
      } catch (e) { console.warn('shield preview failed', e); }
    };
    scr.colorCtx = () => draft;
    const touch = () => { dirty = true; rebuild(); };
    const rebuild = () => { setPreview(CharRig.clone(draft), {}, S.preview && S.preview.anim); };
    const partName = (sl) => { const id = draft.parts[sl.id]; if (!id) return '— none —'; const p = sl.kind === 'face' ? CharRig.getFace(id) : CharRig.getPart(skel, sl.id, id); return p ? (p.name || p.id) : id + ' (missing)'; };
    const mainItems = () => {
      const items = [{ kind: 'header', label: 'Character' },
        { kind: 'text', label: 'Name', get: () => draft.name, set: (v) => { v = String(v).trim().slice(0, 24); if (v) { draft.name = v; dirty = true; } } },
        { kind: 'info', label: 'Skeleton', get: () => skel.name }, { kind: 'header', label: 'Body parts  (press ✕ to swap)' }];
      for (const sl of skel.slots) items.push({ kind: 'row', label: (SLOT_ICON[sl.id] || '') + ' ' + sl.label, sub: () => partName(sl), onSelect: () => openPicker(sl), slot: sl });
      items.push({ kind: 'header', label: 'Colours' });
      for (const [k, f] of [['Skin', 'skinColor'], ['Shirt', 'shirtColor'], ['Pants', 'pantsColor'], ['Shoes', 'shoeColor'], ['Hair', 'hairColor'], ['Accent', 'accentColor']])
        items.push({ kind: 'color', label: k, get: () => draft[f] || (f === 'shoeColor' ? draft.accentColor : f === 'hairColor' ? draft.accentColor : '#888888') || '#888888', set: (v) => { draft[f] = v; touch(); } });
      if (window.WeaponEngine && skel.playable) {
        const W = window.WeaponEngine, ws = () => (draft.weaponSkins = draft.weaponSkins || {});
        items.push({ kind: 'header', label: 'Weapons (data/weapons.json)' });
        for (const [k, kind, lbl] of [['gun', 'gunSkin', 'Gun skin'], ['bullet', 'bulletSkin', 'Bullet skin'], ['shield', 'shieldSkin', 'Shield design']])
          items.push({ kind: 'choice', weaponRow: true, label: lbl + ' (customisable weapons)', get: () => ws()[k] || '', options: () => [{ v: '', l: 'weapon default' }].concat(W.skinList(kind).map(s => ({ v: s.id, l: s.name || s.id, prims: s.prims, key: 'sk' + s.id }))), set: (v) => { if (v) ws()[k] = v; else delete ws()[k]; dirty = true; rebuild(); } });
        for (const w of W.weaponList().filter(x => (W.get(x.id) || {}).ownership !== 'pickup' && x.id !== 'punch'))
          items.push({ kind: 'toggle', label: '🎒 ' + (w.name || w.id), get: () => !draft.weapons || draft.weapons.includes(w.id), set: (v) => { const all = W.weaponList().map(x => x.id); const cur = new Set(draft.weapons || all); v ? cur.add(w.id) : cur.delete(w.id); draft.weapons = cur.size >= all.length ? undefined : [...cur]; if (!draft.weapons) delete draft.weapons; dirty = true; } });
      }
      items.push({ kind: 'header', label: 'Animations & emotes' });
      for (const [role, label] of [['win', 'Win emote'], ['lose', 'Lose emote'], ['taunt', 'Taunt emote'], ['death', 'Death animation'], ['idle', 'Idle (default = built-in)'], ['walk', 'Walk (default = built-in)']]) {
        items.push({
          kind: 'choice', label, get: () => draft.anims[role] || '', set: (v) => { draft.anims[role] = v || null; dirty = true; previewRole(role); },
          options: () => [{ v: '', l: role === 'idle' || role === 'walk' ? 'built-in' : 'default' }].concat(CharRig.listAnimations(draft.skeleton).filter(a => role === 'idle' || role === 'walk' ? true : true).map(a => ({ v: a.id, l: a.name || a.id }))),
          onSelect: () => previewRole(role),
        });
      }
      items.push({ kind: 'header', label: 'Done' });
      items.push({ kind: 'action', label: '💾 Save' + (state.character && state.character.name === orig.name && isPlayable(draft) ? ' & use' : ''), onSelect: () => { save(); back(); } });
      items.push({ kind: 'action', label: '↩ Discard changes', danger: true, onSelect: () => { dirty = false; back(); } });
      return items;
    };
    function previewRole(role) {
      const a = role === 'idle' || role === 'walk' ? (CharRig.resolveAnim(draft, role) || CharRig.listAnimations(draft.skeleton).find(x => x.category === role)) : CharRig.resolveAnim(draft, role);
      if (S.preview) { S.preview.anim = a || null; S.preview.time = 0; }
    }
    function save() {
      const wasActive = state.character && state.character.name === orig.name;
      draft.name = draft.name || orig.name;
      let nm = draft.name; if (chars().some((c, i) => i !== idx && c.name === nm)) { nm = uniqueName(nm, idx); draft.name = nm; }
      chars()[idx] = CharRig.clone(draft);
      persistChars('Saved "' + draft.name + '"');
      if (wasActive && isPlayable(draft)) equip(draft);
      dirty = false;
    }
    function openPicker(sl) {
      pickSlot = sl; mode = 'picker'; pickBackup = draft.parts[sl.id];
      const items = (sl.kind === 'face' ? CharRig.getItems('char_faces.json') : CharRig.listParts(skel, sl.id));
      const cards = [{ kind: 'card', id: '', label: 'None', sub: 'remove', icon: '∅', data: null }].concat(items.map(p => ({
        kind: 'card', id: p.id, label: p.name || p.id, sub: p.id, data: p, active: draft.parts[sl.id] === p.id,
        thumbLazy: () => CharRig.renderThumb(draft, { slot: sl.kind === 'face' ? 'head' : sl.id, partId: p.id, cacheKey: 'pk' + sl.id + p.id + CharRig.hashStr(JSON.stringify([draft.skinColor, draft.shirtColor, draft.pantsColor, draft.accentColor, draft.hairColor, draft.shoeColor, sl.kind === 'face' ? draft.parts.head : '']))  }),
      })));
      if (sl.kind === 'face') cards.forEach(c => { if (c.data) c.thumbLazy = () => CharRig.renderThumb(Object.assign({}, draft, { parts: Object.assign({}, draft.parts, { face: c.id }) }), { slot: 'face', cacheKey: 'fc' + c.id + draft.skinColor + draft.parts.head }); });
      S.ui.rightTitle.textContent = sl.label + ' — choose';
      S.ui.rightCol.style.display = '';
      picker.set(cards);
      const cur = cards.findIndex(c => c.id === (draft.parts[sl.id] || ''));
      picker.setIndex(cur >= 0 ? cur : 0, true); picker.markFocus(true);
      picker.setDim(false); main.setDim(true);
      S.ui.hints.textContent = '';
      setHints([['cross', 'Use this'], ['circle', 'Back (keep old)'], ['triangle', 'Edit this part'], ['square', 'Copy as new part'], ['l1', 'Prev'], ['r1', 'Next']]);
      applyPick(picker.cur());
    }
    function applyPick(card) {
      if (!card || !pickSlot) return;
      draft.parts[pickSlot.id] = card.id || null; touch();
    }
    function closePicker(commit) {
      if (!commit && pickSlot) { draft.parts[pickSlot.id] = pickBackup; rebuild(); }
      mode = 'main'; picker.setDim(true); main.setDim(false); S.ui.rightCol.style.display = 'none';
      main.set(mainItems(), true); mainHints();
    }
    function mainHints() { S.ui.hints.textContent = ''; setHints([['cross', 'Change / edit value'], ['↑↓', 'Move'], ['←→', 'Adjust'], ['circle', 'Save & back'], ['R-stick', 'Orbit']]); }
    scr.enter = () => {
      S.ui.leftTitle.textContent = 'Parts & colours'; S.ui.rightTitle.textContent = '';
      main = new Panel(S.ui.left, { onMove: (it) => { const w = !!(it && it.weaponRow); if (w !== showShield) { showShield = w; rebuild(); } } });
      picker = new Panel(S.ui.right, { cols: 3, onMove: (c) => applyPick(c) });
      picker.setDim(true); S.ui.rightCol.style.display = 'none';
      main.set(mainItems());
      viewFor(draft.skeleton); S.vp.auto = true;
      rebuild(); mainHints();
      S.ui.info.textContent = draft.name;
    };
    scr.refresh = () => { if (pickSlot && mode === 'picker') openPicker(pickSlot); else main.set(mainItems(), true); };
    scr.exit = () => { if (dirty) save(); };
    scr.onAction = (a) => {
      const P = mode === 'main' ? main : picker;
      if (['up', 'down'].includes(a)) { P.move(a); return true; }
      if (a === 'left' || a === 'right') {
        if (mode === 'main') { if (!main.adjust(a)) { const it = main.cur(); if (a === 'right' && it && it.slot) it.onSelect(); } }
        else if (a === 'left' && picker.index % 2 === 0) closePicker(false); else picker.move(a);
        return true;
      }
      if (a === 'cross') { if (mode === 'main') main.activate(); else { closePicker(true); } return true; }
      if (a === 'circle') { if (mode === 'picker') closePicker(false); else { back(); } return true; }
      if (a === 'square') {
        if (mode === 'picker') { const c = picker.cur(); if (c && c.data) copyPartThenEdit(c.data); }
        else { const it = main.cur(); if (it && it.kind === 'num') { S.step = STEPS[(STEPS.indexOf(S.step) + 1) % STEPS.length]; } }
        return true;
      }
      if (a === 'triangle') {
        if (mode === 'picker') { const c = picker.cur(); if (c && c.data) editPart(c.data); }
        else { const it = main.cur(); if (it && it.slot) { const id = draft.parts[it.slot.id]; if (id) editPart(it.slot.kind === 'face' ? CharRig.getFace(id) : CharRig.getPart(skel, it.slot.id, id), it.slot); } }
        return true;
      }
      if ((a === 'l1' || a === 'r1') && mode === 'picker') { picker.move(a === 'l1' ? 'left' : 'right'); return true; }
      if (a === 'l2') { zoom(1.12); return true; } if (a === 'r2') { zoom(0.89); return true; }
      return false;
    };
    function editPart(part, slot) {
      const sl = slot || pickSlot; if (!part || !sl) return;
      if (sl.kind === 'face') return go('paint', { faceId: part.id, base: draft });
      go('partedit', { slot: sl.id, skel: draft.skeleton, partId: part.id, base: draft, onSaved: (id) => { draft.parts[sl.id] = id; dirty = true; } });
    }
    function copyPartThenEdit(part) {
      if (pickSlot.kind === 'face') return toast('Edit a face to change it (△)');
      const c = CharRig.clone(part); c.id = CharRig.uniqueId(pickSlot.file, c.id + '_copy'); c.name = (c.name || c.id) + ' copy';
      go('partedit', { slot: pickSlot.id, skel: draft.skeleton, part: c, isNew: true, base: draft, onSaved: (id) => { draft.parts[pickSlot.id] = id; dirty = true; } });
    }
    scr.afterReturn = () => { CharRig.clearThumbs(); if (pickSlot && mode === 'picker') openPicker(pickSlot); else { main.set(mainItems(), true); rebuild(); } };
    const baseEnter = scr.enter;
    scr.enter = (returning) => { baseEnter(); if (returning) CharRig.clearThumbs(); };
    return scr;
  });

  return { open, close, isOpen, api: { ref, held, S, h, Panel, go, back, replace, registerScreen, registerTab, tabHooks, pickOption, toast, setHints, menuModal, confirmModal, prompt, pickColor, openModal, closeModal, setPreview, setPreviewGroup, clearPreview, rebuildPreview, ensureViewport, viewFor, zoom, chars, persistChars, uniqueName, equip, isPlayable, newCharacter, STEPS, SLOT_ICON, GLYPH, NAV_HINT, studioColors } };
})();
