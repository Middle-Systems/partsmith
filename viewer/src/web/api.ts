import { useEffect, useRef } from 'react';
import type { Bed, Design, DesignSummary, ParamValue, RenderQuality, RenderResult, RendererInfo, ServerEvent } from '../shared/api.ts';

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  designs: () => fetch('/api/designs').then(json<DesignSummary[]>),
  design: (name: string) => fetch(`/api/designs/${name}`).then(json<Design>),
  bed: () => fetch('/api/bed').then(json<Bed>),
  info: () => fetch('/api/info').then(json<RendererInfo>),
  render: (name: string, params: Record<string, ParamValue>, quality: RenderQuality) =>
    fetch(`/api/designs/${name}/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ params, quality }),
    }).then(json<RenderResult>),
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
