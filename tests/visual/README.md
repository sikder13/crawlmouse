# v2 visual harness

Playwright checks over the v2 design-system preview pages (`apps/web/app/(v2-preview)`, listed in
`_preview/registry.ts`). A screen that plays a recording is checked once at each moment the
registry lists, opened paused there (`?at=<ms>` or `?at=end`):

| File                    | Checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `visual.spec.ts`        | A screenshot of each whole preview page at 1280 and 390 px, light and dark, against `__snapshots__/`, and of the footer on its own (`footer-<width>-<scheme>.png`). A diff above 0.2% of the pixels fails. The footer's year is pinned in screenshots, so a baseline does not move on 1 January. Each email template's preview (`/mail-preview/<slug>`, listed in `apps/web/lib/v2/mail/templates/previews.ts`) at 600 and 390 px, light and dark (`mail-<slug>-<width>-<scheme>.png`).                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `login-kicker.spec.ts`  | Each committed `/login` baseline (`screen-login*-<width>-<scheme>.png`) against the page as drawn, in the kicker's area plus 4px, with no pixel allowed to differ. The whole-page 0.2% would let a baseline that drew the kicker in capitals pass. It reads baselines and never writes one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `layout.spec.ts`        | No horizontal page scroll; text that sticks out of its container, or is cut off by it, by an ancestor that hides overflow, or by a clip-path; orange paint (any painted property, any opacity) on exactly one element of a screen, the primary action (rule 3); no text heavier than 600 (rule 5). While grades are computed, from 1024px, the step panel's head is shown, on top, and inside the room the map's layout keeps for it, and the step list, verdicts and log are shown under the email ask.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `a11y.spec.ts`          | axe, run twice (as rendered, then with the decorative map hidden and tables scrolled to their end): a violation at any impact fails, as does a serious or critical finding axe could not decide in either pass. Each tab stop's focus ring must be at least 2px, opaque, 3:1 against what it is drawn on and not cut off by an ancestor, light and dark. The same, over the header, with the Learn menu open. Under reduced motion nothing in any preview page carries a CSS animation, and the crawl screen, playing, starts no Web Animation and no CSS transition; a control shows it does without the preference. While grades are computed the step list is in the accessibility tree once, and under forced colours the legend's keys and the progress bar keep their marks.                                                                                                                                      |
| `copy.spec.ts`          | Each rebuilt screen's visible text, rendered, against the locked HTML's at 1280 and 390 px, with whitespace collapsed rather than removed. The primary nav and the footer are left out on both sides (they changed from the lock on purpose) and checked against `apps/web/components/v2/footer-links.ts` instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `parity.spec.ts`        | Each table on the two screens, against the locked HTML at the same width: a table that fits its container in the lock must fit it in the rebuild.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `shell.spec.ts`         | The Learn menu by keyboard and mouse (Enter, Tab order, Escape, a press outside), where its panel opens and how it is drawn; the footer's column layout either side of each breakpoint; a visible hover; no `#` or empty link in the header or footer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `motion.spec.ts`        | Each crawl recording played to its end on Playwright's fake clock, with and without reduced motion: both final DOMs must equal each other and the frame the server draws at the end. Layout shift summed over whole replays at the widths and scroll positions listed in the spec, with a budget before the reveal, one for it, and one for the footer alone from 1024px once grading begins; the same replays fail on any motion started on the map after the grades are announced. The crawl screen must not move when its fonts arrive late (Home and the Result screen are not measured). Each map page's element is built once as the map grows.                                                                                                                                                                                                                                                                   |
| `perf.spec.ts`          | On the production build. A budget over three of the crawl screen's busiest stretches, 12 seconds each in real time: no main-thread task over 100 ms, and at most 6 over 50 ms in the phone window and 2 in the others (each listed), and no layout shift, read from a Chromium trace; frame intervals at the 95th percentile at most 17.5 ms, at most 1% over 34 ms and none over 100 ms, from an untraced pass. The 2,000-node explorer, 2 seconds with the selection stepping every 100 ms: no task and no frame over 50 ms. Each window runs five times and each budget is judged on the median of its five readings (`docs/ops/ci-timing.md`). The numbers are in `budgets.ts`; the header gives the reasons. It runs only with `VISUAL_PERF=1` and `VISUAL_SERVER=start`, alone, on one worker (its own CI step, which `packages/timing/scripts/perf-retry.sh` retries once when every failure was a budget miss). |
| `production.spec.ts`    | On the production build (`VISUAL_SERVER=start`). A locked fix's packet is in neither its page's HTML nor its RSC payload, while an open fix's is; the explorer's canvas chunk loads on the 2,000-node preview and on no other.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `safety-net.spec.ts`    | Issue #423's "before" baselines. The previews for live routes with no other baseline (registry `SAFETY_NET_PATHS`) at 800, 1024, 1180 and 1440 px, light and dark (with `visual.spec.ts`'s 1280 and 390, the six test widths), and under reduced motion with no animation running longer than 0.01 ms. On each preview, email preview and kept page at 1280 px: no element in Fraunces or Geist and no loaded face of either, the h1's face recorded (failed only when it is Fraunces or Geist) and the text in IBM Plex Sans; kept pages, whose body is still v1, and email previews are recorded rather than failed. The computed background of `html` and `body`, with the v1 cream recorded as a known leftover. In the first share only, the social cards, `/icon`, `/apple-icon`, the embed badge for a domain with no report, and the 404 page; `NOT_BASELINED` in the spec says what needs a database.          |
| `kept-controls.spec.ts` | Issue #425's native kept pages, used by hand at 390 and 1280 px with analytics, error reporting and every other off-site request blocked (Turnstile excepted). On the checker's preview: a site typed and "Start the audit" clicked leaves the button busy and disabled and announces the start, then a refusal is announced with focus back on the field; an address that is not a public site is refused before any request. On the takedown preview: the fields filled and "Submit request" clicked shows the confirmation, or a refusal, with focus moved to it. On the subprocessors preview at 390 px: the table scrolled sideways brings the Region column into view. The form routes are answered by the spec.                                                                                                                                                                                                  |
| `frames.spec.ts`        | Off by default. Draws the crawl stage at moments through the bad-site replay into `frames/`, for review.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `reference.spec.ts`     | Off by default. Renders the locked design HTML into `reference/` for before-and-after review.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`app-surfaces.spec.ts` (issue #505) runs in Chromium and in Firefox (`projects` in
`playwright.config.ts`): the canvas, card and rail edges, native controls and consent dialog of the
signed-in dashboard, Sites, Changes and Settings previews, light and dark, as computed styles. It
draws no baseline. The other specs run in Chromium only.

The harness starts `next dev` itself (port 3130, or `VISUAL_PORT`); locally it reuses a server
already on that port. With `VISUAL_SERVER=start` it runs `next start` on a production build made
beforehand (`pnpm --filter @crawlmouse/web exec next build`), with `V2_PREVIEW_ON_NEXT_START=1`:
a production build serves the previews only with that flag, and never on Vercel, where any
`VERCEL` or `VERCEL_ENV` value means a 404 (`_preview/guard.ts`). `vercel-guard.sh`, run from
`apps/web` after a build, checks that on the real server.

## Run it

```bash
pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/visual/playwright.config.ts
```

Add a file name (`layout.spec.ts`) or `-g "<test name>"` to run part of it.

The agency screens' check (`agency-check.spec.ts`, issue #536) runs in Chromium with the rest. To run
it in Firefox as well, and keep a screenshot of each state in `apps/web/test-results/agency-check`:

```bash
pnpm --filter @crawlmouse/web exec playwright install chromium firefox
pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/visual/agency-check.config.ts
```

## Why the baselines come from CI

Text rendering depends on the machine: the fonts installed for fallback, FreeType, and the
Chromium build. A baseline drawn on a laptop can differ from one drawn on the CI runner by more
than the 0.2% threshold, so the committed baselines are drawn by the CI job `visual-shard`, which runs in
the Playwright image pinned by digest in `.github/workflows/ci.yml`. A run on another machine is useful for the
layout, accessibility and motion checks; its screenshot comparisons are not authoritative.

To draw baselines locally in the same environment, run the harness inside that image with Docker
(the tag and digest are in the workflow).

## Update a baseline on purpose

1. Make the change and push the branch. CI runs the harness in eighteen jobs (`visual-shard`): six
   shards, one per sixth of the tests, each run once per third of the preview routes (`part`, below);
   the `visual` check passes only when all eighteen do. A job fails on each of its screenshots that
   moved.
2. Each failing shard then re-draws the screenshots it failed on (`--last-failed`) and uploads an artifact named
   `visual-<run id>-<attempt>-shard<n>-part<k>`, holding the proposed `tests/visual/__snapshots__/`, and
   the `-actual`, `-expected` and `-diff` images of each failure under
   `apps/web/test-results/visual/`. A shard that passed uploads nothing: none of its screenshots
   moved.
3. Download every shard's artifact
   (`gh run download <run id> -p 'visual-<run id>-<attempt>-shard*' -D /tmp/visual`, one folder
   per job; a `gh` without `-p` takes each name with `-n`), open each diff, and confirm that every change is one you meant.
4. Copy the accepted files from each artifact's `tests/visual/__snapshots__/` into this folder's
   `__snapshots__/`, taking them from all the jobs that failed: each holds only its own share
   of the redrawn screenshots. Commit them in their own commit that names what changed, and push.
   The check passes when the committed baselines match.

### Why each shard runs in three parts

The harness keeps every compiled preview route in `next dev` (`next.config.mjs`), and Next restarts
the server once its used heap passes 80% of the limit. One server holding all the routes crossed that
line while warming them (CC-31, Q51: measured at CI's 12,288 MB limit, about 57 MB of live heap per
route and a restart after route 132 of 149). `VISUAL_PART=k/n` (`part.ts`) gives a job every n-th
route, a route's query moments with it, so each job's server compiles about a third. The specs listed in
`ONCE_SPECS` do not loop over the previews and run in part 1 only, and the routes their source names
(`routesNamedIn`) are put in part 1, so its warm-up compiles them: compiled during the checks instead,
they compiled beside the motion checks' replays, and on the two runs where they did, a replay did not
reach its end (it passes when every route is compiled first). A few fixed checks
inside the looping specs run in every part. Unset, `VISUAL_PART` is every route, as on a local run. Two parts were
enough until part 1 of shard 2 crossed the same line mid-run (CC-45 question 009, run 44960197647:
"approaching the used memory threshold, restarting"), so the workflow now runs three. When the routes
outgrow three parts, raise `n` in the workflow's matrix and in its `VISUAL_PART` values.

The comparison step in CI runs with `updateSnapshots: 'none'` (set in `playwright.config.ts` when
`CI` is set), so a missing or changed screenshot fails the job. The images the job re-draws after a
failure go into the artifact only; CI commits nothing, and a baseline changes only when someone
commits a reviewed image.

## Before-and-after renders

```bash
VISUAL_REFERENCE=1 pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/visual/playwright.config.ts reference.spec.ts
```

writes `reference/<screen>-<width>-<scheme>.png` from `docs/design/v2/screens`. Those pages load
IBM Plex from Google Fonts, the typeface the brand fonts replace, so the renders show the design as
locked rather than as built.
