import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AsksState, Bed, Design, GcodeInfo, ParamValue, PrintRequest, Queue, RenderResult } from '../shared/api.ts';
import { ago } from './App.tsx';
import { api } from './api.ts';
import { Plate } from './art.tsx';
import { AskCard, answerText } from './AsksPage.tsx';
import { Conversation } from './Conversation.tsx';
import { filamentOf, filamentStyle } from './filament.ts';
import { GcodeView } from './GcodeView.tsx';
import { ModelView } from './ModelView.tsx';
import { ParamPanel } from './ParamPanel.tsx';

type RenderState =
  | { status: 'idle' }
  | { status: 'rendering'; since: number; draft?: RenderResult } // draft shown while the full render runs
  | { status: 'done'; result: RenderResult }
  | { status: 'error'; messages: string[] };

const DEBOUNCE_MS = 500;

// drafts: render a coarse draft alongside each full render (pointless when Manifold is fast anyway)
type SideTab = 'agent' | 'activity' | 'params' | 'project' | 'slicing';

export function DesignPage({
  name,
  bed,
  queue,
  asks,
  onAsksChange,
  drafts,
  changedAt,
  canQueue,
}: {
  name: string;
  bed: Bed;
  queue: Queue;
  asks: AsksState;
  onAsksChange: () => void;
  drafts: boolean;
  changedAt: number;
  canQueue: boolean; // a printer is configured: sliced files can be added to the queue here
}) {
  const [side, setSide] = useState<SideTab>('activity');
  const [design, setDesign] = useState<Design>();
  const [error, setError] = useState<string>();
  const [values, setValues] = useState<Record<string, ParamValue>>({});
  const [fresh, setFresh] = useState(false); // render the current model even without overrides
  const [view, setView] = useState<string>('model'); // 'model' or a G-code file name
  const [render, setRender] = useState<RenderState>({ status: 'idle' });
  const [stlUrl, setStlUrl] = useState<string>();
  const request = useRef(0);
  const [previewing, setPreviewing] = useState<string>(); // id of the proposal shown on the model
  const [noteText, setNoteText] = useState('');
  const [noteState, setNoteState] = useState<string>();

  useEffect(() => {
    api.design(name).then(setDesign, (e: Error) => setError(e.message));
  }, [name, changedAt]);

  // Overrides = parameters the user moved away from the model's defaults (and that still exist).
  const overrides = useMemo(() => {
    const out: Record<string, ParamValue> = {};
    for (const p of design?.params ?? []) {
      if (p.name in values && JSON.stringify(values[p.name]) !== JSON.stringify(p.value)) out[p.name] = values[p.name];
    }
    return out;
  }, [design?.params, values]);
  const overridesKey = JSON.stringify(overrides);
  const mainStl = design?.stls.find((s) => s.name === `${name}.stl`);
  const useRenderer = Object.keys(overrides).length > 0 || !mainStl || fresh;

  useEffect(() => {
    if (!design) return;
    const id = ++request.current;
    if (!useRenderer) {
      setStlUrl(api.outUrl(name, mainStl!.name, mainStl!.mtime));
      setRender({ status: 'idle' });
      return;
    }
    // Draft and full render run side by side; the draft shows first unless the full one wins.
    const timer = setTimeout(() => {
      const since = Date.now();
      let fullDone = false;
      const failed = (e: Error) => id === request.current && setRender({ status: 'error', messages: [e.message] });
      setRender({ status: 'rendering', since });
      if (drafts) api.render(name, overrides, 'draft').then((draft) => {
        if (id !== request.current || fullDone || draft.cancelled) return;
        if (draft.ok && draft.stl) {
          setStlUrl(draft.stl);
          setRender({ status: 'rendering', since, draft });
        } else setRender({ status: 'error', messages: draft.messages });
      }, failed);
      api.render(name, overrides, 'full').then((result) => {
        if (id !== request.current || result.cancelled) return;
        fullDone = true;
        if (result.ok && result.stl) {
          setStlUrl(result.stl);
          setRender({ status: 'done', result });
        } else setRender({ status: 'error', messages: result.messages });
      }, failed);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // Re-run when the model, the pipeline STL or the overrides change.
  }, [name, design?.modelMtime, mainStl?.mtime, overridesKey, useRenderer, drafts]);

  const waitingKey = asks.asks
    .filter((a) => a.status === 'open' && a.design === name)
    .map((a) => a.id)
    .join();
  useEffect(() => {
    if (waitingKey) setSide('agent');
  }, [waitingKey]);

  if (error) return <p className="error">{error}</p>;
  if (!design) return <p className="empty">Loading…</p>;

  const changes = Object.entries(overrides);
  const openAsks = asks.asks.filter((a) => a.status === 'open' && a.design === name);
  const known = new Set(design.params.map((p) => p.name));
  /** A proposal's values that this design actually has (the agent can't set anything else). */
  const applicable = (params: Record<string, ParamValue> = {}) =>
    Object.fromEntries(Object.entries(params).filter(([k]) => known.has(k)));
  const togglePreview = (id: string, params?: Record<string, ParamValue>) => {
    if (previewing === id) {
      setPreviewing(undefined);
      setValues({});
    } else {
      setPreviewing(id);
      setValues(applicable(params));
      setView('model');
    }
  };
  const sendNote = () => {
    setNoteState('sending');
    api.note({ design: name, params: overrides, ...(noteText.trim() && { text: noteText.trim() }) }).then(
      () => {
        setNoteState('sent');
        setNoteText('');
      },
      (e: Error) => setNoteState(e.message),
    );
  };
  const gcodeTab = design.gcodes.find((g) => g.name === view); // undefined → model (also if the file went away)
  return (
    <div className="design" style={filamentStyle(name)}>
      <header>
        <h2>
          <span className="swatch" title={`${filamentOf(name).name}, this project's colour`} />
          {design.name}
        </h2>
        <span className="badge">{design.folder}</span>
        {design.stale && !fresh && (
          <button className="badge warn" onClick={() => setFresh(true)} title="Render the current model.scad">
            STL older than model.scad — render current
          </button>
        )}
        <RenderStatus render={render} usingPipelineStl={!useRenderer} />
      </header>

      <div className="design-body">
        <section className="viewport">
          {design.gcodes.length > 0 && (
            <div className="tabs" role="tablist">
              <button role="tab" aria-selected={!gcodeTab} onClick={() => setView('model')}>
                Model
              </button>
              {design.gcodes.map((g) => (
                <button key={g.name} role="tab" aria-selected={gcodeTab?.name === g.name} onClick={() => setView(g.name)}>
                  Layers{design.gcodes.length > 1 ? ` · ${g.name}` : ''}
                </button>
              ))}
            </div>
          )}
          {gcodeTab ? (
            <GcodeView
              url={`/api/designs/${name}/toolpath/${gcodeTab.name}?v=${Math.round(gcodeTab.mtime)}`}
              bed={bed}
              fitKey={`${name}/${gcodeTab.name}`}
            />
          ) : (
            <ModelView url={stlUrl} bed={bed} fitKey={name} color={filamentOf(name).hex} />
          )}
          {render.status === 'error' && (
            <pre className="messages error">{render.messages.join('\n') || 'Render failed'}</pre>
          )}
          {render.status === 'done' && render.result.messages.length > 0 && (
            <pre className="messages">{render.result.messages.join('\n')}</pre>
          )}
        </section>

        <aside className="side">
          <div className="side-tabs" role="tablist">
            {(
              [
                ...(asks.configured ? [['agent', `Chat${openAsks.length ? ` (${openAsks.length})` : ''}`]] : []),
                ['activity', 'Activity'],
                ['params', `Parameters${changes.length ? ` (${changes.length})` : ''}`],
                ['project', 'Project'],
                ['slicing', `Slicing${design.gcodes.length ? ` (${design.gcodes.length})` : ''}`],
              ] as [SideTab, string][]
            ).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={side === id} onClick={() => setSide(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="side-body">
            {side === 'agent' && (
              <Conversation asks={asks} design={name}>
                {openAsks.map((a) => {
                  const proposed = applicable(a.params);
                  // Previewing, and the sliders no longer match the proposal: offer to send them instead.
                  const mine = previewing === a.id && changes.length > 0 && !sameValues(overrides, proposed) ? overrides : undefined;
                  return (
                    <AskCard
                      key={a.id}
                      ask={a}
                      params={design.params}
                      onDone={() => {
                        if (previewing === a.id) setPreviewing(undefined);
                        onAsksChange();
                      }}
                      preview={a.kind === 'proposal' ? { active: previewing === a.id, toggle: () => togglePreview(a.id, a.params) } : undefined}
                      userValues={mine}
                    />
                  );
                })}
              </Conversation>
            )}
            {side === 'activity' && <Activity design={design} queue={queue} asks={asks} />}
            {side === 'params' && (
              <>
                <ParamPanel
                  params={design.params}
                  values={values}
                  onChange={(n, v) => setValues((old) => ({ ...old, [n]: v }))}
                  onReset={() => setValues({})}
                />
                {changes.length > 0 && (
                  <div className="changes">
                    <p>
                      Preview only — <code>model.scad</code> is unchanged. To keep these values, give them to the agent:
                    </p>
                    <pre>{changes.map(([k, v]) => `${k} = ${JSON.stringify(v)};`).join('\n')}</pre>
                    {asks.configured && (
                      <div className="send-row">
                        <input
                          type="text"
                          maxLength={4000}
                          placeholder="Note (optional)"
                          value={noteText}
                          onChange={(e) => {
                            setNoteText(e.target.value);
                            setNoteState(undefined);
                          }}
                        />
                        <button className="primary" disabled={noteState === 'sending'} onClick={sendNote}>
                          Send to agent
                        </button>
                      </div>
                    )}
                    {noteState && noteState !== 'sending' && (
                      <p className={noteState === 'sent' ? 'muted' : 'error'}>
                        {noteState === 'sent' ? 'Sent. The agent sees it at its next check.' : noteState}
                      </p>
                    )}
                    <button
                      className="link"
                      onClick={() =>
                        navigator.clipboard?.writeText(changes.map(([k, v]) => `${k} = ${JSON.stringify(v)};`).join('\n'))
                      }
                    >
                      Copy
                    </button>
                  </div>
                )}
              </>
            )}
            {side === 'project' &&
              (design.readme ? (
                <article className="readme">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{design.readme}</ReactMarkdown>
                </article>
              ) : (
                <p className="empty">No design.md</p>
              ))}
            {side === 'slicing' && (
              <>
                {design.gcodes.length === 0 && <p className="empty">Not sliced yet.</p>}
                {design.gcodes.map((g) => (
                  <GcodeCard
                    key={g.name}
                    g={g}
                    folder={design.folder}
                    design={design.name}
                    stale={design.modelMtime !== undefined && design.modelMtime > g.mtime}
                    inQueue={queue.queued.findIndex((e) => e.design === design.name && e.local === g.name)}
                    canQueue={canQueue}
                  />
                ))}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/**
 * Where we left off: what the agent produced and when (from the design's files), and its print
 * requests and what happened to them (from the queue).
 */
function Activity({ design, queue, asks }: { design: Design; queue: Queue; asks: AsksState }) {
  type Event = { at: number; text: string; detail?: string; tone?: string; link?: string };
  const events: Event[] = [];
  if (design.modelMtime) events.push({ at: design.modelMtime, text: 'Model edited', detail: 'model.scad' });
  for (const stl of design.stls) events.push({ at: stl.mtime, text: 'Rendered', detail: stl.name });
  for (const g of design.gcodes) {
    events.push({
      at: g.mtime,
      text: 'Sliced',
      detail: [g.name, g.printTime, g.filamentG !== undefined ? `${g.filamentG} g ${g.filamentType ?? ''}` : undefined].filter(Boolean).join(' · '),
    });
  }
  const mine = (rs: PrintRequest[]) => rs.filter((r) => r.design === design.name);
  for (const r of [...mine(queue.requested), ...mine(queue.queued), ...mine(queue.recent)]) {
    events.push({ at: Date.parse(r.requestedAt), text: r.source === 'user' ? 'You added it to the queue' : 'Print requested', detail: r.source === 'user' ? r.local : (r.reason ?? r.file) });
    const label = { requested: 'Waiting for you in the queue', queued: 'In the queue', started: 'Print started', dismissed: 'Dismissed' }[r.status];
    const at = r.updatedAt ? Date.parse(r.updatedAt) : Date.parse(r.requestedAt) + 1;
    events.push({
      at,
      text: label,
      detail: r.ok === false ? r.result : undefined,
      tone: r.status === 'requested' ? 'action' : r.status,
      link: r.status === 'started' ? '#/print' : '#/queue',
    });
  }
  for (const a of asks.asks.filter((x) => x.design === design.name)) {
    const label = a.kind === 'proposal' ? 'Agent proposed a change' : 'Agent asked';
    events.push({ at: Date.parse(a.askedAt), text: label, detail: a.text, link: '#/asks' });
    if (a.status === 'open') events.push({ at: Date.parse(a.askedAt) + 1, text: 'Waiting for your answer', tone: 'action', link: '#/asks' });
    else events.push({ at: Date.parse(a.closedAt ?? a.askedAt), text: a.status === 'cancelled' ? 'Withdrawn' : 'You answered', detail: answerText(a) });
  }
  events.sort((a, b) => b.at - a.at);
  return (
    <ol className="activity">
      {events.length === 0 && <li className="empty">Nothing yet — the agent's work on this project shows up here.</li>}
      {events.map((e, i) => (
        <li key={i} className={e.tone}>
          <span className="when muted">{ago(e.at)}</span>
          <span className="what">{e.link ? <a href={e.link}>{e.text}</a> : e.text}</span>
          {e.detail && <span className="detail muted">{e.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

function sameValues(a: Record<string, ParamValue>, b: Record<string, ParamValue>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

function RenderStatus({ render, usingPipelineStl }: { render: RenderState; usingPipelineStl: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (render.status !== 'rendering') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [render.status]);
  if (render.status === 'rendering') {
    const elapsed = Math.round((now - render.since) / 1000);
    return render.draft ? (
      <span className="badge busy" title="Coarse circles ($fa=12, $fs=1.5); the full render replaces it">
        Draft · full render… {elapsed} s
      </span>
    ) : (
      <span className="badge busy">Rendering… {elapsed} s</span>
    );
  }
  if (render.status === 'error') return <span className="badge error">Render failed</span>;
  if (render.status === 'done')
    return (
      <span className="badge">{render.result.cached ? 'Preview (cached)' : `Preview rendered in ${render.result.seconds.toFixed(1)} s`}</span>
    );
  return usingPipelineStl ? <span className="badge">out/ STL</span> : null;
}

function GcodeCard({
  g,
  folder,
  design,
  stale,
  inQueue,
  canQueue,
}: {
  g: GcodeInfo;
  folder: string;
  design: string;
  stale: boolean; // sliced before the last model.scad change
  inQueue: number; // position in the queue, -1 if not there
  canQueue: boolean;
}) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const add = () => {
    setState({ busy: true });
    api.addToQueue(design, g.name).then(
      () => setState({}),
      (e: Error) => setState({ error: e.message }),
    );
  };
  const rows: [string, string | undefined][] = [
    ['Time', g.printTime],
    ['Filament', g.filamentG !== undefined ? `${g.filamentG} g${g.filamentMm ? ` · ${(g.filamentMm / 1000).toFixed(2)} m` : ''}` : undefined],
    ['Material', g.filamentType],
    ['Layers', g.layers !== undefined ? `${g.layers}${g.layerHeight ? ` × ${g.layerHeight} mm` : ''}` : undefined],
    ['Temps', g.nozzleC !== undefined ? `${g.nozzleC} °C nozzle · ${g.bedC ?? '?'} °C bed` : undefined],
    ['Printer folder', folder],
  ];
  return (
    <div className="gcode">
      {g.thumbnail && <Plate src={g.thumbnail} />}
      <div>
        <strong>{g.name}</strong>
        <dl>
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        <small>Sliced {new Date(g.mtime).toLocaleString()}</small>
        {stale && <p className="warn-line">Sliced before the last change to model.scad.</p>}
        {canQueue && (
          <div className="queue-add">
            {inQueue >= 0 && (
              <a className="badge ok" href="#/queue">
                In the queue · #{inQueue + 1}
              </a>
            )}
            <button className={inQueue >= 0 ? undefined : 'primary'} disabled={state.busy} onClick={add} title="Check the file, upload it to the printer and put it in the queue. It doesn't start: you start it from the queue.">
              {state.busy ? 'Adding…' : inQueue >= 0 ? 'Add again' : 'Add to print queue'}
            </button>
          </div>
        )}
        {state.error && <p className="error">{state.error}</p>}
      </div>
    </div>
  );
}
