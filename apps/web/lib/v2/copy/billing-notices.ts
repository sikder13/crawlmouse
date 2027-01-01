/**
 * What Settings › Plan says after a billing form was refused (`refuseBilling`,
 * lib/billing/refusal-page.ts) or a cancellation was withdrawn. Each names what did not happen.
 */
export const BILLING_NOTICES = {
  plan_held: 'This account has that plan already. Nothing was charged.',
  subscription_open:
    'This account still has a subscription, so a second one was not started. Open the billing portal to pay an open invoice or change the card.',
  billing_unavailable: 'Billing is not available right now. Nothing was changed. Try again later.',
  billing_not_open: 'Paid plans are not open yet. Nothing was charged.',
  agency_not_open: 'The Agency plan is not open yet. Nothing was charged.',
  no_customer: 'There is no billing to manage yet: this account has not paid for a plan.',
  no_subscription: 'This account has no running plan to change. Nothing was changed.',
  trial_refused: 'This account cannot start that trial. Nothing was charged.',
  invalid: 'The request could not be read. Nothing was changed. Try again from this page.',
} as const;

export type BillingNoticeCode = keyof typeof BILLING_NOTICES;

/** Back from Keep, by whether the page shows the plan as set to end still. */
export const KEPT = {
  applied: 'Your plan is kept and renews as before.',
  waiting: 'Your plan is kept. It shows here within a minute; reload the page to see it.',
} as const;

/** The plan page's lines for a plan that is not simply running. */
export const PLAN_STATE_COPY = {
  keep: (plan: string) => `Keep ${plan}`,
  keepNote: 'The plan then renews as before. Nothing is charged today.',
  keepTrialNote: 'The trial then runs on, and your card is charged when it ends.',
  settle: 'Open the billing portal',
  settleUnpaid:
    'Your last payment did not go through. Update your card and pay the open invoice, and your plan comes back.',
  settleOther:
    'This account still has a subscription. Manage it in the billing portal before you choose a plan.',
  /** Agency to Pro, arranged by a person until it has a control of its own. */
  toPro: {
    before: 'To move to Pro, email',
    after: 'The change is made for you and starts when the period you paid for ends.',
  },
  /**
   * One line on the account's first page, to its owner and to every other seat, which has no way to
   * the billing pages. `on` is the day a cancelled plan stops, or null where it is not known.
   */
  ending: (plan: string, on: string | null, owner: boolean) =>
    `${plan} is cancelled and stops ${on === null ? 'when the paid period ends' : `on ${on}`}. ${owner ? 'You' : 'The owner'} can keep it until then.`,
  payFailed: (plan: string, price: string, until: string, owner: boolean) =>
    `Your ${plan} payment of ${price} did not go through. ${plan} stays on until ${until}. ${owner ? 'Update the card' : 'The owner can update the card'} before then to keep it.`,
  /** Each line's link to Plan & billing, named for what is done there. */
  toKeep: 'Keep your plan',
  toCard: 'Update your card',
} as const;
