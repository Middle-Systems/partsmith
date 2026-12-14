// Parse OpenSCAD customizer parameters from a model's source, and turn overrides back into
// `-D name=value` arguments for the renderer.
//
// Follows OpenSCAD's customizer conventions, plus the workshop's own:
//   /* [Section] */            starts a section; /* [Hidden] */ hides what follows
//   // description             on the line above a parameter (OpenSCAD style)
//   name = 10; // [0:1:50]     trailing widget spec: range, or [a, b, c] / [1:Small, 2:Big] options
//   name = 10; // description  trailing plain comment = description (workshop style)
// Only top-level assignments of literal values count, and parsing stops at the first module or
// function definition (parameters live at the top of the file).

export type ParamValue = number | boolean | string | number[];

export type Widget =
  | { kind: 'number'; min?: number; max?: number; step?: number }
  | { kind: 'checkbox' }
  | { kind: 'text' }
  | { kind: 'vector' }
  | { kind: 'dropdown'; options: { value: number | string; label: string }[] };

export interface Param {
  name: string;
  value: ParamValue;
  section: string;
  description?: string;
  widget: Widget;
  line: number; // 1-based
}

const SECTION = /^\s*\/\*\s*\[([^\]]+)\]\s*\*\/\s*$/;
const ASSIGN = /^\s*([A-Za-z_$][\w$]*)\s*=\s*(.+?)\s*;\s*(?:\/\/\s*(.*?))?\s*$/;
const LINE_COMMENT = /^\s*\/\/\s?(.*?)\s*$/;
const DEFINITION = /^\s*(module|function)\b/;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

export function parseParams(source: string): Param[] {
  const params: Param[] = [];
  let section = 'Parameters';
  let hidden = false;
  let inBlock = false;
  let comment: string | undefined; // pending description from the line(s) above

  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (inBlock) {
      if (line.includes('*/')) inBlock = false;
      continue;
    }
    const sec = SECTION.exec(line);
    if (sec) {
      section = sec[1].trim();
      hidden = section.toLowerCase() === 'hidden';
      comment = undefined;
      continue;
    }
    if (/^\s*\/\*/.test(line)) {
      if (!line.includes('*/')) inBlock = true;
      comment = undefined;
      continue;
    }
    if (DEFINITION.test(line)) break;

    const c = LINE_COMMENT.exec(line);
    if (c) {
      comment = comment === undefined ? c[1] : `${comment} ${c[1]}`;
      continue;
    }

    const a = ASSIGN.exec(line);
    if (a && !hidden) {
      const value = parseValue(a[2]);
      if (value !== undefined) {
        const trailing = a[3] || undefined;
        const spec = trailing && /^\[.*\]$/.test(trailing) ? trailing : undefined;
        const description = (spec ? comment : (trailing ?? comment)) || undefined;
        params.push({
          name: a[1],
          value,
          section,
          ...(description ? { description } : {}),
          widget: widgetFor(value, spec),
          line: i + 1,
        });
      }
    }
    comment = undefined; // descriptions only attach to the very next line
  }
  return params;
}

function parseValue(src: string): ParamValue | undefined {
  const s = src.trim();
  if (NUMBER.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  const str = /^"((?:[^"\\]|\\.)*)"$/.exec(s);
  if (str) return str[1].replace(/\\(.)/g, '$1');
  const vec = /^\[(.*)\]$/.exec(s);
  if (vec) {
    const items = vec[1].split(',').map((x) => x.trim());
    if (items.length > 0 && items.every((x) => NUMBER.test(x))) return items.map(Number);
  }
  return undefined; // an expression: derived, not a parameter
}

function widgetFor(value: ParamValue, spec: string | undefined): Widget {
  if (typeof value === 'boolean') return { kind: 'checkbox' };
  if (Array.isArray(value)) return { kind: 'vector' };

  if (spec) {
    const body = spec.slice(1, -1).trim();
    if (typeof value === 'number' && !body.includes(',')) {
      const parts = body.split(':').map((x) => x.trim());
      if (parts.every((x) => NUMBER.test(x))) {
        const n = parts.map(Number);
        if (n.length === 1) return { kind: 'number', min: 0, max: n[0] };
        if (n.length === 2) return { kind: 'number', min: n[0], max: n[1] };
        if (n.length === 3) return { kind: 'number', min: n[0], step: n[1], max: n[2] };
      }
    }
    const options = body.split(',').map((item) => {
      const [raw, ...label] = item.split(':');
      const v = raw.trim().replace(/^"(.*)"$/, '$1');
      const optValue = typeof value === 'number' && NUMBER.test(v) ? Number(v) : v;
      return { value: optValue, label: label.length ? label.join(':').trim() : v };
    });
    if (options.length > 1) return { kind: 'dropdown', options };
  }
  return typeof value === 'number' ? { kind: 'number' } : { kind: 'text' };
}

/** `-D` arguments for OpenSCAD, for the given overrides. */
export function toDefines(overrides: Record<string, ParamValue>): string[] {
  return Object.entries(overrides).flatMap(([name, value]) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`invalid parameter name: ${name}`);
    return ['-D', `${name}=${formatValue(value)}`];
  });
}

function formatValue(value: ParamValue): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`invalid number: ${value}`);
    return String(value);
  }
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return `"${value.replace(/[\\"]/g, '\\$&')}"`;
  // Values arrive as JSON from the browser: only flat number vectors are parameters.
  if (Array.isArray(value) && value.every((x) => typeof x === 'number')) return `[${value.map(formatValue).join(', ')}]`;
  throw new Error(`unsupported value: ${JSON.stringify(value)}`);
}
