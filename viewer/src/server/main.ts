// print-me-this viewer: watches a workshop repo's designs/ and serves the web app + API.
//   node src/server/main.ts [--dev]
// Env: WORKSHOP (repo root, default: the repo this viewer lives in), PORT (5173), HOST (0.0.0.0),
//      VIEWER_WATCH=polling|native (polling: bind mounts from Windows/macOS hosts miss native events),
//      VIEWER_CACHE (directory for slider renders; default designs/<name>/out/.viewer),
//      OPENSCAD (binary), OPENSCAD_BACKEND (default: manifold when supported),
//      BRIDGE_URL (printer bridge, e.g. https://printer-pi.local:8443, for approval cards)
import Fastify, { type FastifyReply } from 'fastify';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch } from 'chokidar';
import { NotFound, Workshop } from './workshop.ts';
import { CACHE_DIR, Renderer } from './render.ts';
import type { RenderRequest, ServerEvent } from '../shared/api.ts';

const viewerDir = fileURLToPath(new URL('../..', import.meta.url));
const root = resolve(process.env.WORKSHOP ?? join(viewerDir, '..'));
const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? '0.0.0.0';

const workshop = new Workshop(root);
const renderer = new Renderer(workshop, {
  openscad: process.env.OPENSCAD,
  cacheRoot: process.env.VIEWER_CACHE ? resolve(process.env.VIEWER_CACHE) : undefined,
});
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
  app.log.error(err);
  return reply.code(500).send({ error: err.message });
});

const CONTENT_TYPES: Record<string, string> = {
  stl: 'model/stl',
  png: 'image/png',
  gcode: 'text/plain; charset=utf-8',
  '3mf': 'model/3mf',
};

async function sendFile(reply: FastifyReply, path: string) {
  const s = await stat(path).catch(() => undefined);
  if (!s?.isFile()) throw new NotFound('not found');
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return reply
    .header('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream')
    .header('content-length', s.size)
    .header('cache-control', 'no-cache')
    .send(createReadStream(path));
}

type P<T = object> = { Params: { name: string } & T };

app.get('/api/designs', () => workshop.list());
app.get('/api/bed', () => workshop.bed());
const bridgeUrl = process.env.BRIDGE_URL?.replace(/\/$/, '');
app.get('/api/info', async () => ({ ...(await renderer.info()), ...(bridgeUrl ? { bridgeUrl } : {}) }));
app.get<P>('/api/designs/:name', (req) => workshop.get(req.params.name));
app.get<P<{ file: string }>>('/api/designs/:name/out/:file', (req, reply) =>
  sendFile(reply, workshop.outPath(req.params.name, req.params.file)),
);
app.get<P<{ file: string }>>('/api/designs/:name/thumbnail/:file', async (req, reply) =>
  reply.header('content-type', 'image/png').send(await workshop.thumbnail(req.params.name, req.params.file)),
);
app.get<P<{ file: string }>>('/api/designs/:name/toolpath/:file', async (req, reply) =>
  reply
    .header('content-type', 'application/octet-stream')
    .header('cache-control', 'no-cache')
    .send(Buffer.from(await workshop.toolpath(req.params.name, req.params.file))),
);
app.post<P & { Body: RenderRequest }>(
  '/api/designs/:name/render',
  {
    schema: {
      body: {
        type: 'object',
        required: ['params'],
        properties: {
          params: { type: 'object', maxProperties: 200 },
          quality: { type: 'string', enum: ['draft', 'full'] },
        },
      },
    },
  },
  (req) => renderer.render(req.params.name, req.body.params, req.body.quality),
);
app.get<P<{ file: string }>>('/api/designs/:name/render/:file', (req, reply) =>
  sendFile(reply, renderer.renderedPath(req.params.name, req.params.file)),
);

// --- Live updates: server-sent events driven by a watcher on designs/, lib/ and config/ --------
const clients = new Set<FastifyReply['raw']>();
app.get('/api/events', (req, reply) => {
  reply.hijack();
  reply.raw.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  reply.raw.write(': connected\n\n');
  clients.add(reply.raw);
  req.raw.on('close', () => clients.delete(reply.raw));
});
setInterval(() => clients.forEach((c) => c.write(': ping\n\n')), 25_000).unref();

const pending = new Map<string, NodeJS.Timeout>();
function emit(event: ServerEvent) {
  const key = event.type === 'changed' ? event.design : '*';
  clearTimeout(pending.get(key));
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key);
      const data = `data: ${JSON.stringify(event)}\n\n`;
      clients.forEach((c) => c.write(data));
    }, 300),
  );
}

const polling = (process.env.VIEWER_WATCH ?? 'polling') === 'polling';
const watcher = watch([join(root, 'designs'), join(root, 'lib'), join(root, 'config')], {
  ignoreInitial: true,
  backend: polling ? 'polling' : 'auto',
  pollingInterval: 1000,
  awaitWriteFinish: { stabilityThreshold: 700, pollInterval: 200 },
  ignored: (path: string) =>
    path.split(sep).includes(CACHE_DIR) || /[/\\]designs[/\\][^/\\]+[/\\]ref([/\\]|$)/.test(path),
});
watcher.on('all', (event, path) => {
  const [top, design, ...rest] = relative(root, path).split(sep);
  if (top !== 'designs') return emit({ type: 'designs' }); // lib/ or config/ change
  if (!design) return;
  if (rest.length === 0 && (event === 'addDir' || event === 'unlinkDir')) return emit({ type: 'designs' });
  emit({ type: 'changed', design });
  if (rest.length === 1 && rest[0] === 'model.scad') emit({ type: 'designs' });
});
watcher.on('error', (err) => app.log.warn({ err }, 'watcher error'));

// --- Web app: Vite middleware in dev, the built bundle otherwise ------------------------------
if (dev) {
  const { createServer } = await import('vite');
  const { default: middie } = await import('@fastify/middie');
  await app.register(middie);
  const vite = await createServer({
    root: viewerDir,
    appType: 'custom',
    server: {
      middlewareMode: true,
      hmr: { server: app.server },
      ...(polling ? { watch: { usePolling: true, interval: 300 } } : {}),
    },
  });
  app.use(vite.middlewares);
  app.get('/*', async (req, reply) => {
    if (req.url.startsWith('/api/')) throw new NotFound('not found');
    const html = await readFile(join(viewerDir, 'index.html'), 'utf8');
    return reply.type('text/html').send(await vite.transformIndexHtml(req.url, html));
  });
} else {
  const { default: fastifyStatic } = await import('@fastify/static');
  await app.register(fastifyStatic, { root: join(viewerDir, 'dist'), wildcard: false });
  app.get('/*', (req, reply) => {
    if (req.url.startsWith('/api/')) throw new NotFound('not found');
    return reply.sendFile('index.html');
  });
}

await app.listen({ port, host });
app.log.info(`workshop: ${root}${dev ? ' (dev)' : ''}`);
