# first-layer-test

## Purpose
First print on a newly set-up printer: verify probe Z offset and bed mesh with a single
0.2 mm layer over a 50 × 50 mm square, plus skirt loops to prime.

## Print
- Material: whatever is loaded (`FILAMENT=` overlay to match)
- One layer = `first_layer_height` in the profile

## How to read it
Watch it print and babystep Z live; save the offset when it looks right.
- Lines with gaps, round, lifting, or a "spider web" of strands → nozzle too high (most common).
- Rough, ridged, translucent or scraping → nozzle too low.
- Smooth, fused, slightly squished → good.
- Different in different corners → bed mesh / levelling, not Z offset.
- Also rule out: dirty bed (clean with IPA), filament not flowing (extrude 50 mm by hand),
  wrong file for the loaded material.

## Revisions
| Date | Change | Why / result |
|------|--------|--------------|
| 2026-12-14 | Created | |
