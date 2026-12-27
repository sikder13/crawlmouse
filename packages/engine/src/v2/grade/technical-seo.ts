/**
 * Technical SEO (v2): site structure 60 / crawlability 40.
 *
 *   structure    = v1's grade (packages/engine/src/grade.ts, its four components and weights unchanged)
 *                  of the link graph of the crawled pages answering 200 (structureOf), 0..100;
 *                  also `site_structure_score`
 *   crawlability = crawled URLs that answer 200 and carry no crawlability defect / crawled URLs, 0..1
 *   score        = 0.6 × structure + 40 × crawlability
 *
 * A crawlability defect is counted on the URL that carries it (owner rulings, 2026-11-05):
 *   - a detected CC-16 record marks the URLs it is about (`defectUrls`): a redirect chain the
 *     redirecting URL, a canonical mismatch the page, duplicate pagination the repeated later pages,
 *     an hreflang gap the URLs its detector marks (a missing return on the alternate that does not
 *     annotate back; an alternate that redirects or is gone on the member naming it). The pages
 *     linking to a redirect stay in the record's `affected_urls` for the fix, but carry no defect,
 *     so one site-wide link to a redirect costs at most one URL;
 *   - a page answering 200 that was read as HTML and declares no title, or an empty one (CC-12d's
 *     page fact), carries a defect. A missing meta description is not a crawlability defect (owner
 *     ruling, 2026-11-05): it stays a page fact;
 *   - a URL that does not answer 200 is outside the numerator: the denominator is every crawled URL.
 * A URL counts once however many defects it carries, so one defective URL on a 45-page site moves the
 * score by 40/45. A record that could not decide marks no URL, so its URLs count clean (this module's
 * reading; the old mean dropped such a measure).
 *
 * Under the fair rules (`fair_rules`, issue #595) an hreflang record marks its URLs only when at least
 * one of its cluster's conditions is error tier (hreflang-gaps.ts HREFLANG_TIER): a cluster that only
 * misses self-references or an `x-default` is reported and costs nothing. Every other defect above is
 * error tier and counts as before.
 *
 * The 5.1a refusal is v1's `decideRefusal`, on the same evidence: a refused grade has no score.
 */
import type { LinkEdge, PageResult, TechnicalSeo } from '@crawlmouse/types/v2';
import { computeGrade, scoreToLetter } from '../../grade.js';
import { deriveGradeInputs, gradeInputsFrom } from '../../grade-inputs.js';
import { buildGraph } from '../../graph.js';
import { decideRefusal, type RefusalEvidence } from '../../refusal.js';
import { subjectOfKey } from '../detectors/fingerprint.js';
import { hasHreflangError } from '../detectors/hreflang-gaps.js';
import type { Detection } from '../detectors/types.js';
import { round } from './numbers.js';
import { SEO_WEIGHTS } from './weights.js';

/** The CC-16 detectors whose records are crawlability measures. */
export const CRAWLABILITY_DETECTORS = [
  'redirect_chain',
  'canonical_mismatch',
  'duplicate_pagination',
  'hreflang_gap',
] as const;

export interface TechnicalSeoInput {
  pages: readonly PageResult[];
  edges: readonly LinkEdge[];
  homepage_url: string;
  /** The homepage is served for JavaScript to fill in: v1's orphan suppression applies. */
  homepage_client_rendered: boolean;
  /** CC-16's records for this check. */
  detections: readonly (Pick<
    Detection,
    'type' | 'state' | 'fingerprint' | 'key' | 'affected_urls'
  > &
    Partial<Pick<Detection, 'conditions'>>)[];
  /** Set at the fair-rules grade version: an hreflang cluster with no error-tier condition marks no URL. */
  fair_rules?: true;
  /** What `decideRefusal` reads that the records do not carry. */
  refusal: Pick<RefusalEvidence, 'excludedPageCount' | 'estimateSource' | 'crawlTruncated'>;
  /**
   * Links a fix's counterfactual added (effects.ts), as `from\u0000to`. They count toward orphans,
   * depth and hubs but not toward anchor diversity: the fix prescribes a link, not its text.
   */
  added_links: readonly string[];
}

/** A page is graded when it is a 200 HTML content page (v1's population). */
export const isGraded = (p: Pick<PageResult, 'kind' | 'status_code' | 'is_html'>): boolean =>
  p.kind === 'content' && p.status_code === 200 && p.is_html;

/**
 * The URLs a detected crawlability record is about: the redirecting URL and the page with the wrong
 * canonical are the record's subject (its key); a pagination or hreflang record's subject is a
 * template or a cluster, so the URLs are its affected pages: the repeated pages, and the URLs the
 * hreflang detector marks (hreflang-gaps.ts says which URL carries each defect).
 *
 * With `fairRules`, an hreflang record is read by cluster: it gives every marked URL when any of its
 * conditions is error tier, and none when none is. The record holds its cluster's conditions as a
 * union, with no page-to-condition map.
 */
export function defectUrls(
  d: Pick<Detection, 'type' | 'key' | 'affected_urls'> & Partial<Pick<Detection, 'conditions'>>,
  fairRules = false,
): string[] {
  switch (d.type) {
    case 'redirect_chain':
    case 'canonical_mismatch':
      return [subjectOfKey(d.key)];
    case 'hreflang_gap':
      if (fairRules && d.conditions !== undefined && !hasHreflangError(d.conditions)) return [];
      return [...d.affected_urls];
    case 'duplicate_pagination':
      return [...d.affected_urls];
    default:
      return [];
  }
}

/**
 * A page answering 200, read as HTML, whose title was read and is missing or empty (CC-12d): the
 * worker stores `<title></title>`, or one of spaces only, as `text: ''`.
 */
export const lacksTitle = (p: Pick<PageResult, 'status_code' | 'is_html' | 'title'>): boolean =>
  p.status_code === 200 &&
  p.is_html &&
  p.title !== null &&
  (p.title.text === null || p.title.text === '');

/** The crawled URLs that carry a crawlability defect, each once, sorted. */
export function defectivePages(input: TechnicalSeoInput): string[] {
  const types: readonly string[] = CRAWLABILITY_DETECTORS;
  const marked = new Set(input.pages.filter(lacksTitle).map((p) => p.url));
  for (const d of input.detections) {
    if (d.state === 'detected' && types.includes(d.type))
      for (const u of defectUrls(d, input.fair_rules)) marked.add(u);
  }
  return input.pages.flatMap((p) => (marked.has(p.url) ? [p.url] : [])).sort();
}

/** Crawled URLs that answer 200 and carry no crawlability defect, of the crawled URLs; 1 with none. */
export function crawlability(input: TechnicalSeoInput): number {
  if (input.pages.length === 0) return 1;
  const defective = new Set(defectivePages(input));
  const clean = input.pages.filter((p) => p.status_code === 200 && !defective.has(p.url));
  return clean.length / input.pages.length;
}

/** 0.6 × structure + 40 × crawlability. */
export const combine = (structure: number, crawlability: number): number =>
  round((SEO_WEIGHTS.structure / 100) * structure + SEO_WEIGHTS.crawlability * crawlability);

/**
 * The structure grade (v1's) and the evidence the refusal reads, from the link graph. The graph's
 * nodes are the pages answering 200, as on v1's SPEC 01 path (audit.ts analyzeCrawl with v2 set):
 * a 404 or a redirect is a crawl outcome, not a node, so it neither holds PageRank nor counts as a
 * page; links to or from it drop out of the graph. The graded population within it is `isGraded`.
 */
export function structureOf(input: TechnicalSeoInput) {
  const graded = new Set(input.pages.filter(isGraded).map((p) => p.url));
  const nodes = input.pages.filter((p) => p.status_code === 200);
  const analyse = (edges: readonly LinkEdge[]) =>
    deriveGradeInputs(
      buildGraph(
        nodes.map((p) => ({ url: p.url, urlHash: p.url, statusCode: p.status_code })),
        edges.map((e) => ({
          fromUrl: e.from_url,
          toUrl: e.to_url,
          anchorText: e.anchor_text,
          isGenericAnchor: e.is_generic_anchor,
        })),
      ),
      {
        homepageUrl: input.homepage_url,
        isGradeable: (u) => graded.has(u),
        jsRendered: input.homepage_client_rendered,
      },
    );
  const ga = analyse(input.edges);
  const added = new Set(input.added_links);
  const anchors =
    added.size === 0
      ? ga
      : analyse(input.edges.filter((e) => !added.has(`${e.from_url}\u0000${e.to_url}`)));
  const fetched = input.pages.filter((p) => p.status_code >= 200 && p.status_code < 400).length;
  const inputs = {
    ...gradeInputsFrom(ga, fetched),
    meanAnchorHHI: anchors.meanAnchorHHI,
    genericAnchorFraction: anchors.genericAnchorFraction,
  };
  return { ga, grade: computeGrade(inputs) };
}

/** What structureOf returns: v1's analysis of the graph and its structure grade. */
export type Structure = ReturnType<typeof structureOf>;

/** structureOf, or a function giving what it gives (structureOnce). */
export type StructureOf = (input: TechnicalSeoInput) => Structure;

/**
 * The fields of TechnicalSeoInput that structureOf reads. structure-once.test.ts fails when its source
 * reads another, or hands `input` on whole.
 */
export const STRUCTURE_READS = [
  'pages',
  'edges',
  'added_links',
  'homepage_url',
  'homepage_client_rendered',
] as const satisfies readonly (keyof TechnicalSeoInput)[];

/**
 * structureOf, keeping each result for the next input with the same STRUCTURE_READS: an array or an
 * object by reference, a string or a boolean by value. A fix's counterfactual regrades the whole
 * check (effects.ts), and many fixes leave the link graph as it was: a canonical, pagination or
 * hreflang fix, a content, an access or a client-rendered template fix keeps the `pages`, `edges`
 * and `added_links` arrays it was given (applyFix spreads its input and replaces only what the fix
 * changes). Such a regrade reuses the structure
 * instead of building the graph again, which on a 2,000-page check with 1,431 canonical fixes was
 * about 3,000 graph builds.
 *
 * By reference means an array changed in place would read as unchanged. applyFix builds new arrays
 * and writes none it is given: structure-once.test.ts runs it over deep-frozen inputs, where a write
 * throws, through the effects of every example site of the grade guard, a site with a canonical fix
 * on every page, and one call on each branch those sites do not reach.
 */
export function structureOnce(compute: StructureOf = structureOf): StructureOf {
  const ids = new WeakMap<object, number>();
  let next = 0;
  const idOf = (o: object) => {
    let id = ids.get(o);
    if (id === undefined) ids.set(o, (id = ++next));
    return id;
  };
  const kept = new Map<string, Structure>();
  return (input) => {
    const key = STRUCTURE_READS.map((f) => {
      const v: unknown = input[f];
      return typeof v === 'object' && v !== null ? `#${idOf(v)}` : JSON.stringify(v);
    }).join('|');
    let s = kept.get(key);
    if (s === undefined) kept.set(key, (s = compute(input)));
    return s;
  };
}

/**
 * The grade's formula value and refusal, from one link graph: what technicalSeo and effects.ts read.
 * `structureFor` is structureOf, or structureOnce's memo of it when one check is regraded many times.
 */
export function seoParts(input: TechnicalSeoInput, structureFor: StructureOf = structureOf) {
  const { ga, grade: structure } = structureFor(input);
  const refusal = decideRefusal({
    gradeablePageCount: ga.gradeableCount,
    observedEdgeCount: ga.observedEdgeCount,
    fetchedOkCount: input.pages.filter((p) => p.status_code === 200).length,
    ...input.refusal,
  });
  const formula = combine(structure.score, crawlability(input));
  return { structure, refusal, formula };
}

export function technicalSeo(input: TechnicalSeoInput): TechnicalSeo {
  const { structure, refusal, formula } = seoParts(input);
  const score = refusal.refused ? null : formula;
  return {
    score,
    grade: score === null ? null : (scoreToLetter(score) as TechnicalSeo['grade']),
    breakdown: structure.breakdown,
    refusal,
    site_structure_score: refusal.refused ? null : structure.score,
  };
}
