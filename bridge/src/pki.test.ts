import { test } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { createCA, issueClient, issueServer } from './pki.ts';

test('server and client certificates chain to the CA with the right usages', () => {
  const ca = createCA();
  const caX = new X509Certificate(ca.cert);
  assert.equal(caX.ca, true);

  const server = new X509Certificate(issueServer(ca, ['printer-pi.local', '192.168.1.50']).cert);
  assert.ok(server.verify(caX.publicKey) && server.checkIssued(caX));
  assert.equal(server.subjectAltName, 'DNS:printer-pi.local, IP Address:192.168.1.50');
  assert.equal(server.checkHost('printer-pi.local'), 'printer-pi.local');
  assert.equal(server.checkIP('192.168.1.50'), '192.168.1.50');
  assert.deepEqual(server.keyUsage, ['1.3.6.1.5.5.7.3.1']); // serverAuth

  const agent = issueClient(ca, 'kennel-agent');
  const agentX = new X509Certificate(agent.cert);
  assert.ok(agentX.verify(caX.publicKey));
  assert.deepEqual(agentX.keyUsage, ['1.3.6.1.5.5.7.3.2']); // clientAuth
  assert.equal(agent.fingerprint, agentX.fingerprint256);

  const other = createCA('someone else');
  assert.equal(agentX.verify(new X509Certificate(other.cert).publicKey), false);
});
