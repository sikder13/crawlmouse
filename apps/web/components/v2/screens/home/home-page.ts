/**
 * Everything Home renders (note 057), built once for the live page, the preview and the tests: the
 * example audit's story (the bad-site fixture's first audit, as an example), the plan cards from the
 * plan values, and the dated real-audit snapshot.
 *
 * The example's clock is its own: "next check" is counted from the example check's finish, so the
 * static page says the same thing whenever it was built.
 */
import { REAL_AUDIT, type RealAudit } from '../../../../lib/v2/real-audit';
import { HOME_COPY } from '../../../../lib/v2/copy/home';
import type { Features } from '../../../../lib/v2/features';
import { findCheck, fixture, type ViewDataset } from '../../../../lib/v2/fixtures';
import { CHECKS } from '../../../../lib/v2/recordings';
import { NO_SPRINT, type SprintPublic } from '../../../../lib/v2/sprint-public';
import {
  exampleAlertParts,
  exampleAlertTime,
  exampleRobotsChange,
  type AlertPart,
} from '../../../../lib/v2/view/example-alert';
import { homePlans, type HomePlan, type PlanDoors } from '../../../../lib/v2/view/home-plans';
import { homeStory, type HomeStory } from '../../../../lib/v2/view/home-story';
import { verdictCell } from './verdict-cell';

export interface HomePageData {
  story: HomeStory;
  plans: HomePlan[];
  real: RealAudit;
  signupHref: string | null;
  /** Step five's sentence while the daily watch and incidents are on for everyone; else absent. */
  watched?: string;
  /** Step five's example while they are: the alert as an incident words it, and how it is watched. */
  watching?: Watching;
}

export interface Watching {
  /** When the example's alert is sent: "Thu 20:39 EDT". */
  from: string;
  parts: AlertPart[];
  card: { label: string; looks: string };
}

/** The same alert as Product's example, from the same change. */
function watchingOf(d: ViewDataset, siteId: string): Watching {
  const site = d.sites.find((s) => s.id === siteId)!;
  const zone = d.accounts.find((a) => a.id === site.account_id)!.timezone;
  const change = exampleRobotsChange(d, siteId);
  return {
    from: exampleAlertTime(change, zone),
    parts: exampleAlertParts(change, site.host, zone),
    card: HOME_COPY.watched.card,
  };
}

export const PREVIEW_DOORS: PlanDoors = {
  signupHref: '/signup',
  agencyHref: null,
  billingOpen: true,
};

/** `on`: the sprint features on for everyone, read by the live page (`sprintPublic()`). */
export function homePage(
  features: Features,
  doors: PlanDoors = PREVIEW_DOORS,
  on: SprintPublic = NO_SPRINT,
): HomePageData {
  const d = fixture('bad-site');
  const { finished_at: finished, site_id: siteId } = findCheck(d, CHECKS.badFirstAudit);
  if (finished === null) throw new Error('The example check has not finished');
  return {
    story: homeStory(d, CHECKS.badFirstAudit, finished, features, verdictCell),
    plans: homePlans(features, doors, on),
    real: REAL_AUDIT,
    signupHref: doors.signupHref,
    ...(on.dailyWatch && on.incidents
      ? { watched: HOME_COPY.watched.subWatched, watching: watchingOf(d, siteId) }
      : {}),
  };
}
