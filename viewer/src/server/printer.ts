// Print requests and the printer, from the user's side. The agent asks for a print by leaving
// designs/<name>/out/print-request.json (`make request-print`); the viewer shows it as a card and,
// when the user approves, starts it on Moonraker directly — the agent can't reach the viewer
// (kennel isolates it), so only the user's click starts a print.
//
// Decisions are runtime state and live outside the repo (VIEWER_STATE). Long term, requests,
// a queue and print status belong in a small backend service (decision 0005).
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { checkGcode, type Limits } from '../../../bridge/src/guard.ts';
import { Moonraker, type PrinterStatus, type StopResult } from '../../../bridge/src/moonraker.ts';
import type { PrintRequest } from '../shared/api.ts';
import { BadRequest, NotFound, type Workshop } from './workshop.ts';

const IDLE_JOBS = ['standby', 'complete', 'cancelled', 'error'];

interface Decision {
  decision: 'approved' | 'denied';
  at: string;
  ok?: boolean;
  result?: string;
}

export class Printer {
  readonly configured: boolean;
  private moonraker?: Moonraker;
  private limits?: Limits;
  private workshop: Workshop;
  private stateFile: string;
  private decisions?: Record<string, Decision>;

  constructor(workshop: Workshop, stateDir: string, moonraker?: Moonraker, limits?: Limits) {
    this.workshop = workshop;
    this.stateFile = join(stateDir, 'print-decisions.json');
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
  /** Heaters and motors off at once; Klipper then needs FIRMWARE_RESTART. */
  async emergencyStop(): Promise<StopResult> {
    await this.require().emergencyStop();
    return { done: true, message: 'Emergency stop: heaters and motors off. Restart Klipper (FIRMWARE_RESTART) before printing again.' };
  }

  /** The design's request, if any, with the user's decision on it. */
  async request(name: string): Promise<PrintRequest | undefined> {
    let raw;
    try {
      raw = JSON.parse(await readFile(this.workshop.outPath(name, 'print-request.json'), 'utf8'));
    } catch {
      return undefined;
    }
    const r = raw as Partial<PrintRequest>;
    if (typeof r.file !== 'string' || typeof r.sha256 !== 'string' || typeof r.requestedAt !== 'string') return undefined;
    const key = `${name}:${r.sha256}:${r.requestedAt}`;
    const d = (await this.load())[key];
    return {
      design: name,
      key,
      file: r.file,
      local: typeof r.local === 'string' ? r.local : undefined,
      sha256: r.sha256,
      reason: typeof r.reason === 'string' && r.reason ? r.reason : undefined,
      requestedAt: r.requestedAt,
      ...(d ? { decision: d.decision, decidedAt: d.at, ok: d.ok, result: d.result } : {}),
    };
  }

  /** Every request nobody has decided on yet. */
  async pending(): Promise<PrintRequest[]> {
    const designs = await this.workshop.list();
    const all = await Promise.all(designs.map((d) => this.request(d.name)));
    return all.filter((r): r is PrintRequest => r !== undefined && !r.decision);
  }

  async deny(name: string, key: string): Promise<PrintRequest> {
    const r = await this.undecided(name, key);
    await this.record(r.key, { decision: 'denied', at: new Date().toISOString() });
    return (await this.request(name))!;
  }

  /**
   * Start the requested file — after checking, at this moment, that the printer is idle and that
   * the file on the printer is exactly the one requested and passes the guard.
   */
  async approve(name: string, key: string, bedClear: boolean): Promise<PrintRequest> {
    const printer = this.require();
    if (!bedClear) throw new BadRequest('confirm that the bed is clear first');
    const r = await this.undecided(name, key);
    const fail = async (result: string) => {
      await this.record(r.key, { decision: 'approved', at: new Date().toISOString(), ok: false, result });
      return (await this.request(name))!;
    };
    const status = await printer.status();
    if (status.klippy !== 'ready') return fail(`Klipper is ${status.klippy}${status.message ? `: ${status.message}` : ''}`);
    if (!IDLE_JOBS.includes(status.job)) return fail(`printer is busy (job ${status.job})`);
    let text;
    try {
      text = await printer.download(r.file);
    } catch (err) {
      return fail(`can't read ${r.file} from the printer: ${(err as Error).message}`);
    }
    const guard = checkGcode(text, this.limits!);
    if (guard.sha256 !== r.sha256) return fail('the file on the printer is not the one that was requested');
    if (!guard.ok) return fail(`refused: ${guard.problems.join('; ')}`);
    try {
      await printer.start(r.file);
    } catch (err) {
      return fail((err as Error).message);
    }
    await this.record(r.key, { decision: 'approved', at: new Date().toISOString(), ok: true, result: `started ${r.file}` });
    return (await this.request(name))!;
  }

  private require(): Moonraker {
    if (!this.moonraker || !this.limits) throw new BadRequest('no printer configured (MOONRAKER_URL, MAX_NOZZLE_C, MAX_BED_C)');
    return this.moonraker;
  }

  private async undecided(name: string, key: string): Promise<PrintRequest> {
    const r = await this.request(name);
    if (!r || r.key !== key) throw new NotFound('no such print request (it may have been replaced)');
    if (r.decision) throw Object.assign(new BadRequest(`already ${r.decision}`), { statusCode: 409 });
    return r;
  }

  private async load(): Promise<Record<string, Decision>> {
    if (!this.decisions) {
      try {
        this.decisions = JSON.parse(await readFile(this.stateFile, 'utf8')) as Record<string, Decision>;
      } catch {
        this.decisions = {};
      }
    }
    return this.decisions;
  }

  private async record(key: string, d: Decision) {
    const all = await this.load();
    all[key] = d;
    await mkdir(join(this.stateFile, '..'), { recursive: true });
    const tmp = `${this.stateFile}.tmp`;
    await writeFile(tmp, JSON.stringify(all, null, 2));
    await rename(tmp, this.stateFile);
  }
}
