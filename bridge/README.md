# Printer bridge

The agent's only way to the printer: an MCP server next to Moonraker (on the Pi, or on your
machine via [`deploy/`](../deploy/README.md)). Mutual TLS — the agent presents a client
certificate from the bridge's own CA, and `clients.json` lists which certificates are allowed.
Why and how: [decision 0005](../docs/decisions/0005-printer-bridge-and-print-requests.md).

| Tier | Agent can | Rule |
|------|-----------|------|
| Look | `printer_status`, `list_files`, `print_history`, `camera_snapshot` | always |
| Prepare | `PUT /agent/files/<folder>/<name>.gcode` (`make publish` / `make request-print` in bridge mode) | guarded: sliced, within temperature limits, no config/firmware commands |
| Stop | `pause_print`, `cancel_print`, `emergency_stop` | always; answers within seconds (queued during a heat-up wait — emergency stop isn't) |
| Start / heat / resume | — | the user, from the viewer's print-request card |
| Never | raw G-code, `printer.cfg`, firmware, deletes | not implemented |

## Certificates
```sh
export BRIDGE_DIR=/var/lib/print-me-this-bridge     # never inside the workshop repo
npm run pki -w bridge -- init
npm run pki -w bridge -- server printer-pi.local 192.168.1.50   # names the agent connects to
npm run pki -w bridge -- client kennel-agent
npm run pki -w bridge -- list | revoke <name>
```
Give the agent `issued/<name>.{crt,key}` and `ca.crt` (e.g. as kennel secrets), then delete them
from `issued/`.

## Run
`node bridge/src/main.ts` with the certificate files (or `BRIDGE_DIR`), `MOONRAKER_URL`, and the printer's hard limits
`MAX_NOZZLE_C` / `MAX_BED_C` (required). On a Pi: `bridge/print-me-this-bridge.service`. As a
container: `bridge/Dockerfile` (see `deploy/`).

## Dev, without a printer
`npm run dev -w bridge`: a fake Moonraker and the bridge on `https://localhost:8443`, with
certificates in `bridge/dev-data/` (gitignored; inside the repo, so fake printer only).
`BRIDGE_URL=https://localhost:8443 BRIDGE_CERT=bridge/dev-data/issued/dev-agent.crt
BRIDGE_KEY=bridge/dev-data/issued/dev-agent.key BRIDGE_CA=bridge/dev-data/ca.crt make
request-print NAME=tolerance-test` exercises the whole path.

## Connecting the agent
kennel connects the agent to the bridge as the `printer` MCP server; kennel's connector presents
the client certificate (for development the bridge runs as a container on your PC and kennel
connects to it as a remote; later kennel runs the published image itself). Config and setup:
[`deploy/README.md`](../deploy/README.md). Secrets arrive as files: `BRIDGE_TLS_CERT_FILE`,
`BRIDGE_TLS_KEY_FILE`, `BRIDGE_CA_FILE`, `BRIDGE_CLIENTS_FILE`, `MOONRAKER_API_KEY_FILE`. For MCP clients that
can't present a client certificate themselves, `bridge/src/stdio-proxy.ts` is a stdio MCP server
that forwards to the bridge with one (`BRIDGE_URL`, `BRIDGE_CERT`, `BRIDGE_KEY`, `BRIDGE_CA`).
