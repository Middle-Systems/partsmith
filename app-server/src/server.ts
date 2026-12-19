// The app server's two listeners. They share one Asks store and nothing else.
//
// Agent listener — HTTPS with mutual TLS, published so kennel's proxy can reach it. Every
// connection presents a client certificate from the app server's CA whose fingerprint is in
// clients.json (as for the printer bridge):
//   POST|GET|DELETE /mcp        MCP tools: ask_user, propose_change, send_message, check_inbox, cancel_ask
//   GET /agent/inbox?after=&wait=  the same inbox, long-polled (`make wait-user`)
//   GET /whoami
//
// User listener — plain HTTP for the viewer's server only, on a network the agent has no route
// to (deploy/compose.yaml: an internal network, nothing published). It is the only way to answer,
// so an answer can't come from the agent. Browsers are turned away: the viewer's server talks to
// it, its page never does.
//   GET  /user/state?after=&wait=  open asks, recent history (asks, notes, the agent's messages)
//                                  and whether the agent is listening, long-polled
//   POST /user/asks/:id/answer     {choice?, text?, approved?, params?}
//   POST /user/notes               {design?, text?, params?}
import Fastify, { type FastifyInstance } from 'fastify';
import type { TLSSocket } from 'node:tls';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Client, Clients } from '@partsmith/agent-auth/clients';
import { AskError, Asks, MAX_WAIT_MS } from './asks.ts';
import { buildMcpServer } from './mcp.ts';

declare module 'fastify' {
  interface FastifyRequest {
    client: Client;
  }
}

const logger = { level: process.env.LOG_LEVEL ?? 'info' };

function errors(app: FastifyInstance) {
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err instanceof AskError ? err.statusCode : (err.statusCode ?? 500);
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: err.message });
  });
}

/** ?after=<cursor>&wait=<seconds>, bounded. */
function longPoll(query: unknown): { after: number; waitMs: number } {
  const q = query as { after?: string; wait?: string };
  const after = Number(q.after ?? 0);
  const wait = Number(q.wait ?? 0);
  if (!Number.isInteger(after) || after < 0) throw new AskError('after must be a cursor (a whole number ≥ 0)');
  if (!Number.isFinite(wait) || wait < 0) throw new AskError('wait must be a number of seconds');
  return { after, waitMs: Math.min(wait * 1000, MAX_WAIT_MS) };
}

export async function createAgentServer(opts: { asks: Asks; clients: Clients; tls: { key: string; cert: string; ca: string } }) {
  const { asks, clients } = opts;
  const app = Fastify({
    logger,
    https: { key: opts.tls.key, cert: opts.tls.cert, ca: opts.tls.ca, requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
  });
  app.decorateRequest('client', undefined as unknown as Client);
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
  errors(app);

  app.get('/whoami', (req) => ({ name: req.client.name }));

  app.get('/agent/inbox', async (req) => {
    const { after, waitMs } = longPoll(req.query);
    // A waiting agent is a listening one: the viewer tells the user whether a note wakes it now.
    const done = waitMs > 0 ? asks.agentWaiting() : undefined;
    try {
      await asks.wait(after, waitMs);
    } finally {
      done?.();
    }
    return asks.inbox(after);
  });

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    handler: async (req, reply) => {
      const server = buildMcpServer(asks, req.client);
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
  return app;
}

export async function createUserServer(opts: { asks: Asks }) {
  const { asks } = opts;
  const app = Fastify({ logger });
  // Only the viewer's server: no browser (they send Origin or Sec-Fetch-Site; Node's fetch sends neither), JSON bodies only.
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.origin || req.headers['sec-fetch-site']) {
      return reply.code(403).send({ error: 'browsers are not served here; use the viewer' });
    }
    if (req.method === 'POST' && !(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return reply.code(415).send({ error: 'JSON only' });
    }
  });
  errors(app);

  app.get('/user/state', async (req) => {
    const { after, waitMs } = longPoll(req.query);
    await asks.wait(after, waitMs);
    return asks.view();
  });
  app.post<{ Params: { id: string } }>('/user/asks/:id/answer', (req) => asks.answer(req.params.id, req.body as never));
  app.post('/user/notes', (req) => asks.note(req.body as never));
  return app;
}
