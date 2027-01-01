/**
 * The previews read by an Agency seat (#541, #737, #743). A page wears this browser's stored theme,
 * else the seat's (ThemeControl), and only then the device's. Northwind's owner has saved Dark and
 * one of its account managers Light, so their captures drew one theme under both names. The specs
 * that draw these previews store the theme under test before they load (`pinTheme` and
 * `expectTheme`, pages.ts).
 */
const AGENCY_SCREENS = '/v2-preview/screens/agency';

/**
 * The previews outside `AGENCY_SCREENS` that wear the Agency rail. visual-theme-pin.test.ts renders
 * each registered preview and fails when one that wears it, or a seat's saved theme, is not pinned.
 */
const AGENCY_SEAT_ELSEWHERE: readonly string[] = [
  '/v2-preview/account-shell/switcher/long',
  '/v2-preview/screens/dashboard/withheld',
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
  '/v2-preview/screens/dashboard/rest-loading',
  '/v2-preview/screens/dashboard/past-due',
];

/** `path` may carry a moment's query (`?page=2`), which does not change the page's theme. */
export function isThemePinned(path: string): boolean {
  const page = path.split('?')[0]!;
  return (
    page === AGENCY_SCREENS ||
    page.startsWith(`${AGENCY_SCREENS}/`) ||
    AGENCY_SEAT_ELSEWHERE.includes(page)
  );
}

/** `--v2-bg` of each theme (apps/web/styles/v2/tokens.css). */
export const CANVAS = { light: '#f2f5fa', dark: '#0b1322' } as const;
