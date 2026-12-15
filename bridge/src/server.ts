// HTTPS with mutual TLS. Every connection must present a client certificate signed by the
// bridge CA (enforced by TLS), and its fingerprint must be in clients.json (enforced here); the
// listed role then decides which routes it may use.
//
//   agent     POST|GET|DELETE /mcp          MCP tools (Look, Prepare, Act requests, Stop)
//             PUT /agent/files/<path>      upload G-code (guarded)
//   operator  GET  /operator/approvals     approval cards
//             POST /operator/approvals/:id/approve   body {"bedClear": true}
//             POST /operator/approvals/:id/deny
//             GET  /operator/events        server-sent events when approvals change
//             GET  /operator/status        printer status;  POST /operator/pause | /operator/cancel
//   any       GET  /whoami
//
// The viewer's browser calls the operator routes cross-origin with the operator certificate. Only
// CORS "simple" requests are used (GET, and POST with a text/plain body) because browsers send no
// client certificate on CORS preflights. Cross-site POSTs are refused unless the Origin is one of
// VIEWER_ORIGINS.
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { TLSSocket } from 'node:tls';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Bridge, BridgeError } from './bridge.ts';
import type { Client, Clients, Role } from './clients.ts';
import { buildMcpServer } from './mcp.ts';
import type { Approval } from './approvals.ts';

export interface ServerOptions {
  bridge: Bridge;
  clients: Clients;
  tls: { key: string; cert: string; ca: string };
  viewerOrigins: string[];
  uploadLimitBytes?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    client: Client;
  }
}

export async function createServer(opts: ServerOptions) {
  const { bridge, clients, viewerOrigins } = opts;
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    https: {
      key: opts.tls.key,
      cert: opts.tls.cert,
      ca: opts.tls.ca,
      requestCert: true,
      rejectUnauthorized: true, // no certificate, or one not signed by the CA: no TLS session
      minVersion: 'TLSv1.2',
    },
  });

  app.decorateRequest('client', undefined as unknown as Client);

  // Identity: the verified certificate's fingerprint, looked up in the allowlist.
  app.addHook('onRequest', async (req, reply) => {
    const socket = req.raw.socket as TLSSocket;
    const cert = socket.authorized ? socket.getPeerCertificate() : undefined;
    const client = clients.lookup(cert?.fingerprint256);
    if (!client) {
      req.log.warn({ fingerprint: cert?.fingerprint256, subject: cert?.subject?.CN }, 'certificate not in clients.json');
      return reply.code(403).send({ error: 'this certificate is not allowed (not in clients.json)' });
    }
    req.client = client;

    const origin = req.headers.origin;
    if (origin && viewerOrigins.includes(origin)) {
      reply.header('access-control-allow-origin', origin);
      reply.header('access-control-allow-credentials', 'true');
      reply.header('vary', 'Origin');
    } else if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
      // A browser on some other site trying to use the operator's certificate.
      return reply.code(403).send({ error: `origin ${origin} is not allowed` });
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err instanceof BridgeError ? err.statusCode : (err.statusCode ?? 500);
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: err.message });
  });

  const role = (r: Role) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.client.role !== r) return reply.code(403).send({ error: `requires the ${r} role` });
  };

  // Operator POSTs arrive as text/plain (to stay a CORS simple request); parse them as JSON.
  app.addContentTypeParser('text/plain', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => {
    try {
      done(null, body === '' ? {} : JSON.parse(body as string));
    } catch {
      done(new BridgeError('body must be JSON'), undefined);
    }
  });

  app.get('/whoami', (req) => ({ name: req.client.name, role: req.client.role }));

  // --- agent ------------------------------------------------------------------------------------
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    preHandler: role('agent'),
    handler: async (req, reply) => {
      const server = buildMcpServer(bridge, req.client);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      reply.hijack();
      reply.raw.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    },
  });

  await app.register(async (scope) => {
    // Raw G-code bodies of any content type.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: opts.uploadLimitBytes ?? 512 * 1024 * 1024 }, (_req, body, done) =>
      done(null, body),
    );
    scope.put('/agent/files/*', { preHandler: role('agent') }, async (req) => {
      const path = (req.params as { '*': string })['*'];
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new BridgeError('empty body');
      const guard = await bridge.upload(decodeURIComponent(path), req.body, req.client.name);
      const { thumbnail: _, ...summary } = guard;
      return { uploaded: path, ...summary };
    });
  });

  // --- operator ---------------------------------------------------------------------------------
  app.get('/operator/approvals', { preHandler: role('operator') }, () => bridge.approvals.list());
  app.post<{ Params: { id: string }; Body: { bedClear?: boolean } }>(
    '/operator/approvals/:id/approve',
    { preHandler: role('operator') },
    (req) => bridge.approve(req.params.id, req.client.name, req.body ?? {}),
  );
  app.post<{ Params: { id: string } }>('/operator/approvals/:id/deny', { preHandler: role('operator') }, (req) =>
    bridge.deny(req.params.id, req.client.name),
  );
  app.get('/operator/status', { preHandler: role('operator') }, () => bridge.status());
  app.post('/operator/pause', { preHandler: role('operator') }, async (req) => {
    await bridge.pause(req.client.name, 'operator');
    return { ok: true };
  });
  app.post('/operator/cancel', { preHandler: role('operator') }, async (req) => {
    await bridge.cancel(req.client.name, 'operator');
    return { ok: true };
  });

  const streams = new Set<FastifyReply['raw']>();
  app.get('/operator/events', { preHandler: role('operator') }, (req, reply) => {
    reply.hijack();
    const headers: Record<string, string> = {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    };
    for (const h of ['access-control-allow-origin', 'access-control-allow-credentials', 'vary']) {
      const v = reply.getHeader(h);
      if (typeof v === 'string') headers[h] = v;
    }
    reply.raw.writeHead(200, headers);
    reply.raw.write(': connected\n\n');
    streams.add(reply.raw);
    req.raw.on('close', () => streams.delete(reply.raw));
  });
  const onChange = (a: Approval) => {
    const data = `data: ${JSON.stringify({ type: 'approval', id: a.id, status: a.status })}\n\n`;
    streams.forEach((s) => s.write(data));
  };
  bridge.approvals.on('changed', onChange);
  const ping = setInterval(() => streams.forEach((s) => s.write(': ping\n\n')), 25_000);
  app.addHook('onClose', async () => {
    clearInterval(ping);
    bridge.approvals.off('changed', onChange);
    streams.forEach((s) => s.end());
  });

  return app;
}
