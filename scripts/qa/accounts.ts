/**
 * The QA account set (CC-38 D1; the design is notes' launch-readiness §4): who each test account is,
 * which account it lands on, its sites, its seat and the plan `--billing` gives it. Data only; the
 * seed (./seed.ts) reads it.
 *
 * Every host is in `QA_HOSTS`. Besides the owner's two domains they are subdomains of
 * `lab.crawlmouse.com`, named by the role the site plays, so a production seed checks no third
 * party's site on a schedule (docs/specs/v2/38-launch-qa.md, Q7). The lab sites are static fixtures
 * in `fixtures/qa-lab/sites/<label>/`, served by host from the Vercel project `crawlmouse-qa-lab`;
 * `./accounts.test.ts` holds this list, those folders and their routes to one another.
 */

export const QA_KEYS = [
  'free',
  'protrial',
  'pro',
  'agency',
  'agency-dev',
  'agencytrial',
  'demo',
] as const;
export type QaKey = (typeof QA_KEYS)[number];

export const QA_HOSTS = {
  nahltech: 'nahltech.com',
  crawlmouse: 'crawlmouse.com',
  healthy: 'healthy.lab.crawlmouse.com',
  appShell: 'app-shell.lab.crawlmouse.com',
  cfBlocked: 'cf-blocked.lab.crawlmouse.com',
  clients: [1, 2, 3, 4, 5, 6].map((n) => `client-${n}.lab.crawlmouse.com`),
  // The Agency trial's client has a host of its own: a Free account's first audit counts against
  // its host's hourly bucket, which qa+agency's first client would otherwise share on every reset.
  trialClient: 'trial-client-1.lab.crawlmouse.com',
  demo: [1, 2, 3].map((n) => `demo-${n}.lab.crawlmouse.com`),
  // No account holds this one: journey J0.8g checks it directly (fixtures/qa-lab/api/slow.mjs).
  slow: 'slow.lab.crawlmouse.com',
  // The daily sentinel's journey step (J2.4i) keeps this one on new Pro and Free accounts it makes:
  // its robots.txt disallows GPTBot during odd UTC hours (fixtures/qa-lab/api/sentinel.mjs).
  sentinel: 'sentinel.lab.crawlmouse.com',
  // The same function's daily twin: its robots.txt disallows GPTBot on even UTC days, so a site whose
  // daily look falls in an even hour meets a block too (inbox c/025). No account holds it yet.
  sentinelDaily: 'sentinel-b.lab.crawlmouse.com',
  // The same function's blip (owner rule R4): GPTBot refused in minutes 0 to 9 of each UTC hour, for an
  // alert's second read to disagree with. No account holds it yet.
  sentinelBlip: 'sentinel-blip.lab.crawlmouse.com',
  // No account holds these either: the large lab, about 2,500 pages rendered by one function
  // (fixtures/qa-lab/api/large.mjs), on four hosts that answer fast, slowly, and throttled with and
  // without Retry-After. For the large-crawl design study (inbox 067).
  large: 'large.lab.crawlmouse.com',
  largeSlow: 'large-slow.lab.crawlmouse.com',
  largeThrottle: 'large-throttle.lab.crawlmouse.com',
  largeThrottleBare: 'large-throttle-bare.lab.crawlmouse.com',
  // The large lab's pages each after 4 s (note 046), so a check runs out of time before it reads the
  // site: the lab for owner rule R1. No account holds it.
  largeCrawlSlow: 'large-crawl-slow.lab.crawlmouse.com',
  // The large lab's pages, 429 to every path but the home page, five departments and the site's files
  // (S-614), so a check is refused after the first few pages. No account holds it.
  largeRefuse: 'large-refuse.lab.crawlmouse.com',
  // No account holds this one either: 2,000 pages of about 100 links each, about 200,000 edges,
  // rendered by one function (fixtures/qa-lab/api/dense.mjs), for the persist work (c/038).
  dense: 'dense.lab.crawlmouse.com',
  // Row 22's lab (c/043): a blog whose article byline is gone on even UTC days and back on odd ones,
  // so a check raises missing_author_date and the next day's verifies it (fixtures/qa-lab/api/fixme.mjs).
  fixme: 'fixme.lab.crawlmouse.com',
} as const;

/** Where the person's work lives: their own account, a second (agency) account, or a seat on one. */
export type Home =
  | { kind: 'personal' }
  | { kind: 'agency'; name: string }
  | { kind: 'seat'; on: QaKey; role: 'developer'; clients: 'first' };

/** The plan `--billing` opens a Checkout for; null for an account that stays on what part (a) gives. */
export type QaPlan = { plan: 'pro' | 'agency'; interval: 'month'; trial: boolean } | null;

export interface QaAccount {
  key: QaKey;
  /** The state the set is meant to hold once both parts have run. */
  state: string;
  home: Home;
  sites: readonly string[];
  /** Part (a) starts the no-card Pro trial through the real trial function. */
  proTrial: boolean;
  billing: QaPlan;
}

export const QA_ACCOUNTS: readonly QaAccount[] = [
  {
    key: 'free',
    state: 'Free after trial',
    home: { kind: 'personal' },
    sites: [QA_HOSTS.nahltech],
    proTrial: false,
    billing: null,
  },
  {
    key: 'protrial',
    state: 'Pro trial, day 1',
    home: { kind: 'personal' },
    sites: [QA_HOSTS.crawlmouse],
    proTrial: true,
    billing: null,
  },
  {
    key: 'pro',
    state: 'Pro, paid monthly',
    home: { kind: 'personal' },
    sites: [
      QA_HOSTS.crawlmouse,
      QA_HOSTS.nahltech,
      QA_HOSTS.healthy,
      QA_HOSTS.appShell,
      QA_HOSTS.cfBlocked,
    ],
    proTrial: false,
    billing: { plan: 'pro', interval: 'month', trial: false },
  },
  {
    key: 'agency',
    state: 'Agency, paid',
    home: { kind: 'agency', name: 'QA Agency' },
    sites: QA_HOSTS.clients,
    proTrial: false,
    billing: { plan: 'agency', interval: 'month', trial: false },
  },
  {
    key: 'agency-dev',
    state: 'developer seat on qa+agency, scoped to one client',
    home: { kind: 'seat', on: 'agency', role: 'developer', clients: 'first' },
    sites: [],
    proTrial: false,
    billing: null,
  },
  {
    key: 'agencytrial',
    state: 'Agency trial, card on file',
    home: { kind: 'agency', name: 'QA Agency Trial' },
    sites: [QA_HOSTS.trialClient],
    proTrial: false,
    billing: { plan: 'agency', interval: 'month', trial: true },
  },
  {
    key: 'demo',
    state: 'Agency, for sales calls and videos',
    home: { kind: 'agency', name: 'Demo Agency' },
    sites: QA_HOSTS.demo,
    proTrial: false,
    billing: { plan: 'agency', interval: 'month', trial: false },
  },
];

export function qaAccount(key: QaKey): QaAccount {
  const a = QA_ACCOUNTS.find((x) => x.key === key);
  if (!a) throw new Error(`no QA account ${key}`);
  return a;
}
