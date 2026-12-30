/**
 * The routes under `/audit/[id]` (CC-22b D1, D4, plan-review 2 and 14): what each answers with
 * V2_CHECKS_PUBLIC off and on, the metadata each sets, and what the v1 page may import.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { ReactElement, ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EdgeRead } from '../../../lib/v2/pipeline/load';
import type { FixRead } from '../../../lib/v2/pipeline/load-fixes';
import type { CheckRead } from '../../../lib/v2/pipeline/public';
import { metadata as notFoundMetadata } from '../../not-found';

vi.mock('server-only', () => ({}));
// The pages read the seat's theme from the session (F-292); a visitor here has none.
vi.mock('@/lib/v2/account/session-theme', () => ({
  sessionTheme: async () => null,
  sessionSeat: async () => ({ theme: null, zone: null }),
}));

const readAudit =
  vi.fn<(id: string, edges: EdgeRead, fixes?: FixRead) => Promise<CheckRead | null>>();
const isReadableAudit = vi.fn<(id: string) => Promise<boolean>>();
vi.mock('./_lib/access', () => ({
  readAudit: (id: string, edges: EdgeRead, fixes?: FixRead) => readAudit(id, edges, fixes),
  isReadableAudit: (id: string) => isReadableAudit(id),
}));

const v1Audit = vi.fn<() => { id: string; url: string } | null>(() => null);
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: v1Audit() }) }) }),
    }),
  }),
}));

const HERE = __dirname;
const ID = 'b0000000-0000-4000-8000-0000000000c1';
const FIX = 'f0000000-0000-4000-8000-000000000001';

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name === 'page.tsx' ? [relative(HERE, path)] : [];
  });
}
const ALL = pages(HERE).sort();
const SUB = ALL.filter((p) => p !== 'page.tsx');
/** The sub-pages that show a graded check only. */
const GRADED = SUB.filter((p) => p !== 'overview/page.tsx');
const params = (file: string) =>
  Promise.resolve(file.startsWith('fix/') ? { id: ID, fixId: FIX } : { id: ID });
/** The path a route file serves for `ID`. */
const pathOf = (file: string) =>
  `/audit/${ID}${file === 'page.tsx' ? '' : `/${file.replace(/\/page\.tsx$/, '').replace('[fixId]', FIX)}`}`;

/**
 * What each graded route reads of the link graph (e1 notes 030, 031): the fix page draws no link, so
 * it reads none; the segments' tab row reads the edges into error pages and the stored count; the
 * link map reads every edge. Pinned, so a page that starts reading the graph is a decision, not a drift.
 */
const EDGES: Record<string, EdgeRead> = {
  'access/page.tsx': 'into-errors',
  'changes/page.tsx': 'into-errors',
  'content/page.tsx': 'into-errors',
  'fix/[fixId]/page.tsx': 'none',
  'links/page.tsx': 'into-errors',
  'map/page.tsx': 'all',
  'nojs/page.tsx': 'into-errors',
  'signals/page.tsx': 'into-errors',
  'structure/page.tsx': 'into-errors',
};

/** What each v2 route's page reads, as its metadata must: EDGES, and the overview's. */
const READS: Record<string, EdgeRead> = { ...EDGES, 'overview/page.tsx': 'overview' };

/**
 * What each route reads of the site's fixes (issue #584): the overview, the map and the fix page what
 * each shows; a segment page every fix. Pinned as EDGES is.
 */
const fixesOf = (file: string): FixRead =>
  file === 'overview/page.tsx'
    ? 'overview'
    : file === 'map/page.tsx'
      ? 'map'
      : file.startsWith('fix/')
        ? `fix:${FIX}`
        : 'all';

const PAGE_METADATA = (file: string) => ({
  // v2's own title, not the root layout's v1 default ("Grade your site's internal linking").
  title: 'Check results',
  robots: { index: false, follow: true },
  alternates: { canonical: pathOf(file) },
});

const metadataOf = async (file: string) =>
  (
    (await import(`./${file}`)) as {
      generateMetadata(p: { params: ReturnType<typeof params> }): Promise<unknown>;
    }
  ).generateMetadata({ params: params(file) });

const flag = (on: boolean) => vi.stubEnv('V2_CHECKS_PUBLIC', on ? '1' : '');
/** What a thrown `notFound()` or `redirect()` carries. */
const digestOf = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (error) {
    return String((error as { digest?: string }).digest);
  }
  return 'returned';
};
const waiting: CheckRead = {
  state: 'waiting',
  checkId: ID,
  host: 'example.com',
  status: 'queued',
  queuedAt: '2026-11-06T10:00:00Z',
  startedAt: null,
  progress: null,
  deferredUntil: null,
  kept: false,
};

// The first import of a route loads the screens behind it, which takes longer than one test's time.
beforeAll(async () => {
  await import('./access/page');
  await import('./overview/page');
  await import('./page');
}, 120_000);

afterEach(() => {
  vi.unstubAllEnvs();
  readAudit.mockReset();
  isReadableAudit.mockReset();
  v1Audit.mockReset();
  v1Audit.mockReturnValue(null);
});

describe('the route files', () => {
  it('are the v1 page, the v2 overview, seven segments, the fix page and the map', () => {
    expect(ALL).toEqual([
      'access/page.tsx',
      'changes/page.tsx',
      'content/page.tsx',
      'fix/[fixId]/page.tsx',
      'links/page.tsx',
      'map/page.tsx',
      'nojs/page.tsx',
      'overview/page.tsx',
      'page.tsx',
      'signals/page.tsx',
      'structure/page.tsx',
    ]);
  });

  it('have no layout, which would wrap the v1 page too', () => {
    expect(readdirSync(HERE)).not.toContain('layout.tsx');
  });

  // e1 note 035: a stalled read is bounded (lib/supabase/bounded-fetch.ts), and the page never runs
  // past this; a static literal, as a route segment export must be (§7).
  // The v1 page (page.tsx) is a kept page whose exports must stay v1's ((v2-kept)/kept-pages.test.tsx);
  // its reads are bounded by the client all the same.
  it.each(SUB)('%s exports maxDuration 30, as a literal', async (file) => {
    expect(((await import(`./${file}`)) as { maxDuration?: unknown }).maxDuration).toBe(30);
    expect(readFileSync(join(HERE, file), 'utf8')).toMatch(/^export const maxDuration = 30;$/m);
  });

  it.each(ALL)('%s is not indexed, and its canonical is its own path', async (file) => {
    flag(true);
    readAudit.mockResolvedValue(waiting);
    expect(await metadataOf(file)).toEqual(PAGE_METADATA(file));
    // A v2 page asks the read its page asks, so React's cache serves both from one read.
    if (file !== 'page.tsx') expect(readAudit).toHaveBeenCalledWith(ID, READS[file], fixesOf(file));
  });
});

/**
 * Next keeps a page's metadata when the page then calls notFound(), and streams it into the head
 * after the 404: so the metadata itself must be the 404's when the check cannot be read, or the 404
 * carries the page's canonical (e1 note 121, measured on /audit/<bad>/overview in a browser).
 */
describe('the metadata of a check that cannot be read', () => {
  it.each(SUB)('%s: no check, the 404’s metadata', async (file) => {
    flag(true);
    readAudit.mockResolvedValue(null);
    const metadata = await metadataOf(file);
    expect(metadata).toEqual(notFoundMetadata);
    expect(metadata).toMatchObject({ alternates: { canonical: null } });
  });

  it.each(SUB)('%s: with V2_CHECKS_PUBLIC off, the 404’s metadata and no read', async (file) => {
    flag(false);
    expect(await metadataOf(file)).toEqual(notFoundMetadata);
    expect(readAudit).not.toHaveBeenCalled();
  });

  it.each(SUB)('%s: a read that fails keeps the page’s, for its error screen', async (file) => {
    flag(true);
    readAudit.mockRejectedValue(new Error('supabase read failed'));
    expect(await metadataOf(file)).toEqual(PAGE_METADATA(file));
  });
});

describe('with V2_CHECKS_PUBLIC off', () => {
  it.each(SUB)('%s is a 404 before any check is read', async (file) => {
    flag(false);
    const route = (await import(`./${file}`)) as { default(p: object): Promise<unknown> };
    const digest = await digestOf(() =>
      route.default({ params: params(file), searchParams: Promise.resolve({}) }),
    );
    expect(digest).toContain('404');
    expect(readAudit).not.toHaveBeenCalled();
  });

  it('the overview reads no v2 check and serves the v1 audit', async () => {
    flag(false);
    v1Audit.mockReturnValue({ id: ID, url: 'https://example.com' });
    const route = await import('./page');
    const node = (await route.default({
      params: params('page.tsx'),
      searchParams: Promise.resolve({}),
    })) as ReactElement;
    expect(readAudit).not.toHaveBeenCalled();
    expect(isReadableAudit).not.toHaveBeenCalled();
    expect(v1Audit).toHaveBeenCalledTimes(1);
    // The v1 page's own markup (a fragment), not a v2 component.
    expect(typeof node.type).not.toBe('function');
  });

  it('/audit/[id] is a plain 404 for an id no v1 audit has, with no redirect', async () => {
    flag(false);
    const route = await import('./page');
    const digest = await digestOf(() =>
      route.default({ params: params('page.tsx'), searchParams: Promise.resolve({}) }),
    );
    expect(digest).toContain('404');
    expect(digest).not.toContain('NEXT_REDIRECT');
  });

  it('there is no not-found file beside the v1 page, which would change its 404', () => {
    expect(readdirSync(HERE)).not.toContain('not-found.tsx');
  });

  it('the overview’s 404 page is the site’s own', async () => {
    flag(false);
    const { default: AuditNotFound } = await import('./overview/not-found');
    const { default: RootNotFound } = await import('../../not-found');
    expect(renderToStaticMarkup(<AuditNotFound />)).toBe(renderToStaticMarkup(<RootNotFound />));
  });
});

describe('with V2_CHECKS_PUBLIC on', () => {
  it('/audit/[id] sends a v2 check the viewer may read to its overview, without loading it or a v1 lookup', async () => {
    flag(true);
    isReadableAudit.mockResolvedValue(true);
    const route = await import('./page');
    const digest = await digestOf(() =>
      route.default({ params: params('page.tsx'), searchParams: Promise.resolve({}) }),
    );
    expect(digest).toContain('NEXT_REDIRECT');
    expect(digest).toContain(`/audit/${ID}/overview;`);
    expect(isReadableAudit.mock.calls).toEqual([[ID]]);
    // The overview, a request of its own, is what loads the check.
    expect(readAudit).not.toHaveBeenCalled();
    expect(v1Audit).not.toHaveBeenCalled();
  });

  it('the overview shows the check in whatever state it is, and is a 404 for an id that reads none', async () => {
    flag(true);
    readAudit.mockResolvedValue(waiting);
    const route = await import('./overview/page');
    const node = (await route.default({ params: params('overview/page.tsx') })) as ReactElement<{
      read: CheckRead;
    }>;
    expect(node.type).toBe((await import('./_lib/CheckPage')).CheckPage);
    expect(node.props.read).toBe(waiting);
    // The page asks what its metadata asks (above), so the check is read once.
    expect(readAudit).toHaveBeenCalledWith(ID, 'overview', 'overview');
    readAudit.mockResolvedValue(null);
    expect(await digestOf(() => route.default({ params: params('overview/page.tsx') }))).toContain(
      '404',
    );
  });

  it('an id that reads no v2 check is looked up as a v1 audit; one that is neither goes to the overview’s 404', async () => {
    flag(true);
    isReadableAudit.mockResolvedValue(false);
    const route = await import('./page');
    const run = () =>
      route.default({ params: params('page.tsx'), searchParams: Promise.resolve({}) });
    const digest = await digestOf(run);
    expect(digest).toContain('NEXT_REDIRECT');
    expect(digest).toContain(`/audit/${ID}/overview;`);
    expect(v1Audit).toHaveBeenCalledTimes(1);
    v1Audit.mockReturnValue({ id: ID, url: 'https://example.com' });
    expect(await digestOf(run)).toBe('returned');
    expect(readAudit).not.toHaveBeenCalled();
  });

  it.each(GRADED)('%s is a 404 for an id that reads no check', async (file) => {
    flag(true);
    readAudit.mockResolvedValue(null);
    const route = (await import(`./${file}`)) as { default(p: object): Promise<ReactElement> };
    const digest = await digestOf(async () => {
      const node = await route.default({ params: params(file), searchParams: Promise.resolve({}) });
      // The route returns its page component; rendering it is what reads the check.
      await (node.type as (p: object) => Promise<unknown>)(node.props as object);
    });
    expect(digest).toContain('404');
    expect(readAudit).toHaveBeenCalledWith(ID, EDGES[file], fixesOf(file));
  });

  it('the table of edge reads names every graded route', () => {
    expect(Object.keys(EDGES).sort()).toEqual([...GRADED].sort());
  });

  it.each(GRADED)(
    '%s sends a check that is not graded to the overview, which shows its state',
    async (file) => {
      flag(true);
      readAudit.mockResolvedValue(waiting);
      const route = (await import(`./${file}`)) as { default(p: object): Promise<ReactElement> };
      const digest = await digestOf(async () => {
        const node = await route.default({
          params: params(file),
          searchParams: Promise.resolve({}),
        });
        await (node.type as (p: object) => Promise<unknown>)(node.props as object);
      });
      expect(digest).toContain('NEXT_REDIRECT');
      expect(digest).toContain(`/audit/${ID}/overview;`);
    },
  );

  it('the 404 page does not say a kept result is gone, and offers a way in', async () => {
    flag(true);
    const { default: AuditNotFound } = await import('./overview/not-found');
    const markup = renderToStaticMarkup(<AuditNotFound />);
    expect(markup).toContain('It may belong to an account, or it may have expired.');
    expect(markup).not.toContain('does not exist');
    expect(markup).toContain('24 hours');
    expect(markup).toContain('href="/login"');
  });

  // D2's v2-404.html, screen 2: the v2 shell, Log in as the one primary, the address form beside it.
  it('with the flag on, the 404 page is the island, which loads the v2 screen only when shown', async () => {
    flag(true);
    const { default: AuditNotFound } = await import('./overview/not-found');
    const { AuditNotFoundIsland } =
      await import('../../../components/v2/screens/not-found/AuditNotFoundIsland');
    expect((AuditNotFound() as ReactElement).type).toBe(AuditNotFoundIsland);
  });

  it('the 404 page is the v2 design: Log in first, the address form second, and why it might not open', async () => {
    const { AuditNotFoundScreen } =
      await import('../../../components/v2/screens/not-found/AuditNotFoundScreen');
    const doc = new JSDOM(renderToStaticMarkup(<AuditNotFoundScreen />)).window.document;
    expect(doc.querySelector('[data-v2-shell]')).not.toBeNull();
    expect(doc.body.innerHTML).not.toContain('bg-cream');
    const main = doc.querySelector('main')!;
    expect(main.querySelectorAll('h1')).toHaveLength(1);
    expect(main.querySelector('h1')!.textContent).toBe('We can’t show this audit.');
    expect(main.textContent).toContain(
      'This page reads the same either way, so it never says whether a private result exists.',
    );
    const primary = doc.querySelectorAll('[data-v2-primary]');
    expect(primary).toHaveLength(1);
    expect(primary[0]!.textContent).toBe('Log in');
    expect(primary[0]!.getAttribute('href')).toBe('/login');
    const form = main.querySelector('form')!;
    expect(form.querySelector('button[type="submit"]')!.textContent).toBe('Start the audit');
    const input = form.querySelector('input[name="url"]')!;
    expect(form.querySelector(`label[for="${input.id}"]`)!.textContent).toBe(
      'Audit a site: type its address',
    );
    const card = main.querySelector('section[aria-labelledby]')!;
    expect(card.querySelector('h2')!.textContent).toBe('Why it might not open');
    expect([...card.querySelectorAll('dt')].map((d) => d.textContent)).toEqual([
      'It was never kept',
      'It is kept in an account',
      'It was a fix',
    ]);
  });

  it('the 404 page takes nothing, so a private result and a missing id cannot read differently', async () => {
    const { default: AuditNotFound } = await import('./overview/not-found');
    expect(AuditNotFound.length).toBe(0);
    const source = readFileSync(join(HERE, 'overview/not-found.tsx'), 'utf8');
    expect(source).not.toMatch(/params|readAudit|supabase|cookies\(|headers\(/);
  });

  const NOT_FOUND_PAGES: Record<string, () => Promise<{ default: () => ReactNode }>> = {
    access: () => import('./access/not-found'),
    changes: () => import('./changes/not-found'),
    content: () => import('./content/not-found'),
    'fix/[fixId]': () => import('./fix/[fixId]/not-found'),
    links: () => import('./links/not-found'),
    map: () => import('./map/not-found'),
    nojs: () => import('./nojs/not-found'),
    signals: () => import('./signals/not-found'),
    structure: () => import('./structure/not-found'),
  };

  /** Each folder under the audit that holds a page of its own, the overview's excepted. */
  const tabs = (dir = ''): string[] =>
    readdirSync(join(HERE, dir), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('_') && e.name !== 'overview')
      .flatMap((e) => {
        const sub = join(dir, e.name);
        return [...(existsSync(join(HERE, sub, 'page.tsx')) ? [sub] : []), ...tabs(sub)];
      });

  it('lists every tab on disk, so a new tab cannot miss the page below', () => {
    expect(tabs().sort()).toEqual(Object.keys(NOT_FOUND_PAGES).sort());
  });

  it.each(Object.keys(NOT_FOUND_PAGES))(
    '%s answers a refused or missing id with the same page',
    async (tab) => {
      flag(true);
      const { default: Overview } = await import('./overview/not-found');
      const { default: Tab } = await NOT_FOUND_PAGES[tab]!();
      expect(renderToStaticMarkup(<Tab />)).toBe(renderToStaticMarkup(<Overview />));
    },
  );
});

describe('what the v1 page and its 404 import', () => {
  /**
   * The module specifiers a file imports statically, not through `import()`: `import … from '…'`,
   * and the bare `import '…'` a stylesheet is imported with. One file deep: the modules it names
   * are not read in turn.
   */
  const importsOf = (source: string) =>
    [...source.matchAll(/^import\s(?:[^;'"]*?\sfrom\s+)?'([^']+)';/gm)].map((m) => m[1]!);
  const staticImports = (file: string) => importsOf(readFileSync(join(HERE, file), 'utf8'));
  const V2 = /_lib\/|_crawl\/|components\/v2|styles\/v2|lib\/v2/;

  /**
   * The v2 modules that hold no screen, and so no stylesheet: the reader of a check, its paths, and
   * the audit 404's island, whose screen loads through `next/dynamic` only when the page is shown
   * (its own static edges are held to the same rule in __tests__/v2/not-found-island.test.tsx).
   */
  const NO_SCREEN = [
    './_lib/access',
    '@/lib/v2/view/audit-hrefs',
    '@/components/v2/screens/not-found/AuditNotFoundIsland',
  ];
  /** Each module a file reaches: `import … from`, and `import()`. */
  const reached = (file: string) => [
    ...staticImports(file),
    ...[...readFileSync(join(HERE, file), 'utf8').matchAll(/import\(\s*'([^']+)'/g)].map(
      (m) => m[1]!,
    ),
  ];

  it.each(['page.tsx', 'overview/not-found.tsx'])(
    '%s reaches no v2 screen, by import or by import(), so the v1 page links no v2 stylesheet',
    (file) => {
      const modules = reached(file);
      expect(modules.length).toBeGreaterThan(2);
      // `./_lib/…` from the route, `../_lib/…` from a folder under it.
      expect(modules.filter((m) => V2.test(m) && !NO_SCREEN.includes(m))).toEqual([]);
    },
  );

  it('the reader of a check, which the v1 page loads under the flag, imports no screen and no stylesheet', () => {
    const imports = staticImports('_lib/access.ts');
    expect(imports.length).toBeGreaterThan(2);
    expect(imports.filter((m) => /components\/|\.css$|\.tsx$|CheckPage|ReadyPage/.test(m))).toEqual(
      [],
    );
  });

  // audit-hrefs.ts is what the v1 page imports; no-packet.ts is what the screens import of a view.
  it.each(['audit-hrefs.ts', 'no-packet.ts'])(
    'lib/v2/view/%s imports types only, so importing it brings no other module',
    (file) => {
      const source = readFileSync(join(HERE, '../../../lib/v2/view', file), 'utf8');
      const imports = [...source.matchAll(/^import\s+(type\s)?[^;]*;/gms)];
      expect(imports.length).toBeGreaterThan(0);
      expect(imports.filter((m) => m[1] === undefined).map((m) => m[0])).toEqual([]);
    },
  );

  it('the scan sees a static v2 import where there is one, with `from` and without', () => {
    expect(staticImports('access/page.tsx').filter((m) => V2.test(m))).not.toEqual([]);
    // A stylesheet is imported bare. This one is the v2 tokens, in a file the v1 page must not reach.
    const bare = staticImports('_lib/CheckPage.tsx').filter((m) => /\.css$/.test(m));
    expect(bare).toEqual(['../../../../styles/v2/tokens.css']);
    expect(bare.filter((m) => V2.test(m))).toEqual(bare);
    // An import written over several lines is one import, named by its `from`.
    expect(importsOf("import {\n  a,\n  type B,\n} from './x';\nimport './y.css';\n")).toEqual([
      './x',
      './y.css',
    ]);
  });
});

describe('the metadata of the audit 404s', () => {
  /** Every not-found file under /audit/[id], found on disk, so a new tab's 404 cannot be missed. */
  function notFounds(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return notFounds(path);
      return name === 'not-found.tsx' ? [path] : [];
    });
  }

  it('finds the overview’s 404 and the tabs’ and the fix page’s, which re-export it', () => {
    expect(
      notFounds(HERE)
        .map((p) => relative(HERE, p))
        .sort(),
    ).toEqual(
      [
        'access',
        'changes',
        'content',
        'fix/[fixId]',
        'links',
        'map',
        'nojs',
        'overview',
        'signals',
        'structure',
      ].map((d) => join(d, 'not-found.tsx')),
    );
  });

  // A 404 is no page of the site: without its own metadata, Next gives it the root layout's, which
  // is the home page's canonical ('/') and "index, follow" (measured on /audit/<bad>/overview).
  for (const file of notFounds(HERE)) {
    it(`${relative(HERE, file)} carries no canonical and asks not to be indexed`, async () => {
      const mod = (await import(file)) as { metadata?: import('next').Metadata };
      expect(mod.metadata?.alternates?.canonical).toBeNull();
      expect(mod.metadata?.robots).toEqual({ index: false, follow: true });
      expect(mod.metadata?.title).toBe('Page not found');
    });
  }
});
