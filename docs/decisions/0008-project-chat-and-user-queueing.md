# 0008 — Project chat and queueing from the viewer

**Status:** accepted (2026-12-18)

## Context
Twice in one day the conversation stalled on the agent's side: once a reply went to the terminal
while the user was in the viewer, once a print finished with no open question for the result and no
print request for the next part. The user asked for two ways to keep going without the agent:
a button to put a model in the print queue, and a chat box on each project.

## Decision
- **"Add to print queue" on every sliced file** (project page → Slicing). The viewer's server reads
  `designs/<name>/out/<file>.gcode`, runs the same guard as the bridge (sliced, within
  `MAX_NOZZLE_C` / `MAX_BED_C`, no configuration/firmware commands), uploads it to the printer under
  the pipeline's name (`<folder>/<design>[_<part>]_<MATERIAL>.gcode`, as `scripts/moonraker.sh`)
  and puts it straight into the queue with its SHA-256 (`source: "user"`). It does not start:
  "Start print" re-checks the printer's copy against that hash, as for the agent's requests. It
  refuses to overwrite a file the printer is printing.
  The click is the user's in the same way "Start print" is (decision 0005: the agent can't reach
  the viewer), so no request from the agent is needed. The G-code itself comes from the repo,
  which the agent writes — exactly as with its requests; the guard and the hash check are what
  make that safe, and they are unchanged.
- **A conversation per project** (project page → Chat; general one on the Agent page). It shows the
  agent's questions and proposals with the answers, the user's notes, and a new kind of item: the
  agent's **messages** (`send_message` tool: plain text, same checks as every other agent text,
  never in the agent's inbox as if the user had said it). The box sends a note on the design over
  the existing user-only path (viewer server → app server's user listener).
- **Listening indicator.** The agent only acts when the user types in Claude Code or a background
  command ends, so a note wakes it only while `make wait-user` runs. The app server marks the agent
  as listening while it long-polls its inbox (and 10 s after), and the chat says so plainly:
  "listening: reaches it right away", or "not listening: kept for its next check; nudge it in
  Claude Code". No pretending the chat is live when it isn't.

## Not doing
- Waking or starting Claude Code from the viewer: nothing in the app may drive the user's terminal.
  A note waits until the agent checks in.
- Letting the agent queue (or "add") prints itself: it still asks with `make request-print`.
