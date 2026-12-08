import { expect, test, type Locator, type Page } from '@playwright/test';

// The error pages in a real browser (page gate step 3, tests/e2e/error-pages.config.ts). A 404 is
// reached by an address no page links to, so each test opens it by URL; every way out is a click,
// and each must land on a page that answers 200, with Back returning to the 404.

const MISSING = '/no-page-has-this-address';

const H1_404 = 'This page isn’t here';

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
 * Opens the 404 and waits for its v2 screen: the island draws it in the browser (NotFoundIsland), so
 * until then the page holds only the plain fallback.
 */
async function open404(page: Page) {
  const answer = await page.goto(MISSING);
  await page.locator('[data-v2-shell]').waitFor();
  return answer;
}

async function leaveBy(page: Page, h1: string, exit: Exit) {
  await open404(page);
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
