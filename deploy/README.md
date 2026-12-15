# Run print-me-this on your own machine

- **Viewer** — a container on your machine at `http://localhost:8080`: designs, and the agent's
  print requests as cards. "Start print" checks the printer and the file, then starts it on
  Moonraker. The agent can't reach it, so only you start prints.
- **Printer bridge** — run by kennel as the agent's MCP server (`printer`), on the sandbox
  network, with egress only to Moonraker. The agent authenticates with a client certificate.

> **Keys never go in this repo.** kennel mounts the repo into the agent's sandbox. Certificates
> live in `%USERPROFILE%\.config\kennel\print-bridge` and reach the containers as kennel secrets.

All commands: PowerShell, from the repo root.

## 1. Start (and after every update)
```powershell
Copy-Item deploy\.env.example deploy\.env; notepad deploy\.env   # once: Moonraker address + limits
docker compose -f deploy/compose.yaml up -d --build
```
That's the whole routine — it rebuilds and restarts the viewer and the bridge. On the first start
the bridge creates its certificates in `~/.config/kennel/print-bridge` (outside the repo) and keeps
them from then on. Viewer: <http://localhost:8080>. Logs: `docker compose -f deploy/compose.yaml logs bridge`.

(If you ran the bridge by hand earlier, remove that container once: `docker rm -f print-bridge`.)

## 2. kennel (once)
In `.kennel/config.yaml` (kennel's guide: `docs/mcp.md` in the kennel repo). kennel's proxy presents
the agent certificate, verifies the bridge against the CA and checks the name `printer` even when
connecting by IP; the key never reaches Claude.
```yaml
mcp:
  servers:
    - name: printer
      remote: "https://<your-PC-LAN-IP>:8765/mcp"
      tls:
        ca: bridge_ca
        client_cert: bridge_agent_cert
        client_key: bridge_agent_key
        server_name: printer
      routes:   # uploads (make publish / make request-print) besides /mcp
        - {path: /agent/files/, methods: [PUT], max_body: 150m}
      secrets:
        - {name: bridge_ca, source_file: ~/.config/kennel/print-bridge/ca.crt}
        - {name: bridge_agent_cert, source_file: ~/.config/kennel/print-bridge/issued/kennel-agent.crt}
        - {name: bridge_agent_key, source_file: ~/.config/kennel/print-bridge/issued/kennel-agent.key}

agent:
  env:
    BRIDGE_URL: http://printer:8080   # make publish / make request-print upload via kennel's proxy
```
Use your PC's LAN IP in `remote:`; the proxy checks the name `printer` in the bridge's certificate,
whatever address it connects to. Then on the host: `kennel init`, `kennel up`, `kennel run`.

Later, with a published image (CI, pinned by digest), kennel runs the bridge itself as an image
with `egress:` to Moonraker — then the printer needs no route from your PC at all.

## 3. Print requests
The agent runs `make request-print NAME=<design>`: the G-code goes to the printer through the
bridge, and a card appears in the viewer. Tick "The bed is clear", then **Start print**.
