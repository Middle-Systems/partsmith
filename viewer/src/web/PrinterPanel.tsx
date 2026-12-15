// Printer status and the agent's print requests. Approving starts the print from the viewer's
// server (after it re-checks the printer and the file); the agent can only ask.
import { useCallback, useEffect, useState } from 'react';
import type { PrinterStatus } from '../../../bridge/src/moonraker.ts';
import type { GcodeInfo, PrintRequest } from '../shared/api.ts';
import { api } from './api.ts';

export function PrinterPanel({ configured, changedAt }: { configured: boolean; changedAt: number }) {
  const [status, setStatus] = useState<PrinterStatus>();
  const [requests, setRequests] = useState<PrintRequest[]>([]);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>(); // e.g. "cancel queued: Klipper is waiting for the bed…"

  const refresh = useCallback(() => {
    api.printRequests().then(setRequests, () => {});
    if (configured) api.printer().then((p) => setStatus(p.status), () => setStatus(undefined));
  }, [configured]);

  useEffect(refresh, [refresh, changedAt]);
  useEffect(() => {
    if (!configured) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [configured, refresh]);

  const act = (action: 'pause' | 'cancel' | 'emergency-stop') => {
    setError(undefined);
    api.printerAction(action).then(
      (r) => {
        setNotice(r.done && action !== 'emergency-stop' ? undefined : r.message);
        refresh();
      },
      (e: Error) => setError(e.message),
    );
  };
  // Anything that can heat or move is worth an emergency stop button.
  const live = status && status.klippy === 'ready' && (['printing', 'paused'].includes(status.job) || status.bed.target > 0 || status.extruder.target > 0);

  if (!configured && requests.length === 0) return null;
  return (
    <section className="approvals">
      {configured && (
        <div className="printer-line">
          <strong>Printer</strong>
          {status ? <PrinterLine status={status} /> : <span className="error">not reachable</span>}
          <span className="stop">
            {status && status.job === 'printing' && <button onClick={() => act('pause')}>Pause</button>}
            {status && ['printing', 'paused'].includes(status.job) && (
              <button className="danger" onClick={() => confirm('Cancel the current print?') && act('cancel')}>
                Cancel print
              </button>
            )}
            {live && (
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
          </span>
          {notice && <span className="notice">{notice}</span>}
          {error && <span className="error">{error}</span>}
        </div>
      )}
      {requests.map((r) => (
        <RequestCard key={r.key} r={r} canApprove={configured} onDone={refresh} />
      ))}
    </section>
  );
}

function PrinterLine({ status }: { status: PrinterStatus }) {
  const t = (x: { temp: number; target: number }) => `${x.temp.toFixed(0)}${x.target ? `/${x.target.toFixed(0)}` : ''} °C`;
  return (
    <span className="muted">
      {status.klippy !== 'ready' ? `Klipper ${status.klippy}` : status.job}
      {status.file && ['printing', 'paused'].includes(status.job) && ` · ${status.file} · ${Math.round(status.progress * 100)} %`}
      {` · nozzle ${t(status.extruder)} · bed ${t(status.bed)}`}
    </span>
  );
}

function RequestCard({ r, canApprove, onDone }: { r: PrintRequest; canApprove: boolean; onDone: () => void }) {
  const [gcode, setGcode] = useState<GcodeInfo>();
  const [bedClear, setBedClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    api.design(r.design).then((d) => setGcode(d.gcodes.find((g) => g.name === r.local)), () => {});
  }, [r.design, r.local]);

  const decide = (action: 'approve' | 'deny') => {
    setBusy(true);
    setError(undefined);
    api
      .decide(r, action, bedClear)
      .then((res) => {
        if (res.ok === false) setError(res.result ?? 'did not start');
        else onDone();
      }, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const details: [string, string | undefined][] = [
    ['On the printer', r.file],
    ['Print time', gcode?.printTime],
    ['Filament', gcode?.filamentG !== undefined ? `${gcode.filamentG} g ${gcode.filamentType ?? ''}` : gcode?.filamentType],
    ['Temperatures', gcode?.nozzleC !== undefined ? `nozzle ${gcode.nozzleC} °C · bed ${gcode.bedC} °C` : undefined],
    ['Requested', new Date(r.requestedAt).toLocaleString()],
  ];
  return (
    <article className="approval-card">
      {gcode?.thumbnail && <img src={gcode.thumbnail} alt="" />}
      <div className="body">
        <header>
          <h3>
            Print <a href={`#/d/${r.design}`}>{r.design}</a>?
          </h3>
          <span className="muted">requested by the agent</span>
        </header>
        {r.reason && <p className="reason">“{r.reason}”</p>}
        <dl>
          {details
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        {canApprove ? (
          <>
            <p className="muted">
              Approving checks that the printer is idle and that the file on it is exactly this one and within the
              temperature limits, then starts it.
            </p>
            <label className="bed-clear">
              <input type="checkbox" checked={bedClear} onChange={(e) => setBedClear(e.target.checked)} /> The bed is
              clear and ready
            </label>
          </>
        ) : (
          <p className="muted">No printer configured for this viewer (MOONRAKER_URL), so it can't start prints.</p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          {canApprove && (
            <button className="approve" disabled={busy || !bedClear} onClick={() => decide('approve')}>
              Start print
            </button>
          )}
          <button disabled={busy} onClick={() => decide('deny')}>
            Dismiss
          </button>
        </div>
      </div>
    </article>
  );
}
