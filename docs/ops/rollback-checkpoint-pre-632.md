# Rollback note: #632 and checkpoint-pre-632

Written 29 Dec 2026, before #632 is merged.

checkpoint-pre-632 is created just before #632 is merged. It points at the main commit that is the first parent of the #632 merge commit. Confirm that with `git rev-parse checkpoint-pre-632` and `git rev-parse <merge-commit>^1`.

## Catch

#632 is the readers half. It lets stored records carry new optional shapes, and nothing in this pull request writes them.

The withheld Technical SEO state is the refusal reason `crawl_refused`, stored in `technical_seo.refusal.triggers`, with `refusal.refused` true. It is not a separate `technical_seo.withheld` key. The code at checkpoint-pre-632 reads `refusal.triggers` with a closed list of reasons. It rejects `crawl_refused`.

So checkpoint-pre-632 is not a safe plain rollback once any audit stores the withheld Technical SEO reason `crawl_refused`.
A plain rollback to that commit, including a Vercel Instant Rollback to the deployment of that commit, would make those stored checks fail to read.

The same pull request also lets a stored change row carry shapes the code at checkpoint-pre-632 rejects:

- `check_id` may be null. The older ChangeSchema requires an id.
- `subject` may be `page_state`, `rival_access`, `rival_text` or `rival_pages`. The older subject list does not include them.
- the optional fields `source`, `about_host`, `evidence`, `before`, `after`, `incident_id` and `look_id`. The older ChangeSchema is a strict object and rejects a key it does not know.

Once any change row stores one of those, checkpoint-pre-632 is not a safe plain rollback for that row either.

Until the first such audit or change row is stored, a plain rollback to checkpoint-pre-632 would still be readable. After that first store, it would not.

## Safe procedure, once any audit stores `crawl_refused`, or any change row stores one of the new shapes

Do not roll production back to the deployment of checkpoint-pre-632.

1. Revert the #632 merge on main, keeping the first parent:
   git revert -m 1 <merge-commit>
2. Before that revert is deployed, put back only what lets older code read what a later writer may store:
   - In packages/types/src/v2/enums.ts, `crawl_refused` on RefusalTriggerSchema, and the four subjects `page_state`, `rival_access`, `rival_text` and `rival_pages` on ChangeSubjectSchema.
   - In packages/types/src/audit.ts, `crawl_refused` on the v1 RefusalTrigger list, because the pin test requires the v1 and v2 lists to match.
   - In packages/types/src/v2/change.ts, `check_id` stays nullable, and the optional fields `source`, `about_host`, `evidence`, `before`, `after`, `incident_id` and `look_id` stay accepted.
   - In packages/types/src/v2/entities.ts, the entity notes for those change fields, if the generated contract lists them.
     Do not restore the screen readers that hide a Technical SEO letter for `crawl_refused`. The accepted shapes stay optional, so records stored before #632 still read.
3. Confirm a stored Technical SEO object whose refusal reasons include `crawl_refused` parses, and one without that reason still parses. Confirm a change row with `check_id` null, one with each of the four new subjects, and one with the new optional fields each parse, and a change row with an unknown key is still rejected.
4. Regenerate any generated spec that the kept schema affects.
5. Ship that revert through the normal merge path, then resync production Inngest and confirm the function list.
6. Do not remove `crawl_refused` or the new change fields from stored rows unless that removal is chosen on its own. It changes stored data.
