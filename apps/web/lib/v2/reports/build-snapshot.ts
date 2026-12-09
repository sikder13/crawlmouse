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
 * the id of its fix (`key`), which the snapshot itself does not keep.
 */
export function openFixRows(
  d: ViewDataset,
  check: Check,
  view: ResultView = resultView(d, check.id, { map: null }),
): { key: string; title: string; scope: string | null; points: string; effort: string | null }[] {
  const opened = new Map(freeFixes(d, check).map((f) => [f.id, f]));
  return (view.fixes?.rows ?? [])
    .filter((r) => opened.has(r.key))
    .map(({ key, title, scope, points }) => ({
      key,
      title,
      scope,
      points,
      effort: effortText(opened.get(key)!),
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
    version: 2,
    host: siteOf(d, check).host,
    checkedAt: check.finished_at,
    mintedAt,
    headline: headline(check, view.domain),
    grades: view.grades.map(({ label, letter, score, withheld, summary }) => ({
      label,
      letter,
      score,
      withheld,
      summary,
    })),
    pagesCrawled: check.coverage!.pages_crawled,
    fixCount: view.fixes?.total ?? 0,
    crawlers: crawlerRows(check).map((row, i) => {
      const { scored, cause } = check.crawlers[i]!;
      const { ua, group, verdict, status, text } = row;
      return { ua, group, scored, verdict, status, text, cause: cause && CAUSE_SHORT[cause] };
    }),
    topFixes: rows.map(({ title, scope, points, effort }) => ({ title, scope, points, effort })),
  });
}
