# 0006 — App shape: companion to Claude Code, agent connection pluggable

**Status:** accepted (2026-12-15)

## Context
The user's vision: open the app and see a chat like claude.ai, projects in the left menu, each
project showing its preview and the conversation where it left off, plus a print-queue page
and an active-print page. Decision 0001 rules out powering an in-app chat with the user's
claude.ai subscription (third-party products may not offer claude.ai login or plan limits
unless Anthropic approves), and an API key means paying again for what the subscription
already covers. Local models are much weaker at this kind of multi-step agent work.

## Decision
- **Now:** the agent is the user's own Claude Code (terminal, desktop app or claude.ai/code),
  on their subscription. The app is its companion and carries everything else:
  - **sidebar** — projects (designs), the queue, the active print;
  - **project page** — 3D preview, parameters, layers, `design.md`, and the agent's activity for
    that project (revisions, renders, slices, print requests), live as Claude Code works;
  - **queue** — the agent's print requests; the user accepts them into the queue, reorders,
    removes, and starts each one ("bed clear, start");
  - **active print** — progress, temperatures, the layer view at the current layer, time left,
    pause / cancel / emergency stop.
- **The chat panel is a slot** with a pluggable agent connection, so any of these can fill it
  later without rebuilding the app: in-app Claude via the Agent SDK with claude.ai sign-in *if
  Anthropic approves* (MiddleSystems to ask), the user's own API key, or a local model.
- Queue and print state live in the app's backend, outside the repo (decision 0005); for now
  that's the viewer's server and its state volume.

## Not doing
- Running Claude on the user's subscription inside the app without Anthropic's approval.
- Shipping any MiddleSystems credentials.
