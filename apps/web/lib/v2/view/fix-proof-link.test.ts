import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { FixEvent } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import { FIX_PROOF_COPY } from '../copy/fix-proof';
import { SITE_COPY } from '../copy/site';
import { dashboardView } from './dashboard';
import { resultView } from './result';
import { siteView } from './site';
import { fixView } from './fix';
import { viewAt } from './account';
import { PROOF_DAYS, proofHref, standingProof } from './fix-proof-link';

// Note 012: the "Fixed, and proven" card lives only on the fix page. The dashboard's change log, the
// audit page's "What changed" door and the site page's Fixes section link to it, with the same words.
// bad-site: nahltech.com's orphan fix (…014) is verified by its latest check (…0c) at 10:01:30Z.
const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const NAHL = '50000000-0000-4000-8000-000000000002';
const C0C = 'c0000000-0000-4000-8000-00000000000c';
const C0B = 'c0000000-0000-4000-8000-00000000000b';
const ORPHANS = 'f0000000-0000-4000-8000-000000000014';
const TITLE = 'Link the 3 orphan pages from their sections';
const HREF = `/audit/${C0C}/fix/${ORPHANS}`;
const LINK = 'Fixed, and proven';

type D = ReturnType<typeof fixture>;
const base = (): D => fixture('bad-site');
const viewer = (d: D) => ({ accountId: BAD_ACCOUNT, now: d.as_of });
const reopened = (d: D): D => ({
  ...d,
  fix_events: [
    ...d.fix_events,
    {
      id: 'b0000000-0000-4000-8000-0000000000e9',
      fix_id: ORPHANS,
      kind: 'reopened',
      check_id: C0C,
      at: '2026-10-30T10:03:00Z',
    },
  ],
});
/** nahltech.com with one more fix of the orphan kind, verified at `at` by its first audit. */
function plusVerified(d: D, id: string, number: number, title: string, at: string): D {
  const f = d.fixes.find((x) => x.id === ORPHANS)!;
  return {
    ...d,
    fixes: [...d.fixes, { ...f, id, number, title, first_seen_check_id: C0B }],
    fix_events: [
      ...d.fix_events,
      {
        id: `b0000000-0000-4000-8000-0000000${id.slice(-5)}`,
        fix_id: id,
        kind: 'verified',
        check_id: C0B,
        at,
      },
    ],
  };
}

describe('standingProof: the check whose re-check last verified a fix', () => {
  it('names the verifying check, and nothing before it or once the fix reopens', () => {
    const d = base();
    expect(standingProof(d, ORPHANS, d.as_of)).toEqual({
      fixId: ORPHANS,
      checkId: C0C,
      at: '2026-10-30T10:01:30Z',
    });
    expect(proofHref(standingProof(d, ORPHANS, d.as_of)!)).toBe(HREF);
    expect(standingProof(d, ORPHANS, '2026-10-30T10:01:29Z')).toBeNull();
    expect(standingProof(reopened(d), ORPHANS, d.as_of)).toBeNull();
  });

  it('property: it follows the last verified or reopened event at or before the instant', () => {
    const kinds = fc.constantFrom('verified', 'reopened', 'marked_done', 'unable_to_verify');
    fc.assert(
      fc.property(
        fc.array(fc.record({ kind: kinds, minute: fc.integer({ min: 0, max: 59 }) }), {
          maxLength: 8,
        }),
        fc.integer({ min: 0, max: 59 }),
        (raw, asOfMinute) => {
          const at = (m: number) => `2026-10-30T10:${String(m).padStart(2, '0')}:00Z`;
          const events = raw.map((e, i) => {
            const common = {
              id: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
              fix_id: ORPHANS,
              at: at(e.minute),
            };
            return (
              e.kind === 'marked_done'
                ? { ...common, kind: e.kind, by_seat_id: null }
                : {
                    ...common,
                    kind: e.kind,
                    check_id: `c0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
                  }
            ) as FixEvent;
          });
          const decisive = events
            .map((e, i) => ({ e, i }))
            .filter(
              ({ e }) => (e.kind === 'verified' || e.kind === 'reopened') && e.at <= at(asOfMinute),
            )
            .sort((a, b) => a.e.at.localeCompare(b.e.at) || a.i - b.i)
            .at(-1);
          const got = standingProof({ fix_events: events }, ORPHANS, at(asOfMinute));
          if (decisive?.e.kind !== 'verified') expect(got).toBeNull();
          else expect(got?.checkId).toBe(decisive.e.check_id);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('the dashboard change log', () => {
  const row = (d: D) =>
    dashboardView(d, viewer(d)).changed.find(
      (r) => r.title === 'nahltech.com: 3 orphan pages now linked',
    )!;

  it('links a resolved row whose fix is verified to its proof', () => {
    expect(row(base()).proof).toEqual({
      label: LINK,
      href: HREF,
      context: 'for: nahltech.com: 3 orphan pages now linked',
    });
  });

  it('draws no link once the fix has reopened', () => {
    expect(row(reopened(base())).proof).toBeNull();
  });
});

describe('the audit page’s "What changed since last time" door', () => {
  // nahltech.com's checks measured no sections, so the audit page is read on example-outfitter.com:
  // its fix …003 is resolved and verified by its latest check (…006), as nahltech.com's was.
  const C006 = 'c0000000-0000-4000-8000-000000000006';
  const F003 = 'f0000000-0000-4000-8000-000000000003';
  const outfitter = (d: D): D => {
    const resolved = d.changes.find((c) => c.kind === 'resolved')!;
    const f = d.fixes.find((x) => x.id === F003)!;
    return {
      ...d,
      fixes: d.fixes.map((x) =>
        x.id === F003
          ? {
              ...x,
              status: 'verified_resolved' as const,
              last_state: 'not_detected' as const,
              rank: null,
            }
          : x,
      ),
      changes: [
        ...d.changes,
        {
          ...resolved,
          id: 'd0000000-0000-4000-8000-0000000000e1',
          site_id: f.site_id,
          check_id: C006,
          fix_id: F003,
          summary: `example-outfitter.com: ${f.title}`,
        },
      ],
      fix_events: [
        ...d.fix_events,
        {
          id: 'b0000000-0000-4000-8000-0000000000e1',
          fix_id: F003,
          kind: 'verified',
          check_id: C006,
          at: '2026-10-30T10:02:00Z',
        },
      ],
    };
  };
  const door = (d: D) =>
    resultView(d, C006, { map: { nodes: [], positions: {} } }).doors.find(
      (x) => x.title === 'What changed since last time',
    )!;

  it('lists each resolved fix the check verified, with the link', () => {
    expect(door(outfitter(base())).proofs).toEqual([
      {
        title: 'Link the 7 orphan pages from their collections',
        label: LINK,
        href: `/audit/${C006}/fix/${F003}`,
      },
    ]);
  });

  it('lists none for a fix reopened since, and none on a door with no resolution', () => {
    const d = outfitter(base());
    const again: D = {
      ...d,
      fix_events: [
        ...d.fix_events,
        {
          id: 'b0000000-0000-4000-8000-0000000000e2',
          fix_id: F003,
          kind: 'reopened',
          check_id: C006,
          at: '2026-10-30T10:04:00Z',
        },
      ],
    };
    expect(door(again).proofs).toBeUndefined();
    expect(door(base()).proofs).toBeUndefined();
  });
});

describe('the site page’s Fixes section', () => {
  const proven = (d: D) => siteView(d, viewer(d), NAHL).fixes.proven;

  it('lists the fix verified at the latest check, as its proof card says it', () => {
    expect(proven(base())).toEqual({
      title: LINK,
      bound: null,
      rows: [
        {
          key: ORPHANS,
          title: TITLE,
          lines: [FIX_PROOF_COPY.pages(3), FIX_PROOF_COPY.rechecked('30 Oct, 10:01 UTC')],
          link: { label: LINK, href: HREF },
        },
      ],
    });
  });

  it('on Free, says no more than the cards: the gated row has its title and link only', () => {
    const RECENT = 'f0000000-0000-4000-8000-0000000000a1';
    const d0 = plusVerified(base(), RECENT, 2, 'Recent fix', '2026-10-20T10:05:00Z');
    // Free since the morning of 30 Oct: the account's state is read from its history.
    const d: D = {
      ...d0,
      accounts: d0.accounts.map((a) => ({
        ...a,
        state: 'free' as const,
        state_history: [
          ...a.state_history,
          { ...a.state_history.at(-1)!, state: 'free' as const, since: '2026-10-30T00:00:00Z' },
        ],
      })),
    };
    expect(viewAt(d, viewer(d)).gates.fixProofs).toBe(1);
    const p = proven(d)!;
    // RECENT was proven first, so Free's one card is its; the orphan fix's card is the counter.
    expect(p.rows.map((r) => [r.key, r.lines !== null])).toEqual([
      [ORPHANS, false],
      [RECENT, true],
    ]);
    const card = (checkId: string, fixId: string) => {
      const view = fixView(d, checkId, fixId, { plan: 'free' });
      return view.kind === 'resolved' ? view.proof?.kind : view.kind;
    };
    expect([card(C0C, ORPHANS), card(C0B, RECENT)]).toEqual(['counted', 'shown']);
    expect(p.rows[0]!.link.href).toBe(HREF);
  });

  it('has nothing to list once the fix has reopened', () => {
    expect(proven(reopened(base()))).toBeNull();
  });

  it(`keeps fixes verified in the last ${PROOF_DAYS} days, newest first, and says the bound when it cuts`, () => {
    const RECENT = 'f0000000-0000-4000-8000-0000000000a1';
    const OLD = 'f0000000-0000-4000-8000-0000000000a2';
    // 10 days and 31 days before as_of (30 Oct 10:05Z).
    let d = plusVerified(base(), RECENT, 2, 'Recent fix', '2026-10-20T10:05:00Z');
    d = plusVerified(d, OLD, 3, 'Old fix', '2026-09-29T10:05:00Z');
    const p = proven(d)!;
    expect(p.rows.map((r) => r.key)).toEqual([ORPHANS, RECENT]);
    expect(p.rows[1]!.link.href).toBe(`/audit/${C0B}/fix/${RECENT}`);
    expect(p.bound).toBe(SITE_COPY.provenBound(PROOF_DAYS));
    // Nothing cut: no bound said.
    expect(
      proven(plusVerified(base(), RECENT, 2, 'Recent fix', '2026-10-20T10:05:00Z'))!.bound,
    ).toBeNull();
  });
});
