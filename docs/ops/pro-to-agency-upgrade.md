# The Pro to Agency upgrade

`V2_PRO_TO_AGENCY_UPGRADE` lets the owner of an account that pays for Pro move that account's own
subscription to Agency, monthly or yearly, at any time in the billing period. It is off unless set.

| Value     | The upgrade is offered to              |
| --------- | -------------------------------------- |
| `1`       | every owner who pays for Pro           |
| `preview` | the users in `V2_SPRINT_PREVIEW_USERS` |
| any other | nobody; the pages are as they were     |

It also needs `V2_BILLING=1`, `V2_AGENCY_SALES=1` and `V2_CHECKS_PUBLIC=1`. Pricing offers it while
`V2_BILLING_ONLY_USER` is unset; Plan & billing offers it to that user when it is set.

Pricing's Agency card and Settings › Plan post to `/api/billing/upgrade`, which sends the owner to
Stripe's page for that one change (`apps/web/lib/billing/upgrade-v2.ts`). Our code does not write to
the subscription. The account moves to Agency when the webhook applies
`customer.subscription.updated`.

| From        | To             | Renewal date       | Unused Pro time                                                       |
| ----------- | -------------- | ------------------ | --------------------------------------------------------------------- |
| Pro monthly | Agency monthly | kept               | credited; the difference is charged now                               |
| Pro monthly | Agency yearly  | a year from today  | credited against the yearly price                                     |
| Pro yearly  | Agency yearly  | kept               | credited; the difference is charged now                               |
| Pro yearly  | Agency monthly | a month from today | credited; what is left stays on the Stripe balance for later invoices |

Not offered on a trial, while a payment is open, or while the plan is set to end. The plan page says
what to do first in the last two.

## Before it is turned on

- The Stripe webhook endpoint for the environment receives `customer.subscription.updated`.
- The first upgrade creates two portal configurations in Stripe, with the metadata `crawlmouse_key`
  `portal_pro_to_agency` and `portal_pro_to_agency_new_period`. The key in use must be able to read
  prices and to write portal configurations and sessions.
- The one `Manage billing` opens (`portal_v2_billing`) is not changed, and still refuses a plan change.

## Test on staging

Set the switch to `preview` with your user id in `V2_SPRINT_PREVIEW_USERS`, in Stripe test mode. Use a
fresh user for each row, buy Pro with card `4242 4242 4242 4242`, and add two sites. To upgrade later in
a period than the same day, put the customer on a Stripe test clock.

| Case                                                        | Expect                                                                                                          |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Each of the four moves above                                | the amount on Stripe's page and the renewal date match the table                                                |
| Pro yearly to Agency monthly                                | the customer's balance in Stripe holds the credit left over                                                     |
| Leave Stripe's page by its back link                        | "You left without confirming the upgrade. Nothing changed.", still Pro                                          |
| Card `4000 0000 0000 0341` as the default, then confirm     | Stripe asks for another card; read the subscription's status and invoice in Stripe, and what the plan page says |
| Card `4000 0027 6000 3184` as the default, then confirm     | the bank's confirmation is asked for, then Agency                                                               |
| Press the button twice, and confirm in both tabs            | one change, one invoice for it                                                                                  |
| Cancel Pro in the billing portal, then open Settings › Plan | the plan page says when Pro ends, and offers Keep Pro; after it, the upgrade is offered                         |

After each upgrade: one subscription on the customer, one invoice for the change, `accounts.state` is
`agency` with 5 seats and 25 sites, and both sites are still there on their schedules. Then open
`/agency-trial`: it says the account has Agency and offers no trial. Before the
upgrade, with the switch on, the same page sends an owner who pays for Pro to Plan & billing instead.

## Turning it off

Unset the switch. The buttons go and the route answers 404. Accounts already on Agency stay on it. A
Stripe page opened before that can still be confirmed, and the webhook still applies it.
