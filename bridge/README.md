# Printer bridge

Runs next to Moonraker (on the Pi) and is the only way the agent reaches the printer. Mutual
TLS: every client has a certificate from the bridge's own CA, and `clients.json` gives each one a
role. The **agent** can look, upload (checked), request prints / preheat / resume, and pause or
cancel at any time. Only the **operator** — you, in the viewer — can approve. Rules and reasons:
[decision 0005](../docs/decisions/0005-printer-bridge-mtls-and-approvals.md).

| Tier | Agent can | Rule |
|------|-----------|------|
| Look | `printer_status`, `list_files`, `print_history`, `camera_snapshot` | always |
| Prepare | `PUT /agent/files/<folder>/<name>.gcode` (`make publish` in bridge mode) | guarded: sliced, within temperature limits, no config/firmware commands |
| Act | `request_print`, `request_preheat`, `request_resume` → `approval_status` | your approval card; re-checked when executed |
| Stop | `pause_print`, `cancel_print` | always, immediately |
| Never | raw G-code, `printer.cfg`, firmware, deletes | not implemented |

## Try it without a printer (dev)

In the sandbox: `npm run dev -w bridge` (fake Moonraker + bridge on `https://localhost:8443`;
first run creates localhost-only certificates in `bridge/dev-data/`), and start the viewer with
`BRIDGE_URL=https://localhost:8443 npm run dev -w viewer`. Publish port 8443: `kennel ports add 8443`.

On Windows (PowerShell, in the repo):
```powershell
# 1. Trust the dev CA. It is name-constrained to localhost/127.0.0.1/::1, so it can't vouch for any other site.
Import-Certificate -FilePath bridge\dev-data\ca.crt -CertStoreLocation Cert:\CurrentUser\Root
# 2. Your operator certificate (password: bridge\dev-data\issued\dev-operator.p12.password.txt)
Import-PfxCertificate -FilePath bridge\dev-data\issued\dev-operator.p12 -CertStoreLocation Cert:\CurrentUser\My -Password (Read-Host -AsSecureString "p12 password")
```
(or double-click the files and pick "Current User".) Restart Chrome/Edge, open
`https://localhost:8443/whoami` once and choose the **dev-operator** certificate, then open the
viewer at `http://localhost:5173`. `npm run dev:request -w bridge` creates a print request to
approve. Firefox keeps its own store: import both under Settings → Certificates.

> Dev mode only: `bridge/dev-data/` is inside the repo, so the agent in the sandbox can read the
> dev operator key. That's acceptable because the dev bridge only ever talks to the fake
> Moonraker. For a real printer use [`deploy/`](../deploy/README.md) (keys in a Docker volume)
> or the Pi setup below — never keys inside the repo.

## On the Pi

```sh
git clone <this repo> print-me-this && cd print-me-this
npm ci -w bridge --omit=dev                      # Node 24+
export BRIDGE_DIR=/var/lib/print-me-this-bridge
# The CA may only vouch for these names: every name/IP/LAN range you'll use to reach the Pi.
npm run pki -w bridge -- init --names printer-pi.local,192.168.1.0/24
npm run pki -w bridge -- server printer-pi.local 192.168.1.50
npm run pki -w bridge -- client kennel-agent --role agent
npm run pki -w bridge -- client jack --role operator     # prints the .p12 password once
```
Hand out `$BRIDGE_DIR/issued/*` (+ `ca.crt`), then delete them there. Keep `pki/ca.key` off the
Pi if you can (copy it somewhere safe and delete it; bring it back only to issue certificates).
Run it with `bridge/print-me-this-bridge.service` (set `MAX_NOZZLE_C` / `MAX_BED_C` to your
printer's hard limits — the bridge won't start without them), then import `ca.crt` and your
`.p12` on each device you approve from, and set `BRIDGE_URL=https://printer-pi.local:8443` and
`VIEWER_ORIGINS` (bridge) to the viewer's address.

`npm run pki -w bridge -- list` shows certificates; `revoke <name>` disables one immediately.

## Connecting the agent

kennel will reach the bridge through an MCP connector (decision 0002; in progress there). Until
then, or outside kennel, Claude Code can launch the stdio proxy, which presents the agent
certificate:
```json
{
  "mcpServers": {
    "printer": {
      "command": "node",
      "args": ["bridge/src/stdio-proxy.ts"],
      "env": {
        "BRIDGE_URL": "https://localhost:8443",
        "BRIDGE_CERT": "bridge/dev-data/issued/dev-agent.crt",
        "BRIDGE_KEY": "bridge/dev-data/issued/dev-agent.key",
        "BRIDGE_CA": "bridge/dev-data/ca.crt"
      }
    }
  }
}
```
Uploads use the same certificate: set `BRIDGE_URL`, `BRIDGE_CERT`, `BRIDGE_KEY`, `BRIDGE_CA` and
`make publish` goes through the bridge.
