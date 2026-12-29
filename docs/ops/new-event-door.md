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

## What an event says it rests on

`recordEvent` writes three `jsonb` fields, in the shapes `packages/types/src/v2/change.ts` reads:

- `evidence`: an object with `class` (`declared`, `simulated` or `observed`) and `pointer`, the file,
  page or template it was read from, 1 to 500 bytes;
- `before` and `after`: the lines that differ, as they were and as they are now, at most 50 of 500
  bytes each.

| Change                        | `class`     | `pointer`                         | `before` and `after`                      |
| ----------------------------- | ----------- | --------------------------------- | ----------------------------------------- |
| robots.txt, hourly or manual  | `declared`  | `/robots.txt`                     | the rules removed, and the rules added    |
| A watched page                | `simulated` | the page's path                   | a line per field that differed            |
| The daily look's crawler test | `simulated` | the page templates the test moved | a line per template: the outcome or words |

Each of the three may be null. A database that has stored one of them is not safe to read with older
code: see `docs/ops/rollback-checkpoint-pre-648.md`.

## A manual look

`changes.source` has no value for a manual look. Its changes are written with no source; `look_id`
leads to the look, whose kind says it was manual. `eventHowSeen`
(`apps/web/lib/v2/monitor/event-how-seen.ts`) says how an event was seen: the label `howSeen` gives its
source or, when it has no source, "You pressed Check now" if its look is a manual one. When it answers
null, "How it was seen" is left out.

A manual look compares robots.txt with the last hourly read and does not store what it read. A change it
finds is therefore found again by the next hourly read.

## One robots.txt event per transition per UTC day

A robots.txt event's id is made from the site, the crawler, the hash of the old text, the hash of the new
text and the UTC date it was detected on (issue #657). Two looks that see the same transition on one UTC
day record one event, under the look that recorded it first; the other look still ends as `changed`. The
change back is another transition, and so another event, as is the same transition on another UTC date.
A transition that happens, is undone and happens again within one UTC day has the same key both times, so
its second time is not recorded.
