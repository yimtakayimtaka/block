// Copies data/music.json into js/music/fallback.js (used when index.html is opened from file://).  node tools/sync-music-fallback.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/music.json'), 'utf8'));
fs.writeFileSync(path.join(root, 'js/music/fallback.js'), '/* generated from data/music.json by tools/sync-music-fallback.js */\nwindow.MUSIC_FALLBACK=' + JSON.stringify(data) + ';\n');
console.log('js/music/fallback.js: ' + (data.songs || []).length + ' songs');
