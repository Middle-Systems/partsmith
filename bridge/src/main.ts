// print-me-this printer bridge. Runs next to Moonraker (on the Pi).
//   node src/main.ts
// Env:
//   BRIDGE_DIR        state + certificates (default ./bridge-data): server.key, server.crt, ca.crt,
//                     clients.json (from `npm run pki`), approvals.json, audit.jsonl
//   MAX_NOZZLE_C, MAX_BED_C   the printer's hard limits — required, no defaults
//   MOONRAKER_URL     default http://127.0.0.1:7125;  MOONRAKER_API_KEY optional
//   VIEWER_ORIGINS    comma-separated origins of the viewer, e.g. http://127.0.0.1:5173
//   PORT (8443), HOST (0.0.0.0)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Approvals, Audit } from './approvals.ts';
import { Bridge } from './bridge.ts';
import { Clients } from './clients.ts';
import { Moonraker } from './moonraker.ts';
import { createServer } from './server.ts';

function required(name: string): number {
  const v = Number(process.env[name]);
  if (!process.env[name] || !Number.isFinite(v) || v <= 0) {
    console.error(`${name} is required (the printer's hard limit in °C)`);
    process.exit(1);
  }
  return v;
}

const dir = resolve(process.env.BRIDGE_DIR ?? 'bridge-data');
const limits = { maxNozzleC: required('MAX_NOZZLE_C'), maxBedC: required('MAX_BED_C') };
const read = (f: string) => {
  try {
    return readFileSync(join(dir, f), 'utf8');
  } catch {
    console.error(`missing ${join(dir, f)} — create certificates with: npm run pki -w bridge -- --help`);
    process.exit(1);
  }
};

const bridge = new Bridge(
  new Moonraker(process.env.MOONRAKER_URL ?? 'http://127.0.0.1:7125', process.env.MOONRAKER_API_KEY),
  limits,
  new Approvals(join(dir, 'approvals.json')),
  new Audit(join(dir, 'audit.jsonl')),
);
const app = await createServer({
  bridge,
  clients: new Clients(join(dir, 'clients.json')),
  tls: { key: read('server.key'), cert: read('server.crt'), ca: read('ca.crt') },
  viewerOrigins: (process.env.VIEWER_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
});
await app.listen({ port: Number(process.env.PORT ?? 8443), host: process.env.HOST ?? '0.0.0.0' });
app.log.info({ dir, limits }, 'printer bridge ready');
