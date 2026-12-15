# Architecture (target)

```
┌──────────────── App (web UI: desktop, tablet, phone) ───────────────┐
│ Chat/plan │ 3D viewer + parameter sliders │ Slice preview │ Printer   │
│           │ "what changed and why"         │ (layers, time) │ camera,  │
│ Approval cards: what / why / evidence → [Approve] [Deny]    │ queue    │
└────────────────────────────┬────────────────────────────────────────┘
                             │ events (artifact updated, plan step, needs approval)
┌──────────── App server (projects, history, approval policy) ────────┐
└────────────────────────────┬────────────────────────────────────────┘
                             │
┌──────────── kennel sandbox ─┴───────────────────────────────────────┐
│  Agent: the user's Claude Code (default) or Agent SDK + API key     │
│        │ MCP                │ MCP                  │ MCP              │
│   cad-tools            slicer               printer-bridge ──► Pi  │
│   (OpenSCAD, mesh      (pinned slicer,       (rules, approvals,    │
│    checks, renders)     previews)             camera, monitoring)  │
└─────────────────────────────────────────────────────────────────────┘
```

## Project data model (the workshop repo)
One folder per part, already proven in the reference workshop:
- `design.md` — spec (purpose, requirements table, print notes) + revision log. Becomes the
  project page in the UI.
- `model.scad` — parametric model; all dimensions as customizer parameters at the top
  (→ sliders). Modelled in print orientation (or an `orient` parameter).
- `slice.ini` — per-design slicer overrides (supports, brim, gaps), auto-loaded.
- `out/` — generated STL, preview PNG, G-code with embedded thumbnails (gitignored).
- `ref/` — private reference material (photos, source meshes), gitignored.

Plus `lib/` (shared OpenSCAD), `config/slicer/` (profile + filament overlays),
`config/print-folders.conf` (printer folder per design).

## Printer bridge: tiers
Implemented in `bridge/` (agent-only, mutual TLS). For now "Act" happens in the viewer: the agent
requests a print, the user starts it there (decision 0005).

| Tier | Actions | Rule |
|------|---------|------|
| Look | status, temperatures, files, history, camera snapshot | always |
| Prepare | upload, queue (Moonraker job queue), organize folders | allowed, logged |
| Act | start print, preheat | approval every time (phone notification) |
| Stop | pause, cancel | **always** — stopping never waits for a human |
| Never | raw G-code, `printer.cfg`, firmware, temperatures over the printer's limits, deletes | not exposed |

Checks before any print: file came from the pipeline (metadata + temperature guard), printer
idle, bed confirmed clear (human; camera as evidence). Limits are enforced twice: slicer guard and
bridge. Klipper's thermal protection and a smoke detector stay the real safety layer.

## Autonomy loops (each visible in the UI)
- Design: spec → model → render → self-review of the render → fit checks → assertions.
- Production: orientation by support placement → slice → queue → approved start → first-layer watch.
- Troubleshooting: camera detects failure → auto-pause → diagnosis with photos → proposed fix → retry on approval.
- Tuning: guided calibrations (flow, pressure advance, retraction, input shaping).
