// Update 17: shapes -> voxels
global.window = global; global.InventoryEngine = null;
const fs = require('fs'); eval(fs.readFileSync(__dirname + '/../js/voxel.js', 'utf8'));
const V = global.VoxelEngine || window.VoxelEngine; let bad = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const m = V.fromPrims([{ type: 'box', pos: [0, 0.5, 0], size: [1, 1, 1], color: '#00ff00' }], 4, 4, 4);
ok(m.voxels.length === 64, 'unit box fills 4x4x4 (' + m.voxels.length + ')');
const s = V.fromPrims([{ type: 'sphere', pos: [0, 0, 0], size: [1, 1, 1], color: '#ff0000' }], 8, 8, 8);
ok(s.voxels.length > 150 && s.voxels.length < 300, 'sphere is partly filled (' + s.voxels.length + ')');
ok(V.toPrims(m).length === 1, 'one mesh group');
ok(Math.abs(m.offset[1] - 0) < 1e-6, 'offset y = bottom of shape');
process.exit(bad ? 1 : 0);
