"""In-memory cross-space relay between Hermes agents and phone-native Cue/Muse bots.

Phone credentials never touch the bridge. A paired phone registers non-secret metadata
for its active Cue/Muse bots and long-polls for cross-space requests from Hermes.
"""
from __future__ import annotations

import secrets
import threading
import time
from dataclasses import dataclass, field

from .profiles import BotError

DEVICE_TTL = 45.0
MAX_AGENTS_PER_DEVICE = 40
MAX_PENDING_PER_DEVICE = 32
MAX_MESSAGE = 4000
MAX_REPLY = 16000
MAX_POLL_WAIT = 25.0


@dataclass
class RelayAgent:
    id: str
    provider: str
    name: str
    tag: str
    description: str
    device_id: str


@dataclass
class RelayRequest:
    request_id: str
    device_id: str
    agent_id: str
    sender: str
    sender_id: str
    message: str
    created: float = field(default_factory=time.monotonic)
    claimed: bool = False
    done: threading.Event = field(default_factory=threading.Event)
    reply: str = ""
    error: str = ""


class NativeRelay:
    def __init__(self, ttl: float = DEVICE_TTL) -> None:
        self.ttl = max(1.0, float(ttl))
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._closed = False
        self._devices: dict[str, tuple[float, list[RelayAgent]]] = {}
        self._requests: dict[str, RelayRequest] = {}
        self._order: list[str] = []

    def close(self) -> None:
        with self._cond:
            self._closed = True
            for req in self._requests.values():
                if not req.done.is_set():
                    req.error = "Hermes bridge is shutting down."
                    req.done.set()
            self._cond.notify_all()

    def _prune_locked(self, now: float) -> None:
        expired = [device_id for device_id, (seen, _) in self._devices.items() if now - seen > self.ttl]
        for device_id in expired:
            del self._devices[device_id]
        if expired:
            expired_set = set(expired)
            for req in list(self._requests.values()):
                if req.device_id in expired_set and not req.done.is_set():
                    req.error = "Phone relay went offline before completing the request."
                    req.done.set()

    @staticmethod
    def _clean_device(device_id: object) -> str:
        if not isinstance(device_id, str):
            raise BotError(400, "bad_device", "A relay deviceId is required.")
        cleaned = device_id.strip()
        if not cleaned or len(cleaned) > 100:
            raise BotError(400, "bad_device", "A relay deviceId must be 1 to 100 characters.")
        return cleaned

    def register(self, device_id: object, raw_agents: object) -> list[dict]:
        device = self._clean_device(device_id)
        if not isinstance(raw_agents, list) or len(raw_agents) > MAX_AGENTS_PER_DEVICE:
            raise BotError(400, "bad_agents", f"Provide up to {MAX_AGENTS_PER_DEVICE} native agents.")
        parsed: list[RelayAgent] = []
        seen_ids: set[str] = set()
        for row in raw_agents:
            if not isinstance(row, dict):
                raise BotError(400, "bad_agents", "Each native agent must be an object.")
            agent_id = str(row.get("id") or "").strip()
            provider = str(row.get("provider") or "").strip().lower()
            name = str(row.get("name") or "").strip()[:80]
            tag = str(row.get("tag") or provider.title()).strip()[:40]
            description = str(row.get("description") or "").strip()[:300]
            if not agent_id.startswith("native:") or len(agent_id) > 120 or any(ch.isspace() for ch in agent_id):
                raise BotError(400, "bad_agents", "Native agent ids must start with native: and contain no spaces.")
            if provider not in ("cue", "muse"):
                raise BotError(400, "bad_agents", "Native agent provider must be cue or muse.")
            if not name or agent_id in seen_ids:
                continue
            seen_ids.add(agent_id)
            parsed.append(RelayAgent(
                id=agent_id,
                provider=provider,
                name=name,
                tag=tag,
                description=description or f"Phone-native {provider.title()} agent",
                device_id=device,
            ))
        now = time.monotonic()
        with self._cond:
            self._prune_locked(now)
            if parsed:
                self._devices[device] = (now, parsed)
            else:
                self._devices.pop(device, None)
            self._cond.notify_all()
        return [self._row(agent) for agent in parsed]

    def list_agents(self) -> list[dict]:
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            rows: list[dict] = []
            seen: set[str] = set()
            for _, agents in sorted(self._devices.values(), key=lambda pair: pair[0], reverse=True):
                for agent in agents:
                    if agent.id in seen:
                        continue
                    seen.add(agent.id)
                    rows.append(self._row(agent))
            return rows

    @staticmethod
    def _row(agent: RelayAgent) -> dict:
        return {
            "id": agent.id,
            "provider": agent.provider,
            "name": agent.name,
            "tag": agent.tag,
            "description": agent.description,
            "via": "phone",
        }

    def dispatch(self, caller_id: str, sender_name: str, agent_id: str, message: str, timeout: float = 130.0) -> dict:
        text = message.strip() if isinstance(message, str) else ""
        if not text or len(text) > MAX_MESSAGE:
            raise BotError(400, "bad_args", f"Send a message of 1 to {MAX_MESSAGE} characters.")
        now = time.monotonic()
        with self._cond:
            if self._closed:
                raise BotError(503, "agent_offline", "Hermes bridge is shutting down.")
            self._prune_locked(now)
            target_device = ""
            best_seen = -1.0
            for device_id, (seen, agents) in self._devices.items():
                if any(agent.id == agent_id for agent in agents) and seen > best_seen:
                    best_seen = seen
                    target_device = device_id
            if not target_device:
                raise BotError(
                    503,
                    "agent_offline",
                    "That phone-native Cue/Muse agent is currently offline. Open Hermes Bot on your iPhone to bridge messages.",
                )
            active_for_device = sum(1 for req in self._requests.values() if req.device_id == target_device and not req.done.is_set())
            if active_for_device >= MAX_PENDING_PER_DEVICE:
                raise BotError(429, "too_many", "Phone relay queue is full; try again shortly.")
            req_id = "nreq_" + secrets.token_hex(12)
            req = RelayRequest(
                request_id=req_id,
                device_id=target_device,
                agent_id=agent_id,
                sender=(sender_name or caller_id or "Hermes")[:80],
                sender_id=caller_id,
                message=text,
            )
            self._requests[req_id] = req
            self._order.append(req_id)
            self._cond.notify_all()

        finished = req.done.wait(timeout=max(0.5, float(timeout)))
        with self._lock:
            self._requests.pop(req_id, None)
            if req_id in self._order:
                self._order.remove(req_id)
        if not finished:
            raise BotError(504, "agent_timeout", "Phone-native agent did not reply in time.")
        if req.error:
            raise BotError(502, "agent_failed", req.error)
        reply = req.reply.strip()
        if not reply:
            raise BotError(502, "agent_failed", "Phone-native agent returned an empty reply.")
        if len(reply) > MAX_REPLY:
            reply = reply[:MAX_REPLY] + "…"
        return {"agent": agent_id, "reply": reply, "via": "phone"}

    def poll(self, device_id: object, wait: float = 20.0) -> list[dict]:
        device = self._clean_device(device_id)
        clamped_wait = max(0.0, min(MAX_POLL_WAIT, float(wait)))
        deadline = time.monotonic() + clamped_wait
        with self._cond:
            now = time.monotonic()
            self._prune_locked(now)
            if device in self._devices:
                _, agents = self._devices[device]
                self._devices[device] = (now, agents)
            while True:
                pending: list[dict] = []
                for req_id in self._order:
                    req = self._requests.get(req_id)
                    if not req or req.device_id != device or req.claimed or req.done.is_set():
                        continue
                    req.claimed = True
                    pending.append({
                        "requestId": req.request_id,
                        "agentId": req.agent_id,
                        "sender": req.sender,
                        "senderId": req.sender_id,
                        "message": req.message,
                    })
                if pending or self._closed:
                    return pending
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return []
                self._cond.wait(timeout=remaining)
                now = time.monotonic()
                if device in self._devices:
                    _, agents = self._devices[device]
                    self._devices[device] = (now, agents)

    def complete(self, device_id: object, request_id: object, reply: object = "", error: object = "") -> dict:
        device = self._clean_device(device_id)
        req_id = str(request_id or "").strip()
        if not req_id:
            raise BotError(400, "bad_request", "Missing requestId.")
        with self._cond:
            req = self._requests.get(req_id)
            if not req:
                return {"status": "expired"}
            if req.device_id != device:
                raise BotError(403, "wrong_device", "This relay request belongs to another device.")
            if not req.done.is_set():
                err_text = str(error or "").strip()[:500]
                reply_text = str(reply or "").strip()
                if err_text:
                    req.error = err_text
                else:
                    req.reply = reply_text[:MAX_REPLY]
                req.done.set()
            self._cond.notify_all()
            return {"status": "recorded"}
