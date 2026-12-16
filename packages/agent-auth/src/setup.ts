// First start: create whatever certificates are missing in BRIDGE_DIR, in the same layout as
// `npm run pki` (pki/ca.key, ca.crt, server.{crt,key}, clients.json, issued/<agent>.{crt,key}).
// Existing files are never replaced, so restarts and rebuilds keep the same certificates.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Clients } from './clients.ts';
import { createCA, issueClient, issueServer } from './pki.ts';

export function ensureCertificates(dir: string, opts: { serverNames: string[]; agent: string }): string[] {
  const created: string[] = [];
  const file = (f: string) => join(dir, f);
  const write = (f: string, data: string, secret = false) => {
    mkdirSync(join(file(f), '..'), { recursive: true, mode: 0o700 });
    writeFileSync(file(f), data, { mode: secret ? 0o600 : 0o644 });
    created.push(f);
  };

  if (!existsSync(file('pki/ca.key')) || !existsSync(file('ca.crt'))) {
    if (existsSync(file('server.crt')) || existsSync(file('clients.json'))) {
      throw new Error(`${dir} has certificates but no CA (pki/ca.key, ca.crt); refusing to guess — move them away or restore the CA`);
    }
    const ca = createCA();
    write('pki/ca.key', ca.key, true);
    write('ca.crt', ca.cert);
  }
  const ca = { key: readFileSync(file('pki/ca.key'), 'utf8'), cert: readFileSync(file('ca.crt'), 'utf8') };

  if (!existsSync(file('server.crt')) || !existsSync(file('server.key'))) {
    const server = issueServer(ca, opts.serverNames);
    write('server.key', server.key, true);
    write('server.crt', server.cert);
  }

  const clients = new Clients(file('clients.json'));
  if (!existsSync(file('clients.json')) || !existsSync(file(`issued/${opts.agent}.crt`))) {
    const agent = issueClient(ca, opts.agent);
    write(`issued/${opts.agent}.key`, agent.key, true);
    write(`issued/${opts.agent}.crt`, agent.cert);
    clients.add({ name: opts.agent, fingerprint: agent.fingerprint, notAfter: agent.notAfter, issued: new Date().toISOString() });
    created.push('clients.json');
  }
  return created;
}
