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

## 2. Bridge image and certificates (once)
```powershell
docker build -f bridge/Dockerfile -t ghcr.io/middlesystems/print-bridge:0.1 .
$d = "$HOME\.config\kennel\print-bridge"; New-Item -ItemType Directory -Force $d | Out-Null
function pki { docker run --rm -v "${d}:/data" ghcr.io/middlesystems/print-bridge:0.1 bridge/src/pki-cli.ts @args }
pki init
pki server printer             # the name the agent connects to
pki client kennel-agent        # the agent's certificate
```
kennel pins images by digest: push the image (`docker push ...`) and use the digest it prints.

## 3. kennel (`.kennel/config.yaml`)
The printer bridge, and the agent's certificate. Secret files reach the containers read-only;
`path_env` tells the program where.
```yaml
mcp_servers:            # (as named in kennel's docs)
  - name: printer
    image: "ghcr.io/middlesystems/print-bridge:0.1@sha256:<digest>"
    port: 8765
    path: /mcp
    env:
      MOONRAKER_URL: "http://moonraker:7125"
      MAX_NOZZLE_C: "240"   # examples/printers/ender3pro.md
      MAX_BED_C: "110"
    egress:
      - {name: moonraker, target: "192.168.1.245:7125", note: "Moonraker API"}
    secrets:
      - {name: bridge_cert,    source_file: ~/.config/kennel/print-bridge/server.crt,   path_env: BRIDGE_TLS_CERT_FILE}
      - {name: bridge_key,     source_file: ~/.config/kennel/print-bridge/server.key,   path_env: BRIDGE_TLS_KEY_FILE}
      - {name: bridge_ca,      source_file: ~/.config/kennel/print-bridge/ca.crt,       path_env: BRIDGE_CA_FILE}
      - {name: bridge_clients, source_file: ~/.config/kennel/print-bridge/clients.json, path_env: BRIDGE_CLIENTS_FILE}
      # only if Moonraker needs an API key:
      # - {name: moonraker_api_key, source_file: ~/.config/kennel/moonraker_api_key, path_env: MOONRAKER_API_KEY_FILE}

agent:
  env:
    # Claude Code presents this certificate to MCP servers that ask for one, and trusts the CA.
    CLAUDE_CODE_CLIENT_CERT: /run/secrets/bridge_agent_cert
    CLAUDE_CODE_CLIENT_KEY: /run/secrets/bridge_agent_key
    NODE_EXTRA_CA_CERTS: /run/secrets/bridge_ca
    # make publish / make request-print upload through the bridge with the same certificate
    BRIDGE_URL: https://printer:8765
    BRIDGE_CERT: /run/secrets/bridge_agent_cert
    BRIDGE_KEY: /run/secrets/bridge_agent_key
    BRIDGE_CA: /run/secrets/bridge_ca

secrets:
  - {name: bridge_agent_cert, source_file: ~/.config/kennel/print-bridge/issued/kennel-agent.crt}
  - {name: bridge_agent_key,  source_file: ~/.config/kennel/print-bridge/issued/kennel-agent.key}
  - {name: bridge_ca,         source_file: ~/.config/kennel/print-bridge/ca.crt}
```
Assumptions to check against kennel: the MCP server is reachable as `https://printer:8765/mcp`
(TLS, host name = `name`) and exempt from the gateway proxy; `agent.env` accepts the
`CLAUDE_CODE_CLIENT_*` and `NODE_EXTRA_CA_CERTS` variables. Then `kennel prepare` and restart.

## 4. Print requests
The agent runs `make request-print NAME=<design>`: the G-code goes to the printer through the
bridge, and a card appears in the viewer. Tick "The bed is clear", then **Start print**.
