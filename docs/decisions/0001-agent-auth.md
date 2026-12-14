# 0001 — How the agent authenticates with Claude

**Status:** accepted (2026-12-14)

## Context
The user wanted the app to run on the user's Claude subscription. Anthropic's Agent SDK docs:
"Unless previously approved, Anthropic does not allow third party developers to offer claude.ai
login or rate limits for their products, including agents built on the Claude Agent SDK." Its
terms also bar apps from collecting or intermediating Claude.ai credentials. Using Claude Code
directly with one's own subscription is normal, supported use.

## Decision
- **Default mode:** the user runs **Claude Code** (CLI, desktop or web) with their own login. It
  is the agent; it connects to this project's MCP servers; the app provides visuals and
  approvals. The app never sees Claude credentials.
- **Optional mode:** chat inside the app via the **Claude Agent SDK** with the user's **own API key**
  (billed per use; show cost in the UI; budgets in the approval policy).
- Keep the agent connection pluggable; revisit if Anthropic offers an approved route.
- Branding: "Claude Code" may not be used as the product's name.

## Sources
- https://code.claude.com/docs/en/agent-sdk/overview
- Re-check Anthropic's support pages for plan/API-credit changes before relying on secondary reports.
