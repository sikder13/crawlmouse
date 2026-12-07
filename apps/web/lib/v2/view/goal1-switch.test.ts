/**
 * Goal 1 rule 2 on the public pages: a feature named in `V2_HIDE_FEATURES` disappears from Pricing,
 * For agencies, Home, the free check pages and `/llms.txt`. With nothing hidden, each view's output
 * equals its output with every feature passed as shown, and the rows this file names keep the words
 * pinned under "nothing hidden" and in Home's first case. The views take the switch's answer as a plain record (`features`); the server entry
 * points call `shownFeatures()`. `/agencies`, `/`, `/check/*` and `/llms.txt` are static, so they
 * read the switch at build time and a change to it takes a redeploy; `/pricing` reads it per request.
 */
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgenciesScreen } from '../../../components/v2/screens/agencies/AgenciesScreen';
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { homePage } from '../../../components/v2/screens/home/home-page';
import { v2KeyPages } from '../../seo/llms-v2';
import { v2LlmsDescriptor } from '../../seo/site-copy';
import type { RiskFeature } from '../../feature-switch';
import { ALL_SHOWN, NOJS_FIX_TYPES, type Features } from '../features';
import { agenciesView } from './agencies';
import { checkDescription, checkPageView } from './check-pages';
import { pricingView } from './pricing';
import type { Check } from '@crawlmouse/types/v2';
import { findCheck, fixesAsOf, fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { headline } from '../reports/build-snapshot';
import { aiShortSummary } from '../sentences';

vi.mock('server-only', () => ({}));
vi.mock('@/components/analytics/TrackView', () => ({ TrackView: () => null }));
vi.mock('@/components/analytics/ReferralCapture', () => ({ ReferralCapture: () => null }));
const { RISK_FEATURES } = await import('../../feature-switch');

const WEB = join(__dirname, '..', '..', '..');
const NOW = new Date('2026-11-24T12:00:00Z');
const FLAGS = { billing: true, agencySales: true, checksPublic: true, accountDoor: true };
const SAMPLE_AGENCY_NAME = 'Summit Digital';

/** Every feature shown, built from the switch's own list rather than from `ALL_SHOWN`. */
const EVERY = Object.fromEntries(RISK_FEATURES.map((f) => [f, true])) as Record<RiskFeature, true>;
const hide = (...names: RiskFeature[]): Features => ({
  ...EVERY,
  ...Object.fromEntries(names.map((n) => [n, false])),
});

const pricing = (f?: Features) => pricingView({ kind: 'signed_out' }, 'month', NOW, FLAGS, f);
const agencies = (f?: Features) =>
  agenciesView({ billing: true, agencySales: true, accountDoor: true }, f);
const text = (v: unknown) => JSON.stringify(v);
const agenciesHtml = (f: Features) =>
  renderToStaticMarkup(createElement(AgenciesScreen, { data: agencies(f), audit: 'live' }));
const homeHtml = (f: Features = EVERY) =>
  renderToStaticMarkup(createElement(HomeScreen, homePage(f)));
const homeStory = (f: Features = EVERY) => homePage(f).story;
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('nothing hidden', () => {
  it('ALL_SHOWN names the switch’s features, each shown', () => {
    expect(Object.keys(ALL_SHOWN).sort()).toEqual([...RISK_FEATURES].sort());
    expect(Object.values(ALL_SHOWN).every((v) => v === true)).toBe(true);
  });

  it('each view with no record equals the view with every feature passed as shown', () => {
    expect(text(pricing())).toBe(text(pricing(EVERY)));
    expect(text(agencies())).toBe(text(agencies(EVERY)));
    expect(text(homePage(ALL_SHOWN))).toBe(text(homePage(EVERY)));
    for (const q of ['gptbot', 'javascript', 'robots-ai'] as const) {
      expect(text(checkPageView(q))).toBe(text(checkPageView(q, EVERY)));
      expect(checkDescription(q)).toBe(checkDescription(q, EVERY));
    }
    expect(v2LlmsDescriptor()).toBe(v2LlmsDescriptor(EVERY));
  });

  it('the pages still name competitors, 2,000 pages, client reports and the one-pager', () => {
    expect(text(pricing())).toMatch(/competitor/i);
    expect(text(pricing())).toContain('2,000 pages');
    expect(text(agencies())).toMatch(/client report/i);
    expect(words(agenciesHtml(EVERY))).toContain('The prospect one-pager');
  });

  it('the branding rows keep their words', () => {
    const agencyRows = pricing().plans.find((p) => p.tier === 'agency')!.rows;
    expect(agencyRows.map((r) => r.text)).toContain(
      'Reports on your domain with your logo; emails from your address',
    );
    expect(agencies().compare.rows.map((r) => r.label.text)).toContain(
      'Reports and client report pages on your domain, your logo',
    );
  });
});

/** The source files under `dir`, tests aside. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules' || e.name.startsWith('.')) return [];
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.(?:tsx?|mjs|js)$/.test(e.name) && !/\.(?:test|spec)\./.test(e.name) ? [path] : [];
  });
}

/**
 * The files a module's value imports name: `import`, `export … from` and `import()` with a relative
 * or `@/` path, `import type` and `export type` left out (the compiler erases them). A package import
 * is not followed.
 */
function valueImports(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specs = [
    ...[
      ...source.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm),
    ].map((m) => m[1]!),
    ...[...source.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]!),
    ...[...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]!),
  ];
  return specs.flatMap((spec) => {
    const base = spec.startsWith('@/')
      ? join(WEB, spec.slice(2))
      : spec.startsWith('.')
        ? join(dirname(file), spec)
        : null;
    if (base === null) return [];
    const found = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']
      .map((ext) => base + ext)
      .find((f) => existsSync(f) && statSync(f).isFile() && /\.(?:tsx?|mjs|js)$/.test(f));
    return found ? [found] : [];
  });
}

describe('no module a client component reaches imports the switch as a value', () => {
  // AgencyPlusForm.tsx is 'use client' and imports the pricing copy; 'server-only' would fail it.
  // Every 'use client' file under app, components and lib, and each file its value imports reach.
  // instrumentation-client.ts runs in the browser by Next's convention, without the directive.
  const roots = [
    ...['app', 'components', 'lib']
      .flatMap((d) => sources(join(WEB, d)))
      .filter((f) =>
        /^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*['"]use client['"]/.test(readFileSync(f, 'utf8')),
      ),
    join(WEB, 'instrumentation-client.ts'),
  ];
  const reached = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (reached.has(f)) continue;
    reached.add(f);
    queue.push(...valueImports(f));
  }
  const rel = (f: string) => relative(WEB, f);

  it('the walk starts at client files and reaches the modules that take the record', () => {
    expect(roots.map(rel)).toContain('components/v2/screens/pricing/AgencyPlusForm.tsx');
    expect(roots.map(rel)).toContain('instrumentation-client.ts');
    const seen = [...reached].map(rel);
    for (const f of ['lib/v2/copy/pricing.ts', 'lib/v2/features.ts']) expect(seen).toContain(f);
  });

  it('a value import of the switch, planted in a file, is followed to lib/feature-switch.ts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'switch-sweep-'));
    const planted = join(dir, 'planted.ts');
    writeFileSync(
      planted,
      "import { featureShown } from '@/lib/feature-switch';\nexport const x = featureShown;\n",
    );
    try {
      expect(valueImports(planted).map(rel)).toEqual(['lib/feature-switch.ts']);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('lib/feature-switch.ts is not among them', () => {
    expect([...reached].map(rel)).not.toContain('lib/feature-switch.ts');
  });

  // lib/billing/flags.ts itself is reached already (ContinueScreen → PageShell → SiteFooter →
  // lib/auth/flags.ts, for `billingV2Enabled`), so the sweep keys on the two readers of Agency's sale.
  it('no module among them reads billingPublic or agencySalesOpen: the entry points pass them down', () => {
    const readers = [...reached]
      .filter((f) => rel(f) !== 'lib/billing/flags.ts')
      .filter((f) => /\b(?:billingPublic|agencySalesOpen)\b/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(readers).toEqual([]);
  });
});

describe('Pricing and For agencies', () => {
  it('competitors hidden: no competitor sentence on either page', () => {
    expect(text(pricing(hide('competitors')))).not.toMatch(/competitor/i);
    expect(text(agencies(hide('competitors')))).not.toMatch(/competitor/i);
  });

  it.each(['month', 'year'] as const)(
    'pages_2000 hidden (%s): Free keeps its limit, the paid plans state no page figure',
    (interval) => {
      const view = (f?: Features) => pricingView({ kind: 'signed_out' }, interval, NOW, FLAGS, f);
      const rows = (f: Features | undefined, tier: string) =>
        view(f)
          .plans.find((p) => p.tier === tier)!
          .rows.map((r) => r.text);
      expect(rows(undefined, 'pro')).toContain('Up to 2,000 pages per audit');
      expect(rows(undefined, 'agency').join(' ')).toContain('up to 2,000 pages per audit');
      const hidden = hide('pages_2000');
      expect(text(view(hidden))).not.toContain('2,000');
      expect(rows(hidden, 'free')).toContain('Up to 500 pages per audit');
      for (const tier of ['pro', 'agency']) {
        expect(rows(hidden, tier).join(' ')).not.toMatch(/pages per audit|\b500 pages/);
      }
      expect(rows(hidden, 'pro')).toContain('Each with its own audits');
    },
  );

  it('staging_deploys hidden: no staging or preview sentence', () => {
    expect(text(pricing())).toMatch(/staging/i);
    expect(text(pricing(hide('staging_deploys')))).not.toMatch(/staging|preview URL/i);
  });

  it('rendering hidden: no renders row', () => {
    expect(text(pricing())).toContain('Full JavaScript renders');
    expect(text(pricing(hide('rendering')))).not.toContain('Full JavaScript renders');
  });

  it('ai_letter hidden: the crawler line names no grade', () => {
    expect(text(pricing().crawlers)).toContain('count towards your grade');
    expect(text(pricing(hide('ai_letter')).crawlers)).not.toMatch(/grade/i);
  });

  it('ai_letter hidden: the one-pager sample shows Technical SEO alone', () => {
    expect(agencies().onePager.grades.map((g) => g.label)).toEqual([
      'Technical SEO',
      'AI readability',
    ]);
    expect(agencies(hide('ai_letter')).onePager.grades.map((g) => g.label)).toEqual([
      'Technical SEO',
    ]);
    expect(words(agenciesHtml(hide('ai_letter')))).not.toContain('AI readability');
  });

  it('agency_domain hidden: no "emails from your address" on either page', () => {
    expect(text(pricing())).toMatch(/emails from your address/i);
    expect(text(agencies())).toMatch(/emails from your address/i);
    expect(text(pricing(hide('agency_domain')))).not.toMatch(/emails from your address/i);
    expect(text(agencies(hide('agency_domain')))).not.toMatch(/emails from your address/i);
  });

  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s hidden: the Agency card keeps a description that names no hidden feature',
    (name) => {
      const card = pricing(hide(name)).plans.find((p) => p.tier === 'agency')!;
      expect(card.description.hidden).toBe(false);
      expect(card.description.text).not.toBe('');
      expect(card.description.text).not.toMatch(/report|brand|logo|domain|own name/i);
    },
  );

  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s hidden: For agencies renders no one-pager section and no empty heading',
    (name) => {
      const html = agenciesHtml(hide(name));
      expect(words(html)).not.toContain('The prospect one-pager');
      expect(html).not.toContain(SAMPLE_AGENCY_NAME);
      expect(html).not.toMatch(/<h[1-6][^>]*>\s*<\/h[1-6]>/);
    },
  );

  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s hidden: the description and the /llms.txt line drop the branded reports',
    (name) => {
      vi.stubEnv('V2_BILLING', '1');
      vi.stubEnv('V2_AGENCY_SALES', '1');
      expect(agencies().description).toContain('branded client reports are coming');
      const description = agencies(hide(name)).description;
      expect(description).not.toMatch(/branded|client report/i);
      expect(description).toContain('client sites');
      const line = v2KeyPages(hide(name)).find(([, path]) => path === '/agencies')!;
      expect(line[2]).toBe(description);
    },
  );
});

describe('the client report page under either agency name', () => {
  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s alone hidden: no Pricing row names the logo or the domain',
    (name) => {
      const rows = pricing(hide(name)).plans.flatMap((p) => p.rows.map((r) => r.text));
      expect(rows.filter((t) => /logo|your domain/i.test(t))).toEqual([]);
    },
  );

  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s alone hidden: no For agencies compare row names the logo, the domain or the client page',
    (name) => {
      const rows = agencies(hide(name)).compare.rows.map((r) => r.label.text);
      expect(rows.filter((t) => /logo|domain|client report page/i.test(t))).toEqual([]);
      expect(rows).toContain('Sites');
    },
  );
});

/** The bad-site fixture's first audit, read directly. */
const BAD = findCheck(fixture('bad-site'), CHECKS.badFirstAudit);
const keptOut = (crawlers: Check['crawlers']) =>
  crawlers
    .filter((c) => !c.verdict.startsWith('allowed'))
    .map((c) => [c.ua, c.verdict])
    .sort(([a], [b]) => a!.localeCompare(b!));

/**
 * The fixture's audit with crawlers given `like`'s result (its verdict, cause, share and templates):
 * the kept-out ones, or with `every`, all of them.
 */
function letIn(like: string, every = false): Check {
  const m = BAD.crawlers.find((c) => c.ua === like)!;
  const as = {
    verdict: m.verdict,
    cause: m.cause,
    text_share: m.text_share,
    by_template: m.by_template,
  };
  return {
    ...BAD,
    crawlers: BAD.crawlers.map((c) =>
      every || !c.verdict.startsWith('allowed') ? { ...c, ...as } : c,
    ),
  };
}

describe('the summaries with no crawler kept out', () => {
  const HOST = 'example-outfitter.com';

  it('a thin template, nojs hidden: who gets in, no share and no "reads"', () => {
    const thin = letIn('OAI-SearchBot');
    expect(keptOut(thin.crawlers)).toEqual([]);
    // Omitted, the output is what it was: the thin sentence alone.
    expect(aiShortSummary(thin)).toBe('Product pages are empty without JavaScript.');
    expect(headline(thin, HOST)).toBe('Product pages are empty without JavaScript.');
    expect(aiShortSummary(thin, false)).toBe('All four scored crawlers get in.');
    expect(headline(thin, HOST, false)).toBe(`Every crawler we tested is let in to ${HOST}.`);
  });

  it('no thin template: omitted, the all-in sentences are unchanged', () => {
    const asRead = letIn('Googlebot', true);
    expect(aiShortSummary(asRead)).toBe(
      'All four scored crawlers get in and read 100% of the text or more.',
    );
    expect(headline(asRead, HOST)).toBe(`Every crawler we tested reads ${HOST}.`);
    expect(aiShortSummary(asRead, false)).toBe('All four scored crawlers get in.');
  });
});

describe('For agencies under nojs', () => {
  it('the one-pager heading drops the empty-without-JavaScript sentence', () => {
    expect(agencies().onePager.heading).toBe(
      'example-outfitter.com: GPTBot is blocked by a firewall rule; PerplexityBot gets a challenge page. Product pages are empty without JavaScript.',
    );
    // The fixture's crawlers kept out: GPTBot by a Cloudflare rule, PerplexityBot by a challenge.
    expect(keptOut(BAD.crawlers)).toEqual([
      ['GPTBot', 'blocked_by_ua_rule'],
      ['PerplexityBot', 'challenged_ua'],
    ]);
    expect(agencies(hide('nojs')).onePager.heading).toBe(
      'example-outfitter.com: GPTBot is blocked by a firewall rule; PerplexityBot gets a challenge page.',
    );
    expect(agenciesHtml(hide('nojs'))).not.toContain('empty without JavaScript');
  });

  it('the one-pager lists no without-JavaScript fix, and its caption counts what it lists', () => {
    const d = fixture('bad-site');
    const typeOf = new Map(
      fixesAsOf(d, findCheck(d, CHECKS.badFirstAudit)).map((f) => [f.title, f.type]),
    );
    const types = (f?: Features) => agencies(f).onePager.fixes.map((x) => typeOf.get(x.key));
    // Nothing hidden: the three fixes, client rendering among them, as before the switch.
    expect(agencies().onePager.fixes.map((x) => x.title)).toEqual([
      'Let GPTBot and PerplexityBot through Cloudflare',
      'Server-render the product template, 158 pages',
      'Link the 7 orphan pages from their collections',
    ]);
    expect(types()).toContain('client_rendered_template');
    expect(agencies().onePager.fixesCaption).toBe('Three fixes, effects estimated');
    const hidden = agencies(hide('nojs')).onePager;
    expect(types(hide('nojs')).filter((t) => t === undefined || NOJS_FIX_TYPES.has(t))).toEqual([]);
    expect(hidden.fixes.map((x) => [x.n, x.title])).toEqual([
      [1, 'Let GPTBot and PerplexityBot through Cloudflare'],
      [2, 'Link the 7 orphan pages from their collections'],
    ]);
    expect(hidden.fixesCaption).toBe('Two fixes, effects estimated');
    expect(words(agenciesHtml(EVERY))).toContain('Server-render the product template');
    expect(words(agenciesHtml(hide('nojs')))).not.toMatch(/server-render|client-rendered/i);
  });
});

describe('Home', () => {
  const jsNode = 'fill="var(--v2-m2-js)"';

  it('nothing hidden: the plan lines, the words chapter, the text read and the JavaScript-only pages', () => {
    const t = words(homeHtml());
    expect(t).toContain('1 competitor per site');
    expect(t).toContain('3 competitors per site');
    expect(t).toContain('your logo and domain');
    expect(t).toContain('See how much of the page is left.');
    expect(t).toContain('text read');
    expect(homeHtml()).toContain(jsNode);
  });

  it('competitors, the agency features and nojs hidden: none of them is named', () => {
    const t = words(homeHtml(hide('competitors', 'agency_domain', 'agency_white_label', 'nojs')));
    expect(t).not.toMatch(/competitor/i);
    expect(t).not.toMatch(/logo|your domain/i);
    expect(t).not.toContain('See how much of the page is left.');
    expect(t).not.toContain('run JavaScript');
  });

  it.each(['agency_white_label', 'agency_domain'] as const)(
    '%s alone hidden: Home names no logo and no domain',
    (name) => {
      expect(words(homeHtml())).toContain('your logo');
      expect(words(homeHtml(hide(name)))).not.toMatch(/logo|your domain/i);
    },
  );

  it('nojs hidden: the map draws no JavaScript-only page, and no figure or finding names JavaScript', () => {
    const html = homeHtml(hide('nojs'));
    expect(html).not.toContain(jsNode);
    expect(homeStory(hide('nojs')).mapShape.jsOnly).toBe(0);
    expect(homeStory().mapShape.jsOnly).toBe(BAD.structure!.js_only_pages);
    expect(words(html)).not.toContain('text read');
    expect(words(html)).not.toMatch(
      /allowed, thin|client-rendered|client-side|server-render|without their text/i,
    );
    expect(homeStory(hide('nojs')).emptyPages).toBeNull();
    expect(homeStory(hide('nojs')).lane.crawlersSupp).toBeNull();
  });

  it('nojs hidden: the crawler table drops its text column whole', () => {
    const table = (html: string) => {
      const i = html.indexOf('data-h="tbl"');
      return html.slice(i, html.indexOf('</section>', i));
    };
    expect(words(table(homeHtml()))).toMatch(/Text read/i);
    expect(words(table(homeHtml(hide('nojs'))))).not.toMatch(/Text read/i);
  });

  it('ai_letter hidden: no AI readability anywhere on the example', () => {
    expect(words(homeHtml())).toContain('AI readability');
    expect(words(homeHtml(hide('ai_letter')))).not.toContain('AI readability');
  });
});

describe('the free check pages and /llms.txt', () => {
  it('nothing hidden: the grade sentence and the per-page figure are there', () => {
    expect(text(checkPageView('gptbot'))).toContain('AI readability grade');
    expect(text(checkPageView('javascript'))).toContain('page by page, and gives you the number');
    expect(checkDescription('javascript')).toContain('page by page');
    expect(v2LlmsDescriptor()).toContain('AI readability');
  });

  it('ai_letter hidden: /check/gptbot names no grade, and the descriptor no AI readability', () => {
    expect(text(checkPageView('gptbot', hide('ai_letter')))).not.toMatch(/readability grade/i);
    expect(v2LlmsDescriptor(hide('ai_letter'))).not.toContain('AI readability');
    expect(v2LlmsDescriptor(hide('ai_letter'))).toContain('grades SEO');
  });

  it('nojs hidden: /check/javascript promises no per-page figure, keeps its h1 and title', () => {
    const p = text(checkPageView('javascript', hide('nojs')));
    expect(p).not.toContain('gives you the number');
    // The sample's per-page figure ("… shows N words in a browser and M to GPTBot …").
    expect(text(checkPageView('javascript'))).toContain('words in a browser');
    expect(p).not.toContain('words in a browser');
    expect(p).toContain('Can AI crawlers read your site without JavaScript?');
    expect(p).toContain('shows you what each one is served');
    const description = checkDescription('javascript', hide('nojs'));
    expect(description).not.toMatch(/page by page|how much/i);
    const find = (pages: ReturnType<typeof v2KeyPages>) =>
      pages.find(([, path]) => path === '/check/javascript')!;
    const line = find(v2KeyPages(hide('nojs')));
    expect(line[0]).toBe(find(v2KeyPages())[0]);
    expect(line[2]).toBe(description);
  });
});

describe('the server entry points read the switch', () => {
  it('/agencies: its meta, Open Graph and Twitter text under agency_white_label', async () => {
    vi.stubEnv('V2_BILLING', '1');
    vi.stubEnv('V2_AGENCY_SALES', '1');
    vi.stubEnv('V2_HIDE_FEATURES', 'agency_white_label');
    const { metadata } = await import('../../../app/agencies/page');
    const all = JSON.stringify([
      metadata.description,
      metadata.openGraph?.description,
      metadata.twitter?.description,
    ]);
    expect(all).toContain('client sites');
    expect(all).not.toMatch(/branded|client report/i);
    expect(metadata.title).toBe('For agencies');
  });

  it('/check/javascript: its meta description under nojs, the title kept', async () => {
    vi.stubEnv('V2_HIDE_FEATURES', 'nojs');
    const { generateMetadata } = await import('../../../app/check/[question]/page');
    const m = await generateMetadata({ params: Promise.resolve({ question: 'javascript' }) });
    expect(m.description).toBe(checkDescription('javascript', hide('nojs')));
    expect(m.openGraph?.description).toBe(m.description);
    expect(m.title).toBe('AI crawlers and JavaScript: AI visibility check');
  });

  it('/check/javascript: the page body under nojs', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    const { default: CheckPage } = await import('../../../app/check/[question]/page');
    const render = async () =>
      renderToStaticMarkup(
        (await CheckPage({ params: Promise.resolve({ question: 'javascript' }) })) as ReactElement,
      );
    expect(await render()).toContain('words in a browser');
    vi.stubEnv('V2_HIDE_FEATURES', 'nojs');
    const html = await render();
    expect(html).not.toContain('words in a browser');
    expect(html).toContain('Can AI crawlers read your site without JavaScript?');
  });

  it('/llms.txt: the descriptor and the key pages under ai_letter and nojs', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    vi.stubEnv('V2_HIDE_FEATURES', 'ai_letter,nojs');
    const { GET } = await import('../../../app/llms.txt/route');
    const body = await GET().text();
    expect(body).toContain(v2LlmsDescriptor(hide('ai_letter')));
    expect(body).not.toContain('grades SEO and AI readability');
    expect(body).toContain(checkDescription('javascript', hide('nojs')));
  });

  it('Home: LiveHome hides what the switch hides', async () => {
    vi.stubEnv('V2_HIDE_FEATURES', 'nojs');
    const { LiveHome } = await import('../../../components/v2/screens/home/LiveHome');
    const html = renderToStaticMarkup(createElement(LiveHome));
    expect(words(html)).toContain('Homepage');
    expect(words(html)).not.toContain('Text it can read');
  });
});
