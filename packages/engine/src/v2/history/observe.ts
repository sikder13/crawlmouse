/**
 * What one check says about each original of a fix (issue #627): the status `partitionOriginals` reads.
 *
 * An original passes only when the fix's own rule measured that page and did not find the defect. A
 * page that answered 200 has only been fetched, so it is not a pass by itself. In order:
 *
 *   1. In this check's failing addresses for the fix: `failed`.
 *   2. By the page's crawl row: no row, or one no request was made for, is `not_rechecked`; a robots.txt
 *      refusal or a failed request is `unknown`; a 404 or 410 is `retired`; a redirect, or a request
 *      that landed on another page, is `retired`; a challenge, or any other status but 200, is
 *      `unknown`.
 *   3. For a rule that judges content pages only, a page now classed as another kind is `retired`: it is
 *      excluded from what the rule reads.
 *   4. By the rule itself (`measuredBy`), which answers `not_rechecked` where its record cannot say
 *      that the page was measured.
 *
 * A page the rule found the defect on in a check where the fix as a whole was not detected (a content
 * template under its threshold, rendered pages that disagree) is `unknown`: it is in no failing list,
 * and it did not pass.
 */
import type { CrawlPage, FixType, LinkEdge, PageResult } from '@crawlmouse/types/v2';
import { SERVED } from '../access/verdicts.js';
import type { AccessDetection } from '../access/types.js';
import type { Assembled } from '../build/assemble.js';
import { notAsked } from '../build/batches.js';
import { linksNotAllHeldCount } from '../build/links-held.js';
import { landedOn } from '../build/plan.js';
import type { ContentDetection } from '../content/aggregate.js';
import { judgePage } from '../content/checks.js';
import type { ContentFeatures } from '../content/read.js';
import { fingerprintKey, fingerprintOf } from '../detectors/fingerprint.js';
import type { RenderedRecord } from '../detectors/js-only-navigation.js';
import type { Detection } from '../detectors/types.js';
import type { FixRecord } from '../grade/effects.js';
import { readRenderLinks } from '../render/links.js';
import { NOT_ASKED, type RenderedPage, type RenderOutcome } from '../render/run.js';
import type { OriginalStatus } from './partition.js';

/** A check's detector records, and what they were read from. */
export interface Measured {
  records: readonly FixRecord[];
  /** The pages as graded, in the assembled check's spelling. */
  pages: readonly PageResult[];
  assembled: Pick<Assembled, 'content' | 'edges' | 'access_tests'>;
  /** The URLs of the crawled empty-root pages, which the rendered rules read whatever their kind. */
  empty_roots: ReadonlySet<string>;
  /** Every crawl row of the check by URL, whatever its outcome. */
  rows: ReadonlyMap<string, CrawlPage>;
  render: RenderOutcome | null;
}

/** One fix's originals, as observed on a check. */
export interface OriginalsOf {
  fingerprint: string;
  rule_id: FixType;
  urls: readonly string[];
}

/** The rules that judge content pages only (`isGradeable`, `isGraded`). */
const CONTENT_ONLY: ReadonlySet<FixType> = new Set<FixType>([
  'orphan_pages',
  'deep_pages',
  'client_rendered_template',
  'js_only_navigation',
  'quotable_opening',
  'no_question_headings',
  'missing_schema_description',
  'missing_author_date',
  'specs_as_images',
]);
/** Of those, the rules that also read an empty-root page, whatever its kind (detectors/rendered.ts). */
const READS_EMPTY_ROOTS: ReadonlySet<FixType> = new Set<FixType>([
  'client_rendered_template',
  'js_only_navigation',
]);

/** Reads each original's status off one check. The indexes are built once, for every fix asked. */
export function observer(m: Measured): (fix: OriginalsOf) => Map<string, OriginalStatus> {
  const records = new Map(m.records.map((r) => [r.record.fingerprint, r]));
  const pages = new Map(m.pages.map((p) => [p.url, p]));
  const renders = new Map((m.render?.pages ?? []).map((p) => [p.url, p]));
  const tests = new Map<string, Assembled['access_tests']>();
  for (const t of m.assembled.access_tests) {
    if (t.identity_role !== 'crawler') continue;
    const list = tests.get(t.page_url);
    if (list) list.push(t);
    else tests.set(t.page_url, [t]);
  }
  let edges: Map<string, LinkEdge[]> | null = null;
  /** The links recorded from a page, by the page: indexed on first use, as one rule alone reads it. */
  const linksFrom = (url: string): LinkEdge[] => {
    if (edges === null) {
      edges = new Map();
      for (const e of m.assembled.edges) {
        const list = edges.get(e.from_url);
        if (list) list.push(e);
        else edges.set(e.from_url, [e]);
      }
    }
    return edges.get(url) ?? [];
  };

  return (fix) => {
    const record = records.get(fix.fingerprint);
    const failing = new Set(record?.record.state === 'detected' ? record.record.affected_urls : []);
    const measuredBy = (page: PageResult): OriginalStatus => {
      if (fix.rule_id === 'redirect_chain') {
        return throughRedirects(page, fix.fingerprint, record, linksFrom(page.url));
      }
      if (record === undefined) return 'not_rechecked';
      switch (record.family) {
        case 'structure':
          return structure(page.url, record.record);
        case 'access':
          return access(record.record, tests.get(page.url) ?? []);
        case 'content':
          return content(page, record.record, m.assembled.content.get(page.url) ?? null);
        case 'rendered':
          return rendered(page, record.record, renders.get(page.url));
      }
    };
    return new Map(
      fix.urls.map((url): [string, OriginalStatus] => {
        if (failing.has(url)) return [url, 'failed'];
        const row = m.rows.get(url);
        const visited = row === undefined ? 'not_rechecked' : visit(row);
        if (visited !== null) return [url, visited];
        const page = pages.get(url);
        if (page === undefined) return [url, 'unknown'];
        const excluded =
          CONTENT_ONLY.has(fix.rule_id) &&
          page.kind !== 'content' &&
          !(READS_EMPTY_ROOTS.has(fix.rule_id) && m.empty_roots.has(url));
        return [url, excluded ? 'retired' : measuredBy(page)];
      }),
    );
  };
}

/** What the crawl row alone decides; null when the page was served and the rule decides. */
function visit(row: CrawlPage): OriginalStatus | null {
  if (row.outcome === 'not_requested') return 'not_rechecked';
  if (row.outcome !== 'fetched' || row.status_code === null) return 'unknown';
  if (row.status_code === 404 || row.status_code === 410) return 'retired';
  if (row.status_code >= 300 && row.status_code < 400) return 'retired';
  if (row.status_code !== 200 || row.response === 'challenged') return 'unknown';
  const landed = landedOn(row);
  return landed !== null && landed !== row.url ? 'retired' : null;
}

/** A structure rule but redirect_chain. */
function structure(url: string, d: Detection): OriginalStatus {
  switch (d.type) {
    case 'duplicate_pagination':
      // A template not detected as a whole names its undecided pages (`affected_urls`) and every page
      // it judged. While it is detected its record names the failing pages alone.
      if (d.state === 'detected' || !d.evidence.pages.includes(url)) return 'not_rechecked';
      return d.affected_urls.includes(url) ? 'unknown' : 'passed';
    case 'hreflang_gap':
      if (d.state === 'indeterminate') return 'unknown';
      return d.state === 'not_detected' && d.evidence.pages.includes(url)
        ? 'passed'
        : 'not_rechecked';
    default:
      // The rules whose subject is the page itself: the record is the page's own verdict.
      return d.state === 'not_detected'
        ? 'passed'
        : d.state === 'indeterminate'
          ? 'unknown'
          : 'not_rechecked';
  }
}

/**
 * redirect_chain judges a link target, and its originals are the pages linking to it. A page passes
 * when it links to the target and the target no longer chains, or when every link it has was read and
 * recorded and none is to the target. A target is known by its fingerprint: the fix keeps no key.
 */
function throughRedirects(
  page: PageResult,
  fingerprint: string,
  record: FixRecord | undefined,
  links: readonly LinkEdge[],
): OriginalStatus {
  const linksToTarget = links.some(
    (e) => fingerprintOf(fingerprintKey('redirect_chain', e.to_url)) === fingerprint,
  );
  if (linksToTarget) {
    if (record === undefined) return 'not_rechecked';
    return record.record.state === 'not_detected' ? 'passed' : 'unknown';
  }
  const allHeld = page.is_html && page.links_read && linksNotAllHeldCount([page], links) === 0;
  return allHeld ? 'passed' : 'not_rechecked';
}

/** The crawler's own request to the page; robots.txt's rule reads the same rows. */
function access(d: AccessDetection, tests: Assembled['access_tests']): OriginalStatus {
  const test = tests.find((t) => t.ua === d.crawler);
  if (test === undefined || notAsked(test)) return 'not_rechecked';
  if (test.verdict === 'not_measured') return 'unknown';
  if (d.type === 'robots_txt_blocks_crawler') {
    return test.verdict === 'disallowed_by_robots' ? 'unknown' : 'passed';
  }
  return SERVED.includes(test.verdict) ? 'passed' : 'unknown';
}

/** A content rule judges a page on what was read of it (`judgePage`), never on its status. */
function content(
  page: PageResult,
  d: ContentDetection,
  features: ContentFeatures | null,
): OriginalStatus {
  if (!page.is_html || features === null) return 'unknown';
  const verdict = judgePage(features)[d.check];
  if (verdict === 'not_applicable') return 'not_rechecked';
  return verdict === 'pass' ? 'passed' : 'unknown';
}

/** A rendered rule measured the pages its record's evidence names. */
function rendered(
  page: PageResult,
  d: RenderedRecord,
  outcome: RenderedPage | undefined,
): OriginalStatus {
  if (outcome === undefined) return 'not_rechecked';
  if (!outcome.rendered) return NOT_ASKED.has(outcome.reason) ? 'not_rechecked' : 'unknown';
  const found =
    d.type === 'client_rendered_template'
      ? outcome.without_js.state === 'empty_shell'
      : (readRenderLinks(outcome.links)?.js_only_count ?? 1) > 0;
  if (found) return 'unknown';
  return d.evidence.pages.some((p) => p.url === page.url) ? 'passed' : 'not_rechecked';
}
