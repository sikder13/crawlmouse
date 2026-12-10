/**
 * What the Continue page says once the sign-in has decided something (lane e2; the design's co_trial,
 * co_free and co_full). Every number is the data's or the plan table's (OPERATING-RULES §10): the
 * trial's end as the account row holds it, in the account's zone; Free's limits from GATES; the named
 * site's plan limit as the sign-in read it.
 */
import type { LandingSaid } from '@/lib/auth/landing';
import { TRIAL_REMINDER_DAYS_BEFORE_END } from '@/lib/auth/constants';
import { GATES, type Tier, type TierGates } from '@/lib/entitlement-v2';
import { TRIAL_DAYS } from '@/lib/v2/copy/account';
import { dayDateYear, hourMinuteZoned } from '@/lib/v2/format';
import { numberWord, plural } from '@/lib/v2/words';
import type { PillState } from '../../pill-states';

export interface LandedCopy {
  /** Null keeps the plain "signed in" heading. */
  heading: string | null;
  pill: { state: PillState; text: string } | null;
  lines: string[];
}

const SCHEDULE: Record<TierGates['schedule'], string> = {
  monthly_first_site_only: 'monthly',
  weekly: 'weekly',
};

/** The plan a full account can move to for more sites; Agency has none above it. */
const LARGER: Record<Tier, { name: string; tier: Tier } | null> = {
  free: { name: 'Pro', tier: 'pro' },
  pro: { name: 'Agency', tier: 'agency' },
  agency: null,
};

const sites = (n: number) => `${n} ${plural(n, 'site', 'sites')}`;

function freeTerms(): string {
  const free = GATES.free;
  return `${sites(free.maxSites)}, ${SCHEDULE[free.schedule]} checks, ${free.fixesVisible} fixes per check`;
}

/**
 * The page's heading, pill and lines, or null when the sign-in decided nothing worth saying. A site
 * that was not added comes first: it is the one outcome the person has to act on.
 */
export function landedCopy(said: LandingSaid | undefined): LandedCopy | null {
  if (said === undefined) return null;
  const { trial, site } = said;

  if (site?.added === false) {
    const larger = LARGER[site.tier];
    const inUse =
      site.limit === 1
        ? 'one site is'
        : `${numberWord(site.limit)} ${plural(site.limit, 'site', 'sites')} are`;
    const other = site.limit === 1 ? 'the other site' : 'one of the other sites';
    return {
      heading: 'You are signed in. The site was not added.',
      pill: { state: 'warn', text: 'site not added' },
      lines: [
        `Your plan’s ${inUse} already in use, so ${site.host} was not added and nothing was checked.`,
        `To check it, remove ${other} from your dashboard${
          larger === null
            ? ''
            : `, or move to ${larger.name} for up to ${sites(GATES[larger.tier].maxSites)}`
        }.`,
      ],
    };
  }

  const check =
    site?.added === true && site.checkStarted
      ? [`The first check of ${site.host} has started.`]
      : [];

  if (trial?.started === true) {
    const date = dayDateYear(trial.endsAt, trial.zone);
    return {
      heading: `Your account is ready, with ${TRIAL_DAYS} days of Pro.`,
      pill: { state: 'ok', text: `Pro until ${date}` },
      lines: [
        `Pro runs until ${date}, ${hourMinuteZoned(trial.endsAt, trial.zone)}, with no card; we email you ${numberWord(TRIAL_REMINDER_DAYS_BEFORE_END)} days before it ends.`,
        ...check,
      ],
    };
  }

  if (trial?.started === false) {
    return {
      heading: 'Your account is ready, on Free.',
      pill: { state: 'neutral', text: 'Free' },
      lines: [
        `This address, device or network has had a Pro trial before, so this account starts on Free: ${freeTerms()}.`,
        ...check,
      ],
    };
  }

  return check.length > 0 ? { heading: null, pill: null, lines: check } : null;
}
