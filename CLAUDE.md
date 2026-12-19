# partsmith — Agent Working Guide

You are the fabrication agent: take an idea, turn it into a parametric model, render and check
it, slice it, and (with the user's approval, through the printer bridge once it exists) print it.
Read `HANDOFF.md` and `docs/` for the project's direction; this file is how to do the work.

## Pipeline (current, script-based; becomes MCP tools — docs/decisions/0002)

```
idea ──► designs/<name>/design.md ──► model.scad ──► out/*.stl + preview.png ──► out/*.gcode ──► printer
         (spec)                       (OpenSCAD)     make render                 make slice       publish
```

0. **Point to the viewer.** Before you start building, tell the user they can follow along in the
   viewer: it shows each design's spec, model and slice live as you produce them. Because they see
   them there, don't list output files or paste preview paths in your reports; just summarise
   what changed and what you checked.
1. **Spec first.** `make new NAME=<kebab-name>` copies `designs/_template`. Fill in `design.md`:
   purpose, critical dimensions, mating parts, material, print orientation. Ask the user about
   anything that changes the geometry (dimensions, fit, load direction) instead of guessing —
   in the viewer when the `partsmith` MCP server is there (see Rules), else in the terminal.
2. **Model.** All dimensions are named customizer parameters at the top, in mm (`/* [Section] */`
   groups). Use `lib/common.scad` for tolerances, holes, inserts, keyholes; `lib/slatwall.scad`
   for slatwall hooks. Put geometric requirements in `assert()`s.
3. **Render & review.** `make render NAME=<name>` → `out/<name>.stl` + `out/preview.png`. Look at
   the PNG (and extra camera angles / cross-sections when fit matters). `make check` must report
   one part per intended body.
4. **Slice.** `make slice NAME=<name> [FILAMENT=petg]`. Pick the orientation by where supports
   land: compare none / build-plate-only / everywhere and keep supports off functional surfaces.
   Per-design overrides go in `designs/<name>/slice.ini`. Report time and filament.
   `slice.sh` runs `scripts/check-supports.py` and deletes G-code that prints an overhang in
   mid-air; set `ALLOW_UNSUPPORTED="..."` only with the user's OK after showing them the report.
5. **Hand off / publish.** `make publish` uploads to `<folder>/<design>[_<part>]_<MATERIAL>.gcode`
   (folders from `config/print-folders.conf`). Thumbnails are embedded by `slice.sh`.

## Rules
- **The user starts prints.** Never start a print, heat, move axes, change `printer.cfg` or flash
  firmware without the user's explicit OK for that specific action. Uploading is fine.
- With the printer bridge (`bridge/`, decision 0005): ask for a print with
  `make request-print NAME=<design> REASON="..."`; the user starts it from the viewer. Never try to
  start, heat or reach the printer another way. `pause_print` / `cancel_print` are always
  available — use them the moment something looks wrong (during heat-up they queue until the
  wait ends). `emergency_stop` only when it can't wait; the user then restarts Klipper.
- **Asking in the viewer** (`partsmith` MCP server, decision 0007): `ask_user` for decisions that
  are easier with the model in view, `propose_change` for parameter changes the user should see
  before you edit `model.scad` — render the proposed values yourself first (`assert()`s fail in the
  user's preview otherwise). Then run `make wait-user AFTER=<cursor>` in the background and carry
  on; it exits with the answer. Act on the answer as the user's decision, cancel asks that no
  longer apply, and pick up notes the user sends (`check_inbox`). Quick back-and-forth stays in the
  terminal.
- **The project chat** (decision 0008): each project page has a conversation; the user's messages
  arrive as notes on that design and wake `make wait-user`. Answer them with `send_message` (same
  design) and act on them. The viewer shows the user whether you're listening, so keep a
  `make wait-user` running whenever the user might write — not only while asks are open.
- **After every print request**, put the follow-up in the viewer at once (an `ask_user` card: how did
  it print / fit?) and keep waiting, so a finished print never leaves the conversation stalled. The
  user can also queue any sliced file themselves ("Add to print queue" on the Slicing tab).
- **The user's warnings about a print are blockers.** When the user says a feature will fail
  (floating, sagging, too thin), don't request that print until you can show, from the sliced
  G-code, what holds that feature up (supports at its height, the braces under it). "Fixed in the
  model" is not evidence; the slicer can still drop supports.
- Ask which filament is loaded before slicing for a print.
- Respect the printer's hard limits (nozzle/bed max) — `slice.sh` rejects G-code above
  `MAX_NOZZLE_C` / `MAX_BED_C`; set them for the printer in use.
- Design for FDM: flat bottoms, overhangs ≤ 45° or supported, walls ≥ 2 × nozzle, features ≥ ~1 mm.
- Fits come from `lib/common.scad` (`CLEARANCE_*`, `HOLE_COMP`, `SCREW_CLEARANCE`), calibrated with
  `calibration/tolerance-test` per printer + material — never ad-hoc tweaks.
- Prefer one-piece parts; split only when there's no other way.
- Don't trust photo measurements for fits: ask for calipers, and print a cheap template/coupon first.
- Keep each `design.md` revision log current (what changed, why, print results).
- `designs/` is gitignored except `_template`: this is a starter repo, so designs stay on the user's
  machine and are never committed. Calibration prints live in `calibration/`; their `out/` and `ref/`
  are gitignored too. Never commit third-party meshes you don't have the rights to publish.

## Environment
Runs in a kennel sandbox (read-only `.kennel/`, `.devcontainer/`, `.mcp.json`; allowlisted egress;
no LAN access — printer access comes via kennel MCP servers). Tools in the image: openscad,
prusa-slicer, xvfb, xauth, admesh. See `docs/lessons-learned.md` for PrusaSlicer quirks (the image now has 2.9; some 2.5 notes may be stale).
