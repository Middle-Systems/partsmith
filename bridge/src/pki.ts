// A small private CA for the bridge: the CA, the bridge's server certificate, and client
// certificates whose fingerprints go into the clients.json allowlist (see clients.ts).
import { generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import forge from 'node-forge';

export interface Issued {
  key: string; // PEM
  cert: string; // PEM
  fingerprint: string; // SHA-256, as Node's TLS reports it (AA:BB:...)
  notAfter: string; // ISO date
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

function serial(): string {
  const b = randomBytes(16);
  b[0] &= 0x7f; // positive
  return b.toString('hex');
}

function baseCert(pub: forge.pki.PublicKey, days: number, cn: string, ou?: string) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = pub;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 5 * 60 * 1000); // tolerate small clock skew
  cert.validity.notAfter = new Date(Date.now() + days * DAY);
  const subject = [{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'print-me-this' }];
  if (ou) subject.push({ name: 'organizationalUnitName', value: ou });
  cert.setSubject(subject);
  return cert;
}

function finish(cert: forge.pki.Certificate, signer: forge.pki.rsa.PrivateKey, keyPem: string): Issued {
  cert.sign(signer, forge.md.sha256.create());
  const pem = forge.pki.certificateToPem(cert);
  const x = new X509Certificate(pem);
  return { key: keyPem, cert: pem, fingerprint: x.fingerprint256, notAfter: new Date(x.validTo).toISOString() };
}

/**
 * The CA. `permitted` (host names, IPs, CIDR ranges) become a critical nameConstraints
 * extension: browsers and OpenSSL then reject any server certificate from this CA for other
 * names, so trusting it in a browser can't be abused to impersonate other sites, even if the CA
 * key leaks.
 */
export function createCA(permitted: string[], name = 'print-me-this bridge CA', days = 3650): Issued {
  if (permitted.length === 0) throw new Error('the CA needs at least one permitted name or address');
  const k = rsaKey();
  const cert = baseCert(k.pub, days, name);
  cert.setIssuer(cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    { id: '2.5.29.30', name: 'nameConstraints', critical: true, value: nameConstraints(permitted) },
  ]);
  return finish(cert, k.key, k.pem);
}

// NameConstraints ::= SEQUENCE { permittedSubtrees [0] GeneralSubtrees }   (RFC 5280 4.2.1.10)
// GeneralSubtree ::= SEQUENCE { base GeneralName }; dNSName [2] IA5String, iPAddress [7] addr+mask
function nameConstraints(permitted: string[]) {
  const { asn1 } = forge;
  const subtree = (entry: string) => {
    const [addr, bits] = entry.split('/');
    const family = isIP(addr);
    if (family === 0) {
      if (bits !== undefined || !/^[a-z0-9.-]+$/i.test(entry)) throw new Error(`not a host name, IP or CIDR: ${entry}`);
      return asn1.create(asn1.Class.CONTEXT_SPECIFIC, 2, false, entry.toLowerCase());
    }
    const width = family === 4 ? 32 : 128;
    const prefix = bits === undefined ? width : Number(bits);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > width) throw new Error(`bad prefix length: ${entry}`);
    const ip = forge.util.bytesToHex(ipBytes(addr, family));
    const mask = Array.from({ length: width / 8 }, (_, i) => Math.max(0, Math.min(8, prefix - i * 8)))
      .map((n) => (0xff << (8 - n)) & 0xff)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return asn1.create(asn1.Class.CONTEXT_SPECIFIC, 7, false, forge.util.hexToBytes(ip + mask));
  };
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, permitted.map((p) =>
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [subtree(p)]),
    )),
  ]);
}

function ipBytes(addr: string, family: number): string {
  if (family === 4) return addr.split('.').map((n) => String.fromCharCode(Number(n))).join('');
  // Expand IPv6 (including ::) to 16 bytes.
  const [head, tail = ''] = addr.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = addr.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return groups.map((g) => { const n = parseInt(g, 16); return String.fromCharCode(n >> 8, n & 0xff); }).join('');
}

interface CA {
  key: string;
  cert: string;
}

function signedBy(ca: CA) {
  const caCert = forge.pki.certificateFromPem(ca.cert);
  const caKey = forge.pki.privateKeyFromPem(ca.key) as forge.pki.rsa.PrivateKey;
  return { caCert, caKey };
}

/** Server certificate for the bridge; `names` are the host names and IPs clients connect to. */
export function issueServer(ca: CA, names: string[], days = 825): Issued {
  if (names.length === 0) throw new Error('at least one host name or IP is required');
  const { caCert, caKey } = signedBy(ca);
  const k = rsaKey();
  const cert = baseCert(k.pub, days, names[0], 'server');
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: names.map((n) => (isIP(n) ? { type: 7, ip: n } : { type: 2, value: n })),
    },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: caCert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  return finish(cert, caKey, k.pem);
}

/** Client certificate. The role is recorded in the subject (OU) for humans; clients.json decides. */
export function issueClient(ca: CA, name: string, role: string, days = 730): Issued {
  const { caCert, caKey } = signedBy(ca);
  const k = rsaKey();
  const cert = baseCert(k.pub, days, name, role);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', clientAuth: true },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: caCert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  return finish(cert, caKey, k.pem);
}

/** PKCS#12 bundle (key + certificate + CA) for importing a client certificate into a browser/OS. */
export function toP12(issued: Issued, caCert: string, password: string, friendlyName: string): Buffer {
  const key = forge.pki.privateKeyFromPem(issued.key);
  const chain = [forge.pki.certificateFromPem(issued.cert), forge.pki.certificateFromPem(caCert)];
  // 3DES is what Windows, macOS, iOS, Android and Firefox all import without complaint.
  const asn1 = forge.pkcs12.toPkcs12Asn1(key, chain, password, { algorithm: '3des', friendlyName });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}
