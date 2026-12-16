# Handoff: partsmith

You're picking up a new MiddleSystems open-source project. This file is everything you need from
the conversation that started it; read it first, then `docs/`.

## What it is
An autonomous fabrication agent for a home 3D printer: the user asks for a part, the agent
designs it (parametric OpenSCAD), checks it, slices it, and — with the user's approval — prints
and monitors it, while **showing the user what it's doing and why** (3D views, slice previews,
camera, approval cards). It extracts the working setup of a personal "workshop" repo where a
Claude Code agent designed, sliced and calibrated parts for an Ender 3 Pro (Klipper/Mainsail),
and turns it into a product.

- Maintained by MiddleSystems; **single user**; runs on the user's **home server in a container**,
  next to the kennel sandbox where the agent works. Not hosted by MiddleSystems.
- Sibling project: **kennel** (sandbox + egress gateway). A parallel effort in kennel adds
  **MCP servers as containers on the sandbox network** as kennel's path to tools and systems
  (the gateway stays the path for web egress). This project is meant to be its first consumer.

## Decisions so far (details in docs/decisions)
1. **Agent auth (0001):** a shipped product may not offer claude.ai login or subscription rate
   limits (Anthropic Agent SDK docs, "unless previously approved"). Default mode: the **user's own
   Claude Code** (their login/subscription) is the agent and connects to our MCP servers; our app
   never handles Claude credentials. Optional mode: in-app chat via Claude Agent SDK + the user's
   own API key. Keep the agent connection pluggable in case an approved route appears.
2. **Tools as kennel MCP servers (0002):** CAD, slicer and printer access are MCP servers in their
   own hardened containers; rules are enforced in the servers, not in prompts. The printer bridge
   runs always-on near the printer (Pi), reached via a kennel connector.
3. **Viewer first (0003):** the biggest gap is visual. First milestone is a web viewer that watches
   the workshop's design folders.

## Milestones
1. **Viewer** — web app (container) that watches `designs/`: 3D view of each design's STL with
   **parameter sliders generated from the OpenSCAD customizer annotations** (`/* [Section] */`,
   `name = value; // comment`), re-render on change; `design.md` as the project page; slicer stats,
   thumbnails, G-code layer preview; print folders. Usable alongside Claude Code from day one.
2. **printer-bridge** MCP (+ webcam snapshots) once kennel's MCP support lands.
3. **Agent runtime in the app** (optional API-key mode) with approval cards.
4. **Autonomy loops:** first-layer/camera monitoring with auto-pause, troubleshooting, queue,
   guided tuning (flow, pressure advance, retraction, input shaping).

## What's in this export
| Path | What |
|------|------|
| `CLAUDE.md` | Agent working rules (generic; printer specifics live in a printer profile) |
| `scripts/` | render (OpenSCAD → STL + PNG), slice (PrusaSlicer CLI + temperature guard + per-design `slice.ini` + thumbnails), thumbnails, moonraker client (folder-aware upload/publish), new-design |
| `lib/` | `common.scad` (tolerances, holes, keyholes, inserts), `slatwall.scad` (verified hook profile) |
| `designs/` | the design template; users' own designs stay local (gitignored) |
| `calibration/` | calibration prints (first-layer, tolerance) |
| `app-server/` | the agent's questions and design proposals; the user answers in the viewer (decision 0007) |
| `packages/agent-auth/` | CA, client certificates, `clients.json` allowlist, audit log — shared by the bridge and the app server |
| `config/` | example slicer profile (Ender 3 Pro), PETG overlay, print-folder map, printer.env example |
| `examples/printers/ender3pro.md` | the reference printer's facts, limits and calibration results |
| `docs/` | architecture, decisions, lessons learned |

The scripts work as-is (they're seeds for the MCP servers, not the final design). Verified in the
export: render + slice of the tolerance test.

## Not included (on purpose)
- The reference user's personal designs, reference photos, printer address/credentials.
- A third-party DeWalt battery-holder mesh the original workshop used — not ours to publish.
- kennel files: run `kennel init` in the new repo. The agent image needs
  `apt_packages: [openscad, prusa-slicer, xvfb, xauth, admesh]` (see lessons learned about
  Debian's PrusaSlicer 2.5).

## Open questions for the user
- License (match kennel?).
- Viewer stack (the user hasn't chosen; propose one and ask).
- Slicer to standardize on once pinned in a container: PrusaSlicer (current) or OrcaSlicer.
- Scope beyond Klipper/Moonraker (OctoPrint, Bambu) — later, each needs its own bridge.

## Working agreements with this user
- They start prints; never start a print, heat, move axes, change `printer.cfg` or flash firmware
  without their explicit OK for that action. Uploading is fine.
- One-piece parts preferred; choose orientations whose supports stay off functional surfaces
  (PETG supports weld — a support-filled rail took hours to clean).
- Spec first; ask about anything that changes geometry; verify fit with cheap test prints
  (templates, coupons) before full parts.
- Windows host: anything the user runs locally must work from PowerShell (Git Bash fallback).
