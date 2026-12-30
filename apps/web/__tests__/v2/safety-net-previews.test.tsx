/**
 * Issue #423, Phase 0: the previews added so each live route with no baseline gets one. Each renders
 * the same v2 screen component as its live page, from the fixtures, with one h1, the number of
 * orange elements its registry row states, and nothing from v1: no Fraunces or Geist and no v1
 * Tailwind class in its markup. The live pages are not touched; the registry names the new previews
 * in SAFETY_NET_PATHS, which the visual harness draws at six widths.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PREVIEWS, SAFETY_NET_PATHS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { scanText } from './_lib/rule-guard';

vi.mock('server-only', () => ({}));

const PAGES: Record<string, () => Promise<{ default: unknown }>> = {
  '/v2-preview/screens/unsubscribe': () =>
    import('../../app/(v2-preview)/v2-preview/screens/unsubscribe/page'),
  '/v2-preview/screens/settings/plan': () =>
    import('../../app/(v2-preview)/v2-preview/screens/settings/plan/page'),
  '/v2-preview/screens/settings/integrations': () =>
    import('../../app/(v2-preview)/v2-preview/screens/settings/integrations/page'),
  '/v2-preview/screens/settings/agency': () =>
    import('../../app/(v2-preview)/v2-preview/screens/settings/agency/page'),
  '/v2-preview/screens/account/email': () =>
    import('../../app/(v2-preview)/v2-preview/screens/account/email/page'),
  '/v2-preview/screens/account/delete': () =>
    import('../../app/(v2-preview)/v2-preview/screens/account/delete/page'),
  '/v2-preview/screens/account/restore': () =>
    import('../../app/(v2-preview)/v2-preview/screens/account/restore/page'),
  '/v2-preview/screens/trial-ended': () =>
    import('../../app/(v2-preview)/v2-preview/screens/trial-ended/page'),
  '/v2-preview/screens/incidents/stored/history': () =>
    import('../../app/(v2-preview)/v2-preview/screens/incidents/stored/history/page'),
};

/** The live route each preview stands in for, and a line of what it shows. */
const LIVE: Record<string, [route: string, shows: RegExp]> = {
  '/v2-preview/screens/unsubscribe': ['/unsubscribe', /action="\/api\/unsubscribe"/],
  '/v2-preview/screens/settings/plan': ['/settings/plan', /data-v2-plan-facts/],
  '/v2-preview/screens/settings/integrations': ['/settings/integrations', /WXYZ/],
  '/v2-preview/screens/settings/agency': ['/settings', /action="\/api\/account"/],
  '/v2-preview/screens/account/email': ['/account/email', /o…@example-outfitter\.com/],
  '/v2-preview/screens/account/delete': ['/account/delete', /example-outfitter\.com/],
  '/v2-preview/screens/account/restore': ['/account/restore', /example-outfitter\.com/],
  '/v2-preview/screens/trial-ended': ['/trial-ended', /Back on Free/],
  '/v2-preview/screens/incidents/stored/history': ['/alerts/[id]', /Who was told, and when/],
};

const render = async (path: string) => {
  const { default: Page } = (await PAGES[path]!()) as { default: () => ReactElement };
  return renderToStaticMarkup(Page());
};

describe('the issue #423 previews', () => {
  it('SAFETY_NET_PATHS lists exactly the previews this file renders, each one in the registry', () => {
    expect([...SAFETY_NET_PATHS].sort()).toEqual(Object.keys(PAGES).sort());
    for (const path of SAFETY_NET_PATHS)
      expect(
        PREVIEWS.map((p) => p.path),
        path,
      ).toContain(path);
  });

  describe.each([...SAFETY_NET_PATHS])('%s', (path) => {
    it('renders one h1, the orange elements its row states, and what its live route shows', async () => {
      const row = PREVIEWS.find((p) => p.path === path)!;
      const html = await render(path);
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect((html.match(/data-v2-primary=""/g) ?? []).length).toBe(row.orange ?? 1);
      const [, shows] = LIVE[path]!;
      expect(html).toMatch(shows);
    });

    it('carries no v1 face or class in its markup, and v1 colours in the mark alone', async () => {
      const html = await render(path);
      // The mark (components/icons/CrawlmouseMark.tsx) still draws in v1 hexes; it is recorded in
      // the allow-list. Everything else on the page is v2.
      const withoutMark = html.replace(/<svg[^>]*viewBox="0 0 48 44"[\s\S]*?<\/svg>/g, '');
      expect(withoutMark).not.toBe(html);
      const hits = scanText('apps/web/app/x.tsx', withoutMark).filter(
        (h) => h.rule === 'v1-face' || h.rule === 'v1-hex',
      );
      expect(hits).toEqual([]);
    });
  });

  it('the agency body offers neither the sign-in address nor Delete, which belong to the owner’s own account', async () => {
    const html = await render('/v2-preview/screens/settings/agency');
    expect(html).toMatch(/<input(?=[^>]*name="newEmail")(?=[^>]*readonly)[^>]*>/i);
    expect(html).not.toContain('href="/settings/delete"');
  });
});
