// Try the app server locally: agent listener on https://localhost:8766 (mutual TLS), user listener
// on http://127.0.0.1:8767 for a dev viewer (APP_SERVER_URL=http://127.0.0.1:8767).
//   npm run dev -w app-server
// First run creates localhost certificates in app-server/dev-data/ (gitignored), including a
// "dev-agent" client certificate. Development only: here the agent and the user listener share a
// machine, so nothing stops a process there from answering — the deployment keeps them apart.
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Audit } from '@partsmith/agent-auth/audit';
import { Clients } from '@partsmith/agent-auth/clients';
import { ensureCertificates } from '@partsmith/agent-auth/setup';
import { Asks } from './asks.ts';
import { createAgentServer, createUserServer } from './server.ts';

const dir = fileURLToPath(new URL('../dev-data/', import.meta.url));
const file = (f: string) => join(dir, f);
const created = ensureCertificates(dir, { serverNames: ['localhost', '127.0.0.1', '::1'], agent: 'dev-agent' });
if (created.length) console.log(`created dev certificates in ${dir}: ${created.join(', ')}`);

const asks = new Asks({ path: file('state.json'), audit: new Audit(file('audit.jsonl')) });
const agent = await createAgentServer({
  asks,
  clients: new Clients(file('clients.json')),
  tls: { key: readFileSync(file('server.key'), 'utf8'), cert: readFileSync(file('server.crt'), 'utf8'), ca: readFileSync(file('ca.crt'), 'utf8') },
});
const user = await createUserServer({ asks });
const agentPort = Number(process.env.AGENT_PORT ?? 8766);
const userPort = Number(process.env.USER_PORT ?? 8767);
await agent.listen({ port: agentPort, host: '127.0.0.1' });
await user.listen({ port: userPort, host: '127.0.0.1' });
console.log(`dev app server: agent https://localhost:${agentPort} (certs in ${dir}), user http://127.0.0.1:${userPort}`);
