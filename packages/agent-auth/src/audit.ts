// Append-only audit log, one JSON object per line: to a file, or to stdout (e.g. under kennel,
// where the container's output is the log).
import { appendFileSync } from 'node:fs';

export class Audit {
  private path?: string;
  constructor(path?: string) {
    this.path = path;
  }
  log(entry: { who: string; action: string; [k: string]: unknown }) {
    const line = JSON.stringify({ at: new Date().toISOString(), audit: true, ...entry }) + '\n';
    if (this.path) appendFileSync(this.path, line, { mode: 0o600 });
    else process.stdout.write(line);
  }
}
