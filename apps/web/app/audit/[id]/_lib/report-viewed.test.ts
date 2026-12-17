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
vi.mock('../../../../lib/analytics-server', async (actual) => ({
  ...(await actual<typeof import('../../../../lib/analytics-server')>()),
  captureServerEvent: async (cookie: string | null, event: unknown) => {
    captured.push({ cookie, event });
  },
}));

const { reportViewedAfterResponse, sendReportViewed } = await import('./report-viewed');

const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';

beforeEach(() => {
  scope.inRequest = true;
  scope.scheduled.length = 0;
  captured.length = 0;
});

describe('sendReportViewed', () => {
  it('sends kind audit and the check’s reference, with the request’s cookie and user agent', async () => {
    const capture = vi.fn(async () => undefined);
    await sendReportViewed(CHECK, { cookie: null, userAgent: 'UA' }, capture);
    expect(capture).toHaveBeenCalledWith(null, {
      event: 'report_viewed',
      distinctId: `check:${checkRef(CHECK)}`,
      properties: { kind: 'audit', check_ref: checkRef(CHECK) },
      userAgent: 'UA',
    });
    expect(JSON.stringify(capture.mock.calls)).not.toContain(CHECK);
  });

  it('sends only properties its registry row documents', async () => {
    const capture = vi.fn(async (_c: string | null, e: { properties?: object }) => {
      void e;
    });
    await sendReportViewed(CHECK, { cookie: null, userAgent: null }, capture);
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
