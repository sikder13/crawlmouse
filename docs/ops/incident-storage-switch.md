# The incident storage switch

`V2_INCIDENT_ALERTS` (issue #662) turns on the storing of incidents and of who was told about them. It
is unset by default, and it works only together with `V2_MONITORING_ENGINE`.

| `V2_MONITORING_ENGINE` | `V2_INCIDENT_ALERTS` | Incidents are on for |
| ---------------------- | -------------------- | -------------------- |
| `1`                    | `1`                  | every account        |
| `1`                    | `preview`            | the preview accounts |
| `preview`              | `1` or `preview`     | the preview accounts |
| unset or another value | anything             | nobody               |
| anything               | unset or another     | nobody               |

Whitespace around a value is ignored. A preview account has an active seat held by a user id listed in
`V2_SPRINT_PREVIEW_USERS`. List user ids only: with an email address in the list the seat read fails,
so each call throws while a switch is at `preview`, and nothing is stored. The code is `incidentSwitches`
(`apps/web/lib/v2/sprint-flags.ts`) and `incidentsOn` (`apps/web/lib/v2/monitor/incidents-store.ts`).

## Before it is turned on

The tables come from migrations `20261229000001_ticket_0b_shared_record.sql` and
`20261229000004_sprint_incidents_and_delivery.sql` (#638). With the switch on and the tables missing,
each call to the store throws.

One change to those migrations is needed first. `incidents.acknowledged_by` and `accepted_by` are set
null when their seat is deleted, and `incidents_ack_pair` and `incidents_accept_pair` refuse a time with
no seat. So once a seat has acknowledged or accepted an incident, deleting the seat, or the account it
is on, fails with 23514. The two checks should ask only that a seat has its time:

```sql
constraint incidents_ack_pair check (acknowledged_by is null or acknowledged_at is not null),
constraint incidents_accept_pair check (accepted_by is null or accepted_at is not null)
```

The store writes both together either way, and reads a row whose seat is gone.

Three callers use the store, in `apps/web/lib/v2/monitor/`: the incident engine
(`incident-functions.ts`, #678), the incident delivery (`incident-delivery.ts`, #697) and the weekly
digest (`digest-functions.ts`, #698). With both switches on, the functions of `inngest/incidents.ts` run
them ([`incident-wiring.md`](incident-wiring.md), #703). The delivery sends nothing until
`INCIDENT_PAGE_READY` in its file is true, which waits for the incident page its links open. Until then
the old alerts are sent as before.

## The daily cap

A site has at most three urgent incidents sent per UTC day, counted by the day each one opened. An
incident takes a place by storing its first delivery row under an id made from the site, the day and
the number of the place, so the primary key allows one incident per place. A place is not given back
when its message fails. An incident that finds no place has its deliveries stored `suppressed` with
`daily_cap`. Do not delete delivery rows of the current day: that frees their places.

## The weekly digest

One email per recipient covers all of the account's sites. Each site it lists has its own row in
`incident_deliveries`, with `incident_id` null, and the rows of one email share its status, time and
provider id. So the `digest` rows count the sites people were told about, and not the emails.

A digest row left `pending` with an attempt counted is the exception to "Turning it off" below: a
repeated run for the same week asks the mail ledger (`email_sends`) whether that email went, and
settles the row by its answer. A row that is `failed` with `not_in_digest` names a site whose incident
was stored after that week's email had gone.

## Turning it off

Unset `V2_INCIDENT_ALERTS` and redeploy. The store then writes nothing and its reads answer no
incident and no delivery. The stored rows stay, and are read again when the switch is back on.

A delivery whose try was under way when the switch went off stays `pending` with its attempt counted.
It is not tried again, because the message may have gone out. The same is true of a try whose process
died. To list them:

```sql
select id, message_kind, channel, attempts, updated_at from public.incident_deliveries
 where status = 'pending' and attempts > 0 order by updated_at;
```

## Incidents and events

An incident is its own record in `public.incidents`. Opening, acknowledging, accepting, recovering and
superseding one write no row of `public.changes`: `recordEvent` writes what a look found, and has
no event for an incident's own steps. The change that caused an incident is already there, written by
the look that found it.

The two are not linked yet. `changes.incident_id` exists in the migration, and `recordEvent` has no
field for it. Until it has one, a reader puts incidents and events side by side by site and time.

## Reading

`incidentStore(...).incidents()` lists an account's incidents, newest first, and never looks at their
deliveries. An urgent incident over the daily cap, whose deliveries are `suppressed` with `daily_cap`,
is listed like any other. It applies no plan history limit, unlike `readEvents`. A caller that shows
incidents to a scoped seat passes `siteIds`, the sites that seat may see.
