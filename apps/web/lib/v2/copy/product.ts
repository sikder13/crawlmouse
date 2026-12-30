/**
 * The Product page's words (note 030, the approved design `product-v2.html`, headline 1). Figures
 * are not written here: each one is an argument, read by `view/product.ts` from the example audit
 * or from the plan values.
 *
 * What a sprint feature changes stands beside the sentence it replaces; the view shows it only while
 * every feature it names is on for everyone (`SprintPublic`).
 */
import type { FivePart } from '../monitor/five-parts';
import type { Tagged } from './agencies';
import { count, numberWord, plural } from '../words';

const n = count;

export const PRODUCT_COPY = {
  /** Bare: the root layout's template adds the brand, and the social card draws it itself. */
  title: 'What each AI crawler gets from your site',
  description:
    'Crawlmouse requests your pages as each AI crawler, keeps the response it was sent, and sets it beside what a browser shows, with the reason and the fix.',
  exampleAudit: 'Example audit',
  example: 'Example',
  hero: {
    h1: (rendered: number, got: number) =>
      [
        `Your product page has `,
        n(rendered),
        ` words. ChatGPT's search crawler got `,
        n(got),
        `.`,
      ] as const,
    sub: 'Crawlmouse requests your pages as each AI crawler, keeps the response it was sent, and sets it beside what a browser shows, with the reason and the fix.',
    start: 'Start the audit',
    seeExample: 'See the example audit',
    tablist: 'Choose a crawler',
    tabs: {
      thin: 'Allowed, thin',
      ch: 'Challenged',
      bad: 'Blocked by robots.txt',
      ok: 'Allowed, full',
    },
    targets: {
      product: 'product page',
      home: 'homepage',
      robots: 'robots.txt',
      blog: 'blog post',
    },
    browser: 'What a browser renders',
    received: (ua: string) => `What ${ua} received`,
    words: 'words',
    dotsBrowser: 'Browser',
    dotKey: 'one dot = 10 words',
    cause: {
      thin: (ua: string, pages: number) =>
        `The product template draws its text in the browser. ${ua} does not run JavaScript, so all ${n(pages)} product pages reach it as an empty shell.`,
      ch: (templates: number, why: string | null) =>
        `Bot Fight Mode answers it with a challenge page, on all ${numberWord(templates)} templates.` +
        (why ? ` ${why.split(';')[0]}, so a WAF skip rule does not let it through.` : ''),
      bad: (changed: string, ua: string, alsoTraining: readonly string[]) =>
        `robots.txt changed on ${changed}: its last group disallows every page for ${ua}, so it asks for nothing.` +
        (alsoTraining.length
          ? ` ${alsoTraining.join(' and ')} ${plural(alsoTraining.length, 'is', 'are')} in the same group; ${plural(alsoTraining.length, 'it collects', 'they collect')} training data and ${plural(alsoTraining.length, 'is', 'are')} not scored.`
          : ''),
      ok: (raw: number, rendered: number) =>
        `The blog template renders on the server, so the text is in the HTML: ${n(raw)} of ${n(rendered)} words arrive without JavaScript. Nothing to fix here.`,
    },
    rawNote: (status: number | null, words: number) =>
      `${status ?? ''}${status ? ' · ' : ''}text/html. The example keeps no raw copy of this page; ${n(words)} words of article text were in its HTML.`,
    blogSent: (ua: string) =>
      `Words counted from the audit's no-JavaScript fetch of this page; ${ua} is allowed on the blog template.`,
  },
  chapters: {
    access: {
      h2: 'See what each crawler got back.',
      lead: 'We fetch a sample of pages from every template as each AI crawler, from published IPs, and keep the answer. Select a crawler to see it.',
    },
    grade: {
      h2: 'Know what the grade is made of.',
      lead: 'Two grades. AI readability is three measured parts: whether crawlers get in, how much text reaches them, and the signals they read. Content checks are listed as findings until they are proven. No language model in the engine: the same site gets the same grade every time.',
    },
    fix: {
      h2: 'Get the fix, ready to paste.',
      lead: 'Every fix names the setting, the template or the line, with the command that proves it worked. Ranked by its estimated effect, so the first one is worth the most.',
    },
    proven: {
      h2: 'Know that it held.',
      lead: 'Marking a fix done starts a re-check. The fix closes only when the re-check measures the change; if nothing moved, it stays open and says what the re-check saw.',
    },
    watched: {
      h2: 'Hear about the next break. Only that.',
      lead: 'Pick the day and hour. Each check compares itself with the last one and writes to you once, per site, when a rule you keep on fires.',
      leadWatched:
        'Every paid site is looked at once a day, and its robots.txt is read every hour. Changes with the same cause become one incident and one message: what changed, where, the likely cause and one next step. When it ends, you get one message saying so.',
    },
    audit: {
      h2: (total: string) => `Start to finish in ${total}.`,
      lead: (pages: number) =>
        `The example's first audit, from its own record: ${n(pages)} pages read, every AI crawler tested, one page rendered in a browser, two grades. Yours runs the same way; a free audit takes a few minutes and you can leave the page.`,
    },
    agencies: {
      h2: "Every client's site, watched.",
    },
    how: {
      h2: 'The same site gets the same grade, every time.',
      lead: "Grades come from what we fetched and counted, not from a model's opinion. A check that has not been proven is listed as a finding and kept out of the score, as Quotable is today.",
    },
    plans: {
      h2: 'Every plan, side by side.',
      lead: (days: number) =>
        `Every new account gets Pro for ${days} days. When that ends, nothing you can see is deleted.`,
    },
  },
  crawlers: {
    allowedByRobots: 'allowed by robots.txt',
    notScored: ' · not scored',
    groups: {
      search_engine: 'Search engine',
      ai_search: 'AI search',
      ai_training: 'AI training',
      ai_agent: 'AI agent',
    } as Record<string, string>,
    cause: (verdict: string, cause: string | null) =>
      ({
        cloudflare_1020: 'Cloudflare firewall rule (error 1020)',
        bot_fight_mode: 'Bot Fight Mode challenge',
        client_rendered_template: 'client-rendered product template',
        robots_txt_disallow: 'robots.txt disallows it',
      })[cause ?? ''] ?? (verdict === 'allowed' ? 'robots.txt allows it' : 'see the evidence'),
    noEvidence: (ua: string) =>
      `The example keeps no raw response for ${ua}; what is shown is the check's verdict for it.`,
    labels: {
      verdict: 'Verdict',
      cause: 'Cause',
      page: 'Page',
      status: 'Status',
      text: 'Text received',
      headers: 'Headers',
      sentAs: 'Sent as',
      tested: 'Tested',
      show: 'show',
      hide: 'hide',
    },
  },
  grade: {
    technical: 'Technical SEO',
    ai: 'AI readability',
    letterComing: 'letter',
    parts: {
      access: 'Whether each AI crawler gets the page at all.',
      readable: 'How much text arrives without JavaScript.',
      signals: 'schema.org and Content Signals, read from your pages and robots.txt.',
    },
    scored: 'Scored',
    scoredWhat: 'The three parts together, on the 100-point scale.',
    quotableHead: 'Quotable · findings, not yet in the score',
    quotable: {
      direct_answer_150: 'Products that open with a direct answer',
      question_headings: 'Products that have a heading phrased as a question',
      specs_as_text: 'Products that give their specifications as text',
    },
    of: 'of',
    tableHead: 'Readable text, by template',
    cols: { template: 'Template', text: 'Text without JavaScript', share: 'Share' },
    states: {
      readable: { tone: 'ok', text: 'readable' },
      empty_shell: { tone: 'bad', text: 'empty shell' },
      partial: { tone: 'thin', text: 'partial' },
    } as Record<string, { tone: 'ok' | 'bad' | 'thin'; text: string }>,
    jsOnly: 'links and text only after JavaScript runs',
    pages: (k: number) => `${n(k)} ${plural(k, 'page', 'pages')}`,
    words: (raw: number, rendered: number) => `${n(raw)} of ${n(rendered)} words`,
    foot: (share: number, sampled: number, templates: number) =>
      `Across the site, ${share}% of the text arrives without JavaScript. ${sampled} pages sampled from ${numberWord(templates)} templates; the pages shown are the sample's examples.`,
  },
  fix: {
    carry: (rank: number, of: number) => `Fix ${rank} of ${of} · the one this page follows`,
    crumb: (host: string, section: string, rank: number, of: number) =>
      `${host} / ${section} / Fix ${rank} · ${rank} of ${of}`,
    sections: {
      crawler_access: 'Crawler access',
      without_js: 'Text without JavaScript',
      structure: 'Site structure',
      content: 'Content',
    } as Record<string, string>,
    pages: 'Pages affected',
    effort: 'Effort',
    packet: { context: 'Context', change: 'Change', verify: 'Verify' },
    shippedHead: "When you've shipped it",
    shipped:
      'Mark it done and the site is re-checked. If the number does not move, the fix stays open and says what the re-check saw.',
    markDone: 'Mark done and re-check now',
    take: 'Copy it as a prompt for your coding tool, download it as .md, or email it to your developer.',
  },
  recheck: {
    before: (fix: number) => `Example · Fix ${fix}, marked done`,
    after: 'Example · what the re-check saw',
    done: (when: string) => `Marked done ${when}`,
    rechecked: (when: string) => `Re-checked ${when}`,
    words: (k: number) => `Words a crawler gets on a product page: ${n(k)}`,
    pages: (k: number) => `Affected pages: ${n(k)}`,
    reopened: 'Still open: the re-check measured no change, and says so',
    verified: 'Fixed, and proven',
  },
  watch: {
    account: 'Example account',
    head: 'Alerts · rules, all sites',
    scheduleHead: 'Schedule',
    schedule: (cadence: string, day: string, hour: string) =>
      `${cadence === 'weekly' ? 'Weekly' : 'Monthly'}, ${day} around ${hour}:00`,
    slack: 'Also to Slack',
    from: (when: string) => `From alerts@crawlmouse.com · ${when}`,
    cause: (changed: string, pages: number, trigger: string) =>
      `robots.txt changed ${changed} · ${n(pages)} pages${trigger === 'scheduled' ? ' · found by the weekly check' : ''}`,
    /** The example alert as an incident's message words it: the five parts, by their own labels. */
    parts: (p: {
      host: string;
      ua: string;
      changed: string;
      lines: number;
      rule: string;
      pages: number;
    }): Record<FivePart, string> => ({
      what_changed: `${p.ua} is blocked by robots.txt, which gained ${numberWord(p.lines)} ${plural(p.lines, 'line', 'lines')} on ${p.changed}`,
      where: `${n(p.pages)} ${plural(p.pages, 'page', 'pages')} of ${p.host}`,
      likely_cause: `robots.txt now says "${p.rule}" for ${p.ua}`,
      next_step: `Remove the robots.txt rule that disallows ${p.ua}`,
      what_tested: `robots.txt, for ${p.ua}`,
    }),
    openDiff: 'Open the diff',
    copyFix: 'Copy the fix',
  },
  promises: [
    {
      text: 'Each part reports honestly.|A part we could not measure is shown as withheld or partial, never as a confident number.',
      capabilities: [],
    },
    {
      text: 'A check finishes, or finishes later by itself.|A slow or busy site is waited for and resumed, without you starting it again.',
      capabilities: [],
    },
    {
      text: 'Alerts come only from complete checks.|A check that stops early will not send an alert; it will say what it could not finish.',
      capabilities: [],
    },
    {
      text: 'Every alert is confirmed first.|A change is fetched again before we write, so one bad minute on your server is not an email.',
      capabilities: [],
    },
  ] as Tagged[],
  /** The third and fourth promises as the features each names have them. */
  promisesWatched: {
    unchecked: {
      text: 'A day we could not check is shown as not checked, never as unchanged.|A check that stops early will not send an alert; it will say what it could not finish.',
      capabilities: ['daily_watch'],
    } as Tagged,
    confirmed: (minutes: number): Tagged => ({
      text: `Every urgent alert is confirmed first.|The site is read again ${numberWord(minutes)} minutes later before we write, so one bad minute on your server is not an alert.`,
      capabilities: ['incidents'],
    }),
  },
  log: {
    head: 'audit log · times from the start',
    started: (queued: string) => `audit started · ${queued} in the queue`,
    crawl: (pages: number, templates: number, sampled: number) =>
      `${n(pages)} pages · ${templates} templates · ${sampled} sampled for the crawler tests`,
    graded: (technical: string, ai: string | null, fixes: number) =>
      [`Technical SEO ${technical}`, ai && `AI readability ${ai}`, `${fixes} fixes, ranked`]
        .filter(Boolean)
        .join(' · '),
    ctaHead: 'See your own site.',
    axis: 'times from the start',
    cta: (pages: number, fixes: number) =>
      `Free · up to ${n(pages)} pages · no card · ${numberWord(fixes)} complete fixes on every audit`,
  },
  agency: {
    lead: (sites: number, seats: string, price: string) =>
      `${sites} client sites and ${seats} seats for ${price} a month. See which client needs a call, and send each one a report, weekly or monthly.`,
    leadToday: (sites: number, seats: string, price: string) =>
      `${sites} client sites and ${seats} seats for ${price} a month. See which client needs you this morning, with a weekly report and a proof report for each client.`,
    example: 'Example agency',
    clients: (k: number, of: number) => `Clients · ${k} of ${of}`,
    brand: 'Reports on your domain, with your logo',
    cols: ['Site · client', 'Technical SEO', 'AI readability', 'Since last check', 'Report'],
    withheld: 'withheld',
    partial: 'partial check',
    noChange: 'no change',
    opened: (k: number) => `${k} opened`,
    cadence: (cadence: string, day: string) =>
      cadence === 'weekly' ? `weekly, ${day}` : `monthly, first ${day}`,
    reportHead: (client: string, cadence: string) => `what ${client} receives · ${cadence}`,
    exampleReport: 'Example report',
    preparedFor: (client: string) => `Prepared for ${client}`,
    week: (day: string, agency: string) => `Week of ${day} · sent for ${agency}`,
    detected: (when: string, pages: number) => `Detected ${when} · ${n(pages)} pages`,
    openedTag: 'opened',
    withheldTag: 'withheld',
    withheldWhy: (blocked: number, scored: number) =>
      `This week's check was partial: the site's edge blocked ${numberWord(blocked)} of the ${numberWord(scored)} scored crawlers. Reported as withheld, not guessed.`,
    brandLine: 'Your logo and your domain on this page',
  },
  how: [
    {
      head: 'No language model in the engine.',
      text: 'Status codes, links, text and markup, counted. Nothing generated, so nothing made up.',
    },
    {
      head: 'Same site, same grade.',
      text: 'Run it twice and the grade does not move unless the site did. That is what makes a change worth an alert.',
    },
    {
      head: 'Shown before it counts.',
      text: 'A check that has not been proven on independently judged pages is listed as a finding and not scored. Quotable is that today.',
    },
  ],
  compareCorner: 'Compared on',
  compare: {
    cols: ['Desktop crawler', 'AI-visibility tracker', 'Crawlmouse'],
    rows: [
      [
        'What it fetches',
        'Your pages, as a browser or a user agent you set',
        'Answers from AI assistants to prompts you choose',
        'Your pages, as each AI crawler, from published IPs',
      ],
      [
        'What it tells you',
        'Every technical detail of every page',
        'Whether, and how, AI answers mention you',
        'Whether each AI crawler can get and read your pages, and the fix',
      ],
      [
        'Firewalls and bot managers',
        'Seen only from your own network',
        'Not its question',
        'Seen as each crawler meets them',
      ],
      [
        'Watching',
        'When you run it',
        'On a schedule',
        'On a schedule; one alert per site per change',
      ],
      ['What it does not do', '—', '—', 'Track what AI answers say about you'],
    ],
  },
  /** The Watching row's label, and our cell of it as incidents have it. */
  compareWatchingRow: 'Watching',
  compareWatching:
    'On a schedule; one message per problem, however many pages it touches, and one more when it is fixed',
  plans: {
    corner: 'Plan',
    choose: 'Start',
    month: 'a month',
    rows: {
      price: 'Price',
      sites: 'Sites',
      pages: 'Pages per audit',
      checks: 'Checks',
      fixes: 'Fixes with packets',
      proofs: 'Fixed, and proven',
      alerts: 'Alerts',
      competitors: 'Competitors',
      export: 'Export',
      staging: 'Staging audited on each deploy',
      renders: 'Full JavaScript renders',
      seats: 'Seats',
      reports: 'Client reports',
      brand: 'Your brand and your domain',
    },
    clientSites: (k: number) => `${k} client sites`,
    upTo: (k: number) => `up to ${n(k)}`,
    upToASite: (k: number) => `up to ${n(k)} a site`,
    schedule: { monthly_first_site_only: 'monthly', weekly: 'weekly' } as Record<string, string>,
    everyFix: 'every fix',
    fixesPerAudit: (k: number) => `${numberWord(k)} per audit`,
    everyOne: 'every one',
    proofsShown: (k: number) => `${numberWord(k)} proven fix shown`,
    emailSlack: 'email · Slack',
    emailSlackWebhook: 'email · Slack · webhook',
    emailFirstSite: 'email, first site',
    perSite: (k: number) => `${k} per site`,
    exports: 'PDF, CSV and JSON',
    yes: 'yes',
    none: '—',
    aMonth: (k: number) => `${k} a month`,
    seatsBeyond: (k: number, price: string) => `${k}; ${price} a seat a month beyond`,
    clientReports: 'weekly or monthly, sent for you',
  },
  faq: (days: number, paidPages: number, freeFixes: number, reminderDays: number) => [
    {
      q: `What happens when the ${days} days end?`,
      a: `Nothing you can see is deleted. Your first site keeps monthly checks, ${numberWord(freeFixes)} fixes per audit and its full history on Free. Other sites pause until you choose Pro or remove them. We email you ${numberWord(reminderDays)} ${plural(reminderDays, 'day', 'days')} before.`,
    },
    {
      q: 'How do I cancel?',
      a: 'Any day, with no call: Settings › Plan & billing. The account goes back to Free; nothing you can see is deleted.',
    },
    {
      q: `My site has more than ${n(paidPages)} pages.`,
      a: "The audit stops at your plan's page limit and says so: the result shows how many pages were crawled and that the limit was reached.",
    },
    {
      q: 'Can it audit pages behind a login?',
      a: 'No. Crawlmouse fetches what a crawler without an account gets, which is what AI crawlers get too.',
    },
  ],
  closing: {
    /** The reader's card; the block's other words are CLOSING_COPY's (copy/closing.ts). */
    yours: 'Yours · yourdomain.com',
    h2: "A few minutes from now you'll know what each crawler sees.",
  },
} as const;
