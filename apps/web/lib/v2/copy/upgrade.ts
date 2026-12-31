/**
 * The Pro to Agency upgrade's sentences (V2_PRO_TO_AGENCY_UPGRADE), on Pricing and on Plan & billing.
 * No amount is worked out here: Stripe's page shows what is due before it is confirmed.
 */
import type { Interval } from '../../billing/catalog';
import { usd } from '../../billing/prices';
import type { UpgradeRefusal } from '../../billing/upgrade-refusal';
import { per, priceOf } from './pricing';

const TERMS =
  'Stripe shows what you pay today before you confirm. Time you already paid for on Pro is credited. Your sites and history stay.';

/** What a change of interval does; null where the interval, and so the renewal date, is kept. */
function periodChange(from: Interval, to: Interval): string | null {
  if (from === to) return null;
  return to === 'year'
    ? 'Yearly billing starts a new year today.'
    : 'Monthly billing starts today. Credit left over from your yearly Pro pays the coming monthly invoices until it is used up.';
}

const NOT_STARTED = 'The upgrade did not start:';

export const UPGRADE_COPY = {
  /** Pricing's button; the card beside it states the price and the interval. */
  action: 'Upgrade to Agency',
  /** Plan & billing's two choices. */
  choice: (interval: Interval) =>
    `Upgrade to Agency, ${usd(priceOf('agency', interval))} ${per(interval)}`,
  /** Pricing's tag on the Agency card, in place of its trial's. */
  tag: 'upgrade from Pro',
  /** Under a button that upgrades to one interval. */
  note: (from: Interval, to: Interval) =>
    [TERMS, periodChange(from, to)].filter((s) => s !== null).join(' '),
  /** Under Plan & billing's two choices, one of which changes the interval. */
  choicesNote: (from: Interval) =>
    `${TERMS} ${periodChange(from, from === 'month' ? 'year' : 'month')}`,
  /** On Plan & billing, where Pro is held and the upgrade is not offered yet. */
  blocked: {
    ending: (date: string) =>
      `Pro is set to end on ${date}. To move to Agency, renew Pro in the billing portal first.`,
    /** Agency set to end: nothing to move to, but it can be kept. */
    agencyEnding: (date: string) =>
      `To keep Agency after ${date}, renew it in the billing portal before then.`,
    past_due: 'To move to Agency, pay the open invoice in the billing portal first.',
  },
  /** Back from Stripe's page, by what the account shows now. */
  confirmed: {
    applied: 'Your upgrade went through. This account is on Agency.',
    waiting: 'Your upgrade is confirmed. It shows here within a minute; reload the page to see it.',
  },
  left: 'You left without confirming the upgrade. Nothing changed.',
  /** The upgrade route's refusals of a form. */
  refused: {
    on_agency:
      'This account’s subscription is on Agency already. If this page still shows Pro, reload it in a minute.',
    ending: `${NOT_STARTED} this plan is set to end. Renew it in the billing portal first.`,
    past_due: `${NOT_STARTED} the last payment is still open. Pay it in the billing portal first.`,
    not_active: `${NOT_STARTED} the subscription is not active.`,
    not_pro: `${NOT_STARTED} this account has no paid Pro subscription.`,
    unavailable:
      'The upgrade page is not available right now. Nothing was charged. Try again in a few minutes.',
    invalid:
      'The upgrade request could not be read. Nothing was charged. Try again from this page.',
  } satisfies Record<UpgradeRefusal | 'unavailable' | 'invalid', string>,
} as const;
