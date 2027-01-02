/**
 * VISUAL_PART=k/n: this job checks the k-th of n shares of the preview routes, so the `next dev`
 * behind it compiles only that share. The harness keeps every compiled route (next.config.mjs), and
 * one server holding all of them crossed Next's restart line (used heap above 80% of the limit) in
 * CI: measured at CI's 12,288 MB limit, ~57 MB of live heap per route, a restart after route 132 of
 * 149. A route's query moments share its compiled page, so they stay in one share.
 *
 * Unset, or `1/1`, is every route: local runs, and the production-build steps on next start.
 */
export type Part = { k: number; n: number };

export function parsePart(value: string | undefined): Part {
  if (value === undefined || value === '') return { k: 1, n: 1 };
  const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value.trim());
  if (!m) throw new Error(`VISUAL_PART must be k/n, such as 1/2: got "${value}"`);
  const k = Number(m[1]);
  const n = Number(m[2]);
  if (k > n) throw new Error(`VISUAL_PART ${value}: k must be at most n`);
  return { k, n };
}

/** The route a path compiles: its query string reuses the route's page. */
export const routeOf = (path: string) => path.split('?')[0]!;

/**
 * Whether this share checks a path. Routes in `first` belong to the first share. The others are
 * dealt in the order `routes` lists them, one to each share in turn, so those shares differ in size
 * by at most one route. A route in neither list belongs to the first share, so it is checked once.
 */
export function owner(
  routes: readonly string[],
  part: Part,
  first: readonly string[] = [],
): (path: string) => boolean {
  const pinned = new Set(first.map(routeOf));
  const index = new Map<string, number>();
  for (const path of routes) {
    const route = routeOf(path);
    if (!pinned.has(route) && !index.has(route)) index.set(route, index.size);
  }
  return (path) => {
    const i = index.get(routeOf(path));
    return i === undefined ? part.k === 1 : i % part.n === part.k - 1;
  };
}

/**
 * The preview routes a spec's source names as string literals: a route the specs in ONCE_SPECS open
 * is put in the first share, so the first share's warm-up compiles it. On the two runs where such
 * routes compiled during the checks (dispatches 43445984137 and 43473385588), a motion check's replay
 * did not reach its end on that share; with every route compiled first, as on main, they pass.
 */
export function routesNamedIn(source: string): string[] {
  const found = source.match(/(?<=['"`])\/(?:v2-preview|mail-preview)\/[A-Za-z0-9/_-]*/g) ?? [];
  return [...new Set(found.map(routeOf))];
}

/**
 * An API route a preview's form calls in a spec, and the request the warm-up sends it so that
 * `next dev` compiles it before any test's clock starts (warm-routes.ts). `page` is the preview
 * whose share does the warming. The request is one the route refuses before it spends a rate-limit
 * bucket or calls out; `status` and `code` are what it must answer.
 */
export interface ApiWarmup {
  page: string;
  route: string;
  body: Record<string, unknown>;
  status: number;
  code: string;
}

/**
 * The magic-link route compiled cold inside rule-breaks-controls.spec.ts's bad-address test: on CI
 * run 50460041586 and run 50468606296 the alert waited past its 15 s while the route compiled
 * beside the other worker's pages. Measured locally on a cold `next dev`: the first answer took
 * 1.9 s alone and 6.1 s while three pages compiled; later answers took under 100 ms.
 */
export const API_WARMUPS: readonly ApiWarmup[] = [
  {
    page: '/v2-preview/screens/login',
    route: '/api/auth/magic-link',
    body: { email: 'not-an-email' },
    status: 400,
    code: 'invalid_email',
  },
];

/** Specs that do not loop over the previews: they run in the first share only, not once per share. */
export const ONCE_SPECS = [
  'changes-log-fit.spec.ts',
  'header-one.spec.ts',
  'copy.spec.ts',
  'site-settings-fit.spec.ts',
  // Opens the Pro dashboard preview by name at five widths.
  'sites-table-fit.spec.ts',
  'frames.spec.ts',
  'motion.spec.ts',
  'parity.spec.ts',
  'pricing-motion.spec.ts',
  'product-scroll.spec.ts',
  'reach-product.spec.ts',
  'theme-choice.spec.ts',
  'thread-finish.spec.ts',
  'reference.spec.ts',
  'shell.spec.ts',
  'switch.spec.ts',
  'finish.spec.ts',
  'app-shell.spec.ts',
  // Opens the Pro, Agency and Free dashboard previews by name, for the menu's review pictures (#642).
  'menu-review.spec.ts',
  // Opens the dashboard, Sites, Changes and Settings previews by name, in Chromium and Firefox (#505).
  'app-surfaces.spec.ts',
  // Opens five fix previews by name; run in every share it compiled them cold past page.goto's
  // 120 s in a share that did not own them (#345).
  'fix-narrow.spec.ts',
  // Opens Home and Product by name; run in every share it opened them cold in the two shares that
  // did not own them, and failed there on page.goto (#345, note 166).
  'footer-meets-page.spec.ts',
  // Opens the segment error preview, the four loading previews and two dashboard previews by name
  // (U-1, #773).
  'loading-error-controls.spec.ts',
  // Opens the two client report previews by name (R-1): run once, as fix-narrow.spec.ts is.
  'client-report-table-fit.spec.ts',
  // Opens the same two client report previews and clicks their footer link (R-1).
  'client-report-controls.spec.ts',
  // Opens the fix-cards preview by name and clicks its ticket and Retest cards (S-10, S-14).
  'fix-cards.spec.ts',
  // Opens the Pro dashboard preview by name and uses the rail's Feedback form (#499).
  'feedback-form.spec.ts',
  // Opens the alerts, site and Pro reports previews by name at phone width (#534).
  'mobile-polish.spec.ts',
  // Opens the two before-and-after previews by name, mostly at phone width (#541).
  'before-after-fit.spec.ts',
  // Opens issue #647's six previews by name, at six widths.
  'board-fit.spec.ts',
  // Opens the three incident mail previews by name, for the lab site (S-660).
  'incident-mails.spec.ts',
  // Opens the first results preview by name at six widths (S-643).
  'first-results-fit.spec.ts',
  // Opens eighteen previews by name, at widths of its own. Run in every part, it put those routes on
  // top of each part's own in the last shard's `next dev`, so more parts did not lower that server's
  // peak: 12.28 and 12.36 GB with 0.64 and 0.52 GB available, and the server died, in both attempts
  // of visual-shard (3, 1) in run 53001330026.
  'mid-width.spec.ts',
] as const;

/**
 * The specs in ONCE_SPECS, grouped for the `visual-once` jobs: each group runs once, in its own
 * jobs, instead of in part 1 of every shard's route checks. Specs that open the same preview
 * routes are kept together (pages), so each group's warm-up compiles the routes its specs open.
 * motion: the crawl-screen replays, the slowest of these specs. small: specs that open few preview
 * routes, or none, and mid-width.spec.ts, whose routes fit beside theirs in one server.
 */
export const ONCE_GROUPS = {
  motion: ['frames.spec.ts', 'motion.spec.ts'],
  pages: [
    'header-one.spec.ts',
    'copy.spec.ts',
    'site-settings-fit.spec.ts',
    'parity.spec.ts',
    'pricing-motion.spec.ts',
    'reach-product.spec.ts',
    'theme-choice.spec.ts',
    'thread-finish.spec.ts',
    'app-surfaces.spec.ts',
    'shell.spec.ts',
    'switch.spec.ts',
    'finish.spec.ts',
    'fix-narrow.spec.ts',
    'footer-meets-page.spec.ts',
    'loading-error-controls.spec.ts',
    'client-report-table-fit.spec.ts',
    'client-report-controls.spec.ts',
    'mobile-polish.spec.ts',
    'before-after-fit.spec.ts',
    'board-fit.spec.ts',
    'incident-mails.spec.ts',
  ],
  small: [
    'changes-log-fit.spec.ts',
    'sites-table-fit.spec.ts',
    'product-scroll.spec.ts',
    'reference.spec.ts',
    'app-shell.spec.ts',
    'menu-review.spec.ts',
    'fix-cards.spec.ts',
    'feedback-form.spec.ts',
    'first-results-fit.spec.ts',
    'mid-width.spec.ts',
  ],
} as const satisfies Record<string, readonly (typeof ONCE_SPECS)[number][]>;

export type OnceGroup = keyof typeof ONCE_GROUPS;

export function parseOnceGroup(value: string | undefined): OnceGroup | undefined {
  if (value === undefined || value === '') return undefined;
  if (!Object.hasOwn(ONCE_GROUPS, value)) {
    throw new Error(
      `VISUAL_ONCE_GROUP must be one of ${Object.keys(ONCE_GROUPS).join(', ')}: got "${value}"`,
    );
  }
  return value as OnceGroup;
}
