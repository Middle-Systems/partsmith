import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Clients } from './clients.ts';
import { ensureCertificates } from './setup.ts';

test('first start creates everything; restarts keep it; a CA-less setup is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'setup-test-'));
  try {
    const opts = { serverNames: ['printer'], agent: 'kennel-agent' };
    assert.equal(ensureCertificates(dir, opts).length, 7);
    const server = new X509Certificate(readFileSync(join(dir, 'server.crt')));
    assert.ok(server.checkHost('printer'));
    const agent = new X509Certificate(readFileSync(join(dir, 'issued/kennel-agent.crt')));
    assert.ok(new Clients(join(dir, 'clients.json')).lookup(agent.fingerprint256));

    const before = statSync(join(dir, 'server.crt')).mtimeMs;
    assert.deepEqual(ensureCertificates(dir, opts), []);
    assert.equal(statSync(join(dir, 'server.crt')).mtimeMs, before);

    unlinkSync(join(dir, 'pki/ca.key'));
    assert.throws(() => ensureCertificates(dir, opts), /no CA/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
