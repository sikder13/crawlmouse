/**
 * What a check says of each original page (issue #627), on hand-made checks run through the detectors:
 * a page passes only where the fix's own rule measured it, and never on its status alone.
 */
import { describe, expect, it } from 'vitest';
import type { CrawlPage, PageResult } from '@crawlmouse/types/v2';
import { accessRow, crawlRow, edge } from '../../../fixtures/v2/build/rows.js';
import type { AccessDetection } from '../access/types.js';
import { aggregateContent } from '../content/aggregate.js';
import type { ContentFeatures } from '../content/read.js';
import { fingerprintKey, fingerprintOf } from '../detectors/fingerprint.js';
import { detectRendered } from '../detectors/rendered.js';
import type { Detection } from '../detectors/types.js';
import type { FixRecord } from '../grade/effects.js';
import type { RenderedPage } from '../render/run.js';
import { observer, type Measured, type OriginalsOf } from './observe.js';

const at = (path: string) => `https://repair.lab.crawlmouse.com${path}`;
const served = (url: string) => crawlRow({ url, outcome: 'fetched', status: 200 });

/** A graded page as the builder makes one of `row`, in the parts the rules read here. */
const pageOf = (row: CrawlPage, over: Partial<PageResult> = {}): PageResult =>
  ({
    url: row.url,
    template_key: '/guides/{slug}',
    kind: 'content',
    status_code: row.status_code,
    is_html: row.is_html,
    links_read: row.links_read,
    links_out: row.links_out,
    without_js: null,
    ...over,
  }) as PageResult;

interface Shape {
  rows: CrawlPage[];
  records?: FixRecord[];
  pages?: PageResult[];
  content?: [string, ContentFeatures][];
  edges?: Measured['assembled']['edges'];
  access_tests?: Measured['assembled']['access_tests'];
  render?: RenderedPage[];
  empty_roots?: string[];
}
const measured = (s: Shape): Measured => ({
  records: s.records ?? [],
  pages: s.pages ?? s.rows.filter((r) => r.outcome === 'fetched').map((r) => pageOf(r)),
  assembled: {
    content: new Map(s.content),
    edges: s.edges ?? [],
    access_tests: s.access_tests ?? [],
  },
  empty_roots: new Set(s.empty_roots),
  rows: new Map(s.rows.map((r) => [r.url, r])),
  render: s.render === undefined ? null : ({ pages: s.render } as Measured['render']),
});
/** Each original's status, by its path. */
const statuses = (s: Shape, fix: OriginalsOf) =>
  Object.fromEntries(
    [...observer(measured(s))(fix)].map(([url, status]) => [url.replace(at(''), ''), status]),
  );

/** A prose page the content rules read, whose opening answers or does not. */
const prose = (answers: boolean): ContentFeatures => ({
  client_rendered: false,
  has_h1: true,
  words_after_h1: 200,
  opening: [{ tag: 'p', words: 200, answer_sentences: answers ? 1 : 0, question: false }],
  headings: { count: 0, questions: 0, section_questions: 0 },
  json_ld: [],
  byline: {
    meta_author: false,
    published_time: false,
    rel_author: false,
    itemprop_author: false,
    itemprop_date: false,
    time_datetime: false,
  },
  specs: { structured: 0, label_value_lines: 0, spec_images: 0 },
});

describe('a content rule', () => {
  /** quotable_opening's record over `content`, each page in the one template. */
  const check = (rows: CrawlPage[], content: [string, ContentFeatures][]) => {
    const read = new Map(content);
    const { detections } = aggregateContent(
      rows
        .filter((r) => r.outcome === 'fetched' && r.status_code === 200)
        .map((r) => ({
          url: r.url,
          template_key: '/guides/{slug}',
          features: read.get(r.url) ?? null,
        })),
    );
    return {
      rows,
      content,
      records: detections.map((record): FixRecord => ({ family: 'content', record })),
    };
  };
  const fix = (...paths: string[]): OriginalsOf => ({
    fingerprint: fingerprintOf('answer:/guides/{slug}'),
    rule_id: 'quotable_opening',
    urls: paths.map(at),
  });

  it('passes a page it read and found right, and fails the ones it lists', () => {
    const rows = ['/guides/a', '/guides/b', '/guides/c'].map((p) => served(at(p)));
    const s = check(rows, [
      [at('/guides/a'), prose(true)],
      [at('/guides/b'), prose(false)],
      [at('/guides/c'), prose(false)],
    ]);
    expect(statuses(s, fix('/guides/a', '/guides/b', '/guides/c'))).toEqual({
      '/guides/a': 'passed',
      '/guides/b': 'failed',
      '/guides/c': 'failed',
    });
  });

  it('never passes a page on its 200 alone', () => {
    const rows = ['/guides/a', '/guides/b', '/guides/c'].map((p) => served(at(p)));
    // Nothing was read of a; b was served as an app shell; c was read, and the rule passes it.
    const s = check(rows, [
      [at('/guides/b'), { ...prose(true), client_rendered: true }],
      [at('/guides/c'), prose(true)],
    ]);
    expect(rows.map((r) => r.status_code)).toEqual([200, 200, 200]);
    expect(statuses(s, fix('/guides/a', '/guides/b', '/guides/c'))).toEqual({
      '/guides/a': 'unknown',
      '/guides/b': 'unknown',
      '/guides/c': 'passed',
    });
  });

  it('does not pass a page that still fails while its template is under the threshold', () => {
    const rows = ['/guides/a', '/guides/b', '/guides/c'].map((p) => served(at(p)));
    const s = check(rows, [
      [at('/guides/a'), prose(false)],
      [at('/guides/b'), prose(true)],
      [at('/guides/c'), prose(true)],
    ]);
    expect(s.records.find((r) => r.record.type === 'quotable_opening')!.record.state).toBe(
      'indeterminate',
    );
    expect(statuses(s, fix('/guides/a', '/guides/b'))).toEqual({
      '/guides/a': 'unknown',
      '/guides/b': 'passed',
    });
  });

  it('does not measure a page it does not apply to', () => {
    const short = { ...prose(false), words_after_h1: 20 };
    const s = check(
      [served(at('/guides/a')), served(at('/guides/b'))],
      [
        [at('/guides/a'), { ...short, opening: [{ ...short.opening[0]!, words: 20 }] }],
        [at('/guides/b'), prose(true)],
      ],
    );
    expect(statuses(s, fix('/guides/a'))).toEqual({ '/guides/a': 'not_rechecked' });
  });

  it('retires a page now classed as another kind', () => {
    const s = check([served(at('/guides/a'))], [[at('/guides/a'), prose(true)]]);
    const pages = [pageOf(s.rows[0]!, { kind: 'listing' as PageResult['kind'] })];
    expect(statuses({ ...s, pages }, fix('/guides/a'))).toEqual({ '/guides/a': 'retired' });
  });
});

describe('a page the crawl did not read', () => {
  const url = at('/p');
  /** A rule that would pass the page if it were asked, so the crawl row alone decides. */
  const pass = {
    family: 'structure',
    record: {
      type: 'canonical_mismatch',
      fingerprint: 'f'.repeat(16),
      state: 'not_detected',
      affected_urls: [],
      evidence: { pages: [] },
    } as unknown as Detection,
  } as FixRecord;
  const fix: OriginalsOf = {
    fingerprint: 'f'.repeat(16),
    rule_id: 'canonical_mismatch',
    urls: [url],
  };
  const statusOf = (row: CrawlPage | null) =>
    statuses({ rows: row === null ? [] : [row], records: [pass] }, fix)['/p'];

  it.each([
    ['passed', 'served', served(url)],
    ['not_rechecked', 'not visited', null],
    ['not_rechecked', 'planned and not asked', crawlRow({ url, outcome: 'not_requested' })],
    ['unknown', 'timed out', crawlRow({ url, outcome: 'failed' })],
    ['unknown', 'refused by robots.txt', crawlRow({ url, outcome: 'robots_disallowed' })],
    [
      'unknown',
      'a 429',
      crawlRow({ url, outcome: 'fetched', status: 429, response: 'rate_limited' }),
    ],
    ['unknown', 'a 503', crawlRow({ url, outcome: 'fetched', status: 503, response: 'error' })],
    [
      'unknown',
      'challenged',
      crawlRow({ url, outcome: 'fetched', status: 200, response: 'challenged' }),
    ],
    ['retired', 'a 404', crawlRow({ url, outcome: 'fetched', status: 404 })],
    ['retired', 'a 410', crawlRow({ url, outcome: 'fetched', status: 410 })],
    [
      'retired',
      'redirected to another page',
      crawlRow({ url, outcome: 'fetched', status: 200, final_url: at('/elsewhere') }),
    ],
    [
      'retired',
      'a redirect not followed',
      crawlRow({ url, outcome: 'fetched', status: 301, final_url: at('/elsewhere') }),
    ],
  ] as const)('is %s: %s', (status, _what, row) => {
    expect(statusOf(row)).toBe(status);
  });

  it('is failed when the fix’s own record lists it, whatever the row says', () => {
    const record = { ...pass.record, state: 'detected', affected_urls: [url] };
    const s = {
      rows: [crawlRow({ url, outcome: 'fetched', status: 404 })],
      records: [{ ...pass, record } as FixRecord],
    };
    expect(statuses(s, fix)).toEqual({ '/p': 'failed' });
  });

  it('is not rechecked where the check has no record of the fix', () => {
    expect(statuses({ rows: [served(url)] }, fix)).toEqual({ '/p': 'not_rechecked' });
  });
});

describe('a structure rule that judges several pages', () => {
  const urls = ['/list?page=2', '/list?page=3', '/list?page=4'];
  const record = (over: object): FixRecord =>
    ({
      family: 'structure',
      record: {
        type: 'duplicate_pagination',
        fingerprint: 'a'.repeat(16),
        affected_urls: [],
        evidence: { pages: [] },
        ...over,
      },
    }) as unknown as FixRecord;
  const fix: OriginalsOf = {
    fingerprint: 'a'.repeat(16),
    rule_id: 'duplicate_pagination',
    urls: urls.map(at),
  };
  const rows = urls.map((u) => served(at(u)));

  it('passes only the pages its record names, and not one it left undecided', () => {
    const r = record({
      state: 'indeterminate',
      affected_urls: [at(urls[1]!)],
      evidence: { pages: [at(urls[0]!), at(urls[1]!)] },
    });
    expect(statuses({ rows, records: [r] }, fix)).toEqual({
      [urls[0]!]: 'passed',
      [urls[1]!]: 'unknown',
      [urls[2]!]: 'not_rechecked',
    });
  });

  it('says nothing of a page beside the failing ones while it is detected', () => {
    const r = record({
      state: 'detected',
      affected_urls: [at(urls[0]!)],
      evidence: { pages: [at(urls[0]!)] },
    });
    expect(statuses({ rows, records: [r] }, fix)).toEqual({
      [urls[0]!]: 'failed',
      [urls[1]!]: 'not_rechecked',
      [urls[2]!]: 'not_rechecked',
    });
  });
});

describe('redirect_chain, whose originals are the linking pages', () => {
  const target = at('/old');
  const fix: OriginalsOf = {
    fingerprint: fingerprintOf(fingerprintKey('redirect_chain', target)),
    rule_id: 'redirect_chain',
    urls: ['/a', '/b', '/c'].map(at),
  };
  const row = (path: string, links_out: number) =>
    crawlRow({ url: at(path), outcome: 'fetched', status: 200, links_out });
  const straight = {
    family: 'structure',
    record: {
      type: 'redirect_chain',
      fingerprint: fix.fingerprint,
      state: 'not_detected',
      affected_urls: [],
      evidence: { pages: [] },
    } as unknown as Detection,
  } as FixRecord;

  it('passes a page that links to a target that no longer chains, or whose every link is known', () => {
    // a still links to the target; b links elsewhere, and its one link is held; one of c's is not.
    const s = {
      rows: [row('/a', 1), row('/b', 1), row('/c', 2)],
      edges: [edge(at('/a'), target), edge(at('/b'), at('/new')), edge(at('/c'), at('/new'))],
      records: [straight],
    };
    expect(statuses(s, fix)).toEqual({ '/a': 'passed', '/b': 'passed', '/c': 'not_rechecked' });
  });

  it('passes no page still linking to a target this check has no verdict on', () => {
    const s = { rows: [row('/a', 1)], edges: [edge(at('/a'), target)] };
    expect(statuses(s, { ...fix, urls: [at('/a')] })).toEqual({ '/a': 'not_rechecked' });
  });
});

describe('a crawler-access rule', () => {
  const record = (type: AccessDetection['type']): FixRecord =>
    ({
      family: 'access',
      record: {
        type,
        crawler: 'GPTBot',
        fingerprint: 'b'.repeat(16),
        state: 'not_detected',
        affected_urls: [],
      },
    }) as unknown as FixRecord;
  const paths = ['/served', '/blocked', '/disallowed', '/not-measured', '/untested'];
  const s = (type: AccessDetection['type']): Shape => ({
    rows: paths.map((p) => served(at(p))),
    records: [record(type)],
    access_tests: [
      accessRow(1, at('/served'), 'GPTBot', 'allowed'),
      // The verdict alone is read, so the row is not given the witness its schema asks for.
      { ...accessRow(2, at('/blocked'), 'GPTBot', 'allowed'), verdict: 'blocked_by_ua_rule' },
      { ...accessRow(6, at('/disallowed'), 'GPTBot', 'allowed'), verdict: 'disallowed_by_robots' },
      accessRow(3, at('/not-measured'), 'GPTBot', 'not_measured'),
      // Another crawler's test, and the control's, say nothing of this one.
      accessRow(4, at('/untested'), 'ClaudeBot', 'allowed'),
      accessRow(5, at('/untested'), null, 'allowed', 'control'),
    ] as Shape['access_tests'],
  });
  const fix = (rule_id: AccessDetection['type']): OriginalsOf => ({
    fingerprint: 'b'.repeat(16),
    rule_id,
    urls: paths.map(at),
  });

  it('passes a page only on the crawler’s own request to it', () => {
    const got = statuses(s('edge_rule_blocks_crawler'), fix('edge_rule_blocks_crawler'));
    expect(got).toMatchObject({
      '/served': 'passed',
      '/blocked': 'unknown',
      '/disallowed': 'unknown',
      '/untested': 'not_rechecked',
    });
    expect(got['/not-measured']).not.toBe('passed');
  });

  it('reads only the robots.txt line for the robots.txt rule: a block at the edge is another fix’s', () => {
    const type = 'robots_txt_blocks_crawler';
    expect(statuses(s(type), fix(type))).toMatchObject({
      '/served': 'passed',
      '/blocked': 'passed',
      '/disallowed': 'unknown',
      '/untested': 'not_rechecked',
    });
  });
});

describe('a rendered rule', () => {
  const paths = ['/guides/a', '/guides/b', '/guides/c'];
  const rendered = (path: string, state: 'readable' | 'empty_shell'): RenderedPage =>
    ({
      url: at(path),
      template_key: '/guides/{slug}',
      picked_for: 'original',
      rendered: true,
      without_js: {
        raw_words: state === 'readable' ? 100 : 0,
        rendered_words: 100,
        text_share: state === 'readable' ? 1 : 0,
        state,
      },
      links: { js_only: [], js_only_count: 0, truncated: false },
    }) as RenderedPage;
  const notRendered = (path: string, reason: string): RenderedPage =>
    ({
      url: at(path),
      template_key: '/guides/{slug}',
      picked_for: 'original',
      rendered: false,
      reason,
    }) as RenderedPage;
  const fix: OriginalsOf = {
    fingerprint: fingerprintOf('shell:/guides/{slug}'),
    rule_id: 'client_rendered_template',
    urls: paths.map(at),
  };
  const shape = (render: RenderedPage[]): Shape => {
    const rows = paths.map((p) => served(at(p)));
    const by = new Map(render.map((r) => [r.url, r]));
    const pages = rows.map((r) => {
      const p = by.get(r.url);
      return pageOf(r, { without_js: p?.rendered ? p.without_js : null } as Partial<PageResult>);
    });
    const records = detectRendered(pages).map(
      (record): FixRecord => ({ family: 'rendered', record }),
    );
    return { rows, pages, records, render };
  };

  it('passes the pages rendered with their text, and no page it did not render', () => {
    expect(statuses(shape([rendered('/guides/a', 'readable')]), fix)).toEqual({
      '/guides/a': 'passed',
      '/guides/b': 'not_rechecked',
      '/guides/c': 'not_rechecked',
    });
  });

  it('tells a render that failed from one the budget left out', () => {
    const s = shape([
      rendered('/guides/a', 'readable'),
      notRendered('/guides/b', 'timeout'),
      notRendered('/guides/c', 'check_cap'),
    ]);
    expect(statuses(s, fix)).toEqual({
      '/guides/a': 'passed',
      '/guides/b': 'unknown',
      '/guides/c': 'not_rechecked',
    });
  });

  it('does not pass a page still empty while the template’s pages disagree', () => {
    const s = shape([rendered('/guides/a', 'readable'), rendered('/guides/b', 'empty_shell')]);
    expect(statuses(s, fix)).toMatchObject({ '/guides/a': 'passed', '/guides/b': 'unknown' });
  });

  it('retires a page that is no longer content, unless it is read as an empty root', () => {
    const s = shape([rendered('/guides/a', 'readable')]);
    const pages = s.pages!.map((p) => ({ ...p, kind: 'listing' as PageResult['kind'] }));
    const empty_roots = [at('/guides/a')];
    expect(statuses({ ...s, pages, empty_roots }, fix)).toMatchObject({
      '/guides/a': 'passed',
      '/guides/b': 'retired',
    });
  });
});
