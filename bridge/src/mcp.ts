// MCP tools for the agent. A fresh server is built per request, bound to the verified client
// certificate, so every call is attributed in the audit log.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Bridge } from './bridge.ts';
import type { Client } from '@partsmith/agent-auth/clients';

const INSTRUCTIONS = `Printer bridge for a Klipper/Moonraker 3D printer.
- Look (status, files, history, camera) is always allowed.
- Upload G-code with HTTP PUT /agent/files/<folder>/<name>.gcode using your client certificate
  (\`make publish\` in bridge mode does this). The bridge rejects files that aren't sliced, exceed
  the printer's temperature limits, or contain configuration/firmware commands.
- You cannot start, heat or resume. To ask for a print, run \`make request-print NAME=<design>\`:
  it uploads the G-code and shows the user a card in the viewer; the user starts the print there.
- pause_print and cancel_print always answer within seconds. During a temperature wait (heat-up)
  Klipper queues them until the wait ends — the answer says so. If something is clearly wrong and
  can't wait (smoke, a crash, a runaway heater), emergency_stop turns heaters and motors off at once;
  the user then has to restart Klipper. Never use it as a routine cancel.`;

export function buildMcpServer(bridge: Bridge, client: Client): McpServer {
  const server = new McpServer({ name: 'partsmith-printer-bridge', version: '0.2.0' }, { instructions: INSTRUCTIONS });
  const who = client.name;

  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean },
    run: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult | unknown>,
  ) =>
    server.registerTool(name, { description, inputSchema, annotations }, (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        const out = await run(args);
        if (out && typeof out === 'object' && 'content' in out) return out as CallToolResult;
        return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: (err as Error).message }] };
      }
    }) as never);

  // Look
  tool('printer_status', 'Klipper state, job state and progress, temperatures.', {}, { readOnlyHint: true }, () =>
    bridge.status(),
  );
  tool('list_files', 'G-code files on the printer.', {}, { readOnlyHint: true }, () => bridge.files());
  tool(
    'print_history',
    'Recent print jobs, newest first.',
    { limit: z.number().int().min(1).max(50).default(10) },
    { readOnlyHint: true },
    ({ limit }) => bridge.history(limit),
  );
  tool('camera_snapshot', 'A current photo from the printer camera.', {}, { readOnlyHint: true }, async () => {
    const shot = await bridge.snapshot();
    if (!shot) return { content: [{ type: 'text', text: 'No webcam is configured in Moonraker.' }] };
    return { content: [{ type: 'image', data: shot.data.toString('base64'), mimeType: shot.mimeType }] };
  });

  // Stop: always allowed, never hangs
  const stopText = (r: { message: string }) => ({ content: [{ type: 'text' as const, text: r.message }] });
  tool('pause_print', 'Pause the current print. Answers within seconds; queued during a heat-up wait.', {}, { idempotentHint: true }, async () =>
    stopText(await bridge.stop('pause', who)),
  );
  tool('cancel_print', 'Cancel the current print. Answers within seconds; queued during a heat-up wait.', {}, { destructiveHint: true }, async () =>
    stopText(await bridge.stop('cancel', who)),
  );
  tool(
    'emergency_stop',
    'Klipper emergency stop: heaters and motors off immediately, even during a heat-up wait. Only when something is clearly wrong and cannot wait; the user must then restart Klipper (FIRMWARE_RESTART).',
    {},
    { destructiveHint: true },
    async () => {
      await bridge.emergencyStop(who);
      return { content: [{ type: 'text', text: 'Emergency stop sent: heaters and motors are off. Tell the user; Klipper needs FIRMWARE_RESTART before the next print.' }] };
    },
  );

  return server;
}
