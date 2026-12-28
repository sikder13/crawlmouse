import { describe, expect, it } from 'vitest';
import type { Check, Fix, FixEvent, PageResult } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import { fixProofCard, proofCardLines } from './fix-proof-card';
import { provenNow } from './fix-proof-card-limit';

// S-14: the fix proof card from stored records, over the bad-site fixture's checks.

const base = fixture('bad-site');
const SITE = '50000000-0000-4000-8000-000000000001';
const graded = base.checks
  .filter((c) => c.site_id === SITE && (c.status === 'finished' || c.status === 'partial'))
  .sort((a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at));
const [first, second, third] = graded as [Check, Check, Check];
const orphan = base.fixes.find((f) => f.site_id === SITE && f.type === 'orphan_pages')!;

const page = (checkId: string, url: string, isOrphan: boolean, status = 200): PageResult =>
  ({
    ...base.page_results[0]!,
    check_id: checkId,
    url,
    template_key: '/products/{slug}',
    is_orphan: isOrphan,
    status_code: status,
  }) as PageResult;

const ev = (kind: FixEvent['kind'], at: string, checkId: string | null): FixEvent =>
  ({
    id: `e-${kind}-${at}`,
    fix_id: orphan.id,
    at,
    kind,
    by_seat_id: kind === 'marked_done' ? 'e0000000-0000-4000-8000-000000000001' : null,
    check_id: checkId,
  }) as FixEvent;

const A = 'https://example-outfitter.com/products/a';
const B = 'https://example-outfitter.com/products/b';
const Cc = 'https://example-outfitter.com/products/c';

function world(answer: FixEvent['kind'] | null, laterPages: PageResult[]) {
  const fix: Fix = {
    ...orphan,
    first_seen_check_id: first.id,
    template_key: null,
    affected_pages: 3,
  };
  const events: FixEvent[] = [ev('marked_done', second.queued_at, null)];
  if (answer) events.push(ev(answer, third.finished_at!, third.id));
  const status =
    answer === 'verified'
      ? 'verified_resolved'
      : answer === 'reopened'
        ? 'reopened'
        : answer === 'unable_to_verify'
          ? 'unable_to_verify'
          : 'marked_done';
  return {
    checks: base.checks,
    fixes: [
      { ...fix, status, last_state: answer === 'verified' ? 'not_detected' : 'detected' } as Fix,
    ],
    fix_events: events,
    page_results: laterPages,
    before: [page(first.id, A, true), page(first.id, B, true), page(first.id, Cc, true)],
  };
}

describe('fixProofCard (S-14)', () => {
  it('a confirmed fix is resolved, with passed, failed and unavailable pages listed apart', () => {
    const w = world('verified', [
      page(third.id, A, false),
      page(third.id, B, true),
      page(third.id, Cc, false, 404),
    ]);
    const card = fixProofCard(w, third, orphan.id, 'pro', w.before)!;
    expect(card.outcome).toBe('resolved');
    expect(card.outcomeLine).toMatch(/^Resolved: /);
    expect(card.counts).toEqual({ passed: 1, failed: 1, unavailable: 1 });
    expect(card.pages.map((p) => [p.url, p.outcome])).toEqual([
      [A, 'passed'],
      [B, 'failed'],
      [Cc, 'unavailable'],
    ]);
    expect(card.before.value).toBe('3 pages affected');
    expect(proofCardLines(card)).toContain('Retested pages: 1 passed · 1 failed · 1 unavailable');
  });

  it('a re-check that found the fix again is failed, never resolved', () => {
    const w = world('reopened', [
      page(third.id, A, true),
      page(third.id, B, true),
      page(third.id, Cc, true),
    ]);
    const card = fixProofCard(w, third, orphan.id, 'pro', w.before)!;
    expect(card.outcome).toBe('failed');
    expect(card.outcomeLine).toMatch(/^Not fixed yet/);
    expect(card.counts.passed).toBe(0);
  });

  it('a re-check that could not measure it is unavailable, never resolved', () => {
    const w = world('unable_to_verify', []);
    const card = fixProofCard(w, third, orphan.id, 'pro', w.before)!;
    expect(card.outcome).toBe('unavailable');
    expect(card.outcomeLine).toMatch(/not shown as resolved/);
    expect(card.counts).toEqual({ passed: 0, failed: 0, unavailable: 3 });
  });

  it('marked done with no answer yet is pending', () => {
    const w = world(null, []);
    const card = fixProofCard({ ...w, page_results: w.before }, second, orphan.id, 'pro', null)!;
    expect(card.outcome).toBe('pending');
    expect(card.after).toBeNull();
  });

  it('a fix never marked and never measured again has no card', () => {
    const w = world(null, []);
    expect(
      fixProofCard({ ...w, fix_events: [], page_results: w.before }, first, orphan.id, 'pro', null),
    ).toBeNull();
  });

  it('Free sees the site’s first proof only; a later proof is counted, not shown', () => {
    const w = world('verified', [page(third.id, A, false)]);
    const other = { ...orphan, id: 'f0000000-0000-4000-8000-00000000aaaa', number: 99 } as Fix;
    const d = {
      ...w,
      fixes: [...w.fixes, other],
      fix_events: [
        ...w.fix_events,
        { ...ev('verified', second.finished_at!, second.id), id: 'e-other', fix_id: other.id },
      ],
    };
    expect(fixProofCard(d, third, orphan.id, 'free', w.before)!.locked).not.toBeNull();
    expect(fixProofCard(d, third, orphan.id, 'pro', w.before)!.locked).toBeNull();
    expect(fixProofCard(d, third, orphan.id, 'agency', w.before)!.locked).toBeNull();
    // The same on the page of a check before the proof came (issue #617).
    expect(fixProofCard(d, second, orphan.id, 'free', w.before)!.locked).not.toBeNull();
    expect(fixProofCard(d, second, orphan.id, 'pro', w.before)!.locked).toBeNull();
  });
});

describe('provenNow (S-14)', () => {
  it('counts standing proofs only: a fix reopened since holds none', () => {
    const f = { id: 'a', site_id: 's', number: 1 };
    const g = { id: 'b', site_id: 's', number: 2 };
    const e = (fix_id: string, kind: string, at: string) =>
      ({ fix_id, kind, at }) as unknown as FixEvent;
    expect(
      provenNow(
        [f, g],
        [
          e('a', 'verified', '2026-01-01T00:00:00Z'),
          e('b', 'verified', '2026-01-02T00:00:00Z'),
          e('b', 'reopened', '2026-01-03T00:00:00Z'),
        ],
        's',
      ),
    ).toEqual(['a']);
  });
});
