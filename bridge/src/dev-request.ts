// Ask the dev bridge for a print approval as the dev agent, to try the approval card:
//   npm run dev:request -w bridge [-- <file on the fake printer>]
import { Agent, fetch as ufetch } from 'undici';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const dir = new URL('../dev-data/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir));
const dispatcher = new Agent({ connect: { cert: read('issued/dev-agent.crt'), key: read('issued/dev-agent.key'), ca: read('ca.crt') } });
const base = `https://localhost:${process.env.PORT ?? 8443}`;

const file = process.argv[2] ?? 'calibration/tolerance-test_PETG.gcode';
if (!process.argv[2]) {
  // Put the tolerance test on the fake printer first (the bridge checks it on the way in).
  const gcode = readFileSync(new URL('../../designs/tolerance-test/out/tolerance-test.gcode', import.meta.url));
  const up = await ufetch(`${base}/agent/files/${file}`, { method: 'PUT', body: gcode, dispatcher });
  if (!up.ok) throw new Error(`upload: ${await up.text()} (run make slice NAME=tolerance-test FILAMENT=petg)`);
}
const client = new Client({ name: 'dev-request', version: '0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL('/mcp', base), {
    fetch: ((url: string | URL, init?: RequestInit) => ufetch(url, { ...(init as object), dispatcher })) as never,
  }),
);
const r = await client.callTool({ name: 'request_print', arguments: { file, reason: 'Demo request from npm run dev:request' } });
console.log((r.content as { text: string }[])[0].text);
await client.close();
