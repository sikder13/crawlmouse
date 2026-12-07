/**
 * buildCheck on the recorded built-site fixture (fixtures/v2/build): the golden output byte for byte,
 * what it refuses, and each planted defect, asserted from the site's own constants rather than from
 * expected.json, so the golden file cannot vouch for itself.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AccessTestSchema,
  ChangeSchema,
  CheckSchema,
  crawlerRegistryVersion,
  FixEventSchema,
  FixSchema,
  FrontendMarkerSchema,
  LinkEdgeSchema,
  MeasurementLineageSchema,
  PageResultSchema,
  type AccessBatchResult,
  type BatchResult,
  type CrawlBatchResult,
  type FrontendMarker,
} from '@crawlmouse/types/v2';
import {
  CANONICAL_PAGE,
  CANONICAL_TARGET,
  CLIENT_RENDERED,
  DEEP,
  EDGE_REFUSED,
  HREFLANG_ALT,
  HREFLANG_PAGE,
  ORPHAN,
  PAGINATION_SECOND,
  REDIRECT_FROM,
  REDIRECT_TO,
  ROBOTS_BLOCKED,
  THIN,
} from '../../../fixtures/v2/build/site/site.js';
import {
  HOST,
  readRecorded,
  recordedBuild,
  recordedInput,
} from '../../../fixtures/v2/build/recorded.js';
import { CRAWLER_REGISTRY_V2 } from '../crawler-registry.js';
import { fingerprintOf } from '../detectors/fingerprint.js';
import { EMPTY_ROOT_MAX_RENDERS, emptyRoot } from '../render/empty-root.js';
import { renderable } from '../render/sample.js';
import { assemble } from './assemble.js';
import { renderCandidates, sample } from './plan.js';
import { readBatches } from './batches.js';
import { buildCheck, buildCheckWithStatus, serialiseBuilt } from './build.js';
import { registryVersion } from './lineage.js';
import { SUMMARY_BYTES } from './summaries.js';
import { stackOf } from './record.js';
import type { BuildInput } from './types.js';

const EXPECTED = new URL('../../../fixtures/v2/build/expected.json', import.meta.url);
const at = (path: string) => (path === '/' ? HOST : `${HOST}${path}`);
const built = buildCheck(recordedBuild());
const page = (path: string) => built.page_results.find((p) => p.url === at(path))!;
const fixesOf = (type: string) => built.fixes.filter((f) => f.type === type);
const structure = (type: string, path: string) =>
  built.grades.inputs.seo.detections.find((d) => d.type === type && d.key.endsWith(`:${at(path)}`));

describe('buildCheck on the recorded site', () => {
  it('gives exactly expected.json', () => {
    expect(serialiseBuilt(built)).toBe(readFileSync(EXPECTED, 'utf8'));
  });

  it('gives the same bytes twice', () => {
    expect(serialiseBuilt(buildCheck(recordedBuild()))).toBe(
      serialiseBuilt(buildCheck(recordedBuild())),
    );
  });

  it('gives the same bytes whatever order the batches arrive in, and with a retried batch twice', () => {
    const input = recordedBuild();
    const shuffled = { ...input, batches: [...input.batches].reverse().concat(input.batches[0]!) };
    expect(serialiseBuilt(buildCheck(shuffled))).toBe(serialiseBuilt(built));
  });

  it('returns rows every contract schema accepts', () => {
    const golden = JSON.parse(readFileSync(EXPECTED, 'utf8')) as typeof built;
    expect(CheckSchema.safeParse(golden.check).success).toBe(true);
    for (const [schema, rows] of [
      [PageResultSchema, golden.page_results],
      [LinkEdgeSchema, golden.link_edges],
      [AccessTestSchema, golden.access_tests],
      [FixSchema, golden.fixes],
      [FixEventSchema, golden.fix_events],
      [ChangeSchema, golden.changes],
    ] as const) {
      for (const r of rows) expect(schema.safeParse(r).success).toBe(true);
    }
    // A site's first check writes fixes and changes; fix events come from later checks (below).
    expect(
      [
        golden.page_results,
        golden.link_edges,
        golden.access_tests,
        golden.fixes,
        golden.changes,
      ].every((r) => r.length > 0),
    ).toBe(true);
    expect(golden.fix_events).toEqual([]);
    expect(MeasurementLineageSchema.safeParse(golden.lineages.grading).success).toBe(true);
    expect(MeasurementLineageSchema.safeParse(golden.lineages.fetching).success).toBe(true);
    expect(golden.usage_event).toBeNull();
  });

  it(`keeps each phase summary under ${SUMMARY_BYTES} bytes`, () => {
    expect(built.summaries.map((s) => s.phase)).toEqual([
      'robots_and_sitemap',
      'homepage',
      'crawl',
      'crawler_tests',
      'without_js',
      'grading',
    ]);
    for (const s of built.summaries)
      expect(Buffer.byteLength(JSON.stringify(s))).toBeLessThan(SUMMARY_BYTES);
  });
});

describe('the planted defects', () => {
  it('an orphan: in the sitemap, linked from nowhere, with a parent from v1', () => {
    expect(built.link_edges.some((e) => e.to_url === at(ORPHAN))).toBe(false);
    expect(page(ORPHAN)).toMatchObject({
      is_orphan: true,
      found_via: 'sitemap',
      depth: null,
      links_in: 0,
    });
    const parent = page(ORPHAN).suggested_parent_url!;
    expect(built.page_results.some((p) => p.url === parent && p.kind === 'content')).toBe(true);
    expect(fixesOf('orphan_pages').map((f) => f.affected_pages)).toEqual([1]);
  });

  it('a page four clicks deep: its depth is its place on the only path to it', () => {
    // site.ts CHAIN: the homepage links the first post, and each links the next; DEEP is the fourth.
    expect(page(DEEP).depth).toBe(4);
    expect(structure('deep_pages', DEEP)?.state).toBe('detected');
  });

  it('a redirect chain of two hops, on the URL that redirects', () => {
    expect(page(REDIRECT_FROM).redirect!.hops).toHaveLength(2);
    expect(page(REDIRECT_FROM).final_url).toBe(at(REDIRECT_TO));
    expect(structure('redirect_chain', REDIRECT_FROM)?.state).toBe('detected');
    expect(fixesOf('redirect_chain')).toHaveLength(1);
  });

  it('a canonical to a page that answers 404', () => {
    expect(page(CANONICAL_TARGET).status_code).toBe(404);
    const d = structure('canonical_mismatch', CANONICAL_PAGE)!;
    expect(d.state).toBe('detected');
    expect(built.grades.inputs.seo.detections).toContainEqual(
      expect.objectContaining({ key: d.key }),
    );
    expect(fixesOf('canonical_mismatch')).toHaveLength(1);
  });

  it('an hreflang alternate that does not annotate back', () => {
    expect(page(HREFLANG_PAGE).hreflang!.links.map((l) => l.hreflang)).toContain('fr');
    expect(page(HREFLANG_ALT).hreflang!.links.map((l) => l.hreflang)).toEqual(['fr']);
    expect(structure('hreflang_gap', HREFLANG_PAGE)?.state).toBe('detected');
    expect(fixesOf('hreflang_gap')).toHaveLength(1);
  });

  it('a second page of a list that repeats the first', () => {
    expect(page(PAGINATION_SECOND).kind).toBe('pagination');
    expect(fixesOf('duplicate_pagination').map((f) => f.template_key)).toEqual([
      '/collections/{slug}',
    ]);
  });

  it('a crawler robots.txt blocks: detected as the site chose it, so it opens no fix', () => {
    expect(built.check.crawlers.find((c) => c.ua === ROBOTS_BLOCKED)).toMatchObject({
      verdict: 'disallowed_by_robots',
      cause: 'robots_txt_disallow',
    });
    expect(fixesOf('robots_txt_blocks_crawler')).toEqual([]);
  });

  it('a crawler the edge refuses while others are served: a fix naming it', () => {
    expect(built.check.crawlers.find((c) => c.ua === EDGE_REFUSED)!.verdict).toBe(
      'blocked_by_ua_rule',
    );
    expect(fixesOf('edge_rule_blocks_crawler').map((f) => f.crawler_uas)).toEqual([[EDGE_REFUSED]]);
  });

  it('a thin page, left out of the graded population and counted as excluded', () => {
    expect(page(THIN).kind).toBe('thin');
    expect(built.check.coverage!.excluded).toContainEqual(
      expect.objectContaining({ kind: 'thin' }),
    );
  });

  it('a client-rendered template: read as an app shell, and (found by this fixture) classified thin, so not graded; not rendered here, as the recording leaves the empty-root phase off', () => {
    const rows = readRecorded('batches').flatMap((b) => (b.kind === 'crawl' ? b.pages : []));
    for (const path of CLIENT_RENDERED) {
      expect(rows.find((r) => r.url === at(path))!.content_features!.client_rendered).toBe(true);
      expect(page(path).kind).toBe('thin');
      expect(page(path).without_js).toBeNull();
    }
  });

  it('the client-rendered template is present all the same: its record is indeterminate, not_rendered', () => {
    const fingerprint = fingerprintOf('shell:/guides/{slug}');
    expect(built.diff_inputs.indeterminate).toContain(fingerprint);
    expect(built.fixes.map((f) => f.fingerprint)).not.toContain(fingerprint);
  });

  it("offers the client-rendered pages to the render step: the graded phase's renderable bars them, the empty-root phase takes them", () => {
    const input = recordedBuild();
    const a = assemble(
      input,
      readBatches(input.batches, input.check, input.lineage.worker_release),
    );
    const s = sample(a);
    const plan = renderCandidates(a, [...s.stage1, ...s.stage2], [], new Map());
    for (const path of CLIENT_RENDERED) {
      const c = plan.candidates.find((x) => x.url === at(path));
      expect(c, path).toMatchObject({ kind: 'thin', status_code: 200, is_html: true });
      // render/sample.ts: a graded-phase candidate must be a content page.
      expect(renderable(c!)).toBe(false);
      const e = plan.emptyRootCandidates.find((x) => x.url === at(path));
      expect(emptyRoot(e!), path).toBe(true);
    }
    expect(plan.maxEmptyRootRenders).toBe(EMPTY_ROOT_MAX_RENDERS);
  });

  it('stage 2 of the sample, because a scored crawler is refused on the blog only', () => {
    const access = readRecorded('batches').filter((b) => b.kind === 'access');
    expect(access).toHaveLength(2);
    expect(built.check.coverage!.pages_sampled).toBeGreaterThan(25);
  });
});

/** The recorded input with one change. */
const edited = (edit: (i: BuildInput) => void): BuildInput => {
  const input = structuredClone(recordedBuild());
  edit(input);
  return input;
};
const crawlOf = (i: BuildInput) =>
  i.batches.filter((b) => (b as BatchResult).kind === 'crawl') as CrawlBatchResult[];
const accessOf = (i: BuildInput) =>
  i.batches.filter((b) => (b as BatchResult).kind === 'access') as AccessBatchResult[];

describe('what buildCheck refuses', () => {
  it('a check graded with another grade version', () => {
    expect(() => buildCheck(edited((i) => (i.check.grade_version = '1.9.0')))).toThrow(
      /grades 2\.0\.0/,
    );
  });

  it("another check's batch", () => {
    expect(() =>
      buildCheck(edited((i) => (i.check.id = 'b0000000-0000-4000-8000-0000000000c9'))),
    ).toThrow(/belongs to check/);
  });

  it('one batch id with two different results', () => {
    expect(() =>
      buildCheck(
        edited((i) => {
          const twin = structuredClone(crawlOf(i)[0]!);
          twin.requests += 1;
          i.batches = [...i.batches, twin];
        }),
      ),
    ).toThrow(/arrived twice with different results/);
  });

  it('a URL crawled in two batches', () => {
    expect(() =>
      buildCheck(
        edited((i) => {
          const [a, b] = crawlOf(i);
          b!.pages.push(structuredClone(a!.pages[0]!));
        }),
      ),
    ).toThrow(/crawled in two batches/);
  });

  it('batches from a worker build the lineage does not name', () => {
    expect(() => buildCheck(edited((i) => (i.lineage.worker_release = 'abcdef012345')))).toThrow(
      /the fetching lineage names one release/,
    );
  });

  it('an access test of a page the sample does not hold', () => {
    const unsampled = built.page_results.find((p) => !p.sampled && p.status_code === 200)!;
    expect(() =>
      buildCheck(
        edited((i) => {
          const row = structuredClone(accessOf(i)[0]!.access_tests[0]!);
          accessOf(i)[0]!.access_tests.push({
            ...row,
            id: 'e0000000-0000-4000-8000-999999999999',
            page_url: unsampled.url,
            template_key: unsampled.template_key,
          });
        }),
      ),
    ).toThrow(/the sample does not hold/);
  });

  it('a render of a page the sample does not hold', () => {
    const unsampled = built.page_results.find((p) => !p.sampled)!;
    expect(() => buildCheck(edited((i) => (i.render!.pages[0]!.url = unsampled.url)))).toThrow(
      /a render of .* which neither the sample nor the empty-root picks hold/,
    );
  });

  it('a row the contract refuses, naming the collection, the row and the field', () => {
    expect(() => buildCheck(edited((i) => (i.check.expires_at = 'tomorrow')))).toThrow(
      /check\[0\] is not a valid row: expires_at/,
    );
  });
});

describe('lineage and usage', () => {
  it("names the registry the access detectors read, by CC-06b's own hash", async () => {
    const { grading } = built.lineages;
    expect(grading.crawler_registry_version).toBe(
      await crawlerRegistryVersion(CRAWLER_REGISTRY_V2),
    );
    expect(registryVersion(CRAWLER_REGISTRY_V2)).toBe(grading.crawler_registry_version);
    expect(grading).toMatchObject({ detector_ruleset_version: '2.0.0', population_version: null });
  });

  it("names no worker on the grading lineage, and the batches' release on the fetching one", () => {
    const { grading, fetching } = built.lineages;
    expect(grading.worker_release).toBeNull();
    expect(fetching.worker_release).toBe(recordedInput().lineage.worker_release);
    expect({ ...fetching, id: '', worker_release: null }).toEqual({ ...grading, id: '' });
    expect(fetching.id).not.toBe(grading.id);
  });

  it('meters a check a site keeps: delivered, billable, every request the batches made', () => {
    const account = 'b0000000-0000-4000-8000-0000000000e1';
    const kept = buildCheck(edited((i) => (i.site.account_id = account)));
    const requests = recordedBuild().batches.reduce(
      (n: number, b) => n + (b as BatchResult).requests,
      0,
    );
    expect(kept.usage_event).toMatchObject({
      account_id: account,
      kind: 'check_finished',
      check_id: recordedInput().check.id,
      result: 'delivered',
      billable: true,
      request_count: requests,
      occurred_at: recordedInput().check.finished_at,
    });
  });
});

describe('the next check of the site', () => {
  it('reads this check back through diff_inputs: a fix marked done and still detected reopens', () => {
    const orphan = built.fixes.find((f) => f.type === 'orphan_pages')!;
    const marked = {
      id: 'b0000000-0000-4000-8000-0000000000f1',
      fix_id: orphan.id,
      at: '2026-11-06T09:00:00Z',
      kind: 'marked_done' as const,
      by_seat_id: null,
    };
    const next = buildCheck(
      edited((i) => {
        i.check.id = 'b0000000-0000-4000-8000-0000000000c2';
        i.check.previous_check_id = built.check.id;
        i.check.trigger = 'fix_recheck';
        i.check.queued_at = '2026-11-06T10:00:00Z';
        i.check.started_at = '2026-11-06T10:00:02Z';
        i.check.finished_at = '2026-11-06T10:11:00Z';
        i.previous = { check: built.check, ...built.diff_inputs };
        i.fixes = built.fixes.map((f) =>
          f.id === orphan.id ? { ...f, status: 'marked_done' } : f,
        );
        i.events = [marked];
        // The same recorded rows, renamed to the second check.
        i.batches = JSON.parse(JSON.stringify(i.batches).replaceAll(built.check.id, i.check.id));
        i.render = JSON.parse(JSON.stringify(i.render));
      }),
    );
    expect(next.fix_events).toEqual([
      expect.objectContaining({ fix_id: orphan.id, kind: 'reopened', check_id: next.check.id }),
    ]);
    expect(next.fixes.find((f) => f.id === orphan.id)!.status).toBe('reopened');
  });
});

describe('the redirect conflict (found by the built fixture)', () => {
  it('with a link to the final URL of a redirect, the crawl requests it, and the orphan can no longer be proved', () => {
    // variant/: the same site with one more link, to REDIRECT_TO, so the crawl requests it as a page.
    // detectors/scope.ts then leaves the redirect's links filed under REDIRECT_TO, so the redirecting
    // row's links_out exceeds the links filed under it, and absences become unprovable. CC-17's
    // effects.ts assumes the opposite filing. Reported, not settled here.
    const variant = buildCheck({
      ...recordedInput(),
      batches: readRecorded('variant'),
      render: null,
    });
    const golden = buildCheck({
      ...recordedInput(),
      batches: readRecorded('batches').filter((b) => b.kind === 'crawl'),
      render: null,
    });
    const orphan = (b: typeof built) =>
      b.grades.inputs.seo.detections.find(
        (d) => d.type === 'orphan_pages' && d.key.endsWith(ORPHAN),
      )!;
    expect(orphan(golden)).toMatchObject({ state: 'detected' });
    expect(orphan(variant)).toMatchObject({
      state: 'indeterminate',
      reason: 'links_not_fully_recorded',
    });
  });
});

describe('what the built check holds, from its own rows', () => {
  it('counts the structure from the pages: deep pages and the mean depth over graded pages with one', () => {
    const graded = built.page_results.filter(
      (p) => p.kind === 'content' && p.status_code === 200 && p.is_html && p.depth !== null,
    );
    const s = built.check.structure!;
    expect(s.pages_deeper_than_3).toBe(graded.filter((p) => p.depth! > 3).length);
    expect(s.avg_click_depth).toBeCloseTo(
      graded.reduce((n, p) => n + p.depth!, 0) / graded.length,
      12,
    );
    expect(s.internal_links).toBe(built.link_edges.length);
    expect(s.orphan_pages).toBe(built.page_results.filter((p) => p.is_orphan).length);
  });

  it('dates the crawler tests by the last access batch, and counts the crawl in its summary', () => {
    const access = recordedBuild().batches.filter(
      (b) => (b as BatchResult).kind === 'access',
    ) as BatchResult[];
    const last = access.map((b) => Date.parse(b.finished_at)).sort((a, b) => b - a)[0]!;
    expect(Date.parse(built.check.tested_at!)).toBe(last);
    const crawl = built.summaries.find((s) => s.phase === 'crawl')!;
    expect(crawl).toMatchObject({
      links: built.link_edges.length,
      pages_crawled: built.page_results.length,
      pages_discovered: built.check.coverage!.pages_discovered,
    });
  });

  it('names no backend when detectCms recognised no CMS on the homepage', () => {
    const home = readRecorded('batches')
      .flatMap((b) => (b.kind === 'crawl' ? b.pages : []))
      .find((p) => p.url === HOST)!;
    expect(home.stack_signals!.cms).toBe('custom');
    expect(built.check.stack!.backend).toBeNull();
  });

  it('names the CMS the worker recognised as the backend, and no front end when no marker names one', () => {
    const lists: Array<FrontendMarker[] | undefined> = [
      undefined,
      [],
      ['wp_content_path', 'webflow_site_attribute'],
    ];
    for (const frontend_markers of lists) {
      expect(stackOf(homeWith({ cms: 'wordpress', frontend_markers }))).toEqual({
        frontend: null,
        backend: { cms: 'wordpress', detected_from: 'homepage HTML and response headers' },
        edge: null,
      });
    }
    expect(built.check.stack!.frontend).toBeNull();
  });

  it.each([
    [['next_static_path'], 'nextjs', 'Next.js', 'homepage asset paths under /_next/static/'],
    [['next_data_script'], 'nextjs', 'Next.js', 'homepage __NEXT_DATA__ script'],
    [
      ['next_static_path', 'next_data_script'],
      'nextjs',
      'Next.js',
      'homepage asset paths under /_next/static/ and __NEXT_DATA__ script',
    ],
    [['shopify_theme_object'], 'shopify_liquid', 'Shopify Liquid', 'homepage Shopify.theme script'],
    [
      ['shopify_section_class'],
      'shopify_liquid',
      'Shopify Liquid',
      'homepage shopify-section elements',
    ],
    [
      ['hydrogen_powered_by_header'],
      'shopify_hydrogen',
      'Shopify Hydrogen',
      'homepage powered-by response header',
    ],
  ] as const)('names the front end %j marks: %s', (markers, framework, name, detected_from) => {
    expect(stackOf(homeWith({ cms: 'shopify', frontend_markers: [...markers] })).frontend).toEqual({
      name,
      framework,
      version: null,
      router: null,
      detected_from,
    });
  });

  it('takes Hydrogen before Next.js before a Liquid theme, and names only the markers of the one taken', () => {
    const front = (frontend_markers: FrontendMarker[]) =>
      stackOf(homeWith({ cms: 'shopify', frontend_markers })).frontend;
    expect(front([...FrontendMarkerSchema.options])).toMatchObject({
      framework: 'shopify_hydrogen',
      detected_from: 'homepage powered-by response header',
    });
    expect(
      front([
        'next_static_path',
        'shopify_theme_object',
        'shopify_section_class',
        'wp_content_path',
      ]),
    ).toMatchObject({
      framework: 'nextjs',
      detected_from: 'homepage asset paths under /_next/static/',
    });
    expect(front(['shopify_section_class', 'hydrogen_powered_by_header'])).toMatchObject({
      framework: 'shopify_hydrogen',
    });
    expect(front(['next_data_script', 'shopify_theme_object'])).toMatchObject({
      framework: 'nextjs',
    });
  });

  it('reads the markers of the homepage row only, not those of another page', () => {
    const rows = new Map([
      [
        HOST,
        {
          stack_signals: {
            cms: 'wordpress',
            detected_from: 'HTML and response headers',
            frontend_markers: [],
          },
        },
      ],
      [
        `${HOST}/shop`,
        {
          stack_signals: {
            cms: 'shopify',
            detected_from: 'HTML and response headers',
            frontend_markers: ['next_data_script', 'shopify_theme_object'],
          },
        },
      ],
    ]) as unknown as Parameters<typeof stackOf>[0]['rows'];
    expect(stackOf({ rows, homepage_url: HOST, access_tests: [] }).frontend).toBeNull();
    // and the same markers on the homepage row name the front end
    const home = new Map([[HOST, rows.get(`${HOST}/shop`)!]]);
    expect(stackOf({ rows: home, homepage_url: HOST, access_tests: [] }).frontend?.framework).toBe(
      'nextjs',
    );
  });

  it('names no front end when the homepage was not read', () => {
    const rows = new Map([[HOST, { stack_signals: null }]]) as unknown as Parameters<
      typeof stackOf
    >[0]['rows'];
    expect(stackOf({ rows, homepage_url: HOST, access_tests: [] }).frontend).toBeNull();
    expect(stackOf({ rows: new Map(), homepage_url: HOST, access_tests: [] }).frontend).toBeNull();
  });

  it("writes the packet's first body for the front end the homepage's markers name", () => {
    const marked = buildCheck(
      edited((i) => {
        const home = crawlOf(i)
          .flatMap((b) => b.pages)
          .find((p) => p.url === HOST)!;
        home.stack_signals = { ...home.stack_signals!, frontend_markers: ['next_data_script'] };
      }),
    );
    expect(marked.check.stack!.frontend!.framework).toBe('nextjs');
    const withNext = marked.fixes.filter((f) => f.packet?.frameworks.includes('nextjs'));
    expect(withNext.length).toBeGreaterThan(0);
    for (const f of withNext) expect(f.packet!.framework, f.type).toBe('nextjs');
    // The recorded check, with no marker, writes the generic body first for the same fixes.
    const before = built.fixes.filter((f) => withNext.some((n) => n.fingerprint === f.fingerprint));
    expect(before.map((f) => f.packet!.framework)).toEqual(withNext.map(() => 'generic'));
  });
});

/** The rows of a homepage that read as `signals`, for stackOf. */
const homeWith = (signals: {
  cms: 'wordpress' | 'shopify';
  frontend_markers: FrontendMarker[] | undefined;
}): Parameters<typeof stackOf>[0] => ({
  rows: new Map([
    [HOST, { stack_signals: { ...signals, detected_from: 'HTML and response headers' } }],
  ]) as unknown as Parameters<typeof stackOf>[0]['rows'],
  homepage_url: HOST,
  access_tests: [],
});

describe('a check the pipeline did not finish', () => {
  it('is partial, and tells the detectors the crawl was cut, when the crawl planner still has URLs', () => {
    const input = recordedBuild();
    const first = readBatches([crawlOf(input)[0]!], input.check, input.lineage.worker_release);
    expect(assemble({ ...input, render: null }, first).status).toEqual({
      status: 'partial',
      reasons: [],
      crawl_partial: true,
      unfinished: ['crawl'],
      jobs: { crawl: false, crawler_tests: true },
    });
    const whole = readBatches(crawlOf(input), input.check, input.lineage.worker_release);
    expect(assemble({ ...input, render: null }, whole).status.unfinished).toEqual([]);
  });

  it('is partial when a page the sample planned has no crawler test', () => {
    const noStage2 = buildCheck(edited((i) => (i.batches = i.batches.slice(0, -1))));
    expect(noStage2.check.status).toBe('partial');
    expect(built.check.status).toBe('finished');
  });

  // R1: whether a partial check continues later is decided from the reasons it is partial for.
  it('hands back, with buildCheck’s rows, the status decision its status came from (R1)', () => {
    const input = edited((i) => (i.batches = i.batches.slice(0, -1)));
    const { built: rows, status } = buildCheckWithStatus(input);
    expect(rows).toEqual(buildCheck(input));
    expect(status).toMatchObject({ status: 'partial', reasons: [], unfinished: ['sample'] });
    expect(buildCheckWithStatus(recordedBuild()).status).toMatchObject({
      status: 'finished',
      unfinished: [],
    });
  });

  it('counts no crawler on a page where one crawler test of several measured nothing', () => {
    const page = built.page_results.find((p) => p.sampled && p.crawlers_reached !== null)!;
    const one = buildCheck(
      edited((i) => {
        const rows = accessOf(i)
          .flatMap((b) => b.access_tests)
          .filter((t) => t.page_url === page.url && t.identity_role === 'crawler');
        expect(rows.length).toBeGreaterThan(1);
        Object.assign(rows[0]!, { verdict: 'not_measured', cause: null, witness: null });
      }),
    );
    expect(one.page_results.find((p) => p.url === page.url)).toMatchObject({
      crawlers_reached: null,
      crawlers_reading_text: null,
    });
  });

  it('counts no crawler on a page whose crawler tests measured nothing, rather than none reaching it', () => {
    const page = built.page_results.find((p) => p.sampled)!;
    const unmeasured = buildCheck(
      edited((i) => {
        for (const b of accessOf(i))
          for (const t of b.access_tests)
            if (t.page_url === page.url && t.identity_role === 'crawler')
              Object.assign(t, { verdict: 'not_measured', cause: null, witness: null });
      }),
    );
    expect(unmeasured.page_results.find((p) => p.url === page.url)).toMatchObject({
      sampled: true,
      crawlers_reached: null,
      crawlers_reading_text: null,
    });
  });
});

describe('order the pipeline cannot control', () => {
  it('gives the same bytes with rows, links, seeds and access tests in another order', () => {
    const shuffled = edited((i) => {
      i.seeds = [...i.seeds].reverse();
      for (const b of crawlOf(i)) {
        b.pages.reverse();
        b.link_edges.reverse();
        b.discovered_urls.reverse();
      }
      for (const b of accessOf(i)) b.access_tests.reverse();
      i.render!.pages.reverse();
    });
    expect(serialiseBuilt(buildCheck(shuffled))).toBe(serialiseBuilt(built));
  });
});

// Note 090: a graded page read only in part keeps no content features; what its part read says of
// JSON-LD reaches the schema.org declaration through its crawl row.
describe('a graded page read in part, through buildCheck', () => {
  /** The recorded check with no JSON-LD anywhere, and its largest graded page read in part. */
  const inPart = (kept?: string) =>
    edited((i) => {
      const pages = crawlOf(i).flatMap((b) => b.pages);
      for (const p of pages) if (p.content_features) p.content_features.json_ld = [];
      const cut = pages.find((p) => p.content_features && p.url !== i.homepage_url)!;
      cut.content_features = null;
      if (kept !== undefined) (cut as { json_ld_kept?: string }).json_ld_kept = kept;
    });
  const schema = (kept?: string) =>
    buildCheck(inPart(kept)).check.signals!.find((s) => s.signal === 'schema_org')!;

  it.each([
    [undefined, 'indeterminate'],
    ['absent', 'not_detected'],
    ['present', 'detected'],
    ['cut_in_block', 'indeterminate'],
  ])('a kept part %s gives %s', (kept, state) => {
    expect(schema(kept).state).toBe(state);
  });

  it('says how many it read in part', () => {
    expect(schema('absent').evidence).toMatch(/\(1 read in part, up to where they were cut\)\.$/);
  });
});
