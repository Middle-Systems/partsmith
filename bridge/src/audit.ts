// Append-only audit log, one JSON object per line.
import { appendFileSync } from 'node:fs';

export class Audit {
  private path: string;
  constructor(path: string) {
    this.path = path;
  }
  log(entry: { who: string; action: string; [k: string]: unknown }) {
    appendFileSync(this.path, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { mode: 0o600 });
  }
}
