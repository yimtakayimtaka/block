/* Party mode: join -> pick games -> pick teams -> (briefing -> countdown -> play -> scores) for each game -> winner.
 * window.Party.  Menu screens read every pad and the keyboard themselves; while a game runs, pad N of the engine is seat N. */
(function () {
  'use strict';
  const M = window.PartyModel;
  const PROFILE_KEY = 'bf_party_profiles_v1', SETTINGS_KEY = 'bf_party_settings_v1';
  const rawPads = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private browsing: not remembered */ } };

  // turn games are played one player at a time on the whole screen
  const TURN_GAMES = [
    { id: 'turn_milking', name: 'Milking Race', icon: '🥛', turn: true, description: 'Fill the bucket as fast as you can.', rules: ['One player at a time.', 'Pull when each marker is in the zone.', 'A full bucket beats any part-full one; then the fastest wins.'], controls: [['Pull left / right', 'L2 / R2', 'A / D'], ['Continue', 'Cross', 'Enter'], ['Give up', 'Start', 'Esc']] },
    { id: 'turn_sewing', name: 'Stitch Perfect', icon: '🧵', turn: true, description: 'Sew along the black lines.', rules: ['One player at a time.', 'Stay on the lines and cover all of them.', 'Highest score wins.'], controls: [['Move / aim', 'Left stick', 'Arrows'], ['Stitch', 'Cross', 'Enter'], ['Needle up / down', 'Square', '1'], ['Finish', 'Circle', 'C']] },
    { id: 'turn_surgery', name: 'Vet Surgery', icon: '🩺', turn: true, description: 'Treat the patient carefully.', rules: ['One player at a time, same patient and difficulty.', 'Work through each stage without hurting the patient.', 'Highest score wins; a failed operation scores nothing.'], controls: [['Move tool', 'Left stick', 'Arrows'], ['Use tool', 'Cross', 'Enter'], ['Give up', 'Start', 'Esc']] }
  ];
  const GOAL = { coins: 'Collect coins', break: 'Break blocks', kills: 'Defeat opponents', points: 'Score points' };
  const ARENA_CONTROLS = [['Move', 'Left stick', 'W A S D'], ['Look', 'Right stick', 'Q E / mouse'], ['Jump', 'Cross', 'Space'], ['Use / attack', 'Square', 'F'], ['Change item', 'L1 / R1', '[ ]'], ['Pause', 'Start', 'Esc']];

  const games = () => (window.ModeEngine ? ModeEngine.list() : []).map(m => ({
    id: m.id, name: m.name, icon: m.icon, mode: m, level: m.level, description: m.description,
    metric: (m.rules[0] || {}).type || 'kills', target: (m.rules[0] || {}).target || 0, controls: ARENA_CONTROLS
  })).concat(TURN_GAMES);

  let P = null;   // the running session
  const playing = () => !!P && (P.screen === 'play' || P.screen === 'pause');

  // ------------------------------------------------------------------ people
  const palette = (i) => (GameConfig.PLAYER_PALETTES[i] || GameConfig.PLAYER_PALETTES[0]).shirt;
  const seatColor = (i) => { const s = P.seats[i]; return P.settings.teams && s.team >= 0 && P.screen !== 'join' ? M.TEAMS[s.team].color : palette(i); };
  const baseLooks = () => (StateStore.state.savedCharacters || []).concat(GameConfig.CHARACTER_PRESETS || []).filter((c, i, a) => c && c.name && a.findIndex(x => x.name === c.name) === i);
  // everything a player can scroll through under "Player": remembered players, then the saved characters
  function looks(seat) {
    const taken = P.seats.filter(s => s !== seat).map(s => s.profileId);
    return P.profiles.filter(p => !taken.includes(p.id)).map(p => ({ label: '★ ' + p.name, profileId: p.id, name: p.name, cfg: p.cfg }))
      .concat(baseLooks().map(c => ({ label: c.name, profileId: '', name: '', cfg: c })));
  }
  function wear(seat, l) {
    seat.cfg = CharRig.normalizeChar(M.clone(l.cfg)); seat.profileId = l.profileId;
    seat.name = l.name || 'Player ' + (P.seats.indexOf(seat) + 1); seat.dirty = true;
  }
  function join(device) {
    const seat = M.join(P.seats, device); if (!seat) return;
    const taken = P.seats.map(s => s.profileId).filter(Boolean);
    const last = M.lastProfile(P.profiles, device, taken);
    const looksNow = looks(seat);
    wear(seat, (last && looksNow.find(l => l.profileId === last.id)) || looksNow.find(l => !l.profileId) || looksNow[0]);
    seat.row = 0; seat.look = -1; seat.kb = null;
    renumber();
    blip(660); render();
  }
  // "Player N" names follow the seat number when someone joins ahead of them or leaves
  function renumber() { P.seats.forEach((s, i) => { if (/^Player \d$/.test(s.name)) s.name = 'Player ' + (i + 1); }); }
  function remember(seat) { M.upsertProfile(P.profiles, seat); store(PROFILE_KEY, P.profiles); }
  const PART_ROWS = [['hat', 'Hat'], ['hair', 'Hair'], ['head', 'Head'], ['face', 'Face'], ['torso', 'Body'], ['back', 'Back'], ['tail', 'Tail']];
  const SKINS = ['#f59e0b', '#fbbf24', '#fcd34d', '#fde68a', '#fed7aa', '#d6a374', '#a16207', '#7c4a21', '#5b3416', '#4ade80', '#93c5fd'];
  const joinRows = () => [{ k: 'look', l: 'Player' }, { k: 'name', l: 'Name' }].concat(PART_ROWS.map(([k, l]) => ({ k, l })), [{ k: 'skin', l: 'Skin' }, { k: 'ready', l: 'Ready' }]);
  function partOptions(seat, slot) {
    const skel = CharRig.getSkeleton(seat.cfg.skeleton), list = CharRig.listParts(skel, slot);
    return (['hat', 'hair', 'back', 'tail'].includes(slot) ? [{ id: null, name: 'none' }] : []).concat(list);
  }
  function rowValue(seat, k) {
    if (k === 'look') return (looks(seat).find(l => l.profileId && l.profileId === seat.profileId) || { label: seat.cfg.name || 'custom' }).label;
    if (k === 'name') return seat.name;
    if (k === 'skin') return '<span style="display:inline-block;width:34px;height:12px;border-radius:3px;background:' + esc(seat.cfg.skinColor || SKINS[0]) + '"></span>';
    if (k === 'ready') return seat.ready ? '✔' : '';
    const o = partOptions(seat, k).find(p => p.id === (seat.cfg.parts[k] || null));
    return esc(o ? o.name || o.id : seat.cfg.parts[k] || 'none');
  }
  function change(seat, k, d) {
    if (k === 'look') { const l = looks(seat); seat.look = ((seat.look < 0 ? (d > 0 ? -1 : 0) : seat.look) + d + l.length) % l.length; const keep = seat.name; wear(seat, l[seat.look]); if (!l[seat.look].profileId && keep && !/^Player \d$/.test(keep)) seat.name = keep; return; }
    if (k === 'skin') { const i = SKINS.indexOf(seat.cfg.skinColor); seat.cfg.skinColor = SKINS[(i + d + SKINS.length) % SKINS.length]; seat.dirty = true; return; }
    const o = partOptions(seat, k); if (!o.length) return;
    const i = o.findIndex(p => p.id === (seat.cfg.parts[k] || null));
    seat.cfg.parts[k] = o[(i + d + o.length) % o.length].id; seat.dirty = true;
  }

  // ------------------------------------------------------------------ small name keyboard, one per player
  const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').concat(['␣', '⌫', 'OK']), KW = 8;
  function nameKey(seat, k) {
    if (k === 'OK') { seat.name = seat.kb.text.trim() || seat.name; seat.kb = null; return; }
    if (k === '⌫') seat.kb.text = seat.kb.text.slice(0, -1);
    else if (seat.kb.text.length < 12) { const c = k === '␣' ? ' ' : k; seat.kb.text += seat.kb.text && !seat.kb.text.endsWith(' ') ? c.toLowerCase() : c; }
  }

  // ------------------------------------------------------------------ input for the menu screens
  const PAD_BTN = { up: 12, down: 13, left: 14, right: 15, ok: 0, back: 1, start: 9 };
  const KEY_ACT = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Enter: 'ok', NumpadEnter: 'ok', Space: 'ok', Escape: 'back', Backspace: 'back' };
  const held = new Map();
  function readPads(now) {
    for (const g of rawPads()) {
      if (!g || !P) continue;
      const on = (a) => !!(g.buttons[PAD_BTN[a]] && g.buttons[PAD_BTN[a]].pressed) || (a === 'left' && g.axes[0] < -0.6) || (a === 'right' && g.axes[0] > 0.6) || (a === 'up' && g.axes[1] < -0.6) || (a === 'down' && g.axes[1] > 0.6);
      for (const a in PAD_BTN) {
        const key = g.index + a, h = held.get(key);
        if (!on(a)) { held.delete(key); continue; }
        if (!h) { held.set(key, now + 380); if (!P.quiet) input(g.index, a); }
        else if (now > h && ['up', 'down', 'left', 'right'].includes(a)) { held.set(key, now + 130); input(g.index, a); }
      }
    }
  }
  function onKey(e) {
    if (!P || P.screen === 'turn-run') return;
    if (playing() && P.screen === 'play') { if (e.code === 'Escape' && !e.repeat) { e.stopImmediatePropagation(); e.preventDefault(); pause(); } return; }
    e.stopImmediatePropagation(); e.preventDefault();
    const seat = P.seats.find(s => s.device === 'kb');
    if (seat && seat.kb) {   // typing a name
      if (e.key === 'Enter') nameKey(seat, 'OK'); else if (e.key === 'Escape') seat.kb = null; else if (e.key === 'Backspace') nameKey(seat, '⌫');
      else if (/^[a-z0-9 ]$/i.test(e.key) && seat.kb.text.length < 12) seat.kb.text += e.key;
      return render();
    }
    const a = KEY_ACT[e.code]; if (a && (!e.repeat || !['ok', 'back'].includes(a))) input('kb', a);
  }

  function input(dev, a) {
    if (!P) return;
    const seat = P.seats.find(s => s.device === dev);
    const S = SCREENS[P.screen]; if (!S || !S.input) return;
    if (!seat && P.screen !== 'join') return;   // only people who joined can steer
    S.input(dev, a, seat);
    if (P && P.root) render();
  }

  // ------------------------------------------------------------------ screens
  const SCREENS = {
    join: {
      input(dev, a, seat) {
        if (!seat) { if (a === 'ok' || a === 'start') join(dev); else if (a === 'back' && !P.seats.length) quit(); return; }
        if (seat.kb) {
          const n = KEYS.length, i = seat.kb.i;
          if (a === 'left') seat.kb.i = (i + n - 1) % n; else if (a === 'right') seat.kb.i = (i + 1) % n; else if (a === 'up') seat.kb.i = (i - KW + n) % n; else if (a === 'down') seat.kb.i = (i + KW) % n;
          else if (a === 'ok') nameKey(seat, KEYS[i]); else if (a === 'start') nameKey(seat, 'OK'); else if (a === 'back') seat.kb = null;
          return;
        }
        if (seat.ready) { if (a === 'back' || a === 'ok') { seat.ready = false; P.allReadyAt = 0; } return; }
        const rows = joinRows(), r = rows[seat.row];
        if (a === 'up') seat.row = (seat.row + rows.length - 1) % rows.length; else if (a === 'down') seat.row = (seat.row + 1) % rows.length;
        else if ((a === 'left' || a === 'right') && r.k !== 'name' && r.k !== 'ready') change(seat, r.k, a === 'left' ? -1 : 1);
        else if ((a === 'ok' && r.k === 'name')) seat.kb = { i: 0, text: /^Player \d$/.test(seat.name) ? '' : seat.name };
        else if ((a === 'ok' && r.k === 'ready') || a === 'start') { seat.ready = true; remember(seat); blip(880); }
        else if (a === 'ok') seat.row++;
        else if (a === 'back') { M.leave(P.seats, dev); renumber(); P.allReadyAt = 0; }
        P.allReadyAt = P.seats.length && P.seats.every(s => s.ready) ? P.allReadyAt || performance.now() + 1500 : 0;
      },
      tick(now) { if (P.allReadyAt && now > P.allReadyAt) { P.allReadyAt = 0; go('games'); } },
      html() {
        const n = P.seats.length > 4 ? M.MAX : 4, g = M.grid(n);   // up to four: full height strips; more: two rows
        let out = '<div class="pt-grid" style="grid-template-columns:repeat(' + g.cols + ',1fr);grid-template-rows:repeat(' + g.rows + ',1fr)">';
        for (let i = 0; i < g.cols * g.rows; i++) {
          const s = P.seats[i];
          if (!s) { out += '<div class="pt-seat pt-empty" data-join="1"><div class="pt-big">＋</div><b>Player ' + (i + 1) + '</b><span>Press START on a controller<br>or ENTER on the keyboard</span></div>'; continue; }
          const col = palette(i);
          out += '<div class="pt-seat" style="--c:' + col + '"><div class="pt-tag">P' + (i + 1) + (s.device === 'kb' ? ' ⌨' : ' 🎮') + '</div><canvas class="pt-av" data-av="' + i + '" width="240" height="260"></canvas><div class="pt-name">' + esc(s.kb ? s.kb.text + '▏' : s.name) + '</div>';
          if (s.kb) out += '<div class="pt-keys">' + KEYS.map((k, j) => '<button data-key="' + j + '" data-seat="' + i + '" class="' + (j === s.kb.i ? 'on' : '') + '">' + k + '</button>').join('') + '</div>';
          else if (s.ready) out += '<div class="pt-ready">✔ READY</div><small>press again to change</small>';
          else out += '<div class="pt-rows">' + joinRows().map((r, j) => n > 4 && Math.abs(j - Math.max(1, Math.min(joinRows().length - 2, s.row))) > 1 ? '' : '<div class="pt-row' + (j === s.row ? ' on' : '') + (r.k === 'ready' ? ' go' : '') + '" data-row="' + j + '" data-seat="' + i + '">' + (r.k === 'ready' ? '<b>Ready!</b>' : '<span>' + r.l + '</span><em>' + (r.k === 'name' ? '✎' : '<i data-dir="-1">◀</i> ' + rowValue(s, r.k) + ' <i data-dir="1">▶</i>') + '</em>') + '</div>').join('') + '</div>';
          out += '</div>';
        }
        return head('Who is playing?', P.allReadyAt ? 'Everyone is ready!' : 'Up / down choose, left / right change, Cross / Enter select, Circle / Esc leave' + (P.seats.length === 4 ? '. More players can still press START' : '')) + out + '</div>';
      }
    },

    games: {
      rows() { return games().map(g => ({ g })).concat([{ teams: true }, { start: true }, { back: true }]); },
      input(dev, a) {
        const rows = SCREENS.games.rows(), r = rows[P.cursor], S = P.settings;
        if (a === 'up') P.cursor = (P.cursor + rows.length - 1) % rows.length; else if (a === 'down') P.cursor = (P.cursor + 1) % rows.length;
        else if (a === 'back') { P.seats.forEach(s => { s.ready = false; }); go('join'); }
        else if (a === 'start') SCREENS.games.begin();
        else if (r.g) {
          if (a === 'ok') { const i = S.games.indexOf(r.g.id); if (i >= 0) S.games.splice(i, 1); else S.games.push(r.g.id); }
          else if (!r.g.turn && (a === 'left' || a === 'right')) { const l = ModeEngine.levelNames(), cur = l.indexOf(S.levels[r.g.id] || r.g.level); S.levels[r.g.id] = l[(cur + (a === 'left' ? -1 : 1) + l.length) % l.length]; }
        } else if (r.teams && (a === 'left' || a === 'right' || a === 'ok')) { const o = [0, 2, 3, 4]; S.teams = o[(o.indexOf(S.teams) + (a === 'left' ? 3 : 1)) % 4]; }
        else if (r.start && a === 'ok') SCREENS.games.begin();
        else if (r.back && a === 'ok') SCREENS.games.input(dev, 'back');
      },
      begin() {
        const S = P.settings; S.games = S.games.filter(id => games().some(g => g.id === id));
        if (!S.games.length) { P.note = 'Pick at least one game'; return; }
        store(SETTINGS_KEY, S); P.note = '';
        startSession();
      },
      html() {
        const S = P.settings, rows = SCREENS.games.rows();
        const line = (r, i) => {
          const on = i === P.cursor ? ' on' : '';
          if (r.g) { const n = S.games.indexOf(r.g.id); return '<div class="pt-row' + on + '" data-i="' + i + '"><span>' + (n >= 0 ? '☑ ' + (n + 1) + '.' : '☐') + ' ' + esc(r.g.icon + ' ' + r.g.name) + '</span><em>' + (r.g.turn ? 'take turns' : '<i data-dir="-1">◀</i> ' + esc(S.levels[r.g.id] || r.g.level || 'current level') + ' <i data-dir="1">▶</i>') + '</em></div>'; }
          if (r.teams) return '<div class="pt-row' + on + '" data-i="' + i + '"><span>🏳 Teams</span><em><i data-dir="-1">◀</i> ' + (S.teams ? S.teams + ' teams' : 'Everyone for themselves') + ' <i data-dir="1">▶</i></em></div>';
          return '<div class="pt-row go' + on + '" data-i="' + i + '"><b>' + (r.start ? '▶ Start (' + S.games.length + ' game' + (S.games.length === 1 ? '' : 's') + ')' : '◀ Back to players') + '</b></div>';
        };
        return head('Choose your games', P.note || 'Cross / Enter adds or removes, left / right changes the level. They play in the order you pick them.') + '<div class="pt-card pt-list">' + rows.map(line).join('') + '</div>' + chips();
      }
    },

    teams: {
      input(dev, a, seat) {
        const n = P.settings.teams;
        if (seat.ready) { if (a === 'ok' || a === 'back') seat.ready = false; return; }
        if (a === 'left') seat.team = seat.team <= 0 ? n - 1 : seat.team - 1; else if (a === 'right') seat.team = (seat.team + 1) % n;
        else if (a === 'ok' && seat.team >= 0) { seat.ready = true; blip(880); }
        else if (a === 'back') { if (seat.team >= 0) seat.team = -1; else go('games'); return; }
        seat.dirty = true;
        if (P.seats.every(s => s.ready)) { if (M.teamsOk(P.seats, n)) briefing(); else { P.note = 'You need players on at least two teams'; P.seats.forEach(s => { s.ready = false; }); } }
      },
      html() {
        const n = P.settings.teams;
        const who = (t) => P.seats.map((s, i) => (s.team === t ? '<div class="pt-token" style="--c:' + seatColor(i) + '"><canvas class="pt-av" data-av="' + i + '" width="120" height="130"></canvas><b>' + esc(s.name) + '</b><span>P' + (i + 1) + (s.ready ? ' ✔' : '') + '</span></div>' : '')).join('');
        let out = head('Pick your team', P.note || 'Move left / right onto a team, then press Cross / Enter') + '<div class="pt-teams" style="grid-template-columns:repeat(' + n + ',1fr)">';
        for (let t = 0; t < n; t++) out += '<div class="pt-team" data-team="' + t + '" style="--c:' + M.TEAMS[t].color + '"><h3>' + M.TEAMS[t].name + ' team</h3><div>' + who(t) + '</div></div>';
        return out + '</div><div class="pt-wait">' + who(-1) + '</div>';
      }
    },

    brief: {
      input(dev, a, seat) {
        if (a === 'ok' || a === 'start') { seat.ready = true; blip(880); if (P.seats.every(s => s.ready)) countdown(); }
        else if (a === 'back') { if (seat.ready) seat.ready = false; else if (!P.history.length) go('games'); }
      },
      html() {
        const g = P.game, teams = P.settings.teams;
        const rules = g.turn ? g.rules : [
          (GOAL[g.metric] || 'Score') + (g.target ? ': first ' + (teams ? 'team' : 'player') + ' to ' + g.target + ' wins, otherwise the most when ' + (g.metric === 'coins' ? 'the coins or the time run out' : 'time is up') : ': most when time is up wins') + '.',
          'Time limit ' + ModeEngine.fmtTime(limit(g)) + '.', teams ? 'Team scores are added together. No friendly fire.' : 'Every player for themselves.'];
        return head('Game ' + (P.index + 1) + ' of ' + P.settings.games.length + ': ' + g.icon + ' ' + g.name, 'Everyone press Cross / Enter when ready') +
          '<div class="pt-brief"><div class="pt-card"><p>' + esc(g.description || '') + '</p><h4>Rules</h4><ul>' + rules.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul></div><div class="pt-card"><h4>Controls</h4><table><tr><th></th><th>Controller</th><th>Keyboard (P1)</th></tr>' + g.controls.map(c => '<tr><td>' + c.map(esc).join('</td><td>') + '</td></tr>').join('') + '</table></div></div>' + chips(true);
      }
    },

    count: { html() { return '<div class="pt-count">' + (P.count > 0 ? P.count : 'GO!') + '</div>'; } },

    turn: {
      input(dev, a, seat) { if ((a === 'ok' || a === 'start') && P.seats.indexOf(seat) === P.turn) runTurn(); else if (a === 'back' && P.seats.indexOf(seat) === P.turn) finishTurn(0, 'skipped'); },
      html() {
        const s = P.seats[P.turn];
        return head(P.game.icon + ' ' + P.game.name, 'Pass to the next player') + '<div class="pt-card pt-center" style="border-color:' + seatColor(P.turn) + '"><canvas class="pt-av" data-av="' + P.turn + '" width="240" height="260"></canvas><h2>' + esc(s.name) + ', your turn!</h2><button class="pt-btn" data-act="ok">Start (Cross / Enter)</button><small>Circle / Esc skips your turn</small></div>' +
          '<div class="pt-wait">' + P.seats.slice(0, P.turn).map((q, i) => '<div class="pt-chip" style="--c:' + seatColor(i) + '">' + esc(q.name) + ': ' + esc(P.turnText[i] || '') + '</div>').join('') + '</div>';
      }
    },
    'turn-run': {},
    play: {},

    pause: {
      rows: [['resume', 'Resume'], ['skip', 'End this game now'], ['quit', 'Quit to menu']],
      input(dev, a) {
        const rows = SCREENS.pause.rows;
        if (a === 'up') P.cursor = (P.cursor + rows.length - 1) % rows.length; else if (a === 'down') P.cursor = (P.cursor + 1) % rows.length;
        else if (a === 'back' || a === 'start') resume();
        else if (a === 'ok') { const k = rows[P.cursor][0]; if (k === 'resume') resume(); else if (k === 'skip') { resume(); matchOver(); } else quit(); }
      },
      html() { return '<div class="pt-card pt-list pt-center"><h2>Paused</h2>' + SCREENS.pause.rows.map((r, i) => '<div class="pt-row go' + (i === P.cursor ? ' on' : '') + '" data-i="' + i + '"><b>' + r[1] + '</b></div>').join('') + '</div>'; }
    },

    scores: {
      input(dev, a, seat) {
        if (performance.now() < P.lockUntil) return;   // a button still held from the game must not skip the scores
        if (a === 'ok' || a === 'start') { seat.ready = true; if (P.seats.every(s => s.ready)) next(); }
      },
      html() {
        const last = P.history[P.history.length - 1], total = M.standings(P.history);
        const table = (rows, cols) => '<table>' + rows.map(r => '<tr style="--c:' + rowColor(r) + '"><td>#' + r.rank + '</td><td><i></i>' + esc(rowName(r)) + '</td>' + cols(r).map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</table>';
        return head(P.game.icon + ' ' + P.game.name + ': results', 'Press Cross / Enter to continue') +
          '<div class="pt-brief"><div class="pt-card"><h4>This game</h4>' + table(last, r => [P.scoreText(r), '+' + r.points + ' pts']) + '</div><div class="pt-card"><h4>Leaderboard</h4>' + table(total, r => [r.points + ' pts']) + '</div></div>' + chips(true);
      }
    },

    final: {
      input(dev, a) {
        if (performance.now() < P.lockUntil) return;
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') P.cursor = 1 - P.cursor;
        else if (a === 'ok') { if (P.cursor === 0) startSession(true); else quit(); }
      },
      html() {
        const total = M.standings(P.history), top = total.filter(r => r.rank === 1), win = top.flatMap(r => r.seats);
        const title = !total.some(r => r.points) ? 'No winner this time!' : top.length > 1 ? 'It\'s a draw: ' + top.map(rowName).join(' & ') : '🏆 ' + rowName(top[0]) + ' wins! 🏆';
        const won = total.some(r => r.points);
        let confetti = ''; for (let i = 0; won && i < 90; i++) confetti += '<i class="pt-conf" style="left:' + (i * 37 % 100) + '%;background:' + ['#f43f5e', '#facc15', '#22c55e', '#38bdf8', '#a855f7'][i % 5] + ';animation-delay:-' + (i * 0.13 % 3.5).toFixed(2) + 's;animation-duration:' + (2.6 + i % 5 * 0.35) + 's"></i>';
        return confetti + head(title, 'Final scoreboard') + '<div class="pt-winners">' + win.map(i => '<div style="--c:' + seatColor(i) + '"><canvas class="pt-av" data-av="' + i + '" data-anim="' + (won ? 'win' : 'idle') + '" width="240" height="260"></canvas><b>' + esc(P.seats[i].name) + '</b></div>').join('') + '</div>' +
          '<div class="pt-card pt-list"><table>' + total.map(r => '<tr style="--c:' + rowColor(r) + '"><td>#' + r.rank + '</td><td><i></i>' + esc(rowName(r)) + '</td><td>' + r.wins + ' won</td><td>' + r.points + ' pts</td></tr>').join('') + '</table></div>' +
          '<div class="pt-buttons"><button class="pt-btn' + (P.cursor === 0 ? ' on' : '') + '" data-i="0">↻ Play again</button><button class="pt-btn' + (P.cursor === 1 ? ' on' : '') + '" data-i="1">Back to menu</button></div>';
      }
    }
  };

  const rowColor = (r) => (r.key[0] === 't' ? M.TEAMS[+r.key.slice(1)].color : palette(r.seats[0]));
  const rowName = (r) => (r.key[0] === 't' ? M.TEAMS[+r.key.slice(1)].name + ' team (' + r.seats.map(i => P.seats[i].name).join(', ') + ')' : P.seats[r.seats[0]].name);
  const head = (t, sub) => '<header><h1>' + esc(t) + '</h1><p>' + esc(sub) + '</p></header>';
  const chips = (ready) => '<div class="pt-wait">' + P.seats.map((s, i) => '<div class="pt-chip" style="--c:' + seatColor(i) + '">P' + (i + 1) + ' ' + esc(s.name) + (ready ? (s.ready ? ' ✔' : ' …') : '') + '</div>').join('') + '</div>';

  // ------------------------------------------------------------------ drawing
  const avatars = new Map();   // seat look -> CharRig avatar (rebuilt only when the look changes)
  function drawAvatars(t) {
    for (const cv of P.root.querySelectorAll('canvas[data-av]')) {
      const i = +cv.dataset.av, s = P.seats[i]; if (!s) continue;
      const anim = cv.dataset.anim || 'idle', cfg = M.dress(s.cfg, seatColor(i)), key = i + anim + cv.width + JSON.stringify(cfg);
      let a = avatars.get(key);
      if (!a) { try { a = { cv: document.createElement('canvas') }; a.cv.width = cv.width; a.cv.height = cv.height; a.av = CharRig.createAvatar(cfg, anim, a.cv); } catch (e) { console.warn(e); a = { av: null }; } if (avatars.size > 60) clearAvatars(); avatars.set(key, a); }
      if (a.av) { a.av.draw(t); const c = cv.getContext('2d'); c.clearRect(0, 0, cv.width, cv.height); c.drawImage(a.cv, 0, 0); }
    }
  }
  function clearAvatars() { for (const a of avatars.values()) { try { a.av && a.av.dispose(); } catch (e) { /* gone */ } } avatars.clear(); }
  function render() {
    if (!P || !P.root) return;
    const S = SCREENS[P.screen];
    const html = S && S.html ? S.html() : '';
    P.root.className = 'pt-' + P.screen + (P.game && P.game.turn && P.screen === 'brief' ? ' pt-solid' : '');   // no level to show behind a take-turns briefing
    P.root.style.display = html ? '' : 'none';
    if (html !== P.lastHtml) { const sc = P.root.querySelector('.pt-list'), top = sc ? sc.scrollTop : 0; P.root.innerHTML = html; P.lastHtml = html; const l = P.root.querySelector('.pt-list'); if (l) { l.scrollTop = top; l.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); } drawAvatars((performance.now() - P.t0) / 1000); }
  }
  function onClick(e) {
    if (!P) return;
    const t = e.target, join_ = t.closest('[data-join]'), key = t.closest('[data-key]'), row = t.closest('[data-row]'), line = t.closest('[data-i]'), team = t.closest('[data-team]'), dir = t.closest('[data-dir]');
    const kb = P.seats.find(s => s.device === 'kb');   // the mouse acts for the keyboard player
    if (join_) return input('kb', 'ok');
    if (key) { const s = P.seats[+key.dataset.seat]; if (s && s.kb) { nameKey(s, KEYS[+key.dataset.key]); render(); } return; }
    if (row) { const s = P.seats[+row.dataset.seat]; if (s) { s.row = +row.dataset.row; if (dir) input(s.device, +dir.dataset.dir < 0 ? 'left' : 'right'); else input(s.device, 'ok'); } return; }
    if (line) { P.cursor = +line.dataset.i; const d = dir ? (+dir.dataset.dir < 0 ? 'left' : 'right') : 'ok'; const who = kb || P.seats[0]; if (who) input(who.device, d); return; }
    if (team && kb) { kb.team = +team.dataset.team; kb.ready = false; input('kb', 'ok'); return; }
    if (P.screen === 'turn' && t.closest('[data-act]')) return runTurn();
    if (P.screen === 'brief' || P.screen === 'scores') { const s = P.seats.find(q => !q.ready); if (s) input(s.device, 'ok'); return; }
    if (P.screen === 'join' && t.closest('.pt-ready') && kb) input('kb', 'ok');
  }

  // ------------------------------------------------------------------ sound
  function blip(freq) { window.SoundEngine?.playTone?.({ freq, duration: 0.07, type: 'square', gain: 0.04 }); }

  // ------------------------------------------------------------------ flow
  function open() {
    if (P) return;
    window.SoundEngine?.unlock?.();
    const saved = load(SETTINGS_KEY, {});
    P = { screen: 'join', seats: [], profiles: load(PROFILE_KEY, []), settings: { games: saved.games || ['coin_rush'], levels: saved.levels || {}, teams: saved.teams || 0 }, history: [], cursor: 0, t0: performance.now(), note: '', quiet: true };
    held.clear();
    document.getElementById('start-menu')?.classList.add('hidden');
    const root = P.root = document.createElement('div'); root.id = 'party'; document.body.appendChild(root);
    root.addEventListener('click', onClick);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'wheel']) root.addEventListener(t, e => e.stopPropagation());
    window.addEventListener('keydown', onKey, true);
    document.body.classList.add('party-on', 'party-menu');
    const loop = (now) => {
      if (!P) return;
      P.raf = requestAnimationFrame(loop);
      if (P.screen !== 'play' && P.screen !== 'turn-run') { readPads(now); if (P) P.quiet = false; }
      if (!P) return;
      SCREENS[P.screen]?.tick?.(now);
      if (P.screen !== 'play' && P.screen !== 'turn-run') { drawAvatars((now - P.t0) / 1000); if (P.screen === 'join' && P.seats.length) render(); }
    };
    render(); P.raf = requestAnimationFrame(loop);
  }
  function go(screen) {
    document.body.classList.toggle('party-menu', !['play', 'pause', 'count'].includes(screen));   // no game HUD over the menus
    P.screen = screen; P.cursor = 0; P.note = ''; P.lastHtml = null; P.quiet = true; held.clear();
    for (const g of rawPads()) if (g) for (const a in PAD_BTN) if (g.buttons[PAD_BTN[a]]?.pressed) held.set(g.index + a, Infinity);   // held buttons must be let go first
    render();
  }
  function startSession(again) {
    P.history = []; P.index = 0;
    if (P.settings.teams && !again) { P.seats.forEach(s => { s.ready = false; s.team = -1; }); go('teams'); } else briefing();
  }
  const limit = (g) => (g.mode && g.mode.timeLimit) || 180;

  async function briefing() {
    const g = P.game = games().find(x => x.id === P.settings.games[P.index]);
    if (!g) return next();
    P.seats.forEach(s => { s.ready = false; });
    go('brief');
    if (!g.turn) await loadArena(g);
  }
  // build the level and the players now, so the briefing shows the real thing behind it
  async function loadArena(g) {
    const n = P.seats.length, teams = P.settings.teams, st = StateStore.state;
    st.partyChars = P.seats.map((s, i) => M.dress(s.cfg, seatColor(i), s.name));
    const bots = n === 1 ? g.mode.bots : [];
    const mode = Object.assign(M.clone(g.mode), { level: P.settings.levels[g.id] || g.level, maxPlayers: n, minPlayers: 1, screen: n > 1 ? 'split' : 'single', rules: [], teams, bots, timeLimit: limit(g) });
    P.loading = true; P.preview = false;
    try { await ModeEngine.play(mode); }
    finally { if (P) P.loading = false; }
    if (!P) return;
    WorldEngine.players.forEach((p, i) => {
      if (!p) return; const s = P.seats[i];
      if (s) { p.name = s.name; if (teams) p.team = s.team; } else if (teams) p.team = (P.seats[0].team + 1) % teams;
      p.uiOpen = true;
    });
    P.preview = true;
  }
  async function countdown() {
    go('count'); P.count = 3; render();
    const g = P.game;
    const waitLoad = () => new Promise(res => { const t = () => (!P || !P.loading ? res() : setTimeout(t, 100)); t(); });
    if (!g.turn) { await waitLoad(); if (!P) return; P.preview = false; }
    for (let c = 3; c >= 0; c--) {
      if (!P || P.screen !== 'count') return;
      P.count = c; render(); blip(c ? 520 : 1040);
      await new Promise(res => setTimeout(res, c ? 900 : 500));
    }
    if (!P || P.screen !== 'count') return;
    if (g.turn) { P.turn = 0; P.turnValue = []; P.turnText = []; go('turn'); } else startArena();
  }
  function startArena() {
    const g = P.game;
    GameplayEngine.resetMatchStatsAndTimer(limit(g));
    WorldEngine.players.forEach((p) => { if (!p) return; p.uiOpen = false; p.points = 0; p.blocksBroken = 0; if (g.metric === 'break') p.breakPoints = 9999; });
    P.coins = P.seats.map(() => 0); P.lastCoins = []; P.hadCoins = false;
    go('play'); buildHud();
  }
  function values() {
    const g = P.game, pl = WorldEngine.players;
    return P.seats.map((s, i) => {
      const p = pl[i]; if (!p) return 0;
      if (g.metric === 'coins') return P.coins[i];
      if (g.metric === 'break') return p.blocksBroken || 0;
      if (g.metric === 'points') return p.points || 0;
      return p.kills || 0;
    });
  }
  function buildHud() {
    P.hud?.remove();
    P.hud = document.createElement('div'); P.hud.id = 'party-hud'; document.body.appendChild(P.hud);
  }
  function hudTick() {
    const st = StateStore.state, v = values();
    WorldEngine.players.forEach((p, i) => {
      if (!p || !P.seats[i] || P.game.metric !== 'coins') return;
      const now = StateStore.matsOf(p).coin || 0;
      if (P.lastCoins[i] !== undefined && now > P.lastCoins[i]) P.coins[i] += now - P.lastCoins[i];
      P.lastCoins[i] = now;
    });
    const rows = M.rank(v, P.seats, P.settings.teams);
    const html = '<b>⏱ ' + ModeEngine.fmtTime(Math.ceil(st.matchTimeRemainingSec || 0)) + '</b>' + rows.map(r => '<span style="--c:' + rowColor(r) + '">' + esc(r.key[0] === 't' ? M.TEAMS[+r.key.slice(1)].name : P.seats[r.seats[0]].name) + ' ' + r.value + (P.game.target ? '/' + P.game.target : '') + '</span>').join('');
    if (P.hud && html !== P.hudHtml) { P.hud.innerHTML = html; P.hudHtml = html; }
    const left = P.game.metric === 'coins' && (WorldEngine.collectibles || []).some(c => c.type === 'coin');
    if (left) P.hadCoins = true;
    if ((P.game.target && rows[0].value >= P.game.target) || (P.hadCoins && !left)) matchOver();   // nothing left to collect: no point waiting
  }
  function pause() { if (P.screen === 'play') go('pause'); }
  function resume() { go('play'); }
  function endArena() {
    P.hud?.remove(); P.hud = null; P.hudHtml = '';
    for (const p of WorldEngine.players) if (p) { p.uiOpen = true; p.shieldActive = false; }
  }
  function matchOver() {
    if (!P || (P.screen !== 'play' && P.screen !== 'pause')) return;
    const v = values();
    endArena();
    window.SoundEngine?.playGameOver?.();
    const unit = { coins: ' coins', break: ' blocks', kills: ' defeated', points: ' points' }[P.game.metric] || '';
    P.scoreText = (r) => r.value + unit;
    score(v);
  }
  function score(v) {
    P.history.push(M.rank(v, P.seats, P.settings.teams));
    P.seats.forEach(s => { s.ready = false; });
    P.lockUntil = performance.now() + 900;
    go('scores');
  }
  function next() {
    P.index++;
    if (P.index < P.settings.games.length) return briefing();
    leaveGame();
    P.lockUntil = performance.now() + 900; go('final');
  }

  // ---- turn games
  function runTurn() {
    if (P.screen !== 'turn') return;
    const i = P.turn, seat = P.seats[i], id = P.game.id;
    go('turn-run');
    // only the player whose turn it is may steer; the mini games read "any controller"
    navigator.getGamepads = () => (seat.device === 'kb' ? [] : Array.from(rawPads()).map(g => (g && g.index === seat.device ? g : null)));
    const done = (value, text) => { navigator.getGamepads = rawPads; if (P && P.screen === 'turn-run') finishTurn(value, text); };
    try {
      if (id === 'turn_milking') Promise.resolve(Milking.start(null, { kind: 'cow', noSetup: true }, (r) => { if (!r || r.quit) return done(0, 'gave up'); done(r.complete ? Math.max(1001, Math.round(100000 - r.time * 100)) : Math.round(r.milk * 10), r.complete ? r.time.toFixed(1) + ' s' : r.milk.toFixed(1) + ' L'); })).then(ok => { if (ok === false) done(0, 'could not start'); });
      else if (id === 'turn_sewing') Sewing.start({ mode: 'auto' }, (r) => done(r && !r.quit ? r.score || 0 : 0, r && !r.quit ? (r.score || 0) + '%' : 'gave up'));
      else Surgery.load().then((D) => { const d = D || Surgery.data(); Surgery.play(d.patients[0], d.difficulties[0], (r) => { const sc = r && r.status === 'done' ? Math.max(1, Math.round((r.final && r.final.score) || 0)) : 0; done(sc, sc ? sc + ' points' : 'no score'); }); });
    } catch (e) { console.warn('mini game failed', e); done(0, 'could not start'); }
  }
  function finishTurn(value, text) {
    P.turnValue[P.turn] = value; P.turnText[P.turn] = text; P.turn++;
    if (P.turn < P.seats.length) return go('turn');
    const texts = P.turnText.slice(), teams = P.settings.teams;
    // times are turned into big numbers for ranking, so show the words instead
    P.scoreText = (r) => r.seats.map(i => texts[i]).join(', ');
    score(teams ? teamValues(P.turnValue) : P.turnValue);
  }
  // teams of different sizes compete on their average turn
  function teamValues(v) { const size = {}; P.seats.forEach(s => { size[s.team] = (size[s.team] || 0) + 1; }); return v.map((x, i) => x / size[P.seats[i].team]); }

  function leaveGame() {
    P.preview = false;
    navigator.getGamepads = rawPads;
    const st = StateStore.state;
    st.partyChars = null; st.matchEnded = false; st.matchSummaryOpen = false;
    if (window.ModeEngine && ModeEngine.active) ModeEngine.clear();
    UIEngine.setScreenMode('menu');
    document.getElementById('start-menu')?.classList.add('hidden');
  }
  function quit() {
    if (!P) return;
    P.hud?.remove();
    leaveGame();
    cancelAnimationFrame(P.raf);
    window.removeEventListener('keydown', onKey, true);
    P.root.remove(); clearAvatars(); document.body.classList.remove('party-on', 'party-menu');
    P = null;
    UIEngine.setScreenMode('menu');
  }

  // ------------------------------------------------------------------ hooks used by the engine
  // while a game runs, engine pad N belongs to seat N (holes stay holes), and Start pauses instead of changing the camera
  function seatPads() {
    if (!playing()) return null;
    const all = rawPads(), out = new Array(M.MAX);
    P.seats.forEach((s, i) => {
      const g = s.device === 'kb' ? null : all[s.device]; if (!g) return;
      if (g.buttons[9]?.pressed && !s.startHeld && P.screen === 'play') pause();
      s.startHeld = !!g.buttons[9]?.pressed;
      out[i] = { index: i, id: g.id, axes: g.axes, buttons: g.buttons.map((b, n) => (n === 8 || n === 9 ? { pressed: false, value: 0 } : b)), vibrationActuator: g.vibrationActuator, connected: true };
    });
    return out;
  }
  // main loop: true = the party has drawn (or deliberately frozen) this frame and the world must not run
  function frame() {
    if (!P) return false;
    if (playing() && StateStore.state.screen === 'menu') { quit(); return false; }   // left through the game's own Menu button
    if (P.screen === 'play') { hudTick(); return false; }
    if (P.preview && WorldEngine.players[0]) {   // slow fly-round of the level behind the briefing
      const r = WorldEngine.renderer, cam = P.cam || (P.cam = new THREE.PerspectiveCamera(55, 1, 0.1, 500)), at = WorldEngine.players[0].pos, a = performance.now() * 0.00012;
      cam.aspect = window.innerWidth / window.innerHeight; cam.updateProjectionMatrix();
      cam.position.set(at.x + Math.cos(a) * 18, at.y + 11, at.z + Math.sin(a) * 18); cam.lookAt(at.x, at.y, at.z);
      WorldEngine.rebuildDirtyBatches(); WorldEngine.showOnlyContext(WorldEngine.getPlayerContext(WorldEngine.players[0]));
      r.setScissorTest(false); r.setViewport(0, 0, window.innerWidth, window.innerHeight); r.render(WorldEngine.scene, cam);
      return true;
    }
    if (P.screen === 'pause') { window.InputEngine?.pollJoypads?.(0); return true; }
    if (P.screen === 'count' && !P.game.turn && !P.loading) { UIEngine.renderScene(); return true; }
    return StateStore.state.screen !== 'menu';
  }

  const CSS = `
  #party{position:fixed;inset:0;z-index:99960;background:radial-gradient(circle at 50% 0,#1e1b4b,#020617 70%);color:#f1f5f9;font:14px Inter,system-ui,sans-serif;display:flex;flex-direction:column;overflow:hidden;user-select:none}
  #party.pt-brief{background:linear-gradient(#020617e6,#020617a0)} #party.pt-brief.pt-solid{background:radial-gradient(circle at 50% 0,#1e1b4b,#020617 70%)} #party.pt-count,#party.pt-pause{background:#02061766;justify-content:center;align-items:center}
  #party header{text-align:center;padding:14px 10px 8px} #party h1{font-size:28px;font-weight:900} #party header p{opacity:.7}
  .pt-grid{flex:1;min-height:0;display:grid;gap:8px;padding:8px}
  .pt-seat{--c:#475569;border:3px solid var(--c);border-radius:14px;background:#0f172acc;display:flex;flex-direction:column;align-items:center;min-height:0;overflow:auto;padding:6px;position:relative}
  .pt-empty{justify-content:center;border-style:dashed;opacity:.65;text-align:center;gap:6px;cursor:pointer} .pt-big{font-size:48px}
  .pt-tag{position:absolute;left:6px;top:6px;background:var(--c);color:#020617;font-weight:900;border-radius:6px;padding:1px 8px}
  .pt-av{max-width:70%;height:auto;flex:none} .pt-seat .pt-av{width:min(150px,60%)} .pt-grid[style*="1fr 1fr"] .pt-av,.pt-grid[style*="repeat(2"] .pt-av{width:min(90px,40%)}
  .pt-name{font-size:20px;font-weight:800;min-height:28px} .pt-ready{font-size:30px;font-weight:900;color:#4ade80;margin:12px;cursor:pointer}
  .pt-rows{width:100%} .pt-row{display:flex;justify-content:space-between;gap:8px;padding:3px 8px;border-radius:7px;cursor:pointer;white-space:nowrap} .pt-row em{font-style:normal;color:#93c5fd;overflow:hidden;text-overflow:ellipsis} .pt-row i{font-style:normal;padding:0 4px}
  .pt-row.on{background:#0ea5e9;color:#fff} .pt-row.on em{color:#fff} .pt-row.go{justify-content:center}
  .pt-keys{display:grid;grid-template-columns:repeat(${KW},1fr);gap:3px;width:100%} .pt-keys button{background:#1e293b;border-radius:5px;padding:4px 0;font-weight:700} .pt-keys button.on{background:#0ea5e9}
  .pt-card{background:#0f172aee;border:2px solid #334155;border-radius:14px;padding:12px 18px}
  .pt-list{width:min(640px,94vw);margin:6px auto;min-height:0;overflow:auto} .pt-list .pt-row{padding:7px 12px;font-size:15px}
  .pt-brief{display:flex;flex-wrap:wrap;gap:14px;justify-content:center;align-items:flex-start;padding:8px;overflow:auto;min-height:0} .pt-brief .pt-card{width:min(440px,94vw)}
  #party h4{font-weight:900;color:#a5b4fc;margin:8px 0 4px} #party ul{list-style:disc;padding-left:18px}
  #party table{width:100%;border-collapse:collapse} #party td,#party th{padding:4px 6px;text-align:left} #party tr[style] td{border-bottom:1px solid #334155} #party td i{display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--c);margin-right:6px}
  .pt-wait{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;padding:10px;margin-top:auto} .pt-chip{border:2px solid var(--c);border-radius:20px;padding:3px 12px;background:#0f172a;font-weight:700}
  .pt-teams{flex:1;min-height:0;display:grid;gap:8px;padding:8px} .pt-team{border:3px solid var(--c);border-radius:14px;background:color-mix(in srgb,var(--c) 18%,#0f172a);text-align:center;overflow:auto;cursor:pointer} .pt-team h3{font-weight:900;font-size:20px;padding:8px} .pt-team>div{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
  .pt-token{display:flex;flex-direction:column;align-items:center;border-bottom:4px solid var(--c);padding:2px 8px} .pt-token .pt-av{width:80px}
  .pt-count{font-size:22vh;font-weight:900;text-shadow:0 6px 30px #000,0 0 6px #000}
  .pt-center{margin:auto;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
  .pt-btn{background:#334155;border-radius:10px;padding:10px 22px;font-weight:900;font-size:16px} .pt-btn.on{background:#22c55e;color:#052e16}
  .pt-buttons{display:flex;gap:12px;justify-content:center;padding:12px} .pt-winners{display:flex;justify-content:center;flex-wrap:wrap;gap:12px} .pt-winners>div{display:flex;flex-direction:column;align-items:center;border-bottom:6px solid var(--c)} .pt-winners .pt-av{width:min(180px,26vh)}
  .pt-conf{position:absolute;top:-12px;width:9px;height:14px;animation:pt-fall linear infinite;pointer-events:none} @keyframes pt-fall{to{transform:translateY(105vh) rotate(720deg)}}
  #party-hud{position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:99950;display:flex;gap:10px;background:#020617cc;border-radius:10px;padding:4px 12px;font:800 14px Inter,system-ui;color:#fff;white-space:nowrap;pointer-events:none}
  #party-hud span{border-bottom:3px solid var(--c)}
  body.party-on #quest-hud,body.party-on #mode-hud,body.party-on #poly-budget-hud,body.party-on #modal-match-summary{display:none!important}
  body.party-menu #split-grid-overlay,body.party-menu #split-crosshairs-container,body.party-menu #toast-banner,body.party-menu #hud-top{display:none!important}
  `;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  document.getElementById('menu-btn-party')?.addEventListener('click', (e) => { e.currentTarget.blur(); open(); });

  window.Party = { open, quit, frame, seatPads, matchOver, get playing() { return playing(); }, get active() { return !!P; }, get state() { return P; }, games };
})();
