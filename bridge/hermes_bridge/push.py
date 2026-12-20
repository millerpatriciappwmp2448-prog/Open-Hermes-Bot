"""Optional offline push relay (Bark / ntfy / Webhook) for completed Hermes runs."""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from . import prefs
from .config import Config


def _clean_url(value: object) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    return raw


def send_push(relay: dict, title: str, body: str, meta: dict | None = None) -> dict:
    url = _clean_url(relay.get("url"))
    if not url:
        return {"ok": False, "error": "Push relay URL is missing or invalid."}
    kind = str(relay.get("kind") or "bark").strip().lower()
    clean_title = (title or "Hermes Bot").strip()[:100]
    clean_body = " ".join((body or "").split()).strip()[:360] or "Task completed."
    headers = {"User-Agent": "HermesBridge/1.0"}

    if kind == "ntfy":
        data = clean_body.encode("utf-8")
        headers["Title"] = clean_title.encode("latin-1", "ignore").decode("latin-1") or "Hermes Bot"
        headers["Content-Type"] = "text/plain; charset=utf-8"
        target_url = url
    elif kind == "webhook":
        payload = {
            "title": clean_title,
            "body": clean_body,
            "timestamp": int(time.time()),
            **(meta or {}),
        }
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
        target_url = url
    else:
        # Bark (https://api.day.app/<device_key>/ or self-hosted Bark server)
        payload = {
            "title": clean_title,
            "body": clean_body,
            "group": str(relay.get("group") or "Hermes Bot"),
        }
        if relay.get("sound"):
            payload["sound"] = str(relay.get("sound"))
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
        target_url = url

    token = str(relay.get("token") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    request = urllib.request.Request(target_url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=8.0) as response:
            status = getattr(response, "status", 200)
            return {"ok": 200 <= status < 300, "status": status}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "status": exc.code, "error": f"HTTP {exc.code}"}
    except (OSError, urllib.error.URLError) as exc:
        return {"ok": False, "error": str(exc)}


def notify_turn_completed(
    config: Config,
    bot_id: str,
    session_id: str,
    status: str,
    text: str,
    error: str = "",
) -> None:
    try:
        saved = prefs.read(config)
    except Exception:  # noqa: BLE001
        return
    relay = saved.get("mobilePushRelay")
    if not isinstance(relay, dict) or relay.get("enabled") is not True:
        return
    if not _clean_url(relay.get("url")):
        return
    # Respect the individual bot's notification switch synced in mobileChatPreferences.
    chats = saved.get("mobileChatPreferences")
    if isinstance(chats, dict):
        bot_prefs = chats.get(bot_id)
        if not isinstance(bot_prefs, dict) and bot_id == "hermes":
            bot_prefs = chats.get("default")
        if isinstance(bot_prefs, dict) and bot_prefs.get("notifications") is False:
            return
    title = f"{bot_id} · {'回复失败' if status == 'failed' else '新回复'}"
    body = error if status == "failed" and error else (text or "任务已完成")

    def _deliver():
        send_push(relay, title, body, {"bot": bot_id, "sessionId": session_id, "status": status})

    threading.Thread(target=_deliver, daemon=True).start()
