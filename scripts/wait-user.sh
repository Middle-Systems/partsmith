#!/usr/bin/env bash
# Wait until the user answers a question or proposal, or sends a note, in the viewer — then print
# what came in (JSON) and exit. The agent runs it in the background (`make wait-user`) after
# ask_user / propose_change, and picks up again when it exits.
#   scripts/wait-user.sh [after-cursor]
# Env: PARTSMITH_URL  the app server's agent side (default http://partsmith:8080: kennel's proxy,
#                     which presents the agent's client certificate)
#      WAIT_TIMEOUT   give up after this many seconds (default 3600; exit 3)
#      PARTSMITH_CURL_ARGS  extra curl arguments, e.g. dev certificates (app-server/README.md)
set -euo pipefail
base="${PARTSMITH_URL:-http://partsmith:8080}"
timeout="${WAIT_TIMEOUT:-3600}"
read -r -a extra <<< "${PARTSMITH_CURL_ARGS:-}"

inbox() { # inbox <after> <wait seconds>
  curl -fsS --max-time 40 "${extra[@]}" "${base%/}/agent/inbox?after=$1&wait=$2" \
    || { echo "error: can't reach the app server at $base (is the \"partsmith\" MCP server set up in kennel?)" >&2; exit 2; }
}

after="${1:-}"
[[ -n "$after" ]] || after="$(inbox 0 0 | jq -r .cursor)" # from now on
deadline=$(( $(date +%s) + timeout ))
while (( $(date +%s) < deadline )); do
  box="$(inbox "$after" 25)"
  if [[ "$(jq '(.answered | length) + (.notes | length)' <<< "$box")" != 0 ]]; then
    jq '{cursor, answered: [.answered[] | {id, kind, design, status, question: .text, answer, cancelReason}], notes}' <<< "$box"
    exit 0
  fi
done
echo "no answer within ${timeout}s; still open: $(inbox "$after" 0 | jq '.open | length')" >&2
exit 3
