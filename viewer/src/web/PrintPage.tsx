// The active print: what's printing, how far along, temperatures, the layer being printed, and
// the stop controls. Pause/cancel answer within seconds (queued during a heat-up wait).
import { useState } from 'react';
import type { ActivePrint, Bed } from '../shared/api.ts';
import { printerState } from './App.tsx';
import { api } from './api.ts';
import { Spool } from './art.tsx';
import { filamentStyle } from './filament.ts';
import { GcodeView } from './GcodeView.tsx';

export function PrintPage({ print, bed, onChange }: { print?: ActivePrint; bed: Bed; onChange: () => void }) {
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const act = (action: 'pause' | 'resume' | 'cancel' | 'emergency-stop') => {
    setError(undefined);
    api.printerAction(action).then(
      (r) => {
        setNotice(r.done && action !== 'emergency-stop' ? undefined : r.message);
        onChange();
      },
      (e: Error) => setError(e.message),
    );
  };

  if (!print) return <p className="empty page">Loading…</p>;
  if (!print.configured)
    return (
      <PrintEmpty title="No printer connected">
        This viewer has no printer configured (<code>MOONRAKER_URL</code>). The agent's sandbox never gets one: prints
        are started from the viewer you run next to your printer.
      </PrintEmpty>
    );
  const s = print.status;
  const state = printerState(print);
  if (!s)
    return (
      <PrintEmpty title="Can't reach the printer" error>
        Check that it's on and that Moonraker is running. This page reconnects by itself.
      </PrintEmpty>
    );

  const active = ['printing', 'paused'].includes(s.job);
  const heating = s.bed.target > 0 || s.extruder.target > 0;
  const wait = print.waiting;
  const pct = Math.floor(s.progress * 100);
  const remaining = s.printSeconds > 60 && s.progress > 0.02 ? (s.printSeconds / s.progress) * (1 - s.progress) : undefined;
  const r = print.request;

  return (
    <div className="page print" style={r ? filamentStyle(r.design) : undefined}>
      <header className="page-head">
        <h1>{active ? (r ? r.design : s.file) : 'Printer'}</h1>
        <span className={`chip ${state.tone}`}>{state.label}</span>
        {r && <a href={`#/d/${r.design}`}>open project →</a>}
      </header>

      <div className="print-layout">
        <section className="print-status">
          {active ? (
            <>
              <div className="file muted">{s.file}</div>
              <div className="progress" title={`${pct} % of the file`}>
                <div style={{ width: `${pct}%` }} />
              </div>
              <dl className="stats">
                <div>
                  <dt>Progress</dt>
                  <dd>{pct} %</dd>
                </div>
                <div>
                  <dt>Printing for</dt>
                  <dd>{duration(s.printSeconds)}</dd>
                </div>
                <div>
                  <dt>Left</dt>
                  <dd>{remaining !== undefined ? `about ${duration(remaining)}` : wait ? 'after heating' : '—'}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="muted">
              {s.klippy !== 'ready'
                ? `Klipper is ${s.klippy}${s.message ? `: ${s.message}` : ''}.`
                : `Idle${s.file ? ` — last job: ${s.file} (${s.job})` : ''}. Start prints from the `}
              {s.klippy === 'ready' && <a href="#/queue">queue</a>}
              {s.klippy === 'ready' && '.'}
            </p>
          )}

          <dl className="stats temps">
            <Temp name="Nozzle" h={s.extruder} />
            <Temp name="Bed" h={s.bed} />
          </dl>
          {wait && <p className="notice">{wait}</p>}

          <div className="controls">
            {s.job === 'printing' && <button onClick={() => act('pause')}>Pause</button>}
            {s.job === 'paused' && (
              <button className="primary" onClick={() => act('resume')}>
                Resume
              </button>
            )}
            {active && (
              <button className="danger" onClick={() => confirm('Cancel the current print?') && act('cancel')}>
                Cancel print
              </button>
            )}
            {(active || heating) && s.klippy === 'ready' && (
              <button
                className="estop"
                title="Heaters and motors off immediately, even during heat-up. Klipper then needs a restart."
                onClick={() =>
                  confirm('Emergency stop? Heaters and motors go off at once; Klipper needs FIRMWARE_RESTART afterwards.') &&
                  act('emergency-stop')
                }
              >
                Emergency stop
              </button>
            )}
          </div>
          {notice && <p className="notice">{notice}</p>}
          {error && <p className="error">{error}</p>}
        </section>

        <section className="print-view">
          {active && r?.local ? (
            <GcodeView
              url={`/api/designs/${r.design}/toolpath/${r.local}`}
              bed={bed}
              fitKey={`print:${r.key}`}
              follow={s.progress}
            />
          ) : (
            <p className="empty">
              {active
                ? "This print wasn't started from the queue, so there's no layer view for it."
                : 'The layer view follows the print here while one is running.'}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function PrintEmpty({ title, error, children }: { title: string; error?: boolean; children: React.ReactNode }) {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Printer</h1>
      </header>
      <div className="empty-state">
        <Spool />
        <div>
          <h3 className={error ? 'error' : undefined}>{title}</h3>
          <p>{children}</p>
        </div>
      </div>
    </div>
  );
}

function Temp({ name, h }: { name: string; h: { temp: number; target: number } }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        {h.temp.toFixed(0)} °C
        <small className="muted">{h.target > 0 ? ` → ${h.target.toFixed(0)} °C` : ' (off)'}</small>
      </dd>
    </div>
  );
}

function duration(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
