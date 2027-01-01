# Launch day — the first 24 hours

v2 goes live for everyone at once, with no beta (owner decision, 2026-11-13). This page is what is
watched after the switch, and the lines that end it. The abort lines are written here, before the
launch, so that no one decides them during it.

Before the first step, the go/no-go list holds (`docs/ops/go-no-go.md`,
`pnpm golive:check -- --go-no-go --step 5`).

## The switch order

`docs/ops/go-live.md` is the order and the only source of it: step 1 (the production worker), then
`V2_PIPELINE`, `V2_ACCOUNT_DOOR`, `V2_CHECKS_PUBLIC` and `V2_BILLING`, one flag per step, each with
its check (`pnpm golive:check -- --step <N>`), its smoke table, its 30-minute watch and its rollback.
The titles come from `scripts/golive/steps.ts` (`STEP_TITLE`). This page does not repeat them: the
24 hours below start when step 5's 30-minute watch has passed.

Who: the **owner** (UD) switches each step and makes each abort decision. The **CTO** watches beside
the owner and calls an abort line when one is crossed; on a wrong-account view (below) either one rolls
back first and tells the other after.

## The 24-hour watch

Look at each row at the times in the last column. A row that crosses an abort line goes to
[Abort lines](#abort-lines) at once, whatever the time.

| What                  | Where                                                                                                                                                                                                                                                                                                      | Who   | When                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------- |
| Sentry issues         | Sentry → `crawlmouse` → Issues, first seen in the last hour, then the tagged signals listed below                                                                                                                                                                                                          | CTO   | each hour for the first 6, then at hours 12 and 24 |
| The `signal:*` alerts | Sentry → Alerts: each rule for a signal below; its mail                                                                                                                                                                                                                                                    | owner | as each alert arrives                              |
| Inngest failures      | Inngest → Runs, status Failed, production app                                                                                                                                                                                                                                                              | CTO   | each hour for the first 6, then at hours 12 and 24 |
| The Inngest budget    | Inngest → Usage (executions this month) against the line in `docs/ops/inngest-budget.md`                                                                                                                                                                                                                   | CTO   | at hours 1, 6, 12 and 24                           |
| Stripe events         | Stripe → Developers → Webhooks → the live endpoint for `/api/webhooks/stripe-account`: failed deliveries; Stripe → Events                                                                                                                                                                                  | owner | each hour for the first 6, then at hours 12 and 24 |
| Founder notices       | the `FOUNDER_NOTIFY_TO` mailbox: sign-ups, agency accounts, cancellations (CC-33; notices about internal accounts are prefixed `[TEST]`)                                                                                                                                                                   | owner | as they arrive                                     |
| `/status`             | `https://crawlmouse.com/status`, what customers read: today a static page in v1's design that always says every part is operational (it says so itself), so it is read for anything false, not as a signal; the measured answer is `curl -s https://crawlmouse.com/api/health` (`ok`, `version`, `commit`) | CTO   | each hour for the first 6, then at hours 12 and 24 |
| 5xx answers           | Vercel → `crawlmouse-001` → Observability, status 5xx, against the hour before step 2                                                                                                                                                                                                                      | CTO   | each hour for the first 6, then at hours 12 and 24 |
| Check failure rate    | the query under [Check failure rate](#check-failure-rate)                                                                                                                                                                                                                                                  | CTO   | each hour for the first 6, then at hours 12 and 24 |

### The Sentry signals

A signal is the `signal` tag on a Sentry event; an alert rule matches it. The tags set in this tree
(each `signal` property of a `tags` object literal in the non-test source of `apps/web`, `inngest`
and `packages`, read with the TypeScript parser, so a tag written over several lines counts), listed
by:

```bash
pnpm --filter @crawlmouse/scripts exec tsx golive/signals.ts
```

<!-- launch-day:signals:start -->

Set as a literal:

- `audit-failed`
- `billing-job-failed`
- `check-failed`
- `crawl-degraded`
- `founder-notice-failed`
- `full-render-nothing-rendered`
- `inngest-failed`
- `landing-failed`
- `ledger-key-missing`
- `ledger-write-failed`
- `reconcile-drift`
- `schedule-claim`
- `signin-canary`
- `stripe-account-webhook`
- `stripe-account-webhook-sig-fail`
- `stripe-webhook-sig-fail`
- `verify-threw`

Set from a value, so the name is read from the file:

- `apps/web/app/api/agency-trial/route.ts` (the message passed to its `report`)
- `apps/web/app/api/billing/checkout/route.ts` (the message passed to its `report`)
- `apps/web/app/api/billing/upgrade/route.ts` (the message passed to its `report`)
- `apps/web/lib/auth/stores.ts` (the signal passed to `sentryReport`'s report)
- `apps/web/lib/billing/effect-sinks.ts` (`billing-` and the alert's reason)
- `apps/web/lib/v2/account/email-change-ports.ts` (the signal passed to its `report`)

<!-- launch-day:signals:end -->

The list between the markers is pinned to that reading by
`pnpm --filter @crawlmouse/scripts exec vitest run golive/launch-day.test.ts`; CC-33 added
`signin-canary` and `founder-notice-failed` (`docs/ops/uptime.md`). Row 17 added `full-render-nothing-rendered`: a full render whose plan held pages and rendered none (`apps/web/lib/v2/pipeline/full-render-sentry.ts`). S-02 added `inngest-failed`: an Inngest step or run that failed its final attempt (`apps/web/lib/inngest-failure-sentry.ts`, `docs/ops/sentry-alerts.md`).

### Check failure rate

Supabase → SQL editor, production, read-only. The block between the markers is rendered from
`scripts/golive/launch-day.ts` and pinned by
`pnpm --filter @crawlmouse/scripts exec vitest run golive/launch-day.test.ts`:

<!-- launch-day:check-failure:start -->

```sql
with ended as (
  select checks.status = 'failed' as failed,
         checks.status = 'failed' and checks.failure_reason in (
           'canceled', 'stalled', 'not_started', 'not_resumed', 'worker_redeployed', 'worker_unavailable', 'capacity_wait_exceeded', 'site_unreachable', 'nothing_read', 'build_failed', 'persist_failed', 'internal'
         ) as ours
  from public.checks
  where checks.finished_at > now() - interval '1 hour'
)
select count(*) filter (where ours) as failed_ours,
       count(*) filter (where failed) as failed_any,
       count(*) as ended,
       round(100.0 * count(*) filter (where ours) / nullif(count(*), 0), 1) as failed_pct,
       count(*) >= 20 and coalesce(100.0 * count(*) filter (where ours) / nullif(count(*), 0) > 20, false) as abort
from ended;
```

`abort` is true when at least 20 checks ended in the hour and more than 20% of them failed with a reason counted below. Below the floor the rate is not read; the other rows of the watch still are.

The reasons a check fails with, each with what the result page tells its visitor:

- `paused`, not counted: audits were paused on our side when this one was due to run; a pause is the owner setting `CRAWL_PAUSED`, a decision already taken, not a fault
- `site_busy`, not counted: another audit of this site was still running; a second check of a site asked for while its first still ran, refused by design
- `canceled`, counted: the audit ended early, and what was recorded does not say whether it was cancelled or ran past its time limit
- `stalled`, counted: the audit stopped responding part-way through and was ended
- `not_started`, counted: the audit was queued and never began
- `not_resumed`, counted: the audit stopped part-way through to resume later, and did not resume
- `worker_redeployed`, counted: our crawler was updated part-way through, so its results could not be combined
- `worker_unavailable`, counted: our crawler could not be reached
- `capacity_wait_exceeded`, counted: our crawlers were all busy with other audits, and yours waited too long for one; nothing was wrong with your site
- `site_unreachable`, counted: the site did not answer our request (a DNS, connection or TLS failure, or a timeout)
- `nothing_read`, counted: we could not read a single page of this site, so there is nothing to grade
- `build_failed`, counted: the pages were crawled, and grading them failed on our side
- `persist_failed`, counted: the audit was graded, and saving the result failed on our side
- `internal`, counted: something failed on our side

<!-- launch-day:check-failure:end -->

A check's `finished_at` is set when its status is `finished`, `partial` or `failed`, and only then
(the table's constraint: `sed -n 187,188p infra/supabase/migrations/20261102000001_v2_003_sites_checks.sql`),
so the count is of the checks that ended in the hour. Once CC-33 is on `origin/main`, leave the internal accounts'
checks out by adding `left join public.sites s on s.id = checks.site_id left join public.accounts a
on a.id = s.account_id` after `from public.checks`, and `and coalesce(a.internal, false) = false` to
the `where`.

## Abort lines

The lines are the owner's (CC-38 brief, D6). Crossing one is an abort. The rollback is the one
`docs/ops/go-live.md` gives (_Off, in a minute_): Vercel → Deployments → the production deployment
from the step before → ⋯ → _Instant Rollback_, then resync Inngest, then unset that step's variable.
During the 24 hours the five steps are on, so the step before is step 4's deployment (before
`V2_BILLING`). If the line is still crossed after the resync, the next step back is a new decision,
made the same way.

| Line                                   | How it is seen                                                                                                                                                                                                                          | Rollback                                                                                                                                                                    | Who decides                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Sign-in canary red for 10 minutes      | `signal:signin-canary` in Sentry. The canary is CC-33's, on cron `*/10 * * * *` (`grep -n cron inngest/signin-canary.ts`), so 10 minutes is one failed run. With `SIGNIN_CANARY_TO` unset there is no canary: sign in by hand each hour | the step before                                                                                                                                                             | owner                                                                             |
| Check failure rate over 20% in an hour | `abort` true in the [query](#check-failure-rate), whose floor, rate and counted reasons are listed with it                                                                                                                              | the step before                                                                                                                                                             | owner                                                                             |
| Any 5xx spike                          | Vercel Observability, 5xx against the hour before step 2; a Sentry issue whose events climb                                                                                                                                             | the step before                                                                                                                                                             | owner                                                                             |
| Any wrong-account data view            | a user's report or a support mail, an operator's own sight, or a Sentry event naming two accounts                                                                                                                                       | at once, to the step-3 deployment (before `V2_CHECKS_PUBLIC`, which serves the v2 dashboard and reports), then resync Inngest and unset `V2_CHECKS_PUBLIC` and `V2_BILLING` | whoever sees it rolls back first and tells the other; the owner decides what next |

The wrong-account line skips the step-by-step rule: a step back that leaves the v2 screens served
leaves the view open while the next decision is made (`notes/cc-38/questions.md`, Q9).

After an abort: go-live.md's _After a rollback_ says what a v2 user sees; `docs/ops/incident-plan.md`
is the incident path. A step goes on again from a fixed deployment, through its check.
