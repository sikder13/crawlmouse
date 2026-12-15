# Crawlmouse — session bootstrap

`docs/OPERATING-RULES.md` is the operating law. Read it first. This file is tracked with the
repository. When the two disagree, follow `docs/OPERATING-RULES.md` and say so.

Also read `PROJECT_OVERVIEW.md` and `docs/specs/00-crawlmouse-master-build-plan.md`, then the one
spec for the task in front of you.

## Architecture

pnpm 9 and Turborepo. Node 22 (`.nvmrc`).

- `apps/web` — Next.js 15 App Router product, hosted on Vercel. Supabase for Postgres, Auth, and
  row-level security. Stripe for billing. Inngest for durable jobs.
- `packages/engine` — crawl and grading, plain TypeScript.
- `packages/worker` — crawl worker on Fly. Staging app `crawlmouse-worker-staging`
  (`packages/worker/fly.toml`). Production app `crawlmouse-worker`
  (`packages/worker/fly.production.toml`).
- `packages/types` and `packages/timing` — shared types and timing helpers.
- `inngest/` — Inngest functions.
- `infra/supabase/` — SQL migrations.

## Commands

From the repository root, on Node 22:

- `pnpm install`
- `pnpm test`
- `pnpm typecheck`
- `pnpm lint`

A fresh worktree has no `apps/web/.env.local` (it is gitignored). `next build` fails there on
`/api/billing/checkout` until that file is copied from an existing checkout. See
`docs/OPERATING-RULES.md` §7.

## Pull requests

- Conventional commits. Do not squash. The owner merges.
- A pull request that closes an issue starts its title with that issue's S-ID and contains a
  `Closes #N` line. The description template is `.github/pull_request_template.md`.

## Do not name the authoring tool

Do not name a coding assistant or its vendor in commits, pull request text, code, comments, or
docs. Do not add a co-author trailer or a generated-by footer. The full rule, including which
product names stay, is `docs/OPERATING-RULES.md` §7.

An unattended build follows `docs/OPERATING-RULES.md` §14 and `docs/BUILD-PIPELINE.md`.
