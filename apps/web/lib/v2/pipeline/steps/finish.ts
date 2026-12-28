/**
 * The steps after the batches: render, build, persist, finalize.
 *
 * render runs CC-14's renderCheck over renderCandidates with the check's daily budget, and stops
 * RENDER_STEP_MS after the earlier of the step's start and the end of the fetching phases
 * (`renderEndsAt`), so a retry cannot render past its share of the reserve. With the two render caps
 * unset, nothing renders. A continuation (R1) gives renderCheck the earlier runs' outcome, stored at the
 * same path, so the pages they rendered are kept and not rendered or charged again (note 089: a
 * continuation's empty outcome had replaced them); one it cannot read is recorded on the outcome.
 *
 * build calls buildCheck on what the check stored and what the database holds (finding 14: the
 * engine SHA is VERCEL_GIT_COMMIT_SHA, 40 hex, or the step fails; the worker release is the batches'
 * one release; `previous` is the site's other graded check that finished last, with its
 * diff inputs, or null when there is none or it stored none; `previous_check_id` is its id, or null
 * with it, so the check row and its changes name the same check; the page cap is the event's). It
 * stores the built check with the pages' vantage (pageVantage), and the map drawing (D10). persist
 * hands that to persistBuiltCheck, the one writer (D5). build also stores the check's research-ledger
 * draft (CC-41 D4, lib/v2/ledger/draft-step.ts), which never fails or changes the step. R1: a partial
 * check that decideContinue says continues later is deferred by the run instead, so build stores none
 * of these for it and returns the decision (`defer`).
 * finalize deletes the built check and the crawl's planning summary, which are scratch; the map
 * drawing stays.
 */
import { accessCounts } from './batches';
import { phaseTimer, warnIfSlow } from './build-timing';
import { progressOf } from './progress';
import {
  buildCheckWithStatus,
  checkMap,
  decideContinue,
  GRADE_VERSIONS,
  isFairRules,
  isReadablePoint,
  nothingReadReason,
  renderCandidates,
  renderCheck,
  sample,
  serialiseBuilt,
  type BuiltCheck,
  type RenderOutcome,
} from '@crawlmouse/engine/v2/pipeline';
import type { CheckSteps } from '../../../../../../inngest/check';
import { CheckFailure, type CheckOwner } from '../../../../../../inngest/check-events';
import { storeLedgerDraft } from '../../ledger/draft-step';
import { repairHistoryEnabled } from '../../repair-history';
import { withCarriedPackets } from '../carried-packets';
import { getJson, putJson } from '../evidence';
import { PIECE_CUT, pageVantage, persistStep, readOfFixes, type PieceCut } from '../persist';
import type { FixRead, PageVantage, PersistInput } from '../types';
import type { StepDeps } from './deps';
import { fullRenderGranted, storedFullRenderSummary } from './full-render';
import { generationsForBuild, keptAtRequest, recheckOriginals, saveHistory } from './history';
import { renderEndsAt } from './time';
import {
  assembledSoFar,
  isCrawl,
  iso,
  loadResultsForBuild,
  loadSeeds,
  pathOf,
  releaseOfAll,
} from './stored';

/** What `build` stores and `persist` reads: the built check as serialiseBuilt writes it. */
export interface StoredBuilt {
  /** `grades` holds Maps, which serialiseBuilt writes as objects; persistence does not read grades. */
  built: BuiltCheck;
  vantage: [string, PageVantage][];
  /** What the build read of the site's fixes, for persist's watermark (CC-26b D5). */
  read: FixRead[];
  /**
   * The build's release's piece cut (QA B3 on #219), which every persist step of the check cuts
   * by; absent on a check built before it was stored.
   */
  cut?: PieceCut;
  /**
   * What the save needs besides `built.repair_history` to write the repair history (steps/history.ts):
   * whether an account kept the site when the check was requested. Absent on a check built without it.
   */
  history?: { kept_at_request: boolean };
}

const loadStoredBuilt = async (
  evidence: StepDeps['evidence'],
  check: CheckOwner,
): Promise<StoredBuilt> => (await getJson(evidence, pathOf(check, 'built'))) as StoredBuilt;

/** The stored built check of `check`, as the writer takes it. */
export const storedPersistInput = async (
  evidence: StepDeps['evidence'],
  check: CheckOwner,
): Promise<PersistInput> => persistInputOf(await loadStoredBuilt(evidence, check), check);

function persistInputOf(stored: StoredBuilt, check: CheckOwner): PersistInput {
  return {
    built: stored.built,
    vantage: new Map(stored.vantage),
    map_path: pathOf(check, 'map'),
    read: stored.read,
    ...(stored.cut === undefined ? {} : { cut: stored.cut }),
  };
}

const SHA = /^[0-9a-f]{40}$/;

export function finishSteps(
  deps: StepDeps,
): Pick<CheckSteps, 'render' | 'build' | 'persist' | 'finalize'> {
  return {
    async render(event, so) {
      // The build's view of the edges (F2): the same pages and PageRank, so the same candidates, at
      // the build's bound; a check past it fails build_failed by name here, not out of memory.
      const startedAt = deps.now();
      const [seeds, results] = await Promise.all([
        loadSeeds(deps, event),
        loadResultsForBuild(deps, event),
      ]);
      const { assembled } = await assembledSoFar(deps, event, seeds, results);
      const sampled = sample(assembled);
      const [fixes, previous, check, originals] = await Promise.all([
        deps.store.fixes(event.siteId),
        deps.store.previousGraded(event.siteId, event.checkId),
        deps.store.check(event.checkId),
        // Issue #627: the original pages of the rendered fixes, on a re-check that asks for them.
        recheckOriginals(deps, event),
      ]);
      const states = previous ? await deps.store.pageStates(previous.check.id) : new Map();
      // Each rendered page is read on the worker's reader thread, which stops a read at its deadline
      // (questions/042, design C). With no worker able to, a page records `measure_failed`: it is
      // never read here, where nothing bounds it.
      let worker: ReturnType<typeof deps.worker> = null;
      try {
        worker = deps.worker();
      } catch {
        // A worker client that cannot be built reads no page: each records measure_failed.
      }
      const { dailyFor, ...render } = deps.render;
      // A check created at the Readable-point grade version (V2_READABLE_POINT, readable-point.ts)
      // renders from every graded page, one per Readable group first; any other, from the sample. At the
      // fair-rules one (V2_FAIR_RULES, fair-rules.ts) the groups come before the open fixes, and failed
      // renders are replaced.
      const candidates = renderCandidates(
        assembled,
        [...sampled.stage1, ...sampled.stage2],
        fixes,
        states,
        {
          readablePoint: isReadablePoint(check.grade_version),
          fairRules: isFairRules(check.grade_version),
          originals: originals.render,
        },
      );
      // R2: the render runs, with the pages it may render as its total; the crawler tests are done.
      const tests = accessCounts(await deps.store.batches(event.checkId));
      await deps.store.progress(
        event.checkId,
        progressOf('without_js', so, startedAt - so.startedAt, {
          crawler_tests: tests,
          render: { done: 0, total: candidates.candidates.length },
        }),
        iso(startedAt),
      );
      const earlier =
        event.continuation === undefined ? undefined : await earlierRender(deps, event);
      const outcome = await renderCheck({
        ...candidates,
        ...render,
        ...(earlier !== undefined && { earlier }),
        daily: dailyFor?.(event.checkId) ?? render.daily,
        deadlineAt: renderEndsAt(startedAt, so),
        now: deps.now,
        read: async (staticHtml, renderedHtml, pageUrl) =>
          (await worker?.measureRendered?.(staticHtml, renderedHtml, pageUrl)) ?? null,
      });
      await putJson(deps.evidence, pathOf(event, 'render'), outcome);
      const rendered = outcome.pages.filter((p) => p.rendered).length;
      const ended = deps.now();
      await deps.store.progress(
        event.checkId,
        progressOf('grading', so, ended - so.startedAt, {
          crawler_tests: tests,
          render: { done: rendered, total: Math.max(rendered, candidates.candidates.length) },
        }),
        iso(ended),
      );
      // Row 17: decided here, after the sample is stored, so a check without one runs no extra step.
      const full = await fullRenderGranted(deps, event, check.grade_version);
      return {
        rendered,
        not_rendered: outcome.pages.length - rendered,
        ...(full && { full_render: true }),
      };
    },

    async build(event, so) {
      const timer = phaseTimer(deps.now);
      const sha = deps.env.VERCEL_GIT_COMMIT_SHA?.trim() ?? '';
      if (!SHA.test(sha)) throw new CheckFailure('build_failed');
      const check = await deps.store.check(event.checkId);
      // A check is graded at the version it was created at (readable-point.ts `checkGradeVersion`), as
      // its render was, whatever the grading switches say by now (issue #595). A version this engine
      // does not build fails.
      if (!GRADE_VERSIONS.includes(check.grade_version) || check.started_at === null) {
        throw new CheckFailure('build_failed');
      }
      const [site, seeds, results] = await Promise.all([
        deps.store.site(event.siteId),
        loadSeeds(deps, event),
        loadResultsForBuild(deps, event),
      ]);
      const release = releaseOfAll(results);
      if (!results.some(isCrawl) || release === null) throw new CheckFailure('worker_unavailable');
      // A crawl that read no page has nothing to grade: it fails here, before the check is built or
      // persisted, so it cannot become a baseline or move the site's fixes.
      const unread = nothingReadReason(results.filter(isCrawl), event.homepageUrl);
      if (unread !== null) throw new CheckFailure(unread);
      const [previous, baselines, fixes, render, fullRender] = await Promise.all([
        deps.store.previousGraded(event.siteId, event.checkId),
        // Owner rule R3: each family of rows compares with the latest check whose job finished.
        deps.store.baselines(event.siteId, event.checkId),
        deps.store.fixes(event.siteId),
        // Row 17: the full render when it merged; the sampled render otherwise.
        getJson(
          deps.evidence,
          pathOf(event, so?.fullRendered === true ? 'render-full' : 'render'),
        ) as Promise<RenderOutcome>,
        // Row 17: what the full render did with its plan, when this run waited on one (note 103).
        so?.fullRendered === undefined
          ? Promise.resolve(undefined)
          : storedFullRenderSummary(deps, event),
      ]);
      const [events, generations] = await Promise.all([
        deps.store.fixEvents(fixes.map((f) => f.id)),
        // Issue #627: undefined with the repair history off, on an unkept site or on a failed read.
        generationsForBuild(deps, check.id, site.account_id, fixes),
      ]);
      const now = iso(deps.now());

      timer.end('load');
      const { built: unpacked, status: decision } = buildCheckWithStatus(
        {
          check: {
            id: check.id,
            site_id: check.site_id,
            // The diff's baseline: the changes name it too (diffCheck's `previous_check_id`).
            previous_check_id: previous?.check.id ?? null,
            trigger: check.trigger,
            queued_at: check.queued_at,
            started_at: check.started_at,
            finished_at: now,
            expires_at: check.expires_at,
            page_cap: event.pageCap,
            grade_version: check.grade_version,
          },
          site,
          homepage_url: event.homepageUrl,
          seeds,
          batches: results,
          render,
          ...(fullRender === undefined ? {} : { full_render: fullRender }),
          previous,
          baselines,
          fixes,
          events,
          lineage: { engine_sha: sha, worker_release: release },
          now,
          ...(generations === undefined ? {} : { repair_history: generations }),
        },
        (phase) => timer.end(phase),
      );
      warnIfSlow(
        {
          checkId: check.id,
          gradeVersion: check.grade_version,
          pages: unpacked.page_results.length,
        },
        timer.report(),
      );
      const status = unpacked.check.status;
      if (status !== 'finished' && status !== 'partial') throw new CheckFailure('build_failed');
      // R1: a partial check continues later, or is persisted now. `retryAfterMs` is null: the worker
      // does not report a site's Retry-After to the web yet, which comes with a worker release.
      const next = decideContinue(decision, event.continuation?.n ?? 0, null);
      // Not deferred, either of them, since its next run would meet the same thing again:
      // - a run that took the check's full render (merged, or its wait timed out): its continuation
      //   would decide the full render again, and could give back the use this run spent (row 17;
      //   check.ts drops the request from a continuation's event);
      // - a run that met another worker release (a deploy during the pause): it ends now with what
      //   the earlier release read.
      // - a first audit (note 174): the person is on the page waiting for the grade. An hour's wait
      //   reads as a fault, so it ends now, partial, with the reasons it stopped for.
      if (
        next.action === 'defer' &&
        so?.fullRendered === undefined &&
        so?.redeployed !== true &&
        check.trigger !== 'first_audit'
      ) {
        const { continuation, resumeInMs } = next;
        return {
          status,
          pages: unpacked.page_results.length,
          fixes: unpacked.fixes.length,
          defer: { continuation, resumeInMs },
        };
      }

      // `fixes` came without packets (issue #571): a fix carried over takes its stored one back here,
      // or the save would write it as having none.
      const built: BuiltCheck = {
        ...unpacked,
        fixes: await withCarriedPackets(deps.store, check.id, unpacked.fixes),
      };

      const vantage = pageVantage(results.filter(isCrawl).flatMap((b) => b.pages));
      await putJson(
        deps.evidence,
        pathOf(event, 'map'),
        checkMap(built.page_results, built.link_edges),
      );
      const stored: StoredBuilt = {
        built: JSON.parse(serialiseBuilt(built)),
        vantage: [...vantage],
        read: readOfFixes(fixes, events),
        cut: PIECE_CUT,
        ...(generations === undefined
          ? {}
          : { history: { kept_at_request: keptAtRequest(event) } }),
      };
      await putJson(deps.evidence, pathOf(event, 'built'), stored);
      await storeLedgerDraft(deps.ledger, deps.env, {
        checkId: check.id,
        built,
        crawl: results.filter(isCrawl),
        homepage: event.homepageUrl,
      });
      return { status, pages: built.page_results.length, fixes: built.fixes.length };
    },

    // One step of rows from piece `from`; the last step finishes the check (F-330, persistStep).
    // A big save's step answers its lease for the next, or that it waits its turn (issue #574).
    // Issue #627: with the repair history on, that last step then writes the history, in requests of
    // its own; a failure there is logged and the check stays saved.
    async persist(event, from = 0, restarted = false, lease) {
      const stored = await loadStoredBuilt(deps.evidence, event);
      const step = await persistStep(deps.persistDb, persistInputOf(stored, event), {
        from,
        restarted,
        lease,
      });
      if (step.next !== null) return { written: false, ...step };
      await saveHistory(deps, event, stored, step.outcome.written);
      return { written: step.outcome.written, next: null };
    },

    async finalize(event) {
      await deps.evidence.remove([
        pathOf(event, 'built'),
        pathOf(event, 'crawl-plan'),
        ...(repairHistoryEnabled(deps.env) ? [pathOf(event, 'recheck-originals')] : []),
      ]);
      return {};
    },
  };
}

/**
 * A continuation's earlier runs' render outcome, at the path each run writes it to; `'unreadable'`
 * when it is missing, cannot be read, or is not an outcome's shape (pages and browser time).
 */
async function earlierRender(
  deps: StepDeps,
  event: Parameters<CheckSteps['render']>[0],
): Promise<RenderOutcome | 'unreadable'> {
  try {
    const o = (await getJson(deps.evidence, pathOf(event, 'render'))) as Partial<RenderOutcome>;
    if (Array.isArray(o?.pages) && typeof o.browser_ms === 'number') return o as RenderOutcome;
  } catch {
    // Read below as unreadable: the continuation renders as a first run and its outcome says so.
  }
  return 'unreadable';
}
