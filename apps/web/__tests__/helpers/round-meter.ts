/**
 * Counts what one server render asks of Supabase, and in how many sequential rounds.
 *
 * Every call takes one round here: the calls that wait together are answered together, once each has
 * its result and nothing more has been sent. So a call's round is one more than the longest chain of
 * calls it waited for, whatever each took to run, and a count does not change between two runs.
 *
 *   const meter = new RoundMeter();
 *   const client = meteredClient(postgrestOver(db), 'admin ', () => meter);
 *   await render(); meter.sent // [{ name: 'admin checks', round: 1 }, …]
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface Sent {
  name: string;
  round: number;
}

/** Turns of the event loop with nothing sent after which a round is taken to be whole. */
const QUIET_TURNS = 3;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

export class RoundMeter {
  readonly sent: Sent[] = [];
  private round = 1;
  private waiting: { done: Promise<unknown>; release: () => void }[] = [];
  private running = false;

  get rounds(): number {
    return Math.max(0, ...this.sent.map((s) => s.round));
  }

  /** The names sent, each with how many times. */
  get byName(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const { name } of this.sent) out[name] = (out[name] ?? 0) + 1;
    return out;
  }

  /** Sends one call, and answers it with its round. */
  async track<T>(name: string, send: () => PromiseLike<T>): Promise<T> {
    this.sent.push({ name, round: this.round });
    const result = Promise.resolve(send());
    const released = new Promise<void>((release) => {
      this.waiting.push({ done: result.catch(() => undefined), release });
    });
    void this.answer();
    await released;
    return result;
  }

  private async answer(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.waiting.length > 0) {
      for (let quiet = 0, seen = this.waiting.length; quiet < QUIET_TURNS; quiet += 1) {
        await Promise.all(this.waiting.map((w) => w.done));
        await turn();
        if (this.waiting.length !== seen) {
          seen = this.waiting.length;
          quiet = -1;
        }
      }
      const answered = this.waiting;
      this.waiting = [];
      this.round += 1;
      for (const w of answered) w.release();
      for (let i = 0; i < QUIET_TURNS; i += 1) await turn();
    }
    this.running = false;
  }
}

/** A query whose sending is counted under `name`. */
function metered<T extends object>(query: T, name: string, meter: () => RoundMeter): T {
  return new Proxy(query, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== 'function') return value;
      if (prop === 'then') {
        return (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
          meter()
            .track(
              name,
              () => new Promise((resolve, reject) => value.call(target, resolve, reject)),
            )
            .then(ok, no);
      }
      return (...args: unknown[]) => metered(value.apply(target, args) as object, name, meter);
    },
  });
}

/** `client`, each read, write and function call counted under `who` and its table or function. */
export const meteredClient = (
  client: SupabaseClient,
  who: string,
  meter: () => RoundMeter,
): SupabaseClient =>
  ({
    from: (table: string) => metered(client.from(table), `${who}${table}`, meter),
    rpc: (fn: string, args?: Record<string, unknown>) =>
      metered(client.rpc(fn, args) as object, `${who}rpc ${fn}`, meter),
  }) as unknown as SupabaseClient;
