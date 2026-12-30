/**
 * Every time on a graded audit's pages is in the zone of the reader's account, and in UTC for a reader
 * signed out (#653): the overview, the seven segments, the link map and the fix page. The audit reader
 * and the session's seat are fakes; everything below them is the real page.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture } from '../../../lib/v2/fixtures';
import type { CheckRead } from '../../../lib/v2/pipeline/public';

const mocks = vi.hoisted(() => ({
  readAudit: vi.fn<() => Promise<CheckRead | null>>(),
  zone: null as string | null,
  seatReads: 0,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock('./_lib/access', () => ({
  readAudit: mocks.readAudit,
  siteCheckRows: async () => [],
  checkPageRows: async () => [],
}));
vi.mock('./_lib/report-viewed', () => ({ reportViewedAfterResponse: async () => undefined }));
vi.mock('@/lib/v2/account/session-theme', () => ({
  sessionTheme: async () => null,
  sessionSeat: async () => {
    mocks.seatReads += 1;
    return { theme: null, zone: mocks.zone };
  },
}));
vi.mock('@/lib/v2/account/crawl-crumb', () => ({
  sessionCrawlReader: async () => ({
    crumb: { label: 'Free audit', href: '/' },
    zone: mocks.zone,
  }),
}));

const INDY = 'America/Indiana/Indianapolis';
const d = fixture('bad-site');
/** The site's first audit, finished 25 Oct 02:34 UTC, which is 24 Oct in Indianapolis; kept by nobody. */
const FIRST = 'c0000000-0000-4000-8000-000000000001';
/** Its sixth, kept, with checks before it to compare with. */
const LATER = 'c0000000-0000-4000-8000-000000000006';
const FIX = (n: number) => `f0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const unkept = {
  ...d,
  sites: d.sites.map((s) => ({ ...s, account_id: null, schedule: null })),
};
const ready = (checkId: string, dataset = checkId === LATER ? d : unkept) =>
  ({
    state: 'ready',
    checkId,
    host: 'example-outfitter.com',
    kept: checkId === LATER,
    plan: 'pro',
    competitors: 0,
    dataset,
    map: null,
  }) as unknown as CheckRead;

const LOAD: Record<string, () => Promise<unknown>> = {
  overview: () => import('./overview/page'),
  access: () => import('./access/page'),
  nojs: () => import('./nojs/page'),
  structure: () => import('./structure/page'),
  links: () => import('./links/page'),
  content: () => import('./content/page'),
  signals: () => import('./signals/page'),
  changes: () => import('./changes/page'),
  map: () => import('./map/page'),
  fix: () => import('./fix/[fixId]/page'),
};

/** What the page says, one piece of text to a line. */
async function textOf(
  page: string,
  checkId: string,
  zone: string | null,
  {
    fixId = FIX(1),
    query = {},
    dataset,
  }: { fixId?: string; query?: Record<string, string>; dataset?: typeof d } = {},
): Promise<string> {
  mocks.readAudit.mockResolvedValue(ready(checkId, dataset));
  mocks.zone = zone;
  const { default: Route } = (await LOAD[page]!()) as {
    default(p: object): Promise<ReactElement>;
  };
  let node = await Route({
    params: Promise.resolve({ id: checkId, fixId }),
    searchParams: Promise.resolve(query),
  });
  // A route whose element is an async page component: a static render cannot await it.
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction')
    node = await (node.type as (p: unknown) => Promise<ReactElement>)(node.props);
  return renderToStaticMarkup(node).replace(/<[^>]+>/g, '\n');
}

/** Each clock time in a text, once, with the day before it and the zone after it where it has them. */
const TIME =
  /(?:[A-Z][a-z]{2} )?(?:\d{1,2} [A-Z][a-z]{2,3}(?: \d{4})?(?:,| at)? )?(?<!\d)\d{2}:\d{2}(?::\d{2})?(?: [A-Z]{3})?/g;
const timesIn = (text: string) => [...new Set(text.match(TIME) ?? [])];

/**
 * Text the fixture's own record holds, printed as it is stored: a fix's written context and a change's
 * cause. No code writes a time into either.
 */
const STORED = new Set(['Thu 29 Oct 19:40', 'Thu 19:40']);
const PACKET_LINE = 'Site: example-outfitter.com · audit 25 Oct 2026, 02:34 UTC';

beforeAll(async () => {
  for (const load of Object.values(LOAD)) await load();
}, 120_000);
beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  mocks.seatReads = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const AUDIT = ['25 Oct 2026, 02:34 UTC', '24 Oct 2026, 22:34 EDT'];
const KEPT = ['26 Oct, 02:34 UTC', '25 Oct, 22:34 EDT'];
const TESTED = ['25 Oct 2026 at 02:33 UTC', '24 Oct 2026 at 22:33 EDT'];
const LATER_AUDIT = ['30 Oct 2026, 10:02 UTC', '30 Oct 2026, 06:02 EDT'];
const LATER_TESTED = ['30 Oct 2026 at 10:01 UTC', '30 Oct 2026 at 06:01 EDT'];
const BEFORE = ['29 Oct 2026, 12:42 UTC', '29 Oct 2026, 08:42 EDT'];

/** Each page's times: signed out first, then signed in to an account in Indianapolis. */
const FIRST_AUDIT: [page: string, times: string[][]][] = [
  ['overview', [AUDIT, KEPT]],
  ['access', [AUDIT, KEPT, TESTED, ['02:33:07 UTC', '22:33:07 EDT']]],
  ['nojs', [AUDIT, KEPT, TESTED, ['02:33:41 UTC', '22:33:41 EDT']]],
  ['structure', [AUDIT, KEPT]],
  ['links', [AUDIT, KEPT]],
  ['content', [AUDIT, KEPT, TESTED]],
  ['signals', [AUDIT, KEPT, TESTED]],
  ['changes', [AUDIT, KEPT]],
  ['map', [KEPT]],
];
const LATER_CHECK: [page: string, times: string[][]][] = [
  ['overview', [LATER_AUDIT, BEFORE]],
  ['access', [LATER_AUDIT, LATER_TESTED]],
  ['nojs', [LATER_AUDIT, LATER_TESTED]],
  ['structure', [LATER_AUDIT]],
  ['links', [LATER_AUDIT]],
  ['content', [LATER_AUDIT, LATER_TESTED]],
  ['signals', [LATER_AUDIT, LATER_TESTED]],
];
const shown = async (page: string, checkId: string, zone: string | null) =>
  timesIn(await textOf(page, checkId, zone)).filter((t) => !STORED.has(t));

describe('the times of a graded audit nobody has kept (#653)', () => {
  it.each(FIRST_AUDIT)('%s', async (page, times) => {
    expect(await shown(page, FIRST, null)).toEqual(times.map(([utc]) => utc));
    expect(await shown(page, FIRST, INDY)).toEqual(times.map(([, local]) => local));
  });

  it('names standard time on a winter date', async () => {
    const winter = {
      ...unkept,
      checks: unkept.checks.map((c) =>
        c.id === FIRST ? { ...c, finished_at: '2026-12-02T03:31:00Z' } : c,
      ),
    };
    const text = await textOf('links', FIRST, INDY, { dataset: winter });
    expect(text).toContain('Audit of 1 Dec 2026, 22:31 EST');
  });
});

describe('the times of a kept audit with checks before it (#653)', () => {
  it.each(LATER_CHECK)('%s', async (page, times) => {
    expect(await shown(page, LATER, null)).toEqual(times.map(([utc]) => utc));
    expect(await shown(page, LATER, INDY)).toEqual(times.map(([, local]) => local));
  });

  it('changes: the list of audits, and the rows’ clock, in the reader’s own zone', async () => {
    const text = await textOf('changes', LATER, 'Europe/Berlin');
    const zoned = timesIn(text).filter((t) => !STORED.has(t) && t !== '06:00');
    expect(zoned.length).toBeGreaterThan(6);
    // Berlin is written as an offset, which the pattern leaves off: no time names another zone.
    expect(zoned.filter((t) => / [A-Z]{3}$/.test(t) && !t.endsWith(' GMT'))).toEqual([]);
    expect(text).toContain('30 Oct 2026, 11:02 GMT+1');
    expect(text).toContain('Fri 11:02 GMT+1');
    // The site's first audit: 02:34 UTC, before the clocks went back that night.
    expect(text).toContain('25 Oct 2026, 03:34 GMT+1');
  });
});

describe('the times of the fix page (#653)', () => {
  it('the audit’s expiry, on a fix of an audit nobody has kept', async () => {
    expect(await textOf('fix', FIRST, null)).toContain('26 Oct, 02:34 UTC');
    const local = await textOf('fix', FIRST, INDY);
    expect(local).toContain('25 Oct, 22:34 EDT');
    expect(local).not.toContain('26 Oct, 02:34');
  });

  const fixTimes = async (zone: string | null, checkId: string, n: number) =>
    timesIn((await textOf('fix', checkId, zone, { fixId: FIX(n) })).replaceAll(PACKET_LINE, ''));

  it('the status line and the proof card of a fix a re-check found again', async () => {
    expect(await fixTimes(null, LATER, 2)).toEqual(['28 Oct, 20:04 UTC', '25 Oct, 02:34 UTC']);
    expect(await fixTimes(INDY, LATER, 2)).toEqual(['28 Oct, 16:04 EDT', '24 Oct, 22:34 EDT']);
  });

  it('the proof card’s “before” of a fix no re-check has answered', async () => {
    expect(await fixTimes(null, LATER, 1)).toEqual(['30 Oct, 10:02 UTC']);
    expect(await fixTimes(INDY, LATER, 1)).toEqual(['30 Oct, 06:02 EDT']);
  });

  it('a fix resolved by a later check', async () => {
    const verified = d.fix_events.find((e) => e.fix_id === FIX(14) && e.kind === 'verified');
    if (verified?.kind !== 'verified') throw new Error('the fixture holds no verified fix 14');
    const utc = await fixTimes(null, verified.check_id, 14);
    const local = await fixTimes(INDY, verified.check_id, 14);
    expect(utc).toContain('30 Oct, 10:01 UTC');
    expect(local).toContain('30 Oct, 06:01 EDT');
    expect(local).toHaveLength(utc.length);
    expect(local.filter((t) => !t.endsWith(' EDT'))).toEqual([]);
  });

  it('a refused form’s retry time, which a reader with no zone is not told', async () => {
    const query = { notice: 'rate_limited', next: '2026-11-24T03:00:00.000Z' };
    expect(await textOf('fix', LATER, INDY, { query })).toContain('Ask again from Mon 22:00 EST.');
    expect(await textOf('fix', LATER, null, { query })).not.toContain('Ask again from');
  });

  it('the address its status line is read again from carries the zone', async () => {
    const { fixView } = await import('../../../lib/v2/view/fix');
    const href = (zone?: string) => {
      const view = fixView(d, LATER, FIX(2), { plan: 'pro', ...(zone ? { zone } : {}) });
      return view.kind === 'open' ? view.shipped?.live?.stateHref : null;
    };
    expect(href()).toBe(`/api/fixes/${FIX(2)}/state?check=${LATER}`);
    expect(href(INDY)).toBe(
      `/api/fixes/${FIX(2)}/state?check=${LATER}&zone=America%2FIndiana%2FIndianapolis`,
    );
  });
});

describe('where the zone comes from (#653)', () => {
  it.each(Object.keys(LOAD).filter((p) => p !== 'overview'))(
    '%s takes it from the one read of the seat its theme comes from',
    async (page) => {
      await textOf(page, FIRST, INDY);
      expect(mocks.seatReads).toBe(1);
    },
  );
});
