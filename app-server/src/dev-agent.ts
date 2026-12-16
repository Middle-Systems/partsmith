// Play the agent against the dev app server: call one MCP tool with the dev-agent certificate.
//   npm run agent -w app-server -- ask_user '{"question":"Wall 2 or 3 mm?","options":["2 mm","3 mm"]}'
//   npm run agent -w app-server -- check_inbox '{}'
// (A real agent reaches the deployed app server through kennel's proxy instead.)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Agent, fetch as ufetch } from 'undici';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [tool, args = '{}'] = process.argv.slice(2);
if (!tool) {
  console.error('usage: npm run agent -w app-server -- <tool> [json arguments]');
  process.exit(2);
}
const dir = fileURLToPath(new URL('../dev-data/', import.meta.url));
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const dispatcher = new Agent({ connect: { ca: read('ca.crt'), cert: read('issued/dev-agent.crt'), key: read('issued/dev-agent.key') } });
const client = new Client({ name: 'dev-agent', version: '0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(`https://localhost:${process.env.AGENT_PORT ?? 8766}/mcp`), {
    fetch: ((url: string, init: RequestInit) => ufetch(url, { ...(init as object), dispatcher })) as never,
  }),
);
const result = (await client.callTool({ name: tool, arguments: JSON.parse(args) })) as { isError?: boolean; content: { text: string }[] };
console.log(result.content.map((c) => c.text).join('\n'));
await client.close();
await dispatcher.close();
process.exit(result.isError ? 1 : 0);
