# Run partsmith on your own machine

- **Viewer** — a container on your machine at `http://localhost:8080`: designs, and the agent's
  print requests as cards. "Start print" checks the printer and the file, then starts it on
  Moonraker. The agent can't reach it, so only you start prints.
- **Printer bridge** — run by kennel as the agent's MCP server (`printer`), on the sandbox
  network, with egress only to Moonraker. The agent authenticates with a client certificate.
- **App server** — the agent's questions and design proposals (MCP server `partsmith`, same
  certificate scheme). You answer them in the viewer; only the viewer can reach the side that
  takes answers, so the agent can't answer for you (`docs/decisions/0007`).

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
    - name: partsmith
      remote: "https://<your-PC-LAN-IP>:8766/mcp"
      tls:
        ca: app_ca
        client_cert: app_agent_cert
        client_key: app_agent_key
        server_name: partsmith
      routes:   # make wait-user: long-polls for your answers
        - {path: /agent/inbox, methods: [GET]}
      secrets:
        - {name: app_ca, source_file: ~/.config/kennel/partsmith-app/ca.crt}
        - {name: app_agent_cert, source_file: ~/.config/kennel/partsmith-app/issued/kennel-agent.crt}
        - {name: app_agent_key, source_file: ~/.config/kennel/partsmith-app/issued/kennel-agent.key}

agent:
  env:
    BRIDGE_URL: http://printer:8080   # make publish / make request-print upload via kennel's proxy
```
Use your PC's LAN IP in `remote:`; the proxy checks the name `printer` in the bridge's certificate,
whatever address it connects to. Then on the host: `kennel init`, `kennel up`, `kennel run`.

Later, with a published image (CI, pinned by digest), kennel runs the bridge itself as an image
with `egress:` to Moonraker — then the printer needs no route from your PC at all.

The app server creates its own certificates in `~/.config/kennel/partsmith-app` on its first start
(`docker compose -f deploy/compose.yaml up -d --build` once before `kennel init`, so the files
exist). Only port 8766 is published; never publish 8767.

## 3. Print requests
The agent runs `make request-print NAME=<design>`: the G-code goes to the printer through the
bridge, and a card appears in the viewer. Tick "The bed is clear", then **Start print**.

## 4. Questions and design changes
When a decision is easier with the model in front of you, the agent asks in the viewer instead of
the terminal: **Agent** in the sidebar, and on the project page. Answer with a button or in your
own words. A design change shows the proposed values next to the current ones; **Preview** renders
them on the model, and you approve, reject with a note, or move the sliders and **Send my values**.
From the parameter panel, **Send to agent** passes your slider values along at any time.
