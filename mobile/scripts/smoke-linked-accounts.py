"""Exercise the exported mobile web UI against a disposable real bridge."""

import json
import subprocess
import sys
from dataclasses import replace
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'bridge'), str(ROOT / 'bridge/tests')]
from hermes_bridge.devices import Pairing
from test_bridge import BridgeTest


class StaticFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main(export):
    if not (export / 'index.html').is_file():
        raise SystemExit('Pass the directory produced by expo export --platform web.')
    fixture = BridgeTest()
    fixture.setUp()
    try:
        fixture.server.bridge.config = replace(fixture.config, connector_origin='https://connector.example.test')
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(StaticFiles, directory=str(export))) as web:
            Thread(target=web.serve_forever, daemon=True).start()
            try:
                args = {'app': f'http://127.0.0.1:{web.server_port}', 'bridge': fixture.base,
                        'code': Pairing(fixture.config).mint()['code']}
                subprocess.run(['node', 'scripts/smoke-linked-accounts.cjs'], cwd=ROOT / 'mobile',
                               input=json.dumps(args), text=True, check=True, timeout=150)
            finally:
                web.shutdown()
    finally:
        fixture.tearDown()


if __name__ == '__main__':
    main(Path(sys.argv[1]).resolve())
