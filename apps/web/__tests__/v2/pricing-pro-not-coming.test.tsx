/**
 * Owner ruling (9 Dec): nothing under Pro is "Coming soon", in its card or in its column of the
 * compare table. The one Pro capability that was not built, crawlers seen on your site
 * (`observed_crawlers`, nothing reads a site's visits), is off the page rather than promised.
 * Agency's coming rows stay. Measured on the signed-out page: 10 coming marks on main d3d8cb32e,
 * 7 after (the three `observed_crawlers` marks), none of them under Pro.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PricingScreen } from '../../components/v2/screens/pricing/PricingScreen';
import {
  pricingAgencyClosed,
  pricingSignedIn,
  pricingSignedOut,
  pricingSignedOutYear,
} from '../../app/(v2-preview)/v2-preview/_preview/pricing';

const VIEWS = {
  'signed out': pricingSignedOut,
  'signed out, yearly': pricingSignedOutYear,
  'signed in': pricingSignedIn,
  'Agency not on sale': pricingAgencyClosed,
} as const;

const page = (v: keyof typeof VIEWS) =>
  new JSDOM(renderToStaticMarkup(<PricingScreen view={VIEWS[v]()} />)).window.document;

/** The header text of the compare-table column a cell sits in. */
function column(cell: Element): string {
  const i = Array.from(cell.parentElement!.children).indexOf(cell);
  return cell.closest('table')?.querySelector('thead tr')?.children[i]?.textContent?.trim() ?? '';
}

describe.each(Object.keys(VIEWS) as (keyof typeof VIEWS)[])('Pricing, %s', (v) => {
  it('no coming mark in the Pro card', () => {
    const pro = page(v).querySelector('[aria-labelledby="plan-pro"]');
    expect(pro).not.toBeNull();
    expect(pro!.querySelectorAll('[data-v2-coming]')).toHaveLength(0);
  });

  it('no coming mark in the Pro column', () => {
    const inPro = Array.from(page(v).querySelectorAll('[data-v2-coming]'))
      .map((m) => m.closest('td, th'))
      .filter((cell): cell is Element => cell !== null && /^Pro\b/.test(column(cell)));
    expect(inPro).toEqual([]);
  });

  it('nothing on the page promises the crawlers seen on your site', () => {
    const doc = page(v);
    expect(doc.querySelectorAll('[data-capability~="observed_crawlers"]')).toHaveLength(0);
    expect(doc.body.textContent).not.toMatch(/observed activity|seen on your site/i);
  });

  it('Agency keeps its coming rows', () => {
    expect(page(v).querySelectorAll('[data-v2-coming]').length).toBeGreaterThan(0);
  });
});
