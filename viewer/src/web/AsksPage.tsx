// The agent's questions and design proposals, and the user's answers. Everything the agent wrote
// is shown as plain text. Answers go to the app server through the viewer's server; the agent
// can't send them.
import { useEffect, useState } from 'react';
import type { Ask, AskAnswer, AsksState, Param, ParamValue } from '../shared/api.ts';
import { ago } from './App.tsx';
import { api } from './api.ts';
import { Spool } from './art.tsx';
import { Conversation } from './Conversation.tsx';
import { filamentStyle } from './filament.ts';

export function AsksPage({ asks, onChange }: { asks: AsksState; onChange: () => void }) {
  const open = asks.asks.filter((a) => a.status === 'open').reverse();
  const closed = asks.asks.filter((a) => a.status !== 'open').reverse().slice(0, 30);
  return (
    <div className="page asks">
      <header className="page-head">
        <h1>Agent</h1>
        {asks.reachable === false && <span className="chip error">app server offline</span>}
      </header>
      <p className="muted hint-line">
        Questions and design changes the agent wants your call on. It sees your answer right away; you can also keep
        talking in the terminal.
      </p>

      <h2>Waiting for you {open.length > 0 && <em className="count">{open.length}</em>}</h2>
      {open.length === 0 && (
        <div className="empty-state">
          <Spool />
          <div>
            <h3>Nothing to decide right now</h3>
            <p>When the agent needs a decision (a dimension, a fit, which of two designs) it shows up here.</p>
          </div>
        </div>
      )}
      {open.map((a) => (
        <AskCard key={a.id} ask={a} onDone={onChange} />
      ))}

      <h2>General conversation</h2>
      <p className="muted hint-line">Not about one project? Write here. Each project also has its own chat on its page.</p>
      <Conversation asks={asks} />

      {closed.length > 0 && (
        <>
          <h2>Earlier</h2>
          <ul className="ask-history">
            {closed.map((a) => (
              <li key={a.id} style={a.design ? filamentStyle(a.design) : undefined}>
                <span className="what">{a.text}</span>
                <span className="said">{answerText(a)}</span>
                <small className="muted">
                  {a.design && (
                    <>
                      <a href={`#/d/${a.design}`}>{a.design}</a> ·{' '}
                    </>
                  )}
                  {ago(Date.parse(a.closedAt ?? a.askedAt))}
                </small>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** What the user decided, in a few words. */
export function answerText(a: Ask): string {
  if (a.status === 'cancelled') return `Withdrawn by the agent${a.cancelReason ? `: ${a.cancelReason}` : ''}`;
  const ans = a.answer;
  if (!ans) return 'Waiting for you';
  if (a.kind === 'proposal') {
    const verdict = ans.approved ? 'Approved' : ans.params ? 'Sent your own values' : 'Rejected';
    return ans.text ? `${verdict}: “${ans.text}”` : verdict;
  }
  return [ans.choice, ans.text && `“${ans.text}”`].filter(Boolean).join(' — ');
}

/**
 * One open question or proposal. On a project page, `params` (the design's parameters) adds the
 * current values to a proposal, and `preview` lets the user see the proposal on the model.
 */
export function AskCard({
  ask,
  onDone,
  params,
  preview,
  userValues,
}: {
  ask: Ask;
  onDone: () => void;
  params?: Param[];
  preview?: { active: boolean; toggle: () => void };
  userValues?: Record<string, ParamValue>; // the sliders differ from the proposal: offer to send them
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [current, setCurrent] = useState<Param[] | undefined>(params);
  useEffect(() => {
    if (params) return setCurrent(params);
    if (ask.kind === 'proposal' && ask.design) api.design(ask.design).then((d) => setCurrent(d.params), () => {});
  }, [ask.kind, ask.design, params]);

  const send = (answer: AskAnswer) => {
    setBusy(true);
    setError(undefined);
    api
      .answer(ask.id, answer)
      .then(onDone, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  const note = text.trim() || undefined;

  return (
    <article className={`ask-card ${ask.kind}`} style={ask.design ? filamentStyle(ask.design) : undefined}>
      <header>
        <span className="who">{ask.kind === 'proposal' ? 'Design change' : 'Question'}</span>
        {ask.design && (
          <a className="badge fil" href={`#/d/${ask.design}`}>
            {ask.design}
          </a>
        )}
        <small className="muted">{ago(Date.parse(ask.askedAt))}</small>
      </header>
      <p className="ask-text">{ask.text}</p>

      {ask.kind === 'proposal' && ask.params && <ParamDiff proposed={ask.params} current={current} />}

      {ask.kind === 'question' && ask.options && (
        <div className="choices">
          {ask.options.map((o) => (
            <button key={o} disabled={busy} onClick={() => send({ choice: o, text: note })}>
              {o}
            </button>
          ))}
        </div>
      )}

      {(ask.allowText || ask.kind === 'proposal') && (
        <textarea
          rows={2}
          maxLength={4000}
          placeholder={
            ask.kind === 'proposal'
              ? 'Note for the agent (optional, e.g. why not)'
              : ask.options
                ? 'Add a note, or answer in your own words'
                : 'Your answer'
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}

      <div className="ask-actions">
        {ask.kind === 'proposal' ? (
          <>
            {preview && (
              <button onClick={preview.toggle} aria-pressed={preview.active}>
                {preview.active ? 'Show current' : 'Preview'}
              </button>
            )}
            {!preview && ask.design && <a href={`#/d/${ask.design}`}>Preview on the model →</a>}
            <span className="spacer" />
            {userValues && Object.keys(userValues).length > 0 && (
              <button disabled={busy} onClick={() => send({ approved: false, params: userValues, text: note })} title="Reject the proposal and send the slider values instead">
                Send my values
              </button>
            )}
            <button className="danger" disabled={busy} onClick={() => send({ approved: false, text: note })}>
              Reject
            </button>
            <button className="primary" disabled={busy} onClick={() => send({ approved: true, text: note })}>
              Approve
            </button>
          </>
        ) : (
          <>
            <button className="link" disabled={busy} onClick={() => send({ text: "I'll answer in the terminal." })}>
              I'll answer in the terminal
            </button>
            <span className="spacer" />
            {ask.allowText && (
              <button className={ask.options ? undefined : 'primary'} disabled={busy || !note} onClick={() => send({ text: note })}>
                Send answer
              </button>
            )}
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </article>
  );
}

function ParamDiff({ proposed, current }: { proposed: Record<string, ParamValue>; current?: Param[] }) {
  const byName = new Map(current?.map((p) => [p.name, p]));
  return (
    <table className="param-diff">
      <tbody>
        {Object.entries(proposed).map(([name, value]) => {
          const p = byName.get(name);
          const unknown = current && !p;
          return (
            <tr key={name} className={unknown ? 'unknown' : undefined}>
              <th>{name}</th>
              <td className="from">{p ? show(p.value) : unknown ? 'not a parameter' : '…'}</td>
              <td className="arrow">→</td>
              <td className="to">{show(value)}</td>
              {p?.description && <td className="muted">{p.description}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const show = (v: ParamValue) => (Array.isArray(v) ? `[${v.join(', ')}]` : typeof v === 'string' ? `"${v}"` : String(v));
