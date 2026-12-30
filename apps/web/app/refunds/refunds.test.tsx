/**
 * /refunds (S-644) says what section 8 of the Terms says, plus one line on what the product does when
 * the paid period ends: each paragraph of the page is listed here with the Terms' words it stands on,
 * or with the reason it has none, so a paragraph added to the page fails until it is listed.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TermsScreen } from '../../components/v2/screens/legal/TermsScreen';

const main = (el: React.ReactElement) =>
  new JSDOM(renderToStaticMarkup(el)).window.document.querySelector('main')!;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Why a paragraph has no words of the Terms behind it. */
type NotFromTerms = { notFromTerms: string };

/** The page's paragraph, then the words of the Terms it stands on, or why it has none. */
const SENTENCES: [string, string | NotFromTerms][] = [
  [
    'This page repeats what section 8 of our Terms of Service says about paid plans. If the two ever differ, the Terms apply.',
    { notFromTerms: 'about the page itself' },
  ],
  [
    'A paid plan renews automatically each term until you cancel. You can cancel anytime, from Plan & billing in Settings.',
    'renews automatically each term until you cancel',
  ],
  [
    'Your access continues until the end of the period you’ve already paid for.',
    'access continues until the end of the period you’ve already paid for.',
  ],
  [
    'Then your account becomes Free. Nothing is deleted.',
    {
      notFromTerms:
        'asked for in the owner’s review of the pictures: how the product behaves after the paid period ends',
    },
  ],
  [
    'We don’t refund partial periods except where the law requires it.',
    'We don’t refund partial periods except where the law requires it.',
  ],
  [
    'Please contact support@crawlmouse.com before initiating a chargeback so we can resolve the issue.',
    'before initiating a chargeback so we can resolve the issue',
  ],
];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('/refunds', () => {
  it('says what the Terms say, and what happens when the paid period ends', async () => {
    const { default: Page } = await import('./page');
    const page = main(<Page />);
    expect(page.querySelector('h1')!.textContent).toBe('Refunds and cancelling');
    expect([...page.querySelectorAll('p')].map((p) => clean(p.textContent!))).toEqual(
      SENTENCES.map(([s]) => s),
    );
    const terms = clean(main(<TermsScreen />).textContent!);
    for (const [, basis] of SENTENCES)
      if (typeof basis === 'string') expect(terms).toContain(basis);
    expect(SENTENCES.filter(([, basis]) => typeof basis !== 'string')).toHaveLength(2);
    expect(terms).toContain('you cancel anytime from the billing portal');
  });

  it.each([
    ['', false],
    ['preview', false],
    ['1', true],
  ])('V2_DIRECT_BUY=%j: indexable and in the sitemap, %j', async (value, open) => {
    vi.stubEnv('V2_DIRECT_BUY', value);
    vi.resetModules();
    vi.doMock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
    vi.doMock('@/lib/sitemap-reports', () => ({ fetchIndexableReportSlugs: async () => [] }));
    const { metadata } = await import('./page');
    expect(metadata.robots).toEqual(open ? undefined : { index: false, follow: true });
    const { default: sitemap } = await import('../sitemap');
    expect((await sitemap()).some((e) => e.url.endsWith('/refunds'))).toBe(open);
  });
});
