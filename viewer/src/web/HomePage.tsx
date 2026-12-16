import type { ActivePrint, DesignSummary, Queue } from '../shared/api.ts';
import { ago, printerState } from './App.tsx';
import { api } from './api.ts';
import { Plate, Spool } from './art.tsx';
import { filamentStyle } from './filament.ts';

export function HomePage({ designs, queue, print }: { designs?: DesignSummary[]; queue: Queue; print?: ActivePrint }) {
  const waiting = queue.requested.length;
  const state = printerState(print);
  // Calibration prints are in the sidebar; the home page is the user's own projects.
  const sorted = (designs ?? []).filter((d) => !d.calibration).sort((a, b) => b.updated - a.updated);
  return (
    <div className="page home">
      <header className="page-head">
        <p className="kicker">{greeting()}</p>
        <h1>Your workbench</h1>
      </header>

      {(waiting > 0 || (print?.configured && state.tone !== 'idle')) && (
        <div className="banners">
          {waiting > 0 && (
            <a className="banner action" href="#/queue">
              <em className="count">{waiting}</em>
              {waiting === 1 ? 'print request is' : 'print requests are'} waiting for you →
            </a>
          )}
          {print?.configured && state.tone !== 'idle' && (
            <a
              className={`banner ${state.tone}`}
              href="#/print"
              style={print.request ? filamentStyle(print.request.design) : undefined}
            >
              Printer: {state.label}
              {print.request && ` — ${print.request.design}`} →
            </a>
          )}
        </div>
      )}

      <p className="muted hint-line">
        Talk to the agent in Claude Code. What it designs, renders and slices shows up here as it happens.
      </p>

      {designs && sorted.length === 0 && (
        <div className="empty-state">
          <Spool />
          <div>
            <h3>Nothing on the bench yet</h3>
            <p>Ask the agent for a part: a bracket, a hook, a cookie cutter. Its spec, model and slices land here.</p>
          </div>
        </div>
      )}
      <ul className="project-grid">
        {sorted.map((d) => (
          <li key={d.name} style={filamentStyle(d.name)}>
            <a className="card" href={`#/d/${d.name}`}>
              <Plate src={d.hasPreview ? api.outUrl(d.name, 'preview.png', d.updated) : undefined} />
              <div className="body">
                <strong>
                  {d.name}
                  <small>{ago(d.updated)}</small>
                </strong>
                <div className="meta">
                  {d.slice?.filamentType && <em className="badge fil">{d.slice.filamentType}</em>}
                  {d.slice?.printTime && <em className="badge">{d.slice.printTime.replace(/ \d+s$/, '')}</em>}
                  {d.slice?.filamentG !== undefined && <em className="badge">{Math.round(d.slice.filamentG)} g</em>}
                  {d.stale && <em className="badge warn">stale</em>}
                </div>
              </div>
              <span className="layers" />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? 'Late-night printing?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
