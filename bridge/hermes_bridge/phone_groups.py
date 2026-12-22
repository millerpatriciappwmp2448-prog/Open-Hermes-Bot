"""Persistent directory and outbox for phone-side mixed groups (e.g. Hermes + Muse/Cue).

Phone-side local groups live on the iPhone rather than in bridge/groups.json.
Syncing their non-secret metadata (id, name, member names) here lets Hermes agents
(including background scheduled / daily-news jobs when the phone is locked) look up
every group by name via `list_groups` and deliver messages via `message_group`
without ever asking the user for a room_id.
"""
from __future__ import annotations

import json
import os
import secrets
import threading
import time
from pathlib import Path

from .profiles import BotError

MAX_GROUPS = 80
MAX_OUTBOX = 300
MAX_POST_CHARS = 16000


def _write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{secrets.token_hex(4)}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    tmp.replace(path)


class PhoneGroupsStore:
    def __init__(self, state_dir: Path) -> None:
        self._groups_path = state_dir / "phone-groups.json"
        self._posts_path = state_dir / "phone-group-posts.json"
        self._lock = threading.RLock()
        self._groups: list[dict] | None = None
        self._posts: list[dict] | None = None

    def _load_groups_locked(self) -> list[dict]:
        if self._groups is None:
            try:
                raw = json.loads(self._groups_path.read_text(encoding="utf-8"))
                self._groups = [r for r in raw if isinstance(r, dict) and r.get("id") and r.get("name")] if isinstance(raw, list) else []
            except (OSError, ValueError):
                self._groups = []
        return self._groups

    def _load_posts_locked(self) -> list[dict]:
        if self._posts is None:
            try:
                raw = json.loads(self._posts_path.read_text(encoding="utf-8"))
                self._posts = [r for r in raw if isinstance(r, dict) and r.get("id") and r.get("groupId")] if isinstance(raw, list) else []
            except (OSError, ValueError):
                self._posts = []
        return self._posts

    def sync_groups(self, raw_groups: object) -> list[dict]:
        if not isinstance(raw_groups, list):
            raise BotError(400, "bad_groups", "Provide a list of phone groups.")
        cleaned: list[dict] = []
        seen: set[str] = set()
        now_ms = int(time.time() * 1000)
        for row in raw_groups[:MAX_GROUPS]:
            if not isinstance(row, dict):
                continue
            gid = str(row.get("id") or "").strip()[:140]
            name = str(row.get("name") or "").strip()[:120]
            if not gid or not name or gid in seen:
                continue
            seen.add(gid)
            members = [str(m).strip()[:80] for m in (row.get("members") or []) if str(m).strip()][:30] if isinstance(row.get("members"), list) else []
            cleaned.append({
                "id": gid,
                "name": name,
                "members": members,
                "updatedAt": now_ms,
            })
        with self._lock:
            self._groups = cleaned
            _write_json(self._groups_path, cleaned)
            return list(cleaned)

    def list_groups(self) -> list[dict]:
        with self._lock:
            return [dict(row) for row in self._load_groups_locked()]

    def enqueue_post(self, group_id: str, group_name: str, sender_id: str, sender_name: str, message: str) -> dict:
        body = (message or "").strip()
        if not body or len(body) > MAX_POST_CHARS:
            raise BotError(400, "bad_args", f"Send a group message of 1 to {MAX_POST_CHARS} characters.")
        post = {
            "id": "pgpost_" + secrets.token_hex(8),
            "groupId": str(group_id).strip(),
            "groupName": str(group_name).strip()[:120],
            "senderId": str(sender_id or "default").strip()[:80],
            "senderName": str(sender_name or "Hermes").strip()[:80],
            "message": body,
            "createdAt": int(time.time() * 1000),
            "acked": False,
        }
        with self._lock:
            posts = self._load_posts_locked()
            posts.append(post)
            if len(posts) > MAX_OUTBOX:
                posts = posts[-MAX_OUTBOX:]
                self._posts = posts
            _write_json(self._posts_path, posts)
        return dict(post)

    def pending_posts(self) -> list[dict]:
        with self._lock:
            return [dict(p) for p in self._load_posts_locked() if not p.get("acked")]

    def ack_posts(self, ids: object) -> int:
        if not isinstance(ids, list):
            raise BotError(400, "bad_args", "Provide a list of post ids to acknowledge.")
        id_set = {str(x).strip() for x in ids if str(x).strip()}
        if not id_set:
            return 0
        acked_count = 0
        with self._lock:
            posts = self._load_posts_locked()
            kept: list[dict] = []
            for p in posts:
                if p.get("id") in id_set:
                    acked_count += 1
                    continue
                kept.append(p)
            if acked_count:
                self._posts = kept
                _write_json(self._posts_path, kept)
        return acked_count
