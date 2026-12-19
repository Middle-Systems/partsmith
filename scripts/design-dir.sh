# Sourced by the pipeline scripts. A design lives in designs/<name> (your parts) or
# calibration/<name> (the calibration prints that ship with the repo); names are unique across both.
design_dir() { # design_dir <name> — prints the design's directory (designs/<name> if neither exists)
  local d
  for d in designs calibration; do
    [[ -d "$root/$d/$1" ]] && { echo "$root/$d/$1"; return; }
  done
  echo "$root/designs/$1"
}
