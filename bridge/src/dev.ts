// Try the bridge without a printer: a fake Moonraker plus the real bridge on https://localhost:8443.
//   npm run dev -w bridge
// First run creates localhost certificates in bridge/dev-data/ (gitignored), including a
// "dev-agent" client certificate. Fake printer only: these keys sit inside the repo.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Audit } from '@partsmith/agent-auth/audit';
import { Bridge } from './bridge.ts';
import { Clients } from '@partsmith/agent-auth/clients';
import { startFakeMoonraker } from '@partsmith/printer/fake-moonraker';
import { Moonraker } from '@partsmith/printer/moonraker';
import { createCA, issueClient, issueServer } from '@partsmith/agent-auth/pki';
import { createServer } from './server.ts';

const dir = fileURLToPath(new URL('../dev-data/', import.meta.url));
const file = (f: string) => join(dir, f);

if (!existsSync(file('issued/dev-agent.crt'))) {
  mkdirSync(join(dir, 'issued'), { recursive: true, mode: 0o700 });
  const ca = createCA('partsmith DEV bridge CA');
  const server = issueServer(ca, ['localhost', '127.0.0.1', '::1']);
  const agent = issueClient(ca, 'dev-agent');
  writeFileSync(file('ca.key'), ca.key, { mode: 0o600 });
  writeFileSync(file('ca.crt'), ca.cert);
  writeFileSync(file('server.key'), server.key, { mode: 0o600 });
  writeFileSync(file('server.crt'), server.cert);
  writeFileSync(file('issued/dev-agent.key'), agent.key, { mode: 0o600 });
  writeFileSync(file('issued/dev-agent.crt'), agent.cert);
  writeFileSync(file('clients.json'), JSON.stringify({ clients: [{ name: 'dev-agent', fingerprint: agent.fingerprint, notAfter: agent.notAfter, issued: new Date().toISOString() }] }, null, 2));
  console.log(`created dev certificates in ${dir}`);
}

const fake = await startFakeMoonraker(Number(process.env.FAKE_MOONRAKER_PORT ?? 7125));
const bridge = new Bridge(
  new Moonraker(fake.url),
  { maxNozzleC: Number(process.env.MAX_NOZZLE_C ?? 240), maxBedC: Number(process.env.MAX_BED_C ?? 110) },
  new Audit(file('audit.jsonl')),
);
const app = await createServer({
  bridge,
  clients: new Clients(file('clients.json')),
  tls: { key: readFileSync(file('server.key'), 'utf8'), cert: readFileSync(file('server.crt'), 'utf8'), ca: readFileSync(file('ca.crt'), 'utf8') },
});
await app.listen({ port: Number(process.env.PORT ?? 8443), host: process.env.HOST ?? '0.0.0.0' });
console.log(`dev bridge on https://localhost:${process.env.PORT ?? 8443} (fake Moonraker ${fake.url}); state in ${dir}`);
