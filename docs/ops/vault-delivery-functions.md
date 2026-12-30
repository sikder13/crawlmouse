# Vault functions for outgoing webhooks and client Slack routes

Migration `20261229000008_sprint_vault_delivery_functions.sql` adds server-only functions.
Only `service_role` can execute the five delivery functions. The sixth function checks a URL and is
callable only by the owner. No Vault grant changes.

| Function                               | Purpose                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `save_webhook_destination`             | Creates or updates the account-wide or per-site webhook and stores its URL and signing secret in Vault. Creating needs both. On update, null keeps the stored value. |
| `rotate_webhook_signing_secret`        | Replaces the signing secret immediately. The previous secret is no longer returned.                                                                                  |
| `read_webhook_destination_for_sending` | Reads an enabled destination for one sending attempt: the enabled site destination, then the account default, or one named destination for a test send.              |
| `save_client_alert_route`              | Creates or updates an Agency client route and stores, keeps, replaces or removes its Slack URL in Vault.                                                             |
| `read_client_slack_for_sending`        | Reads Slack from the enabled site route, then the enabled client route. No row means the sender uses the account default.                                            |

The server derives the account from the verified session or the delivery, checks the user's role,
and checks the destination URL and DNS before saving and before every send. Write functions return
no secret and no Vault id. Reveal a signing secret to the user only in the response where
`created` or `signing_changed` is true, or after a rotation, with caching disabled.

A test send from an account-wide webhook is recorded against a verified site of the same account.

These functions turn on no feature. The existing deletion triggers still remove Vault secrets when
a destination, route, site or account is deleted.

## Rollback

Turn off the webhook settings route, sender and client routing writes first. Then run
`infra/supabase/rollbacks/20261229000008_sprint_vault_delivery_functions.revert.sql` in one
transaction and remove this migration's history row in that transaction. The rollback drops only
the new functions. Destinations, routes and Vault secrets remain, so applying the migration again
restores access to them. Roll this migration back before rolling back `20261229000005` or
`20261229000006`.
