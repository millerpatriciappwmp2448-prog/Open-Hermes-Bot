import unittest

from hermes_bridge.hermes import HermesError
from hermes_bridge.workgroup_adapters import CodexWorkgroupAdapter, SessionRef


class FakeCompanion:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class CodexWorkgroupAdapterTests(unittest.TestCase):
    def test_resolve_session_rejects_mismatched_thread(self):
        adapter = CodexWorkgroupAdapter(FakeCompanion([
            {"observed": {"threadId": "other-thread", "title": "Other"}},
        ]))
        with self.assertRaises(HermesError):
            adapter.resolve_session("expected-thread", "Fallback")

    def test_dispatch_maps_sent_ambiguous_and_transport_error(self):
        session = SessionRef("codex", "chat-1", "Chat 1")
        companion = FakeCompanion([
            {"status": "sent"},
            {"status": "ambiguous"},
            HermesError(502, "codex_unavailable", "down"),
        ])
        adapter = CodexWorkgroupAdapter(companion)
        self.assertEqual(adapter.dispatch_task(session, "hive-task:1", "goal").state, "accepted")
        self.assertEqual(adapter.dispatch_task(session, "hive-task:2", "goal").state, "unknown")
        self.assertEqual(adapter.dispatch_task(session, "hive-task:3", "goal").state, "unknown")

    def test_observe_task_stops_at_next_user_message_and_handles_attention(self):
        session = SessionRef("codex", "chat-1", "Chat 1")
        companion = FakeCompanion([
            {
                "observed": {
                    "threadId": "chat-1",
                    "turnStatus": "completed",
                    "items": [
                        {"type": "userMessage", "text": "[hive-task:abc]\nTask one"},
                        {"type": "agentMessage", "phase": "final_answer", "text": "Task one answer"},
                        {"type": "userMessage", "text": "Later unrelated message"},
                        {"type": "agentMessage", "phase": "final_answer", "text": "Later unrelated answer"},
                    ],
                }
            },
            {
                "observed": {
                    "threadId": "chat-1",
                    "turnStatus": "inProgress",
                    "attention": True,
                    "items": [
                        {"type": "userMessage", "text": "[hive-task:def]\nNeeds approval"},
                    ],
                }
            },
        ])
        adapter = CodexWorkgroupAdapter(companion)

        first = adapter.observe_task(session, "hive-task:abc")
        self.assertEqual(first.state, "completed")
        self.assertEqual(first.summary, "Task one answer")
        self.assertEqual(companion.calls[0][2], {"threadId": "chat-1", "marker": "[hive-task:abc]"})

        second = adapter.observe_task(session, "hive-task:def")
        self.assertEqual(second.state, "needs_attention")
        self.assertTrue(second.needs_user_action)


if __name__ == "__main__":
    unittest.main()
