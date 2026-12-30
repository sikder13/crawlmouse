/**
 * The crawl screen of a real check has no link that goes nowhere (CC-22b D4): "How the grade is worked
 * out" leads to the help article, or to the address the page gives.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import postcss, { type AtRule } from 'postcss';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { INITIAL_STATE, reduce } from '../../../../lib/v2/progress';
import { GRADE_HELP, LiveCrawlScreen, type LiveControls } from './CrawlScreen';

const LABEL = 'How the grade is worked out';
const live: LiveControls = {
  onCancel: () => undefined,
  cancelling: false,
  sendEmail: async () => 'stored',
  emailDoes: 'Said under the field.',
  notices: [],
};
const render = (controls: LiveControls) =>
  renderToStaticMarkup(
    <LiveCrawlScreen
      source={{ subscribe: () => () => undefined, getState: () => INITIAL_STATE }}
      context={{ domain: 'shop.example', crawlers: [] }}
      resultHref="/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
      live={controls}
    />,
  );

describe('the crawl screen of a real check', () => {
  it('has no href="#": the grade link leads to the help article when the page gives no address', () => {
    const markup = render(live);
    expect(markup).toContain('What you are watching');
    expect(markup).not.toContain('href="#"');
    expect(markup).toMatch(new RegExp(`<a[^>]*href="${GRADE_HELP}"[^>]*>${LABEL}</a>`));
  });

  it('shows the grade link at the address the page gives', () => {
    const markup = render({ ...live, gradeHref: '/guides/how-the-grade-works' });
    expect(markup).toMatch(
      new RegExp(`<a[^>]*href="/guides/how-the-grade-works"[^>]*>${LABEL}</a>`),
    );
    expect(markup).not.toContain('href="#"');
  });
});

describe('when a real check started, under its map (#653)', () => {
  const started = (zone?: string, startedAt = '2026-10-25T02:31:00.000Z') =>
    /\w{3} \d+ \w{3} \d{4}, [^<]*/.exec(
      render({ ...live, startedAt, ...(zone ? { zone } : {}) }),
    )?.[0];

  it('is in the zone the page gives, and in UTC when it gives none', () => {
    expect(started()).toBe('Sun 25 Oct 2026, 02:31 UTC');
    expect(started('America/Indiana/Indianapolis')).toBe('Sat 24 Oct 2026, 22:31 EDT');
    expect(started('America/Indiana/Indianapolis', '2026-12-02T15:40:00.000Z')).toBe(
      'Wed 2 Dec 2026, 10:40 EST',
    );
  });
});

describe('a real check waiting for a crawler, after discovery (CC-42A decisions 4 and 5)', () => {
  const withState = (state: typeof INITIAL_STATE) =>
    renderToStaticMarkup(
      <LiveCrawlScreen
        source={{ subscribe: () => () => undefined, getState: () => state }}
        context={{ domain: 'shop.example', crawlers: [] }}
        resultHref="/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        live={live}
      />,
    );
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('shows "In line", how long it has waited, and what discovery found', () => {
    const state = {
      ...INITIAL_STATE,
      elapsed_ms: 75_000,
      waiting_since_ms: 15_000,
      discovery: { robots_txt: 'not_found' as const, sitemap_urls: 1240 },
    };
    const t = text(withState(state));
    expect(t).toContain('In line');
    expect(t).toContain('shop.example starts in a moment.');
    expect(t).not.toContain('In line:');
    expect(t).toContain(
      'Waiting for a free crawler: 1:00 so far. No robots.txt, 1,240 URLs in the sitemap.',
    );
    expect(t).toContain('1:15');
    expect(t).not.toMatch(/usually about two minutes/i);
  });

  it('shows neither before discovery, or while no wait is on', () => {
    const t = text(withState(INITIAL_STATE));
    expect(t).not.toContain('In line');
    expect(t).not.toContain('Waiting for a free crawler');
    expect(t).not.toContain('No robots.txt');
    expect(t).not.toContain('robots.txt found');
    expect(t).not.toContain('in the sitemap');
  });
});

describe('a page address the crawl brought back', () => {
  it('is shown as text, whatever it holds', () => {
    const url = 'https://site.test/<img src=x onerror=alert(1)>';
    const state = reduce(INITIAL_STATE, {
      type: 'page_fetched',
      at_ms: 1,
      url,
      identity: 'browser',
      purpose: 'crawl',
      status: 200,
      ms: 5,
      links: 0,
    });
    const markup = renderToStaticMarkup(
      <LiveCrawlScreen
        source={{ subscribe: () => () => undefined, getState: () => state }}
        context={{ domain: 'site.test', crawlers: [] }}
        resultHref="/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        live={live}
      />,
    );
    expect(markup).not.toContain('<img');
    // "Just read" shows the parsed path, in which the markup is percent-encoded.
    expect(markup).toContain('%3Cimg');
  });
});

describe('the first finding over the map (S-513)', () => {
  const band = (state: typeof INITIAL_STATE) => {
    const markup = renderToStaticMarkup(
      <LiveCrawlScreen
        source={{ subscribe: () => () => undefined, getState: () => state }}
        context={{ domain: 'site.test', crawlers: [] }}
        resultHref="/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        live={live}
      />,
    );
    const from = markup.indexOf('data-v2-early=""');
    expect(from).toBeGreaterThan(-1);
    // Up to the stage, which follows it.
    return markup.slice(from, markup.indexOf('data-v2-replay', from));
  };
  const words = (html: string) =>
    html
      .slice(html.indexOf('>') + 1, html.lastIndexOf('<section'))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const finding = (title: string) =>
    ({
      type: 'finding',
      at_ms: 5,
      fingerprint: '0f1e000000000001',
      title,
      section: 'structure',
      affected_pages: 1,
    }) as const;

  it('is there and empty before a page is read, so its arrival moves nothing', () => {
    expect(words(band(INITIAL_STATE))).toBe('');
  });

  it('names the finding, in a region a screen reader is told of', () => {
    const html = band(
      reduce(INITIAL_STATE, finding('Correct the canonical of https://site.test/a')),
    );
    expect(words(html)).toBe('First fix found Correct the canonical of https://site.test/a');
    expect(html).toContain('aria-live="polite"');
  });

  it('shows a crawled address as text, whatever it holds', () => {
    const html = band(reduce(INITIAL_STATE, finding('Correct <img src=x onerror=alert(1)>')));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});

/**
 * Reads the stylesheet, not a layout: what the band's rules come to at a width, in source order. Its
 * selectors are single classes, so the last declaration that applies wins.
 */
describe('the first finding’s address on a phone (S-513)', () => {
  const sheet = postcss.parse(readFileSync(join(__dirname, 'CrawlScreen.module.css'), 'utf8'));
  const at = (width: number, selector: string) => {
    const out: Record<string, string> = {};
    sheet.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return;
      const parent = rule.parent;
      if (parent?.type === 'atrule') {
        const { params } = parent as AtRule;
        const max = /max-width: (\d+)px/.exec(params);
        const min = /min-width: (\d+)px/.exec(params);
        if (!max && !min) return;
        if (max && width > Number(max[1])) return;
        if (min && width < Number(min[1])) return;
      }
      rule.walkDecls((d) => {
        out[d.prop] = d.value;
      });
    });
    return out;
  };

  it('wraps at 390px onto as many lines as it needs, with no ellipsis', () => {
    const text = at(390, '.earlyText');
    expect(text['white-space']).toBe('normal');
    expect(text['overflow-wrap']).toBe('anywhere');
    expect(text).not.toHaveProperty('-webkit-line-clamp');
    expect(text).not.toHaveProperty('line-clamp');
    expect(text.display ?? 'inline').not.toBe('-webkit-box');
    expect(text.overflow).toBe('visible');
  });

  it('is in a band that grows with it at 390px, and clips nothing', () => {
    for (const selector of ['.early', '.earlyLine']) {
      const box = at(390, selector);
      expect(box.height ?? 'auto', selector).toBe('auto');
      expect(box, selector).not.toHaveProperty('max-height');
      expect(box.overflow ?? 'visible', selector).toBe('visible');
    }
    // The room held for a short finding, or none.
    expect(at(390, '.early')['min-height']).toBe('84px');
  });

  it('leaves the 1280px band as it was: one line, 44px tall', () => {
    expect(at(1280, '.early').height).toBe('44px');
    expect(at(1280, '.earlyText')['white-space']).toBe('nowrap');
  });
});

/**
 * Issue #565: RunMap's own class sets `position` and `height`, so the screen's placement goes on a
 * box around it, never on the same element, where the stylesheet loaded last would win.
 * tests/visual/layout.spec.ts measures the box in a browser.
 */
describe('the live map’s place', () => {
  it('is a box around the map, and the map carries none of the screen’s classes', () => {
    const doc = new JSDOM(render(live)).window.document;
    const place = doc.querySelector('[data-v2-map-place]')!;
    expect(place.classList).toHaveLength(1);
    const map = doc.querySelector('[data-v2-run-map]')!;
    expect(map.parentElement).toBe(place);
    for (const name of place.classList) expect(map.classList.contains(name)).toBe(false);
  });
});

describe('the running page’s breadcrumb (CTO note 105)', () => {
  const crumbOf = (context: Parameters<typeof LiveCrawlScreen>[0]['context']) => {
    const markup = renderToStaticMarkup(
      <LiveCrawlScreen
        source={{ subscribe: () => () => undefined, getState: () => INITIAL_STATE }}
        context={context}
        resultHref="/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11"
        live={live}
      />,
    );
    const nav = /<nav aria-label="Breadcrumb"[^>]*>([\s\S]*?)<\/nav>/.exec(markup)?.[1] ?? '';
    return Array.from(nav.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g), (m) => [m[2], m[1]]);
  };

  it('reads "Free audit", linking home, when the page gives no crumb (signed out or Free)', () => {
    expect(crumbOf({ domain: 'shop.example', crawlers: [] })).toEqual([['Free audit', '/']]);
  });

  it('reads "Sites", linking to the dashboard, when the page gives a Pro reader’s crumb', () => {
    expect(
      crumbOf({
        domain: 'shop.example',
        crawlers: [],
        crumb: { label: 'Sites', href: '/dashboard' },
      }),
    ).toEqual([['Sites', '/dashboard']]);
  });
});
