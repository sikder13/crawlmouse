/**
 * R-1: the client report PDF's pages, as snapshots. Each page is written out as what `drawDoc` draws
 * on it, in order: each text with its face, size, tone and position in points from the page's top
 * left, each rule and each mark, each link area. The positions come from the embedded fonts' own
 * widths (`measureWith`), as `renderPdf` lays the page out.
 *
 * A page is recorded as its drawing list, not as a picture: the repository has no PDF rasteriser.
 * Any change to what a page shows or where it shows it changes its file under `__snapshots__/`.
 * The documents are the share page previews' (`_preview/proof.ts`), so the PDF pages and the share
 * page snapshots are of the same reports.
 */
import { describe, expect, it } from 'vitest';
import {
  PROOF_PREVIEWS,
  type ProofPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/proof';
import { CLIENT_REPORT_COPY as C } from './client-report-doc';
import type { ReportDoc } from './generate';
import { openPdf, measureWith } from './pdf';
import { drawDoc, PAGE, type PdfSink } from './pdf-layout';

const pt = (n: number) => n.toFixed(2);

/** Each page of `doc` as text: one line per thing drawn, in drawing order. */
async function pagesOf(doc: ReportDoc): Promise<string[]> {
  const { fonts } = await openPdf();
  const pages: string[][] = [];
  const out = (line: string) => pages.at(-1)!.push(line);
  const sink: PdfSink = {
    page: () =>
      pages.push([`page ${pages.length + 1} of A4 ${pt(PAGE.width)} x ${pt(PAGE.height)}`]),
    text: (t) =>
      out(
        `text ${t.style.face} ${t.style.size} ${t.style.tone} @ ${pt(t.x)},${pt(t.y)}: ${t.text}`,
      ),
    rule: (r) => out(`rule @ ${pt(r.x)},${pt(r.y)} width ${pt(r.width)}`),
    mark: (m) => out(`mark @ ${pt(m.x)},${pt(m.y)} size ${pt(m.size)}`),
    link: (l) => out(`link @ ${pt(l.x)},${pt(l.y)} ${pt(l.width)} x ${pt(l.height)}: ${l.href}`),
  };
  drawDoc(doc, measureWith(fonts), sink);
  return pages.map((p) => `${p.join('\n')}\n`);
}

const REPORTS = [
  ['client-report', '/v2-preview/screens/proof/client-report'],
  ['client-report-fixes', '/v2-preview/screens/proof/client-report/fixes'],
] as const satisfies readonly (readonly [string, ProofPreview])[];

describe('the client report PDF pages (R-1)', () => {
  it.each(REPORTS)('%s: each page matches its snapshot', async (name, path) => {
    const pages = await pagesOf(PROOF_PREVIEWS[path]);
    expect(pages.length).toBeGreaterThan(0);
    for (const [i, page] of pages.entries()) {
      await expect(page).toMatchFileSnapshot(`__snapshots__/${name}-pdf-page-${i + 1}.txt`);
    }
  });

  it('S-531: the cover has the first page to itself, and the note opens the report on the second', async () => {
    const doc = PROOF_PREVIEWS['/v2-preview/screens/proof/client-report/cover'];
    const [cover, second] = await pagesOf(doc);
    const has = (page: string | undefined, s: string) => page!.includes(`: ${s}\n`);
    for (const s of ['Report for Example Outfitter', 'Prepared by', 'Northwind Digital']) {
      expect([has(cover, s), has(second, s)], s).toEqual([true, false]);
    }
    for (const s of [doc.title, 'Introduction', C.summary]) {
      expect([has(cover, s), has(second, s)], s).toEqual([false, true]);
    }
    expect(second!.indexOf(': Introduction\n')).toBeLessThan(second!.indexOf(`: ${C.summary}\n`));
    // The cover adds its page and no other.
    const bare = await pagesOf({ ...doc, cover: undefined });
    expect(bare).toHaveLength((await pagesOf(doc)).length - 1);
  });

  it.each(REPORTS)(
    '%s: the first page opens with the summary, the fixes shipped and the trend, inside the page',
    async (_, path) => {
      const [first] = await pagesOf(PROOF_PREVIEWS[path]);
      const at = (s: string) => first!.indexOf(`: ${s}\n`);
      for (const heading of [C.summary, C.fixesShipped, C.trend]) {
        expect(at(heading), heading).toBeGreaterThan(-1);
      }
      expect(at(C.summary)).toBeLessThan(at(C.fixesShipped));
      expect(at(C.fixesShipped)).toBeLessThan(at(C.trend));
      // Everything drawn sits on the page.
      for (const m of first!.matchAll(/@ ([\d.]+),([\d.]+)/g)) {
        expect(Number(m[1])).toBeLessThan(PAGE.width);
        expect(Number(m[2])).toBeLessThan(PAGE.height);
      }
    },
  );
});
