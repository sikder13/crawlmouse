# Build pipeline

This is the one-time setup for the issue-to-PR workflow in `.github/workflows/builder.yml`, and
how a run behaves after that. The workflow file on `main` is the one that runs. Merge this change
before the first build.

## One-time setup

### 1. GitHub App

Create a GitHub App named **Nahl Builder**, owned by the account that owns this repository.

- Repository permissions: Contents read and write, Pull requests read and write, Issues read and
  write, Workflows read and write.
- Leave the app webhook off. Actions events start the workflow.
- Install the app on this repository only. Do not install it on other repositories, and do not
  grant it a bypass of branch protection. The owner reviews and merges.

Generate a private key and note the app id.

### 2. Repository secrets for the app

From a checkout of this repository:

```bash
gh secret set BUILDER_APP_ID --body "<app id>"
gh secret set BUILDER_APP_PRIVATE_KEY < /path/to/nahl-builder.private-key.pem
```

`BUILDER_APP_ID` is the numeric app id. `BUILDER_APP_PRIVATE_KEY` is the PEM, including its begin
and end lines. The workflow mints an installation token from those two secrets and uses that app's
bot as the git author on commits and pull requests.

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
```

## How a run starts

- Label an issue `build`. The run uses `--model sonnet` and `--effort medium`.
- Label an issue `build-deep`. The run uses `--model opus` and `--effort high`.
- As the repository owner, comment `@builder` on an issue or pull request. That matches a
  conversation comment, a review comment, or a submitted review body, with `@builder` as its own
  word. If that issue or pull request carries `build-deep`, the run uses `opus` and effort `high`.
  Otherwise it uses `sonnet` and effort `medium`.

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
