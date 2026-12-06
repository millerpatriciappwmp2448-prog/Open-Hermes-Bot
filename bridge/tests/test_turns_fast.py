"""In-process tests for fast Hermes detached-run streaming, O(1) bot lookup, and key caching."""
from __future__ import annotations

import queue
import tempfile
import threading
import time
import unittest
from pathlib import Path

import yaml

from hermes_bridge import profiles
from hermes_bridge.config import Config, ensure_state
from hermes_bridge.hermes import Hermes
from hermes_bridge.turns import Turns


class FakeStreamingHermes:
    def __init__(self) -> None:
        self.events: queue.Queue[dict | None] = queue.Queue()
        self.status_calls = 0
        self.final_output = ""
        self.status_value = "running"

    def start_run(self, bot, session, message, model, provider, request_id, **options):
        return {"run_id": "run-fast-1", "status": "queued"}

    def run_events(self, bot, run_id):
        while True:
            item = self.events.get(timeout=5)
            if item is None:
                break
            yield item

    def run_status(self, bot, run_id):
        self.status_calls += 1
        return {"id": run_id, "status": self.status_value, "output": self.final_output, "session_id": "s1"}

    def stop_run(self, bot, run_id):
        self.status_value = "cancelled"
        self.events.put({"event": "run.cancelled"})


class FastTurnsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.home = root / ".hermes"
        self.state = root / "state"
        (self.home / "profiles" / "alpha").mkdir(parents=True)
        (self.home / "profiles" / "alpha" / ".env").write_text("API_SERVER_KEY=key-alpha-1\n", encoding="utf-8")
        (self.home / "profiles" / "alpha" / "profile.yaml").write_text(
            yaml.safe_dump({"ui_meta": {"hermes-bots": {"title": "Alpha"}}}),
            encoding="utf-8",
        )
        (self.home / ".env").write_text("API_SERVER_KEY=key-primary\n", encoding="utf-8")
        self.config = Config(
            host="127.0.0.1",
            port=0,
            hermes_url="http://127.0.0.1:1",
            hermes_home=self.home,
            state_dir=self.state,
        )
        ensure_state(self.config)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_long_poll_wakes_immediately_on_sse_deltas_and_completion(self):
        fake = FakeStreamingHermes()
        turns = Turns(self.config, fake)
        started = turns.start("alpha", "s1", "req-1", "hi")
        self.assertEqual(started["id"], "run-fast-1")

        # Emit first delta 40ms later from background producer
        def emit():
            time.sleep(0.04)
            fake.events.put({"seq": 1, "event": "assistant.delta", "delta": "Hello "})
            time.sleep(0.04)
            fake.events.put({"seq": 2, "type": "text.delta", "text": "world!"})
            time.sleep(0.04)
            fake.events.put({"seq": 3, "event": "run.completed", "output": "Hello world!"})
            fake.events.put(None)

        threading.Thread(target=emit, daemon=True).start()

        t0 = time.monotonic()
        first = turns.get("alpha", "s1", "req-1", wait=5.0, after_len=0, after_tool="", after_status="queued")
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 1.0, "long-poll must wake as soon as the first delta arrives")
        self.assertTrue(first.get("longPoll"))
        self.assertIn("Hello", first["text"])
        self.assertEqual(fake.status_calls, 0, "active SSE stream must avoid redundant run_status roundtrips")

        # Wait until completion arrives through SSE
        cur = first
        for _ in range(5):
            if cur["status"] == "completed":
                break
            cur = turns.get("alpha", "s1", "req-1", wait=5.0, after_len=len(cur["text"]), after_tool=cur["tool"], after_status=cur["status"])
        self.assertEqual(cur["status"], "completed")
        self.assertEqual(cur["text"], "Hello world!")

    def test_sse_stream_pushes_realtime_snapshots_and_completes(self):
        fake = FakeStreamingHermes()
        turns = Turns(self.config, fake)
        started = turns.start("alpha", "s1", "req-sse-1", "stream me")
        self.assertEqual(started["id"], "run-fast-1")

        def emit():
            time.sleep(0.03)
            fake.events.put({"seq": 1, "event": "assistant.delta", "delta": "Fast "})
            time.sleep(0.03)
            fake.events.put({"seq": 2, "event": "tool.started", "tool": "web_search"})
            time.sleep(0.03)
            fake.events.put({"seq": 3, "type": "text.delta", "text": "SSE!"})
            time.sleep(0.03)
            fake.events.put({"seq": 4, "event": "run.completed", "output": "Fast SSE!"})
            fake.events.put(None)

        threading.Thread(target=emit, daemon=True).start()

        frames = list(turns.stream("alpha", "s1", "req-sse-1"))
        self.assertGreaterEqual(len(frames), 3, "SSE stream should emit progressive snapshots")
        self.assertTrue(any(data.get("tool") == "web_search" for _, data in frames))
        last_event, last_data = frames[-1]
        self.assertEqual(last_event, "snapshot")
        self.assertEqual(last_data["status"], "completed")
        self.assertEqual(last_data["text"], "Fast SSE!")
        self.assertEqual(fake.status_calls, 0)

    def test_sse_stream_coalesces_rapid_burst_and_accepts_extended_delta_names(self):
        fake = FakeStreamingHermes()
        turns = Turns(self.config, fake)
        turns.start("alpha", "s1", "req-burst-1", "burst")

        def emit():
            time.sleep(0.01)
            for idx in range(1, 21):
                event_name = "content_block_delta" if idx % 2 == 0 else "token"
                fake.events.put({"seq": idx, "event": event_name, "delta": f"{idx} "})
                time.sleep(0.002)
            time.sleep(0.06)
            fake.events.put({"seq": 21, "event": "run.completed", "output": " ".join(str(i) for i in range(1, 21)) + " "})
            fake.events.put(None)

        threading.Thread(target=emit, daemon=True).start()

        frames = list(turns.stream("alpha", "s1", "req-burst-1"))
        # First token immediate, rapid 2ms burst coalesced, terminal immediate
        self.assertLess(len(frames), 12, "Rapid 2ms token bursts should coalesce instead of emitting 20+ full snapshots")
        self.assertEqual(frames[-1][1]["status"], "completed")
        self.assertEqual(frames[-1][1]["text"], " ".join(str(i) for i in range(1, 21)) + " ")

    def test_o1_get_bot_and_env_key_cache(self):
        bot = profiles.get_bot(self.config, "alpha")
        self.assertEqual(bot["name"], "Alpha")
        self.assertEqual(profiles.get_bot(self.config, "default")["primary"], True)
        with self.assertRaises(profiles.BotError):
            profiles.get_bot(self.config, "missing-bot")

        hermes = Hermes(self.config)
        self.assertEqual(hermes.key_for("alpha"), "key-alpha-1")
        self.assertEqual(hermes.key_for("alpha"), "key-alpha-1")
        # Updating .env invalidates cache immediately
        env_path = self.home / "profiles" / "alpha" / ".env"
        time.sleep(0.02)
        env_path.write_text("API_SERVER_KEY=key-alpha-2\n", encoding="utf-8")
        self.assertEqual(hermes.key_for("alpha"), "key-alpha-2")


if __name__ == "__main__":
    unittest.main()
