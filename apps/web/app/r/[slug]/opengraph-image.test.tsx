/**
 * The shared report's OG card (CC-29 D6). With V2_CHECKS_PUBLIC on, a live v2 report draws the v2
 * card from its snapshot: host, both grades, the headline. Every other row draws what it drew
 * before: v1's grade card, or the placeholder for a report that is gone.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicReportRow } from '@/lib/reports';
import { fixture } from '@/lib/v2/fixtures';
import { buildPublicSnapshot } from '@/lib/v2/reports/build-snapshot';
import { FIRST_AUDIT } from '@/lib/v2/view/segment/test-helpers';

const store = vi.hoisted(() => ({ row: null as unknown }));
// S-13: these tests are about a link with no expiry or revocation set, so its control reads 'none'.
vi.mock('@/lib/v2/reports/share-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/v2/reports/share-control')>()),
  supabaseShareControlStore: () => ({
    read: async () => ({ state: 'none' }),
    write: async () => {},
  }),
}));

vi.mock('@/lib/reports', () => ({ getPublicReport: async () => store.row }));
vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(
      public element: ReactElement,
      public options: { headers?: Record<string, string> },
    ) {}
  },
}));

const { default: Image } = await import('./opengraph-image');

const MINTED = '2026-11-12T18:00:00.000Z';
const v2 = buildPublicSnapshot(fixture('bad-site'), FIRST_AUDIT['bad-site'], MINTED);

const row = (extra: Partial<PublicReportRow>): PublicReportRow => ({
  domain: 'example-outfitter.com',
  grade: null,
  score: null,
  cms_detected: null,
  orphan_count: null,
  avg_depth: null,
  takedown_requested_at: null,
  created_at: MINTED,
  claimed_at: null,
  listed: false,
  indexable: false,
  hidden_at: null,
  white_label: null,
  ...extra,
});

async function response() {
  return (await Image({ params: Promise.resolve({ slug: 'abc123' }) })) as unknown as {
    element: ReactElement;
    options: { headers?: Record<string, string> };
  };
}
async function drawn(): Promise<string> {
  return renderToStaticMarkup((await response()).element);
}

beforeEach(() => vi.stubEnv('V2_CHECKS_PUBLIC', '1'));
afterEach(() => vi.unstubAllEnvs());

describe('/r/<slug>/opengraph-image', () => {
  it('draws a live v2 report from its snapshot: host, both grades, the headline', async () => {
    store.row = row({ report_snapshot: v2 as unknown as PublicReportRow['report_snapshot'] });
    const card = await drawn();
    expect(card).toContain('example-outfitter.com');
    expect(card).toContain('Technical SEO');
    expect(card).toContain('AI readability');
    expect(card).toContain('>B<');
    expect(card).toContain('41 / 100');
    expect(card).toContain(v2.headline);
    expect(card).toContain('#9B2613');
  });

  it('with the flag off, a v2 report is the placeholder', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    store.row = row({ report_snapshot: v2 as unknown as PublicReportRow['report_snapshot'] });
    expect(await drawn()).toBe('<div style="font-size:48px">Crawlmouse</div>');
  });

  it('a hidden v2 report is the placeholder', async () => {
    store.row = row({
      report_snapshot: v2 as unknown as PublicReportRow['report_snapshot'],
      hidden_at: MINTED,
    });
    expect(await drawn()).toBe('<div style="font-size:48px">Crawlmouse</div>');
  });

  it('a v1 report draws v1’s grade card, flag on or off', async () => {
    store.row = row({ grade: 'B', score: 79, claimed_at: MINTED });
    const on = await drawn();
    expect(on).toContain('79 / 100');
    expect(on).not.toContain('AI readability');
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect(await drawn()).toBe(on);
  });

  it('a taken-down v2 report is the placeholder', async () => {
    store.row = row({
      report_snapshot: v2 as unknown as PublicReportRow['report_snapshot'],
      takedown_requested_at: MINTED,
    });
    expect(await drawn()).toBe('<div style="font-size:48px">Crawlmouse</div>');
  });
});

describe('how long a card may be cached (F-241)', () => {
  it('replaces the year-long immutable default on every card: v2, v1 and the placeholder', async () => {
    const want = 'public, max-age=0, s-maxage=300, no-transform';
    for (const r of [
      row({ report_snapshot: v2 as unknown as PublicReportRow['report_snapshot'] }),
      row({ grade: 'B', score: 79, claimed_at: MINTED }),
      row({ hidden_at: MINTED }),
    ]) {
      store.row = r;
      expect((await response()).options.headers?.['cache-control']).toBe(want);
    }
  });

  it('is rendered per request, with no route cache for a takedown to miss', async () => {
    const mod = await import('./opengraph-image');
    expect(mod.dynamic).toBe('force-dynamic');
    expect('revalidate' in mod).toBe(false);
  });
});
