// The print queue and the printer, from the user's side. The agent asks for a print by leaving
// designs/<name>/out/print-request.json (`make request-print`). The user accepts requests into the
// queue, orders it, and starts each print ("bed clear, start"); the viewer then starts it on
// Moonraker directly. The agent can't reach the viewer (kennel isolates it), so only the user's
// click starts a print.
//
//   requested ──accept──► queued ──start (bed clear)──► started
//       └──────dismiss──────┴──► dismissed            (a failed start stays queued, with the reason)
//   "Add to queue" (the user, on a design's sliced file) ──► queued
//
// The user can also queue a design's sliced G-code themselves, without a request from the agent:
// the viewer checks it with the guard, uploads it to the printer and queues it with its hash. That
// click is the user's in the same way "Start print" is; the agent can't make it.
//
// Queue state is runtime state and lives outside the repo (VIEWER_STATE). Each entry keeps its
// own copy of the request (file, SHA-256), so starting doesn't depend on the request file later.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { basename } from 'node:path';
import { join } from 'node:path';
import { checkGcode, type Limits } from '@partsmith/printer/guard';
import { Moonraker, type PrinterStatus, type StopResult } from '@partsmith/printer/moonraker';
import type { PrintRequest, Queue, QueueStatus } from '../shared/api.ts';
import { BadRequest, NotFound, type Workshop } from './workshop.ts';

const IDLE_JOBS = ['standby', 'complete', 'cancelled', 'error'];
const RECENT = 10;

type Entry = PrintRequest & { status: Exclude<QueueStatus, 'requested'> };

export class Printer {
  readonly configured: boolean;
  private moonraker?: Moonraker;
  private limits?: Limits;
  private workshop: Workshop;
  private stateFile: string;
  private entries?: Record<string, Entry>;

  constructor(workshop: Workshop, stateDir: string, moonraker?: Moonraker, limits?: Limits) {
    this.workshop = workshop;
    this.stateFile = join(stateDir, 'queue.json');
    this.moonraker = moonraker;
    this.limits = limits;
    this.configured = Boolean(moonraker && limits);
  }

  async status(): Promise<PrinterStatus | undefined> {
    return this.moonraker?.status();
  }

  /** Answers within seconds; queued (with the reason) while Klipper is in a temperature wait. */
  stop(action: 'pause' | 'cancel'): Promise<StopResult> {
    return this.require().stop(action);
  }
  async resume(): Promise<StopResult> {
    await this.require().resume();
    return { done: true, message: 'resumed' };
  }
  /** Heaters and motors off at once; Klipper then needs FIRMWARE_RESTART. */
  async emergencyStop(): Promise<StopResult> {
    await this.require().emergencyStop();
    return { done: true, message: 'Emergency stop: heaters and motors off. Restart Klipper (FIRMWARE_RESTART) before printing again.' };
  }

  async queue(): Promise<Queue> {
    const entries = await this.load();
    const current = await this.currentRequests();
    const requested = current.filter((r) => !entries[r.key]).map((r) => ({ ...r, status: 'requested' as const }));
    const all = Object.values(entries);
    return {
      requested,
      queued: all.filter((e) => e.status === 'queued').sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
      recent: all
        .filter((e) => e.status !== 'queued')
        .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
        .slice(0, RECENT),
    };
  }

  /** The latest started entry for a file on the printer (to link the active print to its design). */
  async startedFor(file: string): Promise<PrintRequest | undefined> {
    return Object.values(await this.load())
      .filter((e) => e.status === 'started' && e.file === file)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
  }

  async accept(key: string): Promise<PrintRequest> {
    if ((await this.load())[key]) throw conflict('already in the queue or handled');
    const r = (await this.currentRequests()).find((c) => c.key === key);
    if (!r) throw new NotFound('no such print request (it may have been replaced)');
    const order = Math.max(0, ...Object.values(await this.load()).map((e) => e.order ?? 0)) + 1;
    return this.save({ ...r, status: 'queued', order, result: undefined });
  }

  /**
   * The user queues one of a design's sliced files (designs/<name>/out/<file>.gcode): checked with
   * the guard, uploaded to the printer under the pipeline's name, queued with its hash. Starting it
   * re-checks the printer's copy like any other entry.
   */
  async add(design: string, local: string): Promise<PrintRequest> {
    const printer = this.require();
    if (!/\.gcode$/i.test(local)) throw new BadRequest('pick a sliced .gcode file');
    const summary = (await this.workshop.list()).find((d) => d.name === design);
    if (!summary) throw new NotFound(`no design ${design}`);
    const path = this.workshop.outPath(design, local); // refuses names that leave out/
    let bytes: Buffer;
    try {
      bytes = await readFile(path);
    } catch {
      throw new NotFound(`${design} has no ${local} (slice it first)`);
    }
    const guard = checkGcode(bytes.toString('utf8'), this.limits!);
    if (!guard.ok) throw new BadRequest(`refused: ${guard.problems.join('; ')}`);
    const file = remotePath(design, local, summary.folder, guard.filamentType);

    const status = await printer.status();
    if (status.file === file && !IDLE_JOBS.includes(status.job)) throw conflict(`${file} is on the printer right now (${status.job})`);
    try {
      await printer.upload(file, new Uint8Array(bytes));
    } catch (err) {
      throw Object.assign(new Error(`upload to the printer failed: ${(err as Error).message}`), { statusCode: 502 });
    }
    const now = new Date().toISOString();
    const order = Math.max(0, ...Object.values(await this.load()).map((e) => e.order ?? 0)) + 1;
    return this.save({
      design,
      key: `${design}:${guard.sha256}:${now}`,
      status: 'queued',
      source: 'user',
      file,
      local,
      sha256: guard.sha256,
      reason: 'You added it from the viewer',
      requestedAt: now,
      order,
    });
  }

  async dismiss(key: string): Promise<PrintRequest> {
    const entry = (await this.load())[key];
    if (entry && entry.status !== 'queued') throw conflict(`already ${entry.status}`);
    const r = entry ?? (await this.currentRequests()).find((c) => c.key === key);
    if (!r) throw new NotFound('no such print request');
    return this.save({ ...r, status: 'dismissed' });
  }

  /** Swap with the neighbour above (-1) or below (+1) in the queue. */
  async move(key: string, direction: -1 | 1): Promise<Queue> {
    const queued = (await this.queue()).queued;
    const i = queued.findIndex((e) => e.key === key);
    if (i < 0) throw new NotFound('not in the queue');
    const j = i + direction;
    if (j >= 0 && j < queued.length) {
      const entries = await this.load();
      const [a, b] = [entries[queued[i].key], entries[queued[j].key]];
      [a.order, b.order] = [b.order, a.order];
      await this.persist();
    }
    return this.queue();
  }

  /**
   * Start a queued print — after checking, at this moment, that the printer is idle and that the
   * file on it is exactly the one requested and passes the guard. A failure leaves it queued.
   */
  async start(key: string, bedClear: boolean): Promise<PrintRequest> {
    const printer = this.require();
    if (!bedClear) throw new BadRequest('confirm that the bed is clear first');
    const entry = (await this.load())[key];
    if (!entry) throw new NotFound('not in the queue — accept the request first');
    if (entry.status !== 'queued') throw conflict(`already ${entry.status}`);
    const refuse = (result: string) => this.save({ ...entry, result, ok: false });

    const status = await printer.status();
    if (status.klippy !== 'ready') return refuse(`Klipper is ${status.klippy}${status.message ? `: ${status.message}` : ''}`);
    if (!IDLE_JOBS.includes(status.job)) return refuse(`the printer is busy (job ${status.job})`);
    let text;
    try {
      text = await printer.download(entry.file);
    } catch (err) {
      return refuse(`can't read ${entry.file} from the printer: ${(err as Error).message}`);
    }
    const guard = checkGcode(text, this.limits!);
    if (guard.sha256 !== entry.sha256) return refuse('the file on the printer is not the one that was requested');
    if (!guard.ok) return refuse(`refused: ${guard.problems.join('; ')}`);
    try {
      await printer.start(entry.file);
    } catch (err) {
      return refuse((err as Error).message);
    }
    return this.save({ ...entry, status: 'started', ok: true, result: `started ${entry.file}` });
  }

  private require(): Moonraker {
    if (!this.moonraker || !this.limits) throw new BadRequest('no printer configured (MOONRAKER_URL, MAX_NOZZLE_C, MAX_BED_C)');
    return this.moonraker;
  }

  /** Each design's current print-request.json. */
  private async currentRequests(): Promise<PrintRequest[]> {
    const designs = await this.workshop.list();
    const all = await Promise.all(designs.map((d) => this.readRequest(d.name)));
    return all.filter((r): r is PrintRequest => r !== undefined);
  }

  private async readRequest(name: string): Promise<PrintRequest | undefined> {
    let r: Partial<PrintRequest>;
    try {
      r = JSON.parse(await readFile(this.workshop.outPath(name, 'print-request.json'), 'utf8'));
    } catch {
      return undefined;
    }
    if (typeof r.file !== 'string' || typeof r.sha256 !== 'string' || typeof r.requestedAt !== 'string') return undefined;
    return {
      design: name,
      key: `${name}:${r.sha256}:${r.requestedAt}`,
      status: 'requested',
      file: r.file,
      ...(typeof r.local === 'string' ? { local: r.local } : {}),
      sha256: r.sha256,
      ...(typeof r.reason === 'string' && r.reason ? { reason: r.reason } : {}),
      requestedAt: r.requestedAt,
      source: 'agent',
    };
  }

  private async load(): Promise<Record<string, Entry>> {
    if (!this.entries) {
      try {
        this.entries = JSON.parse(await readFile(this.stateFile, 'utf8')) as Record<string, Entry>;
      } catch {
        this.entries = {};
      }
    }
    return this.entries;
  }

  private async save(e: Entry): Promise<PrintRequest> {
    const all = await this.load();
    const { result, ok, ...rest } = e;
    all[e.key] = { ...rest, ...(result ? { result } : {}), ...(ok !== undefined ? { ok } : {}), updatedAt: new Date().toISOString() };
    await this.persist();
    return all[e.key];
  }

  private async persist() {
    await mkdir(join(this.stateFile, '..'), { recursive: true });
    const tmp = `${this.stateFile}.tmp`;
    await writeFile(tmp, JSON.stringify(this.entries, null, 2));
    await rename(tmp, this.stateFile);
  }
}

/**
 * The printer path for a design's G-code, as scripts/moonraker.sh names uploads:
 * <folder>/<design>[_<part>]_<MATERIAL>.gcode (out/cube_lid.gcode → misc/cube_lid_PETG.gcode).
 */
export function remotePath(design: string, local: string, folder: string, material = 'PLA'): string {
  const base = basename(local).replace(/\.gcode$/i, '');
  const mat = material.trim() || 'PLA';
  let part = (base.startsWith(design) ? base.slice(design.length) : base).replace(/^[-_]/, '').replace(/_/g, '-');
  if (part.toLowerCase() === mat.toLowerCase()) part = '';
  return `${folder}/${design}${part ? `_${part}` : ''}_${mat}.gcode`;
}

function conflict(message: string) {
  return Object.assign(new BadRequest(message), { statusCode: 409 });
}
