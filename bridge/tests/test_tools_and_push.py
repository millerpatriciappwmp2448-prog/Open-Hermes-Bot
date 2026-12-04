"""Tests for bridge MCP/skills catalog, offline push relay, and turn toolHistory."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

BRIDGE_ROOT = Path(__file__).resolve().parents[1]
if str(BRIDGE_ROOT) not in sys.path:
    sys.path.insert(0, str(BRIDGE_ROOT))

from hermes_bridge import profiles, push, tools_catalog
from hermes_bridge.config import Config
from hermes_bridge.turns import Turns


class FakeHermes:
    def __init__(self, events):
        self._events = events

    def start_run(self, bot, session, message, model="", provider="", idempotency_key="", **options):
        return {"run_id": "run-1", "status": "queued"}

    def run_events(self, bot, rid):
        for event in self._events:
            yield event

    def run_status(self, bot, rid):
        return {"status": "completed", "output": "Done", "session_id": "sess-1"}


class ToolsAndPushTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.config = Config(
            hermes_home=root / "hermes",
            state_dir=root / "state",
            host="127.0.0.1",
            port=8765,
        )
        self.config.hermes_home.mkdir(parents=True, exist_ok=True)
        self.config.state_dir.mkdir(parents=True, exist_ok=True)
        (self.config.hermes_home / "config.yaml").write_text("model: test\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_mcp_upsert_toggle_delete_and_skill_discovery(self):
        skill_dir = self.config.hermes_home / "skills" / "daily-brief"
        skill_dir.mkdir(parents=True, exist_ok=True)
        (skill_dir / "SKILL.md").write_text(
            "---\nname: Daily Brief\ndescription: Summarizes morning updates\n---\n# Body\n",
            encoding="utf-8",
        )

        # Add HTTP MCP server
        result = tools_catalog.upsert_mcp_server(
            self.config,
            "default",
            "notion",
            {"enabled": True, "url": "https://mcp.notion.com/mcp", "description": "Workspace docs"},
        )
        self.assertEqual(len(result["mcpServers"]), 1)
        self.assertEqual(result["mcpServers"][0]["name"], "notion")
        self.assertTrue(result["mcpServers"][0]["enabled"])
        self.assertEqual(result["skills"][0]["name"], "Daily Brief")

        # Toggle disabled
        toggled = tools_catalog.upsert_mcp_server(self.config, "default", "notion", {"enabled": False})
        self.assertFalse(toggled["mcpServers"][0]["enabled"])

        # Refuse touching bridge-managed MCP server
        with self.assertRaises(profiles.BotError) as ctx:
            tools_catalog.upsert_mcp_server(self.config, "default", profiles.AGENT_TOOLS, {"enabled": False})
        self.assertEqual(ctx.exception.status, 403)

        # Delete custom server
        after_delete = tools_catalog.delete_mcp_server(self.config, "default", "notion")
        self.assertEqual(after_delete["mcpServers"], [])

    def test_push_send_formats_bark_payload(self):
        captured = {}

        class FakeResp:
            status = 200
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=0):
            captured["url"] = req.full_url
            captured["body"] = json.loads(req.data.decode("utf-8"))
            captured["auth"] = req.headers.get("Authorization")
            return FakeResp()

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = push.send_push(
                {"kind": "bark", "url": "https://api.day.app/demo/", "token": "secret"},
                "Hermes",
                "Build finished",
            )
        self.assertTrue(res["ok"])
        self.assertEqual(captured["url"], "https://api.day.app/demo/")
        self.assertEqual(captured["body"]["title"], "Hermes")
        self.assertEqual(captured["body"]["body"], "Build finished")
        self.assertEqual(captured["auth"], "Bearer secret")

    def test_turns_tracks_tool_history_and_notifies_push(self):
        events = [
            {"seq": 1, "event": "tool.started", "tool": "web_search"},
            {"seq": 2, "event": "tool.completed"},
            {"seq": 3, "event": "tool.started", "tool": "read_file"},
            {"seq": 4, "event": "message.delta", "delta": "All done"},
            {"seq": 5, "event": "run.completed", "output": "All done"},
        ]
        turns = Turns(self.config, FakeHermes(events))
        with mock.patch("hermes_bridge.push.notify_turn_completed") as notify_mock:
            turns.start("default", "sess-1", "req-1", "hi")
            snapshot = turns.get("default", "sess-1", "req-1", wait=1.0)
        self.assertEqual(snapshot["status"], "completed")
        self.assertEqual(snapshot["text"], "All done")
        self.assertEqual(
            snapshot["toolHistory"],
            [
                {"name": "web_search", "status": "done"},
                {"name": "read_file", "status": "done"},
            ],
        )
        notify_mock.assert_called_once()


if __name__ == "__main__":
    unittest.main()
