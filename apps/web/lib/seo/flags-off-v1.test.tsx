import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The page reads the Goal 1 switch (lib/feature-switch.ts), which imports 'server-only'.
vi.mock('server-only', () => ({}));

// CC-40 D2: with the v2 flags off, everything D2 changes is byte-identical to what main served at
// `capturedFrom`. The fixture was captured on that commit, before any D2 change, by rendering each
// of these through the same calls as below; the root share card is compared as the sha256 of its PNG.
// Not compared: the `?<hash>` Next appends to the card's URL, which is a hash of this file's source and
// so changes with the file even though the image does not.
vi.mock('../fonts', () => ({
  fraunces: { variable: '' },
  geist: { variable: '' },
  geistMono: { variable: '' },
}));
vi.mock('../trpc/Provider', () => ({ TrpcProvider: () => null }));
vi.mock('../../components/consent/CookieConsent', () => ({ CookieConsent: () => null }));

const fixture = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'flags-off-v1.json'), 'utf8'),
);
const FLAGS = ['V2_ACCOUNT_DOOR', 'V2_PIPELINE', 'V2_CHECKS_PUBLIC', 'V2_BILLING'];

/**
 * The sha256 of the root share card's PNG with the flags off, as issue #426 redrew it. Redrawn on
 * purpose only: a change here is a change to the card everyone shares while the flags are off.
 */
const REDRAWN_V1_CARD_SHA256 = 'd30eb197bf597c22f4318e13adf6d92ecb26f422f7ecd41768e5c34ded7ab74a';

describe('flags off: what D2 changes is what main served', () => {
  beforeEach(() => {
    vi.resetModules();
    for (const f of FLAGS) vi.stubEnv(f, '');
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('the fixture is the capture from main 66c58828, with a deterministic image', () => {
    expect(fixture.capturedFrom).toBe('66c5882815652950f213bd2f5527fcb17eb46128');
    expect(fixture.ogImage.deterministic).toBe(true);
    expect(fixture.llmsTxt).toContain('honest A–F grade');
  });

  it('the root layout metadata', async () => {
    const { metadata } = await import('../../app/layout');
    expect(JSON.parse(JSON.stringify(metadata))).toEqual(fixture.layoutMetadata);
  });

  // Issue #613 dropped " in seconds" from the default description on purpose; the fixture's three
  // copies of it were updated with it. The wording is written out here, not read from the fixture.
  it('the default description, og and twitter included, states no time', async () => {
    const { metadata } = await import('../../app/layout');
    const wording =
      'Free, no-install internal-linking grader for any website. Find orphan pages, weak hubs, and ' +
      'pages buried too deep — and get a clear A–F grade.';
    expect(metadata.description).toBe(wording);
    expect(metadata.openGraph?.description).toBe(wording);
    expect(metadata.twitter?.description).toBe(wording);
  });

  // Issue #426 redrew the card on the v2 tokens, in IBM Plex, on purpose, so its PNG is no longer
  // main's at `capturedFrom` (fixture.ogImage.pngSha256 is that capture). What stays v1's with the
  // flags off is its alt, size, type and words; the drawing is pinned below as the redrawn card's own
  // PNG, and its markup is held in __tests__/v2/rule-breaks-426.test.tsx.
  it('the root share card: alt, size, type and v1’s words', async () => {
    const og = await import('../../app/opengraph-image');
    expect({ alt: og.alt, size: og.size, contentType: og.contentType }).toEqual({
      alt: fixture.ogImage.alt,
      size: fixture.ogImage.size,
      contentType: fixture.ogImage.contentType,
    });
    const { V1_SHARE_CARD } = await import('./site-copy');
    expect(V1_SHARE_CARD).toEqual({
      alt: fixture.ogImage.alt,
      headline: "Grade your site's internal linking",
      sub: 'Find orphan pages, weak hubs, and deep pages — in seconds.',
      footer: 'Free · No install · Instantly shareable',
    });
    const png = Buffer.from(await og.default().arrayBuffer());
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    // The IHDR's width and height: the PNG is drawn at the size the metadata declares.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
      fixture.ogImage.size.width,
      fixture.ogImage.size.height,
    ]);
    const sha = createHash('sha256').update(png).digest('hex');
    expect(sha).not.toBe(fixture.ogImage.pngSha256);
    // Still deterministic, as the capture was: a second render gives the same bytes.
    const again = Buffer.from(await og.default().arrayBuffer());
    expect(createHash('sha256').update(again).digest('hex')).toBe(sha);
    // The redrawn card with v1's words: v2 tokens, the mouse mark and IBM Plex (issue #426).
    expect(sha).toBe(REDRAWN_V1_CARD_SHA256);
  });

  it('Organization, WebSite and SoftwareApplication structured data', async () => {
    const ld = await import('./jsonld');
    expect(ld.organizationLd()).toEqual(fixture.organizationLd);
    expect(ld.websiteLd()).toEqual(fixture.websiteLd);
    expect(ld.softwareApplicationLd()).toEqual(fixture.softwareApplicationLd);
  });

  it('/llms.txt, byte for byte, but for the post descriptions ruling 3 changed', async () => {
    const { RULED_DESCRIPTIONS } = await import('../blog/ruled-copy');
    let expected: string = fixture.llmsTxt;
    for (const [before, after] of RULED_DESCRIPTIONS) {
      expect(expected.split(`): ${before}\n`).length - 1, before).toBe(1);
      expected = expected.replace(`): ${before}\n`, `): ${after}\n`);
    }
    const { GET } = await import('../../app/llms.txt/route');
    expect(await GET().text()).toBe(expected);
  });
});
