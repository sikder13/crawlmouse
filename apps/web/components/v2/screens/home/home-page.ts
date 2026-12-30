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
import { findCheck, fixture } from '../../../../lib/v2/fixtures';
import { CHECKS } from '../../../../lib/v2/recordings';
import { NO_SPRINT, type SprintPublic } from '../../../../lib/v2/sprint-public';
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
  const finished = findCheck(d, CHECKS.badFirstAudit).finished_at;
  if (finished === null) throw new Error('The example check has not finished');
  return {
    story: homeStory(d, CHECKS.badFirstAudit, finished, features, verdictCell),
    plans: homePlans(features, doors, on),
    real: REAL_AUDIT,
    signupHref: doors.signupHref,
    ...(on.dailyWatch && on.incidents ? { watched: HOME_COPY.watched.subWatched } : {}),
  };
}
