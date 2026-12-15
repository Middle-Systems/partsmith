// clients.json: which client certificates the bridge accepts, and in which role.
// A certificate signed by the CA but not listed here gets nothing; deleting an entry revokes it
// on the next request (the file is re-read when it changes). Any read or parse error means no
// clients at all: fail closed.
import { readFileSync, statSync, writeFileSync, renameSync } from 'node:fs';

export const ROLES = ['agent', 'operator'] as const;
export type Role = (typeof ROLES)[number];

export interface Client {
  name: string;
  role: Role;
  fingerprint: string; // SHA-256, AA:BB:... as reported by Node's TLS
  notAfter: string;
  issued: string;
}

export class Clients {
  private path: string;
  private loaded?: { mtimeMs: number; size: number; byFingerprint: Map<string, Client> };

  constructor(path: string) {
    this.path = path;
  }

  lookup(fingerprint: string | undefined): Client | undefined {
    if (!fingerprint) return undefined;
    return this.current().get(fingerprint.toUpperCase());
  }

  list(): Client[] {
    return [...this.current().values()];
  }

  add(client: Client) {
    const all = this.list().filter((c) => c.name !== client.name);
    this.write([...all, client]);
  }

  /** Remove by name or fingerprint; returns the removed entries. */
  remove(nameOrFingerprint: string): Client[] {
    const key = nameOrFingerprint.toUpperCase();
    const all = this.list();
    const gone = all.filter((c) => c.name === nameOrFingerprint || c.fingerprint === key);
    this.write(all.filter((c) => !gone.includes(c)));
    return gone;
  }

  private current(): Map<string, Client> {
    let st;
    try {
      st = statSync(this.path);
    } catch {
      this.loaded = undefined;
      return new Map();
    }
    if (this.loaded?.mtimeMs === st.mtimeMs && this.loaded.size === st.size) return this.loaded.byFingerprint;
    const byFingerprint = new Map<string, Client>();
    try {
      const data = JSON.parse(readFileSync(this.path, 'utf8')) as { clients?: unknown };
      if (!Array.isArray(data.clients)) throw new Error('clients.json: "clients" must be an array');
      for (const c of data.clients as Client[]) {
        if (typeof c?.fingerprint !== 'string' || !ROLES.includes(c.role) || typeof c.name !== 'string') {
          throw new Error(`clients.json: invalid entry ${JSON.stringify(c)}`);
        }
        byFingerprint.set(c.fingerprint.toUpperCase(), { ...c, fingerprint: c.fingerprint.toUpperCase() });
      }
    } catch (err) {
      console.error(`refusing all clients: ${(err as Error).message}`);
      byFingerprint.clear();
    }
    this.loaded = { mtimeMs: st.mtimeMs, size: st.size, byFingerprint };
    return byFingerprint;
  }

  private write(clients: Client[]) {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ clients }, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
