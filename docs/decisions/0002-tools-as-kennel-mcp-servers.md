# 0002 — Tools and printer access as kennel MCP servers

**Status:** accepted (2026-12-14); depends on kennel's MCP-server support (in progress)

## Context
kennel's gateway never connects to private/LAN addresses, with no override — so a sandboxed agent
couldn't reach Moonraker, nor a third-party Klipper MCP server. Loosening the gateway would break
kennel's guarantee ("no route out except through components the agent can't modify").

## Decision
- kennel gains MCP servers as hardened containers on the sandbox network, each with declared
  egress and scoped secrets; `.mcp.json` is generated and protected. Two modes: a local MCP
  container, or a connector pinned to one remote MCP endpoint on the LAN.
- This project ships **cad-tools**, **slicer** and **printer-bridge** MCP servers.
- printer-bridge runs always-on near the printer (e.g. the Pi), owns the safety rules, approvals,
  camera and monitoring; kennel reaches it via a connector. Rules live in its code, not in prompts.
- Moving the slicer into its own container lets us pin a current slicer (see lessons learned).
