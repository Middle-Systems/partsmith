import type { Param, ParamValue } from '../shared/api.ts';

interface Props {
  params: Param[];
  values: Record<string, ParamValue>;
  onChange: (name: string, value: ParamValue) => void;
  onReset: () => void;
}

export function ParamPanel({ params, values, onChange, onReset }: Props) {
  if (params.length === 0) return <p className="empty">No customizer parameters in model.scad.</p>;
  const sections = Map.groupBy(params, (p) => p.section);
  return (
    <div>
      <div className="params-head">
        <h3>Parameters</h3>
        <button onClick={onReset} disabled={Object.keys(values).length === 0}>
          Reset
        </button>
      </div>
      {[...sections].map(([section, ps]) => (
        <fieldset key={section}>
          <legend>{section}</legend>
          {ps.map((p) => (
            <ParamRow key={p.name} p={p} value={values[p.name] ?? p.value} onChange={(v) => onChange(p.name, v)} />
          ))}
        </fieldset>
      ))}
    </div>
  );
}

function ParamRow({ p, value, onChange }: { p: Param; value: ParamValue; onChange: (v: ParamValue) => void }) {
  const changed = JSON.stringify(value) !== JSON.stringify(p.value);
  return (
    <label className={`param${changed ? ' changed' : ''}`} title={`${p.name} (line ${p.line}), default ${JSON.stringify(p.value)}`}>
      <span className="param-name">
        {p.name}
        {p.description && <small>{p.description}</small>}
      </span>
      <Control p={p} value={value} onChange={onChange} />
    </label>
  );
}

function Control({ p, value, onChange }: { p: Param; value: ParamValue; onChange: (v: ParamValue) => void }) {
  const w = p.widget;
  switch (w.kind) {
    case 'checkbox':
      return <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case 'dropdown':
      return (
        <select
          value={String(value)}
          onChange={(e) => {
            const opt = w.options.find((o) => String(o.value) === e.target.value);
            if (opt) onChange(opt.value);
          }}
        >
          {w.options.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'text':
      return <input type="text" value={String(value)} onChange={(e) => onChange(e.target.value)} />;
    case 'vector':
      return <VectorInput value={value as number[]} onChange={onChange} />;
    case 'number': {
      const v = value as number;
      const r = sliderRange(p.value as number, w);
      return (
        <span className="number">
          <input
            type="range"
            min={r.min}
            max={r.max}
            step={r.step}
            value={v}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          <NumberInput value={v} step={r.step} onChange={onChange} />
        </span>
      );
    }
  }
}

/** Number box that tolerates intermediate text ("-", "1.") while typing. */
function NumberInput({ value, step, onChange }: { value: number; step: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      step={step}
      defaultValue={value}
      key={value}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && commit(e.currentTarget.value)}
    />
  );
  function commit(text: string) {
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n) && n !== value) onChange(n);
  }
}

function VectorInput({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  return (
    <span className="vector">
      {value.map((x, i) => (
        <NumberInput key={i} value={x} step={stepFor(x)} onChange={(n) => onChange(value.map((y, j) => (j === i ? n : y)))} />
      ))}
    </span>
  );
}

/**
 * Slider bounds. Annotated ranges ([min:step:max]) win; otherwise a range around the default:
 * 0..2× for positive values, symmetric for negative ones, with a step one decade below the value.
 */
export function sliderRange(def: number, w: { min?: number; max?: number; step?: number }) {
  const step = w.step ?? stepFor(def);
  const span = Math.abs(def) || 1;
  const min = w.min ?? (def < 0 ? -2 * span : 0);
  const max = w.max ?? 2 * span;
  return { min, max, step };
}

function stepFor(v: number): number {
  if (Number.isInteger(v)) return 1;
  const decimals = Math.min(String(v).split('.')[1]?.length ?? 0, 4);
  return 10 ** -decimals;
}
