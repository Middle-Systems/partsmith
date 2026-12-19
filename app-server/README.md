# partsmith app server

The agent's questions and design proposals, and the user's answers (`docs/decisions/0007`).

- **Agent listener** (8766): HTTPS with mutual TLS; MCP at `/mcp` (`ask_user`, `propose_change`,
  `send_message`, `check_inbox`, `cancel_ask`) and `GET /agent/inbox?after=&wait=` for `make wait-user`.
- **User listener** (8767): plain HTTP for the viewer's server only — publish it nowhere.

Deployed with the viewer: `deploy/README.md`. Certificates: the bridge's tooling works on this
directory too (`npm run pki -w bridge -- list --dir ~/.config/kennel/partsmith-app`).

## Development (in the sandbox)
```sh
npm run dev -w app-server                    # dev certificates in app-server/dev-data/
APP_SERVER_URL=http://127.0.0.1:8767 npm run dev -w viewer
npm run agent -w app-server -- ask_user '{"question":"2 or 3 mm walls?","options":["2 mm","3 mm"]}'
npm run agent -w app-server -- check_inbox '{}'
D=app-server/dev-data
PARTSMITH_URL=https://localhost:8766 \
  PARTSMITH_CURL_ARGS="--cacert $D/ca.crt --cert $D/issued/dev-agent.crt --key $D/issued/dev-agent.key" make wait-user
```
Here the agent and the user listener share a machine, so this proves the flow, not the isolation.
