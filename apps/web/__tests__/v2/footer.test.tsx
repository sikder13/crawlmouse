// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CLOSED_FOOTER_GATES,
  FOOTER_COLUMNS,
  FOOTER_COPY,
  FOOTER_SOCIAL,
  LOG_IN,
  MARKETING_NAV,
  SUPPORT_EMAIL,
  isGroup,
  type FooterGates,
  type FooterItem,
  type SiteLink,
} from '../../components/v2/footer-links';
import { SiteFooter, footerGates, type ServiceStatus } from '../../components/v2/SiteFooter';
import { CopyEmail } from '../../components/v2/CopyEmail';
import { CookieSettings } from '../../components/v2/CookieSettings';
import { PageShell } from '../../components/v2/PageShell';
import { CONSENT_OPEN_EVENT } from '../../lib/consent';
import { allPostSlugs } from '../../lib/blog/posts';
import { CHECK_QUESTIONS, checkPath } from '../../lib/v2/copy/check-pages';

// Under jsdom, import.meta.url is not a file URL, so _lib/tokens-css's WEB_ROOT cannot be used here.
const WEB_ROOT = join(__dirname, '..', '..');

// The sitemap reads the claimed /r/ reports from the database; stubbed empty, as
// seo-robots-sitemap-guard.test.ts does, so only the static set is listed.
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/sitemap-reports', () => ({ fetchIndexableReportSlugs: () => Promise.resolve([]) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const APP = join(WEB_ROOT, 'app');

/**
 * Whether the live app serves a page at this path: a page.tsx under apps/web/app, reached through
 * literal folders, or through blog/[slug] for a slug the blog lists. A literal folder wins over
 * [slug], as it does in Next (/blog/research). Route groups are not entered, so the preview pages
 * under (v2-preview) do not count as live.
 */
function served(href: string): boolean {
  if (!href.startsWith('/') || /[?#]/.test(href)) return false;
  const segments = href.split('/').filter(Boolean);
  if (existsSync(join(APP, ...segments, 'page.tsx'))) return true;
  if (segments[0] === 'blog' && segments.length === 2) {
    return (
      existsSync(join(APP, 'blog', '[slug]', 'page.tsx')) && allPostSlugs().includes(segments[1]!)
    );
  }
  return false;
}

const liveLinks = (items: readonly (FooterItem | SiteLink)[]) =>
  items.filter((i): i is SiteLink & { href: string } => 'href' in i && typeof i.href === 'string');

const OPEN: FooterGates = { checksPublic: true };
/** The footer's links with these gates: a gated entry is a link only while its gate is open. */
const linksWith = (items: readonly FooterItem[], gates: FooterGates) =>
  liveLinks(items).filter((i) => !('gate' in i) || gates[(i as { gate: keyof FooterGates }).gate]);
const gatedOf = (items: readonly FooterItem[]) => liveLinks(items).filter((i) => 'gate' in i);

const footerItems = FOOTER_COLUMNS.flatMap((c) => c.items);
const navLinks = MARKETING_NAV.flatMap((e) => (isGroup(e) ? e.items : [e]));

/** A way code reaches the network: a request API, an element that loads a URL, a lazy import. */
const TRANSPORT =
  /\bfetch\s*\(|\bfetch\?\.|\.fetch\b|XMLHttpRequest|EventSource|WebSocket|sendBeacon|<(?:iframe|img|script)\b|\bnew\s+Image\b|createElement\(\s*["'`](?:iframe|img|script)["'`]|\bimport\s*\(|url\(/;

/**
 * A file and each file it imports by a relative or `@/` path (including side-effect imports and
 * re-exports), followed to the end. A specifier that does not resolve to a file is returned in
 * `unresolved` rather than skipped, so a test can fail on it.
 */
function importClosure(entry: string): { files: string[]; unresolved: string[] } {
  const seen = new Set<string>();
  const unresolved: string[] = [];
  const stack = [entry];
  const SPEC = /(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\(\s*)['"]([^'"]+)['"]/g;
  while (stack.length) {
    const file = stack.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(SPEC)) {
      const spec = m[1] ?? '';
      const base = spec.startsWith('@/')
        ? join(WEB_ROOT, spec.slice(2))
        : spec.startsWith('.')
          ? resolve(dirname(file), spec)
          : null;
      if (base === null) continue; // a package (react, react-dom)
      const hit = ['', '.tsx', '.ts', '.js', '/index.tsx', '/index.ts', '/index.js']
        .map((ext) => base + ext)
        .find((c) => existsSync(c) && statSync(c).isFile());
      if (hit) stack.push(hit);
      else unresolved.push(`${relative(WEB_ROOT, file)} -> ${spec}`);
    }
  }
  return { files: [...seen], unresolved };
}

describe('footer-links.ts: the one map of header and footer links', () => {
  it('has the four columns the step asked for, in order', () => {
    expect(FOOTER_COLUMNS.map((c) => c.title)).toEqual([
      'Product',
      'Learn',
      'Free checks',
      'Company and legal',
    ]);
  });

  // The approved plan's table, written out as independent truth: a change to a label or a target
  // has to change this table too.
  it('points each footer entry at the approved target', () => {
    const target = (i: FooterItem) =>
      'control' in i
        ? `control:${i.control}`
        : i.planned
          ? 'planned'
          : 'gate' in i
            ? `${i.gate}:${i.href}`
            : i.href;
    expect(FOOTER_COLUMNS.map((c) => [c.title, c.items.map((i) => [i.label, target(i)])])).toEqual([
      [
        'Product',
        [
          ['Free audit', '/'],
          ['Product', '/product'],
          ['Pricing', '/pricing'],
          ['For agencies', '/agencies'],
          ['Developers', '/developers'],
          ['Status', '/status'],
        ],
      ],
      [
        'Learn',
        [
          ['Blog', '/blog'],
          ['Screaming Frog alternatives', '/blog/screaming-frog-alternative'],
          ['Research', '/blog/research'],
          ['Guides', '/guides'],
          ['How the grade works', 'planned'],
          ['Our crawler', '/bot'],
        ],
      ],
      [
        'Free checks',
        [
          ['Is GPTBot blocked?', 'checksPublic:/check/gptbot'],
          ['JavaScript-only content?', 'checksPublic:/check/javascript'],
          ['robots.txt for AI', 'checksPublic:/check/robots-ai'],
          ['AI readiness checker', '/ai-readiness-checker'],
          ['Can AI crawlers see JavaScript?', '/blog/can-ai-crawlers-see-javascript'],
          ['Blocking AI crawlers in robots.txt', '/blog/block-ai-crawlers-robots-txt'],
        ],
      ],
      [
        'Company and legal',
        [
          ['About', 'planned'],
          ['Contact', '/contact'],
          ['Help', 'checksPublic:/help'],
          ['Privacy', '/privacy'],
          ['Terms', '/terms'],
          ['Acceptable use', '/aup'],
          ['Refunds', 'planned'],
          ['DPA', 'planned'],
          ['Subprocessors', '/subprocessors'],
          ['Cookie settings', 'control:cookie-settings'],
        ],
      ],
    ]);
  });

  it('keeps four top-level header items, with Developers moved under Learn', () => {
    expect(MARKETING_NAV.map((e) => e.label)).toEqual([
      'Product',
      'For agencies',
      'Learn',
      'Pricing',
    ]);
    const learn = MARKETING_NAV.find(isGroup);
    expect(learn?.label).toBe('Learn');
    expect(learn?.items.map((i) => [i.label, i.planned ? 'planned' : i.href])).toEqual([
      ['Blog', '/blog'],
      ['Research', '/blog/research'],
      ['Guides', '/guides'],
      ['Docs', 'planned'],
      ['Developers', '/developers'],
    ]);
    expect(MARKETING_NAV.filter(isGroup)).toHaveLength(1);
    expect(MARKETING_NAV.map((e) => e.label)).not.toContain('Developers');
    expect(LOG_IN).toEqual({ label: 'Log in', href: '/login' });
  });

  it("points the header's Product item at the Product page, as the footer does (note 085)", () => {
    const product = MARKETING_NAV.find((e) => e.label === 'Product');
    expect(product && !isGroup(product) && !product.planned ? product.href : null).toBe('/product');
  });

  // Each note states something about another page's code; these keep the statement true, and
  // fail when that page changes so the entry can change with it.
  const noteOf = (label: string) => {
    const i = [...footerItems, ...navLinks].find((x) => x.label === label);
    return i && 'note' in i ? (i.note ?? '') : '';
  };
  const appSource = (...p: string[]) => readFileSync(join(APP, ...p), 'utf8');

  it('points Research at the research tag page, a static page with no query string', () => {
    const research = [...footerItems, ...navLinks].filter((x) => x.label === 'Research');
    expect(research.length).toBeGreaterThan(0);
    for (const r of research) expect('href' in r ? r.href : undefined).toBe('/blog/research');
    expect(noteOf('Research')).toBe('');
    expect(appSource('blog', 'research', 'page.tsx')).not.toMatch(/searchParams/);
  });

  it('says why Refunds is planned, and /terms still holds the refund terms with no anchor', () => {
    expect(noteOf('Refunds')).toMatch(/no anchor/);
    const terms = appSource('terms', 'page.tsx');
    expect(terms).toMatch(/8\. Billing/);
    expect(terms).toMatch(/refund/);
    expect(terms).not.toMatch(/\bid=/);
  });

  it('serves a live page at every href, header and footer', () => {
    const hrefs = [...liveLinks(footerItems), ...liveLinks(navLinks), LOG_IN].map((l) => l.href);
    expect(hrefs.length).toBeGreaterThan(15);
    // The three /check pages are one dynamic route, whose questions are CHECK_QUESTIONS.
    const checks = new Set<string>(CHECK_QUESTIONS.map(checkPath));
    expect(hrefs.filter((h) => !served(h) && !checks.has(h))).toEqual([]);
  });

  it('tells a path the app does not serve from one it does, on each branch of the check', () => {
    expect(served('/blog')).toBe(true);
    expect(served('/')).toBe(true);
    expect(served('/blog/can-ai-crawlers-see-javascript')).toBe(true);
    expect(served('/changelog')).toBe(false);
    expect(served('/blog/no-such-post')).toBe(false);
    expect(served('/v2-preview')).toBe(false);
    expect(served('/blog/research')).toBe(true);
    expect(served('/blog?tag=research')).toBe(false);
    expect(served('/status#now')).toBe(false);
    expect(served('#')).toBe(false);
    expect(served('mailto:support@crawlmouse.com')).toBe(false);
  });

  describe('against the sitemap', () => {
    const url = (p: string) =>
      p === '/' ? 'https://crawlmouse.com' : `https://crawlmouse.com${p}`;
    const sitemapUrls = async (checksPublic: boolean) => {
      vi.stubEnv('V2_CHECKS_PUBLIC', checksPublic ? '1' : '');
      try {
        const sitemap = (await import('../../app/sitemap')).default;
        return (await sitemap()).map((e) => e.url);
      } finally {
        vi.unstubAllEnvs();
      }
    };
    let urls: string[] = [];
    beforeAll(async () => {
      urls = await sitemapUrls(false);
    });

    it('lists every footer target in the sitemap: the footer links only indexed pages', () => {
      expect(urls.length).toBeGreaterThan(10);
      const links = linksWith(footerItems, CLOSED_FOOTER_GATES);
      expect(links.length).toBeGreaterThan(10);
      expect(links.filter((l) => !urls.includes(url(l.href)))).toEqual([]);
    });

    // Questions Q3, plan review M13: /help is served only while V2_CHECKS_PUBLIC is on, so its
    // footer entry is a link then and text otherwise, and the rule above holds in each state.
    it('names the three checks and /help as the gated entries, on V2_CHECKS_PUBLIC', () => {
      expect(gatedOf(footerItems).map((l) => [l.href, (l as { gate: string }).gate])).toEqual([
        ['/check/gptbot', 'checksPublic'],
        ['/check/javascript', 'checksPublic'],
        ['/check/robots-ai', 'checksPublic'],
        ['/help', 'checksPublic'],
      ]);
    });

    it('with V2_CHECKS_PUBLIC on, lists every footer target, the gated ones included', async () => {
      const lit = await sitemapUrls(true);
      expect(lit).toContain(url('/help'));
      expect(linksWith(footerItems, OPEN).filter((l) => !lit.includes(url(l.href)))).toEqual([]);
    });

    it('with V2_CHECKS_PUBLIC off, lists no gated target, which the footer then shows as text', () => {
      for (const l of gatedOf(footerItems)) expect(urls).not.toContain(url(l.href));
    });
  });

  it('marks a planned entry with no href, and a live one with no planned flag', () => {
    for (const i of [...footerItems, ...navLinks]) {
      if ('control' in i) continue;
      expect(i.planned === true, i.label).toBe(!('href' in i && i.href));
    }
  });
});

const html = (status?: ServiceStatus, gates: FooterGates = CLOSED_FOOTER_GATES) =>
  renderToStaticMarkup(<SiteFooter status={status} gates={gates} />);

/** The footer's column navigation, cut out of the markup. */
const footerNav = (markup: string) => {
  const m = /<nav [^>]*aria-label="Footer"[^>]*>([\s\S]*?)<\/nav>/.exec(markup);
  if (!m) throw new Error('no footer nav');
  return m[1] ?? '';
};

/** Every source file under a folder, tests left out. */
function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : sourcesUnder(p);
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [p] : [];
  });
}

// A client module renders the footer in the browser, where the server's flags read as unset: unless
// it passes the gates, the footer's server render and the browser's disagree (a hydration mismatch).
describe('the footer’s gates on a client page', () => {
  const clientShells = [join(WEB_ROOT, 'components'), APP].flatMap(sourcesUnder).filter((f) => {
    const src = readFileSync(f, 'utf8');
    return /^['"]use client['"]/m.test(src) && /<PageShell\b/.test(src);
  });

  it('finds the client modules that render the shell (anti-vacuity)', () => {
    expect(clientShells.map((f) => relative(WEB_ROOT, f))).toEqual(
      expect.arrayContaining(['components/v2/screens/crawl/CrawlScreen.tsx']),
    );
  });

  it.each(clientShells.map((f) => [relative(WEB_ROOT, f), f]))(
    '%s passes the gates, or renders no footer',
    (_name, file) => {
      for (const tag of readFileSync(file, 'utf8').match(/<PageShell\b[^>]*>/g) ?? [])
        expect(/footer=\{false\}|footerGates=/.test(tag), tag).toBe(true);
    },
  );
});

describe('the footer’s social links (CC-42A decision 7)', () => {
  // The brief's link, written out as independent truth.
  const FACEBOOK = 'https://www.facebook.com/profile.php?id=61596663805615';

  it('is the Facebook page, and nothing else', () => {
    expect(FOOTER_SOCIAL).toEqual([{ label: 'Facebook', href: FACEBOOK, external: true }]);
  });

  it('renders each as an external link that opens apart, with noopener, and says so', () => {
    const out = html();
    expect(FOOTER_SOCIAL.length).toBeGreaterThan(0);
    for (const l of FOOTER_SOCIAL) {
      const href = l.href.replace(/[?.]/g, '\\$&');
      const a = out.match(new RegExp(`<a [^>]*href="${href}"[^>]*>[\\s\\S]*?</a>`));
      expect(a, l.label).not.toBeNull();
      expect(a![0]).toMatch(/rel="noopener"/);
      expect(a![0]).toMatch(/target="_blank"/);
      expect(a![0]).toContain(l.label);
      expect(a![0]).toContain('opens in a new tab');
    }
    expect(out).toContain(`href="${FACEBOOK}"`);
  });

  it('is an https address on another host: the internal-link checks do not apply to it', () => {
    for (const l of FOOTER_SOCIAL) {
      const u = new URL(l.href);
      expect(u.protocol).toBe('https:');
      expect(u.hostname).not.toMatch(/crawlmouse\.com$/);
    }
  });
});

describe('SiteFooter', () => {
  it('carries the brand block: brand link, the one line, the company, the email, the year', () => {
    const out = html();
    expect(out).toMatch(/<a [^>]*aria-label="Crawlmouse home"/);
    expect(out).toMatch(/data-v2-wordmark="">crawl<span [^>]*>mouse<\/span>/);
    // The brief's words, independent of the constants that render them.
    expect(FOOTER_COPY.line).toBe(
      'Crawlmouse fetches your site as each AI crawler and tells you when that changes.',
    );
    expect(FOOTER_COPY.company).toBe('Nahl Technologies Inc. · Indianapolis');
    expect(SUPPORT_EMAIL).toBe('support@crawlmouse.com');
    expect(out).toContain(FOOTER_COPY.line);
    expect(out).toContain(FOOTER_COPY.company);
    expect(out).toContain(`>${SUPPORT_EMAIL}<`);
    expect(out).toContain('>Copy address</button>');
    expect(out).toMatch(new RegExp(`data-v2-year="">${new Date().getFullYear()}<`));
  });

  // Owner ruling (S1 note 125): no "Docs" or "Changelog" in the footer; neither page exists.
  it('names no Docs and no Changelog', () => {
    const words = html()
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');
    expect(words).not.toMatch(/\bDocs\b/);
    expect(words).not.toMatch(/\bChangelog\b/);
  });

  it('shows the email as text, not as a link', () => {
    expect(html()).not.toContain('mailto:');
  });

  it('heads each column, in the map’s order', () => {
    const titles = [...html().matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]);
    expect(titles).toEqual(FOOTER_COLUMNS.map((c) => c.title));
  });

  it.each([
    ['shut', CLOSED_FOOTER_GATES],
    ['open', OPEN],
  ] as const)(
    'with the gates %s, renders a link for each served entry and text for the rest, never a dead link',
    (_state, gates) => {
      const nav = footerNav(html(undefined, gates));
      const links = [...nav.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [
        m[1],
        (m[2] ?? '')
          .replace(/<svg[\s\S]*?<\/svg>/g, '')
          .replace(/<span [^>]*data-v2-sr-only[\s\S]*?<\/span>/g, ''),
      ]);
      expect(links).toEqual(linksWith(footerItems, gates).map((l) => [l.href, l.label]));
      const planned = [...nav.matchAll(/<span [^>]*data-v2-planned=""[^>]*>([^<]*)<\/span>/g)].map(
        (m) => m[1],
      );
      const shut = gatedOf(footerItems).filter((l) => !linksWith(footerItems, gates).includes(l));
      expect(planned).toEqual(
        footerItems
          .filter((i) => ('planned' in i && i.planned) || shut.includes(i as never))
          .map((i) => i.label),
      );
      expect(nav).not.toMatch(/href="#?"/);
    },
  );

  it('reads its gates from V2_CHECKS_PUBLIC when no page passes them', () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    try {
      expect(footerGates()).toEqual(OPEN);
      expect(footerNav(renderToStaticMarkup(<SiteFooter />))).toContain('href="/help"');
    } finally {
      vi.unstubAllEnvs();
    }
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    try {
      expect(footerGates()).toEqual(CLOSED_FOOTER_GATES);
      expect(footerNav(renderToStaticMarkup(<SiteFooter />))).not.toContain('href="/help"');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('renders Cookie settings as a button', () => {
    expect(footerNav(html())).toMatch(/<button type="button"[^>]*>Cookie settings<\/button>/);
  });

  const STATUS: [ServiceStatus | undefined, string, string, string | null][] = [
    ['ok', 'ok', '●', 'operational'],
    ['degraded', 'warn', '▲', 'degraded'],
    ['down', 'bad', '■', 'down'],
    [undefined, 'unverified', '○', null],
  ];

  it.each(STATUS)(
    'draws the status %s as the %s shape %s, and says it in words',
    (status, glyph, char, word) => {
      const link =
        /<a [^>]*href="\/status"[^>]*>([\s\S]*?)<\/a>/.exec(footerNav(html(status)))?.[1] ?? '';
      expect(link).toContain(`data-v2-glyph="${glyph}"`);
      expect(link).toContain(`data-v2-glyph-char="${char}"`);
      expect(link).toMatch(/<svg [^>]*aria-hidden="true"/);
      const spoken = /data-v2-sr-only="">([^<]*)</.exec(link)?.[1] ?? null;
      expect(spoken).toBe(word === null ? null : `: ${word}`);
    },
  );

  it('shows a muted status by default, distinct from each known state', () => {
    const states = STATUS.map(([s]) => /data-v2-status="(\w+)"/.exec(html(s))?.[1]);
    expect(states).toEqual(['ok', 'degraded', 'down', 'unknown']);
  });

  // A page may feed the prop from a status source cast to the type; the type stops nothing at run
  // time. Varied on what the lookup keys on: empty, near-miss words, case, and prototype keys.
  it.each(['', 'maintenance', 'operational', 'OK', '__proto__', 'constructor', 'toString', null])(
    'shows the muted shape for a status outside the three (%j), and still renders',
    (value) => {
      const out = html(value as unknown as ServiceStatus);
      expect(/data-v2-status="(\w+)"/.exec(out)?.[1]).toBe('unknown');
      expect(out).toContain('data-v2-glyph="unverified"');
      expect(out).toContain('Cookie settings');
    },
  );

  it('names no network transport anywhere in the code it renders with, styles included', () => {
    const { files, unresolved } = importClosure(
      join(WEB_ROOT, 'components', 'v2', 'SiteFooter.tsx'),
    );
    expect(unresolved).toEqual([]);
    const names = files.map((f) => relative(WEB_ROOT, f));
    // The closure reaches the client controls, the primitives and the modules outside v2.
    expect(names).toEqual(
      expect.arrayContaining([
        'components/v2/CopyEmail.tsx',
        'components/v2/CookieSettings.tsx',
        'components/v2/Button.tsx',
        'components/v2/footer-links.ts',
        'components/v2/SiteFooter.module.css',
        'components/icons/CrawlmouseMark.tsx',
        'lib/consent.ts',
      ]),
    );
    const offenders = files.filter((f) => TRANSPORT.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => relative(WEB_ROOT, f))).toEqual([]);
  });

  it.each([
    'fetch(url)',
    'await fetch (u)',
    "globalThis.fetch?.call(globalThis, 'https://x')",
    'window.fetch',
    'new XMLHttpRequest()',
    'new EventSource(u)',
    'new WebSocket(u)',
    'navigator.sendBeacon(u)',
    '<iframe src="https://status.example" />',
    '<img src="https://x" />',
    '<script src="https://x" />',
    "await import('./remote')",
    'background: url(https://x/y.png);',
    "const ping = new Image(); ping.src = 'https://x/p.gif';",
    "document.createElement('img')",
    'document.createElement("iframe")',
  ])('the transport matcher catches %s', (src) => {
    expect(TRANSPORT.test(src)).toBe(true);
  });

  it('passes the footer’s own words about fetching', () => {
    expect(TRANSPORT.test(FOOTER_COPY.line)).toBe(false);
    expect(TRANSPORT.test('the footer fetches nothing')).toBe(false);
  });

  it('renders no element that loads from elsewhere: no src attribute in its markup', () => {
    for (const s of [undefined, 'ok', 'down'] as const) expect(html(s)).not.toMatch(/\ssrc=/);
  });

  it('is the footer PageShell renders', () => {
    const shell = renderToStaticMarkup(
      <PageShell status="degraded">
        <main>x</main>
      </PageShell>,
    );
    expect(shell).toContain(renderToStaticMarkup(<SiteFooter status="degraded" />));
  });

  it('styles links in the muted colour with a visible hover, from tokens, with a hairline top rule', () => {
    const css = readFileSync(join(WEB_ROOT, 'components', 'v2', 'SiteFooter.module.css'), 'utf8');
    expect(css).toMatch(/\.footer \{[^}]*border-top: 1px solid var\(--v2-line\)/);
    expect(css).toMatch(/\.list a \{[^}]*color: var\(--v2-mut\)/);
    expect(css).toMatch(/\.list a:hover[^{]*\{[^}]*color: var\(--v2-fg\)/);
    expect(css).toMatch(/\.control:focus-visible \{[^}]*outline: 2px solid var\(--v2-fg\)/);
    // Tokens only: no literal colour anywhere in the footer's styles.
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});

describe('the footer’s two controls', () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  function mount(el: React.ReactElement) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(el));
    return host;
  }

  const setClipboard = (writeText: ((s: string) => Promise<void>) | undefined) =>
    Object.defineProperty(navigator, 'clipboard', {
      value: writeText ? { writeText } : undefined,
      configurable: true,
    });

  it('copies the address and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard(writeText);
    const host = mount(<CopyEmail address={SUPPORT_EMAIL} />);
    await act(async () => host.querySelector('button')?.click());
    expect(writeText).toHaveBeenCalledWith(SUPPORT_EMAIL);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Copied');
  });

  it('clears the notice after a moment', async () => {
    vi.useFakeTimers();
    setClipboard(() => Promise.resolve());
    const host = mount(<CopyEmail address={SUPPORT_EMAIL} />);
    await act(async () => host.querySelector('button')?.click());
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Copied');
    await act(async () => vi.advanceTimersByTime(4000));
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('keeps the notice up for a few seconds from the last copy, and leaves no timer behind', async () => {
    vi.useFakeTimers();
    setClipboard(() => Promise.resolve());
    const host = mount(<CopyEmail address={SUPPORT_EMAIL} />);
    const notice = () => host.querySelector('[role="status"]')?.textContent;
    const click = () => act(async () => host.querySelector('button')?.click());
    await click();
    await act(async () => vi.advanceTimersByTime(2000));
    expect(notice()).toBe('Copied');
    // A second copy restarts the wait: past where the first one would have ended, still up.
    await click();
    await act(async () => vi.advanceTimersByTime(2000));
    expect(notice()).toBe('Copied');
    await act(async () => vi.advanceTimersByTime(2000));
    expect(notice()).toBe('');
    await click();
    act(() => root?.unmount());
    root = null;
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['no clipboard API', undefined],
    ['a refused write', () => Promise.reject(new Error('denied'))],
  ])('selects the address for the reader to copy when there is %s', async (_, writeText) => {
    setClipboard(writeText);
    const host = mount(<CopyEmail address={SUPPORT_EMAIL} />);
    await act(async () => host.querySelector('button')?.click());
    expect(window.getSelection()?.toString()).toBe(SUPPORT_EMAIL);
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/^Selected/);
  });

  it('keeps the address as selectable text, with its status region empty until used', () => {
    setClipboard(undefined);
    const host = mount(<CopyEmail address={SUPPORT_EMAIL} />);
    expect(host.textContent).toContain(SUPPORT_EMAIL);
    expect(host.querySelector('a')).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('makes no request when mounted and used: no fetch and no XMLHttpRequest', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('the footer fetched')));
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
    try {
      setClipboard(() => Promise.resolve());
      const host = mount(<SiteFooter status="ok" />);
      const buttons = [...host.querySelectorAll('button')];
      expect(buttons.map((b) => b.textContent)).toEqual(['Copy address', 'Cookie settings']);
      await act(async () => {
        for (const b of buttons) b.click();
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhr).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
      xhr.mockRestore();
    }
  });

  it('opens the consent banner from Cookie settings, through CONSENT_OPEN_EVENT', () => {
    const heard = vi.fn();
    window.addEventListener(CONSENT_OPEN_EVENT, heard);
    try {
      const host = mount(<CookieSettings />);
      act(() => host.querySelector('button')?.click());
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(CONSENT_OPEN_EVENT, heard);
    }
  });
});

// Note 092: the theme is chosen in one public place, Home's footer, and the root layout applies the
// stored choice before a page paints (lib/theme-boot.ts). No other page draws a switch.
describe('the footer’s theme switch (note 092)', () => {
  const SWITCH = 'data-v2-theme-switch';
  const gates = CLOSED_FOOTER_GATES;

  it('is not drawn by default', () => {
    expect(renderToStaticMarkup(<SiteFooter gates={gates} />)).not.toContain(SWITCH);
    expect(
      renderToStaticMarkup(
        <PageShell footerGates={gates}>
          <main />
        </PageShell>,
      ),
    ).not.toContain(SWITCH);
  });

  it('is drawn in the brand block, after the company line, when the page asks', () => {
    const html = renderToStaticMarkup(<SiteFooter gates={gates} themeSwitch />);
    const brand = /data-v2-footer-brand=""[^>]*>([\s\S]*?)<\/div>\s*<nav/.exec(html)?.[1] ?? '';
    expect(brand).toContain(SWITCH);
    expect(brand.indexOf(FOOTER_COPY.company)).toBeLessThan(brand.indexOf(SWITCH));
    expect(html.split(SWITCH).length - 1).toBe(1);
  });

  it('reaches the footer through PageShell', () => {
    const html = renderToStaticMarkup(
      <PageShell footerGates={gates} footerThemeSwitch>
        <main />
      </PageShell>,
    );
    expect(html.split(SWITCH).length - 1).toBe(1);
  });

  // Each spelling a page could use to draw it: the shell's prop, bare or `={true}`, the footer's prop,
  // or the component itself. The two shared modules that pass it along are the only others allowed.
  const DRAWS = /\b(?:footerThemeSwitch|themeSwitch)\b(?!\?:)|<ThemeSwitch\b/;
  const drawers = [join(WEB_ROOT, 'components'), APP]
    .flatMap(sourcesUnder)
    .filter((f) => DRAWS.test(readFileSync(f, 'utf8')))
    .map((f) => relative(WEB_ROOT, f))
    .sort();

  it('the pattern catches each spelling (anti-vacuity)', () => {
    for (const s of [
      '<PageShell footerThemeSwitch>',
      '<PageShell footerThemeSwitch={true}>',
      '<SiteFooter themeSwitch />',
      '<SiteFooter themeSwitch={x} />',
      '<ThemeSwitch />',
    ])
      expect(DRAWS.test(s), s).toBe(true);
    expect(DRAWS.test('  footerThemeSwitch?: boolean;')).toBe(false);
    expect(DRAWS.test('  themeSwitch?: boolean;')).toBe(false);
  });

  it('is drawn on Home only', () => {
    expect(drawers).toEqual([
      'components/v2/PageShell.tsx',
      'components/v2/SiteFooter.tsx',
      'components/v2/screens/home/HomeScreen.tsx',
    ]);
  });
});
