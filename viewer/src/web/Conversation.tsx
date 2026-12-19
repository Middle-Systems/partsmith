// A project's conversation with the agent: its questions and proposals with your answers, what it
// told you (send_message), and what you wrote — plus a box to keep talking. What you write goes to
// the app server as a note on this design (through the viewer's server; the agent can't send one);
// a waiting agent (`make wait-user`) wakes on it. The agent's text is shown as plain text.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AsksState, ParamValue } from '../shared/api.ts';
import { ago } from './App.tsx';
import { api } from './api.ts';
import { answerText } from './AsksPage.tsx';

type Item = { at: number; key: string; from: 'agent' | 'you'; label?: string; text: string; tone?: string };

/** Everything said about one design (or, without a design, the general conversation), oldest first. */
function thread(asks: AsksState, design?: string): Item[] {
  const items: Item[] = [];
  const mine = <T extends { design?: string }>(xs: T[]) => xs.filter((x) => x.design === design);
  for (const a of mine(asks.asks)) {
    if (a.status === 'open') continue; // open ones are cards below, where they can be answered
    items.push({ at: Date.parse(a.askedAt), key: `a${a.id}`, from: 'agent', label: a.kind === 'proposal' ? 'Proposed a change' : 'Asked', text: a.text });
    items.push({
      at: Date.parse(a.closedAt ?? a.askedAt),
      key: `r${a.id}`,
      from: a.status === 'cancelled' ? 'agent' : 'you',
      label: a.status === 'cancelled' ? 'Withdrew it' : 'Answered',
      text: answerText(a),
      tone: a.status === 'cancelled' ? 'muted' : undefined,
    });
  }
  for (const m of mine(asks.messages)) items.push({ at: Date.parse(m.at), key: `m${m.id}`, from: 'agent', text: m.text });
  for (const n of mine(asks.notes)) {
    const values = n.params && Object.keys(n.params).length ? paramsText(n.params) : undefined;
    items.push({
      at: Date.parse(n.at),
      key: `n${n.id}`,
      from: 'you',
      label: values ? 'Sent values' : undefined,
      text: [n.text, values].filter(Boolean).join('\n'),
    });
  }
  return items.sort((x, y) => x.at - y.at);
}

const paramsText = (p: Record<string, ParamValue>) =>
  Object.entries(p)
    .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
    .join(', ');

/** Whether a message reaches the agent now, or waits for its next check. */
export function Listening({ asks }: { asks: AsksState }) {
  if (asks.reachable === false) return <p className="listening off">App server offline: messages can't be sent right now.</p>;
  if (asks.listening)
    return (
      <p className="listening on">
        <span className="dot" /> Claude is listening: your message reaches it right away.
      </p>
    );
  return (
    <p className="listening off">
      <span className="dot" /> Claude isn't listening right now{asks.lastSeen ? ` (last checked in ${ago(Date.parse(asks.lastSeen))})` : ''}.
      Your message is kept and reaches it at its next check. To nudge it, tell Claude Code: “check the partsmith inbox”.
    </p>
  );
}

export function Conversation({ asks, design, children }: { asks: AsksState; design?: string; children?: ReactNode }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<{ sending?: boolean; error?: string }>({});
  const items = thread(asks, design);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [items.length]);

  const send = () => {
    const t = text.trim();
    if (!t) return;
    setState({ sending: true });
    api.note({ ...(design && { design }), text: t }).then(
      () => {
        setText('');
        setState({});
      },
      (e: Error) => setState({ error: e.message }),
    );
  };

  return (
    <div className="conversation">
      <ol className="thread">
        {items.length === 0 && <li className="empty">No conversation yet. Write below, or answer the agent's questions here.</li>}
        {items.map((i) => (
          <li key={i.key} className={`msg ${i.from} ${i.tone ?? ''}`}>
            <span className="meta muted">
              {i.from === 'agent' ? 'Claude' : 'You'}
              {i.label && ` · ${i.label}`} · {ago(i.at)}
            </span>
            <p>{i.text}</p>
          </li>
        ))}
      </ol>
      {children /* open questions and proposals, answerable */}
      <div ref={end} />
      <div className="composer">
        <Listening asks={asks} />
        <textarea
          rows={3}
          maxLength={4000}
          placeholder={design ? `Message Claude about ${design}…` : 'Message Claude…'}
          value={text}
          disabled={asks.reachable === false}
          onChange={(e) => {
            setText(e.target.value);
            setState({});
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="composer-actions">
          <small className="muted">Enter to send · Shift+Enter for a new line</small>
          <button className="primary" disabled={state.sending || !text.trim() || asks.reachable === false} onClick={send}>
            Send
          </button>
        </div>
        {state.error && <p className="error">{state.error}</p>}
      </div>
    </div>
  );
}
