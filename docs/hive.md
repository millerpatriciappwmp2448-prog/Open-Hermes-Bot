# Agent Hive

Agent Hive is an independent task surface. It does not reuse Hermes groups,
profiles, API keys, connector settings, or Magpie configuration.

## Current MVP

- Codex is the first supported member.
- A task is sent to an existing Codex desktop chat through the local
  `companion` service. The companion does not create chats.
- Task state is kept in the app's private data directory. The companion token
  is kept separately from `connection.json` and is never exposed to the
  renderer: macOS uses its own Keychain item; Windows and Linux use Electron
  `safeStorage` encryption in the app's private data directory.
- A timeout or `ambiguous` response is shown as **delivery unknown**. Hive
  never retries that task automatically; refresh the task and confirm delivery
  before sending anything again.

Claude Code, Antigravity, and Hermes are not silently substituted for Codex.
They need their own adapters before they can appear as available Hive members.
Hermes can be made an explicit, opt-in member later without changing the
existing Hermes chat path.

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
