# Go live — the switch-on order and the one-minute rollback

Crawlmouse v2 goes live for everyone, one flag at a time, with no beta (owner decision, 2026-11-13).
Each step below has a check before it and a way back after it: the app's steps (2–5) by Vercel's
Instant Rollback; the worker (step 1) by returning to its previous Fly release, or, after its first
deploy, which has none, by leaving it unused, since nothing calls it before step 2. Nothing here is per
account.

Before every step, from a checkout of the commit production is serving (the check's second line names
it, read from Vercel; it blocks every step while this checkout's inputs differ from it). In the
checkout that holds `scripts/.env.local`:

```bash
git fetch origin && git switch --detach <the live production commit>
```

```bash
pnpm golive:check -- --step <N>
```

From another worktree, which has no `scripts/.env.local` of its own, add
`--env-file <path to that checkout>/scripts/.env.local`. `git switch -` returns to the branch after.

It prints one line per precondition, grouped by the step it gates, and exits non-zero while any line
gating step N or an earlier one is not `pass`. `unknown` is not `pass`: it names the token to add to
`scripts/.env.local`. The gating is pinned by
`pnpm --filter @crawlmouse/scripts exec vitest run golive/check.test.ts`. The boxes it cannot check are listed under [Manual checks](#manual-checks) and
passed to it as `--ticked <id>,<id>` once each is true (the boxes in this file stay unticked).

## How a step is switched on, and off

**On.** Vercel → `crawlmouse-001` → Settings → Environment Variables → Production: add the variable
with the value `1`. Then redeploy the deployment already serving production (Deployments → the
current production deployment → ⋯ → Redeploy, without the build cache option changed), not a newer
commit: the step then changes the flag and nothing else, and its rollback returns to the same code
(`docs/specs/v2/26b-dashboard-wiring.md:88`). A variable reaches only a deployment built after
it is set; the running deployment keeps the environment it was built with. Then resync Inngest (the `curl -X PUT` under
_Off_ below) and check that Inngest → Apps → crawlmouse lists the count for this step from:

```bash
pnpm --filter @crawlmouse/scripts exec tsx -e "import('./golive/inngest-sync.ts').then((m) => console.log(m.functionCountsByStep()))"
```

(failure handlers count as functions of their own; `apps/web/lib/v2/pipeline/golive-sync-count.test.ts`
holds these counts to what the serve route registers).

**Off, in a minute.** Vercel → Deployments → the production deployment from before the step → ⋯ →
_Instant Rollback_. It serves that deployment with the environment it was built with, so the flag is
off again at once. From a shell instead (`docs/ops/incident-plan.md`):

```bash
vercel rollback <the previous production deployment's URL> --scope nahl-technologies-projects
```

Then, in this order:

1. **Resync Inngest**, at once:

   ```bash
   curl -fsS -X PUT https://crawlmouse.com/api/webhooks/inngest
   ```

   (or Inngest → Apps → crawlmouse → Resync). Inngest keeps the function list from its last sync. If it
   calls `crawlmouse.com`, the step's functions fail against a deployment that no longer serves them; if
   it calls the rolled-forward deployment's own URL, that deployment keeps running them, mail and alerts
   included. Either way they run until the resync. Then check the function count matches the
   `functionCountsByStep()` line (under _On_) for the step before: after a step-5 rollback, "after step 4".

2. **Unset the variable** in Vercel, so the next deployment agrees with the one now serving.
3. **Undo the rollback once the fix is deployed.** After an Instant Rollback, Vercel stops assigning
   the production domains to new deployments until the rollback is undone (Deployments → the rolled-back
   banner → _Undo rollback_, or promote the fixed deployment). Until then a push to `main` builds but
   does not serve.

What a v2 user sees after a rollback is in [After a rollback](#after-a-rollback).

## Sprint switches — each supports `preview`

A sprint switch is no step's flag. Unset, it is off; `1` is on for everyone; `preview` is on for the
user ids in `V2_SPRINT_PREVIEW_USERS` (comma-separated ids, not emails) and for nobody when that list
is unset; any other value is off. In preview a signed-out visitor, and a public page, metadata or
sitemap built for no one, get what they get with it off, and background work runs for an account with
an active seat held by a listed user. The helpers are in `apps/web/lib/v2/sprint-flags.ts`. A new
switch is registered in the sweep, which fails on one that is not or that lacks `preview`:
`pnpm --filter @crawlmouse/web exec vitest run lib/v2/sprint-preview-sweep.test.ts`. The billing
switches (`V2_BILLING`, `V2_AGENCY_SALES`, `V2_BILLING_ONLY_USER`) are the owner's and are outside it.

## Step 0 — the check passes for step 1

`pnpm golive:check -- --step 1` exits 0, with every manual box for step 1 ticked. Do the runbook's
_Production_ steps up to the dispatch first (`docs/ops/worker-runbook.md`: the environment, the app, its
secrets staged); two of step 1's boxes are true only after them. Step 1's rows are
what must hold before the worker is deployed; what step 1 makes true (the worker answering, its
release, its egress record, the app's worker variables) is checked before step 2.

## Step 1 — the production crawl worker

1. The GitHub environment `worker-production`, the worker's two Fly secrets, the dispatch of
   `worker-production` from `main`, and the egress record: `docs/ops/worker-runbook.md`, _Production_.
2. In Vercel production: `CRAWL_WORKER_URL`, `WORKER_SIGNING_SECRET`,
   `WORKER_JWT_PRIVATE_KEY_PKCS8_B64` (the runbook gives each value's source). Redeploy.

**Smoke** (no flag is on, so a visitor sees v1 throughout):

| #   | Do                                               | Right looks like                                                                                                                                                              |
| --- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Open `https://crawlmouse-worker.fly.dev/healthz` | `{"ok":true}`                                                                                                                                                                 |
| 2   | `pnpm golive:check -- --step 2`                  | the worker and release lines `pass`; it still exits 1 on step 2's own rows, which is expected here. Pass `--ticked worker-egress-recorded` once the runbook's table is filled |
| 3   | Open `https://crawlmouse.com/`                   | the v1 home, unchanged                                                                                                                                                        |
| 4   | Run a v1 audit of a small site                   | it completes, as before                                                                                                                                                       |

**Watch for 30 minutes.** Fly → `crawlmouse-worker` → Monitoring (no restarts), and
`flyctl logs --app crawlmouse-worker`. The worker reports to no Sentry project.

**Rollback.** Nothing in the app calls the worker until step 2: its client is defined in
`apps/web/lib/worker-client/client.ts` and called only from `apps/web/lib/v2/pipeline/functions.ts`,
whose check functions are registered with `V2_PIPELINE`
(`grep -rn workerClientFromEnv apps/web --include=*.ts | grep -v test`). After the first deploy there is no
earlier release to return to: leave the worker running unused. After a later deploy, roll it back to
its previous release (runbook, _Production_ → _Roll back_).

**After a merge.** Vercel deploys the app on every merge to `main`; the worker changes only on a
dispatch. After merging a change to a worker input (`packages/**`, the paths `worker-staging.yml`
lists), dispatch `worker-production`, or make the change work with the running worker first.
`golive:check`'s release row says when the two differ.

## Step 2 — `V2_PIPELINE=1`

Registers the check pipeline's Inngest functions. No page or route changes for a visitor: each route
that reads the flag also needs `V2_CHECKS_PUBLIC`
(`grep -rln pipelineEnabled apps/web/app --include=*.ts --include=*.tsx | grep -v test` lists four routes, and
each answers 404 before it reads the flag when `V2_CHECKS_PUBLIC` is off), so no check can be requested
before step 4, and the app's first call to the worker is step 4's first check. **Precondition:**
the Inngest plan (`docs/ops/inngest-budget.md`; the check fails while the plan is Hobby and the
budget is over its line).

**Smoke.**

| #   | Do                                              | Right looks like                                                                   |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | Inngest → Apps → crawlmouse                     | synced after the redeploy; the count `functionCountsByStep()` gives "after step 2" |
| 2   | Inngest → Functions → `crawlmouse.check.reaper` | a run every ten minutes, each completed                                            |
| 3   | Open `https://crawlmouse.com/`                  | the v1 home                                                                        |
| 4   | Run a v1 audit                                  | it completes                                                                       |

**Watch for 30 minutes.** Inngest → Runs, failed only. Inngest → Usage (executions against the plan).
Sentry → Issues with `signal:audit-failed`.

**Rollback.** Instant Rollback to the step-1 deployment, resync Inngest, unset `V2_PIPELINE`.

## Step 3 — `V2_ACCOUNT_DOOR=1`

Serves `/signup`, `/check-email` and the claim route, and runs the first-login hook.

**Smoke.**

| #   | Do                                           | Right looks like                                                   |
| --- | -------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Open `/signup`                               | the v2 sign-up page (200, not 404)                                 |
| 2   | Sign up with a new address of the owner's    | the check-email page; the link arrives from `magic@crawlmouse.com` |
| 3   | Open the link on another device              | signed in                                                          |
| 4   | Sign in with the owner's existing v1 account | signed in; `/dashboard` is v1's dashboard                          |

**Watch for 30 minutes.** Supabase → Auth → Logs (no rate-limit errors). Sentry → Issues.

**Rollback.** Instant Rollback to the step-2 deployment, resync Inngest, unset `V2_ACCOUNT_DOOR`.

## Step 4 — `V2_CHECKS_PUBLIC=1`

The v2 home at `/`, the v2 dashboard at `/dashboard`, the v2 report at `/r/<slug>` (a report minted
by v1 still renders as v1's), the check pages, the mail, the scheduler, alerts and the weekly summary.

**Smoke.**

| #   | Do                                          | Right looks like                                                                 |
| --- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| 1   | Open `/`                                    | the v2 home                                                                      |
| 2   | Start a check of a small site from the home | the live check page; it finishes in minutes                                      |
| 3   | Open a v1 report at `/r/<slug>`             | it renders, as v1's report                                                       |
| 4   | Signed in, open `/dashboard`                | the v2 dashboard with the site just checked                                      |
| 5   | Inngest → the check's run                   | finished; its step count near the typical figure in `docs/ops/inngest-budget.md` |

**Watch for 30 minutes.** Sentry → Issues with `signal:crawl-degraded` and `signal:schedule-claim`.
Inngest → Runs, failed only. Resend → Logs (bounces).

**Rollback.** Instant Rollback to the step-3 deployment, resync Inngest, unset `V2_CHECKS_PUBLIC`.

## Step 5 — `V2_BILLING=1`

Pricing, Developers and For agencies as v2 pages, the v2 checkout, the Agency trial (with its
recorded consent), cancel and portal, the Stripe account webhook, the trial and past-due functions.
**Precondition:** the Stripe live prices pass `golive:check`.

**Smoke.**

| #   | Do                                                                 | Right looks like                                                        |
| --- | ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| 1   | Open `/pricing`                                                    | the v2 pricing page with the prices in `apps/web/lib/billing/prices.ts` |
| 2   | Signed in, start Pro checkout                                      | Stripe Checkout in live mode at the Pro price; close it unpaid          |
| 3   | Open `/agency-trial`, tick the consent, continue                   | Stripe Checkout for the Agency trial; close it unpaid                   |
| 4   | `curl -si -X POST https://crawlmouse.com/api/billing/agency-trial` | `404`                                                                   |

**Search.** Step 5 rewrites `/pricing` and `/developers` and adds `/agencies` to the sitemap (OPERATING-RULES
§13): record Search Console impressions and the indexed-URL list before it, and run `pnpm indexnow` only
after the 30-minute watch has passed, so a rollback never leaves a just-submitted URL answering 404.

**Watch for 30 minutes.** Stripe → Developers → Webhooks (no failed deliveries). Sentry → Issues
with `signal:billing-*` and `signal:reconcile-drift`.

**Rollback.** Instant Rollback to the step-4 deployment, resync Inngest, unset `V2_BILLING`.

## After a rollback

Proven on a production build against the local Postgres stand-in with every migration applied (CC-35,
2026-11-13): built with the four flags on, a v2 account, its kept site and a finished check seeded beside
a v1 audit and its public report; then built again with the flags off, the stand-in seeded the same way again (each phase starts from
an empty database, so the ids differ between the two logs).

- **v1 is unchanged.** The home, a v1 audit page, sign-in, a v1 `/r/` report and `/dashboard` render as
  v1's pages, with the v2 rows in the database. The proof's v1 audit has no page rows, so its audit page
  shows v1's loading card rather than figures: what it proves is the route, not the numbers.
- **A person with a v2 account** signs in as before and sees v1's dashboard: their v1 audits if they
  have any, otherwise v1's "No audits yet". Their v2 site and check pages (`/sites/<id>`,
  `/audit/<check id>`) and `/signup` answer 404. A rollback changes the deployment, not the database: their rows
  stay as they were. The proof did not switch the flags on again over the same rows.
- **A link already sent** in v2 mail to a check or a site page answers 404 until the flag is on again
  (the two pages measured above).
- `POST /api/billing/agency-trial` answers 404 with the flags on and off.
- Not in the proof, read from the code: `/check/*` answers 404 with `V2_CHECKS_PUBLIC` off
  (`apps/web/app/check/[question]/page.tsx:49`), `/agencies` with `V2_BILLING` off
  (`apps/web/app/agencies/page.tsx:34`), and the `/r/` page of a report minted by v2 with
  `V2_CHECKS_PUBLIC` off (`apps/web/app/r/[slug]/page.v2-row.test.tsx`); a v1 report is v1's page
  either way. The reaper is registered only with `V2_PIPELINE` on
  (`apps/web/lib/v2/pipeline/functions.ts:133`), so a check left running at that rollback stays
  running until the flag is on again.

The screenshots and the log are kept with the step's notes; the harness is not part of the product.

## Tokens for `golive:check`

Each goes in `scripts/.env.local` (gitignored) and is read by name; the check prints no value, sends
only the requests its outbound list allows (`scripts/golive/http.ts`), and answers `unknown` for a row
whose token is missing.

| Variable                | What to create                                                             | Least it needs                                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERCEL_TOKEN`          | Vercel → Account Settings → Tokens, scoped to `nahl-technologies-projects` | reads the project and its variables' names; the check never asks for a value                                                                                          |
| `SUPABASE_ACCESS_TOKEN` | Supabase → Account → Access Tokens                                         | used only on the Management API's read-only query                                                                                                                     |
| `STRIPE_LIVE_READ_KEY`  | Stripe, on the Crawlmouse v2 account, live mode → a restricted key         | Prices: Read, nothing else. The check refuses any key not starting `rk_live_`; it cannot see which account a restricted key belongs to, so create it on the right one |
| `RESEND_API_KEY`        | Resend → API Keys                                                          | a key that can list domains                                                                                                                                           |
| `FLY_READ_TOKEN`        | `flyctl tokens create readonly`                                            | reads the production worker's machines                                                                                                                                |

## Manual checks

<!-- golive:manual:start -->

<!-- Rendered by scripts/golive/checklist.ts from scripts/golive/preconditions.ts. Do not edit by hand:
     change the registry and run `pnpm --filter @crawlmouse/scripts exec tsx golive/checklist.ts --write`. -->

### Manual preconditions

The boxes are not ticked in this file. When one is true, pass its id to the check:
`pnpm golive:check -- --step N --ticked id,id`. A manual row counts as not passing until it is passed.

Run the check from a checkout of the live production commit (_Before every step_, above). The second line of
its standard output says whether this checkout's inputs (`CHECK_INPUTS` in `scripts/golive/probes/live.ts`)
equal that commit's. Until they do, the check exits non-zero at every step, the rows that read a table from
this checkout (worker-release, vercel-env-step-1, inngest-plan, vercel-env-step-2, vercel-env-step-3, vercel-env-step-4, vercel-env-step-5, stripe-live-prices) answer unknown, and the function counts printed in the boxes
below are this checkout's.

#### Before step 1: deploy the production worker, record its egress, set the worker variables

- [ ] `worker-github-environment` (owner): GitHub environment `worker-production` holds FLY_API_TOKEN (secret) and FLY_ORG (variable), deployments restricted to main. Why: worker-production.yml takes its Fly credentials from it and nowhere else (CC-35 D1). Source: `docs/ops/worker-runbook.md:337`.
- [ ] `worker-fly-secrets` (owner): Fly app `crawlmouse-worker` has WORKER_SIGNING_SECRET and WORKER_JWT_PUBLIC_KEY set from standard input, pairing the app variables. Why: the worker refuses every batch it cannot verify. Source: `docs/ops/worker-runbook.md:368`.
- [ ] `fly-tokens-scoped` (owner): no Fly token outside the `worker-production` environment reaches `crawlmouse-worker`: no repository- or organisation-level Actions secret holds one; the `spike` environment is deleted or holds none; and the `staging` environment's FLY_API_TOKEN is a deploy token for `crawlmouse-worker-staging` alone (`fly tokens create deploy -a crawlmouse-worker-staging`), or, if such a token cannot open the SSH console staging's egress check uses, production is in a Fly organisation of its own. Why: an organisation token in an environment a push to main runs could deploy or destroy the production worker with no owner dispatch (review r1 D-B2). Source: `docs/ops/worker-runbook.md:14`.

#### Before step 2: V2_PIPELINE=1

Step 1's exit check is part of this list: the rows that only the worker deploy makes true gate step 2.

- [ ] `worker-egress-recorded` (owner): the production worker's egress IPv4 and IPv6 are recorded in the runbook's egress table. Why: sites allow-list the crawler by that address; the table says "not recorded". Source: `docs/ops/worker-runbook.md:392`.
- [ ] `worker-uptime-monitor` (CC-33): a Sentry uptime monitor watches the production worker's /healthz. Why: a worker that stops answering stops every check; nobody is told otherwise. Source: `notes/cc-33/PR.md:121`.
- [ ] `pipeline-rehearsal` (CTO): the check pipeline has run once end to end against a Supabase branch and an Inngest branch environment, the cancel event carrying checkId. Why: CC-20b's flag-on rehearsal; unit tests do not exercise the deployed function (OPERATING-RULES §6). Source: `notes/cc-20b/PR.md:344`.
- [ ] `sentry-v2-alerts` (CTO): Sentry alert rules exist for the v2 signals each step's 30-minute watch reads. Why: a failing step must be seen within the watch, not reported by a user. Source: `docs/ops/security-baseline.md:39`.
- [ ] `evidence-deletion` (CTO): a check's evidence objects are deleted when the check expires, its site is removed or its account is deleted. Why: CC-20b named it a precondition of V2_PIPELINE=1; CC-22b and CC-27b built parts of it since, and nothing records the whole. Source: `notes/cc-20b/PR.md:343`.
- [ ] `inngest-synced-before-step-2` (owner): Inngest → Apps → crawlmouse (production) was synced after the last redeploy and lists 5 functions, failure handlers included. Why: Inngest keeps the function set from its last sync; a stale set fails each tick and still spends executions (plan review B8). Source: `notes/cc-35/questions.md (Q4)`.

#### Before step 3: V2_ACCOUNT_DOOR=1

- [ ] `supabase-auth-config` (owner): supabase/auth-config.ts --apply has been run on production (mailer_otp_exp 900, autoconfirm off, site_url, templates). Why: production read mailer_otp_exp 600 on 2026-11-05 and nothing records the apply. Source: `docs/specs/v2/25-account-door.md:142`.
- [ ] `signin-canary` (CC-33): SIGNIN_CANARY_TO is unset, or it was set (an internal mailbox) only after the Supabase Auth email limit was raised by at least 6 an hour, with Resend subscribed to email.delivered. Why: the canary is optional (CC-33: "when wanted"); once set, its own links would use up the sign-in mail limit real users need (CC-33 Q4, Q16). Source: `notes/cc-33/PR.md:116`.
- [ ] `cc36-v1-accounts` (CC-36): v1's users, the owner's Pro among them, have v2 accounts (the backfill), and the readers of v1's Pro-expiry column on users are moved before migration 009 drops it (the list: docs/specs/v2/01-accounts.md). Why: a user from before migration 001 has no v2 account until the backfill, so the door cannot attach their site (spec 25). Source: `docs/specs/v2/25-account-door.md:157`.
- [ ] `cc36-account-backfill` (CC-36): migration 20261116000002 (the v1 account backfill) is applied to production, after 20261115000001, with the pre- and post-checks in docs/specs/v2/36-cutover.md: no public.users row is left without default_account_id. Why: without it, 11 of production's 12 users (measured 2026-11-13) meet the v2 dashboard's no-account state at their first v2 sign-in (owner ruling 1 of CC-36). Source: `docs/specs/v2/36-cutover.md:126`.
- [ ] `edge-rate-limits` (CTO): infra/vercel/firewall.json is applied at the edge (magic-link, audits/start and claim limits), per docs/ops/edge-firewall.md. Why: the door opens sign-up to everyone; the edge limits are its first line (sec-baseline D9). Source: `docs/specs/v2/sec-baseline.md:388`.
- [ ] `inngest-synced-before-step-3` (owner): Inngest → Apps → crawlmouse (production) was synced after the last redeploy and lists 16 functions, failure handlers included. Why: Inngest keeps the function set from its last sync; a stale set fails each tick and still spends executions (plan review B8). Source: `notes/cc-35/questions.md (Q4)`.

#### Before step 4: V2_CHECKS_PUBLIC=1

- [ ] `worker-variables-paired` (owner): the app's worker variables pair with the production worker: CRAWL_WORKER_URL is https://crawlmouse-worker.fly.dev, and WORKER_SIGNING_SECRET and the JWT key pair were set from the same values as the worker's Fly secrets (docs/ops/worker-runbook.md, Production). Why: golive:check reads the variables' names only, so a wrong value is first met at step 4's first check, on the public home. Source: `docs/ops/worker-runbook.md:397`.
- [ ] `resend-webhook` (owner): Resend sends email.bounced, email.complained and email.delivered to https://crawlmouse.com/api/webhooks/resend. Why: a hard bounce or a complaint must suppress further mail to the address. Source: `docs/ops/senders.md:21`.
- [ ] `alerts-reply-routing` (owner): Cloudflare Email Routing delivers mail to alerts@crawlmouse.com (a test mail arrives). Why: a reply to an alert, a summary or an account mail bounces otherwise. Source: `docs/ops/senders.md:28`.
- [ ] `public-checks-prerequisites` (CTO): spec 22b's list holds: the privacy page states v2's retention (24 hours, then deleted at the next daily run). Why: the public check stores data the privacy page must describe. Source: `docs/specs/v2/22b-public-checks.md:240`.
- [ ] `report-slug-sweep` (owner): scripts/db/report-slug-sweep.ts has been run read-only against production and found no collision. Why: a v1 report slug a v2 report would also claim breaks one of the two /r/ pages. Source: `notes/cc-29/PR.md:106`.
- [ ] `v2-report-retraction` (owner): the owner has accepted, or a later step has fixed, that no member can retract a v2 report. Why: spec 29 states it as a known gap on a public, indexable page. Source: `docs/specs/v2/29-public-pages.md:81`.
- [ ] `cc33-operations` (CC-33): CC-33's owner list is done: FOUNDER_NOTIFY_TO set, an operator added, the uptime monitors and the founder-notice and sign-in-canary Sentry alerts in place. Why: the operations surfaces watch the public v2 screens. Source: `notes/cc-33/PR.md:109`.
- [ ] `search-console-baseline` (owner): Search Console impressions and the indexed-URL list are recorded before the switch (and again after), and IndexNow is run only after the step's 30-minute watch passes. Why: step 4 rewrites /, /dashboard and /r/:slug, the URLs that earn search traffic (OPERATING-RULES §13). Source: `docs/OPERATING-RULES.md:440`.
- [ ] `cc36-v1-pages` (CC-36): v1's audit and report pages have their v2 replacement or keep serving: no v1 /audit/ or /r/ URL errors once / and /r/:slug are rewritten. Why: indexed URLs are the main thing at risk (brief F2). Source: `docs/specs/v2/v1-audit.md:16`.
- [ ] `cc36-v1-redirects` (CC-36): every v1 URL v2 drops has its permanent redirect or 410 in place: /compare → /, /compare/[a]/[b] → /audit/[a], /top/[platform] 410, /billing → /settings/plan. Why: OPERATING-RULES §13: no indexed URL is removed without a 301 or 308. Source: `docs/specs/v2/v1-audit.md:36`.
- [ ] `cc36-v1-crons` (CC-36): v1's crons are moved: cleanupExpiredAuditsFn becomes crawlmouse.cleanup.daily, still calling prune_rate_limits, and auditFn is retired for checkFn. Why: rate_limits grows without the prune; two pipelines share one Inngest quota. Source: `docs/specs/v2/v1-audit.md:120`.
- [ ] `footer-post-links` (owner): the v2 footer's post links are chosen from Search Console data. Why: CC-22b's switch-on list; the footer is on every public v2 page. Source: `notes/cc-22b/PR.md:57`.
- [ ] `bot-page-copy` (owner): the owner has decided /bot's v1 text and whether v2 screens publish the crawler's IP addresses (CC-29 Q28). Why: v2 screens point readers at /bot to identify the crawler. Source: `notes/cc-29/PR.md:124`.
- [ ] `inngest-synced-before-step-4` (owner): Inngest → Apps → crawlmouse (production) was synced after the last redeploy and lists 16 functions, failure handlers included. Why: Inngest keeps the function set from its last sync; a stale set fails each tick and still spends executions (plan review B8). Source: `notes/cc-35/questions.md (Q4)`.

#### Before step 5: V2_BILLING=1

- [ ] `stripe-live-webhook` (owner): the v2 account's live webhook points at /api/webhooks/stripe-account with api_version 2026-05-27.dahlia and the spec's event list, its secret in STRIPE_ACCOUNT_WEBHOOK_SECRET. Why: subscription changes reach the entitlement machine only through it. Source: `docs/specs/v2/03-billing.md:265`.
- [ ] `agency-offers-closed` (CTO): V2_AGENCY_SALES is unset in Production, and pricing, /agencies, the structured data and llms.txt show Agency as coming, with no button to buy it. Why: with sales closed the checkout and the trial refuse Agency, so a button that still offers it is a dead end. Source: `apps/web/lib/billing/flags.ts:24`.
- [ ] `stripe-reconcile-livemode-true` (owner): Vercel Production has STRIPE_RECONCILE_LIVEMODE=true. Why: unset, the reconcile's livemode guard does not run (v1 inventory C-7); 'false' with the live key refuses every reconcile. vercel-env-step-5 sees the name only: its probe reads no value. Source: `inngest/billing-helpers.ts:127`.
- [ ] `billing-copy-and-terms` (owner): the owner has settled the Terms' refund sentence, the legal read of the Agency-trial consent wording and the "under your brand" copy. Why: the billing pages quote them to paying customers. Source: `docs/specs/v2/27b-account-wiring.md:71`.
- [ ] `cc36-v1-billing` (CC-36): the owner's v1 Pro subscription (Nahl account) is carried to v2 before V2_BILLING moves v1's checkout and portal routes to the v2 handlers. Why: v1 and v2 share the stripe_events ledger, and the flag changes what the v1 routes do. Source: `docs/specs/v2/03-billing.md:4`.
- [ ] `search-console-step-5` (owner): Search Console impressions and the indexed-URL list are recorded before the switch (and again after), and IndexNow is run only after the step's 30-minute watch passes. Why: step 5 rewrites /pricing and /developers and adds /agencies to the sitemap (OPERATING-RULES §13); a rollback inside the watch would leave submitted URLs answering 404. Source: `docs/OPERATING-RULES.md:440`.
- [ ] `external-pen-test` (owner): an external penetration test has been done, or the owner has accepted billing without one. Why: sec-baseline lists it as due before the first paid agency. Source: `docs/specs/v2/sec-baseline.md:494`.
- [ ] `inngest-synced-before-step-5` (owner): Inngest → Apps → crawlmouse (production) was synced after the last redeploy and lists 44 functions, failure handlers included. Why: Inngest keeps the function set from its last sync; a stale set fails each tick and still spends executions (plan review B8). Source: `notes/cc-35/questions.md (Q4)`.

<!-- golive:manual:end -->
