import { useCallback, useEffect, useState } from 'react';
import type { Bed, DesignSummary, ViewerInfo } from '../shared/api.ts';
import { api, useServerEvents } from './api.ts';
import { PrinterPanel } from './PrinterPanel.tsx';
import { DesignPage } from './DesignPage.tsx';

function useHashDesign(): string | undefined {
  const read = () => /^#\/d\/([a-z0-9-]+)$/.exec(location.hash)?.[1];
  const [name, setName] = useState(read);
  useEffect(() => {
    const onHash = () => setName(read());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return name;
}

export function App() {
  const [designs, setDesigns] = useState<DesignSummary[]>();
  const [bed, setBed] = useState<Bed>({ x: 220, y: 220 });
  const [info, setInfo] = useState<ViewerInfo>();
  const [error, setError] = useState<string>();
  const [changed, setChanged] = useState<{ design: string; at: number }>();
  const selected = useHashDesign();

  const refresh = useCallback(() => {
    api.designs().then(setDesigns, (e: Error) => setError(e.message));
    api.bed().then(setBed, () => {});
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    api.info().then(setInfo, () => {});
  }, []);

  useServerEvents((e) => {
    if (e.type === 'designs') refresh();
    else {
      setChanged({ design: e.design, at: Date.now() });
      refresh();
    }
  });

  return (
    <div className="app">
      <nav className="sidebar">
        <h1>print-me-this</h1>
        {error && <p className="error">{error}</p>}
        <ul>
          {designs?.map((d) => (
            <li key={d.name} className={d.name === selected ? 'active' : undefined}>
              <a href={`#/d/${d.name}`}>
                {d.hasPreview ? (
                  <img src={api.outUrl(d.name, 'preview.png', d.updated)} alt="" loading="lazy" />
                ) : (
                  <span className="noimg" />
                )}
                <span>
                  <strong>{d.name}</strong>
                  <small>
                    {d.folder}
                    {d.stale && <em className="badge warn">stale</em>}
                  </small>
                </span>
              </a>
            </li>
          ))}
        </ul>
        {info && (
          <p className="engine" title="Geometry backend used for slider renders">
            OpenSCAD {info.version} · {info.backend === 'default' ? 'CGAL' : info.backend}
          </p>
        )}
      </nav>
      <main>
        <PrinterPanel configured={info?.printer ?? false} changedAt={changed?.at ?? 0} />
        {selected ? (
          <DesignPage
            key={selected}
            name={selected}
            bed={bed}
            drafts={info?.backend !== 'manifold'}
            changedAt={changed?.design === selected ? changed.at : 0}
          />
        ) : (
          <p className="empty">Pick a design.</p>
        )}
      </main>
    </div>
  );
}
