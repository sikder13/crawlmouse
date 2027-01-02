/**
 * The v2 report route (CC-29 D1, D6). It reads one thing, the report's row through
 * `getPublicReport` (stubbed here), and renders from that row's snapshot and visibility columns:
 * both Supabase clients are stand-ins that throw on any `.from()` or `.rpc()`, so a read of any
 * other row fails the render. No packet text reaches the markup, for a snapshot of each fixture.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicReportRow } from '@/lib/reports';
import { fixture, FIXTURE_NAMES, type FixtureName } from '@/lib/v2/fixtures';
import { buildPublicSnapshot } from '@/lib/v2/reports/build-snapshot';
import type { PublicSnapshotV2 } from '@/lib/v2/reports/snapshot';
import { packetText } from '@/lib/v2/reports/test-helpers';
import { V2_REWRITES } from '@/lib/v2/rewrites';
import { FIRST_AUDIT } from '@/lib/v2/view/segment/test-helpers';

const store = vi.hoisted(() => ({
  row: null as unknown,
  v1Params: [] as unknown[],
  // S-13: the link's expiry and revocation, as the control store reads it.
  control: { state: 'none' } as unknown,
}));

// S-13: these tests are about a link with no expiry or revocation set, so its control reads 'none'.
vi.mock('@/lib/v2/reports/share-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/v2/reports/share-control')>()),
  supabaseShareControlStore: () => ({
    read: async () => store.control,
    write: async () => {},
  }),
}));

vi.mock('@/lib/reports', () => ({ getPublicReport: async () => store.row }));
const refuse = () => {
  throw new Error('the report page read a row other than its own');
};
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: refuse, rpc: refuse }) }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ from: refuse, rpc: refuse }),
}));
vi.mock('@/components/analytics/ReferralCapture', () => ({ ReferralCapture: () => null }));
vi.mock('@/components/layout/Header', () => ({ Header: () => <header>v1 header</header> }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => <footer>v1 footer</footer> }));
vi.mock('../../r/[slug]/page', async () => {
  const { Header } = await import('@/components/layout/Header');
  const { Footer } = await import('@/components/layout/Footer');
  return {
    default: async ({ params }: { params: unknown }) => {
      store.v1Params.push(params);
      return (
        <>
          <Header />
          <p>v1 report page</p>
          <Footer />
        </>
      );
    },
    generateMetadata: async () => ({ title: 'Crawlmouse Report' }),
  };
});

// F-292 (D-29): a signed-in visitor whose seat is Dark. The public report must not wear it.
vi.mock('@/lib/v2/account/session-theme', () => ({ sessionTheme: async () => 'dark' }));
vi.mock('@/components/v2/SeatTheme', () => ({
  SeatTheme: ({ theme }: { theme: string }) => <i data-seat-theme={theme} />,
}));

const route = await import('./page');

const MINTED = '2026-11-12T18:00:00.000Z';
const snapshotOf = (name: FixtureName): PublicSnapshotV2 =>
  buildPublicSnapshot(fixture(name), FIRST_AUDIT[name], MINTED);

const rowWith = (snapshot: unknown, extra: Partial<PublicReportRow> = {}): PublicReportRow => ({
  domain: 'example-outfitter.com',
  grade: null,
  score: null,
  cms_detected: null,
  orphan_count: null,
  avg_depth: null,
  takedown_requested_at: null,
  created_at: MINTED,
  claimed_at: null,
  listed: false,
  indexable: false,
  hidden_at: null,
  white_label: null,
  report_snapshot: snapshot as PublicReportRow['report_snapshot'],
  ...extra,
});

const props = (slug = 'abc123') => ({ params: Promise.resolve({ slug }) });

/** The page, or for one that answers 404 the segment's own not-found page, and which it was. */
async function answer(slug = 'abc123'): Promise<{ status: 200 | 404; markup: string }> {
  try {
    const page = (await route.default(props(slug))) as ReactElement;
    return { status: 200, markup: renderToStaticMarkup(page) };
  } catch (e) {
    if (!String((e as { digest?: unknown }).digest).includes('404')) throw e;
    const { default: NotFound } = await import('./not-found');
    return { status: 404, markup: renderToStaticMarkup(<NotFound />) };
  }
}
const render = async (slug?: string): Promise<string> => (await answer(slug)).markup;

/** The text a reader can see or a crawler can read: text nodes and every attribute value. */
function readable(markup: string): string[] {
  const { document } = new JSDOM(`<body>${markup}</body>`).window;
  const attributes = [...document.querySelectorAll('*')].flatMap((el) =>
    [...el.attributes].map((a) => a.value),
  );
  return [document.body.textContent ?? '', ...attributes];
}

beforeEach(() => {
  store.control = { state: 'none' };
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  store.row = null;
  store.v1Params = [];
});
afterEach(() => vi.unstubAllEnvs());

describe('app/v2-report/[slug]', () => {
  // S-13: rendered per request, so a revocation or an expiry takes effect on the next open.
  it('is the target of the /r/:slug rewrite, rendered per request', () => {
    expect(V2_REWRITES.find((r) => r.from === '/r/:slug')?.to).toBe('/v2-report/:slug');
    expect(route.dynamic).toBe('force-dynamic');
    expect(route.revalidate).toBe(0);
    expect(Object.keys(route).sort()).toEqual([
      'default',
      'dynamic',
      'generateMetadata',
      'revalidate',
    ]);
  });

  it('reads no request header, so the render is the same for every visitor', () => {
    const src = readFileSync(resolve(__dirname, 'page.tsx'), 'utf8');
    expect(src).not.toMatch(/next\/headers|\bcookies\(|\bheaders\(/);
  });

  it.each(FIXTURE_NAMES)(
    'renders the %s snapshot with no packet text in the markup',
    async (name) => {
      store.row = rowWith(snapshotOf(name));
      const markup = await render();
      expect(markup).toContain(snapshotOf(name).headline.slice(0, 20));
      const packets = packetText(fixture(name));
      if (fixture(name).fixes.some((f) => f.packet !== null))
        expect(packets.length).toBeGreaterThan(0);
      const shown = readable(markup);
      for (const text of packets)
        for (const s of shown) expect(s.includes(text), `"${text}" is in the page`).toBe(false);
    },
  );

  it('the packet check finds a packet command that reaches the page', async () => {
    const d = fixture('bad-site');
    const command = packetText(d).find((s) => s.startsWith('curl'))!;
    expect(command).toContain('"');
    const s = snapshotOf('bad-site');
    store.row = rowWith({ ...s, headline: `${s.headline} ${command}` });
    expect(readable(await render()).some((t) => t.includes(command))).toBe(true);
  });

  it('shows the artboard’s parts, from the snapshot, with one orange element', async () => {
    store.row = rowWith(snapshotOf('bad-site'));
    const markup = await render();
    const text = readable(markup)[0]!;
    expect(text).toContain('Shared audit');
    expect(text).toContain('AI readability');
    expect(text).toContain('The three fixes with the largest estimated effect');
    expect(text).toContain('10 more in the full audit');
    expect(text).not.toContain('· 10 more');
    expect(text).toContain('allowed by robots.txt');
    expect(text).toContain('verified bot, not fetched');
    expect(text).toContain('Tested with tagged user agents. How our crawler works');
    expect(markup).toMatch(/<a [^>]*href="\/bot"[^>]*>How our crawler works<\/a>/);
    expect(text).not.toContain('this link works until');
    expect(markup.match(/data-v2-primary=""/g)).toHaveLength(1);
    expect(markup.match(/<h1/g)).toHaveLength(1);
  });

  it('hands a v1 row, and a missing one, to v1’s page with the same params, in the v2 shell', async () => {
    /** The page's content, between the v2 shell's header and footer; v1's own are not drawn. */
    const content = (markup: string) => {
      const { document } = new JSDOM(`<body>${markup}</body>`).window;
      expect(document.querySelector('[data-v2-shell]')).not.toBeNull();
      expect(markup).not.toContain('v1 header');
      expect(markup).not.toContain('v1 footer');
      return document.querySelector('[data-v2-shell] > [data-v1-content]')!.innerHTML;
    };
    store.row = rowWith({ version: 1, domain: 'ex.com' }, { grade: 'B' });
    expect(content(await render('v1slug'))).toBe('<p>v1 report page</p>');
    store.row = null;
    expect(content(await render('nope'))).toBe('<p>v1 report page</p>');
    expect(await Promise.all(store.v1Params.map((p) => p))).toEqual([
      { slug: 'v1slug' },
      { slug: 'nope' },
    ]);
  });

  it('with the flag off is a 404, a v1 row included', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    store.row = rowWith({ version: 1, domain: 'ex.com' }, { grade: 'B' });
    await expect(route.default(props('abc123'))).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
    expect(store.v1Params).toEqual([]);
  });

  // S-13: a hidden or taken-down v2 report shows the neutral page, with nothing of the report.
  it('a hidden or taken-down v2 report shows the neutral page', async () => {
    for (const extra of [{ hidden_at: MINTED }, { takedown_requested_at: MINTED }]) {
      store.row = rowWith(snapshotOf('bad-site'), extra);
      const { status, markup } = await answer();
      expect(status).toBe(404);
      expect(markup).toContain('This report is no longer available');
      expect(markup).not.toContain(snapshotOf('bad-site').headline.slice(0, 20));
    }
  });
});

describe('the visitor’s theme (F-292, D-29)', () => {
  // The seat theme is carried to the signed-in pages only. A shared report follows the visitor's
  // own device: it sets no data-theme, for a v2 snapshot and for v1’s page alike, with a Dark seat
  // signed in.
  it.each(['a v2 snapshot', 'no row, drawn by v1’s page'])(
    '%s applies no seat theme',
    async (kind) => {
      store.row = kind === 'a v2 snapshot' ? rowWith(snapshotOf('bad-site')) : null;
      const markup = await render();
      expect(markup).not.toContain('data-seat-theme');
      expect(markup).not.toContain('data-theme');
    },
  );
});

// S-13: expiry, revocation and a control that cannot be read close the link with the neutral page.
describe('S-13 share link control', () => {
  const SLUG = 'abc123';
  const snap = () => snapshotOf('bad-site');
  const neutral = ({ status, markup }: { status: number; markup: string }) => {
    expect(status).toBe(404);
    expect(markup).toContain('This report is no longer available');
    expect(markup).not.toContain(snap().host);
    expect(markup).not.toContain(snap().headline.slice(0, 20));
    for (const f of snap().topFixes) expect(markup).not.toContain(f.title);
  };
  const set = (expiresAt: string | null, revokedAt: string | null) => {
    store.control = { state: 'set', control: { expiresAt, revokedAt } };
  };
  const future = () => new Date(Date.now() + 86_400_000).toISOString();
  const past = () => new Date(Date.now() - 1000).toISOString();

  it('opens a link whose expiry is still ahead', async () => {
    store.row = rowWith(snap());
    set(future(), null);
    const markup = await render(SLUG);
    expect(markup).not.toContain('This report is no longer available');
    expect(markup).toContain(snap().host);
  });

  it('shows the neutral page, with nothing of the report, once the link has expired', async () => {
    store.row = rowWith(snap());
    set(past(), null);
    neutral(await answer(SLUG));
    expect(await route.generateMetadata(props(SLUG))).toMatchObject({
      title: { absolute: 'This report is no longer available' },
      robots: { index: false, follow: false },
    });
  });

  it('shows the neutral page once the owner revoked the link, and opens it again once restored', async () => {
    store.row = rowWith(snap());
    set(null, past());
    neutral(await answer(SLUG));
    set(null, null);
    expect(await render(SLUG)).toContain(snap().host);
  });

  it('fails closed: a control that cannot be read, or a read that throws, shows the neutral page', async () => {
    store.row = rowWith(snap());
    store.control = { state: 'unavailable' };
    neutral(await answer(SLUG));
    store.control = null; // a read that answers nothing usable throws inside the page
    neutral(await answer(SLUG));
  });

  it('shows the verdict, its confidence, the coverage line and the access strip, signed out', async () => {
    store.row = rowWith(snap());
    const markup = await render(SLUG);
    const d = new JSDOM('<body>' + markup + '</body>').window.document;
    expect(d.querySelector('[data-v2-share-decision]')).not.toBeNull();
    expect(d.querySelector('[data-v2-verdict]')?.textContent).toBeTruthy();
    expect(d.querySelector('[data-v2-confidence]')?.textContent).toMatch(/^Confidence: /);
    expect(d.querySelector('[data-v2-decision-coverage]')?.textContent).toMatch(
      /^(Tested |Coverage: not measured)/,
    );
    expect(d.querySelector('[data-v2-access]')).not.toBeNull();
  });

  it('says Made with Crawlmouse on a share that is not white-label, and not on a white-label one', async () => {
    store.row = rowWith(snap());
    expect(await render(SLUG)).toContain('Made with Crawlmouse');
    store.row = rowWith(snap(), { white_label: { brandName: 'Acme Agency', logoPath: null } });
    expect(await render(SLUG)).not.toContain('Made with Crawlmouse');
  });

  it('puts no account email, internal id or token in the page source, for either account’s report', async () => {
    for (const slug of ['acct-one-report', 'acct-two-report']) {
      store.row = rowWith(snap());
      const markup = await render(slug);
      // The only address on the page is Crawlmouse's own support address in the footer.
      const addresses = markup.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+.[a-z]{2,}/g) ?? [];
      expect(addresses.filter((a) => a !== 'support@crawlmouse.com')).toEqual([]);
      expect(markup).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
      expect(markup).not.toMatch(/minted_by|account_id|check_id|site_id|token/i);
      // Only this report: the page links to no other report.
      expect(markup).not.toContain('href=' + JSON.stringify('/r/'));
    }
  });
});

describe('generateMetadata', () => {
  const meta = (slug = 'abc123') => route.generateMetadata(props(slug));

  it('titles a v2 report as the artboard does, canonical /r/<slug>, with its own OG image', async () => {
    const snapshot = snapshotOf('bad-site');
    store.row = rowWith(snapshot);
    const title = 'example-outfitter.com audit — shared by Crawlmouse';
    expect(await meta()).toEqual({
      title: { absolute: title },
      description: snapshot.headline,
      robots: { index: false, follow: true },
      alternates: { canonical: '/r/abc123' },
      openGraph: {
        type: 'website',
        siteName: 'Crawlmouse',
        locale: 'en_US',
        url: '/r/abc123',
        title,
        description: snapshot.headline,
        images: [{ url: '/r/abc123/opengraph-image' }],
      },
      twitter: { card: 'summary_large_image', title, description: snapshot.headline },
    });
  });

  it('indexes a v2 report only as its row says', async () => {
    store.row = rowWith(snapshotOf('bad-site'), { claimed_at: MINTED, indexable: true });
    expect((await meta()).robots).toEqual({ index: true, follow: true });
  });

  it('gives every other row v1’s metadata', async () => {
    store.row = rowWith({ version: 1 }, { grade: 'B' });
    expect(await meta()).toEqual({ title: 'Crawlmouse Report' });
    // S-13: a hidden v2 report's metadata names nothing of the report.
    store.row = rowWith(snapshotOf('bad-site'), { hidden_at: MINTED });
    expect(await meta()).toMatchObject({
      title: { absolute: 'This report is no longer available' },
      robots: { index: false, follow: false },
    });
    expect(JSON.stringify(await meta())).not.toContain(snapshotOf('bad-site').host);
  });
});
