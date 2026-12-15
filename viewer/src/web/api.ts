import { useEffect, useRef } from 'react';
import type { PrinterStatus } from '../../../bridge/src/moonraker.ts';
import type { Bed, Design, DesignSummary, ParamValue, PrintRequest, RenderQuality, RenderResult, ServerEvent, ViewerInfo } from '../shared/api.ts';

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

const post = <T>(url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json<T>);

export const api = {
  designs: () => fetch('/api/designs').then(json<DesignSummary[]>),
  design: (name: string) => fetch(`/api/designs/${name}`).then(json<Design>),
  bed: () => fetch('/api/bed').then(json<Bed>),
  info: () => fetch('/api/info').then(json<ViewerInfo>),
  printer: () => fetch('/api/printer').then(json<{ configured: boolean; status?: PrinterStatus }>),
  printRequests: () => fetch('/api/print-requests').then(json<PrintRequest[]>),
  decide: (r: PrintRequest, action: 'approve' | 'deny', bedClear = false) =>
    post<PrintRequest>(`/api/designs/${r.design}/print-request`, { key: r.key, action, bedClear }),
  printerAction: (action: 'pause' | 'cancel' | 'emergency-stop') =>
    post<{ done: boolean; message: string }>(`/api/printer/${action}`, {}),
  render: (name: string, params: Record<string, ParamValue>, quality: RenderQuality) =>
    post<RenderResult>(`/api/designs/${name}/render`, { params, quality }),
  outUrl: (name: string, file: string, mtime: number) => `/api/designs/${name}/out/${file}?v=${Math.round(mtime)}`,
};

/** Subscribe to server events; reconnects automatically (EventSource does). */
export function useServerEvents(onEvent: (e: ServerEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onmessage = (m) => handler.current(JSON.parse(m.data) as ServerEvent);
    return () => source.close();
  }, []);
}
