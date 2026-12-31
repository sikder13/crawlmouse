/**
 * The approved Home's words (note 057). Figures are not written here: each sentence that names
 * one takes it as an argument, from the check or from the constant that owns it.
 */
import { FREE_PAGES_PER_CHECK } from '../../entitlement-v2';
import { capitalise, count, numberWord, plural } from '../words';

export const HOME_COPY = {
  /** §13: the h1 is unchanged from the live page. */
  h1: 'Can ChatGPT, Claude and Google actually read your site?',
  sub: 'Crawlmouse crawls your site as each of them, shows you what they got back, and keeps checking.',
  formNote: `Free · up to ${count(FREE_PAGES_PER_CHECK)} pages · a few minutes · nothing to install`,
  startFree: 'Start free',
  example: 'Example audit',
  exampleAccount: 'Example account',
  replay: 'Replay',
  /** The AI letter's mark, from the page's mark: "letter coming", "letter coming soon". */
  letterComing: (mark: string) => `letter ${mark.toLowerCase()}`,
  aiLabel: 'AI readability',
  fixOneThing: 'If you fix one thing today',
  demoLabel: (domain: string) => `Example audit of ${domain}, replayed`,
  crawlersScene: 'Fetched as each AI crawler',
  aboutMinutes: (m: number) => `about ${m} minutes`,
  aboutMinutesSentence: (m: number) => `About ${m} minutes`,
  lane: {
    orphans: (n: number) => `${count(n)} orphan ${plural(n, 'page', 'pages')} found`,
    noneBlocked: 'No crawler blocked',
    nothingCount: (n: number, of: number) =>
      `${count(n)} of ${count(of)} AI search crawlers get nothing.`,
    thin: (n: number, more: boolean, noun: string) =>
      `${capitalise(numberWord(n))}${more ? ' more' : ''} AI search ${plural(n, 'crawler gets', 'crawlers get')} ${noun} pages without their text.`,
  },
  crawlSteps: (discovered: number) => [
    'Reading robots.txt and the sitemap',
    `Found ${count(discovered)} pages to read`,
    'Fetching the homepage as a browser',
    'Crawling pages and mapping links',
    'Finding pages nobody links to',
  ],
  finds: {
    orphans: 'orphan pages',
    orphansDetail: 'in the sitemap, linked from nowhere',
    empty: (noun: string) => `${noun} pages empty`,
    emptyDetail: "to crawlers that don't run JavaScript",
    nothing: 'AI search crawlers get nothing',
  },
  loop: {
    kicker: 'The loop',
    kickerNote: (steps: number) =>
      `one example, ${['', 'one', 'two', 'three', 'four', 'five'][steps] ?? steps} steps`,
    h2: 'Audit it. Fix it. Prove it held.',
    sub: (domain: string) =>
      `Follow ${domain} from the first fetch to the alert that keeps it fixed. Every screen below is the product's own.`,
  },
  audit: {
    h2: 'See what each crawler got back.',
    sub: 'Each AI crawler, a sample of pages from every template, from published IPs. Status, headers, first bytes, kept as evidence.',
    tableLabel: 'What each crawler got back, by template',
  },
  words: {
    h2: 'See how much of the page is left.',
    sub: "GPTBot and ClaudeBot don't run JavaScript. We compare what a browser renders with what the crawler receives, page by page, and grade it.",
  },
  fix: {
    h2: 'Get the fix, ready to paste.',
    sub: (rank: number, of: number) =>
      `Fix ${rank} of ${of}, ranked by its estimated effect: the setting, the change, and the command that proves it worked.`,
  },
  proof: {
    h2: 'Prove that it held.',
    sub: 'Mark the fix done and the site is re-checked. The fix closes only when the re-check measures the change.',
    before: (rank: number) => `Example · before Fix ${rank}`,
    what: 'AI crawlers that read the text',
    closesLabel: 'What the re-check must measure',
    closes: 'Fixed, and proven',
    closesNote: (expect: string) => `Only then. The verify command expects ${expect}.`,
  },
  watched: {
    h2: 'Hear about the next break. Only that.',
    sub: 'Weekly on Pro, at the hour you pick. A check that finds a change writes to you once, per site.',
    /** In its place while the daily watch and incidents are on for everyone (`SprintPublic`). */
    subWatched:
      'Watched every day on Pro, with robots.txt read every hour. One message per problem, with the likely cause and the next step.',
    /** The card's label and value, in place of the next weekly check; Pro's plan card says the same. */
    card: { label: 'Watched', looks: 'daily, robots.txt hourly' },
  },
  real: {
    tag: 'A real audit',
    note: (r: { crawlers: number; crawlersAllowed: number; orphans: number; links: number }) =>
      `${count(r.crawlersAllowed)} of ${count(r.crawlers)} AI crawlers allowed, ${count(r.orphans)} orphan ${plural(r.orphans, 'page', 'pages')}, ${count(r.links)} internal links.`,
  },
  pricing: {
    /** §13: unchanged from the live page. */
    h2: 'Free to look. Paid when you want it watched.',
    sub: (trialDays: number) =>
      `Every new account gets Pro for ${trialDays} days, no card. When that ends, nothing you can see is deleted.`,
    compare: 'Compare every feature →',
  },
  close: {
    h2: 'Your grade is a few minutes away.',
  },
} as const;
