/**
 * When the server received a request, for the staging Supabase call counter's `totalMs` (issue #699).
 * Node announces each request on a diagnostics channel before any handler runs; instrumentation.ts
 * subscribes when the counter is on. The time is kept under the id the middleware put on the request,
 * until the recorder takes it. A request that arrives without that id has no start here, and its line
 * says `totalFrom: "first-call"`.
 */
import { REQUEST_ID_HEADER, isRequestId } from './call-recorder';

/** Starts nobody takes (a request that asks Supabase nothing) are dropped, oldest first. */
const MAX_STARTS = 1_000;

// On globalThis: instrumentation.ts and the routes are separate bundles, each with its own copy of
// this module.
const KEY = Symbol.for('crawlmouse.supabase-counter.starts');
const shared = globalThis as { [KEY]?: Map<string, number> };
const starts = (): Map<string, number> => (shared[KEY] ??= new Map());

export function noteRequestStart(message: unknown): void {
  try {
    const { request } = message as { request: { headers: Record<string, unknown> } };
    const id = request.headers[REQUEST_ID_HEADER];
    if (!isRequestId(id)) return;
    const kept = starts();
    kept.set(id, performance.now());
    if (kept.size > MAX_STARTS) kept.delete(kept.keys().next().value!);
  } catch {
    // The line falls back to its first call.
  }
}

export function takeRequestStart(id: string): number | null {
  const at = starts().get(id);
  starts().delete(id);
  return at ?? null;
}
