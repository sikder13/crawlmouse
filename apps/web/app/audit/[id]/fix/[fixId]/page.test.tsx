/**
 * The fix page's route: the `?notice=` a form comes back with reaches the screen, as its code alone.
 * The audit reader is a fake; everything below it is the real page.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixesAsOf, fixture } from '../../../../../lib/v2/fixtures';
import { NOTICE_LINES } from '../../../../../lib/v2/copy/notices';
import type { CheckRead } from '../../../../../lib/v2/pipeline/public';

vi.mock('server-only', () => ({}));
// The pages read the seat's theme from the session (F-292); a visitor here has none.
vi.mock('@/lib/v2/account/session-theme', () => ({
  sessionTheme: async () => null,
  sessionSeat: async () => ({ theme: null, zone: null }),
}));

const readAudit = vi.fn<(id: string) => Promise<CheckRead | null>>();
const checkPageRows = vi.fn<(id: string) => Promise<Record<string, unknown>[]>>(async () => []);
vi.mock('../../_lib/access', () => ({
  readAudit: (id: string) => readAudit(id),
  isReadableAudit: async () => true,
  // The site's later checks, where the fix page finds a re-check after a mark (journey 6c): none here.
  siteCheckRows: async () => [],
  checkPageRows: (id: string) => checkPageRows(id),
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => {} }),
}));

const { default: AuditFixPage } = await import('./page');

const d = fixture('bad-site');
const check = d.checks.find((c) => fixesAsOf(d, c).some((f) => f.packet !== null))!;
const fix = fixesAsOf(d, check).find((f) => f.packet !== null)!;

/** The route's element is the async `FixPage`, which a static render cannot await, so it is called. */
async function page(query: Record<string, string>) {
  const route = (await AuditFixPage({
    params: Promise.resolve({ id: check.id, fixId: fix.id }),
    searchParams: Promise.resolve(query),
  })) as ReactElement<object, (props: object) => Promise<ReactElement>>;
  return renderToStaticMarkup(await route.type(route.props));
}

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  readAudit.mockResolvedValue({
    state: 'ready',
    checkId: check.id,
    host: 'example-outfitter.com',
    kept: true,
    plan: 'pro',
    dataset: d,
    map: null,
  } as unknown as CheckRead);
});
afterEach(() => vi.unstubAllEnvs());

describe('/audit/[id]/fix/[fixId], after the email form', () => {
  it('says what the form did', async () => {
    expect(await page({ notice: 'email_requested' })).toContain('data-v2-notice="email_requested"');
  });

  it('says nothing with no notice, or with one that is not ours', async () => {
    expect(await page({})).not.toContain('data-v2-notice');
    expect(await page({ notice: 'nonsense' })).not.toContain('data-v2-notice');
  });

  it('leaves out a retry time, which it has no account time zone to say', async () => {
    const markup = await page({ notice: 'rate_limited', next: '2026-11-24T10:00:00.000Z' });
    expect(markup).toContain('data-v2-notice="rate_limited"');
    expect(markup).toContain(NOTICE_LINES.rate_limited(null));
    expect(markup).not.toContain('Ask again from');
  });
});

describe('/audit/[id]/fix/[fixId], after a re-check later than the audit (issue #617)', () => {
  it('the proof card says the result the status line says, and reads the re-check’s pages', async () => {
    const RECHECK = 'c0000000-0000-4000-8000-0000000000e2';
    const read = await readAudit(check.id);
    readAudit.mockResolvedValue({
      ...read,
      dataset: {
        ...d,
        fixes: d.fixes.map((f) => (f.id === fix.id ? { ...f, status: 'reopened' } : f)),
        fix_events: [
          ...d.fix_events.filter((e) => e.fix_id !== fix.id),
          {
            id: 'b0000000-0000-4000-8000-0000000000d1',
            fix_id: fix.id,
            kind: 'reopened',
            check_id: RECHECK,
            at: '2026-12-27T23:43:10Z',
          },
        ],
      },
    } as unknown as CheckRead);
    const markup = await page({});
    expect(markup).toContain('Still open: the re-check of 27 Dec, 23:43 UTC found it again.');
    expect(markup).toContain('Not fixed yet: the re-check of 27 Dec, 23:43 UTC found it again.');
    expect(markup).not.toContain('Nothing is proven yet');
    expect(markup).not.toContain('Shown after the retest');
    expect(checkPageRows).toHaveBeenCalledWith(RECHECK);
  });
});
