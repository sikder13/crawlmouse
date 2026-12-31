import { NO_SPRINT, type SprintPublic } from '../../../../lib/v2/sprint-public';

/** Every sprint feature on for everyone: what a public page is given once each switch is 1. */
export const SPRINT_ON = Object.fromEntries(
  Object.keys(NO_SPRINT).map((feature) => [feature, true]),
) as Record<keyof SprintPublic, true>;
