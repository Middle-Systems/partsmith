// The printer bridge's actions, by tier (docs/architecture.md, decision 0005):
//   Look     status, files, history, camera            always
//   Prepare  upload                                     allowed, logged
//   Act      print, preheat, resume                     only through an approved request
//   Stop     pause, cancel                              always — stopping never waits for a human
//   Never    raw G-code, printer.cfg, firmware, deletes not implemented at all
// Every rule lives here, not in prompts. Callers (MCP tools, HTTP routes) pass the verified
// client name for the audit log.
import { Approvals, Audit, type Approval, type Evidence } from './approvals.ts';
import { checkGcode, type GuardResult, type Limits } from './guard.ts';
import type { Moonraker, PrinterStatus } from './moonraker.ts';

export class BridgeError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const IDLE_JOBS = ['standby', 'complete', 'cancelled', 'error'];
// <folder>/<name>.gcode with plain names; no "..", no hidden files, no absolute paths.
const FILE_PATH = /^(?:[A-Za-z0-9_][A-Za-z0-9_ .-]*\/){0,3}[A-Za-z0-9_][A-Za-z0-9_ .-]*\.gcode$/;

export function checkPath(path: string): string {
  if (!FILE_PATH.test(path) || path.split('/').some((p) => p.includes('..'))) {
    throw new BridgeError(`invalid file path "${path}": use <folder>/<name>.gcode`);
  }
  return path;
}

export class Bridge {
  readonly approvals: Approvals;
  private printer: Moonraker;
  private limits: Limits;
  private audit: Audit;

  constructor(printer: Moonraker, limits: Limits, approvals: Approvals, audit: Audit) {
    this.printer = printer;
    this.limits = limits;
    this.approvals = approvals;
    this.audit = audit;
  }

  // --- Look -------------------------------------------------------------------------------------
  status() {
    return this.printer.status();
  }
  files() {
    return this.printer.files();
  }
  history(limit: number) {
    return this.printer.history(Math.min(Math.max(1, limit), 50));
  }
  snapshot() {
    return this.printer.snapshot();
  }

  // --- Prepare ----------------------------------------------------------------------------------
  async upload(path: string, content: Buffer, who: string): Promise<GuardResult> {
    checkPath(path);
    const guard = this.guard(content.toString('utf8'));
    this.audit.log({ who, role: 'agent', action: 'upload', path, sha256: guard.sha256, ok: guard.ok, problems: guard.problems });
    if (!guard.ok) throw new BridgeError(`refused: ${guard.problems.join('; ')}`, 422);
    const bytes = new Uint8Array(content.buffer as ArrayBuffer, content.byteOffset, content.byteLength);
    await this.printer.upload(path, bytes);
    return guard;
  }

  // --- Act: requests ----------------------------------------------------------------------------
  async requestPrint(file: string, who: string, reason?: string): Promise<Approval> {
    checkPath(file);
    const [status, text] = await Promise.all([this.printer.status(), this.download(file)]);
    const guard = this.guard(text);
    this.audit.log({ who, role: 'agent', action: 'request_print', file, sha256: guard.sha256, ok: guard.ok, reason });
    if (!guard.ok) throw new BridgeError(`refused: ${guard.problems.join('; ')}`, 422);
    requireIdle(status);
    const evidence: Evidence = {
      summary: `Print ${file}`,
      details: compact({
        File: file,
        Slicer: guard.slicer,
        'Print time': guard.printTime,
        Filament: guard.filamentG !== undefined ? `${guard.filamentG} g${guard.filamentType ? ` ${guard.filamentType}` : ''}` : guard.filamentType,
        Temperatures: `nozzle ${guard.maxNozzleC} °C · bed ${guard.maxBedC} °C`,
        Limits: `nozzle ≤ ${this.limits.maxNozzleC} °C · bed ≤ ${this.limits.maxBedC} °C`,
        'SHA-256': guard.sha256.slice(0, 16),
      }),
      checks: [
        { label: `Sliced by ${guard.slicer}`, ok: true },
        { label: 'Temperatures within the printer limits', ok: true },
        { label: 'No configuration or firmware commands', ok: true },
        { label: `Printer idle (Klipper ${status.klippy}, job ${status.job})`, ok: true },
      ],
      ...(guard.thumbnail ? { thumbnail: guard.thumbnail } : {}),
      requiresBedClear: true,
    };
    return this.approvals.create({ kind: 'print', file, sha256: guard.sha256 }, evidence, who, reason);
  }

  async requestPreheat(nozzleC: number, bedC: number, who: string, reason?: string): Promise<Approval> {
    this.audit.log({ who, role: 'agent', action: 'request_preheat', nozzleC, bedC, reason });
    for (const [name, t, max] of [['nozzle', nozzleC, this.limits.maxNozzleC], ['bed', bedC, this.limits.maxBedC]] as const) {
      if (!Number.isInteger(t) || t < 0 || t > max) throw new BridgeError(`${name} ${t} °C is outside 0..${max} °C`);
    }
    const status = await this.printer.status();
    if (status.klippy !== 'ready') throw new BridgeError(`Klipper is ${status.klippy}`, 409);
    return this.approvals.create(
      { kind: 'preheat', nozzleC, bedC },
      {
        summary: `Preheat to nozzle ${nozzleC} °C, bed ${bedC} °C`,
        details: { Nozzle: `${status.extruder.temp.toFixed(0)} → ${nozzleC} °C`, Bed: `${status.bed.temp.toFixed(0)} → ${bedC} °C` },
        checks: [{ label: 'Within the printer limits', ok: true }],
        requiresBedClear: false,
      },
      who,
      reason,
    );
  }

  async requestResume(who: string, reason?: string): Promise<Approval> {
    this.audit.log({ who, role: 'agent', action: 'request_resume', reason });
    const status = await this.printer.status();
    if (status.job !== 'paused') throw new BridgeError(`nothing to resume (job is ${status.job})`, 409);
    return this.approvals.create(
      { kind: 'resume' },
      {
        summary: `Resume ${status.file ?? 'the paused print'}`,
        details: compact({ File: status.file, Progress: `${Math.round(status.progress * 100)} %` }),
        checks: [{ label: 'Print is paused', ok: true }],
        requiresBedClear: false,
      },
      who,
      reason,
    );
  }

  // --- Stop: always allowed ---------------------------------------------------------------------
  async pause(who: string, role: string) {
    this.audit.log({ who, role, action: 'pause' });
    await this.printer.pause();
  }
  async cancel(who: string, role: string) {
    this.audit.log({ who, role, action: 'cancel' });
    await this.printer.cancel();
  }

  // --- Operator decisions -----------------------------------------------------------------------
  async approve(id: string, who: string, confirm: { bedClear?: boolean }): Promise<Approval> {
    const pending = this.approvals.get(id);
    if (!pending) throw new BridgeError('no such approval', 404);
    if (pending.evidence.requiresBedClear && confirm.bedClear !== true) {
      throw new BridgeError('confirm that the bed is clear first');
    }
    const a = this.approvals.decide(id, 'approved', who);
    if (!a) throw new BridgeError(`approval is ${pending.status}`, 409);
    this.audit.log({ who, role: 'operator', action: 'approve', id, kind: a.action.kind, bedClear: confirm.bedClear === true });
    try {
      this.approvals.finish(a, 'done', await this.execute(a));
    } catch (err) {
      this.approvals.finish(a, 'failed', (err as Error).message);
      this.audit.log({ who, role: 'operator', action: 'execute_failed', id, error: (err as Error).message });
    }
    return a;
  }

  deny(id: string, who: string): Approval {
    const a = this.approvals.decide(id, 'denied', who);
    if (!a) throw new BridgeError('no pending approval with that id', 404);
    this.audit.log({ who, role: 'operator', action: 'deny', id });
    return a;
  }

  /** Re-check everything at the moment of acting: state may have changed since the request. */
  private async execute(a: Approval): Promise<string> {
    const action = a.action;
    switch (action.kind) {
      case 'print': {
        const [status, text] = await Promise.all([this.printer.status(), this.download(action.file)]);
        requireIdle(status);
        const guard = this.guard(text);
        if (guard.sha256 !== action.sha256) throw new BridgeError('the file changed since it was requested', 409);
        if (!guard.ok) throw new BridgeError(`refused: ${guard.problems.join('; ')}`, 422);
        await this.printer.start(action.file);
        return `started ${action.file}`;
      }
      case 'preheat': {
        const status = await this.printer.status();
        if (status.klippy !== 'ready') throw new BridgeError(`Klipper is ${status.klippy}`, 409);
        // Fixed template with validated integers: the only G-code the bridge ever sends itself.
        if (action.nozzleC > this.limits.maxNozzleC || action.bedC > this.limits.maxBedC) throw new BridgeError('over limits');
        await this.printer.script(`M104 S${action.nozzleC}\nM140 S${action.bedC}`);
        return `heating: nozzle ${action.nozzleC} °C, bed ${action.bedC} °C`;
      }
      case 'resume': {
        const status = await this.printer.status();
        if (status.job !== 'paused') throw new BridgeError(`job is ${status.job}, not paused`, 409);
        await this.printer.resume();
        return 'resumed';
      }
    }
  }

  private guard(text: string): GuardResult {
    return checkGcode(text, this.limits);
  }

  private async download(file: string): Promise<string> {
    try {
      return await this.printer.download(file);
    } catch (err) {
      throw new BridgeError(`can't read ${file} from the printer: ${(err as Error).message}`, 404);
    }
  }
}

function requireIdle(status: PrinterStatus) {
  if (status.klippy !== 'ready') throw new BridgeError(`Klipper is ${status.klippy}${status.message ? `: ${status.message}` : ''}`, 409);
  if (!IDLE_JOBS.includes(status.job)) throw new BridgeError(`printer is busy (job ${status.job})`, 409);
}

function compact(o: Record<string, string | number | undefined>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, string | number>;
}
