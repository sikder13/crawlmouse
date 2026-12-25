/**
 * Every place a rebuilt screen's visible text differs from its locked HTML, and why. The lock
 * comparisons (__tests__/v2/screens.test.tsx, tests/visual/copy.spec.ts) apply each entry to the
 * locked text and then require the two to be equal, so a difference not listed here fails, and an
 * entry whose locked text no longer appears fails too. The PR's "FACTS over screen" section is
 * rendered from this list.
 *
 * Kinds:
 * - `facts`: FACTS-proposed.md corrects the screen; `source` names the decision.
 * - `fixture`: the contract fixture contradicts unmarked locked copy (D6), or the contract holds
 *   no field for it; `source` says how.
 * - `a11y`: the locked text cannot pass the accessibility checks as typed; `source` names the
 *   axe finding.
 * - `ruling`: the owner ruled on the screen, or the step's brief leaves the element out; `source`
 *   names the ruling or the brief.
 * The segment pages' entries live in copy/segment-*.ts, one file per page, and are listed here.
 * Elements the brief adds (`data-v2-addition` in the markup) are left out of the comparison and
 * listed in ADDITIONS instead.
 */

import { ACCESS_ADDITIONS, ACCESS_CHANGES } from './copy/segment-access';
import { AUDIT_HEAD_CHANGES } from './copy/audit-head';
import { CHANGES_ADDITIONS, CHANGES_CHANGES } from './copy/segment-changes';
import { CONTENT_ADDITIONS, CONTENT_CHANGES } from './copy/segment-content';
import { DASHBOARD_ADDITIONS, DASHBOARD_CHANGES } from './copy/dashboard';
import { SITE_ADDITIONS, SITE_CHANGES } from './copy/site';
import { NOTICE_ADDITIONS } from './copy/notices';
import { ALERTS_ADDITIONS, ALERTS_CHANGES } from './copy/alerts';
import { REPORTS_ADDITIONS, REPORTS_CHANGES } from './copy/reports';
import { SETTINGS_ADDITIONS, SETTINGS_CHANGES } from './copy/settings';
import { TRIAL_END_ADDITIONS, TRIAL_END_CHANGES } from './copy/trial-end';
import { FIX_ADDITIONS, FIX_CHANGES } from './copy/fix';
import { LINK_MAP_ADDITIONS, LINK_MAP_CHANGES } from './copy/link-map';
import { NOJS_ADDITIONS, NOJS_CHANGES } from './copy/segment-nojs';
import { SIGNALS_ADDITIONS, SIGNALS_CHANGES } from './copy/segment-signals';
import { STRUCTURE_ADDITIONS, STRUCTURE_CHANGES } from './copy/segment-structure';
import {
  ACCOUNT_DOOR_ADDITIONS,
  ACCOUNT_DOOR_CHANGES,
  PAGE_LIMIT_SOURCE,
} from './copy/account-door';
import { CLIENT_ADDITIONS, CLIENT_CHANGES, MATRIX_ADDITIONS, MATRIX_CHANGES } from './copy/agency';
import { ZONE_CHANGES } from './copy/zones';
import { CLIENT_REPORTS_ADDITIONS, CLIENT_REPORTS_CHANGES } from './copy/client-reports';
import { SEATS_ADDITIONS, SEATS_CHANGES } from './copy/seats';
import { formatPlanPrice } from './copy/plan-price';
import { planPages } from './copy/pricing';

export type LockedScreen =
  | 'signup'
  | 'check-email'
  | 'check-email-no-audit'
  | 'home'
  | 'result'
  | 'crawl'
  | 'segment-access'
  | 'segment-nojs'
  | 'segment-structure'
  | 'segment-content'
  | 'segment-signals'
  | 'segment-changes'
  | 'fix'
  | 'link-map'
  | 'dashboard-day0'
  | 'dashboard'
  | 'site'
  | 'alerts'
  | 'reports'
  | 'settings'
  | 'trial-end'
  | 'agency-matrix'
  | 'agency-client'
  | 'agency-seats'
  | 'agency-reports';

export interface CopyChange {
  screen: LockedScreen;
  kind: 'facts' | 'fixture' | 'a11y' | 'ruling';
  locked: string;
  rendered: string;
  source: string;
  /** Applies to every occurrence on the screen, not only the first. */
  all?: boolean;
  /**
   * The locked text sits in a column the locked page hides on a phone (its `.hm` class), so the
   * phone-width comparison leaves the entry out; every other reading still applies it.
   */
  hiddenOnPhone?: boolean;
  /**
   * The reverse: text the locked page hides on a phone and ours shows there (data, owner ruling
   * 2026-11-08), so only the phone-width comparison applies the entry.
   */
  onlyOnPhone?: boolean;
}

/** Why a screen shows Agency's price where its artboard says $69 (CC-39 ruling 4). */
const AGENCY_PRICE_SOURCE = `Owner ruling of 2026-11-03 (D-2026-11-03-2): Agency is ${formatPlanPrice('agency')} a month, read from lib/billing/prices.ts (CC-39 ruling 4)`;

/** Why a segment's back or next link names Links and pages, which came after the lock. */
const LINKS_TAB_SOURCE =
  'V2R register, row 5 (CTO rulings of 2026-11-24): the Links and pages tab sits between Site structure and Content';

const BASE_CHANGES: CopyChange[] = [
  // ── The Links and pages tab, between Site structure and Content ──────────────────────────
  {
    screen: 'segment-structure',
    kind: 'ruling',
    locked: 'Next: Content an answer engine can quote · 58',
    rendered: 'Next: Links and pages · no 404 or 410',
    source: LINKS_TAB_SOURCE,
  },
  {
    screen: 'segment-content',
    kind: 'ruling',
    locked: 'Back: Site structure',
    rendered: 'Back: Links and pages',
    source: LINKS_TAB_SOURCE,
  },
  // ── Home ──────────────────────────────────────────────────────────────────────────────────
  {
    screen: 'home',
    kind: 'ruling',
    locked: 'Agency $69 a month',
    rendered: `Agency ${formatPlanPrice('agency')} a month`,
    source: AGENCY_PRICE_SOURCE,
  },
  {
    screen: 'home',
    kind: 'ruling',
    locked: 'Five sites, checked weekly.',
    rendered: `Five sites, up to ${planPages('pro', true)} a site, checked weekly.`,
    source: PAGE_LIMIT_SOURCE,
  },
  {
    screen: 'home',
    kind: 'ruling',
    locked: 'Twenty-five client sites, five seats,',
    rendered: `Twenty-five client sites, up to ${planPages('agency', true)} a site, five seats,`,
    source: PAGE_LIMIT_SOURCE,
  },
  {
    screen: 'home',
    kind: 'fixture',
    locked: 'Three fixes take it to A-.',
    rendered: 'Two fixes take it to A-.',
    source:
      'The fixture’s fixes 3 and 5 add 4 + 2 SEO points: 79 → 85, the A- floor, in two fixes, not three.',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'AI visibility',
    rendered: 'AI readability',
    source: 'FACTS A1',
    all: true,
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'GPTBot is blocked by a firewall rule; PerplexityBot gets a challenge page.',
    rendered: 'PerplexityBot gets a challenge page.',
    source:
      'FACTS I6: the AI readability grade counts the four scored crawlers; GPTBot is not one.',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'Googlebot 200 200 100% nothing, it renders JavaScript',
    rendered:
      'Googlebot allowed allowed 100% nothing: robots.txt allows it and it renders JavaScript',
    source: 'FACTS B2 (Home row)',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'GPTBot 403 403 0%',
    rendered: 'GPTBot blocked by a rule blocked by a rule 0%',
    source: 'FACTS I2: verdicts, not status codes, in a crawler cell',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'ClaudeBot 200 empty shell 31%',
    rendered: 'ClaudeBot allowed allowed, thin 31%',
    source: 'FACTS I2',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'PerplexityBot challenge challenge 0%',
    rendered:
      'PerplexityBot challenged: the real crawler may pass challenged: the real crawler may pass 0%',
    source: 'FACTS I2 and B8: a challenge is not "blocked", and takes the ○ glyph',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'Bot Fight Mode GPTBot and ClaudeBot',
    rendered:
      'Bot Fight Mode Tested with tagged user agents from published IPs — crawlmouse.com/bot. GPTBot and ClaudeBot',
    source: 'FACTS D1: one line under every crawler table',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'Crawlmouse requests each page as each crawler and keeps the answer',
    rendered:
      'Crawlmouse requests a sample of pages from every template as each AI crawler and keeps the answer',
    source:
      'FACTS I1 (each AI crawler is tested on a sample of at most 50 pages across every template) and I6 (search engines are read from robots.txt, not fetched)',
  },
  {
    screen: 'home',
    kind: 'fixture',
    locked: 'Things break quietly, on a Tuesday, after a plugin update.',
    rendered: 'Things break quietly, after a plugin update.',
    source:
      'The fixture’s change, the example beside it, was made on a Thursday and found on a Friday; the lock’s Tuesday matched its own example, not this one.',
  },
  {
    screen: 'home',
    kind: 'fixture',
    locked: 'GPTBot sees 134',
    rendered: 'ClaudeBot sees 134',
    source:
      'The fixture’s access tests: GPTBot gets 403 on every sampled page, so it sees no words; ClaudeBot, named in the heading and the table above, is let in and reads the product template thin.',
  },
  {
    screen: 'home',
    kind: 'fixture',
    locked: 'ClaudeBot is now blocked Tue 08:12',
    rendered: 'Claude-SearchBot is now blocked Fri 06:02',
    source:
      'The fixture’s change record: Claude-SearchBot first, detected Fri 06:02 in the account’s zone. FACTS l.67 reads “ClaudeBot only” and leaves the change to the fixture owner, whose record names both.',
  },
  {
    screen: 'home',
    kind: 'fixture',
    locked: 'robots.txt changed at 07:40',
    rendered: 'robots.txt changed Thu 19:40',
    source: 'The fixture’s change record (FACTS: robots.txt changed Thu 19:40).',
  },
  {
    screen: 'home',
    kind: 'fixture',
    locked: 'User-agent: ClaudeBot - Allow: / + Disallow: /',
    rendered: '+ User-agent: ClaudeBot + User-agent: Claude-SearchBot + Disallow: /',
    source:
      'The fixture’s diff: a group for both crawlers was added; nothing was removed. FACTS l.67 leaves the change to the fixture owner.',
  },
  {
    screen: 'home',
    kind: 'facts',
    locked: 'When that ends, nothing is deleted.',
    rendered: 'When that ends, nothing you can see is deleted.',
    source: 'FACTS A6',
  },
  // ── Result (both themes) ──────────────────────────────────────────────────────────────────
  // A locked sentence changed for two reasons is two entries, one per kind, applied in order.
  {
    screen: 'result',
    kind: 'ruling',
    locked: 'your own brand, $69 a month.',
    rendered: `your own brand, ${formatPlanPrice('agency')} a month.`,
    source: AGENCY_PRICE_SOURCE,
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked: 'Three fixes take it to A-; one of them is open now.',
    rendered: 'Two fixes take it to A-; one of them is open now.',
    source: 'As on Home: 79 + 4 + 2 = 85, the A- floor.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'AI visibility',
    rendered: 'AI readability',
    source: 'FACTS A1',
    all: true,
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: "Two AI crawlers never get past Cloudflare's bot defences;",
    rendered: 'PerplexityBot gets a challenge page;',
    source:
      'FACTS I6 (the grade counts the four scored crawlers; GPTBot is not one) and I2 (a challenge is not blocked); FACTS marks this count and verb ENGINE-DERIVED, and of the four the fixture challenges one.',
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked: 'product pages are empty to the rest.',
    rendered: 'product pages are empty to the other three.',
    source:
      'The fixture: the three scored crawlers that get in read the product template thin, and the sentence names how many.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: '2 of 6 blocked',
    rendered: '1 blocked · 1 challenged',
    source:
      'FACTS I2 and the crawler-matrix line: under the new vocabulary a challenge is not "blocked", and the headline count is ENGINE-DERIVED.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'GPTBot is refused by a firewall rule;',
    rendered: 'GPTBot is blocked by a firewall rule;',
    source: 'FACTS I2: "blocked" is the word for blocked_by_ua_rule.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: "Google, Bing, Claude and OpenAI's search bot get in.",
    rendered: 'The other four AI crawlers get in; Googlebot and Bingbot are allowed by robots.txt.',
    source:
      'FACTS I6: six AI crawlers are tested, and Googlebot and Bingbot are counted by robots.txt, never a live verdict.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: '6 crawlers × 214 pages',
    rendered: '6 AI crawlers (4 scored), 2 search engines by robots.txt',
    source:
      'FACTS B2, the Overview door row; its sampled-page count is in the coverage line under the door.',
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked: '1 fix open · 1 on Pro',
    rendered: '1 fix open',
    source:
      'The fixture has one crawler-access fix, and it is open (FACTS I10 took Web Bot Auth, the Pro one, off the fix list).',
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked: 'Homepage and blog are fine.',
    rendered: 'Homepage, collections and blog are fine.',
    source:
      'The fixture: the AI crawlers read every template in full except products, so collections are fine too.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'Top 25 pages measured',
    rendered: 'Every page measured with Pro',
    source:
      'FACTS K9 and I1 ("measured without JavaScript; every page with Pro"); the sampled-page count is in the coverage line.',
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked: "Blog posts answer their titles in the first paragraph; product pages don't.",
    rendered:
      "The homepage and blog posts answer their titles in the first paragraph; collection pages and product pages don't.",
    source:
      'The fixture’s direct-answer rates: the homepage 1 of 1 and blog 11 of 13 answer; collections 9 of 42 and products 31 of 158 do not.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'Headings skip levels on 41 pages.',
    rendered: 'Few headings are phrased as questions.',
    source: 'FACTS B5, the Overview Content door row.',
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked: 'Schema is present on products.',
    rendered: 'Schema is present on every template.',
    source: 'The fixture’s schema check passes on 214 of 214 pages, on every template.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'No Web Bot Auth directory, no llms.txt, no MCP server card.',
    rendered:
      'No llms.txt, no MCP server card, no markdown negotiation, no agent skills index. Web Bot Auth: Cloudflare can verify signed crawlers; we cannot test this from outside yet.',
    source:
      'FACTS I10 (Web Bot Auth is not a missing item, and its wording) and the FACTS Signals line, which lists markdown negotiation and the agent skills index as absent.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'Weighted by what engines actually use.',
    rendered: 'Schema and Content Signals count; the other five do not yet.',
    source: 'FACTS B5, the Overview Signals door row.',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'Fourteen fixes, in order of impact 3 open now 11 on Pro',
    rendered: 'Thirteen fixes, in order of impact 3 open now 10 on Pro',
    source: 'FACTS I10',
  },
  {
    screen: 'result',
    kind: 'fixture',
    locked:
      'Generic anchor text on 6 pages +2 SEO See with Pro 3 pages deeper than three clicks +1 SEO',
    rendered:
      'Replace the generic anchor text on 6 pages +2 SEO See with Pro Open every product page with a two-sentence answer AI after fixes 1 and 2',
    source:
      'The fixture’s fix titles, in its rank order (rank 5, then rank 6). The rank-6 fix is a content fix whose AI readability effect waits on fixes 1 and 2 (`ai_readability_pending_on`), so its row says so rather than giving a Technical SEO figure (owner ruling, 2026-11-05).',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'Nine more, grouped by type',
    rendered: 'Eight more, grouped by type',
    source: 'FACTS I10',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'All fourteen, and this site checked every week.',
    rendered: 'All thirteen, and this site checked every week.',
    source: 'FACTS I10',
  },
  {
    screen: 'result',
    kind: 'facts',
    locked: 'nothing is deleted after.',
    rendered: 'nothing you can see is deleted after.',
    source: 'FACTS A6',
  },
  // ── Crawl, at the locked moment (0:47) ───────────────────────────────────────────────────
  {
    screen: 'crawl',
    kind: 'facts',
    locked: 'Fetching each page as 6 crawlers',
    rendered: 'Fetching a sample of pages as each AI crawler',
    source: 'FACTS B8',
  },
  {
    screen: 'crawl',
    kind: 'facts',
    locked:
      'That email keeps the audit beyond 24 hours and creates a free account with 14 days of Pro. It also signs you in — no password.',
    rendered: 'That email opens the result for 30 days, and nothing else.',
    source:
      'FACTS J7 and the owner’s ruling on D8: the result email opens the result for 30 days and nothing else.',
  },
  {
    screen: 'crawl',
    kind: 'ruling',
    locked: 'Usually about two minutes. You can leave this page; the result keeps building.',
    rendered: '0:47 elapsed, 128 pages so far. You can leave this page; the result keeps building.',
    source:
      'Owner ruling, the CC-42A brief, decision 4 (2026-11-17): the time estimate was false under load (CC-GL D5), so the note is rendered from the elapsed time and the pages so far',
  },
];

export const COPY_CHANGES: CopyChange[] = [
  ...AUDIT_HEAD_CHANGES,
  ...BASE_CHANGES,
  ...ACCESS_CHANGES,
  ...NOJS_CHANGES,
  ...STRUCTURE_CHANGES,
  ...CONTENT_CHANGES,
  ...SIGNALS_CHANGES,
  ...CHANGES_CHANGES,
  ...FIX_CHANGES,
  ...LINK_MAP_CHANGES,
  ...ACCOUNT_DOOR_CHANGES,
  ...DASHBOARD_CHANGES,
  ...SITE_CHANGES,
  ...ALERTS_CHANGES,
  ...REPORTS_CHANGES,
  ...SETTINGS_CHANGES,
  ...TRIAL_END_CHANGES,
  ...MATRIX_CHANGES,
  ...CLIENT_CHANGES,
  ...SEATS_CHANGES,
  ...CLIENT_REPORTS_CHANGES,
  // Last: a time another entry writes is zoned as well (D-17).
  ...ZONE_CHANGES,
];

export interface Addition {
  screen: string;
  what: string;
  source: string;
}

/** What the brief adds that no locked screen has; marked `data-v2-addition` where it renders. */
const BASE_ADDITIONS: Addition[] = [
  {
    screen: 'result, segments, fix, link-map',
    what: 'The Links and pages tab and the Broken links and page basics door (row 5)',
    source: 'V2R register, row 5 (CTO rulings of 2026-11-24)',
  },
  {
    screen: 'home, result',
    what: 'The evidence class beside each verdict',
    source: 'CC-22 brief, scope 1',
  },
  {
    screen: 'result',
    what: 'A coverage line on each door: the pages it tested, or, on a door that reads no pages, what it read',
    source: 'CC-22 brief, scope 1',
  },
  {
    screen: 'result',
    what: 'The clean-bill and withheld variants: a crawler table, a competitor offer without numbers',
    source: 'CC-22 brief, scope 1; owner ruling on the competitor box',
  },
  {
    screen: 'result',
    what: 'Loading, not-started, failed and expired states',
    source: 'CC-22 brief, scope 4',
  },
  { screen: 'home', what: 'Inline errors under the address field', source: 'CC-22 brief, scope 3' },
  {
    screen: 'crawl',
    what: 'Milliseconds on each fetch-log line',
    source: 'CC-22 brief, scope 2; D4',
  },
  { screen: 'crawl', what: 'The "Found so far" strip under the steps', source: 'D4' },
  {
    screen: 'crawl',
    what: 'The six AI crawlers’ verdicts, from the start of the crawler tests',
    source: 'CC-22 brief, scope 2; D4',
  },
  { screen: 'crawl', what: 'The grade reveal and its result button, at the end', source: 'D4, D7' },
  {
    screen: 'crawl',
    what: 'Once the audit has ended, the header says so: “Audited”, “The result is ready.”, and “See the result” where “Cancel this audit” was',
    source: 'Design review: the locked header describes an audit still running',
  },
  {
    screen: 'crawl',
    what: 'Pressing “Cancel this audit” on a real audit asks “Cancel this audit?” in its place, with “Yes, cancel” and “Keep the audit”; the audit is cancelled by the first',
    source: 'Issue #519 (UI-7)',
  },
  { screen: 'crawl', what: 'An error under the email field', source: 'CC-22 brief, scope 5' },
  {
    screen: 'result',
    what: 'On the "What changed since last time" door of a re-check, each resolution that stands verified, with a "Fixed, and proven" link to its proof card; the door is then not itself a link',
    source: 'Note 012 (row 22 proof card reach)',
  },
  {
    screen: 'site',
    what: 'Under the Fixes table, "Fixed, and proven": the fixes verified at the latest check or in the last 30 days, each with its proof card’s lines (where the plan shows the card) and a link to it',
    source: 'Note 012 and its rulings in note 013',
  },
];

export const ADDITIONS: Addition[] = [
  ...BASE_ADDITIONS,
  ...ACCESS_ADDITIONS,
  ...NOJS_ADDITIONS,
  ...STRUCTURE_ADDITIONS,
  ...CONTENT_ADDITIONS,
  ...SIGNALS_ADDITIONS,
  ...CHANGES_ADDITIONS,
  ...FIX_ADDITIONS,
  ...LINK_MAP_ADDITIONS,
  ...ACCOUNT_DOOR_ADDITIONS,
  ...DASHBOARD_ADDITIONS,
  ...SITE_ADDITIONS,
  ...NOTICE_ADDITIONS,
  ...ALERTS_ADDITIONS,
  ...REPORTS_ADDITIONS,
  ...SETTINGS_ADDITIONS,
  ...TRIAL_END_ADDITIONS,
  ...MATRIX_ADDITIONS,
  ...CLIENT_ADDITIONS,
  ...SEATS_ADDITIONS,
  ...CLIENT_REPORTS_ADDITIONS,
];

/**
 * Text the brief adds inside a line the lock already has, where wrapping it in a marked element
 * would make the line move as it changes: removed from the rendered side before comparing.
 */
export const ADDED_TEXT: { screen: LockedScreen; pattern: RegExp; what: string }[] = [
  { screen: 'crawl', pattern: /\s· [\d,]+\sms/g, what: 'Milliseconds on each fetch-log line' },
];

/** The rendered text without the added text registered for `screen`. */
export function withoutAddedText(rendered: string, screen: LockedScreen): string {
  return ADDED_TEXT.filter((a) => a.screen === screen).reduce(
    (t, a) => t.replace(a.pattern, ''),
    rendered,
  );
}

/**
 * The locked text with this screen's changes applied; throws on an entry that matches nothing.
 * `phone`: the text is a phone-width reading, which leaves out the `hiddenOnPhone` entries.
 */
export function applyChanges(
  locked: string,
  screen: LockedScreen,
  squash = (s: string) => s,
  { phone = false }: { phone?: boolean } = {},
): string {
  let text = locked;
  const applies = (x: CopyChange) =>
    x.screen === screen && !(phone && x.hiddenOnPhone) && !(!phone && x.onlyOnPhone);
  for (const c of COPY_CHANGES.filter(applies)) {
    const from = squash(c.locked);
    if (!text.includes(from))
      throw new Error(`Copy change no longer matches the locked ${screen}: "${c.locked}"`);
    text = c.all
      ? text.split(from).join(squash(c.rendered))
      : text.replace(from, squash(c.rendered));
  }
  return text;
}
