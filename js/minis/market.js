// minis/market.js - the shopping trip and the returns trolley, walked in a supermarket built from real blocks.
(function () {
  'use strict';
  const M = window.MiniModel, A = window.MiniArt, L = window.Minis.lib;
  const TOP = 1.5;   // the top of a shelf block

  function build(S) {
    const [hw, hd] = M.MARKET.half;
    L.blocks((set) => {
      L.room(set, hw, hd, 'stone', 'building', 2);
      for (const x of M.MARKET.rows) L.fill(set, x, -7, x, 6, 1, 'wood');
      L.fill(set, 2, 9, 3, 9, 1, 'iron');
    });
    const root = S.root;
    for (const s of M.SHELVES) {
      for (const dz of [-1.2, 0, 1.2]) {
        const it = A.product(s.id, 1.15);
        it.position.set(s.x, TOP + M.product(s.id).size[1] * 0.58, s.z + dz); it.rotation.y = s.x > 0 ? -Math.PI / 2 : Math.PI / 2; root.add(it);
        for (const side of [-1, 1]) {   // more stock on the sides of the shelving
          const low = A.product(s.id, 0.8);
          low.position.set(s.x + side * 0.56, 0.95, s.z + dz); low.rotation.y = side * Math.PI / 2; root.add(low);
        }
      }
      const sign = A.tag(M.product(s.id).name, M.product(s.id).color); sign.position.set(s.x, 2.75, s.z); root.add(sign);
    }
    const [tx, tz] = M.MARKET.till;
    A.box(root, 0.6, 0.4, 0.08, '#111827', 2.2, TOP + 0.3, tz); A.box(root, 0.5, 0.32, 0.02, '#22c55e', 2.2, TOP + 0.3, tz - 0.05);
    const cashier = L.person(2, root); cashier.position.set(2.5, L.FLOOR, tz + 1.1); cashier.rotation.y = Math.PI;
    S.cashier = cashier;
    const t = A.tag('Till', '#22c55e'); t.position.set(2.5, 3, tz); root.add(t);
    const mark = A.cyl(root, M.MARKET.tillReach * 0.6, 0.02, '#14532d', tx, L.FLOOR + 0.015, tz, M.MARKET.tillReach * 0.6, 24);
    mark.receiveShadow = false;
    S.trolley = A.trolley(); root.add(S.trolley);
    S.spawn = [tx, tz - 0.5];
    S.shown = '';
  }
  function follow(S, dt, load) {
    const p = window.WorldEngine.players[0], sig = load.join();
    S.trolley.position.set(p.pos.x + Math.sin(p.yaw) * 1.05, p.pos.y - 1 + L.FLOOR, p.pos.z + Math.cos(p.yaw) * 1.05);
    S.trolley.rotation.y = p.yaw + Math.PI / 2;
    S.cashier.userData.actor.update(dt, 0);
    return sig !== S.shown ? ((S.shown = sig), true) : false;
  }
  const here = () => { const p = window.WorldEngine.players[0]; return { shelf: M.nearShelf(p.pos.x, p.pos.z), till: M.nearTill(p.pos.x, p.pos.z) }; };
  const shelfLine = (shelf) => (shelf ? `<div style="font-size:20px;font-weight:900;color:#fde68a">${L.esc(M.product(shelf.id).name)} shelf</div>` : '');
  const nope = () => L.tone(150, 0.12, 'square', 0.06);

  // ---------------------------------------------------------------- shopping
  const items = (o) => Object.entries(o).flatMap(([id, n]) => Array(n).fill(id));
  const names = (o) => Object.entries(o).map(([id, n]) => n + ' x ' + M.product(id).name).join(', ');
  window.Minis.register('shop', {
    name: 'Shopping trip', walk: true,
    how: 'Push the trolley round the supermarket. At a shelf Square (F) takes one, Triangle (V) puts one back. Get exactly what is on the list, then check out at the till.',
    help: 'Follow your list. Square (F) takes, Triangle (V) puts back. Square at the till checks out.',
    create(S) { S.st = M.makeShop(S.seed); build(S); },
    update(S, dt, inp) {
      const s = S.st, at = here();
      if (!S.ended) s.time += dt;
      if (inp.edge.square) {
        if (at.shelf) { if (M.shopAdd(s, at.shelf.id)) { L.tone(660, 0.05, 'triangle', 0.07); L.say('+1 ' + M.product(at.shelf.id).name, 1); } }
        else if (at.till) {
          const r = M.shopCheck(s);
          if (r.ok) {
            const res = M.shopResult(s);
            L.finish({ title: 'Shopping done!', stars: res.stars, score: -res.total, lines: [res.items + ' items, all correct', 'Time ' + L.clock(res.time) + (res.mistakes ? ' + ' + s.extra + 's for ' + res.mistakes + ' wrong check-out(s)' : ''), 'Final time ' + L.clock(res.total)] });
          } else { nope(); L.say([Object.keys(r.short).length ? 'Still need ' + names(r.short) : '', Object.keys(r.spare).length ? 'Not on the list: ' + names(r.spare) : ''].filter(Boolean).join(' • ') + '  (+' + M.MARKET.penalty + 's)', 5); }
        }
      }
      if (inp.edge.triangle && at.shelf) {
        if (M.shopRemove(s, at.shelf.id)) { L.tone(420, 0.05, 'triangle', 0.07); L.say('Put back 1 ' + M.product(at.shelf.id).name, 1); }
        else { nope(); L.say('There is no ' + M.product(at.shelf.id).name + ' in your trolley', 1.5); }
      }
      if (follow(S, dt, items(s.trolley))) A.pile(S.trolley.userData.load, items(s.trolley));
    },
    hud(S) {
      const s = S.st, at = here();
      const row = (id) => {
        const want = s.list[id] || 0, got = s.trolley[id] || 0;
        const colour = got === want ? '#4ade80' : got > want ? '#f87171' : '#fde68a';
        return `<div style="display:flex;justify-content:space-between;color:${colour}"><span>${L.esc(M.product(id).name)}</span><b>${got} / ${want}</b></div>`;
      };
      const extra = Object.keys(s.trolley).filter((id) => !s.list[id]);
      return {
        card: `<div>&#9201; ${L.clock(s.time + s.extra)}</div>${shelfLine(at.shelf)}`,
        panel: `<div style="font:900 14px system-ui;color:#7dd3fc">SHOPPING LIST</div>${Object.keys(s.list).map(row).join('')}${extra.length ? '<div style="margin-top:6px;color:#f87171">Not on the list:</div>' + extra.map(row).join('') : ''}`,
        msg: at.shelf ? 'Square (F): take one • Triangle (V): put one back' : at.till ? 'Square (F): check out' : 'Find your shopping, then come back to the till'
      };
    }
  });

  // ---------------------------------------------------------------- returns
  function stack(S) {
    const load = S.trolley.userData.load;
    while (load.children.length) load.remove(load.children[0]);
    S.st.boxes.filter((b) => b.count).forEach((b, i) => {
      const c = A.crate(b.id, b.count);
      c.position.set(((i % 3) - 1) * 0.42, Math.floor(i / 3) * 0.33, 0);
      load.add(c);
    });
  }
  window.Minis.register('returns', {
    name: 'Returned items', walk: true,
    how: 'Your trolley is full of returns, boxed by type. Go to each shelf and press Triangle (V) once for every item in the box, then bring the trolley back to the till.',
    help: 'Triangle (V) at the matching shelf puts one item back. Square (F) at the till to finish.',
    create(S) { S.st = M.makeReturns(S.seed); build(S); stack(S); S.shown = S.st.boxes.map((b) => b.id + b.count).join(); },
    update(S, dt, inp) {
      const s = S.st, at = here();
      if (!S.ended) s.time += dt;
      if (inp.edge.triangle && at.shelf) {
        const id = at.shelf.id, box = s.boxes.find((b) => b.id === id);
        if (M.returnOne(s, id)) {
          L.tone(520 + 60 * (5 - box.count), 0.06, 'triangle', 0.07);
          L.say(box.count ? M.product(id).name + ': ' + box.count + ' to go' : 'All the ' + M.product(id).name + ' is back!', 1.2);
        } else { nope(); L.say(box ? 'That box is empty now' : 'You have no ' + M.product(id).name + ' to return', 1.5); }
      }
      if (inp.edge.square && at.till) {
        if (M.returnsCheck(s)) {
          const res = M.returnsResult(s);
          L.finish({ title: 'All returned!', stars: res.stars, score: -res.total, lines: [res.items + ' items back on their shelves', 'Time ' + L.clock(res.time)] });
        } else { nope(); L.say('There are still ' + M.returnsLeft(s) + ' items in the trolley', 2); }
      }
      if (follow(S, dt, s.boxes.map((b) => b.id + b.count))) stack(S);
    },
    hud(S) {
      const s = S.st, at = here(), left = M.returnsLeft(s);
      const panel = s.boxes.map((b) => `<div style="display:flex;justify-content:space-between;color:${!b.count ? '#4ade80' : at.shelf?.id === b.id ? '#facc15' : '#f8fafc'}"><span>Box of ${L.esc(M.product(b.id).name)}</span><b>${b.count ? 'x ' + b.count : '&#10003;'}</b></div>`).join('');
      return {
        card: `<div>&#9201; ${L.clock(s.time)} &nbsp; Left: <b>${left}</b></div>${shelfLine(at.shelf)}`,
        panel: `<div style="font:900 14px system-ui;color:#7dd3fc">IN THE TROLLEY</div>${panel}`,
        msg: !left ? (at.till ? 'Square (F): hand the trolley in' : 'Take the empty trolley back to the till') : at.shelf ? 'Triangle (V): put one back' : 'Find the shelf for each box'
      };
    }
  });
})();
