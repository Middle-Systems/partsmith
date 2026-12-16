// What the agent may do on the printer (docs/architecture.md, decision 0005):
//   Look     status, files, history, camera            always
//   Prepare  upload                                     guarded and logged
//   Stop     pause, cancel, emergency stop              always — stopping never waits for a human
// Starting, heating and resuming are not here: the user does those from the viewer. Raw G-code,
// printer.cfg, firmware and deletes are not implemented at all. Every rule lives in code, not in
// prompts; callers pass the verified client name for the audit log.
import type { Audit } from '@partsmith/agent-auth/audit';
import { checkGcode, type GuardResult, type Limits } from '@partsmith/printer/guard';
import type { Moonraker, StopResult } from '@partsmith/printer/moonraker';

export class BridgeError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

// <folder>/<name>.gcode with plain names; no "..", no hidden files, no absolute paths.
const FILE_PATH = /^(?:[A-Za-z0-9_][A-Za-z0-9_ .-]*\/){0,3}[A-Za-z0-9_][A-Za-z0-9_ .-]*\.gcode$/;

export function checkPath(path: string): string {
  if (!FILE_PATH.test(path) || path.split('/').some((p) => p.includes('..'))) {
    throw new BridgeError(`invalid file path "${path}": use <folder>/<name>.gcode`);
  }
  return path;
}

export class Bridge {
  private printer: Moonraker;
  private limits: Limits;
  private audit: Audit;

  constructor(printer: Moonraker, limits: Limits, audit: Audit) {
    this.printer = printer;
    this.limits = limits;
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
    const guard = checkGcode(content.toString('utf8'), this.limits);
    this.audit.log({ who, action: 'upload', path, sha256: guard.sha256, ok: guard.ok, problems: guard.problems });
    if (!guard.ok) throw new BridgeError(`refused: ${guard.problems.join('; ')}`, 422);
    await this.printer.upload(path, new Uint8Array(content.buffer as ArrayBuffer, content.byteOffset, content.byteLength));
    return guard;
  }

  // --- Stop: always allowed, never hangs ----------------------------------------------------------
  /** Returns within seconds; if Klipper is mid temperature-wait the stop is queued (see Moonraker.stop). */
  async stop(action: 'pause' | 'cancel', who: string): Promise<StopResult> {
    this.audit.log({ who, action });
    const result = await this.printer.stop(action, (err) =>
      this.audit.log({ who, action: `${action}_settled`, ok: !err, ...(err ? { error: err.message } : {}) }),
    );
    if (!result.done) this.audit.log({ who, action: `${action}_queued`, message: result.message });
    return result;
  }

  /** Heaters and motors off at once, even during a temperature wait. Klipper then needs FIRMWARE_RESTART. */
  async emergencyStop(who: string) {
    this.audit.log({ who, action: 'emergency_stop' });
    await this.printer.emergencyStop();
  }
}
