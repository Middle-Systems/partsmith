import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCA, issueClient, issueServer } from './pki.ts';

const openssl = (() => {
  try {
    execFileSync('openssl', ['version']);
    return true;
  } catch {
    return false;
  }
})();

test('the CA only vouches for its permitted names (checked by OpenSSL)', { skip: !openssl && 'openssl not installed' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pki-test-'));
  try {
    const ca = createCA(['printer-pi.local', '192.168.1.0/24', '::1']);
    writeFileSync(join(dir, 'ca'), ca.cert);
    const verify = (name: string, pem: string) => {
      writeFileSync(join(dir, name), pem);
      try {
        execFileSync('openssl', ['verify', '-CAfile', join(dir, 'ca'), join(dir, name)], { stdio: 'pipe' });
        return true;
      } catch {
        return false;
      }
    };
    assert.equal(verify('ok', issueServer(ca, ['printer-pi.local', '192.168.1.50', '::1']).cert), true);
    assert.equal(verify('dns', issueServer(ca, ['bank.example.com']).cert), false);
    assert.equal(verify('ip', issueServer(ca, ['192.168.2.1']).cert), false);
    assert.equal(verify('client', issueClient(ca, 'kennel-agent', 'agent').cert), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects malformed permitted names', () => {
  assert.throws(() => createCA([]));
  assert.throws(() => createCA(['not a host']));
  assert.throws(() => createCA(['10.0.0.0/33']));
});
