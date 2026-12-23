// Writes data/views.json from the built-in seed in js/views.js (only when the file does not exist, or with --force)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..'), out = path.join(root, 'data', 'views.json');
if (fs.existsSync(out) && !process.argv.includes('--force')) { console.log('data/views.json exists (use --force to regenerate)'); process.exit(0); }
const sb = { window: {}, console }; sb.window.window = sb.window; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'js', 'views.js'), 'utf8'), sb);
fs.writeFileSync(out, JSON.stringify({ version: 1, views: sb.window.ViewEngine.seed().map(v => sb.window.ViewEngine.norm(v)) }, null, 1) + '\n');
console.log('wrote data/views.json');
