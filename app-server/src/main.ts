// partsmith app server: questions, design proposals and notes between the agent and the user.
//   node src/main.ts
// Runs next to the viewer (deploy/compose.yaml). The agent reaches the agent listener through
// kennel's proxy as the "partsmith" MCP server; the viewer's server reaches the user listener.
//
// Env:
//   APP_DIR        certificates and state: server.crt, server.key, ca.crt, clients.json, state.json,
//                  audit.jsonl — never inside the workshop repo (kennel mounts it into the sandbox)
//   APP_AUTO_INIT=1  create missing certificates on start (never replaces any);
//                  APP_SERVER_NAMES (default "partsmith"), APP_AGENT (default "kennel-agent")
//   AGENT_PORT (8766), USER_PORT (8767), HOST (0.0.0.0)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Audit } from '@partsmith/agent-auth/audit';
import { Clients } from '@partsmith/agent-auth/clients';
import { ensureCertificates } from '@partsmith/agent-auth/setup';
import { Asks } from './asks.ts';
import { createAgentServer, createUserServer } from './server.ts';

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

if (!process.env.APP_DIR) fail('APP_DIR is required — see app-server/README.md');
const dir = resolve(process.env.APP_DIR);
const file = (f: string) => join(dir, f);

if (process.env.APP_AUTO_INIT === '1') {
  try {
    const created = ensureCertificates(dir, {
      serverNames: (process.env.APP_SERVER_NAMES ?? 'partsmith').split(',').map((n) => n.trim()).filter(Boolean),
      agent: process.env.APP_AGENT ?? 'kennel-agent',
    });
    if (created.length) console.log(`created certificates in ${dir}: ${created.join(', ')}`);
  } catch (err) {
    fail(`certificate setup in ${dir}: ${(err as Error).message}`);
  }
}
const read = (f: string) => {
  try {
    return readFileSync(file(f), 'utf8');
  } catch (err) {
    fail(`can't read ${file(f)}: ${(err as Error).message} (APP_AUTO_INIT=1 creates it)`);
  }
};

const asks = new Asks({ path: file('state.json'), audit: new Audit(file('audit.jsonl')) });
const host = process.env.HOST ?? '0.0.0.0';
const agent = await createAgentServer({
  asks,
  clients: new Clients(file('clients.json')),
  tls: { key: read('server.key'), cert: read('server.crt'), ca: read('ca.crt') },
});
const user = await createUserServer({ asks });
await agent.listen({ port: Number(process.env.AGENT_PORT ?? 8766), host });
await user.listen({ port: Number(process.env.USER_PORT ?? 8767), host });
agent.log.info({ dir }, 'app server ready');
