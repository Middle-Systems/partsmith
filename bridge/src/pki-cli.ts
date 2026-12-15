// Certificates for the printer bridge.
//   npm run pki -w bridge -- init --names <host,ip,cidr,...>   create the CA, valid only for those
//   npm run pki -w bridge -- server <host|ip>...           server certificate for the bridge
//   npm run pki -w bridge -- client <name> --role agent|operator   (operator also gets a .p12)
//   npm run pki -w bridge -- list | revoke <name|fingerprint>
// Options: --dir <bridge dir> (default $BRIDGE_DIR or ./bridge-data)
//
// Layout: <dir>/pki/ca.key (keep it secret — ideally move it off the Pi after issuing),
// <dir>/ca.crt, <dir>/server.{key,crt}, <dir>/clients.json, <dir>/issued/<name>.{key,crt,p12}
// (hand those to the client, then delete them here).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Clients, ROLES, type Role } from './clients.ts';
import { createCA, issueClient, issueServer, toP12 } from './pki.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    names: { type: 'string' },
    role: { type: 'string' },
    days: { type: 'string' },
    p12: { type: 'boolean' },
    force: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
const dir = resolve(values.dir ?? process.env.BRIDGE_DIR ?? 'bridge-data');
const days = values.days ? Number(values.days) : undefined;
const [cmd, ...args] = positionals;

const write = (path: string, data: string | Buffer, secret = false) => {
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
    const names = (values.names ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (names.length === 0) {
      fail(
        '--names is required: every host name, IP or LAN range the bridge may be reached at, e.g.\n' +
          '  init --names printer-pi.local,192.168.1.0/24,localhost,127.0.0.1\n' +
          'The CA can only vouch for these, so trusting it in a browser cannot be abused for other sites.',
      );
    }
    const issued = createCA(names, undefined, days);
    write(join(dir, 'pki', 'ca.key'), issued.key, true);
    write(join(dir, 'ca.crt'), issued.cert);
    console.log(`CA valid until ${issued.notAfter}, only for: ${names.join(', ')}`);
    break;
  }
  case 'server': {
    if (args.length === 0) fail('give the host names and/or IPs clients will use, e.g.: server printer-pi.local 192.168.1.50');
    const issued = issueServer(ca(), args, days);
    write(join(dir, 'server.key'), issued.key, true);
    write(join(dir, 'server.crt'), issued.cert);
    console.log(`server certificate for ${args.join(', ')}, valid until ${issued.notAfter} — restart the bridge to use it`);
    break;
  }
  case 'client': {
    const [name] = args;
    const role = values.role as Role;
    if (!name || !/^[a-z0-9][a-z0-9_.-]{0,62}$/.test(name)) fail('give a client name (lowercase letters, digits, - _ .)');
    if (!ROLES.includes(role)) fail(`--role must be one of: ${ROLES.join(', ')}`);
    const authority = ca();
    const issued = issueClient(authority, name, role, days);
    const out = join(dir, 'issued');
    write(join(out, `${name}.key`), issued.key, true);
    write(join(out, `${name}.crt`), issued.cert);
    if (values.p12 || role === 'operator') {
      const password = randomBytes(12).toString('base64url');
      write(join(out, `${name}.p12`), toP12(issued, authority.cert, password, `print-me-this ${name}`), true);
      console.log(`\n.p12 password (shown once): ${password}\n`);
    }
    new Clients(join(dir, 'clients.json')).add({
      name,
      role,
      fingerprint: issued.fingerprint,
      notAfter: issued.notAfter,
      issued: new Date().toISOString(),
    });
    console.log(`added ${name} (${role}) to ${join(dir, 'clients.json')}, valid until ${issued.notAfter}`);
    console.log('hand over the files from issued/ (plus ca.crt), then delete them here');
    break;
  }
  case 'list': {
    for (const c of new Clients(join(dir, 'clients.json')).list()) {
      console.log(`${c.name.padEnd(20)} ${c.role.padEnd(9)} until ${c.notAfter.slice(0, 10)}  ${c.fingerprint}`);
    }
    break;
  }
  case 'revoke': {
    const [target] = args;
    if (!target) fail('give a client name or fingerprint');
    const gone = new Clients(join(dir, 'clients.json')).remove(target);
    if (gone.length === 0) fail(`no client ${target}`);
    gone.forEach((c) => console.log(`revoked ${c.name} (${c.role}) — takes effect on its next request`));
    break;
  }
  default:
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 11).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    if (cmd && cmd !== 'help') process.exit(1);
}
