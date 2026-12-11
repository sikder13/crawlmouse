import { fileURLToPath, pathToFileURL } from 'node:url';
import { test, expect, type Page } from './pw';
import { HEIGHT, WIDTHS, openPreview } from './pages';
import {
  FOOTER_COLUMNS,
  FOOTER_COPY,
  FOOTER_SOCIAL,
  MARKETING_NAV,
  SUPPORT_EMAIL,
} from '../../apps/web/components/v2/footer-links';
import {
  applyChanges,
  withoutAddedText,
  type LockedScreen,
} from '../../apps/web/lib/v2/copy-registry';

/**
 * The rebuilt screens read exactly as the locked HTML does, spacing included, apart from the
 * changes apps/web/lib/v2/copy-registry.ts lists: both are rendered in Chromium and their visible
 * text (innerText) is compared with runs of whitespace collapsed to one space, so a word split in
 * two or two words run together fails, while a line break that became a space does not. The
 * registry's changes are applied to the locked text first; an entry that matches nothing fails.
 * Left out on both sides: screen-reader-only text, the typed status glyphs the build draws instead
 * (decision i), and the locked canvas's second state of a toggled block (the page opens with the
 * first). Left out of the rebuild: what the brief adds (`data-v2-addition`, the evidence class
 * beside a verdict, and the registered added text). The keep bar is compared open. Both widths, since a phone layout can hide or show copy the
 * desktop one does not.
 *
 * The header's primary navigation and the footer are left out on both sides: CC-21b changed them
 * from the lock on purpose, and the second test checks their spacing against
 * components/v2/footer-links.ts instead.
 */
/**
 * Screens whose lock an owner-approved file replaces: their body is not compared, one entry per
 * screen so each can be re-added by deleting its line (Q1 note 201). d1/092 and d1/094 reorder these
 * pages' sections and rewrite their copy, so registering differences would pin text to a reference
 * that no longer describes the page. Their words are pinned instead by lib/v2/view/result.test.ts,
 * lib/v2/view/segment/*.test.ts and __tests__/v2/screens.test.tsx. The header and footer test
 * below is unaffected: it reads Home.
 */
const REPLACED_BY_092_094 =
  'd1/092 (Final-Result, Final-Segment) and d1/094 (Final-Seg-*) replace these locks; owner-approved, notes 183/185.';
const REPLACED: Record<string, string> = {
  'Final-Result.dc.html': REPLACED_BY_092_094,
  'Final-Result-Dark.dc.html': REPLACED_BY_092_094,
  'Final-Segment.dc.html': REPLACED_BY_092_094,
  'Final-Seg-JS.dc.html': REPLACED_BY_092_094,
  'Final-Seg-Structure.dc.html': REPLACED_BY_092_094,
  'Final-Seg-Content.dc.html': REPLACED_BY_092_094,
  'Final-Seg-Signals.dc.html': REPLACED_BY_092_094,
  'Final-Seg-Changes.dc.html': REPLACED_BY_092_094,
  // r5 (CTO note 204): Alerts is built to its approved file; its words are pinned by
  // apps/web/__tests__/v2/alerts.test.tsx and lib/v2/view/alerts.test.ts.
  'Final-Alerts.dc.html':
    'd1/research/v2-alerts.html (approved, CTO 204) replaces the lock: head band, Sent grouped by message, channels and rules stacked. Q1 note 207: yes.',
};

const SCREENS: { path: string; file: string; scheme: 'light' | 'dark'; screen: LockedScreen }[] = [
  // Home is not compared: the owner approved a new Home (note 057, d1/research/home-a-hifi.html)
  // that replaces the Final-Home lock. Its words are pinned by apps/web/__tests__/v2/screens.test.tsx,
  // lib/v2/view/goal1-switch.test.ts and the perturbation test, from lib/v2/copy/home.ts.
  {
    path: '/v2-preview/screens/result',
    file: 'Final-Result.dc.html',
    scheme: 'light',
    screen: 'result',
  },
  {
    path: '/v2-preview/screens/result',
    file: 'Final-Result-Dark.dc.html',
    scheme: 'dark',
    screen: 'result',
  },
  // The crawl screen is not compared: Running 3 (note 031) replaces the Final-Crawl lock. Its words
  // are pinned by apps/web/lib/v2/view/running.test.ts against the approved file.
  {
    path: '/v2-preview/screens/segment/access',
    file: 'Final-Segment.dc.html',
    scheme: 'light',
    screen: 'segment-access',
  },
  {
    path: '/v2-preview/screens/segment/nojs',
    file: 'Final-Seg-JS.dc.html',
    scheme: 'light',
    screen: 'segment-nojs',
  },
  {
    path: '/v2-preview/screens/segment/structure',
    file: 'Final-Seg-Structure.dc.html',
    scheme: 'light',
    screen: 'segment-structure',
  },
  {
    path: '/v2-preview/screens/segment/content',
    file: 'Final-Seg-Content.dc.html',
    scheme: 'light',
    screen: 'segment-content',
  },
  {
    path: '/v2-preview/screens/segment/signals',
    file: 'Final-Seg-Signals.dc.html',
    scheme: 'light',
    screen: 'segment-signals',
  },
  {
    path: '/v2-preview/screens/segment/changes',
    file: 'Final-Seg-Changes.dc.html',
    scheme: 'light',
    screen: 'segment-changes',
  },
  { path: '/v2-preview/screens/fix', file: 'Final-Fix.dc.html', scheme: 'light', screen: 'fix' },
  {
    path: '/v2-preview/screens/map',
    file: 'Final-LinkMap.dc.html',
    scheme: 'light',
    screen: 'link-map',
  },
  {
    path: '/v2-preview/screens/signup',
    file: 'Final-Signup.dc.html',
    scheme: 'light',
    screen: 'signup',
  },
  {
    path: '/v2-preview/screens/check-email/from-audit',
    file: 'Final-CheckEmail.dc.html',
    scheme: 'light',
    screen: 'check-email',
  },
  {
    path: '/v2-preview/screens/check-email/named-site',
    file: 'Final-CheckEmail-NoAudit.dc.html',
    scheme: 'light',
    screen: 'check-email-no-audit',
  },
  {
    path: '/v2-preview/screens/dashboard/day0',
    file: 'Final-Dashboard-Day0.dc.html',
    scheme: 'light',
    screen: 'dashboard-day0',
  },
  {
    path: '/v2-preview/screens/dashboard',
    file: 'Final-Dashboard.dc.html',
    scheme: 'dark',
    screen: 'dashboard',
  },
  { path: '/v2-preview/screens/site', file: 'Final-Site.dc.html', scheme: 'dark', screen: 'site' },
  {
    path: '/v2-preview/screens/alerts',
    file: 'Final-Alerts.dc.html',
    scheme: 'light',
    screen: 'alerts',
  },
];

const SCREEN_DIR = fileURLToPath(new URL('../../docs/design/v2/screens/', import.meta.url));

// The grade history chart (svg.chart in the lock, data-v2-chart here) is left out on both sides,
// as the vitest lock comparison leaves out every SVG: its labels are drawn from the view model and
// pinned in lib/v2/view/dashboard.test.ts.
const HIDE = `
  [data-v2-sr-only], label[style*="-9999px"], sc-if + sc-if,
  svg.chart, svg[data-v2-chart] { display: none !important; }
  @media (max-width: 760px) { [data-v2-phone-secondary] { display: none !important; } }
`;
// The skip link (RC-20) is rendered off screen, so innerText reads it; the locked screens predate it.
const ADDED =
  '[data-v2-addition], [data-v2-evidence], a[href="#v2-content"] { display: none !important; }';
// The signed-in shell's links, top bar and foot link left the locked rail's design on purpose (PR a),
// as __tests__/v2/_lib/lock.ts cuts them too; tests/visual/app-shell.spec.ts checks them instead.
const SHELL =
  'nav[aria-label="Primary"], footer, nav[aria-label="Main"], [data-v2-top-bar], [data-v2-rail-plan]';

const collapse = (text: string) =>
  text
    .replace(/[●▲■○]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function visibleText(page: Page, rebuilt?: LockedScreen) {
  // On a phone the signed-in rail sits behind the top bar's menu (PR a), where the locked screens
  // drew it inline above the page: it is read with the menu open, so its words are still compared.
  await page.evaluate(() =>
    document.querySelector('[data-v2-account-shell]')?.setAttribute('data-menu', 'open'),
  );
  await page.addStyleTag({
    content: `${HIDE} ${SHELL} { display: none !important; } ${rebuilt ? ADDED : ''}`,
  });
  const text = await page.evaluate(() => document.body.innerText);
  return collapse(rebuilt ? withoutAddedText(text, rebuilt) : text);
}

/** The visible text of one element, screen-reader text left out. */
async function textOf(page: Page, selector: string) {
  await page.addStyleTag({ content: HIDE });
  return collapse(await page.locator(selector).innerText());
}

/** What the header shows with the Learn menu closed, and the footer, word for word, from the map. */
const NAV_FROM_MAP = MARKETING_NAV.map((e) => e.label).join(' ');
const footerFromMap = () =>
  [
    'crawlmouse',
    FOOTER_COPY.line,
    FOOTER_COPY.company,
    SUPPORT_EMAIL,
    'Copy address',
    // The social links' "(opens in a new tab)" is visually hidden, so innerText leaves it out.
    ...FOOTER_SOCIAL.map((l) => l.label),
    `© ${new Date().getFullYear()}`,
    ...FOOTER_COLUMNS.flatMap((c) => [c.title, ...c.items.map((i) => i.label)]),
  ].join(' ');

/** The first point where two texts part, with some context either side. */
function firstDifference(a: string, b: string): string | null {
  if (a === b) return null;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}:\n  locked:   …${a.slice(Math.max(0, i - 50), i + 70)}\n  rendered: …${b.slice(Math.max(0, i - 50), i + 70)}`;
}

for (const width of WIDTHS) {
  for (const s of SCREENS) {
    test.describe(`${s.file} at ${width}px`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme: s.scheme });

      test('the rebuilt screen reads as the locked HTML with the registered changes, spacing included', async ({
        page,
        context,
      }) => {
        test.skip(Object.hasOwn(REPLACED, s.file), REPLACED[s.file]);
        await openPreview(page, s.path);
        const rendered = await visibleText(page, s.screen);

        const lockedPage = await context.newPage();
        await lockedPage.goto(pathToFileURL(SCREEN_DIR + s.file).href, { waitUntil: 'load' });
        const locked = await visibleText(lockedPage);
        await lockedPage.close();

        expect(locked.length).toBeGreaterThan(500);
        // Each entry is read as the page text is (glyphs and runs of whitespace collapsed), and so is
        // the result, where a removed passage leaves its two neighbours' spaces side by side.
        expect(
          firstDifference(
            collapse(applyChanges(locked, s.screen, collapse, { phone: width === 390 })),
            rendered,
          ),
        ).toBeNull();
      });
    });
  }

  test.describe(`header and footer copy at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });

    test('read as footer-links.ts says, spacing included', async ({ page }) => {
      await openPreview(page, '/v2-preview/screens/home');
      expect(
        firstDifference(NAV_FROM_MAP, await textOf(page, 'nav[aria-label="Primary"]')),
      ).toBeNull();
      expect(firstDifference(footerFromMap(), await textOf(page, 'footer'))).toBeNull();
    });
  });
}
