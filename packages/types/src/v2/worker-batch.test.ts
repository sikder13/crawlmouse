import { describe, expect, it } from 'vitest';
import { FrontendMarkerSchema } from './enums.js';
import { BatchResultSchema, StackSignalsSchema, type CrawlBatchResult } from './worker-batch.js';

const CHECK = '00000000-0000-4000-8000-0000000000c4';

const page = {
  check_id: CHECK,
  url: 'https://a.test/',
  outcome: 'fetched',
  response: 'served',
  evidence_class: 'simulated',
  identity_sent: 'Crawlmouse/2.0',
  source_ip_class: 'fly_egress',
  limitations: [],
  fetched_at: '2026-11-05T10:00:00Z',
  request_headers: [],
  status_code: 200,
  final_url: 'https://a.test/',
  headers: [],
  byte_count: 100,
  word_count: 10,
  raw_text: 'hello',
  canonical_url: null,
  links_out: 0,
  redirect: { hops: [], loop: false },
  canonical_declared: null,
  hreflang: null,
  content_simhash: null,
  is_html: true,
  links_read: true,
  robots_search: [{ ua: 'Googlebot', verdict: 'allowed' }],
  title: { text: 't', chars: 1, cut: false },
  meta_description: null,
  fly_region: null,
  request_signing: 'unsigned',
  signature_verified: 'not_observable',
  worker_release: 'unreleased',
  timing: { dns_ms: null, connect_ms: null, ttfb_ms: 5, total_ms: 9 },
  content_features: null,
  stack_signals: { cms: 'custom', detected_from: 'HTML and response headers' },
  main_text_chars: 120,
  noindex: false,
};

const robots = {
  origin: 'https://a.test',
  identity_sent: 'Crawlmouse/2.0',
  state: 'rules',
  why: null,
  status: 200,
  final_url: 'https://a.test/robots.txt',
  fetched_at: '2026-11-05T10:00:00Z',
  from_cache: false,
  crawl_delay_s: null,
  body_excerpt: 'User-agent: *',
  body: 'User-agent: *',
  body_complete: true,
};

const crawl = {
  batch_id: `${CHECK}:0`,
  check_id: CHECK,
  site_id: '00000000-0000-4000-8000-0000000000a4',
  started_at: '2026-11-05T10:00:00Z',
  finished_at: '2026-11-05T10:00:05Z',
  requests: 2,
  bytes: 200,
  coverage: { urls_requested: 1, urls_complete: 1 },
  partial: null,
  findings: [{ kind: 'budget_spent', budget: 'requests' }],
  robots: [robots],
  declarations: [],
  kind: 'crawl',
  pages: [page],
  link_edges: [],
  discovered_urls: [],
} as const;

/** A copy of the valid result with one unnamed field added to the object `at` returns. */
function withExtra(at: (r: CrawlBatchResult) => object): unknown {
  const r = BatchResultSchema.parse(structuredClone(crawl)) as CrawlBatchResult;
  Object.assign(at(r), { not_in_the_contract: 1 });
  return r;
}

describe('BatchResultSchema', () => {
  it('parses a crawl result built to the contract', () => {
    expect(BatchResultSchema.safeParse(crawl).success).toBe(true);
  });

  it.each([
    ['the result', (r: CrawlBatchResult) => r],
    ['its coverage', (r: CrawlBatchResult) => r.coverage],
    ['a crawl row', (r: CrawlBatchResult) => r.pages[0]!],
    ['a finding', (r: CrawlBatchResult) => r.findings[0]!],
    ['a robots reading', (r: CrawlBatchResult) => r.robots[0]!],
  ])('refuses a field the contract does not name on %s', (_, at) => {
    expect(BatchResultSchema.safeParse(withExtra(at)).success).toBe(false);
  });

  it('takes external links when the worker sends them, and a result without them', () => {
    const parses = (external_links: unknown) =>
      BatchResultSchema.safeParse({ ...crawl, external_links }).success;
    expect(parses(undefined)).toBe(true);
    expect(parses({ links: [], not_kept: 0 })).toBe(true);
    expect(parses({ links: [{ url: 'https://b.test/', pages: [0] }], not_kept: 2 })).toBe(true);
    // A link no page carries, a target that is not a web URL, and a field the contract does not name.
    expect(parses({ links: [{ url: 'https://b.test/', pages: [] }], not_kept: 0 })).toBe(false);
    expect(parses({ links: [{ url: 'mailto:a@b.test', pages: [0] }], not_kept: 0 })).toBe(false);
    expect(parses({ links: [], not_kept: 0, more: 1 })).toBe(false);
  });

  it('parses a result with the pace of each site, and one from a worker that sends none (E-3)', () => {
    const pace = {
      site: 'a.test',
      requests: 2,
      gap_ms_first: 500,
      gap_ms_min: 450,
      gap_ms_max: 1000,
      gap_ms_last: 1000,
      slowdowns: 1,
    };
    const parses = (pacing: unknown) => BatchResultSchema.safeParse({ ...crawl, pacing }).success;
    expect([parses([pace]), parses([]), parses(undefined)]).toEqual([true, true, true]);
    expect(parses([{ ...pace, not_in_the_contract: 1 }])).toBe(false);
    expect(parses([{ ...pace, gap_ms_min: -1 }])).toBe(false);
  });

  it('refuses a result of neither kind', () => {
    expect(BatchResultSchema.safeParse({ ...crawl, kind: 'render' }).success).toBe(false);
  });

  it('reads a batch number without leading zeros, so two ids cannot share one', () => {
    const id = (n: string) =>
      BatchResultSchema.safeParse({ ...crawl, batch_id: `${CHECK}:${n}` }).success;
    expect([id('0'), id('7'), id('10')]).toEqual([true, true, true]);
    expect([id('01'), id('007'), id('')]).toEqual([false, false, false]);
  });
});

describe('StackSignalsSchema', () => {
  const signals = { cms: 'shopify', detected_from: 'HTML and response headers' } as const;
  const markers = (frontend_markers: unknown) =>
    StackSignalsSchema.safeParse({ ...signals, frontend_markers }).success;

  it('parses the shape stored before front-end markers were recorded', () => {
    expect(StackSignalsSchema.safeParse(signals).success).toBe(true);
  });

  it('parses no markers, one, and all seven in the enum order', () => {
    expect(markers([])).toBe(true);
    expect(markers(['hydrogen_powered_by_header'])).toBe(true);
    expect(markers([...FrontendMarkerSchema.options])).toBe(true);
    expect(FrontendMarkerSchema.options).toEqual([
      'next_static_path',
      'next_data_script',
      'shopify_theme_object',
      'shopify_section_class',
      'hydrogen_powered_by_header',
      'wp_content_path',
      'webflow_site_attribute',
    ]);
  });

  it('refuses a marker outside the closed list, whatever its spelling', () => {
    for (const m of [
      'nuxt_data_script',
      'Next_Static_Path',
      'next_static_path ',
      '/_next/static/',
      '',
    ])
      expect(markers([m]), m).toBe(false);
    expect(markers('next_static_path')).toBe(false);
    expect(markers(null)).toBe(false);
  });

  it('refuses more markers than the list holds', () => {
    expect(markers([...FrontendMarkerSchema.options, 'next_static_path'])).toBe(false);
  });
});
