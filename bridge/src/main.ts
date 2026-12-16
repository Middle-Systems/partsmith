// partsmith printer bridge: the agent's MCP server for the printer.
//   node src/main.ts
// Run by kennel as an MCP container (bridge/README.md), or standalone next to Moonraker.
//
// Env (files can come from kennel secrets via path_env):
//   BRIDGE_TLS_CERT_FILE, BRIDGE_TLS_KEY_FILE   the bridge's server certificate and key
//   BRIDGE_CA_FILE                              CA that signed the agent's client certificate
//   BRIDGE_CLIENTS_FILE                         clients.json: allowed agent certificates
//   BRIDGE_DIR      instead of the four above: a directory with server.crt, server.key, ca.crt,
//                   clients.json (`npm run pki`) — never inside the workshop repo
//   BRIDGE_AUTO_INIT=1  with BRIDGE_DIR: create missing certificates on start (never replaces any);
//                   BRIDGE_SERVER_NAMES (default "printer"), BRIDGE_AGENT (default "kennel-agent")
//   BRIDGE_AUDIT_FILE   append the audit log here (default: stdout, one JSON line per event)
//   MAX_NOZZLE_C, MAX_BED_C   the printer's hard limits — required, no defaults
//   MOONRAKER_URL (default http://127.0.0.1:7125), MOONRAKER_API_KEY or MOONRAKER_API_KEY_FILE
//   PORT (8765), HOST (0.0.0.0)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Audit } from '@partsmith/agent-auth/audit';
import { Bridge } from './bridge.ts';
import { Clients } from '@partsmith/agent-auth/clients';
import { Moonraker } from '@partsmith/printer/moonraker';
import { ensureCertificates } from '@partsmith/agent-auth/setup';
import { createServer } from './server.ts';

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function limit(name: string): number {
  const v = Number(process.env[name]);
  if (!process.env[name] || !Number.isFinite(v) || v <= 0) fail(`${name} is required (the printer's hard limit in °C)`);
  return v;
}

const dir = process.env.BRIDGE_DIR ? resolve(process.env.BRIDGE_DIR) : undefined;
/** Path from <VAR>, else <BRIDGE_DIR>/<file>. */
function path(envVar: string, file: string): string {
  const p = process.env[envVar] ?? (dir ? join(dir, file) : undefined);
  if (!p) fail(`${envVar} (or BRIDGE_DIR) is required — see bridge/README.md`);
  return p;
}
function read(envVar: string, file: string): string {
  const p = path(envVar, file);
  try {
    return readFileSync(p, 'utf8');
  } catch (err) {
    fail(`can't read ${p} (${envVar}): ${(err as Error).message}`);
  }
}

const limits = { maxNozzleC: limit('MAX_NOZZLE_C'), maxBedC: limit('MAX_BED_C') };
if (process.env.BRIDGE_AUTO_INIT === '1') {
  if (!dir) fail('BRIDGE_AUTO_INIT needs BRIDGE_DIR');
  try {
    const created = ensureCertificates(dir, {
      serverNames: (process.env.BRIDGE_SERVER_NAMES ?? 'printer').split(',').map((n) => n.trim()).filter(Boolean),
      agent: process.env.BRIDGE_AGENT ?? 'kennel-agent',
    });
    if (created.length) console.log(`created certificates in ${dir}: ${created.join(', ')}`);
  } catch (err) {
    fail(`certificate setup in ${dir}: ${(err as Error).message}`);
  }
}
const apiKey = process.env.MOONRAKER_API_KEY_FILE
  ? readFileSync(process.env.MOONRAKER_API_KEY_FILE, 'utf8').trim()
  : process.env.MOONRAKER_API_KEY;
const auditFile = process.env.BRIDGE_AUDIT_FILE ?? (dir ? join(dir, 'audit.jsonl') : undefined);

const bridge = new Bridge(
  new Moonraker(process.env.MOONRAKER_URL ?? 'http://127.0.0.1:7125', apiKey),
  limits,
  new Audit(auditFile),
);
const app = await createServer({
  bridge,
  clients: new Clients(path('BRIDGE_CLIENTS_FILE', 'clients.json')),
  tls: {
    key: read('BRIDGE_TLS_KEY_FILE', 'server.key'),
    cert: read('BRIDGE_TLS_CERT_FILE', 'server.crt'),
    ca: read('BRIDGE_CA_FILE', 'ca.crt'),
  },
});
await app.listen({ port: Number(process.env.PORT ?? 8765), host: process.env.HOST ?? '0.0.0.0' });
app.log.info({ limits, moonraker: process.env.MOONRAKER_URL, audit: auditFile ?? 'stdout' }, 'printer bridge ready');
