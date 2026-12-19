// partsmith viewer: watches a workshop repo's designs/ (and calibration/) and serves the web app + API.
//   node src/server/main.ts [--dev]
// Env: WORKSHOP (repo root, default: the repo this viewer lives in), PORT (5173), HOST (0.0.0.0),
//      VIEWER_WATCH=polling|native (polling: bind mounts from Windows/macOS hosts miss native events),
//      VIEWER_CACHE (directory for slider renders; default designs/<name>/out/.viewer),
//      OPENSCAD (binary), OPENSCAD_BACKEND (default: manifold when supported),
//      MOONRAKER_URL, MOONRAKER_API_KEY, MAX_NOZZLE_C, MAX_BED_C: the printer, for print requests
//        (never set these for a viewer running inside the agent's sandbox: the agent could click),
//      VIEWER_STATE (runtime state, outside the repo; default: VIEWER_CACHE or the temp dir),
//      VIEWER_HOSTS (host names the viewer answers to; default localhost,127.0.0.1,[::1]),
//      APP_SERVER_URL (the app server's user listener, for the agent's questions and proposals;
//        never one the agent can reach — the deployment keeps it on an internal network)
import Fastify, { type FastifyReply } from 'fastify';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch } from 'chokidar';
import { Moonraker, waitingFor } from '@partsmith/printer/moonraker';
import { AppServer } from './app-server.ts';
import { Printer } from './printer.ts';
import { BadRequest, DESIGN_ROOTS, NotFound, Workshop } from './workshop.ts';
import { CACHE_DIR, Renderer } from './render.ts';
import type { ActivePrint, AgentNote, AskAnswer, RenderRequest, ServerEvent } from '../shared/api.ts';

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

const limit = (name: string) => (process.env[name] ? Number(process.env[name]) : NaN);
const limits = { maxNozzleC: limit('MAX_NOZZLE_C'), maxBedC: limit('MAX_BED_C') };
if (process.env.MOONRAKER_URL && !(limits.maxNozzleC > 0 && limits.maxBedC > 0)) {
  console.error('MOONRAKER_URL is set: MAX_NOZZLE_C and MAX_BED_C (the printer\'s hard limits) are required too');
  process.exit(1);
}
const printer = new Printer(
  workshop,
  resolve(process.env.VIEWER_STATE ?? process.env.VIEWER_CACHE ?? join(tmpdir(), 'partsmith-viewer')),
  process.env.MOONRAKER_URL ? new Moonraker(process.env.MOONRAKER_URL, process.env.MOONRAKER_API_KEY) : undefined,
  limits,
);

// Only answer to our own host names (defeats DNS rebinding), and only accept state-changing
// requests from our own page as JSON (a form or script on another site can't send that).
const hosts = new Set(
  (process.env.VIEWER_HOSTS ?? 'localhost,127.0.0.1,[::1]').split(',').map((h) => h.trim().toLowerCase()),
);
app.addHook('onRequest', async (req, reply) => {
  const hostname = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
  if (!hosts.has(hostname)) return reply.code(421).send({ error: `unknown host ${hostname} (VIEWER_HOSTS)` });
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
    const origin = req.headers.origin;
    if (origin && origin.replace(/^https?:\/\//, '').toLowerCase() !== (req.headers.host ?? '').toLowerCase()) {
      return reply.code(403).send({ error: 'cross-site request refused' });
    }
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return reply.code(415).send({ error: 'send JSON' });
    }
  }
});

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
app.get('/api/info', async () => ({ ...(await renderer.info()), printer: printer.configured }));

// --- Printer and print requests ---------------------------------------------------------------
app.get('/api/printer', async (): Promise<ActivePrint> => {
  const status = await printer.status().catch(() => undefined);
  const request = status?.file ? await printer.startedFor(status.file) : undefined;
  const waiting = status ? waitingFor(status) : undefined;
  return { configured: printer.configured, ...(status ? { status } : {}), ...(waiting ? { waiting } : {}), ...(request ? { request } : {}) };
});
app.get('/api/queue', () => printer.queue());

// The agent's questions and design proposals: answered here, relayed to the app server.
const appServer = new AppServer(process.env.APP_SERVER_URL, () => emit({ type: 'asks' }), (msg) => app.log.warn(msg));
app.get('/api/asks', () => appServer.view());
app.post<{ Params: { id: string }; Body: AskAnswer }>('/api/asks/:id/answer', { schema: { body: { type: 'object' } } }, async (req) => {
  req.log.info({ id: req.params.id }, 'answer');
  return appServer.answer(req.params.id, req.body);
});
app.post<{ Body: Omit<AgentNote, 'id' | 'at'> }>('/api/notes', { schema: { body: { type: 'object' } } }, (req) => appServer.note(req.body));
app.post<{ Body: { key: string; action: 'accept' | 'dismiss' | 'start' | 'up' | 'down'; bedClear?: boolean } }>(
  '/api/queue',
  {
    schema: {
      body: {
        type: 'object',
        required: ['key', 'action'],
        properties: {
          key: { type: 'string' },
          action: { enum: ['accept', 'dismiss', 'start', 'up', 'down'] },
          bedClear: { type: 'boolean' },
        },
      },
    },
  },
  async (req) => {
    const { key, action, bedClear } = req.body;
    req.log.info({ key, action }, 'queue');
    if (action === 'accept') await printer.accept(key);
    else if (action === 'dismiss') await printer.dismiss(key);
    else if (action === 'up' || action === 'down') await printer.move(key, action === 'up' ? -1 : 1);
    else {
      const r = await printer.start(key, bedClear === true);
      emit({ type: 'queue' });
      return r;
    }
    emit({ type: 'queue' });
    return printer.queue();
  },
);
// The user queues a design's sliced file themselves (no request from the agent needed).
app.post<{ Body: { design: string; file: string } }>(
  '/api/queue/add',
  {
    schema: {
      body: {
        type: 'object',
        required: ['design', 'file'],
        additionalProperties: false,
        properties: { design: { type: 'string', maxLength: 80 }, file: { type: 'string', maxLength: 200 } },
      },
    },
  },
  async (req) => {
    const { design, file } = req.body;
    req.log.info({ design, file }, 'queue add');
    const entry = await printer.add(design, file);
    emit({ type: 'queue' });
    return entry;
  },
);
app.post<{ Params: { action: string } }>('/api/printer/:action', async (req) => {
  const { action } = req.params;
  req.log.info({ action }, 'printer action');
  if (action === 'pause' || action === 'cancel') return printer.stop(action);
  if (action === 'resume') return printer.resume();
  if (action === 'emergency-stop') return printer.emergencyStop();
  throw new BadRequest('pause, resume, cancel or emergency-stop');
});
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
  const key = event.type === 'changed' ? `design:${event.design}` : event.type; // debounce per kind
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
const watcher = watch([...DESIGN_ROOTS.map((d) => join(root, d)), join(root, 'lib'), join(root, 'config')], {
  ignoreInitial: true,
  backend: polling ? 'polling' : 'auto',
  pollingInterval: 1000,
  awaitWriteFinish: { stabilityThreshold: 700, pollInterval: 200 },
  ignored: (path: string) =>
    path.split(sep).includes(CACHE_DIR) || /[/\\](designs|calibration)[/\\][^/\\]+[/\\]ref([/\\]|$)/.test(path),
});
watcher.on('all', (event, path) => {
  const [top, design, ...rest] = relative(root, path).split(sep);
  if (!(DESIGN_ROOTS as readonly string[]).includes(top)) return emit({ type: 'designs' }); // lib/ or config/ change
  if (!design) return;
  if (rest.length === 0 && (event === 'addDir' || event === 'unlinkDir')) return emit({ type: 'designs' });
  emit({ type: 'changed', design });
  if (rest.length === 1 && rest[0] === 'model.scad') emit({ type: 'designs' });
  if (rest.at(-1) === 'print-request.json') emit({ type: 'queue' });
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
