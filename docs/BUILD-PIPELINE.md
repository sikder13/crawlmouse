# Build pipeline: 48-hour sprint plan

Builds now commit, push and open pull requests as the repository owner.

This file has two parts. The first is the 48-hour plan for finishing the sprint (S-00 to S-17,
#394 to #411, and the v1 clean-up, #423 to #426). The second is the one-time setup and run
behaviour of the issue-to-PR workflow in `.github/workflows/builder.yml`, unchanged from before.

Status of every item is tracked in #420, using the table at the end of the plan.

## Priorities

The owner set the product priorities on Dec 16, 2026, in this order:

1. **Reports:** highly customizable, branded and unique. The hook for agencies.
2. **UX flow:** smooth, simple, no-nonsense for every action.
3. **Monitoring automation:** alerts on changes and errors that visibly save time and money.

Each sprint issue and the priority it serves, from its goal and acceptance criteria:

| Item          | Priority                  | Evidence from the issue                                                                                                     |
| ------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| S-00 #394     | Enabler                   | Build automation and docs; no product surface                                                                               |
| S-01 #395     | Enabler                   | Billing jobs: trial expiry and past-due downgrade                                                                           |
| S-02 #396     | 3 Monitoring (owner side) | "failed background steps show up in Sentry and alert the owner within one minute"; alerts go to the owner, not to customers |
| S-03 #397     | Enabler, protects 1       | Database function permissions; S-15 relies on it for client data isolation                                                  |
| S-04 #398     | 3 Monitoring (owner side) | Billing job failures "alert the owner instead of passing silently"                                                          |
| S-05 #399     | Enabler                   | Funnel events in PostHog                                                                                                    |
| S-06 #400     | Enabler                   | Nightly workflow timing and required checks                                                                                 |
| S-07 #401     | 2 UX flow                 | Findings a developer can reproduce, act on and retest; feeds the result screen and tickets                                  |
| S-08 #402     | 2 UX flow                 | Honest render uncertainty on result screens                                                                                 |
| S-09 #403     | 2 UX flow                 | Regression cases that lock first-finding quality                                                                            |
| S-10 #404     | 1 Reports, 2 UX flow      | "a client summary and a developer ticket that need no rewrite before being forwarded"                                       |
| S-11 #405     | Enabler                   | Direct purchase and Stripe sandbox                                                                                          |
| S-12 #406     | 2 UX flow                 | "The first result screen answers one question"                                                                              |
| S-13 #407     | 1 Reports                 | Read-only share report, signed out, expiry, revocation; Agency white-label without "Made with Crawlmouse"                   |
| S-14 #408     | 1 Reports, 3 Monitoring   | Proof card "inside the share report (S-13)"; "Scheduled retest option records a pending state"                              |
| S-15 #409     | 1 Reports                 | Client isolation across "reports, share links, downloads/CSV/PDF, emails"                                                   |
| S-16 #410     | 1 Reports                 | Revocation on every surface; "Agency reports show no 'Made with Crawlmouse' line and show basic branding fields"            |
| S-17 #411     | Release                   | Release tests, rollback rehearsal, support docs                                                                             |
| Phase 0 #423  | 2 UX flow                 | Safety net for the v2 UI: baselines, guard test, design docs                                                                |
| Phase 1a #424 | 2 UX flow                 | Native v2 for blog, guides and author pages                                                                                 |
| Phase 1b #425 | 2 UX flow                 | Native v2 for checker, status, legal, bot and takedown pages                                                                |
| Phase 2 #426  | 1 Reports, 2 UX flow      | Share cards and "client-report PDF fonts"                                                                                   |

Wave order follows these priorities where dependencies allow. The report chain starts as soon
as its inputs exist: S-07 (hours 2 to 8), then S-10 (8 to 14), then S-12 and S-14 together
(14 to 20), then S-13 (20 to 26). Phase 2 #426 moves ahead of Phase 1b #425, since #426 says it
"can run alongside Phase 1a/1b". S-02, the owner-side monitoring item, is in the first wave.

### Gaps against the priorities

- **Reports, customization:** no committed issue adds report customization. S-16 asks only for
  "basic branding fields", and S-13 only for hiding "Made with Crawlmouse" on Agency reports.
  Branded PDF styling is O-4 #415, which is optional and "cut 4th".
- **Monitoring automation for customers:** no committed issue covers customer alerts on changes.
  S-02 and S-04 alert the owner. S-14 adds a scheduled retest, not change or error alerts.
  Customer watch and alert content ("what changed and when ... one-click ticket, recovery notice")
  appears only in optional O-5 #416, "cut 5th".
- **UX flow journeys:** no committed issue automates the core agency journeys (reports,
  monitoring, alerts). See the UX and user-flow gate for what is automated today.

## Owner decisions (Dec 16, 2026, 1:36 PM ET)

- This plan is approved.
- S-01 #395 and S-06 #400 are built by builder runs, then the owner reviews and merges them.
  The builder cannot edit `.github/workflows/**`, so the workflow-file part of S-06 is a
  separate workflow PR prepared by hand, which the owner reviews and merges.
- The hold on S-05 #399 is released, and S-05 is built within the 48 hours. PostHog #427 to #438
  stay on hold.

## Where things stand (checked Dec 16, 2026, 1:30 PM ET)

- The builder signs in. The last S-00 check build (#439, run 49870386841) finished without an
  error after 11 turns, but 5 of its tool calls were denied by permissions, and it pushed no
  branch and opened no PR. A diagnostics change (#442) and the permission fix are separate work.
  **Hour 0 of this plan starts only after one check build opens a PR.**
- CI on a PR runs every job. In PR #441 (run 49738227003) every non-visual job finished within
  about 11 minutes. The 18 visual shards took 14 to 59 minutes each, and the run took 63 minutes
  in total. The nightly scheduled run on `main` (49811701986) took 64 minutes.
- CI already skips the visual set (visual shards, security-browser, zap-baseline) when every file
  a branch changed is on the skip list in `.github/workflows/scripts/changes.mjs`. Docs,
  `infra/**`, `scripts/**`, `packages/worker/**` and plain test files are on it.
  `apps/web/app/**`, `apps/web/components/**`, `packages/engine/**`, `packages/types/**`,
  `inngest/**` and `tests/visual/**` are not. So most sprint PRs still run the visual set.
  #443 only adds `builder.yml` to the skip list. `main` always runs the visual set.
- Deploys: Vercel (`crawlmouse-001`) builds a Preview for every PR branch and deploys Production
  on every merge to `main`. The worker on Fly deploys to staging on a push to `main` that touches
  `packages/**`, and to production only by an owner dispatch of `worker-production`. Production
  migrations apply only through an owner dispatch of `db-apply-prod.yml`.
- Feature flags are environment variables read at build or request time (`V2_PIPELINE`,
  `V2_CHECKS_PUBLIC`, `V2_ACCOUNT_DOOR`, `V2_BILLING`, `V2_AGENCY_SALES` and others). A change
  to one needs a redeploy (`docs/ops/go-live.md`). There is no per-feature runtime flag service,
  so new sprint features ship with their merge unless an issue adds its own flag.
- Rollback points: Vercel Instant Rollback to the previous production deployment, the previous
  Fly worker release, and the git tags `pre-sprint-2026-12-14` and `checkpoint-pre-<PR>`.

## Time budget per item

| Step                                    | Expected time      | Basis                                                         |
| --------------------------------------- | ------------------ | ------------------------------------------------------------- |
| Build (label to PR)                     | 30 to 90 min       | Job limit 90 min, 40 turns. No successful build measured yet. |
| CI, no visual set                       | about 12 min       | Non-visual jobs finished within about 11 min                  |
| CI, with visual set                     | about 60 to 65 min | 63 min on PR #441                                             |
| Review against acceptance criteria      | 15 to 30 min       | Estimate                                                      |
| Merge, checkpoint tag, production check | about 10 min       | Estimate                                                      |

One low-risk item therefore takes about 1.5 hours on the short CI path and about 2.5 hours on the
visual path. A failed CI run adds one more cycle.

## Dependencies (from the issue bodies)

| Item                    | Depends on                                                         | Builder?                                                                                         |
| ----------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| S-00 #394               | none                                                               | workflow change, owner                                                                           |
| S-01 #395               | S-00                                                               | yes, owner decision; owner reviews and merges                                                    |
| S-02 #396               | S-00                                                               | yes                                                                                              |
| S-03 #397               | S-00, owner yes                                                    | no, migration (builder cannot edit migrations)                                                   |
| S-04 #398               | S-01, S-02                                                         | no, billing                                                                                      |
| S-05 #399               | S-00                                                               | yes, hold released; risk:low, client-only analytics                                              |
| S-06 #400               | S-00                                                               | yes for the non-workflow parts; workflow files in a separate hand-prepared PR; owner merges both |
| S-07 #401               | S-00                                                               | yes                                                                                              |
| S-08 #402               | S-00                                                               | yes                                                                                              |
| S-09 #403               | S-07, S-08                                                         | yes                                                                                              |
| S-10 #404               | S-07                                                               | yes                                                                                              |
| S-11 #405               | S-01, S-05, owner sandbox keys                                     | no, Stripe                                                                                       |
| S-12 #406               | S-07, S-10                                                         | yes                                                                                              |
| S-13 #407               | S-10, S-12                                                         | no, public access to customer data, owner merge                                                  |
| S-14 #408               | S-07, S-10                                                         | yes                                                                                              |
| S-15 #409               | S-03, S-13, S-14                                                   | no, security, owner merge                                                                        |
| S-16 #410               | S-11, S-13, S-15                                                   | no, billing, owner merge                                                                         |
| S-17 #411               | all of S-01 to S-16                                                | docs, owner sign-off                                                                             |
| Phase 0 #423            | none                                                               | yes                                                                                              |
| Phase 1a #424           | #423                                                               | yes                                                                                              |
| Phase 1b #425           | #423 (merge 1a first if both edit `KeptShell.tsx` or shared tests) | yes                                                                                              |
| Phase 2 #426            | #423                                                               | yes                                                                                              |
| O-1 to O-8 #412 to #419 | various                                                            | no, not labelled                                                                                 |

## Fixed rules: what is never auto-built

The `build` label is never added to:

- S-03 #397, and any issue that needs a database migration, data fix or restore.
- Billing and Stripe work: S-04 #398, S-11 #405, S-16 #410, O-1 #412. S-01 #395 is the
  exception: by owner decision it is built by a builder run, and the owner reviews and merges it.
- Auth, security and public-access work: S-13 #407, S-15 #409.
- Workflow files: S-00 #394. The builder is denied edits to `.github/workflows/**`
  and `infra/supabase/migrations/**` on every run. S-06 #400 is built by a builder run for its
  non-workflow parts (docs, the rollback rehearsal record); its workflow-file changes go in a
  separate workflow PR prepared by hand. The owner reviews and merges both.
- The O-\* issues #412 to #419, and PostHog #427 to #438 (on hold until the owner finalizes them).
- W-2 views and any pricing change.

These are built only after the owner's explicit yes for that item, and the owner merges them.
S-05 #399 touches analytics code only, not the database, billing, auth or security, so it merges
as a `risk:low` PR. If its PR turns out to touch any of those areas, only the owner merges it.
`risk:low` PRs merge after green CI, review and a `checkpoint-pre-<PR>` tag, with
`gh pr merge --merge --match-head-commit`. Never squash.

## Parallel lanes and concurrency

Items are grouped into lanes so that two open PRs rarely touch the same files:

| Lane                       | Items in order                           | Shared files                                                                   |
| -------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| A Findings                 | S-07, S-10, S-12, S-14, S-13             | `lib/v2/view/result.ts`, `lib/v2/account/fixes.ts`, `fixes-store.ts`           |
| B Render and regression    | S-08, S-09                               | `packages/engine`, fixtures                                                    |
| C Observability and funnel | S-02, S-05                               | Sentry bootstrap, `inngest/alerts.ts` (S-04 also touches `alerts.ts`)          |
| D v1 clean-up              | #423, #424, then #425, then #426         | `(v2-kept)/_lib/KeptShell.tsx`, `tests/visual/fonts.spec.ts`, guard allow-list |
| E Owner items              | S-01, S-06, S-04, S-03, S-11, S-15, S-16 | `inngest/trial-*.ts`, `agency/gates.ts`, billing routes                        |

Start with **3 to 4 builds running at once**. Builds on different issues run in parallel jobs; the
workflow only serializes runs for the same issue. The real ceiling is the usage limit on the
owner's subscription, which is not known. Raise concurrency by one after a wave with no rate-limit
or usage-limit error in the build logs, and drop back by one if one appears. Merges are serial:
each PR is updated onto `main` before its final CI run when `main` moved after it was opened.

## 48-hour schedule

Hours are counted from hour 0, the moment the check build opens its PR. Times assume the short CI
path for docs and test PRs and the visual path for app and engine PRs.

| Hours    | Lane A                                                                                                                                    | Lane B                         | Lane C                                                                                                                                                    | Lane D                                                                   | Lane E (owner items)                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 0 to 2   | Check build #439 verified: author and committer are the owner, no tool names, no co-author trailer. Then label S-02, S-07, S-08 and #423. |                                |                                                                                                                                                           |                                                                          | Window 1 done: plan approved                                                                       |
| 2 to 8   | S-07 build, CI, review, merge                                                                                                             | S-08 build, CI, review, merge  | S-02 build, CI, review, merge                                                                                                                             | #423 build, CI with visual, review, merge                                | S-01 builder run, then owner review and merge; S-06 builder run for the non-workflow parts         |
| 8 to 14  | S-10 after S-07 merges                                                                                                                    | S-09 after S-07 and S-08 merge | S-05 build, CI, review, merge (after S-02 merges, to stay within 4 builds; S-10 also edits `analytics-registry.ts`, so merge the two one after the other) | #424 after #423 merges                                                   | S-03 SQL and rollback shown to the owner; S-04 after S-01 and S-02; hand-prepared S-06 workflow PR |
| 14 to 20 | S-12 after S-10 merges                                                                                                                    | S-14 after S-10 merges         |                                                                                                                                                           | #426 after #424 merges (report PDF fonts and share cards; ahead of #425) | S-11 after S-01 and S-05 merge, once the owner provides the sandbox keys                           |
| 20 to 26 |                                                                                                                                           |                                |                                                                                                                                                           | #425 after #426 merges                                                   | S-13 after S-12 merges (owner merge)                                                               |
| 26 to 32 |                                                                                                                                           |                                |                                                                                                                                                           | v1 leftover check on Free, Pro and Agency pages                          | S-15 after S-03, S-13, S-14                                                                        |
| 32 to 38 |                                                                                                                                           |                                |                                                                                                                                                           |                                                                          | S-16 after S-11, S-13, S-15                                                                        |
| 38 to 42 | Feature freeze at hour 38. Fixes only.                                                                                                    |                                |                                                                                                                                                           |                                                                          |                                                                                                    |
| 42 to 48 | S-17: release checklist, rollback rehearsal, support docs, release gate                                                                   |                                |                                                                                                                                                           |                                                                          | Owner: go/no-go (window 6)                                                                         |

If the visual set is still on the PR path for app and engine PRs, lanes A, B and D each lose about
50 minutes per PR, and the freeze moves toward hour 42. Lane D is the most exposed: all four v1
phases add or change visual baselines.

Priority: when a build slot frees and more than one item is ready, the item that touches reports,
monitoring or alerts goes first. Among committed items those are S-13 #407 (share report), S-16
#410 (report revocation), S-14 #408 (retest, proof card, scheduled retest) and Phase 2 #426 (client
report PDF fonts and report share card). S-13 and S-16 wait for the owner's merge, and each still
waits for its own dependencies. O-5 #416 (watchlist editor, monitoring and alerts) and O-4 #415
(branded PDF for agency reports) come before the other optional items if optional work runs.

Optional items O-2 to O-8 run only if the committed lanes are ahead at hour 26, in their cut order,
and only with the owner's yes. O-1 is billing and held.

## Udaay decision windows

Each window is about 30 minutes at the owner's desk. Items are batched so nothing waits on him
between windows. If a window is missed, the lanes that do not depend on it keep going.

| Window | Hours    | Decisions needed                                                                                                                                                                         |
| ------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1      | before 0 | Done (Dec 16, 1:36 PM ET): plan approved; S-01 and S-06 built by builder runs, then owner review and merge; S-05 hold released. PostHog #427 to #438 stay on hold.                       |
| 2      | 6 to 8   | Review S-01 PR. Review S-03 migration and rollback SQL; explicit yes before any production apply through `db-apply-prod.yml`. Review the S-06 PR and the hand-prepared S-06 workflow PR. |
| 3      | 14 to 16 | Merge S-01 and S-04. Provide the Stripe sandbox and preview keys for S-11.                                                                                                               |
| 4      | 22 to 24 | Merge S-03 (and PR #222 if it is part of it). Merge S-13. Merge S-06.                                                                                                                    |
| 5      | 32 to 34 | Merge S-11 and S-15. Dispatch `worker-production` if a merged change touches `packages/**`.                                                                                              |
| 6      | 44 to 48 | Merge S-16. S-17 sign-off comment. Go/no-go for go-live.                                                                                                                                 |

## UX and user-flow gate

UX and user flows are checked as seriously as features. A change that passes its tests but leaves
a user unsure what to do next, or stuck in an empty, loading or error state, does not pass.

**Before the build.** Every UI issue gets a click-by-click flow, written into the issue before it
is labelled `build`:

- the entry point (which page, which plan, signed in or out);
- each action the user takes, and what the user sees next;
- the empty, loading, error and success states;
- the mobile state at 390 px, and 360 px where the issue names it.

The flow is part of the issue's acceptance criteria for review. Writing it changes the issue text
only; no label changes.

**In the PR.** Every UI PR includes preview screenshots of that walk on the Vercel Preview
deployment, one per step and per state above, at desktop and mobile widths, in the PR description.
The reviewer walks the flow on the preview and compares it with the screenshots.

**Journey tests.** Playwright journeys cover the three core agency journeys:

| Journey             | Steps                                                                     | Existing coverage                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reports             | create, brand, schedule, share or PDF, client view                        | `tests/journeys/STEPS.md` J3.6 (client reports under the agency's brand: create, public link signed out, send, schedule) and J2.6 (reports: create, schedule, send); `tests/e2e/4-agency.spec.ts` "a client report, its share link, the proof page signed out, and the share revoked" |
| Pinpoint monitoring | add site, first check, drill into findings                                | `STEPS.md` J3.3 (add client sites, each with its first check) and J2.3 (add sites, each with its first check); drilling into findings has no step yet                                                                                                                                 |
| Alert automation    | set a rule, trigger it, notification received, click through to the issue | `STEPS.md` J2.4d (alerts and integrations: rules save), J2.4i (daily watch, automated in `tests/journeys/j2-sentinel.spec.ts`, which waits for the watch and can take up to a day) and J2.5 (second check, Changes and any alert)                                                     |

What exists today: `tests/journeys/README.md` says that, besides the guard and consistency specs
CI runs, only the read-only steps SMOKE.1, 6, 7, 8, J0.1, J0.2 and J0.9a to m are automated.
"Every other step in `STEPS.md` is written but not yet automated", and steps that write wait for
staging. `tests/e2e/run.sh` runs the launch walk locally against a production build and a stand-in;
it is not part of CI. Mail steps assert the send, not the inbox, until staging has a test inbox.
So the three journeys are not green end to end today. Closing that gap means automating the
missing steps in `tests/journeys/` (and `tests/e2e/` for the local walk) as its own issue, which
the owner approves before it is labelled.

## Quality gates per PR

1. Full CI green on the current head, including the visual set when the PR changes rendering.
2. Review against every acceptance criterion of the linked issue, with evidence in the PR.
3. UI PRs: visual baselines reviewed at the widths the issue names, light and dark, and the v1
   guard test (`apps/web/__tests__/v2/v1-leftovers-guard.test.ts`) not loosened.
4. The Vercel Preview deployment for the PR is checked: the changed pages load, and the issue's
   post-deploy checks are done on the preview.
5. Identity: author and committer are the owner, no tool names, no co-author trailer.
6. PR description links the issue and states the rollback step.
7. UI PRs: the UX and user-flow gate. The issue had its click-by-click flow before the build, the
   PR shows preview screenshots of that walk including the empty, loading, error, success and
   mobile states, and the reviewer walked the flow on the preview. A PR that touches reports,
   monitoring or alerts also runs the matching journey steps on staging where they are automated,
   and records which steps are not automated yet.

**Nightly on main.** The scheduled CI run on `main` (03:00 UTC, 10:00 PM ET) runs the full visual
set. The separate Nightly workflow runs the strict performance jobs; its last four scheduled runs
were cancelled after about 30 minutes, which is what S-06 addresses. The e2e launch walk
(`bash tests/e2e/run.sh`) is not in CI; run it once a night on the `main` commit during the sprint
and record the result in #420. The staging journeys run against staging.

**Release gate (S-17).** Every S-01 to S-16 item merged or explicitly deferred by the owner, CI
and the full visual set green on the freeze commit, e2e walk green, rollback rehearsal done and
timed for web and worker, no new production errors in Sentry since the freeze, support docs written,
the three core agency journeys (reports, pinpoint monitoring, alert automation) green on staging,
and the owner's sign-off on #411.

## Shipping each merged item

1. Before merge, tag `main` as `checkpoint-pre-<PR>`.
2. Merge with `gh pr merge --merge --match-head-commit <sha>`.
3. Vercel deploys Production from `main`. Confirm the Production deployment for the merge commit
   is Ready.
4. If the change touches `packages/**`, staging gets the worker on the push; production worker
   deploys only when the owner dispatches `worker-production`.
5. A migration merges as code only. It reaches production only when the owner dispatches
   `db-apply-prod.yml`, after his yes.
6. Smoke check after deploy, read-only: the home page, pricing, one audit result and one kept page
   return 200; Sentry shows no new issue on the new release; PostHog shows events still arriving.
7. Rollback: Vercel Instant Rollback to the previous production deployment (then resync Inngest,
   `docs/ops/go-live.md`), the previous Fly release for the worker, or a revert PR from the
   checkpoint tag.

## Failure handling

- Start with one check build (#439). Label more issues only after it opens a PR.
- A build that fails or opens no PR is diagnosed from its logged error before any retry. Retry at
  most once, by removing and re-adding the `build` label. A second failure goes to a human.
- A PR with failed CI goes back to the builder, by an owner `@builder` comment naming the failing
  check, at most twice. After the second failed fix, a human takes it.
- Do not relabel several issues at once while the builder is failing: each failed run sends a
  failure email.
- A merge conflict is resolved on the PR branch by updating it onto `main`, then CI reruns.

## Status table for #420

Post this table in #420 at every status update, with times in ET.

| Item | Issue | Lane | State       | PR  | CI  | Review | Merged | Live check | Blocker |
| ---- | ----- | ---- | ----------- | --- | --- | ------ | ------ | ---------- | ------- |
| S-07 | #401  | A    | not started |     |     |        |        |            |         |
| ...  |       |      |             |     |     |        |        |            |         |

State is one of: not started, building, PR open, CI, review, waiting for owner, merged, live,
blocked. Add the hour of the plan and the count of builds running.

## Scope that does not fit 48 hours as written

- **S-06 #400** requires the nightly under 30 minutes "on three consecutive scheduled runs". The
  schedule runs once a day, so three runs take about three days.
- **S-17 #411 and the Pro release gate in #420** require "48 h of successful scheduled runs" of the
  billing jobs with the backlog reconciled, and "three clean nightlies". The 48-hour clock starts
  only after S-01 and S-04 are merged and deployed.
- **PostHog #427 to #438** stay on hold. S-05 #399 is no longer on hold, so the S-11 #405 to
  S-16 #410 chain is no longer blocked by it. S-11 still needs the owner's Stripe sandbox and
  preview keys.
- **Phase 1a #424** rebuilds five route groups as native v2, including 18 blog content modules,
  with baselines at six widths in light and dark. It is the largest single UI item.
- **Phase 0 #423** adds baselines for eight routes and eight non-page artefacts, a new guard test
  and three docs. It blocks #424, #425 and #426, so lane D is serial at the start.

## One-time setup

### 1. Owner token

Create a fine-grained personal access token on the owner account, limited to this repository only,
with read and write on Contents, Pull requests, Issues, and Workflows. Set an expiry and rotate it
when it lapses.

```bash
gh secret set BUILDER_GH_TOKEN
```

The workflow checks out, pushes, opens pull requests, and comments with that token, so every action
shows as the owner. No app or bot account is involved.

### 2. Commit identity

Set the repository variable `GIT_AUTHOR_EMAIL` to an email verified on the owner account (Settings,
Secrets and variables, Actions, Variables). The run commits as `Udaay Sikder` with that email. If the
variable is missing, it falls back to the owner's GitHub noreply address.

A comment starts a build only when `@builder` is the first word of the comment, so comments the run
posts as the owner cannot start another run.

### 3. Subscription token

On Ubuntu, install the subscription CLI and sign in. Then, from a checkout of this repository:

```bash
claude setup-token
gh secret set CLAUDE_CODE_OAUTH_TOKEN
```

`claude setup-token` prints a long-lived subscription token. `gh secret set` reads the token from
the prompt, so it is not a shell argument. The workflow passes that secret as
`claude_code_oauth_token`. To rotate it, run `claude setup-token` again and set the secret again.

### 4. Labels

```bash
gh label create build --description "Start a standard build from this issue"
gh label create build-deep --description "Start a deep build from this issue"
gh label create migration-approved --description "Owner approved a migration, billing, auth, RLS, or secrets change"
gh label create ui --description "UI/UX work: the build runs at medium effort"
gh label create backend --description "Engine, security, systems, architecture, or other backend work: the build runs at high effort"
```

## How a run starts

Every run uses `--model claude-opus-5-6`. The effort depends on the kind of work: UI/UX work runs
at `--effort medium`, and engine, security, systems, architecture, and other backend work runs at
`--effort high`. The model and effort are chosen in `.github/workflows/scripts/builder-gate.py`.
Background helpers and subagents are pinned to the same model in the Implement step, and the
run fails if its usage record names any other model.

- Label an issue `build` or `build-deep`. Both labels start the same kind of run.
- As the repository owner, comment on an issue or pull request with `@builder` as the first word.
  That matches a conversation comment, a review comment, or a submitted review body.

The gate picks the effort in this order:

1. An owner comment that names the kind right after the trigger: `@builder ui` runs at medium
   effort, and `@builder backend` runs at high effort.
2. The kind labels on the issue or pull request. `ui` without `backend` means medium effort.
   `backend` means high effort, even when `ui` is also present.
3. For a comment on a pull request with no kind label, the kind labels on the issue that the pull
   request closes (`Closes #123`, `Fixes #123`, or `Resolves #123` in the pull request body).
   Pull requests opened by a build do not carry the issue's labels, so this step keeps a follow-up
   on a UI pull request at medium effort.
4. With no signal, the run is treated as backend work and runs at high effort.

So before adding `build` or `build-deep`, add `ui` to a UI/UX issue. A backend issue needs no kind
label. For a mixed issue, add `backend`, or split it, so the whole run uses high effort.

`claude-opus-5-6` needs Claude Code 2.1.354 or later. The pinned 2.1.330 reports it as an
unrecognized model. The pin is in `.github/workflows/builder.yml`.

Anyone who can add a label can start a labeled run. A comment starts a run only when the comment's
author association is `OWNER`.

The gate checks the head repository before the build job starts. A pull request whose head is
another repository, or whose head repository is gone, does not start the build job. The workflow
also sets `allow_fork_prs` to `false`.

One build runs at a time for a given issue or pull request number. A second request waits. If a
newer request arrives while one is already waiting, GitHub keeps the newer waiter. The build job
stops at 90 minutes. Each run stops after 40 turns (`--max-turns 40`).

The run reads `CLAUDE.md` and `docs/OPERATING-RULES.md`, implements the issue's acceptance
criteria, adds or adjusts tests, and runs `pnpm lint`, `pnpm typecheck`, and the tests that cover
the change before it pushes. It opens a pull request against `main`. The title starts with the
issue's S-ID (the `S-` plus digits at the start of the issue title, for example `S-12`). The body
contains `Closes #<issue number>`. Commits are conventional. The run does not merge and does not
deploy.

Issue titles from `.github/ISSUE_TEMPLATE/sprint-task.md` start as `S-00:`. Replace `00` with the
task's S-ID before adding `build` or `build-deep`.

## What a run does not edit

`.claude/settings.json` denies edits to:

- `infra/supabase/migrations/**`
- `.github/workflows/**`
- `.claude/settings.json`
- any file whose name starts with `.env`
- `apps/web/app/api/webhooks/stripe/**` and `apps/web/app/api/webhooks/stripe-account/**` (the
  Stripe webhook signature checks)

Those denies are not conditional. A path rule in that file cannot turn on only when an issue lacks
a label, so the paths stay blocked on every run, including one whose issue has
`migration-approved`. That label records the owner's approval. A human still makes the edit.
Migrations, billing, auth, row-level security, and secrets need that approval even when the path
is not in the deny list. See `docs/OPERATING-RULES.md` §14.

The same settings set `includeCoAuthoredBy` to false and set commit and pull-request attribution
to empty strings, which is what drops a co-author trailer and a generated-by footer. The workflow
also passes those attribution values for the session, so a pull request that edits the settings
file does not turn them back on for that run.
