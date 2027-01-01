import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { text } from 'node:stream/consumers';
import type { ReactElement } from 'react';
import { prerenderToNodeStream } from 'react-dom/static';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AGENCY_PREVIEWS,
  BEFORE_AFTER_PREVIEWS,
  CLIENT_PREVIEWS,
} from '../../app/(v2-preview)/v2-preview/_preview/agency';
import { CLIENT_REPORTS_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/agency-reports';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { CANVAS, isThemePinned } from '../../../../tests/visual/theme-pin';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

// An Agency seat's saved theme wins over the device's, so a screenshot named for one theme could
// draw the other. The specs store the theme under test for each preview an Agency seat reads, and
// for no other preview (#541, #737, #743).

const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..');

/** A preview's markup, from its own page. */
async function render(path: string): Promise<string> {
  const file = join(REPO, 'apps/web/app/(v2-preview)', path, 'page.tsx');
  const { default: Page } = (await import(/* @vite-ignore */ file)) as {
    default: (props: { searchParams: Promise<object> }) => ReactElement | Promise<ReactElement>;
  };
  const { prelude } = await prerenderToNodeStream(
    await Page({ searchParams: Promise.resolve({}) }),
  );
  return text(prelude);
}

/** The theme a page's account rail shows pressed: the seat's saved one. Null where it has no rail. */
const seatTheme = (html: string) =>
  /<button(?=[^>]*name="theme")(?=[^>]*aria-pressed="true")[^>]*value="(\w+)"/.exec(html)?.[1] ??
  null;

/** The plan badge the rail draws under the logo for an Agency account. */
const hasAgencyRail = (html: string) =>
  /<aside[^>]*aria-label="Account"(?:(?!<nav)[\s\S])*data-v2-pill="neutral"[^>]*>Agency</.test(
    html,
  );

describe('the theme pin of the screenshots an Agency seat reads', () => {
  const html = new Map<string, string>();
  beforeAll(async () => {
    for (const p of PREVIEWS) html.set(p.path, await render(p.path));
  }, 240_000);

  const pathsWhere = (test: (markup: string) => boolean) =>
    PREVIEWS.map((p) => p.path).filter((path) => test(html.get(path)!));

  it('covers the Agency previews and no other', () => {
    const pinned = PREVIEWS.filter((p) => isThemePinned(p.path)).map((p) => p.path);
    expect([...pinned].sort()).toEqual(
      [
        ...Object.keys(AGENCY_PREVIEWS),
        ...Object.keys(CLIENT_PREVIEWS),
        ...Object.keys(BEFORE_AFTER_PREVIEWS),
        ...Object.keys(CLIENT_REPORTS_PREVIEWS),
        '/v2-preview/account-shell/switcher/long',
        '/v2-preview/screens/dashboard/withheld',
        '/v2-preview/screens/dashboard/rest-loading',
        '/v2-preview/screens/dashboard/past-due',
        '/v2-preview/screens/site/withheld',
        '/v2-preview/screens/reports/agency',
        '/v2-preview/screens/seats',
        '/v2-preview/screens/seats/paid',
        '/v2-preview/screens/seats/member',
        '/v2-preview/screens/error/segment',
        '/v2-preview/screens/settings/agency',
        '/v2-preview/screens/settings/integrations/agency',
        '/v2-preview/screens/settings/integrations/agency/form',
        '/v2-preview/screens/settings/integrations/agency/tools',
        '/v2-preview/screens/reports/proof-list',
        '/v2-preview/screens/reports/proof-list/none',
        '/v2-preview/screens/reports/proof-report',
        '/v2-preview/screens/reports/proof-report/make',
        '/v2-preview/screens/reports/proof-report/made',
        '/v2-preview/screens/reports/proof-report/shared',
        '/v2-preview/screens/agency/today',
        '/v2-preview/screens/agency/today/none',
        '/v2-preview/screens/agency/today/past-due',
      ].sort(),
    );
  });

  it('covers each preview that wears the Agency rail', () => {
    const agency = pathsWhere(hasAgencyRail);
    expect(agency).toContain('/v2-preview/screens/dashboard/withheld');
    expect(agency).toContain('/v2-preview/screens/settings/agency');
    expect(agency.filter((path) => !isThemePinned(path))).toEqual([]);
  });

  it('covers each preview whose seat saved Light or Dark', () => {
    const saved = pathsWhere((markup) => ['light', 'dark'].includes(seatTheme(markup) ?? ''));
    expect(saved).toContain('/v2-preview/screens/agency'); // Northwind's owner, Dark
    expect(saved).toContain('/v2-preview/screens/agency/scoped'); // Priya, Light
    expect(saved.filter((path) => !isThemePinned(path))).toEqual([]);
  });

  it('covers a new preview under the Agency screens, and not the Agency trial’s public pages', () => {
    expect(isThemePinned('/v2-preview/screens/agency/not-registered-yet')).toBe(true);
    expect(isThemePinned('/v2-preview/screens/agency-trial')).toBe(false);
    expect(isThemePinned('/v2-preview/screens/agencies')).toBe(false);
  });

  it('covers a pinned preview at each of its moments, whose path carries a query', () => {
    const paged = PREVIEWS.find((p) => p.path.endsWith('/before-after/paged'))!;
    expect(paged.moments!.map((m) => [m.name, isThemePinned(`${paged.path}${m.query}`)])).toEqual([
      ['page-1', true],
      ['page-2', true],
    ]);
    expect(isThemePinned('/v2-preview/screens/changes-log?kind=opened')).toBe(false);
  });

  // safety-net.spec.ts draws the Agency's Settings at the four widths visual.spec.ts does not.
  it.each(['visual.spec.ts', 'safety-net.spec.ts'])(
    '%s stores the theme before the page opens, and checks it before the screenshot',
    (file) => {
      const spec = readFileSync(join(REPO, 'tests/visual', file), 'utf8');
      expect(spec).toMatch(
        /const pinned = isThemePinned\(p\.path\);\s*if \(pinned\) await pinTheme\(page, colorScheme\);\s*await openPreview\(page, p\.path\);\s*if \(pinned\) await expectTheme\(page, colorScheme\);/,
      );
    },
  );

  it("knows each theme's canvas as the tokens give it", () => {
    const tokens = readFileSync(join(REPO, 'apps/web/styles/v2/tokens.css'), 'utf8');
    const values = [...tokens.matchAll(/--v2-bg:\s*(#[0-9a-f]{6})/g)].map((m) => m[1]);
    expect(values[0]).toBe(CANVAS.light);
    expect(new Set(values.slice(1))).toEqual(new Set([CANVAS.dark]));
  });
});
