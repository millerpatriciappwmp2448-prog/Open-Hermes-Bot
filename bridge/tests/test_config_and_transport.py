"""Tests for Bridge config loading, loopback proxy bypass, and GET retries."""
import http.server
import io
import json
import os
import tempfile
import threading
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

from hermes_bridge.config import Config, load
from hermes_bridge.hermes import Hermes, HermesError


class _FakeResponse:
    def __init__(self, status: int, body: dict) -> None:
        self.status = status
        self._raw = json.dumps(body).encode("utf-8")

    def read(self) -> bytes:
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        return None


class ConfigAndTransportTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_load_reads_timeout_and_ttl_fields_with_env_override(self) -> None:
        cfg_path = self.home / "config.json"
        cfg_path.write_text(
            json.dumps(
                {
                    "host": "127.0.0.1",
                    "port": 9900,
                    "hermes_url": "http://127.0.0.1:8642",
                    "max_upload_bytes": 1024,
                    "pairing_ttl": 300,
                    "request_timeout": 12.5,
                    "turn_silence": 75.0,
                    "turn_limit": 420.0,
                }
            ),
            encoding="utf-8",
        )
        cfg = load(cfg_path)
        self.assertEqual(cfg.port, 9900)
        self.assertEqual(cfg.max_upload_bytes, 1024)
        self.assertEqual(cfg.pairing_ttl, 300)
        self.assertEqual(cfg.request_timeout, 12.5)
        self.assertEqual(cfg.turn_silence, 75.0)
        self.assertEqual(cfg.turn_limit, 420.0)

        with mock.patch.dict(
            os.environ,
            {
                "HERMES_BRIDGE_MAX_UPLOAD_BYTES": "2048",
                "HERMES_BRIDGE_PAIRING_TTL": "600",
                "HERMES_BRIDGE_REQUEST_TIMEOUT": "25.0",
                "HERMES_BRIDGE_TURN_SILENCE": "120.0",
                "HERMES_BRIDGE_TURN_LIMIT": "900.0",
            },
            clear=False,
        ):
            overridden = load(cfg_path)
        self.assertEqual(overridden.max_upload_bytes, 2048)
        self.assertEqual(overridden.pairing_ttl, 600)
        self.assertEqual(overridden.request_timeout, 25.0)
        self.assertEqual(overridden.turn_silence, 120.0)
        self.assertEqual(overridden.turn_limit, 900.0)

    def test_loopback_bypasses_http_proxy(self) -> None:
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = json.dumps({"ok": True}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                return

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            (self.home / ".env").write_text("API_SERVER_KEY=test-key\n", encoding="utf-8")
            with mock.patch.dict(
                os.environ,
                {"HTTP_PROXY": "http://127.0.0.1:1", "HTTPS_PROXY": "http://127.0.0.1:1", "NO_PROXY": ""},
                clear=False,
            ):
                client = Hermes(
                    Config(
                        hermes_url=f"http://127.0.0.1:{server.server_address[1]}",
                        hermes_home=self.home,
                        state_dir=self.home / "state",
                    )
                )
                result = client._call("default", "GET", "/api/health")
                self.assertEqual(result, {"ok": True})
        finally:
            server.shutdown()
            server.server_close()

    def test_call_retries_idempotent_get_once_on_503_but_never_retries_post(self) -> None:
        (self.home / ".env").write_text("API_SERVER_KEY=test-key\n", encoding="utf-8")
        client = Hermes(
            Config(
                hermes_url="http://127.0.0.1:8642",
                hermes_home=self.home,
                state_dir=self.home / "state",
            )
        )
        get_calls = 0
        post_calls = 0

        def fake_open(req, timeout=None):
            nonlocal get_calls, post_calls
            if req.get_method() == "GET":
                get_calls += 1
                if get_calls == 1:
                    raise urllib.error.HTTPError(
                        req.full_url,
                        503,
                        "Service Unavailable",
                        hdrs={},
                        fp=io.BytesIO(b'{"detail":"busy"}'),
                    )
                return _FakeResponse(200, {"sessions": []})
            post_calls += 1
            raise urllib.error.HTTPError(
                req.full_url,
                503,
                "Service Unavailable",
                hdrs={},
                fp=io.BytesIO(b'{"detail":"busy"}'),
            )

        with mock.patch.object(client._opener, "open", side_effect=fake_open), mock.patch("time.sleep"):
            self.assertEqual(client._call("default", "GET", "/api/sessions"), {"sessions": []})
            self.assertEqual(get_calls, 2)
            with self.assertRaises(HermesError):
                client._call("default", "POST", "/api/sessions", {"title": "new"})
            self.assertEqual(post_calls, 1)


if __name__ == "__main__":
    unittest.main()
