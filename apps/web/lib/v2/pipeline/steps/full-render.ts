/**
 * Row 17's full render, the step bodies (inngest/full-render.ts orchestrates them; CTO notes 064, 065).
 *
 * A full render is only ever one a Pro or Agency member asked for: POST /api/sites/[id]/checks with
 * `full_render` took one of the month's for the check (`take_full_render`, once per check) and sent
 * the check's event with `fullRender`. Nothing here takes one for a check that did not ask.
 *
 * `fullRenderGranted` (called by the render step, after the sample is stored) answers whether the
 * check runs its full render. Every condition must hold:
 *   - the event asked for one, and the check belongs to an account;
 *   - the check is at the Readable-point grade version, where the candidates are the graded pages and
 *     the group pick and the build's admission of any of them exist (PR A);
 *   - rendering is configured: Browser Run's client, and both caps above zero;
 *   - the site did not end the check's crawl with six 429s in a row (S-610);
 *   - `rendering` is not hidden (V2_HIDE_FEATURES);
 *   - the account's plan has full renders, and the check holds one (`take_full_render`, which answers
 *     true again for the check that took it).
 * A check that asked and cannot run one gives the month's use back, and is built from its sample.
 *
 * `plan` stores, in `render-full-progress`, the pages a full render renders after the sample (engine
 * render/full.ts), the candidates, their Readable groups and the previous check's page states. Each
 * `chunk` renders its pages under the browser time the full render has left, adds them to it, and
 * writes the check's heartbeat with the check's own progress, so the reaper sees the run alive.
 * `merge` writes `render-full`, every planned page in it, and gives the month's use back when the full
 * render rendered no page. Either way it adds the plan's summary to `render-full-progress` (planned,
 * rendered, the rest by reason), which the build records as `without_js.full_render`, logs it, and
 * reports a plan none of whose pages rendered (`reportFullRender`).
 */
import {
  failedFullRenderSummary,
  FULL_RENDER_CHUNK_PAGES,
  fullRenderPlan,
  fullRenderSummary,
  isReadablePoint,
  mergeFullRender,
  renderCandidates,
  renderCheck,
  type FullRenderSummary,
  type JsTextState,
  type RenderOutcome,
} from '@crawlmouse/engine/v2/pipeline';
import type { CheckRequested } from '../../../../../../inngest/check-events';
import type { FullRenderSteps, NotReached } from '../../../../../../inngest/full-render';
import { effectiveTier, GATES } from '../../../entitlement-v2';
import { getJson, putJson } from '../evidence';
import type { StepDeps } from './deps';
import { assembledSoFar, iso, loadResultsForBuild, loadSeeds, pathOf } from './stored';

type Candidate = ReturnType<typeof renderCandidates>['candidates'][number];

interface Progress {
  plan: ReturnType<typeof fullRenderPlan>;
  candidates: Candidate[];
  groups: [string, string][];
  openFixTemplates: string[];
  states: [string, JsTextState][];
  /** The pages rendered so far, every chunk's, as one outcome without the sample. */
  done: Pick<RenderOutcome, 'pages' | 'browser_ms' | 'settle_failed'>;
  /** What the full render did with its plan, written by `merge`; the build records it. */
  summary?: FullRenderSummary;
}

/**
 * The full render's summary, as the build step reads it for the check (`without_js.full_render`):
 * undefined when no merge wrote one (the full render failed, or never planned).
 *
 * When there is none, it logs `full_render.no_summary` with the check id, and the read's error when
 * the read failed (note 105). It does not throw: no grade reads the summary, so failing the build
 * over it would cost the member the check to lose a record about it. The log is what says it is
 * missing. Storage answers a missing object and a failed request with the same error, so the log
 * carries the message rather than a cause.
 */
export async function storedFullRenderSummary(
  deps: StepDeps,
  event: CheckRequested,
): Promise<FullRenderSummary | undefined> {
  let readError: string | undefined;
  try {
    const summary = (await readProgress(deps, event)).summary;
    if (summary !== undefined) return summary;
  } catch (err) {
    readError = err instanceof Error ? err.message : String(err);
  }
  console.warn(
    JSON.stringify({
      msg: 'full_render.no_summary',
      checkId: event.checkId,
      ...(readError === undefined ? {} : { read_error: readError }),
    }),
  );
  return undefined;
}

const NOTHING: Progress['done'] = { pages: [], browser_ms: 0, settle_failed: false };

/**
 * CTO note 116: the full render's function failed, and its failure handler records it. The summary
 * (engine `failedFullRenderSummary`: every planned page `phase_threw`, none rendered, `failed`) goes
 * where `merge` writes one, so the build records it as `without_js.full_render` and the site page
 * says the full render failed and the use was given back. It is logged and told to
 * `deps.reportFullRender` with the error. A plan that cannot be read counts as none (0 planned).
 *
 * The handler gives the month's use back in a step of its own first (inngest/full-render.ts), so a
 * failure here cannot keep the use. A report that throws is logged and does not fail the handler:
 * the check is waiting on the handler's done event.
 */
export async function recordFullRenderFailure(
  deps: StepDeps,
  event: CheckRequested,
  error: string,
): Promise<FullRenderSummary> {
  let progress: Partial<Progress> = {};
  try {
    progress = await readProgress(deps, event);
  } catch {
    // No plan was stored: the function failed before it planned.
  }
  const summary = failedFullRenderSummary(progress.plan ?? null);
  await putJson(deps.evidence, pathOf(event, 'render-full-progress'), { ...progress, summary });
  console.error(
    JSON.stringify({ msg: 'full_render.failed', checkId: event.checkId, error, ...summary }),
  );
  try {
    await deps.reportFullRender?.({ checkId: event.checkId, summary, error });
  } catch (err) {
    console.error(
      JSON.stringify({
        msg: 'full_render.report_failed',
        checkId: event.checkId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }
  return summary;
}

/**
 * Whether the check runs its full render: see the conditions above. `refused`: the site ended the
 * check's crawl with 429s (S-610).
 */
export async function fullRenderGranted(
  deps: StepDeps,
  event: CheckRequested,
  gradeVersion: string,
  refused = false,
): Promise<boolean> {
  if (event.fullRender !== true) return false;
  const granted = !refused && (await decide(deps, event, gradeVersion));
  // Asked for and not run: the month's use goes back (a check that holds none changes nothing).
  if (!granted) await deps.store.giveBackFullRender(event.checkId);
  return granted;
}

async function decide(
  deps: StepDeps,
  event: CheckRequested,
  gradeVersion: string,
): Promise<boolean> {
  if (event.accountId === null || !isReadablePoint(gradeVersion)) return false;
  const { client, caps } = deps.render;
  if (client === null || caps.perCheckMs <= 0 || caps.perDayMs <= 0) return false;
  // Imported here, not at the top: the switch is server-only, and the step bodies load in tests.
  const { hiddenFeatures } = await import('../../../feature-switch');
  if (hiddenFeatures(deps.env).hidden.has('rendering')) return false;
  const clock = await deps.store.accountClock(event.accountId);
  const limit = GATES[effectiveTier(clock, new Date(deps.now()))].fullRendersPerMonth;
  if (limit <= 0) return false;
  return deps.store.takeFullRender(event.accountId, event.checkId, limit);
}

const readProgress = async (deps: StepDeps, event: CheckRequested): Promise<Progress> =>
  (await getJson(deps.evidence, pathOf(event, 'render-full-progress'))) as Progress;

export function fullRenderSteps(deps: StepDeps): FullRenderSteps {
  return {
    async plan(event) {
      const [seeds, results] = await Promise.all([
        loadSeeds(deps, event),
        loadResultsForBuild(deps, event),
      ]);
      const { assembled } = await assembledSoFar(deps, event, seeds, results);
      const [sampled, fixes, previous] = await Promise.all([
        getJson(deps.evidence, pathOf(event, 'render')) as Promise<RenderOutcome>,
        deps.store.fixes(event.siteId),
        deps.store.previousGraded(event.siteId, event.checkId),
      ]);
      const states = previous ? await deps.store.pageStates(previous.check.id) : new Map();
      // The graded pages and their Readable groups, as the render step's Readable-point pick reads
      // them (build/plan.ts renderCandidates); the sampled pages are not its pool there.
      const pool = renderCandidates(assembled, [], fixes, states, { readablePoint: true });
      const groups = pool.groups ?? new Map<string, string>();
      const plan = fullRenderPlan(pool.candidates, groups, pool.openFixTemplates, sampled);
      const progress: Progress = {
        plan,
        candidates: [...pool.candidates],
        groups: [...groups],
        openFixTemplates: [...pool.openFixTemplates],
        states: [...states],
        done: NOTHING,
      };
      await putJson(deps.evidence, pathOf(event, 'render-full-progress'), progress);
      return { pages: plan.length, at: deps.now() };
    },

    async chunk(event, index, leftMs, deadlineAt) {
      const progress = await readProgress(deps, event);
      const byUrl = new Map(progress.candidates.map((c) => [c.url, c]));
      const pages = progress.plan
        .slice(index * FULL_RENDER_CHUNK_PAGES, (index + 1) * FULL_RENDER_CHUNK_PAGES)
        .map((p) => byUrl.get(p.url)!);
      // Each page is read on the worker's reader thread, as the sample render reads its pages
      // (finish.ts `render`, questions/042 design C), never here, where nothing bounds the read.
      let worker: ReturnType<typeof deps.worker> = null;
      try {
        worker = deps.worker();
      } catch {
        // A worker client that cannot be built reads no page: each records measure_failed.
      }
      const { dailyFor, ...render } = deps.render;
      const outcome = await renderCheck({
        candidates: pages,
        openFixTemplates: [],
        // Every page of the chunk: the plan already picked them, in its order.
        maxRenders: pages.length,
        previousStates: new Map(progress.states),
        maxEmptyRootRenders: 0,
        ...render,
        // The full render's hard budget, what it has left (inngest/full-render.ts), in place of the
        // sample's per-check cap; the day's cap and budget are the same as every render's.
        caps: { perCheckMs: leftMs, perDayMs: render.caps.perDayMs },
        daily: dailyFor?.(event.checkId) ?? render.daily,
        deadlineAt,
        now: deps.now,
        read: async (staticHtml, renderedHtml, pageUrl) =>
          (await worker?.measureRendered?.(staticHtml, renderedHtml, pageUrl)) ?? null,
      });
      const held = new Set(progress.done.pages.map((p) => p.url));
      const done = {
        pages: [...progress.done.pages, ...outcome.pages.filter((p) => !held.has(p.url))],
        browser_ms: progress.done.browser_ms + outcome.browser_ms,
        settle_failed: progress.done.settle_failed || outcome.settle_failed,
      };
      await putJson(deps.evidence, pathOf(event, 'render-full-progress'), { ...progress, done });
      // The check's heartbeat, with its own progress: the reaper sees the run alive.
      const check = await deps.store.check(event.checkId);
      const at = deps.now();
      if (check.progress) await deps.store.progress(event.checkId, check.progress, iso(at));
      return { browser_ms: outcome.browser_ms, at };
    },

    async merge(event, notReached: NotReached) {
      const [progress, sampled] = await Promise.all([
        readProgress(deps, event),
        getJson(deps.evidence, pathOf(event, 'render')) as Promise<RenderOutcome>,
      ]);
      // What it did with its plan, counted by reason: stored for the check, logged, and reported when
      // the plan held pages and none rendered (CTO note 103).
      const summary = fullRenderSummary(progress.plan, progress.done, notReached);
      await putJson(deps.evidence, pathOf(event, 'render-full-progress'), { ...progress, summary });
      console.info(
        JSON.stringify({ msg: 'full_render.summary', checkId: event.checkId, ...summary }),
      );
      if (summary.planned > 0 && summary.rendered === 0) {
        await deps.reportFullRender?.({ checkId: event.checkId, summary });
      }
      const rendered = progress.done.pages.filter((p) => p.rendered).length;
      if (rendered === 0) {
        // A full render that rendered no page does not count against the month.
        await deps.store.giveBackFullRender(event.checkId);
        return { merged: false };
      }
      const merged = mergeFullRender(
        sampled,
        progress.done,
        progress.plan,
        progress.candidates,
        new Map(progress.groups),
        notReached,
      );
      await putJson(deps.evidence, pathOf(event, 'render-full'), merged);
      return { merged: true };
    },
  };
}
