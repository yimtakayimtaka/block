// minis/outdoor.js - fish rescue, mole dig, sheep herding and tree climb.
(function () {
  'use strict';
  const M = window.MiniModel, A = window.MiniArt, L = window.Minis.lib;
  const Y = L.FLOOR;
  const look = (cam, fov, px, py, pz, tx, ty, tz) => { cam.fov = fov; cam.position.set(px, py, pz); cam.lookAt(tx, ty, tz); };
  const sky = (S, colour, near, far) => {
    const scene = window.WorldEngine.scene;
    scene.background = new THREE.Color(colour);
    scene.fog = near ? new THREE.Fog(colour, near, far) : null;
  };
  const bar = (label, value) => `<div>${label}: <b style="color:#facc15">${value}</b></div>`;

  // ================================================================ fish rescue
  const SWIM = 0.9;
  window.Minis.register('fish', {
    name: 'Save the fish', walk: false,
    how: 'Swim into fish so they follow you, then lead them out of the glowing ring. Keep clear of the sleeping sharks, and do not drag your shoal across the reef.',
    help: 'Left stick (WASD) swims. Collect fish, avoid sharks and rocks, reach the glowing exit.',
    create(S) {
      const g = S.st = M.makeFish(S.seed), [hw, hd] = M.FISH.half;
      L.blocks((set) => {
        L.room(set, hw + 1, hd + 1, 'ice', 'stone');
        L.fill(set, -hw - 1, hd + 1, hw + 1, hd + 1, 1, 'stone');
        for (const [x, z] of g.rocks) set(x, 1, z, 'story_rock');
      });
      sky(S, '#0c4a6e', 26, 60);
      const root = S.root;
      for (let i = 0; i < 46; i++) {
        const w = A.weed(0.5 + ((i * 37) % 10) / 12);
        w.position.set(((i * 89) % (hw * 2)) - hw + 0.3, Y, ((i * 53) % (hd * 2)) - hd + 0.4); root.add(w);
      }
      S.me = A.fish(0, true); S.me.group.scale.setScalar(1.2); root.add(S.me.group);
      S.mesh = new Map();
      for (const f of g.strays) { const m = A.fish(f.id + 1); m.group.scale.setScalar(1.25); root.add(m.group); S.mesh.set(f.id, m); }
      S.sharks = g.sharks.map((s) => {
        const m = A.shark(); root.add(m.group);
        const z = A.tag('z z z', '#38bdf8'), bang = A.tag('!', '#ef4444'); root.add(z); root.add(bang);
        return { s, m, z, bang };
      });
      const [ex, ez] = M.FISH.exit;
      for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; A.ball(root, 0.2, '#fde047', ex + Math.cos(a) * M.FISH.exitR, Y + 0.25, ez + Math.sin(a) * M.FISH.exitR); }
      const t = A.tag('Exit', '#fde047'); t.position.set(ex, Y + 2, ez); root.add(t);
      this.place(S, 0);
    },
    place(S, dt) {
      const g = S.st;
      const put = (m, f, swim) => { m.group.position.set(f.x, SWIM + Math.sin(S.t * 2 + f.x) * 0.05, f.z); m.group.rotation.y = f.h - Math.PI / 2; window.FishRig.animate(m, dt, { swim }); };
      put(S.me, g.lead, g.over_ ? 0.2 : 1);
      S.me.group.visible = !g.eaten;
      for (const f of g.chain) put(S.mesh.get(f.id), f, 0.9);
      for (const f of g.strays) put(S.mesh.get(f.id), f, 0.25);
      for (const q of S.sharks) {
        put(q.m, q.s, q.s.awake ? 1.6 : 0.12);
        q.z.visible = !q.s.awake; q.bang.visible = !!q.s.awake;
        q.z.position.set(q.s.x, SWIM + 1.3 + Math.sin(S.t * 1.5) * 0.12, q.s.z); q.bang.position.set(q.s.x, SWIM + 1.3, q.s.z);
      }
    },
    update(S, dt, inp) {
      const g = S.st;
      if (!S.ended) for (const ev of M.fishStep(g, dt, inp)) {
        if (ev === 'join') L.tone(500 + g.chain.length * 45, 0.08, 'triangle', 0.08);
        else if (ev === 'lost') { L.tone(220, 0.15, 'sawtooth', 0.06, 110); L.say('A fish came loose!', 1.2); }
        else if (ev === 'wake') { L.tone(90, 0.3, 'sawtooth', 0.09); L.say('A shark woke up!', 1.5); }
        else if (ev === 'eaten' || ev === 'escape') {
          const r = M.fishResult(g);
          L.finish({ title: r.eaten ? 'Eaten by a shark!' : 'You escaped!', stars: r.stars, score: r.saved * 1000 - r.time, lines: r.eaten ? ['No fish saved this time'] : ['Saved ' + r.saved + ' of ' + r.total + ' fish', 'Time ' + L.clock(r.time)] });
        }
      }
      this.place(S, dt);
    },
    camera(S, cam, aspect) {
      const g = S.st.lead, k = Math.max(1, 1.3 / aspect);
      look(cam, 50, g.x * 0.85, Y + 14 * k, g.z + 8.5 * k, g.x * 0.85, Y, g.z);
    },
    hud(S) {
      const g = S.st;
      return { card: `<div>Following you: <b style="color:#facc15">${g.chain.length}</b> of ${g.total} &nbsp; &#9201; ${L.clock(g.time)}</div>`, msg: g.chain.length ? 'Lead them to the glowing ring to save them' : 'Swim into a fish to make it follow you' };
    }
  });

  // ================================================================ mole dig
  const cellPos = (c, row) => [c - 6, 10 - row];
  window.Minis.register('mole', {
    name: 'Mole dig', walk: false,
    how: 'Remember where the treasure is before the soil covers it, then tunnel to it. Hitting a hidden rock stops you for 2 seconds. Most treasure in 60 seconds wins.',
    help: 'Look where the treasure is! Then dig with the left stick / d-pad (WASD).',
    create(S) {
      const g = S.st = M.makeMole(S.seed);
      sky(S, '#7dd3fc');
      L.blocks((set) => {
        for (let x = -7; x <= 7; x++) for (let y = 0; y <= 9; y++) set(x, y, -1, 'mud');   // the dark earth behind the tunnels
        for (let y = 0; y <= 9; y++) { set(-7, y, 0, 'stone'); set(7, y, 0, 'stone'); }
        for (let x = -6; x <= 6; x++) set(x, 0, 0, 'stone');
      });
      S.moleG = A.mole(); S.root.add(S.moleG);
      S.gems = new THREE.Group(); S.root.add(S.gems);
      for (const [x, i] of [[-6, 0], [-3.5, 1], [4, 2], [6, 3]]) { const w = A.weed(0.5 + i * 0.1); w.position.set(x, 9.5, -0.6); S.root.add(w); }
      this.lay(S);
    },
    // a fresh field of soil with new treasure
    lay(S) {
      const g = S.st;
      L.blocks((set) => { for (let row = 1; row <= M.MOLE.rows; row++) for (let c = 0; c < M.MOLE.cols; c++) set(...cellPos(c, row), 0, 'dirt'); });
      while (S.gems.children.length) S.gems.remove(S.gems.children[0]);
      S.gemAt = new Map();
      for (const k of g.treasure) { const [x, y] = cellPos(...k.split(',').map(Number)); const m = A.gem(); m.position.set(x, y, 0.62); S.gems.add(m); S.gemAt.set(k, m); }
      S.round = g.round;
    },
    update(S, dt, inp) {
      const g = S.st, was = g.look;
      if (!S.ended) {
        M.moleStep(g, dt);
        const d = inp.down, x = d.left || inp.L.x < -0.5 ? -1 : d.right || inp.L.x > 0.5 ? 1 : 0, y = d.up || inp.L.y < -0.5 ? -1 : d.down || inp.L.y > 0.5 ? 1 : 0;
        const dir = x && (!y || Math.abs(inp.L.x) >= Math.abs(inp.L.y)) ? [x, 0] : [0, y];
        const res = M.moleDig(g, ...dir);
        if (res === 'dig' || res === 'treasure') {
          const [c, row] = g.mole;
          L.blocks((set) => set(...cellPos(c, row), 0, null));
          if (res === 'dig') L.tone(120, 0.05, 'triangle', 0.08);
          else { L.tone(1200, 0.14, 'triangle', 0.09, 1600); const m = S.gemAt.get(M.cellKey(c, row)); if (m) S.gems.remove(m); L.say('Treasure!', 1); }
        } else if (res === 'rock') {
          L.tone(90, 0.25, 'square', 0.09); L.say('Clunk! A rock. Wait a moment...', 2);
          const [c, row] = [g.mole[0] + dir[0], g.mole[1] + dir[1]];
          L.blocks((set) => set(...cellPos(c, row), 0, 'stone'));
        } else if (res === 'round') { L.tone(900, 0.3, 'triangle', 0.09, 1500); L.say('You found it all! A new field...', 2.5); this.lay(S); }
        if (g.over_) { const r = M.moleResult(g); L.finish({ title: "Time's up!", stars: r.stars, score: r.score, lines: [r.score + ' treasure collected', r.bumps + ' rocks bumped'] }); }
      }
      if (was > 0 && !g.look) L.say('Dig!', 1);
      for (const [k, m] of S.gemAt) { m.visible = g.look > 0 && g.treasure.has(k); m.rotation.z = Math.sin(S.t * 3 + m.position.x) * 0.2; }
      const [x, y] = cellPos(...g.mole);
      S.moleG.position.x += (x - S.moleG.position.x) * Math.min(1, dt * 18);
      S.moleG.position.y += (y - 0.45 - S.moleG.position.y) * Math.min(1, dt * 18);
      S.moleG.position.z = 0.55; S.moleG.scale.setScalar(1.15);
      S.moleG.rotation.y = g.face[0] * 1.2;
      S.moleG.rotation.z = g.stun > 0 ? Math.sin(S.t * 18) * 0.25 : 0;
    },
    camera(S, cam, aspect) {
      const d = Math.max(16, 17.5 / Math.max(0.5, aspect));
      look(cam, 45, 0, 5.4, d, 0, 5.4, 0);
    },
    hud(S) {
      const g = S.st;
      return {
        card: `<div>&#128142; <b style="color:#facc15">${g.score}</b> &nbsp; &#9201; ${g.left.toFixed(0)}s${g.look > 0 ? ' &nbsp; <b style="color:#fde68a">Memorise! ' + Math.ceil(g.look) + '</b>' : ''}</div>`,
        msg: g.look > 0 ? 'Remember where the treasure is' : g.stun > 0 ? 'Ouch! Seeing stars...' : 'Left stick / d-pad (WASD): dig'
      };
    }
  });

  // ================================================================ sheep herding
  const WOOL = { white: '#f1f5f9', black: '#27272a', brown: '#a16207' };
  const FLAG = { white: '#f8fafc', black: '#111827', brown: '#92400e' };
  window.Minis.register('herd', {
    name: 'Sheep herding', walk: false,
    options: M.HERD_LEVELS.map((l) => ({ id: l.id, name: l.name })),
    how: 'You are the sheepdog. Run round behind the sheep and bark to send them running into their pen. With more colours, each must go to its own pen.',
    help: 'Left stick (WASD) runs. Right stick (arrows) aims, R2 / Square (Space) barks. Sheep run away from you.',
    create(S, opt) {
      const g = S.st = M.makeHerd(S.seed, opt), [hw, hd] = M.HERD.half;
      sky(S, '#bae6fd');
      L.blocks((set) => L.room(set, hw + 3, hd + 3, 'grass', null));
      const root = S.root;
      const rail = (a, c) => { const f = A.fence(...a, c); f.position.y = Y; root.add(f); };
      rail([-hw, -hd, hw, -hd], '#78350f'); rail([-hw, hd, hw, hd], '#78350f'); rail([-hw, -hd, -hw, hd], '#78350f'); rail([hw, -hd, hw, hd], '#78350f');
      for (const f of g.fences) rail(f, '#d6a86c');
      for (const p of g.pens) {
        A.box(root, p.x2 - p.x1 - 0.2, 0.02, p.z2 - p.z1 - 0.2, p.colour === 'black' ? '#52525b' : p.colour === 'brown' ? '#b45309' : '#e2e8f0', p.x, Y + 0.012, (p.z1 + p.z2) / 2);
        A.box(root, 0.12, 2, 0.12, '#475569', p.x - M.HERD.gate / 2, Y + 1, p.z2);
        A.box(root, 0.9, 0.55, 0.06, FLAG[p.colour], p.x - M.HERD.gate / 2 + 0.5, Y + 1.7, p.z2);
        const t = A.tag(p.colour[0].toUpperCase() + p.colour.slice(1) + ' sheep', FLAG[p.colour]); t.position.set(p.x, Y + 2.2, p.z1); root.add(t);
      }
      S.dog = L.animal('dog', root);
      S.sheep = g.sheep.map((s) => L.animal('sheep', root, WOOL[s.colour]));
      S.waves = [0, 1, 2].map(() => {
        const w = new THREE.Group(), spread = Math.acos(M.HERD.barkCos);
        for (let i = -4; i <= 4; i++) { const a = i / 4 * spread; A.box(w, 0.3, 0.06, 0.1, '#fef08a', Math.sin(a), 0, Math.cos(a)).rotation.y = a; }
        root.add(w); return w;
      });
      S.woof = A.tag('WOOF!', '#facc15'); root.add(S.woof);
      this.place(S, 0);
    },
    place(S, dt) {
      const g = S.st;
      S.dog.position.set(g.dog.x, Y, g.dog.z); S.dog.rotation.y = g.dog.h; S.dog.userData.actor.update(dt, g.dog.speed || 0);
      g.sheep.forEach((s, i) => { const m = S.sheep[i]; m.position.set(s.x, Y, s.z); m.rotation.y = s.h; m.userData.actor.update(dt, s.speed || 0); });
      const k = g.bark > 0 ? 1 - g.bark / 0.35 : 0;
      S.waves.forEach((w, i) => {
        w.visible = g.bark > 0;
        w.position.set(g.dog.x, Y + 0.6, g.dog.z); w.rotation.y = Math.atan2(g.barkDir[0], g.barkDir[1]);
        w.scale.setScalar(1 + k * M.HERD.barkRange * (1 - i * 0.22));
      });
      S.woof.visible = g.bark > 0; S.woof.position.set(g.dog.x, Y + 2, g.dog.z);
    },
    update(S, dt, inp) {
      const g = S.st;
      if (!S.ended) {
        if (inp.edge.r2 || inp.edge.square || inp.edge.cross) {
          const heard = M.herdBark(g, inp.R.x, inp.R.y);
          if (heard) { L.tone(320, 0.08, 'sawtooth', 0.12, 180); if (heard.length) L.tone(560, 0.12, 'triangle', 0.04, 500); }
        }
        for (const ev of M.herdStep(g, dt, inp)) {
          if (ev === 'penned') { L.tone(880, 0.12, 'triangle', 0.08, 1100); L.say('In the pen! ' + g.sheep.filter((s) => s.penned).length + ' of ' + g.sheep.length, 1.2); }
          else if (ev === 'done') { const r = M.herdResult(g); L.finish({ title: 'All the sheep are home!', stars: r.stars, score: -r.time, lines: [r.total + ' sheep penned in ' + L.clock(r.time), r.barks + ' barks'] }); }
        }
      }
      this.place(S, dt);
    },
    camera(S, cam, aspect) {
      const k = Math.max(1, 1.5 / aspect);
      look(cam, 45, 0, 27 * k, 17 * k, 0, 0, -0.3);
    },
    hud(S) {
      const g = S.st;
      const rows = g.pens.map((p) => { const all = g.sheep.filter((s) => s.colour === p.colour); return bar(p.colour[0].toUpperCase() + p.colour.slice(1), all.filter((s) => s.penned).length + ' / ' + all.length); }).join('');
      return { card: `<div>&#9201; ${L.clock(g.time)}</div>`, panel: rows, msg: 'Left stick (WASD): run • Right stick (arrows): aim • R2 / Square (Space): bark' };
    }
  });

  // ================================================================ tree climb
  const TRUNK = 1.7;
  window.Minis.register('tree', {
    name: 'Tree climb', walk: false,
    how: 'Run up the giant tree. Steer left and right round the trunk to miss the branches. Three knocks and you fall. Reach the top as fast as you can.',
    help: 'Left / right (stick, d-pad, A and D) goes round the trunk. Miss the branches!',
    create(S) {
      const g = S.st = M.makeTree(S.seed);
      sky(S, '#7dd3fc', 24, 60);
      L.blocks((set) => L.room(set, 22, 22, 'grass', null));
      const root = S.root, top = M.TREE.goal + 8;
      for (let y = 0; y < top; y += 6) A.cyl(root, TRUNK, 6.02, (y / 6) % 2 ? '#6b4423' : '#744a27', 0, y + 3, 0, TRUNK, 20);
      for (let i = 0; i < 420; i++) {   // bark ridges, so that movement is easy to see
        const a = i * 2.39996, y = (i / 420) * top;
        A.box(root, 0.1, 1.1 + (i % 3) * 0.5, 0.07, i % 2 ? '#54341a' : '#8a5a30', Math.sin(a) * (TRUNK + 0.01), y + 0.6, Math.cos(a) * (TRUNK + 0.01)).rotation.y = a;
      }
      S.branches = g.branches.map((b) => { const m = A.branch(b, TRUNK - 0.1); m.position.y = Y + b.h + 0.9; root.add(m); return m; });
      for (let i = 0; i < 26; i++) { const a = i * 1.7; A.ball(root, 2.4, i % 2 ? '#15803d' : '#16a34a', Math.sin(a) * 3, top - 2 + (i % 5) * 0.9, Math.cos(a) * 3); }
      for (let i = 0; i < 30; i++) { const a = i * 2.2, r = 15 + (i % 5) * 1.6, h = 2 + (i % 4); A.cyl(root, 0.3, h, '#6b4423', Math.sin(a) * r, Y + h / 2, Math.cos(a) * r); A.ball(root, 1.2, '#166534', Math.sin(a) * r, Y + h + 0.6, Math.cos(a) * r); }
      const flag = A.tag('TOP', '#facc15'); flag.position.set(0, Y + M.TREE.goal + 2.5, TRUNK + 1); S.flag = flag; root.add(flag);
      // the climber is your own character, feet against the bark
      S.climber = L.actor(L.playerCfg(), root);
      S.fall = 0;
      this.place(S, 0);
    },
    place(S, dt) {
      const g = S.st, r = TRUNK + 0.32;
      if (g.over_ && !g.won) S.fall += dt;
      const y = Y + g.h - S.fall * S.fall * 9, out = r + S.fall * 2;
      S.climber.position.set(Math.sin(g.a) * out, Math.max(Y, y), Math.cos(g.a) * out);
      S.climber.rotation.y = g.a + Math.PI;
      S.climber.rotation.x = g.stun > 0 ? Math.sin(S.t * 22) * 0.3 : 0;
      S.climber.userData.actor.update(dt, g.stun > 0 || g.over_ ? 0 : 6);
      S.flag.position.set(Math.sin(g.a) * (TRUNK + 1), Y + M.TREE.goal + 2.5, Math.cos(g.a) * (TRUNK + 1));
    },
    update(S, dt, inp) {
      const g = S.st;
      if (!S.ended) {
        const turn = inp.down.left ? -1 : inp.down.right ? 1 : inp.L.x || inp.R.x;
        for (const ev of M.treeStep(g, dt, turn)) {
          if (ev === 'hit') { L.tone(110, 0.2, 'square', 0.09); L.say('Ouch! ' + g.lives + (g.lives === 1 ? ' life left' : ' lives left'), 1.2); }
          else {
            const r = M.treeResult(g);
            L.finish({ title: ev === 'top' ? 'You reached the top!' : 'You fell!', stars: r.stars, score: r.won ? 100000 - r.time : r.height, lines: r.won ? ['Time ' + L.clock(r.time), r.lives + ' lives left'] : ['You got ' + r.height + ' m up'] });
          }
        }
      }
      S.branches.forEach((m, i) => { m.visible = Math.abs(g.branches[i].h - g.h) < 42; });
      this.place(S, dt);
    },
    camera(S, cam) {
      // straight out from the climber, so they stay in the middle and the tree turns beneath them
      const g = S.st, y = Y + g.h + 0.9, d = 8.2;
      look(cam, 58, Math.sin(g.a) * (TRUNK + d), y + 0.6, Math.cos(g.a) * (TRUNK + d), 0, y + 1, 0);
    },
    hud(S) {
      const g = S.st;
      return { card: `<div style="color:#f87171;font-size:18px">${'&#10084;'.repeat(g.lives)}<span style="color:#475569">${'&#10084;'.repeat(M.TREE.lives - g.lives)}</span></div><div>${Math.floor(g.h)} / ${M.TREE.goal} m &nbsp; &#9201; ${L.clock(g.time)}</div>`, msg: 'Left / right: go round the trunk' };
    }
  });
})();
