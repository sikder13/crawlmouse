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

## Design

The design in force is v2. Its sources:

- Tokens: `apps/web/styles/v2/tokens.css`. Where an older document gives another value, the tokens
  on main win.
- Components: `apps/web/components/v2/`.
- Rules: `docs/design/v2/DESIGN-LOCK-v1.md` §2 and §3.
- Approved screens: `docs/design/v2/screens/*.dc.html`. Spec: `docs/specs/v2/21-design-system.md`.
- Overview: `docs/design/v2/README.md`.

v1 is superseded and is not used for new or changed UI: `docs/design-system.md`,
`apps/web/lib/brand.ts`, the Tailwind theme in `apps/web/tailwind.config.ts`, and the Fraunces and
Geist faces. What v1 is left in source is listed by the guard
`pnpm --filter @crawlmouse/web exec vitest run __tests__/v2/v1-leftovers-guard.test.ts` against
`docs/design/v2/rule-allowlist.json`, a list that may shrink and may not grow.

The 13 rules:

1. Canvas: cool neutral, `#f2f5fa` light and `#0b1322` dark. No cream, no warm grey.
2. Depth: a 1px hairline plus a surface step. One card shadow, light theme only; no other shadow.
3. Orange: one element per screen, the primary action.
4. Type: IBM Plex. Sans Condensed for headings, Sans for text, Mono for real data. Weights 400, 500, 600.
5. Display: weight 600, tracking -0.02em. No 700.
6. Numbers: tabular and right-aligned.
7. Status: colour plus shape.
8. Lists are tables; a card holds one object.
9. Radii: 8px for controls and surfaces, 4px for pills.
10. Forbidden: all-caps eyebrows, 01/02/03 numbering, one coloured word in a headline, arrows on
    links, count-ups, gradients, glass, emoji, pulsing dots, infinite motion, template chrome.
11. Headings state the reader's problem. No Unlock, Supercharge, Get started or Learn more.
12. The mouse mark is the logo. It does not appear near billing or errors.
13. Motion on state change; instant under reduced motion. Home, Product and Pricing have an approved
    wider motion story: record it, do not "fix" it.

Test widths: 390, 800, 1024, 1180, 1280 and 1440 px, each in the light and the dark theme.

Copy, SEO text, URLs, meta and structured data stay unchanged unless a rule requires the change.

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
