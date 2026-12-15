// Pending "Act" requests and their decisions. An approval is single-use and expires; executing
// it is the caller's job (see bridge.ts), which re-checks the printer before acting.
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export type Action =
  | { kind: 'print'; file: string; sha256: string }
  | { kind: 'preheat'; nozzleC: number; bedC: number }
  | { kind: 'resume' };

export type Status = 'pending' | 'approved' | 'denied' | 'expired' | 'done' | 'failed';

export interface Evidence {
  summary: string; // one line for the card title
  details: Record<string, string | number>; // shown as a table
  checks: { label: string; ok: boolean }[];
  thumbnail?: string; // base64 PNG
  requiresBedClear: boolean;
}

export interface Approval {
  id: string;
  action: Action;
  evidence: Evidence;
  requestedBy: string;
  reason?: string; // the agent's explanation
  createdAt: string;
  expiresAt: string;
  status: Status;
  decidedBy?: string;
  decidedAt?: string;
  result?: string;
}

const TTL_MS = 10 * 60_000;
const KEEP = 100;

export class Approvals extends EventEmitter<{ changed: [Approval] }> {
  private items = new Map<string, Approval>();
  private path: string;

  constructor(path: string) {
    super();
    this.path = path;
    try {
      for (const a of JSON.parse(readFileSync(path, 'utf8')) as Approval[]) this.items.set(a.id, a);
    } catch {
      // first start, or unreadable: start empty
    }
    // Anything still pending from before a restart is void.
    for (const a of this.items.values()) if (a.status === 'pending' || a.status === 'approved') a.status = 'expired';
  }

  create(action: Action, evidence: Evidence, requestedBy: string, reason?: string): Approval {
    const now = Date.now();
    const a: Approval = {
      id: randomBytes(16).toString('hex'), // unguessable: ids are the only handle on an approval
      action,
      evidence,
      requestedBy,
      ...(reason ? { reason } : {}),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + TTL_MS).toISOString(),
      status: 'pending',
    };
    this.items.set(a.id, a);
    this.changed(a);
    return a;
  }

  get(id: string): Approval | undefined {
    const a = this.items.get(id);
    if (a) this.expire(a);
    return a;
  }

  list(): Approval[] {
    const all = [...this.items.values()];
    all.forEach((a) => this.expire(a));
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Move a pending approval to approved/denied. Returns undefined if it isn't pending any more. */
  decide(id: string, decision: 'approved' | 'denied', by: string): Approval | undefined {
    const a = this.get(id);
    if (!a || a.status !== 'pending') return undefined;
    a.status = decision;
    a.decidedBy = by;
    a.decidedAt = new Date().toISOString();
    this.changed(a);
    return a;
  }

  finish(a: Approval, status: 'done' | 'failed', result: string) {
    a.status = status;
    a.result = result;
    this.changed(a);
  }

  private expire(a: Approval) {
    if (a.status === 'pending' && Date.parse(a.expiresAt) < Date.now()) {
      a.status = 'expired';
      this.changed(a);
    }
  }

  private changed(a: Approval) {
    const keep = [...this.items.values()].sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, KEEP);
    this.items = new Map(keep.map((x) => [x.id, x]));
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(keep), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.emit('changed', a);
  }
}

/** Append-only audit log, one JSON object per line. */
export class Audit {
  private path: string;
  constructor(path: string) {
    this.path = path;
  }
  log(entry: { who: string; role: string; action: string; [k: string]: unknown }) {
    appendFileSync(this.path, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { mode: 0o600 });
  }
}
