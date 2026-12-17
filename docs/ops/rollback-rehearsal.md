# Rollback rehearsal — the app on Vercel and the crawl worker on Fly

The Pro release needs a rollback that has been rehearsed, not only written down. This checklist
rehearses the two rollbacks the release depends on, and records each rehearsal at the bottom.

- **The app:** Vercel Instant Rollback of `crawlmouse-001` to an earlier production deployment,
  then the Inngest resync. The procedure is `docs/ops/go-live.md`, "How a step is switched on, and
  off"; `docs/ops/incident-plan.md` has the same command.
- **The worker:** the previous Fly release, deployed with the toml it shipped with. The procedure is
  `docs/ops/worker-runbook.md`, "Roll back" (staging) and "Production" → "Roll back".

This file does not restate those procedures. It is the order to run them in for a rehearsal, what to
look at, and where to write the result. A rehearsal is run by the owner, or by someone the owner names,
with the Vercel and Fly logins; a builder run does not hold either.

## Where each part is rehearsed

- **Worker:** on staging, `crawlmouse-worker-staging`. Its rollback is the production procedure with
  the staging app and `packages/worker/fly.toml`.
- **App:** this repository documents no staging Vercel project, and Instant Rollback acts on the
  production deployments of `crawlmouse-001`. The rehearsal therefore rolls production back to a
  deployment **of the same commit** (a redeploy of the one serving), so nothing a visitor sees
  changes. It exercises every step of the real rollback: the rollback itself, the resync, the
  function count, and undoing the rollback. If the owner adds a staging Vercel project, rehearse
  there instead and say so in the record.

## Before

- [ ] A quiet hour. No go-live step is in its 30-minute watch (`docs/ops/launch-day.md`).
- [ ] `main` has no merge in flight: during the rollback a push to `main` builds but does not serve.
- [ ] Note the production deployment serving now (Vercel → Deployments → the one marked
      Production): its URL and its commit. Call it **A**.
- [ ] Note the worker staging release serving now and its image:
      `flyctl releases --app crawlmouse-worker-staging --image`. Call it **W2**, and the release
      before it **W1**, with W1's commit from its image label.
- [ ] `https://crawlmouse.com/api/health` answers, and
      `https://crawlmouse-worker-staging.fly.dev/healthz` answers `{"ok":true}`.
- [ ] Note the Inngest function count for the current go-live step (the `functionCountsByStep()`
      command in `docs/ops/go-live.md`), and what Inngest → Apps → crawlmouse lists now.

## The app: Vercel Instant Rollback

1. [ ] Redeploy **A** (Deployments → A → ⋯ → Redeploy, build cache option unchanged). Wait until
       the new deployment, **B**, serves production. B is the same commit as A.
2. [ ] Start a timer. Roll back to A: Deployments → A → ⋯ → _Instant Rollback_, or
       `vercel rollback <A's URL> --scope nahl-technologies-projects`.
3. [ ] Resync Inngest at once: `curl -fsS -X PUT https://crawlmouse.com/api/webhooks/inngest`.
4. [ ] Stop the timer when `https://crawlmouse.com/api/health` answers from A (the deployment's
       page in Vercel shows it serving the production domains). Record the time.
5. [ ] Inngest → Apps → crawlmouse lists the same function count as before.
6. [ ] Open `https://crawlmouse.com/` and `https://crawlmouse.com/pricing`: unchanged.
7. [ ] Undo the rollback (Deployments → the rolled-back banner → _Undo rollback_), so the next
       push to `main` is served again. Resync Inngest again and check the count.

## The worker: the previous Fly release, on staging

1. [ ] Write W1's toml outside the checkout:
       `git show <W1's commit>:packages/worker/fly.toml > /tmp/fly.previous.toml`.
2. [ ] Optional, for fewer lost batches: set `CRAWL_PAUSED=1` on staging first
       (`docs/ops/worker-runbook.md`, "Stop all crawling").
3. [ ] Start a timer. Deploy W1:
       `flyctl deploy --app crawlmouse-worker-staging --config /tmp/fly.previous.toml --image <W1's image> --ha=false`.
4. [ ] Stop the timer when `https://crawlmouse-worker-staging.fly.dev/healthz` answers
       `{"ok":true}` and `flyctl releases --app crawlmouse-worker-staging --image` lists W1's image
       on the newest release. Record the time.
5. [ ] `flyctl logs --app crawlmouse-worker-staging` shows `reader_started` and `listening`, and no
       restart loop.
6. [ ] Roll forward: deploy W2 the same way, with W2's commit's `packages/worker/fly.toml`, and check
       `/healthz` again. Unset `CRAWL_PAUSED` if it was set.

## After

- [ ] Production serves A's commit, the worker staging app serves W2, and both health checks
      answer.
- [ ] Write a row in the record below, in the same pull request as any fix the rehearsal found.

## Record

One row per rehearsal. "Time" is the timer above: from the rollback's start to the health check
answering from the rolled-back release.

| date | who | part | from → to | time | result | notes |
| ---- | --- | ---- | --------- | ---- | ------ | ----- |

_No rehearsal has been run yet. The first one is due before the Pro release (S-06)._
