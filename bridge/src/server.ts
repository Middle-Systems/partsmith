// HTTPS with mutual TLS. Every connection must present a client certificate signed by the
// bridge CA (enforced by TLS), and its fingerprint must be in clients.json (enforced here).
//
//   POST|GET|DELETE /mcp          MCP tools (Look, Stop)
//   PUT /agent/files/<path>       upload G-code (guarded)
//   GET /whoami
import Fastify from 'fastify';
import type { TLSSocket } from 'node:tls';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Bridge, BridgeError } from './bridge.ts';
import type { Client, Clients } from '@partsmith/agent-auth/clients';
import { buildMcpServer } from './mcp.ts';

export interface ServerOptions {
  bridge: Bridge;
  clients: Clients;
  tls: { key: string; cert: string; ca: string };
  uploadLimitBytes?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    client: Client;
  }
}

export async function createServer(opts: ServerOptions) {
  const { bridge, clients } = opts;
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
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err instanceof BridgeError ? err.statusCode : (err.statusCode ?? 500);
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: err.message });
  });

  app.get('/whoami', (req) => ({ name: req.client.name }));

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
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
    scope.put('/agent/files/*', async (req) => {
      const path = (req.params as { '*': string })['*'];
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new BridgeError('empty body');
      const guard = await bridge.upload(decodeURIComponent(path), req.body, req.client.name);
      const { thumbnail: _, ...summary } = guard;
      return { uploaded: path, ...summary };
    });
  });

  return app;
}
