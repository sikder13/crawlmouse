/**
 * S-10: builds a live fix page's client summary and developer ticket (`FindingTicket`) from the
 * audit's stored dataset, check and fix. Every count, URL and template comes from the check and its
 * pages; nothing is invented.
 */
import type { Check, Fix, PageResult } from '@crawlmouse/types/v2';
import { findCheck, siteOf, type ViewDataset } from '../fixtures';
import { isAi } from '../sentences';
import { NOT_FOUND_STATUSES } from './result';
import { findingTicket, type FindingTicket, type TicketInput } from './ticket';

/** Singular lowercase page kind from a template's label, or null when it would read awkwardly. */
function templateKind(check: Check, templateKey: string | null): string | null {
  if (templateKey === null || check.coverage === null) return null;
  const entry = check.coverage.templates.find((t) => t.template_key === templateKey);
  if (!entry) return null;
  const raw = entry.label.trim().toLowerCase();
  if (!raw || raw === 'other' || raw === 'pages' || raw === 'page') return null;
  // Strip trailing " pages" / " page" and simple plural "s" ("Products" -> "product", "Blog posts" -> "blog post").
  const withoutPages = raw.replace(/\s+pages?$/, '');
  if (!withoutPages) return null;
  if (withoutPages.endsWith('ies') && withoutPages.length > 4) {
    return `${withoutPages.slice(0, -3)}y`;
  }
  if (withoutPages.endsWith('s') && !withoutPages.endsWith('ss') && withoutPages.length > 2) {
    return withoutPages.slice(0, -1);
  }
  return withoutPages;
}

/** Shorten a URL on the site's own host to its path + query; keep foreign hosts whole. */
function displayUrl(url: string, host: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() === host.toLowerCase()) {
      return `${parsed.pathname}${parsed.search}` || '/';
    }
  } catch {
    // Keep as stored if not a full URL.
  }
  return url;
}

/** Whether a page fails a given fix type, from the stored page facts; null when the type has no per-page predicate. */
function pageFails(fixType: Fix['type'], page: PageResult, aiCrawlerCount: number): boolean | null {
  switch (fixType) {
    case 'robots_txt_blocks_crawler':
    case 'edge_rule_blocks_crawler':
      if (!page.sampled || page.crawlers_reached === null) return null;
      return aiCrawlerCount > 0
        ? page.crawlers_reached < aiCrawlerCount
        : page.crawlers_reached === 0;
    case 'client_rendered_template':
      if (page.without_js === null) return null;
      return page.without_js.state === 'empty_shell' || page.without_js.state === 'partial';
    case 'orphan_pages':
      return page.is_orphan;
    case 'js_only_navigation':
      return page.js_only;
    case 'deep_pages':
      return page.depth !== null ? page.depth >= 4 : null;
    case 'redirect_chain':
      return page.redirect !== null ? page.redirect.hops.length >= 2 : false;
    case 'canonical_mismatch':
      if (page.canonical_declared === null || page.canonical_declared.url === null) return null;
      return (
        page.canonical_declared.url !== page.url && page.canonical_declared.url !== page.final_url
      );
    case 'missing_schema_description':
      return page.content_failures === null
        ? null
        : page.content_failures.includes('schema_with_description');
    case 'missing_author_date':
      return page.content_failures === null
        ? null
        : page.content_failures.includes('author_and_date');
    case 'quotable_opening':
      return page.content_failures === null
        ? null
        : page.content_failures.includes('direct_answer_150');
    case 'specs_as_images':
      return page.content_failures === null
        ? null
        : page.content_failures.includes('specs_as_text');
    case 'no_question_headings':
      return page.content_failures === null
        ? null
        : page.content_failures.includes('question_headings');
    default:
      return null;
  }
}

function pickExampleAndPassing(
  fix: Fix,
  pages: readonly PageResult[],
  host: string,
  aiCrawlerCount: number,
): { example: string; passing: string | null } {
  const scoped = fix.template_key
    ? pages.filter((p) => p.template_key === fix.template_key)
    : pages;
  const pool = scoped.length > 0 ? scoped : pages;

  let failing: PageResult | null = null;
  let passing: PageResult | null = null;

  for (const p of pool) {
    const failed = pageFails(fix.type, p, aiCrawlerCount);
    if (failed === true && failing === null) failing = p;
    if (failed === false && passing === null) passing = p;
    if (failing !== null && passing !== null) break;
  }

  // Fallback for passing comparison across the whole check when the scoped template all failed.
  if (passing === null && scoped.length !== pages.length) {
    for (const p of pages) {
      if (pageFails(fix.type, p, aiCrawlerCount) === false) {
        passing = p;
        break;
      }
    }
  }

  const exampleUrl = failing?.url ?? pool[0]?.url ?? `https://${host}/`;
  return {
    example: displayUrl(exampleUrl, host),
    passing: passing ? displayUrl(passing.url, host) : null,
  };
}

/**
 * Derive `TicketInput` for a fix from the check's stored dataset. Returns null when the id names
 * no fix in the dataset. `retestHref` is where the fix can be retested, or null where it cannot.
 */
export function fixTicketInput(
  dataset: ViewDataset,
  checkId: string,
  fixId: string,
  retestHref: string | null = null,
): TicketInput | null {
  const fix = dataset.fixes.find((f) => f.id === fixId);
  if (!fix) return null;
  const check = findCheck(dataset, checkId);
  const site = siteOf(dataset, check);
  const pages = dataset.page_results.filter((p) => p.check_id === check.id);
  const aiCrawlerCount = check.crawlers.filter(isAi).length;

  const cov = check.coverage;
  const templatePages = fix.template_key
    ? (cov?.templates.find((t) => t.template_key === fix.template_key)?.pages ??
      pages.filter((p) => p.template_key === fix.template_key).length)
    : 0;

  let baseEvaluated: number;
  if (fix.template_key !== null) {
    baseEvaluated = templatePages || cov?.gradeable || cov?.pages_crawled || pages.length;
  } else if (fix.type === 'robots_txt_blocks_crawler' || fix.type === 'edge_rule_blocks_crawler') {
    baseEvaluated = cov?.pages_sampled || cov?.pages_crawled || pages.length;
  } else {
    baseEvaluated = cov?.gradeable || cov?.pages_crawled || pages.length;
  }

  const evaluated = Math.max(fix.affected_pages, baseEvaluated);
  const { example, passing } = pickExampleAndPassing(fix, pages, site.host, aiCrawlerCount);
  // An address that answered 404 or 410 is not a page: it comes off both counts, as on the
  // overview's crawled line (result.ts).
  const notFound = pages.filter((p) => NOT_FOUND_STATUSES.includes(p.status_code)).length;

  return {
    type: fix.type,
    confidence: fix.confidence,
    affected: fix.affected_pages,
    evaluated,
    kind: templateKind(check, fix.template_key),
    template: fix.template_key,
    example,
    passing,
    coverage: {
      crawled: (cov?.pages_crawled ?? pages.length) - notFound,
      discovered: cov && cov.pages_discovered > 0 ? cov.pages_discovered - notFound : null,
    },
    retestHref,
  };
}

/** Build the fix's client summary and developer ticket from the dataset; null when no such fix. */
export function fixTicket(
  dataset: ViewDataset,
  checkId: string,
  fixId: string,
  retestHref: string | null = null,
): FindingTicket | null {
  const input = fixTicketInput(dataset, checkId, fixId, retestHref);
  return input ? findingTicket(input) : null;
}
