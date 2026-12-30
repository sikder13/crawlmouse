# Sentry: server errors, failed background steps, CSP reports and the owner alert

What reaches Sentry project `crawlmouse` (org `nahl-technologies-inc`) from the server and from
Inngest, how to force a test error to see it arrive, and the alert rule that pages the owner on a new
production issue (S-02, issue #396).

## What is wired

| Source                                                                                             | Where it is sent from                                                                                                        | What it looks like in Sentry                                                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An uncaught error in a route handler or a server component                                         | `onRequestError` in `apps/web/instrumentation.ts`, which awaits `Sentry.flush` before returning                              | An error issue carrying the request's route, with `environment` and `release` tags                                                                            |
| A page that failed while the server rendered it (the visitor gets the error page with HTTP 200)    | The SDK's page wrapper or `onRequestError`, whichever sees the error first; tagged by `apps/web/lib/server-render-report.ts` | An error issue tagged `signal:server-render-failed`, `route` (the pattern, no ids) and `digest`                                                               |
| An Inngest step that fails its final attempt, or a run that fails its final attempt outside a step | The client middleware in `inngest/failure-reporting.ts`, reported through `apps/web/lib/inngest-failure-sentry.ts`           | An error issue titled `inngest.failed: <function id> › <step id>`, tagged `signal:inngest-failed`, `inngest.function_id`, `inngest.run_id` and `inngest.step` |
| A violation of the enforced CSP                                                                    | The browser, to `report-uri` / `report-to csp` (`apps/web/lib/security/headers.mjs`)                                         | A CSP issue under the deploy's environment (`production`, `preview`)                                                                                          |
| A violation of the report-only CSP                                                                 | The browser, to `report-uri` / `report-to csp-report-only`                                                                   | A CSP issue under the environment `<deploy environment>-csp-report-only`, or `csp-report-only` when the build had no `VERCEL_ENV`                             |

Tags. `environment` is `SENTRY_ENVIRONMENT`, else Vercel's `VERCEL_ENV`, else `NODE_ENV`; `release`
is `SENTRY_RELEASE`, else `VERCEL_GIT_COMMIT_SHA`, the name the Sentry build plugin gives the release
it uploads source maps to (`apps/web/lib/sentry-runtime.ts`). Before S-02 the server SDK chose its
own environment, so a preview's errors were tagged `production`.

A failed render is reported once, by the server. The browser is given the error's digest in place of
the error, does not send it again, and shows the digest as the error page's "Reference:"
(`apps/web/lib/sentry-lazy.ts`). To find the event from a reference, search the issues for
`digest:<reference>`; a reference of 32 hex digits is also an event id. Verify:
`pnpm --filter @crawlmouse/web exec vitest run lib/server-render-report.test.ts lib/sentry-lazy.dom.test.ts`.

A step's failure is reported once: the run that then ends on that step's error is not reported again.
A step that fails on its final attempt and is caught by its function (as `crawlmouse.alert.dispatch`
does for a channel) is still reported. Verify:
`pnpm --filter @crawlmouse/inngest exec vitest run failure-reporting.test.ts`.

Scrubbing is unchanged in shape and now also removes email addresses and `Authorization` headers
(`apps/web/lib/auth/sentry-scrub.ts`). The SDK-pipeline test sends an email address in an error
message and in a query, and a bearer token in a header, and checks that none reaches the transport:
`pnpm --filter @crawlmouse/web exec vitest run __tests__/v2/account-door-sentry.test.ts lib/auth/sentry-scrub.test.ts`.

## Force a test error

Run these on a preview deployment, from a throwaway branch that is deleted afterwards. Nothing here
ships a route that throws on demand.

1. **Route handler.** Add `apps/web/app/api/sentry-test/route.ts`:

   ```ts
   export const dynamic = 'force-dynamic';
   export function GET() {
     throw new Error('S-02 forced route-handler error');
   }
   ```

   Open `<preview URL>/api/sentry-test`. Expect a 500.

2. **Server component.** Add `apps/web/app/sentry-test/page.tsx`:

   ```tsx
   export const dynamic = 'force-dynamic';
   export default function Page() {
     throw new Error('S-02 forced server-component error');
   }
   ```

   Open `<preview URL>/sentry-test`. Expect the error page.

3. **Inngest step.** In `apps/web/lib/v2/ops/functions.ts`, register a function for the test
   (`inngest.createFunction({ id: 's02-forced-failure', retries: 0 }, { event: 'audit.failed' }, async ({ step }) => step.run('forced', () => { throw new Error('S-02 forced step failure'); }))`),
   then send it an `audit.failed` event from the preview's Inngest branch environment (Inngest
   dashboard → the branch environment → Send event). With `retries: 0` the first attempt is the
   final one.

Where each should appear, within a minute, in Sentry → Issues with the environment picker on
`preview`:

- `S-02 forced route-handler error` and `S-02 forced server-component error`, each with tags
  `environment:preview` and `release:<the preview's commit SHA>`.
- `inngest.failed: s02-forced-failure › forced`, with tags `inngest.function_id:s02-forced-failure`
  and `inngest.run_id:<the run's id>`; the run id matches the run in Inngest's dashboard.

Record screenshots of the three issues in the pull request. Then delete the branch and resolve the
three issues.

A preview error does not page the owner: the rule below filters on `production`.

## CSP-report noise

The report-only policy is the stricter one still on trial (CC-SEC-2), so its reports are expected
and are most of the volume. They now arrive under an environment of their own,
`production-csp-report-only` on production, so:

- the issue stream with the environment picker on `production` shows errors and enforced-policy CSP
  reports, and not the report-only ones;
- the alert rule below, filtered on `production`, is not triggered by report-only reports;
- a violation of the enforced policy, which is real breakage, stays in `production` and does alert.

The report-only reports are still stored; choose `production-csp-report-only` in the environment
picker to read them before CC-SEC-2 enforces the policy.

Optional, in Project Settings → Inbound Filters: turn on the CSP filter for known browser-extension
sources. It drops reports whose blocked URI is an extension scheme, which are not ours to fix.

## The owner alert (apply in Sentry)

Create one issue alert in project `crawlmouse` (Alerts → Create Alert → Issues). If an API token
with `alerts:write` is at hand, the same fields go to the project's rules endpoint; otherwise set
them in the UI.

| Field           | Value                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------ |
| Name            | `Production: new issue (owner)`                                                                  |
| Environment     | `production`                                                                                     |
| When            | "A new issue is created" **or** "The issue changes state from resolved to unresolved"            |
| If              | (no filter)                                                                                      |
| Then            | "Send a notification to Member: <owner>" (email; the Sentry mobile app adds a push if installed) |
| Action interval | 5 minutes (the shortest Sentry offers)                                                           |

Sentry evaluates an issue alert as the event is processed, so the notification leaves within
seconds of the event arriving; the forced errors above, repeated on production with the same
throwaway approach, are the check that it arrives inside a minute. Record the time between the
request and the email in the pull request.

The existing signal rules (`signal:audit-failed`, `signal:check-failed`, `signal:signin-canary`,
`signal:founder-notice-failed`) are unchanged. `signal:inngest-failed` needs no rule of its own: a
new one is a new production issue.

## Billing job alerts (S-04, issue #398)

The hourly billing jobs, `crawlmouse.trial.clock` and `crawlmouse.billing.past-due-sweep`, record a
summary of every run: `due`, `processed`, `skipped` with a count per reason, and `failed` with
account ids (`inngest/billing-job-report.ts`). Each summary is logged as a JSON line
(`"event":"billing.job.summary"`) and sent as the Inngest event `billing.job.summary`.

A Sentry event tagged `signal:billing-job-failed` is raised (`apps/web/lib/billing/job-report.ts`)
when:

| `billing.alert` tag | When                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `failed`            | an account's step failed past its retries; the extra `failedAccountIds` names the accounts                                                   |
| `exception`         | the job's list read (`due`, `candidates`) failed past its retries, or the trial clock's reminder read failed (`stage`)                       |
| `missed`            | `crawlmouse.billing.job-heartbeat` (hourly at :45) found no summary for a job's latest slot, 15 minutes after it (`expectedAt`, `lastRunAt`) |

The `billing.job` tag names the job. The event's fingerprint is the signal, the job and the kind, so
a recurring failure is one issue. Verify:
`pnpm --filter @crawlmouse/inngest exec vitest run trial-clock.test.ts past-due-sweep.test.ts billing-heartbeat.test.ts billing-job-report.test.ts`.

The heartbeat reads the summaries through Inngest's REST API with `INNGEST_SIGNING_KEY` (and
`INNGEST_ENV` on a branch environment). It runs on Inngest, so it does not see an outage that stops
every function of the app.

### The owner alert for it (apply in Sentry)

The rule above pages only on a new issue, and a recurring billing failure is one issue. Add a
second issue alert so each failure pages:

| Field           | Value                                                         |
| --------------- | ------------------------------------------------------------- |
| Name            | `Production: billing job failed (owner)`                      |
| Environment     | `production`                                                  |
| When            | "The issue is seen more than 0 times in 1 minute"             |
| If              | "The event's tags match `signal` equals `billing-job-failed`" |
| Then            | "Send a notification to Member: <owner>"                      |
| Action interval | 5 minutes                                                     |

### The last 48 hours

```bash
pnpm --filter @crawlmouse/scripts exec tsx ops/billing-job-status.ts
pnpm --filter @crawlmouse/scripts exec tsx ops/billing-job-status.ts --hours=12
```

Read only, with `INNGEST_SIGNING_KEY` set. It prints one line per run, oldest first, then one line
per hourly slot that has no run, and exits 1 when a run failed or a slot was missed.

## Rollback

Revert the S-02 commits. The server SDK then picks its own environment again, Inngest failures go
unreported except through the per-function signals above, and the report-only CSP reports return
to the deploy's environment. The Sentry alert rule can stay; it only reads `production`.
