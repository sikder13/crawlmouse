import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from './pw';
import { HEIGHT, PREVIEWS, SCHEMES, WIDTHS, openPreview } from './pages';

const AXE = createRequire(
  fileURLToPath(new URL('../../apps/web/package.json', import.meta.url)),
).resolve('axe-core/axe.min.js');

/**
 * The orange "mouse" of the wordmark is a logotype. WCAG 1.4.3 sets no contrast minimum for
 * logotypes, but axe cannot tell a logotype from text, so that element is left out of the scan.
 * A page shows the wordmark once per brand link (the header's, and the footer's where there is
 * one); a test below checks the selector matches exactly one "mouse" inside each brand link and
 * nothing else.
 */
const WORDMARK_ACCENT = '[data-v2-wordmark] > span';
const BRAND_LINK = 'a[aria-label="Crawlmouse home"]';
/**
 * The same logotype drawn where it is not a link: the chrome of Home's example window
 * (`data-v2-brand`), whose "mouse" is a <b>.
 */
const DRAWN_WORDMARK_ACCENT = '[data-v2-brand] b';

/**
 * The proof page is the one page drawn without Crawlmouse's header: an agency shows it to its client
 * (docs/specs/v2/31-agency.md, "The proof page"), and its root carries `data-v2-proof`. It has no
 * brand link and no wordmark, so the scan has nothing to leave out; that is checked, not assumed.
 */
const PROOF_PAGE = '[data-v2-proof]';

async function expectWordmarkExclusionIsTheWordmarkOnly(page: Page) {
  const brands = await page.locator(BRAND_LINK).count();
  if ((await page.locator(PROOF_PAGE).count()) > 0) {
    expect(brands, 'the proof page shows no brand link').toBe(0);
    expect(await page.locator(WORDMARK_ACCENT).count(), 'nor a wordmark').toBe(0);
    return;
  }
  expect(brands, 'a page shows the brand link').toBeGreaterThan(0);
  expect(
    await page.locator(WORDMARK_ACCENT).count(),
    'the axe exclusion is the wordmark only',
  ).toBe(brands);
  const perLink = await page
    .locator(BRAND_LINK)
    .evaluateAll((links, sel) => links.map((l) => l.querySelectorAll(sel).length), WORDMARK_ACCENT);
  expect(perLink, 'one accent in each brand link').toEqual(Array<number>(brands).fill(1));
  await expect(page.locator(WORDMARK_ACCENT)).toHaveText(Array<string>(brands).fill('mouse'));
}

interface Finding {
  id: string;
  impact: string | null;
  help: string;
  nodes: string[];
}

/** Findings axe is sure of, and findings it could not decide (`incomplete`). */
async function axe(
  page: Page,
  scope = 'body',
): Promise<{ violations: Finding[]; incomplete: Finding[] }> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(
    async ([exclude, include]) => {
      type Raw = { id: string; impact: string | null; help: string; nodes: { target: string[] }[] };
      const w = window as unknown as {
        axe: {
          run: (ctx: unknown, opts: unknown) => Promise<{ violations: Raw[]; incomplete: Raw[] }>;
        };
      };
      const r = await w.axe.run(
        { include: [[include]], exclude: [[exclude], ['nextjs-portal']] },
        { resultTypes: ['violations', 'incomplete'] },
      );
      const flat = (list: Raw[]) =>
        list.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.map((n) => n.target.join(' ')),
        }));
      return { violations: flat(r.violations), incomplete: flat(r.incomplete) };
    },
    [`${WORDMARK_ACCENT}, ${DRAWN_WORDMARK_ACCENT}`, scope] as const,
  );
}

const serious = (f: Finding) => f.impact === 'serious' || f.impact === 'critical';

/**
 * axe, in three passes. First the page as rendered. Then with the decorative link map and the grade
 * history chart hidden (axe cannot see the background behind their text) and every scroll region scrolled
 * to its far end (axe cannot judge a column scrolled out of view), then scrolled halfway. A
 * violation at any impact in any pass fails, and so does a serious finding axe could not decide
 * in every pass.
 */
async function axePasses(page: Page, scope = 'body') {
  const first = await axe(page, scope);
  // The grade history chart (data-v2-chart) likewise: axe cannot find the background behind SVG
  // text. Its labels are --v2-mut and --v2-fg2 on --v2-s1, pairs tokens.test.ts holds to 4.5:1.
  await page.addStyleTag({
    content: 'svg[data-v2-map], svg[data-v2-chart] { visibility: hidden !important; }',
  });
  // Home (data-v2-home) draws decoration over and behind its text: aria-hidden layers (the
  // atmosphere, the crawler lanes, the thread between chapters, the closing echo), pseudo
  // elements (pill dots, switch knobs, the counters' sweep, the plan cards' glow) and gradient
  // washes (the phone readout's fade, the featured cards' tint). axe cannot find
  // a background through them. The first pass runs with them; these passes take them away, so
  // each text's contrast is measured against the surface it sits on, and a failure still counts.
  await page.addStyleTag({
    content:
      '[data-v2-home] [aria-hidden="true"] { visibility: hidden !important; } ' +
      '[data-v2-home] *::before, [data-v2-home] *::after { content: none !important; } ' +
      '[data-v2-home] * { background-image: none !important; } ' +
      // Pricing's plan cards (role group) carry the same glow and rim, and the Pro card a gradient fill.
      '[data-v2-pricing] [role="group"]::before, [data-v2-pricing] [role="group"]::after { content: none !important; } ' +
      '[data-v2-pricing] [role="group"] { background-image: none !important; }',
  });
  await page.evaluate(() => {
    document.querySelectorAll('[data-v2-scroll-region]').forEach((r) => {
      (r as HTMLElement).scrollLeft = (r as HTMLElement).scrollWidth;
    });
  });
  const second = await axe(page, scope);
  // A third pass with each region scrolled halfway: an item in the middle of a strip wider than
  // two screens (the segment tabs on a phone) is cut at both ends, and whole here.
  await page.evaluate(() => {
    document.querySelectorAll('[data-v2-scroll-region]').forEach((r) => {
      const el = r as HTMLElement;
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    });
  });
  const third = await axe(page, scope);
  const undecided = (r: { incomplete: Finding[] }) =>
    new Set(r.incomplete.filter(serious).flatMap((f) => f.nodes.map((n) => `${f.id} ${n}`)));
  const later = [undecided(second), undecided(third)];
  return {
    violations: [...first.violations, ...second.violations, ...third.violations],
    undecided: [...undecided(first)].filter((n) => later.every((l) => l.has(n))),
  };
}

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`axe at ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const p of PREVIEWS) {
        test(`${p.name}: no violations at any impact`, async ({ page }) => {
          // A page that plays a timeline (registry `capture: 'screen'`, Home) is checked at its
          // final frame: mid-timeline a chapter is still fading in, and axe reads its text at part
          // opacity, so the result would depend on the runner's speed (seen in CI, dark, Home).
          if ('capture' in p && p.capture === 'screen')
            await page.emulateMedia({ reducedMotion: 'reduce' });
          await openPreview(page, p.path);
          await expectWordmarkExclusionIsTheWordmarkOnly(page);
          const { violations, undecided } = await axePasses(page);
          expect(violations).toEqual([]);
          expect(undecided).toEqual([]);
        });
      }
    });
  }
}

/**
 * The focused element, and whether its focus ring is visible: an outline at least 2px wide,
 * opaque, at least 3:1 against the colour it is drawn over (WCAG 1.4.11 non-text contrast), and
 * not cut off by an ancestor that hides or scrolls its overflow.
 */
async function focusedStop(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    if (el.tagName.toLowerCase() === 'nextjs-portal')
      return { key: 'nextjs-portal', kind: 'dev', ring: true };
    const cs = getComputedStyle(el);
    const rgba = (c: string) => {
      const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c);
      return m
        ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
        : null;
    };
    const lum = ([r, g, b]: number[]) => {
      const ch = (v: number) => {
        const x = v / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * ch(r ?? 0) + 0.7152 * ch(g ?? 0) + 0.0722 * ch(b ?? 0);
    };
    // The colour the ring is drawn over: the element's own background for an inset ring,
    // otherwise the nearest ancestor with an opaque background.
    let host: Element | null = parseFloat(cs.outlineOffset) < 0 ? el : el.parentElement;
    let bg = [255, 255, 255, 1];
    for (; host; host = host.parentElement) {
      const c = rgba(getComputedStyle(host).backgroundColor);
      if (c && (c[3] ?? 0) >= 0.99) {
        bg = c;
        break;
      }
    }
    const ringColour = rgba(cs.outlineColor);
    const [hi, lo] = ringColour ? [lum(ringColour), lum(bg)].sort((a, b) => b - a) : [0, 0];
    const contrast = ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
    // The ring's outer box must not be cut off by an ancestor that hides or scrolls overflow.
    // An inset ring (negative offset) reaches no further than the element itself.
    const reach = Math.max(0, parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth));
    const box = el.getBoundingClientRect();
    const ring = {
      l: box.left - reach,
      r: box.right + reach,
      t: box.top - reach,
      b: box.bottom + reach,
    };
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const ac = getComputedStyle(a);
      const clips =
        ac.overflowX !== 'visible' || ac.overflowY !== 'visible' || ac.clipPath !== 'none';
      if (!clips) continue;
      const ab = a.getBoundingClientRect();
      if (
        ring.l < ab.left - 0.5 ||
        ring.r > ab.right + 0.5 ||
        ring.t < ab.top - 0.5 ||
        ring.b > ab.bottom + 0.5
      ) {
        clipped = true;
        break;
      }
    }
    const outline =
      !clipped &&
      cs.outlineStyle !== 'none' &&
      parseFloat(cs.outlineWidth) >= 2 &&
      ringColour !== null &&
      (ringColour[3] ?? 0) >= 0.99 &&
      contrast >= 3;
    const kind = el.hasAttribute('data-v2-button')
      ? `button:${el.tagName.toLowerCase()}`
      : el.hasAttribute('data-v2-card')
        ? 'card'
        : el.hasAttribute('data-v2-scroll-region')
          ? 'scroll-region'
          : el.tagName.toLowerCase() === 'input'
            ? 'field'
            : el.getAttribute('aria-label') === 'Crawlmouse home'
              ? 'brand'
              : el.tagName.toLowerCase();
    const all = Array.from(document.querySelectorAll('*'));
    return {
      key: `${kind}#${all.indexOf(el)}${clipped ? ' CLIPPED' : ''} ${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor} on rgb(${bg.slice(0, 3).join(', ')}) = ${contrast.toFixed(2)}:1`,
      kind,
      ring: outline,
    };
  });
}

/** Tab through the page; return each focused element and whether its focus ring is visible. */
async function tabStops(page: Page, max = 240) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const stops: { key: string; kind: string; ring: boolean }[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const s = await focusedStop(page);
    if (!s) return stops;
    if (stops.some((x) => x.key.split(' ')[0] === s.key.split(' ')[0])) return stops;
    if (s.kind !== 'dev') stops.push(s);
  }
  // Reaching the cap means the walk stopped before the page ended: say so, never pass on part of it.
  throw new Error(`more than ${max} tab stops; raise the cap rather than check part of the page`);
}

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`keyboard focus at ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const p of PREVIEWS) {
        test(`${p.name}: each tab stop shows a visible focus ring`, async ({ page }) => {
          await openPreview(page, p.path);
          const stops = await tabStops(page);
          expect(stops.length).toBeGreaterThan(0);
          expect(stops.filter((s) => !s.ring).map((s) => s.key)).toEqual([]);
        });
      }
    });
  }
}

/**
 * The Learn menu open, on the two pages with the marketing header: axe over the header holding the
 * open menu, and the focus ring of each link in it. The tab walk above runs with the menu closed,
 * so it never reaches them. Axe is scoped to the header because the open panel covers the content
 * under it, which axe then cannot judge; that content is checked above with the menu closed.
 */
const MARKETING_PAGES = ['/v2-preview/page-shell', '/v2-preview/screens/home'];

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`Learn menu open at ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      for (const path of MARKETING_PAGES) {
        test(`${path}: no axe violation at any impact, and a visible ring on each link`, async ({
          page,
        }) => {
          await openPreview(page, path);
          const learn = page.getByRole('button', { name: 'Learn', exact: true });
          await learn.focus();
          await page.keyboard.press('Enter');
          await expect(learn).toHaveAttribute('aria-expanded', 'true');
          const links = await page.locator('[data-v2-nav-menu] ul a').count();
          expect(links).toBeGreaterThan(0);

          const stops = [await focusedStop(page)];
          for (let i = 0; i < links; i++) {
            await page.keyboard.press('Tab');
            stops.push(await focusedStop(page));
          }
          expect(stops.map((s) => s?.kind)).toEqual(['button', ...Array<string>(links).fill('a')]);
          expect(stops.filter((s) => !s?.ring).map((s) => s?.key)).toEqual([]);

          await expect(learn).toHaveAttribute('aria-expanded', 'true');
          const { violations, undecided } = await axePasses(page, 'header');
          expect(violations).toEqual([]);
          expect(undecided).toEqual([]);
        });
      }
    });
  }
}

test.describe('keyboard focus reaches every interactive primitive', () => {
  test.use({ viewport: { width: 390, height: HEIGHT[390] } });

  test('button, link button, door card, field, overflowing table and brand link', async ({
    page,
  }) => {
    // Five previews in one test; a part that does not own card, field and verdict-cell compiles them
    // here, cold. On CI this took 1.4 min of the 2-min budget on main's shard (2,1) (run 43607113643),
    // and with the kept pages compiled too (CC-36) that shard ran 2,291 s of tests against main's
    // 1,815 s and this test ran past 120 s twice. `slow` triples this test's budget only.
    test.slow();
    const kinds = new Set<string>();
    for (const path of [
      '/v2-preview/button',
      '/v2-preview/card',
      '/v2-preview/field',
      '/v2-preview/verdict-cell',
      '/v2-preview/page-shell',
    ]) {
      await openPreview(page, path);
      for (const s of await tabStops(page)) {
        kinds.add(s.kind);
        expect(s.ring, `${path} ${s.key}`).toBe(true);
      }
    }
    for (const kind of ['button:button', 'button:a', 'card', 'field', 'scroll-region', 'brand']) {
      expect([...kinds], kind).toContain(kind);
    }
  });
});

/**
 * Reduced motion. Two checks, because motion here comes two ways:
 * - CSS: on every preview, nothing in the page carries a CSS animation under reduced motion.
 * - Script: the crawl screen moves with Web Animations and CSS transitions while it plays. For a
 *   few seconds of play this counts the calls to Element.animate, the transitions that start inside
 *   its <main> at any length, and those outside <main> longer than 1 ms. Under reduced motion the
 *   count is zero, and without the preference it is not (the control that shows the count can fail).
 *   The 1 ms is F-179: globals.css shortens transitions to 0.01ms rather than removing them, so a
 *   web font arriving after the first paint re-resolves the footer's `max-width: 34ch` and starts
 *   one there, 0.01ms long, on a line that is not playing.
 */
async function motionWhilePlaying(
  browser: import('./pw').Browser,
  reducedMotion: 'reduce' | 'no-preference',
) {
  const context = await browser.newContext({
    reducedMotion,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { __animate: number; __transitions: number };
    w.__animate = 0;
    w.__transitions = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
      w.__animate++;
      return animate.apply(this, args);
    };
    document.addEventListener(
      'transitionrun',
      (e) => {
        const target = e.target as Element;
        const style = getComputedStyle(target, (e as TransitionEvent).pseudoElement || undefined);
        const delays = style.transitionDelay.split(',').map((v) => parseFloat(v));
        const seconds = style.transitionDuration
          .split(',')
          .map((v, i) => parseFloat(v) + delays[i % delays.length]!);
        if (target.closest('main') || Math.max(...seconds) > 0.001) w.__transitions++;
      },
      true,
    );
  });
  // From just before the crawler tests: pages, links, log lines, verdicts and findings all land.
  await page.goto('/v2-preview/screens/crawl?at=66000&play', { waitUntil: 'load' });
  await page.waitForTimeout(8000);
  const counts = await page.evaluate(() => {
    const w = window as unknown as { __animate: number; __transitions: number };
    return { animate: w.__animate, transitions: w.__transitions };
  });
  await context.close();
  return counts;
}

test.describe('reduced motion', () => {
  for (const p of PREVIEWS) {
    test(`${p.name}: nothing in the page carries an animation under reduced motion`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        reducedMotion: 'reduce',
        viewport: { width: 1280, height: 900 },
      });
      const page = await context.newPage();
      await page.goto(p.path, { waitUntil: 'load' });
      const animated = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-v2-shell], [data-v2-shell] *'))
          .filter((e) =>
            [null, '::before', '::after'].some((pseudo) => {
              const c = getComputedStyle(e, pseudo);
              return (
                (pseudo === null || (c.content !== 'none' && c.content !== 'normal')) &&
                c.animationName !== 'none'
              );
            }),
          )
          .map((e) => e.tagName.toLowerCase()),
      );
      await context.close();
      expect(animated).toEqual([]);
    });
  }

  test('the crawl screen, playing, starts no animation and no transition under reduced motion', async ({
    browser,
  }) => {
    expect(await motionWhilePlaying(browser, 'reduce')).toEqual({ animate: 0, transitions: 0 });
  });

  test('without the preference it does move, so the check above can fail', async ({ browser }) => {
    const { animate, transitions } = await motionWhilePlaying(browser, 'no-preference');
    expect(animate).toBeGreaterThan(10);
    expect(transitions).toBeGreaterThan(0);
  });

  // Home under reduced motion jumps its example window to the last step at once. globals.css
  // shortens transition durations under the preference but not their delays, so a scene that keeps
  // a delay still waits there, out of place and invisible; whether a check lands in that wait
  // depends on the runner (seen in CI at 390px). Read from each element's computed style, so it
  // does not depend on timing: duration plus delay, longest of its transitions.
  const longTransitions = async (
    browser: import('./pw').Browser,
    reducedMotion: 'reduce' | 'no-preference',
  ) => {
    const context = await browser.newContext({
      reducedMotion,
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await openPreview(page, '/v2-preview/screens/home');
    const long = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-v2-shell] *'))
        .filter((el) => {
          const s = getComputedStyle(el);
          const d = s.transitionDuration.split(',').map(parseFloat);
          const l = s.transitionDelay.split(',').map(parseFloat);
          return Math.max(...d.map((x, i) => x + (l[i % l.length] ?? 0))) > 0.001;
        })
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`),
    );
    await context.close();
    return long;
  };

  test('Home: no element carries a transition longer than 1 ms under reduced motion', async ({
    browser,
  }) => {
    expect(await longTransitions(browser, 'reduce')).toEqual([]);
  });

  test('Home without the preference does carry them, so the check above can fail', async ({
    browser,
  }) => {
    expect((await longTransitions(browser, 'no-preference')).length).toBeGreaterThan(0);
  });
});

/**
 * Home's crawler table while it plays. Before a row's verdict lands each pill reads "testing" in its
 * waiting colours, for up to five seconds, and a visitor reads it then. The page clock is held, so no
 * verdict lands, and the fade is off, so axe reads the pills at full opacity: the state itself is
 * checked, not whichever moment a runner happens to reach.
 */
test.describe("Home's crawler table while it plays", () => {
  for (const colorScheme of SCHEMES) {
    test(`the waiting pills pass axe, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: HEIGHT[1280] });
      await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' });
      await page.clock.install();
      await openPreview(page, '/v2-preview/screens/home');
      await page.addStyleTag({ content: '[class*="Home_rise"]{transition:none !important}' });
      const table = page.locator('[data-h="tbl"]');
      await table.scrollIntoViewIfNeeded();
      const waiting = table.getByText('testing', { exact: true });
      // The waiting state is on screen: a pass here is about it, not about the verdicts.
      await expect(waiting.first()).toBeVisible();
      expect(await waiting.count()).toBeGreaterThan(8);
      const { violations } = await axe(page, '[data-h="tbl"]');
      expect(violations).toEqual([]);
    });
  }
});

/**
 * The two forms, used from the keyboard: an empty or wrong entry is refused with a message under
 * the field that the field names as its description, the field is marked invalid and keeps focus,
 * and axe finds nothing at any impact with the error showing. A good entry clears the error.
 */
test.describe('the forms say what is wrong, where, and keep focus', () => {
  /** The focused element's id and whether it is marked invalid, and its description's text. */
  const fieldState = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const described = el.getAttribute('aria-describedby');
      const message = described ? document.getElementById(described) : null;
      return {
        id: el.id,
        invalid: el.getAttribute('aria-invalid'),
        role: message?.getAttribute('role') ?? null,
        text: message?.textContent ?? '',
        // The message sits under the field, within the field's width.
        under: message
          ? (() => {
              const f = el.getBoundingClientRect();
              const m = message.getBoundingClientRect();
              return m.top >= f.bottom - 1 && m.left >= f.left - 1 && m.right <= f.right + 1;
            })()
          : null,
      };
    });

  for (const width of [1280, 390] as const) {
    test.describe(`at ${width}px`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] } });

      test('Home: the address is checked, the error is under the field, axe is clean', async ({
        page,
      }) => {
        // At its final frame, as the page-level axe test checks Home: playing, Home's frames fade in
        // as they reach the viewport, and axe reads a frame caught mid-fade at part opacity, so the
        // result depended on the runner's speed (main went red at 76bcb5cce, green on b3f4b5b52).
        // What a frame shows while it plays is checked on its own below, with time held still.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openPreview(page, '/v2-preview/screens/home');
        const field = page.locator('#url');
        await field.focus();
        await page.keyboard.press('Enter');
        let s = await fieldState(page);
        expect(s).toMatchObject({ id: 'url', invalid: 'true', role: 'alert', under: true });
        expect(s.text.length).toBeGreaterThan(0);
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          const { violations } = await axe(page);
          expect(violations, `axe, ${scheme}, with the error showing`).toEqual([]);
        }
        await field.fill('not a website');
        await page.keyboard.press('Enter');
        s = await fieldState(page);
        expect(s).toMatchObject({ id: 'url', invalid: 'true', role: 'alert', under: true });
        await field.fill('example.com');
        await page.keyboard.press('Enter');
        s = await fieldState(page);
        expect(s).toMatchObject({ id: 'url', invalid: null, role: 'status' });
        expect(s.text).toContain('example.com');
      });

      test('Crawl: the email ask refuses an empty address, then confirms and gives focus back', async ({
        page,
      }) => {
        await openPreview(page, '/v2-preview/screens/crawl?at=47000');
        const field = page.locator('#w-email');
        await field.focus();
        await page.keyboard.press('Enter');
        const s = await fieldState(page);
        expect(s).toMatchObject({ id: 'w-email', invalid: 'true', role: 'alert', under: true });
        const { violations } = await axe(page);
        expect(violations, 'axe with the error showing').toEqual([]);
        await field.fill('you@example.com');
        await page.keyboard.press('Enter');
        await expect(page.locator(':focus')).toContainText("We'll email the result");
        await page.keyboard.press('Tab');
        await expect(page.locator(':focus')).toHaveText('Wrong address?');
        await page.keyboard.press('Enter');
        await expect(page.locator(':focus')).toHaveAttribute('id', 'w-email');
      });
    });
  }

  test('Crawl: when the reveal replaces the email ask it holds focus in, focus moves to the reveal', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: HEIGHT[1280] });
    await page.goto('/v2-preview/screens/crawl?at=125000&play', { waitUntil: 'load' });
    await expect(page.locator('[data-v2-replay]')).toHaveAttribute('data-v2-replay', 'playing');
    await page.locator('#w-email').focus();
    await expect(page.getByText('See the full result')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(':focus')).toContainText('Finished in');
  });
});

/*
 * While grades are computed, from 1024px: the step list over the map is clipped out of sight but
 * stays in the accessibility tree, the live region that says "Grading" as it begins; the copy shown
 * under the email ask is inert until the stream ends, so the tree holds the list once. At the end
 * the copy under the ask is the one read, and it is not a live region: it has nothing to announce.
 */
test.describe('the step list while grades are computed', () => {
  // The step lists in the accessibility tree: not hidden, not inert, not aria-hidden.
  const readLists = (page: Page) =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="list"]'))
        .filter((l) => l.querySelector('[aria-current="step"], [role="listitem"]'))
        // The step list, by its first step ("Grading" reads "Graded" once done).
        .filter((l) => (l.textContent ?? '').includes('Read robots.txt'))
        .filter(
          (l) =>
            l.checkVisibility({ visibilityProperty: true }) &&
            !l.closest('[inert], [aria-hidden="true"]'),
        )
        .map((l) => ({
          now: l.querySelector('[aria-current="step"]')?.textContent ?? null,
          over: !!l.closest('[data-v2-replay]'),
          live: l.getAttribute('aria-live'),
        })),
    );

  // The "Found so far" lists in the tree that are live regions: over the map only.
  const liveFindings = (page: Page) =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('ul[aria-live]'))
        .filter((l) =>
          (l.closest('[data-v2-addition]')?.textContent ?? '').includes('Found so far'),
        )
        .filter(
          (l) =>
            l.checkVisibility({ visibilityProperty: true }) &&
            !l.closest('[inert], [aria-hidden="true"]'),
        )
        .map((l) => ({ over: !!l.closest('[data-v2-replay]') })),
    );

  for (const width of [1024, 1280]) {
    test(`at ${width}px it is read once, from over the map, until the stream ends`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPreview(page, '/v2-preview/screens/crawl?at=128000');
      expect(await readLists(page)).toEqual([
        { now: expect.stringContaining('Grading'), over: true, live: 'polite' },
      ]);
      expect(await liveFindings(page)).toEqual([{ over: true }]);
      await openPreview(page, '/v2-preview/screens/crawl?at=end');
      expect(await readLists(page)).toEqual([{ now: null, over: false, live: null }]);
      expect(await liveFindings(page)).toEqual([]);
    });
  }
});

/*
 * Forced colours (Windows High Contrast) draw backgrounds and borders in the system's colours. The
 * legend's keys (a background or a border each) keep their own, so each keeps its shape and is
 * seen; the progress bar's fill is drawn in the text colour; while grades are computed the
 * emptied step panel draws no frame round nothing; and the email ask, told apart by its fill, gets a
 * frame.
 */
test.describe('forced colours', () => {
  const marks = (page: Page) =>
    page.evaluate(() => {
      // A CSS module's class, as next dev names it (`File_local__hash`).
      const css = (local: string) => {
        const el = document.querySelector(`[class*="_${local}__"]`);
        return el ? getComputedStyle(el) : null;
      };
      const canvas = getComputedStyle(document.body).backgroundColor;
      const text = getComputedStyle(document.body).color;
      const dot = css('keyDot');
      const square = css('keySquare');
      const triangle = css('keyTriangle');
      const fill = css('fill') ?? css('prog');
      const empty = css('statusOffMap');
      const ask = css('ask');
      return {
        dot: !!dot && dot.backgroundColor !== canvas,
        square: !!square && square.backgroundColor !== canvas,
        triangle:
          !!triangle &&
          triangle.borderLeftColor === 'rgba(0, 0, 0, 0)' &&
          triangle.borderBottomColor !== 'rgba(0, 0, 0, 0)',
        fill: !!fill && fill.backgroundColor !== canvas,
        // Over the map from 1024px the emptied panel draws no frame; under it, it is a card.
        emptyFrame: !empty
          ? 'none'
          : empty.borderTopColor === 'rgba(0, 0, 0, 0)'
            ? 'transparent'
            : empty.borderTopColor === text
              ? 'text'
              : empty.borderTopColor,
        askFrame: ask ? ask.outlineStyle : 'none',
      };
    });

  const CASES = [
    { path: '/v2-preview/screens/crawl?at=128000', width: 1280, emptyFrame: 'transparent' },
    { path: '/v2-preview/screens/crawl?at=128000', width: 390, emptyFrame: 'text' },
  ];
  for (const c of CASES) {
    test(`${c.path} at ${c.width}px: the legend's keys and the bar keep their marks, and no empty frame is drawn`, async ({
      page,
    }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await page.setViewportSize({ width: c.width, height: 900 });
      await openPreview(page, c.path);
      const seen = await marks(page);
      expect(seen).toEqual({
        dot: true,
        square: true,
        triangle: true,
        fill: true,
        emptyFrame: c.emptyFrame,
        askFrame: c.path.includes('crawl') ? 'solid' : 'none',
      });
    });
  }
});

/*
 * The fetch log scrolls sideways only. Its newest line rises 6px into place; a box that scrolled up
 * and down would, for that moment, be a scroller with overflow, which the browser makes a keyboard
 * stop, here with no name, and draws a scrollbar for where scrollbars take room. Sideways, a line
 * that overflows comes and goes as lines change, and where scrollbars take room so does the
 * scrollbar, moving the page: from 481 to 511px it did, before phone lines wrapped there. Headless
 * Chromium draws no scrollbar, so the overflow itself is watched. Sampled each frame while lines
 * land; the check also requires that a line did overflow the box up and down (the rise), so it
 * cannot pass by watching a log that never moved.
 */
test.describe('the fetch log while lines land', () => {
  // 481 and 488px: just above the old 480px phone rule, where a cut line overflowed the log; 512px:
  // just above the rule now. (Where scrollbars take about 15px of the window, a 496-511px window
  // lays out like these.)
  for (const width of [1280, 512, 488, 481, 390]) {
    test(`at ${width}px it never scrolls up and down, and its sideways overflow never comes and goes`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/v2-preview/screens/crawl?at=45000&play', { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const seen = await page.evaluate(
        () =>
          new Promise<{
            frames: number;
            overflowed: number;
            scrolling: number;
            sideways: number;
          }>((done) => {
            const log = Array.from(document.querySelectorAll('[data-v2-scroll-region]')).find(
              (el) =>
                el.checkVisibility() &&
                (el.parentElement?.textContent ?? '').includes('Recent fetches'),
            )!;
            const out = { frames: 0, overflowed: 0, scrolling: 0, sideways: 0 };
            let wide: boolean | null = null;
            const start = performance.now();
            const tick = () => {
              out.frames++;
              const now = log.scrollWidth > log.clientWidth;
              if (wide !== null && now !== wide) out.sideways++;
              wide = now;
              if (log.scrollHeight > log.clientHeight) {
                out.overflowed++;
                if (getComputedStyle(log).overflowY !== 'hidden') out.scrolling++;
              }
              if (performance.now() - start < 5_000) requestAnimationFrame(tick);
              else done(out);
            };
            requestAnimationFrame(tick);
          }),
      );
      expect(seen.overflowed, JSON.stringify(seen)).toBeGreaterThan(0);
      expect(seen.scrolling, JSON.stringify(seen)).toBe(0);
      expect(seen.sideways, `${JSON.stringify(seen)}: sideways overflow came and went`).toBe(0);
    });
  }
});
