"""Bidirectional cross-space relay between Hermes agents and phone-native Cue/Muse bots."""
from __future__ import annotations

import threading
import unittest
from unittest.mock import patch

import test_bridge


class NativeRelayApiTest(test_bridge.BridgeTest):
    def setUp(self):
        hot = patch("hermes_bridge.profiles.hot_serve")
        hot.start()
        self.addCleanup(hot.stop)
        super().setUp()

    def _enable_cross_space(self, bot_id: str) -> str:
        status, body = self.call("PUT", f"/v1/bots/{bot_id}/permissions", {"crossSpace": True})
        self.assertEqual(status, 200, body)
        return (self.state / "agent-tools" / f"{bot_id}.token").read_text(encoding="utf-8").strip()

    def test_hermes_lists_and_messages_online_phone_native_agent(self):
        agent_token = self._enable_cross_space("nova")
        status, reg = self.call("PUT", "/v1/native-relay/agents", {
            "deviceId": "iphone-1",
            "agents": [{
                "id": "native:cue:u1",
                "provider": "cue",
                "name": "Cue Analyst",
                "tag": "Cue",
                "description": "Phone-native Cue agent",
            }],
        })
        self.assertEqual(status, 200, reg)
        self.assertEqual(reg["count"], 1)

        status, listed = self.call("POST", "/v1/agents/tool", {"name": "list_agents", "arguments": {}}, token=agent_token)
        self.assertEqual(status, 200, listed)
        native_rows = [row for row in listed["result"]["agents"] if row["id"] == "native:cue:u1"]
        self.assertEqual(len(native_rows), 1, listed)
        self.assertEqual(native_rows[0]["name"], "Cue Analyst")
        self.assertEqual(native_rows[0]["provider"], "cue")

        outcome: dict = {}

        def call_native():
            outcome["status"], outcome["body"] = self.call(
                "POST",
                "/v1/agents/tool",
                {"name": "message_agent", "arguments": {"agent": "native:cue:u1", "message": "帮我总结今日行情"}},
                token=agent_token,
            )

        worker = threading.Thread(target=call_native, daemon=True)
        worker.start()

        status, polled = self.call("GET", "/v1/native-relay/poll?deviceId=iphone-1&wait=5")
        self.assertEqual(status, 200, polled)
        self.assertEqual(len(polled["requests"]), 1, polled)
        req = polled["requests"][0]
        self.assertEqual(req["agentId"], "native:cue:u1")
        self.assertEqual(req["sender"], "Nova")
        self.assertEqual(req["message"], "帮我总结今日行情")

        status, ack = self.call("POST", "/v1/native-relay/reply", {
            "deviceId": "iphone-1",
            "requestId": req["requestId"],
            "reply": "今日行情已汇总完毕。",
        })
        self.assertEqual(status, 200, ack)

        worker.join(timeout=5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(outcome["status"], 200, outcome)
        self.assertEqual(outcome["body"]["result"]["reply"], "今日行情已汇总完毕。")
        self.assertEqual(outcome["body"]["result"]["via"], "phone")
        self.assertEqual(outcome["body"]["result"]["agent"], "native:cue:u1")

    def test_offline_failed_wrong_device_and_unregister(self):
        agent_token = self._enable_cross_space("nova")
        status, offline = self.call(
            "POST",
            "/v1/agents/tool",
            {"name": "message_agent", "arguments": {"agent": "native:muse:missing", "message": "hello"}},
            token=agent_token,
        )
        self.assertEqual(status, 503, offline)
        self.assertEqual(offline["error"]["code"], "agent_offline")

        status, _ = self.call("PUT", "/v1/native-relay/agents", {
            "deviceId": "iphone-2",
            "agents": [{"id": "native:muse:u2", "provider": "muse", "name": "Muse Helper"}],
        })
        self.assertEqual(status, 200)

        outcome: dict = {}

        def call_muse():
            outcome["status"], outcome["body"] = self.call(
                "POST",
                "/v1/agents/tool",
                {"name": "message_agent", "arguments": {"agent": "native:muse:u2", "message": "draft"}},
                token=agent_token,
            )

        worker = threading.Thread(target=call_muse, daemon=True)
        worker.start()

        status, polled = self.call("GET", "/v1/native-relay/poll?deviceId=iphone-2&wait=5")
        self.assertEqual(status, 200, polled)
        req_id = polled["requests"][0]["requestId"]

        status, wrong = self.call("POST", "/v1/native-relay/reply", {
            "deviceId": "other-phone",
            "requestId": req_id,
            "reply": "spoof",
        })
        self.assertEqual(status, 403, wrong)
        self.assertEqual(wrong["error"]["code"], "wrong_device")

        status, _ = self.call("POST", "/v1/native-relay/reply", {
            "deviceId": "iphone-2",
            "requestId": req_id,
            "error": "Muse 401 expired",
        })
        self.assertEqual(status, 200)

        worker.join(timeout=5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(outcome["status"], 502, outcome)
        self.assertEqual(outcome["body"]["error"]["code"], "agent_failed")

        # Unregister clears the phone's native agents immediately.
        status, cleared = self.call("PUT", "/v1/native-relay/agents", {"deviceId": "iphone-2", "agents": []})
        self.assertEqual(status, 200, cleared)
        self.assertEqual(cleared["count"], 0)
        status, listed = self.call("POST", "/v1/agents/tool", {"name": "list_agents", "arguments": {}}, token=agent_token)
        self.assertEqual(status, 200, listed)
        self.assertNotIn("native:muse:u2", [row["id"] for row in listed["result"]["agents"]])

    def test_phone_native_agent_messages_hermes_requires_opt_in(self):
        status, blocked = self.call("POST", "/v1/native-relay/message-hermes", {
            "senderId": "native:cue:u1",
            "senderName": "Cue Analyst",
            "agent": "default",
            "message": "检查部署状态",
        })
        self.assertEqual(status, 403, blocked)
        self.assertEqual(blocked["error"]["code"], "cross_space_disabled")

        self._enable_cross_space("default")
        status, sent = self.call("POST", "/v1/native-relay/message-hermes", {
            "senderId": "native:cue:u1",
            "senderName": "Cue Analyst",
            "agent": "default",
            "message": "检查部署状态",
        })
        self.assertEqual(status, 200, sent)
        self.assertEqual(sent["reply"], "Deploy 412 is green.")
        self.assertEqual(sent["agent"], "default")
        self.assertTrue(sent.get("agentName"))
        self.assertIn("phone-native Cue/Muse agent", self.fake.last_turn["body"]["message"])
        self.assertIn("Cue Analyst", self.fake.last_turn["body"]["message"])

        status, rows = self.call("GET", "/v1/sessions?bot=default")
        self.assertEqual(status, 200, rows)
        opened = [row for row in rows["sessions"] if row["id"] == sent["session"]]
        self.assertTrue(opened and opened[0].get("fromAgent"), rows)

    def test_native_relay_routes_require_device_auth(self):
        for method, path, payload in [
            ("PUT", "/v1/native-relay/agents", {"deviceId": "x", "agents": []}),
            ("GET", "/v1/native-relay/poll?device=x&wait=0", None),
            ("POST", "/v1/native-relay/reply", {"deviceId": "x", "requestId": "r1", "reply": "ok"}),
            ("POST", "/v1/native-relay/message-hermes", {"agent": "default", "message": "hi"}),
        ]:
            status, _ = self.call(method, path, payload, token="bad-token")
            self.assertEqual(status, 401, (method, path))


if __name__ == "__main__":
    unittest.main()
