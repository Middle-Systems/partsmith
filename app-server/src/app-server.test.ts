// End to end: both listeners on real sockets, mutual TLS with certificates from agent-auth's pki.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agent, fetch as ufetch } from 'undici';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Audit } from '@partsmith/agent-auth/audit';
import { Clients } from '@partsmith/agent-auth/clients';
import { createCA, issueClient, issueServer, type Issued } from '@partsmith/agent-auth/pki';
import { Asks } from './asks.ts';
import { createAgentServer, createUserServer } from './server.ts';

let dir: string;
let ca: Issued;
let agentBase: string;
let userBase: string;
let agentApp: Awaited<ReturnType<typeof createAgentServer>>;
let userApp: Awaited<ReturnType<typeof createUserServer>>;
let asks: Asks;
const certs: Record<string, Issued> = {};
const open: { close(): Promise<unknown> }[] = []; // clients and connection pools, closed after the tests

function as(who?: string) {
  const id = who ? certs[who] : undefined;
  const dispatcher = new Agent({ connect: { ca: ca.cert, ...(id ? { cert: id.cert, key: id.key } : {}) } });
  open.push(dispatcher);
  return { dispatcher, fetch: (path: string, init: Parameters<typeof ufetch>[1] = {}) => ufetch(agentBase + path, { ...init, dispatcher }) };
}

async function mcp(who = 'agent') {
  const { dispatcher } = as(who);
  const client = new McpClient({ name: 'test', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${agentBase}/mcp`), {
    fetch: ((url: string, init: RequestInit) => ufetch(url, { ...(init as object), dispatcher })) as never,
  });
  await client.connect(transport);
  open.push(client);
  return client;
}

const call = async (client: McpClient, name: string, args: Record<string, unknown>) => {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return { error: r.isError === true, text: r.content[0].text, json: () => JSON.parse(r.content[0].text) };
};

const user = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(userBase + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'app-server-test-'));
  ca = createCA();
  const server = issueServer(ca, ['localhost', '127.0.0.1']);
  const clients = new Clients(join(dir, 'clients.json'));
  for (const name of ['agent', 'revoked']) {
    certs[name] = issueClient(ca, name);
    clients.add({ name, fingerprint: certs[name].fingerprint, notAfter: certs[name].notAfter, issued: '' });
  }
  clients.remove('revoked');
  asks = new Asks({ path: join(dir, 'state.json'), audit: new Audit(join(dir, 'audit.jsonl')) });
  agentApp = await createAgentServer({ asks, clients, tls: { key: server.key, cert: server.cert, ca: ca.cert } });
  userApp = await createUserServer({ asks });
  agentApp.log.level = userApp.log.level = 'silent';
  await agentApp.listen({ port: 0, host: '127.0.0.1' });
  await userApp.listen({ port: 0, host: '127.0.0.1' });
  agentBase = `https://127.0.0.1:${(agentApp.server.address() as { port: number }).port}`;
  userBase = `http://127.0.0.1:${(userApp.server.address() as { port: number }).port}`;
});

after(async () => {
  for (const o of open.reverse()) await o.close();
  await agentApp.close();
  await userApp.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the agent listener needs an allowed client certificate', async () => {
  await assert.rejects(as().fetch('/whoami'));
  assert.equal((await as('revoked').fetch('/whoami')).status, 403);
  assert.deepEqual(await (await as('agent').fetch('/whoami')).json(), { name: 'agent' });
});

test('the agent cannot answer: answer and note routes exist only on the user listener', async () => {
  const a = await as('agent').fetch('/user/asks/x/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(a.status, 404);
  const tools = (await (await mcp()).listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ['ask_user', 'cancel_ask', 'check_inbox', 'propose_change', 'send_message']);
});

test('a question round trip: ask, long-poll wakes on the answer, inbox shows it once', async () => {
  const client = await mcp();
  const asked = (await call(client, 'ask_user', { question: 'Wall 2 or 3 mm?', options: ['2 mm', '3 mm'], design: 'huskers-n-cutter' })).json();
  assert.equal(asked.status, 'open');
  const cursor = asks.cursor;

  const polling = as('agent').fetch(`/agent/inbox?after=${cursor}&wait=10`).then((r) => r.json() as Promise<any>);
  const state = (await (await user('/user/state')).json()) as { asks: { id: string }[] };
  assert.ok(state.asks.some((x) => x.id === asked.id));
  const answered = await user(`/user/asks/${asked.id}/answer`, { choice: '3 mm' });
  assert.equal(answered.status, 200);

  const box = await polling;
  assert.equal(box.answered.length, 1);
  assert.equal(box.answered[0].answer.choice, '3 mm');
  const again = (await call(client, 'check_inbox', { after: box.cursor })).json();
  assert.deepEqual(again.answered, []);
  assert.equal((await user(`/user/asks/${asked.id}/answer`, { choice: '2 mm' })).status, 409); // answered once
});

test('proposals: approve or reject (with the user own values); questions keep to their options', async () => {
  const client = await mcp();
  const p = (await call(client, 'propose_change', { design: 'huskers-n-cutter', summary: 'Taller N', params: { letter_h: 80 } })).json();
  assert.equal((await user(`/user/asks/${p.id}/answer`, { choice: 'yes' })).status, 400);
  assert.equal((await user(`/user/asks/${p.id}/answer`, { approved: true, params: { letter_h: 75 } })).status, 400);
  const r = await user(`/user/asks/${p.id}/answer`, { approved: false, text: 'a bit less', params: { letter_h: 75 } });
  assert.equal(r.status, 200);
  const inbox = (await call(client, 'check_inbox', {})).json();
  const mine = inbox.answered.find((x: { id: string }) => x.id === p.id);
  assert.deepEqual(mine.answer.users_values, { letter_h: 75 });

  const q = (await call(client, 'ask_user', { question: 'Colour?', options: ['red', 'white'], allow_text: false })).json();
  assert.equal((await user(`/user/asks/${q.id}/answer`, { choice: 'blue' })).status, 400);
  assert.equal((await user(`/user/asks/${q.id}/answer`, { text: 'blue' })).status, 400);
});

test('input from the agent is checked: control characters, parameter names, too many open asks', async () => {
  const client = await mcp();
  assert.ok((await call(client, 'ask_user', { question: 'look \u001b[31mred' })).error);
  assert.ok((await call(client, 'ask_user', { question: 'which way?‮' })).error);
  assert.ok((await call(client, 'propose_change', { design: 'x', summary: 's', params: { 'a; import("x")': 1 } })).error);
  assert.ok((await call(client, 'propose_change', { design: 'Bad Name', summary: 's', params: { a: 1 } })).error);
  assert.ok((await call(client, 'ask_user', { question: 'q', options: ['same', 'same'] })).error);

  const open = asks.inbox().open.length;
  for (let i = open; i < 10; i++) assert.ok(!(await call(client, 'ask_user', { question: `q${i}` })).error);
  const full = await call(client, 'ask_user', { question: 'one too many' });
  assert.ok(full.error && /already waiting/.test(full.text));
  for (const a of asks.inbox().open) await call(client, 'cancel_ask', { id: a.id, reason: 'test' });
  assert.equal(asks.inbox().open.length, 0);
});

test('the user listener serves the viewer server only: no browsers, JSON only', async () => {
  assert.equal((await user('/user/state', undefined, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await user('/user/state', undefined, { 'sec-fetch-site': 'cross-site' })).status, 403);
  const form = await fetch(`${userBase}/user/notes`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hi' });
  assert.equal(form.status, 415);
  assert.equal((await user('/user/notes', { design: 'huskers-n-cutter', params: { letter_h: 72 } })).status, 200);
  const inbox = (await call(await mcp(), 'check_inbox', {})).json();
  assert.deepEqual(inbox.notes.at(-1).params, { letter_h: 72 });
});

test("the agent's messages show in the viewer's state, never in the agent's inbox as the user's", async () => {
  const client = await mcp();
  const before = asks.cursor;
  const sent = (await call(client, 'send_message', { design: 'huskers-n-cutter', text: 'Sliced: 2 h 3 min.' })).json();
  assert.equal(sent.design, 'huskers-n-cutter');
  const state = (await (await user('/user/state')).json()) as { messages: { id: string; text: string; from: string }[] };
  const m = state.messages.find((x) => x.id === sent.id)!;
  assert.equal(m.text, 'Sliced: 2 h 3 min.');
  assert.equal(m.from, 'agent');
  const box = (await call(client, 'check_inbox', { after: before })).json();
  assert.deepEqual(box.notes, [], 'a message is not a note from the user');
  assert.ok((await call(client, 'send_message', { text: 'hi \u001b[2J' })).error);
  assert.ok((await call(client, 'send_message', { text: '   ' })).error);
});

test('the viewer sees whether the agent is listening (waiting on its inbox)', async () => {
  const later = Date.now() + 60_000;
  assert.equal(asks.listening(later).listening, false, 'nobody has waited for a minute');
  const polling = as('agent').fetch(`/agent/inbox?after=${asks.cursor}&wait=5`).then((r) => r.json());
  await new Promise((r) => setTimeout(r, 200));
  const state = (await (await user('/user/state')).json()) as { listening: boolean; lastSeen?: string };
  assert.equal(state.listening, true);
  assert.ok(state.lastSeen);
  assert.equal(asks.listening(Date.now() + 60_000).listening, true, 'still waiting');
  await user('/user/notes', { design: 'huskers-n-cutter', text: 'Make it 80 mm please' });
  const box = (await polling) as { notes: { text: string }[] };
  assert.equal(box.notes.at(-1)!.text, 'Make it 80 mm please', 'a conversation note wakes the waiting agent');
  assert.equal(asks.listening(Date.now() + 60_000).listening, false, 'the wait ended');
  // a check without waiting is not listening
  await as('agent').fetch(`/agent/inbox?after=${asks.cursor}`);
  assert.equal(asks.listening(Date.now() + 60_000).listening, false);
});

test('state survives a restart; every action is audited', () => {
  const reloaded = new Asks({ path: join(dir, 'state.json'), audit: new Audit() });
  assert.equal(reloaded.cursor, asks.cursor);
  const audit = readFileSync(join(dir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  for (const action of ['ask', 'propose', 'answer', 'cancel', 'note', 'message']) assert.ok(audit.some((e) => e.action === action), action);
  assert.ok(audit.filter((e) => e.action === 'answer').every((e) => e.who === 'user'));
});
