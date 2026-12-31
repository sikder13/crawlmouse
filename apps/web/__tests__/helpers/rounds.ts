/**
 * Database calls let through one round at a time (issue #773). A call made through a client of
 * `over` waits until every call that could be sent beside it is waiting too, and they are then let
 * through together: the calls of round 3 are those that needed an answer of round 2, and no more. So
 * a round is a dependency in the code, whatever the database's own speed.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export class Rounds {
  /** The calls let through, by round, each round sorted: "accounts", "rpc member_role", "admin sites". */
  readonly sent: string[][] = [];
  /** The calls named here stay unanswered until they are taken out. */
  readonly stuck = new Set<string>();
  private waiting: { name: string; go: () => void }[] = [];
  private running = 0;

  /** `client`, with each call held for its round and named after `who`. */
  over(client: SupabaseClient, who: '' | 'admin '): SupabaseClient {
    return {
      from: (table: string) => this.metered(client.from(table), `${who}${table}`),
      rpc: (fn: string, args?: Record<string, unknown>) =>
        this.metered(client.rpc(fn, args) as object, `${who}rpc ${fn}`),
    } as unknown as SupabaseClient;
  }

  private metered<T extends object>(query: T, name: string): T {
    return new Proxy(query, {
      get: (target, prop) => {
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== 'function') return value;
        if (prop === 'then')
          return (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
            this.send(name, () => new Promise((yes, not) => value.call(target, yes, not))).then(
              ok,
              no,
            );
        return (...args: unknown[]) => this.metered(value.apply(target, args) as object, name);
      },
    });
  }

  private async send<T>(name: string, call: () => Promise<T>): Promise<T> {
    await new Promise<void>((go) => this.waiting.push({ name, go }));
    try {
      return await call();
    } finally {
      this.running -= 1;
    }
  }

  /** Lets one round through: the calls waiting now, but for the `stuck` ones. */
  async next(): Promise<string[]> {
    await this.quiet();
    const round = this.waiting.filter((c) => !this.stuck.has(c.name));
    this.waiting = this.waiting.filter((c) => this.stuck.has(c.name));
    if (round.length === 0) return [];
    const names = round.map((c) => c.name).sort();
    this.sent.push(names);
    this.running += round.length;
    for (const c of round) c.go();
    await this.quiet();
    return names;
  }

  /** Every round, until no call but a stuck one is waiting. */
  async drain(): Promise<void> {
    while ((await this.next()).length > 0);
  }

  /** Resolves when no call is running and no more come to wait. */
  private async quiet(): Promise<void> {
    let still = 0;
    let seen = this.waiting.length;
    while (still < 5) {
      await new Promise((r) => setImmediate(r));
      still = this.running === 0 && this.waiting.length === seen ? still + 1 : 0;
      seen = this.waiting.length;
    }
  }
}
