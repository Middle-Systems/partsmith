#!/usr/bin/env bash
# Render a design to STL and a PNG preview.
# Usage: scripts/render.sh <design-name> [extra openscad args, e.g. -D size=20]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
name="${1:?usage: render.sh <design-name> [openscad args]}"
shift
source "$root/scripts/design-dir.sh"
dir="$(design_dir "$name")"
src="$dir/model.scad"
out="$dir/out"
# PART=<part> renders model.scad's `part` parameter to <name>_<part>.stl (no preview.png).
part="${PART:-}"
stem="$name${part:+_$part}"
[[ -n "$part" ]] && set -- -D "part=\"$part\"" "$@"

[[ -f "$src" ]] || { echo "error: $src not found" >&2; exit 1; }
command -v openscad >/dev/null || { echo "error: openscad not installed (see README Setup)" >&2; exit 1; }
mkdir -p "$out"

echo "==> STL: $out/$stem.stl"
openscad -o "$out/$stem.stl" "$@" "$src"
[[ -n "$part" ]] && exit 0

# PNG rendering needs a display; use xvfb-run when headless.
png_cmd=(openscad -o "$out/preview.png" --render --autocenter --viewall
         --imgsize=1024,768 --colorscheme=Tomorrow "$@" "$src")
if [[ -z "${DISPLAY:-}" ]]; then
  if command -v xvfb-run >/dev/null; then
    png_cmd=(xvfb-run -a "${png_cmd[@]}")
  else
    echo "warn: no DISPLAY and xvfb-run missing; skipping preview.png" >&2
    exit 0
  fi
fi
echo "==> Preview: $out/preview.png"
"${png_cmd[@]}"
