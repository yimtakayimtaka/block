#!/usr/bin/env python3
"""Copy data/tiles.json into the INTERNAL_BACKUP_TILES fallback inside js/tileset.js.
Usage: python3 tools/sync-tiles-fallback.py          (write)
       python3 tools/sync-tiles-fallback.py --check  (exit 1 if out of sync)"""
import json, re, sys, os
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tj = os.path.join(root, 'data', 'tiles.json'); ts = os.path.join(root, 'js', 'tileset.js')
tiles = json.load(open(tj, encoding='utf-8'))['tiles']
src = open(ts, encoding='utf-8').read()
pat = re.compile(r'(const INTERNAL_BACKUP_TILES = )(\[.*?\])(;\n)', re.S)
m = pat.search(src)
if not m: sys.exit('INTERNAL_BACKUP_TILES not found')
if '--check' in sys.argv:
    ok = json.loads(m.group(2)) == tiles
    print('in sync' if ok else 'OUT OF SYNC'); sys.exit(0 if ok else 1)
new = json.dumps(tiles, separators=(',', ':'), ensure_ascii=False)
open(ts, 'w', encoding='utf-8').write(src[:m.start(2)] + new + src[m.end(2):])
print('fallback updated:', len(tiles), 'tiles')
