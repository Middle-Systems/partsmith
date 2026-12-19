// The viewer's side of the app server (app-server/): the agent's questions and proposals, the
// user's answers and notes. Only this server talks to the app server's user listener; the page
// goes through /api/asks like everything else, behind the viewer's host and origin checks.
import type { AgentMessage, AgentNote, Ask, AskAnswer, AsksState } from '../shared/api.ts';

type State = { cursor: number; asks: Ask[]; notes: AgentNote[]; messages: AgentMessage[]; listening?: boolean; lastSeen?: string };

export class AppServer {
  private base?: string;
  private state: State = { cursor: 0, asks: [], notes: [], messages: [] };
  private reachable = false;
  private stopped = false;
  private onChange: () => void;
  private log: (msg: string) => void;

  constructor(url: string | undefined, onChange: () => void, log: (msg: string) => void) {
    this.onChange = onChange;
    this.log = log;
    this.base = url?.replace(/\/+$/, '');
    if (this.base) void this.follow();
  }

  get configured(): boolean {
    return this.base !== undefined;
  }

  view(): AsksState {
    const { asks, notes, messages, listening, lastSeen } = this.state;
    return {
      configured: this.configured,
      ...(this.configured && { reachable: this.reachable, listening: this.reachable && listening === true }),
      ...(lastSeen && { lastSeen }),
      asks,
      notes,
      messages: messages ?? [], // an app server from before messages
    };
  }

  async answer(id: string, answer: AskAnswer): Promise<Ask> {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw Object.assign(new Error('no such ask'), { statusCode: 404 });
    return this.post<Ask>(`/user/asks/${id}/answer`, answer);
  }

  async note(note: Omit<AgentNote, 'id' | 'at'>): Promise<AgentNote> {
    return this.post<AgentNote>('/user/notes', note);
  }

  close() {
    this.stopped = true;
  }

  /** Long-poll the app server and keep the latest state; tell the page when it changes. */
  private async follow() {
    let delay = 1000;
    while (!this.stopped) {
      try {
        const wait = this.reachable ? 25 : 0; // the first answer (and the first after an outage) right away
        const res = await fetch(`${this.base}/user/state?after=${this.state.cursor}&wait=${wait}`, { signal: AbortSignal.timeout(35_000) });
        if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
        const next = (await res.json()) as State;
        const changed = next.cursor !== this.state.cursor || next.listening !== this.state.listening || !this.reachable;
        this.state = next;
        this.reachable = true;
        delay = 1000;
        if (changed) this.onChange();
      } catch (err) {
        if (this.reachable) this.log(`app server unreachable: ${(err as Error).message}`);
        if (this.reachable) this.onChange();
        this.reachable = false;
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 30_000);
      }
    }
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    if (!this.base) throw Object.assign(new Error('no app server connected (APP_SERVER_URL)'), { statusCode: 503 });
    const res = await fetch(this.base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const out = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw Object.assign(new Error(out.error ?? `app server: ${res.status}`), { statusCode: res.status });
    return out;
  }
}
