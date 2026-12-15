// Approval cards. The browser talks to the printer bridge directly, authenticated by the
// operator's client certificate (imported into the browser), so the viewer's server can't
// approve anything. Requests stay CORS-"simple" (GET, POST text/plain): browsers send no client
// certificate on preflights. See docs/decisions/0005.
import { useCallback, useEffect, useState } from 'react';
import type { Approval } from '../../../bridge/src/approvals.ts';
import type { PrinterStatus } from '../../../bridge/src/moonraker.ts';

type Conn = { state: 'connecting' } | { state: 'ok' } | { state: 'error'; message: string };

export function ApprovalPanel({ bridge }: { bridge: string }) {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [status, setStatus] = useState<PrinterStatus>();
  const [conn, setConn] = useState<Conn>({ state: 'connecting' });

  const call = useCallback(
    async <T,>(path: string, body?: unknown): Promise<T> => {
      const res = await fetch(bridge + path, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'include',
        ...(body === undefined ? {} : { headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error ?? `${res.status}`);
      return data as T;
    },
    [bridge],
  );

  const refresh = useCallback(() => {
    Promise.all([call<Approval[]>('/operator/approvals'), call<PrinterStatus>('/operator/status')]).then(
      ([a, s]) => {
        setApprovals(a);
        setStatus(s);
        setConn({ state: 'ok' });
      },
      (e: Error) =>
        setConn({
          state: 'error',
          // fetch() rejects without detail on TLS/certificate/CORS problems.
          message: e instanceof TypeError ? 'no connection (certificate not chosen or CA not trusted?)' : e.message,
        }),
    );
  }, [call]);

  useEffect(() => {
    refresh();
    const events = new EventSource(`${bridge}/operator/events`, { withCredentials: true });
    events.onmessage = refresh;
    events.onopen = refresh;
    const poll = setInterval(refresh, 15_000); // printer status and expiry, between events
    return () => {
      events.close();
      clearInterval(poll);
    };
  }, [bridge, refresh]);

  const pending = approvals.filter((a) => a.status === 'pending');
  const recent = approvals.filter((a) => a.status !== 'pending').slice(0, 3);

  return (
    <section className="approvals">
      <div className="printer-line">
        <strong>Printer</strong>
        {conn.state === 'ok' && status && <PrinterLine status={status} />}
        {conn.state === 'connecting' && <span className="muted">connecting to the bridge…</span>}
        {conn.state === 'error' && (
          <span className="error">
            Bridge: {conn.message} —{' '}
            <a href={`${bridge}/whoami`} target="_blank" rel="noreferrer">
              open the bridge once
            </a>{' '}
            to pick your operator certificate, then{' '}
            <button className="link" onClick={refresh}>
              retry
            </button>
          </span>
        )}
        {conn.state === 'ok' && status && ['printing', 'paused'].includes(status.job) && (
          <span className="stop">
            {status.job === 'printing' && <button onClick={() => call('/operator/pause', {}).then(refresh, alert)}>Pause</button>}
            <button
              className="danger"
              onClick={() => confirm('Cancel the current print?') && call('/operator/cancel', {}).then(refresh, alert)}
            >
              Cancel print
            </button>
          </span>
        )}
      </div>
      {pending.map((a) => (
        <ApprovalCard key={a.id} a={a} call={call} onDone={refresh} />
      ))}
      {pending.length === 0 && recent.length > 0 && (
        <ul className="recent">
          {recent.map((a) => (
            <li key={a.id}>
              <span className={`badge ${a.status === 'done' ? '' : a.status === 'failed' ? 'error' : 'warn'}`}>{a.status}</span>{' '}
              {a.evidence.summary}
              {a.result && <small> — {a.result}</small>}
            </li>
          ))}
        </ul>
      )}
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

function ApprovalCard({
  a,
  call,
  onDone,
}: {
  a: Approval;
  call: <T>(path: string, body?: unknown) => Promise<T>;
  onDone: () => void;
}) {
  const [bedClear, setBedClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.round((Date.parse(a.expiresAt) - now) / 1000));

  const decide = (decision: 'approve' | 'deny') => {
    setBusy(true);
    setError(undefined);
    call<Approval>(`/operator/approvals/${a.id}/${decision}`, decision === 'approve' ? { bedClear } : {})
      .then((r) => {
        if (r.status === 'failed') setError(r.result ?? 'failed');
        onDone();
      }, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  return (
    <article className="approval-card">
      {a.evidence.thumbnail && <img src={`data:image/png;base64,${a.evidence.thumbnail}`} alt="" />}
      <div className="body">
        <header>
          <h3>{a.evidence.summary}</h3>
          <span className="muted">
            requested by {a.requestedBy} · expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          </span>
        </header>
        {a.reason && <p className="reason">“{a.reason}”</p>}
        <dl>
          {Object.entries(a.evidence.details).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <ul className="checks">
          {a.evidence.checks.map((c) => (
            <li key={c.label} className={c.ok ? 'ok' : 'error'}>
              {c.ok ? '✓' : '✗'} {c.label}
            </li>
          ))}
        </ul>
        {a.evidence.requiresBedClear && (
          <label className="bed-clear">
            <input type="checkbox" checked={bedClear} onChange={(e) => setBedClear(e.target.checked)} /> The bed is clear
            and ready
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="approve" disabled={busy || (a.evidence.requiresBedClear && !bedClear)} onClick={() => decide('approve')}>
            Approve
          </button>
          <button disabled={busy} onClick={() => decide('deny')}>
            Deny
          </button>
        </div>
      </div>
    </article>
  );
}
