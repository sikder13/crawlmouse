# Deploy hooks for kept sites

A Pro or Agency account can have a deploy of one of its sites ask for a look at that site (issue #763).
The settings are `apps/web/app/api/sites/[id]/deploy-hook/route.ts`. The address a deploy posts to is
`apps/web/app/api/hooks/deploy/[hook]/route.ts`, which also serves staging sites. A staging site's hook
is signed with `DEPLOY_HOOK_SECRET`, is not stored, queues a check, and does not ask the switch below.

## The switches

| Switch                         | What it does here                                                         |
| ------------------------------ | ------------------------------------------------------------------------- |
| `V2_WEBHOOKS_AND_DEPLOY_HOOKS` | unset: the settings route answers 404, and a kept site's address does too |
| `V2_MONITORING_ENGINE`         | unset: a call answers 503 `unavailable`, since no look would be made      |

Both read `preview` as on for the users whose ids are in `V2_SPRINT_PREVIEW_USERS`. The look's function,
`crawlmouse.look.deploy`, is registered while neither is off, with `V2_PIPELINE=1` and
`V2_CHECKS_PUBLIC=1`. Resync Inngest after a change.

## A call

`POST /api/hooks/deploy/<site id>.<token>`, with or without a JSON body. The one field read is
`deploy_ref`, the deploy's name: 1 to 200 characters. Anything else there is ignored.

| Answer                       | When                                                                     |
| ---------------------------- | ------------------------------------------------------------------------ |
| 202 `{ "lookAt": "<time>" }` | a look is asked for, two minutes after the call                          |
| 402 `upgrade_required`       | the account's plan has no deploy hooks                                   |
| 404 `not_found`              | no such hook, or it was deleted or rotated, or its site is removed       |
| 409 `site_paused`            | the site is paused                                                       |
| 429 `rate_limited`           | over 60 calls for the site, or 60 failed calls from the address, an hour |
| 503 `paused`, `unavailable`  | crawling is paused, or the look cannot be made or asked for now          |

A repeat with the `deploy_ref` the hook last heard, within ten minutes, is the same deploy: it is
answered with the first call's time and adds no look. Calls without a `deploy_ref` are one deploy until
the look starts, two minutes after the first.

The look reads robots.txt and the site's watched pages, as "Check now" does, and is stored in `looks`
as `deploy_look`. It starts no audit.
