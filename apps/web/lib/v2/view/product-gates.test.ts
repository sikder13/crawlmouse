/**
 * The Product page's plan figures are read from `GATES`, not typed. `product.test.ts` checks them
 * against today's values, which a literal equal to today's value also passes. Here the `GATES`
 * figures the page prints (sites, seats, pages per audit, free fixes shown, competitors, renders),
 * the trial length and its reminder are replaced by values no plan has, and the page must print the
 * replacements: the expected strings are written out by hand, not built from the page's copy
 * functions. Prices are pinned separately, by `__tests__/v2/shown-prices.test.tsx` and
 * `product.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Features } from '../features';
import { productView } from './product';

vi.mock('server-only', () => ({}));
vi.mock('../../entitlement-v2', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../entitlement-v2')>();
  return {
    ...real,
    GATES: {
      free: { ...real.GATES.free, sites: 3, seats: 4, pagesPerCheck: 777, fixesVisible: 6 },
      pro: {
        ...real.GATES.pro,
        sites: 13,
        seats: 7,
        pagesPerCheck: 1234,
        competitorsPerSite: 2,
        fullRendersPerMonth: 17,
      },
      agency: {
        ...real.GATES.agency,
        sites: 41,
        seats: 9,
        pagesPerCheck: 4321,
        competitorsPerSite: 6,
        fullRendersPerMonth: 47,
      },
    },
  };
});
vi.mock('../../billing/state-machine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../billing/state-machine')>()),
  TRIAL_DAYS: 23,
}));
vi.mock('../../auth/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/constants')>()),
  TRIAL_REMINDER_DAYS_BEFORE_END: 5,
}));
const { shownFeatures } = await import('../../feature-switch');

const features: Features = shownFeatures({ V2_HIDE_FEATURES: '' });
const v = productView(
  { billing: true, agencySales: true, accountDoor: true, checksPublic: true },
  features,
);
const cells = (label: string) =>
  v.plans.rows.find((r) => r.label === label)!.cells.map((c) => c.text);

describe('with the GATES figures and the trial replaced, the page prints the replacements', () => {
  it('sites', () => {
    expect(cells('Sites')).toEqual(['3', '13', '41 client sites']);
  });

  it('pages per audit', () => {
    expect(cells('Pages per audit')).toEqual(['up to 777', 'up to 1,234', 'up to 4,321 a site']);
  });

  it('fixes', () => {
    expect(cells('Fixes with packets')[0]).toBe('six per audit');
  });

  it('competitors', () => {
    expect(cells('Competitors')).toEqual(['—', '2 per site', '6 per site']);
  });

  it('full JavaScript renders', () => {
    expect(cells('Full JavaScript renders')).toEqual(['—', '17 a month', '47 a month']);
  });

  it('seats', () => {
    const [free, pro, agency] = cells('Seats');
    expect([free, pro]).toEqual(['4', '7']);
    expect(agency).toMatch(/^9; /);
  });

  it('the trial and its reminder, from TRIAL_DAYS and TRIAL_REMINDER_DAYS_BEFORE_END', () => {
    expect(v.plans.trialLengthDays).toBe(23);
    const faq = JSON.stringify(v.faq);
    expect(faq).toContain('What happens when the 23 days end?');
    expect(faq).toContain('We email you five days before.');
  });

  it('the agency chapter, the log’s call to action and the FAQ', () => {
    expect(v.agency?.lead).toMatch(/^41 client sites and nine seats /);
    expect(v.log.cta).toMatch(/up to 777 pages .* six complete fixes/);
    expect(JSON.stringify(v.faq)).toContain('1,234');
  });
});
