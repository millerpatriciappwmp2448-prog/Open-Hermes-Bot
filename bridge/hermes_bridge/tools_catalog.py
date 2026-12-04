"""Read and manage per-bot MCP servers, skills, and toolsets for mobile."""
from __future__ import annotations

import os
import re
import threading
from pathlib import Path

import yaml

from . import profiles
from .config import Config
from .profiles import BotError

_lock = threading.RLock()
NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,48}$")
MANAGED_SERVERS = {profiles.AGENT_TOOLS, "codex_supervisor"}


def _read_yaml(path: Path) -> dict:
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError:
        return {}
    try:
        parsed = yaml.safe_load(raw)
    except yaml.YAMLError as exc:
        raise BotError(409, "bad_config", "This agent's config.yaml cannot be read.") from exc
    if parsed is None:
        return {}
    if not isinstance(parsed, dict):
        raise BotError(409, "bad_config", "This agent's config.yaml is not a mapping.")
    return parsed


def _write_yaml(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".bridge-tmp")
    tmp.write_text(yaml.safe_dump(data, allow_unicode=True, sort_keys=False), encoding="utf-8")
    os.replace(tmp, path)


def _skill_summary(skill_dir: Path, scope: str) -> dict | None:
    skill_file = skill_dir / "SKILL.md"
    if not skill_file.is_file():
        return None
    name = skill_dir.name
    description = ""
    try:
        text = skill_file.read_text(encoding="utf-8", errors="ignore")[:4096]
        if text.startswith("---"):
            end = text.find("\n---", 3)
            if end > 0:
                meta = yaml.safe_load(text[3:end])
                if isinstance(meta, dict):
                    if isinstance(meta.get("name"), str) and meta["name"].strip():
                        name = meta["name"].strip()
                    if isinstance(meta.get("description"), str):
                        description = " ".join(meta["description"].split())[:220]
    except (OSError, yaml.YAMLError):
        pass
    return {"id": skill_dir.name, "name": name, "description": description, "scope": scope}


def _discover_skills(config: Config, profile: str) -> list[dict]:
    found: dict[str, dict] = {}
    roots = [
        (config.hermes_home / "skills", "global"),
        (config.profile_dir(profile) / "skills", "profile"),
    ]
    for root, scope in roots:
        if not root.is_dir():
            continue
        try:
            entries = sorted(root.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue
        for entry in entries:
            if not entry.is_dir() or entry.name.startswith("."):
                continue
            item = _skill_summary(entry, scope)
            if item:
                found[item["id"]] = item
    return sorted(found.values(), key=lambda row: row["name"].lower())


def read_bot_tools(config: Config, bot_id: str) -> dict:
    bot = profiles.get_bot(config, bot_id)
    profile = profiles.profile_of(bot["id"])
    path = config.profile_dir(profile) / "config.yaml"
    with _lock:
        data = _read_yaml(path)

    raw_servers = data.get("mcp_servers")
    servers_map = raw_servers if isinstance(raw_servers, dict) else {}
    mcp_servers: list[dict] = []
    for name, entry in servers_map.items():
        if not isinstance(name, str) or not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()
        command = str(entry.get("command") or "").strip()
        args = entry.get("args") if isinstance(entry.get("args"), list) else []
        transport = "http" if url else "stdio"
        target = url if url else " ".join([command, *[str(a) for a in args[:3]]]).strip()
        tools_cfg = entry.get("tools") if isinstance(entry.get("tools"), dict) else {}
        include = tools_cfg.get("include") if isinstance(tools_cfg.get("include"), list) else []
        mcp_servers.append({
            "name": name,
            "enabled": entry.get("disabled") is not True and entry.get("enabled") is not False,
            "transport": transport,
            "target": target[:180],
            "url": url,
            "command": command,
            "args": [str(a) for a in args],
            "managed": name in MANAGED_SERVERS,
            "toolCount": len(include) if include else None,
            "description": str(entry.get("description") or "").strip()[:180],
        })
    mcp_servers.sort(key=lambda row: (row["managed"], row["name"].lower()))

    toolsets_raw = data.get("platform_toolsets")
    api_toolsets = (
        toolsets_raw.get("api_server")
        if isinstance(toolsets_raw, dict) and isinstance(toolsets_raw.get("api_server"), list)
        else []
    )
    return {
        "bot": bot["id"],
        "profile": profile,
        "mcpServers": mcp_servers,
        "skills": _discover_skills(config, profile),
        "toolsets": [str(item) for item in api_toolsets if isinstance(item, str)],
    }


def upsert_mcp_server(config: Config, bot_id: str, name: str, spec: dict) -> dict:
    clean_name = (name or "").strip()
    if not NAME_RE.match(clean_name):
        raise BotError(400, "bad_mcp_name", "MCP server name must be 1-48 letters, digits, _ or -.")
    if clean_name in MANAGED_SERVERS:
        raise BotError(403, "managed_mcp", "Bridge-managed MCP servers are controlled by permissions.")
    bot = profiles.get_bot(config, bot_id)
    profile = profiles.profile_of(bot["id"])
    path = config.profile_dir(profile) / "config.yaml"
    with _lock:
        data = _read_yaml(path)
        servers = data.get("mcp_servers")
        servers = dict(servers) if isinstance(servers, dict) else {}
        existing = servers.get(clean_name)
        entry = dict(existing) if isinstance(existing, dict) else {}

        if "url" in spec:
            url = str(spec.get("url") or "").strip()
            if url:
                if not url.startswith(("http://", "https://")):
                    raise BotError(400, "bad_mcp_url", "MCP server URL must start with http:// or https://.")
                entry["url"] = url
                entry.pop("command", None)
                entry.pop("args", None)
        if "command" in spec:
            command = str(spec.get("command") or "").strip()
            if command:
                entry["command"] = command
                entry.pop("url", None)
                raw_args = spec.get("args")
                if isinstance(raw_args, list):
                    entry["args"] = [str(a) for a in raw_args if str(a).strip()]
        if "description" in spec:
            desc = str(spec.get("description") or "").strip()[:180]
            if desc:
                entry["description"] = desc
            else:
                entry.pop("description", None)
        if "enabled" in spec:
            enabled = bool(spec.get("enabled"))
            if enabled:
                entry.pop("disabled", None)
                entry["enabled"] = True
            else:
                entry["disabled"] = True
                entry["enabled"] = False

        if not entry.get("url") and not entry.get("command"):
            raise BotError(400, "bad_mcp_spec", "Provide either an MCP url or command.")

        servers[clean_name] = entry
        data["mcp_servers"] = servers
        _write_yaml(path, data)
    return read_bot_tools(config, bot["id"])


def delete_mcp_server(config: Config, bot_id: str, name: str) -> dict:
    clean_name = (name or "").strip()
    if clean_name in MANAGED_SERVERS:
        raise BotError(403, "managed_mcp", "Bridge-managed MCP servers cannot be deleted.")
    bot = profiles.get_bot(config, bot_id)
    profile = profiles.profile_of(bot["id"])
    path = config.profile_dir(profile) / "config.yaml"
    with _lock:
        data = _read_yaml(path)
        servers = data.get("mcp_servers")
        if isinstance(servers, dict) and clean_name in servers:
            servers = dict(servers)
            servers.pop(clean_name, None)
            if servers:
                data["mcp_servers"] = servers
            else:
                data.pop("mcp_servers", None)
            _write_yaml(path, data)
    return read_bot_tools(config, bot["id"])
