import { expect, test, type Locator, type Page } from '@playwright/test';

// The error pages in a real browser (page gate step 3, tests/e2e/error-pages.config.ts). Each screen
// is opened by URL, as nothing links to an error; every way out is a click, and each must land on a
// page that answers 200, with Back returning to the screen.
//
// The screens of this lane, and where each is reached:
//   1 the site 404              /no-page-has-this-address
//   2 the audit 404             /audit/<not an id>/overview
//   3 the audit error           /audit/<an id>/overview: the build's Supabase (.env.ci, 127.0.0.1:54321)
//                               refuses the read, so the page's boundary shows
//   5 the signed-in error       its preview (V2_PREVIEW_ON_NEXT_START, set by the config): a signed-in
//                               page that throws needs an account this run does not have
//   7 the last-resort error     not reached: it shows only when the root layout itself fails, which no
//                               address here can cause; __tests__/v2/global-error.dom.test.tsx covers it

const MISSING = '/no-page-has-this-address';
const BAD_AUDIT = '/audit/not-an-audit-id/overview';
const AUDIT = '/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11/overview';
const SIGNED_IN_ERROR = '/v2-preview/screens/error';

const H1_404 = 'This page isn’t here';
const H1_AUDIT_404 = 'We can’t show this audit.';
const H1_AUDIT_ERROR = 'This page did not load in time.';
const H1_SIGNED_IN_ERROR = 'This page stopped with an error.';

interface Exit {
  name: string;
  href: string;
  /** The header menu button to open first, when the link sits in a closed menu. */
  menu: string | null;
}

/** Every same-origin link on the page, in document order, with the menu that holds it. */
async function exitsOf(page: Page): Promise<Exit[]> {
  return page.evaluate(() => {
    const out: { name: string; href: string; menu: string | null }[] = [];
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.hash !== '') continue;
      const list = a.closest('[id]');
      const button = list
        ? document.querySelector<HTMLButtonElement>(`button[aria-controls="${list.id}"]`)
        : null;
      out.push({
        name: (a.textContent ?? '').trim(),
        href: url.pathname + url.search,
        menu: button ? (button.textContent ?? '').trim() : null,
      });
    }
    return out;
  });
}

/** The link to click for an exit: the visible one with its name and address. */
function linkOf(page: Page, exit: Exit): Locator {
  return page
    .locator(`a[href="${exit.href}"]`)
    .filter({ hasText: exit.name })
    .filter({ visible: true })
    .first();
}

/**
 * Opens a screen and waits for its v2 shell: a 404's island draws it in the browser (NotFoundIsland),
 * so until then the page holds only the plain fallback.
 */
async function openAt(page: Page, path: string) {
  const answer = await page.goto(path);
  await page.locator('[data-v2-shell]').waitFor();
  return answer;
}

const open404 = (page: Page) => openAt(page, MISSING);

/**
 * What the page's head tells a search engine, once the page's own metadata has streamed in: every
 * canonical, and every robots tag (Next adds its own plain "noindex" to a 404 beside the page's).
 */
const headOf = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  return page.evaluate(() => ({
    canonicals: document.querySelectorAll('link[rel="canonical"]').length,
    robots: Array.from(document.querySelectorAll('meta[name="robots"]'), (m) =>
      (m.getAttribute('content') ?? '').trim(),
    ).sort(),
  }));
};

async function leaveBy(page: Page, h1: string, exit: Exit, path = MISSING) {
  await openAt(page, path);
  await expect(page.locator('h1')).toHaveText(h1);
  if (exit.menu !== null) await page.getByRole('button', { name: exit.menu }).click();
  const link = linkOf(page, exit);
  if ((await link.count()) === 0) return false;
  await link.click();
  await page.waitForURL((u) => u.pathname + u.search === exit.href);
  const answer = await page.request.get(exit.href);
  expect(answer.status(), `${exit.name} → ${exit.href}`).toBe(200);
  await page.goBack();
  await page.locator('[data-v2-shell]').waitFor();
  await expect(page.locator('h1')).toHaveText(h1);
  return true;
}

/** Clicks every same-origin link the screen shows and returns how many it could click. */
async function leaveByEvery(page: Page, path: string, h1: string) {
  await openAt(page, path);
  let clicked = 0;
  for (const exit of await exitsOf(page)) {
    if (await leaveBy(page, h1, exit, path)) clicked += 1;
  }
  return clicked;
}

test.describe('the site 404', () => {
  test('answers 404 with the design’s page: one H1, the address form, one primary', async ({
    page,
  }) => {
    const answer = await open404(page);
    expect(answer?.status()).toBe(404);
    await expect(page.locator('h1')).toHaveText(H1_404);
    await expect(page.getByLabel('Audit a site: type its address')).toBeVisible();
    const primary = page.locator('[data-v2-primary]');
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveText('Start the audit');
    await expect(page.getByRole('heading', { name: 'The usual reasons' })).toBeVisible();
  });

  test('leaves by every link it shows, each landing on a page that answers 200', async ({
    page,
  }) => {
    // One click, one 200 check and one Back per link: about 1.3s each, and the footer grows with the
    // site (29.4s for 23 links after #320), so the 30s default is the wrong budget for this one test.
    test.setTimeout(120_000);
    await open404(page);
    const exits = await exitsOf(page);
    // The content's three, the header's Log in, and at least the footer's columns.
    expect(exits.map((e) => e.href)).toEqual(
      expect.arrayContaining(['/pricing', '/help', '/login', '/']),
    );
    let clicked = 0;
    for (const exit of exits) {
      if (await leaveBy(page, H1_404, exit)) clicked += 1;
    }
    // A link hidden at this width (the header's nav on a phone) is not clickable, and is not counted.
    expect(clicked).toBeGreaterThanOrEqual(10);
  });

  test('the form refuses a non-address in place and keeps focus in the field', async ({ page }) => {
    await open404(page);
    const field = page.getByLabel('Audit a site: type its address');
    await field.fill('not an address');
    await field.press('Enter');
    // The form's own alert: Next's route announcer is a second one on every page.
    await expect(page.locator('form[aria-label="Audit a site"] [role="alert"]')).not.toBeEmpty();
    await expect(field).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${MISSING}$`));
  });

  test('Tab reaches the field, then Start the audit, then Pricing, Help and log in', async ({
    page,
  }) => {
    await open404(page);
    const order: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab');
      order.push(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el) return '';
          if (el instanceof HTMLInputElement) return `field:${el.labels?.[0]?.textContent ?? ''}`;
          return (el.textContent ?? '').trim();
        }),
      );
    }
    const from = order.indexOf('field:Audit a site: type its address');
    expect(from).toBeGreaterThan(-1);
    expect(order.slice(from, from + 5)).toEqual([
      'field:Audit a site: type its address',
      'Start the audit',
      'Pricing',
      'Help',
      'log in',
    ]);
  });
});

test.describe('the reason card’s finish', () => {
  // D2's card (research/v2-404.html `.cd.ecard`, palette 1): the 8px radius, the `line` hairline and
  // the two-layer shadow in light, the fainter `line2` and no shadow in dark. The values are D2's,
  // written out as the browser reports them, not read from the tokens under test.
  const FINISH = {
    light: {
      line: 'rgb(207, 216, 229)', // line #cfd8e5
      shadow: 'rgba(14, 26, 47, 0.05) 0px 1px 2px 0px, rgba(14, 26, 47, 0.18) 0px 10px 28px -20px',
    },
    dark: { line: 'rgb(27, 40, 66)', shadow: 'none' }, // line2 #1b2842
  } as const;

  for (const scheme of ['light', 'dark'] as const) {
    test(`the site 404’s card has D2’s radius, hairline and shadow, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open404(page);
      const card = page.getByRole('region', { name: 'The usual reasons' });
      const seen = await card.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { radius: cs.borderTopLeftRadius, line: cs.borderTopColor, shadow: cs.boxShadow };
      });
      expect(seen).toEqual({ radius: '8px', ...FINISH[scheme] });
    });
  }
});

test.describe('D2’s type on the error pages', () => {
  // D2's v2-404.html, measured there at both widths: `.emain h1 {font: 600 clamp(28px, 4vw, 40px)/1.15}`
  // gives 40px at 1280 on all four. At 390, the pages in the marketing shell take D2's frame rule
  // `.d2 #frame main h1 {font-size: 22px; line-height: 1.25}`, which outranks it; the signed-in Error
  // is outside that frame and keeps 28px. Written out as the browser reports them. A reference with
  // an id is `class="ref num"`, the numeric face (Plex Mono) with tabular figures.
  const DESKTOP = { size: '40px', line: '46px' };
  const SHELL = { 1280: DESKTOP, 390: { size: '22px', line: '27.5px' } } as const;
  const SIGNED_IN = { 1280: DESKTOP, 390: { size: '28px', line: '32.2px' } } as const;

  for (const [name, path, h1, want] of [
    ['the site 404', MISSING, H1_404, SHELL],
    ['the audit 404', BAD_AUDIT, H1_AUDIT_404, SHELL],
    ['the audit error', AUDIT, H1_AUDIT_ERROR, SHELL],
    ['the signed-in error', SIGNED_IN_ERROR, H1_SIGNED_IN_ERROR, SIGNED_IN],
  ] as const) {
    test(`${name}’s H1 is D2’s size at this width`, async ({ page }) => {
      await openAt(page, path);
      const heading = page.locator('h1');
      await expect(heading).toHaveText(h1);
      const width = page.viewportSize()!.width as keyof typeof want;
      const seen = await heading.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { size: cs.fontSize, line: cs.lineHeight };
      });
      expect(seen).toEqual(want[width]);
    });
  }

  test('the signed-in error’s reference is set in Plex Mono, with tabular figures', async ({
    page,
  }) => {
    await openAt(page, SIGNED_IN_ERROR);
    const reference = page.locator('p', { hasText: /^Reference: / });
    await expect(reference).toHaveCount(1);
    const seen = await reference.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { family: cs.fontFamily, numeric: cs.fontVariantNumeric };
    });
    expect(seen.family).toMatch(/Plex.?Mono/i);
    expect(seen.family).not.toMatch(/Plex.?Sans/i);
    expect(seen.numeric).toBe('tabular-nums');
  });
});

test.describe('the 404s’ heads', () => {
  // A 404 is no page of the site: no canonical, and not indexed. Without its own metadata the audit
  // 404 took the root layout's, the home page's canonical and "index, follow".
  for (const [name, path] of [
    ['the site 404', MISSING],
    ['the audit 404', BAD_AUDIT],
  ] as const) {
    test(`${name} has no canonical and asks not to be indexed`, async ({ page }) => {
      const answer = await openAt(page, path);
      expect(answer?.status()).toBe(404);
      expect(await headOf(page)).toEqual({ canonicals: 0, robots: ['noindex', 'noindex, follow'] });
    });
  }
});

test.describe('the audit 404', () => {
  test('answers 404 with the design’s page: Log in is the one primary', async ({ page }) => {
    const answer = await openAt(page, BAD_AUDIT);
    expect(answer?.status()).toBe(404);
    await expect(page.locator('h1')).toHaveText(H1_AUDIT_404);
    const primary = page.locator('[data-v2-primary]');
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveText('Log in');
  });

  test('leaves by every link it shows, each landing on a page that answers 200', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    expect(await leaveByEvery(page, BAD_AUDIT, H1_AUDIT_404)).toBeGreaterThanOrEqual(8);
  });
});

test.describe('the audit error', () => {
  test('says the page did not load, with the public header and the footer', async ({ page }) => {
    await openAt(page, AUDIT);
    await expect(page.locator('h1')).toHaveText(H1_AUDIT_ERROR);
    const header = page.locator('header');
    await expect(header.getByRole('link', { name: 'Log in' })).toBeVisible();
    await expect(page.locator('footer')).toBeVisible();
    await expect(page.locator('footer a[href="/privacy"]')).toHaveCount(1);
  });

  test('Try again reads the page from the server again', async ({ page }) => {
    await openAt(page, AUDIT);
    await expect(page.locator('h1')).toHaveText(H1_AUDIT_ERROR);
    // router.refresh() asks the server for the route's payload: a request to the same address
    // marked as a React Server Components request. A reset alone sends none.
    const reread = page.waitForRequest(
      (r) => new URL(r.url()).pathname === AUDIT && r.headers()['rsc'] === '1',
      { timeout: 10_000 },
    );
    await page.getByRole('button', { name: 'Try again' }).click();
    await reread;
    // The read still fails here, so the page says so again.
    await expect(page.locator('h1')).toHaveText(H1_AUDIT_ERROR);
  });

  test('leaves by every link it shows, each landing on a page that answers 200', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    expect(await leaveByEvery(page, AUDIT, H1_AUDIT_ERROR)).toBeGreaterThanOrEqual(8);
  });
});

test.describe('the signed-in error', () => {
  test('names the error, mails support with the page filled in, and Try again reloads', async ({
    page,
  }) => {
    await openAt(page, SIGNED_IN_ERROR);
    await expect(page.locator('h1')).toHaveText(H1_SIGNED_IN_ERROR);
    const mail = page.getByRole('link', { name: 'Email support' });
    const href = (await mail.getAttribute('href')) ?? '';
    expect(href.startsWith('mailto:support@crawlmouse.com?')).toBe(true);
    expect(decodeURIComponent(href)).toContain('Page: /sites/');
    const reloaded = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Try again' }).click();
    await reloaded;
    await expect(page.locator('h1')).toHaveText(H1_SIGNED_IN_ERROR);
  });
});
