# First-finding regression cases (S-09)

Eight cases hold the quality of the first finding a result shows. Each is a fixture under
`fixtures/qa-regression/` and a named test that reads it. They run in the standard test path
(`pnpm test`), so CI runs them on every pull request.

Run them alone:

```bash
pnpm --filter @crawlmouse/engine exec vitest run src/v2/qa-regression/first-finding-cases.test.ts
pnpm --filter @crawlmouse/web exec vitest run __tests__/qa-regression/first-finding-cases.test.ts
```

## The eight cases

| Case | Scenario                                        | Fixture                      | Test file | Rule it holds                                                                                                                          |
| ---- | ----------------------------------------------- | ---------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | An annual price selector is preserved           | `annual-price-selector.json` | engine    | `isQueryVariant` in `canonical-mismatch.ts`: a link to a query variant of its canonical is not a link to change (S-07)                 |
| 2    | Added translations are tolerated                | `added-translations.json`    | engine    | `hreflang-gaps.ts`: a reciprocal cluster with valid codes, region codes included, is clear                                             |
| 3    | Store variants are distinguished                | `store-variants.json`        | engine    | `isQueryVariant`: colour variants of a product keep their links; a copy at another path is reported (S-07)                             |
| 4    | A real blog issue ranks first                   | `real-blog-issue.json`       | web       | `fix-triage.ts`: only reproducible, safe and retestable fixes enter Fix now, ranked by consequence (S-07)                              |
| 5    | A healthy SaaS site is accepted with zero fixes | `healthy-saas.json`          | web       | `result.ts`: no fix gives the all-clear card, "Nothing material is wrong." (S-07)                                                      |
| 6    | A tiny sample is explained                      | `tiny-sample.json`           | web       | `refusal-copy.ts`: a small site read whole is told so; the same counts from a cut-short crawl are told the crawl fell short            |
| 7    | Missing app content is identified               | `missing-app-content.json`   | engine    | `jsContentVerdict`: a confirmed empty shell or a field difference is recommended; a word-count gap or a timed-out render is not (S-08) |
| 8    | Partial coverage is labelled                    | `partial-coverage.json`      | web       | `result.ts` crawled line ("N of M pages crawled") and `pagesReadSentence`, which names the page cap                                    |

"engine" is `packages/engine/src/v2/qa-regression/first-finding-cases.test.ts`; "web" is
`apps/web/__tests__/qa-regression/first-finding-cases.test.ts`. The web file also holds a sweep: on
the recorded fixture checks that finished or stopped partway, the result data states the sample size
(`coverage.pages_sampled`, within `sample_strategy.max_pages`) and the coverage (`pages_crawled` of
`pages_discovered`), and the coverage line shows those figures.

Why `fixtures/qa-regression/` and not `fixtures/qa-lab/sites/`: the lab folder holds the served lab
sites, one folder per host in `scripts/qa/accounts.ts`, and `scripts/qa/accounts.test.ts` fails on a
folder no host names. These fixtures are inputs to rule functions, not served sites.

## Adding a ninth case

1. Write the fixture as `fixtures/qa-regression/<scenario>.json`, with `"case": 9`, a `"name"`, a
   `"shape"` sentence saying what the site is, the inputs, and an `"expect"` block.
2. Add an `it('Case 9: <name>', …)` to the test file whose rule decides it: the engine file for a
   detector or verdict, the web file for triage, the result view or the copy. A structure case can
   reuse `checkStructureCase` in the engine file, which builds the fixture's pages as a complete crawl
   with sound facts and checks the `detected` and `notDetected` records it names.
3. Prove it can fail: change the rule it holds, run the file, see `Case 9` go red, and put the
   rule back. Record the mutation in the pull request.
4. Add a row to the table above, and a probe to `scripts/qa/first-finding-live.ts` with a site in
   `fixtures/qa-regression/live-sites.json` if the case can be seen on a public site.

## The live check (not in CI)

`scripts/qa/first-finding-live.ts` applies the same rules to public sites as they are today and
prints a pass/fail table. It is a hand-run check: its answer depends on sites we do not control.

```bash
pnpm --filter @crawlmouse/scripts qa:live-cases
pnpm --filter @crawlmouse/scripts qa:live-cases -- --case1=https://example.com/pricing
pnpm --filter @crawlmouse/scripts qa:live-cases -- --allow-skip
```

Sites are read from `fixtures/qa-regression/live-sites.json`; `--caseN=<url>` overrides one. The
sites in that file on 2026-12-19, each chosen by running its case's probe and reading the row:

| Case | Site                                                                                    | Shape it shows                                                         |
| ---- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | https://www.lastpass.com/pricing                                                        | the pricing page's plan selector links `?tab=business`, canonical back |
| 2    | https://www.mozilla.org/en-US/                                                          | hreflang alternates that name the page back                            |
| 3    | https://www.columbia.com/p/mens-steens-mountain-2.0-full-zip-fleece-jacket-1476671.html | colour swatches link `?color=<code>`, canonical to the product         |
| 4    | https://overreacted.io/                                                                 | a blog whose first fix is a link fix on a page that answered 200       |
| 5    | https://cron-job.org/en/                                                                | a SaaS site that is graded with no fix                                 |
| 6    | https://neverssl.com/                                                                   | a small site read whole, refused as too small to measure               |
| 7    | https://excalidraw.com/                                                                 | an app whose HTML is an empty mount node                               |
| 8    | https://books.toscrape.com/                                                             | a site larger than the 50-page cap                                     |

The file's `sites` table is the list in force; `pnpm --filter @crawlmouse/scripts exec vitest run
qa/first-finding-live.test.ts` fails when a case from 1 to 8 has no URL there. A site can stop
showing its shape; when one does, find another by running the probe and replace it.

A case with no site, or whose site does not show the shape (no selector links, no translations, no
empty mount node), prints SKIP. The script exits with status 1 when a row is FAIL or SKIP, so a run
that did not check every case fails. `--allow-skip` lets SKIP rows through and still exits 1 on a
FAIL; the rule is `exitStatus` in the script, tested in the same test file. The script prints the
pass, fail and skip counts and the run time. Cases 4, 5, 6 and 8 run an in-process engine audit at a
50-page cap; cases 1, 2, 3 and 7 fetch single pages through `safeFetch`. The run of 2026-12-19 took
25.2 s.
