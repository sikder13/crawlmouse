# Outgoing webhooks

A Pro or Agency account can have Crawlmouse post its messages to an address of its own (issue #659).
The settings are `apps/web/app/api/integrations/webhook/route.ts`, the sender is
`apps/web/lib/v2/monitor/webhook.ts`.

## The switch

`V2_WEBHOOKS_AND_DEPLOY_HOOKS`, read in `apps/web/lib/v2/sprint-flags.ts`:

| Value         | Effect                                                                              |
| ------------- | ----------------------------------------------------------------------------------- |
| unset, others | off: the route answers 404, nothing is sent or retried                              |
| `preview`     | on for the users whose ids are in `V2_SPRINT_PREVIEW_USERS`, and for their accounts |
| `1`           | on for each Pro and Agency account                                                  |

The route also needs `V2_CHECKS_PUBLIC=1`. The retry function, `crawlmouse.webhook.retry`, also needs
`V2_PIPELINE=1`. A change applies on the next deployment. After it, resync Inngest: the switch adds one
function, so the app lists 47 in place of 46. With `V2_MONITORING_ENGINE` set as well it lists 51: that
switch's three, and the deploy look (`docs/ops/site-deploy-hooks.md`).

Turned off while a retry is waiting, that retry ends without sending, and its delivery stays `failed`
with the time it was due. Turning the switch on again does not restart it.

## What must come first: the Vault functions

A webhook's URL and signing secret are in Supabase Vault. Three functions of the migration
`20261229000008_sprint_vault_delivery_functions.sql` (pull request #672) write and read them, for
`service_role` alone. Apply it before turning the switch on. Without it, saving a webhook, rotating its
secret and sending a test answer 503 `webhook_storage_unavailable`; reading and removing still work.

`supabaseWebhookVault` (`apps/web/lib/v2/monitor/webhook-vault.ts`) calls them:

| Function                               | Called to                                                        |
| -------------------------------------- | ---------------------------------------------------------------- |
| `save_webhook_destination`             | create the scope's webhook, or change the one it has             |
| `rotate_webhook_signing_secret`        | replace the signing secret, when a request asks for nothing else |
| `read_webhook_destination_for_sending` | read the URL and secret of one named webhook, for one attempt    |

Their errors, as the route answers them:

| Error                                             | Answer                            |
| ------------------------------------------------- | --------------------------------- |
| `P0002`, not found                                | 404 `not_found`                   |
| `22023`, invalid input                            | 400 `invalid`                     |
| `23514`, the account is not on Pro or Agency      | 402 `upgrade_required`            |
| any other, a missing function or `XX000` included | 503 `webhook_storage_unavailable` |

## Saving

An account has one account-wide webhook, and each site can have one of its own. A `PUT` where there is
none creates it: 201, with `signing_secret`. A `PUT` where there is one changes it: 200, with the same
id. A field left out keeps its stored value. The signing secret changes, and is shown, with
`rotateSecret: true`. A rotation sent with other changes is saved with them in one call.

On Free, `GET`, `PUT` and `POST` answer 402 `upgrade_required`. `DELETE` still works there, so a webhook
kept after a downgrade can be removed. Settings › Integrations shows the account's owner such a webhook, by
its host and last four characters, with Remove alone.

The database function has no way to create without replacing, so two first saves at the same moment can
both bring a secret, and the later one is stored. The answer to a first save therefore reads the secret
back, and leaves out one that is no longer stored. A replacement can still land after that read, or on a
webhook created turned off, which cannot be read back. The later answer then holds the secret in force.

## Checking a message

Each request is a `POST` of JSON with these headers:

| Header                   | Value                                                                |
| ------------------------ | -------------------------------------------------------------------- |
| `X-Crawlmouse-Timestamp` | when this attempt was signed, in Unix seconds                        |
| `X-Crawlmouse-Signature` | `v1=` and an HMAC-SHA256 in lower-case hex                           |
| `X-Crawlmouse-Delivery`  | the delivery's id, the same on each retry; `delivery_id` in the body |

To verify a request:

1. Take the body as the bytes that arrived, before any JSON parsing.
2. Compute HMAC-SHA256 over the timestamp header, a period and those bytes. The key is the whole signing
   secret, `cmwh_` included, as text.
3. Compare it with the signature in constant time.
4. Refuse a timestamp more than five minutes from your clock.
5. Keep the delivery ids you have handled, and ignore one you have seen: a message whose answer was lost
   is sent again.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, headers, rawBody) {
  const timestamp = headers['x-crawlmouse-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const want = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  const got = Buffer.from(headers['x-crawlmouse-signature'].replace(/^v1=/, ''), 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}
```

The body holds `delivery_id`, `message_kind`, `level`, `site_id`, `incident_id` and `created_at`, then
`what_changed`, `where`, `likely_cause`, `next_step` and `what_tested`. A digest holds `incidents`, each
with those five parts, and `more`, how many it left out. In the parts, `&`, `<` and `>` are written
`&amp;`, `&lt;` and `&gt;`, so text from a site makes no mention or link if the message is passed to Slack.

Answer with a 2xx status within ten seconds. Any other answer, a redirect among them, is a failed attempt.
A redirect is not followed. A failed message is tried again after 1 minute, 5 minutes, 30 minutes and 2
hours: five attempts in all. Then the delivery stays `failed`, and the webhook stays on.

## Connecting incident delivery

Only the settings route's test message uses the sender today. To connect it:

1. Ask `webhookTarget(deps, accountId, siteId)` for the site's destination, and give it to `planOpened`,
   `planDigest` or the other planners in `delivery-rules.ts` with the email and Slack ones.
2. Pass each planned `webhook` delivery to `deliverWebhook` with its message, inside an Inngest step. One
   planned for later answers `not_due` with the time to call again.
3. In `webhook-wiring.ts`, have `message` build an incident's or a digest's message again from its stored
   rows. It answers for a test alone now, and a retry with no message ends the delivery.
4. Read the Sent log through `readDeliveries` with `WebhookStore.rowsOf(accountId)`.
