// Moonraker client: only the endpoints the bridge needs. The bridge runs next to Moonraker
// (usually http://127.0.0.1:7125 on the Pi), so this is plain HTTP with an optional API key.

export interface PrinterStatus {
  klippy: string; // ready | startup | shutdown | error | disconnected
  job: string; // standby | printing | paused | complete | cancelled | error
  file?: string;
  progress: number; // 0..1
  printSeconds: number;
  extruder: { temp: number; target: number };
  bed: { temp: number; target: number };
  message?: string;
}

export interface StopResult {
  done: boolean; // false: queued — Klipper hasn't processed it yet
  message: string;
}

export interface PrinterFile {
  path: string;
  size: number;
  modified: number; // unix seconds
}

export class Moonraker {
  readonly url: string;
  private apiKey?: string;
  private stopWaitMs: number;
  constructor(url: string, apiKey?: string, opts: { stopWaitMs?: number } = {}) {
    this.url = url.replace(/\/$/, '');
    this.apiKey = apiKey || undefined;
    this.stopWaitMs = opts.stopWaitMs ?? 5000;
  }

  async status(): Promise<PrinterStatus> {
    let s;
    try {
      s = (await this.json('GET', '/printer/objects/query?webhooks&print_stats&virtual_sdcard&extruder&heater_bed')).status;
    } catch (err) {
      // Moonraker answers 503 while Klipper is not connected.
      return { klippy: 'disconnected', job: 'unknown', progress: 0, printSeconds: 0, extruder: { temp: 0, target: 0 }, bed: { temp: 0, target: 0 }, message: (err as Error).message };
    }
    return {
      klippy: s.webhooks?.state ?? 'unknown',
      job: s.print_stats?.state ?? 'unknown',
      ...(s.print_stats?.filename ? { file: s.print_stats.filename } : {}),
      progress: s.virtual_sdcard?.progress ?? 0,
      printSeconds: s.print_stats?.print_duration ?? 0,
      extruder: { temp: s.extruder?.temperature ?? 0, target: s.extruder?.target ?? 0 },
      bed: { temp: s.heater_bed?.temperature ?? 0, target: s.heater_bed?.target ?? 0 },
      ...(s.webhooks?.state_message ? { message: s.webhooks.state_message } : {}),
    };
  }

  async files(): Promise<PrinterFile[]> {
    const list = (await this.json('GET', '/server/files/list?root=gcodes')) as { path: string; size: number; modified: number }[];
    return list.map(({ path, size, modified }) => ({ path, size, modified }));
  }

  async download(path: string): Promise<string> {
    const res = await this.request('GET', `/server/files/gcodes/${encodePath(path)}`);
    return res.text();
  }

  async upload(path: string, content: Uint8Array<ArrayBuffer>): Promise<void> {
    const slash = path.lastIndexOf('/');
    const form = new FormData();
    form.set('root', 'gcodes');
    if (slash > 0) form.set('path', path.slice(0, slash));
    form.set('file', new Blob([content]), path.slice(slash + 1));
    await this.request('POST', '/server/files/upload', form);
  }

  async start(path: string) {
    await this.json('POST', `/printer/print/start?filename=${encodeURIComponent(path)}`);
  }
  async resume() {
    await this.json('POST', '/printer/print/resume');
  }

  /**
   * Pause or cancel. Klipper only takes new commands between G-code commands, so during a
   * temperature wait (the start G-code's M190/M109) these queue until the wait ends. Rather than
   * hang, wait briefly and then report "queued" with what Klipper is waiting for; the request stays
   * open and `settled` fires when Klipper has acted (or failed).
   */
  async stop(action: 'pause' | 'cancel', settled?: (err?: Error) => void): Promise<StopResult> {
    const request = this.json('POST', `/printer/print/${action}`, 30 * 60_000);
    request.then(() => settled?.(), (err: Error) => settled?.(err));
    const first = await Promise.race([
      request.then(() => 'done' as const),
      new Promise<'pending'>((r) => setTimeout(() => r('pending'), this.stopWaitMs).unref()),
    ]);
    if (first === 'done') return { done: true, message: action === 'pause' ? 'paused' : 'cancelled' };
    const status = await this.status().catch(() => undefined);
    const why = status ? waitingFor(status) : undefined;
    return {
      done: false,
      message:
        `${action} queued: ${why ?? 'Klipper is busy'}. It takes effect as soon as Klipper processes ` +
        'commands again; use emergency stop if it cannot wait.',
    };
  }

  /** Klipper emergency stop: heaters and motors off at once, bypassing the G-code queue. */
  async emergencyStop() {
    await this.json('POST', '/printer/emergency_stop');
  }

  /** Internal only (preheat). Never reachable with caller-supplied text. */
  async script(gcode: string) {
    await this.json('POST', `/printer/gcode/script?script=${encodeURIComponent(gcode)}`);
  }

  async history(limit: number) {
    const r = await this.json('GET', `/server/history/list?limit=${limit}&order=desc`);
    return (r.jobs as Record<string, unknown>[]).map((j) => ({
      file: j.filename,
      status: j.status,
      start: j.start_time,
      printSeconds: j.print_duration,
      filamentMm: j.filament_used,
    }));
  }

  /** First webcam's snapshot, or undefined if none is configured. */
  async snapshot(): Promise<{ data: Buffer; mimeType: string } | undefined> {
    const cams = (await this.json('GET', '/server/webcams/list')).webcams as { snapshot_url?: string; enabled?: boolean }[];
    const cam = cams.find((c) => c.enabled !== false && c.snapshot_url);
    if (!cam?.snapshot_url) return undefined;
    // Snapshot URLs are usually relative to the Moonraker host (e.g. /webcam/?action=snapshot).
    const url = new URL(cam.snapshot_url, this.url.replace(/:\d+$/, '') + '/');
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`snapshot: ${res.status}`);
    return { data: Buffer.from(await res.arrayBuffer()), mimeType: res.headers.get('content-type') ?? 'image/jpeg' };
  }

  private async request(method: string, path: string, body?: FormData, timeoutMs = 120_000): Promise<Response> {
    const res = await fetch(this.url + path, {
      method,
      body,
      headers: this.apiKey ? { 'X-Api-Key': this.apiKey } : {},
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Moonraker ${method} ${path.split('?')[0]}: ${res.status} ${detail.slice(0, 200)}`);
    }
    return res;
  }

  private async json(method: string, path: string, timeoutMs?: number): Promise<any> {
    return ((await (await this.request(method, path, undefined, timeoutMs)).json()) as { result: unknown }).result;
  }
}

/** What a temperature wait is holding Klipper on, if anything ("the bed to reach 70 °C (now 60)"). */
export function waitingFor(s: PrinterStatus): string | undefined {
  for (const [name, h] of [['the bed', s.bed], ['the nozzle', s.extruder]] as const) {
    if (h.target > 0 && h.temp < h.target - 2) {
      return `Klipper is waiting for ${name} to reach ${h.target.toFixed(0)} °C (now ${h.temp.toFixed(0)} °C)`;
    }
  }
  return undefined;
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}
