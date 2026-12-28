# Rollback note: #612 and checkpoint-pre-612

Written 27 Dec 2026, before #612 was merged.

checkpoint-pre-612 is created just before #612 is merged. It points at the main commit that is the first parent of the #612 merge commit. Confirm that with `git rev-parse checkpoint-pre-612` and `git rev-parse <merge-commit>^1`.

## Catch

Audits stored after #612 can carry two new optional fields, coverage.stopped.refused and coverage.stopped.unknown_stop, inside the existing checks.coverage JSON.
The code at checkpoint-pre-612 reads coverage.stopped with a strict object. It rejects a key it does not know.
So checkpoint-pre-612 is not a safe plain rollback once any audit has been stored with either field.
A plain rollback to that commit, including a Vercel Instant Rollback to the deployment of that commit, would make those stored checks fail to read.

Two more stored shapes from #612 are not read by the code at checkpoint-pre-612:

- coverage.stopped.at_cap is now true only when the pages fetched reached the page cap. A crawl that met its cap with failed or robots-disallowed URLs can be stored as partial with at_cap false and both jobs finished. The older CheckSchema rejects that with check_coverage_jobs.
- crawl_batches.summary.stopped_by can hold six_consecutive_429_responses or unknown. The web pipeline writes these even when the worker has not been redeployed. The older ReadSummarySchema accepts only three_429_responses and four_consecutive_challenged_pages.

## Safe procedure, once any audit stores either field

Do not roll production back to the deployment of checkpoint-pre-612.

1. If the worker was deployed from #612 or later, roll the worker back first, to the release it ran before.
2. Revert the #612 merge on main, keeping the first parent:
   git revert -m 1 <merge-commit>
3. Before that revert is deployed, put back only what lets older code read what #612 stored:
   - In packages/types/src/v2/check.ts, the two optional properties on coverage.stopped:
     refused: z.literal(true).optional(),
     unknown_stop: z.literal(true).optional(),
   - In the same file, the stoppedAtPageCap helper and its use for cappedPartial in CheckSchema:
     const cappedPartial = c.status === 'partial' && stoppedAtPageCap(c.coverage);
   - In packages/types/src/v2/contract.test.ts, the matching optional entries checks[].coverage.stopped.refused, checks[].coverage.stopped.unknown_stop, coverage.stopped.refused and coverage.stopped.unknown_stop.
   - In apps/web/lib/v2/pipeline/steps/batches.ts, read the stored stop reason as any name:
     stopped_by: z.string().nullable().optional(),
     Do not restore the refused-audit screen or the refused-crawl planning. The fields stay optional, so checks stored before #612 still read.
4. Confirm CheckSchema accepts a stored check with refused, one with unknown_stop, one with neither, and a partial check with at_cap false and both jobs finished. Confirm ReadSummarySchema accepts stopped_by six_consecutive_429_responses and unknown.
5. Regenerate any generated spec that the kept schema affects.
6. Ship that revert through the normal merge path, then resync production Inngest and confirm the function list.
7. Do not remove refused or unknown_stop from stored rows unless that removal is chosen on its own. It changes stored data.
