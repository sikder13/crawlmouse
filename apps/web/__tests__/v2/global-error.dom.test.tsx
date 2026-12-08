// @vitest-environment jsdom
/**
 * app/global-error.tsx, the last resort (D2's v2-404.html, screen 7): the root layout itself failed,
 * so the page carries its own words and styles. It reports the error, tries again, and links support
 * with the page's address and the server's digest.
 */
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supportMailto } from '../../lib/v2/support/mailto';

const EVENT = '4f0b6c1d2e3a4b5c6d7e8f9a0b1c2d3e';
const reportToSentry = vi.hoisted(() => vi.fn(async (_e: unknown) => EVENT));
const reloadPage = vi.fn();
vi.mock('@/lib/v2/support/reload', () => ({ reloadPage: () => reloadPage() }));
vi.mock('@/lib/sentry-lazy', () => ({ reportToSentry }));

import GlobalError from '../../app/global-error';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  reportToSentry.mockClear();
  window.history.replaceState(null, '', '/');
});

/** The page renders its own <html>; its body's markup is what a reader gets. */
function bodyOf(error: Error & { digest?: string }, reset = vi.fn()) {
  const doc = new DOMParser().parseFromString(
    renderToStaticMarkup(<GlobalError error={error} reset={reset} />),
    'text/html',
  );
  return doc;
}

describe('the last-resort error page', () => {
  it('says what failed in D2’s words, under the wordmark', () => {
    const doc = bodyOf(new Error('boom'));
    expect(doc.documentElement.getAttribute('lang')).toBe('en');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelector('h1')!.textContent).toBe('Crawlmouse stopped with an error.');
    expect(doc.body.textContent).toContain(
      'The whole page failed to load, and the error was reported to us. Nothing you saved is affected.',
    );
    expect(doc.body.textContent).toContain('crawlmouse');
    // Its own styles, light and dark by the device: nothing else loads when the root fails.
    const css = doc.querySelector('style')!.textContent!;
    expect(css).toContain('prefers-color-scheme: light');
  });

  it('reports the error, tries again, and links support with the page and the digest', async () => {
    window.history.replaceState(null, '', '/sites/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11');
    const { createRoot } = await import('react-dom/client');
    const reset = vi.fn();
    const error = Object.assign(new Error('boom'), { digest: '2384917703' });
    // A whole document cannot mount inside a div; render its body's content through a container
    // whose html/body elements React hoists into the existing document.
    const root = createRoot(document);
    await act(async () => root.render(<GlobalError error={error} reset={reset} />));
    expect(reportToSentry).toHaveBeenCalledWith(error);
    const retry = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Try again',
    )!;
    reloadPage.mockClear();
    act(() => retry.click());
    // The root layout is gone, so a reset has nothing to re-render into: Try again reloads the
    // address, as D2's screen 7 says.
    expect(reloadPage).toHaveBeenCalledTimes(1);
    const link = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Email support',
    )!;
    expect(link.getAttribute('href')).toBe(
      supportMailto({
        topic: 'error',
        path: '/sites/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11',
        siteId: '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11',
        eventId: EVENT,
        digest: '2384917703',
      }),
    );
    act(() => root.unmount());
  });
});
