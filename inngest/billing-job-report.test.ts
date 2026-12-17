import { describe, expect, it, vi } from 'vitest';
import {
  alertOf,
  formatStatus,
  inngestSummaryHistory,
  missedSlots,
  summarize,
  type BillingJobSummary,
} from './billing-job-report';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const AT = new Date('2099-03-01T10:00:00.000Z');

describe('summarize', () => {
  it('counts due, processed, skipped by reason and failed by id', () => {
    const s = summarize(
      'job',
      AT,
      4,
      [
        { accountId: A, outcome: 'applied' },
        { accountId: B, outcome: 'ignored', reason: 'not past due' },
        { accountId: C, outcome: 'ignored', reason: null },
        { accountId: 'd', outcome: 'failed' },
      ],
      null,
    );
    expect(s).toEqual({
      job: 'job',
      at: AT.toISOString(),
      due: 4,
      processed: 1,
      skipped: {
        count: 2,
        reasons: [
          { reason: 'ignored', count: 1 },
          { reason: 'not past due', count: 1 },
        ],
      },
      failed: { count: 1, accountIds: ['d'] },
      error: null,
    });
  });
});

describe('alertOf', () => {
  const base = summarize('job', AT, 0, [], null);
  it('raises nothing for a clean run', () => {
    expect(alertOf(base)).toBeNull();
  });
  it('raises `failed` for a failed account, naming it', () => {
    expect(alertOf({ ...base, failed: { count: 1, accountIds: [A] } })).toMatchObject({
      kind: 'failed',
      failedAccountIds: [A],
    });
  });
  it('raises `exception` for a stage that failed', () => {
    expect(alertOf({ ...base, error: 'due' })).toMatchObject({ kind: 'exception', stage: 'due' });
  });
});

describe('missedSlots (fake clock)', () => {
  const S = { job: 'sweep', minute: 0 };
  const from = new Date('2099-03-01T06:30:00.000Z');
  const to = new Date('2099-03-01T10:30:00.000Z');

  it('lists each hourly slot in the window with no run, oldest first', () => {
    const runs = [
      { job: 'sweep', at: '2099-03-01T07:00:01.000Z' },
      { job: 'sweep', at: '2099-03-01T09:00:01.000Z' },
      { job: 'other', at: '2099-03-01T08:00:01.000Z' },
    ];
    expect(missedSlots([S], runs, from, to)).toEqual([
      {
        job: 'sweep',
        expectedAt: '2099-03-01T08:00:00.000Z',
        lastRunAt: '2099-03-01T09:00:01.000Z',
      },
      {
        job: 'sweep',
        expectedAt: '2099-03-01T10:00:00.000Z',
        lastRunAt: '2099-03-01T09:00:01.000Z',
      },
    ]);
  });

  it('counts a run read up to a minute early, and not one an hour late', () => {
    const runs = [
      { job: 'sweep', at: '2099-03-01T06:59:30.000Z' },
      { job: 'sweep', at: '2099-03-01T08:00:00.000Z' },
      { job: 'sweep', at: '2099-03-01T09:00:00.000Z' },
      { job: 'sweep', at: '2099-03-01T10:00:00.000Z' },
    ];
    expect(missedSlots([S], runs, from, to)).toEqual([]);
    // One run at 07:59:30 counts for 08:00, not for 07:00 as well.
    const late = [
      { job: 'sweep', at: '2099-03-01T07:59:30.000Z' },
      { job: 'sweep', at: '2099-03-01T09:00:00.000Z' },
      { job: 'sweep', at: '2099-03-01T10:00:00.000Z' },
    ];
    expect(missedSlots([S], late, from, to).map((m) => m.expectedAt)).toEqual([
      '2099-03-01T07:00:00.000Z',
    ]);
  });
});

describe('formatStatus', () => {
  const s = (over: Partial<BillingJobSummary>): BillingJobSummary => ({
    ...summarize('crawlmouse.trial.clock', AT, 0, [], null),
    ...over,
  });

  it('prints one line per run, oldest first, then the missed slots', () => {
    const lines = formatStatus(
      [
        s({
          at: '2099-03-01T11:20:00.000Z',
          due: 2,
          processed: 1,
          failed: { count: 1, accountIds: [A] },
        }),
        s({
          at: '2099-03-01T10:20:00.000Z',
          due: 1,
          skipped: { count: 1, reasons: [{ reason: 'not a no-card trial', count: 1 }] },
        }),
      ],
      [{ job: 'crawlmouse.trial.clock', expectedAt: '2099-03-01T12:20:00.000Z', lastRunAt: null }],
      false,
    );
    expect(lines).toEqual([
      '2099-03-01T10:20:00.000Z  crawlmouse.trial.clock  due=1  processed=0  skipped=1 (not a no-card trial: 1)  failed=0',
      `2099-03-01T11:20:00.000Z  crawlmouse.trial.clock  due=2  processed=1  skipped=0  failed=1 (${A})`,
      '2099-03-01T12:20:00.000Z  crawlmouse.trial.clock  MISSED  last run: none read',
    ]);
  });

  it('says when the history was cut short, and when there is nothing', () => {
    expect(formatStatus([], [], true)).toEqual([
      'TRUNCATED: more summaries were left unread; the list above is partial',
    ]);
    expect(formatStatus([], [], false)).toEqual(['no summaries and no missed runs in the window']);
  });
});

describe('inngestSummaryHistory', () => {
  const summary = summarize('crawlmouse.billing.past-due-sweep', AT, 0, [], null);
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('reads the summary events since the time given, with the signing key, page by page', async () => {
    const full = Array.from({ length: 100 }, () => ({
      name: 'billing.job.summary',
      data: summary,
    }));
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(answer({ data: full, cursor: 'next' }))
      .mockResolvedValueOnce(answer({ data: [{ data: summary }, { data: { not: 'a summary' } }] }));
    const out = await inngestSummaryHistory({
      signingKey: 'signkey-test-x',
      env: 'branch-1',
      since: AT,
      fetch,
    });
    expect(out.summaries).toHaveLength(101);
    expect(out.truncated).toBe(false);
    const [url, init] = fetch.mock.calls[0]!;
    const u = new URL(String(url));
    expect(u.pathname).toBe('/v1/events');
    expect(u.searchParams.get('name')).toBe('billing.job.summary');
    expect(u.searchParams.get('received_after')).toBe(AT.toISOString());
    expect(init?.headers).toEqual({
      Authorization: 'Bearer signkey-test-x',
      'X-Inngest-Env': 'branch-1',
    });
    expect(new URL(String(fetch.mock.calls[1]![0])).searchParams.get('cursor')).toBe('next');
  });

  it('says it was truncated when the page bound is reached', async () => {
    const full = Array.from({ length: 100 }, () => ({ data: summary }));
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      answer({ data: full, cursor: 'more' }),
    );
    const out = await inngestSummaryHistory({ signingKey: 'k', since: AT, fetch, maxPages: 2 });
    expect(out).toMatchObject({ truncated: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('throws on an error answer, and without a key', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => answer({}, 401));
    await expect(inngestSummaryHistory({ signingKey: 'k', since: AT, fetch })).rejects.toThrow(
      '401',
    );
    await expect(inngestSummaryHistory({ signingKey: ' ', since: AT, fetch })).rejects.toThrow(
      'no signing key',
    );
  });
});
