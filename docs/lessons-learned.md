# Lessons learned (reference workshop, Dec 2026)

## Slicing / toolchain
- **Debian's PrusaSlicer 2.5** has no `klipper` G-code flavor or `firmware` object labels and can't
  render thumbnails from the CLI. Workarounds in use: `gcode_flavor = marlin2`,
  `gcode_label_objects = 1`, thumbnails rendered by OpenSCAD and embedded in PrusaSlicer's format
  (`scripts/thumbnails.sh`). Pinning a newer slicer in a container removes all three.
- With custom start G-code, put real `M190`/`M109` in it or PrusaSlicer inserts its own heat-up
  first (double heating). Relative E needs `layer_gcode = G92 E0`.
- Set `machine_limits_usage = time_estimate_only` with the real accel, or time estimates are off.
- A temperature guard on the final G-code (every M104/M109/M140/M190) catches profile mistakes.

## Calibration
- First print: a single-layer square. "Spider web" first layer = Z offset too high (usually).
- Tolerance test in two rounds: coarse (0–0.5 by 0.1), then fine around the transition. The
  reference printer printed holes true to size: HOLE_COMP 0, press −0.03, snug 0, loose 0.03 (PETG).
  Read labels carefully — the user misread which hole was first once.
- Screw through-holes need their own clearance (`SCREW_CLEARANCE`), not the peg-fit values.

## Design
- Measuring boards from photos was off by up to 3–4 mm; caliper measurements + a 9-minute pin
  template print got hole positions right first time.
- Dry-fit cheap parts against real hardware; read the user's fit report carefully (a "doesn't sit
  flush" report turned out to be spacers left off, not a design error).
- Put `assert()`s in models for geometric requirements (e.g. "a 50 mm spool hub must pass over the
  lip") so renders fail loudly.
- Check mesh connectivity (`admesh` part count): a vent window once left a standoff floating.
- When converting a third-party/chat model: extract the reusable part into `lib/`, keep the body
  as a mesh if rebuilding needs hardware to verify, and prove the rebuild matches (volume +
  section comparison).

## Printing
- PETG on bare glass bonds hard when cold: parts broke on removal, and it can chip glass. Remove
  warm, or use glue stick as a release layer.
- PETG supports weld: choose the orientation by *where* supports land (compare grams for none /
  build-plate-only / everywhere and locate down-facing faces); keep them off functional surfaces.
  One part's support-filled rails took ~2.5 h to clean.
- Tall narrow parts: brim. Per-design settings go in `slice.ini`.

## Platform
- The user's host is Windows: bash scripts need Git Bash; native curl can't read `/d/...` paths
  inside `-F file=@...`; bash `$(...)` doesn't inherit `set -e` without `inherit_errexit`; config
  files may have CRLF. The MCP architecture removes most host-side scripting.
- In kennel on Windows the workspace is a 9p bind mount: native file events (inotify) don't
  arrive, so `node --watch`, Vite and chokidar miss changes. The viewer polls by default
  (`VIEWER_WATCH=native` to opt out).
- Browser → printer bridge with a client certificate works in Chromium on Windows (verified
  2026-12-15: approve + cancel from the viewer card) using only CORS-simple requests (GET, POST
  text/plain) — browsers send no client certificate on preflights. Pick the certificate once by
  opening the bridge URL directly.
- Cancel/pause wait behind Klipper temperature waits: during the start G-code's `M190`/`M109`
  Klipper processes no new commands, so Moonraker's cancel only took effect once the bed reached
  its target (first real print through the bridge, 2026-12-15; the bridge call timed out). Only
  emergency stop (`M112`) bypasses that. Now pause/cancel answer within 5 s ("queued: waiting for
  the bed to reach 70 °C") and still apply later; `emergency_stop` (and the viewer's button) cut through.
- PrusaSlicer `dont_support_bridges = 1` can treat a cantilever's underside as a bridge and drop
  its supports entirely (drill fork, 2026-12-18: supports stopped at 4.5 mm, far prong at ~90 mm
  printed in mid-air). After slicing, check the Z range of `;TYPE:Support material` in the G-code.
- PrusaSlicer's default support gaps weld to PETG (0.2 mm XY gap, 100 % interface, sheath): the
  user couldn't remove them without a knife. Since the move to PrusaSlicer 2.9 (2026-12-19), the
  base profile uses organic supports with a 1.2 mm XY gap, a 0.3 mm contact gap and a sparse
  interface. Check removal by hand with a coupon of the supported feature before long prints.
- PrusaSlicer 2.9 auto supports (threshold 0) also support exact 45° faces, e.g. the drill fork's
  braces; 2.5 left them alone. Set `support_material_threshold` (e.g. 40) when only real overhangs
  should get support, and check where support tops land per feature, not just that the check passes.
- Organic supports with the base profile's sparse interface (0.6 spacing, 2 layers) reach only
  ~63 % of an overhang (drill fork, 2026-12-19): removable by hand, but the first layer droops
  between tips. Spacing 0.3 + 3 layers + `support_tree_top_rate = 30%` measured 88 % in the slicer;
  untested in print. Try it on a coupon when a part needs a cleaner underside.
