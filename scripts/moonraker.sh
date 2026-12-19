#!/usr/bin/env bash
# Minimal Moonraker (Mainsail/Klipper) client.
#
# Usage: scripts/moonraker.sh <command> [args]
#   info                      Klipper + Moonraker connection info
#   status                    Printer state, job progress, temperatures
#   files                     List G-code files on the printer
#   upload <file.gcode>       Upload (does not print). Design G-code (designs/<d>/out/ or calibration/<d>/out/) goes to
#                             <folder>/<design>[_<part>]_<MATERIAL>.gcode, folder from
#                             config/print-folders.conf; anything else to $MOONRAKER_UPLOAD_DIR
#   publish [design...] [--dry-run]  Upload every sliced design (or the named ones) that way;
#                             skips the "archive" folder. --dry-run only prints the plan
#   request <file.gcode> [reason]  Upload, then ask the user to print it: writes
#                             out/print-request.json, which the viewer shows as a card
#   print <file.gcode> [--yes]  Upload and start; asks for confirmation unless --yes
#   start <remote-path> [--yes] Start a file already on the printer
#   pause | resume | cancel   Control the current job
#
# Config: config/printer.env or environment (MOONRAKER_URL, MOONRAKER_API_KEY, MOONRAKER_UPLOAD_DIR).
#
# Bridge mode (BRIDGE_URL set): uploads go through the printer bridge, which checks every file —
# via kennel's connector (BRIDGE_URL=http://printer:8080, which adds the client certificate), or
# directly with the agent's certificate (https URL plus BRIDGE_CERT, BRIDGE_KEY, BRIDGE_CA). Only
# upload/publish/request work here; everything else is the bridge's MCP tools, and the user
# starts prints from the viewer (docs/decisions/0005).
set -euo pipefail
shopt -s inherit_errexit 2>/dev/null || true   # make $(...) stop on errors too (bash >= 4.4)

root="$(cd "$(dirname "$0")/.." && pwd)"
# Environment variables take precedence over the file.
env_url="${MOONRAKER_URL:-}" env_key="${MOONRAKER_API_KEY:-}" env_dir="${MOONRAKER_UPLOAD_DIR:-}"
# tr: tolerate Windows (CRLF) line endings in printer.env
[[ -f "$root/config/printer.env" ]] && source <(tr -d '\r' < "$root/config/printer.env")
MOONRAKER_URL="${env_url:-${MOONRAKER_URL:-}}"
MOONRAKER_API_KEY="${env_key:-${MOONRAKER_API_KEY:-}}"
MOONRAKER_UPLOAD_DIR="${env_dir:-${MOONRAKER_UPLOAD_DIR:-agent}}"
BRIDGE_URL="${BRIDGE_URL:-}"

die() { echo "error: $*" >&2; exit 1; }

api() { # api <METHOD> <path> [curl args...]
  [[ -n "$MOONRAKER_URL" ]] || die "MOONRAKER_URL not set (see config/printer.env.example)"
  local method="$1" path="$2"; shift 2
  local auth=()
  [[ -n "$MOONRAKER_API_KEY" ]] && auth=(-H "X-Api-Key: $MOONRAKER_API_KEY")
  curl -fsS --max-time 60 -X "$method" "${auth[@]}" "$@" "${MOONRAKER_URL%/}$path" \
    || die "request failed: $method $path"
}

query_state() {
  api GET "/printer/objects/query?webhooks&print_stats&virtual_sdcard&extruder&heater_bed"
}

require_idle() {
  local s klippy job
  s="$(query_state)"
  klippy="$(jq -r '.result.status.webhooks.state' <<<"$s")"
  job="$(jq -r '.result.status.print_stats.state' <<<"$s")"
  [[ "$klippy" == ready ]] || die "Klipper is '$klippy', not ready"
  case "$job" in standby|complete|cancelled|error) ;; *) die "printer is busy (job state: $job)";; esac
}

confirm() { # confirm <message> <args...> — passes if --yes is among args
  local msg="$1"; shift
  for a in "$@"; do [[ "$a" == --yes ]] && return 0; done
  [[ -t 0 ]] || die "refusing to start a print non-interactively without --yes"
  read -r -p "$msg [y/N] " reply
  [[ "$reply" =~ ^[Yy]$ ]] || die "aborted"
}

# Remote path for a local G-code file: {designs,calibration}/<d>/out/<base>.gcode → <folder>/<name>.gcode
remote_path() {
  local file="$1" abs design base folder mat part
  abs="$(realpath "$file")"
  if [[ "$abs" =~ /(designs|calibration)/([^/]+)/out/([^/]+)\.gcode$ ]]; then
    design="${BASH_REMATCH[2]}" base="${BASH_REMATCH[3]}"
    folder="$(awk -v d="$design" '$1 == d { print $2 }' "$root/config/print-folders.conf" 2>/dev/null)"
    mat="$(sed -n 's/^; filament_type = \([^;]*\).*/\1/p' "$file" | head -n 1)"
    mat="${mat:-PLA}"
    part="${base#"$design"}"; part="${part#[-_]}"; part="${part//_/-}"
    [[ "${part,,}" == "${mat,,}" ]] && part=""
    echo "${folder:-misc}/${design}${part:+_$part}_${mat}.gcode"
  else
    echo "$MOONRAKER_UPLOAD_DIR/$(basename "$file")"
  fi
}

do_upload() { # prints the remote path
  local file="$1" remote
  [[ -f "$file" ]] || die "$file not found"
  remote="$(remote_path "$file")"
  if [[ -n "$BRIDGE_URL" ]]; then
    # Under kennel the connector at BRIDGE_URL (http://printer:8080) adds the client certificate;
    # talking to the bridge directly, pass it here. Absolute paths: curl runs from the file's dir.
    local tls=()
    [[ -n "${BRIDGE_CERT:-}" ]] && tls+=(--cert "$(realpath "$BRIDGE_CERT")" --key "$(realpath "${BRIDGE_KEY:?BRIDGE_KEY not set}")")
    [[ -n "${BRIDGE_CA:-}" ]] && tls+=(--cacert "$(realpath "$BRIDGE_CA")")
    # The bridge answers 422 with the reason when its guard refuses a file.
    ( cd "$(dirname "$file")" &&
      curl -sS --fail-with-body --max-time 600 "${tls[@]}" \
        -T "$(basename "$file")" "${BRIDGE_URL%/}/agent/files/$(jq -rn --arg p "$remote" '$p | split("/") | map(@uri) | join("/")')" >/dev/null
    ) || die "bridge refused or failed to upload $file"
    echo "$remote"
    return
  fi
  # Upload from the file's own directory with a bare file name: on Windows (Git Bash) curl is a
  # native program and doesn't understand /d/... paths inside a -F form value.
  ( cd "$(dirname "$file")" &&
    api POST /server/files/upload -F "root=gcodes" -F "path=$(dirname "$remote")" \
      -F "file=@$(basename "$file");filename=$(basename "$remote")" >/dev/null ) || exit 1
  echo "$remote"
}

do_start() {
  local remote="$1"; shift
  require_idle
  confirm "Start printing '$remote' on $MOONRAKER_URL?" "$@"
  api POST "/printer/print/start?filename=$(jq -rn --arg f "$remote" '$f|@uri')" >/dev/null
  echo "started: $remote"
}

cmd="${1:-}"; shift || true
if [[ -n "$BRIDGE_URL" ]]; then
  case "$cmd" in
    upload|publish|request|"") ;;
    *) die "bridge mode: '$cmd' is not available here — use the bridge's MCP tools (printer_status, list_files, request_print, pause_print, ...); prints start only after the user approves" ;;
  esac
fi
case "$cmd" in
  info)
    api GET /server/info | jq '.result | {klippy_state, moonraker_version, components}'
    api GET /printer/info | jq '.result | {state, state_message, hostname, software_version}'
    ;;
  status)
    query_state | jq '.result.status | {
      klipper: .webhooks.state,
      job: .print_stats.state,
      file: .print_stats.filename,
      progress_pct: ((.virtual_sdcard.progress // 0) * 100 | floor),
      elapsed_min: ((.print_stats.print_duration // 0) / 60 | floor),
      extruder: "\(.extruder.temperature|floor)/\(.extruder.target|floor) °C",
      bed: "\(.heater_bed.temperature|floor)/\(.heater_bed.target|floor) °C"
    }'
    ;;
  files)
    api GET "/server/files/list?root=gcodes" | jq -r '.result[] | "\(.modified|todate)  \(.path)"' | sort -r
    ;;
  upload)
    remote="$(do_upload "${1:?usage: upload <file.gcode>}")"
    echo "uploaded: $remote"
    ;;
  publish)
    dry=0 designs=()
    for a in "$@"; do [[ "$a" == --dry-run ]] && dry=1 || designs+=("$a"); done
    source "$root/scripts/design-dir.sh"
    [[ ${#designs[@]} -gt 0 ]] || designs=($(ls "$root/designs" "$root/calibration" 2>/dev/null | grep -v -e '^_' -e ':$' -e '^$'))
    for d in "${designs[@]}"; do
      for f in "$(design_dir "$d")/out/"*.gcode; do
        [[ -f "$f" ]] || continue
        r="$(remote_path "$f")"
        [[ "$r" == archive/* ]] && continue
        if (( dry )); then printf '%-60s -> %s\n' "${f#"$root/"}" "$r"
        else r="$(do_upload "$f")"; echo "uploaded: $r"; fi   # assignment: stop on failure
      done
    done
    ;;
  request)
    file="${1:?usage: request <file.gcode> [reason]}"; shift
    [[ "$(realpath "$file")" =~ /(designs|calibration)/[^/]+/out/[^/]+\.gcode$ ]] || die "request needs a design's G-code (designs/<name>/out/*.gcode)"
    remote="$(do_upload "$file")"
    # Runtime state, not source: out/ is generated and gitignored.
    jq -n --arg file "$remote" --arg local "${file##*/}" --arg sha "$(sha256sum "$file" | cut -d' ' -f1)" \
      --arg reason "$*" --arg at "$(date -u +%FT%TZ)" \
      '{file: $file, local: $local, sha256: $sha, reason: $reason, requestedAt: $at}' \
      > "$(dirname "$file")/print-request.json"
    echo "requested: $remote — the user starts it from the viewer"
    ;;
  print)
    file="${1:?usage: print <file.gcode> [--yes]}"; shift
    require_idle
    remote="$(do_upload "$file")"
    echo "uploaded: $remote"
    do_start "$remote" "$@"
    ;;
  start)
    remote="${1:?usage: start <remote-path> [--yes]}"; shift
    do_start "$remote" "$@"
    ;;
  pause|resume|cancel)
    api POST "/printer/print/$cmd" >/dev/null && echo "$cmd: ok"
    ;;
  *)
    sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
    [[ -z "$cmd" ]] || exit 1
    ;;
esac
