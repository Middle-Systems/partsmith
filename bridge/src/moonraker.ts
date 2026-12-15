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

export interface PrinterFile {
  path: string;
  size: number;
  modified: number; // unix seconds
}

export class Moonraker {
  readonly url: string;
  private apiKey?: string;
  constructor(url: string, apiKey?: string) {
    this.url = url.replace(/\/$/, '');
    this.apiKey = apiKey || undefined;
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
  async pause() {
    await this.json('POST', '/printer/print/pause');
  }
  async resume() {
    await this.json('POST', '/printer/print/resume');
  }
  async cancel() {
    await this.json('POST', '/printer/print/cancel');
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

  private async request(method: string, path: string, body?: FormData): Promise<Response> {
    const res = await fetch(this.url + path, {
      method,
      body,
      headers: this.apiKey ? { 'X-Api-Key': this.apiKey } : {},
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Moonraker ${method} ${path.split('?')[0]}: ${res.status} ${detail.slice(0, 200)}`);
    }
    return res;
  }

  private async json(method: string, path: string): Promise<any> {
    return ((await (await this.request(method, path)).json()) as { result: unknown }).result;
  }
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}
