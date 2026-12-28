/**
 * What the check's steps do with the repair history while V2_REPAIR_HISTORY is on (issue #627):
 *
 *   discover, on a `fix_recheck` of a kept site: reads the originals of the site's unresolved fixes and
 *     stores the addresses to ask for (`recheck-originals`), which each crawl post and the render read;
 *   build, on a kept site: reads each fix's latest originals and whether their last re-check passed, for
 *     the engine's `repair_history`;
 *   persist, once the check itself is saved: freezes the originals of the fixes that have none (or whose
 *     rule version changed), and writes or confirms the re-check of the others.
 *
 * No failure here reaches the check. Each is logged as `repair_history.failed` with its stage, and the
 * step goes on: the crawl is the ordinary one, the check is built as with the switch off, or the saved
 * check has no new history. A history call is ended after READ_MS or WRITE_MS.
 *
 * With the switch off nothing here reads, writes or logs.
 */
import { z } from 'zod';
import {
  everyOriginalPassed,
  originalsList,
  type OriginalsGeneration,
  type OriginalsRecheck,
  type RecheckLists,
} from '@crawlmouse/engine/v2/pipeline';
import type { Fix } from '@crawlmouse/types/v2';
import type { CheckOwner, CheckRequested } from '../../../../../../inngest/check-events';
import { repairHistoryEnabled } from '../../repair-history';
import { getJson, putJson } from '../evidence';
import type { NewOriginals, NewRecheck, RecheckRow, RepairHistoryStore } from '../history-store';
import { readOfFixes } from '../persist';
import type { StepDeps } from './deps';
import type { StoredBuilt } from './finish';
import { pathOf } from './stored';

/** How long a step's reads of the history may take in all, and its writes: a step has 300 s. */
const READ_MS = 20_000;
const WRITE_MS = 45_000;

type Stage = 'recheck_read' | 'build_read' | 'save' | 'freeze' | 'record' | 'confirm';

/** `work`'s value, or `otherwise` when it throws, which is logged. */
async function orElse<T>(
  stage: Stage,
  checkId: string,
  otherwise: T,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    console.warn(
      JSON.stringify({
        event: 'repair_history.failed',
        stage,
        check_id: checkId,
        error: cause instanceof Error ? cause.message : String(cause),
      }),
    );
    return otherwise;
  }
}

/** The history store while the switch is on; null while it is off or none is wired. */
const historyOf = (deps: StepDeps): RepairHistoryStore | null =>
  repairHistoryEnabled(deps.env) ? (deps.history ?? null) : null;

/** The rules measured on rendered pages: their originals are preferred in the render picks. */
const RENDERED_RULES: ReadonlySet<Fix['type']> = new Set<Fix['type']>([
  'client_rendered_template',
  'js_only_navigation',
]);

const RecheckOriginalsSchema = z.strictObject({
  /** Asked for right after the homepage, most wanted first. */
  crawl: z.array(z.string()),
  /** Of those, the pages of the rendered rules, in the same order. */
  render: z.array(z.string()),
});
export type RecheckOriginals = z.infer<typeof RecheckOriginalsSchema>;

const NONE: RecheckOriginals = { crawl: [], render: [] };

/** Whether this check asks for its site's originals: a re-check of a kept site, with the switch on. */
export const asksForOriginals = (deps: StepDeps, event: CheckRequested): boolean =>
  historyOf(deps) !== null && event.trigger === 'fix_recheck' && event.accountId !== null;

/** Marked done first, then the other unresolved fixes; each by rank, as the fix list has them. */
function byWant(fixes: readonly Fix[]): Fix[] {
  const waits = (f: Fix) => (f.status === 'marked_done' ? 0 : 1);
  const rank = (f: Fix) => f.rank ?? Number.MAX_SAFE_INTEGER;
  return fixes
    .filter((f) => f.status !== 'verified_resolved')
    .sort((a, b) => waits(a) - waits(b) || rank(a) - rank(b) || a.number - b.number);
}

/**
 * Discover's part: the addresses a `fix_recheck` asks for, up to its page cap, stored for the steps
 * after it. A `fix_recheck` is the site's and names no fix, so every unresolved fix has a part in it.
 */
export async function storeRecheckOriginals(deps: StepDeps, event: CheckRequested): Promise<void> {
  const history = historyOf(deps);
  if (history === null || !asksForOriginals(deps, event)) return;
  await orElse('recheck_read', event.checkId, undefined, async () => {
    const signal = AbortSignal.timeout(READ_MS);
    const fixes = byWant(await deps.store.fixes(event.siteId));
    const latest = await history.generations(
      fixes.map((f) => f.id),
      signal,
    );
    const originals = new Map(
      (await history.originals(latest, signal)).map((o) => [o.fix_id, o.urls]),
    );
    const crawl = new Set<string>();
    const render = new Set<string>();
    for (const f of fixes) {
      for (const url of originals.get(f.id) ?? []) {
        if (!crawl.has(url) && crawl.size >= event.pageCap) continue;
        crawl.add(url);
        if (RENDERED_RULES.has(f.type)) render.add(url);
      }
    }
    const stored: RecheckOriginals = { crawl: [...crawl], render: [...render] };
    await putJson(deps.evidence, pathOf(event, 'recheck-originals'), stored);
  });
}

/** What discover stored for this check; nothing for one that asks for no originals. */
export async function recheckOriginals(
  deps: StepDeps,
  event: CheckRequested,
): Promise<RecheckOriginals> {
  if (!asksForOriginals(deps, event)) return NONE;
  // Missing when discover could not read the history, which it logged: the crawl is then the ordinary
  // one.
  return orElse('recheck_read', event.checkId, NONE, async () =>
    RecheckOriginalsSchema.parse(await getJson(deps.evidence, pathOf(event, 'recheck-originals'))),
  );
}

/**
 * Build's part: each fix's latest originals, for the engine's `repair_history`; an empty list when none
 * has any yet. Undefined, so the check is built as with the switch off, while the switch is off, on a
 * site no account keeps, and when the history could not be read.
 */
export async function generationsForBuild(
  deps: StepDeps,
  checkId: string,
  accountId: string | null,
  fixes: readonly Fix[],
): Promise<OriginalsGeneration[] | undefined> {
  const history = historyOf(deps);
  if (history === null || accountId === null) return undefined;
  return orElse<OriginalsGeneration[] | undefined>('build_read', checkId, undefined, async () => {
    const signal = AbortSignal.timeout(READ_MS);
    const latest = await history.generations(
      fixes.map((f) => f.id),
      signal,
    );
    const [originals, rechecks] = await Promise.all([
      history.originals(latest, signal),
      history.latestRechecks(latest, signal),
    ]);
    const passed = new Set(rechecks.filter(everyOriginalPassed).map((r) => r.fix_id));
    return originals.map((o) => ({ ...o, verified: passed.has(o.fix_id) }));
  });
}

/** Whether the check was asked for while an account kept its site, as `runCheck` carries it. */
export const keptAtRequest = (event: CheckRequested): boolean =>
  event.accountId !== null && event.keptLater !== true;

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((url, i) => url === b[i]);

const sameResult = (
  a: RecheckLists & { rule_version: number },
  b: RecheckLists & { rule_version: number },
): boolean =>
  sameList(a.failed_urls, b.failed_urls) &&
  sameList(a.unknown_urls, b.unknown_urls) &&
  sameList(a.retired_urls, b.retired_urls) &&
  sameList(a.not_rechecked_urls, b.not_rechecked_urls) &&
  a.new_failures === b.new_failures &&
  a.rule_version === b.rule_version;

/**
 * Persist's part, after the check's own save: `written` is false when an earlier attempt had saved it,
 * and the history is then written only if the check did finish. Every row is decided from what is
 * stored now, so a repeated save writes nothing twice.
 */
export async function saveHistory(
  deps: StepDeps,
  check: CheckOwner,
  stored: StoredBuilt,
  written: boolean,
): Promise<void> {
  const history = historyOf(deps);
  const found = stored.built.repair_history;
  if (history === null || found === undefined || stored.history === undefined) return;
  const { kept_at_request } = stored.history;
  const { checkId, siteId } = check;
  await orElse('save', checkId, undefined, async () => {
    if (!written) {
      const { status } = await deps.store.check(checkId);
      if (status !== 'finished' && status !== 'partial') return;
    }
    if ((await deps.store.requestSite(siteId)).account_id === null) return;
    const saved = await savedFixes(deps, checkId, siteId, stored);
    const signal = AbortSignal.timeout(WRITE_MS);
    const latest = await history.generations(
      saved.map((f) => f.id),
      signal,
    );

    const rechecked = new Map(found.rechecks.map((r) => [r.fix_id, r]));
    const affected = new Map(found.affected.map((a) => [a.fingerprint, a]));
    const freeze: NewOriginals[] = [];
    for (const f of saved) {
      const a = affected.get(f.fingerprint);
      if (a === undefined || f.last_measured_check_id !== checkId) continue;
      const before = rechecked.get(f.id);
      const now = latest.get(f.id) ?? 0;
      // A generation follows the one the build read, and only while that is still the latest.
      if (now !== (before?.generation ?? 0)) continue;
      if (before !== undefined && before.originals_rule_version === a.rule_version) continue;
      const urls = originalsList(a.urls);
      if (urls === null) continue;
      freeze.push({
        fix_id: f.id,
        generation: now + 1,
        fingerprint: f.fingerprint,
        rule_id: f.type,
        rule_version: a.rule_version,
        urls,
        baseline_check_id: checkId,
        baseline_kind:
          before !== undefined
            ? 'rule_version_change'
            : f.first_seen_check_id === checkId && kept_at_request
              ? 'first_seen'
              : 'first_check_after_switch',
      });
    }

    const ids = new Set(saved.map((f) => f.id));
    const comparable = found.rechecks.filter(
      (r) =>
        ids.has(r.fix_id) &&
        latest.get(r.fix_id) === r.generation &&
        r.originals_rule_version === r.rule_version,
    );
    const newest = new Map(
      (
        await history.latestRechecks(
          new Map(comparable.map((r) => [r.fix_id, r.generation])),
          signal,
        )
      ).map((r) => [r.fix_id, r]),
    );
    const record: NewRecheck[] = [];
    const confirm: RecheckRow[] = [];
    for (const r of comparable) {
      const last = newest.get(r.fix_id);
      if (last?.check_id === checkId || last?.last_confirmed_check_id === checkId) continue;
      if (last !== undefined && sameResult(last, r)) confirm.push(last);
      else record.push(recheckRow(r, checkId));
    }

    // Apart, so one that fails leaves the others to be written.
    await orElse('freeze', checkId, undefined, () => history.freeze(freeze, signal));
    await orElse('record', checkId, undefined, () => history.record(record, signal));
    await orElse('confirm', checkId, undefined, () => history.confirm(confirm, checkId, signal));
  });
}

const recheckRow = (r: OriginalsRecheck, checkId: string): NewRecheck => ({
  fix_id: r.fix_id,
  generation: r.generation,
  check_id: checkId,
  last_confirmed_check_id: checkId,
  failed_urls: r.failed_urls,
  unknown_urls: r.unknown_urls,
  retired_urls: r.retired_urls,
  not_rechecked_urls: r.not_rechecked_urls,
  new_failures: r.new_failures,
  rule_version: r.rule_version,
});

/**
 * The built check's fixes less those its save withheld (persist.ts, the watermark): a fix this check
 * measured whose stored row does not name it, and a fix it did not measure whose last event is no
 * longer the one the build read. A fix of the second kind that a person marks between the save and this
 * read is left out too, and has its re-check from the next check.
 */
async function savedFixes(
  deps: StepDeps,
  checkId: string,
  siteId: string,
  stored: StoredBuilt,
): Promise<Fix[]> {
  const { fixes } = stored.built;
  const rows = new Map((await deps.store.fixes(siteId)).map((f) => [f.id, f]));
  const unmeasured = fixes.filter((f) => f.last_measured_check_id !== checkId);
  const events =
    unmeasured.length === 0 ? [] : await deps.store.fixEvents(unmeasured.map((f) => f.id));
  const now = new Map(readOfFixes(unmeasured, events).map((r) => [r.fix_id, r.last_event_id]));
  const read = new Map(stored.read.map((r) => [r.fix_id, r.last_event_id]));
  return fixes.filter((f) => {
    const row = rows.get(f.id);
    if (row === undefined) return false;
    return f.last_measured_check_id === checkId
      ? row.last_measured_check_id === checkId
      : now.get(f.id) === read.get(f.id);
  });
}
