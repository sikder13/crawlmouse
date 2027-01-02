/**
 * What every segment page shares: the crumb, the section tabs, the back and next links, and how
 * long an unkept audit stays. The next link carries the next section's own figure, read from the
 * check, so it cannot disagree with that section's headline.
 */
import { wholeScore } from '../../letters';
import { technicalSeoShown, type Check, type FixSection } from '@crawlmouse/types/v2';
import { findCheck, siteOf } from '../../dataset-lookups';
import { dateTimeZoned, dayTimeZoned, percent } from '../../format';
import { keptUntilOf } from '../result';
import { linksFacts } from './links-facts';
import { countingWords } from './signal-count';
import type { ViewDataset } from '../../dataset-lookups';
import { ACCOUNT_ACTIONS, action, type ActionView } from '../account-actions';
import type { FixPlan } from '../free-fixes';

export const SEGMENT_KEYS = [
  'access',
  'nojs',
  'structure',
  'links',
  'content',
  'signals',
  'changes',
] as const;
export type SegmentKey = (typeof SEGMENT_KEYS)[number];

export interface SegmentMeta {
  /** The tab's label. */
  tab: string;
  /** The page's name: the crumb, and the next link that leads to it. */
  title: string;
  /** How the back link that leads to it names it (the locked pages differ from both above). */
  backName: string;
  /** The fixes this section lists; Links and pages, Signals and Changes add none (FACTS B5). */
  section: FixSection | null;
}

export const SEGMENTS: Record<SegmentKey, SegmentMeta> = {
  access: {
    tab: 'Crawler access',
    title: 'Crawler access',
    backName: 'Crawler access',
    section: 'crawler_access',
  },
  nojs: {
    tab: 'Without JavaScript',
    title: 'Readable without JavaScript',
    backName: 'Without JavaScript',
    section: 'without_js',
  },
  structure: {
    tab: 'Structure',
    title: 'Site structure',
    backName: 'Site structure',
    section: 'structure',
  },
  links: {
    tab: 'Links and pages',
    title: 'Links and pages',
    backName: 'Links and pages',
    section: null,
  },
  content: {
    tab: 'Content',
    title: 'Content an answer engine can quote',
    backName: 'Content',
    section: 'content',
  },
  signals: {
    tab: 'Signals',
    title: 'Agent-readiness signals',
    backName: 'Signals',
    section: null,
  },
  changes: { tab: 'Changes', title: 'Changes', backName: 'Changes', section: null },
};

/**
 * The segments the locked screens do not have: Links and pages came after the lock (row 5), so its
 * tab and its door are marked as additions where they render (`data-v2-addition`).
 */
export const ADDED_SEGMENTS: readonly SegmentKey[] = ['links'];

/** The tab of segment `k`, as each page with the section tabs lists it. */
export const segmentTab = (k: SegmentKey, href: string, current: boolean) => ({
  label: SEGMENTS[k].tab,
  href,
  current,
  ...(ADDED_SEGMENTS.includes(k) ? { added: true } : {}),
});

/** Where the tabs and the back and next links go. Previews pass their routes; the default is "#". */
export interface SegmentHrefs {
  overview: string;
  segment: (key: SegmentKey) => string;
  /** The link-map explorer: zoomed to the hubs, and every page. Omitted, "#". */
  map?: { hubs: string; all: string };
  /** The result page of another check of the site, by its id. Omitted, the history links nowhere. */
  check?: (checkId: string) => string;
  /** A fix's own page, by its id: where a kept audit marks a fix done. Omitted, the overview. */
  fix?: (fixId: string) => string;
}

export const NO_HREFS: SegmentHrefs = { overview: '#', segment: () => '#' };

export interface SegmentOptions {
  /** Show a since-kept check as it was at its finish, as the Result preview does. */
  asFirstSeen?: boolean;
  hrefs?: SegmentHrefs;
  /** The reader's plan: Free opens the free fixes (free-fixes.ts), Pro opens every live fix. */
  plan?: FixPlan;
  /**
   * How many competitors the reader's plan compares, `GATES[tier].competitorsPerSite` (F-256): Signals
   * shows that many of the check's compared competitors in full. 0, the default, shows the first
   * one as the preview held for Pro.
   */
  competitors?: number;
  /**
   * Whether the page's header offers "Re-run, free", which the Changes page of a first audit
   * mentions. The previews show it; a page that has no such control passes false.
   */
  rerun?: boolean;
  /**
   * The time zone every time on the page is in, the reader's account's (#653). Omitted, UTC, and
   * Changes reads its rows by the clock of the account that keeps the site.
   */
  zone?: string;
}

export interface SegmentLink {
  label: string;
  href: string;
}

export interface SegmentFrame {
  key: SegmentKey;
  domain: string;
  title: string;
  /** "Audit of 25 Oct 2026, 02:34 UTC": the page head's meta line (v2-audit-sections.html). */
  auditOf: string | null;
  /** "26 Oct, 02:34 UTC" while nobody has kept the audit; null once an account keeps it. */
  keptUntil: string | null;
  tabs: (SegmentLink & { current: boolean; added?: boolean })[];
  back: SegmentLink;
  next: SegmentLink;
  /**
   * The keep bar, while there is one; null on a kept audit, which has none. The email ask goes by
   * `emailHrefs`, which a kept audit keeps.
   */
  keepHref: string | null;
  /**
   * Where an offer of a paid plan's feature goes ("Export CSV with Pro", "See this fix with Pro"):
   * the keep bar on an unkept audit (keeping it starts the trial), the plan page on a kept audit read
   * on Free, and null on a kept audit read on a paid plan, which has the feature and is offered none.
   */
  offerHref: string | null;
  /**
   * The check's pages as CSV, for a kept audit read on a paid plan: the Reports raw export (row 13),
   * the request `POST /api/reports` checks again. Null otherwise; `offerHref` says where the offer goes.
   */
  exportCsv: ActionView | null;
  /**
   * Where each fix's "Mark done and re-check now" goes, by fix id: the keep bar, or on a kept audit
   * the fix's own page, which marks it done. Data, so a frame compares and serialises as one.
   */
  recheckHrefs: Readonly<Record<string, string>>;
  /**
   * Where each open fix's "Email this fix to my developer" goes, by fix id: the keep bar, or on a
   * kept audit the fix's own page, whose form sends it (CTO ruling, e1/inbox/150).
   */
  emailHrefs: Readonly<Record<string, string>>;
}

/** The label of the CSV export a paid plan's reader gets in place of an offer. */
export const EXPORT_CSV = 'Export CSV';

/** A section's own figure, as its next link shows it; null when the section has none. */
function figureOf(d: ViewDataset, check: Check, key: SegmentKey): string | null {
  switch (key) {
    case 'links':
      // The door's pill, so the tab and the door cannot disagree.
      return linksFacts(d, check).pill.label;
    case 'nojs':
      return check.without_js ? `${percent(check.without_js.site_text_share)}%` : 'not measured';
    case 'structure': {
      const s = technicalSeoShown(check.technical_seo)?.site_structure_score ?? null;
      return s === null ? 'not graded' : String(Math.round(s));
    }
    case 'content':
      return check.content
        ? check.content.score === null
          ? 'not scored yet'
          : String(wholeScore(check.content.score))
        : 'not measured';
    case 'signals':
      // The Signals page's own pill, so the link and the page it opens give one count.
      return countingWords(check).pill;
    case 'access':
    case 'changes':
      return null;
  }
}

export function segmentFrame(
  d: ViewDataset,
  checkId: string,
  key: SegmentKey,
  { asFirstSeen = false, hrefs = NO_HREFS, plan = 'free', zone = 'UTC' }: SegmentOptions = {},
): SegmentFrame {
  const check = findCheck(d, checkId);
  const at = SEGMENT_KEYS.indexOf(key);
  const prev = SEGMENT_KEYS[at - 1];
  const next = SEGMENT_KEYS[at + 1];
  const keptUntil = keptUntilOf(d, check, asFirstSeen);
  const nextFigure = next ? figureOf(d, check, next) : null;
  return {
    key,
    domain: siteOf(d, check).host,
    title: SEGMENTS[key].title,
    auditOf: check.finished_at ? `Audit of ${dateTimeZoned(check.finished_at, zone)}` : null,
    keptUntil: keptUntil === null ? null : dayTimeZoned(keptUntil, zone),
    ...asksOf(d, check, keptUntil === null, plan, hrefs),
    tabs: [
      { label: 'Overview', href: hrefs.overview, current: false },
      ...SEGMENT_KEYS.map((k) => segmentTab(k, hrefs.segment(k), k === key)),
    ],
    back: prev
      ? { label: `Back: ${SEGMENTS[prev].backName}`, href: hrefs.segment(prev) }
      : { label: 'Back to overview', href: hrefs.overview },
    next: next
      ? {
          label: `Next: ${SEGMENTS[next].title}${nextFigure === null ? '' : ` · ${nextFigure}`}`,
          href: hrefs.segment(next),
        }
      : { label: 'Back to overview', href: hrefs.overview },
  };
}

/**
 * The asks of a segment page (note 138: a kept audit's went to "#", and offered Pro to Pro). An
 * unkept audit asks with its keep bar. A kept one is read by a member of the account keeping it, on
 * that account's plan: Free is offered the plan page, a paid plan gets the feature itself.
 */
function asksOf(
  d: ViewDataset,
  check: Check,
  kept: boolean,
  plan: FixPlan,
  hrefs: SegmentHrefs,
): Pick<SegmentFrame, 'keepHref' | 'offerHref' | 'exportCsv' | 'recheckHrefs' | 'emailHrefs'> {
  const byFix = (href: (fixId: string) => string) =>
    // Every fix of the site, by id: a superset of what any section opens, read without resolving
    // where each was first seen (a dataset may not hold that check).
    Object.fromEntries(
      d.fixes.filter((f) => f.site_id === check.site_id).map((f) => [f.id, href(f.id)]),
    );
  if (!kept) {
    return {
      keepHref: '#keep',
      offerHref: '#keep',
      exportCsv: null,
      recheckHrefs: byFix(() => '#keep'),
      emailHrefs: byFix(() => '#keep'),
    };
  }
  const paid = plan !== 'free';
  return {
    keepHref: null,
    offerHref: paid ? null : ACCOUNT_ACTIONS.plan.route,
    exportCsv: paid
      ? action(
          'reports',
          EXPORT_CSV,
          {},
          {
            fields: {
              kind: 'raw_export',
              format: 'csv',
              siteId: siteOf(d, check).id,
              checkId: check.id,
            },
          },
        )
      : null,
    recheckHrefs: byFix((fixId) => hrefs.fix?.(fixId) ?? hrefs.overview),
    // CTO ruling (e1/inbox/150): the email ask stays on a kept audit; the fix's own page sends it.
    emailHrefs: byFix((fixId) => hrefs.fix?.(fixId) ?? hrefs.overview),
  };
}
