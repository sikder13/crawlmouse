/**
 * Failed background work reaches the error tracker (S-02). A client middleware sees every function
 * run this client serves and reports:
 *
 * - a step that failed its final attempt (its last retry, or a `NonRetriableError`), whether or not
 *   the function then catches the step's error, as alertFn does for a channel;
 * - a run that failed its final attempt outside any step. A run that ends because a step failed is
 *   reported once, as that step.
 *
 * Each report names the function id and the run id. The reporter is injected, as
 * setAuditFailureReporter's is, so this package carries no error-tracker dependency; the web app's
 * Inngest serve route registers Sentry's. Until one is registered, nothing is reported.
 */
import { InngestMiddleware } from 'inngest';
// The subpath, not the barrel: the client loads this module, and the barrel would pull the whole
// engine into every module graph that loads the client (the go-live check's among them).
import { toPersistableText } from '@crawlmouse/engine/text-safety';

/** What the reporter receives. `step` is null when the run failed outside any step. */
export interface InngestFailureReport {
  functionId: string;
  runId: string;
  step: { id: string; name: string | null } | null;
  attempt: number;
  error: { name: string; message: string };
}

export type InngestFailureReporter = (report: InngestFailureReport) => void | Promise<void>;

/** The error's message, cut: a crawl error can carry a crawled URL, which is the user's input. */
export const MAX_ERROR_MESSAGE_BYTES = 500;
const MAX_ERROR_NAME_BYTES = 100;
/** Inngest's own default: three retries, four attempts. */
const DEFAULT_RETRIES = 3;

let reporter: InngestFailureReporter | null = null;

/** Registers the reporter (the web app's Sentry one); null turns reporting off. */
export function setInngestFailureReporter(next: InngestFailureReporter | null): void {
  reporter = next;
}

/** A `NonRetriableError` is known by its name, which survives the SDK's serialisation. */
function isNamed(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === name;
}

/** The SDK's StepError: the error a failed step's `step.run` throws into the function. */
function isStepError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { stepId?: unknown }).stepId === 'string'
  );
}

function describe(error: unknown): { name: string; message: string } {
  const e = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : null;
  const name = typeof e?.name === 'string' ? e.name : typeof error;
  const message = typeof e?.message === 'string' ? e.message : String(error);
  return {
    name: toPersistableText(name, MAX_ERROR_NAME_BYTES),
    message: toPersistableText(message, MAX_ERROR_MESSAGE_BYTES),
  };
}

interface RunFacts {
  functionId: string;
  runId: string;
  attempt: number;
  maxAttempts: number;
}

/** The function's configured attempts: its `retries` plus one, or Inngest's default. */
function configuredAttempts(fn: unknown): number {
  const retries = (fn as { opts?: { retries?: unknown } } | undefined)?.opts?.retries;
  return (typeof retries === 'number' && retries >= 0 ? retries : DEFAULT_RETRIES) + 1;
}

function functionIdOf(fn: unknown): string {
  const f = fn as { id?: (prefix?: string) => string; opts?: { id?: unknown } } | undefined;
  if (typeof f?.opts?.id === 'string') return f.opts.id;
  if (typeof f?.id === 'function') return f.id();
  return 'unknown';
}

/** The step's own id (`step.run('<id>', …)`) and its display name, as the SDK records them. */
function stepIdOf(step: { userland?: { id?: unknown }; displayName?: unknown; name?: unknown }): {
  id: string;
  name: string | null;
} {
  const id = [step.userland?.id, step.name, step.displayName].find(
    (v): v is string => typeof v === 'string' && v !== '',
  );
  return {
    id: id ?? 'unknown',
    name: typeof step.displayName === 'string' ? step.displayName : null,
  };
}

async function send(report: InngestFailureReport): Promise<void> {
  if (reporter === null) return;
  try {
    await reporter(report);
  } catch {
    // Reporting never changes the run's own outcome.
  }
}

export const failureReportingMiddleware = new InngestMiddleware({
  name: 'crawlmouse-failure-reporting',
  init() {
    return {
      onFunctionRun({ ctx, fn }) {
        const facts: RunFacts = {
          functionId: functionIdOf(fn),
          runId: ctx.runId,
          attempt: 0,
          maxAttempts: configuredAttempts(fn),
        };
        return {
          transformInput({ ctx: full }) {
            const c = full as { attempt?: unknown; maxAttempts?: unknown };
            if (typeof c.attempt === 'number') facts.attempt = c.attempt;
            if (typeof c.maxAttempts === 'number' && c.maxAttempts > 0) {
              facts.maxAttempts = c.maxAttempts;
            }
          },
          async transformOutput({ result, step }) {
            const error = result.error;
            if (error === undefined || error === null) return;
            const final =
              isNamed(error, 'NonRetriableError') || facts.attempt + 1 >= facts.maxAttempts;
            // A run rejected with the StepError of a step that failed: that step was reported. The
            // SDK gives a StepError the failed error's own name, so it is known by its `stepId`.
            if (step === undefined && isStepError(error)) return;
            if (!final) return;
            await send({
              functionId: facts.functionId,
              runId: facts.runId,
              step: step === undefined ? null : stepIdOf(step),
              attempt: facts.attempt,
              error: describe(error),
            });
          },
        };
      },
    };
  },
});
