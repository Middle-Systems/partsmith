# huskers-n-cutter

## Purpose
Christmas cookie cutter in the shape of a Nebraska-style slab-serif block "N", with a raised inner
outline that stamps a border into the cookie (guide line for red/white icing).
The letter is our own approximation of the style, not the university's artwork — personal use
only, don't publish or sell (trademark).

## Requirements
| Dimension / feature | Value | Notes |
|---------------------|-------|-------|
| Letter height       | 70 mm | Tester size; `letter_h`, everything else scales from parameters |
| Cutting edge        | 0.8 mm at the tip, 1.6 mm at the base | Tapers over `blade_h`; thin enough to cut, ≥ 2 × nozzle |
| Cutter height       | 15 mm | Clears dough up to ~10 mm |
| Stamp ridge         | 1.2 mm wide, inset 3.5 mm from the outline | Presses `stamp_depth` (2 mm) into `dough_t` (6 mm) dough; does not cut through |
| Back plate          | 2 mm, band from wall to ridge | Holds the ridge; the window inside the ridge vents air and lets you poke stuck dough out |
| Flange              | 3 mm outward | Comfortable pressing edge |

## Print
- Material: PETG (natural/uncoloured preferred for food contact)
- Orientation: back plate on the bed, cutting edge up — the edge is the last, cleanest layer
- Supports: none
- Profile: default
- Notes: food contact — short contact, hand-wash lukewarm, treat as one-season.

## Revisions
| Date | Change | Why / result |
|------|--------|--------------|
| 2026-12-15 | Created | Christmas cookies; 70 mm tester before deciding on size |
| 2026-12-15 | Mirrored in X | Printed edge-up but used edge-down — unmirrored it would cut a backwards N. Sliced PETG default: 2 h 20 min, 24.5 g, no supports |
