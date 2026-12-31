# Incident webhooks

An incident's urgent and recovery messages can go to a webhook as well as to email and Slack (issue
#754). The sender is `apps/web/lib/v2/monitor/incident-webhook.ts`. Who is told, the ledger and the
retry times belong to `incident-delivery.ts` beside it.

## The switches

A webhook is sent for an account when all of these hold:

- `V2_MONITORING_ENGINE` and `V2_INCIDENT_ALERTS` are on for it
  ([`incident-storage-switch.md`](incident-storage-switch.md));
- `V2_WEBHOOKS_AND_DEPLOY_HOOKS` is on for it: `1` for every account, or `preview` for an account with an
  active seat held by a user id in `V2_SPRINT_PREVIEW_USERS`;
- `INCIDENT_PAGE_READY` in `incident-delivery.ts` is true. It is, so the switches above control sending.

The switches are unset by default. With only the webhook switch off, email and Slack go out as before and
the webhook's row is stored `suppressed`, `webhook_switch_off`. That message is not sent later. A preview
list that cannot be read counts as off.

## Which webhook

| Plan   | The webhook                                                                                   |
| ------ | --------------------------------------------------------------------------------------------- |
| Free   | none, even if a row is left from a paid plan                                                  |
| Pro    | the account's own: its `webhook_destinations` row with `site_id` null and `enabled` true      |
| Agency | the one its client's route links, or the account's own when the route has no Slack or webhook |

The account's own webhook, on Pro and on Agency, is told when at least one alert rule that is on for the
site names a channel. A rule can name `email` and `slack` and not a webhook, so saving a webhook that is on
is enough. With every rule off for the site it is told nothing. On Pro it is told as well as email and Slack, which follow the
channels the rules name. A webhook bound to one site is not used on Pro, and no client route is read.

The Agency routing is that of `client-routing-delivery.ts`. A route's own Slack or webhook takes the place
of the account's channels. Without one, the account's own are used.

A webhook that is not sent is not replaced by another channel. A recovery goes to a webhook with a `sent`
row for the incident. It is not sent if that webhook is saved with `include_recovery` off. Everyone else
who was told of the opening still gets the recovery.

If a Pro account's webhook row cannot be read when an incident opens, email and Slack are sent and the
delivery then fails, so that it is called again for the webhook. It fails in the same way when the webhook
is the only destination. At a recovery the webhook's row is stored `failed`, `destination_unreadable`, and
is not repeated.

## A request

A `POST` of JSON over https:

| Field          | Value                                                             |
| -------------- | ----------------------------------------------------------------- |
| `event`        | `opened` or `recovered`                                           |
| `incident_id`  | the incident                                                      |
| `site_id`      | the site                                                          |
| `site_host`    | the site's host                                                   |
| `level`        | `urgent`                                                          |
| `description`  | what changed, with `&`, `<` and `>` as `&amp;`, `&lt;` and `&gt;` |
| `opened_at`    | ISO 8601, UTC                                                     |
| `recovered_at` | ISO 8601, UTC; null for `opened`                                  |

| Header                   | Value                                              |
| ------------------------ | -------------------------------------------------- |
| `X-Crawlmouse-Timestamp` | when this attempt was signed, in Unix seconds      |
| `X-Crawlmouse-Signature` | `v1=` and an HMAC-SHA256 in lower-case hex         |
| `X-Crawlmouse-Delivery`  | the id of the ledger row, the same on each attempt |

The HMAC is of the timestamp, a period and the body's exact bytes, keyed by the whole signing secret.
A receiver compares it in constant time, refuses a timestamp more than five minutes from its own clock,
and ignores a delivery id it has handled. `verifyWebhook` in `webhook-sign.ts` is that check.

## An attempt

1. The webhook switch is read again.
2. `read_webhook_destination_for_sending` is called with the account, the site and the destination's id.
   The answer is refused unless it is of that account, of that site or account-wide, and the destination
   whose hash is in the row.
3. `checkWebhookUrl` checks the URL. Each address its name resolves to must be public, and the connection
   goes to an address from that same lookup.
4. The request has ten seconds in all. A redirect is not followed.

## Retries and the ledger

An attempt is repeated only after an answer of 429 or 5xx: 3, 10, 30 and 60 minutes after the attempt
before, five attempts at most. `crawlmouse.incident.deliver` waits for the time in `next_retry_at`.

| Result                                    | `status`     | `reason`                                            |
| ----------------------------------------- | ------------ | --------------------------------------------------- |
| 2xx                                       | `sent`       | none; `http_status` is the answer's                 |
| 429 or 5xx                                | `failed`     | `http_error`, with `next_retry_at` until the fifth  |
| another 4xx                               | `failed`     | `http_error`                                        |
| 3xx                                       | `failed`     | `redirect`                                          |
| no answer                                 | `failed`     | `timeout`, `network` or `tls_failed`                |
| the address is refused                    | `failed`     | `url_refused`, `address_refused` or `dns_failed`    |
| the destination is gone or another's      | `failed`     | `destination_gone`, `wrong_destination`             |
| the destination or route cannot be read   | `failed`     | `destination_unreadable`, `client_route_unreadable` |
| the webhook switch is off                 | `suppressed` | `webhook_switch_off`                                |
| the webhook is off, or gone at a recovery | `suppressed` | `webhook_off`, `recipient_gone`                     |
| `include_recovery` is off at a recovery   | `suppressed` | `recovery_off`                                      |

If the switch goes off after an attempt was counted, the row is `failed` with `webhook_switch_off`. If it
goes off while a retry waits, the row stays `failed` with the time it was due, and is not sent.

No URL or signing secret is stored in the ledger, logged or put in an error.
