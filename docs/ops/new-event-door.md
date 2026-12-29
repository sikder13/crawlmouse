# The new event door

`public.changes` holds what Crawlmouse found different on a site. New features write to it and read
from it through two functions (issue #641):

- `recordEvent` (`apps/web/lib/v2/record/record-event.ts`) writes one change a monitoring look found.
  The row names its look (`look_id`) and no check. Recording the same change of the same look again
  writes nothing.
- `readEvents` (`apps/web/lib/v2/record/read-events.ts`) reads a site's changes, newest first, as far
  back as its account's plan allows: 90 days on Pro, 12 months on Agency, a row at exactly the limit
  included. The read policies on the table hold no such limit, so a reader that goes around
  `readEvents` does not have it.

`readDeliveries`, which says who was told of an event, comes with the incident engine (piece 1b).

## What still uses the old way

The writers and readers of `changes` that were there before this door stay as they are until launch.
**After launch they move to the new door.** They are:

- the writer of a check's own changes, `apps/web/lib/v2/pipeline/persist.ts`;
- `record_alert_delivery`, the database function that sets `changes.notified`;
- the pages, alerts, weekly summary and client reports that select from `changes` themselves.

Until then, add no new direct writer or reader. `apps/web/lib/v2/pipeline/persist.test.ts` lists the
files that may write the table and fails on any other; no test covers new readers.

## Fields the door does not write yet

`evidence`, `before` and `after` are stored as `jsonb` (`before` and `after` as arrays of strings,
`evidence` as an object), while `packages/types/src/v2/change.ts` reads all three as strings. A row
holding the stored shape would fail to parse in the pages that read a site's changes, so `recordEvent`
leaves the three empty until the type and the table agree.

`changes.source` has no value for a manual look. Its changes are written with no source; `look_id`
leads to the look, whose kind says it was manual.
