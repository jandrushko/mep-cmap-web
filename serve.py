"""Serve site/ for local testing, telling the browser never to keep copies.

A plain `python -m http.server` sends no caching instructions, so a browser
may keep running old copies of the page's scripts after they change (modules
imported by other modules especially). Every response here says no-store.

    python serve.py            # http://127.0.0.1:8765
"""
import functools
import http.server
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765


class NoStore(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def log_message(self, *args):          # quiet
        pass


handler = functools.partial(NoStore, directory=os.path.join(HERE, "site"))
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler).serve_forever()
