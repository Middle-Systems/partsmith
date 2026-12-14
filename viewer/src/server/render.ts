// Re-render a design with parameter overrides. Results go to designs/<name>/out/.viewer/<hash>.stl
// (or <VIEWER_CACHE>/<name>/ when the repo is mounted read-only), never over the pipeline's own
// out/<name>.stl, and are reused while model.scad and lib/ are
// unchanged. A newer request for the same design and quality cancels the one still running.
// Drafts use OpenSCAD's default facet sizes (coarse circles): ~7x faster on the reference
// designs, so the shape and any assert() failures show within seconds of a slider change.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { toDefines, type ParamValue } from '../shared/customizer.ts';
import type { RenderQuality, RenderResult, RendererInfo } from '../shared/api.ts';
import { BadRequest, NotFound, type Workshop } from './workshop.ts';

const KEEP = 20; // cached renders per design
const TIMEOUT_MS = 10 * 60_000;

export const CACHE_DIR = '.viewer';
const DRAFT = ['-D', '$fa=12', '-D', '$fs=1.5'];

export class Renderer {
  private running = new Map<string, ChildProcess>();
  private cancelled = new WeakSet<ChildProcess>();
  private workshop: Workshop;
  private openscad: string;
  private cacheRoot?: string;
  private infoPromise?: Promise<RendererInfo>;
  constructor(workshop: Workshop, opts: { openscad?: string; cacheRoot?: string } = {}) {
    this.workshop = workshop;
    this.openscad = opts.openscad ?? 'openscad';
    this.cacheRoot = opts.cacheRoot;
  }

  /**
   * OpenSCAD version and geometry backend. Builds that know `--backend` (2024.09+) render with
   * Manifold, often 10-100x faster than CGAL; OPENSCAD_BACKEND overrides ("" = binary default).
   */
  info(): Promise<RendererInfo> {
    this.infoPromise ??= (async () => {
      const run = (arg: string) =>
        promisify(execFile)(this.openscad, [arg], { timeout: 30_000 }).then(
          ({ stdout, stderr }) => stdout + stderr,
          (err: { stdout?: string; stderr?: string }) => `${err.stdout ?? ''}${err.stderr ?? ''}`,
        );
      const [version, help] = await Promise.all([run('--version'), run('--help')]);
      const env = process.env.OPENSCAD_BACKEND;
      const backend = env !== undefined ? env : help.includes('--backend') ? 'manifold' : '';
      return { version: /version\s+(\S+)/i.exec(version)?.[1] ?? 'unknown', backend: backend || 'default' };
    })();
    return this.infoPromise;
  }

  private cacheDir(name: string): string {
    return this.cacheRoot ? join(this.cacheRoot, name) : join(this.workshop.designDir(name), 'out', CACHE_DIR);
  }

  async render(name: string, params: Record<string, ParamValue>, quality: RenderQuality = 'full'): Promise<RenderResult> {
    const started = Date.now();
    const dir = this.workshop.designDir(name);
    const src = join(dir, 'model.scad');
    let defines: string[];
    try {
      defines = toDefines(sorted(params));
      if (quality === 'draft') defines.push(...DRAFT); // after the model's own $fa/$fs: last one wins
    } catch (err) {
      throw new BadRequest((err as Error).message);
    }
    const cache = this.cacheDir(name);
    const info = await this.info();
    const key = createHash('sha256')
      .update(JSON.stringify([defines, info, await this.inputsVersion(dir)]))
      .digest('hex')
      .slice(0, 16);
    const stl = join(cache, `${key}.stl`);
    const url = `/api/designs/${name}/render/${key}.stl`;

    const existing = await stat(stl).catch(() => undefined);
    if (existing) return { ok: true, quality, stl: url, seconds: 0, cached: true, messages: [] };

    const slot = `${name}:${quality}`;
    const previous = this.running.get(slot);
    if (previous) {
      this.cancelled.add(previous);
      previous.kill('SIGTERM');
    }
    await mkdir(cache, { recursive: true });
    const tmp = join(cache, `${key}.${process.pid}.${Date.now()}.tmp.stl`);
    const { code, cancelled, output } = await this.run(slot, [
      ...(info.backend === 'default' ? [] : [`--backend=${info.backend}`]),
      ...defines,
      '-o',
      tmp,
      src,
    ]);
    const seconds = (Date.now() - started) / 1000;
    const messages = output.split(/\r?\n/).filter((l) => /^(ECHO|WARNING|ERROR|TRACE):|assert/i.test(l));

    if (code !== 0) {
      await rm(tmp, { force: true });
      if (cancelled) return { ok: false, quality, seconds, cached: false, messages, cancelled: true };
      return { ok: false, quality, seconds, cached: false, messages: messages.length ? messages : [output.trim()] };
    }
    await rename(tmp, stl);
    await this.prune(cache);
    return { ok: true, quality, stl: url, seconds, cached: false, messages };
  }

  renderedPath(name: string, file: string): string {
    if (!/^[0-9a-f]{16}\.stl$/.test(file)) throw new NotFound('no such render');
    return join(this.cacheDir(name), file);
  }

  private run(slot: string, args: string[]) {
    return new Promise<{ code: number | null; cancelled: boolean; output: string }>((resolve, reject) => {
      // No shell: parameter values reach OpenSCAD as single argv entries.
      const child = spawn(this.openscad, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT_MS });
      this.running.set(slot, child);
      let output = '';
      child.stdout.on('data', (d) => (output += d));
      child.stderr.on('data', (d) => (output += d));
      child.on('error', (err) => {
        if (this.running.get(slot) === child) this.running.delete(slot);
        reject(err);
      });
      child.on('close', (code, signal) => {
        if (this.running.get(slot) === child) this.running.delete(slot);
        const cancelled = this.cancelled.has(child);
        if (signal && !cancelled) output += `\nERROR: OpenSCAD stopped (${signal}; limit ${TIMEOUT_MS / 60_000} min)`;
        resolve({ code, cancelled, output });
      });
    });
  }

  /** Changes whenever a .scad file in the design or in the shared library changes. */
  private async inputsVersion(dir: string): Promise<string> {
    const scad = async (d: string) =>
      (await readdir(d).catch(() => [])).filter((f) => f.endsWith('.scad')).map((f) => join(d, f));
    const files = [...(await scad(dir)), ...(await scad(join(this.workshop.root, 'lib')))];
    const stats = await Promise.all(files.map((f) => stat(f).then((s) => `${f}:${s.mtimeMs}:${s.size}`, () => '')));
    return stats.join('|');
  }

  private async prune(cache: string) {
    const files = await readdir(cache);
    const stls = await Promise.all(
      files.filter((f) => /^[0-9a-f]{16}\.stl$/.test(f)).map(async (f) => ({ f, t: (await stat(join(cache, f))).mtimeMs })),
    );
    stls.sort((a, b) => b.t - a.t);
    await Promise.all(stls.slice(KEEP).map(({ f }) => rm(join(cache, f), { force: true })));
  }
}

function sorted(params: Record<string, ParamValue>): Record<string, ParamValue> {
  return Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
}
