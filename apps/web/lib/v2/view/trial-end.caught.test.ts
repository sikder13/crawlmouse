/**
 * Note 049 (gap 4 of the trial loop): "What Pro did" said a trial's first audit was what monitoring
 * caught. On production's one full trial, all 80 "changes caught" were the first check's findings and
 * monitoring caught none. The first audit is now said apart, a quiet trial says so in words, and the
 * block stays on the page after the trial has ended. Expected values are worked out here from the
 * bad-site fixture's rows, not read back from the view.
 */
import type { FixtureDataset } from '@crawlmouse/types/v2';
import { instant } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { trialEndView, trialEndViewer, trialPage } from './trial-end';

const BAD = 'a0000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');
const viewer = trialEndViewer(bad, BAD);

const account = (d: FixtureDataset) => d.accounts.find((a) => a.id === BAD)!;
const mySites = (d: FixtureDataset) =>
  new Set(d.sites.filter((s) => s.account_id === BAD).map((s) => s.id));
/** The reader's changes opened or resolved between the trial's start and `now`. */
function inTrial(d: FixtureDataset, now: string) {
  const start = instant(account(d).state_history.at(-1)!.since);
  const sites = mySites(d);
  return d.changes.filter(
    (c) =>
      sites.has(c.site_id) &&
      (c.kind === 'opened' || c.kind === 'resolved') &&
      instant(c.detected_at) >= start &&
      instant(c.detected_at) <= instant(now),
  );
}
const rows = (d: FixtureDataset) =>
  Object.fromEntries(trialEndView(d, viewer).did.rows.map((r) => [r.label, r]));
/** The fixture with the changes `pick` names made first-check findings (no previous check). */
const firstAudit = (pick: (c: FixtureDataset['changes'][number]) => boolean): FixtureDataset => ({
  ...bad,
  changes: bad.changes.map((c) => (pick(c) ? { ...c, previous_check_id: null } : c)),
});
/** The fixture with the reader's changes in the trial removed: a quiet trial. */
const quiet = (): FixtureDataset => {
  const gone = new Set(inTrial(bad, viewer.now).map((c) => c.id));
  return { ...bad, changes: bad.changes.filter((c) => !gone.has(c.id)) };
};

describe('What Pro did: the first audit said apart from what monitoring caught', () => {
  it('a trial whose changes all followed an earlier check: no first-audit row, every change caught', () => {
    const caught = inTrial(bad, viewer.now);
    expect(caught.length).toBeGreaterThan(0);
    expect(caught.every((c) => c.previous_check_id !== null)).toBe(true);
    const r = rows(bad);
    expect(r['First audit']).toBeUndefined();
    expect(r['Changes caught']!.value).toBe(String(caught.length));
  });

  it('a trial whose changes were all a first check’s findings: they are the first audit, and monitoring caught none', () => {
    const d = firstAudit(() => true);
    const found = inTrial(d, viewer.now);
    const sites = new Set(found.map((c) => c.site_id)).size;
    const r = rows(d);
    expect(r['First audit']).toMatchObject({
      value: String(found.length),
      detail: `${found.length} ${found.length === 1 ? 'finding' : 'findings'} on the first check of ${sites} ${sites === 1 ? 'site' : 'sites'}`,
    });
    // Never a zero shown as a result: the value is the word, the detail says what ran.
    expect(r['Changes caught']!.value).toBe('none');
    expect(r['Changes caught']!.detail).toMatch(
      /after the first audit; nothing changed$|^No check after/,
    );
  });

  it('both: the first check’s findings and the changes after it, each counted once', () => {
    const one = inTrial(bad, viewer.now)[0]!;
    const d = firstAudit((c) => c.id === one.id);
    const all = inTrial(d, viewer.now);
    const r = rows(d);
    expect(r['First audit']!.value).toBe('1');
    expect(r['Changes caught']!.value).toBe(String(all.length - 1));
  });

  it('a quiet trial says how many checks ran after the first audit, from the checks', () => {
    const d = quiet();
    const start = instant(account(d).state_history.at(-1)!.since);
    const sites = mySites(d);
    const after = d.checks.filter(
      (c) =>
        sites.has(c.site_id) &&
        c.finished_at !== null &&
        instant(c.finished_at) >= start &&
        instant(c.finished_at) <= instant(viewer.now) &&
        c.previous_check_id !== null,
    ).length;
    const r = rows(d);
    expect(r['First audit']).toBeUndefined();
    expect(r['Changes caught']).toMatchObject({
      value: 'none',
      detail:
        after === 0
          ? 'No check after the first audit yet'
          : `${after} ${after === 1 ? 'check' : 'checks'} after the first audit; nothing changed`,
    });
    expect(after).toBeGreaterThan(0);
  });

  it('a fix closed by a change after the first check is still counted', () => {
    const closed = inTrial(bad, viewer.now).filter(
      (c) => c.kind === 'resolved' && c.fix_id !== null && c.previous_check_id !== null,
    );
    expect(rows(bad)['Fixes closed']!.value).toBe(String(closed.length));
    expect(closed.length).toBeGreaterThan(0);
  });
});

describe('What Pro did stays on the page after the trial has ended', () => {
  const ENDED = '2026-11-08T02:41:00.000Z';
  const NOW = '2026-11-09T15:00:00.000Z';
  const ended = (d: FixtureDataset): FixtureDataset => ({
    ...d,
    accounts: d.accounts.map((a) =>
      a.id === BAD
        ? {
            ...a,
            state: 'free',
            trial_ends_at: null,
            state_history: [...a.state_history, { state: 'free', since: ENDED }],
          }
        : a,
    ),
  });

  it('after the end, the same rows as the trial’s own window, under the plan to choose again', () => {
    const d = firstAudit(() => true);
    const p = trialPage(ended(d), { accountId: BAD, now: NOW });
    if (p?.kind !== 'after') throw new Error('expected the after state');
    const found = inTrial(d, ENDED);
    const byLabel = Object.fromEntries(p.view.did.rows.map((r) => [r.label, r.value]));
    expect(byLabel['First audit']).toBe(String(found.length));
    expect(byLabel['Changes caught']).toBe('none');
    expect(p.view.did.title).toMatch(/^What Pro did for you in /);
  });

  it('is read up to the end, not up to now', () => {
    const p = trialPage(ended(bad), { accountId: BAD, now: NOW });
    if (p?.kind !== 'after') throw new Error('expected the after state');
    expect(p.view.did.sub).toMatch(/ to Sat 7 Nov$/);
  });
});
