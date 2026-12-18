"""Provider-specific adapters used by owner-managed workgroups.

The workgroup service owns group membership, events and permissions. Adapters
own only provider session validation, task transport and task-scoped observation.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .hermes import HermesError


@dataclass(frozen=True)
class SessionRef:
    agent_id: str
    session_id: str
    title: str
    host_id: str = "local"


@dataclass(frozen=True)
class DeliveryReceipt:
    state: str  # accepted | unknown | rejected
    task_id: str
    session: SessionRef


@dataclass(frozen=True)
class TaskObservation:
    state: str  # running | completed | failed | interrupted | needs_attention | unknown
    task_id: str
    session: SessionRef
    summary: str | None = None
    needs_user_action: bool = False


class CodexWorkgroupAdapter:
    """Adapter for an existing Codex desktop chat, through the Companion pipe."""

    agent_id = "codex"
    capabilities = frozenset({"list_sessions", "dispatch_task", "observe_task"})

    def __init__(self, companion):
        self.companion = companion

    @staticmethod
    def _session(thread_id: str, title: str = "") -> SessionRef:
        return SessionRef("codex", thread_id, title.strip() or thread_id, "local")

    def resolve_session(self, thread_id: str, fallback_title: str = "") -> SessionRef:
        result = self.companion.call("POST", "/read", {"threadId": thread_id})
        observed = result.get("observed", {})
        if observed.get("threadId") != thread_id:
            raise HermesError(400, "bad_group", "A selected Codex session is no longer available.")
        return self._session(thread_id, observed.get("title") or fallback_title)

    @staticmethod
    def marker(task_id: str) -> str:
        if task_id.startswith("hive-task:"):
            return f"[hive-task:{task_id.split(':', 1)[1]}]"
        # Compatibility with groups created before Hive task IDs were introduced.
        return f"[{task_id}]"

    def dispatch_task(self, session: SessionRef, task_id: str, prompt: str) -> DeliveryReceipt:
        try:
            result = self.companion.call("POST", "/send", {"threadId": session.session_id, "prompt": prompt})
        except HermesError:
            return DeliveryReceipt("unknown", task_id, session)
        return DeliveryReceipt("accepted" if result.get("status") == "sent" else "unknown", task_id, session)

    def observe_task(self, session: SessionRef, task_id: str) -> TaskObservation:
        marker = self.marker(task_id)
        payload: dict[str, Any] = {"threadId": session.session_id}
        if task_id.startswith("hive-task:"):
            payload["marker"] = marker
        result = self.companion.call("POST", "/read", payload)
        observed = result.get("observed", {})
        if observed.get("threadId") != session.session_id:
            return TaskObservation("unknown", task_id, session)

        items = observed.get("items", [])
        marker_index = next((
            index for index, item in enumerate(items)
            if item.get("type") == "userMessage" and marker in item.get("text", "")
        ), -1)
        if marker_index < 0:
            return TaskObservation("unknown", task_id, session)

        task_items = []
        for item in items[marker_index + 1:]:
            if item.get("type") == "userMessage":
                break
            task_items.append(item)
        state = observed.get("turnStatus") or "unknown"
        final = next((
            item.get("text", "") for item in reversed(task_items)
            if item.get("type") == "agentMessage" and item.get("phase") == "final_answer"
            and isinstance(item.get("text"), str) and item.get("text", "").strip()
        ), None)
        if state == "completed" and final:
            return TaskObservation("completed", task_id, session, final)
        if state in {"failed", "interrupted", "cancelled"}:
            return TaskObservation("failed" if state == "failed" else "interrupted", task_id, session)
        if observed.get("attention"):
            return TaskObservation("needs_attention", task_id, session, needs_user_action=True)
        return TaskObservation("running", task_id, session)
