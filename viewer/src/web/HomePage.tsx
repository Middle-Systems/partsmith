import type { ActivePrint, DesignSummary, Queue } from '../shared/api.ts';
import { ago, printerState } from './App.tsx';
import { api } from './api.ts';

export function HomePage({ designs, queue, print }: { designs?: DesignSummary[]; queue: Queue; print?: ActivePrint }) {
  const waiting = queue.requested.length;
  const state = printerState(print);
  // Calibration prints are in the sidebar; the home page is the user's own projects.
  const sorted = (designs ?? []).filter((d) => !d.calibration).sort((a, b) => b.updated - a.updated);
  return (
    <div className="page home">
      <header className="page-head">
        <h1>Projects</h1>
      </header>

      {(waiting > 0 || (print?.configured && state.tone !== 'idle')) && (
        <div className="banners">
          {waiting > 0 && (
            <a className="banner action" href="#/queue">
              {waiting === 1 ? 'A print request is' : `${waiting} print requests are`} waiting for you →
            </a>
          )}
          {print?.configured && state.tone !== 'idle' && (
            <a className={`banner ${state.tone}`} href="#/print">
              Printer: {state.label}
              {print.request && ` — ${print.request.design}`} →
            </a>
          )}
        </div>
      )}

      <p className="muted hint-line">
        Talk to the agent in Claude Code — what it designs, renders and slices shows up here as it happens.
      </p>

      {designs && sorted.length === 0 && <p className="empty">No projects yet. Ask the agent for a part.</p>}
      <ul className="project-grid">
        {sorted.map((d) => (
          <li key={d.name}>
            <a href={`#/d/${d.name}`}>
              {d.hasPreview ? (
                <img src={api.outUrl(d.name, 'preview.png', d.updated)} alt="" loading="lazy" />
              ) : (
                <span className="noimg" />
              )}
              <strong>{d.name}</strong>
              <small>
                {d.folder} · {ago(d.updated)}
                {d.stale && <em className="badge warn">stale</em>}
              </small>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
