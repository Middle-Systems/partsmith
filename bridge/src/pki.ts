// A small private CA for the bridge: the CA, the bridge's server certificate, and client
// certificates for agents, whose fingerprints go into the clients.json allowlist (clients.ts).
import { generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import forge from 'node-forge';

export interface Issued {
  key: string; // PEM
  cert: string; // PEM
  fingerprint: string; // SHA-256, as Node's TLS reports it (AA:BB:...)
  notAfter: string; // ISO date
}

interface CA {
  key: string;
  cert: string;
}

const DAY = 24 * 60 * 60 * 1000;

function rsaKey(): { pem: string; key: forge.pki.rsa.PrivateKey; pub: forge.pki.rsa.PublicKey } {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 3072,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const key = forge.pki.privateKeyFromPem(privateKey) as forge.pki.rsa.PrivateKey;
  return { pem: privateKey, key, pub: forge.pki.setRsaPublicKey(key.n, key.e) };
}

function baseCert(pub: forge.pki.PublicKey, days: number, cn: string) {
  const cert = forge.pki.createCertificate();
  const serial = randomBytes(16);
  serial[0] &= 0x7f; // positive
  cert.publicKey = pub;
  cert.serialNumber = serial.toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 5 * 60 * 1000); // tolerate small clock skew
  cert.validity.notAfter = new Date(Date.now() + days * DAY);
  cert.setSubject([
    { name: 'commonName', value: cn },
    { name: 'organizationName', value: 'print-me-this' },
  ]);
  return cert;
}

function finish(cert: forge.pki.Certificate, signer: forge.pki.rsa.PrivateKey, keyPem: string): Issued {
  cert.sign(signer, forge.md.sha256.create());
  const pem = forge.pki.certificateToPem(cert);
  const x = new X509Certificate(pem);
  return { key: keyPem, cert: pem, fingerprint: x.fingerprint256, notAfter: new Date(x.validTo).toISOString() };
}

export function createCA(name = 'print-me-this bridge CA', days = 3650): Issued {
  const k = rsaKey();
  const cert = baseCert(k.pub, days, name);
  cert.setIssuer(cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  return finish(cert, k.key, k.pem);
}

function issue(ca: CA, cn: string, days: number, extensions: object[]): Issued {
  const caCert = forge.pki.certificateFromPem(ca.cert);
  const caKey = forge.pki.privateKeyFromPem(ca.key) as forge.pki.rsa.PrivateKey;
  const k = rsaKey();
  const cert = baseCert(k.pub, days, cn);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    ...extensions,
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: caCert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  return finish(cert, caKey, k.pem);
}

/** Server certificate for the bridge; `names` are the host names and IPs agents connect to. */
export function issueServer(ca: CA, names: string[], days = 825): Issued {
  if (names.length === 0) throw new Error('at least one host name or IP is required');
  return issue(ca, names[0], days, [
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: names.map((n) => (isIP(n) ? { type: 7, ip: n } : { type: 2, value: n })) },
  ]);
}

/** Client certificate for an agent. */
export function issueClient(ca: CA, name: string, days = 730): Issued {
  return issue(ca, name, days, [{ name: 'extKeyUsage', clientAuth: true }]);
}
