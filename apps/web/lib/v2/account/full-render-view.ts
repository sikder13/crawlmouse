/**
 * Row 17's full-render control as the site page and the Without-JS page show it: plain values and
 * copy, with no server read, so a screen can import it (the reads are in full-render.ts).
 */
import { FULL_RENDER_MAX_PAGES, type NotRenderedReason } from '@crawlmouse/engine/v2/pipeline';
import type { Check } from '@crawlmouse/types/v2';
import { GATES } from '../../entitlement-v2';
import { count } from '../words';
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
      /** What the site's last full render did, from its check's record; null when none is recorded. */
      note: string | null;
    };

/** What the control reads from the site's last ended check (`checks.without_js`). */
export type LastRender = Pick<NonNullable<Check['without_js']>, 'full_render' | 'readable'>;
type FullRenderRecord = NonNullable<LastRender['full_render']>;

/**
 * Why a planned page was not rendered, in the member's words, for each of the engine's reasons
 * (render/run.ts NOT_RENDERED); typed over the reasons, so a reason added there fails to compile here.
 * Each reads after a count ("37 could not be measured").
 */
export const NOT_RENDERED_WORDS: Record<NotRenderedReason, string> = {
  not_configured: 'could not render here',
  caps_not_configured: 'could not render here',
  not_admitted: 'were refused by our address rules',
  check_cap: 'were past the full render’s browser time',
  daily_cap: 'were past today’s render time',
  daily_budget_unavailable: 'could not get today’s render time',
  rate_limited: 'were rate-limited by the renderer',
  timed_out: 'timed out',
  page_failed: 'failed to load in the browser',
  api_error: 'got an error from the renderer',
  bad_reply: 'got an unreadable reply from the renderer',
  oversize: 'were too large to read',
  network_error: 'hit a network error',
  challenged: 'showed a challenge page',
  nothing_rendered: 'rendered no words',
  measure_failed: 'could not be measured',
  out_of_time: 'ran out of time',
  phase_threw: 'stopped on an error',
};

/** A recorded reason in words; a code this build does not know is shown as recorded. */
const wordsFor = (reason: string): string =>
  Object.hasOwn(NOT_RENDERED_WORDS, reason)
    ? NOT_RENDERED_WORDS[reason as NotRenderedReason]
    : reason;

const pages = (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'}`;

/**
 * The line for the site's last full render, built from its record (CTO note 103): every count and
 * reason it names is read from `full_render`, so it cannot name a reason the record does not hold.
 */
export function fullRenderNote(record: FullRenderRecord): string {
  // CTO note 116: the full render's function failed; the check was built from its sample.
  if (record.failed === true) {
    const which =
      record.planned > 0 ? ` before any of its ${pages(record.planned)} reached the check` : '';
    return `The last full render failed${which}. It was given back, so it does not count against this month.`;
  }
  if (record.planned === 0) {
    return 'The last full render had no page left to render: the check’s sample already held every graded page.';
  }
  const unread = record.planned - record.rendered;
  if (unread === 0) return `The last full render rendered ${pages(record.rendered)} more.`;
  const why = record.not_rendered.map((r) => `${count(r.pages)} ${wordsFor(r.reason)}`).join(', ');
  const back =
    record.rendered === 0 ? ' It was given back, so it does not count against this month.' : '';
  return `The full render could not read ${count(unread)} of ${pages(record.planned)}: ${why}.${back}`;
}

/** The last check measured every graded page, so a full render has nothing left to render. */
const covered = (last: LastRender | null | undefined): number | null => {
  const r = last?.readable;
  return r && r.graded_pages > 0 && r.measured_pages >= r.graded_pages ? r.graded_pages : null;
};

export const PRO_FULL_RENDERS = GATES.pro.fullRendersPerMonth;
export const AGENCY_FULL_RENDERS = GATES.agency.fullRendersPerMonth;

export const FULL_RENDER_COPY = {
  title: `Render every page, up to ${count(FULL_RENDER_MAX_PAGES)} pages a run`,
  plan: `Pro renders every page, up to ${count(FULL_RENDER_MAX_PAGES)} pages a run: ${PRO_FULL_RENDERS} full renders a month (Agency ${AGENCY_FULL_RENDERS}).`,
  left: (left: number, limit: number) => `${left} of ${limit} left this month`,
  spent: 'This month’s full renders are used. They return on the first of next month (UTC).',
  running: 'A check of this site is running. Ask once it ends.',
  dayFull: 'Today’s render time is used. Full renders start again at 00:00 UTC.',
  notReady: 'Full renders are not running yet.',
  covered: (graded: number) =>
    `Every graded page is already rendered: the last check measured all ${count(graded)}.`,
} as const;

/**
 * The control, for a plan with full renders, with how many are left this month; disabled with its
 * reason when full renders cannot run here, the site's last check already measured every graded page
 * (nothing is left to render, CTO note 103), the month's are used, a check of the site is running, or
 * today's render time cannot hold one. With the line for the site's last full render, when its check
 * recorded one. For a plan without them, the plan line instead.
 */
export function fullRenderControl(input: {
  limit: number;
  used: number;
  ready: boolean;
  running: boolean;
  dayRoom: boolean;
  siteId: string;
  /** The site's last ended check's render record; null or left out when it has none. */
  last?: LastRender | null;
}): FullRenderControlView {
  if (input.limit <= 0) return { kind: 'plan', line: FULL_RENDER_COPY.plan };
  const left = Math.max(0, input.limit - input.used);
  const all = covered(input.last);
  const disabled = !input.ready
    ? FULL_RENDER_COPY.notReady
    : all !== null
      ? FULL_RENDER_COPY.covered(all)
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
    note: input.last?.full_render ? fullRenderNote(input.last.full_render) : null,
  };
}
