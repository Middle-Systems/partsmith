# print-me-this

*Working name.* An autonomous fabrication agent for your home 3D printer, by MiddleSystems:
ask for a part, and it designs it (parametric OpenSCAD), checks it, slices it and — with your
approval — prints and monitors it, showing you what it's doing and why.

**Status:** early. Today this is a Claude Code workshop setup with a script pipeline
(OpenSCAD → STL → PrusaSlicer → Moonraker). Next: a web viewer, then kennel MCP servers for
CAD, slicing and the printer. See `HANDOFF.md`, `docs/architecture.md` and `docs/decisions/`.

## Quick start (current pipeline)
```sh
make new NAME=phone-stand            # scaffold designs/phone-stand/
make render NAME=phone-stand         # STL + preview.png
make slice NAME=phone-stand FILAMENT=petg
make publish                         # upload to the printer, into folders
```
Requires openscad, prusa-slicer, xvfb, admesh (Linux; in kennel via `apt_packages`).
Configure `config/printer.env` (from the example) and your printer's slicer profile.

## Viewer
A web app that watches `designs/`: 3D view of each design, sliders generated from the model's
customizer parameters (re-rendered with OpenSCAD on change), `design.md`, slicer stats,
thumbnails, and a G-code layer preview (feature colours, supports highlighted). Slider previews
render to `designs/<name>/out/.viewer/` and never touch `model.scad` or the pipeline's
`out/<name>.stl`.
```sh
npm install
npm run dev -w viewer       # http://127.0.0.1:5173 (in kennel: `kennel ports add 5173`)
npm test -w viewer
```
Env: `WORKSHOP` (repo to watch; default this one), `PORT`, `VIEWER_WATCH=native` to use native
file events instead of polling (polling is the default because bind mounts from Windows/macOS
hosts miss them), `VIEWER_CACHE` (where slider renders go), `OPENSCAD_BACKEND`.

**As a container** (e.g. on a home server), with a current OpenSCAD whose Manifold backend
renders far faster than 2021.01's CGAL:
```sh
WORKSHOP_DIR=/path/to/workshop docker compose -f viewer/compose.yaml up -d --build
```
The repo is mounted read-only; renders live in a volume. The port is bound to 127.0.0.1 — the
viewer has no login, so only publish it on a network you trust. Pin the base images by digest
(see the top of `viewer/Dockerfile`).

## Printer bridge
The agent's only way to the printer (look, guarded upload, pause/cancel), authenticated with a
client certificate. Prints start from the viewer: the agent requests, you click "Start print".
Run both on your machine: [`deploy/README.md`](deploy/README.md); details: [`bridge/README.md`](bridge/README.md).

## Your printer
`config/slicer/default.ini` and the fit values in `lib/common.scad` are **examples** from the
reference Ender 3 Pro (`examples/printers/ender3pro.md`). Run `designs/first-layer-test` and
`designs/tolerance-test`, then update both for your printer.

## Claude
The agent is the user's own Claude Code (their own Claude account), or optionally the Claude
Agent SDK with their own API key. This project ships tools, instructions and UI — not Claude
access. See `docs/decisions/0001-agent-auth.md`.

License: AGPL-3.0 (`LICENSE`).
