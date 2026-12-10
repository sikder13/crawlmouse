import { test, expect, type Locator, type Page } from './pw';
import { openPreview, SCHEMES } from './pages';

/**
 * The shared primitives' finish, read where the browser computes it: the states D2's design gives a
 * control (a .15s transition, a 1px press, the blue focus ring, the 8px radius) and the card's
 * hairline and shadow. A screenshot of a page at rest shows none of these, so without this file a
 * change could drop any of them and every baseline would stay green.
 *
 * The expected values are the design file's own hex values (palette 1, research/v2-404.html, the
 * blocks copied to docs/design/v2/palette-1.css) written out as the browser reports them, not
 * read from the tokens under test.
 */
const FOCUS = { light: 'rgb(23, 87, 184)', dark: 'rgb(124, 200, 255)' } as const; // #1757b8, #7cc8ff
const HAIRLINE = { light: 'rgb(207, 216, 229)', dark: 'rgb(27, 40, 66)' } as const; // line #cfd8e5, line2 #1b2842
const CONTROL_LINE = { light: 'rgb(108, 121, 144)', dark: 'rgb(108, 120, 146)' } as const; // ctl #6c7990, #6c7892
const ACCENT = { light: 'rgb(240, 96, 42)', dark: 'rgb(255, 120, 73)' } as const; // acc #f0602a, #ff7849
const TEXT = { light: 'rgb(14, 26, 47)', dark: 'rgb(244, 239, 230)' } as const; // fg #0e1a2f, #f4efe6
const CARD_SHADOW = {
  light: 'rgba(14, 26, 47, 0.05) 0px 1px 2px 0px, rgba(14, 26, 47, 0.18) 0px 10px 28px -20px',
  dark: 'none',
} as const;
/** translateY(1px), as getComputedStyle reports it. */
const PRESSED = 'matrix(1, 0, 0, 1, 0, 1)';

const style = (l: Locator, prop: string) =>
  l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

/** Moves focus by keyboard, so :focus-visible matches as it does for a reader using Tab. */
async function tabTo(page: Page, target: Locator) {
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error('Tab never reached the control');
}

async function expectRing(page: Page, l: Locator, colour: string) {
  await tabTo(page, l);
  expect(await style(l, 'outline-style')).toBe('solid');
  expect(await style(l, 'outline-width')).toBe('2px');
  expect(await style(l, 'outline-offset')).toBe('2px');
  expect(await style(l, 'outline-color')).toBe(colour);
}

/** The control's state transition: border colour, background and filter, each over .15s. */
async function expectTransition(l: Locator) {
  const names = (await style(l, 'transition-property')).split(',').map((s) => s.trim());
  expect(names).toEqual(expect.arrayContaining(['border-color', 'background', 'filter']));
  const durations = (await style(l, 'transition-duration')).split(',').map((s) => s.trim());
  for (const [i, n] of names.entries()) {
    if (['border-color', 'background', 'filter'].includes(n)) {
      expect(durations[i % durations.length], `${n} duration`).toBe('0.15s');
    }
  }
}

/** Holds the pointer down on the control and reads the property, then lets go. */
async function whilePressed(page: Page, l: Locator, prop: string) {
  await l.hover();
  await page.mouse.down();
  try {
    let value = '';
    await expect.poll(async () => (value = await style(l, prop)), { timeout: 2_000 }).not.toBe('');
    // The transform is not transitioned, so it is final at once; the filter settles after .15s.
    await page.waitForTimeout(250);
    value = await style(l, prop);
    return value;
  } finally {
    await page.mouse.up();
  }
}

for (const scheme of SCHEMES) {
  test.describe(`primitive finish, ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });

    test('Button: 8px radius, .15s transition, 1px press, blue ring; the primary brightens on hover', async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/button');
      const primary = page.getByRole('button', { name: 'Open the fix' });
      const plain = page.getByRole('button', { name: 'Create a free account' });
      const quiet = page.getByRole('button', { name: 'Log in' });
      const link = page.getByRole('link', { name: 'What Pro includes' });

      expect(await style(primary, 'background-color')).toBe(ACCENT[scheme]);
      for (const b of [primary, plain, quiet, link]) {
        expect(await style(b, 'border-radius')).toBe('8px');
        await expectTransition(b);
        expect(await whilePressed(page, b, 'transform')).toBe(PRESSED);
        await expectRing(page, b, FOCUS[scheme]);
      }

      await primary.hover();
      await expect.poll(() => style(primary, 'filter')).toBe('brightness(1.06)');
      expect(await whilePressed(page, primary, 'filter')).toBe('brightness(0.96)');
    });

    test('Button: the primary keeps its accent edge on hover; a plain button takes the text colour', async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/button');
      const primary = page.getByRole('button', { name: 'Open the fix' });
      const plain = page.getByRole('button', { name: 'Create a free account' });
      // The vector where the two rules differ: .btn:hover gives a plain button the text colour.
      await plain.hover();
      await expect.poll(() => style(plain, 'border-top-color')).toBe(TEXT[scheme]);
      await primary.hover();
      await expect.poll(() => style(primary, 'filter')).toBe('brightness(1.06)');
      for (const side of ['top', 'right', 'bottom', 'left']) {
        expect(await style(primary, `border-${side}-color`), side).toBe(ACCENT[scheme]);
      }
    });

    test('Field: 8px radius, the control hairline, the blue ring', async ({ page }) => {
      await openPreview(page, '/v2-preview/field');
      const input = page.getByLabel('Email');
      expect(await style(input, 'border-radius')).toBe('8px');
      expect(await style(input, 'border-top-color')).toBe(CONTROL_LINE[scheme]);
      await expectRing(page, input, FOCUS[scheme]);
    });

    test('Select: 8px radius and the blue ring', async ({ page }) => {
      await openPreview(page, '/v2-preview/select');
      const select = page.locator('select').first();
      expect(await style(select, 'border-radius')).toBe('8px');
      await expectRing(page, select, FOCUS[scheme]);
    });

    test('Card: 8px radius, the design’s hairline and shadow; a door card takes the ring', async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/card');
      const raised = page.getByText('158 product pages share this template.').locator('..');
      expect(await style(raised, 'border-radius')).toBe('8px');
      expect(await style(raised, 'border-top-color')).toBe(HAIRLINE[scheme]);
      expect(await style(raised, 'box-shadow')).toBe(CARD_SHADOW[scheme]);
      await expectRing(page, page.getByRole('link', { name: /Crawler access/ }), FOCUS[scheme]);
    });
  });
}

test.describe('primitive finish, the Button’s own face', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('a Button inside a kept page’s v1 body is set in Plex Sans, not the body’s Geist', async ({
    page,
  }) => {
    // A kept page's body is v1 content in Geist (KeptShell's `font-sans` canvas). Every Button on
    // it today sits in the v2 header or keep bar, which are Plex already, so inheriting would pass
    // there too. The vector where the two differ: the same Button placed in a Geist body. No kept
    // preview is untoned any more (/bot took the legal shell in #341, /status a shell of its own),
    // so the body is built here with the shell's own canvas class, inside a kept page. /blog is
    // drawn in KeptShell (BlogShell), the one shell that sets data-v2-kept; the legal shell does not.
    await openPreview(page, '/kept-preview/blog');
    const seen = await page.evaluate(() => {
      const first = (el: Element) =>
        (getComputedStyle(el).fontFamily.split(',')[0] ?? '').replace(/["']/g, '').trim();
      const kept = document.querySelector('[data-v2-kept]');
      const body = document.createElement('div');
      body.className = 'font-sans';
      kept?.append(body);
      const button = Array.from(kept?.querySelectorAll('a, button') ?? []).find(
        (el) => (el.textContent ?? '').trim() === 'Log in',
      );
      if (!kept || !button) return null;
      const copy = button.cloneNode(true) as Element;
      body.prepend(copy);
      return { body: first(body), original: first(button), placed: first(copy) };
    });
    expect(seen, 'the kept page has a Geist body and a Log in Button').not.toBeNull();
    expect(seen?.body).toBe('Geist');
    expect(seen?.original).toBe('IBM Plex Sans');
    expect(seen?.placed).toBe('IBM Plex Sans');
  });
});

test.describe('primitive finish, reduced motion', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('a pressed Button does not move', async ({ page }) => {
    // reducedMotion is a context option, not a test.use one: set on the page, as layout.spec does.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
      true,
    );
    await openPreview(page, '/v2-preview/button');
    const primary = page.getByRole('button', { name: 'Open the fix' });
    expect(await whilePressed(page, primary, 'transform')).toBe('none');
  });

  test('the same Button moves 1px when motion is allowed (the check above can fail)', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    await openPreview(page, '/v2-preview/button');
    const primary = page.getByRole('button', { name: 'Open the fix' });
    expect(await whilePressed(page, primary, 'transform')).toBe(PRESSED);
    await context.close();
  });
});

/**
 * Pricing's buttons as pricing-hifi.html draws them (notes 110, 111): the closing form's button and
 * the feature table's Pro button are `btn acc` (section.final, :767), and Agency, not on sale, is a
 * dimmed `span.btn` with aria-disabled in its card and in the table (:726, :767). Production drew
 * the first two plain and Agency as a live "Start free" link. A screenshot under the tolerance can
 * hold either, so the computed values are read here.
 */
for (const scheme of SCHEMES) {
  test.describe(`Pricing's closing button, ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });

    test('Start the audit is the accent button, fill and edge', async ({ page }) => {
      await openPreview(page, '/v2-preview/screens/pricing');
      const start = page.getByRole('button', { name: 'Start the audit' });
      await expect(start).toHaveCount(1);
      expect(await style(start, 'background-color')).toBe(ACCENT[scheme]);
      expect(await style(start, 'border-top-color')).toBe(ACCENT[scheme]);
    });

    test("the feature table's Pro button is the accent, as the file's last row draws it", async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/screens/pricing');
      const pro = page.getByRole('table').getByRole('link', { name: 'Start with 14 days of Pro' });
      await expect(pro).toHaveCount(1);
      expect(await style(pro, 'background-color')).toBe(ACCENT[scheme]);
      expect(await style(pro, 'border-top-color')).toBe(ACCENT[scheme]);
    });

    test('Agency, not on sale: the card and the table draw the file’s dimmed, disabled button', async ({
      page,
    }) => {
      await openPreview(page, '/v2-preview/screens/pricing?agency=closed');
      for (const where of [page.getByRole('group', { name: 'Agency' }), page.getByRole('table')]) {
        const waiting = where.getByText('Opens shortly', { exact: true });
        await expect(waiting).toHaveCount(1);
        expect(await waiting.evaluate((el) => el.tagName)).toBe('SPAN');
        await expect(waiting).toHaveAttribute('aria-disabled', 'true');
        expect(await style(waiting, 'opacity')).toBe('0.6');
        expect(await style(waiting, 'cursor')).toBe('default');
        await expect(where.getByRole('link', { name: 'Start free' })).toHaveCount(0);
      }
    });
  });
}
