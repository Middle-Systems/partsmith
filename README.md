<div align="center">

# partsmith

**Describe a part. Get it printed.**

An AI fabrication agent for your home 3D printer: it designs the part, checks it, slices it and
queues it for you to print, while you watch every step.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
![Status: early](https://img.shields.io/badge/status-early-orange.svg)
![Klipper + Moonraker](https://img.shields.io/badge/printer-Klipper%20%2B%20Moonraker-informational.svg)

[A look around](#a-look-around) · [Why](#why-partsmith) · [Quick start](#quick-start) ·
[How it works](#how-it-works) · [Safety](#safety) · [Roadmap](#roadmap) ·
[Development](#development) · [Docs](docs/)

</div>

---

> "I need a wall hook for my headphones that fits a 19 mm slatwall slot."

partsmith turns a request like that into a parametric OpenSCAD model, renders and checks it,
slices it for your printer and material, and sends you a print request. You review the model in
the app, check that the bed is clear and press **Start print**.

<p align="center">
  <img src="docs/images/design-preview.png" width="900"
       alt="A cookie-cutter project in the partsmith app: the 3D model previewing the agent's proposed design change, which waits beside it for you to approve or reject">
</p>

## Features

- **Designs from a description.** The agent writes a spec first, asks about anything that
  changes the geometry, then builds a parametric model with named dimensions and built-in checks.
- **Watch it work, live.** The app shows each project's 3D model, its spec and a layer-by-layer
  G-code preview as the agent produces them.
- **Tweak with sliders.** Every model parameter becomes a slider; changes re-render in seconds
  without touching the agent's files.
- **Prints for FDM.** Orientation, supports kept off functional surfaces, and fits calibrated for
  your printer and filament with built-in test prints.
- **Answers in the app.** When a decision is easier with the model in view, the agent asks there:
  pick an option or write your own, or preview a proposed change on the model before approving it.
- **You stay in control.** The agent can upload and request a print; only you can start one. A
  print queue and an active-print page with pause, cancel and emergency stop.
- **Runs at home.** Everything runs on your machine next to your printer. Nothing is hosted.

## A look around

<table>
  <tr>
    <td width="50%"><img src="docs/images/home.png"
      alt="The workbench: recent projects with print time and filament, and what's waiting for you"></td>
    <td width="50%"><img src="docs/images/design-params.png"
      alt="A project's parameters as sliders next to the 3D model"></td>
  </tr>
  <tr>
    <td><b>Your workbench.</b> Every project the agent is working on, and what's waiting for you.</td>
    <td><b>Sliders for every dimension.</b> Try a value and see the model re-render.</td>
  </tr>
  <tr>
    <td><img src="docs/images/layers.png"
      alt="Layer-by-layer G-code preview with supports, perimeters and infill in colour"></td>
    <td><img src="docs/images/queue.png"
      alt="The print queue with two print requests from the agent, each with time, filament and temperatures"></td>
  </tr>
  <tr>
    <td><b>Check the slice.</b> Step through the G-code layer by layer and see where supports land.</td>
    <td><b>You press start.</b> The agent's print requests wait in the queue until you accept them.</td>
  </tr>
</table>

## Why partsmith

A 3D printer can make almost anything, but most useful parts (a bracket, an adapter, a
replacement clip) need CAD first, and that's where most ideas stop. AI agents can now write
parametric CAD, but an agent alone is a black box, and an agent that can heat a printer needs
limits it can't talk its way around.

partsmith keeps the agent's work visible and puts the printer behind rules enforced in code:
- **See everything.** Every spec, model, render and slice shows up in the app as it happens.
- **Measure, don't guess.** The agent asks for caliper measurements and prints cheap test coupons
  before a full part.
- **You press start.** The agent prepares and requests; a person decides.

## Quick start

**You need:** Docker, a Klipper printer with Moonraker, and
[Claude Code](https://claude.com/claude-code) running in a kennel sandbox.

**1. Start partsmith.** In PowerShell, from the repo root:

```powershell
Copy-Item deploy\.env.example deploy\.env; notepad deploy\.env   # once: Moonraker address + printer limits
docker compose -f deploy/compose.yaml up -d --build
```

**2. Open <http://localhost:8080>.**

That one command starts the app and the printer bridge. Run it again after every update.

**3. Connect the agent (once).** Add the `printer` MCP server to `.kennel/config.yaml` and start
kennel. The snippet is in [`deploy/README.md`](deploy/README.md#2-kennel-once).

**4. Calibrate (once).** Print `calibration/first-layer-test` and `calibration/tolerance-test`, then put
your results in `config/slicer/default.ini` and `lib/common.scad`. The defaults are for the
reference Ender 3 Pro ([`examples/printers/ender3pro.md`](examples/printers/ender3pro.md)).

**5. Ask Claude Code for a part.**

## How it works

```
you ──► Claude Code (in kennel) ──► designs/<name>/  ──► app (your machine) ──► you click "Start print"
             │                       spec, model,          projects, queue,              │
             │                       STL, G-code           active print                  ▼
             └──── printer MCP ────► printer bridge ─────────────────────────────────► Moonraker
                   (look, upload, pause/cancel — never start or heat)
```

| Component | What it does |
|-----------|--------------|
| **Agent** | Your own Claude Code, sandboxed by kennel. Follows [`CLAUDE.md`](CLAUDE.md): spec → model → render → slice → print request. |
| **App** | Projects (3D view, sliders, spec, layer preview), the print queue, and the active print. |
| **Printer bridge** | The agent's only way to the printer: status, files, camera, guarded uploads, pause and cancel. |

The pipeline the agent runs (you can run it too):

```sh
make new NAME=phone-stand                    # scaffold designs/phone-stand/
make render NAME=phone-stand                 # STL + preview image
make slice NAME=phone-stand FILAMENT=petg    # G-code, time and filament
make request-print NAME=phone-stand REASON="first test"   # card in the app's queue
```

`make help` lists the rest.

## Safety

An agent with access to a heater needs hard limits. In partsmith, they're enforced in code, not
in prompts:

- **Only you start prints.** The agent can't start, heat or resume. It can't reach the app either.
- **Every upload is checked.** The bridge rejects G-code that isn't sliced, exceeds your
  printer's temperature limits, or contains configuration or firmware commands.
- **Stops always work.** Pause and cancel answer within seconds. Emergency stop is always there.
- **Keys stay out of reach.** The bridge uses mutual TLS. kennel presents the agent's
  certificate, so the key never reaches the model, and certificates never live in the repo.

Details: [`bridge/README.md`](bridge/README.md) and
[decision 0005](docs/decisions/0005-printer-bridge-and-print-requests.md).

## About Claude

partsmith uses your own Claude Code (terminal, desktop app or claude.ai/code) on your own Claude
account. It ships tools, instructions and the app, not Claude access. See decisions
[0001](docs/decisions/0001-agent-auth.md) and [0006](docs/decisions/0006-app-shape.md).

## Roadmap

- [x] Script pipeline: OpenSCAD → STL → PrusaSlicer, with a temperature guard
- [x] The app: projects, parameter sliders, layer preview, print queue, active print
- [x] Printer bridge as a kennel MCP server, with mutual TLS and guarded uploads
- [x] The agent's questions and design proposals, answered in the app
- [ ] CAD and slicer as MCP servers
- [ ] A chat panel in the app
- [ ] Print monitoring with auto-pause, and guided tuning

## Development

```sh
npm install
npm run dev -w viewer       # the app on http://127.0.0.1:5173 (in kennel: `kennel ports add 5173`)
npm run dev -w bridge       # the bridge against a fake printer
npm test --workspaces
```

The pipeline needs openscad, prusa-slicer, xvfb and admesh (in kennel via `apt_packages`).
Uploads go through the bridge when `BRIDGE_URL` is set (the kennel setup does that); otherwise
`config/printer.env` (from the example) points them straight at Moonraker.

<details>
<summary>App configuration</summary>

| Variable | Purpose |
|----------|---------|
| `WORKSHOP` | repo to watch (default: this one) |
| `PORT`, `VIEWER_HOSTS` | port, and the host names it answers to (default: localhost) |
| `VIEWER_WATCH` | `native` for native file events instead of polling (Windows/macOS bind mounts miss them) |
| `VIEWER_CACHE`, `VIEWER_STATE` | where slider renders and queue state are stored |
| `OPENSCAD_BACKEND` | OpenSCAD render backend |
| `MOONRAKER_URL`, `MOONRAKER_API_KEY` | the printer; with these set, `MAX_NOZZLE_C` and `MAX_BED_C` are required |

`viewer/compose.yaml` runs the app alone (no printer) over any workshop repo:
`WORKSHOP_DIR=/path/to/workshop docker compose -f viewer/compose.yaml up -d --build`. The app has
no login: keep its port on 127.0.0.1, or publish it only on a network you trust.

</details>

<details>
<summary>Repository layout</summary>

| Path | What |
|------|------|
| `designs/` | your designs, one folder each (spec, model, outputs); kept out of git except `_template` |
| `calibration/` | first-layer and tolerance test prints for tuning your printer |
| `lib/` | shared OpenSCAD: tolerances, holes, inserts, keyholes, slatwall hooks |
| `scripts/`, `Makefile` | the pipeline: render, slice, upload, print requests |
| `config/` | slicer profiles, filament overlays, print-folder map, printer.env example |
| `viewer/` | the app (web UI + server) |
| `bridge/` | the printer bridge (MCP server) |
| `packages/printer/` | Moonraker client and G-code guard shared by the app and the bridge |
| `deploy/` | run the app and the bridge on your machine |
| `docs/` | architecture, decisions, lessons learned |

</details>

## License

[AGPL-3.0](LICENSE) © MiddleSystems
