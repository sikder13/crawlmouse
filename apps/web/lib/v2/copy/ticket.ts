/**
 * S-10: the words of a finding's client summary and developer ticket (lib/v2/view/ticket.ts builds
 * them). Each count, URL and template is a parameter filled from the finding; nothing here states a
 * loss of traffic or revenue, and the summary always closes with NOT_MEASURED.
 *
 * A finding type with an entry in TICKET_TEMPLATES gets its own wording. Any other type gets
 * GENERIC_TICKET, whose ticket is marked Needs review.
 */
import { capitalise } from '../words';

/** What a template is given to fill its sentences. */
export interface TicketSlots {
  /** The kind of page the template serves ("product"), or null when the finding names none. */
  kind: string | null;
  /** The example URL, as stored. */
  example: string;
  /** A passing URL to compare with, or null when none was found. */
  passing: string | null;
}

export interface TicketTemplate {
  /** The ticket's heading. */
  title: (s: TicketSlots) => string;
  /** The summary's first sentence: what to review. */
  action: (s: TicketSlots) => string;
  /** The check the pages failed, as a noun phrase after "failed". */
  check: string;
  /** What may follow, hedged. Null says nothing. */
  consequence: string | null;
  /** How to reproduce, after the shared first line naming the example URL. */
  reproduce: (s: TicketSlots) => string[];
  /** Change only what is confirmed. */
  change: (s: TicketSlots) => string[];
  /** What the Prove step records before and after. */
  evidence: string;
}

const code = (s: string) => `\`${s}\``;
const kindOr = (s: TicketSlots, fallback: string) => s.kind ?? fallback;

/** "Compare the original HTML with a passing product, `/x`." or nothing without a passing URL. */
const compare = (s: TicketSlots, what: string): string[] =>
  s.passing === null
    ? []
    : [`Compare ${what} with a passing ${kindOr(s, 'page')}, ${code(s.passing)}.`];

export const TICKET_COPY = {
  needsReview: 'Needs review',
  needsReviewNote:
    'This finding type has no ticket template yet. Confirm it by hand before changing anything.',
  confidence: (label: string) => `Confidence: ${label}`,
  start: (example: string) => `Start with ${code(example)}.`,
  failed: (affected: string, evaluated: string, noun: string, check: string) =>
    `Of ${evaluated} ${noun} evaluated, ${affected} failed ${check}.`,
  affectedField: (affected: string, evaluated: string, noun: string) =>
    `${affected} of ${evaluated} ${noun} evaluated`,
  coverage: (crawled: string, discovered: string | null, all: boolean) =>
    discovered === null
      ? `We crawled ${crawled} pages.`
      : all
        ? `We crawled all ${discovered} discovered pages.`
        : `We crawled ${crawled} of ${discovered} discovered pages.`,
  NOT_MEASURED: 'We have not measured a loss of traffic or AI mentions.',
  prove: (example: string, evidence: string): string[] => [
    `Rerun this rule on ${code(example)}; record the time and ${evidence} before and after.`,
    'Retest the affected URLs in the background; list passes, failures and unavailable separately.',
    'Claim resolution only for confirmed passes.',
  ],
  retest: (href: string | null) =>
    href === null ? 'Retest: not available yet.' : `Retest: ${href}`,
  headings: {
    summary: 'Client summary',
    ticket: 'Developer ticket',
    reproduce: 'Reproduce',
    change: 'Change only what is confirmed',
    prove: 'Prove',
  },
  fields: {
    example: 'Example URL',
    passing: 'Passing comparison',
    affected: 'Affected',
    template: 'Template',
  },
  noPassing: 'none found',
  noTemplate: 'not identified',
  actions: {
    copy: 'Copy as Markdown',
    copied: 'Copied',
    copyRefused: 'This browser did not allow copying; select the text to copy it.',
    send: 'Send by email',
    open: 'Open the ticket',
  },
  /** Free's ticket counter beside the send action. */
  remaining: (left: number, of: number) =>
    left === 0 ? `All ${of} tickets on Free are used.` : `${left} of ${of} tickets left on Free.`,
} as const;

export const GENERIC_TICKET: TicketTemplate = {
  title: () => 'Finding to review',
  action: () => 'Review this finding before acting on it.',
  check: 'this check',
  consequence: null,
  reproduce: (s) => [
    ...compare(s, 'its original HTML'),
    'Confirm the finding by hand before changing anything.',
  ],
  change: () => [
    'Change only what the reproduction confirms.',
    'If nothing is confirmed, review the detector before changing the site.',
  ],
  evidence: 'the result',
};

/** The finding types with their own wording, by `Fix['type']`. */
export const TICKET_TEMPLATES: Readonly<Record<string, TicketTemplate>> = {
  missing_schema_description: {
    title: (s) => `${capitalise(kindOr(s, 'page'))} description missing from structured data`,
    action: (s) => `Review the ${kindOr(s, 'page')} description template.`,
    check: 'the structured-description check',
    consequence: 'Some software reading the page may miss that description.',
    reproduce: (s) => [
      ...compare(s, 'the original HTML'),
      `Inspect the ${capitalise(kindOr(s, 'page'))} entry in JSON-LD for a missing or empty description, a parsing issue, or markup that appears only after JavaScript.`,
    ],
    change: (s) => [
      `If the field is absent, use the ${kindOr(s, 'page')}'s existing description in the server-delivered ${capitalise(kindOr(s, 'page'))} entry.`,
      s.kind === 'product'
        ? 'Preserve price, availability and variants.'
        : "Preserve the entry's other fields.",
      s.kind === 'product'
        ? 'If the field exists, review the detector before changing the store.'
        : 'If the field exists, review the detector before changing the site.',
    ],
    evidence: 'the description field',
  },
  robots_txt_blocks_crawler: {
    title: () => 'robots.txt blocks a crawler',
    action: () => 'Review the robots.txt rules for AI and search crawlers.',
    check: 'the crawler-access check',
    consequence: 'Some crawlers may be told not to read these pages.',
    reproduce: (s) => [
      'Fetch /robots.txt and find the group that matches the named crawler and the rule that matches this URL.',
      ...compare(s, 'that rule'),
    ],
    change: () => [
      'If a rule blocks the crawler and no one chose that, narrow or remove that rule only.',
      'Keep the other groups and the sitemap line as they are.',
      'If no rule matches, review the detector before changing robots.txt.',
    ],
    evidence: 'the matching robots.txt rule',
  },
  edge_rule_blocks_crawler: {
    title: () => 'A firewall or CDN rule blocks a crawler',
    action: () => 'Review the firewall or CDN rules that answer crawlers.',
    check: 'the crawler-access check',
    consequence: 'Some crawlers may receive an error or a challenge instead of the page.',
    reproduce: (s) => [
      "Request it with the named crawler's user agent and note the status and the response.",
      ...compare(s, 'the response'),
      'Find the rule that answered in the CDN or firewall log.',
    ],
    change: () => [
      'If a rule challenges or blocks the crawler, add an exception for that crawler only.',
      'Keep the rule in force for other traffic.',
      'If the response is the page, review the detector before changing the edge.',
    ],
    evidence: 'the status code',
  },
  client_rendered_template: {
    title: (s) => `${capitalise(kindOr(s, 'page'))} text appears only after JavaScript`,
    action: (s) => `Review what the ${kindOr(s, 'page')} template sends from the server.`,
    check: 'the text-without-JavaScript check',
    consequence: 'Software that does not run JavaScript may see little of the page.',
    reproduce: (s) => [
      'Fetch its original HTML without JavaScript.',
      ...compare(s, 'that HTML'),
      'Note which text appears only after JavaScript.',
    ],
    change: () => [
      'Render the main text on the server for this template.',
      'Keep the behaviour that runs after load.',
      'If the text is in the original HTML, review the detector before changing the template.',
    ],
    evidence: 'the word count without JavaScript',
  },
  orphan_pages: {
    title: () => 'Pages with no internal links to them',
    action: () => 'Review how these pages are linked from the rest of the site.',
    check: 'the internal-link check',
    consequence: 'Crawlers that follow links may not reach these pages.',
    reproduce: (s) => [
      'Search the crawled pages for a link to it.',
      ...compare(s, 'how it is linked'),
    ],
    change: () => [
      'Add a link from a relevant, linked page where one belongs.',
      'Keep the existing navigation as it is.',
      'If a link exists in the original HTML, review the detector before changing the site.',
    ],
    evidence: 'the internal links to the page',
  },
  generic_anchor_text: {
    title: () => 'Links whose text does not say where they lead',
    action: () => 'Review the link text on these pages.',
    check: 'the link-text check',
    consequence: 'Readers and software may not learn where these links lead.',
    reproduce: (s) => [
      'List the links whose text does not name where they lead, such as "click here".',
      ...compare(s, 'its link text'),
    ],
    change: () => [
      'Replace generic link text with words that name the destination.',
      'Keep the link targets as they are.',
      'If the text is descriptive, review the detector before changing the copy.',
    ],
    evidence: 'the link text',
  },
  deep_pages: {
    title: () => 'Pages many clicks from the home page',
    action: () => 'Review how many clicks these pages are from the home page.',
    check: 'the click-depth check',
    consequence: 'Crawlers may reach these pages late or not at all.',
    reproduce: (s) => [
      'Trace the shortest link path to it from the home page.',
      ...compare(s, 'that path'),
    ],
    change: () => [
      'Add a link from a shallower, relevant page.',
      'Keep the existing paths as they are.',
      'If a shorter path exists in the original HTML, review the detector before changing links.',
    ],
    evidence: 'the click depth',
  },
  canonical_mismatch: {
    title: () => 'Canonical tags that point elsewhere',
    action: () => 'Review the canonical tags on these pages.',
    check: 'the canonical check',
    consequence: 'Search engines may treat another address as the main one.',
    reproduce: (s) => [
      'Read its canonical link in the original HTML and its final URL after redirects.',
      ...compare(s, 'both'),
    ],
    change: () => [
      "Point the canonical at the page's own preferred address where that is intended.",
      'Keep the canonicals that deliberately name another page.',
      'If the canonical matches, review the detector before changing the template.',
    ],
    evidence: 'the canonical URL',
  },
  redirect_chain: {
    title: () => 'Redirect chains',
    action: () => 'Review the redirects that lead to these pages.',
    check: 'the redirect check',
    consequence: 'Each extra hop slows crawlers, and some stop before the end.',
    reproduce: (s) => ['Request it and list each hop and its status.', ...compare(s, 'the hops')],
    change: () => [
      'Point links and the first redirect straight at the final address.',
      'Keep the redirects in place for old links.',
      'If there is one hop, review the detector before changing redirects.',
    ],
    evidence: 'the list of hops',
  },
  missing_author_date: {
    title: (s) => `${capitalise(kindOr(s, 'page'))} pages without an author or a date`,
    action: (s) => `Review the author and date on the ${kindOr(s, 'page')} template.`,
    check: 'the author-and-date check',
    consequence: 'Software may not tell who wrote the page or when.',
    reproduce: (s) => [
      'Look in its original HTML and JSON-LD for an author and a published or updated date.',
      ...compare(s, 'what it holds'),
    ],
    change: () => [
      'If they are absent, add the existing author and date to the server-delivered markup.',
      'Keep the visible bylines as they are.',
      'If they exist, review the detector before changing the template.',
    ],
    evidence: 'the author and date fields',
  },
  js_only_navigation: {
    title: () => 'Navigation that needs JavaScript',
    action: () => "Review the links in the site's navigation.",
    check: 'the navigation-without-JavaScript check',
    consequence: 'Crawlers that do not run JavaScript may not follow the menu.',
    reproduce: (s) => [
      'Fetch its original HTML and look for plain links in the navigation.',
      ...compare(s, 'that navigation'),
    ],
    change: () => [
      'Render the navigation items as plain links in the original HTML.',
      'Keep the scripted menu working on top.',
      'If the links exist, review the detector before changing the navigation.',
    ],
    evidence: 'the navigation links in the original HTML',
  },
};
