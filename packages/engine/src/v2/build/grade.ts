/**
 * The engine's verdicts on the assembled check, in the one order each needs the last:
 *
 *   detectAccess → detectStructure → (orphans and their parents onto the pages) → gradeCheck →
 *   detectorOutcomes (which computes the fix effects, effectsOf, itself)
 *
 * At an AI-letter grade version (grade-versions.ts) the AI letter is recomputed from Access, Readable
 * and Signals, and the detected fixes' effects over it (ai-letter.ts, ai-letter-effects.ts). At a
 * fair-rules one the detectors, the grade and the packets are each told so (issue #595); nothing they
 * are given or return differs at any other version.
 *
 * Each is called once, on the same pages and the same links: the detectors read the links as recorded
 * and file a redirected page's under it themselves (detectors/scope.ts); the grade reads them filed by
 * the same rule (filing.ts). build.calls.test.ts counts the calls and holds the grade's links to
 * filing.ts over the detectors' input; filing.test.ts holds filing.ts to the detectors' own filing. The withheld reasons, refusals and
 * fix effects are theirs, passed through.
 */
import type { FixType, PageResult } from '@crawlmouse/types/v2';
import { buildCorpus } from '../../projection/relevance.js';
import { enumerateFixes } from '../../projection/ledger.js';
import { detectAccess } from '../access/index.js';
import type { AccessResult } from '../access/types.js';
import { subjectOfKey } from '../detectors/fingerprint.js';
import { detectJsOnlyNavigation, type RenderedRecord } from '../detectors/js-only-navigation.js';
import { detectRendered } from '../detectors/rendered.js';
import { readRenderLinks, type RenderLinks } from '../render/links.js';
import { detectStructure } from '../detectors/index.js';
import type { Detection } from '../detectors/types.js';
import type { DetectorOutcome } from '../diff/types.js';
import { aiFrom, gradeCheck, type Grades } from '../grade/index.js';
import { isGraded } from '../grade/technical-seo.js';
import { regradesOnce, type Regrades } from '../grade/effects.js';
import { detectorOutcomes } from '../grade/outcomes.js';
import type { PacketFacts } from '../packets/types.js';
import { writtenFrom } from '../packets/written.js';
import type { Assembled } from './assemble.js';
import { aiLetterFrom } from './ai-letter.js';
import { fixRecordsOf, withEffects } from './ai-letter-effects.js';
import { isAiLetter, isFairRules } from './grade-versions.js';
import { awaitingShellTemplates, awaitingTemplates, emptyRootUrls } from './plan.js';
import { isReadablePoint, readablePoint, type ReadableSample } from './readable-point.js';
import { stackOf } from './record.js';
import type { BuildInput } from './types.js';

export interface Graded {
  /** The pages with `is_orphan`, `suggested_parent_url` and `content_failures` set. */
  pages: PageResult[];
  robots_txt: string | null;
  access: AccessResult;
  structure: Detection[];
  /** The rendered-page detectors' records (detectors/rendered.ts, js-only-navigation.ts). */
  rendered: RenderedRecord[];
  grades: Grades;
  outcomes: DetectorOutcome[];
  /** The detected fixes whose packet builder threw: each carries no packet. */
  packet_faults: { type: FixType; fingerprint: string }[];
  /**
   * At the Readable-point grade version, what Readable was measured on and the site share over the
   * same groups (null when no page was measured); null at any other version.
   */
  readable: { sample: ReadableSample; site_text_share: number | null } | null;
}

/**
 * `regrades`: what the fix effects' regrades share. One serves both passes at an AI-letter version
 * (detectorOutcomes', then withEffects'), so the second builds no link graph the first did; the
 * tests pass their own to count the builds.
 */
export function gradeAssembled(
  input: Pick<BuildInput, 'check' | 'previous' | 'fixes' | 'render'>,
  assembled: Assembled,
  robots_txt: string | null,
  regrades: Regrades = regradesOnce(),
): Graded {
  const fairRules = isFairRules(input.check.grade_version);
  const access = detectAccess({ access_tests: assembled.access_tests, pages: assembled.pages });
  const structure = detectStructure({
    // The detectors read `partial` as "the crawl was cut short" (status.ts).
    check: {
      status: assembled.status.crawl_partial ? 'partial' : 'finished',
      coverage: assembled.coverage,
    },
    page_cap: input.check.page_cap,
    homepage_url: assembled.homepage_url,
    pages: assembled.pages,
    edges: assembled.edges,
    disallowed: assembled.disallowed,
    previous_coverage: input.previous?.check.coverage ?? null,
    client_rendered: assembled.client_rendered,
    ...(fairRules && { fair_rules: { files: assembled.declaration_urls } }),
  });
  const orphans = new Set(
    structure
      .filter((d) => d.type === 'orphan_pages' && d.state === 'detected')
      .map((d) => subjectOfKey(d.key)),
  );
  const parents = suggestedParents(assembled, orphans);
  const withOrphans = assembled.pages.map((p) => ({
    ...p,
    is_orphan: orphans.has(p.url),
    suggested_parent_url: parents.get(p.url) ?? null,
  }));
  const checked = gradeCheck({
    pages: withOrphans,
    // Filed under the page they were found on, as the detectors file them for themselves (filing.ts).
    edges: assembled.filed_edges,
    homepage_url: assembled.homepage_url,
    content: assembled.content,
    crawlers: access.crawlers,
    structure,
    robots_txt,
    refusal: assembled.refusal,
    ...(fairRules && { fair_rules: true as const }),
  });
  const graded: Grades = fairRules
    ? { ...checked, grade_version: input.check.grade_version }
    : checked;
  // At the Readable-point grade version, Readable is computed over the Readable groups before the fix
  // effects are, so the effects recompute it from the same inputs (build/readable-point.ts).
  const point = isReadablePoint(input.check.grade_version)
    ? readablePoint(
        withOrphans.filter(isGraded).map((p) => ({
          url: p.url,
          template_key: p.template_key,
          text_share: p.without_js?.text_share ?? null,
        })),
      )
    : null;
  const readableGrades: Grades =
    point === null ? graded : withReadable(graded, point.inputs, input.check.grade_version);
  // At an AI-letter grade version, the AI letter is from Access, Readable and Signals, and the fix
  // effects below are recomputed over it (build/ai-letter.ts).
  const letter = isAiLetter(input.check.grade_version);
  const grades: Grades = letter
    ? {
        ...readableGrades,
        grade_version: input.check.grade_version,
        ai_readability: aiLetterFrom(readableGrades.inputs.ai),
      }
    : readableGrades;
  // What a fix's packet is written from besides its own record (packets/types.ts).
  const facts: PacketFacts = {
    homepage_url: assembled.homepage_url,
    stack: stackOf(assembled),
    crawlers: access.crawlers,
    pages: new Map(withOrphans.map((p) => [p.url, p])),
    edges: assembled.edges,
    access_tests: assembled.access_tests,
    ...(fairRules && { fair_rules: true as const }),
  };
  // A builder that throws leaves its fix without a packet (packets/written.ts); the grading summary
  // counts them, so a fault is seen where the check's steps are logged.
  const packet_faults: Graded['packet_faults'] = [];
  const emptyRoots = emptyRootUrls(assembled);
  const rendered = [
    ...detectRendered(withOrphans, {
      emptyRoots,
      openTemplates: awaitingShellTemplates(input.fixes),
    }),
    ...detectJsOnlyNavigation(withOrphans, renderLinksOf(input.render), {
      emptyRoots,
      openTemplates: awaitingTemplates(input.fixes, 'js_only_navigation'),
    }),
  ];
  const fourPart = detectorOutcomes(
    grades,
    access.detections,
    structure,
    rendered,
    writtenFrom(facts, ({ type, fingerprint }) => packet_faults.push({ type, fingerprint })),
    regrades,
  ).outcomes;
  const outcomes = letter
    ? withEffects(
        fourPart,
        fixRecordsOf(grades, access.detections, structure, rendered),
        grades.inputs,
        aiLetterFrom,
        regrades,
      )
    : fourPart;
  const pages = withOrphans.map((p) => ({
    ...p,
    content_failures: grades.content_failures.get(p.url) ?? null,
  }));
  return {
    pages,
    robots_txt,
    access,
    structure,
    rendered,
    grades,
    outcomes,
    packet_faults,
    readable:
      point === null ? null : { sample: point.sample, site_text_share: point.site_text_share },
  };
}

/**
 * The grades with Readable from `readable` (one input per graded page, in gradeCheck's order) and the
 * AI readability grade recomputed from it, at a Readable-point grade version (`gradeVersion`). Nothing
 * else moves.
 */
function withReadable(
  grades: Grades,
  readable: Grades['inputs']['ai']['readable'],
  gradeVersion: string,
): Grades {
  const ai = { ...grades.inputs.ai, readable };
  return {
    ...grades,
    grade_version: gradeVersion,
    ai_readability: aiFrom(ai),
    inputs: { ...grades.inputs, ai },
  };
}

/**
 * The links the render step read on each rendered page, by URL (render/links.ts); none for an outcome
 * stored before it kept them, or in another shape (`readRenderLinks`). They reach the JS-only
 * navigation detector only, never a PageResult.
 */
function renderLinksOf(render: BuildInput['render']): Map<string, RenderLinks> {
  return new Map(
    (render?.pages ?? []).flatMap((p) => {
      // Read back from evidence JSON: an entry in any other shape is read as no links.
      const links = p.rendered ? readRenderLinks(p.links) : null;
      return links === null ? [] : [[p.url, links] as const];
    }),
  );
}

/**
 * v1's prescription for an orphan (projection/ledger.ts enumerateFixes, `orphan`): the most relevant
 * page by TF-IDF over titles, anchors and URL slugs that does not already link to it. v1 walks its own
 * orphan set (the graph's pages with no inbound link, in the graded population); an orphan CC-16
 * detected that v1 has no prescription for keeps a null parent.
 */
function suggestedParents(assembled: Assembled, orphans: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  if (orphans.size === 0) return out;
  const graded = new Set(assembled.pages.filter((p) => p.kind === 'content').map((p) => p.url));
  const fixes = enumerateFixes(assembled.graph, assembled.analysis, {
    homepageUrl: assembled.homepage_url,
    isExcluded: (u) => !graded.has(u),
    corpus: buildCorpus(assembled.graph),
    linksPerFix: 1,
  });
  for (const f of fixes) {
    const from = f.suggestedLinks[0]?.fromUrl;
    if (f.category === 'orphan' && orphans.has(f.targetUrl) && from !== undefined)
      out.set(f.targetUrl, from);
  }
  return out;
}
