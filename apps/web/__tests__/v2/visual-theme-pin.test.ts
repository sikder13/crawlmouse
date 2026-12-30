import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BEFORE_AFTER_PREVIEWS,
  CLIENT_PREVIEWS,
} from '../../app/(v2-preview)/v2-preview/_preview/agency';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { CANVAS, isThemePinned } from '../../../../tests/visual/theme-pin';

// The seat reading the client, before-and-after, segment error and dashboard-rest-loading previews
// has saved Dark, so their "light" screenshots drew the dark page. visual.spec.ts stores the theme
// under test for them, and for no other preview (#541, #737, #773).

const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..');
const SEGMENT_ERROR = '/v2-preview/screens/error/segment';
const REST_LOADING = '/v2-preview/screens/dashboard/rest-loading';

describe('the theme pin of the screenshots whose seat saved Dark', () => {
  it('covers the client-page, before-and-after, segment error and rest-loading previews and no other', () => {
    const pinned = PREVIEWS.filter((p) => isThemePinned(p.path)).map((p) => p.path);
    expect(pinned).toEqual([
      '/v2-preview/screens/dashboard/rest-loading',
      '/v2-preview/screens/agency/client',
      '/v2-preview/screens/agency/client/clean',
      '/v2-preview/screens/agency/client/before-after',
      '/v2-preview/screens/agency/client/before-after/one-check',
      '/v2-preview/screens/agency/client/before-after/paged',
      '/v2-preview/screens/error/segment',
    ]);
    expect(pinned).toEqual([
      REST_LOADING,
      ...Object.keys(CLIENT_PREVIEWS),
      ...Object.keys(BEFORE_AFTER_PREVIEWS),
      SEGMENT_ERROR,
    ]);
  });

  it('covers a pinned preview at each of its moments, whose path carries a query', () => {
    const paged = PREVIEWS.find((p) => p.path.endsWith('/before-after/paged'))!;
    expect(paged.moments!.map((m) => [m.name, isThemePinned(`${paged.path}${m.query}`)])).toEqual([
      ['page-1', true],
      ['page-2', true],
    ]);
    expect(isThemePinned('/v2-preview/screens/changes-log?kind=opened')).toBe(false);
  });

  it('stores the theme before the page opens, and checks it before the screenshot', () => {
    const spec = readFileSync(join(REPO, 'tests/visual/visual.spec.ts'), 'utf8');
    expect(spec).toMatch(
      /const pinned = isThemePinned\(p\.path\);\s*if \(pinned\) await pinTheme\(page, colorScheme\);\s*await openPreview\(page, p\.path\);\s*if \(pinned\) await expectTheme\(page, colorScheme\);/,
    );
  });

  it("knows each theme's canvas as the tokens give it", () => {
    const tokens = readFileSync(join(REPO, 'apps/web/styles/v2/tokens.css'), 'utf8');
    const values = [...tokens.matchAll(/--v2-bg:\s*(#[0-9a-f]{6})/g)].map((m) => m[1]);
    expect(values[0]).toBe(CANVAS.light);
    expect(new Set(values.slice(1))).toEqual(new Set([CANVAS.dark]));
  });
});
