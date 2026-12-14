# Example printer: Ender 3 Pro (reference workshop)

Ender 3 Pro — Klipper + Mainsail on a Raspberry Pi 4, Creality 4.2.7
board (STM32F103), CR Touch, dual Z, direct drive, 0.4 mm nozzle, 1.75 mm filament.

- Glass bed 235 × 235, Z 250. Keep parts clear of the corner clips (stay roughly within the
  central 200 × 200 mm).
- **Nozzle never above 240 °C** (PTFE-lined hotend). Bed ≤ 110 °C. Accel limit 1000 mm/s².
  `scripts/slice.sh` enforces the temperature limits and deletes G-code that exceeds them.
- Start/end G-code lives in `config/slicer/default.ini` (from the setup handoff): heats the bed,
  `G28`, `BED_MESH_PROFILE LOAD=default`, heats the nozzle. There is no `PRINT_START` macro.
- Calibration state (2026-12-12): homing, probe, Z offset, bed mesh (range 0.43 mm) and
  extruder steps done; first layer verified 2026-12-13 (`first-layer-test`); PID tuned by the
  user 2026-12-14. Not yet tuned: pressure advance, flow, retraction (1 mm is a starting value),
  input shaping.
- PETG starting point: bed 70 °C, nozzle within the spool's range, max 240 °C.
- PETG bonds very hard to the bare glass bed once cool: parts can break on removal
  and it can chip the glass. Remove with the bed re-heated to ~70 °C, and suggest
  glue stick on the glass as a release layer for PETG.

### Tuning backlog (agreed 2026-12-14, do later "to really dial it in")
The agent prepares test models / G-code; the user runs any console commands and prints.
1. Flow: thin-wall cube, user measures the wall with calipers → extrusion multiplier.
2. Pressure advance: Klipper `TUNING_TOWER COMMAND=SET_PRESSURE_ADVANCE PARAMETER=ADVANCE`
   with a sliced square tower; user reads the best height.
3. Retraction: tower stepping retraction length (PETG stringing); currently 1 mm untuned.
4. Input shaping: ringing tower by eye, or an ADXL345 on the Pi; then raise accel above 1000
   and pick up the pinned faster PLA profile.
5. Review `printer.cfg`: ask the user to copy it to `config/klipper/printer.cfg` (read-only
   reference; suggest changes, never apply them).

