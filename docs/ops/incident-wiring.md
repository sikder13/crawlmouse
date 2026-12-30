# The incident wiring

How a look or a check becomes an incident, a message and a line in the weekly digest, and how the old
alerts stand aside for it (issue #703). The table of switch values, the daily cap and the stored rows
are in [`incident-storage-switch.md`](incident-storage-switch.md).

## The switches

The wiring is on for an account only when `V2_MONITORING_ENGINE` and `V2_INCIDENT_ALERTS` are both on
for it. Both are unset by default, and neither alone turns anything here on.

- **Registration.** With either switch off, the Inngest function list is what it was. With both at `1` or
  `preview`, and `V2_PIPELINE` and `V2_CHECKS_PUBLIC` at `1`, five functions are added at the end of the
  list. A change of a switch needs a deploy and an Inngest sync. The counts per go-live step are in
  [`inngest-budget.md`](inngest-budget.md).
- **At run time.** Each step asks both switches for the account again, on entry and before each write
  or send. In preview the functions are registered for everyone and work for the preview accounts.
- **The state route.** `POST /api/incidents/[id]/state` asks the same switches through
  `incident-state-switch.ts`. In preview it also asks that the signed-in user is one of the listed ones.

There is a third condition, in code: `INCIDENT_PAGE_READY` in
`apps/web/lib/v2/monitor/incident-delivery.ts`. It is `false`.

## While the incident page is not ready

The incident mails link to `/alerts/<id>`, `/alerts/<id>?confirm=acknowledge` and
`/alerts/<id>?confirm=intended`. With both switches on for the reader the page opens the stored incident
(issue #717), and the confirmation a `confirm` link asks for is connected (issue #721). The page lists
the incident's messages from `incident_deliveries`, read with the reader's own session, among its own
times (issue #726). The incidents tab of `/alerts` lists the stored incidents the same way, for the live
sites of the account that the reader's seat covers (issue #740), and its Sent log lists the messages
stored for those sites, digests and tests included (issue #747). Its Rules tab shows the stored alert
rules and who they reach, and adds no default rule (issue #757). While both switches are on and `INCIDENT_PAGE_READY` is `false`:

- incidents are stored, confirmed and recovered;
- no urgent or recovery message of an incident is sent, on any channel, and no delivery row is written;
- the old alerts and recovery notices are sent in full, as with the switches off, so nobody is left
  without an alert;
- the weekly digest is sent. It links to sites and changes and to no incident. A digest that did link
  to an incident would be held too.

`INCIDENT_PAGE_READY` remains `false` until the page is on staging and a real incident from a real email
has been opened there. An incident that opened before that is not sent afterwards by itself: its
delivery event has already been handled.

## The functions and their events

| Function                          | Runs on                                                    | Does                                                        |
| --------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| `crawlmouse.incident.evaluate`    | `check.finished`, and `inngest/function.finished` of looks | stores what opened and what recovered                       |
| `crawlmouse.incident.confirm`     | `incident.confirm.requested`                               | reads an urgent condition again, two minutes later          |
| `crawlmouse.incident.deliver`     | `incident.delivery.requested`                              | sends the urgent or recovery message, and retries it        |
| `crawlmouse.incident.digest-tick` | 3 minutes past each hour                                   | asks for an account’s digest once its Friday 09:00 has come |
| `crawlmouse.incident.digest-send` | `incident.digest.requested`                                | sends one account's digest, with four retries               |

- **`check.finished`** is the pipeline's own event.
- **`inngest/function.finished`** is Inngest's own event at the end of a function. The looks send no
  event when they end, so the evaluation listens for the ends of `crawlmouse.look.robots-read`,
  `crawlmouse.look.pages` and `crawlmouse.sentinel.watch`. It reads the site and the look from
  `data.event`, the event that started the look.
- **`incident.confirm.requested`** holds the sighting, which is stored nowhere else until the second
  read agrees.
- **`incident.delivery.requested`** holds `accountId`, `incidentId` and `source`, the `changes.source`
  behind the incident. It names no address. Its id is made from the incident and its state, and a
  delivery reads what is stored, so an event sent twice sends nobody twice. A failed message is tried
  again at the time the delivery gives (`again`).
- **`incident.digest.requested`** names the account and the Friday. The digest tries its own failed rows
  again.

Outgoing webhooks are not part of this (#671).

### Check on the first staging sync

`data.event` on `inngest/function.finished` is not in the SDK's types, and no test here can show what
Inngest really sends. After the first sync with both switches on, look at one run of
`crawlmouse.incident.evaluate` that followed a look. If it failed with "names no siteId", looks are not
being evaluated. Checks still are.

### A manual look with no watched pages

"Check now" on a site that has no watched pages ends in the route, with no Inngest function, so nothing
evaluates it at once. A robots.txt block it finds is picked up after the next hourly read.

## The guard on the old alerts

`deliverAlert` (`apps/web/lib/v2/monitor/alerts.ts`) asks at the start of each channel step which of the
check's changes the incident engine has a cause for, for that site.

- Those changes are taken out of the email and the Slack message. What the engine does not record, such
  as `new_orphans`, stays.
- A rule with nothing left is recorded through `record_alert_delivery` as `suppressed`, `engine_on`. If
  every rule is, nothing is sent on the channel.
- Recovery notices go through the same guard. The recovery of a fix is taken out only when its return
  made an incident.
- The answer comes from the check's stored rows, so it does not depend on whether the evaluation has run
  yet, and a retry gives the same one. If it cannot be read, the step fails and is retried, and nothing
  is sent on a guess.
- With the wiring off for the account, or the incident page not ready, no change is taken out.

To list what was left to the incidents:

```sql
select check_id, channel, rule_id, change_ids from public.alert_events
 where status = 'suppressed' and reason = 'engine_on' order by sent_at desc;
```

## Incidents over the daily cap

The fourth and later urgent incidents of a site's UTC day are stored like any other, and their urgent
deliveries are `suppressed` with `daily_cap`. The incident list (`incidentStore(...).incidents()`) and
the Timeline (`readEvents`) do not look at deliveries, so both still have them.

## After launch

New code writes events only through `recordEvent` (`apps/web/lib/v2/record/record-event.ts`), and reads
them only through `readEvents` (`read-events.ts`) and `readDeliveries` (`read-deliveries.ts`).
The older code moves to them after launch, in its own pull requests:

- the writers that insert into `public.changes` themselves move to `recordEvent`;
- the readers that select from `public.changes` themselves move to `readEvents`;
- the readers of who was told move from `alert_events` to `readDeliveries`, which reads
  `incident_deliveries`.

Until then both kinds run side by side on the same tables. The old alerts and this guard are removed
only after that, when the incidents cover what the alert rules cover today.

## Turning it off

Unset `V2_INCIDENT_ALERTS`, deploy and sync. The old alerts are sent in full from the next check on. A
run that was waiting sends and stores nothing more: each step asks the switches first. "Turning it off" in [`incident-storage-switch.md`](incident-storage-switch.md) says what
happens to the rows.
