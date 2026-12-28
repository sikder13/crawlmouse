/**
 * Issue #617: the fix page's status line and its proof card say the same of a fix, from the same
 * `fix_events` record. The page is the one the report came from: an audit that finished before the
 * re-check, which its dataset's checks do not hold. In the states with a result the fix also has an
 * earlier result of another kind or date, so a surface that read another event would say another
 * date.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import type { Fix, FixEvent, PageResult } from '@crawlmouse/types/v2';
import { FixScreen } from '../../components/v2/screens/fix/FixScreen';
import { FIX_WORKSPACE_COPY as W } from '../../lib/v2/copy/fix-workspace';
import { findCheck, fixture } from '../../lib/v2/fixtures';
import { fixView } from '../../lib/v2/view/fix';
import { fixProofCard, fixProofPreview } from '../../lib/v2/view/fix-proof-card';
import { fixResultEvent } from '../../lib/v2/view/fix-result-event';
import { fixTicket } from '../../lib/v2/view/fix-ticket';

vi.mock('posthog-js', () => ({ default: { capture: () => undefined } }));

const base = fixture('bad-site');
const FIX = 'f0000000-0000-4000-8000-000000000002';
const fix = base.fixes.find((f) => f.id === FIX)!;
const shown = findCheck(base, fix.first_seen_check_id);
const RECHECK = 'c0000000-0000-4000-8000-0000000000e2';
const EARLIER = 'c0000000-0000-4000-8000-0000000000e1';

const event = (n: number, kind: FixEvent['kind'], at: string, checkId?: string) =>
  ({
    id: `b0000000-0000-4000-8000-0000000000d${n}`,
    fix_id: FIX,
    kind,
    at,
    ...(kind === 'marked_done' ? { by_seat_id: null } : { check_id: checkId }),
  }) as FixEvent;

/** The re-check of the report: marked 23:30, answered 23:43 UTC on 27 Dec 2026. */
const answeredBy = (kind: FixEvent['kind']) => [
  event(1, 'marked_done', '2026-12-20T09:00:00Z'),
  event(2, 'reopened', '2026-12-20T09:20:00Z', EARLIER),
  event(3, 'marked_done', '2026-12-27T23:30:00Z'),
  event(4, kind, '2026-12-27T23:43:10Z', RECHECK),
];
const AT = '27 Dec, 23:43 UTC';

const measured = base.page_results.filter((p) => p.check_id === shown.id);

function page(
  status: Fix['status'],
  events: FixEvent[],
  answerPages: readonly PageResult[] | null = null,
) {
  const d = {
    ...base,
    fixes: base.fixes.map((f) => (f.id === FIX ? { ...f, status } : f)),
    fix_events: [...base.fix_events.filter((e) => e.fix_id !== FIX), ...events],
    page_results: measured,
  };
  const card = fixProofCard(d, shown, FIX, 'pro', null, answerPages);
  const data = fixView(d, shown.id, FIX, { plan: 'pro' });
  const html = renderToStaticMarkup(
    <FixScreen
      data={data}
      ticket={{
        data: fixTicket(d, shown.id, FIX)!,
        event: { finding_type: fix.type, surface: 'result', plan: 'pro' },
        send: null,
        href: null,
      }}
      proof={{ card, retest: null, preview: card ? null : fixProofPreview(d, shown, FIX) }}
    />,
  );
  const doc = new JSDOM(html).window.document;
  return {
    card,
    record: fixResultEvent(d.fixes.find((f) => f.id === FIX)!, d.fix_events, shown),
    status: doc.querySelector('[data-v2-fix-step="done"] [role="status"]')?.textContent ?? null,
    proof: doc.querySelector('[data-v2-fix-step="proof"]')!.textContent!,
  };
}

const expectNoPreview = (proof: string) => {
  expect(proof).not.toContain('Nothing is proven yet');
  expect(proof).not.toContain(W.preview.after);
};

describe('the status line and the proof card agree, on an audit older than the re-check', () => {
  it('never re-checked: neither says a result, and there is no record', () => {
    const p = page('open', []);
    expect(p.record).toBeNull();
    expect(p.status).toBeNull();
    expect(p.card).toBeNull();
    expect(p.proof).toContain(W.preview.line);
    expect(p.proof).toContain(W.preview.after);
  });

  it('verified: both say resolved, by the same event', () => {
    const p = page('verified_resolved', answeredBy('verified'));
    expect(p.record).toMatchObject({ id: event(4, 'verified', '').id, kind: 'verified' });
    expect(p.status).toBe(`Resolved: the re-check of ${AT} confirmed the fix.`);
    expect(p.card!.outcome).toBe('resolved');
    expect(p.proof).toContain(`Resolved: the re-check of ${AT} confirmed the fix.`);
    expect(p.card!.after).toEqual({ at: AT, value: 'No affected page still shows it' });
    expectNoPreview(p.proof);
  });

  it('found again: both say it is still failing, by the same event', () => {
    const p = page('reopened', answeredBy('reopened'));
    expect(p.record).toMatchObject({ id: event(4, 'reopened', '').id, kind: 'reopened' });
    expect(p.status).toBe(`Still open: the re-check of ${AT} found it again.`);
    expect(p.card!.outcome).toBe('failed');
    expect(p.proof).toContain(`Not fixed yet: the re-check of ${AT} found it again.`);
    expect(p.card!.after!.at).toBe(AT);
    expect(p.card!.after!.value).toMatch(/still affected$/);
    expectNoPreview(p.proof);
  });

  it('unable to verify: both say it could not be measured, by the same event', () => {
    const p = page('unable_to_verify', answeredBy('unable_to_verify'));
    expect(p.record).toMatchObject({ id: event(4, 'verified', '').id, kind: 'unable_to_verify' });
    expect(p.status).toBe(
      `The re-check of ${AT} could not verify it; mark it done again once it is shipped.`,
    );
    // An earlier re-check found it again; this one did not, so the card does not say it did.
    expect(p.card!.outcome).toBe('unavailable');
    expect(p.proof).toContain(`Not confirmed: the re-check of ${AT} could not measure it`);
    expect(p.proof).not.toContain('found it again');
    expect(p.card!.after!.at).toBe(AT);
    expectNoPreview(p.proof);
  });
});

describe('the pages an older audit’s card lists', () => {
  const affected = measured.filter((p) => p.without_js?.state === 'empty_shell');

  it('are the re-check’s own rows, not the rows of the audit shown', () => {
    expect(affected.length).toBeGreaterThan(0);
    const cleared = measured.map((p) => ({
      ...p,
      check_id: RECHECK,
      without_js: { ...p.without_js, state: 'full' },
    })) as unknown as PageResult[];
    const { card } = page('verified_resolved', answeredBy('verified'), cleared);
    expect(card!.pages.length).toBeGreaterThan(0);
    expect(card!.counts).toEqual({ passed: card!.pages.length, failed: 0, unavailable: 0 });
  });

  it('are counted, not listed, when the re-check’s rows cannot be read', () => {
    const { card } = page('verified_resolved', answeredBy('verified'), null);
    expect(card!.pages).toEqual([]);
    expect(card!.counts).toEqual({ passed: fix.affected_pages, failed: 0, unavailable: 0 });
  });
});

describe('the record on the page of a check that resolved the fix', () => {
  it('is what verified it there, though a later check found it again', () => {
    const events = [
      event(1, 'verified', '2026-12-20T09:20:00Z', EARLIER),
      event(2, 'reopened', '2026-12-27T23:43:10Z', RECHECK),
    ];
    const at = (finished_at: string) =>
      fixResultEvent({ id: FIX, status: 'reopened' }, events, { finished_at })?.kind;
    expect(at('2026-12-20T09:20:00Z')).toBe('verified');
    expect(at('2026-12-27T23:43:10Z')).toBe('reopened');
  });
});
