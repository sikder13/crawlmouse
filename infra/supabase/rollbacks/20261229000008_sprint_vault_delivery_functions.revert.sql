-- Rollback for 20261229000008_sprint_vault_delivery_functions.
-- Drops only the functions added by that migration. Destinations, routes and their Vault secrets
-- stay as they are, and the existing delete triggers still remove the secrets with their rows.
-- Turn off the webhook sender and client routing writes before applying this rollback.

set local lock_timeout = '5s';

drop function if exists public.read_client_slack_for_sending(uuid, uuid);
drop function if exists public.save_client_alert_route(uuid, uuid, text, text, text, boolean, boolean, text, text[], uuid, boolean, uuid);
drop function if exists public.read_webhook_destination_for_sending(uuid, uuid, uuid);
drop function if exists public.rotate_webhook_signing_secret(uuid, uuid, text);
drop function if exists public.save_webhook_destination(uuid, uuid, text, text, text, boolean, text, boolean, uuid);
drop function if exists public.delivery_webhook_url_host(text);

notify pgrst, 'reload schema';
