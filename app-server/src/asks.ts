// The conversation between the agent and the user, outside the agent's reach:
//   asks   — the agent's questions and design proposals, each answered by the user (or cancelled
//            by the agent);
//   notes  — things the user sends the agent unprompted (e.g. slider values, chat messages from a
//            project's conversation in the viewer);
//   messages — what the agent tells the user without asking anything (its side of the chat).
// Every change gets the next sequence number, so either side can ask "what changed since N?" and
// wait for it. State is one JSON file in the app server's data directory, written atomically.
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import type { Audit } from '@partsmith/agent-auth/audit';

export class AskError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

// --- What may come in. Anything the agent writes is shown to the user as plain text. -----------
const DESIGN = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'a design name (kebab-case)').max(80);
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // Printable text and line breaks only: no terminal escapes, no invisible direction overrides.
    .refine((s) => !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s), 'control characters are not allowed');
const PARAM_NAME = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'an OpenSCAD variable name').max(64);
/** Customizer values, as the viewer renders them: numbers, booleans, short strings, number vectors. */
const PARAM_VALUE = z.union([
  z.number().finite(),
  z.boolean(),
  z.string().max(200).refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'control characters are not allowed'),
  z.array(z.number().finite()).min(1).max(16),
]);
const PARAMS = z
  .record(PARAM_NAME, PARAM_VALUE)
  .refine((p) => Object.keys(p).length >= 1 && Object.keys(p).length <= 40, 'between 1 and 40 parameters');

export type ParamValue = z.infer<typeof PARAM_VALUE>;

export const QuestionInput = z.object({
  question: text(2000),
  options: z.array(text(100)).min(2).max(6).optional(),
  design: DESIGN.optional(),
  allow_text: z.boolean().default(true),
});
export const ProposalInput = z.object({
  design: DESIGN,
  summary: text(2000),
  params: PARAMS,
});
export const AnswerInput = z.object({
  choice: text(100).optional(),
  text: text(4000).optional(),
  approved: z.boolean().optional(),
  params: PARAMS.optional(), // a proposal answered with the user's own values
});
export const NoteInput = z.object({
  design: DESIGN.optional(),
  text: text(4000).optional(),
  params: PARAMS.optional(),
});

export const MessageInput = z.object({
  design: DESIGN.optional(),
  text: text(4000),
});

export type Answer = z.infer<typeof AnswerInput> & { at: string };

export interface Ask {
  id: string;
  seq: number; // last change
  kind: 'question' | 'proposal';
  design?: string;
  text: string; // the question, or the proposal's summary
  options?: string[];
  allowText: boolean;
  params?: Record<string, ParamValue>; // proposal
  askedBy: string;
  askedAt: string;
  status: 'open' | 'answered' | 'cancelled';
  answer?: Answer;
  cancelReason?: string;
  closedAt?: string;
}

export interface Note {
  id: string;
  seq: number;
  design?: string;
  text?: string;
  params?: Record<string, ParamValue>;
  at: string;
}

export interface Message {
  id: string;
  seq: number;
  design?: string;
  text: string;
  from: string; // the agent's certificate name
  at: string;
}

interface State {
  seq: number;
  asks: Ask[];
  notes: Note[];
  messages: Message[];
}

/** Whether the agent is waiting on its inbox right now (`make wait-user`), so a note wakes it. */
export interface Listening {
  listening: boolean;
  lastSeen?: string; // when the agent last waited on its inbox
}

/** For the agent: what changed since a cursor. */
export interface Inbox {
  cursor: number;
  answered: Ask[]; // answered or cancelled since the cursor
  notes: Note[]; // sent since the cursor
  open: Ask[]; // still waiting for the user
}

const MAX_OPEN = 10; // the agent can't bury the user in questions
const KEEP_CLOSED = 200;
const KEEP_NOTES = 200;
const KEEP_MESSAGES = 300;
const LISTEN_GRACE_MS = 10_000; // wait-user re-polls at once; a short gap between polls still counts
export const MAX_WAIT_MS = 25_000;

export class Asks {
  private state: State;
  private waiters = new Set<() => void>();
  private path?: string;
  private audit: Audit;
  private agentWaits = 0;
  private lastAgentWait?: number;

  constructor(opts: { path?: string; audit: Audit }) {
    this.path = opts.path;
    this.audit = opts.audit;
    this.state = this.load();
  }

  // --- agent ------------------------------------------------------------------------------------
  ask(input: z.input<typeof QuestionInput>, who: string): Ask {
    const q = parse(QuestionInput, input);
    if (q.options && new Set(q.options).size !== q.options.length) throw new AskError('options must be different from each other');
    if (!q.options && !q.allow_text) throw new AskError('a question needs options, or allow_text');
    return this.open({ kind: 'question', design: q.design, text: q.question, options: q.options, allowText: q.allow_text }, who);
  }

  propose(input: z.input<typeof ProposalInput>, who: string): Ask {
    const p = parse(ProposalInput, input);
    return this.open({ kind: 'proposal', design: p.design, text: p.summary, params: p.params, allowText: true }, who);
  }

  cancel(id: string, who: string, reason?: string): Ask {
    const a = this.find(id);
    if (a.status !== 'open') throw new AskError(`ask ${id} is already ${a.status}`, 409);
    a.status = 'cancelled';
    a.cancelReason = reason ? parse(text(500), reason) : undefined;
    a.closedAt = new Date().toISOString();
    this.changed(a);
    this.audit.log({ who, action: 'cancel', id });
    return a;
  }

  message(input: z.input<typeof MessageInput>, who: string): Message {
    const m = parse(MessageInput, input);
    const msg: Message = { id: randomUUID(), seq: ++this.state.seq, ...m, from: who, at: new Date().toISOString() };
    this.state.messages.push(msg);
    this.state.messages = this.state.messages.slice(-KEEP_MESSAGES);
    this.save();
    this.audit.log({ who, action: 'message', id: msg.id, design: m.design });
    return msg;
  }

  /** The agent's long-poll on its inbox: call the returned function when it ends. */
  agentWaiting(): () => void {
    this.agentWaits++;
    this.lastAgentWait = Date.now();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.agentWaits--;
      this.lastAgentWait = Date.now();
    };
  }

  listening(now = Date.now()): Listening {
    const recent = this.lastAgentWait !== undefined && now - this.lastAgentWait < LISTEN_GRACE_MS;
    return {
      listening: this.agentWaits > 0 || recent,
      ...(this.lastAgentWait !== undefined && { lastSeen: new Date(this.lastAgentWait).toISOString() }),
    };
  }

  inbox(after = 0): Inbox {
    return {
      cursor: this.state.seq,
      answered: this.state.asks.filter((a) => a.status !== 'open' && a.seq > after),
      notes: this.state.notes.filter((n) => n.seq > after),
      open: this.state.asks.filter((a) => a.status === 'open'),
    };
  }

  // --- user (only reachable through the app server's user listener) ----------------------------
  answer(id: string, input: z.input<typeof AnswerInput>): Ask {
    const ans = parse(AnswerInput, input);
    const a = this.find(id);
    if (a.status !== 'open') throw new AskError(`this ${a.kind} is already ${a.status}`, 409);
    if (a.kind === 'question') {
      if (ans.approved !== undefined || ans.params) throw new AskError('a question is answered with a choice or text');
      if (ans.choice !== undefined && !a.options?.includes(ans.choice)) throw new AskError('that is not one of the options');
      if (ans.choice === undefined && ans.text === undefined) throw new AskError('pick an option or write an answer');
      if (ans.choice === undefined && !a.allowText) throw new AskError('this question needs one of its options');
    } else {
      if (ans.choice !== undefined) throw new AskError('a proposal is approved or rejected, not answered with a choice');
      if (ans.approved === undefined) throw new AskError('approve or reject the proposal');
      if (ans.params && ans.approved) throw new AskError('your own values are sent as a rejection with params, not an approval');
    }
    a.status = 'answered';
    a.answer = { ...ans, at: new Date().toISOString() };
    a.closedAt = a.answer.at;
    this.changed(a);
    this.audit.log({ who: 'user', action: 'answer', id, kind: a.kind, design: a.design });
    return a;
  }

  note(input: z.input<typeof NoteInput>): Note {
    const n = parse(NoteInput, input);
    if (!n.text && !n.params) throw new AskError('a note needs text or params');
    const note: Note = { id: randomUUID(), seq: ++this.state.seq, ...n, at: new Date().toISOString() };
    this.state.notes.push(note);
    this.state.notes = this.state.notes.slice(-KEEP_NOTES);
    this.save();
    this.audit.log({ who: 'user', action: 'note', id: note.id, design: n.design });
    return note;
  }

  /** For the viewer: everything still open, plus recent history, and whether the agent is listening. */
  view(): { cursor: number; asks: Ask[]; notes: Note[]; messages: Message[] } & Listening {
    return {
      cursor: this.state.seq,
      asks: this.state.asks.slice(-100),
      notes: this.state.notes.slice(-100),
      messages: this.state.messages.slice(-100),
      ...this.listening(),
    };
  }

  get cursor(): number {
    return this.state.seq;
  }

  /** Resolves when something changes after `after`, or after `ms` (bounded). */
  wait(after: number, ms: number): Promise<void> {
    if (this.state.seq > after || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(ms, MAX_WAIT_MS));
      this.waiters.add(done);
    });
  }

  // --- internals --------------------------------------------------------------------------------
  private open(fields: Pick<Ask, 'kind' | 'design' | 'text' | 'options' | 'allowText' | 'params'>, who: string): Ask {
    if (this.state.asks.filter((a) => a.status === 'open').length >= MAX_OPEN) {
      throw new AskError(`${MAX_OPEN} asks are already waiting for the user; cancel some or wait for answers`, 429);
    }
    const a: Ask = { id: randomUUID(), seq: 0, ...fields, askedBy: who, askedAt: new Date().toISOString(), status: 'open' };
    this.state.asks.push(a);
    this.changed(a);
    this.audit.log({ who, action: a.kind === 'question' ? 'ask' : 'propose', id: a.id, design: a.design });
    return a;
  }

  private find(id: string): Ask {
    const a = this.state.asks.find((x) => x.id === id);
    if (!a) throw new AskError(`no ask ${id}`, 404);
    return a;
  }

  private changed(a: Ask) {
    a.seq = ++this.state.seq;
    const open = this.state.asks.filter((x) => x.status === 'open');
    const closed = this.state.asks.filter((x) => x.status !== 'open').slice(-KEEP_CLOSED);
    this.state.asks = [...closed, ...open].sort((x, y) => x.askedAt.localeCompare(y.askedAt));
    this.save();
  }

  private save() {
    if (this.path) {
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.path);
    }
    for (const w of [...this.waiters]) w();
  }

  private load(): State {
    if (!this.path) return { seq: 0, asks: [], notes: [], messages: [] };
    try {
      const s = JSON.parse(readFileSync(this.path, 'utf8')) as State;
      if (typeof s.seq !== 'number' || !Array.isArray(s.asks) || !Array.isArray(s.notes)) throw new Error('unexpected shape');
      return { ...s, messages: Array.isArray(s.messages) ? s.messages : [] }; // state from before messages
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { seq: 0, asks: [], notes: [], messages: [] };
      throw new Error(`can't read ${this.path}: ${(err as Error).message}`);
    }
  }
}

function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new AskError(r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  return r.data;
}
