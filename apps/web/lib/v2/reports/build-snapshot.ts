/**
 * `buildPublicSnapshot` (CC-29 D6): the v2 public report's snapshot, a pure function of a finished
 * check's dataset. It is made from the overview's own view functions, so the report and the audit
 * page cannot disagree about a count or a sentence. It takes from a fix its title, its scope, its
 * estimated points and its effort in words, never its packet: no packet body, command or check reaches a snapshot
 * (`build-snapshot.test.ts` walks every string to prove it).
 */
import type { Check } from '@crawlmouse/types/v2';
import { keptOutClauses, thinSentence } from '../sentences';
import { capitalise } from '../words';
import { findCheck, siteOf, type ViewDataset } from '../fixtures';
import { CAUSE_SHORT } from '../view/segment/access';
import { crawlerRows, resultView, type ResultView } from '../view/result';
import { freeFixes } from '../view/free-fixes';
import { effortText } from '../view/segment/fixes';
import { decisionOf } from '../view/decision';
import { sampledCoverage } from '../view/result';
import { fixTicket } from '../view/fix-ticket';
import { PublicSnapshotV2Schema, type PublicSnapshotV2 } from './snapshot';

/**
 * The report's one-line verdict. `withThin` false (the Goal 1 switch hides `nojs`) leaves out the
 * sentence naming the templates that are empty without JavaScript; with no crawler kept out either,
 * it says every crawler was let in, and nothing of what they read.
 */
export function headline(check: Check, host: string, withThin = true): string {
  const keptOut = keptOutClauses(check.crawlers);
  const thin = withThin ? thinSentence(check) : null;
  const sentences = [
    ...(keptOut.length ? [`${keptOut.join('; ')}.`] : []),
    ...(thin ? [thin] : []),
  ];
  if (sentences.length) return sentences.map(capitalise).join(' ');
  return withThin
    ? `Every crawler we tested reads ${host}.`
    : `Every crawler we tested is let in to ${host}.`;
}

/**
 * The fix rows a snapshot lists: the overview's rows, in its order, of the fixes Free opens, each with
 * the id of its fix (`key`), which the snapshot itself does not keep. A row for several findings of one
 * type (view/fix-groups.ts) is `grouped`: its key is the first one's, and it has no effort.
 */
export function openFixRows(
  d: ViewDataset,
  check: Check,
  view: ResultView = resultView(d, check.id, { map: null }),
): {
  key: string;
  title: string;
  scope: string | null;
  points: string;
  effort: string | null;
  grouped: boolean;
}[] {
  const opened = new Map(freeFixes(d, check).map((f) => [f.id, f]));
  return (view.fixes?.rows ?? [])
    .filter((r) => opened.has(r.key))
    .map(({ key, title, scope, points, count }) => ({
      key,
      title,
      scope,
      points,
      effort: count > 1 ? null : effortText(opened.get(key)!),
      grouped: count > 1,
    }));
}

/**
 * The snapshot of a finished (or partial) check, minted at `mintedAt`. Throws for a check that has not
 * finished, as the overview does.
 */
export function buildPublicSnapshot(
  d: ViewDataset,
  checkId: string,
  mintedAt: string,
): PublicSnapshotV2 {
  const check = findCheck(d, checkId);
  const view = resultView(d, checkId, { map: null });
  const rows = openFixRows(d, check, view);
  return PublicSnapshotV2Schema.parse({
    share: shareFacts(d, checkId, view, rows),
    version: 2,
    host: siteOf(d, check).host,
    checkedAt: check.finished_at,
    mintedAt,
    headline: headline(check, view.domain),
    grades: view.grades.map(({ label, letter, score, withheld, summary, estimated }) => ({
      label,
      letter,
      score,
      withheld,
      summary,
      ...(estimated && { estimated }),
    })),
    pagesCrawled: check.coverage!.pages_crawled,
    fixCount: view.fixes?.total ?? 0,
    crawlers: crawlerRows(check).map((row, i) => {
      const { scored, cause } = check.crawlers[i]!;
      const { ua, group, verdict, status, text } = row;
      return { ua, group, scored, verdict, status, text, cause: cause && CAUSE_SHORT[cause] };
    }),
    ...(check.without_js && { textShare: check.without_js.site_text_share }),
    topFixes: rows.map(({ title, scope, points, effort }) => ({ title, scope, points, effort })),
  });
}

/** Whether coverage counts can be drawn as the coverage line (`coverageText`'s own rules). */
function drawableCoverage(c: { tested: number; total: number; groups: number }): boolean {
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (![c.tested, c.total, c.groups].every(whole) || c.tested > c.total) return false;
  return c.tested === 0 ? c.groups === 0 : c.groups >= 1 && c.groups <= c.tested;
}

/**
 * S-13: the decision facts of the check, frozen with the snapshot. The verdict and its confidence
 * are S-12's (`decisionOf`), the coverage is the sample tested as the crawlers, and each top fix
 * carries its confidence and S-10's client summary. A summary that cannot be built falls back to
 * the fix's own title, so a mint never fails for it.
 */
function shareFacts(
  d: ViewDataset,
  checkId: string,
  view: ResultView,
  rows: ReturnType<typeof openFixRows>,
): NonNullable<PublicSnapshotV2['share']> {
  const check = findCheck(d, checkId);
  const opened = new Map(freeFixes(d, check).map((f) => [f.id, f]));
  const top = rows.length ? (opened.get(rows[0]!.key) ?? null) : null;
  let coverage: { tested: number; total: number; groups: number } | null = null;
  try {
    const c = sampledCoverage(d, check);
    coverage = drawableCoverage(c) ? c : null;
  } catch {
    coverage = null;
  }
  const decision = decisionOf(
    check,
    view.first,
    top,
    coverage ?? { tested: 0, total: 0, groups: 0 },
  );
  const label = decision.confidence?.replace(/^Confidence:\s*/, '');
  const confidence = (['confirmed', 'likely', 'inconclusive'] as const).find((c) => c === label);
  return {
    verdict: decision.verdict,
    confidence: confidence ?? 'inconclusive',
    coverage,
    findings: rows.map(({ key, title, grouped }) => {
      const fix = opened.get(key);
      let summary = title;
      try {
        // A fix's ticket names its own page; a grouped row is about every page of its title.
        if (!grouped) summary = fixTicket(d, checkId, key)?.summary.text ?? title;
      } catch {
        summary = title;
      }
      return { confidence: fix?.confidence ?? 'inconclusive', summary: summary || title };
    }),
  };
}
