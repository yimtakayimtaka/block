const assert = require('assert'); const P = require('../js/perftools.js');
const prims = [{ type: 'box', tex: { res: 64, png: 'data:x' } }, { type: 'plane', decal: true }, { type: 'mesh', pos: [0, 1, 0], rot: [0, 90, 0], scale: 2, verts: [[0, 0, 0], [1, 1, 0.5]], faces: [], tex: { lib: 'a' } }];
assert.strictEqual(P.removeTextures(prims), 3); assert.strictEqual(prims.length, 2); assert(!prims[0].tex && !prims[1].tex);
assert.strictEqual(P.simplifyMeshes(prims), 1); const b = prims[1]; assert.strictEqual(b.type, 'box'); assert(!b.verts);
assert.deepStrictEqual(b.size, [2, 2, 1]); assert.deepStrictEqual(b.pos, [0.5, 2, -1]);
console.log('perftools ok');
