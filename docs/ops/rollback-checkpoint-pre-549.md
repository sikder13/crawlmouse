# Rollback note: #549 and checkpoint-pre-549

Written 27 Dec 2026, about 7:40 PM ET.

#549 merged to main as 6bf75eb6daefdbff8555512697c889c04ce3a233 at 7:27 PM ET.
checkpoint-pre-549 points at 61d0feed6262e78da42c6152582ec474ce6420a4, the commit before that merge.

## Catch

Audits stored after #549 carry a new optional field, coverage.indexing, inside the existing checks.coverage JSON.
The code at checkpoint-pre-549 reads coverage with a strict object. It rejects a key it does not know.
So checkpoint-pre-549 is not a safe plain rollback once any audit has been stored with coverage.indexing.
A plain rollback to that commit, including a Vercel Instant Rollback to the deployment of 61d0feed, would make those stored checks fail to read.

## Stored yet?

Checked production at about 7:39 PM ET, read only.
checks: 151 rows, 0 with coverage.indexing. Latest finished_at is 27 Dec 2026 12:46 PM ET. None finished since the merge.
audits: 159 rows, 0 with coverage.indexing.
No audit had been stored with the field yet at that check. Until the first one is stored, a plain rollback to checkpoint-pre-549 would still be readable. After that first store, it would not.

## Safe procedure, once any audit stores coverage.indexing

Do not roll production back to the deployment of checkpoint-pre-549.

1. Revert the merge on main, keeping the first parent:
   git revert -m 1 6bf75eb6daefdbff8555512697c889c04ce3a233
2. Before that revert is deployed, put back only the schema that lets older code read the new field, in packages/types/src/v2/check.ts:
   - export const MAX_INDEXING_URLS = 10;
   - const IndexingUrlsSchema = z.strictObject({ count: CountSchema, urls: z.array(HttpUrlSchema).max(MAX_INDEXING_URLS) });
   - the optional indexing property on CoverageSchema:
     indexing: z.strictObject({ sitemap_urls: CountSchema, sitemap_disallowed: IndexingUrlsSchema, noindex_read: CountSchema, noindex_listed: IndexingUrlsSchema }).optional(),
     Do not restore the Structure table or the indexing builder. The field stays optional, so checks stored before #549 still read.
3. Confirm CheckSchema accepts a stored check whose coverage contains indexing, and a stored check whose coverage does not.
4. Ship that revert through the normal merge path, then resync production Inngest and confirm the function list.
5. Do not remove indexing from stored rows unless that removal is chosen on its own. The pull request named that as the other way, and it changes stored data.
