import { useEffect, useRef } from 'react';
import type {
  ActivePrint,
  AgentNote,
  Ask,
  AskAnswer,
  AsksState,
  Bed,
  Design,
  DesignSummary,
  ParamValue,
  PrintRequest,
  Queue,
  RenderQuality,
  RenderResult,
  ServerEvent,
  ViewerInfo,
} from '../shared/api.ts';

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
  printer: () => fetch('/api/printer').then(json<ActivePrint>),
  queue: () => fetch('/api/queue').then(json<Queue>),
  queueAction: (key: string, action: 'accept' | 'dismiss' | 'up' | 'down') => post<Queue>('/api/queue', { key, action }),
  addToQueue: (design: string, file: string) => post<PrintRequest>('/api/queue/add', { design, file }),
  startPrint: (key: string) => post<PrintRequest>('/api/queue', { key, action: 'start', bedClear: true }),
  printerAction: (action: 'pause' | 'resume' | 'cancel' | 'emergency-stop') =>
    post<{ done: boolean; message: string }>(`/api/printer/${action}`, {}),
  render: (name: string, params: Record<string, ParamValue>, quality: RenderQuality) =>
    post<RenderResult>(`/api/designs/${name}/render`, { params, quality }),
  asks: () => fetch('/api/asks').then(json<AsksState>),
  answer: (id: string, answer: AskAnswer) => post<Ask>(`/api/asks/${id}/answer`, answer),
  note: (note: Omit<AgentNote, 'id' | 'at'>) => post<AgentNote>('/api/notes', note),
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
