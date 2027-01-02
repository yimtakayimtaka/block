// minis/game.js - what the seven mini games share: the menu, the level, input, the panel on screen, results.
//   Minis.open()                 the list of games
//   Minis.start('till')          till shop returns fish mole herd tree   (Minis.start('herd', 'three') for three colours)
//   Minis.stop()
// The games themselves register with Minis.register(id, def):
//   def = { name, how, walk, help, create(S, opt), update(S, dt, inp), camera(S, cam), hud(S) -> { card, panel, msg } }
// walk = true: the player walks about with the normal game controls. Otherwise the game owns the whole frame.
(function () {
  'use strict';
  const M = window.MiniModel;
  const W = () => window.WorldEngine;
  const state = () => window.StateStore.state;
  const games = {}, ORDER = ['till', 'shop', 'returns', 'fish', 'mole', 'herd', 'tree'];
  let S = null;
  const register = (id, def) => { games[id] = Object.assign({ id }, def); };

  const toast = (m) => window.UIEngine?.showPlayerToast?.(0, m);
  const tone = (freq, duration = 0.09, type = 'square', gain = 0.08, endFreq = null) => { try { window.SoundEngine?.playTone?.({ freq, endFreq, duration, type, gain }); } catch (e) { /* no sound */ } };
  const sound = (name) => { try { window.SoundEngine?.[name]?.(); } catch (e) { /* no sound */ } };
  const say = (m, t = 2.5) => { if (S) { S.msg = m; S.msgT = t; } };
  const playerCfg = () => JSON.parse(JSON.stringify(W().players[0]?.rig?.cfg || state().character || window.GameConfig.DEFAULT_CHARACTER));
  // a person or creature built by the same code as everywhere else, standing on y = 0
  function actor(cfg, parent) {
    const a = window.CharRig.createActor(JSON.parse(JSON.stringify(cfg)), {});
    const g = new THREE.Group(); g.add(a.root); g.userData.actor = a;
    parent?.add(g);
    return g;
  }
  const person = (i, parent) => { const list = window.GameConfig?.CHARACTER_PRESETS || []; return actor(list.length ? list[i % list.length] : window.GameConfig.DEFAULT_CHARACTER, parent); };
  function animal(kind, parent, colour) {
    const r = window.AnimalEngine.resolve(kind);
    if (!r?.cfg) return person(0, parent);
    const cfg = JSON.parse(JSON.stringify(r.cfg));
    if (colour) for (const k of ['skinColor', 'shirtColor', 'pantsColor', 'hairColor']) cfg[k] = colour;
    const g = actor(cfg, parent);
    g.userData.actor.root.scale.setScalar(r.scale);
    return g;
  }

  // ---------------------------------------------------------------- levels (real blocks in their own level context)
  // edit blocks inside the game's level, then give the world back to whoever had it
  function blocks(fn) {
    W().activateContext(S.ctx);
    fn((x, y, z, t) => W().setBlock(x, y, z, t, false));
    W().rebuildDirtyBatches();
    S.ctx.shadowDirty = true;
    window.LevelEngine?.activatePrimaryLevel?.();
  }
  const fill = (set, x1, z1, x2, z2, y, t) => { for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) set(x, y, z, t); };
  function room(set, hw, hd, floor, wall, door = 0) {
    fill(set, -hw, -hd, hw, hd, 0, floor);
    if (!wall) return;
    fill(set, -hw, -hd, hw, -hd, 1, wall); fill(set, -hw, -hd, -hw, hd, 1, wall); fill(set, hw, -hd, hw, hd, 1, wall);
    for (let x = -hw; x <= hw; x++) if (Math.abs(x) > door) set(x, 1, hd, wall);
  }
  const FLOOR = 0.5;   // the top of the floor blocks

  // ---------------------------------------------------------------- input
  const PADS = () => (navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : []);
  const BUTTONS = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, options: 9, up: 12, down: 13, left: 14, right: 15 };
  const OWN_KEYS = { r2: ['Space'], cross: ['Enter'], square: ['KeyF'], triangle: ['KeyV'], r1: ['KeyE'], l1: ['KeyQ'], circle: ['Escape'] };
  const WALK_KEYS = { square: ['KeyF'], triangle: ['KeyV'], circle: ['Escape'] };
  const held = new Set(), pressed = new Set();
  let prev = {};
  function onKey(e) {
    if (!S) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const map = S.def.walk && !S.ended ? WALK_KEYS : OWN_KEYS;
    const mine = Object.values(map).some((l) => l.includes(e.code));
    if (S.def.walk && !S.ended && !mine) return;   // walking keys go to the game as usual
    if (e.type === 'keydown') { held.add(e.code); if (!e.repeat) pressed.add(e.code); } else held.delete(e.code);
    if (e.code !== 'F5' && e.code !== 'F12') { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', () => held.clear());
  function readInput() {
    const k = (c) => (held.has(c) ? 1 : 0), pads = PADS();
    const out = { L: { x: k('KeyD') - k('KeyA'), y: k('KeyS') - k('KeyW') }, R: { x: k('ArrowRight') - k('ArrowLeft'), y: k('ArrowDown') - k('ArrowUp') }, edge: {}, down: {} };
    const p = pads[0];
    const stick = (side, i) => {
      const x = p.axes[i] || 0, y = p.axes[i + 1] || 0, m = Math.hypot(x, y);
      if (m > 0.2) { const g = Math.min(1, (m - 0.2) / 0.75) / m; out[side] = { x: x * g, y: y * g }; }
    };
    if (p) { stick('L', 0); stick('R', 2); }
    const map = S.def.walk && !S.ended ? WALK_KEYS : OWN_KEYS;
    for (const [name, i] of Object.entries(BUTTONS)) {
      const b = p?.buttons[i], on = !!b && (b.pressed || b.value > 0.5);
      out.down[name] = on || (map[name] || []).some((c) => held.has(c));
      out.edge[name] = (on && !prev[name]) || (map[name] || []).some((c) => pressed.has(c));
      prev[name] = on;
    }
    pressed.clear();
    return out;
  }
  function resetInput() {
    held.clear(); pressed.clear(); prev = {};
    for (const [name, i] of Object.entries(BUTTONS)) { const b = PADS()[0]?.buttons[i]; prev[name] = !!b && (b.pressed || b.value > 0.5); }   // buttons still down from the menu do not count
  }

  // ---------------------------------------------------------------- start and stop
  function start(id, opt) {
    const def = games[id];
    if (!def) { toast('No game called ' + id); return false; }
    closeMenu();
    if (S) stop();
    window.Jobs?.stop?.();
    window.ModeEngine?.clear?.();
    const players = W().players.filter(Boolean);
    if (!players.length) return false;
    for (const p of players) if (p.drivingCarId) window.GameplayEngine.exitCarForPlayer(p, 'job');
    const name = 'mini_' + id;
    if (W().hasContext(name)) W().disposeContext(name);
    const ctx = W().createLevelContext(name);
    const cam = W().camera;
    S = { id, def, opt, ctx, name, root: new THREE.Group(), seed: (Date.now() & 0xffffff) || 1, t: 0, msg: def.help, msgT: 7, ended: null, endT: 0, quit: 0, back: [], drawn: {},
      was: { fov: cam.fov, near: cam.near, far: cam.far, bg: W().scene.background, fog: W().scene.fog } };
    ctx.group.add(S.root);
    resetInput();
    if (def.walk) {
      S.back = players.map((p) => ({ p, ctx: W().getPlayerContext(p).name, pos: [p.pos.x, p.pos.y, p.pos.z], yaw: p.yaw }));
    }
    def.create(S, opt);
    if (def.walk) {
      W().activateContext(ctx);
      players.forEach((p, i) => {
        W().movePlayerToContext(p, ctx);
        p.pos.set(S.spawn[0] + i * 1.2, W().findSurfaceY(S.spawn[0], S.spawn[1]), S.spawn[1]);
        p.vel.set(0, 0, 0); p.yaw = Math.PI; p.uiOpen = false;
      });
    }
    document.activeElement?.blur?.();
    window.UIEngine?.setScreenMode?.('play');
    window.GameplayEngine.resetMatchStatsAndTimer?.();
    document.body.classList.add('mini-on');
    document.body.classList.toggle('mini-own', !def.walk);
    hud();
    return true;
  }
  function stop() {
    if (!S) return;
    const s = S; S = null;
    for (const top of [s.root, s.overlay]) top?.traverse?.((o) => o.geometry?.dispose?.());   // free the graphics memory
    s.root.parent?.remove(s.root);
    s.overlay = null;
    for (const b of s.back) {
      if (!W().players.includes(b.p)) continue;
      const ctx = W().hasContext(b.ctx) ? b.ctx : 'frontier';
      W().movePlayerToContext(b.p, ctx);
      b.p.pos.set(b.pos[0], b.pos[1], b.pos[2]); b.p.vel.set(0, 0, 0); b.p.yaw = b.yaw;
    }
    const cam = W().camera;
    cam.fov = s.was.fov; cam.near = s.was.near; cam.far = s.was.far; cam.updateProjectionMatrix?.();
    W().scene.background = s.was.bg; W().scene.fog = s.was.fog;
    window.LevelEngine?.activatePrimaryLevel?.();
    W().disposeContext(s.ctx);
    document.body.classList.remove('mini-own', 'mini-on');
    document.getElementById('mini-hud')?.remove();
    window.InputEngine?.keysDown && Object.keys(window.InputEngine.keysDown).forEach((k) => { window.InputEngine.keysDown[k] = false; });
  }

  // ---------------------------------------------------------------- results
  const bests = () => { try { return JSON.parse(localStorage.getItem('bf_minis_best') || '{}'); } catch (e) { return {}; } };
  // r = { title, lines: [], stars, score (bigger is better) }
  function finish(r) {
    if (!S || S.ended) return;
    S.ended = r; S.endT = 0; r.coins = 0;
    const p = W().players[0], coins = r.stars * 5;
    if (coins && p && window.InventoryEngine?.add) { try { window.InventoryEngine.add(p, 'coin', coins); r.coins = coins; } catch (e) { console.warn('mini game reward', e); } }
    try {
      const all = bests(), key = S.id + (S.opt ? ':' + S.opt : ''), old = all[key];
      if (r.stars && (!old || r.score > old.score)) { all[key] = { score: r.score, stars: r.stars }; localStorage.setItem('bf_minis_best', JSON.stringify(all)); r.best = true; }
    } catch (e) { /* not saved */ }
    sound(r.stars ? 'playCollectApple' : 'playCollectMaterial');
  }

  // ---------------------------------------------------------------- every frame
  function step(dt) {
    const inp = readInput(), busy = !!window.InputEngine?.isAnyModalOpen?.();
    S.t += dt;
    S.quit = Math.max(0, S.quit - dt); S.msgT = Math.max(0, S.msgT - dt);
    if (busy) return;
    if (S.ended) {
      S.endT += dt;
      if (S.endT > 0.8) {
        if (inp.edge.cross || inp.edge.r2) { start(S.id, S.opt); return; }
        if (inp.edge.circle) { stop(); return; }
      }
    } else if (inp.edge.circle || inp.edge.options) {
      if (S.quit > 0) { stop(); return; }
      S.quit = 2.5; say('Press Circle (Esc) again to leave', 2.5);
    }
    S.def.update(S, dt, S.ended ? { L: { x: 0, y: 0 }, R: { x: 0, y: 0 }, edge: {}, down: {} } : inp);
    if (S) drawHud();
  }
  // walking games: called from the main loop after the players have moved
  function tick(dt) {
    if (!S || !S.def.walk) return;
    const p = W().players[0];
    if (state().screen !== 'play' || !p || !W().hasContext(S.name) || W().getPlayerContext(p).name !== S.name) { stop(); return; }
    step(dt);
  }
  // other games: they own the frame, and the player stays where they were in their own world
  function frame(dt) {
    if (!S || S.def.walk) return;
    if (state().screen !== 'play') { stop(); return; }
    step(dt);
    if (!S) return;
    const { renderer, scene, camera } = W(), w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h; camera.near = 0.1; camera.far = 500;
    S.def.camera(S, camera, w / h);
    camera.updateProjectionMatrix?.();
    W().showOnlyContext(S.ctx);
    W().hoverBox && (W().hoverBox.visible = false);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.render(scene, camera);
    if (S.overlay) {   // hands drawn on top of the shop
      renderer.autoClear = false; renderer.clearDepth?.(); renderer.render(S.overlay, camera); renderer.autoClear = true;
    }
  }

  // while a walking game is on, the usual action buttons do nothing else
  const swallow = () => !!S && S.def.walk;

  // ---------------------------------------------------------------- the panel on screen
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') + '.' + Math.floor((t * 10) % 10);
  const PANEL = 'background:rgba(2,6,23,.86);border:1px solid #334155;border-radius:14px;color:#f8fafc;padding:10px 14px;font:600 13px system-ui,sans-serif';
  const BTN = 'pointer-events:auto;cursor:pointer;border:1px solid #64748b;border-radius:10px;padding:6px 14px;color:#fff;font:800 13px system-ui,sans-serif';
  const css = document.createElement('style');
  css.textContent = `body.mini-on #game-clock,body.mini-on #climb-prompt-banner{display:none!important}
    body.mini-own>div:not(#mini-hud):not(#modal-minis){display:none!important}
    #mini-card{position:absolute;left:50%;top:14px;transform:translateX(-50%);min-width:260px;max-width:60vw;text-align:center}
    #mini-panel{position:absolute;right:14px;top:60px;width:250px;max-height:66vh;overflow:hidden}
    #mini-msg{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);max-width:86vw;width:max-content;text-align:center}
    #mini-end{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:320px;max-width:86vw;text-align:center;display:none}
    @media (max-width:700px){#mini-panel{width:170px;font-size:11px!important;top:110px}}
    #modal-minis.hidden{display:none!important}#modal-minis.flex{display:flex}#modal-minis button.joypad-focus,#modal-minis button:focus{outline:3px solid #facc15}`;
  document.head.appendChild(css);
  function hud() {
    document.getElementById('mini-hud')?.remove();
    const el = document.createElement('div'); el.id = 'mini-hud';
    el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:60';
    el.innerHTML = `<div id="mini-card" style="${PANEL}"></div><div id="mini-panel" style="${PANEL}"></div><div id="mini-msg" style="${PANEL}"></div>
      <button id="mini-leave" type="button" style="position:absolute;right:14px;top:14px;background:#7f1d1d;${BTN}">Leave game</button>
      <div id="mini-end" style="${PANEL}"></div>`;
    document.body.appendChild(el);
    el.querySelector('#mini-leave').onclick = (e) => { e.currentTarget.blur(); stop(); };
    S.drawn = {};
  }
  function set(id, html) {
    if (S.drawn[id] === html) return;
    S.drawn[id] = html;
    const el = document.getElementById(id);
    if (el) { el.innerHTML = html; el.style.display = html ? 'block' : 'none'; }
  }
  function drawHud() {
    const h = S.def.hud(S);
    set('mini-card', `<div style="font-size:16px;font-weight:900;color:#7dd3fc">${esc(S.def.name)}</div>${h.card || ''}`);
    set('mini-panel', h.panel || '');
    set('mini-msg', S.ended ? '' : esc(S.msgT > 0 ? S.msg : h.msg || ''));
    const end = document.getElementById('mini-end'), r = S.ended;
    if (r && S.endT > 0.5 && end && end.style.display !== 'block') {
      end.style.display = 'block';
      end.innerHTML = `<div style="font-size:21px;font-weight:900">${esc(r.title)}</div>
        <div style="font-size:40px;color:#facc15">${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}</div>
        ${r.lines.map((l) => `<div style="margin:3px 0">${esc(l)}</div>`).join('')}
        <div style="margin-top:4px;color:#facc15">${r.coins ? 'Paid ' + r.coins + ' coins' : ''}${r.best ? ' • new best' : ''}</div>
        <div style="margin-top:10px;display:flex;gap:10px;justify-content:center"><button type="button" id="mini-again" style="background:#15803d;${BTN}">Again (Cross / Enter)</button><button type="button" id="mini-done" style="background:#1d4ed8;${BTN}">Finish (Circle / Esc)</button></div>`;
      end.querySelector('#mini-again').onclick = () => start(S.id, S.opt);
      end.querySelector('#mini-done').onclick = () => stop();
    }
  }

  // ---------------------------------------------------------------- the menu
  function menuEl() {
    let el = document.getElementById('modal-minis');
    if (el) return el;
    el = document.createElement('div'); el.id = 'modal-minis'; el.className = 'hidden';
    el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(2,6,23,.93);align-items:flex-start;justify-content:center;overflow:auto';
    document.body.appendChild(el);
    return el;
  }
  // games with screens of their own
  const OTHERS = [
    ['jobs', 'Jobs', 'Waiter, postman, taxi, dog catching, restaurant and supermarket work', () => window.Jobs && Jobs.open()],
    ['kitchen', 'Kitchen', 'Chop, measure, mix, fry, bake and plate up', () => window.Cooking && Cooking.open()],
    ['washing', 'Washing up', 'Scrub the restaurant\'s dishes against the clock', () => window.Washing && Washing.open()],
    ['surgery', 'Surgery', 'Operate on injured animals', () => window.Surgery && Surgery.open()],
    ['plants', 'Plants', 'Grow, prune and harvest a potted plant', () => window.Plants && Plants.open()]
  ];
  function open() {
    const el = menuEl(), best = bests();
    const stars = (k) => (best[k] ? '★'.repeat(best[k].stars) : '');
    const card = (id) => {
      const d = games[id];
      const choices = (d.options || [null]).map((o) => {
        const key = o ? id + ':' + o.id : id;
        return `<button type="button" data-act="${esc(key)}" style="margin:6px 6px 0 0;background:#15803d;${BTN}">${esc(o ? o.name : 'Play')} <span style="color:#facc15">${stars(key)}</span></button>`;
      }).join('');
      return `<div style="background:#1e293b;border:1px solid #475569;border-radius:12px;padding:10px 12px"><b style="font:900 16px system-ui">${esc(d.name)}</b><div style="margin-top:4px;color:#cbd5e1;font-size:12px">${esc(d.how)}</div>${choices}</div>`;
    };
    const other = ([key, name, how]) => `<div style="background:#1e293b;border:1px solid #475569;border-radius:12px;padding:10px 12px"><b style="font:900 16px system-ui">${name}</b><div style="margin-top:4px;color:#cbd5e1;font-size:12px">${how}</div><button type="button" data-act="other:${key}" style="margin:6px 6px 0 0;background:#15803d;${BTN}">Open</button></div>`;
    el.innerHTML = `<div style="width:min(1000px,94vw);margin:28px 0;color:#fff;font-family:system-ui,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="font:900 26px system-ui;color:#7dd3fc">Mini games</h2><button type="button" data-act="close" style="background:#7f1d1d;${BTN}">Close</button></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;margin-top:10px">${ORDER.filter((id) => games[id]).map(card).join('')}${OTHERS.map(other).join('')}</div></div>`;
    el.onclick = (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      closeMenu();
      if (act.startsWith('other:')) { const o = OTHERS.find((q) => q[0] === act.slice(6)); if (o) o[3](); return; }
      if (act !== 'close') start(...act.split(':'));
    };
    if (window.UIEngine?.openModal) window.UIEngine.openModal('modal-minis'); else el.classList.replace('hidden', 'flex');
    return true;
  }
  function closeMenu() {
    const el = document.getElementById('modal-minis');
    if (!el || el.classList.contains('hidden')) return;
    if (window.UIEngine?.closeModal) window.UIEngine.closeModal('modal-minis');
    el.classList.add('hidden'); el.classList.remove('flex');
  }

  window.Minis = {
    register, open, close: closeMenu, start, stop, tick, frame, swallow,
    active: () => !!S, walking: () => !!S && !!S.def.walk, own: () => !!S && !S.def.walk, session: () => S,
    lib: { M, FLOOR, blocks, fill, room, actor, person, animal, playerCfg, say, tone, sound, finish, esc, clock }
  };
})();
