# The stranger-to-paid funnel (A-2)

The client-side events of the funnel from a first visit to a paid plan, and the PostHog funnel
insight that reads them. The property schema of each event is its row in
`apps/web/lib/analytics-registry.ts`, printed in `docs/analytics/events.md`
(`pnpm ops:posthog:docs` writes it).

The insight below is a definition for the owner to create in PostHog (project "Crawlmouse"). This
change does not create or edit a PostHog object; the insights and dashboards that exist are in
`docs/analytics/posthog.md`.

## Funnel insight: "[cm] Stranger to paid"

Type: funnel, ordered, conversion window 14 days, counted by person. Filter: `app_env = production`,
and `internal` is not set.

| Step | Event                  | Sent by | Filter               | What it means                           |
| ---- | ---------------------- | ------- | -------------------- | --------------------------------------- |
| 1    | `$pageview`            | browser | `$pathname = /`      | A visitor lands on the home page        |
| 2    | `check_started`        | server  | `trigger = manual`   | They start a check                      |
| 3    | `check_finished`       | server  | `status = completed` | The check finishes                      |
| 4    | `result_viewed`        | browser | none                 | They open the result                    |
| 5    | `keep_clicked`         | browser | none                 | They ask to keep it (the sign-up email) |
| 6    | `account_created`      | browser | none                 | Their first confirmed login             |
| 7    | `upgrade_clicked`      | browser | none                 | They press an upgrade link or button    |
| 8    | `subscription_started` | server  | none                 | They pay                                |

Breakdowns worth keeping beside it: step 4 by `grade` and `is_first_check`; step 7 by `trigger` and
`surface`.

`check_started`, `check_finished`, `report_viewed`, `trial_started` (the trial routes) and
`subscription_started` are server events. The browser does not send a copy of them; the test
`sends no server event a second time from the browser` in
`apps/web/lib/analytics-registry.test.ts` fails when a source file sends one through `track()`:

```bash
pnpm --filter @crawlmouse/web exec vitest run lib/analytics-registry.test.ts
```

## The events A-2 adds or changes

| Event                  | When                                                                                                                           | Properties                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `result_viewed`        | The overview of a finished check is opened                                                                                     | `variant`, `check_ref`, `grade`, `is_first_check`                  |
| `finding_expanded`     | A row of "Everything we checked" is opened                                                                                     | `finding_type`, `severity`, `surface` (`seo` or `ai`), `check_ref` |
| `upgrade_prompt_shown` | An upsell is drawn: the result's Pro panel or competitor card, a locked fix's packet, a section's Pro fixes, a v1 paywall card | `trigger`, `surface`, `plan`                                       |
| `upgrade_clicked`      | An upgrade link or button is pressed                                                                                           | `trigger`, `surface`, `return_to`                                  |
| `cta_clicked`          | A tracked call to action: the header nav, Start free, the home and pricing plan links, the agencies trial button               | `cta_id`, `location`, `destination`                                |
| `login_link_requested` | The log-in or sign-up form is submitted                                                                                        | `from_page` (`login` or `signup`), `is_returning`                  |
| `keep_clicked`         | The Keep form is submitted                                                                                                     | `from`, `check_ref`                                                |
| `fix_copied`           | A fix's prompt or packet is copied                                                                                             | `type`, `fix_id`, `surface`                                        |

What the properties hold:

- `check_ref` names a check without its id (`checkRef`, `apps/web/lib/v2/pipeline/public.ts`).
- `grade` is the letter the result's headline names, AI readability; null when it is withheld.
- `is_first_check` is true when the check has no `previous_check_id`.
- `return_to` and `destination` are written by `sanitiseUrl`: a path segment that could name
  something is `~` (`/audit/~/overview`), the query keeps `utm_*` and `ref`, and the fragment is
  dropped. A mail link's destination is `mailto`; an in-page anchor (`#keep`) is kept as written.
- `is_returning` is true when PostHog has identified this browser before (a sign-in on an earlier
  visit).
- `fix_copied` is sent beside `action_packet_copied` and `ai_packet_copied` for one release.
- The properties are built from the values listed here, with no email address, name or check id.
  `components/analytics/funnel-events.dom.test.tsx` and journey 8 check the sent payloads for the
  address and the check id.

## Why `keep_clicked` did not arrive

`KeepBar` sent `keep_clicked` through `track()`, which handed it to posthog-js's batch queue. The
form then waited for the person check (Turnstile) and the sign-in link request, and on success left
the page with `window.location.assign('/check-email…')`. The queued event then depended on the
SDK's unload flush (`pagehide`, sent as a beacon). The component is mounted on the v2 result, section,
fix and map pages inside `AuditPageProvider`, so `page` is set, and `keep_clicked` is in
`FUNNEL_EVENTS`, so the sampler keeps it; neither was the gap.

`keep_clicked` is now sent with `{ instant: true }`: posthog-js's `send_instantly` with the
`sendBeacon` transport, at the moment of the submit, before the person check starts. The other
events sent just before the page is left (`upgrade_clicked`, `cta_clicked`,
`login_link_requested`) are sent the same way.

## Consent and blocked browsers

The events in the table above are sent through `track()` in `apps/web/lib/analytics.ts`, which calls
`posthog.capture`. PostHog is started only when `analyticsMayStart` allows it
(`apps/web/instrumentation-client.ts`), a denied visitor is opted out, and posthog-js drops a browser
it takes for a bot. A-2 changes none of that.

## Checks

```bash
pnpm --filter @crawlmouse/web exec vitest run components/analytics lib/analytics.test.ts lib/analytics-registry.test.ts lib/analytics-sampling.test.ts "app/audit/[id]/_lib/result-viewed.test.ts"
bash tests/e2e/run.sh 8-data   # journey 8, section 6: the funnel in the harness capture
```
