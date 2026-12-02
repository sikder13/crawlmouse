/**
 * Candidate content checks (Quotable, e1 note 008): rules measured against fresh labels before anyone
 * decides whether they belong in the product. Nothing in the pipeline imports this module. A candidate is
 * not a `ContentCheck` (packages/types/src/v2/enums.ts), so it cannot reach `page_results.content_failures`,
 * whose database check lists the five content checks by name. Making one a check is a contract change,
 * a migration and a worker release, after the owner rules on its measurement.
 * candidates.test.ts asserts each candidate is unscored and absent from CONTENT_CHECKS and the contract.
 */
import * as cheerio from 'cheerio';
import type { PageVerdict } from './checks.js';
import { readPage } from './read.js';
import { CHROME } from './thresholds.js';

/** The levels (1 to 6) of the headings with text outside site chrome, in document order. */
export interface Outline {
  levels: number[];
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The page's heading outline as the content reader sees the page: script, style and site chrome
 * (CHROME) set aside, and a heading without text skipped. Null for a page served for JavaScript to fill
 * in (readPage's `client_rendered`): its headings are not in the HTML that was read.
 */
export function readOutline(html: string): Outline | null {
  if (readPage(html).client_rendered) return null;
  const $ = cheerio.load(html);
  $('script, style, noscript, template, svg').remove();
  $(CHROME).remove();
  const levels: number[] = [];
  $('body')
    .find('h1, h2, h3, h4, h5, h6')
    .each((_, el) => {
      if (squash($(el).text()) !== '') levels.push(Number(el.tagName.toLowerCase().charAt(1)));
    });
  return { levels };
}

/**
 * Heading levels in order: exactly one H1, and no heading more than one level deeper than the heading
 * before it (an h2 followed by an h4 skips a level; going back up by any number does not). Applies to a
 * page with two headings or more; a page with fewer has no order to judge.
 */
export function headingOrder(outline: Outline | null): PageVerdict {
  if (outline === null) return 'unread';
  const { levels } = outline;
  if (levels.length < 2) return 'not_applicable';
  if (levels.filter((l) => l === 1).length !== 1) return 'fail';
  for (let i = 1; i < levels.length; i++) if (levels[i]! > levels[i - 1]! + 1) return 'fail';
  return 'pass';
}

export const CANDIDATE_CHECKS = {
  heading_order: {
    read: readOutline,
    judge: headingOrder,
    scored: false,
  },
} as const satisfies Record<
  string,
  {
    read: (html: string) => Outline | null;
    judge: (o: Outline | null) => PageVerdict;
    scored: false;
  }
>;
