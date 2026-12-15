# Run print-me-this on your own machine

- **Viewer** — a container on your machine at `http://localhost:8080`: designs, and the agent's
  print requests as cards. "Start print" checks the printer and the file, then starts it on
  Moonraker. The agent can't reach it, so only you start prints.
- **Printer bridge** — run by kennel as the agent's MCP server (`printer`), on the sandbox
  network, with egress only to Moonraker. The agent authenticates with a client certificate.

> **Keys never go in this repo.** kennel mounts the repo into the agent's sandbox. Certificates
> live in `%USERPROFILE%\.config\kennel\print-bridge` and reach the containers as kennel secrets.

All commands: PowerShell, from the repo root.

## 1. Viewer
```powershell
Copy-Item deploy\.env.example deploy\.env; notepad deploy\.env   # Moonraker address + limits
docker compose -f deploy/compose.yaml up -d --build
```
Open <http://localhost:8080>: the printer line at the top shows Klipper's state.

## 2. Bridge certificates (once)
The bridge only accepts connections that present a client certificate from its own CA; kennel's
connector presents it on the agent's behalf.
```powershell
docker build -f bridge/Dockerfile -t print-bridge:dev .
$d = "$HOME\.config\kennel\print-bridge"; New-Item -ItemType Directory -Force $d | Out-Null
function pki { docker run --rm -v "${d}:/data" print-bridge:dev bridge/src/pki-cli.ts @args }
pki init
pki server printer <your-PC-LAN-IP>    # every name/IP the connector may use to reach the bridge
pki client kennel-agent                # the certificate kennel's connector presents
```

## 3. Bridge (development: a container on your PC, kennel connects to it as a remote)
```powershell
docker run -d --name print-bridge --restart unless-stopped -p 8765:8765 -v "${d}:/certs:ro" `
  -e MOONRAKER_URL=http://192.168.1.245:7125 -e MAX_NOZZLE_C=240 -e MAX_BED_C=110 `
  -e BRIDGE_TLS_CERT_FILE=/certs/server.crt -e BRIDGE_TLS_KEY_FILE=/certs/server.key `
  -e BRIDGE_CA_FILE=/certs/ca.crt -e BRIDGE_CLIENTS_FILE=/certs/clients.json `
  print-bridge:dev
docker logs print-bridge      # "printer bridge ready"
```
New build: `docker build ...` again, `docker rm -f print-bridge`, then the `docker run` again.
Port 8765 is open to your LAN; that's fine because every connection needs the client certificate.

In `.kennel/config.yaml`, the `printer` MCP server is a remote at
`https://<your-PC-LAN-IP>:8765/mcp`; kennel's connector presents
`issued/kennel-agent.crt` + `.key` and verifies the bridge with `ca.crt` (server name
`printer`) — the exact `tls` keys are kennel's. The agent needs one variable so uploads go through
the connector too:
```yaml
agent:
  env:
    BRIDGE_URL: http://printer:8080   # make publish / make request-print, via kennel's connector
```
Then on the host: `kennel init`, `kennel up`, `kennel run`.

Later, with a published image (CI, pinned by digest), kennel runs the bridge itself as an image
with `egress:` to Moonraker — then the printer needs no route from your PC at all.

## 4. Print requests
The agent runs `make request-print NAME=<design>`: the G-code goes to the printer through the
bridge, and a card appears in the viewer. Tick "The bed is clear", then **Start print**.
