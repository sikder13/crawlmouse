/**
 * The overview page hands the reader's zone to what it draws (#653): the running and the stopped
 * audit print every time in the zone of the reader's account, and in UTC for a reader signed out.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrawlReader } from '@/lib/v2/account/crawl-crumb';
import type { CheckRead } from '@/lib/v2/pipeline/public';

const mocks = vi.hoisted(() => ({
  readAudit: vi.fn<() => Promise<CheckRead | null>>(),
  sessionCrawlReader: vi.fn<() => Promise<CrawlReader>>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock('../_lib/access', () => ({ readAudit: mocks.readAudit }));
vi.mock('@/lib/v2/account/session-theme', () => ({ sessionTheme: async () => null }));
vi.mock('@/lib/v2/account/crawl-crumb', () => ({ sessionCrawlReader: mocks.sessionCrawlReader }));

import AuditOverviewPage from './page';

const ID = '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11';
const base = { checkId: ID, host: 'shop.example', kept: false };
const next = { state: 'next', done: 0, total: null, eta_at: null, latest_at: null };
const running = {
  ...base,
  state: 'waiting',
  status: 'running',
  queuedAt: '2026-12-02T15:30:00.000Z',
  startedAt: '2026-12-02T15:31:05.000Z',
  deferredUntil: null,
  progress: {
    pages_crawled: 21,
    links_found: 40,
    steps: [],
    jobs: {
      crawl: {
        state: 'now',
        done: 21,
        total: 38,
        eta_at: '2026-12-02T15:42:10.000Z',
        latest_at: '2026-12-02T15:58:00.000Z',
      },
      crawler_tests: next,
      render: next,
    },
  },
} as unknown as CheckRead;
const failed = {
  ...base,
  state: 'failed',
  failedAt: '2026-12-02T15:40:00.000Z',
  reason: 'stalled',
  backoff: false,
  robots: null,
  answered: [],
} as unknown as CheckRead;

const FREE = { label: 'Free audit', href: '/' };
async function times(read: CheckRead, zone: string | null) {
  mocks.readAudit.mockResolvedValue(read);
  mocks.sessionCrawlReader.mockResolvedValue({ crumb: FREE, zone });
  const node = await AuditOverviewPage({ params: Promise.resolve({ id: ID }) });
  const text = renderToStaticMarkup(node as ReactElement).replace(/<[^>]+>/g, ' ');
  return text.match(/(?<!\d)\d{2}:\d{2}(?: [A-Z]{3})?/g);
}

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('the overview page’s times', () => {
  it('are in the account’s zone for a signed-in reader, running and stopped', async () => {
    const zone = 'America/Indiana/Indianapolis';
    expect(await times(running, zone)).toEqual(['10:31 EST', '10:40 EST', '10:50 EST']);
    expect(await times(failed, zone)).toEqual(['10:40 EST']);
  });

  it('are in UTC for a reader signed out', async () => {
    expect(await times(running, null)).toEqual(['15:31 UTC', '15:40 UTC', '15:50 UTC']);
    expect(await times(failed, null)).toEqual(['15:40 UTC']);
  });

  it('are asked for once, with the breadcrumb', async () => {
    await times(running, null);
    expect(mocks.sessionCrawlReader).toHaveBeenCalledTimes(1);
  });
});
