# 0007 — App server: the agent asks, the user answers in the viewer

**Status:** accepted (2026-12-16)

## Context
The user wants a two-way channel in the viewer: the agent asks questions and proposes design
changes, the user answers there, with the model in front of them. Until now everything went one
way: the agent wrote files into the repo (`out/print-request.json`), the viewer read them through
a read-only mount, and the user's decisions stayed in the viewer's own state, where the agent
can't see them.

A shortcut was considered and vetoed: let the viewer write answers into a folder in the repo for
the agent to read. The agent can write that folder too, so it could forge an "approval". Whatever
the stakes of a single answer, a channel where the user's word can be faked is not one partsmith
ships.

## Decision
- **A separate service, the app server** (`app-server/`, the "app server" in
  `docs/architecture.md` and decision 0005's "Runtime state"). Not the bridge, which is the
  printer's and may run on a Pi; not the viewer, which starts prints and must stay out of the
  agent's reach.
- **Two listeners, one store.**
  - *Agent listener* — HTTPS with mutual TLS, the bridge's scheme (`packages/agent-auth`: own CA,
    `clients.json` allowlist, audit log). kennel's proxy reaches it as the MCP server
    `partsmith`. Tools: `ask_user`, `propose_change`, `check_inbox`, `cancel_ask` (and, since
    decision 0008, `send_message`); plus
    `GET /agent/inbox` (long-poll) for `make wait-user`.
  - *User listener* — plain HTTP for the viewer's server, published nowhere. It is the only way to
    answer or send a note. It turns away browsers (`Origin` / `Sec-Fetch-Site`) and non-JSON
    bodies; the page goes through the viewer's server like every other action, behind the
    viewer's host and origin checks.
- **An answer can only come from the user**: the agent has no route to the user listener, and the
  agent listener has no answer route. Tests check both.
- **Waking the agent.** Claude Code acts only when the user types or a background command ends.
  The tools return at once; the agent runs `make wait-user` in the background, which long-polls
  the inbox and exits when an answer or note arrives.
- **Proposals stay previews.** A proposal is parameter values; the viewer renders them with its
  existing customizer renderer, only for parameters the model declares. `model.scad` changes only
  when the agent edits it after approval, as before.
- **Agent text is untrusted display text.** Shown as plain text (no markdown, no HTML); control
  characters and bidi overrides are rejected; sizes are capped; at most 10 asks open at once.
- **State** lives in the app server's data directory (`state.json`, `audit.jsonl`), outside the
  repo, next to its certificates.

## Development
`npm run dev -w app-server` runs both listeners in the sandbox with dev certificates; a dev viewer
uses it with `APP_SERVER_URL=http://127.0.0.1:8767`, and `npm run agent -w app-server -- <tool>`
plays the agent. There the agent and the user listener share a machine — fine for developing
partsmith, never how it is deployed (same rule as the bridge's fake Moonraker).

## Later
The print queue and its decisions can move from the viewer into the app server (decision 0005's
"long term"); the viewer's chat slot (decision 0006) can be filled from the same store.
