/**
 * /refunds (S-644) says what section 8 of the Terms says and promises nothing more: each sentence of
 * the page is listed here with the Terms' words it stands on, so a sentence added to the page fails
 * until it has them.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TermsScreen } from '../../components/v2/screens/legal/TermsScreen';

const main = (el: React.ReactElement) =>
  new JSDOM(renderToStaticMarkup(el)).window.document.querySelector('main')!;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The page's sentence, then the words of the Terms it stands on; null for one about the page. */
const SENTENCES: [string, string | null][] = [
  [
    'This page repeats what section 8 of our Terms of Service says about paid plans. If the two ever differ, the Terms apply.',
    null,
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
  it('says only what the Terms say', async () => {
    const { default: Page } = await import('./page');
    const page = main(<Page />);
    expect(page.querySelector('h1')!.textContent).toBe('Refunds and cancelling');
    expect([...page.querySelectorAll('p')].map((p) => clean(p.textContent!))).toEqual(
      SENTENCES.map(([s]) => s),
    );
    const terms = clean(main(<TermsScreen />).textContent!);
    for (const [, basis] of SENTENCES) if (basis !== null) expect(terms).toContain(basis);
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
