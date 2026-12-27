import type { ReactElement } from 'react';
import { DeferredCancel } from '../../../audit/[id]/_crawl/DeferredCancel';
import { stoppedOf } from '../../../audit/[id]/_lib/CheckPage';
import { StoppedCrawl } from '../../../../components/v2/screens/crawl/StoppedCrawl';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { crawlCrumb } from '../../../../lib/v2/view/crawl';

/**
 * A check that is not running and has no result, drawn as /audit/[id] draws it (CheckPage's
 * `stoppedOf`): paused part-way, failed, and expired. A fixed "now", so the images do not move.
 */
const ID = '00000000-0000-4000-8000-0000000000a1';
const NOW = Date.parse('2026-12-09T17:00:00Z');

const paused: Extract<CheckRead, { state: 'waiting' }> = {
  state: 'waiting',
  checkId: ID,
  host: 'shop.example',
  status: 'deferred',
  queuedAt: '2026-12-09T16:40:00Z',
  startedAt: '2026-12-09T16:41:00Z',
  progress: {
    pages_crawled: 128,
    links_found: 412,
    jobs: {
      crawl: { state: 'now', done: 128, total: 214, eta_at: null },
      crawler_tests: { state: 'next', done: 0, total: null, eta_at: null },
      render: { state: 'next', done: 0, total: null, eta_at: null },
    },
  } as never,
  deferredUntil: '2026-12-09T17:40:00Z',
  kept: false,
} as Extract<CheckRead, { state: 'waiting' }>;

// 'stalled' reads nothing of robots.txt, so the read carries no robots record.
const failed = {
  state: 'failed',
  checkId: ID,
  host: 'shop.example',
  failedAt: '2026-12-09T16:52:00Z',
  reason: 'stalled',
  kept: false,
  backoff: false,
  answered: [],
} as unknown as Extract<CheckRead, { state: 'failed' }>;

// Anonymous results are kept 24 hours: expires_at is a day after the crawl finished.
const expired = {
  state: 'expired',
  checkId: ID,
  host: 'shop.example',
  expiredAt: '2026-12-09T14:05:00Z',
  finishedAt: '2026-12-08T14:05:00Z',
  kept: false,
} as unknown as Extract<CheckRead, { state: 'expired' }>;

export type StoppedPreviewKind = 'paused' | 'failed' | 'cancelled-pro' | 'expired';

export function StoppedPreview({ kind }: { kind: StoppedPreviewKind }): ReactElement {
  if (kind === 'cancelled-pro') {
    return (
      <StoppedCrawl
        view={stoppedOf({ ...failed, reason: 'canceled', cancelled: true, kept: true }, NOW)}
        signedIn
        crumb={crawlCrumb('pro')}
      />
    );
  }
  const read = kind === 'paused' ? paused : kind === 'failed' ? failed : expired;
  return (
    <StoppedCrawl
      view={stoppedOf(read, NOW)}
      cancel={kind === 'paused' ? <DeferredCancel checkId={ID} /> : undefined}
    />
  );
}
