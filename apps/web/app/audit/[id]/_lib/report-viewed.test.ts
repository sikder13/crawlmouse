/**
 * S-12: `report_viewed {kind: 'audit', check_ref}` from an audit's result page: sent from the server
 * once per drawn result, after the response, with the request's cookie and user agent, and never
 * with the check's id.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_REGISTRY } from '../../../../lib/analytics-registry';
import { checkRef } from '../../../../lib/v2/pipeline/public';

const scope = vi.hoisted(() => ({
  inRequest: true,
  scheduled: [] as (() => unknown)[],
  headers: new Map<string, string>([
    ['cookie', 'a=b'],
    ['user-agent', 'Mozilla/5.0'],
  ]),
}));
vi.mock('next/headers', () => ({
  headers: async () => {
    if (!scope.inRequest) throw new Error('headers was called outside a request scope');
    return { get: (k: string) => scope.headers.get(k) ?? null };
  },
}));
vi.mock('next/server', () => ({
  after: (fn: () => unknown) => {
    if (!scope.inRequest) throw new Error('after was called outside a request scope');
    scope.scheduled.push(fn);
  },
}));
const captured = vi.hoisted(() => [] as { cookie: string | null; event: unknown }[]);
const db = vi.hoisted(() => ({
  check: {
    data: { site_id: 'site-1' } as { site_id: string | null } | null,
    error: null as unknown,
  },
  site: {
    data: { account_id: 'acct-1' } as { account_id: string | null } | null,
    error: null as unknown,
  },
  throws: false,
}));
vi.mock('../../../../lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    if (db.throws) throw new Error('no client');
    return {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => (table === 'checks' ? db.check : db.site) }),
        }),
      }),
    };
  },
}));
vi.mock('../../../../lib/analytics-server', async (actual) => ({
  ...(await actual<typeof import('../../../../lib/analytics-server')>()),
  captureServerEvent: async (cookie: string | null, event: unknown) => {
    captured.push({ cookie, event });
  },
}));

const { accountKeepingCheck, reportViewedAfterResponse, sendReportViewed } =
  await import('./report-viewed');

const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';

beforeEach(() => {
  scope.inRequest = true;
  scope.scheduled.length = 0;
  captured.length = 0;
  db.check = { data: { site_id: 'site-1' }, error: null };
  db.site = { data: { account_id: 'acct-1' }, error: null };
  db.throws = false;
});

describe('sendReportViewed', () => {
  it('sends kind audit and the check’s reference, with the request’s cookie and user agent', async () => {
    const capture = vi.fn(async () => undefined);
    await sendReportViewed(CHECK, { cookie: null, userAgent: 'UA' }, 'acct-1', capture);
    expect(capture).toHaveBeenCalledWith(null, {
      event: 'report_viewed',
      distinctId: `check:${checkRef(CHECK)}`,
      accountId: 'acct-1',
      properties: { kind: 'audit', check_ref: checkRef(CHECK) },
      userAgent: 'UA',
    });
    expect(JSON.stringify(capture.mock.calls)).not.toContain(CHECK);
  });

  it('sends only properties its registry row documents', async () => {
    const capture = vi.fn(async (_c: string | null, e: { properties?: object }) => {
      void e;
    });
    await sendReportViewed(CHECK, { cookie: null, userAgent: null }, null, capture);
    const allowed = EVENT_REGISTRY.report_viewed.senders
      .filter((s) => s.file === 'app/audit/[id]/_lib/report-viewed.ts')
      .flatMap((s) => s.properties);
    expect(Object.keys(capture.mock.calls[0]![1].properties!).sort()).toEqual([...allowed].sort());
  });
});

describe('reportViewedAfterResponse', () => {
  it('schedules one send after the response, with this request’s cookie', async () => {
    await reportViewedAfterResponse(CHECK);
    expect(captured).toHaveLength(0);
    expect(scope.scheduled).toHaveLength(1);
    await scope.scheduled[0]!();
    expect(captured).toEqual([
      {
        cookie: 'a=b',
        event: {
          event: 'report_viewed',
          distinctId: `check:${checkRef(CHECK)}`,
          accountId: 'acct-1',
          properties: { kind: 'audit', check_ref: checkRef(CHECK) },
          userAgent: 'Mozilla/5.0',
        },
      },
    ]);
  });

  it('never fails the page outside a request', async () => {
    scope.inRequest = false;
    await expect(reportViewedAfterResponse(CHECK)).resolves.toBeUndefined();
    expect(scope.scheduled).toHaveLength(0);
  });
});

describe('accountKeepingCheck', () => {
  it('names the account that keeps the check’s site', async () => {
    await expect(accountKeepingCheck(CHECK)).resolves.toBe('acct-1');
  });

  it('is null for a check no account keeps, and when a read fails', async () => {
    db.site = { data: { account_id: null }, error: null };
    await expect(accountKeepingCheck(CHECK)).resolves.toBeNull();
    db.site = { data: null, error: { code: '500' } };
    await expect(accountKeepingCheck(CHECK)).resolves.toBeNull();
    db.throws = true;
    await expect(accountKeepingCheck(CHECK)).resolves.toBeNull();
  });
});
