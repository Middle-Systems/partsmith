// Certificates for the printer bridge.
//   npm run pki -w bridge -- init                        create the CA
//   npm run pki -w bridge -- server <host|ip>...         server certificate for the bridge
//   npm run pki -w bridge -- client <name>               client certificate for an agent
//   npm run pki -w bridge -- list | revoke <name|fingerprint>
// Options: --dir <bridge dir> (default $BRIDGE_DIR or ./bridge-data), --days <n>
//
// Layout: <dir>/pki/ca.key (keep it secret), <dir>/ca.crt, <dir>/server.{key,crt},
// <dir>/clients.json, <dir>/issued/<name>.{key,crt} (hand those to the agent's host — e.g. as
// kennel secrets — then delete them here). Never keep any of this inside the workshop repo:
// kennel mounts the repo into the agent's sandbox.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Clients } from '@partsmith/agent-auth/clients';
import { createCA, issueClient, issueServer } from '@partsmith/agent-auth/pki';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    days: { type: 'string' },
    force: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
const dir = resolve(values.dir ?? process.env.BRIDGE_DIR ?? 'bridge-data');
const days = values.days ? Number(values.days) : undefined;
const [cmd, ...args] = positionals;

const write = (path: string, data: string, secret = false) => {
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  writeFileSync(path, data, { mode: secret ? 0o600 : 0o644 });
  console.log(`wrote ${path}`);
};
const ca = () => {
  const keyPath = join(dir, 'pki', 'ca.key');
  if (!existsSync(keyPath)) fail(`no CA in ${dir} — run "init" first (or point --dir at it)`);
  return { key: readFileSync(keyPath, 'utf8'), cert: readFileSync(join(dir, 'ca.crt'), 'utf8') };
};
function fail(msg: string): never {
  console.error(`error: ${msg}`);
  process.exit(1);
}

switch (values.help ? 'help' : cmd) {
  case 'init': {
    if (existsSync(join(dir, 'pki', 'ca.key')) && !values.force) fail(`a CA already exists in ${dir} (--force replaces it and invalidates every certificate)`);
    const issued = createCA(undefined, days);
    write(join(dir, 'pki', 'ca.key'), issued.key, true);
    write(join(dir, 'ca.crt'), issued.cert);
    console.log(`CA valid until ${issued.notAfter}`);
    break;
  }
  case 'server': {
    if (args.length === 0) fail('give the host names and/or IPs agents will use, e.g.: server printer-pi.local 192.168.1.50');
    const issued = issueServer(ca(), args, days);
    write(join(dir, 'server.key'), issued.key, true);
    write(join(dir, 'server.crt'), issued.cert);
    console.log(`server certificate for ${args.join(', ')}, valid until ${issued.notAfter} — restart the bridge to use it`);
    break;
  }
  case 'client': {
    const [name] = args;
    if (!name || !/^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name)) fail('give a client name (lowercase letters, digits, - _ .)');
    const issued = issueClient(ca(), name, days);
    write(join(dir, 'issued', `${name}.key`), issued.key, true);
    write(join(dir, 'issued', `${name}.crt`), issued.cert);
    new Clients(join(dir, 'clients.json')).add({
      name,
      fingerprint: issued.fingerprint,
      notAfter: issued.notAfter,
      issued: new Date().toISOString(),
    });
    console.log(`added ${name} to ${join(dir, 'clients.json')}, valid until ${issued.notAfter}`);
    console.log('give the agent issued/<name>.{crt,key} and ca.crt, then delete them here');
    break;
  }
  case 'list': {
    for (const c of new Clients(join(dir, 'clients.json')).list()) {
      console.log(`${c.name.padEnd(20)} until ${c.notAfter.slice(0, 10)}  ${c.fingerprint}`);
    }
    break;
  }
  case 'revoke': {
    const [target] = args;
    if (!target) fail('give a client name or fingerprint');
    const gone = new Clients(join(dir, 'clients.json')).remove(target);
    if (gone.length === 0) fail(`no client ${target}`);
    gone.forEach((c) => console.log(`revoked ${c.name} — takes effect on its next request`));
    break;
  }
  default:
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    if (cmd && cmd !== 'help') process.exit(1);
}
