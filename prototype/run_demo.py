#!/usr/bin/env python3
"""Serve the ServiceOps static frontend with Python's standard library."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import sys

BASE = Path(__file__).resolve().parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

class DemoHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE), **kwargs)

if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', PORT), DemoHandler) as server:
        print(f'\nServiceOps frontend: http://localhost:{PORT}/')
        print('Switch roles from the top-right avatar. Press Ctrl+C to stop.\n')
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print('\nPreview server stopped.')
