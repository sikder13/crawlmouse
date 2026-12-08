import { test, expect, type Page } from './pw';
import { HEIGHT, openPreview } from './pages';

/**
 * Pricing's motion and card finish, as the approved file draws them (note 091,
 * `d1/research/pricing-hifi.html`, 2 Dec). Read as computed styles in a browser, so a rebuild that
 * drops a transition, the lift or the glow fails here, not only in a screenshot within tolerance.
 * Values are the file's: cards 0.35s on transform, box-shadow and border-color; the lift -6px; the
 * price -2px; the Pro rim at 0.55 at rest and 1 lit; the switch 0.2s; buttons 0.15s.
 */
const PATH = '/v2-preview/screens/pricing';
const card = (page: Page, tier: string) =>
  page.locator(`section[aria-label="Plans"] > [aria-labelledby="plan-${tier}"]`);

const style = (page: Page, tier: string, pseudo?: string) =>
  card(page, tier).evaluate((el, p) => {
    const s = getComputedStyle(el, p ?? null);
    return {
      transitionProperty: s.transitionProperty,
      transitionDuration: s.transitionDuration,
      transform: s.transform,
      opacity: s.opacity,
      borderRadius: s.borderTopLeftRadius,
      boxShadow: s.boxShadow,
    };
  }, pseudo);

const price = (page: Page, tier: string) =>
  card(page, tier)
    .locator('[data-v2-bill="price"]')
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return { transform: s.transform, transition: s.transitionProperty, text: el.textContent };
    });

/** Waits out a 0.35s transition: the computed value is read once it has settled. */
const settle = (page: Page) => page.waitForTimeout(600);

for (const width of [1280, 390] as const) {
  test.describe(`Pricing motion at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });

    test('the plan cards carry the file transitions, radius and raised finish', async ({
      page,
    }) => {
      await openPreview(page, PATH);
      for (const tier of ['free', 'pro', 'agency']) {
        const s = await style(page, tier);
        const props = s.transitionProperty.split(', ');
        const durs = s.transitionDuration.split(', ');
        const at = (p: string) => durs[props.indexOf(p)];
        expect(props).toEqual(expect.arrayContaining(['transform', 'box-shadow', 'border-color']));
        expect([at('transform'), at('box-shadow'), at('border-color')]).toEqual([
          '0.35s',
          '0.35s',
          '0.35s',
        ]);
        expect(s.borderRadius).toBe('14px');
        expect(s.boxShadow).not.toBe('none');
      }
      // The Pro card's rim shows at rest; the others' only when lit.
      expect((await style(page, 'pro', '::before')).opacity).toBe('0.55');
      expect((await style(page, 'free', '::before')).opacity).toBe('0');
    });

    test('the switch and the buttons transition as the file does', async ({ page }) => {
      await openPreview(page, PATH);
      const link = page.locator('[data-v2-interval="year"]');
      const t = await link.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.transitionProperty, s.transitionDuration];
      });
      expect(t).toEqual(['background, color', '0.2s, 0.2s']);
      const btn = card(page, 'free').locator('a, button').first();
      const b = await btn.evaluate((el) => getComputedStyle(el).transitionDuration);
      expect(b.split(', ').every((d) => d === '0.15s')).toBe(true);
      expect((await price(page, 'pro')).transition).toContain('opacity');
    });
  });
}

test.describe('Pricing hover and switch, at 1280px', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  test('hovering a card lifts it 6px, raises its price 2px and lights its glow', async ({
    page,
  }) => {
    await openPreview(page, PATH);
    await card(page, 'pro').hover();
    await settle(page);
    expect((await style(page, 'pro')).transform).toBe('matrix(1, 0, 0, 1, 0, -6)');
    expect((await price(page, 'pro')).transform).toBe('matrix(1, 0, 0, 1, 0, -2)');
    expect((await style(page, 'pro', '::after')).opacity).toBe('1');
    expect((await style(page, 'pro', '::before')).opacity).toBe('1');
    // The card not under the pointer stays down.
    expect((await style(page, 'free')).transform).toBe('none');
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`in ${colorScheme}, the Pro card keeps its own shadow lifted, as the file's later rule does; the others take the lifted one`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await openPreview(page, PATH);
      const proShadow = 'rgba(0, 0, 0, 0.3) 0px 24px 60px 0px';
      expect((await style(page, 'pro')).boxShadow).toBe(proShadow);
      await card(page, 'pro').hover();
      await settle(page);
      expect((await style(page, 'pro')).transform).toBe('matrix(1, 0, 0, 1, 0, -6)');
      expect((await style(page, 'pro')).boxShadow).toBe(proShadow);
      await card(page, 'free').hover();
      await settle(page);
      expect((await style(page, 'free')).boxShadow).toBe(
        'rgba(255, 255, 255, 0.06) 0px 1px 0px 0px inset, rgba(0, 0, 0, 0.6) 0px 30px 60px -20px',
      );
    });
  }

  test('each plan card is a tab stop before its button, with the 2px focus ring in the second colour', async ({
    page,
  }) => {
    await openPreview(page, PATH);
    const free = card(page, 'free');
    expect(await free.getAttribute('tabindex')).toBe('0');
    await free.focus();
    await page.keyboard.press('Tab');
    const inside = await free.evaluate((el) => el.contains(document.activeElement));
    expect(inside).toBe(true);
    await free.focus();
    const ring = await free.evaluate((el) => {
      const s = getComputedStyle(el);
      const probe = document.createElement('span');
      probe.style.color = 'var(--v2-m2-sec)';
      el.appendChild(probe);
      const sec = getComputedStyle(probe).color;
      probe.remove();
      return { width: s.outlineWidth, style: s.outlineStyle, color: s.outlineColor, sec };
    });
    expect([ring.width, ring.style]).toEqual(['2px', 'solid']);
    expect(ring.color).toBe(ring.sec);
  });

  test('the glow follows the pointer across the card', async ({ page }) => {
    await openPreview(page, PATH);
    const box = (await card(page, 'agency').boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 50);
    const mx = await card(page, 'agency').evaluate((el) => el.style.getPropertyValue('--v2-m2-mx'));
    expect(mx).toBe('40px');
  });

  test('Yearly swaps the prices in place, with no page load', async ({ page }) => {
    await openPreview(page, PATH);
    await page.evaluate(() => ((window as { stay?: number }).stay = 1));
    expect((await price(page, 'pro')).text).toBe('$19');
    await page.locator('[data-v2-interval="year"]').click();
    await expect(card(page, 'pro').locator('[data-v2-bill="price"]')).toHaveText('$190');
    expect(await page.evaluate(() => (window as { stay?: number }).stay)).toBe(1);
    expect(new URL(page.url()).searchParams.get('interval')).toBe('year');
    await expect(page.locator('[data-v2-interval="year"]')).toHaveAttribute('aria-current', 'page');
  });

  test('under reduced motion nothing lifts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPreview(page, PATH);
    await card(page, 'pro').hover();
    await settle(page);
    expect((await style(page, 'pro')).transform).toBe('none');
    expect((await price(page, 'pro')).transform).toBe('none');
  });
});

/**
 * The buttons' own states, on both pages that port the approved files (note 095): the transition is
 * on the button at rest, not only while hovered, so leaving a button eases back too; a press moves it
 * down 1px. Measured on production before this change: 0s at rest on both pages.
 */
test.describe("Home's and Pricing's buttons, at 1280px", () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });
  for (const [name, path, root] of [
    ['Home', '/v2-preview/screens/home', '[data-v2-home]'],
    ['Pricing', PATH, '[data-v2-pricing]'],
  ] as const) {
    test(`${name}: transition at rest, and a press moves the button down 1px`, async ({ page }) => {
      await openPreview(page, path);
      const btn = page.locator(`${root} main [class*="btn"]`).first();
      await btn.scrollIntoViewIfNeeded();
      const rest = await btn.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.transitionProperty, s.transitionDuration];
      });
      expect(rest[0]).toContain('border-color');
      expect(rest[1]!.split(', ').every((d) => d === '0.15s')).toBe(true);
      const box = (await btn.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const pressed = await btn.evaluate((el) => getComputedStyle(el).transform);
      await page.mouse.up();
      expect(pressed).toBe('matrix(1, 0, 0, 1, 0, 1)');
    });
  }
});
