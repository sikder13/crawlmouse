/**
 * Issue #423, Phase 0: the global error page's "before" baseline. It renders when the root layout
 * itself fails, so the visual harness cannot open it; it is rendered here with react-dom/server and
 * its HTML compared with `__snapshots__/global-error.html`. A later phase that restyles the page
 * updates that file on purpose (`vitest run -u`), and the diff shows what moved.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import GlobalError from '../../app/global-error';

describe('the global error page', () => {
  it('renders the HTML recorded in its baseline', async () => {
    const error = Object.assign(new Error('boom'), { digest: 'digest-423' });
    const html = renderToStaticMarkup(<GlobalError error={error} reset={() => undefined} />);
    expect(html).toContain('<h1>');
    await expect(html).toMatchFileSnapshot('./__snapshots__/global-error.html');
  });
});
