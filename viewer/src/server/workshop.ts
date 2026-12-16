// Read-only view of a workshop repo: designs/<name>/{design.md, model.scad, out/} (and the
// calibration prints in calibration/<name>/, same layout), the printer folder map and the slicer
// profile's bed.
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Stats } from 'node:fs';
import { parseParams } from '../shared/customizer.ts';
import { encodeToolpath, parseToolpath } from '../shared/gcode.ts';
import type { Bed, Design, DesignSummary, GcodeInfo, OutFile } from '../shared/api.ts';

export const DESIGN_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/; // same rule as scripts/new-design.sh
export const OUT_FILE = /^[\w][\w.-]*$/;
/** Where designs live; names are unique across both (scripts/design-dir.sh). */
export const DESIGN_ROOTS = ['designs', 'calibration'] as const;

export class Workshop {
  readonly root: string;
  constructor(root: string) {
    this.root = root;
  }

  designDir(name: string): string {
    if (!DESIGN_NAME.test(name)) throw new NotFound(`no design ${name}`);
    for (const top of DESIGN_ROOTS) {
      const dir = join(this.root, top, name);
      if (existsSync(dir)) return dir;
    }
    return join(this.root, 'designs', name);
  }

  outPath(name: string, file: string): string {
    if (!OUT_FILE.test(file)) throw new NotFound(`no file ${file}`);
    return join(this.designDir(name), 'out', file);
  }

  async list(): Promise<DesignSummary[]> {
    const folders = await this.folders();
    const names = new Set<string>();
    for (const top of DESIGN_ROOTS) {
      const entries = await readdir(join(this.root, top), { withFileTypes: true }).catch(() => []);
      for (const e of entries) if (e.isDirectory() && DESIGN_NAME.test(e.name)) names.add(e.name);
    }
    const designs = await Promise.all([...names].map((n) => this.summary(n, folders)));
    return designs.filter((d) => d !== undefined).sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(name: string): Promise<Design> {
    const s = await this.summary(name, await this.folders());
    if (!s) throw new NotFound(`no design ${name}`);
    const dir = this.designDir(name);
    const [readme, model, out] = await Promise.all([
      readFile(join(dir, 'design.md'), 'utf8').catch(() => undefined),
      readFile(join(dir, 'model.scad'), 'utf8').catch(() => undefined),
      this.outFiles(name),
    ]);
    const modelStat = await statOrUndefined(join(dir, 'model.scad'));
    const stls = out.filter((f) => f.name.endsWith('.stl'));
    // The design's own STL first, then any extra parts.
    stls.sort((a, b) => Number(b.name === `${name}.stl`) - Number(a.name === `${name}.stl`) || a.name.localeCompare(b.name));
    const gcodes = await Promise.all(
      out.filter((f) => f.name.endsWith('.gcode')).map((f) => this.gcodeInfo(name, f)),
    );
    return {
      ...s,
      readme,
      params: model ? parseParams(model) : [],
      stls,
      gcodes,
      modelMtime: modelStat?.mtimeMs,
    };
  }

  /** Bed size from the slicer profile (config/slicer/default.ini). */
  async bed(): Promise<Bed> {
    const ini = await readFile(join(this.root, 'config/slicer/default.ini'), 'utf8').catch(() => '');
    const shape = /^bed_shape\s*=\s*(.+)$/m.exec(ini)?.[1];
    const height = /^max_print_height\s*=\s*([\d.]+)/m.exec(ini)?.[1];
    const pts = (shape ?? '').split(',').map((p) => p.trim().split('x').map(Number));
    const xs = pts.map((p) => p[0]).filter(Number.isFinite);
    const ys = pts.map((p) => p[1]).filter(Number.isFinite);
    if (xs.length < 3) return { x: 220, y: 220 };
    return {
      x: Math.max(...xs) - Math.min(...xs),
      y: Math.max(...ys) - Math.min(...ys),
      ...(height ? { maxZ: Number(height) } : {}),
    };
  }

  private async summary(name: string, folders: Map<string, string>): Promise<DesignSummary | undefined> {
    const dir = this.designDir(name);
    const model = await statOrUndefined(join(dir, 'model.scad'));
    if (!model) return undefined;
    const [readme, stl, preview, out] = await Promise.all([
      statOrUndefined(join(dir, 'design.md')),
      statOrUndefined(join(dir, 'out', `${name}.stl`)),
      statOrUndefined(join(dir, 'out', 'preview.png')),
      this.outFiles(name),
    ]);
    const mtimes = [model, readme].filter((s) => s !== undefined).map((s) => s.mtimeMs);
    const gcode = out.find((f) => f.name === `${name}.gcode`);
    const g = gcode && (await this.gcodeInfo(name, gcode));
    return {
      name,
      calibration: dir.startsWith(join(this.root, 'calibration')),
      folder: folders.get(name) ?? 'misc',
      hasPreview: preview !== undefined,
      stale: stl !== undefined && stl.mtimeMs < model.mtimeMs,
      updated: Math.max(...mtimes, ...out.map((f) => f.mtime)),
      ...(g && { slice: { printTime: g.printTime, filamentG: g.filamentG, filamentType: g.filamentType } }),
    };
  }

  private async outFiles(name: string): Promise<OutFile[]> {
    const dir = join(this.designDir(name), 'out');
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = await Promise.all(
      entries
        .filter((e) => e.isFile() && OUT_FILE.test(e.name))
        .map(async (e) => {
          const s = await stat(join(dir, e.name));
          return { name: e.name, size: s.size, mtime: s.mtimeMs };
        }),
    );
    return files;
  }

  private async folders(): Promise<Map<string, string>> {
    const conf = await readFile(join(this.root, 'config/print-folders.conf'), 'utf8').catch(() => '');
    const map = new Map<string, string>();
    for (const line of conf.split(/\r?\n/)) {
      const [design, folder] = line.replace(/#.*/, '').trim().split(/\s+/);
      if (design && folder) map.set(design, folder);
    }
    return map;
  }

  private gcodeCache = new Map<string, { mtime: number; info: Omit<GcodeInfo, keyof OutFile> }>();

  private async gcodeInfo(name: string, file: OutFile): Promise<GcodeInfo> {
    const path = this.outPath(name, file.name);
    let cached = this.gcodeCache.get(path);
    if (!cached || cached.mtime !== file.mtime) {
      const text = await readFile(path, 'utf8');
      cached = { mtime: file.mtime, info: parseGcodeInfo(text) };
      this.gcodeCache.set(path, cached);
    }
    const { thumbnail, ...info } = cached.info;
    return {
      ...file,
      ...info,
      ...(thumbnail ? { thumbnail: `/api/designs/${name}/thumbnail/${file.name}?v=${file.mtime}` } : {}),
    };
  }

  private toolpaths = new Map<string, { mtime: number; data: Uint8Array }>();

  /** Encoded extrusion toolpath of a G-code file (see shared/gcode.ts), cached per file version. */
  async toolpath(name: string, file: string): Promise<Uint8Array> {
    if (!file.endsWith('.gcode')) throw new NotFound('not a G-code file');
    const path = this.outPath(name, file);
    const s = await statOrUndefined(path);
    if (!s) throw new NotFound(`no file ${file}`);
    const hit = this.toolpaths.get(path);
    if (hit?.mtime === s.mtimeMs) return hit.data;
    const data = encodeToolpath(parseToolpath(await readFile(path, 'utf8')));
    this.toolpaths.delete(path);
    this.toolpaths.set(path, { mtime: s.mtimeMs, data });
    if (this.toolpaths.size > 4) this.toolpaths.delete(this.toolpaths.keys().next().value!);
    return data;
  }

  /** The largest thumbnail embedded in a G-code file, as PNG bytes. */
  async thumbnail(name: string, file: string): Promise<Buffer> {
    const text = await readFile(this.outPath(name, file), 'utf8');
    const png = largestThumbnail(text);
    if (!png) throw new NotFound('no thumbnail');
    return png;
  }
}

export class NotFound extends Error {
  readonly statusCode = 404;
}
export class BadRequest extends Error {
  readonly statusCode = 400;
}

async function statOrUndefined(path: string): Promise<Stats | undefined> {
  return stat(path).catch(() => undefined);
}

/** Slicer statistics from PrusaSlicer G-code (footer comments and layer markers). */
export function parseGcodeInfo(text: string): Omit<GcodeInfo, keyof OutFile> {
  const value = (key: string) => {
    const m = new RegExp(`^; ${key.replace(/[[\]()]/g, '\\$&')} = (.*)$`, 'm').exec(text);
    return m?.[1].trim();
  };
  const num = (key: string) => {
    const v = value(key);
    return v === undefined || Number.isNaN(Number(v)) ? undefined : Number(v);
  };
  const info: Omit<GcodeInfo, keyof OutFile> = {};
  const set = <K extends keyof typeof info>(k: K, v: (typeof info)[K] | undefined) => {
    if (v !== undefined) info[k] = v;
  };
  set('printTime', value('estimated printing time (normal mode)'));
  set('filamentG', num('filament used [g]'));
  set('filamentMm', num('filament used [mm]'));
  set('filamentType', value('filament_type'));
  set('layerHeight', num('layer_height'));
  set('nozzleC', num('temperature'));
  set('bedC', num('bed_temperature'));
  const layers = text.match(/^;LAYER_CHANGE$/gm)?.length ?? num('total layers count');
  set('layers', layers);
  if (/^; thumbnail begin /m.test(text)) info.thumbnail = 'yes';
  return info;
}

export function largestThumbnail(text: string): Buffer | undefined {
  let best: { area: number; data: string } | undefined;
  const re = /^; thumbnail begin (\d+)x(\d+) \d+\r?\n([\s\S]*?)^; thumbnail end/gm;
  for (const m of text.matchAll(re)) {
    const area = Number(m[1]) * Number(m[2]);
    if (!best || area > best.area) best = { area, data: m[3].replace(/^; ?/gm, '').replace(/\s+/g, '') };
  }
  return best ? Buffer.from(best.data, 'base64') : undefined;
}
