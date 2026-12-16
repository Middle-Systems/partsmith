# tolerance-test

## Purpose
Calibrate fit clearances for a printer + material. Results feed `CLEARANCE_*` and `HOLE_COMP`
in `lib/common.scad`, which every other design uses.

## Requirements
| Dimension / feature | Value | Notes |
|---------------------|-------|-------|
| Peg / hole nominal  | 10 mm | Pegs exact; holes = nominal + 2 × (HOLE_COMP + clearance) |
| Clearance steps     | `start` + i × `step_size` per side | Labelled next to each hole |

## Print
- Material: the one you'll print parts in (repeat per material if fits differ)
- Orientation: flat, as modelled; no supports

## How to read results
1. Try every peg in each hole, tightest label first. The first label is `start` (may be negative).
2. Hard to pull back out → `CLEARANCE_PRESS`. Best hand fit → `CLEARANCE_SNUG`.
   Spins freely without wobble → `CLEARANCE_LOOSE`.
3. If every hole fits, the range was too loose: lower `HOLE_COMP` / `start` and print again with
   a finer `step_size` (the reference printer needed two rounds: 0–0.5 by 0.1, then −0.03–0.12 by 0.03).

## Revisions
| Date | Change | Why / result |
|------|--------|--------------|
| 2026-12-14 | Created | |
