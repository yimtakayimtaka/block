#!/usr/bin/env python3
"""BlockForge dev server: serves this folder on http://127.0.0.1:8080 and lets the Character Studio
write its edits straight back into data/char_*.json and data/characters.json.
Usage:  python3 tools/devserver.py [port]
Only binds to 127.0.0.1 and only accepts PUT to the whitelisted data files."""
import http.server, json, os, re, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ALLOWED = re.compile(r'^data/(char_[a-z0-9_]+\.json|characters\.json|weapons\.json|tiles\.json|spells\.json|items\.json|foods\.json|shops\.json|crafts\.json|quests\.json|lifecycles\.json|enemies\.json|statuses\.json|scenes\.json|cutscenes\.json|music\.json|cooking\.json|washing\.json|jobs\.json|bosses\.json|farmplants\.json|vehicles\.json|craft_[a-z0-9_]+\.json)$')

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        if self.path.split('?')[0].endswith('__bf/ping'):
            body = b'{"bf":true}'
            self.send_response(200); self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
            return
        super().do_GET()

    def do_PUT(self):
        rel = self.path.split('?')[0].lstrip('/')
        if not ALLOWED.match(rel):
            self.send_error(403, 'file not writable'); return
        n = int(self.headers.get('Content-Length', 0))
        if n > 64 * 1024 * 1024:
            self.send_error(413, 'too large'); return
        raw = self.rfile.read(n)
        try:
            json.loads(raw.decode('utf-8'))
        except Exception:
            self.send_error(400, 'invalid JSON'); return
        dest = os.path.join(ROOT, rel)
        tmp = dest + '.tmp'
        with open(tmp, 'wb') as f:
            f.write(raw)
        os.replace(tmp, dest)
        self.send_response(204); self.end_headers()

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    print('BlockForge dev server  http://127.0.0.1:%d/  (Character Studio edits are saved into data/*.json)' % port)
    http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
