# Agent Hive

Agent Hive is an independent task surface. It does not reuse Hermes groups,
profiles, API keys, connector settings, or Magpie configuration.

## Current MVP

- The phone has a dedicated Agent Hive page for connecting to a Codex desktop Companion, listing existing Codex chats, dispatching a task, and refreshing its result. The phone does not create a desktop chat.
- Companion credentials and Hive task state are stored separately from the Hermes bridge token and Magpie configuration.
- Hermes Workgroups can now include multiple explicitly selected Codex desktop chats together with connected Cue/Muse accounts. Group creation validates those Codex sessions against the desktop Companion; it does not start them. A task is sent only after the user explicitly assigns it to a selected member.
- Codex group task results are correlated with a unique task marker and read back from the selected chat only. Timeouts/ambiguous receipts remain uncertain and are never blindly retried.
- Existing one-chat Workgroups remain supported; migration populates their selected chat in the session-membership table.

Claude Code, Antigravity, and DSH Go are **not yet connected as Workgroups members**. They must each expose a supported desktop adapter before their sessions can be listed or their tasks dispatched. Agent names or models shown in Magpie are not by themselves proof that Hermes can control those sessions. No adapter may change Magpie's login, relay, model, or credential settings.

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
