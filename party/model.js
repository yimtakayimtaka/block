/* Party model: seats, saved players, teams and scoring. Pure data, so tools/test-party.js runs it in Node. */
(function () {
  'use strict';
  const MAX = 8;
  const TEAMS = [{ name: 'Red', color: '#ef4444' }, { name: 'Blue', color: '#3b82f6' }, { name: 'Green', color: '#22c55e' }, { name: 'Yellow', color: '#eab308' }];
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => 'pl' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

  // ---- seats. A device is 'kb' or a gamepad index. The keyboard drives the engine's first player, so it always takes seat 1.
  function join(seats, device) {
    if (seats.length >= MAX || seats.some(s => s.device === device)) return null;
    const seat = { device, name: '', profileId: '', cfg: null, ready: false, team: -1 };
    if (device === 'kb') seats.unshift(seat); else seats.push(seat);
    return seat;
  }
  function leave(seats, device) { const i = seats.findIndex(s => s.device === device); if (i >= 0) seats.splice(i, 1); return i >= 0; }
  // join screen layout: vertical strips for up to four, then two rows
  function grid(n) { n = Math.max(1, Math.min(MAX, n)); return n <= 4 ? { cols: n, rows: 1 } : { cols: 4, rows: 2 }; }

  // ---- saved players
  function upsertProfile(list, seat, now) {
    let p = list.find(x => x.id === seat.profileId);
    if (!p) { p = { id: seat.profileId || uid() }; list.push(p); seat.profileId = p.id; }
    Object.assign(p, { name: seat.name, cfg: clone(seat.cfg), device: seat.device, used: now || Date.now() });
    return p;
  }
  // what a joining device most likely is: the player who last used it, if nobody else has taken them
  function lastProfile(list, device, taken) {
    return list.filter(p => p.device === device && !taken.includes(p.id)).sort((a, b) => (b.used || 0) - (a.used || 0))[0] || null;
  }
  // a player's colour (their number, or their team) is worn on the shirt
  function dress(cfg, color, name) { const c = clone(cfg || {}); c.shirtColor = color; if (name) c.name = name; return c; }

  // ---- teams
  function teamsOk(seats, teams) { return !teams || seats.length < 2 || new Set(seats.map(s => s.team)).size >= 2; }

  // ---- scoring. values: one number per seat (higher is better). Teams add their members up.
  // Returns rows best first: { key, seats:[i], value, rank, points }.  1st gets as many points as there are competitors; ties share.
  function rank(values, seats, teams) {
    const groups = new Map();
    values.forEach((v, i) => {
      const key = teams ? 't' + seats[i].team : 'p' + i;
      const g = groups.get(key) || { key, seats: [], value: 0 };
      g.seats.push(i); g.value += v || 0; groups.set(key, g);
    });
    const rows = Array.from(groups.values()).sort((a, b) => b.value - a.value);
    const nothing = rows.every(r => r.value === 0);   // nobody scored: nobody gets points
    rows.forEach((r, i) => { r.rank = i && rows[i - 1].value === r.value ? rows[i - 1].rank : i + 1; r.points = nothing ? 0 : rows.length - r.rank + 1; });
    return rows;
  }
  // history: one rank() result per game played
  function standings(history) {
    const total = new Map();
    for (const rows of history) for (const r of rows) {
      const t = total.get(r.key) || { key: r.key, seats: r.seats, points: 0, wins: 0 };
      t.points += r.points; if (r.rank === 1 && r.points > 0) t.wins++; total.set(r.key, t);
    }
    const rows = Array.from(total.values()).sort((a, b) => b.points - a.points || b.wins - a.wins);
    rows.forEach((r, i) => { const q = rows[i - 1]; r.rank = q && q.points === r.points && q.wins === r.wins ? q.rank : i + 1; });
    return rows;
  }

  const api = { MAX, TEAMS, join, leave, grid, upsertProfile, lastProfile, dress, teamsOk, rank, standings, clone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.PartyModel = api;
})();
