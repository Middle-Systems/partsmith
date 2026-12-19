#!/usr/bin/env bash
# Slice a rendered design to G-code with PrusaSlicer.
# Usage: scripts/slice.sh <design-name> [profile] [extra prusa-slicer args]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
name="${1:?usage: slice.sh <design-name> [profile] [prusa-slicer args]}"
profile="${2:-default}"
shift $(( $# >= 2 ? 2 : 1 ))
source "$root/scripts/design-dir.sh"
dir="$(design_dir "$name")"
out="$dir/out"
stem="$name${PART:+_$PART}"   # PART=<part>: slice <name>_<part>.stl
stl="$out/$stem.stl"
ini="$root/config/slicer/$profile.ini"

[[ -f "$stl" ]] || { echo "error: $stl not found — run make render NAME=$name first" >&2; exit 1; }
[[ -f "$ini" ]] || { echo "error: profile $ini not found" >&2; exit 1; }
# Per-design overrides (supports, perimeters, ...) live next to the model.
design_ini=()
[[ -f "$dir/slice.ini" ]] && design_ini=(--load "$dir/slice.ini")
slicer="$(command -v prusa-slicer || command -v PrusaSlicer || true)"
[[ -n "$slicer" ]] || { echo "error: prusa-slicer not installed (see README Setup)" >&2; exit 1; }

gcode="$out/$stem.gcode"
"$slicer" --export-gcode --load "$ini" "${design_ini[@]}" --ensure-on-bed "$@" -o "$gcode" "$stl"

# Hard printer limits: PTFE-lined hotend, bed heater rating. Reject anything above them.
MAX_NOZZLE_C="${MAX_NOZZLE_C:-240}"
MAX_BED_C="${MAX_BED_C:-110}"
over="$(awk -v n="$MAX_NOZZLE_C" -v b="$MAX_BED_C" '
  /^M(104|109|140|190)[ \t]/ && match($0, /[ \t]S[0-9.]+/) {
    t = substr($0, RSTART + 2, RLENGTH - 2) + 0
    lim = ($1 == "M140" || $1 == "M190") ? b : n
    if (t > lim) print NR ": " $0 "  (limit " lim " C)"
  }' "$gcode")"
if [[ -n "$over" ]]; then
  rm -f "$gcode"
  echo "error: G-code exceeds temperature limits; deleted $gcode" >&2
  echo "$over" >&2
  exit 1
fi

# Overhangs the slicer left in mid-air (e.g. a cantilever taken for a bridge): reject, unless
# the user has seen the report and accepted it for this slice (ALLOW_UNSUPPORTED="why").
if ! python3 "$root/scripts/check-supports.py" "$stl" "$gcode"; then
  if [[ -z "${ALLOW_UNSUPPORTED:-}" ]]; then
    rm -f "$gcode"
    echo "error: unsupported overhangs; deleted $gcode. Fix the model, orientation or supports" >&2
    echo "       (slice.ini), or re-slice with ALLOW_UNSUPPORTED=\"<user's OK>\" if the user accepts it." >&2
    exit 1
  fi
  echo "warning: unsupported overhangs accepted: $ALLOW_UNSUPPORTED" >&2
fi

"$root/scripts/thumbnails.sh" "$gcode" "$stl" || true

echo "==> $gcode"
# Summarise the slicer's estimates from the G-code footer.
grep -E '^; (estimated printing time \(normal mode\)|filament used \[(g|mm)\]|total layers count)' "$gcode" || true
