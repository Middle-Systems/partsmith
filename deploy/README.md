# Run print-me-this on your own machine

The viewer and the printer bridge as two containers (Docker Desktop), talking to Moonraker on
your printer's Pi over the LAN. The kennel sandbox keeps working alongside (different ports).

> **Keys never go in this repo.** kennel mounts the repo into the agent's sandbox; a key or
> operator certificate in here would let the agent approve its own prints. Bridge state lives
> in the `bridge-data` Docker volume; copy your certificate to a folder *outside* the repo.

All commands: PowerShell, from the repo root.

## 1. Configure
```powershell
Copy-Item deploy\.env.example deploy\.env
notepad deploy\.env          # MOONRAKER_URL = the address Mainsail uses, port 7125
```

## 2. Certificates (once)
```powershell
function pki { docker compose -f deploy/compose.yaml run --rm --no-deps bridge bridge/src/pki-cli.ts @args }
# The CA can only ever vouch for these names, so trusting it can't be abused for other sites.
pki init --names "localhost,127.0.0.1,::1,host.docker.internal"
pki server localhost 127.0.0.1 ::1 host.docker.internal
pki client jack --role operator      # prints the .p12 password once — keep it for step 4
pki client kennel-agent --role agent
```

## 3. Start
```powershell
docker compose -f deploy/compose.yaml up -d --build
```

## 4. Import your operator certificate (outside the repo)
```powershell
$out = "$HOME\print-me-this-certs"; New-Item -ItemType Directory -Force $out | Out-Null
$me = "jack"
docker compose -f deploy/compose.yaml cp bridge:/data/ca.crt "$out\ca.crt"
docker compose -f deploy/compose.yaml cp "bridge:/data/issued/$me.p12" "$out\$me.p12"
Import-Certificate -FilePath "$out\ca.crt" -CertStoreLocation Cert:\CurrentUser\Root
Import-PfxCertificate -FilePath "$out\$me.p12" -CertStoreLocation Cert:\CurrentUser\My -Password (Read-Host -AsSecureString "p12 password")
Remove-Item "$out\$me.p12"
docker compose -f deploy/compose.yaml exec bridge rm "/data/issued/$me.p12" "/data/issued/$me.key"
```
Restart Edge/Chrome, open <https://localhost:7443/whoami> once and pick your certificate, then
open the viewer at <http://localhost:8080>.

## 5. Check
```powershell
docker compose -f deploy/compose.yaml ps            # both "healthy"/"running"
docker compose -f deploy/compose.yaml logs bridge   # "printer bridge ready"
```
The printer line at the top of the viewer shows Klipper's state and temperatures from your
printer. Stop: `docker compose -f deploy/compose.yaml down` (the volume keeps certificates).
