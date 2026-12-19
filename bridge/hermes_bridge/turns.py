"""Recoverable references to Hermes-owned, detached runs (never replay a turn)."""
from __future__ import annotations

import hashlib
import json
import threading
import time

from . import push
from .devices import _write_private
from .hermes import HermesError

TERMINAL = {"completed", "failed", "cancelled", "interrupted", "unknown"}


def _extract_delta(event: dict) -> str:
    delta = event.get("delta")
    if isinstance(delta, str) and delta:
        return delta
    if isinstance(delta, dict):
        for field in ("text", "content", "delta"):
            val = delta.get(field)
            if isinstance(val, str) and val:
                return val
    for field in ("text", "content", "chunk"):
        val = event.get(field)
        if isinstance(val, str) and val:
            return val
    for nested_key in ("data", "payload"):
        nested = event.get(nested_key)
        if isinstance(nested, dict):
            val = _extract_delta(nested)
            if val:
                return val
    choices = event.get("choices")
    if isinstance(choices, list) and choices and isinstance(choices[0], dict):
        c_delta = choices[0].get("delta")
        if isinstance(c_delta, dict):
            val = c_delta.get("content") or c_delta.get("text")
            if isinstance(val, str) and val:
                return val
    return ""


def _extract_final_text(event: dict) -> str:
    for field in ("output", "text", "content"):
        val = event.get(field)
        if isinstance(val, str) and val:
            return val
    msg = event.get("message")
    if isinstance(msg, dict):
        val = msg.get("content")
        if isinstance(val, str) and val:
            return val
    for nested_key in ("data", "payload"):
        nested = event.get(nested_key)
        if isinstance(nested, dict):
            val = _extract_final_text(nested)
            if val:
                return val
    return ""


class Turns:
    def __init__(self, config, hermes):
        self.config = config
        self.path = config.state_dir / "mobile-turns.json"
        self.hermes = hermes
        self.lock = threading.RLock()
        self.cond = threading.Condition(self.lock)
        self.starting: dict[str, threading.Event] = {}
        self.readers = set()
        self.live = {}
        try:
            self.rows = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(self.rows, dict):
                self.rows = {}
        except (OSError, ValueError):
            self.rows = {}

    @staticmethod
    def key(bot, session, request):
        return hashlib.sha256(json.dumps([bot, session, request]).encode()).hexdigest()

    def _save(self):
        _write_private(self.path, json.dumps(self.rows))

    def has_attempt(self, bot, session, request):
        """A saved submission intent may already have reached Hermes."""
        with self.lock:
            return self.key(bot, session, request) in self.rows

    def has_accepted(self, bot, session, request):
        with self.lock:
            return bool(self.rows.get(self.key(bot, session, request), {}).get("id"))

    def start(self, bot, session, request, message, model="", provider="", instructions=""):
        key = self.key(bot, session, request)
        fingerprint = hashlib.sha256(json.dumps([message, model, provider]).encode()).hexdigest()
        while True:
            waiter: threading.Event | None = None
            with self.lock:
                row = self.rows.get(key)
                if row and row["fingerprint"] != fingerprint:
                    raise HermesError(409, "turn_conflict", "This request already belongs to another message.")
                if not row:
                    # Persist the identity before submission. A lost acceptance is retried
                    # with the SAME Hermes idempotency key, even across bridge restarts.
                    row = dict(bot=bot, sessionId=session, requestId=request,
                               fingerprint=fingerprint, createdAt=time.time(), id="")
                    self.rows[key] = row
                    self._save()
                if row["id"]:
                    self._subscribe(key)
                    return self._public(row, self.live.get(key, {}))
                waiter = self.starting.get(key)
                if waiter is None:
                    self.starting[key] = threading.Event()
                    break
            waiter.wait(timeout=30.0)

        try:
            options = {"instructions": instructions} if instructions else {}
            accepted = self.hermes.start_run(bot, session, message, model, provider, "mobile-" + key, **options)
            rid = accepted.get("run_id") or accepted.get("id")
            if not isinstance(rid, str) or not rid:
                raise HermesError(502, "no_run", "Hermes did not return a run ID.")
            with self.lock:
                row = self.rows.get(key)
                if not row:
                    row = dict(bot=bot, sessionId=session, requestId=request,
                               fingerprint=fingerprint, createdAt=time.time(), id="")
                    self.rows[key] = row
                row.update(id=rid, status=accepted.get("status") or "queued")
                self._save()
                self._subscribe(key)
                return self._public(row, self.live.get(key, {}))
        finally:
            with self.lock:
                done_event = self.starting.pop(key, None)
                if done_event is not None:
                    done_event.set()

    def _subscribe(self, key):
        row = self.rows[key]
        if key in self.readers or row.get("status") in TERMINAL or not row.get("id"):
            return
        self.readers.add(key)
        live = self.live.setdefault(key, {"text": ""})
        live["stream_active"] = True
        live["stream_started"] = time.monotonic()
        threading.Thread(target=self._read, args=(key,), daemon=True).start()

    def _read(self, key):
        try:
            with self.lock:
                row = self.rows.get(key)
                if not row:
                    return
                bot, rid = row["bot"], row["id"]
            for event in self.hermes.run_events(bot, rid):
                if not isinstance(event, dict):
                    continue
                with self.lock:
                    row = self.rows.get(key)
                    if not row:
                        return
                    live = self.live.setdefault(key, {"text": ""})
                    # Replay is possible after a reader reconnect. Only consume
                    # unseen sequence numbers, never append the same delta twice.
                    seq = event.get("seq")
                    if isinstance(seq, int):
                        if seq <= live.get("seq", -1):
                            continue
                        live["seq"] = seq
                    now = time.monotonic()
                    name = str(event.get("event") or event.get("type") or "").strip()
                    changed = False
                    if name in (
                        "message.delta",
                        "message_delta",
                        "assistant.delta",
                        "assistant.text.delta",
                        "content_block_delta",
                        "content.delta",
                        "output.delta",
                        "run.delta",
                        "delta",
                        "text.delta",
                        "text_delta",
                        "chunk",
                        "token",
                        "response.output_text.delta",
                    ):
                        piece = _extract_delta(event)
                        if piece:
                            live["text"] = (live.get("text", "") + piece)[-2_000_000:]
                            if row.get("status") == "queued":
                                row["status"] = "running"
                            changed = True
                    elif name in ("assistant.completed", "message.completed"):
                        final = _extract_final_text(event)
                        if final and (not live.get("text") or len(final) >= len(live.get("text", ""))):
                            live["text"] = final[-2_000_000:]
                            changed = True
                    elif name == "tool.started":
                        tool_name = str(event.get("tool") or event.get("tool_name") or "")
                        live["tool"] = tool_name
                        if tool_name:
                            history = [
                                {**step, "status": "done"} if step.get("status") == "running" else step
                                for step in live.get("toolHistory", [])
                            ]
                            history.append({"name": tool_name, "status": "running"})
                            live["toolHistory"] = history[-20:]
                        if row.get("status") == "queued":
                            row["status"] = "running"
                        changed = True
                    elif name == "tool.completed":
                        live["tool"] = ""
                        if live.get("toolHistory"):
                            live["toolHistory"] = [
                                {**step, "status": "done"} if step.get("status") == "running" else step
                                for step in live.get("toolHistory", [])
                            ]
                        changed = True
                    elif name in ("run.started", "run.running"):
                        if row.get("status") == "queued":
                            row["status"] = "running"
                            changed = True
                    elif name in ("run.completed", "run.done", "completed", "done", "response.completed", "response.done"):
                        final = _extract_final_text(event)
                        if final:
                            live["text"] = final[-2_000_000:]
                        live["tool"] = ""
                        if live.get("toolHistory"):
                            live["toolHistory"] = [{**step, "status": "done"} for step in live["toolHistory"]]
                        if row.get("status") != "completed":
                            row["status"] = "completed"
                            self._save()
                        self._notify_terminal(row, live)
                        changed = True
                    elif name in ("run.failed", "error", "response.failed"):
                        err = str(event.get("error") or event.get("message") or "")
                        if err:
                            live["error"] = err
                        live["tool"] = ""
                        if live.get("toolHistory"):
                            live["toolHistory"] = [{**step, "status": "done"} for step in live["toolHistory"]]
                        if row.get("status") != "failed":
                            row["status"] = "failed"
                            self._save()
                        self._notify_terminal(row, live)
                        changed = True
                    elif name == "run.cancelled":
                        live["tool"] = ""
                        if live.get("toolHistory"):
                            live["toolHistory"] = [{**step, "status": "done"} for step in live["toolHistory"]]
                        if row.get("status") != "cancelled":
                            row["status"] = "cancelled"
                            self._save()
                        changed = True
                    if changed:
                        live["last_event_at"] = now
                        self.cond.notify_all()
        except Exception:
            # Transport failure is not a run failure. GET status remains authoritative.
            pass
        finally:
            with self.lock:
                self.readers.discard(key)
                live = self.live.get(key)
                if live is not None:
                    live["stream_active"] = False
                self.cond.notify_all()

    def get(self, bot, session, request, wait=0.0, after_len=None, after_tool=None, after_status=None):
        key = self.key(bot, session, request)
        wait_sec = max(0.0, min(float(wait or 0.0), 10.0))
        with self.lock:
            row = self.rows.get(key)
            if not row or not row.get("id"):
                raise HermesError(404, "no_run", "No accepted run with this request ID.")
            rid = row["id"]
            if row.get("status") not in TERMINAL:
                self._subscribe(key)
            if wait_sec > 0.0 and row.get("status") not in TERMINAL:
                deadline = time.monotonic() + wait_sec
                while True:
                    live = self.live.setdefault(key, {"text": ""})
                    if row.get("status") in TERMINAL:
                        break
                    if after_len is not None and len(live.get("text", "")) != after_len:
                        break
                    if after_tool is not None and live.get("tool", "") != after_tool:
                        break
                    if after_status is not None and row.get("status", "") != after_status:
                        break
                    if not live.get("stream_active"):
                        break
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    # Cap individual wait slices at 2s so an active stream avoids redundant
                    # host status polls while waking immediately on any delta/tool event.
                    self.cond.wait(timeout=min(remaining, 2.0))
                    now = time.monotonic()
                    last_activity = live.get("last_event_at") or live.get("stream_started") or 0.0
                    if (
                        row.get("status") not in TERMINAL
                        and (after_len is None or len(live.get("text", "")) == after_len)
                        and (after_tool is None or live.get("tool", "") == after_tool)
                        and (after_status is None or row.get("status", "") == after_status)
                        and now - last_activity >= 2.0
                    ):
                        break
            live = self.live.setdefault(key, {})
            if row.get("status") in TERMINAL and (
                live.get("text") or live.get("error") or row.get("status") in ("cancelled", "unknown")
            ):
                result = self._public(row, live)
                result["sessionId"] = str(row.get("sessionId") or session)
                if wait_sec > 0.0:
                    result["longPoll"] = True
                return result
            now = time.monotonic()
            last_activity = live.get("last_event_at") or live.get("stream_started") or 0.0
            if (
                wait_sec > 0.0
                and row.get("status") not in TERMINAL
                and live.get("stream_active")
                and (now - last_activity) < 2.0
            ):
                result = self._public(row, live)
                result["sessionId"] = str(row.get("sessionId") or session)
                result["longPoll"] = True
                return result
        status = self.hermes.run_status(bot, rid)
        with self.lock:
            next_status = str(status.get("status") or "running")
            if row.get("status") != next_status:
                row["status"] = next_status
                # Only references/status go on disk; the transcript stays in Hermes.
                self._save()
            live = self.live.setdefault(key, {})
            if isinstance(status.get("output"), str) and row["status"] in TERMINAL:
                live["text"] = status["output"]
            if status.get("error"):
                live["error"] = str(status["error"])
            if row["status"] not in TERMINAL:
                self._subscribe(key)
            else:
                self._notify_terminal(row, live)
                self.cond.notify_all()
            result = self._public(row, live)
            result["sessionId"] = str(status.get("session_id") or session)
            if wait_sec > 0.0:
                result["longPoll"] = True
            return result

    def stream(self, bot, session, request, max_seconds=300.0):
        """Yield live ('snapshot', run) and ('keepalive', {}) tuples for a detached run.

        Closing this generator never stops or cancels the run on Hermes.
        """
        key = self.key(bot, session, request)
        with self.lock:
            row = self.rows.get(key)
            if not row or not row.get("id"):
                raise HermesError(404, "no_run", "No accepted run with this request ID.")
            if row.get("status") not in TERMINAL:
                self._subscribe(key)
            live = self.live.setdefault(key, {"text": ""})
            initial = self._public(row, live)
            initial["sessionId"] = str(row.get("sessionId") or session)

        last_sig = (initial["status"], len(initial["text"]), initial["tool"], len(initial["toolHistory"]), initial["error"])
        yield ("snapshot", initial)
        if initial["status"] in TERMINAL:
            return

        started = time.monotonic()
        last_sent = started
        last_poll = started
        coalesce_window = 0.05  # 50ms coalescing for rapid text-only bursts; 0ms for first token/status/tool/terminal
        first_text_sent = bool(initial["text"])
        while time.monotonic() - started < max_seconds:
            should_poll = False
            snapshot = None
            with self.lock:
                row = self.rows.get(key)
                if not row:
                    return
                live = self.live.setdefault(key, {"text": ""})
                sig = (row.get("status") or "", len(live.get("text", "")), live.get("tool", ""), len(live.get("toolHistory", [])), live.get("error", ""))
                if sig == last_sig and row.get("status") not in TERMINAL:
                    self.cond.wait(timeout=1.0)
                    row = self.rows.get(key)
                    if not row:
                        return
                    live = self.live.setdefault(key, {"text": ""})
                    sig = (row.get("status") or "", len(live.get("text", "")), live.get("tool", ""), len(live.get("toolHistory", [])), live.get("error", ""))
                if sig != last_sig or row.get("status") in TERMINAL:
                    is_terminal = row.get("status") in TERMINAL
                    non_text_changed = (
                        sig[0] != last_sig[0]
                        or sig[2] != last_sig[2]
                        or sig[3] != last_sig[3]
                        or sig[4] != last_sig[4]
                    )
                    is_first_text = not first_text_sent and sig[1] > 0
                    elapsed_since_send = time.monotonic() - last_sent
                    if not is_terminal and not non_text_changed and not is_first_text and elapsed_since_send < coalesce_window:
                        coalesce_deadline = last_sent + coalesce_window
                        while True:
                            remaining = coalesce_deadline - time.monotonic()
                            if remaining <= 0:
                                break
                            self.cond.wait(timeout=remaining)
                            row = self.rows.get(key)
                            if not row:
                                return
                            live = self.live.setdefault(key, {"text": ""})
                            sig = (row.get("status") or "", len(live.get("text", "")), live.get("tool", ""), len(live.get("toolHistory", [])), live.get("error", ""))
                            if (
                                row.get("status") in TERMINAL
                                or sig[0] != last_sig[0]
                                or sig[2] != last_sig[2]
                                or sig[3] != last_sig[3]
                                or sig[4] != last_sig[4]
                            ):
                                break
                    last_sig = sig
                    if sig[1] > 0:
                        first_text_sent = True
                    snapshot = self._public(row, live)
                    snapshot["sessionId"] = str(row.get("sessionId") or session)
                else:
                    now = time.monotonic()
                    last_activity = live.get("last_event_at") or live.get("stream_started") or 0.0
                    if (not live.get("stream_active") or now - last_activity >= 1.5) and now - last_poll >= 1.2:
                        should_poll = True
                        last_poll = now

            if snapshot is not None:
                yield ("snapshot", snapshot)
                last_sent = time.monotonic()
                if snapshot["status"] in TERMINAL:
                    return
                continue

            if should_poll:
                try:
                    polled = self.get(bot, session, request, wait=0.0)
                except HermesError:
                    polled = None
                if polled is not None:
                    sig = (polled["status"], len(polled["text"]), polled["tool"], len(polled.get("toolHistory") or []), polled["error"])
                    if sig != last_sig or polled["status"] in TERMINAL:
                        last_sig = sig
                        yield ("snapshot", polled)
                        last_sent = time.monotonic()
                        if polled["status"] in TERMINAL:
                            return
                        continue

            now = time.monotonic()
            if now - last_sent >= 8.0:
                yield ("keepalive", {})
                last_sent = now

    def _notify_terminal(self, row, live):
        if live.get("push_sent") or row.get("status") not in ("completed", "failed"):
            return
        live["push_sent"] = True
        push.notify_turn_completed(
            self.config,
            str(row.get("bot") or "Hermes"),
            str(row.get("sessionId") or ""),
            str(row.get("status") or "completed"),
            str(live.get("text") or ""),
            str(live.get("error") or ""),
        )

    @staticmethod
    def _public(row, live):
        return {key: row.get(key) for key in ("bot", "sessionId", "requestId", "id", "status")} | {
            "text": live.get("text", ""),
            "tool": live.get("tool", ""),
            "toolHistory": live.get("toolHistory", []),
            "error": live.get("error", ""),
        }

    def active(self):
        with self.lock:
            rows = [dict(row) for row in self.rows.values()
                    if row.get("id") and row.get("status") not in TERMINAL]
        results = []
        for row in rows:
            try:
                found = self.get(row["bot"], row["sessionId"], row["requestId"])
            except HermesError as exc:
                # One stale reference must not fail the whole list (the phone
                # treats a failed list as "server offline"). Hermes forgets
                # in-memory runs after a gateway restart: retire those for good;
                # transient failures are retried on the next refresh.
                if exc.status in (404, 410):
                    with self.lock:
                        saved = self.rows.get(self.key(row["bot"], row["sessionId"], row["requestId"]))
                        if saved is not None:
                            saved["status"] = "unknown"
                            self._save()
                continue
            # Include runs that completed while the phone was away; the caller
            # reads the transcript in the same refresh, so only live ones resume.
            if found["status"] not in TERMINAL:
                results.append(found)
        return results

    def stop(self, bot, session, request):
        with self.lock:
            rid = self.rows.get(self.key(bot, session, request), {}).get("id")
        if not rid:
            raise HermesError(404, "no_run", "No accepted run with this request ID.")
        self.hermes.stop_run(bot, rid)
        with self.lock:
            self.cond.notify_all()
        return self.get(bot, session, request)
