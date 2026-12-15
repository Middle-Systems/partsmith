// Try the bridge without a printer: a fake Moonraker plus the real bridge on https://localhost:8443.
//   npm run dev -w bridge
// First run creates certificates for localhost in bridge/dev-data/ (gitignored): an agent and an
// operator ("operator.p12", password printed once) to import into your browser.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Approvals, Audit } from './approvals.ts';
import { Bridge } from './bridge.ts';
import { Clients } from './clients.ts';
import { startFakeMoonraker } from './fake-moonraker.ts';
import { Moonraker } from './moonraker.ts';
import { createCA, issueClient, issueServer, toP12 } from './pki.ts';
import { createServer } from './server.ts';

const dir = fileURLToPath(new URL('../dev-data/', import.meta.url));
const file = (f: string) => join(dir, f);

if (!existsSync(file('ca.crt'))) {
  mkdirSync(join(dir, 'issued'), { recursive: true, mode: 0o700 });
  const ca = createCA(['localhost', '127.0.0.1', '::1'], 'print-me-this DEV bridge CA (localhost only)');
  const server = issueServer(ca, ['localhost', '127.0.0.1', '::1']);
  writeFileSync(file('ca.key'), ca.key, { mode: 0o600 });
  writeFileSync(file('ca.crt'), ca.cert);
  writeFileSync(file('server.key'), server.key, { mode: 0o600 });
  writeFileSync(file('server.crt'), server.cert);
  const clients = new Clients(file('clients.json'));
  for (const [name, role] of [['dev-agent', 'agent'], ['dev-operator', 'operator']] as const) {
    const c = issueClient(ca, name, role);
    writeFileSync(file(`issued/${name}.key`), c.key, { mode: 0o600 });
    writeFileSync(file(`issued/${name}.crt`), c.cert);
    clients.add({ name, role, fingerprint: c.fingerprint, notAfter: c.notAfter, issued: new Date().toISOString() });
    if (role === 'operator') {
      const password = randomBytes(9).toString('base64url');
      writeFileSync(file('issued/dev-operator.p12'), toP12(c, ca.cert, password, 'print-me-this dev operator'));
      writeFileSync(file('issued/dev-operator.p12.password.txt'), password + '\n', { mode: 0o600 });
    }
  }
  console.log(`created dev certificates in ${dir}`);
}

const fake = await startFakeMoonraker(Number(process.env.FAKE_MOONRAKER_PORT ?? 7125));
const bridge = new Bridge(
  new Moonraker(fake.url),
  { maxNozzleC: Number(process.env.MAX_NOZZLE_C ?? 240), maxBedC: Number(process.env.MAX_BED_C ?? 110) },
  new Approvals(file('approvals.json')),
  new Audit(file('audit.jsonl')),
);
const app = await createServer({
  bridge,
  clients: new Clients(file('clients.json')),
  tls: { key: readFileSync(file('server.key'), 'utf8'), cert: readFileSync(file('server.crt'), 'utf8'), ca: readFileSync(file('ca.crt'), 'utf8') },
  viewerOrigins: (process.env.VIEWER_ORIGINS ?? 'http://127.0.0.1:5173,http://localhost:5173').split(','),
});
await app.listen({ port: Number(process.env.PORT ?? 8443), host: process.env.HOST ?? '0.0.0.0' });
console.log(`dev bridge on https://localhost:${process.env.PORT ?? 8443} (fake Moonraker ${fake.url}); state in ${dir}`);
