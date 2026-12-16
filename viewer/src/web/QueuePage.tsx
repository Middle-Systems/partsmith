// The print queue: the agent's requests wait here for the user. Accept puts one in the queue;
// the user orders the queue and starts each print, confirming the bed is clear.
import { useEffect, useState } from 'react';
import type { ActivePrint, Design, PrintRequest, Queue } from '../shared/api.ts';
import { ago, printerState } from './App.tsx';
import { api } from './api.ts';
import { Plate } from './art.tsx';
import { filamentStyle } from './filament.ts';

export function QueuePage({ queue, print, onChange }: { queue: Queue; print?: ActivePrint; onChange: () => void }) {
  const [error, setError] = useState<string>();
  const act = (key: string, action: 'accept' | 'dismiss' | 'up' | 'down') => {
    setError(undefined);
    api.queueAction(key, action).then(onChange, (e: Error) => setError(e.message));
  };
  const state = printerState(print);
  const idle = state.tone === 'idle';

  return (
    <div className="page queue">
      <header className="page-head">
        <h1>Queue</h1>
        {print?.configured && (
          <a href="#/print" className={`chip ${state.tone}`}>
            printer {state.label}
          </a>
        )}
      </header>
      {error && <p className="error">{error}</p>}

      <section>
        <h2>Waiting for you {queue.requested.length > 0 && <em className="count">{queue.requested.length}</em>}</h2>
        {queue.requested.length === 0 && (
          <p className="empty">No requests. The agent asks for a print with `make request-print`.</p>
        )}
        {queue.requested.map((r) => (
          <article key={r.key} className="queue-card request" style={filamentStyle(r.design)}>
            <Summary r={r} />
            <div className="actions">
              <button className="primary" onClick={() => act(r.key, 'accept')}>
                Add to queue
              </button>
              <button onClick={() => act(r.key, 'dismiss')}>Dismiss</button>
            </div>
          </article>
        ))}
      </section>

      <section>
        <h2>Queue</h2>
        {queue.queued.length === 0 && <p className="empty">Nothing queued.</p>}
        <ol className="queue-list">
          {queue.queued.map((r, i) => (
            <li key={r.key} className="queue-card" style={filamentStyle(r.design)}>
              <span className="position">{i + 1}</span>
              <Summary r={r} compact />
              <div className="actions">
                <StartButton r={r} idle={idle} state={state.label} onDone={onChange} onError={setError} />
                <span className="order">
                  <button title="Move up" disabled={i === 0} onClick={() => act(r.key, 'up')}>
                    ↑
                  </button>
                  <button title="Move down" disabled={i === queue.queued.length - 1} onClick={() => act(r.key, 'down')}>
                    ↓
                  </button>
                  <button title="Remove from the queue" onClick={() => act(r.key, 'dismiss')}>
                    ✕
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {queue.recent.length > 0 && (
        <section>
          <h2>Recent</h2>
          <ul className="recent-list">
            {queue.recent.map((r) => (
              <li key={r.key} style={filamentStyle(r.design)}>
                <span className={`badge ${r.status === 'started' ? 'ok' : ''}`}>{r.status}</span>
                <a href={`#/d/${r.design}`}>{r.design}</a>
                <small className="muted">
                  {r.file} · {r.updatedAt ? ago(Date.parse(r.updatedAt)) : ''}
                </small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function StartButton({
  r,
  idle,
  state,
  onDone,
  onError,
}: {
  r: PrintRequest;
  idle: boolean;
  state: string;
  onDone: () => void;
  onError: (msg: string) => void;
}) {
  const [bedClear, setBedClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = () => {
    setBusy(true);
    api
      .startPrint(r.key)
      .then(
        (res) => {
          if (res.status === 'started') location.hash = '#/print';
          onDone();
        },
        (e: Error) => onError(e.message),
      )
      .finally(() => setBusy(false));
  };
  return (
    <span className="start">
      <label title="Required for every print">
        <input type="checkbox" checked={bedClear} onChange={(e) => setBedClear(e.target.checked)} /> bed clear
      </label>
      <button
        className="primary"
        disabled={!idle || !bedClear || busy}
        title={idle ? 'Checks the printer and the file, then starts' : `The printer is ${state}`}
        onClick={start}
      >
        Start
      </button>
      {r.result && r.ok === false && <span className="error">{r.result}</span>}
    </span>
  );
}

/** The request plus what the slicer said about its G-code. */
function Summary({ r, compact }: { r: PrintRequest; compact?: boolean }) {
  const [d, setD] = useState<Design>();
  useEffect(() => {
    api.design(r.design).then(setD, () => {});
  }, [r.design]);
  const g = d?.gcodes.find((x) => x.name === r.local);
  const facts = [
    g?.printTime,
    g?.filamentG !== undefined ? `${g.filamentG} g` : undefined,
    g?.nozzleC !== undefined ? `${g.nozzleC}/${g.bedC} °C` : undefined,
  ].filter(Boolean);
  return (
    <div className="summary">
      {/* The design's preview, like everywhere else (the slicer's thumbnail can be blank). */}
      <Plate src={d?.hasPreview ? api.outUrl(r.design, 'preview.png', d.updated) : undefined} />
      <div>
        <a href={`#/d/${r.design}`}>
          <strong>{r.design}</strong>
        </a>
        <small className="muted">
          {' '}
          {r.file} · requested {ago(Date.parse(r.requestedAt))}
        </small>
        {(g?.filamentType || facts.length > 0) && (
          <div className="facts">
            {g?.filamentType && <em className="badge fil">{g.filamentType}</em>}
            {facts.map((f) => (
              <em key={f} className="badge">
                {f}
              </em>
            ))}
          </div>
        )}
        {!compact && r.reason && <p className="reason">{r.reason}</p>}
      </div>
    </div>
  );
}
