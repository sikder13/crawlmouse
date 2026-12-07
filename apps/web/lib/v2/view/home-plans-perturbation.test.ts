import { describe, expect, it, vi } from 'vitest';
import { ALL_SHOWN } from '../features';
import { homePlans } from './home-plans';

/**
 * Home's plan cards read every limit from `GATES` and the trial from `TRIAL_DAYS`. Today's values
 * would pass a card that typed them in, so the values here are changed to ones no plan has, and
 * the cards must follow.
 */
vi.mock('../../entitlement-v2', async (load) => {
  const real = await load<typeof import('../../entitlement-v2')>();
  return {
    ...real,
    GATES: {
      ...real.GATES,
      pro: {
        ...real.GATES.pro,
        sites: 7,
        seats: 3,
        competitorsPerSite: 2,
        fullRendersPerMonth: 12,
      },
      agency: { ...real.GATES.agency, sites: 31, seats: 6, competitorsPerSite: 4 },
    },
  };
});
vi.mock('../copy/account', async (load) => ({
  ...(await load<typeof import('../copy/account')>()),
  TRIAL_DAYS: 9,
}));

const DOORS = { signupHref: '/signup', agencyHref: '/agencies/trial', billingOpen: true };

describe('homePlans follows GATES and TRIAL_DAYS, not today’s values', () => {
  it('draws the changed limits and trial on the Pro and Agency cards', () => {
    const [, pro, agency] = homePlans(ALL_SHOWN, DOORS);
    const text = (p: typeof pro) => p!.lines.map((l) => l.text);
    expect([pro!.sites, pro!.tag, pro!.action?.label]).toEqual([
      7,
      '9 days free, no card',
      'Start with 9 days of Pro',
    ]);
    expect(text(pro)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^7 sites/),
        '2 competitors per site',
        '3 seats',
        '12 full renders a month',
      ]),
    );
    expect([agency!.tag, agency!.body]).toEqual([
      '9-day trial',
      '31 client sites, six seats, reports sent for you.',
    ]);
    expect(text(agency)).toEqual(
      expect.arrayContaining(['31 client sites · 6 seats', '4 competitors per site']),
    );
  });
});
