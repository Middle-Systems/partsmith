import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Bed, Design, GcodeInfo, ParamValue, PrintRequest, Queue, RenderResult } from '../shared/api.ts';
import { ago } from './App.tsx';
import { api } from './api.ts';
import { Plate } from './art.tsx';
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
type SideTab = 'activity' | 'params' | 'project' | 'slicing';

export function DesignPage({
  name,
  bed,
  queue,
  drafts,
  changedAt,
}: {
  name: string;
  bed: Bed;
  queue: Queue;
  drafts: boolean;
  changedAt: number;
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

  if (error) return <p className="error">{error}</p>;
  if (!design) return <p className="empty">Loading…</p>;

  const changes = Object.entries(overrides);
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
            {side === 'activity' && <Activity design={design} queue={queue} />}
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
                    <button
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
                  <GcodeCard key={g.name} g={g} folder={design.folder} />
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
function Activity({ design, queue }: { design: Design; queue: Queue }) {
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
    events.push({ at: Date.parse(r.requestedAt), text: 'Print requested', detail: r.reason ?? r.file });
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

function GcodeCard({ g, folder }: { g: GcodeInfo; folder: string }) {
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
      </div>
    </div>
  );
}
