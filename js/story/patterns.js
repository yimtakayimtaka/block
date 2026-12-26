/* Target-area tile patterns for attacks, spells and tools. Cells are [right, forward] from the target tile, turned to the way you face. */
(function () {
  'use strict';
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const square = (r) => range(-r, r).flatMap(x => range(-r, r).map(z => [x, z]));
  const PATTERNS = {
    single: [[0, 0]],
    line2: [[0, 0], [0, 1]],
    line3: [[0, 0], [0, 1], [0, 2]],                       // the target and two tiles further on
    line5: range(0, 4).map(z => [0, z]),
    wide3: [[-1, 0], [0, 0], [1, 0]],                      // three side by side
    cross1: [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]],
    cross2: [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]],
    cone: [[0, 0], [-1, 1], [0, 1], [1, 1], [-2, 2], [-1, 2], [0, 2], [1, 2], [2, 2]],
    square1: square(1),                                    // the tile and everything 1 around it
    square2: square(2),
    diamond2: square(2).filter(([x, z]) => Math.abs(x) + Math.abs(z) <= 2)
  };
  // a name, or your own list: "0,0 0,1 1,1"
  function parse(p) {
    if (Array.isArray(p)) return p;
    const s = String(p || '').trim(); if (PATTERNS[s]) return PATTERNS[s];
    const own = s.split(/[\s;]+/).map(c => c.split(',').map(Number)).filter(c => c.length === 2 && c.every(isFinite));
    return own.length ? own : PATTERNS.single;
  }
  // facing as one of the four grid directions
  const cardinal = (dx, dz) => (Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz) || 1]);
  function cells(pattern, x, z, dx, dz) {
    const [fx, fz] = cardinal(dx || 0, dz === undefined ? 1 : dz), ox = Math.round(x), oz = Math.round(z);
    return parse(pattern).map(([r, f]) => ({ x: ox + f * fx - r * fz, z: oz + f * fz + r * fx }));
  }
  const contains = (list, x, z) => list.some(c => c.x === Math.round(x) && c.z === Math.round(z));
  // the pattern for a level: levels = ['single','line3','square1'], level 1.. (the last one for anything higher)
  const forLevel = (levels, level) => levels[Math.max(0, Math.min(levels.length - 1, Math.round(level || 1) - 1))];
  const TOOLS = { watering_can: ['single', 'line3', 'square1'] };
  const API = { PATTERNS, TOOLS, parse, cardinal, cells, contains, forLevel };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else window.Patterns = API;
})();
