# Run print-me-this on your own machine

The viewer and the printer bridge as two containers (Docker Desktop), next to kennel:
- **Viewer** — `http://localhost:8080`. Shows designs, and the agent's print requests as cards;
  "Start print" checks the printer and the file, then starts it on Moonraker.
- **Bridge** — the agent's only way to the printer (look, guarded upload, pause/cancel), over
  mutual TLS with the agent's client certificate. kennel connects the agent to it.

The agent can't reach the viewer (kennel isolates the sandbox), so only you can start a print.

> **Keys never go in this repo.** kennel mounts the repo into the agent's sandbox. The bridge's
> CA and keys live in the `bridge-data` Docker volume; the viewer only mounts `designs/`, `lib/`
> and `config/`.

All commands: PowerShell, from the repo root.

## 1. Configure
```powershell
Copy-Item deploy\.env.example deploy\.env
notepad deploy\.env          # MOONRAKER_URL = the address Mainsail uses, port 7125
```

## 2. Bridge certificates (once)
```powershell
function pki { docker compose -f deploy/compose.yaml run --rm --no-deps bridge bridge/src/pki-cli.ts @args }
pki init
pki server localhost 127.0.0.1 host.docker.internal
pki client kennel-agent      # the agent's certificate; kennel passes it to the agent's connection
```

## 3. Start
```powershell
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml ps            # both running
docker compose -f deploy/compose.yaml logs bridge   # "printer bridge ready"
```
Open <http://localhost:8080>: the printer line at the top shows Klipper's state and temperatures.

## 4. Print requests
The agent runs `make request-print NAME=<design>`: the G-code goes to the printer through the
bridge, and a card appears in the viewer. Tick "The bed is clear", then **Start print**.

Stop: `docker compose -f deploy/compose.yaml down` (the volumes keep certificates and state).
