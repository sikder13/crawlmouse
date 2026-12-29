# Rollback note: #648 and checkpoint-pre-648

Written 29 Dec 2026, before #648 is merged.

checkpoint-pre-648 is created just before #648 is merged. It points at the main commit that is the first parent of the #648 merge commit. Confirm that with `git rev-parse checkpoint-pre-648` and `git rev-parse <merge-commit>^1`.

## Catch

#648 writes the first change rows that hold `evidence`, `before` or `after`. The three columns of public.changes are jsonb, and the rows hold these shapes:

- `evidence`: an object with `class` (`declared`, `simulated` or `observed`) and `pointer` (a string of 1 to 500 bytes).
- `before` and `after`: arrays of at most 50 strings, each at most 500 bytes.

The code at checkpoint-pre-648 has the three fields on ChangeSchema, but as strings. It accepts null and rejects an object or an array.

So checkpoint-pre-648 is not a safe plain rollback once any change row stores the jsonb `evidence`, `before` or `after` shapes.
A plain rollback to that commit, including a Vercel Instant Rollback to the deployment of that commit, would make those stored rows fail to read, and with them the pages that read the site's changes.

Rows are written only while `V2_MONITORING_ENGINE` is `1` or `preview`. Until the first such row is stored, a plain rollback to checkpoint-pre-648 is still readable. To see whether one is stored:

```sql
select count(*) from public.changes
 where evidence is not null or before is not null or after is not null;
```

## First step, in either case

To stop the looks without a rollback, unset `V2_MONITORING_ENGINE` and redeploy, then resync production Inngest and confirm that it lists 46 functions. No new row is written after that, and the rows already stored still read. This is enough when the looks themselves are the problem.

## Safe procedure, once any change row stores one of the shapes

Do not roll production back to the deployment of checkpoint-pre-648.

1. Unset `V2_MONITORING_ENGINE`, as above.
2. Revert the #648 merge on main, keeping the first parent:
   git revert -m 1 <merge-commit>
3. Before that revert is deployed, put back only what lets the older code read what #648 stored:
   - In packages/types/src/v2/change.ts, the import of `EvidenceClassSchema` from `./enums.js`, and the three fields:
     evidence: z.strictObject({ class: EvidenceClassSchema, pointer: crawledText(500, 1) }).nullable().optional(),
     before: z.array(crawledText(500)).max(50).nullable().optional(),
     after: z.array(crawledText(500)).max(50).nullable().optional(),
   - In packages/types/src/v2/schemas.test.ts, the matching entries of the budget and cap tables (`Change.evidence.pointer`, `Change.before`, `Change.before[]`, `Change.after`, `Change.after[]`) and the S-631 change row tests in their #648 form.
     Do not restore the looks, `recordEvent` or `readEvents`. The three fields stay optional, so rows stored before #648 still read.
4. Confirm that a change row with `evidence`, `before` and `after` in the shapes above parses, that one with the three null and one without them parse, and that one with `evidence` as a string is rejected.
5. Regenerate any generated spec that the kept schema affects: `bash scripts/check-specs.sh`, which rewrites docs/specs/v2/11-type-contract.md.
6. Ship that revert through the normal merge path, then resync production Inngest and confirm the function list.
7. Do not remove `evidence`, `before` or `after` from stored rows unless that removal is chosen on its own. It changes stored data.
