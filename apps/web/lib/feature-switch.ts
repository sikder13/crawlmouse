/**
 * The switch for hiding a feature not yet proven (Goal 1, rule 2): at the deadline, a feature QA has
 * not proven is to be hidden wherever it is named, rather than shipped broken. This module is the one
 * place that switch is read from. It hides only what reads it: each page, screen and email that
 * names one of these features is wired to it in its owner's own change.
 *
 * `V2_HIDE_FEATURES` is a comma-separated list of the names in `RISK_FEATURES`, case and spaces
 * ignored. Unset or empty, every feature shows, as it does today. A name that is not a feature hides
 * nothing; `hiddenFeatures().unknown` lists it.
 *
 * `name:coming` keeps the feature named and marks it "Coming soon" where it is named, in place of
 * hiding it (the owner's ruling of 29 Nov). Taking the entry out of the variable and redeploying
 * makes it live. A plain `name` wins over `name:coming`. Server-only: the variable is not NEXT_PUBLIC_, so a
 * client bundle would read it as unset and show everything. A server component hands a client one
 * `shownFeatures()`.
 */
import 'server-only';

type Env = Readonly<Record<string, string | undefined>>;

/** One name per RISK row of Goal 1, with the row it is. */
export const RISK_FEATURES = [
  'ai_letter', // 3: the AI readability letter
  'nojs', // 4: the without-JavaScript figures
  'pages_2000', // 16: 2,000 pages per check
  'rendering', // 17: full renders, 10 and 30 a month
  'competitors', // 18: competitors per site
  'staging_deploys', // 20: staging audited on each deploy
  'sentinel', // 23: the daily sentinel watch
  'agency_white_label', // 24: white-label audit, client page, matrix, scheduled reports
  'agency_domain', // 25: reports on the agency's own domain
  'slack', // no row of its own: Slack alerts, so the variable can mark them coming
] as const;

export type RiskFeature = (typeof RISK_FEATURES)[number];

const KNOWN: ReadonlySet<string> = new Set(RISK_FEATURES);

/** The features the variable hides, and the names in it that are no feature. */
export function hiddenFeatures(env: Env = process.env): {
  hidden: ReadonlySet<RiskFeature>;
  coming: ReadonlySet<RiskFeature>;
  unknown: string[];
} {
  const names = (env.V2_HIDE_FEATURES ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n !== '');
  const hidden = new Set<RiskFeature>();
  const coming = new Set<RiskFeature>();
  const unknown: string[] = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    const soon = /^(.+?)\s*:\s*coming$/.exec(lower);
    const key = soon ? soon[1]! : lower;
    if (KNOWN.has(key) && soon) coming.add(key as RiskFeature);
    else if (KNOWN.has(key)) hidden.add(key as RiskFeature);
    // Reported as written, once.
    else if (!unknown.includes(name)) unknown.push(name);
  }
  for (const f of hidden) coming.delete(f);
  return { hidden, coming, unknown };
}

/** Whether `feature` may be named or offered anywhere. */
export function featureShown(feature: RiskFeature, env: Env = process.env): boolean {
  return !hiddenFeatures(env).hidden.has(feature);
}

/** Whether `feature` is marked coming: named, and labelled "Coming soon". */
export function featureComing(feature: RiskFeature, env: Env = process.env): boolean {
  return hiddenFeatures(env).coming.has(feature);
}

/**
 * Every feature's state, as plain values a server component can pass to a client one. `coming` is
 * there only when some feature is marked coming.
 */
export function shownFeatures(
  env: Env = process.env,
): Record<RiskFeature, boolean> & { coming?: RiskFeature[] } {
  const { hidden, coming } = hiddenFeatures(env);
  const shown = Object.fromEntries(RISK_FEATURES.map((f) => [f, !hidden.has(f)])) as Record<
    RiskFeature,
    boolean
  >;
  return coming.size > 0 ? { ...shown, coming: RISK_FEATURES.filter((f) => coming.has(f)) } : shown;
}
