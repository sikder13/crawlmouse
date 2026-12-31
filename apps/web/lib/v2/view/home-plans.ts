/**
 * Home's three plan cards (note 057), every figure read from the value that enforces it: sites,
 * seats, pages, cadence, fixes and competitors from `GATES`; prices from `formatPlanPrice`; the trial
 * from `TRIAL_DAYS`. A line naming a capability carries the switch's mark (`taggedWith`), so what
 * V2_HIDE_FEATURES hides is dropped and what it marks coming says so. A sentence or a line naming a
 * sprint feature is written only while that feature is on for everyone (`SprintPublic`).
 */
import { GATES, type PaidTier } from '../../entitlement-v2';
import { TRIAL_DAYS } from '../copy/account';
import type { Tagged } from '../copy/agencies';
import { HOME_COPY } from '../copy/home';
import { formatPlanPrice } from '../copy/plan-price';
import { BUY_COPY, planPages, pricingHref } from '../copy/pricing';
import { isSoon, type Features } from '../features';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { count, numberWord, plural } from '../words';
import { shown, taggedWith } from './agencies';

export interface HomePlan {
  name: 'Free' | 'Pro' | 'Agency';
  featured: boolean;
  tag: string;
  price: string;
  sites: number;
  body: string;
  /** Null: the card has no link; `closedLabel` (if any) says why. */
  action: { label: string; href: string } | null;
  closedLabel: string | null;
  /** The plan bought directly (S-644), under the trial button; absent while V2_DIRECT_BUY is off. */
  buy?: HomeBuy;
  lines: { text: string; soon: boolean }[];
}

/**
 * Home has no Monthly / Yearly switch and no session: the button and the yearly link lead to the
 * plan on Pricing on their own interval, where the person buys.
 */
export interface HomeBuy {
  label: string;
  href: string;
  yearly: { label: string; href: string };
  note: string;
}

export interface PlanDoors {
  /** Where Free and Pro's buttons go (Sign-up while the account door is open), else no button. */
  signupHref: string | null;
  /** Agency's trial page while Agency is on sale, else null and the card says it opens shortly. */
  agencyHref: string | null;
  /** Whether a paid plan can be bought (`billingPublic()`). */
  billingOpen: boolean;
  /** V2_DIRECT_BUY is on for everyone (`directBuyPublic`) and Pricing sells; off when absent. */
  directBuy?: boolean;
}

/** The plan's buy button and yearly link, or nothing while the plan cannot be bought. */
function buyOf(tier: PaidTier, doors: PlanDoors): { buy?: HomeBuy } {
  if (!doors.directBuy || !doors.billingOpen) return {};
  if (tier === 'agency' && doors.agencyHref === null) return {};
  return {
    buy: {
      label: BUY_COPY.label(tier, 'month'),
      href: `${pricingHref('month')}#plan-${tier}`,
      yearly: { label: BUY_COPY.orYearly(tier), href: `${pricingHref('year')}#plan-${tier}` },
      note: tier === 'pro' ? BUY_COPY.homeProNote : BUY_COPY.homeAgencyNote,
    },
  };
}

const CADENCE: Record<string, string> = {
  monthly_first_site_only: 'monthly',
  weekly: 'weekly',
};

const cadence = (tier: 'free' | 'pro' | 'agency') => {
  const s = GATES[tier].schedule;
  return Object.hasOwn(CADENCE, s) ? CADENCE[s]! : s;
};

const sitesLine = (tier: 'free' | 'pro' | 'agency', f: Features) => {
  const n = GATES[tier].sites;
  const p = planPages(tier, f.pages_2000);
  return `${count(n)} ${plural(n, 'site', 'sites')}${p === null ? '' : ` · up to ${p}`}`;
};

const lines = (f: Features, items: Tagged[]) =>
  shown(items.map(taggedWith(f))).map((t) => ({ text: t.text, soon: t.coming }));

/** `on`: the sprint features on for everyone; none by default. */
export function homePlans(f: Features, doors: PlanDoors, on: SprintPublic = NO_SPRINT): HomePlan[] {
  // The alert line names email, Slack and webhook, so it needs all three, as Pricing's row does.
  const alertLine = on.incidents && on.webhooks && f.slack && !isSoon(f, 'slack');
  const competitors: Tagged = {
    text: `${count(GATES.agency.competitorsPerSite)} ${plural(GATES.agency.competitorsPerSite, 'competitor', 'competitors')} per site`,
    capabilities: ['competitors'],
  };
  const free = GATES.free;
  const pro = GATES.pro;
  const agency = GATES.agency;
  const trial = `${TRIAL_DAYS} days`;
  const signup = (label: string) =>
    doors.signupHref === null ? null : { label, href: doors.signupHref };
  return [
    {
      name: 'Free',
      featured: false,
      tag: 'no card, ever',
      price: formatPlanPrice('free'),
      sites: free.sites,
      body: `${capital(numberWord(free.sites))} site you care about, re-checked ${cadence('free')}.`,
      action: signup('Create a free account'),
      closedLabel: null,
      lines: lines(f, [
        { text: sitesLine('free', f), capabilities: [] },
        { text: `${cadence('free')} re-check`, capabilities: [] },
        {
          text: `${typeof free.fixesVisible === 'number' ? count(free.fixesVisible) : free.fixesVisible} fixes per audit, with packets`,
          capabilities: ['fix_packets'],
        },
      ]),
    },
    {
      name: 'Pro',
      featured: true,
      tag: doors.billingOpen ? `${trial} free, no card` : `${trial} of Pro, no card`,
      price: formatPlanPrice('pro'),
      sites: pro.sites,
      body: `${capital(numberWord(pro.sites))} sites watched ${on.dailyWatch ? 'every day' : cadence('pro')}, every fix, every proof.`,
      action: signup(`Start with ${trial} of Pro`),
      closedLabel: null,
      ...buyOf('pro', doors),
      lines: lines(f, [
        { text: sitesLine('pro', f), capabilities: [] },
        ...(on.dailyWatch
          ? [
              {
                text: `watched ${HOME_COPY.watched.card.looks}`,
                capabilities: ['daily_watch'],
              } as Tagged,
            ]
          : []),
        ...(alertLine
          ? [
              {
                text: 'one alert per problem, by email, Slack or webhook',
                capabilities: ['incidents', 'slack_alerts', 'webhooks'],
              } as Tagged,
            ]
          : []),
        {
          text: alertLine
            ? `${cadence('pro')} full re-check`
            : `${cadence('pro')} re-check and alerts`,
          capabilities: ['weekly_checks'],
        },
        { text: 'every fix, with packets', capabilities: ['fix_packets'] },
        {
          text: `${count(pro.competitorsPerSite)} ${plural(pro.competitorsPerSite, 'competitor', 'competitors')} per site`,
          capabilities: ['competitors'],
        },
        { text: 'PDF, CSV and JSON export', capabilities: ['exports'] },
        { text: `${count(pro.seats)} seats`, capabilities: ['seats'] },
        {
          text: `${count(pro.fullRendersPerMonth)} full renders a month`,
          capabilities: ['renders'],
        },
      ]),
    },
    {
      name: 'Agency',
      featured: false,
      tag: doors.agencyHref === null ? 'opens shortly' : `${TRIAL_DAYS}-day trial`,
      price: formatPlanPrice('agency'),
      sites: agency.sites,
      body: on.today
        ? `${count(agency.sites)} client sites and ${numberWord(agency.seats)} seats, on one board.`
        : `${count(agency.sites)} client sites, ${numberWord(agency.seats)} seats, reports sent for you.`,
      action:
        doors.agencyHref === null
          ? null
          : { label: `Start a ${TRIAL_DAYS}-day trial`, href: doors.agencyHref },
      closedLabel: doors.agencyHref === null ? 'Opens shortly' : null,
      ...buyOf('agency', doors),
      lines: lines(f, [
        {
          text: `${count(agency.sites)} client sites · ${count(agency.seats)} seats`,
          capabilities: [],
        },
        // The two new lines take the competitors' place, so the card stays short; one alone does not.
        ...(on.today && on.clientRouting ? [] : [competitors]),
        ...(on.today
          ? [
              {
                text: 'a Today board for every client',
                capabilities: ['today_board'],
              } as Tagged,
            ]
          : []),
        ...(on.clientRouting
          ? [
              {
                text: 'each client’s alerts to their own channel',
                capabilities: ['client_routing'],
              } as Tagged,
            ]
          : []),
        { text: 'your logo and domain', capabilities: ['client_report_page'] },
      ]),
    },
  ];
}

const capital = (s: string) => s.replace(/^./u, (c) => c.toUpperCase());
