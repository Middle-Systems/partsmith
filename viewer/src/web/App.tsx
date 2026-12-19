import { useCallback, useEffect, useState } from 'react';
import type { ActivePrint, AsksState, Bed, DesignSummary, Queue, ViewerInfo } from '../shared/api.ts';
import { api, useServerEvents } from './api.ts';
import { BrandMark, ChatIcon, Plate, PrinterIcon, QueueIcon } from './art.tsx';
import { filamentStyle } from './filament.ts';
import { AsksPage } from './AsksPage.tsx';
import { DesignPage } from './DesignPage.tsx';
import { HomePage } from './HomePage.tsx';
import { PrintPage } from './PrintPage.tsx';
import { QueuePage } from './QueuePage.tsx';

export type Route = { page: 'home' } | { page: 'print' } | { page: 'queue' } | { page: 'asks' } | { page: 'design'; name: string };

function readRoute(): Route {
  const h = location.hash;
  if (h === '#/print') return { page: 'print' };
  if (h === '#/queue') return { page: 'queue' };
  if (h === '#/asks') return { page: 'asks' };
  const d = /^#\/d\/([a-z0-9-]+)$/.exec(h);
  return d ? { page: 'design', name: d[1] } : { page: 'home' };
}

function useRoute(): Route {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return route;
}

const EMPTY_QUEUE: Queue = { requested: [], queued: [], recent: [] };
const NO_ASKS: AsksState = { configured: false, asks: [], notes: [], messages: [] };

export function App() {
  const route = useRoute();
  const [designs, setDesigns] = useState<DesignSummary[]>();
  const [bed, setBed] = useState<Bed>({ x: 220, y: 220 });
  const [info, setInfo] = useState<ViewerInfo>();
  const [print, setPrint] = useState<ActivePrint>();
  const [queue, setQueue] = useState<Queue>(EMPTY_QUEUE);
  const [asks, setAsks] = useState<AsksState>(NO_ASKS);
  const [error, setError] = useState<string>();
  const [changed, setChanged] = useState<{ design: string; at: number }>();

  const refreshDesigns = useCallback(() => {
    api.designs().then(setDesigns, (e: Error) => setError(e.message));
    api.bed().then(setBed, () => {});
  }, []);
  const refreshQueue = useCallback(() => api.queue().then(setQueue, () => {}), []);
  const refreshAsks = useCallback(() => api.asks().then(setAsks, () => {}), []);
  const refreshPrint = useCallback(() => api.printer().then(setPrint, () => setPrint(undefined)), []);

  useEffect(() => {
    refreshDesigns();
    refreshQueue();
    refreshAsks();
    api.info().then(setInfo, () => {});
  }, [refreshDesigns, refreshQueue, refreshAsks]);

  // The printer has no push channel to the viewer: poll, faster while something is happening.
  const busy = print?.status && ['printing', 'paused'].includes(print.status.job);
  useEffect(() => {
    if (info && !info.printer) return;
    refreshPrint();
    const t = setInterval(refreshPrint, busy ? 2000 : 5000);
    return () => clearInterval(t);
  }, [info, busy, refreshPrint]);

  useServerEvents((e) => {
    if (e.type === 'designs') refreshDesigns();
    else if (e.type === 'queue') refreshQueue();
    else if (e.type === 'asks') refreshAsks();
    else {
      setChanged({ design: e.design, at: Date.now() });
      refreshDesigns();
    }
  });

  const refreshAll = () => {
    refreshQueue();
    refreshPrint();
  };

  return (
    <div className="app">
      <Sidebar route={route} designs={designs} print={print} queue={queue} asks={asks} info={info} error={error} />
      <main>
        {route.page === 'home' && <HomePage designs={designs} queue={queue} print={print} asks={asks} />}
        {route.page === 'asks' && <AsksPage asks={asks} onChange={refreshAsks} />}
        {route.page === 'print' && <PrintPage print={print} bed={bed} onChange={refreshAll} />}
        {route.page === 'queue' && <QueuePage queue={queue} print={print} onChange={refreshAll} />}
        {route.page === 'design' && (
          <DesignPage
            key={route.name}
            name={route.name}
            bed={bed}
            queue={queue}
            asks={asks}
            onAsksChange={refreshAsks}
            drafts={info?.backend !== 'manifold'}
            changedAt={changed?.design === route.name ? changed.at : 0}
            canQueue={info?.printer === true}
          />
        )}
      </main>
    </div>
  );
}

function Sidebar({
  route,
  designs,
  print,
  queue,
  asks,
  info,
  error,
}: {
  route: Route;
  designs?: DesignSummary[];
  print?: ActivePrint;
  queue: Queue;
  asks: AsksState;
  info?: ViewerInfo;
  error?: string;
}) {
  const waiting = queue.requested.length;
  const questions = asks.asks.filter((a) => a.status === 'open').length;
  return (
    <nav className="sidebar">
      <a href="#/" className="brand">
        <BrandMark />
        partsmith
      </a>
      <ul className="nav">
        {info?.printer && (
          <li className={route.page === 'print' ? 'active' : undefined}>
            <a href="#/print">
              <span>
                <PrinterIcon />
                Active print
              </span>
              <PrinterChip print={print} />
            </a>
          </li>
        )}
        <li className={route.page === 'queue' ? 'active' : undefined}>
          <a href="#/queue">
            <span>
              <QueueIcon />
              Queue
            </span>
            {waiting > 0 && <em className="count" title="requests waiting for you">{waiting}</em>}
            {queue.queued.length > 0 && <small>{queue.queued.length} queued</small>}
          </a>
        </li>
        {asks.configured && (
          <li className={route.page === 'asks' ? 'active' : undefined}>
            <a href="#/asks">
              <span>
                <ChatIcon />
                Agent
              </span>
              {questions > 0 && <em className="count" title="questions and proposals waiting for you">{questions}</em>}
              {asks.reachable === false && <em className="chip error">offline</em>}
            </a>
          </li>
        )}
      </ul>
      <h2>Projects</h2>
      {error && <p className="error">{error}</p>}
      <ProjectList route={route} designs={designs?.filter((d) => !d.calibration)} />
      {designs?.some((d) => d.calibration) && (
        <>
          <h2>Calibration</h2>
          <ProjectList route={route} designs={designs.filter((d) => d.calibration)} />
        </>
      )}
      {info && (
        <p className="engine" title="Geometry backend used for slider renders">
          OpenSCAD {info.version} · {info.backend === 'default' ? 'CGAL' : info.backend}
        </p>
      )}
    </nav>
  );
}

function ProjectList({ route, designs }: { route: Route; designs?: DesignSummary[] }) {
  return (
    <ul className="projects">
      {designs?.map((d) => (
        <li
          key={d.name}
          className={route.page === 'design' && route.name === d.name ? 'active' : undefined}
          style={filamentStyle(d.name)}
        >
          <a href={`#/d/${d.name}`}>
            <Plate src={d.hasPreview ? api.outUrl(d.name, 'preview.png', d.updated) : undefined} />
            <span>
              <strong>{d.name}</strong>
              <small>
                {ago(d.updated)}
                {d.stale && <em className="badge warn">stale</em>}
              </small>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function printerState(print?: ActivePrint): { label: string; tone: 'idle' | 'busy' | 'warn' | 'error' } {
  const s = print?.status;
  if (!s) return { label: 'offline', tone: 'error' };
  if (s.klippy !== 'ready') return { label: `Klipper ${s.klippy}`, tone: 'error' };
  if (s.job === 'printing') {
    if (print?.waiting && s.printSeconds < 1) return { label: 'heating', tone: 'busy' };
    return { label: `printing ${Math.floor(s.progress * 100)} %`, tone: 'busy' };
  }
  if (s.job === 'paused') return { label: 'paused', tone: 'warn' };
  return { label: 'idle', tone: 'idle' };
}

function PrinterChip({ print }: { print?: ActivePrint }) {
  const { label, tone } = printerState(print);
  return <em className={`chip ${tone}`}>{label}</em>;
}

export function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}
