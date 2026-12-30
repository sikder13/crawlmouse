/**
 * Pricing's written sentences (Final-Pricing, with FACTS-proposed Part 2's revisions A2, A3, A6, A8,
 * A9, B2, D5, K9, K10 and L6). Prices come from `prices.ts`, limits from `GATES`, the trial's length
 * from `TRIAL_DAYS`. Three figures are declared here: the Agency Plus row's (owner ruling Q7: nothing
 * is built behind that row), Free's price, and the annual renewal reminder days (L6).
 * components/v2/screens/pricing/pricing-numbers.test.tsx holds the rendered page to these sources.
 *
 * Every sentence that names a capability carries it (`capabilities`, keys of For agencies'
 * `CAPABILITIES`), and the page marks "coming" each one that is not built (SEO review 1–3, Q27);
 * components/v2/screens/pricing/pricing-capabilities.test.tsx sweeps the rendered page for it.
 */
import { TRIAL_REMINDER_DAYS_BEFORE_END, EMAIL_KINDS, type EmailKind } from '../../auth/constants';
import { RENEWAL_REMINDER_DAYS } from '../../billing/renewal-days';
import type { Interval } from '../../billing/catalog';
import {
  AGENCY_MONTHLY,
  AGENCY_PLUS_FROM_MONTHLY,
  AGENCY_YEARLY,
  EXTRA_SEAT,
  EXTRA_SEAT_YEARLY,
  EXTRA_SITE,
  EXTRA_SITE_YEARLY,
  PRO_MONTHLY,
  PRO_YEARLY,
  usd,
} from '../../billing/prices';
import { TRIAL_DAYS } from '../../billing/state-machine';
import { GATES, type PaidTier, type Tier } from '../../entitlement-v2';
import { AUDIT_TTL_DAYS } from '../../limits';
import { ALL_SHOWN, isSoon, type Features } from '../features';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { AGENCY_HISTORY_MONTHS, PRO_HISTORY_DAYS, WATCHED_PAGES_MAX } from '../watch-limits';
import type { Tagged } from './agencies';
import { AGENCY_PLUS_INBOX_ADDRESS } from './contact-inbox';
import { formatYearlySaving } from './plan-price';
import { CANCEL_CLICKS } from './settings';
import { capitalise, count, numberWord, plural } from '../words';

/** FACTS A3: the Agency Plus anchor row. A contact form only; nothing is built behind it. */
export const AGENCY_PLUS = Object.freeze({
  sites: 100,
  seats: 15,
  fromMonthly: AGENCY_PLUS_FROM_MONTHLY,
});

/** FACTS L6: an annual subscriber is emailed this many days before the renewal. */
export const ANNUAL_RENEWAL_REMINDER_DAYS = [45, 20] as const;

/** Free costs nothing on either interval. */
export const FREE_PRICE = 0;

/** A plan's price on an interval, in whole dollars. */
export function priceOf(tier: Tier, interval: Interval): number {
  if (tier === 'free') return FREE_PRICE;
  if (tier === 'pro') return interval === 'month' ? PRO_MONTHLY : PRO_YEARLY;
  return interval === 'month' ? AGENCY_MONTHLY : AGENCY_YEARLY;
}

const PLAN_NAME: Record<PaidTier, string> = { pro: 'Pro', agency: 'Agency' };

/** "a month" or "a year". */
export const per = (interval: Interval) => (interval === 'month' ? 'a month' : 'a year');

/** Pricing on an interval: the page's own address monthly, `?interval=year` yearly. */
export const pricingHref = (interval: Interval) =>
  interval === 'month' ? '/pricing' : '/pricing?interval=year';

/**
 * The buy buttons beside the trials (S-644, V2_DIRECT_BUY), as the approved boards word them. Every
 * price is `priceOf`'s and every limit `GATES`'s.
 */
export const BUY_COPY = {
  /** Pricing's h1 while the buy buttons are on. */
  h1: 'Free to check. Paid when you want it watched.',
  /** "Buy Pro, $19 a month". */
  label: (tier: PaidTier, interval: Interval) =>
    `Buy ${PLAN_NAME[tier]}, ${usd(priceOf(tier, interval))} ${per(interval)}`,
  /** Home's link under the monthly button: "or $190 a year, two months free". */
  orYearly: (tier: PaidTier) =>
    `or ${usd(priceOf(tier, 'year'))} ${per('year')}, ${numberWord(monthsFree())} months free`,
  tag: {
    pro: `${TRIAL_DAYS} days free, no card`,
    agency: `${TRIAL_DAYS}-day trial, card needed`,
  },
  /** Under Pro's two buttons on Pricing. */
  proNote: `No card for the ${TRIAL_DAYS} days. Buying skips the trial and starts today.`,
  /** Under a buy button that stands beside no trial: the account is on one, or has used it. */
  startsToday: 'Buying starts the paid plan today.',
  agencyNote: (interval: Interval) => {
    const a = GATES.agency;
    const seat = interval === 'month' ? EXTRA_SEAT : EXTRA_SEAT_YEARLY;
    const site = interval === 'month' ? EXTRA_SITE : EXTRA_SITE_YEARLY;
    return (
      `${a.seats} seats included, ${usd(seat)} a seat ${per(interval)} beyond. ` +
      `${usd(site)} ${per(interval)} for each site from ${a.sites + 1} to ${a.maxSites}.`
    );
  },
  homeProNote: `No card for the ${TRIAL_DAYS} days. Buying skips the trial.`,
  homeAgencyNote: 'The trial needs a card.',
  cancel: {
    text: 'Cancel any time from Plan & billing. You keep access until the paid period ends.',
    link: 'How refunds and cancelling work',
    compare: 'Compare every feature',
  },
} as const;

/** The months a year's price saves against twelve monthly prices, read from the prices. */
export function monthsFree(): number {
  const pro = 12 - PRO_YEARLY / PRO_MONTHLY;
  const agency = 12 - AGENCY_YEARLY / AGENCY_MONTHLY;
  if (pro !== agency || !Number.isInteger(pro)) {
    throw new Error('the annual sentence assumes both plans save the same whole number of months');
  }
  return pro;
}

const trialDays = `${TRIAL_DAYS} days`;

/** What a paid plan says while it is not on sale: V2_BILLING off (RC-01), or Agency closed (F-251). */
const OPENS_SHORTLY = 'opens shortly';

/** How many fixes Free shows: a number on Free, or the page's sentences would not hold. */
function freeFixes(): number {
  const n = GATES.free.fixesVisible;
  if (n === 'all') throw new Error('the pricing copy assumes Free shows a number of fixes');
  return n;
}
/**
 * A plan's page limit, "2,000 pages". Null when `pages2000` is false (the Goal 1 switch hides it) and
 * the plan's limit is above Free's: no figure is stated then, since the hidden one is the plan's own
 * and Free's would understate it. Home's plan cards and Sign-up's plan table read it too.
 */
export const planPages = (tier: Tier, pages2000: boolean): string | null =>
  !pages2000 && GATES[tier].pagesPerCheck > GATES.free.pagesPerCheck
    ? null
    : `${count(GATES[tier].pagesPerCheck)} pages`;

/** "Up to 500 pages per audit", or `without` when `pages` states no figure. */
const pagesSentence = (tier: Tier, pages2000: boolean, without: string): string => {
  const p = planPages(tier, pages2000);
  return p === null ? without : `Up to ${p} per audit`;
};

export interface PlanRow extends Tagged {
  /** The short left-hand label: "5 sites", "weekly". */
  label: string;
}

export interface PlanCopy {
  name: string;
  tag: string;
  description: Tagged;
  rows: PlanRow[];
}

function seatAndSitePrices(interval: Interval, pages2000: boolean): string {
  const a = GATES.agency;
  const seat = interval === 'month' ? EXTRA_SEAT : EXTRA_SEAT_YEARLY;
  const site = interval === 'month' ? EXTRA_SITE : EXTRA_SITE_YEARLY;
  const p = planPages('agency', pages2000);
  return (
    `${a.seats} seats, ${usd(seat)} a seat ${per(interval)} beyond; ` +
    `${usd(site)} ${per(interval)} for each site from ${a.sites + 1} to ${a.maxSites}` +
    (p === null ? '' : `; up to ${p} per audit`)
  );
}

const renders = (tier: Tier): PlanRow => ({
  label: `${count(GATES[tier].fullRendersPerMonth)} renders`,
  text: 'Full JavaScript renders a month',
  capabilities: ['renders'],
});

/**
 * The three plan columns (A2: Pro has two seats; K9: renders; K10: the seat and site prices).
 * `proTrial`: whether the page offers Pro's no-card trial (`pricingView` decides it from Pro's
 * button and the flags); without it, Pro's tag says the card is required (SEO R2-N1).
 * `agencyOnSale`: billing is on and Agency sales are open (`agencyOnSale` in the view); without it,
 * Agency's tag reads as with billing off.
 * `features`: what the Goal 1 switch hides, which changes the page limits and Agency's description
 * here; the view drops the rows it hides.
 * `on`: the sprint features on for everyone. Each row naming one is written only while it is on.
 */
export function planCopy(
  interval: Interval,
  proTrial: boolean,
  billing: boolean,
  agencyOnSale: boolean,
  features: Features = ALL_SHOWN,
  on: SprintPublic = NO_SPRINT,
): Record<Tier, PlanCopy> {
  const { free, pro, agency } = GATES;
  const p2k = features.pages_2000;
  const slackLive = features.slack && !isSoon(features, 'slack');
  const branded = features.agency_white_label && features.agency_domain;
  // The alerts row names email, Slack and webhook, so it needs all three; the weekly row then leaves
  // the channels to it.
  const alertsRow = on.incidents && on.webhooks && slackLive;
  const agencyRows: PlanRow[] = [
    ...(on.today
      ? ([
          {
            label: 'today',
            text: 'A Today board: which clients need you this morning',
            capabilities: ['today_board'],
          },
        ] as PlanRow[])
      : []),
    ...(on.clientRouting
      ? ([
          {
            label: 'routing',
            text: 'Each client’s alerts go to that client’s own channel or contact',
            capabilities: ['client_routing'],
          },
        ] as PlanRow[])
      : []),
    // It states the history's length, which the Timeline reads.
    ...(on.proofReports && on.timeline
      ? ([
          {
            label: 'proof',
            text: `A proof report for each client; ${AGENCY_HISTORY_MONTHS} months of history`,
            capabilities: ['proof_reports', 'timeline'],
          },
        ] as PlanRow[])
      : []),
  ];
  const brandRows: PlanRow[] = [
    {
      label: 'your brand',
      text: 'Reports on your domain with your logo; emails from your address',
      capabilities: ['client_report_page', 'sender_address'],
    },
    {
      label: 'one-pagers',
      text: 'Client prospect one-pagers from any public audit',
      capabilities: ['one_pagers'],
    },
  ];
  const agencyCompetitors: PlanRow = {
    label: `${agency.competitorsPerSite} competitors`,
    text: 'Per site',
    capabilities: ['competitors'],
  };
  const scheduled: PlanRow = {
    label: 'scheduled',
    text: 'Weekly or monthly client reports, sent for you',
    capabilities: ['client_reports', 'weekly_checks'],
  };
  const everything: PlanRow = {
    label: 'everything',
    text: 'All of Pro, on every site',
    capabilities: ['sites'],
  };
  return {
    free: {
      name: 'Free',
      tag: 'no card, ever',
      description: {
        text: 'One site you care about, re-checked monthly.',
        capabilities: ['sites', 'weekly_checks'],
      },
      rows: [
        {
          label: `${free.sites} ${plural(free.sites, 'site', 'sites')}`,
          // Free's own limit, which the switch does not hide.
          text: `Up to ${count(free.pagesPerCheck)} pages per audit`,
          capabilities: ['sites'],
        },
        {
          label: 'monthly',
          text: 'Re-checked monthly; an email only if something changed',
          capabilities: ['weekly_checks', 'change_emails'],
        },
        {
          label: `${free.fixesVisible} fixes`,
          text: `The ${numberWord(freeFixes())} largest fixes per audit, with copy-paste packets`,
          capabilities: ['fix_packets'],
        },
        {
          label: 'kept',
          text: `Audits of the site you keep, with evidence and link map; audits from the earlier version last ${AUDIT_TTL_DAYS} days`,
          capabilities: ['free_audit'],
        },
      ],
    },
    pro: {
      name: 'Pro',
      tag: proTrial ? `free for ${trialDays}, no card` : billing ? 'card required' : OPENS_SHORTLY,
      description: {
        text: `Freelancers and in-house developers watching up to ${pro.sites} sites. ${capitalise(numberWord(pro.seats))} ${plural(pro.seats, 'seat', 'seats')}.`,
        capabilities: ['sites', 'weekly_checks', 'seats'],
      },
      rows: [
        {
          label: `${pro.sites} sites`,
          text: pagesSentence('pro', p2k, 'Each with its own audits'),
          capabilities: ['sites'],
        },
        alertsRow
          ? {
              label: 'weekly',
              text: 'Full re-check every week',
              capabilities: ['weekly_checks'],
            }
          : {
              label: 'weekly',
              text: slackLive
                ? 'Re-checked weekly; alerts by email and Slack'
                : 'Re-checked weekly; alerts by email',
              capabilities: slackLive
                ? ['weekly_checks', 'change_emails', 'slack_alerts']
                : ['weekly_checks', 'change_emails'],
            },
        ...(on.dailyWatch && on.watchedPages
          ? ([
              {
                label: 'watched',
                text: `Watched daily; robots.txt read every hour; up to ${WATCHED_PAGES_MAX} watched pages a site`,
                capabilities: ['daily_watch', 'watched_pages'],
              },
            ] as PlanRow[])
          : []),
        ...(alertsRow
          ? ([
              {
                label: 'alerts',
                text: 'One message per problem, with the likely cause and the next step; by email, Slack or webhook',
                capabilities: ['incidents', 'slack_alerts', 'webhooks'],
              },
            ] as PlanRow[])
          : []),
        ...(on.timeline
          ? ([
              {
                label: 'timeline',
                text: `Every change on a Timeline, ${PRO_HISTORY_DAYS} days back`,
                capabilities: ['timeline'],
              },
            ] as PlanRow[])
          : []),
        // Slack apart while it is coming, so its mark is not on the weekly checks; the view drops it
        // while it is hidden.
        ...(slackLive
          ? []
          : ([
              { label: 'Slack', text: 'Alerts to Slack too', capabilities: ['slack_alerts'] },
            ] as PlanRow[])),
        {
          label: 'all fixes',
          text: 'Every fix the audit finds, with step-by-step packets wherever the fix can be written',
          capabilities: ['fix_packets'],
        },
        {
          label: `${pro.competitorsPerSite} ${plural(pro.competitorsPerSite, 'competitor', 'competitors')}`,
          text: 'Per site, audited the same way',
          capabilities: ['competitors'],
        },
        on.proofReports
          ? {
              label: 'export',
              text: 'PDF, CSV and JSON; a proof report for each site',
              capabilities: ['exports', 'proof_reports'],
            }
          : { label: 'export', text: 'PDF, CSV and JSON', capabilities: ['exports'] },
        {
          label: 'staging',
          text: on.webhooks
            ? 'Audit staging before you deploy; a deploy hook checks each release'
            : 'Audit preview and staging URLs before you deploy',
          capabilities: ['staging'],
        },
        renders('pro'),
      ],
    },
    agency: {
      name: 'Agency',
      tag: agencyOnSale ? `${TRIAL_DAYS}-day trial, card required` : OPENS_SHORTLY,
      description: on.today
        ? {
            text: 'Agencies watching every client site from one board.',
            capabilities: ['today_board'],
          }
        : branded
          ? {
              text: 'Agencies reporting to clients under their own name.',
              // A client report names the agency in its mail; the page it opens, the sender and the
              // domain are ours (`client_report_page`), so the sentence is marked until that is built.
              capabilities: ['client_reports', 'client_report_page'],
            }
          : {
              // The switch hides the client reports and the branding: a sentence naming neither.
              text: 'Agencies watching their clients’ sites, with seats for the team.',
              capabilities: ['sites', 'seats'],
            },
      rows: [
        {
          label: `${agency.sites} sites`,
          text: seatAndSitePrices(interval, p2k),
          capabilities: ['sites', 'seats'],
        },
        // With a new row on, what is not ready moves below what works.
        ...(agencyRows.length > 0
          ? [
              ...agencyRows,
              agencyCompetitors,
              renders('agency'),
              everything,
              ...brandRows,
              scheduled,
            ]
          : [...brandRows, agencyCompetitors, scheduled, renders('agency'), everything]),
      ],
    },
  };
}

const EMAIL_KIND_TEXT: Record<EmailKind, string> = {
  sign_in_link: 'a sign-in link',
  change_note: 'a note when a check finds a change',
  trial_reminder: `one reminder ${numberWord(TRIAL_REMINDER_DAYS_BEFORE_END)} days before the ${trialDays} end`,
};

/**
 * "Which emails will I get?" where the plans are on sale. FACTS has three kinds, and the 45- and
 * 20-day renewal reminders (L6) are not among them (owner, 9 Dec). Incidents and the yearly reminder
 * each add theirs while on for everyone. With either, the answer also names the weekly summaries paid
 * plans get and leaves out mail a person asks for (a finished audit, a new address to confirm), so
 * "no others" holds.
 */
function emailsAnswer(on: SprintPublic): Tagged {
  const more = on.incidents || on.renewalEmail;
  const kinds = [
    ...EMAIL_KINDS.map((k) => EMAIL_KIND_TEXT[k]),
    ...(on.incidents ? ['a message when a problem starts', 'a message when it is fixed'] : []),
    ...(more ? ['weekly summaries'] : []),
    ...(on.renewalEmail
      ? [`one reminder ${count(RENEWAL_REMINDER_DAYS)} days before a yearly plan renews`]
      : []),
  ];
  const list = kinds.map((kind, i) => (i === kinds.length - 1 ? `and ${kind}` : kind)).join(', ');
  return {
    // The count is said only for the original three: with more on, the list is the whole answer.
    text: `${more ? 'Only these, and no others unless you ask for one' : `${capitalise(numberWord(kinds.length))} kinds and no others`}: ${list}. If you pay, Stripe sends the receipts.`,
    capabilities: [
      'change_emails',
      'trial_reminder',
      ...(on.incidents ? (['incidents'] as const) : []),
    ],
  };
}

/** A question and its answer; with `refunds`, the answer ends with the link to /refunds. */
export interface FaqCopy {
  q: string;
  a: Tagged;
  refunds?: boolean;
}

/** A row of the feature table before tagging: a phrase per plan, `true` for included, null for none. */
export interface CompareRowCopy extends Tagged {
  cells: Record<Tier, string | true | null>;
}

const byTier = (f: (tier: Tier) => string | true | null): Record<Tier, string | true | null> => ({
  free: f('free'),
  pro: f('pro'),
  agency: f('agency'),
});

/**
 * The feature table (the approved design's "Compare every feature"), every cell read from `GATES`,
 * the prices and the trial. `tags`: each plan's tag as the plan card shows it (Pro's trial, or what
 * replaces it; Agency's "opens shortly"), so the table and the cards cannot disagree. `on`: the
 * sprint features on for everyone, each of which adds its rows.
 */
export function compareGroups(
  interval: Interval,
  tags: Record<Exclude<Tier, 'free'>, string>,
  pages2000: boolean,
  on: SprintPublic = NO_SPRINT,
): { name: string; rows: CompareRowCopy[] }[] {
  const g = GATES;
  const seat = interval === 'month' ? EXTRA_SEAT : EXTRA_SEAT_YEARLY;
  const site = interval === 'month' ? EXTRA_SITE : EXTRA_SITE_YEARLY;
  const pages = byTier((t) => planPages(t, pages2000));
  const paid = (cell: string | true) => byTier((t) => (t === 'free' ? null : cell));
  const agencyOnly = byTier((t) => (t === 'agency' ? true : null));
  /** A row, or nothing while its feature is not on for everyone. */
  const when = (
    shown: boolean,
    text: string,
    capabilities: CompareRowCopy['capabilities'],
    cells: CompareRowCopy['cells'],
  ): CompareRowCopy[] => (shown ? [{ text, capabilities, cells }] : []);
  return [
    {
      name: 'Sites and checks',
      rows: [
        {
          text: 'Sites',
          capabilities: ['sites'],
          cells: byTier((t) =>
            t === 'agency'
              ? `${g.agency.sites} client sites; ${usd(site)} ${per(interval)} each from ${g.agency.sites + 1} to ${g.agency.maxSites}`
              : count(g[t].sites),
          ),
        },
        // Dropped while the switch hides a paid plan's page limit (`planPages` gives null).
        ...(Object.values(pages).some((p) => p === null)
          ? []
          : [
              {
                text: 'Pages per audit',
                capabilities: [],
                cells: byTier((t) => `up to ${count(g[t].pagesPerCheck)}`),
              } as CompareRowCopy,
            ]),
        {
          text: 'Re-checks',
          capabilities: ['weekly_checks'],
          cells: byTier((t) => (g[t].schedule === 'weekly' ? 'weekly' : 'monthly')),
        },
        ...when(on.dailyWatch, 'Watched daily', ['daily_watch'], paid(true)),
        ...when(on.dailyWatch, 'robots.txt read every hour', ['daily_watch'], paid(true)),
        ...when(
          on.watchedPages,
          'Watched pages',
          ['watched_pages'],
          paid(`up to ${WATCHED_PAGES_MAX} a site`),
        ),
        ...when(on.timeline, 'Timeline history', ['timeline'], {
          free: null,
          pro: `${PRO_HISTORY_DAYS} days`,
          agency: `${AGENCY_HISTORY_MONTHS} months`,
        }),
        {
          text: 'Staging audited before each deploy',
          capabilities: ['staging'],
          cells: byTier((t) => (g[t].stagingAndDeployHooks ? true : null)),
        },
        ...when(
          on.webhooks,
          'Deploy hook',
          ['staging'],
          byTier((t) => (g[t].stagingAndDeployHooks ? true : null)),
        ),
        {
          text: 'Full JavaScript renders',
          capabilities: ['renders'],
          cells: byTier((t) =>
            g[t].fullRendersPerMonth > 0 ? `${count(g[t].fullRendersPerMonth)} a month` : null,
          ),
        },
      ],
    },
    {
      name: 'Fixes',
      rows: [
        {
          text: 'Fixes with copy-paste packets',
          capabilities: ['fix_packets'],
          cells: byTier((t) => {
            const n = g[t].fixesVisible;
            return n === 'all' ? 'every fix' : `the ${numberWord(n)} largest per audit`;
          }),
        },
        {
          text: 'Fixed, and proven (re-checked after you mark a fix done)',
          capabilities: [],
          cells: byTier((t) => (g[t].fixProofs === 'all' ? 'every one' : 'one proven fix shown')),
        },
        {
          text: 'Competitors, audited the same way',
          capabilities: ['competitors'],
          cells: byTier((t) =>
            g[t].competitorsPerSite > 0 ? `${count(g[t].competitorsPerSite)} per site` : null,
          ),
        },
      ],
    },
    {
      name: 'Alerts and reports',
      rows: [
        {
          text: 'Email when a check finds a change',
          capabilities: ['change_emails'],
          cells: byTier((t) => (g[t].schedule === 'weekly' ? 'every site' : 'first site')),
        },
        {
          text: 'Slack alerts',
          capabilities: ['slack_alerts'],
          cells: byTier((t) => (g[t].slack ? true : null)),
        },
        {
          text: 'PDF, CSV and JSON export',
          capabilities: ['exports'],
          cells: byTier((t) => (g[t].exports ? true : null)),
        },
        ...when(
          on.incidents,
          'Incidents: one message per problem, with a recovery message',
          ['incidents'],
          paid(true),
        ),
        ...when(on.webhooks, 'Outgoing webhook', ['webhooks'], paid(true)),
        ...when(on.proofReports, 'Proof report', ['proof_reports'], paid(true)),
        ...when(on.today, 'Today board across clients', ['today_board'], agencyOnly),
        ...when(on.clientRouting, 'Alerts routed per client', ['client_routing'], agencyOnly),
        {
          text: 'Client reports, weekly or monthly, sent for you',
          capabilities: ['client_reports'],
          cells: byTier((t) => (g[t].agencyBranding ? true : null)),
        },
        {
          text: 'Reports on your domain, with your logo',
          capabilities: ['client_report_page', 'sender_address'],
          cells: byTier((t) => (g[t].agencyBranding ? true : null)),
        },
        {
          text: 'Client prospect one-pagers from any public audit',
          capabilities: ['one_pagers'],
          cells: byTier((t) => (g[t].agencyBranding ? true : null)),
        },
      ],
    },
    {
      name: 'People and billing',
      rows: [
        {
          text: 'Seats',
          capabilities: ['seats'],
          cells: byTier((t) =>
            t === 'agency'
              ? `${g.agency.seats}; ${usd(seat)} a seat ${per(interval)} beyond`
              : count(g[t].seats),
          ),
        },
        {
          text: 'Trial',
          capabilities: [],
          cells: { free: null, pro: tags.pro, agency: tags.agency },
        },
        {
          text: 'Price',
          capabilities: [],
          cells: byTier((t) => `${usd(priceOf(t, interval))} ${per(interval)}`),
        },
      ],
    },
  ];
}

export const PRICING_COPY = {
  /** The page's title, v1's (app/pricing/page.tsx), before the root layout adds the site name. */
  pageTitle: 'Pricing',
  /** The page's meta description. */
  /** The meta description: built capabilities only, since a search result carries no "coming" mark. */
  description: () =>
    `Every audit is free and complete. Pro is ${usd(PRO_MONTHLY)} a month for every fix the audit finds, on up to ${GATES.pro.sites} sites; Agency is ${usd(AGENCY_MONTHLY)} a month for ${GATES.agency.sites} client sites.`,
  /**
   * The indexed h1: the approved design's line, changed from v1's "Pricing" by the owner's approval
   * of the design on 7 Dec (note 059, OPERATING-RULES §13). The page title stays `pageTitle`.
   */
  h1: 'Every audit is free. Pay when you want it watched.',
  /** The artboard's line (Q33): "watched" is checking again and telling you, which CC-28 builds. */
  title: {
    text: 'Every audit is free. Pay when you want it watched.',
    capabilities: ['weekly_checks', 'change_emails'],
  } as Tagged,
  lead: (on: SprintPublic = NO_SPRINT): Tagged[] => [
    {
      text: `The first audit of any site is free: every crawler, every page up to ${count(GATES.free.pagesPerCheck)}, the ${numberWord(freeFixes())} fixes with the largest effect.`,
      capabilities: ['free_audit'],
    },
    on.dailyWatch && on.incidents
      ? {
          text: 'Pro and Agency add what one audit cannot do: watching the site every day, telling the right person the same day something breaks, and every fix the audit finds.',
          capabilities: ['daily_watch', 'incidents', 'fix_packets'],
        }
      : {
          text: 'Pro and Agency add what one audit cannot do: checking again, telling you what changed, and every fix the audit finds.',
          capabilities: ['weekly_checks', 'change_emails', 'fix_packets'],
        },
  ],
  intervals: { month: 'Monthly', year: 'Yearly' } as Record<Interval, string>,
  /** The yearly toggle's tag, from the prices (`monthsFree`). */
  saveTag: () => `${numberWord(monthsFree())} months free`,
  /** Yearly, beside a paid plan's price: what twelve monthly payments would cost more, from the prices. */
  saved: (tier: Exclude<Tier, 'free'>) => `${formatYearlySaving(tier)} saved`,
  /** Who each plan is for (the approved design, note 057): an audience, naming no capability. */
  who: {
    free: 'For a site owner who wants to know where they stand.',
    pro: 'For freelancers and in-house developers who ship changes every week.',
    agency: 'For agencies that report to clients.',
  } as Record<Tier, string>,
  /** The label of each plan's row of site dots, one dot a site (`GATES`). */
  sites: 'Sites',
  /** "Included in every plan" (the approved design): what no plan withholds. */
  included: (aiLetter = true): { title: string; text: Tagged }[] => [
    {
      title: 'The full crawler matrix',
      text: aiLetter
        ? {
            text: 'OAI-SearchBot, ChatGPT-User, PerplexityBot and Claude-SearchBot count towards your grade; GPTBot and ClaudeBot are shown, and blocking them is your choice. Googlebot and Bingbot are shown by robots.txt.',
            capabilities: ['free_audit', 'ai_letter'],
          }
        : {
            text: 'OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, GPTBot and ClaudeBot, page by page. Googlebot and Bingbot are shown by robots.txt.',
            capabilities: ['free_audit'],
          },
    },
    {
      title: 'Both grades, the same way',
      text: {
        text: 'Technical SEO and AI readability, from what was fetched and counted. No language model in the engine.',
        capabilities: ['free_audit', 'ai_letter'],
      },
    },
    {
      title: 'The evidence',
      text: {
        text: 'What each crawler got back: status, headers and first bytes, kept with the audit.',
        capabilities: ['free_audit'],
      },
    },
    {
      title: 'Nothing deleted when a trial ends',
      text: {
        text: 'Everything you can see stays. Only checks and packets beyond your plan pause.',
        capabilities: ['free_audit'],
      },
    },
  ],
  includedTitle: 'Included in every plan',
  compare: {
    title: 'Compare every feature.',
    lead: 'Every plan side by side.',
    /** The column header of the feature names, read by screen readers. */
    feature: 'Feature',
    none: '—',
    yes: 'Included',
  },
  close: {
    title: 'Start with the free audit.',
    lead: () =>
      `A few minutes, up to ${count(GATES.free.pagesPerCheck)} pages, nothing to install.`,
  },
  /** FACTS B2 (the crawlers, rewritten to I6) and L6 (the annual reminders). */
  /** `aiLetter` false (the Goal 1 switch hides the AI readability letter): no grade is named. */
  crawlers: (aiLetter = true): Tagged[] => [
    {
      text: aiLetter
        ? 'Every plan tests the same AI crawlers on a sample of your pages: OAI-SearchBot, ChatGPT-User, PerplexityBot and Claude-SearchBot count towards your grade; GPTBot and ClaudeBot are shown, and blocking them is your choice. Googlebot and Bingbot are shown by robots.txt.'
        : 'Every plan tests the same AI crawlers on a sample of your pages: OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, GPTBot and ClaudeBot. Googlebot and Bingbot are shown by robots.txt.',
      capabilities: aiLetter ? ['free_audit', 'ai_letter'] : ['free_audit'],
    },
  ],
  /** `agencyOnSale`: Agency yearly is offered from Settings only while Agency is on sale (F-251). */
  annual: (billing: boolean, agencyOnSale: boolean): Tagged[] => {
    if (!billing) {
      return [
        {
          text: `Annual: Pro ${usd(PRO_YEARLY)}, Agency ${usd(AGENCY_YEARLY)} — ${numberWord(monthsFree())} months free, when paid plans open.`,
          capabilities: [],
        },
      ];
    }
    return [
      {
        text: agencyOnSale
          ? `Annual: Pro ${usd(PRO_YEARLY)}, Agency ${usd(AGENCY_YEARLY)} — ${numberWord(monthsFree())} months free, from Settings.`
          : `Annual: Pro ${usd(PRO_YEARLY)}, Agency ${usd(AGENCY_YEARLY)} — ${numberWord(monthsFree())} months free; Pro from Settings, Agency when the Agency plan opens.`,
        capabilities: [],
      },
    ];
  },
  buttons: {
    free: { label: 'Create a free account', note: `Includes ${trialDays} of Pro` },
    /** V2_ACCOUNT_DOOR off: v1's sign-in creates the account, and starts no trial. */
    freeSignIn: { label: 'Create a free account', note: 'One email, no card' },
    proSignIn: {
      label: 'Choose Pro',
      note: (interval: Interval) =>
        `Sign in first; ${usd(priceOf('pro', interval))} ${per(interval)}, the card taken by Stripe`,
    },
    /** V2_ACCOUNT_DOOR off, V2_CHECKS_PUBLIC on: v1's sign-in, then this page offers the trial. */
    proSignInTrial: {
      label: `Start with ${trialDays} of Pro`,
      note: `Sign in first; then ${trialDays} of Pro, no card`,
    },
    proTrial: {
      label: `Start with ${trialDays} of Pro`,
      note: (interval: Interval) =>
        `Same account; ${usd(priceOf('pro', interval))} ${per(interval)} only if you keep Pro`,
    },
    proBuy: {
      label: 'Choose Pro',
      note: (interval: Interval) =>
        `${usd(priceOf('pro', interval))} ${per(interval)}; the card is taken by Stripe`,
    },
    /**
     * Pro bought directly, beside the trial (#498). Monthly on either interval, so the label and the
     * note say so. `note` is for an account the checkout opens for; signed out, the purchase goes
     * through the sign-up or the sign-in first, and the note says what comes before paying.
     */
    proDirect: {
      label: 'Buy Pro monthly',
      note: `Skip the trial: ${usd(PRO_MONTHLY)} a month from today, by card`,
      noteSignUp: `Sign up first, which starts the ${trialDays}; then pay ${usd(PRO_MONTHLY)} a month from Plan & billing`,
      noteSignIn: `Sign in first; then ${usd(PRO_MONTHLY)} a month, by card`,
    },
    agencyTrial: {
      label: `Start a ${TRIAL_DAYS}-day trial`,
      note: `Card required; nothing charged for ${trialDays}`,
    },
    agencyBuy: {
      label: 'Choose Agency',
      note: (interval: Interval) =>
        `${usd(priceOf('agency', interval))} ${per(interval)}; your agency has used its trial`,
    },
    /** CC-03 answers `subscription_open`: the account's subscription is changed in the portal. */
    portal: {
      label: 'Manage billing',
      note: 'This account still has a subscription; change it from the billing page',
    },
    unavailable: { note: 'This account cannot choose this plan now' },
    agencyUsed: { note: 'Your agency trial was used, on an agency account since deleted' },
    /** V2_BILLING off (RC-01): no route here takes a card. */
    opensShortly: { note: 'Paid plans open shortly' },
    /** V2_BILLING on, V2_AGENCY_SALES off (F-251): Pro is on sale, Agency is not. */
    agencyOpensShortly: { note: `The Agency plan ${OPENS_SHORTLY}` },
    /** The design file's disabled button; the note is production's, unchanged (note 111). */
    agencyWaiting: { label: 'Opens shortly', note: `The Agency plan ${OPENS_SHORTLY}` },
    proTrialBillingOff: {
      label: `Start with ${trialDays} of Pro`,
      note: 'Same account, no card; paid plans open shortly',
    },
    current: { label: 'Your plan', note: 'The plan your account is on now' },
    included: { label: 'Included in your plan', note: 'Agency includes all of Pro' },
    freeBelow: { note: 'If you cancel, from Settings, the account returns to Free' },
    /** V2_BILLING off: the cancel route answers 404, and a trial ends by itself. */
    freeBelowBillingOff: { note: 'When a trial ends, the account returns to Free' },
    notOwner: { note: 'Only the account owner changes its plan' },
  },
  agencyPlus: {
    name: 'Agency Plus',
    limits: () => `${AGENCY_PLUS.sites} sites, ${AGENCY_PLUS.seats} seats`,
    price: () => `from ${usd(AGENCY_PLUS.fromMonthly)} a month`,
    link: 'Send a request',
    formTitle: 'Tell us about your agency',
    /**
     * Offered in place of the form while its route is not served: the inbox the form mails
     * (AGENCY_PLUS_INBOX; pinned equal in lib/v2/view/pricing.test.ts). A literal, because this copy
     * reaches client components and email-change.ts does not.
     */
    inbox: AGENCY_PLUS_INBOX_ADDRESS,
    inboxBefore: 'Write to',
    inboxAfter: 'with your agency’s name and how many client sites you run.',
    /** The request is mailed to this inbox (`agency_plus_contact`, AGENCY_PLUS_INBOX). */
    reply: {
      text: 'We reply from support@crawlmouse.com.',
      capabilities: ['agency_plus_reply'],
    } as Tagged,
    email: 'Work email',
    sites: 'How many client sites',
    note: 'Anything we should know',
    noteHint: 'optional',
    submit: 'Send',
    /**
     * What is true once the route answers: the request is stored and its `email.requested` sent, which
     * the mailer turns into a message to the team. Nothing is said of when they reply.
     */
    sent: 'Sent. Your request goes to our team.',
    errors: {
      invalid: 'Check the address and the number of sites, then send it again.',
      rate_limited:
        'That is the most this connection can send today. Email support@crawlmouse.com instead.',
      captcha_failed: 'The check that you are a person did not pass. Send it again.',
      failed: 'It did not send. Try again, or email support@crawlmouse.com.',
    } as Record<string, string>,
  },
  after: {
    /**
     * Without Pro's trial on offer, the section is the Agency trial's (`proTrial`, SEO R2-N1), while
     * Agency is on sale (`agencyOnSale`: billing on and V2_AGENCY_SALES, F-251).
     */
    title: (proTrial: boolean, agencyOnSale: boolean) =>
      proTrial || !agencyOnSale
        ? `What happens when the ${trialDays} end`
        : `What happens when the Agency trial’s ${trialDays} end`,
    /**
     * FACTS A6 and A8, without A6's clause on condensing old evidence, which no job does. The reminder
     * is said only with billing on: the function that sends it is registered only then
     * (`billingFunctions`).
     */
    lead: (billing: boolean): Tagged[] => [
      { text: 'Nothing you can see is deleted.', capabilities: [] },
      ...(billing
        ? [
            {
              text: `We email you ${numberWord(TRIAL_REMINDER_DAYS_BEFORE_END)} days before.`,
              capabilities: ['trial_reminder'],
            } as Tagged,
          ]
        : []),
    ],
    columns: ['What', 'What happens'] as const,
    /** The Agency trial's row only while Agency is on sale (`agencyOnSale`, F-251). */
    rows: (interval: Interval, billing: boolean, agencyOnSale: boolean): [string, Tagged][] => [
      [
        'Your first site',
        {
          text: `Keeps monthly checks, ${numberWord(freeFixes())} fixes per audit, and its full history on Free`,
          capabilities: ['weekly_checks', 'fix_packets'],
        },
      ],
      [
        'Other sites',
        {
          text: billing
            ? 'Pause until you choose Pro or remove them; their history stays'
            : `Scheduled checks stop; choosing Pro, once paid plans open, restarts up to ${numberWord(GATES.pro.sites)}. Their history stays`,
          capabilities: ['sites'],
        },
      ],
      [
        `Fixes beyond the first ${numberWord(freeFixes())}`,
        {
          text: billing
            ? 'Stay listed with their estimated effect; the packets reopen with Pro'
            : 'Stay listed with their estimated effect; the packets reopen with Pro, when paid plans open',
          capabilities: ['fix_packets'],
        },
      ],
      ...(agencyOnSale
        ? ([
            [
              'Agency trial',
              {
                text: `Card on file is charged ${usd(priceOf('agency', interval))} on day ${TRIAL_DAYS + 1} unless you cancel; from the Agency trial page, any day, ${numberWord(CANCEL_CLICKS)} clicks, no call`,
                capabilities: ['agency_trial', 'cancel'],
              },
            ],
          ] as [string, Tagged][])
        : []),
    ],
  },
  why: {
    title: 'Why the first audit is free and complete',
    text: (): Tagged[] => [
      {
        text: `A sample that hides the verdict is a sales pitch, not an audit. You see what each crawler got back and the ${numberWord(freeFixes())} fixes that matter most, without an account.`,
        capabilities: ['free_audit'],
      },
      {
        text: 'If the audit is useful, you will want it kept and checked again; that is what you pay for.',
        capabilities: ['weekly_checks'],
      },
    ],
  },
  faq: {
    title: 'Questions people ask before paying',
    /**
     * `proTrial`: whether the page offers Pro's no-card trial (SEO R2-N1). `agencyOnSale`: whether
     * Agency's trial and its trial page are on offer (F-251); without it, neither is named. The
     * questions a sprint feature adds are `added`.
     */
    items: (
      proTrial: boolean,
      billing: boolean,
      agencyOnSale: boolean,
      on: SprintPublic = NO_SPRINT,
    ): { q: string; a: Tagged }[] => {
      if (!billing) {
        return [
          {
            q: 'Do I need a card for Pro?',
            a: {
              text: proTrial
                ? `No. The ${trialDays} start with your email. Paid plans open shortly.`
                : 'Not yet: paid plans open shortly.',
              capabilities: [],
            },
          },
          {
            q: 'Which emails will I get?',
            a: {
              text: 'A sign-in link, a note when a check finds a change, and, on Pro or during its trial, a weekly summary of what your checks found, a quiet week included.',
              capabilities: ['change_emails'],
            },
          },
          {
            q: 'Can I cancel?',
            a: {
              text: `New paid plans have not opened. A Pro trial ends by itself and the account goes back to Free; nothing you can see is deleted. If you already pay for Pro, write to ${AGENCY_PLUS_INBOX_ADDRESS} to change or end it.`,
              capabilities: [],
            },
          },
        ];
      }
      const agencyCard = agencyOnSale
        ? ' Agency’s trial takes a card at the start, and the plan is charged when the trial ends unless you cancel.'
        : '';
      return [
        {
          q: 'Do I need a card for Pro?',
          a: {
            text: proTrial
              ? `No. The ${trialDays} start with your email.${agencyCard}`
              : `Yes: Pro starts when Stripe takes the card.${agencyCard}`,
            capabilities: agencyOnSale ? ['agency_trial', 'cancel'] : [],
          },
        },
        {
          q: 'Which emails will I get?',
          a: emailsAnswer(on),
        },
        {
          q: 'Can I cancel?',
          a: {
            text: agencyOnSale
              ? 'Any day, with no call: from Settings, or for an agency account from the Agency trial page. The account goes back to Free; nothing you can see is deleted.'
              : 'Any day, with no call, from Settings. The account goes back to Free; nothing you can see is deleted.',
            capabilities: ['cancel'],
          },
        },
      ];
    },
    /**
     * After those, while the features each names are on for everyone. The refund answer links to
     * /refunds, which nothing links to until the buy buttons are on.
     */
    added: (on: SprintPublic): FaqCopy[] => [
      ...(on.dailyWatch && on.incidents
        ? [
            {
              q: 'What does watched mean?',
              a: {
                text: 'Every paid site is looked at once a day and its robots.txt is read every hour. A full re-check runs weekly. When something changes you get one message that says what changed, where, the likely cause and what to do.',
                capabilities: ['daily_watch', 'incidents', 'weekly_checks'],
              } as Tagged,
            },
          ]
        : []),
      ...(on.directBuy
        ? [
            {
              q: 'Can I get a refund?',
              a: {
                text: 'You can cancel any day and keep your plan until the end of the period you paid for. We don’t refund unused time, except where the law requires it.',
                capabilities: ['cancel'],
              } as Tagged,
              refunds: true,
            },
          ]
        : []),
    ],
  },
} as const;
