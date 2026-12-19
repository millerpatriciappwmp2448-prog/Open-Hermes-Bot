# Agent Hive

Agent Hive is an independent task surface. It does not reuse Hermes groups,
profiles, API keys, connector settings, or Magpie configuration.

## Current implementation status

### Implemented (single-host Companion + mobile Hive)

- **Multi-agent local Companion adapters** (`companion/localAgents.cjs`, `companion/server.cjs`):
  - **Codex**: Connects to Codex Desktop when its local pipe is online, and automatically falls back to reading `~/.codex/sessions` (excluding internal subagent child rollouts) and executing `codex exec` / `codex exec resume` when the desktop pipe is offline or when stricter sandbox flags (`plan` / `ask`) are requested.
  - **Claude Code**: Lists local `~/.claude/projects` sessions with file Diffs and executes `claude --print --resume` in the session's original working directory with CLI permission flags (`acceptEdits`, `bypassPermissions`, `plan`).
  - **DSH (DeepSeek Harness)**: Lists local `~/.dsh/sessions` (`.jsonl.zstd`) sessions with file Diffs and resumes in-place via `dsh --profile headless --session-id` with `--permission-mode` and `--approval-policy`.
  - **Antigravity**: Reads local transcripts and file Diffs; when `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are configured, initiates conversations via `ConversationService/CreateConversation` (carrying recent context forward when continuing an existing chat, because the upstream service does not expose an in-place append RPC).
- **Single-host Hive Rooms & Workspaces** (`companion/hiveRooms.cjs`, `companion/workspaces.cjs`):
  - Supports **分工做 (`collaborate`)** (leader task splitting, bounded `@teammate` peer relay, auto final review) and **各想各的 (`each`)** (blind independent task execution written to the RoomBoard with one unified synthesis posted to chat once all members settle).
  - Supports per-seat serial queueing, session persistence, real PC directory browsing, `叫别的 Agent 看看` (independent second look), and 20s async `/agent/job` handoff to avoid Cloudflare 100s proxy timeouts.
- **Strict isolation**: Companion credentials and Hive room state stay completely separate from Hermes bridge tokens, profiles, connectors, and Magpie settings. No adapter modifies Magpie's login, relay, model, or credential configuration.

### Not yet implemented (explicit boundaries)

- **Hermes Workgroups (multi-provider cloud/local bridge)**: Claude Code, Antigravity, and DSH are connected through the local Companion Hive surface, **not yet as Hermes Bridge Workgroups members** (`bridge/hermes_bridge/workgroup_adapters.py` still implements `CodexWorkgroupAdapter` first).
- **Cross-host Hive protocol & native MCP peer tools**: Multi-host `RoomLog` replication, WebSocket push, binary attachment transfer across hosts, and injecting `peers` MCP tools (`send`/`wait`/`read`/`work`) directly into running agent processes are not yet implemented.
- **Desktop Codex remote cancellation & pre-execution approval hooks**: The Codex Desktop pipe exposes only `list_threads`, `read_thread`, and `send_message_to_thread` (no remote cancel or live approval gate). "全部停下" aborts all local CLI processes and stops room polling, and explicitly notifies the user if a Codex Desktop turn was in flight. Permission modes (`plan` / `ask`) are enforced via CLI flags (`codex exec -c sandbox_mode=...`, `claude --permission-mode`, `dsh --permission-mode`), whereas text-detected "等你决定" cards remain best-effort rather than a kernel/IPC pre-execution firewall.

## Shared adapter contract

`mobile/src/agentHiveContract.ts` defines the client-side session, capability, delivery, and observation contract, and `bridge/hermes_bridge/workgroup_adapters.py` mirrors it on the bridge side with `CodexWorkgroupAdapter` as the first concrete adapter. Future adapters must report unsupported capabilities explicitly; a missing cancellation or approval endpoint must never be presented as available.


## Connection modes

### Same machine

Run the Codex companion on its default loopback address and enter:

```text
http://127.0.0.1:8770
```

The companion remains bound to loopback.

### Another device on the tailnet

Use an existing, dedicated Tailscale Serve route to privately proxy the
loopback companion. Check the existing Serve configuration first; do not run a
command that replaces the Hermes Bridge or Magpie route:

```bash
tailscale serve status
```

Configure the separate route outside Hive, then enter its resulting
`https://<machine>.<tailnet>.ts.net` address in Hive. Hive
accepts only this HTTPS `*.ts.net` form for remote connections. It does not
enable Serve, Funnel, change routes, or open a public listener itself.
Only enter a hostname belonging to your own tailnet. The hostname check is a
format check, not proof that the endpoint is yours; Tailscale ACLs and Serve
configuration remain the trust boundary.

### iPhone

The mobile app has an independent **蜂巢** entry in Settings and a shortcut on
the chat list. It accepts only the dedicated Tailscale HTTPS address; an iPhone
cannot use the desktop-only `127.0.0.1` address. The Companion token is stored
in the iOS Keychain through SecureStore. Tasks and their delivery state are
stored in the app's private document directory. This path does not reuse the
Hermes bridge token, Hermes Workgroups, Cue/Muse proxy switch, connectors, or
Magpie settings.

## One link per agent?

The transport can be shared, but each agent type needs an adapter that knows
how to list its sessions, send a task, read progress, and report unsupported
approval or cancellation capabilities. Therefore the long-term design is one
adapter per agent, behind one Hive page—not one public port or one model API
call per agent.
