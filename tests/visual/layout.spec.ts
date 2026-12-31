import { test, expect, type Page } from './pw';
import { HEIGHT, LAYOUT_WIDTHS, ORANGES, PREVIEWS, openPreview, ownsPath } from './pages';

/**
 * Text that does not fit where it is shown, at this width: an element whose own text sticks out of
 * its parent sideways, overflows its own box, ends past the viewport, is cut off by an ancestor
 * that hides overflow, or sits under a clip-path or clip. Text inside a horizontal scroll region is
 * exempt (that region is meant to scroll), as is screen-reader-only text, and text under
 * `clip-path: inset(50%)`, which clips all of it away: out of sight on purpose, not cut short (the
 * crawl screen's step list over the map while grades are computed, kept for a screen reader). The
 * account rail's email, and on a phone the top bar's site address, may be wider than their boxes
 * (`cutOnPurpose`); their other checks still apply.
 */
async function textThatDoesNotFit(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    const hides = (v: string) => v === 'hidden' || v === 'clip';
    // The account rail's email (issue #764), and up to 760px the site's address as the top bar's title
    // (issue #807), and only while the whole address can still be read: an address as its text, the
    // same one as its title, and nothing hiding or renaming it.
    const cutOnPurpose = (el: Element, style: CSSStyleDeclaration) => {
      const text = (el.textContent ?? '').trim();
      const email =
        el.matches('aside[aria-label="Account"] [data-v2-rail-email]') &&
        /^[^\s@…]+@[^\s@…]+$/.test(text);
      const site =
        window.innerWidth <= 760 &&
        el.matches('[data-v2-top-bar] > [data-v2-page-title]') &&
        /^[^\s@….]+(\.[^\s@….]+)+$/.test(text);
      return (
        (email || site) &&
        style.textOverflow === 'ellipsis' &&
        el.getAttribute('title') === text &&
        !el.hasAttribute('aria-label') &&
        !el.closest('[aria-hidden="true"]')
      );
    };
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      if (
        el.closest('svg, [data-v2-scroll-region], [data-v2-sr-only], nextjs-portal, script, style')
      ) {
        continue;
      }
      const ownText = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '',
      );
      if (!ownText) continue;
      let clippedAway = false;
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).clipPath === 'inset(50%)') clippedAway = true;
      }
      if (clippedAway) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const parent = el.parentElement;
      if (parent) {
        const p = parent.getBoundingClientRect();
        if (r.left < p.left - 1 || r.right > p.right + 1) {
          out.push(
            `${describe(el)} spans ${Math.round(r.left)}–${Math.round(r.right)}, parent ${Math.round(p.left)}–${Math.round(p.right)}`,
          );
        }
      }
      if (style.display !== 'inline') {
        if (
          el.scrollWidth > el.clientWidth + 1 &&
          style.overflowX !== 'auto' &&
          style.overflowX !== 'scroll' &&
          !cutOnPurpose(el, style)
        ) {
          out.push(`${describe(el)} is wider than its box: ${el.scrollWidth} > ${el.clientWidth}`);
        }
        if (hides(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
          out.push(
            `${describe(el)} is cut off at the bottom: ${el.scrollHeight} > ${el.clientHeight}`,
          );
        }
      }
      if (r.right > window.innerWidth + 1)
        out.push(`${describe(el)} ends past the viewport at ${Math.round(r.right)}`);
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        const c = getComputedStyle(a);
        if (c.clipPath !== 'none' || (c.clip !== 'auto' && c.clip !== '')) {
          out.push(`${describe(el)} is clipped by clip-path or clip on ${a.tagName.toLowerCase()}`);
          break;
        }
      }
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a);
        const b = a.getBoundingClientRect();
        if (hides(s.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1)) {
          out.push(`${describe(el)} is cut off sideways by an ancestor that hides overflow`);
          break;
        }
        if (hides(s.overflowY) && (r.top < b.top - 1 || r.bottom > b.bottom + 1)) {
          out.push(`${describe(el)} is cut off vertically by an ancestor that hides overflow`);
          break;
        }
      }
    }
    return out;
  });
}

/**
 * Elements painted in the accent orange, at any opacity, through any computed property that
 * paints: background colour and image (gradients), text and its decoration, borders, outline,
 * box and text shadows, SVG fill and stroke — on each element and on its ::before and ::after when
 * they render. A border, outline or decoration whose style or width leaves it unpainted is not
 * counted. The brand link (mark and wordmark) is not counted (rule 3:
 * the logo is brand), nor is a drawn brand that is not a link (`data-v2-brand`: the mark and
 * wordmark in the chrome of Home's example window).
 */
async function orangeElements(page: Page) {
  return page.evaluate((oranges) => {
    const triples = oranges.map((o) => o.replace(/^rgb\(|\)$/g, '').replace(/\s+/g, ''));
    const isOrange = (v: string) =>
      [...v.matchAll(/rgba?\(([^)]*)\)/g)].some((m) => {
        const parts = (m[1] ?? '').split(',').map((x) => x.trim());
        const alpha = parts[3] === undefined ? 1 : Number(parts[3]);
        return alpha > 0 && triples.includes(parts.slice(0, 3).join(','));
      });
    const out: { tag: string; primary: boolean; props: string[]; text: string }[] = [];
    const rendered = (c: string) => c !== 'none' && c !== 'normal';
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      if (
        el.closest(
          'a[aria-label="Crawlmouse home"], a[aria-label="Crawlmouse dashboard"], [data-v2-brand], nextjs-portal',
        )
      )
        continue;
      // The element, and its ::before and ::after when they render (their content is set).
      for (const pseudo of [null, '::before', '::after'] as const) {
        const s = getComputedStyle(el, pseudo);
        if (pseudo && !rendered(s.content)) continue;
        if (s.display === 'none' || s.visibility === 'hidden') continue;
        const holdsText = pseudo
          ? /^["'].+["']$/.test(s.content)
          : Array.from(el.childNodes).some(
              (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '',
            );
        const sides = ['Top', 'Right', 'Bottom', 'Left'] as const;
        const painted: [string, string, boolean][] = [
          ['background-color', s.backgroundColor, true],
          ['background-image', s.backgroundImage, true],
          ['color', s.color, holdsText],
          [
            'text-decoration-color',
            s.textDecorationColor,
            holdsText && s.textDecorationLine !== 'none',
          ],
          ['text-shadow', s.textShadow, holdsText],
          ['box-shadow', s.boxShadow, true],
          [
            'outline-color',
            s.outlineColor,
            s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0,
          ],
          ['fill', s.fill, !pseudo && el instanceof SVGElement],
          ['stroke', s.stroke, !pseudo && el instanceof SVGElement],
          ...sides.map(
            (side) =>
              [
                `border-${side.toLowerCase()}-color`,
                s[`border${side}Color`],
                s[`border${side}Style`] !== 'none' && parseFloat(s[`border${side}Width`]) > 0,
              ] as [string, string, boolean],
          ),
        ];
        const props = painted.filter(([, v, on]) => on && isOrange(v)).map(([p]) => p);
        if (props.length) {
          out.push({
            tag: `${el.tagName.toLowerCase()}${pseudo ?? ''}`,
            primary: !pseudo && el.hasAttribute('data-v2-primary'),
            props,
            text: (pseudo ? s.content.replace(/^["']|["']$/g, '') : (el.textContent ?? ''))
              .replace(/\s+/g, ' ')
              .trim(),
          });
        }
      }
    }
    return out;
  }, ORANGES);
}

/**
 * Panels drawn over a stage (`data-v2-overlay`: the status, legend, fetch log and verdict panels on
 * Crawl, the cards on Home's stage) whose boxes intersect: one would hide the other's text.
 */
async function overlappingPanels(page: Page) {
  return page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('[data-v2-overlay]'))
      .filter((el) => getComputedStyle(el).display !== 'none')
      .map((el) => ({
        name: (el.textContent ?? '').trim().slice(0, 30),
        r: el.getBoundingClientRect(),
      }));
    const out: string[] = [];
    panels.forEach((a, i) =>
      panels.slice(i + 1).forEach((b) => {
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 0 && h > 0) {
          out.push(`"${a.name}" and "${b.name}" overlap by ${Math.round(w)}×${Math.round(h)} px`);
        }
      }),
    );
    return out;
  });
}

/**
 * Orphan and JavaScript-only pages on a stage map that something else is drawn over: at the
 * centre of each square or triangle the topmost element is not it, or a visible panel drawn over
 * the map (`data-v2-overlay`) overlaps its box, clipping its edge. A panel's box takes in a card
 * drawn round it (`data-v2-card`: the step panel's head while grades are computed). Those two
 * kinds of page are what the map exists to show, and its legend names them. The stage maps are the
 * labelled ones (Home, Crawl); the Result's thumbnail is decorative, inside a card whose link takes
 * the pointer over all of it.
 */
async function coveredKeyPages(page: Page) {
  return page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('[data-v2-overlay]'))
      .filter((p) => {
        const s = getComputedStyle(p);
        return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0;
      })
      .map((p) => {
        // Together with a card drawn round it (`data-v2-card`), where one is shown.
        const r = p.getBoundingClientRect();
        const card = p.querySelector('[data-v2-card]');
        const c = card && getComputedStyle(card).display !== 'none' ? card : null;
        if (!c) return r;
        const k = c.getBoundingClientRect();
        const left = Math.min(r.left, k.left);
        const top = Math.min(r.top, k.top);
        return new DOMRect(
          left,
          top,
          Math.max(r.right, k.right) - left,
          Math.max(r.bottom, k.bottom) - top,
        );
      })
      .filter((q) => q.width > 0 && q.height > 0);
    return Array.from(
      document.querySelectorAll(
        'svg[data-v2-map][role="img"] :is([data-v2-kind="orphan"], [data-v2-kind="js_only"])',
      ),
    )
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0) return false;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (top !== el) return true;
        return panels.some(
          (q) => r.right > q.left && r.left < q.right && r.bottom > q.top && r.top < q.bottom,
        );
      })
      .map((el) => el.getAttribute('data-v2-node'));
  });
}

/** Elements with their own text rendered heavier than 600 (rule 5). */
async function heavierThan600(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-v2-shell] *'))
      .filter(
        (el) =>
          Array.from(el.childNodes).some(
            (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim(),
          ) && Number(getComputedStyle(el).fontWeight) > 600,
      )
      .map(
        (el) =>
          `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" ${getComputedStyle(el).fontWeight}`,
      ),
  );
}

/**
 * "Just read" under the map (Running 3, note 031) stays one line at 1280px and 390px at moments
 * across the replay: a long path is cut with an ellipsis inside the line, never wrapped onto a second.
 */
test.describe('"Just read" holds one line', () => {
  for (const width of [1280, 390]) {
    test(`at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const at of ['20000', '47000', '71500', '115000']) {
        await openPreview(page, `/v2-preview/screens/crawl?at=${at}`);
        const tick = page.locator('[data-v2-tick]');
        const { height, line } = await tick.evaluate((el) => ({
          height: el.getBoundingClientRect().height,
          line: parseFloat(getComputedStyle(el).lineHeight),
        }));
        expect(height, `at ${at}`).toBeLessThan(line * 1.5);
      }
    });
  }
});

/**
 * Issue #565: the running map's box is the open area of the stage, under the words and above "Just
 * read" and the key, and the home page is drawn near its middle. The painter fits every page inside
 * the box, so a box clear of the stage's edge and the key keeps the whole graph clear of them.
 */
test.describe('the running map keeps to the open area of the stage', () => {
  for (const width of [1280, 1024, 390]) {
    test(`at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPreview(page, '/v2-preview/screens/crawl?at=47000');
      await expect(page.locator('[data-v2-run-map]')).toHaveAttribute('data-v2-layout', 'settled');
      const at = await page.evaluate(() => {
        const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
        const map = box('[data-v2-run-map]');
        const [hx, hy] = document
          .querySelector<HTMLElement>('[data-v2-run-map] [data-v2-at]')!
          .dataset.v2At!.split(',')
          .map(Number);
        return {
          top: map.top - box('[data-v2-replay] header').bottom,
          bottom: box('[data-v2-tick]').top - map.bottom,
          stage: box('[data-v2-replay]').bottom - map.bottom,
          height: map.height,
          hx: hx!,
          hy: hy!,
        };
      });
      expect(at.top, 'the map starts under the words').toBeGreaterThanOrEqual(0);
      expect(at.bottom, 'the map ends above "Just read"').toBeGreaterThanOrEqual(-1);
      expect(at.stage, 'the map ends inside the stage').toBeGreaterThan(0);
      expect(at.height).toBeGreaterThan(240);
      for (const [axis, share] of [
        ['across', at.hx],
        ['down', at.hy],
      ] as const) {
        // This check has pages no link reaches, drawn in a band over the graph, which sets the home
        // page a little under the middle (63% down at 1280px).
        expect(share, `the home page, % ${axis}`).toBeGreaterThan(35);
        expect(share, `the home page, % ${axis}`).toBeLessThan(65);
      }
    });
  }
});

for (const width of LAYOUT_WIDTHS) {
  test.describe(`layout at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });

    for (const p of PREVIEWS) {
      test(`${p.name}: no horizontal scroll, and text fits where it is shown`, async ({ page }) => {
        // A page that plays a timeline (registry `capture: 'screen'`, Home) is measured at its final
        // frame: mid-timeline a scene is sliding in (28px, inside a box that hides overflow), and
        // whether the check lands in that slide depends on the runner's speed (seen at 1000px in CI).
        if ('capture' in p && p.capture === 'screen')
          await page.emulateMedia({ reducedMotion: 'reduce' });
        await openPreview(page, p.path);
        const { scrollWidth, innerWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(scrollWidth, 'page is wider than the viewport').toBeLessThanOrEqual(innerWidth);
        expect(await textThatDoesNotFit(page)).toEqual([]);
      });

      test(`${p.name}: a header row read but not drawn takes no height`, async ({ page }) => {
        // A page's own cell padding once outranked Table's hidden head, leaving an empty band above
        // every headerless table on the account screens; no other gate measures row height.
        await openPreview(page, p.path);
        const heights = await page.evaluate(() =>
          [...document.querySelectorAll('thead[data-v2-hidden-head]')].map((t) => ({
            table: t.closest('table')?.getAttribute('aria-label') ?? '(unnamed)',
            height: t.getBoundingClientRect().height,
          })),
        );
        expect(heights.filter((h) => h.height > 0.5)).toEqual([]);
      });

      test(`${p.name}: no panel over the stage covers another, or a key page on the map`, async ({
        page,
      }) => {
        await openPreview(page, p.path);
        expect(await overlappingPanels(page)).toEqual([]);
        // Where any panel is drawn over a map (Home's from 761px); on a phone they are under it.
        // 960, 1024 and 1200 have their own pass below.
        const map = page.locator('svg[data-v2-map][role="img"]');
        if (width > 760 && (await map.count())) {
          await map.first().scrollIntoViewIfNeeded();
          expect(await coveredKeyPages(page)).toEqual([]);
        }
      });

      test(`${p.name}: orange paint on ${p.accents ? `the design file's accents: ${p.accents.join(', ')}` : p.orange === null ? 'at most one element' : p.orange === 1 ? 'exactly one element, the primary action' : p.orange === 4 ? 'exactly four elements, the primary actions among them' : 'no element: nothing for the reader to do yet'} (rule 3)`, async ({
        page,
      }) => {
        await openPreview(page, p.path);
        const orange = await orangeElements(page);
        if (p.accents) {
          expect(orange.map((o) => o.text).sort()).toEqual([...p.accents].sort());
        } else if (p.orange === 1) {
          expect(orange).toHaveLength(1);
          expect(orange[0]?.primary).toBe(true);
        } else if (p.orange === 4) {
          expect(orange).toHaveLength(4);
          expect(orange.filter((o) => o.primary).length).toBeGreaterThan(0);
        } else if (p.orange === 0) {
          expect(orange).toEqual([]);
        } else {
          expect(orange.length).toBeLessThanOrEqual(1);
        }
      });

      test(`${p.name}: no text heavier than 600 (rule 5)`, async ({ page }) => {
        await openPreview(page, p.path);
        expect(await heavierThan600(page)).toEqual([]);
      });
    }
  });
}

/*
 * On a narrow screen the heading changes at the end ("Checking <host>" on one line, then "The audit
 * of <host> finished in 2:11." on two): the stage keeps its height, so nothing under it moves.
 * Shift is measured in motion.spec.ts; a move of a pixel or two is under its budgets.
 */
test.describe('the title row when the audit ends', () => {
  for (const width of [320, 390, 480]) {
    test(`at ${width}px keeps its height`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const height = async (at: string) => {
        await openPreview(page, `/v2-preview/screens/crawl?at=${at}`);
        return page.evaluate(
          () => document.querySelector('main section')!.getBoundingClientRect().height,
        );
      };
      const running = await height('47000');
      expect(await height('end')).toBeCloseTo(running, 2);
    });
  }
});

/*
 * As the crawl runs the steps strip changes which step is current, and its labels keep their lines,
 * so the strip keeps its height and the cards under it do not move until the end, when the email
 * ask and "If you leave this page" give way to what you are watching alone (Running 3, note 031).
 * At 700px and below the page has no strip (the file's phone layout): there it is 0 high throughout.
 */
test.describe('the steps strip as the crawl runs', () => {
  for (const width of [320, 390, 600, 900, 1280]) {
    test(`at ${width}px keeps its height, and the cards their place`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const read = async (at: string) => {
        await openPreview(page, `/v2-preview/screens/crawl?at=${at}`);
        return page.evaluate(() => {
          const steps = document.querySelector('ol[aria-label="Steps"]')!.getBoundingClientRect();
          const card = document.querySelector('[data-v2-running] h2')!.getBoundingClientRect();
          return { steps: steps.height, cards: card.top + window.scrollY };
        });
      };
      const first = await read('1000');
      if (width > 700) expect(first.steps).toBeGreaterThan(0);
      else expect(first.steps).toBe(0);
      for (const at of ['3000', '47000', '72000', '90000', '110000', '125000']) {
        const now = await read(at);
        expect(now.steps, `the steps strip at ${at}`).toBeCloseTo(first.steps, 2);
        expect(now.cards, `where the cards start at ${at}`).toBeCloseTo(first.cards, 2);
      }
    });
  }
});

/*
 * The widths where the panels drawn over the map cover the most of it: 1024px for the step panel,
 * the legend and the fetch log, 1200px once the crawler verdicts and Home's grade cards join them
 * (map-layout.ts PANELS); and 960px, where the crawl screen's panels are under the map and Home's
 * progress card and legend are over it. Every preview at its own moment, and the crawl screen
 * while it runs, after its JavaScript-only pages and orphans are classified, when they light up.
 */
const RUNNING = [
  { name: 'crawl at 1:55', path: '/v2-preview/screens/crawl?at=115000' },
  { name: 'crawl at 2:05', path: '/v2-preview/screens/crawl?at=125000' },
  { name: 'challenged crawl at 3:10', path: '/v2-preview/screens/crawl/challenged?at=190000' },
];
for (const width of [960, 1024, 1200, 1280]) {
  test.describe(`the map at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });
    for (const p of [...PREVIEWS, ...RUNNING.filter((r) => ownsPath(r.path))]) {
      test(`${p.name}: no panel covers a key page on the map`, async ({ page }) => {
        await openPreview(page, p.path);
        const map = page.locator('svg[data-v2-map][role="img"]');
        test.skip((await map.count()) === 0, 'no stage map');
        await map.first().scrollIntoViewIfNeeded();
        expect(await coveredKeyPages(page)).toEqual([]);
      });
    }
  });
}

for (const width of LAYOUT_WIDTHS) {
  test.describe(`the dashboard by-check rows at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT[width] } });
    test('are compact, as Final-Dashboard draws them (4px 0)', async ({ page }) => {
      await openPreview(page, '/v2-preview/screens/dashboard');
      const pads = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'table[aria-label="Crawler access by check"] tbody td, table[aria-label="Crawler access by check"] tbody th',
          ),
        ].map((c) => getComputedStyle(c).padding),
      );
      expect(pads.length).toBeGreaterThan(0);
      expect([...new Set(pads)]).toEqual(['4px 0px']);
    });
  });
}

/**
 * A row header's face, as computed: "size weight colour". The colour tokens are resolved beside the
 * table, where the screen's theme applies, so the test names the token, not a colour value.
 */
async function rowHeaderFaces(page: Page, cells: string) {
  return page.evaluate((sel) => {
    const found = [...document.querySelectorAll(sel)];
    const host = found[0]?.closest('table')?.parentElement ?? document.body;
    const token = (name: string) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${name})`;
      host.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    };
    const names = new Map([
      [token('--v2-mut'), 'mut'],
      [token('--v2-fg'), 'fg'],
    ]);
    return [
      ...new Set(
        found.map((c) => {
          const s = getComputedStyle(c);
          return `${s.fontSize} ${s.fontWeight} ${names.get(s.color) ?? s.color}`;
        }),
      ),
    ];
  }, cells);
}

test.describe('row headers keep their own screen’s face at 1280px', () => {
  test.use({ viewport: { width: 1280, height: HEIGHT[1280] } });

  // Round 1 put the account screens' row-header style on the shared Table, and it restyled this
  // table's check names (CC-23's approved baseline) until it moved into the account shell.
  // d1/094 redrew Content as the framed record table, whose check names are the row's own face;
  // the approved design decides where it and CC-23 differ (note 192).
  test('Content’s record table: the row’s own face d1/094 draws (14px, 400, body colour)', async ({
    page,
  }) => {
    await openPreview(page, '/v2-preview/screens/segment/content');
    expect(await rowHeaderFaces(page, 'table th[scope="row"]')).toEqual(['14px 400 fg']);
  });

  test('the account settings table: the row’s own face (14px, 400, body colour)', async ({
    page,
  }) => {
    await openPreview(page, '/v2-preview/screens/site');
    expect(
      await rowHeaderFaces(
        page,
        'table[aria-label="Site settings"] tbody tr:not([data-v2-muted]) th[scope="row"]',
      ),
    ).toEqual(['14px 400 fg']);
  });
});

const ACCOUNT_SCREENS = [
  '/v2-preview/screens/dashboard/day0',
  '/v2-preview/screens/dashboard',
  '/v2-preview/screens/dashboard/clean',
  '/v2-preview/screens/dashboard/withheld',
  '/v2-preview/screens/site',
  '/v2-preview/screens/site/clean',
  '/v2-preview/screens/site/withheld',
];

// Owner ruling 2026-11-08: a phone may keep only secondary text out of sight, and only out of
// sight. Which texts are secondary is checked against the views in
// __tests__/v2/phone-secondary.test.tsx; this measures what Chrome does with them at 390px.
test.describe('text on a phone, at 390px (owner ruling 2026-11-08)', () => {
  test.use({ viewport: { width: 390, height: HEIGHT[390] } });

  for (const path of ACCOUNT_SCREENS) {
    test(`${path}: every text shows but secondary text, which stays in the accessibility tree, and the effort shows`, async ({
      page,
    }) => {
      await openPreview(page, path);
      // The signed-in rail sits behind the top bar's menu on a phone (the d1 v2-* files' shell): its
      // words are reached by opening it, so they are measured with it open.
      await page.locator('[data-v2-menu-button]').click();
      const r = await page.evaluate(() => {
        const skip = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TITLE']);
        const gone: string[] = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = (n.textContent ?? '').trim();
          const el = n.parentElement;
          if (!t || !el || skip.has(el.tagName)) continue;
          // false under display: none (itself or an ancestor) or visibility: hidden.
          if (!el.checkVisibility({ visibilityProperty: true })) gone.push(t);
        }
        const squash = (t: string) => t.replace(/\s+/g, ' ').trim().replace(/^·\s*/, '');
        const secondary = [...document.querySelectorAll('[data-v2-phone-secondary]')].map((el) => ({
          text: squash(el.textContent ?? ''),
          clip: getComputedStyle(el).clipPath,
        }));
        const efforts = [...document.querySelectorAll('[data-v2-effort]')].map((el) => {
          const b = el.getBoundingClientRect();
          return {
            text: squash(el.textContent ?? ''),
            w: b.width,
            h: b.height,
            right: b.right,
            clip: getComputedStyle(el).clipPath,
          };
        });
        return { gone, secondary, efforts, vw: window.innerWidth };
      });

      expect(r.gone, 'text a phone takes out of the page altogether').toEqual([]);

      const tree = (await page.locator('body').ariaSnapshot()).replace(/\s+/g, ' ');
      for (const s of r.secondary) {
        expect(s.clip, `"${s.text}" is out of sight on a phone`).toBe('inset(50%)');
        // The opening words, which a snapshot writes as the page does.
        const words = s.text.split(' ').slice(0, 4).join(' ');
        expect(tree, `"${words}…" is in the accessibility tree`).toContain(words);
      }

      for (const e of r.efforts) {
        expect(e.clip, `the effort "${e.text}" is not clipped`).toBe('none');
        expect(e.w * e.h, `the effort "${e.text}" is laid out`).toBeGreaterThan(0);
        expect(e.right, `the effort "${e.text}" ends inside the screen`).toBeLessThanOrEqual(r.vw);
      }
      if (path.endsWith('/day0')) expect(r.efforts).toHaveLength(3);
      if (path === '/v2-preview/screens/site') expect(r.secondary.length).toBeGreaterThan(1);
    });
  }
});
