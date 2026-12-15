// A tiny in-memory Moonraker for tests and for trying the bridge without a printer:
//   node src/fake-moonraker.ts [port]   (default 7125)
// It records every call so tests can assert what reached the "printer".
import Fastify from 'fastify';

export interface FakeState {
  klippy: string;
  job: string;
  file?: string;
  files: Map<string, Buffer>;
  calls: string[]; // "POST /printer/print/start filename=..." etc.
  extruderTarget: number;
  bedTarget: number;
  stopDelayMs: number; // simulate Klipper busy in a temperature wait: pause/cancel answer late
}

export async function startFakeMoonraker(port = 0) {
  const state: FakeState = { klippy: 'ready', job: 'standby', files: new Map(), calls: [], extruderTarget: 0, bedTarget: 0, stopDelayMs: 0 };
  const app = Fastify();
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: 256 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  app.get('/printer/objects/query', () => ({
    result: {
      status: {
        webhooks: { state: state.klippy, state_message: 'Printer is ready' },
        print_stats: { state: state.job, filename: state.file ?? '', print_duration: state.job === 'printing' ? 120 : 0 },
        virtual_sdcard: { progress: state.job === 'printing' ? 0.1 : 0 },
        extruder: { temperature: 22, target: state.extruderTarget },
        heater_bed: { temperature: 21, target: state.bedTarget },
      },
    },
  }));
  app.get('/server/files/list', () => ({
    result: [...state.files].map(([path, b]) => ({ path, size: b.length, modified: 1_797_000_000 })),
  }));
  app.get('/server/files/gcodes/*', (req, reply) => {
    const path = decodeURIComponent((req.params as { '*': string })['*']);
    const f = state.files.get(path);
    return f ? reply.type('text/plain').send(f) : reply.code(404).send({ error: 'not found' });
  });
  app.post('/server/files/upload', async (req) => {
    // Good enough multipart parsing for the bridge's own uploads (one file + root/path fields).
    const body = req.body as Buffer;
    const boundary = /boundary=(.+)$/.exec(req.headers['content-type'] ?? '')![1];
    const parts = body.toString('latin1').split(`--${boundary}`).slice(1, -1);
    let dir = '';
    let file: { name: string; data: Buffer } | undefined;
    for (const part of parts) {
      const [head, ...rest] = part.split('\r\n\r\n');
      const content = rest.join('\r\n\r\n').replace(/\r\n$/, '');
      const name = /name="([^"]+)"/.exec(head)?.[1];
      const filename = /filename="([^"]+)"/.exec(head)?.[1];
      if (filename) file = { name: filename, data: Buffer.from(content, 'latin1') };
      else if (name === 'path') dir = content;
    }
    const path = dir ? `${dir}/${file!.name}` : file!.name;
    state.files.set(path, file!.data);
    state.calls.push(`upload ${path}`);
    return { result: { item: { path } } };
  });
  app.post('/printer/print/start', (req) => {
    const filename = (req.query as { filename: string }).filename;
    state.calls.push(`start ${filename}`);
    state.job = 'printing';
    state.file = filename;
    return { result: 'ok' };
  });
  for (const action of ['pause', 'resume', 'cancel'] as const) {
    app.post(`/printer/print/${action}`, async () => {
      if (action !== 'resume' && state.stopDelayMs) await new Promise((r) => setTimeout(r, state.stopDelayMs));
      state.calls.push(action);
      state.job = action === 'pause' ? 'paused' : action === 'resume' ? 'printing' : 'cancelled';
      return { result: 'ok' };
    });
  }
  app.post('/printer/emergency_stop', () => {
    state.calls.push('emergency_stop');
    state.klippy = 'shutdown';
    state.extruderTarget = 0;
    state.bedTarget = 0;
    return { result: 'ok' };
  });
  app.post('/printer/gcode/script', (req) => {
    const script = (req.query as { script: string }).script;
    state.calls.push(`script ${script}`);
    for (const m of script.matchAll(/M(104|140) S(\d+)/g)) {
      if (m[1] === '104') state.extruderTarget = Number(m[2]);
      else state.bedTarget = Number(m[2]);
    }
    return { result: 'ok' };
  });
  app.get('/server/history/list', () => ({ result: { count: 0, jobs: [] } }));
  app.get('/server/webcams/list', () => ({ result: { webcams: [] } }));

  await app.listen({ port, host: '127.0.0.1' });
  const address = app.server.address() as { port: number };
  return { url: `http://127.0.0.1:${address.port}`, state, close: () => app.close() };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fake = await startFakeMoonraker(Number(process.argv[2] ?? 7125));
  console.log(`fake Moonraker on ${fake.url}`);
}
