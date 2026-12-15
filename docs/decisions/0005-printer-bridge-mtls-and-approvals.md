# 0005 — Printer bridge: mutual TLS identities and approval cards

**Status:** accepted (2026-12-15)

## Context
The printer bridge (0002) runs on the Pi next to Moonraker and is reachable on the LAN. It must
let the agent look, upload and request prints, while only the user can approve anything that
heats or moves the printer. A shared bearer token can't tell those apart: whoever holds it can do
everything, and in the dev setup the viewer runs inside the agent's own sandbox, so an approve
button on the viewer's server would be reachable by the agent.

## Decision
- **Mutual TLS only.** The bridge serves HTTPS and requires a client certificate on every
  connection, signed by the bridge's own private CA (`npm run pki -w bridge`). No passwords or
  tokens.
- **Identity = certificate fingerprint**, looked up in the bridge's `clients.json` allowlist,
  which records the name and **role** of each issued certificate. Removing an entry revokes it
  immediately (the file is re-read on change); the CA signature alone grants nothing.
- **Roles:**
  | Role | Can |
  |------|-----|
  | `agent` | MCP tools: Look, Prepare (upload), request Act, Stop |
  | `operator` | list approvals, approve / deny, status — the approval card |
  The agent's certificate goes to the agent (a kennel secret); the operator's certificate is
  imported into the user's browser (PKCS#12) and never placed where the agent can read it.
- **Approval cards.** Act requests (start print, preheat, resume) create a pending approval with
  evidence (file, thumbnail, time, filament, temperatures, guard results). The viewer shows it;
  the browser talks to the bridge directly with the operator certificate, so the viewer's own
  server can't approve anything. Approving a print requires ticking "bed is clear". Approvals are
  single-use, expire after 10 minutes, and are re-checked when executed (printer idle, file
  unchanged — same SHA-256 — and within temperature limits).
- **Tiers** as in `docs/architecture.md`: Look always; Prepare logged; Act by approval; Stop
  (pause, cancel) always, never waits for a human; Never (raw G-code, `printer.cfg`, firmware,
  deletes, over-limit temperatures) is not exposed at all.
- **Limits enforced in the bridge**, independently of the slicer guard: every M104/M109/M140/M190
  in a file is checked against `MAX_NOZZLE_C` / `MAX_BED_C` before a print is requested and again
  before it starts.
- Every tool call and decision goes to an append-only audit log.

## Consequences
- One-time setup: create the CA, a server certificate for the Pi's name/IP, an agent and an
  operator certificate; import the operator `.p12` and trust the CA in the browser.
- Uploads can't go through MCP tool arguments (the model can't emit a multi-MB file), so the
  bridge also takes `PUT /agent/files/<path>` with the agent certificate (curl / scripts).
- Losing the CA key means re-issuing everything; keep `pki/ca.key` off the Pi if you can.
