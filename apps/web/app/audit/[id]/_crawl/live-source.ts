/**
 * The state of a real check's crawl screen, built from its progress stream
 * (`GET /api/checks/[id]/stream`).
 *
 * The stream sends events in groups, and the last event of a group carries an id (the server's
 * cursor). Events are held until their group's id arrives and are applied together then, so a
 * connection cut inside a group leaves no part of it applied: the browser reconnects with the last
 * id it saw and the server sends the group again, whole.
 *
 * A message that is not a `ProgressEvent`, and an event `reduce` refuses (out of order, or after
 * the end), is dropped: the state stays the last good one.
 *
 * Between events the elapsed time is advanced by `tick`, from the last event's time and the clock.
 * Once the check's row says when it started (`started`), the elapsed time is at least the wall clock
 * since then, so a check whose stream sends nothing does not stand at 0:00 (Q1's break 4d). The two
 * clocks differ: an event's time is the server's, the wall clock is the browser's.
 */
import { FirstResultsSchema, type FirstResults } from '../../../../lib/v2/first-results';
import {
  INITIAL_STATE,
  ProgressEventSchema,
  reduce,
  type CrawlState,
  type ProgressEvent,
} from '../../../../lib/v2/progress';

export interface LiveSource {
  subscribe(listener: () => void): () => void;
  getState(): CrawlState;
  /** One message of the stream: its data, and the last event id the connection has seen. */
  receive(data: string, lastEventId: string): void;
  /** The connection was cut: the events of a group whose id has not arrived are forgotten. */
  interrupted(): void;
  /** A new connection was accepted, with no last event id: the server starts from the check's beginning. */
  reset(): void;
  /** Advances the elapsed time to the clock's, while the check has not ended. */
  tick(): void;
  /** When the check started, from its row (epoch ms), or null while it has not. */
  started(atMs: number | null): void;
  /**
   * The check's stored counts and steps, read through the page (note 019): each is drawn only when it
   * is ahead of what the stream gave, so neither steps back. They are one row's, so the step drawn is
   * the one its count was read in (issue #618). A `reset` starts from them, not from nothing.
   */
  stored(pages: number, links: number, steps: StoredSteps): void;
  /**
   * The server said the counts it had sent were too high: the next `reset` starts from nothing, until
   * the page gives the row again.
   */
  forgetStored(): void;
  /**
   * The first results the stream sent (S-643); null before, or with the switch off. A `reset` keeps
   * them: a new connection sends them again, and what was read at the start does not change.
   */
  firstResults(): FirstResults | null;
  /** Messages and events dropped so far. */
  dropped(): number;
}

/** A check's steps as its row holds them (the contract's `Progress.steps`). */
export type StoredSteps = readonly { phase: string; state: string }[];

/**
 * The stages between the steps drawn and the row's, as the stream would send them. It stops where the
 * stream stops for a check that has not ended, at the crawler tests (pipeline/stream.ts, OBSERVED):
 * past them the map is closed, and the stored batches still to come could not be drawn.
 */
function stagesTo(state: CrawlState, steps: StoredSteps): ProgressEvent[] {
  const at_ms = state.last_ms;
  const events: ProgressEvent[] = [];
  for (const { phase, state: drawn } of state.steps) {
    const row = steps.find((s) => s.phase === phase)?.state;
    if (phase === 'without_js' || (row !== 'now' && row !== 'done')) break;
    if (drawn === 'next') events.push({ type: 'stage', at_ms, phase, state: 'now' });
    if (row === 'now') break;
    if (drawn !== 'done') events.push({ type: 'stage', at_ms, phase, state: 'done' });
  }
  return events;
}

export function createLiveSource(
  clock: { now(): number },
  wall: { now(): number } = { now: () => Date.now() },
): LiveSource {
  const listeners = new Set<() => void>();
  let state = INITIAL_STATE;
  let held: ProgressEvent[] = [];
  let lastId = '';
  let dropped = 0;
  let first: FirstResults | null = null;
  /** The clock's reading when the last group was applied. */
  let appliedAt = clock.now();
  /** When the check started, by its row; null until it has. */
  let startedAtMs: number | null = null;
  /** The check's row as the page last read it; null before it has one, or once it is forgotten. */
  let row: { pages: number; links: number; steps: StoredSteps } | null = null;

  const notify = () => listeners.forEach((l) => l());

  /** What the row holds beyond `from`, as events; none when `from` is level with it or ahead. */
  function rowEvents(from: CrawlState): ProgressEvent[] {
    if (row === null || from.ended !== null) return [];
    const events = stagesTo(from, row.steps);
    if (row.pages > from.pages_crawled) {
      events.push({
        type: 'counts',
        at_ms: from.last_ms,
        pages_crawled: row.pages,
        links_found: Math.max(row.links, from.links_found),
      });
    }
    return events;
  }

  function apply(events: readonly ProgressEvent[]) {
    let next = state;
    for (const event of events) {
      try {
        next = reduce(next, event);
      } catch {
        dropped++;
      }
    }
    if (next === state) return;
    // While the check runs the clock shown does not step back to an event's own time.
    state =
      next.ended === null && state.elapsed_ms > next.elapsed_ms
        ? { ...next, elapsed_ms: state.elapsed_ms }
        : next;
    appliedAt = clock.now();
    notify();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    receive(data, lastEventId) {
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        json = undefined;
      }
      // Not an event of a group: it carries no id, and is applied as it arrives.
      const results = FirstResultsSchema.safeParse(json);
      if (results.success) {
        first = results.data;
        notify();
        return;
      }
      const parsed = ProgressEventSchema.safeParse(json);
      if (parsed.success) held.push(parsed.data);
      else dropped++;
      if (lastEventId === '' || lastEventId === lastId) return;
      lastId = lastEventId;
      const group = held;
      held = [];
      apply(group);
    },
    interrupted() {
      held = [];
    },
    reset() {
      held = [];
      lastId = '';
      if (state === INITIAL_STATE) return;
      // The server sends the stored batches again before it says a step or a count, which on a large
      // audit takes a while: until then the row's stand (issue #618).
      state = rowEvents(INITIAL_STATE).reduce(reduce, INITIAL_STATE);
      appliedAt = clock.now();
      notify();
    },
    tick() {
      if (state.ended !== null) return;
      const byStream =
        state.last_ms === 0 ? 0 : state.last_ms + Math.round(clock.now() - appliedAt);
      const byRow = startedAtMs === null ? 0 : Math.round(wall.now() - startedAtMs);
      const elapsed = Math.max(byStream, byRow);
      if (elapsed <= state.elapsed_ms) return;
      state = { ...state, elapsed_ms: elapsed };
      notify();
    },
    started(atMs) {
      startedAtMs = atMs;
      this.tick();
    },
    stored(pages, links, steps) {
      row = { pages, links, steps };
      const events = rowEvents(state);
      if (events.length > 0) apply(events);
    },
    forgetStored() {
      row = null;
    },
    firstResults: () => first,
    dropped: () => dropped,
  };
}
