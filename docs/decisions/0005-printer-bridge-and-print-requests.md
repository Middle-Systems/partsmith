# 0005 — Printer bridge: agent-only, mutual TLS; prints started from the viewer

**Status:** accepted (2026-12-15); revised the same day (the first version also put approvals
and a browser "operator" certificate in the bridge — dropped, see below)

## Context
The agent works in kennel's sandbox, which has no route to the LAN. The printer bridge
(decision 0002) is its one way to Moonraker. The user wants (a) the agent to authenticate to the
bridge with a client certificate and (b) prints to start only from an approval card in the UI.

## Decision
- **The bridge serves the agent only.** HTTPS with mutual TLS: every connection presents a
  client certificate from the bridge's own CA (`npm run pki -w bridge`), and its fingerprint must
  be listed in the bridge's `clients.json` (delete the entry to revoke). Nothing else connects
  to the bridge.
- **What the agent can do there:** Look (status, files, history, camera), Prepare (upload, only
  files that are sliced, within `MAX_NOZZLE_C` / `MAX_BED_C` and free of configuration/firmware
  commands), Stop (pause, cancel, emergency stop — always; answer within seconds, and pause/cancel
  say when Klipper has queued them behind a temperature wait). It cannot start, heat or resume; raw
  G-code, `printer.cfg`, firmware and deletes don't exist in the bridge.
- **Prints are started by the user, from the viewer.** The agent asks with
  `make request-print NAME=<design>`: the G-code is uploaded through the bridge and a request
  (`designs/<name>/out/print-request.json`: printer path, SHA-256, reason) appears as a card.
  "Start print" (with "the bed is clear" ticked) makes the viewer's server check, at that moment,
  that the printer is idle and the file on it has the requested hash and passes the guard, then
  start it on Moonraker. The viewer runs outside the sandbox and the agent can't reach it, so a
  print can only start from the user's click. The viewer only answers to its own host names and
  only accepts JSON from its own page, so other websites can't click either.
- **Never run a viewer with printer access inside the sandbox.** The dev viewer there may only
  point at the fake Moonraker.
- No user accounts: single user. Exposing the viewer beyond `localhost` (phone, tablet) needs a
  login first — later.

## Runtime state
The repo is for the pipeline and the agent's logic, not runtime state. For this proof of concept
the request file lives in `out/` (generated, never committed) and the user's decisions in the
viewer's own state directory (a Docker volume). **Long term, requests, a print queue and print
status belong in a small backend service outside the repo** — the "app server" in
`docs/architecture.md` — which the agent reaches through kennel like the bridge, and the viewer
uses for the cards.

## Why not the first version
It kept pending approvals in the bridge, so the user's click had to reach the bridge, and the
browser then needed its own client certificate (CA import, `.p12`, certificate picker) to prove
it wasn't the agent. That reversed the bridge's direction and added setup the user didn't ask
for; network isolation already separates the agent from the viewer.
