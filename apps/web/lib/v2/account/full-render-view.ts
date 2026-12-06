/**
 * Row 17's full-render control as the site page and the Without-JS page show it: plain values and
 * copy, with no server read, so a screen can import it (the reads are in full-render.ts).
 */
import { FULL_RENDER_MAX_PAGES } from '@crawlmouse/engine/v2/pipeline';
import { GATES } from '../../entitlement-v2';
import { action, type ActionView } from '../view/account-actions';

/** What the site page and the Without-JS page show for full renders. */
export type FullRenderControlView =
  | { kind: 'plan'; line: string }
  | {
      kind: 'control';
      title: string;
      left: string;
      /** The request, or null when it cannot be asked now. */
      action: ActionView | null;
      /** Why it cannot be asked now, or null when it can. */
      disabled: string | null;
    };

export const PRO_FULL_RENDERS = GATES.pro.fullRendersPerMonth;
export const AGENCY_FULL_RENDERS = GATES.agency.fullRendersPerMonth;

export const FULL_RENDER_COPY = {
  title: `Render every page, up to ${FULL_RENDER_MAX_PAGES} pages a run`,
  plan: `Pro renders every page, up to ${FULL_RENDER_MAX_PAGES} pages a run: ${PRO_FULL_RENDERS} full renders a month (Agency ${AGENCY_FULL_RENDERS}).`,
  left: (left: number, limit: number) => `${left} of ${limit} left this month`,
  spent: 'This month’s full renders are used. They return on the first of next month (UTC).',
  running: 'A check of this site is running. Ask once it ends.',
  dayFull: 'Today’s render time is used. Full renders start again at 00:00 UTC.',
  notReady: 'Full renders are not running yet.',
} as const;

/**
 * The control, for a plan with full renders, with how many are left this month; disabled with its
 * reason when the month's are used, a check of the site is running, today's render time cannot hold
 * one, or full renders cannot run here. For a plan without them, the plan line instead.
 */
export function fullRenderControl(input: {
  limit: number;
  used: number;
  ready: boolean;
  running: boolean;
  dayRoom: boolean;
  siteId: string;
}): FullRenderControlView {
  if (input.limit <= 0) return { kind: 'plan', line: FULL_RENDER_COPY.plan };
  const left = Math.max(0, input.limit - input.used);
  const disabled = !input.ready
    ? FULL_RENDER_COPY.notReady
    : left === 0
      ? FULL_RENDER_COPY.spent
      : input.running
        ? FULL_RENDER_COPY.running
        : !input.dayRoom
          ? FULL_RENDER_COPY.dayFull
          : null;
  return {
    kind: 'control',
    title: FULL_RENDER_COPY.title,
    left: FULL_RENDER_COPY.left(left, input.limit),
    action:
      disabled === null
        ? action(
            'runCheck',
            FULL_RENDER_COPY.title,
            { id: input.siteId },
            {
              fields: { full_render: '1' },
            },
          )
        : null,
    disabled,
  };
}
