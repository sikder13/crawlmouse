/**
 * Home's three plan cards (note 057), every figure read from the value that enforces it: sites,
 * seats, pages, cadence, fixes and competitors from `GATES`; prices from `formatPlanPrice`; the trial
 * from `TRIAL_DAYS`. A line naming a capability carries the switch's mark (`taggedWith`), so what
 * V2_HIDE_FEATURES hides is dropped and what it marks coming says so.
 */
import { GATES } from '../../entitlement-v2';
import { TRIAL_DAYS } from '../copy/account';
import type { Tagged } from '../copy/agencies';
import { formatPlanPrice } from '../copy/plan-price';
import { planPages } from '../copy/pricing';
import type { Features } from '../features';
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
  lines: { text: string; soon: boolean }[];
}

export interface PlanDoors {
  /** Where Free and Pro's buttons go (Sign-up while the account door is open), else no button. */
  signupHref: string | null;
  /** Agency's trial page while Agency is on sale, else null and the card says it opens shortly. */
  agencyHref: string | null;
  /** Whether a paid plan can be bought (`billingPublic()`). */
  billingOpen: boolean;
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

export function homePlans(f: Features, doors: PlanDoors): HomePlan[] {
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
      body: `${capital(numberWord(pro.sites))} sites watched ${cadence('pro')}, every fix, every proof.`,
      action: signup(`Start with ${trial} of Pro`),
      closedLabel: null,
      lines: lines(f, [
        { text: sitesLine('pro', f), capabilities: [] },
        { text: `${cadence('pro')} re-check and alerts`, capabilities: ['weekly_checks'] },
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
      body: `${count(agency.sites)} client sites, ${numberWord(agency.seats)} seats, reports sent for you.`,
      action:
        doors.agencyHref === null
          ? null
          : { label: `Start a ${TRIAL_DAYS}-day trial`, href: doors.agencyHref },
      closedLabel: doors.agencyHref === null ? 'Opens shortly' : null,
      lines: lines(f, [
        {
          text: `${count(agency.sites)} client sites · ${count(agency.seats)} seats`,
          capabilities: [],
        },
        {
          text: `${count(agency.competitorsPerSite)} ${plural(agency.competitorsPerSite, 'competitor', 'competitors')} per site`,
          capabilities: ['competitors'],
        },
        { text: 'your logo and domain', capabilities: ['client_report_page'] },
      ]),
    },
  ];
}

const capital = (s: string) => s.replace(/^./u, (c) => c.toUpperCase());
