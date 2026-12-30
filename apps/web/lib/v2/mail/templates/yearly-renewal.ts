/**
 * The yearly renewal reminder: once a period, 30 days before a yearly plan renews
 * (lib/billing/renewal-reminder.ts), the date, the amount and where to cancel before it. Account
 * mail: it is about a charge to come, so it carries no unsubscribe.
 */
import { usd } from '../../../billing/prices';
import { dayDateYear } from '../../format';
import { layout } from '../layout';
import { mailUrl } from '../links';
import type { Template } from '../types';
import { button, para, small } from './parts';

export interface YearlyRenewalInput {
  plan: 'pro' | 'agency';
  /** `subscriptions.current_period_end`, ISO. */
  renewsAt: string;
  /** `accounts.timezone`, an IANA name. */
  timezone: string;
  /** What the renewal charges before tax, in whole dollars. */
  amount: number;
}

const PLAN = { pro: 'Pro', agency: 'Agency' } as const;

/** The day in the account's zone, or in UTC when the runtime does not know the zone. */
function dayIn(iso: string, timezone: string): string {
  try {
    return dayDateYear(iso, timezone);
  } catch {
    return dayDateYear(iso, 'UTC');
  }
}

export const yearlyRenewal: Template<YearlyRenewalInput> = ({
  plan,
  renewsAt,
  timezone,
  amount,
}) => {
  const name = PLAN[plan];
  const day = dayIn(renewsAt, timezone);
  const subject = `Your Crawlmouse ${name} plan renews ${day}`;
  const lead = `Your yearly ${name} plan renews on ${day}. The card on file is then charged ${usd(amount)}, plus any tax, for another year.`;
  const keep = 'To keep the plan, there is nothing you need to do.';
  const cancel = `To stop it, cancel in Settings before ${day}. You keep access until the paid period ends.`;
  const settings = mailUrl('/settings/plan');
  const once = 'You get this reminder once before each yearly renewal.';
  return {
    subject,
    text: [lead, keep, cancel, '', `Plan and cancelling: ${settings}`, '', once].join('\n'),
    html: layout({
      title: subject,
      body: [
        para(lead),
        para(keep),
        para(cancel),
        button(settings, 'Open plan settings'),
        small(once),
      ].join(''),
      why: 'Sent because your Crawlmouse account is on a yearly plan.',
    }),
  };
};
