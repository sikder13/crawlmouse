/**
 * The server SDK's DSN, environment and release (S-02), read from the runtime's env.
 *
 * - `environment`: `SENTRY_ENVIRONMENT`, else Vercel's `VERCEL_ENV` (`production`, `preview`,
 *   `development`), else `NODE_ENV`. Left to the SDK, every deploy reports as `production`, so a
 *   preview's forced test error would page the production alert rule.
 * - `release`: `SENTRY_RELEASE`, else the deploy's commit (`VERCEL_GIT_COMMIT_SHA`), the name the
 *   Sentry build plugin gives the release it uploads source maps to on Vercel. Undefined leaves the
 *   SDK's own choice in place.
 * - `dsn`: `SENTRY_DSN`, else the browser's `NEXT_PUBLIC_SENTRY_DSN` (the same project), so a
 *   deploy that sets only the public one still reports server errors.
 */
export interface SentryRuntimeOptions {
  dsn: string | undefined;
  environment: string | undefined;
  release: string | undefined;
}

/** How long a request error's event may take to reach Sentry before `onRequestError` returns. */
export const REQUEST_ERROR_FLUSH_MS = 2000;

type Env = Readonly<Record<string, string | undefined>>;

const first = (...values: (string | undefined)[]) =>
  values.map((v) => v?.trim()).find((v): v is string => Boolean(v));

export function sentryRuntimeOptions(env: Env = process.env): SentryRuntimeOptions {
  return {
    dsn: first(env.SENTRY_DSN, env.NEXT_PUBLIC_SENTRY_DSN),
    environment: first(env.SENTRY_ENVIRONMENT, env.VERCEL_ENV, env.NODE_ENV),
    release: first(env.SENTRY_RELEASE, env.VERCEL_GIT_COMMIT_SHA),
  };
}
