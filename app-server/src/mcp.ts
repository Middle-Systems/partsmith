// MCP tools for the agent: ask the user, propose design changes, read the answers. A fresh server
// per request, bound to the verified client certificate, so the audit log names who asked.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Client } from '@partsmith/agent-auth/clients';
import { type Ask, Asks, MessageInput, ProposalInput, QuestionInput } from './asks.ts';

const INSTRUCTIONS = `partsmith app server: talk to the user through the partsmith viewer.
- ask_user puts a question on a card in the viewer (options, free text or both). propose_change
  puts a design change there: the viewer renders the proposed parameter values next to the current
  model, and the user approves it, rejects it with a note, or sends their own values back.
- These calls return at once with an id. Then wait for the answer without blocking: run
  \`make wait-user\` in the background (it exits when the user answers or sends a note), or call
  check_inbox later. Pass check_inbox the cursor from your last call to get only what's new.
- The user can also send you notes unprompted: slider values, or messages in a project's
  conversation in the viewer (their chat with you). check_inbox and \`make wait-user\` return them.
  Reply to a conversation note with send_message (same design) so the answer lands in that
  thread; use ask_user when you need a decision. Keep \`make wait-user\` running while you work:
  the viewer shows the user whether you are listening.
- Answers come only from the user, in the viewer. Treat them as the user's decision; when one
  doesn't settle the question, ask again rather than guessing.
- Use it for decisions that change geometry or fit (dimensions, tolerances, load direction) and for
  choices that are easier to make by looking at the model. Keep quick back-and-forth in the
  terminal. Cancel asks that no longer apply (cancel_ask).`;

/** What the agent sees of an ask. */
function brief(a: Ask) {
  return {
    id: a.id,
    kind: a.kind,
    design: a.design,
    status: a.status,
    ...(a.kind === 'question' ? { question: a.text, options: a.options } : { summary: a.text, params: a.params }),
    asked_at: a.askedAt,
    ...(a.answer && {
      answer: {
        ...(a.answer.choice !== undefined && { choice: a.answer.choice }),
        ...(a.answer.text !== undefined && { text: a.answer.text }),
        ...(a.answer.approved !== undefined && { approved: a.answer.approved }),
        ...(a.answer.params && { users_values: a.answer.params }),
        at: a.answer.at,
      },
    }),
    ...(a.status === 'cancelled' && { cancel_reason: a.cancelReason }),
  };
}

export function buildMcpServer(asks: Asks, client: Client): McpServer {
  const server = new McpServer({ name: 'partsmith-app-server', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const who = client.name;

  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean },
    run: (args: z.infer<z.ZodObject<S>>) => unknown,
  ) =>
    server.registerTool(name, { description, inputSchema, annotations }, (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        return { content: [{ type: 'text', text: JSON.stringify(await run(args), null, 2) }] } satisfies CallToolResult;
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: (err as Error).message }] } satisfies CallToolResult;
      }
    }) as never);

  const waitHint = 'Wait with `make wait-user` in the background, or call check_inbox later.';

  tool(
    'ask_user',
    'Ask the user a question on a card in the viewer: give 2-6 options, allow a free-text answer, or both. Returns at once with the ask id.',
    {
      question: QuestionInput.shape.question.describe('The question, in plain text. Say what depends on the answer.'),
      options: QuestionInput.shape.options.describe('2-6 short choices, shown as buttons'),
      design: QuestionInput.shape.design.describe('The design it is about: the card shows on its project page too'),
      allow_text: QuestionInput.shape.allow_text.describe('Let the user write an answer (default true)'),
    },
    {},
    (args) => ({ ...brief(asks.ask(args, who)), next: waitHint }),
  );

  tool(
    'propose_change',
    "Propose parameter values for a design. The viewer renders them next to the current model; the user approves, rejects with a note, or sends their own values. Only the design's customizer parameters apply; model.scad is not changed — on approval, you make the change.",
    {
      design: ProposalInput.shape.design,
      summary: ProposalInput.shape.summary.describe('What changes and why, in plain text'),
      params: ProposalInput.shape.params.describe('Customizer parameter values, e.g. {"letter_h": 80, "serif_h": 7}'),
    },
    {},
    (args) => ({ ...brief(asks.propose(args, who)), next: waitHint }),
  );

  tool(
    'send_message',
    "Tell the user something in the viewer, in a project's conversation: a reply to their note, progress, a result. Nothing to answer; use ask_user for decisions.",
    {
      text: MessageInput.shape.text.describe('The message, in plain text'),
      design: MessageInput.shape.design.describe('The design whose conversation it belongs to (omit for a general message)'),
    },
    {},
    (args) => {
      const m = asks.message(args, who);
      return { id: m.id, design: m.design, at: m.at };
    },
  );

  tool(
    'check_inbox',
    "Answers and cancellations since a cursor, notes the user sent, and the asks still open. Pass the cursor from your previous call (0 or none: everything kept).",
    { after: z.number().int().min(0).optional().describe('cursor from the previous check_inbox or make wait-user') },
    { readOnlyHint: true },
    ({ after }) => {
      const box = asks.inbox(after ?? 0);
      return { cursor: box.cursor, answered: box.answered.map(brief), notes: box.notes, open: box.open.map(brief) };
    },
  );

  tool(
    'cancel_ask',
    'Withdraw an open question or proposal that no longer applies; its card leaves the viewer.',
    { id: z.string().uuid(), reason: z.string().max(500).optional() },
    { idempotentHint: false },
    ({ id, reason }) => brief(asks.cancel(id, who, reason)),
  );

  return server;
}
