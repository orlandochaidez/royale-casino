"""Local stand-in for GitHub Pages: serves the site clone, with the hub build mounted at /arcade/casino/.
Adds `Access-Control-Allow-Origin: *` like GitHub Pages does (sandboxed iframes have an opaque origin, so
their module scripts and asset fetches are CORS requests)."""
import http.server, socketserver, os, sys, threading

SITE = os.environ.get('SITE', '/workspace/work/site-tmp')
HUB = os.environ.get('HUB', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dist-test'))

class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = path.split('?', 1)[0].split('#', 1)[0]
        if p.startswith('/arcade/casino/') or p == '/arcade/casino':
            rel = p[len('/arcade/casino'):].lstrip('/')
            return os.path.join(HUB, rel)
        rel = p.lstrip('/')
        return os.path.join(SITE, rel)
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
    def log_message(self, *a): pass

def start(port):
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    s = socketserver.ThreadingTCPServer(('127.0.0.1', port), H)
    s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s

if __name__ == '__main__':
    start(int(sys.argv[1]) if len(sys.argv) > 1 else 8900)
    threading.Event().wait()
