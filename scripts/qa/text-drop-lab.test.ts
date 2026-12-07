import { describe, expect, it } from 'vitest';
import handler, {
  answer,
  BODY_ID,
  HOSTS,
  hostOf,
  paths,
  shellAt,
  // @ts-expect-error a plain .mjs served by Vercel as it is, with no declaration file
} from '../../fixtures/qa-lab/api/text-drop.mjs';
import { extractPage } from '../../packages/engine/src/extract';
import { classifyPages } from '../../packages/engine/src/analysis/classify-pages';
import { templateKeyFor } from '../../packages/engine/src/analysis/template-key';
import { MIN_GRADEABLE_TEXT_CHARS } from '../../packages/engine/src/constants';
import { measurePage } from '../../packages/engine/src/v2/render/page';
import { EMPTY_SHELL_BELOW } from '../../packages/engine/src/v2/render/state';
import { readablePoint } from '../../packages/engine/src/v2/build/readable-point';
import { siteEstimate } from '../../packages/engine/src/v2/render/estimate';
import { isGraded } from '../../packages/engine/src/v2/grade/technical-seo';
import { detectRendered } from '../../packages/engine/src/v2/detectors/rendered';
import { textDropPoints } from '../../apps/web/lib/v2/monitor/alert-rules';

// CTO notes 106 and 107: the alert rule "Text without JavaScript drops more than 10 points" fires on
// an `opened` text-without-JavaScript row when the site's share fell by more than the threshold
// (apps/web/lib/v2/monitor/alert-rules.ts). The engine writes that row only when a
// client-rendered-template fix opens. These tests read the lab's two hours through the engine's own
// extractor, classifier, render reader, Readable point and detector, not from the module's tables.

const HOST = 'text-drop.lab.crawlmouse.com';
// Hour numbers counted apart from the code: 2026-11-25 15:00 UTC is hour 498,783 (odd), and 14:00
// is hour 498,782 (even).
const EVEN = Date.UTC(2026, 10, 25, 14, 5);
const ODD = Date.UTC(2026, 10, 25, 15, 5);
type Answer = { status: number; type: string; body: string };
const get = (path: string, now: number): Answer => answer({ host: HOST, path, now }) as Answer;
const all = paths() as string[];
const guides = all.filter((p) => p.startsWith('/guides/') && p !== '/guides/');
const urlOf = (p: string) => `https://${HOST}${p}`;

/**
 * What a browser holds once the page's scripts ran. The odd hour's one script sets the empty element's
 * innerHTML to a JSON string; this reads that string out of the HTML and puts it where the script
 * does. A page with no script is what it was served as.
 */
function rendered(html: string): string {
  const script = /<script>(.*?)<\/script>/s.exec(html);
  if (!script) return html;
  const call = new RegExp(
    `^document\\.getElementById\\(${JSON.stringify(JSON.stringify(BODY_ID)).slice(1, -1)}\\)\\.innerHTML = (".*");$`,
    's',
  ).exec(script[1]!);
  if (!call) throw new Error(`not the lab's fill script: ${script[1]}`);
  const fill = JSON.parse(call[1]!) as string;
  const empty = `<div id="${BODY_ID}"></div>`;
  if (!html.includes(empty)) throw new Error('no empty element for the script to fill');
  return html.replace(empty, `<div id="${BODY_ID}">${fill}</div>`).replace(script[0], '');
}

/** The check's pages at `now`, read as the crawl and the render step read them. */
function checkAt(now: number) {
  const pages = all.map((p) => {
    const html = get(p, now).body;
    return { path: p, url: urlOf(p), html, extracted: extractPage(html, urlOf(p)) };
  });
  const classes = classifyPages(
    pages.map((p) => ({
      url: p.url,
      urlHash: p.url,
      mainTextChars: p.extracted.classificationSignals.mainTextChars,
      simhash: p.extracted.classificationSignals.simhash,
      noindex: false,
    })),
    { homepageUrl: urlOf('/'), isCmsExcluded: () => false },
  );
  return pages.map((p) => {
    const m = measurePage({ staticHtml: p.html, renderedHtml: rendered(p.html), previous: null });
    if (!m.measured) throw new Error(`${p.path} not measured: ${m.reason}`);
    return {
      ...p,
      kind: classes.get(p.url)!.kind,
      template_key: templateKeyFor(p.url),
      without_js: m.without_js,
    };
  });
}
/**
 * The site's share without JavaScript, as the build writes it to `checks.without_js.site_text_share`
 * (packages/engine/src/v2/build/record.ts): over the graded pages only, by the Readable point at its
 * grade version and by the site estimate otherwise. Both are returned, so the lab holds at either.
 */
function sharesAt(now: number) {
  const graded = checkAt(now)
    .map((p) => ({ ...p, status_code: 200, is_html: true }))
    .filter(isGraded);
  const rows = graded.map((p) => ({
    url: p.url,
    template_key: p.template_key,
    text_share: p.without_js.text_share,
  }));
  return {
    graded: graded.length,
    point: readablePoint(rows).site_text_share!,
    estimate: siteEstimate(rows).site_text_share!,
  };
}
const detectionsAt = (now: number) =>
  detectRendered(
    checkAt(now).map((p) => ({
      url: p.url,
      template_key: p.template_key,
      kind: p.kind,
      status_code: 200,
      is_html: true,
      without_js: p.without_js,
    })),
  ).map((d) => [d.template_key, d.state]);

describe('the text-drop lab (notes 106, 107)', () => {
  it('names its host and serves nine pages, six of them guides, in both hours', () => {
    expect(HOSTS).toEqual({ textDrop: HOST });
    expect(all).toHaveLength(9);
    expect(guides).toHaveLength(6);
    for (const p of all)
      expect([p, get(p, EVEN).status, get(p, ODD).status]).toEqual([p, 200, 200]);
    expect(get('/nope/', EVEN).status).toBe(404);
    expect(answer({ host: 'fixme.lab.crawlmouse.com', path: '/', now: EVEN }).status).toBe(404);
  });

  it('fills the guides with JavaScript in an odd UTC hour, turning on the hour', () => {
    expect([shellAt(EVEN), shellAt(ODD)]).toEqual([false, true]);
    expect(shellAt(Date.UTC(2026, 10, 25, 14, 59, 59, 999))).toBe(false);
    expect(shellAt(Date.UTC(2026, 10, 25, 15, 0, 0, 0))).toBe(true);
    expect(shellAt(Date.UTC(2026, 10, 25, 16, 0, 0, 0))).toBe(false);
  });

  it('writes, in the odd hour, the even hour’s guide body word for word, and changes no other page', () => {
    for (const p of guides) {
      const odd = get(p, ODD).body;
      expect(odd).toContain(`<div id="${BODY_ID}"></div>`);
      expect(extractPage(rendered(odd), urlOf(p)).classificationSignals.mainTextChars).toBe(
        extractPage(get(p, EVEN).body, urlOf(p)).classificationSignals.mainTextChars,
      );
    }
    for (const p of all.filter((x) => !guides.includes(x))) {
      expect([p, get(p, ODD).body]).toEqual([p, get(p, EVEN).body]);
    }
  });

  it('keeps every page graded in both hours: above the thin floor, and no guide a near-duplicate', () => {
    for (const now of [EVEN, ODD]) {
      for (const p of checkAt(now)) {
        expect([p.path, p.kind]).toEqual([p.path, 'content']);
        expect(p.extracted.classificationSignals.mainTextChars).toBeGreaterThanOrEqual(
          MIN_GRADEABLE_TEXT_CHARS,
        );
      }
    }
  });

  it('puts the six guides in one template', () => {
    expect(new Set(guides.map((p) => templateKeyFor(urlOf(p))))).toEqual(
      new Set(['/guides/{slug}']),
    );
  });

  it('reads each guide whole without JavaScript in the even hour, and as an empty shell in the odd one', () => {
    const even = checkAt(EVEN);
    const odd = checkAt(ODD);
    for (const p of guides) {
      const e = even.find((x) => x.path === p)!.without_js;
      const o = odd.find((x) => x.path === p)!.without_js;
      expect([p, e.text_share, e.state]).toEqual([p, 1, 'readable']);
      expect(o.text_share).toBeLessThan(EMPTY_SHELL_BELOW);
      expect([p, o.state]).toEqual([p, 'empty_shell']);
    }
  });

  it('opens client_rendered_template on the guide template in the odd hour only', () => {
    const shell = (now: number) => detectionsAt(now).filter(([key]) => key === '/guides/{slug}');
    expect(shell(EVEN)).toEqual([['/guides/{slug}', 'not_detected']]);
    expect(shell(ODD)).toEqual([['/guides/{slug}', 'detected']]);
    for (const now of [EVEN, ODD]) {
      expect(
        detectionsAt(now).filter(
          ([key, state]) => key !== '/guides/{slug}' && state !== 'not_detected',
        ),
      ).toEqual([]);
    }
  });

  it('drops the site’s share without JavaScript by more than the default 10 points, even to odd', () => {
    const even = sharesAt(EVEN);
    const odd = sharesAt(ODD);
    // The share is read over the graded pages, so the guides must still be graded in the odd hour.
    expect([even.graded, odd.graded]).toEqual([9, 9]);
    for (const k of ['point', 'estimate'] as const) {
      expect([k, even[k]]).toEqual([k, 1]);
      const drop = textDropPoints({ before: even[k], now: odd[k] })!;
      expect(drop).toBeGreaterThan(10);
      // The figure the walk should see, within rounding of the share Readable stores.
      expect(drop).toBeGreaterThan(40);
    }
  });

  it('answers through its handler with no-store, for the host and for a forwarded host', () => {
    let status = 0;
    const headers: Record<string, string> = {};
    let body = '';
    handler(
      { url: '/api/text-drop?path=/', headers: { 'x-forwarded-host': HOST } } as never,
      {
        set statusCode(s: number) {
          status = s;
        },
        setHeader: (k: string, v: string) => (headers[k] = v),
        end: (b: string) => (body = b),
      } as never,
    );
    expect([status, headers['cache-control']]).toEqual([200, 'no-store']);
    expect(body).toContain('Fernhollow Tool Library');
    expect(hostOf({ host: `${HOST}:443` })).toBe(HOST);
  });
});
