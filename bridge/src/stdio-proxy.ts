// stdio ⇄ bridge proxy, so an MCP client that can't do mutual TLS (or runs where kennel's
// connector isn't available yet) can still use the bridge with the agent certificate.
//   BRIDGE_URL=https://printer-pi.local:8443 BRIDGE_CERT=agent.crt BRIDGE_KEY=agent.key \
//   BRIDGE_CA=ca.crt node bridge/src/stdio-proxy.ts
// It forwards JSON-RPC messages unchanged; all rules stay in the bridge.
import { readFileSync } from 'node:fs';
import { Agent, fetch as ufetch } from 'undici';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const env = (name: string) => {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is required`);
    process.exit(1);
  }
  return v;
};

const dispatcher = new Agent({
  connect: { cert: readFileSync(env('BRIDGE_CERT')), key: readFileSync(env('BRIDGE_KEY')), ca: readFileSync(env('BRIDGE_CA')) },
});
const upstream = new StreamableHTTPClientTransport(new URL('/mcp', env('BRIDGE_URL')), {
  fetch: ((url: string | URL, init?: RequestInit) => ufetch(url, { ...(init as object), dispatcher })) as never,
});
const local = new StdioServerTransport();

local.onmessage = (m) => void upstream.send(m).catch((err: Error) => console.error(`bridge: ${err.message}`));
upstream.onmessage = (m) => void local.send(m);
upstream.onerror = (err) => console.error(`bridge: ${err.message}`);
local.onclose = () => void upstream.close().finally(() => process.exit(0));

await upstream.start();
await local.start();
