/**
 * Issue #426: the two image baselines the Playwright harness cannot draw (tests/visual/safety-net.spec.ts,
 * `NOT_BASELINED`), drawn here instead and compared as images with the PNGs in `__snapshots__/`.
 *
 * - The report share card `/r/<slug>/opengraph-image`: the harness has no database, so the route is
 *   called with its report read stubbed, and the PNG is next/og's own (satori and resvg, with the
 *   IBM Plex faces the card loads).
 * - The first page of a client-report PDF: `renderPdf`'s bytes, rasterised by pdf.js.
 *
 * A baseline that is missing is written on a local run and fails in CI, as Playwright and vitest's
 * own snapshots do. `vitest run -u` redraws every baseline here. A failed comparison writes the image
 * it drew to `test-results/artefacts/` (gitignored) for inspection.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicReportRow } from '@/lib/reports';
import { fixture } from '@/lib/v2/fixtures';
import { buildPublicSnapshot } from '@/lib/v2/reports/build-snapshot';
import { auditDoc } from '@/lib/v2/reports/generate-doc';
import { renderPdf } from '@/lib/v2/reports/pdf';
import { FIRST_AUDIT } from '@/lib/v2/view/segment/test-helpers';

const store = vi.hoisted(() => ({ row: null as unknown }));
vi.mock('@/lib/reports', () => ({ getPublicReport: async () => store.row }));
vi.mock('@/lib/v2/reports/share-control', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/v2/reports/share-control')>()),
  supabaseShareControlStore: () => ({
    read: async () => ({ state: 'none' }),
    write: async () => {},
  }),
}));

const SNAPSHOTS = join(__dirname, '__snapshots__');
const ACTUAL = join(process.cwd(), 'test-results', 'artefacts');

/** At most this share of pixels may differ, as safety-net.spec.ts allows the other artefacts. */
const MAX_DIFF_RATIO = 0.002;
/** A pixel differs when a channel moves by more than this, out of 255 (anti-aliasing noise). */
const CHANNEL_TOLERANCE = 32;

async function pixelsOf(png: Buffer) {
  const img = await loadImage(png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return {
    width: img.width,
    height: img.height,
    data: ctx.getImageData(0, 0, img.width, img.height).data,
  };
}

/** The share of pixels that differ between two PNGs of the same size; 1 when the sizes differ. */
async function diffRatio(a: Buffer, b: Buffer): Promise<number> {
  const [x, y] = await Promise.all([pixelsOf(a), pixelsOf(b)]);
  if (x.width !== y.width || x.height !== y.height) return 1;
  let differ = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    for (let c = 0; c < 4; c++) {
      if (Math.abs(x.data[i + c]! - y.data[i + c]!) > CHANNEL_TOLERANCE) {
        differ++;
        break;
      }
    }
  }
  return differ / (x.width * x.height);
}

async function expectMatchesBaseline(png: Buffer, name: string) {
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  const file = join(SNAPSHOTS, name);
  const update = expect.getState().snapshotState?.['_updateSnapshot'] === 'all';
  if (update || !existsSync(file)) {
    if (process.env.CI && !update) throw new Error(`${name}: no baseline; draw it locally`);
    writeFileSync(file, png);
    return;
  }
  const ratio = await diffRatio(png, readFileSync(file));
  if (ratio > MAX_DIFF_RATIO) {
    mkdirSync(ACTUAL, { recursive: true });
    writeFileSync(join(ACTUAL, name.replace(/\.png$/, '-actual.png')), png);
  }
  expect(ratio, `${name}: share of pixels that moved`).toBeLessThanOrEqual(MAX_DIFF_RATIO);
}

describe('the report share card, as a PNG', () => {
  const MINTED = '2026-11-12T18:00:00.000Z';
  const row = (extra: Partial<PublicReportRow>): PublicReportRow => ({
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
    ...extra,
  });

  beforeEach(() => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://crawlmouse.com');
  });
  afterEach(() => vi.unstubAllEnvs());

  async function png(): Promise<Buffer> {
    const { default: Image } = await import('../../app/r/[slug]/opengraph-image');
    const res = await Image({ params: Promise.resolve({ slug: 'abc123' }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    return Buffer.from(await res.arrayBuffer());
  }

  it('a v2 report: host, both grades and the headline', async () => {
    const snapshot = buildPublicSnapshot(fixture('bad-site'), FIRST_AUDIT['bad-site'], MINTED);
    store.row = row({ report_snapshot: snapshot as unknown as PublicReportRow['report_snapshot'] });
    await expectMatchesBaseline(await png(), 'artefact-og-report-v2.png');
  }, 60_000);

  // satori draws a <div> of more than one child node only as flex; the score line was two text nodes
  // and threw, so no v1 grade card was drawn. The PNG is the check.
  it('a v1 report: its grade card', async () => {
    store.row = row({ grade: 'B', score: 79, claimed_at: MINTED });
    await expectMatchesBaseline(await png(), 'artefact-og-report-v1.png');
  }, 60_000);
});

describe('the client-report PDF, first page', () => {
  it('rasterised by pdf.js at 2× (A4 at 144 dpi)', async () => {
    const doc = auditDoc(
      { dataset: fixture('bad-site'), checkId: 'c0000000-0000-4000-8000-000000000001' },
      { home: 'https://crawlmouse.com/' },
    );
    const bytes = await renderPdf(doc);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = pdfjs.getDocument({
      data: bytes,
      useSystemFonts: false,
      disableFontFace: true,
    });
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    // PDF pages have no background of their own: white, as a viewer draws the paper.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    await loading.destroy();
    await expectMatchesBaseline(canvas.toBuffer('image/png'), 'artefact-pdf-audit-page-1.png');
  }, 60_000);
});
