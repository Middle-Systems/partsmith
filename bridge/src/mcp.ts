// MCP tools for the agent role. A fresh server is built per request, bound to the verified
// client certificate, so every call is attributed and nothing here can act as the operator.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Approval } from './approvals.ts';
import type { Bridge } from './bridge.ts';
import type { Client } from './clients.ts';

const INSTRUCTIONS = `Printer bridge for a Klipper/Moonraker 3D printer.
- Look (status, files, history, camera) is always allowed.
- Upload G-code with HTTP PUT /agent/files/<folder>/<name>.gcode using your client certificate
  (scripts/moonraker.sh upload does this); the bridge rejects files that aren't sliced, exceed the
  printer's temperature limits, or contain configuration/firmware commands.
- Starting a print, preheating and resuming are requests: the user approves or denies them in the
  viewer. Poll approval_status; never assume approval.
- pause_print and cancel_print always work immediately — use them if something looks wrong.`;

export function buildMcpServer(bridge: Bridge, client: Client): McpServer {
  const server = new McpServer({ name: 'print-me-this-printer-bridge', version: '0.1.0' }, { instructions: INSTRUCTIONS });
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

  // Act: requests for the user's approval
  const pending = (a: Approval) => ({
    approval_id: a.id,
    status: a.status,
    summary: a.evidence.summary,
    expires_at: a.expiresAt,
    note: 'Waiting for the user to approve or deny this in the viewer. Check approval_status.',
  });
  tool(
    'request_print',
    'Ask the user to approve printing a file that is already on the printer. Checks the file (slicer, temperature limits, no config/firmware commands) and that the printer is idle. Returns an approval id.',
    {
      file: z.string().describe('Path on the printer, e.g. calibration/tolerance-test_PETG.gcode'),
      reason: z.string().max(500).optional().describe('Shown to the user on the approval card'),
    },
    {},
    async ({ file, reason }) => pending(await bridge.requestPrint(file, who, reason)),
  );
  tool(
    'request_preheat',
    "Ask the user to approve heating the nozzle and bed (°C, within the printer's limits).",
    {
      nozzle_c: z.number().int().min(0),
      bed_c: z.number().int().min(0),
      reason: z.string().max(500).optional(),
    },
    {},
    async ({ nozzle_c, bed_c, reason }) => pending(await bridge.requestPreheat(nozzle_c, bed_c, who, reason)),
  );
  tool(
    'request_resume',
    'Ask the user to approve resuming a paused print.',
    { reason: z.string().max(500).optional() },
    {},
    async ({ reason }) => pending(await bridge.requestResume(who, reason)),
  );
  tool(
    'approval_status',
    'Status of an approval request: pending, approved, denied, expired, done or failed (with the result).',
    { approval_id: z.string().regex(/^[0-9a-f]{32}$/) },
    { readOnlyHint: true },
    async ({ approval_id }) => {
      const a = bridge.approvals.get(approval_id);
      if (!a || a.requestedBy !== who) throw new Error('no such approval');
      return compactApproval(a);
    },
  );

  // Stop: always allowed, immediately
  tool('pause_print', 'Pause the current print now. Never needs approval.', {}, { idempotentHint: true }, async () => {
    await bridge.pause(who, client.role);
    return 'paused';
  });
  tool('cancel_print', 'Cancel the current print now. Never needs approval.', {}, { destructiveHint: true }, async () => {
    await bridge.cancel(who, client.role);
    return 'cancelled';
  });

  return server;
}

function compactApproval(a: Approval) {
  return {
    approval_id: a.id,
    status: a.status,
    summary: a.evidence.summary,
    ...(a.decidedAt ? { decided_at: a.decidedAt } : {}),
    ...(a.result ? { result: a.result } : {}),
    expires_at: a.expiresAt,
  };
}
