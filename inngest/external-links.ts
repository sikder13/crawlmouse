/**
 * F-11's external links check, `crawlmouse.check.external-links`: after a Pro or Agency account's
 * check finishes, asks up to 500 of the external URLs its pages link to whether they answer. The step
 * bodies are injected (apps/web/lib/v2/pipeline/steps/external-links.ts): this package does not
 * import the app.
 *
 * It runs on `check.finished`, so it is a run of its own: the check is already saved, and nothing here
 * can delay it, change its grade or fail it. `plan` decides whether the account's plan has the check
 * and stores the URLs; it answers 0 links for a Free account and for a check no account keeps, and
 * then nothing is asked. Each `probe-k` asks the URLs not asked yet and stores what they answered,
 * starting none after EXTERNAL_LINKS_STEP_S. A probe step starts only while EXTERNAL_LINKS_WALL_S
 * holds; the URLs left at its end are recorded as not reached by `finish`.
 */
import { inngest } from './client';
import type { CheckFinished } from './check-events';

export const EXTERNAL_LINKS_FN_ID = 'crawlmouse.check.external-links';

/** The longest one probe step starts URLs for (the route's maxDuration is 800 s). */
export const EXTERNAL_LINKS_STEP_S = 240;
/** No probe step starts once this much has passed since the plan. */
export const EXTERNAL_LINKS_WALL_S = 900;

export interface ExternalLinkSteps {
  /** Stores the URLs to ask; `links` is how many, and `at` the step's time, the wall's zero. */
  plan(check: CheckFinished): Promise<{ links: number; at: number }>;
  /** Asks URLs not asked yet, starting none after `stepMs`; `left` is how many remain. */
  probe(check: CheckFinished, stepMs: number): Promise<{ left: number; at: number }>;
  /** Ends the check: every URL not asked is recorded as not reached. */
  finish(check: CheckFinished): Promise<{ not_reached: number }>;
}

export interface ExternalLinkStepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
}

export async function runExternalLinks(
  ctx: { check: CheckFinished; step: ExternalLinkStepTools },
  steps: ExternalLinkSteps,
): Promise<{ links: number; probes: number; not_reached: number }> {
  const { check, step } = ctx;
  const plan = await step.run('plan', () => steps.plan(check));
  const endsAt = plan.at + EXTERNAL_LINKS_WALL_S * 1000;
  let { links: left, at } = plan;
  let probes = 0;
  while (left > 0 && at < endsAt) {
    const stepMs = Math.min(EXTERNAL_LINKS_STEP_S * 1000, endsAt - at);
    ({ left, at } = await step.run(`probe-${probes++}`, () => steps.probe(check, stepMs)));
  }
  const ended = left > 0 ? await step.run('finish', () => steps.finish(check)) : { not_reached: 0 };
  return { links: plan.links, probes, not_reached: ended.not_reached };
}

/**
 * The function. One run per check for 24 hours, whatever sends the event again, and two checks at
 * once: within a check no host is asked by two requests at the same time, and across checks by two at
 * most. A run that fails still ends its record, so a page never says the check is running for good.
 */
export function createExternalLinksFn(steps: () => ExternalLinkSteps) {
  return inngest.createFunction(
    {
      id: EXTERNAL_LINKS_FN_ID,
      idempotency: 'event.data.checkId',
      retries: 2,
      concurrency: { limit: 2 },
      onFailure: async ({ event, step }) => {
        await step.run('finish-failed', () => steps().finish(event.data.event.data));
      },
    },
    { event: 'check.finished' },
    ({ event, step }) =>
      runExternalLinks(
        {
          check: event.data,
          step: { run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T> },
        },
        steps(),
      ),
  );
}
