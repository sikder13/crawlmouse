/**
 * The prospect one-pager as a file (S-540): one page, and what is on it is what its document says.
 */
import { buildCheck } from '@crawlmouse/engine/v2/pipeline';
import fc from 'fast-check';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { REPORT_DOC_COPY } from '../copy/report-doc';
import { fixture } from '../fixtures';
import { datasetOfBuilds } from '../view/test-support/built-dataset';
import { inputOf, siteShape } from '../view/test-support/generated-check';
import { docStrings, type ReportDoc } from './generate';
import { onePagerDoc, ONE_PAGER_FIXES } from './generate-doc';
import { fitOnePager, pageCount, renderOnePager } from './one-pager';
import { measureWith, openPdf } from './pdf';
import type { Measure } from './pdf-layout';

const OPTIONS = { home: 'https://crawlmouse.com/' };
const BAD = { dataset: fixture('bad-site'), checkId: 'c0000000-0000-4000-8000-000000000001' };

/** How many fixes a document's table lists. */
const listed = (doc: ReportDoc) =>
  doc.sections
    .flatMap((s) => s.blocks)
    .flatMap((b) => (b.type === 'table' && b.columns[0] === REPORT_DOC_COPY.fix ? b.rows : []))
    .length;

let measure: Measure;
beforeAll(async () => {
  measure = measureWith((await openPdf()).fonts);
});

describe('the prospect one-pager is one page', () => {
  it('each contract fixture, with every fix it may list', () => {
    for (const records of [
      BAD,
      { dataset: fixture('challenged-site'), checkId: 'c0000000-0000-4000-8000-0000000000ca' },
      { dataset: fixture('clean-site'), checkId: 'c0000000-0000-4000-8000-000000000065' },
    ]) {
      const doc = fitOnePager(records, OPTIONS, measure);
      expect(pageCount(doc, measure)).toBe(1);
      expect(doc).toEqual(onePagerDoc(records, OPTIONS));
    }
    expect(listed(fitOnePager(BAD, OPTIONS, measure))).toBe(ONE_PAGER_FIXES);
  });

  it('property: a generated site’s', () => {
    fc.assert(
      fc.property(siteShape, (shape) => {
        const input = inputOf(shape);
        const built = buildCheck(input);
        const records = { dataset: datasetOfBuilds(input.site, [built]), checkId: built.check.id };
        expect(pageCount(fitOnePager(records, OPTIONS, measure), measure)).toBe(1);
      }),
      { numRuns: 60 },
    );
  }, 120_000);

  /** The bad site's audit with each fix's title made longer by `times` phrases. */
  const longTitles = (times: number) => {
    const dataset = structuredClone(BAD.dataset);
    for (const f of dataset.fixes) f.title = `${f.title} ${'and the page after it '.repeat(times)}`;
    return { dataset, checkId: BAD.checkId };
  };

  it('lists fewer fixes when their titles are too long for the page, and says how many there are', () => {
    const long = longTitles(12);
    expect(pageCount(onePagerDoc(long, OPTIONS), measure)).toBeGreaterThan(1);
    const doc = fitOnePager(long, OPTIONS, measure);
    expect(pageCount(doc, measure)).toBe(1);
    expect(listed(doc)).toBeGreaterThan(0);
    expect(listed(doc)).toBeLessThan(ONE_PAGER_FIXES);
    expect(docStrings(doc).join('\n')).toMatch(
      new RegExp(`First ${listed(doc)} of \\d+ open fixes`),
    );
  });

  it('keeps the fix to start with, whole, when there is no room to list any', () => {
    const long = longTitles(40);
    const doc = fitOnePager(long, OPTIONS, measure);
    expect(listed(doc)).toBe(0);
    expect(pageCount(doc, measure)).toBe(1);
    expect(doc.sections.at(-1)).toEqual(onePagerDoc(long, OPTIONS).sections.at(-1));
  });
});

describe('the prospect one-pager’s file', () => {
  it('holds the site, the main findings and the next step, read back from the PDF', async () => {
    const bytes = await renderOnePager(BAD, OPTIONS);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);

    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const read = await pdfjs.getDocument({ data: bytes, useSystemFonts: false }).promise;
    const { items } = await (await read.getPage(1)).getTextContent();
    const flat = (s: string) => s.replace(/\s+/g, '');
    const text = flat(items.map((i) => ('str' in i ? i.str : '')).join(' '));
    const host = BAD.dataset.sites[0]!.host;
    for (const part of [host, REPORT_DOC_COPY.findings, REPORT_DOC_COPY.nextStep]) {
      expect(text).toContain(flat(part));
    }
  });
});
