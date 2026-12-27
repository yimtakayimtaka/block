// node tools/sync-bosses-fallback.js - copy data/bosses.json into js/boss/fallback.js (used when opened from file://)
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
const d = JSON.parse(fs.readFileSync(path.join(root, 'data/bosses.json'), 'utf8'));
fs.writeFileSync(path.join(root, 'js/boss/fallback.js'), '// copy of data/bosses.json for file:// (tools/sync-bosses-fallback.js)\nwindow.BOSS_DATA_FALLBACK = ' + JSON.stringify(d, null, 1) + ';\n');
fs.appendFileSync(path.join(root, 'js/boss/fallback.js'), 'window.BOSS_ARENA_FALLBACK = ' + fs.readFileSync(path.join(root, 'data/boss_arena.json'), 'utf8').trim() + ';\n');
console.log('js/boss/fallback.js updated');
