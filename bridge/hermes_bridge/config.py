"""Where the bridge lives, and where Hermes lives.

The bridge is a small process that sits next to Hermes and answers the phone.
It owns nothing: the conversations, the bots and the preferences stay in
`~/.hermes`. What it does own is the list of devices allowed to call it, which
lives in its own state directory.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field, replace
from pathlib import Path


def _hermes_home() -> Path:
    return Path(os.path.expanduser(os.environ.get("HERMES_HOME") or "~/.hermes"))


def _state_dir() -> Path:
    return Path(
        os.path.expanduser(os.environ.get("HERMES_BRIDGE_HOME") or "~/.hermes-bridge")
    )


@dataclass(frozen=True)
class Config:
    """Everything the bridge needs to know about the machine it runs on."""

    host: str = "127.0.0.1"
    port: int = 8765
    # The Hermes API server, as the desktop app addresses it: the gateway on
    # loopback, one profile per bot under /p/<name>.
    hermes_url: str = "http://127.0.0.1:8642"
    hermes_home: Path = field(default_factory=_hermes_home)
    state_dir: Path = field(default_factory=_state_dir)
    # A recorded voice note and an attached file are the same order of size:
    # a few megabytes, never a video.
    max_upload_bytes: int = 25 * 1024 * 1024
    # A pairing code is short-lived: it is printed, typed, and forgotten.
    pairing_ttl: int = 20 * 60
    request_timeout: float = 30.0
    # Silence is the signal: a turn whose upstream says nothing for this long
    # is treated as dead, and the phone is told rather than left waiting.
    turn_silence: float = 90.0
    turn_limit: float = 10 * 60.0
    connector_origin: str = ''

    @property
    def config_path(self) -> Path:
        return self.state_dir / "config.json"

    @property
    def devices_path(self) -> Path:
        return self.state_dir / "devices.json"

    @property
    def pairing_path(self) -> Path:
        return self.state_dir / "pairing.json"

    @property
    def profiles_dir(self) -> Path:
        return self.hermes_home / "profiles"

    @property
    def attachments_dir(self) -> Path:
        return self.hermes_home / "attachments"

    def profile_dir(self, profile: str) -> Path:
        """`default` is not a directory: the primary profile is the home."""
        return self.hermes_home if profile == "default" else self.profiles_dir / profile

    def profile_env(self, profile: str) -> Path:
        return self.profile_dir(profile) / ".env"


def load(path: Path | None = None) -> Config:
    """Read `config.json` when it exists, then let the environment win.

    Every field can be overridden by an environment variable, which is how the
    tests run a bridge against a temporary Hermes home.
    """

    config = Config()
    connector_origin = ''
    candidates = [path] if path else [config.config_path]
    for candidate in candidates:
        try:
            raw = json.loads(candidate.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(raw, dict):
            continue
        connector_origin = raw.get('connector_origin', '')
        known = {
            key: raw[key]
            for key in (
                "host",
                "port",
                "hermes_url",
                "max_upload_bytes",
                "pairing_ttl",
                "request_timeout",
                "turn_silence",
                "turn_limit",
            )
            if key in raw
        }
        for int_key in ("port", "max_upload_bytes", "pairing_ttl"):
            if int_key in known:
                try:
                    parsed = int(known[int_key])
                    if parsed <= 0:
                        known.pop(int_key)
                    else:
                        known[int_key] = parsed
                except (TypeError, ValueError):
                    known.pop(int_key)
        for float_key in ("request_timeout", "turn_silence", "turn_limit"):
            if float_key in known:
                try:
                    parsed_f = float(known[float_key])
                    if parsed_f <= 0:
                        known.pop(float_key)
                    else:
                        known[float_key] = parsed_f
                except (TypeError, ValueError):
                    known.pop(float_key)
        if isinstance(raw.get("hermes_home"), str) and raw["hermes_home"]:
            known["hermes_home"] = Path(os.path.expanduser(raw["hermes_home"]))
        config = replace(config, **known)
        break

    host = os.environ.get("HERMES_BRIDGE_HOST")
    port = os.environ.get("HERMES_BRIDGE_PORT")
    hermes_url = os.environ.get("HERMES_BRIDGE_HERMES_URL")
    if host:
        config = replace(config, host=host)
    if port:
        try:
            config = replace(config, port=int(port))
        except ValueError:
            pass
    if hermes_url:
        config = replace(config, hermes_url=hermes_url)
    for env_name, field_name in (
        ("HERMES_BRIDGE_MAX_UPLOAD_BYTES", "max_upload_bytes"),
        ("HERMES_BRIDGE_PAIRING_TTL", "pairing_ttl"),
    ):
        raw_env = os.environ.get(env_name)
        if raw_env:
            try:
                parsed = int(raw_env)
                if parsed > 0:
                    config = replace(config, **{field_name: parsed})
            except ValueError:
                pass
    for env_name, field_name in (
        ("HERMES_BRIDGE_REQUEST_TIMEOUT", "request_timeout"),
        ("HERMES_BRIDGE_TURN_SILENCE", "turn_silence"),
        ("HERMES_BRIDGE_TURN_LIMIT", "turn_limit"),
    ):
        raw_env = os.environ.get(env_name)
        if raw_env:
            try:
                parsed_f = float(raw_env)
                if parsed_f > 0:
                    config = replace(config, **{field_name: parsed_f})
            except ValueError:
                pass
    connector_origin = os.environ.get('HERMES_BRIDGE_CONNECTOR_ORIGIN', connector_origin)
    if connector_origin:
        if not isinstance(connector_origin, str) or not re.fullmatch(r'https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?/?', connector_origin):
            raise ValueError('connector_origin must be an HTTPS origin without credentials, query or path.')
        config = replace(config, connector_origin=connector_origin.rstrip('/'))
    return config


def ensure_state(config: Config) -> None:
    """The state directory holds device tokens: nobody else reads it."""

    config.state_dir.mkdir(parents=True, exist_ok=True)
    try:
        config.state_dir.chmod(0o700)
    except OSError:
        pass
