/**
 * The form that starts a one-off audit is named "Start the audit" on Home, Pricing and Product, the
 * words its button says (CTO note 087). Before, the three named it "Start an audit", "Start a free
 * audit" and "Your domain". A repeat of the form on the same page stays unnamed (AuditForm's rule).
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ALL_SHOWN } from '../../../../lib/v2/features';
import { pricingView } from '../../../../lib/v2/view/pricing';
import { productView } from '../../../../lib/v2/view/product';
import { HomeScreen } from './HomeScreen';
import { homePage } from './home-page';
import { PricingScreen } from '../pricing/PricingScreen';
import { ProductScreen } from '../product/ProductScreen';

vi.mock('server-only', () => ({}));

const FLAGS = { accountDoor: true, checksPublic: true, billing: true, agencySales: true };
const PAGES: [string, () => ReactElement][] = [
  ['Home', () => <HomeScreen {...homePage(ALL_SHOWN)} />],
  [
    'Pricing',
    () => (
      <PricingScreen
        view={pricingView({ kind: 'signed_out' }, 'month', new Date('2026-11-12T12:00:00Z'), FLAGS)}
      />
    ),
  ],
  ['Product', () => <ProductScreen data={productView(FLAGS, ALL_SHOWN)} audit="live" />],
];

describe.each(PAGES)('%s’s audit form', (_, element) => {
  const doc = new JSDOM(renderToStaticMarkup(element())).window.document;
  const forms = [...doc.querySelectorAll('form')].filter((f) =>
    f.querySelector('input[name="url"]'),
  );

  it('is named "Start the audit" once, and its button says the same', () => {
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.map((f) => f.getAttribute('aria-label')).filter(Boolean)).toEqual([
      'Start the audit',
    ]);
    for (const f of forms)
      expect(f.querySelector('button[type="submit"]')?.textContent).toBe('Start the audit');
  });
});
